// «План» (#plan, 11.4): curve «минуты → шанс» with «вы» / «рекомендуем», phases, day calendar, route composition by
// tiers and the plan settings. The settings block (planSettingsHtml / bindPlanSettings) is shared with «Настройки»
// (11.12) and the «Новая дата» sheet (11.13) with «Сегодня».
import { S, setSetting, dayStats } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, plural, fmtDate, dayKey, parseDay, openModal, closeModal, toast } from '../util.js';
import { top, banner, howSheet, whySkippedSheet, fmtShare, prelimTag, prelimSheet } from '../ui.js';
import { pchart, phases, days as daysGrid, fmtMin } from '../charts.js';

const WD = [['Пн', 1], ['Вт', 2], ['Ср', 3], ['Чт', 4], ['Пт', 5], ['Сб', 6], ['Вс', 0]];
const WD_SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
const PRESETS = [15, 30, 45, 60, 90, 120, 180, 240];
const SESS = [[5, '5'], [10, '10'], [15, '15'], [20, '20'], [30, '30'], [0, 'до конца']];
const R_OPTS = [0.85, 0.88, 0.9, 0.92, 0.95];
const pctOf = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
const rangeStr = (s) => `${s.p}% (${s.lo}–${s.hi}%)`;
const shownOf = (r) => { const p = pctOf(r.p); let lo = pctOf(r.lo ?? r.p), hi = pctOf(r.hi ?? r.p); if (lo > p) lo = p; if (hi < p) hi = p; return { p, lo, hi }; };
export const fmtRange = (r) => rangeStr(r.shown || shownOf(r));
const addDaysKey = (n) => { const d = parseDay(dayKey()); d.setDate(d.getDate() + n); return dayKey(d); };

// ------------------------------------------------------------- plan settings --
// 11.4 p. 5 / 11.12 p. 1: date (+ «Не знаю»), time, minutes («Как рекомендовано» / own: presets + field), days, session.
export function planSettingsHtml({ ret = false, rec = srs.recommendation() } = {}) {
  const fixed = S.set.minMode === 'fixed';
  const study = (d) => !(S.set.off || []).includes(d);
  return `<div class="box stack g16 psets">
    <div class="field"><span class="t14 b700">Дата экзамена${S.set.examGuess ? ' <span class="muted">· примерно</span>' : ''}</span>
      <span class="row g8"><input class="input" style="flex:1 1 auto; min-width:0" type="date" id="ps-date" value="${esc(S.set.exam || '')}" min="${addDaysKey(1)}">
      <button class="btn soft none" type="button" data-ps-unknown>Не знаю</button></span></div>
    <label class="field"><span class="t14 b700">Время экзамена</span><input class="input" type="time" id="ps-time" value="${esc(S.set.examTime || '09:00')}" style="max-width:160px"></label>
    <div class="field" role="radiogroup" aria-label="Минут в день"><span class="t14 b700">Минут в день</span>
      <button class="item" type="button" role="radio" aria-checked="${!fixed}" data-ps-rec><span class="radio"></span>
        <span class="grow t16 b800">Как рекомендовано${rec ? ` · ${fmtMin(rec.rec)}` : ''}</span></button>
      <button class="item" type="button" role="radio" aria-checked="${fixed}" data-ps-fixed><span class="radio"></span>
        <span class="grow t16 b800">Своё${fixed ? ` · ${fmtMin(S.set.min)}` : ''}</span></button>
      ${minutesPicker()}
    </div>
    <div class="field"><span class="t14 b700">Дни занятий</span>
      <div class="wdc"><div class="opts-inline wd" role="group" aria-label="Дни занятий">${WD.map(([t, d]) => `<button type="button" data-ps-wd="${d}" aria-pressed="${study(d)}">${t}</button>`).join('')}</div></div></div>
    <div class="field"><span class="t14 b700">Длина подхода</span>
      <div class="slc"><div class="seg-ctl sl" role="group" aria-label="Длина подхода">${SESS.map(([v, t]) => `<button type="button" data-ps-sess="${v}" aria-pressed="${(S.set.sess ?? 15) === v}">${t}</button>`).join('')}</div></div></div>
    ${ret ? `<div class="field"><span class="t14 b700">Целевая вероятность памяти</span>
      <div class="seg-ctl" role="group" aria-label="Целевая вероятность памяти">${R_OPTS.map((r) => `<button type="button" data-ps-ret="${r}" aria-pressed="${S.set.ret === r}">${String(r.toFixed(2)).replace('.', ',')}</button>`).join('')}</div>
      <span class="t14 muted">Выше — чаще повторения и надёжнее память; ниже — меньше повторений. По умолчанию 0,90</span></div>` : ''}
  </div>`;
}
// presets (two rows of 4, 11.1) + own value 5…1 440 (outside → amber outline, «От 5 до 1 440 минут»; > 450 → 12.4)
export function minutesPicker() {
  const fixed = S.set.minMode === 'fixed';
  const own = fixed && !PRESETS.includes(S.set.min) ? S.set.min : '';
  return `<div class="opts-inline even" role="group" aria-label="Минут в день">${PRESETS.map((m) => `<button type="button" data-ps-min="${m}" aria-pressed="${fixed && S.set.min === m}">${m}</button>`).join('')}</div>
    <label class="row g12"><span class="t14 b700 grow">Своё значение</span>
      <input class="input num-in" id="ps-own" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="${own}" aria-label="Своё значение, минут в день"><span class="t14 b700 muted">мин</span></label>
    <p class="t14 muted" id="ps-own-msg"${fixed && S.set.min > 450 ? '' : ' hidden'}>${fixed && S.set.min > 450 ? WARN450 : ''}</p>`;
}
export const WARN450 = 'Больше 7,5 ч в день обычно уже не помогает: растут ошибки, падает запоминание, страдает сон. Расчёт учитывает только время, которое реально приносит пользу';

