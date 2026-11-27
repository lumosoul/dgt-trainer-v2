// planner.buildNormQueue — V2 9.10, tests 14.1.5: section order, budget, quotas and the 600 limit with newToday,
// 75 % rule for reviews, bank errors ≤ 25 %, early reviews only with left.early > 0, no reserve questions, «к сроку»
// by Р35, spiral order of new cards with subtopic alternation; plus «Тренировать главу» (Р41) and the warm-up (9.16).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readJSON } from '../helpers/data.mjs';
import * as mdl from '../../js/model.js';
import * as mem from '../../js/memory.js';
import * as P from '../../js/planner.js';

const M = mdl.buildModel({ core: readJSON('core'), cards: readJSON('cards'), questions: readJSON('questions') });
const NOW = new Date(2026, 10, 26, 10, 0);
const now = Math.floor(NOW.getTime() / 60000);
const today0 = Math.floor(new Date(2026, 10, 26).getTime() / 60000);
const endOfDay = today0 + 1440;
const examTmin = now + 30 * 1440;
const costs = P.costsOf();                       // nS 10, nT 14, rS 5, rT 6, q 22
const order = M.ORDER_SPIRAL;
const idOf = (i) => M.cardIds[i];

function st(cards = {}, qs = {}, extra = {}) {
  return { M, card: cards, q: qs, costs, newToday: 0, reserve: new Set(), L: 1, examTmin, endOfDay, practice: false, intro: true, ...extra };
}
const learned = (S, lastAgoMin, dueInMin, extra = {}) => ({ S, D: 5, last: now - lastAgoMin, due: now + dueInMin, n: 3, lapses: 0, t: now - lastAgoMin, ph: 0, ...extra });
const qState = (lastOk, dueInMin, lastAgoMin = 2 * 1440, S = 3) => ({ S, D: 5, last: now - lastAgoMin, due: now + dueInMin, n: 2, wrong: lastOk ? 0 : 1, t: now - lastAgoMin, lastOk });
const secOf = (out) => out.rev.reduce((a, id) => a + costs.rev[M.SIGN[M.cardIdx.get(id)] ? 0 : 1] * (2 - mem.cardR(null, now)), 0);

