// Shared helpers of the e2e suite of DGT Адаптив (V2 14.2–14.4): environment (static server, browser), a scenario
// context `T` (fresh browser context, error capture, navigation, screen checks, UI answering), parsing of the numbers
// the screens show. Everything the suite asserts about a screen goes through `T.check()` (soft, collected) or
// `T.must()` (hard, stops the scenario).
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIR = path.resolve(HERE, '../..');            // versions/v2-adaptive
export const VERSIONS = path.resolve(APP_DIR, '..');           // versions/ (one origin for v1 / v2 / v3)
export const SHOTS = path.join(HERE, 'shots');

// playwright-core: $PLAYWRIGHT_CORE, then tests/node_modules (npm i in tests/), then the shared tools folder of the
// workspace (no install needed on this machine)
export async function loadPlaywright() {
  const cands = [
    process.env.PLAYWRIGHT_CORE,
    path.join(APP_DIR, 'tests/node_modules/playwright-core/index.mjs'),
    'playwright-core',
    '/tmp/claude-1000/-home-ms-Projects-dgt-driving-practicatest/047fed4c-edd1-4d97-a78a-96e3c1942b43/scratchpad/tools/node_modules/playwright-core/index.mjs',
  ].filter(Boolean);
  for (const c of cands) {
    try {
      const spec = c.startsWith('/') ? pathToFileURL(c).href : c;
      if (c.startsWith('/') && !fs.existsSync(c)) continue;
      return await import(spec);
    } catch { /* next */ }
  }
  throw new Error('playwright-core not found: set PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs or run npm i in tests/');
}

