// Memory model: FSRS-5 with multiple-choice adaptations (V2 §5, V3 §6). Shared engine, byte-identical in v2 and v3.
// Pure: imports only num.js, no DOM / storage. Time in states is in MINUTES (like v1 nowMin()), in formulas in DAYS.
//
// States are plain objects (store.js packs them into its own arrays):
//   card     { S, D, last, due, n, lapses, t, ph, fl, lg }   ph: 1 «знакомится» (S = 0), 0 learning; fl: first-grade minute (v3);
//                                                           lg: last grade G (v3)
//   question { S, D, last, due, n, wrong, t, lastOk, lr, ok } lastOk / lr: last answer correct (v2 / v3 name);
//                                                           ok: ever answered correctly (v3; v2 derives it from n > wrong)
// Per-version differences are options (PROFILES.v2 is the default everywhere; v3 passes PROFILES.v3 or uses the v3-named
// wrappers R / next / dueAt, which default to PROFILES.v3 because they carry the v3 spec signatures).
import { clamp } from './num.js';

// ------------------------------------------------------------------ constants --
export const W = Object.freeze([0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621]);   // FSRS-5 defaults
export const F = 19 / 81, C = -0.5;
export const DAY_MIN = 1440;
export const S0_FACTOR = 0.6;          // «новичок + выбор из вариантов»
export const OVERLOAD_PER = 1000;      // S0 / (1 + newToday / 1000)   (V2 Р48, V3 Р32)
export const ANTI_FARM_MIN = 10;       // success < 10 min after the last grade keeps S   (V2 Р3, V3 Р29)
export const GUESS_R = 0.35;           // correct at R < 0.35 → G = 2 (only cards that already have grades)
export const WAVE_R = 0.92;            // final wave: R(exam) without review < 0.92
export const S_MIN = 0.01;
export const SLOW_MS = Object.freeze({ sign: 6000, other: 10000 });
export const LEVELS = Object.freeze(['Новая', 'Знакомлюсь', 'Учу', 'Знаю', 'Хорошо знаю', 'Уверенно', 'Навсегда']);
export const LEVEL_S = Object.freeze([0.5, 1.5, 4, 10, 30]);   // S thresholds of levels 2…6
export const KNOW = 3;                                        // «Знаю» (S ≥ 1.5) — «выучено»
export const V1_S = Object.freeze([0, 0.3, 1, 3, 7, 16, 35]); // v1 level → S, days
export const R_OPTIONS = Object.freeze([0.85, 0.88, 0.9, 0.92, 0.95]);   // v2 «для опытных»

