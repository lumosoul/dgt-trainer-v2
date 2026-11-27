// Shared building blocks so that the same thing always looks the same (11.3; V2 11.1: brand, tierBadge, banner, sheets).
import { icon } from './icons.js';
import { esc, openModal, closeModal, pl } from './util.js';
import { tx, langSwitch } from './lang.js';
import { D } from './data.js';

// header panel of the main screens (12.2)
export function head({ title, sub, body = '', brand = true }) {
  return `<header class="head"><div class="wrap page head-in">
    ${brand ? `<div class="bar56"><span class="logo">B</span><span class="brand grow">DGT Адаптив</span>${langSwitch()}</div>` : ''}
    ${title ? `<div class="stack g4"><h1 class="t28">${esc(title)}</h1>${sub ? `<p class="t14 muted">${sub}</p>` : ''}</div>` : ''}
    ${body}
  </div></header>`;
}

// top bar of nested screens (6.2)
export function top({ title, sub = '', back = 'back', href = null, action = 'back', right = null }) {
  const btn = `<button class="ibtn" type="button" data-act="${action}" ${href ? `data-href="${esc(href)}"` : ''} aria-label="${back === 'close' ? 'Закрыть' : 'Назад'}">${icon(back === 'close' ? 'close' : 'back')}</button>`;
  return `<header class="top"><div class="top-in page">${btn}
    <div class="ttl"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>
    ${right ?? langSwitch()}</div></header>`;
}

export const badgeLetter = (i) => 'ABCD'[i];

// one answer option (6.6 / 6.8)
export function option({ i, text, img, ar, state = '', letter = false, disabled = false, num = true }) {
  const mark = state === 'ok' ? icon('check') : state === 'bad' ? icon('x') : (letter ? badgeLetter(i) : i + 1);
  if (img) {
    return `<button class="opt img ${state}" type="button" data-opt="${i}" ${disabled ? 'disabled' : ''} aria-label="Вариант ${i + 1}">
      <img src="${esc(img)}" alt="" style="aspect-ratio:${ar || 1}"><span class="badge">${mark}</span></button>`;
  }
  return `<button class="opt ${state}" type="button" data-opt="${i}" ${disabled ? 'disabled' : ''}>
    <span class="badge">${num ? mark : ''}</span><span class="txt">${tx(text)}</span></button>`;
}

export function chapterTile(ch) {
  return `<span class="tile ${ch.color}">${icon(ch.icon)}</span>`;
}

export function progressRow({ pct, status, cls = '' }) {
  return `<span class="row g12" style="margin-top:8px"><span class="bar thin grow"><i style="width:${Math.round(pct * 100)}%"></i></span>
    <span class="status ${cls}">${status}</span></span>`;
}

export function signImg(card, size = 112) {
  const ar = card.ar || 1;
  const w = ar >= 1 ? size : Math.round(size * ar), h = ar >= 1 ? Math.round(size / ar) : size;
  return `<img class="sign-img" src="${esc(card.img)}" alt="${esc(card.code || '')}" width="${w}" height="${h}" style="width:${w}px;height:${h}px">`;
}

export function cardTopic(card) {
  if (card.k === 'sg') {
    const g = D.core.signGroups.find((x) => x.id === card.g);
    return g ? g.t : ['Signs', 'Знаки'];
  }
  const st = D.stage.get(card.st);
  return st ? [st.s, st.s] : ['', ''];
}

export function levelDots(lv, max = 7) {
  return `<span class="lvl" aria-label="Уровень знания ${lv} из ${max}">${Array.from({ length: max }, (_, k) => `<i class="${k < lv ? 'on' : ''}"></i>`).join('')}</span>`;
}

// keep content clear of a bottom sheet (6.6: the panel never covers the answers)
export function fitSheet(root) {
  const sheet = root.querySelector('.sheet');
  const wraps = root.querySelectorAll('.wrap.page');
  const body = wraps[wraps.length - 1];
  if (!sheet || !body) return;
  body.style.paddingBottom = `${sheet.offsetHeight + 24}px`;
  const marks = [...root.querySelectorAll('.opt.ok, .opt.bad')];
  if (marks.length) {
    const r = marks.reduce((a, el) => { const b = el.getBoundingClientRect(); return b.bottom > a.bottom ? b : a; }, { bottom: -1 });
    const limit = window.innerHeight - sheet.offsetHeight - 12;
    if (r.bottom > limit) window.scrollBy({ top: r.bottom - limit, behavior: 'smooth' });
  }
}

export const nothing = (text) => `<div class="empty t14">${text}</div>`;

// app-wide click delegation for simple navigation buttons
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act="back"]');
  if (!a) return;
  e.preventDefault();
  const href = a.dataset.href;
  if (href) { location.hash = href; return; }
  if (history.length > 1) history.back(); else location.hash = 'today';
});

// ------------------------------------------------------------------ V2 --
export const BRAND = 'DGT Адаптив';
const TIER_LABEL = ['Ядро — самое ценное', 'Важное', 'Детали', 'Редкое — малоценное'];
export const TIER_NAMES = ['Ядро', 'Важное', 'Детали', 'Редкое'];
// level of payoff (11.1 .tierb): 4 segments, filled by strength (Ядро 4 … Редкое 1); label — optional caption
export function tierBadge(t, { label = false } = {}) {
  t = Math.max(0, Math.min(3, t | 0));
  const on = 4 - t;
  return `<span class="tierb" role="img" aria-label="${TIER_LABEL[t]}">${[0, 1, 2, 3].map((k) => `<i${k < on ? ' class="on"' : ''}></i>`).join('')}${label ? `<span>${TIER_NAMES[t]}</span>` : ''}</span>`;
}

