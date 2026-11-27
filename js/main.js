// Boot (V2 2.5), routing (11.0: + #plan, #stage/N/tier) and the bottom navigation (6.1), brand «DGT Адаптив» (Р1).
import { D, loadCore, loadQuestions, loadDict } from './data.js';
import { S, save } from './store.js';
import * as srs from './srs.js';
import { applyLang } from './lang.js';
import { icon } from './icons.js';
import { esc, $, TEST_MODE } from './util.js';
import * as today from './screens/today.js';
import * as trainer from './screens/trainer.js';
import * as run from './screens/run.js';
import * as tests from './screens/tests.js';
import * as exam from './screens/exam.js';
import * as book from './screens/book.js';
import * as profile from './screens/profile.js';
import * as welcome from './screens/welcome.js';
import * as planScreen from './screens/plan.js';
import { setTestHook, BRAND } from './ui.js';

const NAV = [
  ['today', 'Сегодня', 'home', 'homeFill'],
  ['tests', 'Тесты', 'tests', 'testsFill'],
  ['trainer', 'Тренажёр', 'bolt', 'bolt'],
  ['book', 'Учебник', 'book', 'bookFill'],
  ['profile', 'Профиль', 'user', 'userFill'],
];

const ROUTES = [
  [/^(?:today)?$/, today.screen],
  [/^tests(?:\/(\w+))?$/, tests.screen],
  [/^trainer(?:\/(\w+))?$/, trainer.screen],
  [/^stage\/(\d+)(?:\/(\d))?$/, trainer.stageScreen],
  [/^plan$/, planScreen.screen],
  [/^run$/, run.screen],
  [/^exam\/([\w:-]+)\/(\w+)$/, exam.screen],
  [/^result\/([\w-]+)$/, exam.resultScreen],
  [/^review\/([\w-]+)\/(\d+)$/, exam.reviewScreen],
  [/^book(?:\/(\w+))?$/, book.screen],
  [/^read\/(theory|summary)\/([\w-]+)(?:\/(\w+))?$/, book.readScreen],
  [/^profile$/, profile.screen],
  [/^(settings|transfer|stats|about)$/, profile.subScreen],
  [/^welcome(?:\/(\d))?$/, welcome.screen],
];

let current = null;

function navHtml(active) {
  return `<nav class="nav" aria-label="Разделы">
    <div class="side-brand"><span class="logo">B</span><span class="brand">${BRAND}</span></div>
    ${NAV.map(([r, t, off, on]) => r === 'trainer'
      ? `<a href="#trainer" class="fab" ${active === r ? 'aria-current="page"' : ''}><span class="ring">${icon('bolt')}</span>${t}</a>`
      : `<a href="#${r}" ${active === r ? 'aria-current="page"' : ''}><span class="ico-off">${icon(off)}</span><span class="ico-on">${icon(on)}</span>${t}</a>`).join('')}
  </nav>`;
}

export async function route() {
  const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  if (!S.set.onboarded && !hash.startsWith('welcome')) { location.replace('#welcome'); return; }
  let match = null, fn = null;
  for (const [re, f] of ROUTES) { const m = re.exec(hash); if (m) { match = m; fn = f; break; } }
  if (!fn) { location.replace('#today'); return; }
  try { current?.unmount?.(); } catch (e) { console.error(e); }
  setTestHook(null);
  const app = $('#app');
  const view = await fn(...match.slice(1));
  if (!view) return;
  current = view;
  document.body.dataset.exam = view.exam ? '1' : '0';
  app.innerHTML = (view.nav ? navHtml(view.nav) : '') + `<main id="view" class="screen${view.nav ? '' : ' bare'}">${view.html}</main>`;
  document.title = view.title ? `${view.title} · ${BRAND}` : BRAND;
  if (!view.keepScroll) window.scrollTo(0, view.scroll || 0);
  view.mount?.($('#view'));
}

export function go(hash, replace = false) {
  if (('#' + hash) === location.hash) route(); else if (replace) location.replace('#' + hash); else location.hash = hash;
}

async function boot() {
  applyLang();
  try {
    await Promise.all([loadCore(), loadQuestions()]);   // v2: the model needs the questions before the first screen (2.5)
    srs.init(D);
  } catch (e) {
    $('#app').innerHTML = `<main class="screen bare"><div class="wrap page stack g16" style="padding-top: 64px">
      <p class="t22">Не удалось загрузить данные</p><p class="t14 muted">${esc(e.message)}</p>
      <button class="btn primary" onclick="location.reload()">Обновить</button></div></main>`;
    return;
  }
  if (TEST_MODE) window.__DGT2_TEST__ = srs.testApi();             // Р31: only with ?test=1
  window.addEventListener('hashchange', route);
  await route();
  if (current?.onData) current.onData();
  loadDict();
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
  idle(() => srs.refresh({ today: true }).catch(() => {}));
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

// Russian typography (11.9): short words and numbers never end a line
const NB = ' ';
const SHORT = /(^|[\s(«"„—-])(в|во|к|ко|с|со|и|а|о|об|у|не|ни|на|по|за|из|от|до|без|для|при|или|но|же|ли|бы|да|то|из-за)\s(?=\S)/giu;
function typo(t) {
  let s = t.replace(SHORT, `$1$2${NB}`).replace(SHORT, `$1$2${NB}`);
  return s.replace(/(\d)\s(?=[^\s\d])/g, `$1${NB}`).replace(/\s—/g, `${NB}—`);
}
function typoTree(root) {
  if (root.nodeType === 3) { const v = typo(root.data); if (v !== root.data) root.data = v; return; }
  if (root.nodeType !== 1 || root.closest('input, textarea, script, style, svg')) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) { if (n.parentElement?.closest('script, style')) continue; const v = typo(n.data); if (v !== n.data) n.data = v; }
}
new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach(typoTree); })
  .observe(document.body, { childList: true, subtree: true });

window.addEventListener('beforeunload', () => save(true));
boot();
