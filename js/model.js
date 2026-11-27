// Exam model (V2 §4, 6, 7, 8 / V3 §5, 7, 8, 9). Shared engine, byte-identical in v2 and v3.
// Pure: imports only num.js and memory.js; no DOM or other browser APIs. Data and user state come in as arguments;
// the model object M built by buildModel() holds only data-derived structures (no user state).
// Per-version options: PROFILES (memory.js), re-exported here. Defaults = PROFILES.v2.
import {
  clamp, sigmoid, logit, betaQuantile, binomCdf, betaBinomCdf, rng, hashStr, shuffle, median,
  largestRemainder, systematicCounts, weightedSample,
} from './num.js';
import { PROFILES, cardR, questionDq, retr, DAY_MIN } from './memory.js';

export { PROFILES };
const P2 = PROFILES.v2, P3 = PROFILES.v3;
const withOpts = (opts, base = P2) => (opts && opts !== base ? { ...base, ...opts } : base);

// ------------------------------------------------------------------ constants --
export const U = 0.15;          // share of «unfamiliar» exam questions
export const TAU = 0.92;        // facts known → right answer
export const RHO = 0.85;        // memorised answer transfers to the real exam question
export const TAU_U = 0.7;       // facts → unfamiliar question
export const B0 = 0.45;         // «здравый смысл» prior
export const REFORM_W = 0.05;   // fixed weight of the 2026 reform chapter
export const REFORM = 'reform', SIGNS_CH = 'traffic-signals', BOOK_ONLY = 'spain-road-signs';
export const EXAM_N = 30, PASS_MAX_ERR = 3;
export const TIER_NAMES = Object.freeze(['Ядро', 'Важное', 'Детали', 'Редкое']);
export const TIER_BOUNDS = Object.freeze([0.5, 0.8, 0.95]);
export const LEARNSET_L = Object.freeze([0.5, 0.65, 0.8, 0.9, 0.95, 0.98, 1]);
export const DEFAULT_PACE = Object.freeze({ nS: 10, nT: 14, rS: 5, rT: 6, q: 22 });   // seconds
export const SRC = Object.freeze({ session: 0, diag: 1, mock: 2, ctl: 3, test: 4 });   // v2 journal sources (Р8)
export const P_CLAMP = Object.freeze([0.001, 0.999]);
export const DELTA_MU = -0.3, DELTA_SD = 0.5, DELTA_ITERS = 5;                        // V2 Р47 / V3 Р31
export const CAL_EDGES = Object.freeze([0, 0.5, 0.7, 0.85, 0.95, 1]);
export const ALT_WINDOW = 12;   // subtopic alternation look-ahead (cards)

// ------------------------------------------------------------------- helpers --
// natural order of question ids: '3485' < '4803'; 'r2' < 'r10'; numeric ids before prefixed ones
export function qidCmp(a, b) {
  const ma = /^(\D*)(\d+)$/.exec(a), mb = /^(\D*)(\d+)$/.exec(b);
  if (ma && mb) return ma[1] === mb[1] ? (+ma[2] - +mb[2]) : (ma[1] < mb[1] ? -1 : 1);
  return a < b ? -1 : a > b ? 1 : 0;
}
// x: function(id) | Set | Map | Array | plain object | null → predicate(id) → boolean
export function toPred(x) {
  if (!x) return () => false;
  if (typeof x === 'function') return (id) => !!x(id);
  if (x instanceof Set) return (id) => x.has(id);
  if (x instanceof Map) return (id) => x.has(id);
  if (Array.isArray(x)) { const s = new Set(x); return (id) => s.has(id); }
  return (id) => Object.prototype.hasOwnProperty.call(x, id) && x[id] != null;
}
// x: function(id) | Map | plain object | null → getter(id) → value | undefined
export function toGetter(x) {
  if (!x) return () => undefined;
  if (typeof x === 'function') return x;
  if (x instanceof Map) return (id) => x.get(id);
  return (id) => x[id];
}
// Accepts v2 keys {nS, nT, rS, rT, q} or v3 keys {ns, nf, rs, rf, q}; missing → DEFAULT_PACE. Seconds.
export function normPace(p) {
  const d = DEFAULT_PACE;
  if (!p) return { ...d };
  return { nS: p.nS ?? p.ns ?? d.nS, nT: p.nT ?? p.nf ?? d.nT, rS: p.rS ?? p.rs ?? d.rS, rT: p.rT ?? p.rf ?? d.rT, q: p.q ?? d.q };
}
export const costOf = (isSign, pace = DEFAULT_PACE) => {
  const p = normPace(pace);
  return isSign ? p.nS + 4 * p.rS : p.nT + 4 * p.rT;
};
// (nS + 4 rS) / (nT + 4 rT) — V2 Р37: re-order only when this ratio moved by more than 10%
export const paceRatio = (pace) => costOf(true, pace) / costOf(false, pace);
export const paceShifted = (oldPace, newPace, tol = 0.1) => Math.abs(paceRatio(newPace) / paceRatio(oldPace) - 1) > tol;