// Per-version options. Every function that differs between the specs takes `opts` (merged over PROFILES.v2).
export const PROFILES = Object.freeze({
  v2: Object.freeze({
    name: 'v2',
    // memory
    r: 0.90,                    // target retention (V2 5.8)
    sameDayFail: 'sFail',       // G = 1 always via sFail, any t (V2 5.4, 5.16)
    minIvlMin: 10,              // due = last + clamp(I, 10 min, 365 d) (V2 5.8)
    maxIvlDays: 365,
    maxS: 36500,                // 0.01 ≤ S ≤ 36 500 (V2 5.4)
    qGuess: false,              // bank questions: correct → 3, wrong → 1 (V2 5.12)
    lapseDue: 'tenMin',         // question error → linked cards due now + 10 min (V2 5.13, Р25)
    v1StrongS: 7,               // v1 question result 1 with n − wrong ≥ 2 → S = 7 (V2 5.14)
    // model (read by model.js)
    tierPace: 'personal',       // tiers recomputed with the learner's pace (V2 Р37 / 8.3)
    deltaClamp: 1.5,            // fitDelta result clamp ±1.5 (V2 6.4)
    deltaWeight: 'src',         // journal 5th field = source; weight 3 when src === 3 (V2 Р8)
    nCalBy: 'count',            // n_cal = number of records (V2 Р7)
    binBy: 'cal',               // calibration bins by p_cal (V2 6.10)
    binMinN: 10,                // bins with n < 10 are faint and left out of the discrepancy (V2 6.10)
    lt1: false,                 // V2 6.8: floor, ≤ 99 → «0%» (11.8.5 shows «Шанс сдать сейчас: 0%»)
    paceBlend: 'v2',            // n < 10 default, 10…29 linear k = (n − 10)/20, ≥ 30 median (V2 8.2)
    reserveSeed: ':reserve',    // rng(hashStr(id + ':reserve')) (V2 7.1)
    reserveWithin: 'uniform',   // candidates sorted by number and shuffled (V2 7.1)
    reserveFill: true,          // shortage → never-seen of the same chapter outside DGT35 (V2 7.1.3)
    diagWithin: 'uniform',      // diagnostic: shuffled candidates (V2 7.6)
    replacePools: Object.freeze(['dgt', 'day', 'any']),   // burn replacement: DGT35 → day tests → any (V2 7.4)
    ctlKind: 'ctl',             // run.kind of control exams (V2 10.3)
  }),
  v3: Object.freeze({
    name: 'v3',
    r: 0.95,                    // V3 6.7.1
    sameDayFail: 'mult',        // Δt < 1: S·e^{w17(G−3+w18)} also for G = 1 (×0.501); sFail only for Δt ≥ 1 (V3 6.4.2, 15.1.1)
    minIvlMin: 0,               // V3 dueAt: no floor / cap on the interval
    maxIvlDays: Infinity,
    maxS: Infinity,             // V3 next(): Math.max(0.01, S)
    qGuess: true,               // V3 Р7: first correct answer at K_q < 0.35 → G = 2
    lapseDue: 'schedule',       // V3 6.10.2: due by 6.7–6.8
    v1StrongS: 3,               // V3 Р15: right → S = 3
    tierPace: 'default',        // V3 5.6.3: tiers always with DEFAULT_PACE
    deltaClamp: 2,              // V3 7.4.2
    deltaWeight: 'field',       // V3 Р14: journal 5th field is the weight itself
    nCalBy: 'weight',           // V3 Р30: n_cal = Σ weights
    binBy: 'raw',               // V3 7.4.4: bins by predicted p (before δ)
    binMinN: 0,
    lt1: true,                  // V3 7.8.1: «< 1%»
    paceBlend: 'v3',            // (n·median + (30 − n)·default)/30 below 30 (V3 9.1.2)
    reserveSeed: ':res',        // V3 8.1.1
    reserveWithin: 'weighted',  // ∝ w_q (V3 8.1.1)
    reserveFill: false,         // V3 8.1.1: only DGT35
    diagWithin: 'weighted',     // ∝ w_q among f_q ≥ 1 (V3 8.4.1)
    replacePools: Object.freeze(['dgt', 'any']),           // V3 8.2.2
    ctlKind: 'control',         // V3 11.2 runs kind
  }),
});
const P2 = PROFILES.v2, P3 = PROFILES.v3;
const withOpts = (opts, base = P2) => (opts && opts !== base ? { ...base, ...opts } : base);

// ------------------------------------------------------------- forgetting curve --
// R(t, S) = (1 + F·t/S)^C; t, S in days; R(S, S) = 0.9; S ≤ 0 (no state / «знакомится») → 0. Negative t counts as 0.
export const retr = (tDays, S) => (S > 0 ? Math.pow(1 + F * Math.max(0, tDays) / S, C) : 0);
export const R = retr;                                                     // v3 name
// Interval in days for target retention r: I = (S/F)·(r^{1/C} − 1); r = 0.9 → I = S.
export const interval = (S, r = P2.r) => (S / F) * (Math.pow(r, 1 / C) - 1);
export const ivlRatio = (r) => interval(1, r);                             // I/S: 0.85 → 1.637, 0.95 → 0.461

