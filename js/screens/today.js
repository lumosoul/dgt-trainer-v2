// «Сегодня» (11.3): dual chance (к экзамену with range + «если бы экзамен был сегодня»), one banner, the norm card
// (ring, composition chips, «Начать подход» / «Продолжить» / done + marginal value), the spiral route by tiers, quick
// actions (mock, errors, control), «Где теряются баллы» with training, the streak; special days (9.16, 11.3.3).
import { D } from '../data.js';
import { S, setSetting, dayStats } from '../store.js';
import * as srs from '../srs.js';
import { icon, STICKER50 } from '../icons.js';
import { esc, pl, plural, fmtDate, dayKey, parseDay, openModal, closeModal, toast, nowDate } from '../util.js';
import { head, banner, howSheet, prelimTag, prelimSheet, chapterTile } from '../ui.js';
import { nring, tiers, fmtMin } from '../charts.js';
import { startNorm, pendingSession, resume } from './run.js';
import { newDateSheet } from './plan.js';
import { examMinutes } from '../planner.js';
import { go } from '../main.js';

const pct = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
const shown = (r) => r.shown || (() => { const p = pct(r.p); return { p, lo: Math.min(p, pct(r.lo ?? r.p)), hi: Math.max(p, pct(r.hi ?? r.p)) }; })();
const errText = (e) => String((Math.round(Math.max(0, e) * 10) / 10).toFixed(1)).replace('.', ',');
let busy = false;
let marg = null;          // { key, v } — «Ещё 10 мин: +X п.п.» cached per state revision

