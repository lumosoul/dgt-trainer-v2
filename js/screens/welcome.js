// First launch (11.2): 1 «Что это» (+ import from v1) · 2 «Когда экзамен?» · 3 «Ваш план» (curve, recommendation) ·
// 4 «Сколько вы реально можете?» (minutes, days, chosen-load result) · 5 «Стартовый замер» (+ install hint).
import { S, setSetting } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, fmtDate, dayKey, parseDay, toast } from '../util.js';
import { banner, howSheet, whySkippedSheet, fmtShare, prelimTag, prelimSheet } from '../ui.js';
import { pchart, fmtMin } from '../charts.js';
import { minutesPicker, bindPlanSettings, fmtRange } from './plan.js';
import { applyLang } from '../lang.js';
import { go } from '../main.js';

const STEPS = 5;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pct = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
const addDaysKey = (n) => { const d = parseDay(dayKey()); d.setDate(d.getDate() + n); return dayKey(d); };
const WD = [['Пн', 1], ['Вт', 2], ['Ср', 3], ['Чт', 4], ['Пт', 5], ['Сб', 6], ['Вс', 0]];

// recommendation of the onboarding preview (steps 3–4), computed once per date / time / days
const REC = { key: '', rec: null, promise: null, gen: 0 };
const previewOf = () => ({ exam: S.set.exam, examTime: S.set.examTime, off: S.set.off });
const recKey = () => [S.set.exam, S.set.examTime, (S.set.off || []).join('')].join('|');
function ensureRec() {
  const k = recKey();
  if (REC.key === k && (REC.rec || REC.promise)) return REC.promise || Promise.resolve(REC.rec);
  const my = ++REC.gen;
  REC.key = k; REC.rec = null;
  const signal = { get aborted() { return my !== REC.gen; } };
  REC.promise = srs.computeRecommendation({ preview: previewOf(), signal }).then((r) => {
    if (my !== REC.gen) return null;
    REC.rec = r; REC.promise = null;
    return r;
  }).catch((e) => { console.error(e); REC.promise = null; return null; });
  return REC.promise;
}

function dots(i) {
  return `<div class="row g8" style="justify-content:center" aria-label="Шаг ${i + 1} из ${STEPS}">${Array.from({ length: STEPS }, (_, k) =>
    `<i style="width:${k === i ? 24 : 8}px; height:8px; border-radius:999px; background:${k === i ? 'var(--acc)' : 'var(--line)'}"></i>`).join('')}</div>`;
}

// ------------------------------------------------------------------- 1 --
function step1() {
  const v1 = srs.v1Found();
  let imp = '';
  if (S.imp?.v1) imp = banner({ ic: 'check', text: `Прогресс классической версии перенесён: ${pl(S.imp.v1.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(S.imp.v1.qs, ['вопрос', 'вопроса', 'вопросов'])}`, close: false });
  else if (v1.found && !S.set.v1Asked) {
    imp = banner({ ic: 'sync', close: false, text: `Найден прогресс классической версии: ${pl(v1.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(v1.qs, ['вопрос', 'вопроса', 'вопросов'])}, ${pl(v1.runs, ['тест', 'теста', 'тестов'])}`,
      actions: [{ label: 'Начать с нуля', act: 'fresh' }, { label: 'Перенести', act: 'import' }] });
  }
  return `<div class="stack g24" style="align-items:center; text-align:center; padding-top:8vh">
    <span class="logo" style="width:72px; height:72px; font-size:34px">B</span>
    <div class="stack g12"><h1 class="t28">DGT Адаптив</h1>
    <p class="t16 muted" style="max-width:400px">Подготовка к теоретическому экзамену DGT — категория B, на английском — с переводом на русский. Назовите дату — приложение рассчитает план и честный шанс сдать</p></div>
    <div class="stack g12" style="align-self:stretch; text-align:left">
      ${[['target', 'Шанс сдать', 'Честная вероятность сдать, а не процент пройденного'], ['calendar', 'План под ваш срок', 'Сколько заниматься и что учить в ваши минуты'], ['bolt', 'Сначала самое ценное', 'Ядро, затем важное, детали и редкое']]
        .map(([ic, t, d]) => `<div class="item"><span class="tile gray">${icon(ic)}</span><span class="grow stack"><span class="t16 b800">${t}</span><span class="t14 muted">${d}</span></span></div>`).join('')}
    </div>
    ${imp ? `<div style="align-self:stretch; text-align:left">${imp}</div>` : ''}
    <button class="btn primary wide" type="button" data-next>Начать${icon('arrow')}</button></div>`;
}

