// «Подход» (11.5): a session of the daily norm (srs.beginSession → endSession with the counterfactual gain, 9.14),
// «Ещё 10 минут», «Тренировать главу» (Р41), exam-day warm-up; free training of the trainer (topics, stage × tier).
// Items: introductions, card questions, bank questions (p logged before the answer, 6.4). Ends by clean time (9.11).
import { D, loadQuestions } from '../data.js';
import { S, card as cardSt } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, plural, nowMin, now, DAY, shuffle, vibrate, fmtDate, parseDay } from '../util.js';
import { tx } from '../lang.js';
import { top, option, signImg, cardTopic, levelDots, fitSheet, tierBadge, setTestHook } from '../ui.js';
import { whyCard, whyQuestion } from '../why.js';
import { fmtMin } from '../charts.js';
import { go } from '../main.js';

let SES = null;
const pctS = (p) => `${Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)))}%`;

// ------------------------------------------------------------- starting --
// startNorm({ kind: 'norm' | 'extra' | 'chapter' | 'warmup', chapter, budgetSec, sub }) — a session of the norm queue.
export async function startNorm(o = {}) {
  await loadQuestions();
  const kind = o.kind || 'norm';
  const s = srs.beginSession({ kind, extra: kind === 'extra', chapter: o.chapter || null, warmup: kind === 'warmup', budgetSec: o.budgetSec });
  const mins = Math.max(1, Math.round(s.budgetSec / 60));
  const ch = o.chapter ? D.chapter.get(o.chapter) : null;
  const sub = o.sub || (kind === 'chapter' ? `Тренировка главы · ${ch ? ch.t[1] : ''}` : kind === 'extra' ? 'Ещё 10 минут'
    : kind === 'warmup' ? 'Разминка 10 минут' : `Сегодня · ${pl(mins, ['минута', 'минуты', 'минут'])}`);
  SES = newSession(s.items.map((x) => ({ ...x })), { title: 'Подход', sub, kind, s, budgetSec: s.budgetSec });
  go('run');
}
// an unfinished norm session of this tab («Продолжить подход», 9.11)
export const pendingSession = () => (SES && SES.s && !SES.over && SES.s === srs.activeSession() ? SES : null);
export function resume() { if (pendingSession()) go('run'); }

// free training on chosen cards (trainer «По темам», stage × tier, 11.6): due → weak → new (spiral order) → rest
export async function startCards(ids, { title = 'Тренировка', sub = '', size = 20, kind = 'topics', stage = null, tier = null } = {}) {
  await loadQuestions();
  const t = nowMin();
  const st = (id) => cardSt(id);
  const dueFirst = ids.filter((id) => { const s = st(id); return s && !(s.ph === 1) && s.due <= t; });
  const weak = ids.filter((id) => st(id) && srs.level(id) < srs.KNOW && !dueFirst.includes(id));
  const M = srs.getModel();
  const rank = spiralRank(M);
  const fresh = ids.filter((id) => !st(id)).sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
  const rest = shuffle(ids.filter((id) => st(id) && !dueFirst.includes(id) && !weak.includes(id)));
  const pickRev = [...dueFirst, ...weak, ...rest].slice(0, size);
  const nFresh = Math.max(0, Math.min(fresh.length, size - Math.min(pickRev.length, Math.ceil(size / 2))));
  const reviews = pickRev.slice(0, size - nFresh);
  const items = srs.interleave(reviews, fresh.slice(0, nFresh));
  SES = newSession(items, { title, sub: sub || pl(items.filter((x) => !x.intro).length, ['вопрос', 'вопроса', 'вопросов']), kind, stage, tier, ids, size });
  go('run');
}
let RANK = null;
function spiralRank(M) {
  if (RANK && RANK.M === M) return RANK.map;
  const map = new Map();
  Array.from(M.ORDER_SPIRAL || []).forEach((ci, k) => map.set(M.cardIds[ci], k));
  RANK = { M, map };
  return map;
}

function newSession(items, meta) {
  return { items, i: 0, ...meta, t0: now(), itemT: now(), over: false,
    stats: { ok: 0, bad: 0, fresh: new Set(), up: new Set(), seen: new Set(), start: new Map() } };
}