// ---------------------------------------------------------------- first grade --
export const S0 = (G) => W[G - 1] * S0_FACTOR;
export const D0 = (G) => clamp(W[4] - Math.exp(W[5] * (G - 1)) + 1, 1, 10);
export const overload = (newToday = 0) => 1 / (1 + Math.max(0, newToday) / OVERLOAD_PER);
// S0 with the overload factor: newToday = new cards already introduced today before this one.
export const firstS = (G, newToday = 0) => S0(G) * overload(newToday);

// --------------------------------------------------------------------- updates --
export function nextD(D, G) {
  const d = D - W[6] * (G - 3) * (10 - D) / 9;
  return clamp(W[7] * D0(4) + (1 - W[7]) * d, 1, 10);
}
export function sSuccess(S, D, Rv, G) {
  return S * (Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) * (Math.exp(W[10] * (1 - Rv)) - 1)
    * (G === 2 ? W[15] : 1) * (G === 4 ? W[16] : 1) + 1);
}
export function sFail(S, D, Rv) {
  return Math.min(S, W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - Rv)));
}
export const sameDayFactor = (G) => Math.exp(W[17] * (G - 3 + W[18]));     // 0.501 / 0.840 / 1.408
export const isIntro = (st) => !!st && (st.ph === 1 || !(st.S > 0));        // «знакомится» (v2 ph = 1, v3 S = 0)
export const hasGrades = (st) => !!st && !isIntro(st);

// One grade. st = {S, D, last} (minutes) or null / «знакомится» → first grade S0(G)/(1 + newToday/1000), D0(G).
// opts: { newToday = 0, sameDayFail, antiFarmMin = 10, maxS } over PROFILES.v2. Returns { S, D, last: nowM }.
export function review(st, G, nowM, opts) {
  const o = withOpts(opts);
  if (!hasGrades(st)) return { S: clamp(firstS(G, o.newToday || 0), S_MIN, o.maxS), D: D0(G), last: nowM };
  const tm = nowM - st.last, t = tm / DAY_MIN, Rv = retr(t, st.S);
  const farm = o.antiFarmMin ?? ANTI_FARM_MIN;
  let S;
  if (G === 1) S = (o.sameDayFail === 'mult' && t < 1) ? st.S * sameDayFactor(1) : sFail(st.S, st.D, Rv);
  else if (tm < farm) S = st.S;                                             // anti-farming: S unchanged
  else if (t < 1) S = st.S * sameDayFactor(G);
  else S = sSuccess(st.S, st.D, Rv, G);
  return { S: clamp(S, S_MIN, o.maxS), D: nextD(st.D, G), last: nowM };
}
// v3 spec signature (V3 6.12): next(st, G, tMin) with PROFILES.v3 defaults.
export const next = (st, G, tMin, opts) => review(st, G, tMin, withOpts(opts, P3));

// ---------------------------------------------------------------------- grades --
// Card answer → G (V2 5.6 / V3 6.5). Accepts both spellings:
//   v2: { correct, ms, sign, R, fresh, introduced }      R — current R; introduced — card is «знакомится»
//   v3: { correct, ms, isSign, Rbefore, fresh }          Rbefore — R of a card with S > 0, else null
// fresh = new card answered without an introduction. Guess correction R < 0.35 only for cards that already have grades.
export function gradeOf({ correct, ms = 0, sign, isSign, R: Rcur, Rbefore, fresh, introduced } = {}) {
  if (!correct) return 1;
  if (fresh) return 2;
  const r = Rbefore !== undefined ? Rbefore : (introduced ? null : Rcur);
  if (r != null && r < GUESS_R) return 2;
  return ms > ((sign ?? isSign) ? SLOW_MS.sign : SLOW_MS.other) ? 2 : 3;
}
// Bank question answer → G. v2: 3 / 1. v3 (opts.qGuess): first correct answer (never correct before) at K_q < 0.35 → 2.
export function gradeQuestion({ correct, everCorrect = false, K = 1 } = {}, opts) {
  const o = withOpts(opts);
  if (!correct) return 1;
  if (o.qGuess && !everCorrect && K < GUESS_R) return 2;
  return 3;
}

