// Planner (V2 §8–9 + decisions Р15–Р19, Р29, Р34–Р38, Р46–Р49): calendar, state snapshot, cohort simulator,
// route optimisation under a budget, recommended load, daily norm, session queue, re-planning, marginal value.
// Pure ES module: imports only the engine (num.js, memory.js, model.js); never touches the DOM, storage or network.
// User state comes in as arguments (getters of plain state objects, see snapshot()). Results are plain objects.
//
// Time units: absolute times are MINUTES since the epoch (like nowMin()); inside the simulator time is DAYS since
// today0 (00:00 of today, local time); capacities and costs are SECONDS.
import { MaxHeap, clamp } from './num.js';
import {
  retr, interval, sSuccess, sFail, nextD, S0, D0, F, C, DAY_MIN, overload, cardR, questionDq, hasGrades, WAVE_R,
} from './memory.js';
import { accuracy, passProb, learnSet, learnSetCount, LEARNSET_L, DEFAULT_PACE, TAU, B0, pct, normPace, toPred, toGetter } from './model.js';

// ------------------------------------------------------------------ constants --
export const NEW_CAP = 600;                         // Р46: new cards per day (simulator, queue, tests)
export const GRID = Object.freeze([10, 15, 20, 30, 40, 50, 60, 75, 90, 120, 150, 180, 240, 300, 360, 450]);   // 9.6
export const LS = LEARNSET_L;                       // 9.5: learnSetSize grid
export const BS = Object.freeze([0.2, 0.3, 0.4]);   // 9.5: bankShare grid
export const MAX_DAYS = 365;                        // Р30
export const MAX_MIN = 450;                         // 7,5 ч — realistic maximum (9.6)
export const EXAM_MIN_CAP = 25 * 60;                // 9.4: a day needs ≥ 25 min for a mock / control exam
export const PULL_R = 0.97;                         // Р38: consolidation pulls cards with R(T) < 0.97 forward
export const PRACTICE_DQ = 0.9;                     // Р49: re-practise bank questions with Dq(T) < 0.9
export const REV_SHARE = 0.75, ERR_SHARE = 0.25;    // 9.10: reviews ≤ 75 % (when new cards are due), errors ≤ 25 %
export const MIN_SESSION_SEC = 180;                 // 9.11: a session budget is never below 3 min
export const MEMO_MAX = 400;                        // 9.15: LRU of simulation results
export const P_TIE = 5e-4;                          // Р17: ties below 0.05 п.п.
export const YIELD_MS = 12;                         // 9.15: never block the UI longer than 12 ms in a row

const clock = () => (globalThis.performance ? globalThis.performance.now() : Date.now());

// ------------------------------------------------------------------- calendar --
const pad = (n) => String(n).padStart(2, '0');
export const keyOfDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseKey(k) { const [y, m, d] = String(k).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); }
const midnight = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d; };
const addDays = (date, n) => { const d = new Date(date.getTime()); d.setDate(d.getDate() + n); return d; };
const dayDiff = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);       // between two local midnights
export function parseTime(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
  return m ? [clamp(+m[1], 0, 23), clamp(+m[2], 0, 59)] : [9, 0];
}
// K (Р6): N ≥ 2 ? clamp(round(0.2·N), 1, 7) : 0
export const phaseK = (N) => (N >= 2 ? clamp(Math.round(0.2 * N + 1e-9), 1, 7) : 0);

// calendar({ now (ms), exam 'YYYY-MM-DD' | null, examTime 'HH:MM', off [weekday 0 = Sun … 6] }) — 9.1.
// Returns { now, nowMin, today0, todayKey, t0, dow0, todayOff, Nreal, N, examT (days from today0), examTmin (real
// exam minute), K, learnDays, lastStudy, lastStudyStart (minutes | null), study Uint8Array(N), practice Uint8Array(N),
// studyDays, status: 'none' | 'plan' | 'today' | 'past', noStudy }.
// consolidationFrom: 'YYYY-MM-DD' — the first consolidation day fixed when the plan was made (srs.js anchors it when the
// exam date is set: exam − K(N₀)). Without an anchor K would shrink every day with N (N = 30 → 6 days, a week later
// N = 23 → 5, …, N = 6 → 1) and the phase start would creep towards the exam; with it the planned «Закрепление · 6
// дней» stays where it was shown (K = days from max(today, anchor) to the exam). Ignored beyond the 365-day horizon.
export function calendar({ now, exam = null, examTime = '09:00', off = [], consolidationFrom = null } = {}) {
  const d0 = midnight(now);
  const today0 = Math.floor(d0.getTime() / 60000);
  const nowMin = now / 60000;
  const offSet = new Set((off || []).map(Number));
  const dow0 = d0.getDay();
  const [hh, mm] = parseTime(examTime);
  let Nreal = null, examAbs = null;
  if (exam && /^\d{4}-\d{2}-\d{2}$/.test(exam)) {
    const ed = parseKey(exam);
    Nreal = dayDiff(d0, ed);
    examAbs = Math.floor(new Date(ed.getFullYear(), ed.getMonth(), ed.getDate(), hh, mm).getTime() / 60000);
  }
  const N = Nreal == null ? 0 : clamp(Nreal, 0, MAX_DAYS);
  const examT = N + (hh + mm / 60) / 24;
  const study = new Uint8Array(N);
  let lastStudy = -1, studyDays = 0;
  for (let d = 0; d < N; d++) if (!offSet.has((dow0 + d) % 7)) { study[d] = 1; lastStudy = d; studyDays++; }
  let K = phaseK(N);
  if (consolidationFrom && /^\d{4}-\d{2}-\d{2}$/.test(consolidationFrom) && Nreal != null && Nreal <= MAX_DAYS) {
    K = clamp(N - Math.max(0, dayDiff(d0, parseKey(consolidationFrom))), 0, Math.min(N, 7));
  }
  // Р49: re-practice of bank questions in the consolidation phase and in the last 2 study days
  const practice = new Uint8Array(N);
  for (let d = Math.max(0, N - K); d < N; d++) practice[d] = 1;
  for (let d = N - 1, k = 0; d >= 0 && k < 2; d--) if (study[d]) { practice[d] = 1; k++; }
  let status = 'none';
  if (Nreal != null) {
    if (Nreal < 0 || (Nreal === 0 && nowMin > examAbs + 120)) status = 'past';
    else if (Nreal === 0) status = 'today';
    else status = 'plan';
  }
  return {
    now, nowMin, today0, todayKey: keyOfDate(d0), t0: (nowMin - today0) / 1440, dow0, todayOff: offSet.has(dow0),
    off: [...offSet].sort((a, b) => a - b), exam, examTime: `${pad(hh)}:${pad(mm)}`,
    Nreal, N, examT, examTmin: Nreal != null && Nreal <= MAX_DAYS ? examAbs : today0 + Math.round(examT * 1440),
    K, learnDays: N - K, lastStudy, lastStudyStart: lastStudy >= 0 ? Math.floor(addDays(d0, lastStudy).getTime() / 60000) : null,
    study, practice, studyDays, status, noStudy: N >= 1 && lastStudy < 0,
  };
}
// Date / day key of plan day d (0 = today).
export const calDate = (cal, d) => addDays(midnight(cal.now), d);
export const calDayKey = (cal, d) => keyOfDate(calDate(cal, d));
// Study days strictly between two day keys (exclusive), by the weekday rule (Р24).
export function studyDaysBetween(fromKey, toKey, off = []) {
  const offSet = new Set((off || []).map(Number));
  let n = 0;
  for (let d = addDays(parseKey(fromKey), 1); keyOfDate(d) < toKey; d = addDays(d, 1)) if (!offSet.has(d.getDay())) n++;
  return n;
}

