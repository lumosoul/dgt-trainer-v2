// Test runner (6.8), result (6.9, 11.8.2), review — v2: mock by w_ch without reserve (Р13), control on reserve questions
// (7.3, 11.8.4), starting diagnostic (7.6, 11.8.5), reserve burning of fixed tests (7.4), calibration journal (6.4: p of
// every question at the start in exam mode, before each answer in training), exam time into the norm, dgt2.activeRun.
import { D, loadQuestions } from '../data.js';
import { S, save, question as qSt, everSeen, saveActiveRun, loadActiveRun, clearActiveRun } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, plural, shuffle, fmtTime, nowMin, now, openModal, closeModal, vibrate, fmtDate, parseDay } from '../util.js';
import { tx, applyLang } from '../lang.js';
import { top, option, fitSheet, setTestHook } from '../ui.js';
import { whyQuestion } from '../why.js';
import { go } from '../main.js';

let RUN = null;
let tick = null;
const BEFORE = new Map();          // run id → «было» (shown forecast before the exam), for the result line
const pct = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
const errText = (e) => String((Math.round(Math.max(0, e) * 10) / 10).toFixed(1)).replace('.', ',');

function title(src) {
  if (src === 'mock') return 'Пробный экзамен';
  if (src === 'ctl') return 'Контрольный экзамен';
  if (src === 'diag') return 'Стартовый замер';
  if (src === 'errors') return 'Ошибки';
  if (src.startsWith('stage:')) return 'Контрольная';
  if (src.startsWith('topic:')) return 'По теме';
  const t = D.test.get(src);
  return t ? (t.g === 'dgt' ? `Экзамен DGT ${t.n}` : `Тест дня ${t.n}`) : 'Тест';
}
function subOf(src) {
  if (src === 'ctl') return 'Новые для вас вопросы · результат в конце';
  if (src === 'diag') return '20 вопросов · ≈ 8 минут';
  if (src.startsWith('stage:')) return `Этап ${src.split(':')[1]}`;
  if (src.startsWith('topic:')) { const c = D.chapter.get(src.split(':')[1]); return c ? c.t[1] : ''; }
  return '';
}
const notRes = (ids) => ids.filter((id) => !srs.inReserve(id));
const lastOk = (id) => qSt(id)?.lastOk;

function pickQuestions(src) {
  const all = D.questions;
  if (src === 'mock') return srs.mockQuestions();
  if (src === 'ctl') return srs.takeControl() || [];
  if (src === 'diag') return srs.diagQuestions();
  if (src === 'errors') return srs.errorIds().filter((id) => D.q.has(id) && !srs.inReserve(id));
  if (src.startsWith('stage:')) {
    const st = D.stage.get(+src.split(':')[1]);
    const ids = notRes(st ? st.q.filter((id) => D.q.has(id)) : []);
    const unsolved = shuffle(ids.filter((id) => lastOk(id) !== 1));
    const solved = shuffle(ids.filter((id) => lastOk(id) === 1));
    return [...unsolved, ...solved].slice(0, 15);
  }
  if (src.startsWith('topic:')) {
    const [, slug, mode] = src.split(':');
    const ids = notRes(all.filter((q) => q.ch === slug).map((q) => q.id));
    if (mode === 'all') return ids;
    if (mode === 'err') return ids.filter((id) => lastOk(id) === 0);
    const wrong = ids.filter((id) => lastOk(id) === 0);
    const fresh = shuffle(ids.filter((id) => !qSt(id)));
    const old = ids.filter((id) => lastOk(id) === 1).sort((a, b) => (qSt(a).last || 0) - (qSt(b).last || 0));
    return [...wrong, ...fresh, ...old].slice(0, 30);
  }
  const t = D.test.get(src);
  return t ? t.q.filter((id) => D.q.has(id)) : [];
}
function kindOf(src) {
  if (src === 'mock' || src === 'ctl' || src === 'diag' || src === 'errors') return src;
  if (src.startsWith('stage:')) return 'stage';
  if (src.startsWith('topic:')) return 'topic';
  return 'test';
}

function newRun(src, mode) {
  const kind = kindOf(src);
  const qs = pickQuestions(src).map(String);
  const first = qs.filter((q) => !everSeen(q));          // «первый раз» (6.4) before startExam marks them seen
  const ex = qs.length ? srs.startExam({ src, kind, mode, qids: qs }) : {};
  const order = {};
  for (const id of qs) order[id] = shuffle(D.q.get(id).o.map((_, i) => i));
  const prev = srs.lastResult();
  return { id: now().toString(36), src, mode, kind, title: title(src), sub: subOf(src), qs, order, ans: {}, i: 0,
    start: now(), limit: mode === 'exam' ? qs.length * 60 : 0, done: false, first,
    p: ex.p, pk: ex.pk, exp: ex.exp, burned: ex.burned || [], fcBefore: prev?.fc?.shown?.p ?? null };
}