// banner (11.1 .banner): icon + text, buttons below, optional ✕. actions: [{ label, act, primary }]; more: { link, text }
export function banner({ ic = 'info', text, actions = [], close = true, more = null, attr = '' }) {
  const btns = actions.map((a, k) => `<button class="btn ${a.primary ?? k === actions.length - 1 ? 'primary' : 'ghost'}" type="button" data-bact="${esc(a.act)}"${a.c != null ? ` data-c="${a.c}"` : ''}>${esc(a.label)}</button>`).join('');
  return `<div class="banner box" role="status" ${attr}>
    <div class="row g12" style="align-items:flex-start"><span class="bico">${icon(ic)}</span><p class="t14 grow">${esc(text)}</p>
    ${close ? `<button class="ibtn bx" type="button" data-bact="close" aria-label="Закрыть">${icon('close')}</button>` : ''}</div>
    ${more ? `<button class="link" type="button" data-bmore>${esc(more.link)}${icon('chev')}</button><div class="stack g12" data-bmore-body hidden><p class="t14 muted">${esc(more.text)}</p>${btns ? `<div class="btns">${btns}</div>` : ''}</div>`
    : btns ? `<div class="btns">${btns}</div>` : ''}</div>`;
}

const TAG_PRELIM = 'Пока мало ваших ответов, оценка опирается на средние значения. После 30 ответов на вопросы экзамена она станет вашей';
// «предварительная оценка» tag with its hint (12.6)
export const prelimTag = () => `<button class="tag" type="button" data-prelim>${icon('info')}<span>предварительная оценка</span></button>`;
// 6.7: next to the label — «Модель уточнится по вашим ответам» (with the 12.6 hint)
export function prelimSheet() { infoSheet('Предварительная оценка', [TAG_PRELIM, 'Модель уточнится по вашим ответам.']); }

function infoSheet(title, paras, extra = '') {
  const m = openModal(`<div class="stack g16"><h2 class="t22">${esc(title)}</h2>${paras.map((p) => `<p class="t16 b600 muted">${esc(p)}</p>`).join('')}${extra}
    <button class="btn ghost wide" type="button" data-close>Закрыть</button></div>`, { label: title });
  m.querySelector('[data-close]').addEventListener('click', () => closeModal());
  return m;
}

// «Как считается шанс?» (12.6, 11.13)
export function howSheet() {
  const scale = [['95%', '≈ 94%'], ['90%', '≈ 65%'], ['85%', '≈ 32%'], ['80%', '≈ 12%']];
  infoSheet('Как считается шанс?', [
    'Для каждого из 2 201 вопроса банка известно, какие факты нужны для ответа и как часто такие вопросы бывают на экзамене. По вашим ответам модель памяти оценивает, какие факты вы помните сейчас и как быстро их забываете. Из этого получается вероятность верно ответить на каждый вопрос, а из неё — шанс ошибиться не больше 3 раз из 30.',
    'Часть вопросов настоящего экзамена сформулирована иначе, чем в банке, — это учтено отдельно. Даже без знаний на часть вопросов можно ответить здравым смыслом — это тоже учтено, по вашему стартовому замеру.',
    'Модель постоянно сверяется с вашими реальными ответами и поправляет себя. Шанс никогда не показывается выше расчётного, а диапазон показывает, насколько мы уверены.',
    'Сдать — значит отвечать верно почти на всё:',
  ], `<div class="box stack g8">${scale.map(([a, p]) => `<div class="row between g12"><span class="t14 muted">${a} верных ответов</span><span class="t16 b800 num">шанс ${p}</span></div>`).join('')}</div>`);
}

// «Почему некоторые карточки пропущены?» (12.6) — minutes text, dropped cards and their share of the exam
export function whySkippedSheet({ minutes, outCards, outMass }) {
  infoSheet('Почему некоторые карточки пропущены?', [
    `Карточки отличаются ценностью: на одни опирается много частых вопросов экзамена, на другие — ни одного. В ваши ${minutes} в день выгоднее как следует выучить и повторять ценные карточки, чем бегло пройти все. Не вошедшие ${pl(outCards, ['карточка', 'карточки', 'карточек'])} дают ≈ ${fmtShare(outMass)} экзамена, и часть таких вопросов вы всё равно решите здравым смыслом. Добавите время — маршрут расширится сам.`,
  ]);
}
// share of the exam: 0.0512 → «5%», 0.004 → «0,4%»
export function fmtShare(x) {
  const v = Math.max(0, x) * 100;
  if (v >= 1 || v === 0) return `${Math.round(v)}%`;
  return `${(Math.round(v * 10) / 10).toString().replace('.', ',')}%`;
}

// test access (Р31): the run / exam screens register current() / answer(ok) while they are mounted
export function setTestHook(h) {
  const t = globalThis.window?.__DGT2_TEST__;
  if (!t) return;
  t.current = h?.current || (() => null);
  t.answer = h?.answer || (() => false);
}
// expand «Сегодня могу больше» of a banner (delegated)
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-bmore]');
  if (!m) return;
  const body = m.parentElement.querySelector('[data-bmore-body]');
  if (body) { body.hidden = false; m.hidden = true; }
});