// ---------------------------------------------------------------------- pace --
// 8.2 → simulator costs: { nw: [nS, nT], rev: [rS, rT], q } (seconds; index 0 sign, 1 other).
export function costsOf(pace) {
  const p = normPace(pace || DEFAULT_PACE);
  return { nw: [p.nS, p.nT], rev: [p.rS, p.rT], q: p.q };
}
const paceHash = (c) => `${c.nw.map((x) => x.toFixed(1))}/${c.rev.map((x) => x.toFixed(1))}/${c.q.toFixed(1)}`;

// ------------------------------------------------------------------- snapshot --
// snapshot(M, st, cal) — 9.2. st = { card: getter(id) → card state {S, D, last, due, ph} | null,
//   q: getter(id) → question state {S, D, last, due, n, wrong, lastOk} | null, reserve: predicate | Set | ids,
//   newToday }. Getters may be functions, Maps or plain objects. Built once per state revision and day.
export function snapshot(M, st = {}, cal) {
  const { NC, NQ } = M;
  const { today0, N, t0 } = cal;
  const Tmin = today0 + cal.examT * 1440;
  const gc = toGetter(st.card), gq = toGetter(st.q), inRes = toPred(st.reserve);
  const started = new Uint8Array(NC), learned = new Uint8Array(NC);
  const R0 = new Float64Array(NC), DQ0 = new Float64Array(NQ);
  const intro = [];
  const cg = new Map();
  for (let i = 0; i < NC; i++) {
    const s = gc(M.cardIds[i]);
    if (!s) continue;
    started[i] = 1;
    if (!hasGrades(s)) { intro.push(i); continue; }
    learned[i] = 1;
    R0[i] = retr((Tmin - s.last) / 1440, s.S);
    const kind = M.SIGN[i] ? 0 : 1;
    const dueDay = clamp(Math.floor((s.due - today0) / 1440), 0, N);
    const key = `${kind}|${dueDay}|${Math.round(2 * Math.log2(s.S))}`;
    let g = cg.get(key);
    if (!g) cg.set(key, (g = { kind, dueDay, n: 0, lnS: 0, D: 0, R: 0, ids: [] }));
    g.n++; g.lnS += Math.log(s.S); g.D += s.D; g.R += retr(t0 - (s.last - today0) / 1440, s.S); g.ids.push(i);
  }
  const rep = (g) => {
    const S = Math.exp(g.lnS / g.n), Rb = clamp(g.R / g.n, 1e-6, 1);
    return { S, D: g.D / g.n, last: t0 - (S / F) * (Math.pow(Rb, 1 / C) - 1) };
  };
  const cards = [];
  for (const g of cg.values()) cards.push({ n: g.n, kind: g.kind, ...rep(g), ids: g.ids, dueDay: g.dueDay, touched: false, fromSnap: true });
  intro.sort((a, b) => M.SPIRAL_POS[a] - M.SPIRAL_POS[b]);

  const reserve = new Uint8Array(NQ), qStatus = new Int8Array(NQ);
  const errDue = new Float64Array(N + 1), errIds = Array.from({ length: N + 1 }, () => []);
  const qg = new Map();
  for (let i = 0; i < NQ; i++) {
    const id = M.qIds[i];
    if (inRes(id)) reserve[i] = 1;
    const s = gq(id);
    if (!s) continue;
    DQ0[i] = questionDq(s, Tmin);
    if (s.lastOk) {
      qStatus[i] = 1;
      if (!(s.S > 0)) continue;
      const key = `${Math.floor((s.last - today0) / 1440)}|${Math.round(2 * Math.log2(s.S))}`;
      let g = qg.get(key);
      if (!g) qg.set(key, (g = { n: 0, lnS: 0, D: 0, R: 0, ids: [] }));
      g.n++; g.lnS += Math.log(s.S); g.D += s.D; g.R += retr(t0 - (s.last - today0) / 1440, s.S); g.ids.push(i);
    } else {
      qStatus[i] = 2;
      const dd = clamp(Math.floor((s.due - today0) / 1440), 0, N);
      errDue[dd]++; errIds[dd].push(i);
    }
  }
  const qs = [];
  for (const g of qg.values()) qs.push({ n: g.n, ...rep(g), ids: g.ids, touched: false, fromSnap: true });
  return {
    M, N, t0, today0, examT: cal.examT, started, learned, intro: Int16Array.from(intro), cards, qs, errDue, errIds,
    R0, DQ0, reserve, qStatus, newToday: st.newToday || 0, _lq: new Map(), _rl: new Map(),
  };
}

// New-card queue of a learn set: «знакомятся» cards first, then spiralOrder ∩ learnSet(L) without started cards.
export function learnQueue(snap, L) {
  const key = Math.round(L * 1e6);
  if (snap._lq.has(key)) return snap._lq.get(key);
  const M = snap.M, mask = learnSet(M, L), out = Array.from(snap.intro);
  for (const i of M.ORDER_SPIRAL) if (mask[i] && !snap.started[i]) out.push(i);
  const q = Int16Array.from(out);
  snap._lq.set(key, q);
  return q;
}
// Questions that become answerable (9.3): not reserve, no state, every card learned already or in the queue.
// idx = queue position of the last still unlearned card (−1: answerable from day 0). Sorted by idx.
export function readyList(snap, L) {
  const key = Math.round(L * 1e6);
  if (snap._rl.has(key)) return snap._rl.get(key);
  const M = snap.M, order = learnQueue(snap, L);
  const pos = new Int32Array(M.NC).fill(-1);
  order.forEach((ci, j) => { pos[ci] = j; });
  const list = [];
  for (let i = 0; i < M.NQ; i++) {
    if (snap.qStatus[i] || snap.reserve[i]) continue;
    let idx = -1, ok = true;
    for (let j = M.Q_OFF[i]; j < M.Q_OFF[i + 1]; j++) {
      const c = M.Q_CARDS[j];
      if (snap.learned[c]) continue;
      if (pos[c] < 0) { ok = false; break; }
      if (pos[c] > idx) idx = pos[c];
    }
    if (ok) list.push([idx, i]);
  }
  list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const res = { idx: Int32Array.from(list, (x) => x[0]), q: Int32Array.from(list, (x) => x[1]) };
  snap._rl.set(key, res);
  return res;
}