export async function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}
// python3 -m http.server over `dir` on `port`; resolves when it answers
export async function startServer(dir, port) {
  port ||= await freePort();
  const proc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '-d', dir], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}/`;
  for (let k = 0; k < 100; k++) {
    try { const r = await fetch(base); if (r.ok || r.status === 404) break; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { port, base, proc, async kill() { proc.kill(); await new Promise((r) => proc.once('exit', r)); } };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const norm = (s) => String(s ?? '').replace(/[\s  ]+/g, ' ').trim();
// «45 мин» → 45, «2 ч 15 мин» → 135, «2 ч» → 120
export function parseMin(s) {
  const m = /(?:(\d+)\s*ч)?\s*(?:(\d+)\s*мин)?/.exec(norm(s).replace(/^.*?(?=\d)/, ''));
  if (!m || (!m[1] && !m[2])) return null;
  return (+(m[1] || 0)) * 60 + (+(m[2] || 0));
}
export function fmtMin(min) {
  min = Math.max(0, Math.round(min));
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
}
export const pctOf = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
// «81% (72–89%)» → { p: 81, lo: 72, hi: 89 }
export function parseRange(s) {
  const m = /(\d+)%\s*\((\d+)–(\d+)%\)/.exec(norm(s));
  return m ? { p: +m[1], lo: +m[2], hi: +m[3] } : null;
}

// ------------------------------------------------------------------- page side --
// In-page check of the current screen: no NaN / undefined / Infinity / null / [object …] in the visible text or in any
// attribute (SVG paths, styles), percentages in 0…100, «P% (lo–hi%)» ordered, no horizontal overflow.
function pageCheck() {
  const out = { bad: [], overflow: [], scrollW: document.documentElement.scrollWidth, innerW: innerWidth };
  const roots = [document.querySelector('#app'), ...document.querySelectorAll('.veil, .toast:not([hidden])')].filter(Boolean);
  const text = roots.map((r) => r.innerText || '').join('\n');
  for (const m of text.matchAll(/\bNaN\b|\bundefined\b|\bInfinity\b|\[object \w+\]|\bnull\b/g)) out.bad.push(`text «${text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, ' ')}»`);
  for (const r of roots) {
    for (const el of r.querySelectorAll('*')) {
      for (const a of el.attributes) if (/NaN|undefined|Infinity|\[object/.test(a.value)) out.bad.push(`attr ${el.tagName.toLowerCase()}.${a.name}="${a.value.slice(0, 80)}"`);
    }
  }
  const t = text.replace(/[\s  ]+/g, ' ');
  for (const m of t.matchAll(/(^|[^\d,])(-?\d+)%/g)) if (+m[2] < 0 || +m[2] > 100) out.bad.push(`percent ${m[2]}%`);
  for (const m of t.matchAll(/(\d+)%\s*\((\d+)–(\d+)%\)/g)) if (!(+m[2] <= +m[1] && +m[1] <= +m[3])) out.bad.push(`range ${m[0]}`);
  for (const m of t.matchAll(/(\d+)–(\d+)%/g)) if (+m[1] > +m[2]) out.bad.push(`range ${m[0]}`);
  if (document.documentElement.scrollWidth > innerWidth + 1) out.overflow.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${innerWidth}`);
  for (const el of document.querySelectorAll('#app *')) {
    if (el.closest('svg, .nav') || getComputedStyle(el).position === 'fixed') continue;
    const b = el.getBoundingClientRect();
    if (b.width && b.height && (b.right > innerWidth + 1 || b.left < -1)) {
      // horizontally scrollable containers (tabs, chips) may hold wider children
      let p = el.parentElement, scroller = false;
      while (p && p.id !== 'app') { const ov = getComputedStyle(p).overflowX; if (ov === 'auto' || ov === 'scroll' || ov === 'hidden') { scroller = true; break; } p = p.parentElement; }
      if (!scroller) out.overflow.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} [${Math.round(b.left)}…${Math.round(b.right)}] «${(el.innerText || '').slice(0, 40).replace(/\s+/g, ' ')}»`);
    }
  }
  out.overflow = out.overflow.slice(0, 6);
  return out;
}

// does the test hook's «correct» index point at the right option of the data? (independent of the app's logic)
async function verifyCorrect() {
  const { D } = await import('./js/data.js');
  const c = window.__DGT2_TEST__.current();
  if (!c || c.kind === 'intro' || c.correct == null) return { ok: true };
  const el = document.querySelector(`#view [data-opt="${c.correct}"]`);
  if (!el) return { ok: false, why: `no option ${c.correct}` };
  const n = (s) => String(s || '').replace(/[\s  ]+/g, ' ').trim();
  const en = n(el.querySelector('.txt .en')?.textContent);
  if (c.kind === 'q') {
    const q = D.q.get(c.id);
    return { ok: !!q && en === n(q.o[q.a][0]), why: `«${en}» vs «${q && q.o[q.a][0]}»` };
  }
  const card = D.card.get(c.id);
  if (!card) return { ok: false, why: `no card ${c.id}` };
  const img = el.querySelector('img');
  if (img) return { ok: img.getAttribute('src') === card.img, why: `${img.getAttribute('src')} vs ${card.img}` };
  const want = card.k === 'sg' ? card.n[0] : card.a[0];
  return { ok: en === n(want), why: `«${en}» vs «${want}»` };
}

// records every toast text (util.toast writes into one .toast element)
const TOAST_INIT = `(() => {
  window.__toasts = [];
  const seen = new WeakMap();
  const mo = new MutationObserver(() => {
    const el = document.querySelector('.toast');
    if (el && !el.hidden && el.textContent && seen.get(el) !== el.textContent + '|' + el.dataset.n) {
      window.__toasts.push(el.textContent);
      el.dataset.n = String(window.__toasts.length);
      seen.set(el, el.textContent + '|' + el.dataset.n);
    }
  });
  document.addEventListener('DOMContentLoaded', () => mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] }));
})();`;

