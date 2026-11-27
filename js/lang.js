// Content language (8): EN · EN+RU · RU switch, anchored re-layout, word lookup.
import { S, setSetting } from './store.js';
import { D, loadDict } from './data.js';
import { esc, $, $$ } from './util.js';

export const LANGS = [['en', 'EN'], ['enru', 'EN+RU'], ['ru', 'RU']];

// [en, ru] -> bilingual markup; visibility is pure CSS (html[data-lang]) so nothing re-renders
export function tx(pair, cls = '') {
  if (!pair) return '';
  const [en, ru] = Array.isArray(pair) ? pair : [pair.en, pair.ru];
  return `<span class="tx${cls ? ' ' + cls : ''}"><span class="en" lang="en">${esc(en)}</span><span class="ru" lang="ru">${esc(ru || en)}</span></span>`;
}
// for content that already contains markup (book html)
export const txRaw = (en, ru) => `<span class="tx"><span class="en" lang="en">${en}</span><span class="ru" lang="ru">${ru || en}</span></span>`;
// one language only (for compact labels): follows EN / RU; EN+RU shows EN
export const one = (pair) => (S.set.lang === 'ru' ? pair[1] : pair[0]);

export function applyLang(lang = S.set.lang) {
  document.documentElement.dataset.lang = lang;
}

export function langSwitch() {
  if (S.set.real && document.body.dataset.exam === '1') return '';
  return `<div class="lang" role="group" aria-label="Язык содержания">${LANGS.map(([k, t]) =>
    `<button type="button" data-lang-set="${k}" aria-pressed="${S.set.lang === k}">${t}</button>`).join('')}</div>`;
}

// keep the block the reader is looking at exactly where it is (8.3)
export function setLang(lang) {
  if (lang === S.set.lang) return;
  const probeY = Math.min(window.innerHeight * 0.3, 220);
  let anchor = null, before = 0;
  for (const el of $$('.tx')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.bottom > probeY) { anchor = el; before = r.top; break; }
  }
  setSetting('lang', lang);
  applyLang(lang);
  $$('[data-lang-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.langSet === lang)));
  if (anchor) {
    const after = anchor.getBoundingClientRect().top;
    window.scrollBy(0, after - before);
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-lang-set]');
  if (b) { e.preventDefault(); setLang(b.dataset.langSet); }
});

// ------------------------------------------------------------ lookup (8.4) --
function caretAt(x, y) {
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  }
  return null;
}