// -------------------------------------------------------------------- schedule --
// due (minutes, integer) = last + clamp(I(S, r), minIvl, maxIvl), then the final wave:
// if the grade was before `cap` and R(exam | no review) < 0.92 → due = min(due, cap).
// cap = lastStudyStart (v2: 00:00 of the last study day before the exam date, Р4) or, when omitted, examT − 1 day (v3 6.8).
export function schedule({ last, S, r, examT, lastStudyStart } = {}, opts) {
  const o = withOpts(opts);
  const rr = r ?? o.r;
  const minM = o.minIvlMin ?? 0, maxM = (o.maxIvlDays ?? Infinity) * DAY_MIN;
  let due = last + clamp(interval(S, rr) * DAY_MIN, minM, maxM);
  if (examT != null && examT > 0) {
    const cap = lastStudyStart != null ? lastStudyStart : examT - DAY_MIN;
    if (last < cap && due > cap && retr((examT - last) / DAY_MIN, S) < WAVE_R) due = cap;
  }
  return Math.round(due);
}
// v3 spec signature (V3 6.12): dueAt(st, tExamMin, r = 0.95).
export const dueAt = (st, tExamMin, r, opts) => schedule({ last: st.last, S: st.S, r: r ?? 0.95, examT: tExamMin || null },
  withOpts(opts, P3));

// ---------------------------------------------------------------------- levels --
export function levelOf(st) {
  if (!st) return 0;
  if (isIntro(st) || st.S < LEVEL_S[0]) return 1;
  if (st.S < LEVEL_S[1]) return 2;
  if (st.S < LEVEL_S[2]) return 3;
  if (st.S < LEVEL_S[3]) return 4;
  if (st.S < LEVEL_S[4]) return 5;
  return 6;
}
export const levelName = (st) => LEVELS[levelOf(st)];
export const isKnown = (st) => levelOf(st) >= KNOW;
// v3 6.11.1: «выучена» = level ≥ 3 and R(now) ≥ 0.9.
export const isLearned = (st, nowM, rMin = 0.9) => isKnown(st) && cardR(st, nowM) >= rMin;

// -------------------------------------------------------------- R of a state --
export const cardR = (st, nowM) => (hasGrades(st) ? retr((nowM - st.last) / DAY_MIN, st.S) : 0);
// «ever answered correctly»: v3 field ok, otherwise v2 n > wrong.
export const everCorrect = (st) => !!st && (st.ok != null ? st.ok > 0 : (st.n || 0) > (st.wrong || 0));
// Dq(t) = R(t, S_q) if the question was ever answered correctly, else 0.
export const questionDq = (st, nowM) => (everCorrect(st) && st.S > 0 ? retr((nowM - st.last) / DAY_MIN, st.S) : 0);

