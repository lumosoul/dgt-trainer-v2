// planner.js — V2 §9, tests 14.1.4 (+ calendar, snapshot, exam plan, norm, re-planning, marginal value).
// Newcomer, default pace, b = 0.45, δ = 0, κ = 50, all days study days unless stated otherwise.
// Note on Р46 (600 new cards a day instead of 250): the 9.6 table and the original 14.1.4 ranges were produced with
// the old limit; with 600 short horizons get higher chances (prototype: 7 days · 240 min ≈ 96 %). Adjusted here:
// N = 7 → P_max ∈ [0.70; 0.98] (was ≤ 0.95); «short» (P_max < 50 %) → N = 2 (N = 3 now reaches ≈ 64 %).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readJSON, keyPlus } from '../helpers/data.mjs';
import * as mdl from '../../js/model.js';
import * as mem from '../../js/memory.js';
import * as P from '../../js/planner.js';

const DATA = { core: readJSON('core'), cards: readJSON('cards'), questions: readJSON('questions') };
const M = mdl.buildModel(DATA);
const NOW = new Date(2026, 10, 26, 10, 0);            // Thursday 26 Nov 2026, 10:00 local
const nowMs = NOW.getTime(), nowM = Math.floor(nowMs / 60000);
const examIn = (n) => keyPlus(NOW, n);

function baseFor(N, { off = [], st = {}, b = 0.45, delta = 0, nCal = 0, spentToday = 0, extraToday = 0, reserveN = 90 } = {}) {
  const cal = P.calendar({ now: nowMs, exam: examIn(N), examTime: '09:00', off });
  const snap = P.snapshot(M, st, cal);
  return P.makeBase({ M, snap, cal, b, delta, nCal, r: 0.9, spentToday, extraToday, reserveN });
}
const recCache = new Map();
const recFor = (N) => { if (!recCache.has(N)) recCache.set(N, P.recommendSync(baseFor(N))); return recCache.get(N); };