// -------------------------------------------------------------------- context --
export class T {
  constructor(env, ctx, p, opts) {
    Object.assign(this, { env, ctx, p, W: opts.w, H: opts.h, name: opts.name || 'x', clock: !!opts.clock });
    this.errs = []; this.fails = []; this.notes = []; this.nChecks = 0;
    this.V2 = `${env.base}v2-adaptive/`;
    this.allowHttp = [];               // regexps of URLs whose HTTP errors are expected (none by default)
  }
  static async create(env, opts = {}) {
    opts = { w: 390, h: 844, clock: true, ...opts };
    const ctx = await env.browser.newContext({ viewport: { width: opts.w, height: opts.h }, locale: 'ru-RU', timezoneId: 'Europe/Madrid', ...(opts.ctx || {}) });
    if (opts.clock) await ctx.clock.install();
    await ctx.addInitScript(TOAST_INIT);
    const p = await ctx.newPage();
    const t = new T(env, ctx, p, opts);
    t.watch(p);
    return t;
  }
  watch(p) {
    p.on('console', (m) => { if (m.type() === 'error') this.errs.push(`[console] ${m.text()} @ ${(m.location()?.url || '').replace(this.env.base, '/')}`); });
    p.on('pageerror', (e) => this.errs.push(`[pageerror] ${e.message}`));
    p.on('response', (r) => {
      const u = r.url();
      if (r.status() >= 400 && u.startsWith(this.env.base) && !/favicon\.ico$/.test(u) && !this.allowHttp.some((re) => re.test(u))) this.errs.push(`[http ${r.status()}] ${u.replace(this.env.base, '/')}`);
    });
  }
  // ---- assertions
  check(ok, msg) { this.nChecks++; if (!ok) this.fails.push(msg); return !!ok; }
  must(ok, msg) { this.nChecks++; if (!ok) throw new Error(msg); }
  note(msg) { this.notes.push(msg); }
  // ---- clock (Playwright fake timers that keep real-time flow; fastForward = user thinking time)
  async ff(ms) { if (this.clock && ms > 0) await this.ctx.clock.fastForward(Math.round(ms)); }
  // ---- page
  ev(fn, arg) { return this.p.evaluate(fn, arg); }
  async idle() { try { await this.p.evaluate(() => window.__DGT2_TEST__?.idle()); } catch { /* navigation */ } }
  state() { return this.p.evaluate(() => window.__DGT2_TEST__.state()); }
  forecast() { return this.p.evaluate(() => window.__DGT2_TEST__.forecast()); }
  hash() { return this.p.evaluate(() => location.hash); }
  srs(fn, arg) { return this.p.evaluate(async ([src, a]) => { const srs = await import('./js/srs.js'); return new Function('srs', 'a', `return (${src})(srs, a);`)(srs, a); }, [fn.toString(), arg]); }
  async toasts() { return (await this.p.evaluate(() => window.__toasts || [])).map(norm); }
  async lastToast() { const t = await this.toasts(); return t[t.length - 1] || ''; }
  async text(sel = '#view') { return norm(await this.p.evaluate((s) => document.querySelector(s)?.innerText || '', sel)); }
  async texts(sel) { return (await this.p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText ?? e.textContent), sel)).map(norm); }
  async has(sel) { return !!(await this.p.$(sel)); }
  async dayKey(plus = 0) {
    return this.p.evaluate(async (n) => { const u = await import('./js/util.js'); const d = u.parseDay(u.dayKey()); d.setDate(d.getDate() + n); return u.dayKey(d); }, plus);
  }
  async open(query = '?test=1', hash = '') {
    await this.p.goto(`${this.V2}${query}${hash}`, { waitUntil: 'load' });
    await this.p.waitForFunction(() => document.querySelector('#view') && window.__DGT2_TEST__, null, { timeout: 30000 });
    await this.settle();
  }
  async reload() {
    await this.p.reload({ waitUntil: 'load' });
    await this.p.waitForFunction(() => document.querySelector('#view') && (window.__DGT2_TEST__ || !/test=1/.test(location.search)), null, { timeout: 30000 });
    await this.settle();
  }
  // page.waitForFunction treats a returned Promise as truthy (an async predicate resolves at once): async conditions
  // (Cache Storage, service workers) are polled from here instead. Throws on timeout, like waitForFunction.
  async waitAsync(fn, arg = null, { timeout = 30000, polling = 300 } = {}) {
    const t0 = Date.now();
    for (;;) {
      let v = false;
      try { v = await this.p.evaluate(fn, arg); } catch { /* navigation in progress */ }
      if (v) return v;
      if (Date.now() - t0 > timeout) throw new Error(`waitAsync: timeout ${timeout} ms: ${String(fn).slice(0, 80)}`);
      await sleep(polling);
    }
  }
  async settle(ms = 150) { await this.idle(); await this.p.waitForTimeout(ms); await this.idle(); }
  // navigate to a hash and wait for the new screen
  async go(hash, { check = true, label = hash } = {}) {
    hash = hash.replace(/^#/, '');
    await this.p.evaluate(() => { const v = document.querySelector('#view'); if (v) v.__old = 1; });
    await this.p.evaluate((h) => { if (location.hash === `#${h}`) location.hash = ''; location.hash = h; }, hash);
    await this.p.waitForFunction(() => { const v = document.querySelector('#view'); return v && !v.__old; }, null, { timeout: 15000 }).catch(() => {});
    await this.settle(200);
    if (check) await this.screen(label);
  }
  // wait until a new #view replaces the current one after an action
  async after(action) {
    await this.p.evaluate(() => { const v = document.querySelector('#view'); if (v) v.__old = 1; });
    await action();
    await this.p.waitForFunction(() => { const v = document.querySelector('#view'); return v && !v.__old; }, null, { timeout: 15000 }).catch(() => {});
    await this.settle(150);
  }
  async click(sel, { wait = 150 } = {}) {
    const el = await this.p.waitForSelector(sel, { state: 'visible', timeout: 10000 });
    await el.click();
    await this.p.waitForTimeout(wait);
  }
  // screen-level checks: NaN & co, percentages, ranges, overflow
  async screen(label) {
    const r = await this.p.evaluate(pageCheck);
    this.check(!r.bad.length, `${label}: bad values: ${r.bad.slice(0, 4).join('; ')}`);
    this.check(!r.overflow.length, `${label} @${this.W}: overflow: ${r.overflow.join('; ')}`);
    return r;
  }
  async shot(name) {
    await this.p.waitForTimeout(80);
    await this.p.screenshot({ path: path.join(SHOTS, `${this.W}-${name}.png`), fullPage: true });
  }
  async close() { await this.ctx.close().catch(() => {}); }

  // ------------------------------------------------------------ first launch --
  // quick onboarding through the UI: days (7/14/28/56 → chips, other → date field), minutes: 'rec' | preset | own
  async onboard({ days = 28, min = 45, query = '?test=1', off = null } = {}) {
    await this.open(query);
    await this.click('[data-next]');                                  // 1 → 2
    await this.p.waitForSelector('#w-date');
    if ([7, 14, 28, 56].includes(days)) await this.click(`[data-quick="${days}"]`);
    else { await this.p.fill('#w-date', await this.dayKey(days)); await this.p.waitForTimeout(150); }
    await this.click('[data-next]:not([disabled])');                   // 2 → 3
    await this.p.waitForFunction(() => document.querySelector('#w-curve .pchart:not(.loading)') || /нет учебных дней/i.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 30000 });
    await this.click('[data-next]:not([disabled])');                   // 3 → 4
    await this.p.waitForSelector('[data-ps-rec]');
    await this.p.waitForFunction(() => !/Считаю план/.test(document.querySelector('#w-result')?.innerText || ''), null, { timeout: 30000 });
    if (off) for (const d of off) await this.click(`[data-ps-wd="${d}"]`);
    if (min !== 'rec') await this.setOwnMinutes(min);
    await this.click('[data-next]:not([disabled])');                   // 4 → 5
    await this.click('[data-skip]');
    await this.p.waitForSelector('#t-norm');
    await this.settle(200);
  }
  // minutes in a minutes picker on the current screen (step 4, «План», «Настройки»)
  async setOwnMinutes(min) {
    if ([15, 30, 45, 60, 90, 120, 180, 240].includes(min)) { await this.click(`[data-ps-min="${min}"]`); return; }
    await this.p.fill('#ps-own', String(min));
    await this.p.press('#ps-own', 'Enter');
    await this.p.waitForTimeout(200);
  }

  // ----------------------------------------------------------------- answers --
  current() { return this.p.evaluate(() => window.__DGT2_TEST__.current()); }
  // answers the item on screen through the UI (taps the option the hook marks as right — verified against the data —
  // or a wrong one), with `think` ms of user time before the tap. Returns { kind: 'card'|'q'|'intro'|'next'|'none', ok }.
  async answerUI(ok = true, { think = 12000 } = {}) {
    const p = this.p;
    const cur = await this.current();
    if (!cur) return { kind: 'none' };
    const hash = await this.hash();
    const inExam = hash.startsWith('#exam/');
    if (cur.kind === 'intro') {
      await this.ff(Math.min(think, 8000));
      await this.waitAdvance(() => p.click('#view [data-next], .bottom-bar [data-next]'), cur);
      return { kind: 'intro' };
    }
    if (cur.answered) {
      await this.waitAdvance(() => p.click('[data-next]'), cur);
      return { kind: 'next' };
    }
    const v = await p.evaluate(verifyCorrect);
    this.check(v.ok, `test hook «correct» does not match the data for ${cur.kind} ${cur.id}: ${v.why}`);
    await this.ff(think);
    const n = await p.$$eval('#view [data-opt]', (els) => els.length);
    const idx = ok ? cur.correct : [0, 1, 2, 3].find((k) => k !== cur.correct && k < n);
    await p.click(`#view [data-opt="${idx}"]`);
    if (inExam) {
      const mode = hash.split('/')[2];
      if (mode === 'exam') await this.waitAdvance(() => p.click('[data-next]'), cur);
      else { await p.waitForSelector('[data-next]:not([disabled])'); await this.waitAdvance(() => p.click('[data-next]'), cur); }
    } else {
      const auto = await p.evaluate(async () => (await import('./js/store.js')).S.set.auto);
      if (ok && auto) { await this.waitAdvance(() => this.ff(700), cur); }
      else { await p.waitForSelector('.sheet [data-next]'); await this.waitAdvance(() => p.click('.sheet [data-next]'), cur); }
    }
    return { kind: cur.kind, ok, again: !!cur.again };
  }
  async waitAdvance(action, cur) {
    const sig = (c) => (c ? `${c.kind}|${c.id}|${!!c.answered}` : 'none');
    const before = sig(cur);
    await action();
    await this.p.waitForFunction((b) => {
      const c = window.__DGT2_TEST__.current();
      const s = c ? `${c.kind}|${c.id}|${!!c.answered}` : 'none';
      return s !== b && !(c && c.answered);
    }, before, { timeout: 10000 }).catch(() => {});
    await this.p.waitForTimeout(30);
  }
  // n counted answers (cards + questions), wrong when wrongAt(k) for the k-th answer; stops at the end of the
  // session / exam. Returns { done, wrong, right, intros }
  async answerMany(n, { wrongAt = () => false, think = 12000, max = 400 } = {}) {
    // done/right/wrong: every answer; again: repeats of a card answered wrong earlier in the session (5.10), which the
    // summary «a / n верных ответов» does not count (as v1); counted / countedRight: the answers the summary counts
    const r = { done: 0, wrong: 0, right: 0, intros: 0, kinds: {}, again: 0, counted: 0, countedRight: 0 };
    for (let guard = 0; r.done < n && guard < max; guard++) {
      const cur = await this.current();
      if (!cur) break;
      const ok = cur.kind === 'intro' || cur.answered ? true : !wrongAt(r.done);
      const a = await this.answerUI(ok, { think });
      if (a.kind === 'none') break;
      if (a.kind === 'intro') { r.intros++; continue; }
      if (a.kind === 'next') continue;
      r.done++; r.kinds[a.kind] = (r.kinds[a.kind] || 0) + 1;
      if (ok) r.right++; else r.wrong++;
      if (a.again) r.again++; else { r.counted++; if (ok) r.countedRight++; }
    }
    return r;
  }

  // «Закрыть» of a running session / training; a session that already ended by itself (time, round) shows its summary
  async quitRun() {
    if (await this.current()) await this.after(() => this.click('[data-act="quit"]'));
    else await this.settle(200);
  }
  // quitRun + «Готово» on the summary when one is shown (back to the screen the session came from)
  async finishRun() {
    await this.quitRun();
    if (await this.p.$('[data-done]')) await this.after(() => this.click('[data-done]'));
  }

  // ------------------------------------------------------------- «Сегодня» --
  // the numbers of «Сегодня» as the user sees them
  async todayNums() {
    const raw = await this.p.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const tx = (s) => q(s)?.innerText || '';
      return {
        head: tx('.head'), big: tx('.head .t44'), range: tx('.head .t16.muted.num'), pill: tx('.head .pill'),
        norm: tx('#t-norm'), leftTxt: tx('#t-norm .t-ttl .t14.muted'), ring: q('#t-norm .nring')?.getAttribute('aria-label') || '', ttl: tx('#t-norm .t-ttl'),
        chips: [...document.querySelectorAll('#t-norm .chip')].map((e) => e.innerText), btn: tx('#t-norm .btn.primary'),
        sess: tx('#t-norm [data-sess]'), banner: tx('[data-banner]'), bannerKind: q('[data-banner]')?.dataset.banner || '',
        tiers: [...document.querySelectorAll('#view .tiers .tr')].map((e) => e.innerText), loss: [...document.querySelectorAll('#view .loss')].map((e) => e.innerText),
      };
    });
    const n = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v.map(norm) : norm(v)]));
    const P = /(\d+|—)%/.exec(n.big);
    n.P = P && P[1] !== '—' ? +P[1] : null;
    const R = /(\d+)–(\d+)%/.exec(n.range);
    n.lo = R ? +R[1] : n.P; n.hi = R ? +R[2] : n.P;
    const now = /Если бы экзамен был сегодня: (\d+|—)%/.exec(n.head);
    n.now = now && now[1] !== '—' ? +now[1] : null;
    const ring = /(\d+) из (\d+) минут нормы/.exec(n.ring);
    n.spent = ring ? +ring[1] : null; n.normMin = ring ? +ring[2] : null; n.done = /Норма выполнена/.test(n.ring);
    const left = /осталось ≈ (.+)$/.exec(n.leftTxt);
    n.left = left ? parseMin(left[1]) : null;
    const days = /До экзамена (\d+)/.exec(n.pill);
    n.N = days ? +days[1] : null;
    return n;
  }
  // consistency of «Сегодня» with the state behind it
  async checkToday(label, { prelim = null } = {}) {
    const n = await this.todayNums();
    const fc = await this.forecast();
    const st = await this.state();
    const c = this.check.bind(this);
    c(n.P != null && n.P >= 0 && n.P <= 99, `${label}: chance «${n.big}»`);
    c(n.lo <= n.P && n.P <= n.hi, `${label}: range ${n.lo}–${n.hi} around ${n.P}`);
    if (fc.fc != null && n.P != null) c(n.P === pctOf(fc.fc), `${label}: shown ${n.P}% vs forecast ${fc.fc}`);
    if (/Шанс сдать к/.test(n.head)) {
      c(n.now != null, `${label}: «Если бы экзамен был сегодня» missing: ${n.head}`);
      if (fc.now != null) c(n.now === pctOf(fc.now), `${label}: now ${n.now}% vs ${fc.now}`);
    }
    if (prelim != null) c(/предварительная оценка/.test(n.head) === prelim, `${label}: «предварительная оценка» expected ${prelim}`);
    const td = st.plan?.today;
    if (td && n.normMin != null) c(Math.abs(n.normMin - td.normSec / 60) <= 0.5, `${label}: ring norm ${n.normMin} vs normSec ${td.normSec}`);
    if (n.spent != null && n.left != null && n.normMin != null && !n.done) c(Math.abs(n.spent + n.left - n.normMin) <= 2, `${label}: ${n.spent} + ${n.left} ≠ ${n.normMin}`);
    if (n.N != null && st.set.exam) {
      const N = await this.p.evaluate(async (ex) => { const u = await import('./js/util.js'); return Math.round((u.parseDay(ex) - u.parseDay(u.dayKey())) / 864e5); }, st.set.exam);
      c(n.N === N, `${label}: pill «${n.pill}» vs ${N} days`);
    }
    await this.screen(label);
    return n;
  }
}
