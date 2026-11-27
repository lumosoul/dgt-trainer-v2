// Shared engine tests (num.js, memory.js, model.js) — byte-identical in v2-adaptive and v3-intensive.
// Run: cd versions/<version> && node --test tests/unit/
// Covers the checkpoints of V2 §14.1.1–14.1.3, 14.1.7 and V3 §15.1.1–15.1.3 (engine parts), with real data from ../../data.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import * as num from '../../js/num.js';
import * as mem from '../../js/memory.js';
import * as mdl from '../../js/model.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const readJSON = (f) => JSON.parse(fs.readFileSync(`${ROOT}data/${f}.json`, 'utf8'));
const DATA = { core: readJSON('core'), cards: readJSON('cards'), questions: readJSON('questions') };
const M = mdl.buildModel(DATA);                                   // v2 profile (default)
const M3 = mdl.buildModel(DATA, mem.PROFILES.v3);                 // v3 profile
const { PROFILES } = mem;
const P3 = PROFILES.v3;
const DAY = 1440;

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} expected ${b} ± ${eps}, got ${a}`);
const chK = (id) => M.chIdx.get(id);
const chOfQ = (qid) => M.chapters[M.Q_CH[M.qIdx.get(qid)]];
const countBy = (arr, f) => arr.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});

// ===================================================================== num.js ==
describe('num.js', () => {
  test('rng / shuffle / hashStr / clamp (v1 behaviour)', () => {
    const a = num.rng(42), b = num.rng(42);
    for (let i = 0; i < 100; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); }
    assert.equal(num.hashStr('a'), 0xe40c292c);                  // FNV-1a
    assert.equal(num.hashStr(''), 2166136261);
    const arr = Array.from({ length: 50 }, (_, i) => i);
    const s1 = num.shuffle(arr, num.rng(7)), s2 = num.shuffle(arr, num.rng(7));
    assert.deepEqual(s1, s2);
    assert.deepEqual([...s1].sort((x, y) => x - y), arr);
    assert.notDeepEqual(s1, arr);
    assert.equal(arr[0], 0);                                       // copy, not in place
    assert.equal(num.clamp(5, 0, 3), 3); assert.equal(num.clamp(-1, 0, 3), 0); assert.equal(num.clamp(2, 0, 3), 2);
  });
  test('logit / sigmoid', () => {
    for (const p of [0.001, 0.1, 0.45, 0.5, 0.9, 0.999]) near(num.sigmoid(num.logit(p)), p, 1e-12);
    near(num.sigmoid(0), 0.5, 1e-15);
    near(num.sigmoid(-800), 0, 1e-300); near(num.sigmoid(800), 1, 1e-15);
  });
  test('lnGamma / lnBeta / lnChoose', () => {
    near(num.lnGamma(1), 0, 1e-12); near(num.lnGamma(2), 0, 1e-12);
    near(num.lnGamma(5), Math.log(24), 1e-12);
    near(num.lnGamma(0.5), 0.5 * Math.log(Math.PI), 1e-12);
    near(num.lnGamma(10.5), Math.log(1133278.3889487855), 1e-10);
    near(num.lnGamma(171), 706.5730622457874, 1e-9);
    near(num.lnBeta(2, 3), Math.log(1 / 12), 1e-12);
    near(Math.exp(num.lnChoose(30, 3)), 4060, 1e-7);
    near(Math.exp(num.lnChoose(30, 0)), 1, 1e-12);
  });
  test('betaInc: known values and symmetry', () => {
    near(num.betaInc(0.5, 2, 2), 0.5, 1e-12);
    for (const x of [0.1, 0.37, 0.8]) {
      near(num.betaInc(x, 1, 1), x, 1e-12);
      near(num.betaInc(x, 3, 1), x ** 3, 1e-12);
      near(num.betaInc(x, 2.5, 7), 1 - num.betaInc(1 - x, 7, 2.5), 1e-12);
    }
    assert.equal(num.betaInc(0, 2, 3), 0); assert.equal(num.betaInc(1, 2, 3), 1);
  });
  test('betaQuantile inverts betaInc (1e-8)', () => {
    for (const [a, b] of [[2.5, 47.5], [30, 570], [0.03, 49.97], [6, 594], [1, 1], [12, 3]]) {
      for (const q of [0.01, 0.1, 0.5, 0.9, 0.99]) {
        const x = num.betaQuantile(q, a, b);
        near(num.betaInc(x, a, b), q, 1e-8, `a=${a} b=${b} q=${q}`);
      }
    }
  });
  test('binomCdf / betaBinomCdf', () => {
    const direct = (k, n, p) => { let t = 0; let c = 1; for (let x = 0; x <= k; x++) { if (x > 0) c = c * (n - x + 1) / x; t += c * p ** x * (1 - p) ** (n - x); } return t; };
    for (const p of [0.01, 0.05, 0.1, 0.2]) near(num.binomCdf(3, 30, p), direct(3, 30, p), 1e-12);
    near(num.betaBinomCdf(3, 30, 0.05 * 1e8, 0.95 * 1e8), num.binomCdf(3, 30, 0.05), 1e-5);
    near(num.betaBinomCdf(30, 30, 2, 5), 1, 1e-12);
  });
  test('median / sum', () => {
    assert.equal(num.median([3, 1, 2]), 2); assert.equal(num.median([4, 1, 3, 2]), 2.5);
    assert.ok(Number.isNaN(num.median([])));
    assert.equal(num.sum([1, 2, 3.5]), 6.5);
  });
  test('largestRemainder (with caps)', () => {
    assert.deepEqual([...num.largestRemainder([0.5, 0.3, 0.2], 10)], [5, 3, 2]);
    assert.deepEqual([...num.largestRemainder([1, 1, 1], 4)], [2, 1, 1]);              // tie → lower index
    assert.deepEqual([...num.largestRemainder([0.6, 0.25, 0.15], 10, [3, 10, 10])], [3, 4, 3]);
    assert.deepEqual([...num.largestRemainder([1, 1], 10, [2, 3])], [2, 3]);           // seats lost
    assert.equal([...num.largestRemainder([0.1461, 0.1051, 0.05], 30)].reduce((a, b) => a + b, 0), 30);
  });
  test('systematicCounts: sums to n, mean n·w', () => {
    const w = [0.5, 0.3, 0.15, 0.05], rand = num.rng(3), acc = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) {
      const c = num.systematicCounts(w, 30, rand);
      assert.equal(c.reduce((a, b) => a + b, 0), 30);
      for (let k = 0; k < 4; k++) { acc[k] += c[k]; assert.ok(Math.abs(c[k] - 30 * w[k]) < 1 + 1e-9); }
    }
    for (let k = 0; k < 4; k++) near(acc[k] / 4000, 30 * w[k], 0.03 * 30 * w[k]);
  });
  test('weightedSample: k distinct, deterministic, accept()', () => {
    const items = Array.from({ length: 20 }, (_, i) => i), w = items.map((i) => i + 1);
    const a = num.weightedSample(items, w, 5, num.rng(9)), b = num.weightedSample(items, w, 5, num.rng(9));
    assert.deepEqual(a, b); assert.equal(new Set(a).size, 5);
    const odd = num.weightedSample(items, w, 5, num.rng(9), (x) => x % 2 === 1);
    assert.ok(odd.length === 5 && odd.every((x) => x % 2 === 1));
    assert.equal(num.weightedSample([1, 2], [1, 1], 5, num.rng(1)).length, 2);
  });
  test('MaxHeap', () => {
    const h = new num.MaxHeap();
    [5, 1, 9, 3, 9, 7].forEach((k, i) => h.push(`i${i}`, k));
    assert.equal(h.size, 6);
    const out = []; while (h.size) out.push(h.pop());
    assert.deepEqual(out, ['i2', 'i4', 'i5', 'i0', 'i3', 'i1']);
    assert.equal(h.pop(), undefined);
  });
});

// ================================================================== memory.js ==
describe('memory.js — FSRS-5 values (V2 5.16, V3 6.4.7)', () => {
  test('forgetting curve', () => {
    for (const S of [0.3, 1, 1.9038, 10, 365]) { near(mem.retr(S, S), 0.9, 1e-12); near(mem.R(S, S), 0.9, 1e-12); }
    assert.equal(mem.retr(0, 5), 1);
    assert.equal(mem.retr(3, 0), 0);
    assert.equal(mem.retr(-1, 5), 1);
  });
  test('S0 / D0 (±1e-4)', () => {
    [0.2415, 0.7103, 1.9038, 9.4146].forEach((v, i) => near(mem.S0(i + 1), v, 1e-4, `S0(${i + 1})`));
    [7.1949, 6.4883, 5.2824, 3.2245].forEach((v, i) => near(mem.D0(i + 1), v, 1e-4, `D0(${i + 1})`));
  });
  test('overload factor S0/(1 + newToday/1000)', () => {
    near(mem.firstS(3, 0), 1.9038, 1e-4);
    near(mem.firstS(3, 600), 1.9038 * 0.625, 1e-4);
    near(mem.overload(600), 0.625, 1e-12);
    near(mem.review(null, 3, 0, { newToday: 600 }).S, 1.9038 / 1.6, 1e-4);
    near(mem.review(null, 3, 0).S, 1.9038, 1e-4);
  });
  test('nextD: G = 1 raises D, G = 3 almost unchanged, clamp [1, 10]', () => {
    assert.ok(mem.nextD(5, 1) > 6);
    assert.ok(Math.abs(mem.nextD(5, 3) - 5) < 0.05);
    assert.ok(mem.nextD(5, 2) > 5 && mem.nextD(5, 2) < mem.nextD(5, 1));
    assert.ok(mem.nextD(5, 4) < 5);
    assert.ok(mem.nextD(10, 1) <= 10); assert.ok(mem.nextD(1, 4) >= 1);
  });
  test('success chain 1.9038 → 6.98 → 22.9 → 68.5 → 188 (R = 0.9)', () => {
    let S = 1.9038, D = 5.2824;
    const expect = [6.98, 22.9, 68.5, 188];
    for (const e of expect) { S = mem.sSuccess(S, D, 0.9, 3); D = mem.nextD(D, 3); near(S, e, e * 0.005, 'chain'); }
  });
  test('failure S = 10, D = 5, R = 0.9 → 2.108; never increases S', () => {
    near(mem.sFail(10, 5, 0.9), 2.108, 1e-3);
    for (const S of [0.05, 0.3, 1, 5, 40, 300]) for (const D of [1, 5, 10]) for (const R of [0.2, 0.7, 0.99]) {
      assert.ok(mem.sFail(S, D, R) <= S);
      for (const t of [0.001, 0.2, 2, 30]) {
        assert.ok(mem.review({ S, D, last: 0 }, 1, t * DAY).S <= S + 1e-12);
        assert.ok(mem.next({ S, D, last: 0 }, 1, t * DAY).S <= S + 1e-12);
      }
    }
  });
  test('same day: ×0.840 / ×1.408; v2 failure via sFail (1 h → 0.60), v3 ×0.501', () => {
    near(mem.sameDayFactor(1), 0.501, 1e-3); near(mem.sameDayFactor(2), 0.840, 1e-3); near(mem.sameDayFactor(3), 1.408, 1e-3);
    const st = { S: 1.9038, D: 5.2824, last: 0 };
    near(mem.review(st, 2, 60).S, 1.9038 * 0.8398, 1e-3);
    near(mem.review(st, 3, 60).S, 1.9038 * 1.4078, 1e-3);
    near(mem.review(st, 1, 60).S, 0.60, 0.01);                         // v2: sFail
    near(mem.next(st, 1, 60).S, 1.9038 * 0.501, 1e-3);                 // v3: same-day multiplier
    near(mem.review(st, 1, 60, P3).S, 1.9038 * 0.501, 1e-3);
  });
  test('early review grows S less: S = 10, D = 5 → 15.0 / 22.1 / 33.0 (t = 2 / 5 / 10); v3 Δt = 1 → < 12.6', () => {
    const st = { S: 10, D: 5, last: 0 };
    near(mem.review(st, 3, 2 * DAY).S, 15.0, 0.05);
    near(mem.review(st, 3, 5 * DAY).S, 22.1, 0.05);
    near(mem.review(st, 3, 10 * DAY).S, 33.0, 0.05);
    const s1 = mem.next(st, 3, DAY).S;
    assert.ok(s1 < 12.6 && s1 > 12.4, `${s1}`);
  });
  test('V3 6.4.7: S = 1, D = 5, Δt = 1', () => {
    const st = { S: 1, D: 5, last: 0 };
    const r3 = mem.next(st, 3, DAY), r2 = mem.next(st, 2, DAY), r1 = mem.next(st, 1, DAY);
    near(r3.S, 4.0204, 1e-3); near(r3.D, 4.9918, 1e-3);
    near(r2.S, 1.6992, 1e-3); near(r2.D, 5.7994, 1e-3);
    near(r1.S, 0.4644, 1e-3); near(r1.D, 6.6070, 1e-3);
    assert.equal(r3.last, DAY);
    const v2 = mem.review(st, 3, DAY);                                  // identical for Δt ≥ 1
    near(v2.S, r3.S, 1e-12); near(v2.D, r3.D, 1e-12);
  });
  test('anti-farming (V2 Р3 / V3 Р29): success < 10 min keeps S, D still changes', () => {
    const st = { S: 3, D: 5, last: 1000 };
    for (const f of [mem.review, mem.next]) {
      const r = f(st, 3, 1005);
      assert.equal(r.S, 3); near(r.D, mem.nextD(5, 3), 1e-12);
      assert.equal(f(st, 2, 1009).S, 3);
      assert.ok(f(st, 3, 1010).S > 3);                                  // 10 min: same-day factor applies
    }
    near(mem.review(st, 1, 1005).S, mem.sFail(3, 5, mem.retr(5 / DAY, 3)), 1e-12);   // v2: failure always counts
    near(mem.next(st, 1, 1005).S, 3 * 0.501, 1e-3);                                 // v3: ×0.501
  });
  test('S bounds: v2 [0.01, 36 500], v3 ≥ 0.01', () => {
    assert.ok(mem.review({ S: 0.01, D: 10, last: 0 }, 1, 100 * DAY).S >= 0.01);
    assert.equal(mem.review({ S: 36000, D: 1, last: 0 }, 3, 3000 * DAY).S, 36500);
    assert.ok(mem.next({ S: 36000, D: 1, last: 0 }, 3, 3000 * DAY).S > 36500);
  });
});

describe('memory.js — grades (V2 5.6, V3 6.5)', () => {
  test('card grade table, v2 spelling', () => {
    const g = (o) => mem.gradeOf({ correct: true, ms: 2000, sign: false, R: 0.9, fresh: false, introduced: false, ...o });
    assert.equal(g({ correct: false }), 1);
    assert.equal(g({ ms: 10001 }), 2); assert.equal(g({ ms: 10000 }), 3);
    assert.equal(g({ sign: true, ms: 6001 }), 2); assert.equal(g({ sign: true, ms: 6000 }), 3);
    assert.equal(g({ R: 0.34 }), 2); assert.equal(g({ R: 0.35 }), 3);
    assert.equal(g({ fresh: true }), 2);
    assert.equal(g({ introduced: true, R: 0 }), 3);                       // first answer after the introduction
    assert.equal(g({ introduced: true, R: 0, ms: 12000 }), 2);
    assert.equal(g({ correct: false, introduced: true }), 1);
  });
  test('card grade table, v3 spelling', () => {
    const g = (o) => mem.gradeOf({ correct: true, ms: 2000, isSign: true, Rbefore: null, fresh: false, ...o });
    assert.equal(g({}), 3);                                               // Rbefore = null (6.5.1a)
    assert.equal(g({ Rbefore: 0.3 }), 2); assert.equal(g({ Rbefore: 0.5 }), 3);
    assert.equal(g({ ms: 6001 }), 2); assert.equal(g({ isSign: false, ms: 6001 }), 3);
    assert.equal(g({ fresh: true }), 2); assert.equal(g({ correct: false }), 1);
  });
  test('bank question grade: v2 3/1, v3 guess correction K < 0.35 on the first correct answer', () => {
    assert.equal(mem.gradeQuestion({ correct: true, K: 0 }), 3);
    assert.equal(mem.gradeQuestion({ correct: false, K: 1 }), 1);
    assert.equal(mem.gradeQuestion({ correct: true, K: 0.2, everCorrect: false }, P3), 2);
    assert.equal(mem.gradeQuestion({ correct: true, K: 0.2, everCorrect: true }, P3), 3);
    assert.equal(mem.gradeQuestion({ correct: true, K: 0.35, everCorrect: false }, P3), 3);
    assert.equal(mem.gradeQuestion({ correct: false, K: 0.9 }, P3), 1);
  });
});

describe('memory.js — intervals, final wave, levels', () => {
  test('interval I/S for r (V2 5.8, V3 6.7)', () => {
    [[0.85, 1.637], [0.88, 1.242], [0.9, 1], [0.92, 0.774], [0.95, 0.461]].forEach(([r, k]) => near(mem.ivlRatio(r), k, 1e-3, `r=${r}`));
    near(mem.interval(1, 0.95), 0.4606, 1e-4);
    for (const S of [0.5, 3, 40]) near(mem.interval(S, 0.9), S, 1e-12);
    near(mem.interval(7), 7, 1e-12);                                      // default r = 0.90 (v2)
  });
  test('schedule: v2 clamp 10 min … 365 days', () => {
    assert.equal(mem.schedule({ last: 0, S: 0.001 }), 10);
    assert.equal(mem.schedule({ last: 0, S: 1000 }), 365 * DAY);
    assert.equal(mem.schedule({ last: 100, S: 2 }), 100 + 2 * DAY);
    assert.equal(mem.schedule({ last: 0, S: 2, r: 0.95 }), Math.round(mem.interval(2, 0.95) * DAY));
  });
  test('final wave v2 (Р4): cap at lastStudyStart when R(exam) < 0.92', () => {
    const now = 10 * DAY, exam = now + 18 * DAY + 540, lss = now + 17 * DAY;         // exam in 18 days at 09:00
    // S = 20: I = 20 d > lss, R(T) ≈ 0.909 < 0.92 → due = lastStudyStart
    assert.ok(mem.retr((exam - now) / DAY, 20) < 0.92);
    assert.equal(mem.schedule({ last: now, S: 20, examT: exam, lastStudyStart: lss }), lss);
    // S = 20, exam in 10 days: R(T) ≈ 0.946 ≥ 0.92 → not limited
    const exam10 = now + 10 * DAY + 540, lss10 = now + 9 * DAY;
    assert.ok(mem.retr((exam10 - now) / DAY, 20) >= 0.92);
    assert.equal(mem.schedule({ last: now, S: 20, examT: exam10, lastStudyStart: lss10 }), now + 20 * DAY);
    // due already before lss → unchanged
    assert.equal(mem.schedule({ last: now, S: 5, examT: exam, lastStudyStart: lss }), now + 5 * DAY);
    // reviewed at / after lastStudyStart → never limited (no endless loop)
    assert.equal(mem.schedule({ last: lss, S: 1, examT: exam, lastStudyStart: lss }), lss + DAY);
    assert.equal(mem.schedule({ last: lss + 300, S: 0.5, examT: exam, lastStudyStart: lss }), lss + 300 + 720);
  });
  test('final wave v3 (6.8): dueAt with exam − 1 day', () => {
    assert.equal(mem.dueAt({ S: 2.4, last: 0 }, 2 * DAY), 1440);
    assert.equal(mem.dueAt({ S: 2.4, last: 0 }, null), 1592);
    assert.equal(mem.dueAt({ S: 2.4, last: 2 * DAY - 720 }, 2 * DAY), 2 * DAY - 720 + 1592);   // graded after the cap
    assert.equal(mem.schedule({ last: 0, S: 2.4, examT: 2 * DAY }, P3), 1440);                 // same via schedule
  });
  test('levels at boundaries 0.5 / 1.5 / 4 / 10 / 30', () => {
    const L = (S) => mem.levelOf({ S, D: 5, last: 0, ph: 0 });
    assert.equal(mem.levelOf(null), 0); assert.equal(mem.levelOf(undefined), 0);
    assert.equal(mem.levelOf({ S: 0, ph: 1 }), 1); assert.equal(mem.levelOf({ S: 0 }), 1);
    assert.equal(mem.levelOf({ S: 5, ph: 1 }), 1);
    [[0.4999, 1], [0.5, 2], [1.4999, 2], [1.5, 3], [3.9999, 3], [4, 4], [9.9999, 4], [10, 5], [29.999, 5], [30, 6], [500, 6]]
      .forEach(([S, l]) => assert.equal(L(S), l, `S=${S}`));
    assert.equal(mem.KNOW, 3);
    assert.equal(mem.LEVELS[mem.levelOf({ S: 2 })], 'Знаю');
    assert.ok(mem.isKnown({ S: 1.5 })); assert.ok(!mem.isKnown({ S: 1.49 }));
    assert.ok(mem.isLearned({ S: 2, last: 0 }, 2 * DAY)); assert.ok(!mem.isLearned({ S: 2, last: 0 }, 3 * DAY));
  });
  test('R of states: intro/no state → 0; Dq only when ever correct', () => {
    assert.equal(mem.cardR(null, 0), 0);
    assert.equal(mem.cardR({ S: 0, ph: 1, last: 0 }, 10), 0);
    near(mem.cardR({ S: 3, last: 0, ph: 0 }, 3 * DAY), 0.9, 1e-12);
    assert.equal(mem.questionDq({ S: 3, last: 0, n: 2, wrong: 2 }, 10), 0);
    near(mem.questionDq({ S: 3, last: 0, n: 3, wrong: 2 }, 3 * DAY), 0.9, 1e-12);
    assert.equal(mem.questionDq({ S: 3, last: 0, ok: 0, n: 5, wrong: 1 }, 10), 0);     // v3 flag wins
    near(mem.questionDq({ S: 3, last: 0, ok: 1 }, 0), 1, 1e-12);
  });
});

describe('memory.js — full updates and v1 conversion', () => {
  test('introduce → first grade → review', () => {
    const intro = mem.introduceCard(100);
    assert.equal(intro.ph, 1); assert.equal(intro.S, 0); assert.equal(mem.levelOf(intro), 1);
    const g = mem.gradeOf({ correct: true, ms: 3000, introduced: true, R: mem.cardR(intro, 103) });
    assert.equal(g, 3);
    const s1 = mem.updateCard(intro, g, 103, { newToday: 0 });
    near(s1.S, 1.9038, 1e-4); near(s1.D, 5.2824, 1e-4);
    assert.equal(s1.ph, 0); assert.equal(s1.n, 1); assert.equal(s1.lapses, 0); assert.equal(s1.fl, 103); assert.equal(s1.lg, 3);
    assert.equal(s1.due, 103 + Math.round(1.9038 * DAY));
    const s1b = mem.updateCard(intro, 3, 103, { newToday: 600 });
    near(s1b.S, 1.9038 * 0.625, 1e-4);
    const s2 = mem.updateCard(s1, 1, 103 + 2 * DAY);
    assert.equal(s2.n, 2); assert.equal(s2.lapses, 1); assert.equal(s2.fl, 103); assert.equal(s2.lg, 1);
    assert.ok(s2.S < s1.S);
    const s3 = mem.updateCard(s2, 3, 103 + 2 * DAY + 4);                // < 10 min after the error: S unchanged
    assert.equal(s3.S, s2.S);
    const v3 = mem.updateCard(intro, 3, 103, {}, P3);
    assert.equal(v3.due, 103 + Math.round(mem.interval(1.9038, 0.95) * DAY));
  });
  test('lapse after a wrong bank answer (V2 5.13 / V3 6.10.2)', () => {
    assert.equal(mem.lapseCard(null, 50), null);
    const intro = mem.introduceCard(0);
    assert.equal(mem.lapseCard(intro, 50), intro);
    const st = { S: 10, D: 5, last: 0, due: 10 * DAY, n: 4, lapses: 0, t: 0, ph: 0 };
    const l2 = mem.lapseCard(st, 5 * DAY);
    near(l2.S, mem.sFail(10, 5, mem.retr(5, 10)), 1e-12);
    assert.equal(l2.due, 5 * DAY + 10); assert.equal(l2.lapses, 1); assert.equal(l2.n, 4); assert.equal(l2.last, 5 * DAY);
    const l3 = mem.lapseCard(st, 5 * DAY, {}, P3);
    assert.equal(l3.due, mem.schedule({ last: 5 * DAY, S: l3.S }, P3));
    assert.equal(l3.lg, 1);
  });
  test('bank question updates', () => {
    const q1 = mem.updateQuestion(null, false, 10);
    near(q1.S, mem.S0(1), 1e-12); assert.equal(q1.wrong, 1); assert.equal(q1.lastOk, 0); assert.equal(q1.ok, 0);
    assert.equal(mem.questionDq(q1, 20), 0);
    const q2 = mem.updateQuestion(q1, true, 10 + DAY);
    assert.equal(q2.n, 2); assert.equal(q2.lastOk, 1); assert.equal(q2.lr, 1); assert.equal(q2.ok, 1);
    assert.ok(mem.questionDq(q2, 10 + DAY) > 0.99);
    const g3 = mem.updateQuestion(null, true, 0, { K: 0.1 }, P3);
    assert.equal(g3.G, 2); near(g3.S, mem.S0(2), 1e-12);
    assert.equal(mem.updateQuestion(null, true, 0, { K: 0.1 }).G, 3);
  });
  test('v1 card conversion: levels 1–6', () => {
    const S = { 1: 0.3, 2: 1, 3: 3, 4: 7, 5: 16, 6: 35 };
    for (let lv = 1; lv <= 6; lv++) {
      const st = mem.fromV1Card([lv, 5000, 4000, 7, 2, 4100]);
      assert.equal(st.S, S[lv]); assert.equal(st.D, 5); assert.equal(st.due, 5000); assert.equal(st.last, 4000);
      assert.equal(st.n, 7); assert.equal(st.lapses, 2); assert.equal(st.t, 4100); assert.equal(st.ph, 0);
      assert.equal(st.lg, 0); assert.equal(st.fl, 0);
    }
    assert.equal(mem.fromV1Card([4, 1, 2, 3, 4, 5]).S, 7);
    assert.equal(mem.fromV1Card([0, 0, 0, 0, 0, 0]), null);
  });
  test('v1 question conversion: result 0 / 1 (v2 S 7 or 3, v3 S 3)', () => {
    const r1 = mem.fromV1Question([1, 0, 5, 1, 9000]);
    assert.equal(r1.S, 7); assert.equal(r1.D, 5); assert.equal(r1.lastOk, 1); assert.equal(r1.last, 9000);
    assert.equal(r1.due, mem.schedule({ last: 9000, S: 7 })); assert.equal(r1.n, 5); assert.equal(r1.wrong, 1);
    assert.equal(mem.fromV1Question([1, 0, 2, 1, 9000]).S, 3);
    assert.equal(mem.fromV1Question([1, 0, 5, 1, 9000], {}, P3).S, 3);
    const r0 = mem.fromV1Question([0, 12345, 3, 2, 9000]);
    assert.equal(r0.S, 0.3); assert.equal(r0.D, 7); assert.equal(r0.lastOk, 0); assert.equal(r0.lr, 0);
    assert.equal(r0.due, 12345); assert.equal(r0.last, 9000); assert.equal(r0.ok, 1);
    assert.equal(mem.fromV1Question([0, 1, 2, 2, 9]).ok, 0);
  });
  test('roundSD', () => {
    assert.deepEqual(mem.roundSD({ S: 1.90381, D: 5.28243, last: 3 }), { S: 1.904, D: 5.28, last: 3 });
  });
});

// =================================================================== model.js ==
describe('model.js — weights and yield (V2 4.2–4.5, V3 5.2–5.5)', () => {
  test('Σw_ch = 1, table values, reform 0.05', () => {
    near(M.W_CH.reduce((a, b) => a + b, 0), 1, 1e-9);
    const table = { 'traffic-signals': [346, 0.1461], 'physical-condition-of-the-driver': [249, 0.1051], 'use-of-public-roads': [242, 0.1022],
      'safety-and-economical-driving': [224, 0.0946], maneuvers: [188, 0.0794], 'lighting-and-optical-signals': [162, 0.0684],
      'accidents-and-first-aid': [127, 0.0536], speed: [119, 0.0502], reform: [0, 0.05], 'visibility-and-road-hazards': [109, 0.046],
      'other-users': [85, 0.0359], 'right-of-way': [83, 0.035], 'transport-of-people-and-goods': [71, 0.03], 'driver-s-licence': [58, 0.0245],
      'definitions-and-vehicle-types': [55, 0.0232], 'traction-tires-and-brakes': [52, 0.022], 'automobile-maintenance': [42, 0.0177],
      'driver-assistance-systems-adas': [38, 0.016] };
    assert.equal(M.NCH, 18);
    for (const [id, [slots, w]] of Object.entries(table)) {
      assert.equal(M.SLOTS[chK(id)], slots, id); near(M.W_CH[chK(id)], w, 0.0005, id); near(M.w[id], w, 0.0005, id);
    }
    assert.equal(M.w.reform, 0.05);
    assert.equal(M.w['spain-road-signs'], 0);
    assert.equal(M.slotsTotal, 2250);
  });
  test('Σw_q = 1; max 0.0017 (4803), min 0.00018', () => {
    near(M.W_Q.reduce((a, b) => a + b, 0), 1, 1e-9);
    let mx = 0, mxi = -1, mn = 1;
    M.W_Q.forEach((w, i) => { if (w > mx) { mx = w; mxi = i; } if (w < mn) mn = w; });
    near(mx, 0.0017, 0.00005); assert.equal(M.qIds[mxi], '4803'); near(mn, 0.00018, 0.000005);
  });
  test('Σy_c = 1; examples 0.512% / 0.288%', () => {
    near(M.Y.reduce((a, b) => a + b, 0), 1, 1e-9);
    near(M.y['spd-no-overtaking-margin'], 0.00512, 0.00001);
    near(M.y['light-urban-night'], 0.00288, 0.00001);
    const best = M.Y.reduce((a, y, i) => (y > M.Y[a] ? i : a), 0);
    assert.equal(M.cardIds[best], 'spd-no-overtaking-margin');
  });
  test('data facts: CSR, frequencies, unlinked cards', () => {
    assert.equal(M.NC, 3314); assert.equal(M.NQ, 2201);
    assert.equal(M.Q_OFF.length, 2202); assert.equal(M.Q_CARDS.length, 2677);
    const sizes = countBy(Array.from({ length: M.NQ }, (_, i) => M.Q_OFF[i + 1] - M.Q_OFF[i]), (x) => x);
    assert.deepEqual(sizes, { 1: 1769, 2: 388, 3: 44 });
    assert.equal(M.C_QS.length, 2677);
    let unlinked = 0, signsLinked = 0;
    for (let i = 0; i < M.NC; i++) { const l = mdl.cardQs(M, i).length > 0; if (!l) unlinked++; else if (M.SIGN[i]) signsLinked++; }
    assert.equal(unlinked, 1635); assert.equal(signsLinked, 115);
    const f = countBy(Array.from(M.F_Q).filter((x) => x > 0), (x) => x);
    assert.deepEqual(f, { 1: 701, 2: 409, 3: 167, 4: 42, 5: 10, 6: 2 });
    const inT = M.IN_TESTS.reduce((a, b) => a + b, 0), dgt = M.DGT35.reduce((a, b) => a + b, 0), day = M.DAY40.reduce((a, b) => a + b, 0);
    assert.equal(inT, 1331); assert.equal(dgt, 801); assert.equal(day, 891); assert.equal(dgt + day - inT, 361);
    assert.equal(M.NQ - inT, 870);
    for (const i of M.CH_QS[M.reformK]) assert.equal(M.IN_TESTS[i], 0);
    // card ↔ question indexes agree
    for (let q = 0; q < M.NQ; q += 37) for (const c of mdl.qCards(M, q)) assert.ok(mdl.cardQs(M, c).includes(q));
    assert.deepEqual(mdl.qCardIds(M, '3485'), ['aid-tow-dangerous']);
    assert.ok(mdl.cardQIds(M, 'aid-tow-dangerous').includes('3485'));
    assert.equal(M.N['traffic-signals'], 630); assert.equal(M.cardsOf.reform.length, 195);
  });
});

describe('model.js — tiers, spiral order, learn sets (V2 4.7–4.10, V3 5.7–5.8)', () => {
  test('tiers 486 / 624 / 892 / 1312, masses, signs, linked, time', () => {
    const t = M.tiers;
    assert.deepEqual(t.map((x) => x.n), [486, 624, 892, 1312]);
    assert.deepEqual(t.map((x) => x.cum), [486, 1110, 2002, 3314]);
    [0.5, 0.3, 0.15, 0.05].forEach((m, i) => near(t[i].mass, m, 0.001, `mass ${i}`));
    assert.deepEqual(t.map((x) => x.signs), [59, 22, 34, 289]);
    assert.deepEqual(t.map((x) => x.linked), [486, 624, 569, 0]);
    [5.0, 6.5, 9.3, 13.2].forEach((h, i) => near(t[i].costSec / 3600, h, 0.05, `cost ${i}`));
    [109, 144, 206, 287].forEach((m, i) => near(t[i].newSec / 60, m, 0.5, `new ${i}`));
    assert.deepEqual(mdl.TIER_NAMES, ['Ядро', 'Важное', 'Детали', 'Редкое']);
  });
  test('tiers by stage (V2 table 4.8)', () => {
    const want = [[5, 17, 7, 53], [41, 73, 96, 55], [15, 5, 9, 29], [19, 7, 6, 21], [28, 20, 77, 0], [8, 0, 4, 29], [37, 49, 116, 0],
      [16, 11, 23, 60], [35, 57, 55, 108], [15, 9, 9, 190], [43, 26, 93, 0], [17, 19, 19, 52], [15, 37, 26, 72], [6, 23, 12, 81],
      [4, 18, 15, 45], [40, 88, 111, 0], [28, 13, 17, 128], [54, 80, 58, 184], [10, 22, 13, 92], [50, 50, 126, 113]];
    const got = Array.from({ length: 20 }, () => [0, 0, 0, 0]);
    for (let i = 0; i < M.NC; i++) got[M.STAGE[i] - 1][M.TIER[i]]++;
    assert.deepEqual(got, want);
  });
  test('questions closed by tiers 937 / 1671 / 2201 (weights 0.520 / 0.856)', () => {
    const c = mdl.closedByTier(M);
    assert.deepEqual(c.map((x) => x.n), [937, 1671, 2201, 2201]);
    near(c[0].w, 0.520, 0.0005); near(c[1].w, 0.856, 0.0005);
  });
  test('learnSet sizes (V2 4.10)', () => {
    const want = { 0.5: 486, 0.65: 749, 0.8: 1110, 0.9: 1512, 0.95: 2002, 0.98: 2678, 1: 3314 };
    for (const [L, n] of Object.entries(want)) assert.equal(mdl.learnSetCount(M, +L), n, `L=${L}`);
    const m5 = mdl.learnSet(M, 0.5);
    for (let i = 0; i < M.NC; i++) assert.equal(m5[i] === 1, M.TIER[i] === 0);
  });
  test('spiral order: permutation, tiers then stages non-decreasing, π order with alternation', () => {
    const o = M.ORDER_SPIRAL;
    assert.equal(o.length, 3314); assert.equal(new Set(o).size, 3314);
    assert.equal(new Set(M.order).size, 3314);
    for (let j = 1; j < o.length; j++) {
      const a = o[j - 1], b = o[j];
      assert.ok(M.TIER[a] <= M.TIER[b], 'tiers');
      if (M.TIER[a] === M.TIER[b]) assert.ok(M.STAGE[a] <= M.STAGE[b], 'stages');
    }
    // the first card of every (tier, stage) group is its highest-π card
    for (let j = 0; j < o.length; j++) {
      if (j && M.TIER[o[j - 1]] === M.TIER[o[j]] && M.STAGE[o[j - 1]] === M.STAGE[o[j]]) continue;
      let k = j, mx = -1;
      while (k < o.length && M.TIER[o[k]] === M.TIER[o[j]] && M.STAGE[o[k]] === M.STAGE[o[j]]) { mx = Math.max(mx, M.PI[o[k]]); k++; }
      assert.equal(M.PI[o[j]], mx);
    }
    // alternation: fewer same-subtopic neighbours than the plain π order of every group, never more
    const groupKey = (i) => M.TIER[i] * 100 + M.STAGE[i];
    const groups = new Map();
    for (const i of o) { if (!groups.has(groupKey(i))) groups.set(groupKey(i), []); groups.get(groupKey(i)).push(i); }
    const repeats = (list) => list.reduce((a, i, j) => a + (j && M.SUB[list[j - 1]] === M.SUB[i] ? 1 : 0), 0);
    let alt = 0, plain = 0;
    for (const g of groups.values()) {
      const byPi = g.slice().sort((a, b) => M.PI[b] - M.PI[a] || M.POS[a] - M.POS[b]);
      assert.deepEqual(g, mdl.alternate(byPi, M.SUB));
      alt += repeats(g); plain += repeats(byPi);
    }
    assert.ok(alt < 0.9 * plain, `repeats ${alt} vs ${plain}`);
    assert.deepEqual(mdl.spiralOrder(M), o);
    assert.equal(M.SPIRAL_POS[o[100]], 100);
  });
  test('alternate(): deterministic round robin over subtopics in a sliding look-ahead', () => {
    const SUB = { a1: 0, a2: 0, a3: 0, b1: 1, b2: 1, c1: 2 };
    assert.deepEqual(mdl.alternate(['a1', 'a2', 'a3', 'b1', 'b2', 'c1'], SUB), ['a1', 'b1', 'c1', 'a2', 'b2', 'a3']);
    assert.deepEqual(mdl.alternate(['a1', 'a2', 'a3', 'b1', 'b2', 'c1'], SUB, 3), ['a1', 'b1', 'a2', 'b2', 'c1', 'a3']);
    assert.deepEqual(mdl.alternate([], SUB), []);
  });
  test('subtopics: signs by sign group, facts by first topic of core.sections', () => {
    const sub = (id) => M.subNames[M.SUB[M.cardIdx.get(id)]];
    assert.equal(sub('sg:P-1'), 'g:warning-signs');
    const firstTopic = new Map();
    for (const s of DATA.core.sections) for (const t of s.topics) for (const id of t.cards) if (!firstTopic.has(id)) firstTopic.set(id, t.id);
    for (const c of DATA.cards) if (c.k !== 'sg') assert.equal(sub(c.id), firstTopic.get(c.id));
  });
  test('pace: v2 recomputes π and tiers, v3 tiers stay on the default pace (5.6.3)', () => {
    const slow = { nS: 30, nT: 14, rS: 15, rT: 6, q: 22 };
    const Mv3 = mdl.buildModel(DATA, { ...P3, pace: slow });
    assert.deepEqual(Array.from(Mv3.TIER), Array.from(M3.TIER));
    assert.deepEqual(Array.from(M3.TIER), Array.from(M.TIER));
    assert.notDeepEqual(Array.from(Mv3.PI), Array.from(M3.PI));
    const Mv2 = mdl.buildModel(DATA, { pace: slow });
    assert.notDeepEqual(Array.from(Mv2.TIER), Array.from(M.TIER));
    assert.equal(new Set(Mv2.ORDER_SPIRAL).size, 3314);
    // V3 5.9 positional form → v3 profile
    const Mpos = mdl.buildModel(DATA.core, DATA.cards, DATA.questions, slow);
    assert.equal(Mpos.opts.name, 'v3'); assert.deepEqual(Array.from(Mpos.TIER), Array.from(M.TIER));
    assert.deepEqual(Mpos.order, Mv3.order);
    // V2 Р37: started cards keep their tier when the pace changes
    const Mk = mdl.buildModel(DATA);
    const started = new Set(M.cardIds.filter((id, i) => i % 2 === 0));
    mdl.repace(Mk, slow, { keep: started });
    for (let i = 0; i < M.NC; i++) if (i % 2 === 0) assert.equal(Mk.TIER[i], M.TIER[i]); else assert.equal(Mk.TIER[i], Mv2.TIER[i]);
    mdl.repace(Mk, mdl.DEFAULT_PACE);
    assert.deepEqual(Array.from(Mk.TIER), Array.from(M.TIER));
    assert.ok(mdl.paceShifted(mdl.DEFAULT_PACE, slow)); assert.ok(!mdl.paceShifted(mdl.DEFAULT_PACE, { ...mdl.DEFAULT_PACE, nT: 14.5 }));
    near(mdl.paceRatio(mdl.DEFAULT_PACE), 30 / 38, 1e-12);
    assert.equal(mdl.costOf(true), 30); assert.equal(mdl.costOf(false, { nf: 20, rf: 5 }), 40);
  });
  test('newCards: spiral order within the learn set, started skipped', () => {
    const first = mdl.newCards(M, { L: 0.5, limit: 10 });
    assert.deepEqual(first, M.order.slice(0, 10));
    const started = new Set(first.slice(0, 3));
    const nx = mdl.newCards(M, { L: 0.5, started, limit: 7 });
    assert.deepEqual(nx, first.slice(3, 10));
    assert.equal(mdl.newCards(M, { L: 0.5 }).length, 486);
    assert.equal(mdl.newCards(M, { L: 1, started: (id) => id.startsWith('sg:') }).length, 3314 - 404);
  });
});

describe('model.js — accuracy A(T) (V2 6.1–6.2, V3 7.1–7.2)', () => {
  const zeros = () => ({ R: new Float64Array(M.NC), DQ: new Float64Array(M.NQ) });
  test('checkpoints: nothing → 0.45; all R = 1, Dq = 1 → 0.9696; R = 1, Dq = 0 → 0.9379', () => {
    const z = zeros();
    near(mdl.accuracy(M, z.R, z.DQ, { b: 0.45, delta: 0 }).A, 0.45, 1e-9);
    const r1 = { R: new Float64Array(M.NC).fill(1), DQ: new Float64Array(M.NQ).fill(1) };
    near(mdl.accuracy(M, r1.R, r1.DQ, { b: 0.45, delta: 0 }).A, 0.9696, 1e-4);
    near(mdl.accuracy(M, r1.R, new Float64Array(M.NQ), { b: 0.45, delta: 0 }).A, 0.9379, 1e-4);
  });
  test('V2 4.11 / 6.2 forms: init(D) and accuracy(R, DQ, cal)', () => {
    const Mi = mdl.init(DATA);
    assert.equal(mdl.currentModel(), Mi);
    const r1 = { R: new Float64Array(M.NC).fill(1), DQ: new Float64Array(M.NQ).fill(1) };
    near(mdl.accuracy(r1.R, r1.DQ, { b: 0.45, delta: 0 }).A, 0.9696, 1e-4);
    near(mdl.accuracy(r1.R, r1.DQ).A, mdl.accuracy(M, r1.R, r1.DQ).A, 1e-15);
  });
  test('per-chapter expected errors sum to 30·(1 − A); calibration moves A', () => {
    const R = new Float64Array(M.NC), DQ = new Float64Array(M.NQ), rand = num.rng(5);
    for (let i = 0; i < M.NC; i++) R[i] = rand() < 0.6 ? 0.7 + 0.3 * rand() : 0;
    for (let i = 0; i < M.NQ; i++) DQ[i] = rand() < 0.3 ? rand() : 0;
    for (const delta of [-0.3, 0, 0.4]) {
      const r = mdl.accuracy(M, R, DQ, { b: 0.5, delta });
      near(r.errCh.reduce((a, b) => a + b, 0), 30 * (1 - r.A), 1e-9);
      near(r.errors, 30 * (1 - r.A), 1e-12);
      near(r.byCh.reduce((a, b) => a + b, 0), r.A, 1e-12);
      for (let k = 0; k < M.NCH; k++) near(r.Ach[k], r.byCh[k] / M.W_CH[k], 1e-12);
    }
    const a0 = mdl.accuracy(M, R, DQ, { b: 0.5, delta: 0 }).A;
    assert.ok(mdl.accuracy(M, R, DQ, { b: 0.5, delta: -0.3 }).A < a0);
    assert.ok(mdl.accuracy(M, R, DQ, { b: 0.5, delta: 0.4 }).A > a0);
    assert.ok(mdl.accuracy(M, R, DQ, { b: 0.6, delta: 0 }).A > a0);
  });
  test('accuracyAt (V3 signature) on snapshots equals the array version', () => {
    near(mdl.accuracyAt(1000, { c: {}, q: {} }, M3, { b: 0.45, delta: 0 }), 0.45, 1e-9);
    const c = {}, q = {};
    DATA.cards.slice(0, 900).forEach((x, i) => { c[x.id] = { S: 1 + (i % 20), D: 5, last: 0, ph: 0 }; });
    c[DATA.cards[901].id] = { S: 0, D: 0, last: 0, ph: 1 };
    DATA.questions.slice(0, 500).forEach((x, i) => { q[x.id] = { S: 2 + (i % 7), D: 5, last: 0, n: 2, wrong: i % 3 === 0 ? 2 : 0 }; });
    const T = 3 * DAY;
    const { R, DQ } = mdl.stateArrays(M, { c, q }, T);
    assert.equal(R[901], 0);
    const A = mdl.accuracy(M, R, DQ, { b: 0.48, delta: -0.2 }).A;
    near(mdl.accuracyAt(T, { c, q }, M, { b: 0.48, delta: -0.2 }), A, 1e-12);
    near(mdl.accuracyAt(T, { c: (id) => c[id], q: new Map(Object.entries(q)) }, M, { b: 0.48, delta: -0.2 }), A, 1e-12);
    const qi = 0, pr = mdl.predictQ(M, DATA.questions[qi].id, { c, q }, T, 0.48);
    near(pr.K, mdl.Kq(M, qi, R), 1e-12); near(pr.Dq, DQ[qi], 1e-12);
    near(pr.p, mdl.pq(M, qi, R, DQ, 0.48), 1e-12);
    near(mdl.pqRaw(1, 1, 0.45), 0.45 + 0.55 * 0.988, 1e-12);
  });
  test('b calibration (V2 6.3 / V3 7.3)', () => {
    near(mdl.fitB(0, 0), 0.45, 1e-12);
    near(mdl.fitB(20, 9), 0.45, 1e-12);
    near(mdl.fitB(20, 12), 21 / 40, 1e-12);
    assert.equal(mdl.fitB(40, 40), 0.7); assert.equal(mdl.fitB(40, 0), 0.3);
    assert.ok(mdl.bEligible(0.05, 0)); assert.ok(!mdl.bEligible(0.1, 0)); assert.ok(!mdl.bEligible(0, 0.3));
  });
});

describe('model.js — pass probability (V2 6.5–6.9, V3 7.5–7.9)', () => {
  test('binomial checkpoints 0.939 / 0.647 / 0.322 / 0.123', () => {
    [[0.95, 0.939], [0.9, 0.647], [0.85, 0.322], [0.8, 0.123]].forEach(([A, P]) => {
      near(mdl.passProbK(A, Infinity).p, P, 0.002, `A=${A}`);
      near(mdl.passProbK(A, 1e9).p, P, 0.003, `κ=1e9 A=${A}`);
    });
    near(mdl.passProbK(0.99, Infinity).p, 0.9998, 0.0002);
    near(mdl.passProbK(0.97, Infinity).p, 0.988, 0.001);
    near(mdl.passProbK(0.93, Infinity).p, 0.845, 0.002);
    near(mdl.passProbK(0.7, Infinity).p, 0.009, 0.002);
  });
  test('Beta-Binomial κ = 600 and κ = 50 (table 6.6)', () => {
    const k600 = { 0.99: 99.95, 0.97: 98.6, 0.95: 93.5, 0.93: 84.1, 0.9: 64.7, 0.85: 32.8, 0.8: 12.9, 0.7: 1.1 };
    const k50 = { 0.99: 99.4, 0.97: 96.2, 0.95: 89.9, 0.93: 80.9, 0.9: 64.6, 0.85: 37.8, 0.8: 18.6, 0.7: 2.9 };
    for (const [A, P] of Object.entries(k600)) near(100 * mdl.passProbK(+A, 600).p, P, 0.5, `κ600 A=${A}`);
    for (const [A, P] of Object.entries(k50)) near(100 * mdl.passProbK(+A, 50).p, P, 0.5, `κ50 A=${A}`);
    near(mdl.passProbK(0.95, 50).p, 0.899, 0.003);
    near(mdl.passProb(0.95, 0).p, 0.899, 0.003);                   // n_cal = 0 → κ = 50
    near(mdl.passProb(0.95, 5000).p, mdl.passProbK(0.95, 600).p, 1e-15);
  });
  test('κ = 50 + min(550, n_cal/3)', () => {
    assert.equal(mdl.kappaOf(0), 50); assert.equal(mdl.kappaOf(300), 150); assert.equal(mdl.kappaOf(1650), 600);
    assert.equal(mdl.kappaOf(1e6), 600);
    assert.equal(mdl.passProb(0.9, 300).kappa, 150);
  });
  test('lo ≤ p ≤ hi, monotone in A, errors = 30·ē', () => {
    for (const k of [50, 57, 150, 316, 600]) {
      let prev = -1;
      for (let A = 0.5; A <= 0.995; A += 0.005) {
        const r = mdl.passProbK(A, k);
        assert.ok(r.lo <= r.p + 1e-12 && r.p <= r.hi + 1e-12, `k=${k} A=${A}`);
        assert.ok(r.p >= prev - 1e-12, 'monotone'); prev = r.p;
        near(r.errors, 30 * (1 - A), 1e-9); assert.equal(r.P, r.p);
      }
    }
    const r = mdl.passProbK(0.95, 600);                               // range narrows with data
    const r50 = mdl.passProbK(0.95, 50);
    assert.ok(r.hi - r.lo < r50.hi - r50.lo);
  });
  test('display: floor, ≤ 99, range aligned; v2 «0%», v3 «< 1%»', () => {
    assert.equal(mdl.pct(0.8799), 87); assert.equal(mdl.pct(0.29), 29); assert.equal(mdl.pct(0.999), 99);
    assert.equal(mdl.pct(1), 99); assert.equal(mdl.pct(0.004), 0); assert.equal(mdl.pct(0), 0);
    assert.deepEqual(mdl.pctRange({ p: 0.875, lo: 0.801, hi: 0.937 }), { p: 87, lo: 80, hi: 93 });
    assert.deepEqual(mdl.pctRange({ p: 0.995, lo: 0.991, hi: 0.999 }), { p: 99, lo: 99, hi: 99 });
    assert.deepEqual(mdl.pctRange({ p: 0.5, lo: 0.6, hi: 0.4 }), { p: 50, lo: 50, hi: 50 });
    assert.equal(mdl.pctText(0.004), '0%'); assert.equal(mdl.pctText(0.637), '63%');
    assert.equal(mdl.show(0.004), '<\u00a01%'); assert.equal(mdl.pctText(0.004, P3), '<\u00a01%');
    assert.equal(mdl.show(0.01), '1%'); assert.equal(mdl.show(0.9999), '99%'); assert.equal(mdl.show(0.637), '63%');
    assert.equal(mdl.rangeText({ p: 0.2, lo: 0.123, hi: 0.339 }), '12–33%');
    assert.equal(mdl.fmtErrors(2.43), '2,4'); assert.equal(mdl.fmtErrors(1.5), '1,5'); assert.equal(mdl.fmtErrors(0), '0,0');
  });
  test('«Готов к экзамену» (V2 6.9 / V3 7.9) on several sets', () => {
    const run = (kind, err, at, mode = 'exam') => ({ kind, mode, done: true, score: 30 - err, total: 30, at });
    const good = [run('mock', 2, 1), run('ctl', 3, 2), run('mock', 1, 3), run('mock', 3, 4)];
    assert.equal(mdl.readyStatus(0.91, good).ready, true);
    assert.equal(mdl.readyStatus(0.8999, good).ready, false);                                   // P below 0.90
    const badMock = [...good, run('mock', 4, 5)];
    const s = mdl.readyStatus(0.95, badMock);
    assert.equal(s.ready, false); assert.equal(s.mocksOk, false); assert.deepEqual(s.mockErrors, [1, 3, 4]);
    assert.equal(mdl.readyStatus(0.95, [run('mock', 0, 1), run('mock', 0, 2), run('ctl', 5, 3)]).ready, false);   // 2 mocks, control failed
    assert.equal(mdl.readyStatus(0.95, [run('mock', 0, 1), run('mock', 0, 2), run('mock', 0, 3), run('ctl', 4, 4)]).ctlOk, false);
    assert.equal(mdl.readyStatus(0.95, [run('mock', 0, 1, 'train'), run('mock', 0, 2), run('mock', 0, 3), run('ctl', 0, 4)]).mocksOk, false);
    const v3 = [run('mock', 2, 1), run('control', 3, 2), run('mock', 1, 3), run('mock', 3, 4)];
    assert.equal(mdl.readyStatus(0.91, v3, P3).ready, true);
    assert.equal(mdl.readyStatus(0.91, v3).ready, false);                                       // v2 kind is 'ctl'
    const unordered = [run('mock', 5, 1), run('mock', 0, 4), run('ctl', 0, 5), run('mock', 0, 3), run('mock', 0, 2)];
    assert.equal(mdl.readyStatus(0.95, unordered).ready, true);                                  // sorted by `at`
  });
});

describe('model.js — calibration δ (V2 6.4, V3 7.4)', () => {
  // records [p1000, ok, first, minute, fifth]; fifth: v2 source / v3 weight
  const make = (levels, shift = 0, fifth = 0) => {
    const out = [];
    for (const [p, n] of levels) {
      const target = shift ? num.sigmoid(num.logit(p) + shift) : p;
      const ok = Math.round(target * n);
      for (let i = 0; i < n; i++) out.push([Math.round(p * 1000), i < ok ? 1 : 0, 1, i, fifth]);
    }
    return out;
  };
  const levels = [[0.5, 100], [0.6, 100], [0.7, 150], [0.8, 150], [0.9, 150], [0.95, 150]];   // 800 records
  test('empty journal → −0.3 (cautious start, Р47 / Р31)', () => {
    assert.equal(mdl.fitDelta([]), -0.3); assert.equal(mdl.fitDelta([], P3), -0.3);
  });
  test('10 records p = 0.8, 7 correct → ≈ −0.38', () => {
    const j = Array.from({ length: 10 }, (_, i) => [800, i < 7 ? 1 : 0, 1, i, 0]);
    near(mdl.fitDelta(j), -0.38, 0.02);
    const j3 = j.map((r) => [...r.slice(0, 4), 1]);                     // v3: 5th field = weight 1
    const d3 = mdl.fitDelta(j3, P3);
    assert.ok(d3 > -0.45 && d3 < -0.32, `${d3}`);
  });
  test('800 records p = 0.8 with 640 correct → |δ| < 0.02', () => {
    const j = Array.from({ length: 800 }, (_, i) => [800, i < 640 ? 1 : 0, 1, i, 1]);
    assert.ok(Math.abs(mdl.fitDelta(j)) < 0.02); assert.ok(Math.abs(mdl.fitDelta(j, P3)) < 0.02);
  });
  test('large calibrated journal → |δ| < 0.05; 10 п.п. fewer correct → δ < 0', () => {
    const j = make(levels, 0, 1);
    assert.equal(j.length, 800);
    assert.ok(Math.abs(mdl.fitDelta(j)) < 0.05); assert.ok(Math.abs(mdl.fitDelta(j, P3)) < 0.05);
    const worse = make(levels.map(([p, n]) => [p, n]), 0, 1).map((r) => r);
    // drop 10 п.п. of correct answers in every level
    let k = 0;
    for (const [p, n] of levels) { const flip = Math.round(0.1 * n); for (let i = 0; i < flip; i++) worse[k + Math.round(p * n) - 1 - i][1] = 0; k += n; }
    assert.ok(mdl.fitDelta(worse) < 0); assert.ok(mdl.fitDelta(worse, P3) < 0);
  });
  test('800 synthetic records with true shift +0.5 → 0.5 ± 0.15 (prior pulls < 0.03)', () => {
    const j = make(levels, 0.5, 0);
    const d = mdl.fitDelta(j);
    near(d, 0.5, 0.15);
    const flat = mdl.fitDelta(j, { mu: 0.5, sd: 1e3 });                 // nearly flat prior centred on the truth
    assert.ok(flat > d && flat - d < 0.04, `${flat} vs ${d}`);
  });
  test('weights: v2 source 3 counts ×3; v3 5th field is the weight', () => {
    const base = Array.from({ length: 10 }, (_, i) => [700, i < 5 ? 1 : 0, 1, i, 0]);
    const ctl = base.map((r) => [...r.slice(0, 4), 3]);
    const tripled = base.flatMap((r) => [r, r, r]);
    near(mdl.fitDelta(ctl), mdl.fitDelta(tripled), 1e-12);
    near(mdl.fitDelta(ctl, P3), mdl.fitDelta(tripled.map((r) => [...r.slice(0, 4), 1]), P3), 1e-12);
    assert.equal(mdl.recordWeight([500, 1, 1, 0, 3]), 3); assert.equal(mdl.recordWeight([500, 1, 1, 0, 2]), 1);
    assert.equal(mdl.recordWeight([500, 1, 1, 0, 3], P3), 3); assert.equal(mdl.recordWeight([500, 1, 1, 0, 1], P3), 1);
    assert.equal(mdl.nCalIncrement([500, 1, 1, 0, 3]), 1); assert.equal(mdl.nCalIncrement([500, 1, 1, 0, 3], P3), 3);
  });
  test('clamp: v2 ±1.5, v3 ±2', () => {
    const allOk = Array.from({ length: 800 }, (_, i) => [500, 1, 1, i, 1]);
    const allBad = Array.from({ length: 800 }, (_, i) => [500, 0, 1, i, 1]);
    assert.equal(mdl.fitDelta(allOk), 1.5); assert.equal(mdl.fitDelta(allBad), -1.5);
    assert.equal(mdl.fitDelta(allOk, P3), 2); assert.equal(mdl.fitDelta(allBad, P3), -2);
  });
  test('journal entry and calibration bins / discrepancy', () => {
    assert.deepEqual(mdl.journalEntry(0.7346, true, false, 1234.4, 2), [735, 1, 0, 1234, 2]);
    const j = make(levels, 0, 0);
    const c = mdl.calibrationBins(j, 0);
    assert.equal(c.count, 800); assert.equal(c.bins.length, 5);
    assert.ok(c.ecePP <= 1, `${c.ecePP}`);
    assert.equal(c.bins[0].n, 0); assert.equal(c.bins[0].faint, true);
    near(c.bins[1].exp, 0.55, 1e-9); near(c.bins[1].got, 0.55, 1e-9); assert.equal(c.bins[1].n, 200);
    const off = j.map((r) => [r[0], r[0] >= 900 ? 0 : r[1], r[2], r[3], r[4]]);
    assert.ok(mdl.calibrationBins(off, 0).ecePP > 10);
    const few = Array.from({ length: 5 }, () => [600, 0, 1, 0, 1]);
    const cf = mdl.calibrationBins(few, 0);
    assert.equal(cf.bins[1].faint, true); assert.equal(cf.ece, 0);          // n < 10: left out (v2)
    assert.ok(mdl.calibrationBins(few, 0, P3).ece > 0.5);                  // v3: no minimum
    assert.equal(mdl.calibrationBins([[950, 1, 1, 0, 0]], 0).bins[4].n, 1); // edge 0.95 belongs to the top bin
    const shifted = mdl.calibrationBins([[690, 1, 1, 0, 0]], 0.5);
    assert.equal(shifted.bins[2].n, 1);                                     // v2: bin by p_cal (0.79)
    assert.equal(mdl.calibrationBins([[690, 1, 1, 0, 1]], 0.5, P3).bins[1].n, 1);   // v3: by raw p (0.69)
  });
});

describe('model.js — reserve, control, diagnostic, mock (V2 7, V3 8)', () => {
  const quota7 = { 'traffic-signals': 14, 'use-of-public-roads': 10, 'physical-condition-of-the-driver': 10, 'safety-and-economical-driving': 9,
    maneuvers: 8, 'lighting-and-optical-signals': 6, 'accidents-and-first-aid': 5, speed: 5, 'visibility-and-road-hazards': 4,
    'right-of-way': 3, 'other-users': 3, 'transport-of-people-and-goods': 3, 'definitions-and-vehicle-types': 2,
    'driver-assistance-systems-adas': 2, 'driver-s-licence': 2, 'traction-tires-and-brakes': 2, 'automobile-maintenance': 2 };
  test('reserve quotas (table 7.1 / 8.1.2) and candidates in DGT35', () => {
    assert.deepEqual(mdl.reserveQuotas(M), quota7);
    const cand = { 'traffic-signals': 119, 'use-of-public-roads': 87, 'physical-condition-of-the-driver': 89, 'safety-and-economical-driving': 81,
      maneuvers: 76, 'lighting-and-optical-signals': 61, 'accidents-and-first-aid': 40, speed: 40, 'visibility-and-road-hazards': 42,
      'right-of-way': 26, 'other-users': 28, 'transport-of-people-and-goods': 32, 'definitions-and-vehicle-types': 21,
      'driver-assistance-systems-adas': 2, 'driver-s-licence': 22, 'traction-tires-and-brakes': 18, 'automobile-maintenance': 17 };
    for (const [id, n] of Object.entries(cand)) assert.equal(M.CH_QS[chK(id)].filter((i) => M.DGT35[i]).length, n, id);
  });
  for (const [name, model, opts] of [['v2', M, undefined], ['v3', M3, P3]]) {
    test(`selectReserve ${name}: 90, quotas, DGT35, no reform, deterministic by id`, () => {
      const r = mdl.selectReserve(model, { id: 'k3j2h1g0' }, opts);
      assert.equal(r.length, 90); assert.equal(new Set(r).size, 90);
      assert.deepEqual(countBy(r, chOfQ), quota7);
      for (const id of r) { assert.equal(M.DGT35[M.qIdx.get(id)], 1); assert.notEqual(chOfQ(id), 'reform'); }
      assert.deepEqual(mdl.selectReserve(model, { id: 'k3j2h1g0' }, opts), r);
      const other = mdl.selectReserve(model, { id: 'zz99aa00' }, opts);
      assert.notDeepEqual(other, r);
      const seen = new Set(r.slice(0, 40));
      const r2 = mdl.selectReserve(model, { id: 'k3j2h1g0', seen }, opts);
      assert.ok(r2.every((id) => !seen.has(id)));
    });
  }
  test('v2 and v3 reserves use their own seeds (\':reserve\' / \':res\') and in-chapter rules', () => {
    const a = mdl.selectReserve(M, { id: 'abc' }), b = mdl.selectReserve(M, { id: 'abc' }, P3);
    assert.notDeepEqual(a, b);
    assert.deepEqual(mdl.selectReserve(M, { seed: 'abc:reserve' }), a);
    assert.deepEqual(mdl.selectReserve(M3, { seed: 'abc:res' }), b);
    // ADAS has only 2 DGT35 questions: once seen, v2 fills from the chapter outside DGT35, v3 does not
    const adas = M.CH_QS[chK('driver-assistance-systems-adas')].filter((i) => M.DGT35[i]).map((i) => M.qIds[i]);
    const ra = mdl.selectReserve(M, { id: 'abc', seen: new Set(adas) });
    const rb = mdl.selectReserve(M, { id: 'abc', seen: new Set(adas) }, P3);
    assert.equal(ra.length, 90); assert.equal(rb.length, 88);
    assert.equal(ra.filter((id) => chOfQ(id) === 'driver-assistance-systems-adas').length, 2);
  });
  test('burn + replace (V2 7.4): same chapter, never seen, DGT35 first, deterministic', () => {
    const res = mdl.selectReserve(M, { id: 'k3j2h1g0' });
    const burn = [res[0], res[50]];
    const seen = new Set(burn);
    const out = mdl.burnReserve(M, res, burn, { seen, seed: 'k3j2h1g0', n0: 0 });
    assert.equal(out.ids.length, 90); assert.deepEqual(out.burned, burn); assert.equal(out.added.length, 2);
    for (const [old, nid] of out.replaced) {
      assert.equal(chOfQ(nid), chOfQ(old)); assert.ok(!res.includes(nid)); assert.equal(M.DGT35[M.qIdx.get(nid)], 1);
    }
    assert.equal(out.ids[0], out.added[0]); assert.equal(out.ids[50], out.added[1]);   // replaced in place
    assert.deepEqual(mdl.burnReserve(M, res, burn, { seen, seed: 'k3j2h1g0', n0: 0 }), out);
    assert.notDeepEqual(mdl.burnReserve(M, res, burn, { seen, seed: 'k3j2h1g0', n0: 5 }).added, out.added);
    // no candidates left in the chapter → the place is dropped
    const adasAll = M.CH_QS[chK('driver-assistance-systems-adas')].map((i) => M.qIds[i]);
    const inRes = res.filter((id) => chOfQ(id) === 'driver-assistance-systems-adas');
    const dropped = mdl.burnReserve(M, res, inRes, { seen: new Set(adasAll), seed: 'x' });
    assert.equal(dropped.ids.length, 88); assert.ok(dropped.replaced.every(([, n]) => n === null));
    // pools: v2 prefers day tests over the rest after DGT35; v3 goes straight to any
    const dgtAdas = adasAll.filter((id) => M.DGT35[M.qIdx.get(id)]);
    const v2r = mdl.burnReserve(M, inRes, [inRes[0]], { seen: new Set(dgtAdas), seed: 's' });
    assert.equal(M.DAY40[M.qIdx.get(v2r.added[0])], 1);
  });
  test('refill after a control returns to the quotas', () => {
    const res = mdl.selectReserve(M, { id: 'k3j2h1g0' });
    const ctl = mdl.selectControl(M, res, { seed: 'k3j2h1g0:ctl:0' });
    const left = res.filter((id) => !ctl.includes(id));
    assert.equal(left.length, 60);
    const seen = new Set(ctl);
    const r = mdl.refillReserve(M, left, { seen, seed: 'k3j2h1g0', n0: 30 });
    assert.equal(r.ids.length, 90); assert.equal(r.added.length, 30);
    assert.deepEqual(countBy(r.ids, chOfQ), quota7);
    assert.ok(r.added.every((id) => !seen.has(id) && !res.includes(id)));
    assert.deepEqual(mdl.refillReserve(M, r.ids, { seen, seed: 'k3j2h1g0' }).added, []);
  });
  test('control exam quotas (V2 7.3) and capping', () => {
    const res = mdl.selectReserve(M, { id: 'k3j2h1g0' });
    const want = { 'traffic-signals': 5, 'use-of-public-roads': 3, 'safety-and-economical-driving': 3, 'physical-condition-of-the-driver': 3,
      maneuvers: 2, 'lighting-and-optical-signals': 2, 'accidents-and-first-aid': 2, speed: 2, 'visibility-and-road-hazards': 1,
      'right-of-way': 1, 'other-users': 1, 'transport-of-people-and-goods': 1, 'definitions-and-vehicle-types': 1, 'driver-s-licence': 1,
      'traction-tires-and-brakes': 1, 'automobile-maintenance': 1 };
    assert.deepEqual(mdl.controlQuotas(M, res), want);
    const ctl = mdl.selectControl(M, res, { seed: 'k3j2h1g0:ctl:0' });
    assert.equal(ctl.length, 30); assert.equal(new Set(ctl).size, 30);
    assert.ok(ctl.every((id) => res.includes(id)));
    assert.deepEqual(countBy(ctl, chOfQ), want);
    assert.deepEqual(mdl.selectControl(M, res, { seed: 'k3j2h1g0:ctl:0' }), ctl);
    assert.notDeepEqual(mdl.selectControl(M, res, { seed: 'k3j2h1g0:ctl:1' }), ctl);
    // traffic-signals has only 2 in the reserve → its 3 spare seats go to the next largest remainders
    const ts = res.filter((id) => chOfQ(id) === 'traffic-signals');
    const small = res.filter((id) => chOfQ(id) !== 'traffic-signals' || ts.indexOf(id) < 2);
    const q = mdl.controlQuotas(M, small);
    assert.equal(q['traffic-signals'], 2);
    assert.equal(Object.values(q).reduce((a, b) => a + b, 0), 30);
    assert.equal(mdl.selectControl(M, res.slice(0, 20), { seed: 's' }).length, 20);
  });
  test('v3 controls: three × 30 by dealing, chapter shares differ by ≤ 1 (8.1.3)', () => {
    const res = mdl.selectReserve(M3, { id: 'k3j9x2ab' }, P3);
    const ctls = mdl.dealControls(M3, res, 3);
    assert.deepEqual(ctls.map((c) => c.length), [30, 30, 30]);
    assert.equal(new Set(ctls.flat()).size, 90);
    const counts = ctls.map((c) => countBy(c, chOfQ));
    for (const id of Object.keys(quota7)) {
      const v = counts.map((c) => c[id] || 0);
      assert.ok(Math.max(...v) - Math.min(...v) <= 1, id);
    }
    assert.deepEqual(counts.map((c) => c['traffic-signals']), [5, 5, 4]);
  });
  const diagWant = { 'traffic-signals': 3, maneuvers: 2, 'use-of-public-roads': 2, 'safety-and-economical-driving': 2,
    'physical-condition-of-the-driver': 2, 'visibility-and-road-hazards': 1, 'right-of-way': 1, 'lighting-and-optical-signals': 1,
    'accidents-and-first-aid': 1, 'driver-s-licence': 1, 'other-users': 1, speed: 1, 'transport-of-people-and-goods': 1, reform: 1 };
  for (const [name, model, opts] of [['v2', M, undefined], ['v3', M3, P3]]) {
    test(`diagnostic ${name} (V2 7.6 / V3 8.4): 20, quotas, not reserve, one per card, typical questions`, () => {
      assert.deepEqual(mdl.diagQuotas(model), diagWant);
      const res = mdl.selectReserve(model, { id: 'k3j2h1g0' }, opts);
      const d = mdl.selectDiagnostic(model, { id: 'k3j2h1g0', reserve: res }, opts);
      assert.equal(d.length, 20); assert.equal(new Set(d).size, 20);
      assert.deepEqual(countBy(d, chOfQ), diagWant);
      assert.ok(d.every((id) => !res.includes(id)));
      const cards = d.flatMap((id) => mdl.qCardIds(model, id));
      assert.equal(new Set(cards).size, cards.length);
      for (const id of d) if (chOfQ(id) !== 'reform') assert.equal(model.IN_TESTS[model.qIdx.get(id)], 1);
      assert.deepEqual(mdl.selectDiagnostic(model, { id: 'k3j2h1g0', reserve: res }, opts), d);
      assert.deepEqual(mdl.selectDiagnostic(model, { seed: 'k3j2h1g0:diag', reserve: res }, opts), d);
      const seen = new Set(d);
      assert.ok(mdl.selectDiagnostic(model, { id: 'k3j2h1g0', reserve: res, seen }, opts).every((id) => !seen.has(id)));
    });
  }
  test('mock exam (Р13 / Р9): 30 unique, no reserve, mean chapter share 30·w_ch ± 3 % over 10 000 draws', () => {
    const res = new Set(mdl.selectReserve(M, { id: 'k3j2h1g0' }));
    const rand = num.rng(2026), acc = new Float64Array(M.NCH), N = 10000;
    for (let s = 0; s < N; s++) {
      const ex = mdl.selectMock(M, { rand, exclude: res });
      assert.equal(ex.length, 30);
      if (s < 300) assert.equal(new Set(ex).size, 30);
      for (const id of ex) { assert.ok(!res.has(id)); acc[M.Q_CH[M.qIdx.get(id)]]++; }
    }
    for (let k = 0; k < M.NCH; k++) near(acc[k] / N, 30 * M.W_CH[k], 0.03 * 30 * M.W_CH[k] + 0.005, M.chapters[k]);
    // excluding a whole chapter moves its seats elsewhere
    const noAdas = new Set([...res, ...M.CH_QS[chK('driver-assistance-systems-adas')].map((i) => M.qIds[i])]);
    for (let s = 0; s < 50; s++) {
      const ex = mdl.selectMock(M, { rand, exclude: noAdas });
      assert.equal(ex.length, 30); assert.ok(ex.every((id) => !noAdas.has(id)));
    }
  });
});

describe('model.js — pace (V2 8, V3 9)', () => {
  const tenths = (secs) => secs.map((s) => Math.round(s * 10));
  test('v2 blending: < 10 default, 10…29 linear, ≥ 30 median', () => {
    assert.equal(mdl.paceValue([], 14), 14);
    assert.equal(mdl.paceValue(tenths(Array(9).fill(20)), 14), 14);
    assert.equal(mdl.paceValue(tenths(Array(10).fill(20)), 14), 14);
    near(mdl.paceValue(tenths(Array(20).fill(20)), 14), 17, 1e-9);
    near(mdl.paceValue(tenths(Array(30).fill(20)), 14), 20, 1e-9);
    near(mdl.paceValue(tenths([...Array(15).fill(8), ...Array(16).fill(9)]), 14), 9, 1e-9);
  });
  test('v3 blending: (n·median + (30 − n)·default)/30; [value, minute] samples', () => {
    near(mdl.paceValue(tenths(Array(15).fill(20)), 14, P3), 17, 1e-9);
    near(mdl.paceValue(Array(30).fill([200, 999]), 14, P3), 20, 1e-9);
    near(mdl.paceValue([[100, 1]], 14, P3), (10 + 29 * 14) / 30, 1e-9);
    assert.equal(mdl.paceValue([], 22, P3), 22);
  });
  test('paceOf with v2 and v3 keys; paceSample', () => {
    const p2 = mdl.paceOf({ nS: tenths(Array(40).fill(8)), nT: [], rS: [], rT: [], q: [] });
    assert.equal(p2.nS, 8); assert.equal(p2.nT, 14); assert.equal(p2.ns, 8); assert.equal(p2.q, 22); assert.equal(p2.counts.nS, 40);
    const p3 = mdl.paceOf({ ns: [], nf: Array(30).fill([180, 1]), rs: [], rf: [], q: [] }, P3);
    assert.equal(p3.nT, 18); assert.equal(p3.nf, 18); assert.equal(p3.rS, 5);
    assert.equal(mdl.paceSample(75000), 600); assert.equal(mdl.paceSample(5432), 54);
    assert.deepEqual(mdl.normPace({ ns: 9, nf: 13 }), { nS: 9, nT: 13, rS: 5, rT: 6, q: 22 });
  });
});

// ================================================================== static ==
describe('engine purity and identity', () => {
  const files = ['num.js', 'memory.js', 'model.js'];
  test('no browser globals; imports only engine modules', () => {
    for (const f of files) {
      const src = fs.readFileSync(`${ROOT}js/${f}`, 'utf8');
      assert.ok(!/\b(window|document|localStorage|sessionStorage|fetch|navigator)\b/.test(src), f);
      for (const m of src.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)) assert.ok(['./num.js', './memory.js'].includes(m[1]), `${f}: ${m[1]}`);
    }
  });
  test('engine files are byte-identical in v2-adaptive and v3-intensive', () => {
    const other = (v) => `${ROOT}../${v}/`;
    const pairs = ['v2-adaptive', 'v3-intensive'].map(other).filter((p) => fs.existsSync(`${p}js/model.js`));
    if (pairs.length < 2) return;
    for (const f of [...files.map((x) => `js/${x}`), 'tests/unit/engine.test.mjs']) {
      const a = fs.readFileSync(pairs[0] + f), b = fs.existsSync(pairs[1] + f) ? fs.readFileSync(pairs[1] + f) : null;
      if (b) assert.ok(a.equals(b), `${f} differs between versions`);
    }
  });
  test('performance: buildModel, accuracy, passProb', () => {
    let t = performance.now();
    for (let i = 0; i < 5; i++) mdl.buildModel(DATA);
    const build = (performance.now() - t) / 5;
    const R = new Float64Array(M.NC).fill(0.8), DQ = new Float64Array(M.NQ).fill(0.5);
    t = performance.now();
    for (let i = 0; i < 200; i++) mdl.accuracy(M, R, DQ, { b: 0.45, delta: -0.3 });
    const acc = (performance.now() - t) / 200;
    t = performance.now();
    for (let i = 0; i < 200; i++) mdl.passProbK(0.8 + i / 1000, 600);
    const pp = (performance.now() - t) / 200;
    t = performance.now();
    const j = Array.from({ length: 800 }, (_, i) => [500 + (i % 400), i % 3 ? 1 : 0, 1, i, 0]);
    for (let i = 0; i < 50; i++) mdl.fitDelta(j);
    const fd = (performance.now() - t) / 50;
    console.log(`# timings: buildModel ${build.toFixed(1)} ms, accuracy ${acc.toFixed(3)} ms, passProb ${pp.toFixed(3)} ms, fitDelta(800) ${fd.toFixed(3)} ms`);
    assert.ok(build < 150, `buildModel ${build} ms`);
    assert.ok(acc < 5, `accuracy ${acc} ms`);
    assert.ok(pp < 5, `passProb ${pp} ms`);
    assert.ok(fd < 5, `fitDelta ${fd} ms`);
  });
});