const counted = (x) => !x.intro && !x.again;
const total = () => SES.items.filter(counted).length;
const doneCount = () => SES.items.slice(0, SES.i).filter(counted).length + (SES.items[SES.i]?.result && counted(SES.items[SES.i]) ? 1 : 0);
const timeUp = () => SES.s && srs.sessionSpent(SES.s) >= SES.budgetSec;

function progress() {
  const n = total(), d = Math.min(doneCount(), n);
  const f = SES.s ? Math.min(1, srs.sessionSpent(SES.s) / Math.max(1, SES.budgetSec)) : (n ? d / n : 0);
  return `<div class="wrap page" style="padding-top:4px"><div class="row g12" style="height:20px">
    <div class="bar grow" role="progressbar" aria-valuenow="${Math.round(f * 100)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${f * 100}%"></i></div><span class="t14 b800 muted num">${d} / ${n}</span></div></div>`;
}

function shell(body, bottom = '') {
  return `${top({ title: SES.title, sub: SES.sub, back: 'close', action: 'quit' })}${progress()}
    <div class="wrap page stack g16" style="padding-top:16px; padding-bottom:${bottom ? 120 : 24}px">${body}</div>
    ${bottom ? `<div class="bottom-bar">${bottom}</div>` : ''}`;
}

// ----------------------------------------------------------- item views --
function introView(c) {
  const isSign = c.k === 'sg';
  const tb = tierBadge(srs.tierOf(c.id));
  const body = isSign
    ? `<div class="plate stack g12 center" style="align-items:center">
        <div class="row between g8" style="align-self:stretch"><span class="tag" style="background:rgba(17,19,23,.35)">${icon('warn')}<span>${esc(cardTopic(c)[1])}</span></span>
        <span class="row g8 none">${tb}<span class="tag none" style="background:var(--acc); color:var(--on-acc)">${icon('spark')}<span>Новое</span></span></span></div>
        ${signImg(c, 128)}
        <div class="stack g4"><span class="q-text">${tx(c.n)}</span>${/^(MK|OF)-/.test(c.code) ? '' : `<span class="t12 dim">${esc(c.code)}</span>`}</div></div>
       ${c.ds[0] ? `<div class="box t16 b600">${tx(c.ds)}</div>` : ''}`
    : `<div class="plate stack g12">
        <div class="row between g8"><span class="tag" style="background:rgba(17,19,23,.35)">${icon('book')}<span>${esc(cardTopic(c)[1])}</span></span>
        <span class="row g8 none">${tb}<span class="tag none" style="background:var(--acc); color:var(--on-acc)">${icon('spark')}<span>Новое</span></span></span></div>
        ${c.sign && D.card.get(c.sign) ? signImg(D.card.get(c.sign), 96) : ''}
        <span class="q-text">${tx(c.q)}</span></div>
       <div class="box stack g8" style="box-shadow: inset 0 0 0 2px var(--acc); background: var(--sel-bg)"><span class="t12 acc">Ответ</span>
        <span class="t20">${tx(c.a)}</span>${c.x ? `<span class="t14 muted">${tx(c.x)}</span>` : ''}</div>`;
  return shell(body, `<button class="btn primary wide" type="button" data-next>Понятно${icon('arrow')}</button>`);
}

function askView(c, it) {
  const isSign = c.k === 'sg';
  if (!it.opts) {
    it.mode = isSign && srs.level(c.id) >= 2 && Math.random() < 0.4 ? 'sign' : 'name';
    it.opts = srs.cardOptions(c, it.mode, now());
  }
  const lv = it.result ? (SES.stats.start.get(c.id) ?? srs.level(c.id)) : srs.level(c.id);
  const topic = cardTopic(c);
  let q;
  if (isSign && it.mode === 'sign') q = `<span class="t14 muted">Find the sign · Найдите знак</span><span class="q-text">${tx(c.n)}</span>`;
  else if (isSign) q = `${signImg(c, 112)}<span class="q-text center">${tx(['What does this sign mean?', 'Что означает этот знак?'])}</span>`;
  else q = `${c.sign && D.card.get(c.sign) ? signImg(D.card.get(c.sign), 96) : ''}<span class="q-text">${tx(c.q)}</span>`;
  const st = it.result;
  const opts = it.opts.map((o, i) => option({
    i, text: it.mode === 'sign' ? null : o.text, img: it.mode === 'sign' ? o.img : null, ar: o.ar,
    state: !st ? '' : o.ok ? 'ok' : i === st.chosen ? 'bad' : 'dim', disabled: !!st,
  })).join('');
  const centered = isSign && it.mode !== 'sign';
  const body = `<div class="plate stack g12 ${centered ? 'center' : ''}" style="${centered ? 'align-items:center' : ''}">
      <div class="row between g8" style="align-self:stretch"><span class="tag" style="background:rgba(17,19,23,.35); min-width:0">${icon(isSign ? 'warn' : 'book')}<span>${esc(topic[1])}</span></span>
      <span class="row g12 none">${tierBadge(srs.tierOf(c.id))}${levelDots(lv)}</span></div>
      ${q}</div>
    <div class="opts ${it.mode === 'sign' ? 'grid' : ''}">${opts}</div>`;
  const bottom = st ? '' : '<button class="btn ghost wide" type="button" data-idk>Не знаю</button>';
  return shell(body, bottom) + (st && !st.ok ? sheetFor(c, it) : st && !S.set.auto ? okSheet() : '');
}