// ------------------------------------------------------------------ building --
// buildModel({ core, cards, questions }, opts) — v1 data/*.json (v1 `D` works as is); opts: profile options
// (PROFILES.v2 default) + { pace }. V3 5.9 positional signature buildModel(core, cards, questions, pace) is also
// accepted and then defaults to PROFILES.v3 (tiers on DEFAULT_PACE).
export function buildModel(data, opts = {}, ...rest) {
  let o;
  if (data && Array.isArray(data.chapters) && Array.isArray(opts)) {
    data = { core: data, cards: opts, questions: rest[0] };
    o = { ...P3, pace: rest[1] };
  } else o = withOpts(opts);
  const { core, cards, questions } = data;
  const NC = cards.length, NQ = questions.length;
  const chapters = core.chapters.map((c) => c.id).filter((id) => id !== BOOK_ONLY);
  const NCH = chapters.length;
  const chIdx = new Map(chapters.map((id, k) => [id, k]));
  const cardIdx = new Map(), qIdx = new Map();
  const cardIds = new Array(NC), qIds = new Array(NQ);
  cards.forEach((c, i) => { cardIdx.set(c.id, i); cardIds[i] = c.id; });
  questions.forEach((q, i) => { qIdx.set(q.id, i); qIds[i] = q.id; });
  const sigCh = chIdx.get(SIGNS_CH) ?? 0;

  // cards: chapter, sign flag
  const C_CH = new Int8Array(NC), SIGN = new Uint8Array(NC);
  for (let i = 0; i < NC; i++) {
    const c = cards[i];
    C_CH[i] = chIdx.get(c.ch || SIGNS_CH) ?? sigCh;
    SIGN[i] = c.k === 'sg' ? 1 : 0;
  }
  // questions: chapter
  const Q_CH = new Int8Array(NQ);
  for (let i = 0; i < NQ; i++) Q_CH[i] = chIdx.get(questions[i].ch) ?? 0;

  // tests: frequencies, slots
  const F_Q = new Uint8Array(NQ), FD_Q = new Uint8Array(NQ);
  const IN_TESTS = new Uint8Array(NQ), DGT35 = new Uint8Array(NQ), DAY40 = new Uint8Array(NQ);
  const slots = new Float64Array(NCH);
  for (const t of core.tests) for (const id of t.q) {
    const qi = qIdx.get(id);
    if (qi == null) continue;
    F_Q[qi]++; IN_TESTS[qi] = 1; slots[Q_CH[qi]]++;
    if (t.g === 'dgt') { FD_Q[qi]++; DGT35[qi] = 1; } else DAY40[qi] = 1;
  }
  const reformK = chIdx.get(REFORM);
  let slotsTotal = 0;
  for (let k = 0; k < NCH; k++) if (k !== reformK) slotsTotal += slots[k];

  // chapter weights w_ch
  const W_CH = new Float64Array(NCH);
  const restW = reformK == null ? 1 : 1 - REFORM_W;
  for (let k = 0; k < NCH; k++) W_CH[k] = k === reformK ? REFORM_W : (slotsTotal ? restW * slots[k] / slotsTotal : 0);

  // question weights w_q
  const den = new Float64Array(NCH);
  for (let i = 0; i < NQ; i++) den[Q_CH[i]] += 1 + F_Q[i];
  const W_Q = new Float64Array(NQ);
  for (let i = 0; i < NQ; i++) W_Q[i] = den[Q_CH[i]] ? W_CH[Q_CH[i]] * (1 + F_Q[i]) / den[Q_CH[i]] : 0;

  // CSR question → cards, and the reverse card → questions
  const Q_OFF = new Int32Array(NQ + 1);
  for (let i = 0; i < NQ; i++) Q_OFF[i + 1] = Q_OFF[i] + (questions[i].c || []).filter((id) => cardIdx.has(id)).length;
  const Q_CARDS = new Int16Array(Q_OFF[NQ]);
  const cqCount = new Int32Array(NC);
  for (let i = 0, j = 0; i < NQ; i++) for (const id of questions[i].c || []) {
    const ci = cardIdx.get(id);
    if (ci == null) continue;
    Q_CARDS[j++] = ci; cqCount[ci]++;
  }
  const C_OFF = new Int32Array(NC + 1);
  for (let i = 0; i < NC; i++) C_OFF[i + 1] = C_OFF[i] + cqCount[i];
  const C_QS = new Int16Array(C_OFF[NC]);
  const fillPos = C_OFF.slice(0, NC);
  for (let i = 0; i < NQ; i++) for (let j = Q_OFF[i]; j < Q_OFF[i + 1]; j++) C_QS[fillPos[Q_CARDS[j]]++] = i;

  // chapter card lists
  const N_CH = new Int32Array(NCH);
  for (let i = 0; i < NC; i++) N_CH[C_CH[i]]++;
  const CH_CARDS = Array.from({ length: NCH }, (_, k) => new Int16Array(N_CH[k]));
  const chFill = new Int32Array(NCH);
  for (let i = 0; i < NC; i++) CH_CARDS[C_CH[i]][chFill[C_CH[i]]++] = i;
  const CH_QS = Array.from({ length: NCH }, () => []);
  for (let i = 0; i < NQ; i++) CH_QS[Q_CH[i]].push(i);

  // card yield y_c
  const Y = new Float64Array(NC);
  for (let i = 0; i < NC; i++) Y[i] = N_CH[C_CH[i]] ? U * W_CH[C_CH[i]] / N_CH[C_CH[i]] : 0;
  for (let i = 0; i < NQ; i++) {
    const n = Q_OFF[i + 1] - Q_OFF[i];
    for (let j = Q_OFF[i]; j < Q_OFF[i + 1]; j++) Y[Q_CARDS[j]] += (1 - U) * W_Q[i] / n;
  }
  const CH_Y = new Float64Array(NCH);
  for (let i = 0; i < NC; i++) CH_Y[C_CH[i]] += Y[i];

  // route positions (v1 stages) and subtopics
  const STAGE = new Int8Array(NC).fill(99), POS = new Int32Array(NC);
  for (let i = 0; i < NC; i++) POS[i] = 99000 + i;
  for (const st of core.stages) st.cards.forEach((id, j) => {
    const ci = cardIdx.get(id);
    if (ci != null) { STAGE[ci] = st.n; POS[ci] = st.n * 1000 + j; }
  });
  const firstTopic = new Map();
  for (const sec of core.sections || []) for (const tp of sec.topics || []) for (const id of tp.cards || []) {
    if (!firstTopic.has(id)) firstTopic.set(id, tp.id);
  }
  const subKey = new Map(), SUB = new Int16Array(NC), subNames = [];
  for (let i = 0; i < NC; i++) {
    const c = cards[i];
    const key = c.k === 'sg' && c.g ? `g:${c.g}` : (firstTopic.get(c.id) || `ch:${chapters[C_CH[i]]}`);
    if (!subKey.has(key)) { subKey.set(key, subNames.length); subNames.push(key); }
    SUB[i] = subKey.get(key);
  }

  const M = {
    opts: o, core, cards, questions,
    NC, NQ, NCH, chapters, chIdx, cardIdx, qIdx, cardIds, qIds,
    C_CH, SIGN, Q_CH, F_Q, FD_Q, IN_TESTS, DGT35, DAY40, SLOTS: slots, slotsTotal,
    W_CH, W_Q, Y, Q_OFF, Q_CARDS, C_OFF, C_QS, N_CH, CH_CARDS, CH_QS, CH_Y,
    STAGE, POS, SUB, subNames, reformK,
    // V3 6.x/7.10-style plain-object views (ids as keys)
    w: {}, wq: {}, f: {}, fd: {}, y: {}, N: {}, cardsOf: {},
    chOf: (c) => (typeof c === 'string' ? chapters[C_CH[cardIdx.get(c)]] : (c.ch || SIGNS_CH)),
  };
  for (const c of core.chapters) M.w[c.id] = chIdx.has(c.id) ? W_CH[chIdx.get(c.id)] : 0;
  for (let i = 0; i < NQ; i++) { M.wq[qIds[i]] = W_Q[i]; M.f[qIds[i]] = F_Q[i]; M.fd[qIds[i]] = FD_Q[i]; }
  for (let i = 0; i < NC; i++) M.y[cardIds[i]] = Y[i];
  for (let k = 0; k < NCH; k++) { M.N[chapters[k]] = N_CH[k]; M.cardsOf[chapters[k]] = Array.from(CH_CARDS[k], (i) => cardIds[i]); }
  repace(M, o.pace);
  return M;
}