const persist = () => { if (RUN) saveActiveRun(RUN); };
const real = () => !!RUN && RUN.mode === 'exam' && (S.set.real || (RUN.kind === 'ctl' && srs.realForced()));
function timerLeft() { return Math.max(0, RUN.limit - (now() - RUN.start) / 1000); }
const shownAt = new Map();         // qid → ms when shown (training: time to answer)
const preds = new Map();           // qid → predictQuestion() when shown (training: p before the answer)

function qBody(q, view = null) {
  const order = RUN.order[q.id];
  const chosen = RUN.ans[q.id];
  const answered = chosen != null;
  const reveal = view === 'review' || (RUN.mode === 'train' && answered);
  const opts = order.map((oi, i) => {
    let state = '';
    if (reveal) state = oi === q.a ? 'ok' : i === chosen ? 'bad' : 'dim';
    else if (answered && i === chosen) state = 'sel';
    return option({ i, text: q.o[oi], letter: true, state, disabled: reveal });
  }).join('');
  const ch = D.chapter.get(q.ch);
  return `${q.img ? `<img class="q-img" src="${esc(q.img)}" alt="" style="--ar:${q.ar || 1.33}">` : ''}
    <div class="stack g8"><div class="row between g8"><span class="tag"><span>${tx(ch ? ch.t : ['', ''], 'inl')}</span></span><span class="t12 dim none num">№ ${esc(q.id.replace(/^r/, 'R'))}</span></div>
    <span class="q-text">${tx(q.q)}</span></div>
    <div class="opts">${opts}</div>`;
}

function headerRow() {
  const n = RUN.qs.length, answered = Object.keys(RUN.ans).length;
  return `<div class="wrap page" style="padding-top:4px"><div class="row g12" style="height:40px">
    ${RUN.mode === 'exam' ? `<span class="pill num" id="timer" style="background:var(--panel); color:var(--acc); height:40px; padding:0 14px; font-size:16px; font-weight:800">${icon('timer')}<span>${fmtTime(timerLeft())}</span></span>` : ''}
    <div class="bar grow"><i style="width:${n ? (answered / n) * 100 : 0}%"></i></div>
    <button class="pill num" type="button" data-grid style="background:var(--panel); height:40px; padding:0 14px; font-size:16px; font-weight:800">${icon('grid')}${RUN.i + 1} / ${n}</button></div></div>`;
}

function runView() {
  const q = D.q.get(RUN.qs[RUN.i]);
  if (RUN.mode === 'train' && RUN.ans[q.id] == null) {
    if (!shownAt.has(q.id)) shownAt.set(q.id, now());
    if (!preds.has(q.id)) { const pr = srs.predictQuestion(q.id); pr.first = RUN.first ? RUN.first.includes(q.id) : pr.first; preds.set(q.id, pr); }
  }
  const last = RUN.i === RUN.qs.length - 1;
  const answered = RUN.ans[q.id] != null;
  const train = RUN.mode === 'train';
  const wrong = train && answered && RUN.order[q.id][RUN.ans[q.id]] !== q.a;
  const nextLabel = last ? (train ? 'Итоги' : 'Завершить') : 'Далее';
  const bottom = wrong
    ? `<div class="sheet err" role="alert"><div class="row g12"><span class="dot" style="background:var(--err); color:#fff">${icon('x')}</span><span class="t20 err-t grow">Неверно</span></div>
        <div class="stack" style="gap:2px"><span class="t12" style="color:var(--err-sub)">Правильно</span><span class="t16 b800">${tx(q.o[q.a])}</span></div>
        <div class="row g12"><button class="btn danger none" type="button" data-why>Почему так?</button><button class="btn primary grow" type="button" data-next>${nextLabel}${icon('arrow')}</button></div></div>`
    : `<div class="bottom-bar">
        <div class="row g12"><button class="btn soft sq" type="button" data-prev ${RUN.i === 0 ? 'disabled' : ''} aria-label="Предыдущий вопрос">${icon('back')}</button>
        <button class="btn primary grow" type="button" data-next ${train && !answered ? 'disabled' : ''}>${nextLabel}${icon('arrow')}</button></div></div>`;
  return `${top({ title: RUN.title, sub: [RUN.sub, RUN.kind === 'ctl' || RUN.kind === 'diag' ? '' : RUN.mode === 'exam' ? 'Результат в конце' : 'Тренировка'].filter(Boolean).join(' · '), back: 'close', action: 'quit', right: real() ? '' : null })}
    ${headerRow()}
    <div class="wrap page stack g16" style="padding-top:12px; padding-bottom:${wrong ? 200 : 104}px">${qBody(q)}</div>${bottom}`;
}