// ----------------------------------------------------------------- context --
let baseSeq = 0;
// makeBase — everything a simulation needs except the minutes. args:
//   { M, snap, cal, costs | pace, b, delta, nCal, r, spentToday (s), extraToday (min), reserveN, refill,
//     examDoneToday, newCap, key }
// key: cache key of the state (9.15: rev|day|N|off|r|pace|b|δ|κ); generated when omitted.
export function makeBase(o) {
  const costs = o.costs || costsOf(o.pace);
  const b = o.b ?? B0, delta = o.delta ?? 0, nCal = o.nCal ?? 0, r = o.r ?? 0.9;
  const cal = o.cal;
  const key = o.key ?? `auto${++baseSeq}`;
  return {
    M: o.M, snap: o.snap, cal, N: cal.N, costs, b, delta, nCal, r,
    spentToday: o.spentToday || 0, extraToday: o.extraToday || 0,
    reserveN: o.reserveN ?? 90, refill: o.refill ?? true, examDoneToday: !!o.examDoneToday, newCap: o.newCap ?? NEW_CAP,
    key: `${key}|${cal.todayKey}|${cal.N}|${cal.examT}|${cal.off.join('')}|${r}|${paceHash(costs)}|${Math.round(b * 1000)}|${Math.round(delta * 100)}|${Math.round(50 + Math.min(550, nCal / 3))}|${Math.round(o.spentToday || 0)}|${o.extraToday || 0}|${o.examDoneToday ? 1 : 0}`,
  };
}
// Exam plan (9.4, Р34): 'mock' every study day of the last min(7, N) days with ≥ 25 min; 'ctl' instead of 'mock' on
// the first study day of the consolidation phase and, if K ≥ 3, on study day N − 2 (or the nearest earlier study day
// of the phase), when the reserve allows (≥ 30 for the first, ≥ 60 or a refill for the second).
export function examPlanOf(cal, cap, { reserveN = 90, refill = true, examDoneToday = false } = {}) {
  const { N, K } = cal;
  const plan = new Array(N).fill(null);
  for (let d = Math.max(0, N - Math.min(7, N)); d < N; d++) if (cap[d] >= EXAM_MIN_CAP) plan[d] = 'mock';
  if (K >= 1) {
    let first = -1;
    for (let d = N - K; d < N; d++) if (cal.study[d]) { first = d; break; }
    if (first >= 0 && plan[first] && reserveN >= 30) plan[first] = 'ctl';
    if (K >= 3) {
      let d2 = -1;
      for (let d = N - 2; d >= N - K && d > first; d--) if (cal.study[d]) { d2 = d; break; }
      if (d2 >= 0 && plan[d2] && (reserveN >= 60 || (refill && reserveN >= 30))) plan[d2] = 'ctl';
    }
  }
  if (examDoneToday && N > 0) plan[0] = null;
  return plan;
}
// withMinutes(base, m, { cap0 }) → simulation context (9.1): cap[0] = (study ? m : 0)·60 + extra·60 − spentToday
// (or the given cap0), cap[d ≥ 1] = m·60 on study days, 0 on days off.
export function withMinutes(base, m, { cap0 = null } = {}) {
  const { cal } = base, N = cal.N;
  const cap = new Float64Array(N);
  for (let d = 0; d < N; d++) cap[d] = cal.study[d] ? m * 60 : 0;
  if (N > 0) cap[0] = cap0 != null ? Math.max(0, cap0) : Math.max(0, (cal.study[0] ? m * 60 : 0) + base.extraToday * 60 - base.spentToday);
  const nextStudy = new Int32Array(N);
  for (let d = N - 1, nx = N; d >= 0; d--) { nextStudy[d] = nx; if (cap[d] > 0) nx = d; }
  const examPlan = examPlanOf(cal, cap, base);
  return {
    ...base, m, cap, nextStudy, examPlan, K: cal.K, examT: cal.examT, lastStudy: cal.lastStudy, practice: cal.practice,
    key: `${base.key}|m${m}|c${Math.round(cap[0] || 0)}|${examPlan.map((x) => (x ? x[0] : '-')).join('')}`,
  };
}