function sheetFor(c, it) {
  const right = it.opts.find((o) => o.ok);
  const code = c.k === 'sg' && !/^(MK|OF)-/.test(c.code) ? c.code : '';
  const expl = c.k === 'sg' ? c.ds : c.x;
  return `<div class="sheet err" role="alert">
    <div class="row g12"><span class="dot" style="background:var(--err); color:#fff">${icon('x')}</span><span class="t20 err-t grow">${it.result.idk ? 'Запомните' : 'Неверно'}</span>${code ? `<span class="code">${esc(code)}</span>` : ''}</div>
    <div class="stack" style="gap:2px"><span class="t12" style="color:var(--err-sub)">Правильно</span><span class="t16 b800">${tx(right.text)}</span>${expl && expl[0] ? `<span class="t14 mt8" style="color:var(--err-sub)">${tx(expl)}</span>` : ''}</div>
    <div class="row g12"><button class="btn danger none" type="button" data-why>Почему так?</button><button class="btn primary grow" type="button" data-next>Далее${icon('arrow')}</button></div></div>`;
}
const okSheet = () => `<div class="sheet ok"><div class="row g12"><span class="dot" style="background:var(--ok); color:#fff">${icon('check')}</span><span class="t20 grow" style="color:var(--ok)">Верно</span></div>
  <button class="btn primary wide" type="button" data-next>Далее${icon('arrow')}</button></div>`;

function qView(q, it) {
  if (!it.order) it.order = shuffle(q.o.map((_, i) => i));
  if (!it.pred) it.pred = srs.predictQuestion(q.id);          // 6.4: p before the answer, written silently
  const st = it.result;
  const ch = D.chapter.get(q.ch);
  const opts = it.order.map((oi, i) => option({ i, text: q.o[oi], letter: true,
    state: !st ? '' : oi === q.a ? 'ok' : i === st.chosen ? 'bad' : 'dim', disabled: !!st })).join('');
  const body = `${q.img ? `<img class="q-img" src="${esc(q.img)}" alt="" style="--ar:${q.ar || 1.33}">` : ''}
    <div class="stack g8"><div class="row between g8"><span class="tag"><span>${esc(ch ? ch.t[1] : 'Вопрос экзамена')}</span></span><span class="t12 dim none">№ ${esc(q.id.replace(/^r/, 'R'))}</span></div>
    <span class="q-text">${tx(q.q)}</span></div><div class="opts">${opts}</div>`;
  let sheet = '';
  if (st && !st.ok) {
    sheet = `<div class="sheet err" role="alert"><div class="row g12"><span class="dot" style="background:var(--err); color:#fff">${icon('x')}</span><span class="t20 err-t grow">${st.idk ? 'Запомните' : 'Неверно'}</span></div>
      <div class="stack" style="gap:2px"><span class="t12" style="color:var(--err-sub)">Правильно</span><span class="t16 b800">${tx(q.o[q.a])}</span></div>
      <div class="row g12"><button class="btn danger none" type="button" data-why>Почему так?</button><button class="btn primary grow" type="button" data-next>Далее${icon('arrow')}</button></div></div>`;
  } else if (st && !S.set.auto) sheet = okSheet();
  return shell(body, st ? '' : '<button class="btn ghost wide" type="button" data-idk>Не знаю</button>') + sheet;
}