// bindPlanSettings(root, onChange(kind)) — kind: 'exam' | 'time' | 'min' | 'off' | 'sess' | 'ret'
export function bindPlanSettings(root, onChange) {
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'ps-date' && t.value) {
      if (t.value <= dayKey()) { toast('Выберите дату позже сегодняшней'); t.value = S.set.exam || ''; return; }
      srs.setExam(t.value, { guess: false }); setSetting('realAsked', false); onChange('exam');
    }
    if (t.id === 'ps-time' && /^\d{2}:\d{2}$/.test(t.value)) { setSetting('examTime', t.value); srs.invalidate(); onChange('time'); }
    if (t.id === 'ps-own') ownValue(root, t, true, onChange);
  });
  root.addEventListener('input', (e) => { if (e.target.id === 'ps-own') ownValue(root, e.target, false, onChange); });
  root.addEventListener('keydown', (e) => { if (e.target.id === 'ps-own' && e.key === 'Enter') { e.preventDefault(); ownValue(root, e.target, true, onChange); } });
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-ps-unknown]')) { srs.examUnknown(); onChange('exam'); return; }
    if (e.target.closest('[data-ps-rec]')) { if (S.set.minMode !== 'rec') { srs.setMinutes('rec'); onChange('min'); } return; }
    if (e.target.closest('[data-ps-fixed]')) { if (S.set.minMode !== 'fixed') { srs.setMinutes(S.set.min || 45); onChange('min'); } return; }
    const mn = e.target.closest('[data-ps-min]');
    if (mn) { srs.setMinutes(+mn.dataset.psMin); onChange('min'); return; }
    const wd = e.target.closest('[data-ps-wd]');
    if (wd) {
      const d = +wd.dataset.psWd, off = new Set(S.set.off || []);
      if (off.has(d)) off.delete(d); else off.add(d);
      if (!srs.setDaysOff([...off])) { toast('Оставьте хотя бы один день занятий'); return; }
      onChange('off'); return;
    }
    const ss = e.target.closest('[data-ps-sess]');
    if (ss) { setSetting('sess', +ss.dataset.psSess); onChange('sess'); return; }
    const rt = e.target.closest('[data-ps-ret]');
    if (rt) { setSetting('ret', +rt.dataset.psRet); srs.invalidate(); onChange('ret'); }
  });
}
function ownValue(root, input, commit, onChange) {
  const raw = input.value.replace(/\D/g, '');
  if (raw !== input.value) input.value = raw;
  const msg = root.querySelector('#ps-own-msg');
  const n = +raw;
  const bad = raw !== '' && !(n >= 5 && n <= 1440);
  input.classList.toggle('bad', bad);
  if (msg) {
    msg.hidden = !(bad || n > 450);
    msg.textContent = bad ? 'От 5 до 1 440 минут' : n > 450 ? WARN450 : '';
  }
  if (commit && raw !== '' && !bad && !(S.set.minMode === 'fixed' && S.set.min === n)) { srs.setMinutes(n); onChange('min'); }
}