// V2 4.11 form: init(D, opts) builds the model once, remembers it (data-derived only, no user state) and returns it.
let current = null;
export function init(D, opts) { current = buildModel(D, opts); return current; }
export const currentModel = () => current;

// Recompute cost, π, tiers (only with tierPace 'personal'), orders and learn sets for a pace.
// V2 Р37: call at most once a day and only if paceShifted(); started cards keep their tier (keep: predicate(id) | Set).
// V3 5.6.3: tiers stay on DEFAULT_PACE (tierPace 'default').
export function repace(M, pace, { keep = null } = {}) {
  const { NC, SIGN, Y, POS } = M;
  const oldTier = M.TIER, keepTier = oldTier && keep ? toPred(keep) : null;
  const p = normPace(pace);
  const cs = costOf(true, p), co = costOf(false, p);
  const ds = costOf(true, DEFAULT_PACE), dc = costOf(false, DEFAULT_PACE);
  const COST = new Float64Array(NC), PI = new Float64Array(NC), PI_T = new Float64Array(NC);
  const tierDefault = M.opts.tierPace === 'default';
  for (let i = 0; i < NC; i++) {
    COST[i] = SIGN[i] ? cs : co;
    PI[i] = Y[i] / COST[i];
    PI_T[i] = tierDefault ? Y[i] / (SIGN[i] ? ds : dc) : PI[i];
  }
  // order «по отдаче» (the one tiers and learn sets are cut from): π desc, then stage, then position
  const idx = Array.from({ length: NC }, (_, i) => i).sort((a, b) => PI_T[b] - PI_T[a] || POS[a] - POS[b]);
  const ORDER_PI = Int16Array.from(idx);
  const YB = new Float64Array(NC), TIER = new Int8Array(NC), RANK = new Int16Array(NC);
  let acc = 0;
  for (let j = 0; j < NC; j++) {
    const i = ORDER_PI[j];
    YB[j] = acc; RANK[i] = j;
    TIER[i] = keepTier && keepTier(M.cardIds[i]) ? oldTier[i]
      : acc < TIER_BOUNDS[0] ? 0 : acc < TIER_BOUNDS[1] ? 1 : acc < TIER_BOUNDS[2] ? 2 : 3;
    acc += Y[i];
  }
  Object.assign(M, { pace: p, COST, PI, PI_T, ORDER_PI, YB, TIER, RANK, LEARNSET: new Map() });
  M.ORDER_SPIRAL = spiralOrder(M);
  M.SPIRAL_POS = new Int16Array(NC);
  M.ORDER_SPIRAL.forEach((i, j) => { M.SPIRAL_POS[i] = j; });
  for (const L of LEARNSET_L) learnSet(M, L);
  M.pi = {}; M.tier = {};
  for (let i = 0; i < NC; i++) { M.pi[M.cardIds[i]] = PI[i]; M.tier[M.cardIds[i]] = TIER[i]; }
  M.order = Array.from(M.ORDER_SPIRAL, (i) => M.cardIds[i]);
  M.tiers = tierStats(M);
  return M;
}