describe('buildNormQueue (9.10)', () => {
  test('section order and the budget (at most one element over)', () => {
    const cards = {}, qs = {};
    // 30 learned cards due, 20 learned not due (for early), 5 errors due
    order.slice(0, 30).forEach((i) => { cards[idOf(i)] = learned(3, 3 * 1440, -60); });
    order.slice(30, 50).forEach((i) => { cards[idOf(i)] = learned(2, 2 * 1440, 5 * 1440); });
    const errQ = [];
    for (let qi = 0; errQ.length < 5 && qi < M.NQ; qi++) { const id = M.qIds[qi]; qs[id] = qState(0, -30); errQ.push(id); }
    const left = { fresh: 20, q: 10, early: 5 };
    const out = P.buildNormQueue({ budget: 900, now, st: st(cards, qs), left });
    assert.ok(out.rev.length > 0 && out.err.length > 0 && out.fresh.length > 0);
    assert.ok(out.sec <= 900 + Math.max(costs.q + 1.5 * costs.rev[1], 2 * costs.rev[1], costs.nw[1]));
    // order of the parts in the flat item list: errors are spread (every 8th), bank questions at the very end
    const items = out.items;
    const lastBank = items.map((x, i) => [x, i]).filter(([x]) => x.t === 'q' && out.bank.includes(x.id)).map(([, i]) => i);
    if (lastBank.length) assert.equal(lastBank.at(-1), items.length - 1);
    for (const [i, x] of items.entries()) if (x.t === 'q' && out.err.includes(x.id)) assert.ok(i % 9 === 8 || i >= items.length - out.err.length - out.bank.length);
    // everything selected appears in the items
    for (const id of [...out.rev, ...out.early, ...out.fresh]) assert.ok(items.some((x) => x.t === 'card' && x.id === id));
    for (const id of [...out.err, ...out.bank]) assert.ok(items.some((x) => x.t === 'q' && x.id === id));
  });
  test('reviews: lowest R first, ties by larger y; ≤ 75 % of the budget while new cards are due', () => {
    const cards = {};
    order.slice(0, 400).forEach((i, k) => { cards[idOf(i)] = learned(1 + (k % 7), 2 * 1440, -10); });
    const out = P.buildNormQueue({ budget: 900, now, st: st(cards), left: { fresh: 50, q: 0, early: 0 } });
    let revSec = 0;
    for (const id of out.rev) revSec += costs.rev[M.SIGN[M.cardIdx.get(id)] ? 0 : 1] * (2 - mem.cardR(cards[id], now));
    assert.ok(revSec <= 0.75 * 900 + 1e-9, `reviews ${revSec}`);
    const Rs = out.rev.map((id) => mem.cardR(cards[id], now));
    for (let i = 1; i < Rs.length; i++) assert.ok(Rs[i] >= Rs[i - 1] - 1e-12);
    assert.ok(out.fresh.length > 0);
    const all = P.buildNormQueue({ budget: 900, now, st: st(cards), left: { fresh: 0, q: 0, early: 0 } });
    assert.ok(all.rev.length > out.rev.length);                               // no new cards due → whole budget
    const small = P.buildNormQueue({ budget: 500, now, st: st(cards), left: { fresh: 50, q: 0, early: 0 } });
    let smallSec = 0;
    for (const id of small.rev) smallSec += costs.rev[M.SIGN[M.cardIdx.get(id)] ? 0 : 1] * (2 - mem.cardR(cards[id], now));
    assert.ok(smallSec > 0.75 * 500);                                         // budget < 10 min: no 75 % cap
  });
  test('bank errors ≤ 25 % of the budget: 40 errors due, 15 min → 7 (7 × 31 s = 217 s ≤ 225 s)', () => {
    const qs = {};
    for (let qi = 0, n = 0; n < 40; qi++) { qs[M.qIds[qi]] = qState(0, -60); n++; }
    const out = P.buildNormQueue({ budget: 900, now, st: st({}, qs), left: { fresh: 0, q: 0, early: 0 } });
    assert.equal(costs.q + 1.5 * costs.rev[1], 31);
    assert.equal(out.err.length, 7);
    const w = out.err.map((id) => M.W_Q[M.qIdx.get(id)]);
    for (let i = 1; i < w.length; i++) assert.ok(w[i] <= w[i - 1]);
    // not due yet → not in the queue
    const later = {};
    for (let qi = 0; qi < 10; qi++) later[M.qIds[qi]] = qState(0, 60);
    assert.equal(P.buildNormQueue({ budget: 900, now, st: st({}, later), left: { fresh: 0, q: 0, early: 0 } }).err.length, 0);
  });
  test('new cards: spiral order of learnSet(L), «знакомятся» first, quota and 600 − newToday', () => {
    const out = P.buildNormQueue({ budget: 3600, now, st: st({}, {}, { L: 0.5 }), left: { fresh: 30, q: 0, early: 0 } });
    assert.deepEqual(out.fresh, mdl.newCards(M, { L: 0.5, limit: 30 }));
    assert.deepEqual(out.fresh, Array.from(order.slice(0, 30), idOf));
    // subtopic alternation: no long runs of the same subtopic at the start
    const subs = out.fresh.map((id) => M.SUB[M.cardIdx.get(id)]);
    assert.ok(new Set(subs.slice(0, 6)).size >= 2);
    const intro = { [idOf(order[100])]: { S: 0, D: 0, last: now - 30, due: now - 30, n: 0, lapses: 0, t: now - 30, ph: 1 } };
    const withIntro = P.buildNormQueue({ budget: 3600, now, st: st(intro, {}, { L: 0.5 }), left: { fresh: 5, q: 0, early: 0 } });
    assert.equal(withIntro.fresh[0], idOf(order[100]));
    assert.equal(withIntro.fresh.length, 5);
    const capped = P.buildNormQueue({ budget: 36000, now, st: st({}, {}, { newToday: 590 }), left: { fresh: 100, q: 0, early: 0 } });
    assert.equal(capped.fresh.length, 10);                                    // 600 − 590
    const none = P.buildNormQueue({ budget: 36000, now, st: st({}, {}, { newToday: 600 }), left: { fresh: 100, q: 0, early: 0 } });
    assert.equal(none.fresh.length, 0);
    const budgetBound = P.buildNormQueue({ budget: 100, now, st: st(), left: { fresh: 100, q: 0, early: 0 } });
    assert.ok(budgetBound.sec <= 100);
  });
  test('«к сроку» by Р35: due now, or interval ≥ 1 day and due before the end of today', () => {
    const [a, b, c, d] = Array.from(order.slice(0, 4), idOf);
    const cards = {
      [a]: learned(2, 2 * 1440, -1),                                         // overdue
      [b]: learned(2, 1440, endOfDay - now - 10),                            // interval ≥ 1 day, due later today → due
      [c]: { ...learned(0.3, 5, 0), due: now + 30, last: now - 5 },          // 35-min interval, due in 30 min → not yet
      [d]: learned(5, 1440, endOfDay - now + 60),                            // due tomorrow
    };
    const out = P.buildNormQueue({ budget: 900, now, st: st(cards), left: { fresh: 0, q: 0, early: 0 } });
    assert.deepEqual(new Set(out.rev), new Set([a, b]));
    assert.ok(P.isDueForNorm(mem.introduceCard(now), now, endOfDay) === false);
  });
  test('bank questions: a) answerable unanswered by w_q; b) solved with Dq(T) < 0.9, answered ≥ 1 day ago; no reserve', () => {
    const cards = {};
    for (let i = 0; i < M.NC; i++) cards[M.cardIds[i]] = learned(20, 3 * 1440, 30 * 1440);
    const reserve = new Set(M.qIds.slice(0, 50));
    const qs = {};
    M.qIds.slice(50, 60).forEach((id) => { qs[id] = qState(1, 30 * 1440, 3 * 1440, 1); });   // weak at the exam
    const out = P.buildNormQueue({ budget: 3600, now, st: st(cards, qs, { reserve }), left: { fresh: 0, q: 40, early: 0 } });
    assert.equal(out.bank.length, 40);
    for (const id of out.bank) assert.ok(!reserve.has(id));
    const a = out.bank.filter((id) => !qs[id]);
    const w = a.map((id) => M.W_Q[M.qIdx.get(id)]);
    for (let i = 1; i < w.length; i++) assert.ok(w[i] <= w[i - 1]);
    // with few unanswered questions left, the weak solved ones follow
    const qs2 = {};
    for (const id of M.qIds) qs2[id] = qState(1, 30 * 1440, 1, 60);                       // all solved, strong, just now
    M.qIds.slice(100, 110).forEach((id) => { qs2[id] = qState(1, 30 * 1440, 3 * 1440, 1); });
    M.qIds.slice(110, 115).forEach((id) => { qs2[id] = qState(1, 30 * 1440, 60, 1); });    // answered 1 h ago: not yet
    const out2 = P.buildNormQueue({ budget: 3600, now, st: st(cards, qs2), left: { fresh: 0, q: 40, early: 0 } });
    assert.deepEqual(new Set(out2.bank), new Set(M.qIds.slice(100, 110)));
    // questions whose cards are not learned are not offered, unless they are learned in this very session
    const none = P.buildNormQueue({ budget: 3600, now, st: st({}, {}), left: { fresh: 0, q: 10, early: 0 } });
    assert.equal(none.bank.length, 0);
    const sameSession = P.buildNormQueue({ budget: 7200, now, st: st({}, {}, { L: 1 }), left: { fresh: 200, q: 10, early: 0 } });
    for (const id of sameSession.bank) for (const c of mdl.qCardIds(M, id)) assert.ok(sameSession.fresh.includes(c));
  });
  test('early reviews only with left.early > 0: R(T) < 0.97, not in the last 24 h, lowest R(T) first', () => {
    const cards = {};
    order.slice(0, 50).forEach((i, k) => { cards[idOf(i)] = learned(3 + k, 2 * 1440, 10 * 1440); });
    order.slice(50, 60).forEach((i) => { cards[idOf(i)] = learned(3, 60, 10 * 1440); });           // reviewed 1 h ago
    const no = P.buildNormQueue({ budget: 900, now, st: st(cards), left: { fresh: 0, q: 0, early: 0 } });
    assert.equal(no.early.length, 0);
    const yes = P.buildNormQueue({ budget: 900, now, st: st(cards), left: { fresh: 0, q: 0, early: 20 } });
    assert.equal(yes.early.length, 20);
    const RT = yes.early.map((id) => mem.cardR(cards[id], examTmin));
    for (let i = 1; i < RT.length; i++) assert.ok(RT[i] >= RT[i - 1] - 1e-12);
    for (const id of yes.early) { assert.ok(cards[id].last <= now - 1440); assert.ok(mem.cardR(cards[id], examTmin) < 0.97); }
  });
  test('«Тренировать главу» (Р41) and the exam-day warm-up (9.16)', () => {
    const cards = {}, qs = {};
    const ch = 'speed', k = M.chIdx.get(ch);
    for (let i = 0; i < M.NC; i++) if (M.C_CH[i] === k && i % 2) cards[M.cardIds[i]] = learned(2, 2 * 1440, i % 4 ? -10 : 3 * 1440);
    const out = P.buildNormQueue({ budget: 600, now, st: st(cards, qs), chapter: ch });
    assert.ok(out.items.length > 0);
    for (const x of out.items) {
      if (x.t === 'card') assert.equal(M.C_CH[M.cardIdx.get(x.id)], k);
      else assert.equal(M.Q_CH[M.qIdx.get(x.id)], k);
    }
    assert.ok(out.sec <= 600 + 40);
    const all = {};
    for (let i = 0; i < M.NC; i++) all[M.cardIds[i]] = learned(5 + (i % 30), 3 * 1440, 10 * 1440);
    const warm = P.buildNormQueue({ budget: 600, now, st: st(all), warmup: true });
    assert.equal(warm.fresh.length, 0);
    assert.ok(warm.rev.length > 0);
    for (const id of warm.rev) assert.equal(M.TIER[M.cardIdx.get(id)], 0);
  });
  test('quotas from the fixed norm minus what was done', () => {
    const today = { fresh: 12, q: 5, early: 0, done: { fresh: 10, q: 5 }, L: 1 };
    const out = P.buildNormQueue({ budget: 3600, now, today, st: st() });
    assert.equal(out.fresh.length, 2);
    assert.equal(out.bank.length, 0);
    void secOf;
  });
});