// «Новая дата» (11.13): date + quick chips, «Сохранить». onSave(dateKey).
export function newDateSheet({ title = 'Новая дата экзамена', note = '', onSave }) {
  const chips = [[7, 'через 1 нед'], [14, '2 нед'], [28, '4 нед'], [56, '8 нед']];
  const m = openModal(`<div class="stack g16"><h2 class="t22">${esc(title)}</h2>${note ? `<p class="t16 b600 muted">${esc(note)}</p>` : ''}
    <input class="input" type="date" id="nd-date" min="${addDaysKey(1)}" value="">
    <div class="opts-inline">${chips.map(([n, t]) => `<button type="button" data-nd="${n}">${t}</button>`).join('')}</div>
    <button class="btn primary wide" type="button" data-nd-save disabled>Сохранить</button></div>`, { label: title });
  const inp = m.querySelector('#nd-date'), save = m.querySelector('[data-nd-save]');
  const sync = () => { save.disabled = !(inp.value && inp.value > dayKey()); };
  inp.addEventListener('input', sync); inp.addEventListener('change', sync);
  m.addEventListener('click', (e) => {
    const c = e.target.closest('[data-nd]');
    if (c) { inp.value = addDaysKey(+c.dataset.nd); m.querySelectorAll('[data-nd]').forEach((b) => b.setAttribute('aria-pressed', String(b === c))); sync(); }
    if (e.target.closest('[data-nd-save]') && inp.value) { closeModal(); onSave(inp.value); }
  });
}

// --------------------------------------------------------------- the screen --
function examSub(c) {
  if (!S.set.exam) return 'Дата экзамена не выбрана';
  const d = fmtDate(parseDay(S.set.exam));
  if (c.status === 'today') return `Экзамен сегодня · ${d}`;
  if (c.status === 'past') return `Экзамен был ${d}`;
  return `Экзамен ${S.set.examGuess ? '≈ ' : ''}${d} · через ${pl(c.Nreal, ['день', 'дня', 'дней'])}`;
}

function curveBlock(res, busy) {
  const rec = res?.rec || srs.recommendation();
  const fc = res?.fc && !res.fc.asNow ? res.fc : null;
  const fixed = S.set.minMode === 'fixed';
  const m = srs.minutesPlanned();
  let recLine = '';
  if (rec) {
    let rp = fc && !fixed ? fc : null;
    if (!rp) { try { rp = srs.planForecast({ m: rec.rec }); } catch { rp = null; } }
    recLine = `Рекомендуем: ${fmtMin(rec.rec)} → ${rp ? fmtRange(rp) : `${pctOf(rec.Pmax)}%`}`;
  }
  return `<section class="stack g12${busy ? ' recalc' : ''}" id="pl-curve">
    <div class="box">${pchart(rec?.points, { you: fixed ? m : rec?.rec ?? null, rec: rec?.rec ?? null, pick: true, loading: !rec })}</div>
    <div class="stack g4"><span class="t16 b800 num">${fc ? `Ваш план: ${fmtMin(m)} в день → ${fmtRange(fc)}` : 'Ваш план: считаю…'}</span>
      ${recLine ? `<span class="t14 muted num">${recLine}</span>` : ''}
      <div class="row g8" style="flex-wrap:wrap">${srs.calib().prelim ? prelimTag() : ''}<button class="link" type="button" data-how>Как считается шанс?</button>
      <span class="t12 dim" id="pl-busy"${busy ? '' : ' hidden'}>Пересчитываю…</span></div></div></section>`;
}