function finish() {
  if (!RUN || RUN.done) return;
  clearInterval(tick);
  RUN.dur = Math.round((now() - RUN.start) / 1000);
  const rec = { id: RUN.id, src: RUN.src, kind: RUN.kind, mode: RUN.mode, title: RUN.title, qs: RUN.qs, order: RUN.order, ans: RUN.ans,
    dur: RUN.dur, at: nowMin(), p: RUN.p, pk: RUN.pk, exp: RUN.exp ?? null, burned: RUN.burned };
  if (rec.p == null) delete rec.p;
  if (rec.pk == null) delete rec.pk;
  const res = srs.finishExam(rec, (qid) => RUN.ans[qid] != null && RUN.order[qid][RUN.ans[qid]] === D.q.get(qid).a);
  if (RUN.kind === 'stage') {
    const n = RUN.src.split(':')[1];
    const prev = S.st[n];
    const errs = res.total - res.score;
    S.st[n] = { pass: !!prev?.pass || errs <= 1, best: prev?.best && +prev.best.split('/')[0] >= res.score ? prev.best : `${res.score}/${res.total}`, t: nowMin() };
    save(true);
  }
  if (RUN.fcBefore != null) BEFORE.set(RUN.id, RUN.fcBefore);
  clearActiveRun();
  const id = RUN.id;
  RUN = null;
  shownAt.clear(); preds.clear();
  srs.refresh().catch(() => {});
  go(`result/${id}`, true);
}

function grid(view = 'run', run = RUN) {
  const cells = run.qs.map((id, i) => {
    const q = D.q.get(id);
    const ch = run.ans[id];
    let cls = ch != null ? 'ans' : '';
    if (view === 'review' || (run.mode === 'train' && ch != null)) cls = ch != null && run.order[id][ch] === q.a ? 'ok' : 'bad';
    if (view === 'run' && i === run.i) cls += ' cur';
    return `<button type="button" class="${cls}" data-jump="${i}">${i + 1}</button>`;
  }).join('');
  const left = run.qs.filter((id) => run.ans[id] == null).length;
  return openModal(`<div class="stack g16"><h2 class="t22">Вопросы</h2><div class="qgrid">${cells}</div>
    ${view === 'run' && run.mode === 'exam' ? `<p class="t14 muted">${left ? `Без ответа: ${left}` : 'На все вопросы есть ответ'}</p>
      <button class="btn primary wide" type="button" data-finish>Завершить экзамен</button>` : ''}</div>`, { label: 'Вопросы' });
}

function emptyScreen(src, text) {
  return { title: title(src), html: `${top({ title: title(src), back: 'close', href: 'tests' })}<div class="wrap page"><div class="empty t16">${esc(text)}</div></div>` };
}