// Subtopic alternation (V2 4.9 / V3 5.8.1): look-ahead of the next 12 cards by π; take one card per subtopic in turn,
// subtopics in the order of their first appearance in the look-ahead; it slides after every taken card.
export function alternate(list, SUB, win = ALT_WINDOW) {
  const rest = Array.from(list), out = [], subs = [], known = new Set();
  let k = -1;
  while (rest.length) {
    const w = Math.min(win, rest.length);
    for (let j = 0; j < w; j++) { const s = SUB[rest[j]]; if (!known.has(s)) { known.add(s); subs.push(s); } }
    let pick = -1;
    for (let step = 1; step <= subs.length && pick < 0; step++) {
      const at = (k + step) % subs.length, s = subs[at];
      for (let j = 0; j < w; j++) if (SUB[rest[j]] === s) { pick = j; k = at; break; }
    }
    out.push(rest[pick]);
    rest.splice(pick, 1);
  }
  return out;
}
// Spiral order: tier by tier; inside a tier stage 1 → 20; inside a stage by π desc (tie: position) with alternation.
export function spiralOrder(M) {
  const { NC, TIER, PI, POS, STAGE, SUB } = M;
  const stages = [...new Set(Array.from(STAGE))].sort((a, b) => a - b);
  const groups = new Map();
  for (let i = 0; i < NC; i++) {
    const key = TIER[i] * 1000 + STAGE[i];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  const out = [];
  for (let t = 0; t < 4; t++) for (const s of stages) {
    const ids = groups.get(t * 1000 + s);
    if (!ids) continue;
    ids.sort((a, b) => PI[b] - PI[a] || POS[a] - POS[b]);
    for (const i of alternate(ids, SUB)) out.push(i);
  }
  return Int16Array.from(out);
}
// learnSet(L): prefix of the order «по отдаче» whose Σy reaches L (the card that reaches it is included):
// card j is in the set iff Y_before(j) < L. Uint8Array mask by card index (cached).
export function learnSet(M, L) {
  const key = Math.round(L * 1e6);
  if (M.LEARNSET.has(key)) return M.LEARNSET.get(key);
  const mask = new Uint8Array(M.NC);
  for (let j = 0; j < M.NC; j++) if (M.YB[j] < L) mask[M.ORDER_PI[j]] = 1;
  M.LEARNSET.set(key, mask);
  return mask;
}
export const learnSetCount = (M, L) => learnSet(M, L).reduce((a, v) => a + v, 0);
// New cards to learn, in spiral order, limited to learnSet(L), skipping started cards. started: predicate(id) | Set | object.
// Returns card ids (limit: max count).
export function newCards(M, { L = 1, started = null, limit = Infinity } = {}) {
  const mask = learnSet(M, L), has = toPred(started), out = [];
  for (const i of M.ORDER_SPIRAL) {
    if (out.length >= limit) break;
    if (mask[i] && !has(M.cardIds[i])) out.push(M.cardIds[i]);
  }
  return out;
}
// Per-tier statistics: n, cumulative n, exam mass, signs, cards linked to questions, Σcost and Σc_new at default pace (s).
export function tierStats(M) {
  const out = TIER_NAMES.map((name, t) => ({ t, name, n: 0, cum: 0, mass: 0, signs: 0, linked: 0, costSec: 0, newSec: 0 }));
  const d = DEFAULT_PACE;
  for (let i = 0; i < M.NC; i++) {
    const s = out[M.TIER[i]];
    s.n++; s.mass += M.Y[i];
    if (M.SIGN[i]) s.signs++;
    if (M.C_OFF[i + 1] > M.C_OFF[i]) s.linked++;
    s.costSec += M.SIGN[i] ? d.nS + 4 * d.rS : d.nT + 4 * d.rT;
    s.newSec += M.SIGN[i] ? d.nS : d.nT;
  }
  let cum = 0;
  for (const s of out) { cum += s.n; s.cum = cum; }
  return out;
}
// Questions whose cards are all in tiers ≤ t: { n, w } for t = 0..3 (V3 5.7.3: 937 / 1 671 / 2 201).
export function closedByTier(M) {
  const out = [0, 1, 2, 3].map(() => ({ n: 0, w: 0 }));
  for (let i = 0; i < M.NQ; i++) {
    let t = 0;
    for (let j = M.Q_OFF[i]; j < M.Q_OFF[i + 1]; j++) t = Math.max(t, M.TIER[M.Q_CARDS[j]]);
    for (let k = t; k < 4; k++) { out[k].n++; out[k].w += M.W_Q[i]; }
  }
  return out;
}
// card ↔ question index helpers (indices)
export const qCards = (M, qi) => M.Q_CARDS.subarray(M.Q_OFF[qi], M.Q_OFF[qi + 1]);
export const cardQs = (M, ci) => M.C_QS.subarray(M.C_OFF[ci], M.C_OFF[ci + 1]);
export const qCardIds = (M, qid) => Array.from(qCards(M, M.qIdx.get(qid)), (i) => M.cardIds[i]);
export const cardQIds = (M, cid) => Array.from(cardQs(M, M.cardIdx.get(cid)), (i) => M.qIds[i]);

// ---------------------------------------------------------------- probabilities --
export const calP = (p, delta = 0) => sigmoid(logit(clamp(p, P_CLAMP[0], P_CLAMP[1])) + delta);
// R and Dq arrays at minute T from a snapshot { c, q }: each a getter(id) | Map | object of state objects
// (cards {S, last, ph}, questions {S, last, ok | n, wrong}). Unlearned / «знакомится» → R = 0; never right → Dq = 0.
export function stateArrays(M, snap, T) {
  const gc = toGetter(snap?.c), gq = toGetter(snap?.q);
  const R = new Float64Array(M.NC), DQ = new Float64Array(M.NQ);
  for (let i = 0; i < M.NC; i++) R[i] = cardR(gc(M.cardIds[i]), T);
  for (let i = 0; i < M.NQ; i++) DQ[i] = questionDq(gq(M.qIds[i]), T);
  return { R, DQ };
}
export function Kq(M, qi, R) {
  let K = 1;
  for (let j = M.Q_OFF[qi]; j < M.Q_OFF[qi + 1]; j++) K *= R[M.Q_CARDS[j]];
  return K;
}
// raw p_q = b + (1 − b)·(1 − (1 − τK)(1 − ρDq))
export const pqRaw = (K, Dq, b = B0) => b + (1 - b) * (1 - (1 - TAU * K) * (1 - RHO * Dq));
export const pq = (M, qi, R, DQ, b = B0) => pqRaw(Kq(M, qi, R), DQ[qi], b);
// Single question prediction at minute T from a snapshot (for the calibration journal, before δ): { p, K, Dq }.
export function predictQ(M, qid, snap, T, b = B0) {
  const qi = M.qIdx.get(qid);
  if (qi == null) return { p: b, K: 0, Dq: 0 };
  const gc = toGetter(snap?.c), gq = toGetter(snap?.q);
  let K = 1;
  for (let j = M.Q_OFF[qi]; j < M.Q_OFF[qi + 1]; j++) K *= cardR(gc(M.cardIds[M.Q_CARDS[j]]), T);
  const Dq = questionDq(gq(qid), T);
  return { p: pqRaw(K, Dq, b), K, Dq };
}
// A(T) with calibration (V2 6.2 / V3 7.2): R — Float64Array(NC), DQ — Float64Array(NQ).
// Returns { A, byCh, Ach, errCh, errors }: byCh[k] — chapter's share of A; Ach = byCh/w_ch; errCh = 30·w_ch·(1 − Ach);
// Σ errCh = errors = 30·(1 − A). The V2 6.2 form accuracy(R, DQ, cal) uses the model of the last init().
export function accuracy(M, R, DQ, cal) {
  if (!M || !M.Q_OFF) { cal = DQ; DQ = R; R = M; M = current; }
  const { b = B0, delta = 0 } = cal || {};
  const { NQ, NCH, Q_OFF, Q_CARDS, W_Q, Q_CH, W_CH, CH_CARDS, CH_Y, Y } = M;
  const byCh = new Float64Array(NCH);
  let A = 0;
  for (let i = 0; i < NQ; i++) {
    let K = 1;
    for (let j = Q_OFF[i]; j < Q_OFF[i + 1]; j++) K *= R[Q_CARDS[j]];
    const Mq = 1 - (1 - TAU * K) * (1 - RHO * DQ[i]);
    const v = (1 - U) * W_Q[i] * calP(b + (1 - b) * Mq, delta);
    A += v; byCh[Q_CH[i]] += v;
  }
  for (let k = 0; k < NCH; k++) {
    if (!(W_CH[k] > 0)) continue;
    let s = 0;
    const cs = CH_CARDS[k];
    for (let j = 0; j < cs.length; j++) s += Y[cs[j]] * R[cs[j]];
    const Rbar = CH_Y[k] > 0 ? s / CH_Y[k] : 0;
    const v = U * W_CH[k] * calP(b + (1 - b) * TAU_U * Rbar, delta);
    A += v; byCh[k] += v;
  }
  const Ach = new Float64Array(NCH), errCh = new Float64Array(NCH);
  for (let k = 0; k < NCH; k++) {
    Ach[k] = W_CH[k] > 0 ? byCh[k] / W_CH[k] : 1;
    errCh[k] = EXAM_N * W_CH[k] * (1 - Ach[k]);
  }
  return { A, byCh, Ach, errCh, errors: EXAM_N * (1 - A) };
}
// V3 7.10 signature: accuracyAt(T, st, M, cal) → A_cal (number). st = { c, q } snapshot of state objects.
export function accuracyAt(T, st, M, cal = {}) {
  const { R, DQ } = stateArrays(M, st, T);
  return accuracy(M, R, DQ, { b: cal.b ?? B0, delta: cal.delta ?? 0 }).A;
}

// ------------------------------------------------------------------ calibration --
// «Здравый смысл» b (V2 6.3 / V3 7.3): first answers with K < 0.1 and Dq = 0.
export const bEligible = (K, Dq) => K < 0.1 && !(Dq > 0);
export const fitB = (bN = 0, bOk = 0) => clamp((20 * B0 + bOk) / (20 + bN), 0.3, 0.7);
// Journal record [round(p·1000), ok 0/1, first 0/1, minute, fifth]; fifth = v2 source (SRC) / v3 weight.
export const journalEntry = (p, ok, first, tMin, fifth) => [Math.round(clamp(p, 0, 1) * 1000), ok ? 1 : 0, first ? 1 : 0, Math.round(tMin), fifth];
// Weight of a record: v2 ('src'): 3 for source 3 (control), else 1; v3 ('field'): the 5th field itself (default 1).
export function recordWeight(rec, opts) {
  const o = withOpts(opts);
  if (typeof o.weight === 'function') return o.weight(rec);
  if (o.deltaWeight === 'field') return rec[4] == null ? 1 : +rec[4];
  return rec[4] === SRC.ctl ? 3 : 1;
}
// What to add to the n_cal counter for a new record: v2 1 (count, Р7), v3 its weight (Σ weights, Р30).
export const nCalIncrement = (rec, opts) => (withOpts(opts).nCalBy === 'weight' ? recordWeight(rec, opts) : 1);
// δ: MAP with prior N(mu, sd²) (−0.3, 0.5), Newton iterations (5), p clamped to [0.001, 0.999].
// opts: { deltaClamp (v2 1.5 / v3 2), deltaWeight / weight, mu, sd, iters }.
export function fitDelta(journal, opts) {
  const o = withOpts(opts);
  const MU = o.mu ?? DELTA_MU, SD = o.sd ?? DELTA_SD, iters = o.iters ?? DELTA_ITERS, lim = o.deltaClamp ?? 1.5;
  const prec = 1 / (SD * SD);
  const recs = journal || [];
  const L = new Float64Array(recs.length), Wt = new Float64Array(recs.length), Ok = new Uint8Array(recs.length);
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    L[i] = logit(clamp(r[0] / 1000, P_CLAMP[0], P_CLAMP[1]));
    Wt[i] = recordWeight(r, o);
    Ok[i] = r[1] ? 1 : 0;
  }
  let d = MU;
  for (let it = 0; it < iters; it++) {
    let g = -(d - MU) * prec, h = prec;
    for (let i = 0; i < L.length; i++) {
      const s = sigmoid(L[i] + d);
      g += Wt[i] * (Ok[i] - s);
      h += Wt[i] * s * (1 - s);
    }
    d += g / h;
  }
  return clamp(d, -lim, lim);
}
// Calibration chart (V2 6.10 / V3 7.4.4). Bins [0,.5) [.5,.7) [.7,.85) [.85,.95) [.95,1] by p_cal (v2) or raw p (v3).
// Returns { bins: [{ lo, hi, n, exp, got, faint }], ece (fraction), ecePP (integer п.п.), count (records), n (Σ weights) }.
export function calibrationBins(journal, delta = 0, opts) {
  const o = withOpts(opts);
  const minN = o.binMinN ?? 0;
  const bins = [];
  for (let k = 0; k < 5; k++) bins.push({ lo: CAL_EDGES[k], hi: CAL_EDGES[k + 1], n: 0, exp: 0, got: 0, faint: true });
  let count = 0;
  for (const r of journal || []) {
    const raw = clamp(r[0] / 1000, P_CLAMP[0], P_CLAMP[1]), pc = calP(raw, delta);
    const key = o.binBy === 'raw' ? raw : pc;
    let k = 0;
    while (k < 4 && key + 1e-9 >= CAL_EDGES[k + 1]) k++;
    const w = recordWeight(r, o);
    bins[k].n += w; bins[k].exp += w * pc; bins[k].got += w * (r[1] ? 1 : 0);
    count++;
  }
  let num = 0, dn = 0, n = 0;
  for (const b of bins) {
    n += b.n;
    if (b.n > 0) { b.exp /= b.n; b.got /= b.n; }
    b.faint = b.n < minN || b.n === 0;
    if (!b.faint) { num += b.n * Math.abs(b.exp - b.got); dn += b.n; }
  }
  const ece = dn ? num / dn : 0;
  return { bins, ece, ecePP: Math.round(ece * 100), count, n };
}

