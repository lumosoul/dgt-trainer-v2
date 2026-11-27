// Small helpers shared by every screen.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Clock (V2 2.2, Р31). In the whole of v2 the current time is read only through now() / nowMin() / dayKey().
// Test clock: with ?test=1 in the address, the parameter shift=<days> moves «now» by whole days; without test=1 the
// shift is ignored. _setClock(fn) replaces the clock in unit tests (fn() → ms).
function readTestShift() {
  try {
    const p = new URLSearchParams(globalThis.location?.search || '');
    if (p.get('test') !== '1') return { on: false, shift: 0 };
    return { on: true, shift: parseInt(p.get('shift') || '0', 10) || 0 };
  } catch { return { on: false, shift: 0 }; }
}
const TEST = readTestShift();
export const TEST_MODE = TEST.on;
export const CLOCK_SHIFT_DAYS = TEST.shift;
let clockFn = () => Date.now() + TEST.shift * 86400000;
export const now = () => clockFn();
export const nowMin = () => Math.floor(now() / 60000);
export function _setClock(fn) { clockFn = typeof fn === 'function' ? fn : () => Date.now() + TEST.shift * 86400000; }
export const nowDate = () => new Date(now());
export const DAY = 1440;

export function dayKey(d = new Date(now())) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}
export function parseDay(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export function daysBetween(a, b) { return Math.round((parseDay(dayKey(b)) - parseDay(dayKey(a))) / 86400000); }

// Russian plural: plural(5, ['день', 'дня', 'дней'])
export function plural(n, forms) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
}
export const nf = (n) => Number(n).toLocaleString('ru-RU');
export const pl = (n, forms) => `${nf(n)} ${plural(n, forms)}`;

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export const fmtDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
export const fmtDateShort = (d) => `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
export function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtDuration(sec) {
  const m = Math.round(sec / 60);
  if (m < 60) return pl(m, ['минута', 'минуты', 'минут']);
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
}

// rng / shuffle / hashStr / clamp: one implementation, in num.js (V2 2.2)
export { rng, shuffle, hashStr, clamp } from './num.js';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// toast ------------------------------------------------------------------
let toastTimer;
export function toast(text, ms = 2400) {
  let el = $('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// modal bottom sheet -----------------------------------------------------
export function openModal(html, { onClose, label = 'Окно' } = {}) {
  closeModal();
  const veil = document.createElement('div');
  veil.className = 'veil';
  veil.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(label)}"><div class="grab"></div>${html}</div>`;
  veil.addEventListener('click', (e) => { if (e.target === veil) closeModal(); });
  veil._onClose = onClose;
  document.body.appendChild(veil);
  document.body.style.overflow = 'hidden';
  return veil.querySelector('.modal');
}
export function closeModal() {
  const v = $('.veil');
  if (!v) return;
  v.remove();
  document.body.style.overflow = '';
  v._onClose?.();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

export function vibrate(ms) { try { navigator.vibrate?.(ms); } catch { /* not supported */ } }