// ------------------------------------------------------------------ simulator --
const cloneK = (k) => ({ ...k });
// simulate(ctx, { L, bs }) — 9.3 with Р18 (review mix), Р38 (pull forward), Р40 (new cohorts), Р46 (600/day),
// Р48 (overload), Р49 (re-practice of bank questions with Dq(T) < 0.9 — every study day, as step 7 of 9.3).
// Returns { p, lo, hi, errors, A, byCh, Ach, errCh, days[], learnedNew, learnSetN, L, bs, m, minutes, slack }.
// days[d] = { d, sec, fresh, rev, q, err, early, exam, examQ }.
export function simulate(ctx, { L, bs }) {
  const { snap, N, cap, K, r, costs: c, examT, lastStudy, nextStudy } = ctx;
  const M = snap.M;
  const newCap = ctx.newCap ?? NEW_CAP;
  const order = learnQueue(snap, L);
  const ready = readyList(snap, L);
  const coh = snap.cards.map(cloneK), qc = snap.qs.map(cloneK);
  // question cohorts by R(T), lowest first (MaxHeap with key −R(T)); k.RT is cached and refreshed after each answer
  const qh = new MaxHeap();
  const addQ = (k) => { k.RT = retr(examT - k.last, k.S); qh.push(k, -k.RT); };
  for (const k of qc) addQ(k);
  const due = Array.from({ length: N + 1 }, () => []);
  for (const k of coh) due[k.dueDay].push(k);
  const err = Float64Array.from(snap.errDue);
  const errIds = snap.errIds.map((a) => a.slice());
  const heap = new MaxHeap();
  const days = [];
  const S03 = S0(3), D03 = D0(3);
  const Snew = Math.exp(0.9 * Math.log(S0(3)) + 0.1 * Math.log(S0(1))), Dnew = 0.9 * D0(3) + 0.1 * D0(1);   // Р40
  const b = ctx.b;
  const cS = c.nw[0] + 0.1 * c.rev[0], cT = c.nw[1] + 0.1 * c.rev[1];
  let qi = 0, learned = 0, d = 0, day = null, dayNew = 0;

  const sched = (k, t) => {
    let dd = t + Math.min(interval(k.S, r), 365);
    if (lastStudy >= 0 && t < lastStudy && dd > lastStudy && retr(examT - t, k.S) < WAVE_R) dd = lastStudy;   // final wave
    k.dueDay = Math.min(N, Math.max(Math.floor(dd), Math.floor(t) + 1));
    due[k.dueDay].push(k);
  };
  const reviewMix = (k, t) => {                       // Р18: geometric mix of success and failure
    const R = retr(t - k.last, k.S);
    const Ss = sSuccess(k.S, k.D, R, 3), Sf = sFail(k.S, k.D, R);
    k.S = clamp(Math.exp(R * Math.log(Ss) + (1 - R) * Math.log(Sf)), 0.01, 36500);
    k.D = R * nextD(k.D, 3) + (1 - R) * nextD(k.D, 1);
    k.last = t; k.touched = true;
  };
  const take = (k, n) => {                            // split n members off a cohort (the rest stays in k)
    if (n >= k.n) return k;
    const part = { ...k, n, ids: k.ids.slice(0, n) };
    k.n -= n; k.ids = k.ids.slice(n);
    return part;
  };
  const fillHeap = () => {
    while (qi < ready.idx.length && ready.idx[qi] < learned) { const q = ready.q[qi++]; heap.push(q, M.W_Q[q]); }
  };
  const learn = (budget, t) => {
    const room = newCap - (d === 0 ? snap.newToday : 0) - dayNew;
    if (room <= 0 || budget <= 0) return 0;
    let spent = 0;
    const idsS = [], idsT = [];
    while (learned < order.length && idsS.length + idsT.length < room) {
      const i = order[learned], sign = M.SIGN[i], cost = sign ? cS : cT;
      if (spent + cost > budget) break;
      spent += cost; learned++;
      (sign ? idsS : idsT).push(i);
    }
    const n = idsS.length + idsT.length;
    if (!n) return 0;
    const f = overload((d === 0 ? snap.newToday : 0) + dayNew + (n - 1) / 2);   // Р48 by the cohort's mean newToday
    for (const [ids, kind] of [[idsS, 0], [idsT, 1]]) {
      if (!ids.length) continue;
      const k = { n: ids.length, kind, S: Snew * f, D: Dnew, last: t, ids, dueDay: 0, touched: true, fromSnap: false };
      coh.push(k); sched(k, t);
    }
    dayNew += n; day.fresh += n;
    return spent;
  };
  const answerNew = (budget, t, maxN = Infinity, free = false) => {
    let spent = 0, n = 0, expErr = 0;
    const ids = [];
    while (heap.size && n < maxN && (free || spent + c.q <= budget)) {
      const q = heap.pop();
      ids.push(q); n++;
      if (!free) spent += c.q;
      expErr += 1 - (b + (1 - b) * TAU * Math.pow(0.9, M.Q_OFF[q + 1] - M.Q_OFF[q]));
    }
    if (!n) return 0;
    const k = { n, S: S03, D: D03, last: t, ids, touched: true, fromSnap: false };
    qc.push(k); addQ(k);
    day.q += n;
    err[nextStudy[d]] += expErr;                      // expected mistakes: time on the next study day (Р18)
    return spent;
  };
  const pullForward = (budget, t) => {                // Р38: cards with R(T) < 0.97, not reviewed for ≥ 1 day
    const cand = [];
    for (const k of coh) if (k.n > 0 && t - k.last >= 1) { const RT = retr(examT - k.last, k.S); if (RT < PULL_R) cand.push([RT, k]); }
    cand.sort((a, b2) => a[0] - b2[0]);
    let spent = 0;
    for (const [, k] of cand) {
      const per = c.rev[k.kind] * (2 - retr(t - k.last, k.S));
      const fit = Math.min(k.n, Math.floor((budget - spent) / per));
      if (fit <= 0) continue;
      const part = take(k, fit);
      if (part !== k) coh.push(part);
      spent += fit * per; day.early += fit;
      reviewMix(part, t); sched(part, t);
    }
    return spent;
  };
  const reanswer = (budget, t, maxN = Infinity, free = false) => {   // Р49: bank questions with Dq(T) < 0.9
    let spent = 0, n = 0;
    const back = [];
    while (qh.size && n < maxN) {
      if (-qh.peekKey() >= PRACTICE_DQ) break;          // the rest is already good enough at the exam
      const k = qh.pop();
      if (!(k.n > 0)) continue;
      if (t - k.last < 1) { back.push(k); continue; }    // answered less than a day ago
      const per = free ? 0 : c.q * (2 - retr(t - k.last, k.S));
      let fit = Math.min(k.n, maxN - n);
      if (!free) fit = Math.min(fit, Math.floor((budget - spent) / per));
      if (fit <= 0) { back.push(k); break; }           // not even one question fits any more
      const part = take(k, fit);
      if (part !== k) { qc.push(part); back.push(k); }
      reviewMix(part, t);
      back.push(part);
      spent += fit * per; n += fit;
    }
    for (const k of back) addQ(k);
    day.q += n;
    return spent;
  };

  for (d = 0; d < N; d++) {
    const Cd = cap[d], t = d === 0 ? snap.t0 : d + 0.5;
    day = { d, sec: 0, fresh: 0, rev: 0, q: 0, err: 0, early: 0, exam: null, examQ: 0 };
    if (!(Cd > 0)) {                                   // day off: everything moves to the next day
      for (const k of due[d]) if (k.dueDay === d && k.n > 0) { k.dueDay = d + 1; due[d + 1].push(k); }
      err[d + 1] += err[d];
      for (const q of errIds[d]) errIds[d + 1].push(q);
      days.push(day); continue;
    }
    let used = 0;
    dayNew = 0;
    // 1. reviews due: lowest R first; a cohort that does not fit is split, the rest is overdue tomorrow
    const list = [];
    for (const k of due[d]) if (k.dueDay === d && k.n > 0) list.push([retr(t - k.last, k.S), k]);
    list.sort((a, b2) => a[0] - b2[0]);
    for (const [Rk, k] of list) {
      const per = c.rev[k.kind] * (2 - Rk);
      const fit = Math.min(k.n, Math.floor((Cd - used) / per));
      if (fit > 0) {
        const part = take(k, fit);
        if (part !== k) coh.push(part);
        used += fit * per; day.rev += fit;
        reviewMix(part, t); sched(part, t);
        if (part === k) continue;
      }
      k.dueDay = d + 1; due[d + 1].push(k);
    }
    // 2. bank errors due (fix = question + review of the linked card)
    if (err[d] > 0) {
      const ce = c.q + 1.5 * c.rev[1];
      const x = Math.max(0, Math.min(err[d], Math.floor((Cd - used) / ce)));
      used += x * ce; day.err = x; err[d + 1] += err[d] - x;
      const nFix = Math.min(errIds[d].length, Math.floor(x));
      if (nFix) { const k = { n: nFix, S: S03, D: D03, last: t, ids: errIds[d].slice(0, nFix), touched: true, fromSnap: false }; qc.push(k); addQ(k); }
      for (let j = nFix; j < errIds[d].length; j++) errIds[d + 1].push(errIds[d][j]);
    }
    fillHeap();
    // 3. exam of the day (9.4): 30 questions + review of the mistakes
    const ex = ctx.examPlan[d], ec = 30 * c.q * 1.1;
    if (ex && Cd - used >= ec) {
      used += ec; day.exam = ex;
      const q0 = day.q;
      answerNew(0, t, 30, true);
      reanswer(0, t, 30 - (day.q - q0), true);
      day.examQ = day.q - q0; day.q = q0;
    }
    const learning = d < N - K;
    // 4. new cards: share (1 − bs) of what is left
    if (learning) used += learn((Cd - used) * (1 - bs), t);
    // 5. bank questions that became answerable, by w_q
    fillHeap();
    used += answerNew(Cd - used, t);
    // 6. consolidation: early reviews of cards with R(T) < 0.97 (lowest R(T) first)
    if (!learning) used += pullForward(Cd - used, t);
    // 7. re-practice of solved questions with Dq(T) < 0.9 (Р49 threshold; every study day, 9.3 step 7)
    used += reanswer(Cd - used, t);
    // 8. top-up of new cards if ≥ 60 s are left
    if (learning && Cd - used >= 60) used += learn(Cd - used, t);
    day.sec = used;
    days.push(day);
  }
  return evaluate(ctx, snap, coh, qc, learned, days, { L, bs });
}