// ------------------------------------------------------------------ head --
function headBlock(res, mode) {
  const exam = S.set.exam ? parseDay(S.set.exam) : null;
  if (mode.kind === 'passed') {
    return `<div class="stack g4"><span class="t14 muted b700">Экзамен сдан ${exam ? fmtDate(exam) : ''}</span><span class="t28">Поздравляем!</span></div>`;
  }
  const now = res?.now || (srs.getModel() ? srs.forecastNow() : null);
  const fc = res?.fc || null;
  const s = fc ? shown(fc) : null;
  const planned = mode.kind === 'plan' || mode.kind === 'offDay';
  const label = planned && exam ? `Шанс сдать к ${fmtDate(exam)}` : 'Шанс сдать';
  let pill;
  if (!exam) pill = `<a class="pill" href="#plan">${icon('calendar')}Дата экзамена</a>`;
  else if (mode.kind === 'examToday') pill = `<span class="pill">${icon('calendar')}Экзамен сегодня</span>`;
  else if (mode.kind === 'outcome') pill = `<span class="pill">${icon('calendar')}Дата прошла</span>`;
  else if (S.set.examGuess) pill = `<a class="pill" href="#plan">${icon('calendar')}Дата ≈ ${fmtDate(exam)}</a>`;
  else pill = `<a class="pill" href="#plan">${icon('calendar')}До экзамена ${pl(mode.Nreal, ['день', 'дня', 'дней'])}</a>`;
  const p = s ? s.p : null;
  const full = p == null ? 0 : Math.floor(p / 10), part = p == null ? 0 : (p % 10) * 10;
  const segs = Array.from({ length: 10 }, (_, k) => (k < full ? '<i style="background:var(--acc)"></i>'
    : k === full && part ? `<i style="background:linear-gradient(90deg,var(--acc) ${part}%,rgba(255,255,255,.16) ${part}%)"></i>` : '<i></i>')).join('');
  const ready = srs.getModel() ? srs.readyStatus() : null;
  const tags = [];
  if (now?.prelim) tags.push(prelimTag());
  if (ready?.ready) tags.push('<span class="tag acc"><span>Готов к экзамену ✓</span></span>');
  const stale = busy || res?.stale || !res;
  return `<div class="row between" style="align-items:flex-end; gap:0 12px; flex-wrap:wrap">
      <div class="stack" style="gap:2px"><span class="t14 muted b700">${label}</span>
        <span class="row g8" style="align-items:baseline"><span class="t44 num">${p == null ? '—' : p}<span style="font-size:28px;color:var(--acc)">%</span></span>
        ${s && (s.lo !== s.p || s.hi !== s.p) ? `<span class="t16 muted num">${s.lo}–${s.hi}%</span>` : ''}</span></div>
      <span style="margin-bottom:12px">${pill}</span>
    </div>
    <div class="stack g8">
      <div class="seg" aria-label="Шанс сдать ${p ?? 0}%">${segs}</div>
      <div class="row between t12 muted" style="gap:4px 12px; flex-wrap:wrap"><span style="white-space:nowrap" class="num">${planned ? `Если бы экзамен был сегодня: ${now ? pct(now.p) : '—'}%` : 'Сейчас, по вашим ответам'}</span>
        <button class="t12 muted hit" type="button" data-how style="min-height:24px">Как считается?</button></div>
      ${tags.length || stale ? `<div class="row g8" style="flex-wrap:wrap">${tags.join('')}<span class="t12 dim" id="t-upd"${stale ? '' : ' hidden'}>обновляется…</span></div>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- banner --
function bannerBlock(res) {
  const b = srs.todayBanner(res);
  if (!b) return '';
  const ic = { short: 'warn', replan: 'chart', clarify: 'calendar', real: 'info', diag: 'target', import: 'sync' }[b.kind] || 'info';
  const PRIMARY = new Set(['take', 'clarify', 'real', 'diag', 'import', 'plan']);
  const actions = (b.actions || []).map((a) => ({ ...a, primary: PRIMARY.has(a.act) }));
  return banner({ ic, text: b.text, actions, more: b.more || null, close: b.kind !== 'short', attr: `data-banner="${b.kind}"` });
}

// ------------------------------------------------------------- norm card --
function sessLabel() { return S.set.sess ? `${S.set.sess} мин` : 'до конца нормы'; }
function chipsOf(n) {
  const c = n.chips, out = [];
  const rev = (c.rev || 0) + (c.early || 0);
  if (rev) out.push(pl(rev, ['повторение', 'повторения', 'повторений']));
  if (c.fresh) out.push(`${c.fresh} ${plural(c.fresh, ['новая', 'новых', 'новых'])}`);
  if (c.err) out.push(pl(c.err, ['ошибка', 'ошибки', 'ошибок']));
  if (c.q) out.push(pl(c.q, ['вопрос', 'вопроса', 'вопросов']));
  if (c.exam) out.push(c.exam === 'ctl' ? 'контрольный экзамен' : 'пробный экзамен');
  return out;
}
function marginal() {
  const key = `${S.rev}|${dayKey()}|${srs.minutesPlanned()}`;
  if (marg && marg.key === key) return marg.v;
  let v = null;
  try { v = srs.marginalToday(); } catch (e) { console.error(e); }
  marg = { key, v };
  return v;
}
const heroWrap = (inner, sticker = true) => `<div class="hero" id="t-norm">${sticker ? STICKER50 : ''}${inner}</div>`;
const title2 = (a, b, sub = '', big = 't28') => `<div class="stack t-ttl" style="gap:2px"><span class="t14 b800 acc">${a}</span>${b ? `<span class="${big} num">${b}</span>` : ''}${sub}</div>`;
const ofNorm = (a, b) => `${Math.floor(a)} из ${Math.round(b)} мин`;

function normCard(res, mode) {
  if (mode.kind === 'examToday') {
    const f = res?.fc || srs.forecastNow();
    const s = shown(f);
    return heroWrap(`${title2(`Сегодня экзамен в ${S.set.examTime || '09:00'}`, '', `<span class="t16 num">Шанс сдать: ${s.p}%${s.lo !== s.hi ? ` (${s.lo}–${s.hi}%)` : ''}</span>`)}
      <p class="t14 muted">Возьмите документ (DNI/NIE или паспорт) и приходите заранее. Читайте вопрос до конца: ловушки — в последних словах. Можно ошибиться 3 раза — одна ошибка не повод для паники. Не уверены — исключите явно неверные варианты</p>
      <button class="btn primary wide" type="button" data-warmup>Разминка 10 минут${icon('arrow')}</button>
      ${dayStats().answers ? '<p class="t14 b800 acc">Удачи! Вы готовились по плану</p>' : ''}`);
  }
  if (mode.kind === 'outcome') {
    return heroWrap(`${title2('Дата экзамена прошла', 'Как прошёл экзамен?')}
      <div class="stack g8"><button class="btn primary wide" type="button" data-outcome="pass">Сдал(а)</button>
      <div class="btns"><button class="btn soft" type="button" data-outcome="fail">Не сдал(а)</button><button class="btn soft" type="button" data-outcome="moved">Экзамен перенесли</button></div></div>`, false);
  }
  if (mode.kind === 'passed') {
    return heroWrap(`${title2('Свободный режим', 'Поздравляем — экзамен сдан!')}
      <p class="t14 muted">Тесты, тренажёр и учебник работают как раньше. Если понадобится снова — назначьте новую дату</p>
      <button class="btn soft wide" type="button" data-newdate>Новая дата экзамена</button>`, false);
  }
  if (mode.kind === 'none') {
    return heroWrap(`${title2('Норма на сегодня', '', '<span class="t20">Назначьте дату экзамена</span>')}
      <p class="t14 muted">Приложение рассчитает, сколько заниматься, чтобы шанс сдать был максимальным</p>
      <a class="btn primary wide" href="#plan">Открыть план${icon('arrow')}</a>`);
  }
  if (mode.kind === 'noStudy') {
    return heroWrap(`${title2('Норма на сегодня', '', '<span class="t20">Нет учебных дней</span>')}
      <p class="t14 muted">До экзамена нет учебных дней по вашему расписанию. Включите хотя бы один день</p>
      <a class="btn primary wide" href="#plan">Дни занятий${icon('arrow')}</a>`);
  }
  if (mode.kind === 'offDay' && !(res?.norm?.spent > 0) && !pendingSession()) {
    const mv = marginal();
    return heroWrap(`${title2('Выходной по плану', '', '<span class="t22">Сегодня по плану отдых</span>')}
      ${mv?.pp != null ? `<p class="t14 muted">Ещё 10 мин: +${String(mv.pp).replace('.', ',')} п.п. к шансу</p>` : '<p class="t14 muted">Отдых тоже часть подготовки</p>'}
      <button class="btn soft wide" type="button" data-extra>Всё равно позаниматься · 10 мин</button>`);
  }
  const n = res?.norm || srs.normStatus();
  const pend = pendingSession();
  const budget = Math.round(srs.sessionBudget() / 60);
  const cons = mode.consolidation ? '<span class="t12 muted">Закрепление: новых карточек нет</span>' : '';
  const sessLink = `<button class="link" type="button" data-sess style="align-self:flex-start; margin-top:-8px">Подход: ${sessLabel()} ▾</button>`;
  if (!n) {
    return heroWrap(`<div class="row g16">${nring({ spent: 0, norm: 0 })}${title2('Норма на сегодня', '…', '<span class="t14 muted">считаю план…</span>')}</div>
      <button class="btn primary wide" type="button" data-start>Начать подход · ${fmtMin(budget)}${icon('arrow')}</button>${sessLink}`);
  }
  const spentMin = n.spent / 60, normMin = n.normSec / 60;
  const ring = nring({ spent: spentMin, norm: normMin, done: n.done });
  if (n.done && !pend) {
    const mv = marginal();
    return heroWrap(`<div class="row g16">${ring}${title2('Норма выполнена ✓', fmtMin(spentMin), `<span class="t14 muted">сегодня</span>${cons}`)}</div>
      ${mv?.pp != null ? `<p class="t14 b700">Ещё 10 мин: +${String(mv.pp).replace('.', ',')} п.п. к шансу</p>
        <button class="btn primary wide" type="button" data-extra>Ещё 10 минут${icon('arrow')}</button>`
        : '<p class="t14 muted">Сегодня сделано всё полезное. Отдыхайте: сон тоже часть подготовки</p>'}`);
  }
  const chips = chipsOf(n);
  const quotasLeft = ['rev', 'fresh', 'err', 'q', 'early'].some((k) => n.chips[k] > 0);
  const chipRow = chips.length ? `<div class="row g8" style="flex-wrap:wrap">${chips.map((c) => `<span class="chip">${c}</span>`).join('')}</div>` : '';
  if (!pend && !quotasLeft && n.examPending) {
    const ex = n.exam === 'ctl' && srs.controlAvailable().ok ? 'ctl' : 'mock';
    const exName = ex === 'ctl' ? 'Контрольный экзамен' : 'Пробный экзамен';
    return heroWrap(`<div class="row g16">${ring}${title2('Норма на сегодня', ofNorm(spentMin, normMin), `<span class="t14 b700">Осталось: ${exName.toLowerCase()}</span>${cons}`, 't22')}</div>
      <button class="btn primary wide" type="button" data-take-exam="${ex}">${exName} · ≈ ${fmtMin(examMinutes(srs.costs()))}${icon('arrow')}</button>`);
  }
  if (!pend && (n.queueEmpty || (!quotasLeft && n.spent >= 30))) {
    return heroWrap(`<div class="row g16">${ring}${title2('Норма на сегодня', ofNorm(spentMin, normMin), `<span class="t14 b700">На сегодня всё полезное сделано</span>${cons}`, 't22')}</div>
      <a class="btn primary wide" href="#exam/mock/exam">Пробный экзамен${icon('arrow')}</a>`);
  }
  const started = n.spent >= 30;
  const head2 = started ? title2('Норма на сегодня', ofNorm(spentMin, normMin), `<span class="t14 muted">осталось ≈ ${fmtMin(Math.max(1, Math.ceil(n.leftSec / 60)))}</span>${cons}`, 't22')
    : title2('Норма на сегодня', fmtMin(normMin), `${cons}`);
  const btn = pend ? `<button class="btn primary wide" type="button" data-resume>Продолжить подход${icon('arrow')}</button>`
    : `<button class="btn primary wide" type="button" data-start>${started ? 'Следующий подход' : 'Начать подход'} · ${fmtMin(budget)}${icon('arrow')}</button>`;
  return heroWrap(`<div class="row g16">${ring}${head2}</div>${chipRow}${btn}${sessLink}`);
}

// ----------------------------------------------------------------- route --
function routeBlock(L) {
  const tp = srs.tierProgress(L);
  const cur = srs.routeNow(L);
  const rows = tp.tiers.map((t) => ({
    name: t.name, right: `${Math.floor(t.pct * 100)}%`, pct: t.pct,
    state: t.n && t.learned === t.n ? 'done' : t.inPlan === 'none' ? 'out' : cur && cur.tier === t.t ? 'cur' : '',
  }));
  const box = `<div class="box">${tiers(rows)}</div>`;
  if (!cur) {
    return `<section class="stack g12"><div class="section-h"><h2 class="t22">Маршрут</h2><a class="link" href="#plan">План${icon('chev')}</a></div>${box}
      <a class="item" href="#exam/mock/exam"><span class="tile amber">${icon('target')}</span><span class="grow stack"><span class="t16 b800">Экзаменационная подготовка</span>
      <span class="t14 muted">Маршрут выучен. Пробные экзамены и зачистка банка.</span></span><span class="chev">${icon('chev')}</span></a></section>`;
  }
  const st = D.stage.get(cur.stage);
  const prev = cur.prev ? D.stage.get(cur.prev.stage) : null, next = cur.next ? D.stage.get(cur.next.stage) : null;
  const f = cur.cards ? cur.learned / cur.cards : 0;
  const circ = 2 * Math.PI * 38, dash = Math.max(0.02, f) * circ;
  const prevDone = cur.prev && cur.prev.learned >= cur.prev.n;
  return `<section class="stack g12">
    <div class="section-h"><h2 class="t22">Маршрут</h2><a class="link" href="#plan">План${icon('chev')}</a></div>${box}
    <a class="route" href="#stage/${cur.stage}/${cur.tier}" aria-label="${esc(`${cur.tierName}, этап ${cur.stage}: ${st?.t || ''}`)}">
      <svg class="road" viewBox="0 0 390 236" preserveAspectRatio="none" aria-hidden="true">
        <path d="M100 36 C100 96 290 56 290 116 C290 176 100 136 100 196" fill="none" stroke="var(--track)" stroke-width="30" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
        <path d="M100 36 C100 96 290 56 290 116 C290 176 100 136 100 196" fill="none" stroke="var(--dash)" stroke-width="2.5" stroke-dasharray="10 12" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      </svg>
      <span class="node done" style="left:calc(25.64% - 28px); top:8px">${icon(prev && !prevDone ? 'bolt' : 'check')}</span>
      <span class="lbl" style="left:calc(25.64% + 44px); top:17px"><span class="t12 muted">${prev ? `Этап ${prev.n} · ${prevDone ? 'пройден' : 'начат'}` : `${cur.tierName} · старт`}</span><span class="t16 b800">${esc(prev ? prev.s : 'Начало витка')}</span></span>
      <span class="cur" style="left:calc(74.36% - 42px); top:74px">
        <svg class="ring" viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="38" fill="none" stroke="var(--line)" stroke-width="6"/><circle cx="42" cy="42" r="38" fill="none" stroke="var(--acc)" stroke-width="6" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 42 42)"/></svg>
        <span class="core">${icon('bolt')}</span></span>
      <span class="lbl r" style="right:calc(25.64% + 58px); top:116px; transform:translateY(-50%)"><span class="t12 b800 acc">${cur.tierName} · этап ${cur.stage} · сейчас</span><span class="t20">${esc(st?.s || '')}</span><span class="t14 muted">${cur.learned} из ${pl(cur.cards, ['карточки', 'карточек', 'карточек'])}</span></span>
      ${next ? `<span class="node lock" style="left:calc(25.64% - 28px); top:168px">${icon('lock')}</span>
      <span class="lbl" style="left:calc(25.64% + 44px); top:177px"><span class="t12 dim">Этап ${next.n}</span><span class="t16 b800 dim">${esc(next.s)}</span></span>` : ''}
    </a></section>`;
}

// ---------------------------------------------------------------- quick --
function quickBlock(mode) {
  const errs = srs.errorIds().length;
  const ctl = mode.kind === 'plan' || mode.kind === 'offDay' ? srs.controlSuggested() : false;
  const ca = srs.controlAvailable();
  return `<div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px">
    <a class="item" href="#exam/mock/exam" style="flex-direction:column; align-items:flex-start; gap:12px">
      <span class="tile" style="background:var(--acc); color:var(--on-acc)">${icon('timer')}</span><span class="stack"><span class="t16 b800">Пробный экзамен</span><span class="t14 muted">30 вопросов · 30 мин</span></span></a>
    <a class="item" href="${errs ? '#exam/errors/train' : '#tests'}" style="flex-direction:column; align-items:flex-start; gap:12px">
      <span class="tile gray">${icon('repeat')}</span><span class="stack"><span class="t16 b800">Ошибки${errs ? ` (${errs})` : ''}</span><span class="t14 muted">${errs ? 'Разобрать и закрепить' : 'Ошибок пока нет'}</span></span></a>
    ${ctl ? `<button class="item" type="button" data-control style="grid-column:1 / -1">
      <span class="tile gray">${icon('target')}</span><span class="grow stack"><span class="t16 b800">Контрольный экзамен</span><span class="t14 muted">30 новых для вас вопросов · в резерве ${ca.n}</span></span><span class="chev">${icon('chev')}</span></button>` : ''}
  </div>`;
}

// ------------------------------------------------------------- losses --
function lossBlock(res) {
  if (!srs.getModel()) return '';
  const fc = res?.fc && !res.fc.asNow ? res.fc : null;
  const rows = srs.chapterLosses(fc || undefined).slice(0, 3);
  const max = Math.max(0.01, ...rows.map((r) => r.exam));
  return `<section class="stack g12"><div class="stack g4"><h2 class="t22">Где теряются баллы</h2>
    <p class="t14 muted">ожидаемые ошибки на экзамене ${fc ? 'по плану' : 'сейчас'}</p></div>
    <div class="list">${rows.map((r) => {
      const ch = D.chapter.get(r.id);
      return `<div class="item loss">${ch ? chapterTile(ch) : ''}<span class="grow stack g4"><span class="t16 b800">${esc(ch ? ch.t[1] : r.id)}</span>
        <span class="t14 muted num">≈ ${errText(r.exam)} из 30</span><span class="bar thin"><i style="width:${Math.round((r.exam / max) * 100)}%"></i></span></span>
        <button class="btn soft none" type="button" data-train="${esc(r.id)}">Тренировать</button></div>`;
    }).join('')}</div></section>`;
}

// ---------------------------------------------------------------- streak --
function streakBlock() {
  const n = srs.streak();
  const off = new Set(S.set.off || []);
  const cells = [];
  const d = nowDate();
  const start = new Date(d); start.setDate(start.getDate() - 27);
  for (let k = 0; k < 28; k++) {
    const x = new Date(start); x.setDate(start.getDate() + k);
    const key = dayKey(x);
    const on = !!(S.days[key] && (S.days[key][0] || S.days[key][1]));
    cells.push(`<i class="${on ? 'on' : off.has(x.getDay()) ? 'off' : ''}${key === dayKey(d) ? ' today' : ''}" title="${key}"></i>`);
  }
  return `<section class="box stack g16"><div class="row between"><span class="row g8"><span class="acc" style="width:20px;height:20px;display:inline-block">${icon('flame')}</span>
    <span class="t16 b800">${n ? pl(n, ['день', 'дня', 'дней']) + ' подряд' : 'Серия дней'}</span></span><span class="t12 dim">4 недели</span></div>
    <div class="cal" aria-label="Дни занятий за 4 недели">${cells.join('')}</div></section>`;
}

function html() {
  const res = srs.lastResult();
  const mode = srs.dayMode();
  const L = res?.fc?.L ?? S.plan.today?.L ?? 1;
  const free = mode.kind === 'passed';
  return `${head({ body: headBlock(res, mode) })}
  <div class="wrap page stack g24" style="padding-top:24px">
    ${['plan', 'offDay', 'noStudy', 'none'].includes(mode.kind) ? bannerBlock(res) : ''}
    ${normCard(res, mode)}
    ${routeBlock(L)}
    ${quickBlock(mode)}
    ${free ? '' : lossBlock(res)}
    ${streakBlock()}
  </div>`;
}

function sessSheet(onDone) {
  const opts = [[5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30'], [0, 'до конца нормы']];
  const m = openModal(`<div class="stack g16"><h2 class="t22">Длина подхода</h2>
    <div class="seg-ctl wrap8" role="group" aria-label="Длина подхода">${opts.map(([v, t]) => `<button type="button" data-len="${v}" aria-pressed="${(S.set.sess ?? 15) === v}">${t}</button>`).join('')}</div>
    <p class="t14 muted">Подход заканчивается, когда выйдет время. Норма дня от этого не меняется.</p></div>`, { label: 'Длина подхода' });
  m.addEventListener('click', (e) => {
    const b = e.target.closest('[data-len]');
    if (b) { setSetting('sess', +b.dataset.len); closeModal(); onDone(); }
  });
}

export function screen() {
  let offs = [];
  return {
    nav: 'today', title: 'Сегодня', html: html(),
    mount(root) {
      const rerender = () => { const y = window.scrollY; root.innerHTML = html(); window.scrollTo(0, y); };
      offs = [
        srs.on('update', () => { busy = false; rerender(); }),
        srs.on('busy', (b) => { busy = b; const t = root.querySelector('#t-upd'); if (t) t.hidden = !b; }),
      ];
      srs.refresh({ today: true }).catch(() => {});
      root.addEventListener('click', (e) => {
        if (e.target.closest('[data-how]')) { howSheet(); return; }
        if (e.target.closest('[data-prelim]')) { prelimSheet(); return; }
        if (e.target.closest('[data-start]')) { startNorm({ kind: 'norm' }); return; }
        if (e.target.closest('[data-resume]')) { resume(); return; }
        if (e.target.closest('[data-extra]')) { srs.addExtra(10, { refix: false }); startNorm({ kind: 'extra', sub: srs.dayMode().kind === 'offDay' ? 'Сегодня · 10 минут' : undefined }); return; }
        if (e.target.closest('[data-warmup]')) { startNorm({ kind: 'warmup' }); return; }
        if (e.target.closest('[data-sess]')) { sessSheet(rerender); return; }
        const tr = e.target.closest('[data-train]');
        if (tr) { startNorm({ kind: 'chapter', chapter: tr.dataset.train }); return; }
        const ex = e.target.closest('[data-take-exam]');
        if (ex) { if (ex.dataset.takeExam === 'ctl') controlSheet(); else go('exam/mock/exam'); return; }
        if (e.target.closest('[data-control]')) { controlSheet(); return; }
        const oc = e.target.closest('[data-outcome]');
        if (oc) {
          const r = oc.dataset.outcome;
          if (r === 'pass') { srs.recordOutcome('pass'); srs.refresh().catch(() => {}); rerender(); return; }
          newDateSheet({ note: r === 'fail' ? 'Ничего страшного: прогресс сохранён, план пересчитаем под новую дату' : 'Укажите новую дату — план пересчитается', onSave: (d) => { srs.recordOutcome(r, d); srs.refresh({ force: true }).catch(() => {}); rerender(); } });
          return;
        }
        if (e.target.closest('[data-newdate]')) { newDateSheet({ onSave: (d) => { srs.setExam(d); srs.refresh({ force: true }).catch(() => {}); rerender(); } }); return; }
        const ba = e.target.closest('[data-bact]');
        if (ba) bannerAction(ba, root, rerender);
      });
    },
    unmount() { offs.forEach((f) => f()); },
  };
}

function bannerAction(btn, root, rerender) {
  const kind = btn.closest('[data-banner]')?.dataset.banner;
  const act = btn.dataset.bact;
  if (act === 'close') {
    if (kind === 'replan') srs.closeMessage();
    else if (kind === 'diag') setSetting('diagAsked', true);
    else if (kind === 'import') setSetting('v1Asked', true);
    else if (kind === 'real') setSetting('realAsked', true);
    else if (kind === 'clarify') setSetting('examAsked', S.set.exam);
    rerender(); return;
  }
  if (act === 'take') { toast(srs.takeCatchUp(+btn.dataset.c)); srs.refresh().catch(() => {}); rerender(); return; }
  if (act === 'plan') { srs.closeMessage(); go('plan'); return; }
  if (act === 'clarify') {
    newDateSheet({ title: 'Уточните дату экзамена', onSave: (d) => { srs.setExam(d, { guess: false }); setSetting('examAsked', d); srs.refresh({ force: true }).catch(() => {}); rerender(); } });
    return;
  }
  if (act === 'keep') { setSetting('examAsked', S.set.exam); rerender(); return; }
  if (act === 'real') { setSetting('real', true); setSetting('realAsked', true); rerender(); return; }
  if (act === 'notReal') { setSetting('realAsked', true); rerender(); return; }
  if (act === 'diag') { go('exam/diag/train'); return; }
  if (act === 'later') { setSetting('diagAsked', true); rerender(); return; }
  if (act === 'import') { const r = srs.importFromV1(); setSetting('v1Asked', true); toast(r.toast); srs.refresh({ force: true }).catch(() => {}); rerender(); return; }
  if (act === 'noImport') { setSetting('v1Asked', true); rerender(); }
}

// «Контрольный экзамен» sheet (11.8.4, 12.3): «Не сейчас» / «Начать»
export function controlSheet() {
  const ca = srs.controlAvailable();
  if (!ca.ok) { toast(`Резерв исчерпан: осталось ${pl(ca.n, ['вопрос', 'вопроса', 'вопросов'])}`); return; }
  const m = openModal(`<div class="stack g16"><h2 class="t22">Контрольный экзамен</h2>
    <p class="t16 b600 muted">30 вопросов, которых вы ещё ни разу не видели. Только так можно честно проверить, что вы знаете правила, а не помните ответы. 30 минут, ответы в конце. После экзамена эти вопросы станут обычными</p>
    <div class="btns"><button class="btn ghost" type="button" data-no>Не сейчас</button><button class="btn primary" type="button" data-go>Начать</button></div></div>`, { label: 'Контрольный экзамен' });
  m.addEventListener('click', (e) => {
    if (e.target.closest('[data-no]')) closeModal();
    if (e.target.closest('[data-go]')) { closeModal(); go('exam/ctl/exam'); }
  });
}
