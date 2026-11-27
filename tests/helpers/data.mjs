// Loads data/*.json into the app's D object (as data.js loadCore() + loadQuestions() do) for Node tests.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { D } from '../../js/data.js';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const readJSON = (f) => JSON.parse(fs.readFileSync(`${ROOT}data/${f}.json`, 'utf8'));
let loaded = null;
export function loadData() {
  if (loaded) return loaded;
  const core = readJSON('core'), cards = readJSON('cards'), questions = readJSON('questions');
  D.core = core; D.cards = cards;
  for (const c of cards) { D.card.set(c.id, c); D.stageOf.set(c.id, c.st); if (c.k === 'sg') D.signByCode.set(c.code, c); }
  D.chapter = new Map(core.chapters.map((c) => [c.id, c]));
  D.test = new Map(core.tests.map((t) => [t.id, t]));
  D.stage = new Map(core.stages.map((s) => [s.n, s]));
  D.questions = questions;
  for (const q of questions) {
    D.q.set(q.id, q);
    for (const cid of q.c || []) { if (!D.cardQs.has(cid)) D.cardQs.set(cid, []); D.cardQs.get(cid).push(q.id); }
  }
  loaded = D;
  return D;
}
// 'YYYY-MM-DD' of a local date n days after `date`.
export function keyPlus(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