function evaluate(ctx, snap, coh, qc, learnedN, days, plan) {
  const M = snap.M, T = ctx.examT;
  const R = Float64Array.from(snap.R0), DQ = Float64Array.from(snap.DQ0);
  for (const k of coh) if (k.touched || !k.fromSnap) { const v = retr(T - k.last, k.S); for (const id of k.ids) R[id] = v; }
  for (const k of qc) if (k.touched) { const v = retr(T - k.last, k.S); for (const id of k.ids) DQ[id] = v; }
  const acc = accuracy(M, R, DQ, { b: ctx.b, delta: ctx.delta });
  const pp = passProb(acc.A, ctx.nCal);
  let slack = true, sec = 0;
  for (let d = 0; d < days.length; d++) {
    sec += days[d].sec;
    if (ctx.cap[d] > 0 && days[d].sec >= ctx.cap[d] - 60) slack = false;
  }
  return {
    p: pp.p, lo: pp.lo, hi: pp.hi, errors: pp.errors, kappa: pp.kappa, A: acc.A, byCh: acc.byCh, Ach: acc.Ach, errCh: acc.errCh,
    days, learnedNew: learnedN, learnSetN: learnSetCount(M, plan.L), L: plan.L, bs: plan.bs, m: ctx.m, minutes: sec / 60, slack,
  };
}

// --------------------------------------------------------------- memoisation --
const MEMO = new Map();
function memo(key, f) {
  if (MEMO.has(key)) { const v = MEMO.get(key); MEMO.delete(key); MEMO.set(key, v); return v; }
  const v = f();
  MEMO.set(key, v);
  if (MEMO.size > MEMO_MAX) MEMO.delete(MEMO.keys().next().value);
  return v;
}
export const clearMemo = () => MEMO.clear();
export const memoSize = () => MEMO.size;

// ---------------------------------------------------------------- optimise --
// Р17 comparison: higher p; within 0.05 п.п. fewer minutes (by > 1), then larger L.
const better = (r, best) => !best || r.p > best.p + P_TIE
  || (Math.abs(r.p - best.p) <= P_TIE && (r.minutes < best.minutes - 1 || (Math.abs(r.minutes - best.minutes) <= 1 && r.L > best.L)));
function* optimiseSteps(base, m, opts) {
  const ctx = opts && opts.ctx ? opts.ctx : withMinutes(base, m, opts || {});
  let best = null;
  for (const L of LS) for (const bs of BS) {
    const r = memo(`${ctx.key}|${L}|${bs}`, () => simulate(ctx, { L, bs }));
    if (better(r, best)) best = r;
    yield;
  }
  return best;
}
// optimise(base, m, { cap0 }) — 9.5: best of the 7 × 3 grid (L × bs) for m minutes a day.
export function optimise(base, m, opts) {
  const it = optimiseSteps(base, m, opts);
  for (;;) { const s = it.next(); if (s.done) return s.value; }
}
// Monotone envelope for a single budget (Р15): with more time the plan of fewer minutes can always be followed, so the
// plan for m is the better of optimise(m) and optimise(g) for the best smaller grid point g — taken from the day's
// recommendation curve (opts.points, its raw values) or, without it, the next smaller grid point.
// Returns the chosen plan; when a smaller plan wins it carries envFrom = g and mAsked = m.
export function planAt(base, m, { points = null, cap0 = null } = {}) {
  const res = optimise(base, m, cap0 != null ? { cap0 } : undefined);
  if (cap0 != null) return res;
  let g = null;
  if (points && points.length) {
    let best = -Infinity;
    for (const pt of points) { const v = pt.raw ?? pt.p; if (pt.m < m && v > best + P_TIE) { best = v; g = pt.m; } }
  } else g = GRID.filter((x) => x < m).at(-1) ?? null;
  if (g == null) return res;
  const alt = optimise(base, g);
  return alt.p > res.p + P_TIE ? { ...alt, envFrom: g, mAsked: m } : res;
}