// ------------------------------------------------------------------- 2 --
function step2() {
  const chips = [[7, 'через 1 нед'], [14, '2 нед'], [28, '4 нед'], [56, '8 нед']];
  const has = !!S.set.exam && S.set.exam > dayKey();
  return `<div class="stack g24" style="padding-top:6vh">
    <div class="stack g8"><h1 class="t28">Когда экзамен?</h1><p class="t16 muted">План и шанс считаются под вашу дату.</p></div>
    <div class="stack g12">
      <input class="input" type="date" id="w-date" value="${esc(has ? S.set.exam : '')}" min="${addDaysKey(1)}" aria-label="Дата экзамена">
      <div class="opts-inline" role="group" aria-label="Быстрый выбор">${chips.map(([n, t]) => `<button type="button" data-quick="${n}" aria-pressed="${has && !S.set.examGuess && S.set.exam === addDaysKey(n)}">${t}</button>`).join('')}</div>
      <button class="btn soft" type="button" data-nodate style="align-self:flex-start" aria-pressed="${!!S.set.examGuess}">Не знаю</button>
      ${S.set.examGuess && has ? '<p class="t14 muted">Посчитаем на 30 дней — дату можно уточнить позже</p>' : ''}
    </div>
    <div class="box stack g12"><div class="row between g12"><span class="t16 b700">Время экзамена: <span class="num">${esc(S.set.examTime || '09:00')}</span></span>
      <button class="link" type="button" data-time-edit>Изменить</button></div>
      <input class="input" type="time" id="w-time" value="${esc(S.set.examTime || '09:00')}" hidden style="max-width:160px" aria-label="Время экзамена"></div>
    <button class="btn primary wide" type="button" data-next ${has ? '' : 'disabled'}>Дальше${icon('arrow')}</button></div>`;
}

// ------------------------------------------------------------------- 3 --
function examLine() {
  const c = srs.cal();
  return `Экзамен ${S.set.examGuess ? '≈ ' : ''}${fmtDate(parseDay(S.set.exam))} — через ${pl(c.Nreal, ['день', 'дня', 'дней'])}`;
}
function recText(r) {
  if (!r) return '';
  const at = (m) => pct(r.points[r.points.findIndex((x) => x.m === m)]?.p);
  const refs = (r.rec > 60 ? [60, 30] : [30, 15]).filter((m) => m < r.rec);
  const tail = refs.map((m, k) => `${fmtMin(m)}${k === 0 ? ' в день' : ''} — ${at(m)}%`).join(', ');
  const head = r.rec >= 450 ? 'Это максимум, который ещё приносит пользу.' : `Больше почти ничего не добавляет: даже 7,5 ч в день дают ${pct(r.Pmax)}%.`;
  return `${head}${tail ? ` ${tail.charAt(0).toUpperCase()}${tail.slice(1)}.` : ''}`;
}
function step3() {
  const r = REC.key === recKey() ? REC.rec : null;
  const short = r?.short ? banner({ ic: 'warn', close: false, text: `Срок слишком короткий: даже при 7,5 ч в день шанс около ${pct(r.Pmax)}%. Подумайте о переносе даты. Ниже — лучший возможный план на оставшиеся дни` }) : '';
  return `<div class="stack g24" style="padding-top:6vh">
    <div class="stack g8"><h1 class="t28">Ваш план</h1><p class="t16 muted">${examLine()}</p></div>
    ${noStudy() && !r ? '' : `<div class="box" id="w-curve">${pchart(r?.points, { rec: r?.rec ?? null, loading: !r })}</div>`}
    ${short}
    <div class="stack g8" id="w-rec">${!r && noStudy() ? `<span class="t16 muted">${NO_STUDY}</span>` : r ? `<span class="t20">Рекомендуем ${fmtMin(r.rec)} в день</span>
      <span class="t16 num">Шанс сдать ≈ ${fmtRange(r.recPlan)}</span>
      <p class="t14 muted">${recText(r)}</p>` : '<span class="t20 muted">Считаю план…</span>'}
      <div class="row g8" style="flex-wrap:wrap">${prelimTag()}<button class="link" type="button" data-how>Как считается шанс?</button></div>
      <p class="t14 muted">Оценка уточнится по вашим ответам</p></div>
    <button class="btn primary wide" type="button" data-next ${r || noStudy() ? '' : 'disabled'}>Дальше${icon('arrow')}</button></div>`;
}