// --------------------------------------------------------------- full updates --
// Introduction (show with the answer, not a grade): «знакомится», R = 0.
export function introduceCard(nowM, prev = null) {
  return { S: 0, D: 0, last: nowM, due: nowM, n: prev?.n || 0, lapses: prev?.lapses || 0, t: nowM, ph: 1, fl: 0, lg: 0 };
}
// A graded card answer. ctx: { newToday, examT, lastStudyStart, r }. Returns the whole new card state.
export function updateCard(st, G, nowM, ctx = {}, opts) {
  const o = withOpts(opts);
  const first = !hasGrades(st);
  const { S, D } = review(st, G, nowM, { ...o, newToday: ctx.newToday || 0 });
  return {
    S, D, last: nowM,
    due: schedule({ last: nowM, S, r: ctx.r, examT: ctx.examT, lastStudyStart: ctx.lastStudyStart }, o),
    n: (st?.n || 0) + 1,
    lapses: (st?.lapses || 0) + (G === 1 ? 1 : 0),
    t: nowM, ph: 0,
    fl: first ? nowM : (st?.fl || 0),
    lg: G,
  };
}
// Mistake in a linked bank question (V2 5.13 / V3 6.10.2): G = 1 with the current R, lapses + 1, n unchanged.
// Cards without grades (no state / «знакомится») are returned unchanged. v2: due = now + 10 min; v3: due by schedule.
export function lapseCard(st, nowM, ctx = {}, opts) {
  const o = withOpts(opts);
  if (!hasGrades(st)) return st;
  const { S, D } = review(st, 1, nowM, o);
  const due = o.lapseDue === 'schedule'
    ? schedule({ last: nowM, S, r: ctx.r, examT: ctx.examT, lastStudyStart: ctx.lastStudyStart }, o)
    : nowM + ANTI_FARM_MIN;
  return { ...st, S, D, last: nowM, due, lapses: (st.lapses || 0) + 1, t: nowM, lg: 1 };
}
// A graded bank-question answer (V2 5.12 / V3 6.10). ctx: { K (Π R of its cards, for v3 guess correction), examT,
// lastStudyStart, r }. Returns the whole new question state (both lastOk and lr, and ok).
export function updateQuestion(st, correct, nowM, ctx = {}, opts) {
  const o = withOpts(opts);
  const ever = everCorrect(st);
  const G = gradeQuestion({ correct, everCorrect: ever, K: ctx.K ?? 1 }, o);
  const { S, D } = review(st && st.S > 0 ? st : null, G, nowM, { ...o, newToday: 0 });
  const okNow = correct ? 1 : 0;
  return {
    S, D, last: nowM,
    due: schedule({ last: nowM, S, r: ctx.r, examT: ctx.examT, lastStudyStart: ctx.lastStudyStart }, o),
    n: (st?.n || 0) + 1, wrong: (st?.wrong || 0) + (correct ? 0 : 1), t: nowM,
    lastOk: okNow, lr: okNow, ok: ever || correct ? 1 : 0, G,
  };
}
// Rounding used by both stores before writing: S to 0.001, D to 0.01.
export const roundSD = (st) => (st ? { ...st, S: Math.round(st.S * 1000) / 1000, D: Math.round(st.D * 100) / 100 } : st);

// ------------------------------------------------------------- v1 conversion --
// v1 card [level, due, last, n, wrong, t] → card state; level 0 → null (skipped).
export function fromV1Card(a) {
  if (!Array.isArray(a)) return null;
  const lv = a[0] | 0;
  if (lv < 1 || lv > 6) return null;
  return { S: V1_S[lv], D: 5, last: a[2] || 0, due: a[1] || 0, n: a[3] || 0, lapses: a[4] || 0, t: a[5] || 0, ph: 0, fl: 0, lg: 0 };
}
// v1 question [result, due, n, wrong, t] → question state. ctx: { examT, lastStudyStart, r } for the due of result 1.
// result 1 → S = (n − wrong ≥ 2) ? opts.v1StrongS (v2 7, v3 3) : 3, D = 5, due = schedule(); result 0 → S = 0.3, D = 7, due kept.
export function fromV1Question(a, ctx = {}, opts) {
  const o = withOpts(opts);
  if (!Array.isArray(a)) return null;
  const n = a[2] || 0, wrong = a[3] || 0, t = a[4] || 0;
  if (a[0] === 1) {
    const S = n - wrong >= 2 ? o.v1StrongS : 3;
    return { S, D: 5, last: t, due: schedule({ last: t, S, r: ctx.r, examT: ctx.examT, lastStudyStart: ctx.lastStudyStart }, o),
      n, wrong, t, lastOk: 1, lr: 1, ok: 1 };
  }
  return { S: 0.3, D: 7, last: t, due: a[1] || 0, n, wrong, t, lastOk: 0, lr: 0, ok: n > wrong ? 1 : 0 };
}