// ---------------------------------------------------------------- recommend --
export const yieldToUI = () => new Promise((res) => {
  const ric = globalThis.requestIdleCallback;
  if (typeof ric === 'function') ric(() => res(), { timeout: 50 }); else setTimeout(res, 0);
});
const aborted = (signal) => !!(signal && (signal.aborted || signal.cancelled));
function finishRecommend(base, grid, raw) {
  const env = [];
  for (const r of raw) env.push(!env.length || r.p > env.at(-1).p ? r : env.at(-1));            // Р15
  const Pmax = env.at(-1).p, thr = Pmax - 0.01;
  let rec = grid[0], idx = 0;
  for (let i = 0; i < grid.length; i++) if (env[i].p >= thr) {
    idx = i;
    if (i > 0) {
      const p0 = env[i - 1].p, p1 = env[i].p, m0 = grid[i - 1], m1 = grid[i];
      rec = Math.ceil((p1 > p0 ? m0 + (m1 - m0) * (thr - p0) / (p1 - p0) : m1) / 5 - 1e-9) * 5;       // Р16
    } else rec = grid[0];
    break;
  }
  let recPlan = optimise(base, rec);
  const lower = env[Math.max(0, grid.findLastIndex((g) => g <= rec))];
  if (lower && lower.p > recPlan.p + P_TIE) recPlan = { ...lower, envFrom: lower.m, mAsked: rec };
  return {
    points: grid.map((m, i) => ({ m, p: env[i].p, lo: env[i].lo, hi: env[i].hi, raw: raw[i].p, L: env[i].L })),
    Pmax, rec, recIdx: idx, recPlan, short: Pmax < 0.5, env,
  };
}
// recommend(base, { signal, grid }) — 9.6, async: works in slices of ≤ 12 ms (yieldToUI between them).
// Returns { points: [{m, p, lo, hi, raw, L}], Pmax, rec (minutes, multiple of 5), recPlan, short, env } or null if
// the signal was aborted ({aborted: true} / AbortSignal / {cancelled: true}).
export async function recommend(base, { signal = null, grid = GRID } = {}) {
  const raw = [];
  let t0 = clock();
  for (const m of grid) {
    const prev = raw.at(-1);
    if (prev && prev.slack) { raw.push(prev); continue; }   // more minutes would change nothing
    const it = optimiseSteps(base, m);
    for (;;) {
      const s = it.next();
      if (s.done) { raw.push(s.value); break; }
      if (clock() - t0 >= YIELD_MS) { await yieldToUI(); t0 = clock(); if (aborted(signal)) return null; }
    }
  }
  if (aborted(signal)) return null;
  return finishRecommend(base, grid, raw);
}
// Synchronous twin of recommend() (tests, workers).
export function recommendSync(base, { grid = GRID } = {}) {
  const raw = [];
  for (const m of grid) { const prev = raw.at(-1); raw.push(prev && prev.slack ? prev : optimise(base, m)); }
  return finishRecommend(base, grid, raw);
}

// ---------------------------------------------------------------- daily norm --
// 9.9: the fixed norm of today from day 0 of a plan. spentToday — clean seconds already done today.
export function normFromPlan(plan, { spentToday = 0, dayKey, nowMin = 0, m }) {
  const d0 = plan && plan.days && plan.days[0];
  return {
    day: dayKey, normSec: Math.round(spentToday + (d0 ? d0.sec : 0)),
    fresh: d0 ? d0.fresh : 0, rev: d0 ? d0.rev : 0, err: d0 ? Math.round(d0.err) : 0, q: d0 ? d0.q : 0, early: d0 ? d0.early : 0,
    exam: d0 ? d0.exam : null, L: plan ? plan.L : 1, bs: plan ? plan.bs : 0.3, m: m ?? (plan ? plan.m : 0),
    fc: plan ? plan.p : 0, lo: plan ? plan.lo : 0, hi: plan ? plan.hi : 0, at: Math.round(nowMin),
    done: { fresh: 0, rev: 0, err: 0, q: 0, early: 0, exam: 0 },
  };
}
// Quotas left today: norm quotas minus what was done since the norm was fixed.
export function remainingQuotas(today) {
  if (!today) return { fresh: 0, q: 0, early: 0, rev: Infinity, err: Infinity };
  const dn = today.done || {};
  return {
    fresh: Math.max(0, (today.fresh || 0) - (dn.fresh || 0)), q: Math.max(0, (today.q || 0) - (dn.q || 0)),
    early: Math.max(0, (today.early || 0) - (dn.early || 0)), rev: Math.max(0, (today.rev || 0) - (dn.rev || 0)),
    err: Math.max(0, (today.err || 0) - (dn.err || 0)),
  };
}
// «Норма выполнена» (9.9): spent ≥ norm, or spent ≥ half of it and the norm queue is empty.
export const normDone = (today, spentToday, queueEmpty = false) => !!today
  && (spentToday >= today.normSec || (spentToday >= 0.5 * today.normSec && queueEmpty));

// ------------------------------------------------------------- session queue --
// interleave (v1): new cards in batches of 6 with their introduction, the card question 2–4 items later, reviews in
// between; bank errors every 8th item; consolidation questions at the end. Items: {t:'card', id, intro?} | {t:'q', id}.
export function interleave(due, fresh, errors = [], bank = [], intro = true) {
  const items = [], reviews = due.slice(), pending = [];
  let i = 0;
  const pushReview = () => { if (reviews.length) items.push({ t: 'card', id: reviews.shift() }); };
  while (i < fresh.length) {
    const batch = fresh.slice(i, i + 6);
    i += 6;
    for (const id of batch) {
      if (intro) items.push({ t: 'card', id, intro: true });
      pending.push(id);
      if (intro && pending.length >= 3) items.push({ t: 'card', id: pending.shift() });
      else if (!intro) items.push({ t: 'card', id: pending.shift() });
      pushReview();
    }
    while (pending.length) { pushReview(); items.push({ t: 'card', id: pending.shift() }); }
  }
  while (reviews.length) pushReview();
  const out = [], errs = errors.slice();
  items.forEach((it, k) => { out.push(it); if (errs.length && k % 8 === 7) out.push({ t: 'q', id: errs.shift() }); });
  for (const e of errs) out.push({ t: 'q', id: e });
  for (const b of bank) out.push({ t: 'q', id: b });
  return out;
}
// Р35: a card is due for the norm if due ≤ now, or its interval is ≥ 1 day and due ≤ the end of today.
export const isDueForNorm = (s, now, endOfDay) => !!s && hasGrades(s) && (s.due <= now || (s.due - s.last >= DAY_MIN && s.due <= endOfDay));