// --------------------------------------------------------------- pass probability --
export const kappaOf = (nCal = 0) => 50 + Math.min(550, Math.max(0, nCal) / 3);
// P(X ≤ 3), X ~ BetaBinomial(30, ēκ, (1 − ē)κ); range: Binomial at the 90th / 10th percentiles of Beta(ēκ, (1 − ē)κ).
// kappa = Infinity → plain Binomial(30, ē) (lo = hi = p). Returns { p, P, lo, hi, errors, kappa } (P = p, v3 name).
export function passProbK(A, kappa) {
  const e = clamp(1 - A, 1e-4, 1 - 1e-4);
  if (!Number.isFinite(kappa)) {
    const p = binomCdf(PASS_MAX_ERR, EXAM_N, e);
    return { p, P: p, lo: p, hi: p, errors: EXAM_N * e, kappa };
  }
  const a = e * kappa, b = (1 - e) * kappa;
  const p = betaBinomCdf(PASS_MAX_ERR, EXAM_N, a, b);
  const lo = binomCdf(PASS_MAX_ERR, EXAM_N, betaQuantile(0.9, a, b));
  const hi = binomCdf(PASS_MAX_ERR, EXAM_N, betaQuantile(0.1, a, b));
  return { p, P: p, lo, hi, errors: EXAM_N * e, kappa };
}
export const passProb = (A, nCal = 0) => passProbK(A, kappaOf(nCal));