// Р30: beyond 365 days the plan is computed for 365 days, but dates are real — phases, calendar and sheets count the
// real days to the exam (the consolidation phase is the K days before the real exam date).
const realN = (c) => (c.Nreal != null && c.Nreal > c.N ? c.Nreal : c.N);
function phasesBlock(c) {
  const learn = Math.max(0, realN(c) - c.K);
  const day = (d) => fmtDate(parseDay(dayKeyAt(c, d)));
  const learnText = learn > 0 ? `Изучение · до ${day(learn - 1)} · ${pl(learn, ['день', 'дня', 'дней'])}` : 'Изучение позади';
  const consText = c.K > 0 ? `Закрепление · ${pl(c.K, ['день', 'дня', 'дней'])}` : '';
  return `<section class="stack g12"><h2 class="t22">Фазы</h2>
    ${phases({ learnDays: learn, K: c.K, learnText, consText, examText: `Экзамен ${fmtDate(parseDay(S.set.exam))}` })}
    <p class="t14 muted">В закреплении новых карточек нет: повторения, пробные экзамены, контрольные.</p></section>`;
}
const dayKeyAt = (c, d) => { const x = parseDay(c.todayKey); x.setDate(x.getDate() + d); return dayKey(x); };

let showAllWeeks = false;
function calendarCells(c, fc) {
  const today = parseDay(c.todayKey);
  const lead = (today.getDay() + 6) % 7;                 // Monday of this week
  const N = realN(c);
  const offSet = new Set(S.set.off || []);
  const cells = [];
  const norm = srs.normStatus();
  const created = S.created ? dayKey(new Date(S.created * 60000)) : c.todayKey;
  for (let d = -lead; d <= N; d++) {
    const key = dayKeyAt(c, d), date = parseDay(key), num = date.getDate();
    const label = `${WD_SHORT[date.getDay()]}, ${fmtDate(date)}`;
    if (d === N) { cells.push({ key, num, state: 'exam', aria: `${label} · экзамен` }); continue; }
    if (d < 0) {
      const spent = (S.days[key]?.[1] || 0) / 60, nrm = (S.hist[key]?.[5] || 0) / 60;
      if (key < created) { cells.push({ key, num, state: 'pre', min: '', aria: label }); continue; }
      if (!spent && !nrm) { cells.push({ key, num, state: (S.set.off || []).includes(date.getDay()) ? 'off' : 'miss', min: '—', aria: label }); continue; }
      const st = nrm > 0 ? (spent >= nrm || S.hist[key]?.[8] ? 'done' : spent > 0 ? 'part' : 'miss') : 'done';
      cells.push({ key, num, state: st, min: spent ? `${Math.round(spent)}` : '—', frac: nrm ? spent / nrm : 1, aria: label });
      continue;
    }
    const pd = fc?.days?.[d];
    if (d === 0) {
      const spent = dayStats().sec / 60, nrm = norm ? norm.normSec / 60 : (pd ? pd.sec / 60 : 0);
      if (c.todayOff && !spent) { cells.push({ key, num, state: 'off', today: true, aria: `${label} · сегодня` }); continue; }
      const st = norm?.done ? 'done' : spent >= 1 ? 'part' : 'plan';
      cells.push({ key, num, state: st, today: true, min: st === 'plan' ? `${Math.round(nrm)}` : `${Math.round(spent)}`, frac: nrm ? spent / nrm : 0, examMark: !!(pd?.exam || norm?.exam), aria: `${label} · сегодня` });
      continue;
    }
    if (d >= c.N) {                                     // beyond the planning horizon (Р30): weekday rule, daily minutes
      if (offSet.has(date.getDay())) { cells.push({ key, num, state: 'off', aria: `${label} · выходной` }); continue; }
      cells.push({ key, num, state: 'plan', min: `${Math.round(srs.minutesPlanned())}`, aria: label });
      continue;
    }
    if (!c.study[d]) { cells.push({ key, num, state: 'off', aria: `${label} · выходной` }); continue; }
    cells.push({ key, num, state: 'plan', min: pd ? `${Math.round(pd.sec / 60)}` : '·', examMark: !!pd?.exam, aria: label });
  }
  while (cells.length % 7) cells.push({ state: 'empty' });
  return cells;
}