// ------------------------------------------------------------- summary --
function bucketsBox(b) {
  const rows = [['Завтра', b.tomorrow], ['Через 2–7 дней', b.week], ['Позже', b.later]];
  return `<section class="stack g12"><h2 class="t22">Повторение</h2><div class="box stack g12">
    ${rows.map(([k, v]) => `<div class="row between"><span class="t16 b700">${k}</span><span class="t16 b800 num">${pl(v, ['карточка', 'карточки', 'карточек'])}</span></div>`).join('')}
    </div><p class="t14 muted">Приложение само вернёт эти карточки в нужный день. Ошибки придут раньше.</p></section>`;
}
function numsRow(s) {
  const n = s.ok + s.bad;
  return `<div class="nums">
    <div class="stack"><span class="t28 num">${s.ok} / ${n}</span><span class="t14 muted">верных ответов</span></div>
    <div class="stack"><span class="t28 num">${s.fresh.size}</span><span class="t14 muted">${plural(s.fresh.size, ['новая карточка', 'новые карточки', 'новых карточек'])}</span></div>
    <div class="stack"><span class="t28 num">${s.up.size}</span><span class="t14 muted">${plural(s.up.size, ['уровень вырос', 'уровня выросло', 'уровней выросло'])}</span></div></div>`;
}
function freeBuckets() {
  const t = nowMin(), b = { tomorrow: 0, week: 0, later: 0 };
  for (const id of SES.stats.seen) {
    const st = cardSt(id);
    if (!st) continue;
    const d = st.due - t;
    if (d <= DAY * 1.5) b.tomorrow++; else if (d <= DAY * 7.5) b.week++; else b.later++;
  }
  return b;
}
function summaryView() {
  const sm = SES.summary;
  const mins = Math.max(1, Math.round(((SES.s ? srs.sessionSpent(SES.s) : (now() - SES.t0) / 1000)) / 60));
  if (!SES.s) {     // free training (v1 summary)
    return `${top({ title: 'Итоги тренировки', sub: pl(mins, ['минута', 'минуты', 'минут']), back: 'close', action: 'done', right: '' })}
    <div class="wrap page stack g24" style="padding-top:16px">
      <div class="hero" style="gap:20px"><span class="t14 b800 acc">Тренировка завершена</span>${numsRow(SES.stats)}</div>
      ${bucketsBox(freeBuckets())}
      <div class="btns"><button class="btn soft" type="button" data-again>Ещё раунд</button><button class="btn primary" type="button" data-done>Готово</button></div></div>`;
  }
  const exam = S.set.exam ? fmtDate(parseDay(S.set.exam)) : null;
  const n = sm.norm;
  const fcLine = sm.fc ? `Прогноз ${pctS(sm.fc.p)} · сейчас ${pctS(sm.pNowBefore)} → ${pctS(sm.pNowAfter)}` : `Сейчас ${pctS(sm.pNowBefore)} → ${pctS(sm.pNowAfter)}`;
  const gain = sm.fc ? `<div class="delta"><b>+${sm.gainPP != null ? String(sm.gainPP).replace('.', ',') : '0'} п.п.</b><span class="t14 muted">вклад в шанс сдать${exam ? ` к ${exam}` : ''}</span></div>` : '';
  const normBlock = n ? `<section class="stack g12"><h2 class="t22">Норма</h2><div class="box stack g8">
      <div class="row g12"><div class="bar grow"><i style="width:${Math.min(100, (n.spent / Math.max(1, n.normSec)) * 100)}%"></i></div>
      <span class="t14 b800 num" style="white-space:nowrap">${Math.floor(n.spent / 60)} из ${Math.round(n.normSec / 60)} мин</span></div>
      <span class="t14 ${n.done ? 'acc b800' : 'muted'}">${n.done ? 'Норма выполнена ✓' : `осталось ≈ ${fmtMin(Math.max(1, Math.ceil(n.leftSec / 60)))}`}</span></div></section>` : '';
  let next = '';
  if (SES.kind === 'warmup') next = '';
  else if (n && !n.done) next = `<button class="btn primary" type="button" data-next-session>Следующий подход · ${fmtMin(Math.round(srs.sessionBudget() / 60))}${icon('arrow')}</button>`;
  else if (sm.marginal?.pp != null) next = `<button class="btn primary" type="button" data-extra>Ещё 10 минут${icon('arrow')}</button>`;
  return `${top({ title: 'Итог подхода', sub: pl(mins, ['минута', 'минуты', 'минут']), back: 'close', action: 'done', right: '' })}
  <div class="wrap page stack g24" style="padding-top:16px">
    <div class="hero" style="gap:16px"><span class="t14 b800 acc">Подход завершён</span>${gain}
      <span class="t14 muted num">${fcLine}</span>${numsRow(SES.stats)}
      ${sm.fc ? `<span class="t14 muted">Ожидаемых ошибок к экзамену: ${String((Math.round(sm.errors * 10) / 10).toFixed(1)).replace('.', ',')}</span>` : ''}</div>
    ${normBlock}
    ${bucketsBox(sm.buckets)}
    <div class="btns"><button class="btn soft" type="button" data-done>Готово</button>${next}</div>
  </div>`;
}