// buildNormQueue({ budget, now, today, st, extra, left, chapter, warmup }) — 9.10.
//   budget: seconds; now: minute; today: S.plan.today (quotas + done); left: explicit quotas {fresh, q, early}
//   (else remainingQuotas(today)); extra: «Ещё 10 минут» — caller passes left from extraQuotas.
//   st = { M, card(id) → state | null, q(id) → state | null, costs, newToday, reserve (pred | Set), L, examTmin,
//          endOfDay (minute), practice (informational: Р49 day), intro (bool), newCap }
//   chapter: chapter id → «Тренировать главу» (Р41); warmup: exam-day warm-up (weakest Ядро cards, nothing new).
// Returns { rev, err, fresh, bank, early, sec, items, left }.
export function buildNormQueue({ budget, now, today = null, st, extra = false, left = null, chapter = null, warmup = false }) {
  const M = st.M, c = st.costs || costsOf();
  const gc = toGetter(st.card), gq = toGetter(st.q), inRes = toPred(st.reserve);
  const out = { rev: [], err: [], fresh: [], bank: [], early: [], sec: 0 };
  const lf = left || remainingQuotas(today);
  const L = st.L ?? (today && today.L) ?? 1;
  const Tmin = st.examTmin ?? now;
  const endOfDay = st.endOfDay ?? now;
  const newCap = st.newCap ?? NEW_CAP;
  const chK = chapter != null ? M.chIdx.get(chapter) : null;
  const inCh = (ci) => chK == null || M.C_CH[ci] === chK;
  const qInCh = (qi) => chK == null || M.Q_CH[qi] === chK;
  const kindOf = (ci) => (M.SIGN[ci] ? 0 : 1);
  const states = new Array(M.NC);
  for (let i = 0; i < M.NC; i++) states[i] = gc(M.cardIds[i]) || null;
  const Rnow = (i) => cardR(states[i], now);
  const RT = (i) => cardR(states[i], Tmin);
  const fits = (s, capSec = budget) => out.sec + s <= capSec;

  if (warmup) {                                        // 9.16 exam day: weakest learned cards of Ядро, no new cards
    const pool = [];
    for (let i = 0; i < M.NC; i++) if (M.TIER[i] === 0 && hasGrades(states[i])) pool.push([Rnow(i), i]);
    pool.sort((a, b) => a[0] - b[0] || M.Y[b[1]] - M.Y[a[1]]);
    for (const [R, i] of pool) { const s = c.rev[kindOf(i)] * (2 - R); if (!fits(s)) break; out.rev.push(M.cardIds[i]); out.sec += s; }
    return { ...out, items: interleave(out.rev, [], [], [], false), left: lf };
  }

  // 1. reviews due (Р35), lowest R first, ties by larger y; ≤ 75 % of the budget while new cards are due
  const freshLeft = chK != null ? Infinity : lf.fresh;
  const revCap = chK != null ? 0.5 * budget : (freshLeft > 0 && budget >= 600 ? REV_SHARE * budget : budget);
  const dueList = [];
  for (let i = 0; i < M.NC; i++) if (inCh(i) && isDueForNorm(states[i], now, endOfDay)) dueList.push([Rnow(i), i]);
  dueList.sort((a, b) => a[0] - b[0] || M.Y[b[1]] - M.Y[a[1]]);
  const inRev = new Uint8Array(M.NC);
  for (const [R, i] of dueList) {
    const s = c.rev[kindOf(i)] * (2 - R);
    if (!fits(s, revCap)) break;
    out.rev.push(M.cardIds[i]); out.sec += s; inRev[i] = 1;
  }
  // 1b. «Тренировать главу»: weak learned cards of the chapter (lowest R(T)), up to 25 % of the budget
  if (chK != null) {
    const weak = [];
    for (let i = 0; i < M.NC; i++) if (inCh(i) && !inRev[i] && hasGrades(states[i]) && now - states[i].last >= 10) {
      const r = RT(i); if (r < PULL_R) weak.push([r, i]);
    }
    weak.sort((a, b) => a[0] - b[0]);
    const cap1 = out.sec + 0.25 * budget;
    for (const [, i] of weak) {
      const s = c.rev[kindOf(i)] * (2 - Rnow(i));
      if (!fits(s, cap1)) break;
      out.early.push(M.cardIds[i]); out.sec += s; inRev[i] = 1;
    }
  }
  // 2. bank errors due (lastOk = 0, due ≤ now) by w_q; together ≤ 25 % of the budget
  const errList = [];
  for (let i = 0; i < M.NQ; i++) {
    if (!qInCh(i)) continue;
    const id = M.qIds[i], s = gq(id);
    if (s && !s.lastOk && s.due <= now && !inRes(id)) errList.push(i);
  }
  errList.sort((a, b) => M.W_Q[b] - M.W_Q[a] || a - b);
  let errSec = 0;
  const ce = c.q + 1.5 * c.rev[1];
  for (const i of errList) {
    if (errSec + ce > ERR_SHARE * budget || !fits(ce)) break;
    out.err.push(M.qIds[i]); out.sec += ce; errSec += ce;
  }
  // 3. new cards: «знакомятся» first, then the spiral inside learnSet(L); ≤ quota and ≤ 600 − new today
  const freshCap = Math.min(freshLeft, newCap - (st.newToday || 0));
  const inFresh = new Uint8Array(M.NC);
  if (freshCap > 0) {
    const mask = learnSet(M, L);
    const intro = [];
    for (let i = 0; i < M.NC; i++) if (states[i] && !hasGrades(states[i]) && inCh(i)) intro.push(i);
    intro.sort((a, b) => M.SPIRAL_POS[a] - M.SPIRAL_POS[b]);
    const take = (i) => {
      const s = c.nw[kindOf(i)];
      if (!fits(s)) return false;
      out.fresh.push(M.cardIds[i]); out.sec += s; inFresh[i] = 1;
      return true;
    };
    let stop = false;
    for (const i of intro) { if (out.fresh.length >= freshCap || !take(i)) { stop = true; break; } }
    if (!stop) for (const i of M.ORDER_SPIRAL) {
      if (out.fresh.length >= freshCap) break;
      if (!mask[i] || states[i] || !inCh(i)) continue;
      if (!take(i)) break;
    }
  }
  // 4. bank questions (left.q): a) unanswered, not reserve, all cards learned (or learned in this session) — by w_q;
  //    b) solved, answered ≥ 1 day ago, with Dq(T) < 0.9 (Р49) — by w_q·(1 − Dq(T)) (frequent in DGT first)
  const qCap = chK != null ? Infinity : lf.q;
  if (qCap > 0) {
    const a = [], bb = [];
    for (let i = 0; i < M.NQ; i++) {
      if (!qInCh(i)) continue;
      const id = M.qIds[i];
      if (inRes(id)) continue;
      const s = gq(id);
      if (!s) {
        let ok = true;
        for (let j = M.Q_OFF[i]; j < M.Q_OFF[i + 1]; j++) { const ci = M.Q_CARDS[j]; if (!hasGrades(states[ci]) && !inFresh[ci]) { ok = false; break; } }
        if (ok) a.push(i);
      } else if (s.lastOk) {
        const dq = questionDq(s, Tmin);
        if (dq < PRACTICE_DQ && now - s.last >= DAY_MIN) bb.push([M.W_Q[i] * (1 - dq), i]);
      }
    }
    a.sort((x, y) => M.W_Q[y] - M.W_Q[x] || x - y);
    bb.sort((x, y) => y[0] - x[0] || M.FD_Q[y[1]] - M.FD_Q[x[1]] || x[1] - y[1]);
    for (const i of a.concat(bb.map((x) => x[1]))) {
      if (out.bank.length >= qCap || !fits(c.q)) break;
      out.bank.push(M.qIds[i]); out.sec += c.q;
    }
  }
  // 5. consolidation phase (left.early > 0): early reviews of learned cards with R(T) < 0.97, not reviewed in the last
  //    24 h and not already in the queue, lowest R(T) first (Р38)
  if (chK == null && lf.early > 0) {
    const pool = [];
    for (let i = 0; i < M.NC; i++) {
      const s = states[i];
      if (inRev[i] || !hasGrades(s) || now - s.last < DAY_MIN) continue;
      const r = RT(i);
      if (r < PULL_R) pool.push([r, i]);
    }
    pool.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, i] of pool) {
      if (out.early.length >= lf.early) break;
      const s = c.rev[kindOf(i)] * (2 - Rnow(i));
      if (!fits(s)) break;
      out.early.push(M.cardIds[i]); out.sec += s;
    }
  }
  return { ...out, items: interleave(out.rev.concat(out.early), out.fresh, out.err, out.bank, st.intro !== false), left: lf, extra };
}