export async function screen(src, mode) {
  await loadQuestions();
  if (src === 'diag') mode = 'train';
  if (!RUN || RUN.src !== src || RUN.mode !== mode || RUN.done) {
    const saved = loadActiveRun();
    if (saved && saved.src === src && saved.mode === mode && !saved.done && (now() - saved.start) < 6 * 3600e3) RUN = saved;
    else {
      if (src === 'diag' && srs.diagDone()) { location.replace(`#result/${S.diag.run}`); return null; }
      if (src === 'ctl' && !srs.controlAvailable().ok) return emptyScreen(src, `Резерв исчерпан: осталось ${pl(srs.controlAvailable().n, ['вопрос', 'вопроса', 'вопросов'])}`);
      RUN = newRun(src, mode);
    }
  }
  if (!RUN.qs.length) { RUN = null; return emptyScreen(src, 'Здесь пока нет вопросов'); }
  persist();
  return {
    title: RUN.title, exam: RUN.mode === 'exam', html: runView(),
    mount(root) {
      if (real()) document.documentElement.dataset.lang = 'en';
      const rerender = () => { root.innerHTML = runView(); fitSheet(root); };
      fitSheet(root);
      if (RUN.mode === 'exam') {
        clearInterval(tick);
        tick = setInterval(() => {
          if (!RUN) return clearInterval(tick);
          const t = document.querySelector('#timer > span');
          const left = timerLeft();
          if (t) t.textContent = fmtTime(left);
          if (left <= 0) finish();
        }, 1000);
      }
      const choose = (i) => {
        const q = D.q.get(RUN.qs[RUN.i]);
        if (RUN.mode === 'train') {
          if (RUN.ans[q.id] != null) return;
          RUN.ans[q.id] = i;
          const ok = RUN.order[q.id][i] === q.a;
          srs.answerQuestion(q.id, ok, { src: srs.srcOfRun(RUN.src, RUN.kind), ms: now() - (shownAt.get(q.id) || now()), pred: preds.get(q.id), mode: 'train' });
          if (S.set.sound) vibrate(ok ? 12 : [30, 40, 30]);
        } else RUN.ans[q.id] = i;
        persist(); rerender();
      };
      const next = () => {
        if (RUN.i < RUN.qs.length - 1) { RUN.i++; persist(); rerender(); window.scrollTo(0, 0); }
        else if (RUN.mode === 'exam' && RUN.qs.some((id) => RUN.ans[id] == null)) grid('run').addEventListener('click', gridClick);
        else finish();
      };
      setTestHook({
        current() {
          if (!RUN) return null;
          const q = D.q.get(RUN.qs[RUN.i]);
          return { kind: 'q', id: q.id, correct: RUN.order[q.id].indexOf(q.a), answered: RUN.ans[q.id] != null };
        },
        answer(ok = true) {
          if (!RUN) return false;
          const cur = this.current();
          if (cur.answered && RUN.mode === 'train') { next(); if (!RUN) return 'end'; return this.answer(ok); }
          const i = ok ? cur.correct : [0, 1, 2].find((k) => k !== cur.correct && k < RUN.order[cur.id].length);
          choose(i);
          if (RUN.mode === 'exam') {
            if (RUN.i < RUN.qs.length - 1) next();
            else if (RUN.qs.every((id) => RUN.ans[id] != null)) finish();
          }
          return 'q';
        },
      });
      root.addEventListener('click', (e) => {
        if (!RUN) return;
        const q = D.q.get(RUN.qs[RUN.i]);
        const o = e.target.closest('[data-opt]');
        if (o && !o.disabled) { choose(+o.dataset.opt); return; }
        if (e.target.closest('[data-next]')) { next(); return; }
        if (e.target.closest('[data-prev]')) { if (RUN.i > 0) { RUN.i--; persist(); rerender(); window.scrollTo(0, 0); } return; }
        if (e.target.closest('[data-why]')) { whyQuestion(q.id); return; }
        if (e.target.closest('[data-grid]')) { grid('run').addEventListener('click', gridClick); return; }
        if (e.target.closest('[data-act="quit"]')) {
          const answered = Object.keys(RUN.ans).length;
          if (!answered || RUN.mode === 'train') {
            if (RUN.mode === 'train' && answered) finish();
            else if (RUN.kind === 'ctl' || RUN.kind === 'diag') { clearInterval(tick); go(RUN.kind === 'diag' ? 'today' : 'tests'); }   // kept 6 h (taken questions are not returned, 7.3)
            else { RUN = null; clearActiveRun(); go('tests'); }
            return;
          }
          const m = openModal(`<div class="stack g16"><h2 class="t22">Выйти из экзамена?</h2><p class="t16 muted">Ответы сохранены. Можно вернуться и продолжить или завершить сейчас.</p>
            <div class="row g12"><button class="btn soft grow" type="button" data-leave>Выйти</button><button class="btn primary grow" type="button" data-finish style="margin-bottom:4px">Завершить</button></div></div>`);
          m.addEventListener('click', (ev) => {
            if (ev.target.closest('[data-leave]')) { closeModal(); clearInterval(tick); go('tests'); }
            if (ev.target.closest('[data-finish]')) { closeModal(); finish(); }
          });
        }
      });
      function gridClick(ev) {
        const j = ev.target.closest('[data-jump]');
        if (j) { RUN.i = +j.dataset.jump; closeModal(); persist(); rerender(); window.scrollTo(0, 0); }
        if (ev.target.closest('[data-finish]')) { closeModal(); finish(); }
      }
      this.key = (e) => {
        if (!RUN) return;
        if (/^[1-3]$/.test(e.key)) root.querySelector(`[data-opt="${+e.key - 1}"]`)?.click();
        if (/^[abcABC]$/.test(e.key)) root.querySelector(`[data-opt="${'abc'.indexOf(e.key.toLowerCase())}"]`)?.click();
        if (e.key === 'Enter' || e.key === 'ArrowRight') root.querySelector('[data-next]')?.click();
        if (e.key === 'ArrowLeft') root.querySelector('[data-prev]')?.click();
      };
      document.addEventListener('keydown', this.key);
    },
    unmount() { clearInterval(tick); document.removeEventListener('keydown', this.key); applyLang(); setTestHook(null); },
  };
}