// ------------------------------------------------------------------- 4 --
function chosenMinutes(r) { return S.set.minMode === 'fixed' ? S.set.min : r?.rec ?? null; }
const noStudy = () => !!srs.cal(previewOf()).noStudy;
const NO_STUDY = 'До экзамена нет учебных дней по вашему расписанию. Включите хотя бы один день';
function resultCard(r) {
  if (noStudy()) return `<div class="hero" id="w-result"><span class="t16 muted">${NO_STUDY}</span></div>`;
  const m = chosenMinutes(r);
  if (m == null) return '<div class="hero" id="w-result"><span class="t16 muted">Считаю план…</span></div>';
  const plan = srs.previewPlan(previewOf(), m, r?.points || null);
  if (!plan) return '<div class="hero" id="w-result"><span class="t16 muted">Нет учебных дней до экзамена</span></div>';
  const cov = srs.routeCoverage(plan.L, plan.learnedNew);
  const tiersLine = cov.tiers.map((x) => (x.in === x.n ? `<span class="row g4 t14 b800"><span class="acc" style="width:16px;height:16px;display:inline-block">${icon('check')}</span>${x.name}</span>`
    : x.in > 0 ? `<span class="t14 b800">${x.name} — ${x.in} из ${x.n}</span>` : `<span class="t14 b700 dim">${x.name} — нет</span>`)).join('<span class="t14 dim">·</span>');
  const covText = cov.outCards > 0
    ? `Покрыто ≈ ${fmtShare(cov.mass)} экзамена. Не входит ${pl(cov.outCards, ['малоценная карточка', 'малоценные карточки', 'малоценных карточек'])} (≈ ${fmtShare(cov.outMass)} экзамена).`
    : 'Покрыто 100% экзамена: в маршрут входят все карточки.';
  return `<div class="hero" id="w-result" style="gap:12px"><span class="t14 b800 acc">При ${fmtMin(m)} в день</span>
    <span class="t28 num">Шанс ≈ ${fmtRange(plan)}</span>
    <div class="row g8" style="flex-wrap:wrap; row-gap:4px">${tiersLine}</div>
    <p class="t14 muted">${covText}${cov.outCards > 0 ? ' <button class="link" type="button" data-why-skip style="min-height:0; display:inline">Почему?</button>' : ''}</p>
    ${r ? pchart(r.points, { you: m, sm: true, pick: true }) : ''}</div>`;
}
function step4() {
  const r = REC.key === recKey() ? REC.rec : null;
  const fixed = S.set.minMode === 'fixed';
  const study = (d) => !(S.set.off || []).includes(d);
  return `<div class="stack g24" style="padding-top:6vh">
    <div class="stack g8"><h1 class="t28">Сколько вы реально можете?</h1><p class="t16 muted">Любое время в день: план выберет самое ценное.</p></div>
    <div class="stack g12" role="radiogroup" aria-label="Минут в день">
      <button class="item" type="button" role="radio" aria-checked="${!fixed}" data-ps-rec><span class="radio"></span>
        <span class="grow t16 b800">Как рекомендовано${r ? ` · ${fmtMin(r.rec)}` : ''}</span></button>
      ${minutesPicker()}
    </div>
    <div class="field"><span class="t16 b800">Дни занятий</span>
      <div class="wdc"><div class="opts-inline wd" role="group" aria-label="Дни занятий">${WD.map(([t, d]) => `<button type="button" data-ps-wd="${d}" aria-pressed="${study(d)}">${t}</button>`).join('')}</div></div></div>
    ${resultCard(r)}
    <button class="btn primary wide" type="button" data-next ${chosenMinutes(r) != null || noStudy() ? '' : 'disabled'}>Дальше${icon('arrow')}</button></div>`;
}