function calendarBlock(c, fc) {
  const cells = calendarCells(c, fc);
  const weeks = cells.length / 7;
  let html = daysGrid(cells);
  if (weeks > 10 && !showAllWeeks) {
    // first 6 and last 2 weeks; the middle is collapsed
    const keep = (w) => w < 6 || w >= weeks - 2;
    const vis = cells.map((x, i) => (keep(Math.floor(i / 7)) ? x : null));
    html = daysGrid(vis.slice(0, 42)) + `<button class="btn soft wide" type="button" data-weeks>Показать все недели (${weeks})</button>` + daysGrid(vis.slice(-14)).replace(/^<div class="days">(?:<span class="t12 dim">[^<]*<\/span>){7}/, '<div class="days">');
  }
  return `<section class="stack g12"><h2 class="t22">Календарь</h2>${html}
    <p class="t12 dim row g4"><span style="width:12px;height:12px;display:inline-block;flex:none">${icon('timer')}</span>— пробный или контрольный экзамен; касание дня — подробности</p></section>`;
}

function daySheet(c, fc, key) {
  const date = parseDay(key);
  const d = Math.round((date - parseDay(c.todayKey)) / 86400000);
  const label = `${WD_SHORT[date.getDay()]}, ${fmtDate(date)}`;
  let text;
  const parts = (x) => {
    const out = [];
    const rev = (x.rev || 0) + (x.early || 0);
    if (rev) out.push(pl(rev, ['повторение', 'повторения', 'повторений']));
    if (x.fresh) out.push(`${x.fresh} ${plural(x.fresh, ['новая', 'новых', 'новых'])}`);
    if (x.err >= 1) out.push(pl(Math.round(x.err), ['ошибка', 'ошибки', 'ошибок']));
    if (x.q) out.push(pl(x.q, ['вопрос', 'вопроса', 'вопросов']));
    return out;
  };
  if (d === realN(c)) text = `${label} · экзамен в ${S.set.examTime || '09:00'}`;
  else if (d >= c.N) text = (S.set.off || []).includes(date.getDay()) ? `${label} · выходной по плану` : `${label} · ${fmtMin(srs.minutesPlanned())} по плану`;
  else if (d < 0) {
    const spent = Math.round((S.days[key]?.[1] || 0) / 60), nrm = Math.round((S.hist[key]?.[5] || 0) / 60);
    text = nrm ? `${label} · сделано ${spent} из ${nrm} мин` : spent ? `${label} · сделано ${spent} мин` : `${label} · занятий не было`;
  } else if (d > 0 && !c.study[d]) text = `${label} · выходной по плану`;
  else {
    const pd = fc?.days?.[d];
    if (!pd) text = label;
    else {
      const ex = pd.exam === 'ctl' ? 'Контрольный экзамен' : pd.exam === 'mock' ? 'Пробный экзамен' : '';
      const ps = parts(pd);
      text = `${label} · ${fmtMin(pd.sec / 60)}: ${ex ? `${ex}${ps.length ? ' + ' : ''}` : ''}${ps.join(', ') || 'повторения'}`;
      if (d === 0) { const n = srs.normStatus(); if (n) text += `. Сделано ${Math.floor(n.spent / 60)} из ${Math.round(n.normSec / 60)} мин`; }
    }
  }
  const m = openModal(`<div class="stack g16"><p class="t18">${esc(text)}</p><button class="btn ghost wide" type="button" data-close>Закрыть</button></div>`, { label });
  m.querySelector('[data-close]').addEventListener('click', () => closeModal());
}

function routeBlock(fc) {
  const L = fc?.L ?? S.plan.today?.L ?? 1;
  const cov = srs.routeCoverage(L, fc?.learnedNew ?? null), tp = srs.tierProgress(L);
  const rows = cov.tiers.map((x) => {
    const mass = fmtShare(tp.tiers[x.t].mass);
    const status = x.in === x.n ? 'входит' : x.in === 0 ? 'не входит' : 'частично';
    const sub = x.in > 0 && x.in < x.n ? `входят ${x.in} из ${x.n} (самые ценные) · ${mass} экзамена` : `${pl(x.n, ['карточка', 'карточки', 'карточек'])} · ${mass} экзамена`;
    return `<div class="row g12"><span class="grow stack"><span class="t16 b800${x.in ? '' : ' dim'}">${x.name}</span><span class="t14 muted">${sub}</span></span>
      <span class="t14 b800 ${x.in ? '' : 'dim'}" style="white-space:nowrap">${status}</span></div>`;
  }).join('');
  const m = srs.minutesPlanned();
  const why = cov.outCards > 0 ? `<p class="t14 muted">В ваши ${fmtMin(m)} в день выгоднее хорошо выучить и повторять ценное. Добавите время — маршрут расширится сам.</p>
    <button class="link" type="button" data-why-skip>Почему некоторые карточки пропущены?${icon('chev')}</button>` : '';
  return `<section class="stack g12"><h2 class="t22">Состав маршрута</h2><div class="box stack g16">${rows}</div>${why}</section>`;
}