// --------------------------------------------------------------- result --
const runById = (id) => S.runs.find((r) => r.id === id);
const examLabel = () => (S.set.exam ? fmtDate(parseDay(S.set.exam)) : null);

function chanceLine(r) {
  const res = srs.lastResult();
  const exam = examLabel();
  if (!res?.fc || res.stale || !exam || res.fc.asNow) return `<span class="t14 muted" id="r-chance">${exam && !res?.fc?.asNow ? 'Пересчитываю шанс…' : ''}</span>`;
  const was = BEFORE.get(r.id);
  return `<span class="t14 muted num" id="r-chance">Шанс сдать к ${exam}: ${res.fc.shown.p}% (${was != null ? `было ${was}%` : `${res.fc.shown.lo}–${res.fc.shown.hi}%`})</span>`;
}

function diagResult(r) {
  const k = srs.calib();
  const sh = Math.round((r.score / Math.max(1, r.total)) * 100);
  const res = srs.lastResult();
  const now0 = srs.forecastNow();
  const fc = res?.fc && !res.fc.asNow && !res.stale ? res.fc : null;
  return `${top({ title: 'Итог замера', sub: `${r.total} вопросов`, back: 'close', href: 'today', right: '' })}
  <div class="wrap page stack g24" style="padding-top:8px">
    <div class="hero" style="gap:12px"><span class="t14 b800 acc">Стартовый замер</span><span class="t44 num">${sh}<span style="font-size:28px;color:var(--acc)">%</span></span>
      <p class="t16 b700">Здравым смыслом вы уже отвечаете верно на ${sh}% вопросов (${r.score} из ${r.total})</p>
      <p class="t14 muted">Для сдачи нужно ≈ 90%. Разница — это факты, которые мы выучим по плану</p>
      <p class="t14 muted num" id="r-chance">Шанс сдать сейчас: ${pct(now0.p)}%.${fc ? ` К экзамену по плану: ${fc.shown.p}%` : examLabel() ? ' К экзамену по плану: считаю…' : ''}</p>
      <span class="t12 dim">Здравый смысл в модели: ${Math.round(k.b * 100)}%</span></div>
    <div class="stack g8"><a class="btn primary wide" href="#today">К плану${icon('arrow')}</a>
    <a class="btn soft wide" href="#review/${r.id}/0">Посмотреть вопросы</a></div>
  </div>`;
}