function wordAt(x, y) {
  const c = caretAt(x, y);
  if (!c || c.node.nodeType !== 3) return null;
  const text = c.node.textContent;
  let a = c.offset, b = c.offset;
  const isW = (ch) => /[A-Za-z'’-]/.test(ch || '');
  if (!isW(text[a]) && isW(text[a - 1])) a = b = a - 1;
  if (!isW(text[a])) return null;
  while (a > 0 && isW(text[a - 1])) a--;
  while (b < text.length && isW(text[b])) b++;
  const word = text.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
  if (!word) return null;
  const range = document.createRange();
  range.setStart(c.node, a);
  range.setEnd(c.node, b);
  const rect = range.getBoundingClientRect();
  if (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4) return null;
  return { word, range, rect };
}

const SUFFIX = [['ies', 'y'], ['ves', 'f'], ['ing', ''], ['ing', 'e'], ['ed', ''], ['ed', 'e'], ['es', ''], ['s', ''], ["'s", ''], ['ly', ''], ['er', ''], ['est', '']];
function gloss(word) {
  const w = word.toLowerCase().replace(/’/g, "'");
  const dict = D.dict?.w || {};
  if (dict[w]) return dict[w];
  for (const [suf, add] of SUFFIX) if (w.endsWith(suf) && w.length > suf.length + 2) {
    const base = w.slice(0, -suf.length) + add;
    if (dict[base]) return dict[base];
    if (suf === 'ing' || suf === 'ed') { const dbl = w.slice(0, -suf.length); if (dbl.at(-1) === dbl.at(-2) && dict[dbl.slice(0, -1)]) return dict[dbl.slice(0, -1)]; }
  }
  return null;
}

function termFor(word, sentence) {
  const s = ' ' + sentence.toLowerCase().replace(/[^a-z0-9' -]+/g, ' ') + ' ';
  const w = word.toLowerCase();
  let best = null;
  for (const g of D.dict?.g || []) {
    for (const f of g.f) {
      if (!f.includes(' ') && f !== w) continue;
      if (!(' ' + f + ' ').includes(' ' + w + ' ') && f !== w) continue;
      if (s.includes(' ' + f + ' ') && (!best || f.length > best.f.length)) best = { f, en: g.en, ru: g.ru };
    }
  }
  return best;
}

let pop = null, mark = null;
function closePop() {
  pop?.remove(); pop = null;
  if (mark) { const p = mark.parentNode; if (p) { p.replaceChild(document.createTextNode(mark.textContent), mark); p.normalize(); } mark = null; }
}

export async function lookup(x, y) {
  const hit = wordAt(x, y);
  if (!hit) return false;
  const en = hit.range.startContainer.parentElement?.closest('.en');
  if (!en) return false;
  await loadDict();
  closePop();
  const tx = en.closest('.tx');
  const ru = tx?.querySelector(':scope > .ru')?.textContent?.trim();
  const sentence = en.textContent;
  const g = gloss(hit.word);
  const term = termFor(hit.word, sentence);
  try { mark = document.createElement('span'); mark.className = 'w on'; hit.range.surroundContents(mark); } catch { mark = null; }
  pop = document.createElement('div');
  pop.className = 'pop';
  pop.setAttribute('role', 'dialog');
  pop.innerHTML = `<div class="w-en" lang="en">${esc(hit.word)}</div>
    ${g ? `<div class="w-ru">${esc(g)}</div>` : '<div class="w-term">Перевода слова нет в словаре</div>'}
    ${term && term.f !== hit.word.toLowerCase() ? `<div class="w-term"><span lang="en">${esc(term.en)}</span> — ${esc(term.ru)}</div>` : term && !g ? `<div class="w-ru">${esc(term.ru)}</div>` : ''}
    ${ru && ru !== sentence ? `<div class="w-phrase">${esc(ru)}</div>` : ''}`;
  document.body.appendChild(pop);
  const r = hit.rect, pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = Math.min(Math.max(16, r.left + r.width / 2 - pw / 2), window.innerWidth - pw - 16);
  let top = r.bottom + 10;
  if (top + ph > window.innerHeight - 16) top = Math.max(16, r.top - ph - 10);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  return true;
}

// tap on an English word in content = translation; inside answer options a long press does it
let pressTimer = null, pressed = false;
document.addEventListener('pointerdown', (e) => {
  if (pop && !e.target.closest('.pop')) { closePop(); if (!e.target.closest('.en')) return; }
  const opt = e.target.closest('.opt, [data-longpress]');
  if (!opt || !e.target.closest('.en')) return;
  if (S.set.real && document.body.dataset.exam === '1') return;
  pressed = false;
  const { clientX: x, clientY: y } = e;
  pressTimer = setTimeout(async () => { pressed = await lookup(x, y); }, 480);
});
['pointerup', 'pointercancel', 'pointermove'].forEach((ev) => document.addEventListener(ev, (e) => {
  if (ev === 'pointermove' && pressTimer && (Math.abs(e.movementX) + Math.abs(e.movementY) < 6)) return;
  clearTimeout(pressTimer); pressTimer = null;
}, true));
document.addEventListener('click', async (e) => {
  if (pressed) { pressed = false; e.preventDefault(); e.stopPropagation(); return; }
  if (e.target.closest('.opt, [data-longpress], button, a, .pop')) return;
  if (!e.target.closest('.en')) return;
  if (S.set.real && document.body.dataset.exam === '1') return;
  await lookup(e.clientX, e.clientY);
}, true);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('.opt')) e.preventDefault(); });
window.addEventListener('scroll', () => closePop(), { passive: true });
window.addEventListener('hashchange', () => closePop());