// ------------------------------------------------------------- re-planning --
// catchUp(base, m, target) — 9.12: the smallest c ∈ {m…450, step 5} minutes for today (cap[0] = c·60 − spentToday,
// other days as planned) with optimise(...).p ≥ target − 0.001; null if even 450 is not enough.
export function catchUp(base, m, target) {
  const ok = (cm) => optimise(base, m, { cap0: cm * 60 - base.spentToday }).p >= target - 0.001;
  let lo = Math.ceil(Math.max(m, 5) / 5) * 5, hi = MAX_MIN;
  if (lo > hi) return null;
  if (!ok(hi)) return null;
  if (ok(lo)) return lo;
  while (hi - lo > 5) { const mid = Math.round((lo + hi) / 10) * 5; if (ok(mid)) hi = mid; else lo = mid; }
  return hi;
}
// catchUpDaily(base, target) — the smallest m of the grid (every remaining day) with p ≥ target − 0.001, else null.
export function catchUpDaily(base, target) {
  const ok = (m) => optimise(base, m).p >= target - 0.001;
  if (!ok(GRID.at(-1))) return null;
  let lo = 0, hi = GRID.length - 1;
  if (ok(GRID[0])) return GRID[0];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(GRID[mid])) hi = mid; else lo = mid; }
  return GRID[hi];
}
// Tier that most of the dropped cards belong to: learn sets are prefixes of ORDER_PI, so the dropped cards are the
// positions [nowN, beforeN) of that order.
export function cutTier(M, beforeN, nowN) {
  const cnt = [0, 0, 0, 0];
  for (let j = Math.max(0, nowN); j < Math.min(M.NC, beforeN); j++) cnt[M.TIER[M.ORDER_PI[j]]]++;
  let best = 0;
  for (let t = 1; t < 4; t++) if (cnt[t] > cnt[best]) best = t;
  return cnt[best] ? best : null;
}
// replanMessage — 9.12, structured (texts: 12.5, composed by srs.js). Called once a day on the first «Сегодня».
//   hist: S.hist; today: day key; off; fc: today's fresh plan {p, learnSetN}; minMode 'rec' | 'fixed'; m: minutes;
//   catchUp(target) → minutes | null; catchUpDaily(target) → minutes | null; cutTierOf(beforeN, nowN) → tier | null.
// Returns null (silence) or { kind: 'gain' | 'catchUp' | 'cut' | 'cantInDay', day, before, now, what, c, daily, cut, tier }.
//   what: { skip: day } «Вчера занятий не было» | { short: day, miss: sec } «Вчера не хватило …» | { days: n } «Пропущено n дней».
export function replanMessage({ hist, today, off = [], fc, minMode = 'rec', catchUp: cu, catchUpDaily: cud, cutTierOf }) {
  const keys = Object.keys(hist || {}).filter((k) => k < today).sort();
  const y = keys.at(-1);
  if (!y || !fc) return null;
  const h = hist[y];
  const before = (h[1] || 0) / 1000, now = fc.p;
  const missed = studyDaysBetween(y, today, off);
  const spent = h[4] || 0, norm = h[5] || 0;
  const miss = Math.max(0, norm - spent);
  if (now >= before - 0.005 || pct(now) >= pct(before)) {
    return spent > norm && pct(now) > pct(before) ? { kind: 'gain', day: y, before, now } : null;
  }
  // Day y owed nothing (a planned day off, Р24, or nothing to do: norm 0) or its norm counted as done (spent ≥ norm, or
  // hist[y][8] — 9.9 also accepts ≥ 50 % with an empty queue): it is not a miss. Without missed study days after it the
  // drop is not the learner's (a lower recommendation of the new day, a re-order by pace) — no «не хватило 1 мин».
  const yOwed = norm > 0 && !(spent >= norm || h[8] === 1);
  if (missed === 0 && !yOwed) return null;
  const ySkipped = yOwed && spent === 0;
  const c = cu ? cu(before) : null;
  const cut = (h[6] || 0) - (fc.learnSetN || 0);
  const what = missed > 0 ? { days: missed + (ySkipped ? 1 : 0) } : ySkipped ? { skip: y } : { short: y, miss };
  if (c == null) return { kind: 'cantInDay', day: y, before, now, what, daily: cud ? cud(before) : null, cut };
  if (minMode === 'rec' && c <= MAX_MIN) return { kind: 'catchUp', day: y, before, now, what, c, cut };
  return { kind: 'cut', day: y, before, now, what, c, cut, tier: cut > 0 && cutTierOf ? cutTierOf(h[6], fc.learnSetN) : null };
}

// ------------------------------------------------------------ marginal value --
// 9.13: Δ = p(today +10 min) − p(today 0 more), other days as planned (m). Returns the difference (fraction).
export function marginal(base, m, extraSec = 600) {
  return optimise(base, m, { cap0: extraSec }).p - optimise(base, m, { cap0: 0 }).p;
}
// «+0,4 п.п.»: one decimal, rounded down; null when Δ < 0.05 п.п. (nothing useful left).
export function deltaPP(delta) {
  const pp = Math.floor(delta * 1000 + 1e-9) / 10;
  return pp < 0.05 || delta < 5e-4 ? null : pp;
}
// 9.14 (Р19): contribution of a session = plan(after) − plan(as if the session had not happened).
//   baseAfter: base on the snapshot after the session; baseBefore: base on the snapshot taken at its start (with
//   spentToday of the start); capRemainingNow: seconds still planned today after the session (m₀·60 − spentToday).
export function sessionGain({ baseAfter, baseBefore, m, capRemainingNow }) {
  const after = optimise(baseAfter, m);
  const skip = optimise(baseBefore, m, { cap0: Math.max(0, capRemainingNow) });
  return { after: after.p, skip: skip.p, gain: Math.max(0, after.p - skip.p), plan: after };
}

// ------------------------------------------------------------------ helpers --
// Phases for the UI (11.4): learning days, consolidation days and the first consolidation day index.
export const phases = (cal) => ({ N: cal.N, K: cal.K, learnDays: Math.max(0, cal.N - cal.K), consolidationFrom: cal.N - cal.K });
// Expected exam duration in minutes for a planned exam (11.3.2): ceil(30·q·1.1 / 60 / 5)·5.
export const examMinutes = (costs) => Math.ceil((30 * (costs || costsOf()).q * 1.1) / 60 / 5 - 1e-9) * 5;