describe('calendar (9.1)', () => {
  test('N, examT, K by Р6 for N = 1, 2, 7, 8, 13, 33, 90', () => {
    const expK = { 1: 0, 2: 1, 7: 1, 8: 2, 12: 2, 13: 3, 17: 3, 18: 4, 23: 5, 28: 6, 32: 6, 33: 7, 90: 7 };
    for (const [N, K] of Object.entries(expK)) {
      const c = P.calendar({ now: nowMs, exam: examIn(+N) });
      assert.equal(c.N, +N); assert.equal(c.K, K, `K(${N})`);
      assert.equal(c.examT, +N + 0.375);
      assert.equal(c.status, 'plan');
    }
    assert.equal(P.phaseK(0), 0);
  });
  test('study days, lastStudy, lastStudyStart, practice days (Р49), statuses', () => {
    // Thursday; off = Sat, Sun
    const c = P.calendar({ now: nowMs, exam: examIn(10), off: [0, 6] });
    assert.deepEqual(Array.from(c.study), [1, 1, 0, 0, 1, 1, 1, 1, 1, 0]);      // Thu Fri Sat Sun Mon … Fri Sat
    assert.equal(c.lastStudy, 8);
    assert.equal(c.lastStudyStart, Math.floor(new Date(2026, 10, 26 + 8).getTime() / 60000));
    assert.equal(c.examTmin, Math.floor(new Date(2026, 10, 26 + 10, 9, 0).getTime() / 60000));
    assert.equal(c.K, 2);
    assert.deepEqual(Array.from(c.practice), [0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
    assert.equal(P.calendar({ now: nowMs, exam: null }).status, 'none');
    assert.equal(P.calendar({ now: nowMs, exam: examIn(0), examTime: '18:00' }).status, 'today');
    assert.equal(P.calendar({ now: nowMs, exam: examIn(0), examTime: '07:00' }).status, 'past');   // after T + 2 h
    assert.equal(P.calendar({ now: nowMs, exam: examIn(-3) }).status, 'past');
    const far = P.calendar({ now: nowMs, exam: examIn(500) });
    assert.equal(far.N, 365); assert.equal(far.Nreal, 500);
    const allOff = P.calendar({ now: nowMs, exam: examIn(5), off: [0, 1, 2, 3, 4, 5, 6] });
    assert.ok(allOff.noStudy);
    assert.equal(P.studyDaysBetween('2026-11-20', '2026-11-26', [0, 6]), 3);     // Mon 23, Tue 24, Wed 25
    // anchored consolidation: planned 30 days ahead (K = 6, from day 24); a week later N = 23 would give K = 5
    const from = keyPlus(NOW, 24);
    const later = new Date(2026, 10, 26 + 7, 10, 0).getTime();
    assert.equal(P.calendar({ now: later, exam: examIn(30) }).K, 5);
    assert.equal(P.calendar({ now: later, exam: examIn(30), consolidationFrom: from }).K, 6);
    const lastDay = new Date(2026, 10, 26 + 29, 10, 0).getTime();
    assert.equal(P.calendar({ now: lastDay, exam: examIn(30), consolidationFrom: from }).K, 1);   // N = 1 → in the phase
    assert.equal(P.calendar({ now: lastDay, exam: examIn(30) }).K, 0);
  });
});

describe('snapshot (9.2)', () => {
  test('cohorts keep every learned card once, R0 exact, intro first, errors by due day', () => {
    const c = {}, q = {};
    const ids = M.cardIds.slice(0, 400);
    ids.forEach((id, i) => { c[id] = { S: 1 + (i % 17), D: 5, last: nowM - 1440 * (i % 9), due: nowM + 1440 * ((i % 13) - 3), ph: 0 }; });
    c[M.cardIds[500]] = { S: 0, D: 0, last: nowM, due: nowM, ph: 1 };
    q[M.qIds[0]] = { S: 3, D: 5, last: nowM - 2880, due: nowM + 1440, n: 2, wrong: 0, lastOk: 1 };
    q[M.qIds[1]] = { S: 0.3, D: 7, last: nowM - 2880, due: nowM - 600, n: 1, wrong: 1, lastOk: 0 };
    q[M.qIds[2]] = { S: 0.3, D: 7, last: nowM, due: nowM + 1440 * 3 + 30, n: 1, wrong: 1, lastOk: 0 };
    const cal = P.calendar({ now: nowMs, exam: examIn(20) });
    const s = P.snapshot(M, { card: c, q, reserve: [M.qIds[5]] }, cal);
    assert.equal(s.cards.reduce((a, k) => a + k.n, 0), 400);
    const all = s.cards.flatMap((k) => k.ids);
    assert.equal(new Set(all).size, 400);
    for (const k of s.cards) { assert.equal(k.ids.length, k.n); assert.ok(k.fromSnap && !k.touched); assert.ok(k.dueDay >= 0 && k.dueDay <= 20); }
    const i0 = M.cardIdx.get(ids[3]);
    const T = cal.today0 + cal.examT * 1440;
    assert.ok(Math.abs(s.R0[i0] - mem.retr((T - c[ids[3]].last) / 1440, c[ids[3]].S)) < 1e-12);
    assert.deepEqual(Array.from(s.intro), [500]);
    assert.equal(s.started[500], 1); assert.equal(s.learned[500], 0);
    assert.equal(s.errDue[0], 1); assert.equal(s.errDue[3], 1);
    assert.equal(s.qStatus[0], 1); assert.equal(s.qStatus[1], 2);
    assert.equal(s.reserve[5], 1);
    assert.ok(s.DQ0[0] > 0 && s.DQ0[1] === 0);
    // representative last reproduces the mean R at t0
    for (const k of s.cards.slice(0, 20)) {
      const mean = k.ids.reduce((a, i) => a + mem.retr(s.t0 - (c[M.cardIds[i]].last - cal.today0) / 1440, c[M.cardIds[i]].S), 0) / k.n;
      assert.ok(Math.abs(mem.retr(s.t0 - k.last, k.S) - mean) < 1e-9);
    }
  });
  test('learnQueue and readyList', () => {
    const cal = P.calendar({ now: nowMs, exam: examIn(20) });
    const s = P.snapshot(M, {}, cal);
    const lq = P.learnQueue(s, 0.5);
    assert.equal(lq.length, 486);
    assert.deepEqual(Array.from(lq), Array.from(M.ORDER_SPIRAL).filter((i) => M.TIER[i] === 0));
    const rl = P.readyList(s, 1);
    assert.equal(rl.q.length, 2201);
    for (let j = 1; j < rl.idx.length; j++) assert.ok(rl.idx[j] >= rl.idx[j - 1]);
    const rl5 = P.readyList(s, 0.5);
    assert.equal(rl5.q.length, mdl.closedByTier(M)[0].n);                     // 937 questions closed by Ядро
  });
});

describe('simulate (9.3)', () => {
  test('deterministic', () => {
    const ctx = P.withMinutes(baseFor(30), 45);
    const a = P.simulate(ctx, { L: 0.95, bs: 0.3 }), b = P.simulate(ctx, { L: 0.95, bs: 0.3 });
    assert.equal(a.p, b.p);
    assert.deepEqual(a.days, b.days);
  });
  test('constraints: sec ≤ cap + 60, fresh ≤ 600 (with newToday), no new cards in consolidation, days off empty', () => {
    for (const [N, m, off, newToday] of [[30, 45, [], 0], [7, 450, [], 0], [14, 240, [0, 6], 0], [10, 600, [], 590], [90, 20, [3], 0]]) {
      const cal = P.calendar({ now: nowMs, exam: examIn(N), off });
      const base = P.makeBase({ M, snap: P.snapshot(M, { newToday }, cal), cal, b: 0.45, delta: 0, nCal: 0 });
      const ctx = P.withMinutes(base, m);
      for (const L of [0.5, 0.95, 1]) for (const bs of P.BS) {
        const r = P.simulate(ctx, { L, bs });
        assert.equal(r.days.length, N);
        for (const d of r.days) {
          assert.ok(d.sec <= ctx.cap[d.d] + 60, `sec ${d.sec} > cap ${ctx.cap[d.d]} (N=${N} d=${d.d})`);
          assert.ok(d.fresh <= 600 - (d.d === 0 ? newToday : 0), `fresh ${d.fresh}`);
          if (d.d >= N - cal.K) assert.equal(d.fresh, 0, `consolidation day ${d.d}`);
          if (!cal.study[d.d]) { assert.equal(d.sec, 0); assert.equal(d.fresh + d.rev + d.q, 0); }
        }
        assert.ok(r.p >= 0 && r.p <= 1 && r.lo <= r.p + 1e-12 && r.p <= r.hi + 1e-12);
        assert.ok(r.learnedNew <= P.learnQueue(base.snap, L).length);
      }
    }
  });
  test('exam plan (9.4): mocks in the last 7 days, controls on the first consolidation day and N − 2', () => {
    const cal = P.calendar({ now: nowMs, exam: examIn(30) });
    const cap = new Float64Array(30).fill(3600);
    const plan = P.examPlanOf(cal, cap, { reserveN: 90 });
    assert.equal(cal.K, 6);
    assert.deepEqual(plan.slice(23), ['mock', 'ctl', 'mock', 'mock', 'mock', 'ctl', 'mock']);   // d = N − K = 24 and N − 2 = 28
    assert.ok(plan.slice(0, 23).every((x) => x === null));
    const small = P.examPlanOf(cal, new Float64Array(30).fill(20 * 60), {});
    assert.ok(small.every((x) => x === null));                                // < 25 min: no exams
    const noRes = P.examPlanOf(cal, cap, { reserveN: 10 });
    assert.ok(!noRes.includes('ctl'));
    const r = P.simulate(P.withMinutes(baseFor(30), 60), { L: 0.95, bs: 0.3 });
    assert.ok(r.days.slice(-7).filter((d) => d.exam).length >= 6);
    assert.equal(r.days[24].exam, 'ctl');
  });
  test('learned state raises the chance; the empty state gives the 0.45 floor at A', () => {
    const empty = P.simulate(P.withMinutes(baseFor(1), 10), { L: 1, bs: 0.3 });
    assert.ok(empty.A < 0.5);
    const st = { card: {} };
    for (const id of M.cardIds) st.card[id] = { S: 60, D: 4, last: nowM - 600, due: nowM + 60 * 1440, ph: 0 };
    const full = P.simulate(P.withMinutes(baseFor(1, { st }), 10), { L: 1, bs: 0.3 });
    assert.ok(full.p > 0.8, `p ${full.p}`);
  });
  test('final wave inside the simulator: weak cards come back on the last study day (no exams, 20 min)', () => {
    const st = { card: {} };
    for (const id of M.cardIds.slice(0, 300)) st.card[id] = { S: 5, D: 5, last: nowM - 1440, due: nowM + 4 * 1440, ph: 0 };
    const b = baseFor(20, { st });
    const ctx = P.withMinutes(b, 20);
    assert.ok(ctx.examPlan.every((x) => x === null));
    const r = P.simulate(ctx, { L: 0.5, bs: 0.3 });
    const last = r.days[b.cal.lastStudy];
    assert.ok(last.rev > 0, `last study day: ${JSON.stringify(last)}`);
  });
});

describe('optimise / recommend (9.5–9.6)', () => {
  test('envelope of recommend() is non-decreasing; rec is a multiple of 5', () => {
    for (const N of [7, 30, 90]) {
      const r = recFor(N);
      for (let i = 1; i < r.points.length; i++) assert.ok(r.points[i].p >= r.points[i - 1].p);
      assert.equal(r.rec % 5, 0);
      assert.equal(r.Pmax, r.points.at(-1).p);
      assert.ok(r.recPlan.p >= r.Pmax - 0.011, `recPlan ${r.recPlan.p} vs Pmax ${r.Pmax}`);
    }
  });
  test('optimise(m).p for m = 30 → 60 → 120 does not decrease (±0.5 п.п.) for N = 7, 30, 90', () => {
    for (const N of [7, 30, 90]) {
      const b = baseFor(N);
      const ps = [30, 60, 120].map((m) => P.optimise(b, m).p);
      assert.ok(ps[1] >= ps[0] - 0.005 && ps[2] >= ps[1] - 0.005, `N=${N}: ${ps}`);
    }
  });
  test('recommendation is reasonable (ranges of 14.1.4, Р46-adjusted for N = 7)', () => {
    const r7 = recFor(7), r30 = recFor(30), r90 = recFor(90);
    assert.ok(r7.rec >= 240 && r7.rec <= 450, `rec(7) = ${r7.rec}`);
    assert.ok(r7.Pmax >= 0.7 && r7.Pmax <= 0.98, `Pmax(7) = ${r7.Pmax}`);
    assert.ok(r30.rec >= 75 && r30.rec <= 180, `rec(30) = ${r30.rec}`);
    assert.ok(r30.Pmax >= 0.9, `Pmax(30) = ${r30.Pmax}`);
    assert.ok(r90.rec >= 30 && r90.rec <= 100, `rec(90) = ${r90.rec}`);
    assert.ok(r90.Pmax >= 0.9, `Pmax(90) = ${r90.Pmax}`);
    assert.ok(r7.rec >= r30.rec && r30.rec >= r90.rec);
    assert.ok(!r7.short && !r30.short && !r90.short);
  });
  test('short horizon: N = 2 → short; N = 3 stays far below the long-horizon ceiling', () => {
    const r2 = P.recommendSync(baseFor(2));
    assert.equal(r2.short, true);
    assert.ok(r2.Pmax < 0.5);
    const r3 = P.recommendSync(baseFor(3));
    assert.ok(r3.Pmax < 0.8, `Pmax(3) = ${r3.Pmax}`);
  });
  test('optimisation drops low-value cards: N = 30 · 15 min → L < 1; N = 90 · 450 min → L ≥ 0.95', () => {
    assert.ok(P.optimise(baseFor(30), 15).L < 1);
    assert.ok(P.optimise(baseFor(90), 450).L >= 0.95);
  });
  test('days off never raise the chance', () => {
    for (const N of [14, 30]) for (const m of [30, 90]) {
      const all = P.optimise(baseFor(N), m).p, we = P.optimise(baseFor(N, { off: [0, 6] }), m).p;
      assert.ok(we <= all + 1e-9, `N=${N} m=${m}: off ${we} > all ${all}`);
    }
  });
  test('planAt applies the monotone envelope (Р15)', () => {
    const b = baseFor(90), r = recFor(90);
    const at450 = P.planAt(b, 450, { points: r.points });
    assert.ok(at450.p >= P.optimise(b, 450).p - 1e-12);
    const best = Math.max(...r.points.map((x) => x.raw));
    assert.ok(at450.p >= best - 0.002);
  });
  test('calibration and κ flow into the result', () => {
    const lo = P.optimise(baseFor(30, { delta: -0.3 }), 60).p, hi = P.optimise(baseFor(30, { delta: 0.3 }), 60).p;
    assert.ok(lo < hi);
    const r = P.optimise(baseFor(30, { nCal: 1650 }), 60);
    assert.ok(Math.abs(r.kappa - 600) < 1e-9);
  });
  test('async recommend() equals recommendSync() and can be aborted', async () => {
    const b = baseFor(14);
    const a = await P.recommend(b);
    const s = P.recommendSync(b);
    assert.equal(a.rec, s.rec); assert.equal(a.Pmax, s.Pmax);
    const signal = { aborted: false };
    const pr = P.recommend(baseFor(15), { signal });
    signal.aborted = true;
    assert.equal(await pr, null);
  });
  test('performance: simulate N = 30 < 2 ms on average; recommend N = 90 < 1500 ms', () => {
    const ctx = P.withMinutes(baseFor(30), 60);
    P.simulate(ctx, { L: 0.95, bs: 0.3 });
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) P.simulate(ctx, { L: 0.95, bs: 0.3 });
    const avg = (performance.now() - t0) / 50;
    assert.ok(avg < 2, `simulate avg ${avg.toFixed(2)} ms`);
    P.clearMemo();
    const t1 = performance.now();
    P.recommendSync(baseFor(90));
    const dt = performance.now() - t1;
    assert.ok(dt < 1500, `recommend ${dt.toFixed(0)} ms`);
  });
});

describe('norm, marginal value, re-planning (9.9, 9.12–9.14)', () => {
  test('normFromPlan / remainingQuotas / normDone', () => {
    const plan = P.optimise(baseFor(30, { spentToday: 600 }), 60);
    const td = P.normFromPlan(plan, { spentToday: 600, dayKey: '2026-11-26', nowMin: nowM, m: 60 });
    assert.equal(td.normSec, Math.round(600 + plan.days[0].sec));
    assert.ok(td.normSec <= 3600 + 60);
    assert.equal(td.fresh, plan.days[0].fresh);
    td.done.fresh = 5;
    assert.equal(P.remainingQuotas(td).fresh, Math.max(0, td.fresh - 5));
    assert.equal(P.normDone(td, td.normSec), true);
    assert.equal(P.normDone(td, td.normSec * 0.6, true), true);
    assert.equal(P.normDone(td, td.normSec * 0.6, false), false);
    assert.equal(P.normDone(td, td.normSec * 0.4, true), false);
  });
  test('marginal value and its display (9.13)', () => {
    const d = P.marginal(baseFor(30), 30);
    assert.ok(d >= 0);
    assert.equal(P.deltaPP(0.0004), null);
    assert.equal(P.deltaPP(0.0049), 0.4);
    assert.equal(P.deltaPP(0.0183), 1.8);
  });
  test('session gain is the counterfactual difference (Р19)', () => {
    const cal = P.calendar({ now: nowMs, exam: examIn(30) });
    const before = P.makeBase({ M, snap: P.snapshot(M, {}, cal), cal, key: 'gainBefore' });
    const st = { card: {} };
    const ids = P.learnQueue(before.snap, 0.95).slice(0, 40);
    for (const i of ids) st.card[M.cardIds[i]] = { S: 1.9, D: 5.3, last: nowM, due: nowM + 1440 * 2, ph: 0 };
    const after = P.makeBase({ M, snap: P.snapshot(M, { ...st, newToday: 40 }, cal), cal, spentToday: 600, key: 'gainAfter' });
    const g = P.sessionGain({ baseAfter: after, baseBefore: before, m: 30, capRemainingNow: 1800 - 600 });
    assert.ok(g.gain >= 0);
    assert.equal(g.gain, Math.max(0, g.after - g.skip));
    assert.ok(g.after >= g.skip - 0.005, `after ${g.after} skip ${g.skip}`);       // cohort approximation noise only
  });
  test('replanMessage: silence, gain, catch-up, cut, cannot in a day; texts by `what`', () => {
    const fc = { p: 0.80, learnSetN: 1500 };
    assert.equal(P.replanMessage({ hist: {}, today: '2026-11-26', fc }), null);
    const h = (fc1000, spent, norm, n = 1600) => ({ '2026-11-25': [100, fc1000, 0, 0, spent, norm, n, 0] });
    assert.equal(P.replanMessage({ hist: h(800, 3000, 3000), today: '2026-11-26', fc }), null);          // unchanged
    const g = P.replanMessage({ hist: h(780, 4000, 3000), today: '2026-11-26', fc });
    assert.equal(g.kind, 'gain');
    const cu = () => 70, cud = () => 95;
    const a = P.replanMessage({ hist: h(900, 0, 3000), today: '2026-11-26', fc, minMode: 'rec', catchUp: cu, catchUpDaily: cud });
    assert.equal(a.kind, 'catchUp'); assert.deepEqual(a.what, { skip: '2026-11-25' }); assert.equal(a.c, 70);
    const b = P.replanMessage({ hist: h(900, 1500, 3000), today: '2026-11-26', fc, minMode: 'fixed', catchUp: cu, cutTierOf: () => 2 });
    assert.equal(b.kind, 'cut'); assert.deepEqual(b.what, { short: '2026-11-25', miss: 1500 }); assert.equal(b.cut, 100); assert.equal(b.tier, 2);
    const c = P.replanMessage({ hist: { '2026-11-22': [100, 900, 0, 0, 0, 3000, 1500, 0] }, today: '2026-11-26', fc, catchUp: () => null, catchUpDaily: cud });
    assert.equal(c.kind, 'cantInDay'); assert.deepEqual(c.what, { days: 4 }); assert.equal(c.daily, 95);
    // honesty guards: a day that owed nothing or whose norm was done is not a miss
    const o = { fc, minMode: 'rec', catchUp: cu, catchUpDaily: cud };
    const sat = (spent, norm, done = 0) => ({ '2026-11-28': [0, 900, 0, 0, spent, norm, 1600, 0, done] });
    // Saturday a planned day off (norm 0, nothing done), Sunday off too, today Monday → nothing was missed (Р24)
    assert.equal(P.replanMessage({ ...o, off: [0, 6], hist: sat(0, 0), today: '2026-11-30' }), null);
    // Saturday off, Sunday a study day not opened → one missed day, not two
    assert.deepEqual(P.replanMessage({ ...o, off: [6], hist: sat(0, 0), today: '2026-11-30' }).what, { days: 1 });
    // yesterday's norm met (spent ≥ norm) or counted as done (≥ 50 % with an empty queue, hist[8] = 1): no «не хватило»
    assert.equal(P.replanMessage({ ...o, off: [], hist: { '2026-11-29': [0, 900, 0, 0, 2700, 2700, 1600, 0, 1] }, today: '2026-11-30' }), null);
    assert.equal(P.replanMessage({ ...o, off: [], hist: { '2026-11-29': [0, 900, 0, 0, 2000, 2700, 1600, 0, 1] }, today: '2026-11-30' }), null);
    // the same day short and not done → «не хватило»
    assert.deepEqual(P.replanMessage({ ...o, off: [], hist: { '2026-11-29': [0, 900, 0, 0, 2000, 2700, 1600, 0, 0] }, today: '2026-11-30' }).what,
      { short: '2026-11-29', miss: 700 });
    // a done day followed by a missed study day → «Пропущено 1 день»
    assert.deepEqual(P.replanMessage({ ...o, off: [], hist: { '2026-11-28': [0, 900, 0, 0, 2700, 2700, 1600, 0, 1] }, today: '2026-11-30' }).what, { days: 1 });
  });
  test('catchUp / catchUpDaily on a real plan', () => {
    const b = baseFor(30);
    const p30 = P.optimise(b, 30).p;
    const c = P.catchUp(b, 30, p30 + 0.01);
    assert.ok(c == null || (c > 30 && c <= 450 && c % 5 === 0));
    assert.equal(P.catchUp(b, 30, 2), null);
    const d = P.catchUpDaily(b, P.optimise(b, 60).p);
    assert.ok(d != null && d <= 60);
    assert.equal(P.cutTier(M, 2002, 1110), 2);
    assert.equal(P.cutTier(M, 100, 100), null);
  });
  test('interleave (v1): intros, card questions later, errors every 8th, bank last', () => {
    const items = P.interleave(['r1', 'r2', 'r3'], ['f1', 'f2', 'f3', 'f4'], ['e1'], ['b1', 'b2'], true);
    assert.deepEqual(items.slice(-2), [{ t: 'q', id: 'b1' }, { t: 'q', id: 'b2' }]);
    assert.equal(items.filter((x) => x.intro).length, 4);
    for (const f of ['f1', 'f2', 'f3', 'f4']) {
      const i = items.findIndex((x) => x.id === f && x.intro), j = items.findIndex((x) => x.id === f && !x.intro);
      assert.ok(j > i);
    }
    assert.equal(items.findIndex((x) => x.id === 'e1'), 8);
    const noIntro = P.interleave([], ['f1', 'f2'], [], [], false);
    assert.equal(noIntro.filter((x) => x.intro).length, 0);
  });
  test('examMinutes (11.3.2)', () => { assert.equal(P.examMinutes(P.costsOf()), 15); });
});