// -------------------------------------------------------------------- display --
// Percent for display: floor, never above 99 (V2 6.8 / V3 7.8). Integer.
export const pct = (P) => Math.max(0, Math.min(99, Math.floor(100 * (P || 0) + 1e-9)));
// Integers for a {p, lo, hi} result: floor each, ≤ 99, then lo ≤ p ≤ hi enforced by aligning to p.
export function pctRange({ p, lo, hi }) {
  const P = pct(p);
  let L = pct(lo ?? p), H = pct(hi ?? p);
  if (L > P) L = P;
  if (H < P) H = P;
  return { p: P, lo: L, hi: H };
}
// '63%'; with opts.lt1 (v3) P < 1% → '< 1%' (non-breaking space after «<»).
export function pctText(P, opts) {
  const o = withOpts(opts);
  if (o.lt1 && P < 0.01) return '<\u00a01%';
  return `${pct(P)}%`;
}
// '12–33%' (en dash, % once, no spaces) from a {p, lo, hi} result.
export function rangeText(res) { const r = pctRange(res); return `${r.lo}–${r.hi}%`; }
// V3 7.10 signature: show(P) → '63%' | '< 1%'.
export const show = (P) => pctText(P, P3);
// Expected errors with one decimal and a decimal comma: 2.43 → '2,4'.
export const fmtErrors = (e) => (Math.round(Math.max(0, e) * 10) / 10).toFixed(1).replace('.', ',');

// «Готов к экзамену» (V2 6.9 / V3 7.9): P_now ≥ 0.90 (exact), last 3 mock exams (kind 'mock', exam mode, done) passed
// (≤ 3 errors), at least one control (kind opts.ctlKind) passed. runs: v1-style records { kind, mode, done, score, total, at }.
export function readyStatus(pNow, runs = [], opts) {
  const o = withOpts(opts);
  const done = (runs || []).filter((r) => r && r.done !== false).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
  const errs = (r) => (r.total || 0) - (r.score || 0);
  const passed = (r) => (r.total || 0) > 0 && errs(r) <= PASS_MAX_ERR;
  const mocks = done.filter((r) => r.kind === 'mock' && (r.mode == null || r.mode === 'exam'));
  const last3 = mocks.slice(-3);
  const ctlKinds = new Set([o.ctlKind]);
  const ctls = done.filter((r) => ctlKinds.has(r.kind));
  const pOk = pNow >= 0.9;
  const mocksOk = last3.length === 3 && last3.every(passed);
  const ctlOk = ctls.some(passed);
  return {
    ready: pOk && mocksOk && ctlOk, pOk, mocksOk, ctlOk,
    pNow, mockErrors: last3.map(errs), mocksPassed: last3.filter(passed).length, ctlPassed: ctls.filter(passed).length,
  };
}

// ---------------------------------------------------------------- selections --
const nonReform = (M) => Array.from(M.W_CH, (w, k) => (k === M.reformK ? 0 : w));
const sortQ = (M, list) => list.slice().sort((a, b) => qidCmp(M.qIds[a], M.qIds[b]));
const toObj = (M, seats) => Object.fromEntries(M.chapters.map((id, k) => [id, seats[k]]).filter(([, n]) => n > 0));

// Reserve quotas: largest remainder of total·w_ch / Σ_{ch≠reform} w_ch → { chapterId: seats } (V2 7.1 / V3 8.1.2).
export const reserveQuotas = (M, total = 90) => toObj(M, largestRemainder(nonReform(M), total));
// Diagnostic quotas: largest remainder of n·w_ch including reform (V2 7.6 / V3 8.4.1).
export const diagQuotas = (M, n = 20) => toObj(M, largestRemainder(Array.from(M.W_CH), n));