export async function resultScreen(id) {
  await loadQuestions();
  const r = runById(id);
  if (!r) { location.replace('#tests'); return null; }
  const render = () => {
    if (r.kind === 'diag') return diagResult(r);
    const errs = r.total - r.score;
    const limit = r.kind === 'stage' ? 1 : 3;
    const graded = r.kind === 'mock' || r.kind === 'test' || r.kind === 'stage' || r.kind === 'ctl';
    const pass = errs <= limit;
    const firstWrong = r.qs.findIndex((qid) => { const q = D.q.get(qid); return r.ans[qid] == null || r.order[qid][r.ans[qid]] !== q?.a; });
    const rows = r.qs.map((qid, i) => {
      const q = D.q.get(qid);
      const ok = r.ans[qid] != null && r.order[qid][r.ans[qid]] === q?.a;
      return `<a class="item" href="#review/${r.id}/${i}" style="padding:12px 16px"><span style="flex:none; width:28px; height:28px; border-radius:50%; display:grid; place-items:center; background:${ok ? 'var(--ok)' : 'var(--err)'}; color:#fff">${icon(ok ? 'check' : 'x')}</span>
        <span class="grow t14 b700" style="overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical">${i + 1}. ${tx(q ? q.q : ['', ''], 'inl')}</span><span class="chev">${icon('chev')}</span></a>`;
    }).join('');
    const head = r.kind === 'ctl' ? (pass ? 'Контрольный сдан' : 'Контрольный не сдан')
      : r.kind === 'stage' ? (pass ? 'Контрольная сдана' : 'Не сдана') : pass ? 'Сдан' : 'Не сдан';
    const model = r.mode === 'exam' && r.exp != null ? `<span class="t14 muted num">Модель ожидала ≈ ${errText(r.exp)} ошибки — у вас ${errs}</span>` : '';
    const again = r.kind === 'ctl' ? '<a class="btn primary" href="#today">На главную</a>'
      : `<a class="btn primary" href="#exam/${r.src}/${r.mode}">Пройти ещё раз</a>`;
    return `${top({ title: r.title, sub: r.mode === 'exam' ? 'Экзамен' : 'Тренировка', back: 'close', href: r.kind === 'stage' ? `stage/${r.src.split(':')[1]}` : 'tests' })}
    <div class="wrap page stack g24" style="padding-top:8px">
      <div class="hero" style="gap:16px">
        ${graded && (r.mode === 'exam' || r.kind === 'stage') ? `<span class="t28 ${pass ? 'acc' : 'err-t'}">${head}</span>` : '<span class="t14 b800 acc">Результат</span>'}
        ${r.kind === 'ctl' ? '<p class="t14 muted">Эти 30 вопросов вы видели впервые — это самый честный замер</p>' : ''}
        <div class="nums">
          <div class="stack"><span class="t28 num">${r.score} / ${r.total}</span><span class="t14 muted">верно</span></div>
          <div class="stack"><span class="t28 num">${errs}</span><span class="t14 muted">${plural(errs, ['ошибка', 'ошибки', 'ошибок'])}${graded ? ` · можно ${limit}` : ''}</span></div>
          <div class="stack"><span class="t28 num">${fmtTime(r.dur)}</span><span class="t14 muted">время</span></div>
        </div>
        <div class="stack g4">${model}${chanceLine(r)}</div>
        <div class="btns">${errs ? `<a class="btn soft" href="#review/${r.id}/${firstWrong}">Разобрать ошибки</a>` : ''}${again}</div>
      </div>
      <section class="stack g12"><h2 class="t22">Вопросы</h2><div class="list">${rows}</div></section>
    </div>`;
  };
  let off = null;
  return {
    title: r.kind === 'diag' ? 'Итог замера' : 'Результат', html: render(),
    mount(root) { off = srs.on('update', () => { root.innerHTML = render(); }); },
    unmount() { off?.(); },
  };
}

export async function reviewScreen(id, idx) {
  await loadQuestions();
  const r = runById(id);
  if (!r) { location.replace('#tests'); return null; }
  idx = Math.max(0, Math.min(+idx, r.qs.length - 1));
  const q = D.q.get(r.qs[idx]);
  const saved = RUN;
  RUN = { ...r, i: idx };
  const body = qBody(q, 'review');
  RUN = saved;
  const unanswered = r.ans[q.id] == null;
  const html = `${top({ title: `Разбор · ${idx + 1} из ${r.qs.length}`, sub: r.title, href: `result/${r.id}` })}
    <div class="wrap page stack g16" style="padding-top:8px; padding-bottom:104px">${unanswered ? '<span class="tag" style="color:var(--err-txt)"><span>Без ответа</span></span>' : ''}${body}
      <button class="btn danger" type="button" data-why style="align-self:flex-start">Почему так?</button></div>
    <div class="bottom-bar"><div class="row g12">
      <a class="btn soft sq" href="#review/${r.id}/${Math.max(0, idx - 1)}" aria-label="Предыдущий" ${idx === 0 ? 'style="opacity:.45;pointer-events:none"' : ''}>${icon('back')}</a>
      <button class="btn soft none" type="button" data-grid aria-label="Все вопросы">${icon('grid')}</button>
      ${idx < r.qs.length - 1 ? `<a class="btn primary grow" href="#review/${r.id}/${idx + 1}" style="margin-bottom:4px">Далее${icon('arrow')}</a>` : `<a class="btn primary grow" href="#result/${r.id}" style="margin-bottom:4px">К итогам</a>`}
    </div></div>`;
  return {
    title: 'Разбор', html,
    mount(root) {
      root.addEventListener('click', (e) => {
        if (e.target.closest('[data-why]')) whyQuestion(q.id);
        if (e.target.closest('[data-grid]')) {
          grid('review', r).addEventListener('click', (ev) => { const j = ev.target.closest('[data-jump]'); if (j) { closeModal(); location.hash = `review/${r.id}/${j.dataset.jump}`; } });
        }
      });
    },
  };
}
