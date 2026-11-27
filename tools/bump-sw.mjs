#!/usr/bin/env node
// V2 13.1: VERSION in sw.js = first 10 hex of SHA-1 over the contents of every CORE file (in list order; './' is the
// same index.html and is skipped) followed by data/files.json.
//   node tools/bump-sw.mjs          — rewrites `const VERSION = '…'` in sw.js
//   node tools/bump-sw.mjs --check  — writes nothing, prints the computed value, exit 1 if sw.js differs
// Missing CORE files are an error (the service worker install would fail on them).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SW = path.join(ROOT, 'sw.js');

export function readCore(src = fs.readFileSync(SW, 'utf8')) {
  const m = /const CORE = \[([\s\S]*?)\];/.exec(src);
  if (!m) throw new Error('sw.js: CORE list not found');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
export function computeVersion(root = ROOT) {
  const src = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const files = readCore(src).filter((f) => f !== './');
  const missing = files.filter((f) => !fs.existsSync(path.join(root, f)));
  if (missing.length) throw new Error(`CORE files missing: ${missing.join(', ')}`);
  const h = crypto.createHash('sha1');
  for (const f of files) h.update(fs.readFileSync(path.join(root, f)));
  h.update(fs.readFileSync(path.join(root, 'data/files.json')));
  return h.digest('hex').slice(0, 10);
}
export function currentVersion(src = fs.readFileSync(SW, 'utf8')) {
  const m = /const VERSION = '([0-9a-f]*)';/.exec(src);
  return m ? m[1] : null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  try {
    const v = computeVersion();
    const src = fs.readFileSync(SW, 'utf8');
    if (check) {
      console.log(v);
      process.exit(currentVersion(src) === v ? 0 : 1);
    }
    fs.writeFileSync(SW, src.replace(/const VERSION = '[0-9a-f]*';/, `const VERSION = '${v}';`));
    console.log(`sw.js VERSION = ${v}`);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