// Reserve of 90 never-seen DGT35 questions, stratified by w_ch without reform; deterministic.
// args: { id | seed, seen, total = 90 }; seed string = seed ?? id + opts.reserveSeed (v2 ':reserve', v3 ':res').
// Chapters in core.chapters order; v2: candidates sorted by number then shuffle(…, rand), shortage filled from never-seen
// non-DGT35 questions of the chapter (reserveFill); v3: weighted ∝ w_q without replacement, DGT35 only.
// Returns question ids grouped by chapter.
export function selectReserve(M, { id = '', seed, seen = null, total = 90 } = {}, opts) {
  const o = withOpts(opts ?? M.opts);
  const rand = rng(hashStr(seed ?? `${id}${o.reserveSeed}`));
  const isSeen = toPred(seen);
  const quotas = largestRemainder(nonReform(M), total);
  const out = [];
  for (let k = 0; k < M.NCH; k++) {
    const need = quotas[k];
    if (!need || k === M.reformK) continue;
    const ok = (i) => !isSeen(M.qIds[i]);
    const cand = sortQ(M, M.CH_QS[k].filter((i) => M.DGT35[i] && ok(i)));
    let picked = o.reserveWithin === 'weighted'
      ? weightedSample(cand, cand.map((i) => M.W_Q[i]), need, rand)
      : shuffle(cand, rand).slice(0, need);
    if (picked.length < need && o.reserveFill) {
      const extra = sortQ(M, M.CH_QS[k].filter((i) => !M.DGT35[i] && ok(i)));
      picked = picked.concat(shuffle(extra, rand).slice(0, need - picked.length));
    }
    for (const i of picked) out.push(M.qIds[i]);
  }
  return out;
}
// One replacement for a reserve question of chapter k: never-seen, not excluded, by pools in order
// ('dgt' DGT35, 'day' day tests outside DGT35, 'any' any non-reform question of the chapter). Returns index | -1.
function pickReplacement(M, k, isSeen, exclude, pools, rand) {
  for (const pool of pools) {
    const cand = sortQ(M, M.CH_QS[k].filter((i) => {
      const id = M.qIds[i];
      if (isSeen(id) || exclude.has(id)) return false;
      return pool === 'dgt' ? M.DGT35[i] : pool === 'day' ? (M.DAY40[i] && !M.DGT35[i]) : true;
    }));
    if (cand.length) return cand[Math.floor(rand() * cand.length)];
  }
  return -1;
}
// Burn reserve questions (V2 7.4 / V3 8.2.2): each burned id is replaced in place by a never-seen question of the same
// chapter (opts.replacePools); the j-th replacement (1-based) uses rng(hashStr(`${seed}:top:${n0 + j}`))
// (v2: seed = S.id, n0 = used.length + burned.length before the call). No candidate → the place is dropped.
// args: { seen, seed, n0 = 0, exclude }. Returns { ids, burned, added, replaced: [[old, new | null]] }.
export function burnReserve(M, ids, burnIds, { seen = null, seed = '', n0 = 0, exclude = null } = {}, opts) {
  const o = withOpts(opts ?? M.opts);
  const isSeen = toPred(seen), ex = new Set([...(ids || []), ...(burnIds || []), ...(exclude || [])]);
  const burnSet = new Set(burnIds || []);
  const out = [], burned = [], added = [], replaced = [];
  let j = 0;
  for (const id of ids || []) {
    if (!burnSet.has(id)) { out.push(id); continue; }
    burned.push(id);
    const qi = M.qIdx.get(id);
    const rand = rng(hashStr(`${seed}:top:${n0 + (++j)}`));
    const ni = qi == null ? -1 : pickReplacement(M, M.Q_CH[qi], isSeen, ex, o.replacePools, rand);
    if (ni >= 0) { const nid = M.qIds[ni]; ex.add(nid); out.push(nid); added.push(nid); replaced.push([id, nid]); }
    else replaced.push([id, null]);
  }
  return { ids: out, burned, added, replaced };
}
// Top the reserve up to the chapter quotas of `total` (V2 7.4 after a control, 7.5 after a merge): for every chapter
// deficit, replacements as in burnReserve (same pools and seeds). args: { seen, seed, n0, exclude, total = 90 }.
// Returns { ids (existing first, additions appended), added }.
export function refillReserve(M, ids, { seen = null, seed = '', n0 = 0, exclude = null, total = 90 } = {}, opts) {
  const o = withOpts(opts ?? M.opts);
  const isSeen = toPred(seen), ex = new Set([...(ids || []), ...(exclude || [])]);
  const quotas = largestRemainder(nonReform(M), total);
  const have = new Int32Array(M.NCH);
  for (const id of ids || []) { const qi = M.qIdx.get(id); if (qi != null) have[M.Q_CH[qi]]++; }
  const out = (ids || []).slice(), added = [];
  let j = 0;
  for (let k = 0; k < M.NCH; k++) {
    for (let d = have[k]; d < quotas[k]; d++) {
      const rand = rng(hashStr(`${seed}:top:${n0 + (++j)}`));
      const ni = pickReplacement(M, k, isSeen, ex, o.replacePools, rand);
      if (ni < 0) break;
      const nid = M.qIds[ni];
      ex.add(nid); out.push(nid); added.push(nid);
    }
  }
  return { ids: out, added };
}
// v2 control exam (7.3): n = 30 from the reserve, largest remainder of n·w_ch/Σ (no reform), capped by what the reserve
// has in a chapter (spare seats go to the next largest remainder); inside a chapter rng(hashStr(seed)),
// seed = S.id + ':ctl:' + S.res.ctl. Returns ids in exam order (shuffled by the same generator).
export function controlQuotas(M, ids, n = 30) {
  const caps = new Int32Array(M.NCH);
  for (const id of ids || []) { const qi = M.qIdx.get(id); if (qi != null) caps[M.Q_CH[qi]]++; }
  return toObj(M, largestRemainder(nonReform(M), Math.min(n, (ids || []).length), caps));
}
export function selectControl(M, ids, { seed = '', n = 30 } = {}) {
  const rand = rng(hashStr(seed));
  const caps = new Int32Array(M.NCH), byCh = Array.from({ length: M.NCH }, () => []);
  for (const id of ids || []) {
    const qi = M.qIdx.get(id);
    if (qi == null) continue;
    caps[M.Q_CH[qi]]++; byCh[M.Q_CH[qi]].push(qi);
  }
  const seats = largestRemainder(nonReform(M), Math.min(n, (ids || []).length), caps);
  const out = [];
  for (let k = 0; k < M.NCH; k++) if (seats[k]) for (const qi of shuffle(sortQ(M, byCh[k]), rand).slice(0, seats[k])) out.push(M.qIds[qi]);
  return shuffle(out, rand);
}
// v3 (8.1.3): deal the reserve into k controls: chapters by reserve size desc (tie: core order), inside a chapter in the
// given order; question i goes to control i mod k. Every control gets 30 of 90, chapter shares differ by ≤ 1.
export function dealControls(M, ids, k = 3) {
  const byCh = Array.from({ length: M.NCH }, () => []);
  for (const id of ids || []) { const qi = M.qIdx.get(id); if (qi != null) byCh[M.Q_CH[qi]].push(id); }
  const chs = Array.from({ length: M.NCH }, (_, c) => c).sort((a, b) => byCh[b].length - byCh[a].length || a - b);
  const flat = [];
  for (const c of chs) flat.push(...byCh[c]);
  const out = Array.from({ length: k }, () => []);
  flat.forEach((id, i) => out[i % k].push(id));
  return out;
}
// Starting diagnostic (V2 7.6 / V3 8.4): n = 20, quotas by n·w_ch (with reform, capped by candidates); candidates:
// not in reserve, never-seen, from the 75 tests (reform: any of its questions); ≤ 1 question per card;
// rng(hashStr(seed ?? id + ':diag')); inside a chapter v2 shuffles, v3 draws ∝ w_q. Returns ids, shuffled.
export function selectDiagnostic(M, { id = '', seed, reserve = null, seen = null, n = 20 } = {}, opts) {
  const o = withOpts(opts ?? M.opts);
  const rand = rng(hashStr(seed ?? `${id}:diag`));
  const inRes = toPred(reserve), isSeen = toPred(seen);
  const cand = M.CH_QS.map((qs, k) => sortQ(M, qs.filter((i) => {
    const qid = M.qIds[i];
    return !inRes(qid) && !isSeen(qid) && (k === M.reformK || M.IN_TESTS[i]);
  })));
  const seats = largestRemainder(Array.from(M.W_CH), n, cand.map((c) => c.length));
  const usedCards = new Set(), out = [];
  const free = (i) => { for (const c of qCards(M, i)) if (usedCards.has(c)) return false; return true; };
  const take = (i) => { for (const c of qCards(M, i)) usedCards.add(c); out.push(M.qIds[i]); };
  for (let k = 0; k < M.NCH; k++) {
    if (!seats[k]) continue;
    if (o.diagWithin === 'weighted') {
      weightedSample(cand[k], cand[k].map((i) => M.W_Q[i]), seats[k], rand, (i) => {
        if (!free(i)) return false;
        take(i);
        return true;
      });
    } else {
      let left = seats[k];
      for (const i of shuffle(cand[k], rand)) { if (!left) break; if (free(i)) { take(i); left--; } }
    }
  }
  return shuffle(out, rand);
}
// Mock exam (V2 Р13 / V3 Р9): chapter counts by systematic sampling of n = 30 places over w_ch with a random start
// (E = 30·w_ch); inside a chapter weighted ∝ 1 + f_q (∝ w_q) without replacement; exclude: reserve (+ v3: solved in the
// last 12 h). Seats a chapter cannot fill go to a draw ∝ w_q over all remaining candidates. Returns ids, shuffled.
export function selectMock(M, { rand = Math.random, exclude = null, n = EXAM_N } = {}) {
  const ex = toPred(exclude);
  const counts = systematicCounts(Array.from(M.W_CH), n, rand);
  const taken = new Set(), out = [];
  let short = 0;
  for (let k = 0; k < M.NCH; k++) {
    if (!counts[k]) continue;
    const cand = M.CH_QS[k].filter((i) => !ex(M.qIds[i]));
    const got = weightedSample(cand, cand.map((i) => 1 + M.F_Q[i]), counts[k], rand);
    for (const i of got) { taken.add(i); out.push(M.qIds[i]); }
    short += counts[k] - got.length;
  }
  if (short > 0) {
    const rest = [];
    for (let i = 0; i < M.NQ; i++) if (!taken.has(i) && !ex(M.qIds[i])) rest.push(i);
    for (const i of weightedSample(rest, rest.map((i) => M.W_Q[i]), short, rand)) out.push(M.qIds[i]);
  }
  return shuffle(out, rand);
}