function finishSession(root) {
  if (SES.over) return;
  SES.over = true;
  setTestHook(null);
  if (SES.s) {
    SES.summary = srs.endSession(SES.s, [...SES.stats.seen]);
    if (SES.summary?.norm?.done) SES.summary.marginal = srs.marginalToday();
  }
  root.innerHTML = summaryView();
  window.scrollTo(0, 0);
  srs.refresh().catch(() => {});
}

// --------------------------------------------------------------- render --
function render(root) {
  if (SES.over) { root.innerHTML = summaryView(); return; }
  if (SES.i >= SES.items.length && !topUp()) { finishSession(root); return; }
  const it = SES.items[SES.i];
  if (it.t === 'q') {
    const q = D.q.get(it.id);
    if (!q) { SES.i++; return render(root); }
    root.innerHTML = qView(q, it);
  } else {
    const c = D.card.get(it.id);
    if (!c) { SES.i++; return render(root); }
    if (!SES.stats.start.has(c.id)) SES.stats.start.set(c.id, srs.level(c.id));
    root.innerHTML = it.intro ? introView(c) : askView(c, it);
  }
  fitSheet(root);
  if (!it.result) SES.itemT = now();
}

// 9.11 / acceptance 8: a norm session ends by time. The queue is built from the estimated pace; when a faster learner
// empties it with ≥ 1 min of the session left and the day's quotas still hold work, the rest of the budget is filled
// from the same norm queue (once per emptying, so an empty rebuild ends the session).
function topUp() {
  if (!SES.s || SES.s.kind !== 'norm' || SES.toppedAt === SES.items.length) return false;
  SES.toppedAt = SES.items.length;
  const left = SES.budgetSec - srs.sessionSpent(SES.s);
  if (left < 60) return false;
  const add = srs.sessionQueue({ budgetSec: left }).items;
  if (!add.length) return false;
  SES.items.push(...add.map((x) => ({ ...x })));
  return true;
}

function answer(root, chosen, idk = false) {
  const it = SES.items[SES.i];
  if (!it || it.result || it.intro) return;
  const ms = now() - SES.itemT;
  let ok;
  if (it.t === 'q') {
    const q = D.q.get(it.id);
    ok = !idk && it.order[chosen] === q.a;
    srs.answerQuestion(q.id, ok, { src: srs.SRC.session, ms, pred: it.pred });
  } else {
    const c = D.card.get(it.id);
    const opt = idk ? null : it.opts[chosen];
    ok = !!opt?.ok;
    if (!cardSt(c.id) || cardSt(c.id).ph === 1) SES.stats.fresh.add(c.id);
    srs.gradeCard(c.id, ok, ms, opt?.id || null, { again: !!it.again });
    SES.stats.seen.add(c.id);
    if (srs.level(c.id) > (SES.stats.start.get(c.id) ?? 0)) SES.stats.up.add(c.id); else SES.stats.up.delete(c.id);
    if (!ok) {   // comes back in this session 3–5 items later (5.10)
      const at = Math.min(SES.items.length, SES.i + 3 + Math.floor(Math.random() * 3));
      SES.items.splice(at, 0, { t: 'card', id: c.id, again: true });
    }
  }
  it.result = { ok, chosen: idk ? -1 : chosen, idk };
  if (counted(it)) { if (ok) SES.stats.ok++; else SES.stats.bad++; }
  if (S.set.sound) vibrate(ok ? 12 : [30, 40, 30]);
  render(root);
  if (ok && S.set.auto) setTimeout(() => { if (SES && SES.items[SES.i] === it) advance(root); }, 600);
}