function html(busy = false) {
  const c = srs.cal();
  const res = srs.lastResult();
  const fc = res?.fc && !res.fc.asNow ? res.fc : null;
  const head = top({ title: 'План', sub: examSub(c), href: 'today', right: '' });
  if (c.status !== 'plan' || c.noStudy) {
    const msg = c.status === 'none' ? 'Укажите дату экзамена — приложение рассчитает план и шанс сдать.'
      : c.status === 'past' ? 'Дата экзамена прошла. Назначьте новую — план пересчитается.'
        : c.status === 'today' ? 'Сегодня экзамен: план выполнен. Удачи!'
          : 'До экзамена нет учебных дней по вашему расписанию. Включите хотя бы один день.';
    return `${head}<div class="wrap page stack g24" style="padding-top:8px"><div class="box t16 b600">${msg}</div>
      <section class="stack g12"><h2 class="t22">Настройки плана</h2>${planSettingsHtml()}</section></div>`;
  }
  const rec = res?.rec || srs.recommendation();
  return `${head}<div class="wrap page stack g24" style="padding-top:8px">
    ${curveBlock(res, busy)}
    ${rec?.short ? banner({ ic: 'warn', text: `Срок слишком короткий: даже при 7,5 ч в день шанс около ${pctOf(rec.Pmax)}%. Подумайте о переносе даты. Ниже — лучший возможный план на оставшиеся дни`, close: false }) : ''}
    ${phasesBlock(c)}
    ${calendarBlock(c, fc)}
    ${routeBlock(fc)}
    <section class="stack g12"><h2 class="t22">Настройки плана</h2>${planSettingsHtml({ rec })}</section>
  </div>`;
}

export function screen() {
  showAllWeeks = false;
  let offs = [];
  return {
    title: 'План', html: html(),
    mount(root) {
      let busy = false;
      const rerender = () => { const y = window.scrollY; root.innerHTML = html(busy); window.scrollTo(0, y); };
      let wantToast = false;      // «План пересчитан…» only after a change made on this screen
      const changed = (kind) => {
        busy = true; wantToast = kind !== 'sess'; rerender();
        srs.refresh({ force: kind === 'exam' || kind === 'off' || kind === 'time' || kind === 'ret' }).catch(() => {});
      };
      offs = [
        srs.on('update', () => { busy = false; rerender(); }),
        srs.on('busy', (b) => {
          busy = b;
          root.querySelector('#pl-curve')?.classList.toggle('recalc', b);
          const t = root.querySelector('#pl-busy'); if (t) t.hidden = !b;
        }),
        srs.on('norm', (e) => { if (wantToast && e.reason !== 'day') { wantToast = false; toast(`План пересчитан: норма на сегодня ${fmtMin(e.today.normSec / 60)}`); } }),
      ];
      bindPlanSettings(root, changed);
      root.addEventListener('chartpick', (e) => { srs.setMinutes(e.detail.m); changed('min'); });
      root.addEventListener('click', (e) => {
        if (e.target.closest('[data-how]')) { howSheet(); return; }
        if (e.target.closest('[data-prelim]')) { prelimSheet(); return; }
        if (e.target.closest('[data-why-skip]')) {
          const res = srs.lastResult(); const cov = srs.routeCoverage(res?.fc?.L ?? 1, res?.fc?.learnedNew ?? null);
          whySkippedSheet({ minutes: fmtMin(srs.minutesPlanned()), outCards: cov.outCards, outMass: cov.outMass }); return;
        }
        if (e.target.closest('[data-weeks]')) { showAllWeeks = true; rerender(); return; }
        const dc = e.target.closest('[data-day]');
        if (dc) { const res = srs.lastResult(); daySheet(srs.cal(), res?.fc, dc.dataset.day); }
      });
      if (!srs.lastResult() || srs.lastResult().stale) { busy = true; srs.refresh().catch(() => {}); }
    },
    unmount() { offs.forEach((f) => f()); },
  };
}