// ------------------------------------------------------------------- 5 --
function step5() {
  const steps = isIOS()
    ? ['Откройте эту страницу в Safari', 'Нажмите «Поделиться» внизу экрана', 'Выберите «На экран „Домой“» и «Добавить»']
    : ['Откройте меню браузера (⋮)', 'Выберите «Установить приложение» или «Добавить на главный экран»', 'Подтвердите установку'];
  const install = standalone() ? '' : `<section class="stack g12"><h2 class="t22">Установите на экран «Домой»</h2>
    <p class="t14 muted">Так приложение открывается одним касанием и работает без интернета.</p>
    <div class="list">${steps.map((t, k) => `<div class="item"><span class="stage"><span class="n">${k + 1}</span></span><span class="grow t16 b700">${t}</span></div>`).join('')}</div></section>`;
  return `<div class="stack g24" style="padding-top:6vh">
    <div class="stack g8"><h1 class="t28">Стартовый замер</h1>
    <p class="t16 muted">20 настоящих вопросов экзамена, ≈ 8 минут. Правильный ответ покажем сразу. Замер нужен, чтобы шанс был честным с первого дня</p></div>
    <div class="stack g8"><button class="btn primary wide" type="button" data-diag>Пройти замер${icon('arrow')}</button>
    <button class="btn ghost wide" type="button" data-skip>Пропустить</button></div>
    ${install}</div>`;
}

export function screen(n = '1') {
  let i = Math.max(1, Math.min(+n || 1, STEPS));
  if (i >= 3 && !(S.set.exam && S.set.exam > dayKey())) { location.replace('#welcome/2'); return null; }
  const body = () => [step1, step2, step3, step4, step5][i - 1]();
  const page = () => `<div class="wrap page stack g24" style="padding-top:max(16px, env(safe-area-inset-top)); min-height:100vh">${dots(i - 1)}${body()}</div>`;
  const finish = (to) => { setSetting('onboarded', true); go(to, true); };
  return {
    title: 'Добро пожаловать',
    html: page(),
    mount(root) {
      const rerender = () => { const y = window.scrollY; root.innerHTML = page(); window.scrollTo(0, y); };
      if (i === 3 || i === 4) {
        const k = recKey();
        if (!(REC.key === k && REC.rec)) ensureRec().then(() => { if (location.hash.startsWith(`#welcome/${i}`)) rerender(); });
      }
      if (i === 4) {
        bindPlanSettings(root, (kind) => {
          if (kind === 'off') ensureRec().then(() => { if (location.hash.startsWith('#welcome/4')) rerender(); });
          rerender();
        });
      }
      root.addEventListener('chartpick', (e) => { if (i === 4) { srs.setMinutes(e.detail.m); rerender(); } });
      root.addEventListener('click', (e) => {
        const b = e.target.closest('[data-bact]');
        if (b && b.dataset.bact === 'import') { const r = srs.importFromV1(); setSetting('v1Asked', true); applyLang(); toast(r.toast); rerender(); return; }
        if (b && b.dataset.bact === 'fresh') { setSetting('v1Asked', true); rerender(); return; }
        if (e.target.closest('[data-next]')) {
          if (i === 4) srs.ensureReserve();
          go(`welcome/${i + 1}`); return;
        }
        const q = e.target.closest('[data-quick]');
        if (q) { srs.setExam(addDaysKey(+q.dataset.quick), { guess: false }); rerender(); return; }
        if (e.target.closest('[data-nodate]')) { srs.examUnknown(); rerender(); return; }
        if (e.target.closest('[data-time-edit]')) { const t = root.querySelector('#w-time'); t.hidden = false; t.focus(); return; }
        if (e.target.closest('[data-how]')) { howSheet(); return; }
        if (e.target.closest('[data-prelim]')) { prelimSheet(); return; }
        if (e.target.closest('[data-why-skip]')) {
          const plan = srs.previewPlan(previewOf(), chosenMinutes(REC.rec), REC.rec?.points || null); const cov = srs.routeCoverage(plan?.L ?? 1, plan?.learnedNew ?? null);
          whySkippedSheet({ minutes: fmtMin(chosenMinutes(REC.rec)), outCards: cov.outCards, outMass: cov.outMass }); return;
        }
        if (e.target.closest('[data-diag]')) { finish('exam/diag/train'); return; }
        if (e.target.closest('[data-skip]')) finish('today');
      });
      root.addEventListener('change', (e) => {
        if (e.target.id === 'w-date') {
          const v = e.target.value;
          if (v && v > dayKey()) { srs.setExam(v, { guess: false }); rerender(); } else if (v) { toast('Выберите дату позже сегодняшней'); e.target.value = ''; }
        }
        if (e.target.id === 'w-time' && /^\d{2}:\d{2}$/.test(e.target.value)) { setSetting('examTime', e.target.value); srs.invalidate(); rerender(); }
      });
    },
  };
}