function advance(root) {
  const it = SES.items[SES.i];
  if (it?.intro) srs.introduce(it.id, now() - SES.itemT);
  SES.i++;
  if (SES.s && it?.result && timeUp()) { finishSession(root); return; }   // 9.11: by clean time, after an answered item
  render(root); window.scrollTo(0, 0);
}

// test access (Р31, 14.2.1): what is on the screen and the index of the right option
function testHook(root) {
  setTestHook({
    current() {
      if (!SES || SES.over) return null;
      const it = SES.items[SES.i];
      if (!it) return null;
      if (it.intro) return { kind: 'intro', id: it.id, correct: null };
      if (it.t === 'q') { const q = D.q.get(it.id); return { kind: 'q', id: it.id, correct: it.order ? it.order.indexOf(q.a) : null, answered: !!it.result }; }
      return { kind: 'card', id: it.id, correct: it.opts ? it.opts.findIndex((o) => o.ok) : null, answered: !!it.result, again: !!it.again };
    },
    answer(ok = true) {
      if (!SES || SES.over) return false;
      let it = SES.items[SES.i];
      if (it && (it.result || it.intro)) { advance(root); if (SES.over) return 'end'; it = SES.items[SES.i]; if (it?.intro) return 'intro'; }
      if (!it) return false;
      if (it.intro) { advance(root); return 'intro'; }
      const cur = this.current();
      const i = ok ? cur.correct : [0, 1, 2, 3].find((k) => k !== cur.correct && root.querySelector(`[data-opt="${k}"]`));
      answer(root, i);
      return cur.kind;
    },
  });
}

export function screen() {
  if (!SES) { go('today', true); return null; }
  return {
    title: SES.s ? 'Подход' : SES.title, html: '',
    mount(root) {
      render(root);
      testHook(root);
      root.addEventListener('click', (e) => {
        const o = e.target.closest('[data-opt]');
        if (o && !o.disabled) { answer(root, +o.dataset.opt); return; }
        if (e.target.closest('[data-idk]')) { answer(root, -1, true); return; }
        if (e.target.closest('[data-next]')) { advance(root); return; }
        if (e.target.closest('[data-why]')) {
          const it = SES.items[SES.i];
          if (it.t === 'q') whyQuestion(it.id); else whyCard(D.card.get(it.id));
          return;
        }
        if (e.target.closest('[data-again]')) { const { ids, title, size, kind, stage, tier, sub } = SES; startCards(ids, { title, size, kind, stage, tier, sub }); return; }
        if (e.target.closest('[data-next-session]')) { SES = null; startNorm({ kind: 'norm' }); return; }
        if (e.target.closest('[data-extra]')) { srs.addExtra(10, { refix: false }); SES = null; startNorm({ kind: 'extra' }); return; }
        if (e.target.closest('[data-act="quit"]')) {
          // «Закрыть»: everything answered is saved; an unfinished norm session lives in this tab («Продолжить подход»)
          if (SES.s && !SES.over && SES.i < SES.items.length && SES.items.slice(0, SES.i + 1).some((x) => x.result)) { srs.refresh().catch(() => {}); go('today'); return; }
          if (SES.s && !SES.over) { srs.dropSession(); SES = null; go('today'); return; }
          if (!SES.s && !SES.over && SES.stats.ok + SES.stats.bad > 0) { finishSession(root); return; }
          const back = SES.kind === 'stage' ? `stage/${SES.stage}${SES.tier != null ? `/${SES.tier}` : ''}` : SES.kind === 'topics' ? 'trainer/topics' : 'today';
          SES = null; go(back); return;
        }
        if (e.target.closest('[data-done], [data-act="done"]')) {
          const back = SES.kind === 'stage' ? `stage/${SES.stage}${SES.tier != null ? `/${SES.tier}` : ''}` : SES.kind === 'topics' ? 'trainer/topics' : 'today';
          SES = null; go(back);
        }
      });
      this.key = (e) => {
        if (e.target.closest('input, textarea')) return;
        const it = SES?.items[SES.i];
        if (!it || SES.over) return;
        if (/^[1-4]$/.test(e.key) && !it.result && !it.intro) { const o = root.querySelector(`[data-opt="${+e.key - 1}"]`); if (o) answer(root, +e.key - 1); }
        if (e.key === 'Enter') root.querySelector('[data-next]')?.click();
      };
      document.addEventListener('keydown', this.key);
    },
    unmount() { document.removeEventListener('keydown', this.key); setTestHook(null); },
  };
}
