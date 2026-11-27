// E2E of DGT Адаптив (V2 14.2–14.4) in headless Chrome (playwright-core + system Chrome).
//   node tests/e2e/run.mjs                       — starts its own static server over versions/ on a free port
//   E2E_BASE=http://127.0.0.1:8765/ node …       — use a running server of the versions/ folder (one origin for v1/v2/v3)
//   E2E_ONLY='E3|matrix' node …                  — only the scenarios whose name matches the regexp
//   E2E_QUICK=1 node …                           — skip the view matrix
//   E2E_JOBS=3 node …                            — scenarios in parallel (each in its own fresh browser context)
//   PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs, CHROME=/usr/bin/google-chrome
// Every scenario runs in a fresh browser context (own localStorage, Cache Storage, service workers); a console error,
// an unhandled page error or an HTTP error of the app fails it. Screenshots (390×844 unless the scenario says
// otherwise): tests/e2e/shots/. Exit code 0 only when every check of every scenario passed.
import fs from 'node:fs';
import path from 'node:path';
import { loadPlaywright, startServer, VERSIONS, SHOTS, T } from './lib.mjs';
import { SCENARIOS } from './scenarios.mjs';

fs.mkdirSync(SHOTS, { recursive: true });
const { chromium } = await loadPlaywright();

let server = null, base = process.env.E2E_BASE;
if (base) base = base.endsWith('/') ? base : `${base}/`;
else { server = await startServer(VERSIONS); base = server.base; }
for (const v of ['v1-classic', 'v2-adaptive']) {
  const r = await fetch(`${base}${v}/`).catch(() => null);
  if (!r || !r.ok) { console.error(`server ${base} does not serve ${v}/`); process.exit(2); }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--disable-gpu'] });
const env = { browser, base, versions: VERSIONS };
const only = process.env.E2E_ONLY ? new RegExp(process.env.E2E_ONLY, 'i') : null;
const list = SCENARIOS.filter((s) => (!only || only.test(s.name)) && !(process.env.E2E_QUICK && s.opts.slow));
const jobs = Math.max(1, +process.env.E2E_JOBS || 1);

const results = [];
async function runOne(s) {
  const t0 = Date.now();
  const t = await T.create(env, { name: s.name, ...(s.opts.size || {}), clock: s.opts.clock ?? true });
  let crash = null;
  try {
    await Promise.race([
      s.fn(t, env),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${s.opts.timeout || 900} s`)), (s.opts.timeout || 900) * 1000)),
    ]);
  } catch (e) { crash = e; }
  if (crash) await t.shot(`FAIL-${s.name.split(' ')[0]}`).catch(() => {});
  await t.close();
  const errs = [...new Set(t.errs)];
  const r = { name: s.name, ms: Date.now() - t0, checks: t.nChecks, fails: t.fails, errs, crash: crash && (crash.stack || String(crash)).split('\n').slice(0, 3).join(' ⏎ '), notes: t.notes };
  r.ok = !r.fails.length && !r.errs.length && !r.crash;
  results.push(r);
  const mark = r.ok ? '✔' : '✖';
  console.log(`${mark} ${r.name} — ${r.checks} checks, ${(r.ms / 1000).toFixed(1)} s`);
  for (const f of r.fails) console.log(`    ✖ ${f}`);
  for (const e of r.errs.slice(0, 8)) console.log(`    ✖ ${e}`);
  if (r.crash) console.log(`    ✖ CRASH ${r.crash}`);
  for (const n of r.notes) console.log(`    · ${n}`);
}

const queue = [...list];
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => { while (queue.length) await runOne(queue.shift()); }));

await browser.close();
await server?.kill();
const okN = results.filter((r) => r.ok).length;
const checks = results.reduce((a, r) => a + r.checks, 0), failedChecks = results.reduce((a, r) => a + r.fails.length + r.errs.length + (r.crash ? 1 : 0), 0);
console.log(`\n${okN}/${results.length} scenarios passed · ${checks - failedChecks}/${checks} checks passed · ${(results.reduce((a, r) => a + r.ms, 0) / 1000).toFixed(0)} s`);
fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify(results, null, 1));
process.exit(okN === results.length ? 0 : 1);