// ------------------------------------------------------------------------ pace --
// One pace sample list (≤ 300 last samples) → seconds. samples: numbers or [value, minute] pairs in tenths of a second (opts.scale = 0.1).
// v2 (8.2): n < 10 → default; 10 ≤ n < 30 → (1 − k)·default + k·median, k = (n − 10)/20; n ≥ 30 → median.
// v3 (9.1.2): n ≥ 30 → median; else (n·median + (30 − n)·default)/30.
export function paceValue(samples, def, opts) {
  const o = withOpts(opts);
  const scale = o.scale ?? 0.1;
  const vals = [];
  for (const s of samples || []) { const v = (Array.isArray(s) ? s[0] : s) * scale; if (Number.isFinite(v)) vals.push(v); }
  const n = vals.length;
  if (!n) return def;
  const m = median(vals);
  if (n >= 30) return m;
  if (o.paceBlend === 'v3') return (n * m + (30 - n) * def) / 30;
  if (n < 10) return def;
  const k = (n - 10) / 20;
  return (1 - k) * def + k * m;
}
// Whole pace object → seconds with both key sets: { nS, nT, rS, rT, q, ns, nf, rs, rf, counts }.
// Accepts v2 windows { nS, nT, rS, rT, q } or v3 windows { ns, nf, rs, rf, q }.
export function paceOf(windows = {}, opts) {
  const w = windows || {};
  const get = (a, b) => w[a] ?? w[b] ?? [];
  const d = DEFAULT_PACE;
  const out = {
    nS: paceValue(get('nS', 'ns'), d.nS, opts), nT: paceValue(get('nT', 'nf'), d.nT, opts),
    rS: paceValue(get('rS', 'rs'), d.rS, opts), rT: paceValue(get('rT', 'rf'), d.rT, opts),
    q: paceValue(get('q', 'q'), d.q, opts),
  };
  return { ...out, ns: out.nS, nf: out.nT, rs: out.rS, rf: out.rT,
    counts: { nS: get('nS', 'ns').length, nT: get('nT', 'nf').length, rS: get('rS', 'rs').length, rT: get('rT', 'rf').length, q: get('q', 'q').length } };
}
// Pace sample in tenths of a second from milliseconds (≤ 60 s).
export const paceSample = (ms) => Math.round(Math.min(Math.max(0, ms), 60000) / 100);

// ------------------------------------------------------------- re-exports --
export { retr, DAY_MIN };
