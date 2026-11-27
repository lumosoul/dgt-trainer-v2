// Static checks of the sources — V2 14.1.6 / 3.1–3.5: storage keys only dgt2.* (reading dgt.progress.v2 in store.js is
// the one exception), caches only adaptive-*, sw.js deletes only old adaptive-shell-*, CORE = all js/**/*.js + listed
// resources (all existing), VERSION = tools/bump-sw.mjs --check, no browser globals in the pure engine + planner.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from '../helpers/data.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(rel)); else if (e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}
const JS = walk('js').sort();
const SOURCES = [...JS, 'sw.js'];
// string constants of a file: const NAME = 'value' / `value` (one level of ${…} substitution)
function constants(src, extra = {}) {
  const map = { ...extra };
  for (const m of src.matchAll(/(?:export\s+)?const\s+([A-Z_][A-Z0-9_]*)\s*=\s*(['`])([^'`]*)\2/g)) map[m[1]] = m[3];
  for (const k of Object.keys(map)) map[k] = map[k].replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (_, n) => map[n] ?? `\${${n}}`);
  return map;
}
const STORE_CONST = constants(read('js/store.js'));

describe('isolation on one origin (3.1, 3.5)', () => {
  test('localStorage keys: only dgt2.* (dgt.progress.v2 is only read, in store.js)', () => {
    let calls = 0;
    for (const f of SOURCES) {
      const src = read(f), consts = constants(src, STORE_CONST);
      for (const m of src.matchAll(/localStorage\.(setItem|removeItem|getItem)\(\s*([^,)]+)/g)) {
        calls++;
        const [, op, raw] = m, arg = raw.trim();
        let key = null;
        if (/^'[^']*'$/.test(arg)) key = arg.slice(1, -1);
        else if (/^[A-Z_][A-Z0-9_]*$/.test(arg)) key = consts[arg];
        else if (arg === 'k' && f === 'js/store.js' && /function lsGet\(k\)/.test(src) && op === 'getItem') continue;   // lsGet wrapper
        assert.ok(key != null, `${f}: unresolved key ${arg}`);
        if (key === 'dgt.progress.v2') { assert.equal(f, 'js/store.js'); assert.equal(op, 'getItem'); continue; }
        assert.ok(key.startsWith('dgt2.'), `${f}: ${op}(${key})`);
      }
      for (const m of src.matchAll(/lsGet\(\s*([^)]+)\)/g)) {
        const arg = m[1].trim();
        if (arg === 'k') continue;
        const key = /^'/.test(arg) ? arg.slice(1, -1) : consts[arg];
        assert.ok(key && (key.startsWith('dgt2.') || key === 'dgt.progress.v2'), `${f}: lsGet(${arg})`);
      }
    }
    assert.ok(calls >= 5);
  });
  test('Cache Storage: only adaptive-* caches are opened or deleted', () => {
    for (const f of SOURCES) {
      const src = read(f), consts = constants(src);
      for (const m of src.matchAll(/caches\.(open|delete)\(\s*([^)]+)\)/g)) {
        const arg = m[2].trim();
        if (f === 'sw.js' && m[1] === 'delete' && arg === 'k') continue;    // the activate loop, checked below
        const key = /^'/.test(arg) ? arg.slice(1, -1) : consts[arg];
        assert.ok(key && key.startsWith('adaptive-'), `${f}: caches.${m[1]}(${arg} = ${key})`);
      }
    }
  });
  test('sw.js deletes only old adaptive-shell-* on activation', () => {
    const src = read('sw.js'), c = constants(src);
    assert.equal(c.PREFIX, 'adaptive-');
    assert.match(c.SHELL, /^adaptive-shell-/); assert.equal(c.MEDIA, 'adaptive-media-v1');
    const del = [...src.matchAll(/caches\.delete\(/g)];
    assert.equal(del.length, 1);
    assert.match(src, /if \(k\.startsWith\(`\$\{PREFIX\}shell-`\) && k !== SHELL\) await caches\.delete\(k\)/);
    assert.ok(!/startsWith\('shell-'\)/.test(src));
  });
  test('manifest id and names', () => {
    const m = JSON.parse(read('manifest.webmanifest'));
    assert.equal(m.id, 'dgt-adaptive'); assert.equal(m.name, 'DGT Адаптив'); assert.equal(m.short_name, 'DGT Адаптив');
  });
  test('transfer names: file dgt-adaptive-*, gist dgt-adaptive-progress.json «DGT Adaptive progress»', () => {
    const src = read('js/transfer.js');
    assert.match(src, /dgt-adaptive-\$\{dayKey\(\)\}/);
    assert.match(src, /const FILE = 'dgt-adaptive-progress\.json'/);
    assert.match(src, /const DESCRIPTION = 'DGT Adaptive progress'/);
    assert.ok(!src.includes('dgt-trainer-progress'));
  });
});

describe('service worker shell (13.1)', () => {
  test('CORE = every js/**/*.js + the listed resources; all paths exist', () => {
    const src = read('sw.js');
    const core = [.../const CORE = \[([\s\S]*?)\];/.exec(src)[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    const jsInCore = core.filter((p) => p.startsWith('js/') && p.endsWith('.js')).sort();
    assert.deepEqual(jsInCore, JS);
    for (const p of core) if (p !== './') assert.ok(fs.existsSync(path.join(ROOT, p)), `missing ${p}`);
    for (const p of ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'vendor/qrcode.js', 'vendor/jsQR.js',
      'fonts/manrope-latin.woff2', 'fonts/manrope-latin-ext.woff2', 'fonts/manrope-cyrillic.woff2',
      'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-180.png', 'icons/favicon-64.png']) assert.ok(core.includes(p), p);
    assert.equal(new Set(core).size, core.length);
  });
  test('VERSION equals tools/bump-sw.mjs --check', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/bump-sw.mjs'), '--check'], { encoding: 'utf8' });
    const v = /const VERSION = '([0-9a-f]+)'/.exec(read('sw.js'))[1];
    assert.equal(r.stdout.trim(), v, 'run: node tools/bump-sw.mjs');
    assert.equal(r.status, 0);
  });
});

describe('pure modules (Р2, 2.4)', () => {
  test('num.js, memory.js, model.js, planner.js: no window / document / localStorage / fetch; engine imports only', () => {
    for (const f of ['js/num.js', 'js/memory.js', 'js/model.js', 'js/planner.js']) {
      const src = read(f);
      for (const w of ['window', 'document', 'localStorage', 'fetch']) assert.ok(!new RegExp(`\\b${w}\\b`).test(src), `${f} mentions ${w}`);
      for (const m of src.matchAll(/from\s+'([^']+)'/g)) assert.ok(['./num.js', './memory.js', './model.js'].includes(m[1]), `${f} imports ${m[1]}`);
    }
  });
  test('store.js / srs.js / transfer.js / planner.js read the time only through util.now() (Р31)', () => {
    for (const f of ['js/store.js', 'js/srs.js', 'js/transfer.js']) {
      const src = read(f);
      assert.ok(!/Date\.now\(\)/.test(src), `${f}: Date.now()`);
      assert.ok(!/new Date\(\)/.test(src), `${f}: new Date()`);
    }
    assert.ok(!/new Date\(\)/.test(read('js/planner.js')));
  });
});
