// Glue between the stored state (store.js) and the pure engine (memory.js, model.js, planner.js) — V2 §2.2, 5–10.
// Grading through memory.js, calibration journal (p logged before every bank answer), pace, activity, reserve,
// diagnostic, exams, forecasts («сейчас» and «к экзамену»), recommendation, daily norm, session queue and gain,
// re-planning messages, marginal value; plus the v1 helpers the screens use (cardOptions, interleave, streak, …).
// Events: on('update' | 'busy' | 'norm' | 'msg', fn) → unsubscribe. See js/APP-API.md.
import { D } from './data.js';
import * as store from './store.js';
import { S } from './store.js';
import * as mem from './memory.js';
import * as model from './model.js';
import * as P from './planner.js';
import { now, nowMin, dayKey, parseDay, shuffle, rng, hashStr, pl, fmtDate } from './util.js';

export const LEVELS = mem.LEVELS;
export const KNOW = mem.KNOW;
export const TIER_NAMES = model.TIER_NAMES;
export const SRC = model.SRC;
const DAY = 1440;

// ------------------------------------------------------------------ events --
const handlers = new Map();
export function on(ev, fn) { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev).add(fn); return () => handlers.get(ev).delete(fn); }
function emit(ev, data) { for (const f of handlers.get(ev) || []) { try { f(data); } catch (e) { console.error(e); } } }

// ------------------------------------------------------------------- model --
let M = null;
export const getModel = () => M;
// init(D): builds the exam model once (4.11) after core + questions are loaded, binds it to the store and
// installs the merge/reset hooks. Tier pace: the one fixed at the last re-order (Р37), default pace at first.
export function init(data = D) {
  M = model.init({ core: data.core, cards: data.cards, questions: data.questions }, { pace: S.plan.tierPace || undefined });
  applyTierKeep();
  store.bindModel(M);
  store.hooks.afterMerge = afterMerge;
  store.hooks.afterReset = afterReset;
  invalidate();
  return M;
}
function need() { if (!M) throw new Error('srs.init(D) must be called after loadCore() + loadQuestions()'); return M; }
// Р37: cards started before a re-order by the personal pace keep their tier. The model is rebuilt from S.plan.tierPace
// at every launch, so the kept tiers are stored as overrides S.plan.tierKeep = { cardId: tier } (only started cards
// whose kept tier differs from the tier under the current pace) and re-applied here.
function applyTierKeep() {
  const keep = S.plan.tierKeep;
  if (!M || !keep || typeof keep !== 'object') return;
  const ids = Object.keys(keep).filter((id) => M.cardIdx.has(id) && keep[id] >= 0 && keep[id] <= 3);
  if (!ids.length) return;
  for (const id of ids) M.TIER[M.cardIdx.get(id)] = keep[id];
  model.repace(M, M.pace, { keep: new Set(ids) });
}
const pureTier = (i) => { const yb = M.YB[M.RANK[i]]; const B = model.TIER_BOUNDS; return yb < B[0] ? 0 : yb < B[1] ? 1 : yb < B[2] ? 2 : 3; };

// ------------------------------------------------------------- calibration --
let deltaN = -1;
// Р50: records that calibrated b (6th field 1) are left out of δ.
export const deltaJournal = (j) => (j || []).filter((r) => r[5] !== 1);
// { b, delta, nCal, prelim } — «здравый смысл» b (6.3), δ refitted lazily when cal.n changed (6.4), κ input n_cal.
export function calib() {
  if (S.cal.n !== deltaN) { S.cal.delta = model.fitDelta(deltaJournal(S.cal.j)); deltaN = S.cal.n; }
  return { b: model.fitB(S.cal.bN, S.cal.bOk), delta: S.cal.delta, nCal: S.cal.n || 0, prelim: (S.cal.n || 0) < 30 };
}
// Personal pace (8.2), seconds, with sample counts.
export const pace = () => model.paceOf(S.pace);
export const costs = () => P.costsOf(pace());

// ---------------------------------------------------------------- calendar --
// cal({ exam, examTime, off, nowMs }) → planner.calendar with the settings (or the given preview values).
// The consolidation phase of the current exam date is anchored (S.plan.phase = { exam, from }) when the date is first
// seen, so the phase does not creep (see planner.calendar). Previews (other dates) use the formula K(N) of Р6.
export function cal(o = {}) {
  const exam = o.exam !== undefined ? o.exam : S.set.exam;
  const nowMs = o.nowMs ?? now();
  return P.calendar({ now: nowMs, exam, examTime: o.examTime ?? S.set.examTime, off: o.off ?? S.set.off,
    consolidationFrom: exam && exam === S.set.exam ? phaseAnchor(nowMs) : null });
}
function phaseAnchor(nowMs) {
  const ex = S.set.exam;
  if (!ex) return null;
  if (S.plan.phase && S.plan.phase.exam === ex) return S.plan.phase.from;
  const c0 = P.calendar({ now: nowMs, exam: ex, examTime: S.set.examTime, off: S.set.off });
  if (c0.status !== 'plan' || c0.Nreal > P.MAX_DAYS) return null;
  const from = P.calDayKey(c0, c0.N - c0.K);
  S.plan.phase = { exam: ex, from };
  store.save();
  return from;
}
// Memory context for a grade now: final wave (5.9) only with a real exam date ahead.
function memCtx(c = cal()) {
  const plan = c.status === 'plan' || c.status === 'today';
  return { examT: plan ? c.examTmin : null, lastStudyStart: plan ? c.lastStudyStart : null, r: S.set.ret };
}

// ---------------------------------------------------------- snapshot, base --
let snapCache = null;
const stateKey = () => `${S.id}:${S.rev}`;
const reserveSet = () => new Set(S.res?.ids || []);
export function invalidate() { snapCache = null; nowCache = null; }
// Snapshot of the current state for the planner (9.2), cached per state revision, day and calendar.
export function snapshotNow(c = cal()) {
  const key = `${stateKey()}|${c.todayKey}|${c.N}|${c.examT}|${c.off.join('')}`;
  if (snapCache && snapCache.key === key) return snapCache.snap;
  const snap = P.snapshot(need(), { card: store.card, q: store.question, reserve: reserveSet(), newToday: store.newToday() }, c);
  snapCache = { key, snap };
  return snap;
}
const examDoneToday = () => S.runs.some((r) => r.done !== false && (r.kind === 'mock' || r.kind === 'ctl') && r.mode !== 'train' && (r.at || 0) >= cal().today0);
// base({ exam, examTime, off, snap, spentToday, extraToday }) → planner base for the current state (or a preview).
export function base(o = {}) {
  const c = o.cal || cal(o);
  const snap = o.snap || snapshotNow(c);
  const k = calib();
  return P.makeBase({
    M: need(), snap, cal: c, costs: costs(), b: k.b, delta: k.delta, nCal: k.nCal, r: S.set.ret,
    spentToday: o.spentToday ?? store.spentToday(), extraToday: o.extraToday ?? (S.plan.extra[c.todayKey] || 0),
    reserveN: S.res ? S.res.ids.length : 90, refill: true, examDoneToday: o.examDoneToday ?? examDoneToday(),
    key: o.key ?? `${stateKey()}${o.snap ? ':s' : ''}`,
  });
}

// ----------------------------------------------------------------- levels --
export const card = store.card;
export const question = store.question;
export const level = (id) => mem.levelOf(store.card(id));
export const isKnown = (id) => level(id) >= KNOW;
export const tierOf = (id) => { const i = need().cardIdx.get(id); return i == null ? 3 : M.TIER[i]; };
export const yieldOf = (id) => { const i = need().cardIdx.get(id); return i == null ? 0 : M.Y[i]; };
export const cardR = (id, t = nowMin()) => mem.cardR(store.card(id), t);

// ---------------------------------------------------------------- grading --
const introMs = new Map();             // card id → ms of its introduction in this tab (pace «знакомство + первый вопрос»)
const isSignId = (id) => (D.card.get(id)?.k === 'sg') || String(id).startsWith('sg:');
const clip = (ms) => Math.min(Math.max(0, ms || 0), 60000);
// Card role for the norm counters: 'fresh' (new / «знакомится»), 'rev' (due, Р35), 'early' (not yet due).
function cardRole(st, t) {
  if (!mem.hasGrades(st)) return 'fresh';
  const c = cal();
  return P.isDueForNorm(st, t, c.today0 + DAY) ? 'rev' : 'early';
}
function countDone(role, n = 1) {
  const td = S.plan.today;
  if (!td || td.day !== dayKey()) return;
  td.done ||= { fresh: 0, rev: 0, err: 0, q: 0, early: 0, exam: 0 };
  td.done[role] = (td.done[role] || 0) + n;
}
// introduce(id, ms): introduction shown (5.7) — «знакомится» state (ph = 1), counted as a new card of today.
// ms — time on the introduction screen (goes into the day's clean time). Returns the state.
export function introduce(id, ms = 0) {
  const prev = store.card(id);
  introMs.set(id, clip(ms));
  if (prev) { store.logActivity({ sec: clip(ms) / 1000 }); return prev; }
  const st = mem.introduceCard(nowMin());
  store.setCard(id, st);
  store.logActivity({ sec: clip(ms) / 1000, fresh: 1 });
  return st;
}
// gradeCard(id, correct, ms, chosenId, { again }) — card answer (5.6): G via memory.gradeOf, FSRS update with the
// overload factor (Р48) and the final wave (5.9), confusions (v1), pace (8.1), activity (10.4), norm counters.
// again: a repeat of a card that was wrong earlier in this session (no pace sample).
// Returns { G, before, after, levelBefore, levelAfter, role, fresh }.
export function gradeCard(id, correct, ms = 0, chosen = null, { again = false } = {}) {
  const t = nowMin();
  const prev = store.card(id);
  const fresh = !prev;
  const introduced = !!prev && mem.isIntro(prev);
  const sign = isSignId(id);
  const G = mem.gradeOf({ correct, ms, sign, R: mem.cardR(prev, t), fresh, introduced });
  const c = cal();
  const role = cardRole(prev, t);
  let newBefore = store.newToday();
  if (introduced && (prev.t || 0) >= c.today0) newBefore = Math.max(0, newBefore - 1);
  const after = mem.updateCard(prev, G, t, { ...memCtx(c), newToday: newBefore });
  store.setCard(id, { ...after, t });
  if (!correct && chosen && chosen !== id) store.confuse(id, chosen);
  // pace: new card = introduction + first question; review = answer of a learned card (not a repeat after a mistake)
  if (!again && ms > 0) {                                  // no timing (ms = 0) → no pace sample
    if (!mem.hasGrades(prev)) store.addPace(sign ? 'nS' : 'nT', model.paceSample((introMs.get(id) || 0) + ms));
    else if (t - prev.last >= 10) store.addPace(sign ? 'rS' : 'rT', model.paceSample(ms));
  }
  introMs.delete(id);
  store.logActivity({ answer: 1, sec: clip(ms) / 1000, fresh: fresh ? 1 : 0, rev: mem.hasGrades(prev) ? 1 : 0 });
  if (!again) countDone(role);
  return { G, before: prev, after, levelBefore: mem.levelOf(prev), levelAfter: mem.levelOf(after), role, fresh };
}
// predictQuestion(qid, t) → { p (raw, before δ), K, Dq, first (never shown), bElig } — call when the question is shown
// (6.4: the journal gets the p predicted before the answer).
export function predictQuestion(qid, t = nowMin()) {
  const pr = model.predictQ(need(), String(qid), { c: store.card, q: store.question }, t, calib().b);
  return { ...pr, first: !store.everSeen(qid), bElig: !store.question(qid) && model.bEligible(pr.K, pr.Dq) };
}
// answerQuestion(qid, correct, { src, ms, pred, mode }) — a bank question answered in a session / training / train-mode
// test / diagnostic: journal [p, ok, first, t, src] (p from pred or computed now, before the update), b counters
// (first answers with K < 0.1 and Dq = 0), memory update (5.12) + demotion of linked cards (5.13, Р25) unless
// src = diag (Р9), seen bit, pace q (not in exam mode), activity. Returns { G, p, first, role }.
export function answerQuestion(qid, correct, { src = SRC.session, ms = 0, pred = null, mode = 'train' } = {}) {
  qid = String(qid);
  const t = nowMin();
  const pr = pred || predictQuestion(qid, t);
  const prev = store.question(qid);
  const role = prev && !prev.lastOk ? 'err' : 'q';
  // Р50: a first answer with K < 0.1 and Dq = 0 calibrates «здравый смысл» b; marked with a 6th field 1 it stays in
  // n_cal and the calibration chart but not in δ — otherwise b and δ absorb the same evidence twice.
  const isB = !!(pr.first && pr.bElig !== false && !prev && model.bEligible(pr.K, pr.Dq));
  const rec = model.journalEntry(pr.p, correct, pr.first, t, src);
  if (isB) rec.push(1);
  store.addCal(rec);
  if (isB) store.addB(correct);
  let G = null;
  if (src !== SRC.diag) G = applyQuestion(qid, correct, t);
  store.markSeen(qid);
  if (mode !== 'exam' && ms > 0) store.addPace('q', model.paceSample(ms));
  store.logActivity({ answer: 1, sec: clip(ms) / 1000, q: 1 });
  if (src === SRC.session) countDone(role);
  return { G, p: pr.p, first: pr.first, role };
}
// memory part of a bank answer: FSRS state of the question + G = 1 for linked learned cards after a mistake.
function applyQuestion(qid, correct, t, c = cal()) {
  const prev = store.question(qid);
  const next = mem.updateQuestion(prev, correct, t, memCtx(c));
  store.setQuestion(qid, { ...next, t });
  if (!correct) {
    for (const cid of D.q.get(qid)?.c || model.qCardIds(M, qid)) {
      const st = store.card(cid);
      if (!mem.hasGrades(st)) continue;
      store.setCard(cid, { ...mem.lapseCard(st, t, memCtx(c)), t });
    }
  }
  return next.G;
}
// v1-compatible name: gradeQuestion(qid, ok, opts) = answerQuestion with src «test» unless given.
export const gradeQuestion = (qid, ok, opts = {}) => answerQuestion(qid, ok, { src: SRC.test, ...opts });

// ----------------------------------------------------------------- reserve --
// 7.1: chosen once (end of onboarding step 4 or first refresh), deterministic by S.id.
export function ensureReserve() {
  if (S.res && Array.isArray(S.res.ids)) return S.res;
  const ids = model.selectReserve(need(), { id: S.id, seen: (q) => store.everSeen(q) });
  S.res = { ids, seed: S.id, at: nowMin(), used: [], burned: [], ctl: 0, t: nowMin() };
  store.save();
  return S.res;
}
export const reserveIds = () => (S.res ? S.res.ids.slice() : []);
export const inReserve = (qid) => !!S.res && S.res.ids.includes(String(qid));
export const reserveCount = (qids) => { const r = reserveSet(); return (qids || []).filter((q) => r.has(String(q))).length; };
// 7.4: burn the reserve questions of a fixed test at its start; returns the burned ids. The replacements never come
// from the test itself: its other questions are not seen yet at this moment (startExam marks the whole test seen after
// the predictions, so that the burned questions keep «первый раз» = 1 in the journal, 6.4).
export function burnForTest(qids) {
  if (!S.res) return [];
  const all = (qids || []).map(String);
  const want = all.filter((q) => S.res.ids.includes(q));
  if (!want.length) return [];
  const r = model.burnReserve(M, S.res.ids, want, {
    seen: (q) => store.everSeen(q), seed: S.id, n0: S.res.used.length + S.res.burned.length, exclude: [...S.res.used, ...S.res.burned, ...all],
  });
  S.res.ids = r.ids; S.res.burned = [...new Set([...S.res.burned, ...r.burned])]; S.res.t = nowMin();
  store.save(); invalidate();
  return r.burned;
}
// 7.3: control exam availability and composition.
export const controlAvailable = () => ({ ok: !!S.res && S.res.ids.length >= 30, n: S.res ? S.res.ids.length : 0 });
// Takes 30 reserve questions for a control exam: they move to `used`, ctl += 1, the reserve is refilled to 90.
export function takeControl() {
  ensureReserve();
  if (S.res.ids.length < 30) return null;
  const qids = model.selectControl(M, S.res.ids, { seed: `${S.id}:ctl:${S.res.ctl}` });
  const take = new Set(qids);
  S.res.ids = S.res.ids.filter((q) => !take.has(q));
  S.res.used = [...S.res.used, ...qids];
  S.res.ctl += 1;
  store.markSeen(qids);
  const r = model.refillReserve(M, S.res.ids, {
    seen: (q) => store.everSeen(q), seed: S.id, n0: S.res.used.length + S.res.burned.length, exclude: [...S.res.used, ...S.res.burned],
  });
  S.res.ids = r.ids; S.res.t = nowMin();
  store.save(); invalidate();
  return qids;
}

// -------------------------------------------------------- diagnostic, mock --
// 7.6: 20 questions of the starting diagnostic (deterministic by S.id; not reserve, never seen, ≤ 1 per card).
export function diagQuestions() {
  ensureReserve();
  return model.selectDiagnostic(need(), { id: S.id, reserve: S.res.ids, seen: (q) => store.everSeen(q) });
}
export const diagDone = () => !!S.diag;
// Р13: 30 places by w_ch (systematic sampling), inside a chapter ∝ 1 + f_q, never reserve questions.
export function mockQuestions(rand = Math.random) {
  return model.selectMock(need(), { rand, exclude: reserveSet() });
}

// ------------------------------------------------------------------- exams --
// Journal source of a test (6.4).
export function srcOfRun(src, kind) {
  if (src === 'diag' || kind === 'diag') return SRC.diag;
  if (src === 'mock' || kind === 'mock') return SRC.mock;
  if (src === 'ctl' || kind === 'ctl') return SRC.ctl;
  if (String(src).startsWith('stage:')) return SRC.session;
  return SRC.test;
}
// startExam({ src, kind, mode, qids }) → extra run fields { qs, p, pk, exp, burned }: fixed tests burn their reserve
// questions (7.4); exam mode stores p of every question at the start (run.p = {qid: p1000}, run.pk = {qid: 1 first |
// 2 b-eligible}) and the expected mistakes exp = Σ(1 − p_cal) (11.8.2); all questions are marked seen.
export function startExam({ src, kind, mode = 'exam', qids }) {
  qids = (qids || []).map(String);
  const out = { qs: qids, burned: [] };
  if (kind === 'test' || D.test?.has?.(src)) out.burned = burnForTest(qids);
  if (mode === 'exam') {
    const t = nowMin(), { delta } = calib();
    out.p = {}; out.pk = {};
    let exp = 0;
    for (const q of qids) {
      const pr = predictQuestion(q, t);
      out.p[q] = Math.round(pr.p * 1000);
      out.pk[q] = (pr.first ? 1 : 0) | (pr.bElig ? 2 : 0);
      exp += 1 - model.calP(pr.p, delta);
    }
    out.exp = Math.round(exp * 10) / 10;
  }
  store.markSeen(qids);
  store.save();
  return out;
}
// finishExam(run): run = v1 record + fields of startExam; ans: {qid: chosen}, correct(qid) → boolean.
// Exam mode: grades answered questions (5.12–5.13), journal for all (unanswered = wrong, 5.12), b counters, time
// min(dur, 30 min) into the norm (10.4). Train mode: per-answer work was done by answerQuestion; only the run is saved.
// Diagnostic: S.diag. Returns { score, total, errors, expected }.
export function finishExam(run, correct) {
  const t = nowMin();
  const src = srcOfRun(run.src, run.kind);
  let score = 0, answered = 0;
  for (const q of run.qs) {
    const has = run.ans && run.ans[q] != null;
    const ok = has && !!correct(q);
    if (ok) score++;
    if (has) answered++;
    if (run.mode === 'exam') {
      const p = run.p && run.p[q] != null ? run.p[q] / 1000 : predictQuestion(q, t).p;
      const fl = run.pk ? run.pk[q] || 0 : 0;
      const isB = !!((fl & 1) && (fl & 2) && !store.question(q));   // Р50
      const rec = model.journalEntry(p, ok, fl & 1, t, src);
      if (isB) rec.push(1);
      store.addCal(rec);
      if (isB) store.addB(ok);
      if (has && src !== SRC.diag) applyQuestion(q, ok, t);
    }
  }
  const total = run.qs.length;
  if (run.mode === 'exam') {
    const sec = Math.min(run.dur || 0, 1800);
    store.logActivity({ answer: answered, sec, q: answered, examSec: sec });
    if (run.kind === 'mock' || run.kind === 'ctl') countDone('exam');
  }
  const rec = { ...run, score, total, done: true, at: run.at || t };
  store.addRun(rec);
  if (src === SRC.diag) finishDiag(rec, score, total);
  store.save(true);
  invalidate();
  return { score, total, errors: total - score, expected: run.exp ?? null };
}
// 7.6: the diagnostic result (b, journal records were written per answer).
export function finishDiag(run, ok, n) {
  if (!S.diag) S.diag = { at: nowMin(), n, ok, run: run.id };
  store.save(true);
  recDirty = true;
}

// ---------------------------------------------------------------- forecasts --
let nowCache = null;
// «Если бы экзамен был сегодня» (6.7): { p, lo, hi, errors, A, byCh, Ach, errCh, nCal, prelim, shown {p, lo, hi} }.
export function forecastNow() {
  const t = nowMin(), key = `${stateKey()}|${t}`;
  if (nowCache && nowCache.key === key) return nowCache.v;
  const { R, DQ } = model.stateArrays(need(), { c: store.card, q: store.question }, t);
  const k = calib();
  const acc = model.accuracy(M, R, DQ, { b: k.b, delta: k.delta });
  const pp = model.passProb(acc.A, k.nCal);
  const v = { ...pp, A: acc.A, byCh: acc.byCh, Ach: acc.Ach, errCh: acc.errCh, nCal: k.nCal, prelim: k.prelim, shown: model.pctRange(pp) };
  nowCache = { key, v };
  return v;
}
// Minutes a day used by the plan: «Как рекомендовано» → today's recommendation (cache), «Своё» → S.set.min.
export function minutesPlanned() {
  if (S.set.minMode === 'fixed') return S.set.min;
  return recState?.rec ?? store.readCache()?.rec?.rec ?? S.set.min;
}
// Plan forecast «к экзамену» (6.7) for the current state: planner.planAt with the monotone envelope hint.
// Returns null when there is no plan (no date, date passed, exam today, no study days → use forecastNow, 6.8.3).
export function planForecast({ m = minutesPlanned() } = {}) {
  const c = cal();
  if (c.status !== 'plan' || c.noStudy) return null;
  const b = base({ cal: c });
  const pts = recState && recState.key === recKey(c) ? recState.points : null;
  return P.planAt(b, m, { points: pts });
}

// ------------------------------------------------------------ recommendation --
let recState = null, recDirty = false;
function recKey(c = cal()) {
  return [c.todayKey, S.set.exam, S.set.examTime, c.off.join(''), S.set.ret, S.diag?.at || 0, S.imp?.v1?.at || 0, S.id, c.K].join('|');
}
// Today's recommendation if computed: { key, day, points, Pmax, rec, short } (from memory or dgt2.cache).
export function recommendation() {
  const k = recKey();
  if (recState && recState.key === k && !recDirty) return recState;
  const cache = store.readCache();
  if (cache?.rec && cache.rec.key === k && !recDirty) { recState = cache.rec; return recState; }
  return null;
}
// computeRecommendation({ signal, preview }) — 9.6 in the background (yields to the UI). preview: { exam, examTime, off }
// for onboarding steps 3–4 (not cached). Returns { points, Pmax, rec, short, recPlan, key } or null if aborted.
export async function computeRecommendation({ signal = null, preview = null } = {}) {
  const c = preview ? cal(preview) : cal();
  if (c.status !== 'plan' || c.noStudy) return null;
  const b = base({ cal: c, spentToday: preview ? 0 : undefined, key: preview ? previewKey() : undefined });
  const r = await P.recommend(b, { signal });
  if (!r) return null;
  const out = { key: recKey(c), day: c.todayKey, points: r.points, Pmax: r.Pmax, rec: r.rec, short: r.short, recPlan: r.recPlan };
  if (!preview) {
    recState = out; recDirty = false;
    const cache = store.readCache() || {};
    store.writeCache({ ...cache, day: c.todayKey, rec: { key: out.key, day: out.day, points: out.points, Pmax: out.Pmax, rec: out.rec, short: out.short } });
  }
  return out;
}
// previewPlan({ exam, examTime, off }, m) — onboarding step 4 / «План» (≤ 100 ms with memo): plan for m minutes.
// points: the day's curve (recommend().points) — the monotone envelope Р15 (more minutes never give a lower chance).
export function previewPlan(preview, m, points = null) {
  const c = cal(preview);
  if (c.status !== 'plan' || c.noStudy) return null;
  return P.planAt(base({ cal: c, spentToday: 0, key: previewKey() }), m, { points });
}
// Memo key of previews: the learning content, not S.rev (settings saved during onboarding must not drop the cache).
const previewKey = () => `${S.id}:pv:${Object.keys(S.c).length}:${Object.keys(S.q).length}:${S.cal.n || 0}:${store.seenCount()}`;

// ------------------------------------------------------------------ norm --
// Р29: the norm is recomputed when the day, the minutes setting, the days, r or the exam change (in «Как рекомендовано»
// a new recommendation re-fixes it only before the first answer of the day). Not the session length (9.9 lists it):
// it does not enter the plan, so a re-fix only re-planned the rest of a day already being worked on — a session
// that finished all the day's quotas came back as «осталось ≈ 2 мин · 6 новых»; the sheet promises «Норма дня от
// этого не меняется».
const normKey = (c) => [c.todayKey, S.set.minMode, S.set.minMode === 'fixed' ? S.set.min : 'rec', c.off.join(''), S.set.ret,
  S.set.exam, S.set.examTime, S.plan.extra[c.todayKey] || 0].join('|');
// Fix today's norm from a plan (9.9, Р29). reason: for the 'norm' event.
function fixNorm(plan, c, m, reason) {
  const td = P.normFromPlan(plan, { spentToday: store.spentToday(), dayKey: c.todayKey, nowMin: nowMin(), m });
  td.key = normKey(c);
  td.consolidation = c.N > 0 && 0 >= c.N - c.K;
  td.practice = !!c.practice[0];
  td.off = !!c.todayOff;
  S.plan.today = td;
  store.save();
  emit('norm', { reason, today: td });
  return td;
}
// Today's norm with live progress: { ...S.plan.today, spent, leftSec, done, examPending, chips } or null (no plan).
export function normStatus() {
  const td = S.plan.today;
  if (!td || td.day !== dayKey()) return null;
  const spent = store.spentToday();
  const left = P.remainingQuotas(td);
  const examPending = !!td.exam && !examDoneToday();
  const leftSec = Math.max(0, td.normSec - spent);
  let queueEmpty = false;
  if (spent >= 0.5 * td.normSec && spent < td.normSec) queueEmpty = sessionQueue({ budgetSec: Math.max(leftSec, 600) }).items.length === 0;
  return {
    ...td, spent, leftSec, left, examPending, queueEmpty, done: P.normDone(td, spent, queueEmpty),
    chips: { rev: left.rev, fresh: left.fresh, err: left.err, q: left.q, early: left.early, exam: examPending ? td.exam : null },
  };
}
// Extra minutes today (9.8): «Сегодня могу больше», accepted catch-up («Взять {M}» → extra = M − m), «Ещё 10 минут».
// refix: recompute the norm (Р29 allows it for these actions).
export function addExtra(min, { refix = true, set = false } = {}) {
  const k = dayKey();
  S.plan.extra[k] = Math.max(0, set ? min : (S.plan.extra[k] || 0) + min);
  store.save();
  if (refix) { const c = cal(); const m = minutesPlanned(); const plan = c.status === 'plan' && !c.noStudy ? planForecast({ m }) : null; if (plan) fixNorm(plan, c, m, 'extra'); }
}

// ---------------------------------------------------------------- sessions --
// Queue view of the state for planner.buildNormQueue.
function queueState(c = cal(), td = S.plan.today) {
  return {
    M: need(), card: store.card, q: store.question, costs: costs(), newToday: store.newToday(), reserve: reserveSet(),
    L: td?.L ?? 1, examTmin: c.status === 'plan' || c.status === 'today' ? c.examTmin : nowMin() + 30 * DAY,
    endOfDay: c.today0 + DAY, practice: !!(c.practice && c.practice[0]), intro: S.set.intro !== false,
  };
}
// Budget of the next session (9.11): min(session length, norm left), at least 3 min; «до конца нормы» = norm left.
export function sessionBudget() {
  const td = S.plan.today, spent = store.spentToday();
  const left = td ? Math.max(0, td.normSec - spent) : 600;
  const len = (S.set.sess || 0) * 60;
  return Math.max(P.MIN_SESSION_SEC, len ? Math.min(len, left || len) : left);
}
// sessionQueue({ budgetSec, extra, chapter, warmup }) → planner.buildNormQueue result { items, rev, err, fresh, bank,
// early, sec, left }. extra: «Ещё 10 минут» / «Всё равно позаниматься» (quotas of day 0 of optimise with cap0 = budget);
// chapter: «Тренировать» (Р41); warmup: exam-day warm-up.
export function sessionQueue({ budgetSec = sessionBudget(), extra = false, chapter = null, warmup = false } = {}) {
  const c = cal(), td = S.plan.today && S.plan.today.day === c.todayKey ? S.plan.today : null;
  let left = null;
  if (extra) {
    const b = c.status === 'plan' && !c.noStudy ? base({ cal: c }) : null;
    const d0 = b ? P.optimise(b, minutesPlanned(), { cap0: budgetSec }).days[0] : null;
    left = d0 ? { fresh: d0.fresh, q: d0.q, early: d0.early } : { fresh: Math.floor(budgetSec / 30), q: Math.floor(budgetSec / 60), early: 0 };
  } else if (!td) left = { fresh: Math.floor(budgetSec / 40), q: Math.floor(budgetSec / 90), early: 0 };
  return P.buildNormQueue({ budget: budgetSec, now: nowMin(), today: td, st: queueState(c, td), extra, left, chapter, warmup });
}
let active = null;
export const activeSession = () => active;
// beginSession({ kind, budgetSec, extra, chapter, warmup, title }) — 9.11/9.14: builds the queue and keeps what the
// session gain needs (snapshot, spent time and P_now at the start). Kept in memory (as v1).
export function beginSession(o = {}) {
  const c = cal();
  const budgetSec = o.budgetSec ?? (o.extra || o.chapter || o.warmup ? 600 : sessionBudget());
  const q = sessionQueue({ budgetSec, extra: !!o.extra, chapter: o.chapter || null, warmup: !!o.warmup });
  const planned = c.status === 'plan' && !c.noStudy;
  active = {
    id: now().toString(36), kind: o.kind || (o.chapter ? 'chapter' : o.extra ? 'extra' : o.warmup ? 'warmup' : 'norm'),
    title: o.title || null, chapter: o.chapter || null, budgetSec, items: q.items, queue: q, startedAt: now(),
    spentBefore: store.spentToday(), baseBefore: planned ? base({ cal: c }) : null, pNowBefore: forecastNow().p,
    m: minutesPlanned(),
  };
  return active;
}
// Clean seconds of the active session so far (for the time progress bar).
export const sessionSpent = (s = active) => (s ? Math.max(0, store.spentToday() - s.spentBefore) : 0);
// endSession(session) → { gain, gainPP (number | null), after, skip, pNowBefore, pNowAfter, errors (expected at the exam),
// fc, norm, buckets {tomorrow, week, later} } — 9.14 counterfactual gain (Р19).
export function endSession(s = active, seenIds = []) {
  if (!s) return null;
  const c = cal();
  const pNowAfter = forecastNow().p;
  let g = null;
  if (s.baseBefore && c.status === 'plan' && !c.noStudy) {
    const m0 = (c.todayOff ? 0 : s.m) + (S.plan.extra[c.todayKey] || 0);
    // the counterfactual uses today's calibration (b, δ, κ) and pace: the session's answers also refit δ, and that
    // shift is not «вклад подхода» — only the learning differs between «after» and «skip» (Р19)
    const k = calib(), bb = s.baseBefore;
    const before = P.makeBase({ M: need(), snap: bb.snap, cal: bb.cal, costs: costs(), b: k.b, delta: k.delta, nCal: k.nCal, r: S.set.ret,
      spentToday: s.spentBefore, extraToday: bb.extraToday, reserveN: bb.reserveN, refill: bb.refill, examDoneToday: bb.examDoneToday, key: `${s.id}:before` });
    g = P.sessionGain({ baseAfter: base({ cal: c }), baseBefore: before, m: s.m, capRemainingNow: m0 * 60 - store.spentToday() });
  }
  const t = nowMin(), buckets = { tomorrow: 0, week: 0, later: 0 };
  for (const id of new Set(seenIds)) {
    const st = store.card(id);
    if (!st) continue;
    const dd = st.due - t;
    if (dd <= DAY * 1.5) buckets.tomorrow++; else if (dd <= DAY * 7.5) buckets.week++; else buckets.later++;
  }
  if (s === active) active = null;
  return {
    gain: g ? g.gain : 0, gainPP: g ? P.deltaPP(g.gain) : null, after: g ? g.after : pNowAfter, skip: g ? g.skip : null,
    pNowBefore: s.pNowBefore, pNowAfter, errors: g ? g.plan.errors : forecastNow().errors, fc: g ? g.plan : null,
    norm: normStatus(), buckets,
  };
}
export function dropSession() { active = null; }

// --------------------------------------------------------- marginal value --
// 9.13: «Ещё 10 мин: +0,4 п.п. к шансу» → { delta, pp (one decimal, floor) | null when < 0.05 п.п. }.
export function marginalToday(extraSec = 600) {
  const c = cal();
  if (c.status !== 'plan' || c.noStudy) return { delta: 0, pp: null };
  const d = P.marginal(base({ cal: c }), minutesPlanned(), extraSec);
  return { delta: d, pp: P.deltaPP(d) };
}

// ------------------------------------------------------- re-planning texts --
const WD_ACC = ['В воскресенье', 'В понедельник', 'Во вторник', 'В среду', 'В четверг', 'В пятницу', 'В субботу'];
// «45 мин» / «2 ч 15 мин» / «2 ч» (12)
export function fmtMin(min) {
  min = Math.max(0, Math.round(min));
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
}
// «Вчера» / «В пятницу» (≤ 6 days ago) / «23 декабря» (12.5)
export function dayWord(key, today = dayKey()) {
  const days = Math.round((parseDay(today) - parseDay(key)) / 86400000);
  if (days === 1) return 'Вчера';
  if (days <= 6) return WD_ACC[parseDay(key).getDay()];
  return fmtDate(parseDay(key));
}
const pctS = (p) => `${model.pct(p)}%`;
// Text of a planner.replanMessage result (12.5). Returns { text, more, actions: [{label, act, c}] }.
export function msgText(msg, m = minutesPlanned()) {
  if (!msg) return null;
  const w = msg.what || {};
  if (msg.kind === 'gain') return { text: `${dayWord(msg.day)} вы сделали больше нормы → прогноз вырос с ${pctS(msg.before)} до ${pctS(msg.now)}`, actions: [] };
  let head;
  if (w.days) head = `Пропущено ${pl(w.days, ['день', 'дня', 'дней'])}`;
  else if (w.skip) head = `${dayWord(w.skip)} занятий не было`;
  else head = `${dayWord(w.short)} не хватило ${fmtMin(Math.max(1, Math.ceil(w.miss / 60)))}`;
  const drop = `${head} → прогноз снизился с ${pctS(msg.before)} до ${pctS(msg.now)}.`;
  if (msg.kind === 'catchUp') {
    return { text: `${drop} Чтобы вернуть, сегодня ${fmtMin(msg.c)}`, actions: [{ label: 'Обычная норма', act: 'close' }, { label: `Взять ${fmtMin(msg.c)}`, act: 'take', c: msg.c }] };
  }
  if (msg.kind === 'cut') {
    const cut = msg.cut > 0 ? ` В ваши ${fmtMin(m)} маршрут сокращён на ${pl(msg.cut, ['карточку', 'карточки', 'карточек'])}${msg.tier != null ? ` из «${model.TIER_NAMES[msg.tier]}»` : ''}` : '';
    return {
      text: `${drop}${cut}`, more: { link: 'Сегодня могу больше', text: `Чтобы вернуть, сегодня ${fmtMin(msg.c)}` },
      actions: [{ label: `Взять ${fmtMin(msg.c)}`, act: 'take', c: msg.c }],
    };
  }
  const tail = msg.daily != null ? ` Чтобы вернуть, нужно ${fmtMin(msg.daily)} в день до экзамена` : ' Вернуть прежний прогноз уже нельзя';
  return { text: `${drop}${tail}`, actions: [{ label: 'Открыть план', act: 'plan' }] };
}
function computeMsg(c, b, m, fc) {
  let msg = P.replanMessage({
    hist: S.hist, today: c.todayKey, off: c.off, fc, minMode: S.set.minMode,
    catchUp: (target) => P.catchUp(b, m, target),
    catchUpDaily: (target) => P.catchUpDaily(b, target),
    cutTierOf: (bn, nn) => P.cutTier(M, bn, nn),
  });
  let tx = msgText(msg, m);
  const mv = phaseMoved();
  if (mv) {
    const learn = Math.max(0, c.N - c.K);
    const head = `Закрепление перенесено на ${fmtDate(parseDay(S.plan.phase.from))}: ещё ${pl(learn, ['день', 'дня', 'дней'])} учим новое — так шанс к экзамену выше (${pctS(mv.pa)} → ${pctS(mv.pf)}).`;
    tx = tx ? { ...tx, text: `${head} ${tx.text}` } : { text: head, actions: [{ label: 'Открыть план', act: 'plan' }] };
    msg = msg || { kind: 'phase' };
  }
  S.plan.msg = msg ? { day: c.todayKey, kind: msg.kind, text: tx.text, c: msg.c ?? null, closed: false, data: msg, more: tx.more || null, actions: tx.actions } : { day: c.todayKey, kind: null, text: '', c: null, closed: true };
  store.save();
  emit('msg', S.plan.msg);
  return S.plan.msg;
}
// The day's re-planning banner (9.12) if open: S.plan.msg of today with closed = false, else null.
export const planMessage = () => (S.plan.msg && S.plan.msg.day === dayKey() && !S.plan.msg.closed && S.plan.msg.kind ? S.plan.msg : null);
export function closeMessage() { if (S.plan.msg) { S.plan.msg.closed = true; store.save(); } }
// «Взять {M}»: extra[today] = M − m, the norm is recomputed; returns the toast «Сегодня {M} — прогноз вернётся к {P}%».
export function takeCatchUp(c) {
  const m = minutesPlanned();
  addExtra(Math.max(0, c - m), { set: true });
  closeMessage();
  const before = S.plan.msg?.data?.before;
  return before != null ? `Сегодня ${fmtMin(c)} — прогноз вернётся к ${pctS(before)}` : `План пересчитан: норма на сегодня ${fmtMin(c)}`;
}

// ------------------------------------------------------------------ refresh --
let gen = 0, busy = null, lastRes = null, histAt = 0;
// Last computed results: { now, fc, rec, norm, msg, status, at } (null before the first refresh). fc may come from
// dgt2.cache with stale: true while a refresh runs (6.8.2 «обновляется…»).
export function lastResult() {
  if (lastRes) return lastRes;
  const cache = store.readCache();
  if (cache && cache.day === dayKey() && cache.fc) return { fc: { ...cache.fc, stale: true }, rec: cache.rec || null, stale: true };
  return null;
}
// idle(): resolves when background computations are finished (14.2.1).
export const idle = () => (busy ? busy.then(() => undefined, () => undefined) : Promise.resolve());
// refresh({ today, force }) — 2.5 / 9.12 / 9.15: recommendation (once a day / on plan changes), plan forecast, fixed norm
// (Р29), hist (≤ every 30 s), re-planning message once a day (today: true — called by «Сегодня»). Background, cancellable:
// a newer call supersedes an older one. Emits 'busy' and 'update'. Resolves with lastResult().
export function refresh(opts = {}) {
  const my = ++gen;
  const signal = { get aborted() { return my !== gen; } };
  emit('busy', true);
  const p = doRefresh(opts, signal).catch((e) => { console.error(e); return lastRes; }).finally(() => { if (my === gen) { busy = null; emit('busy', false); } });
  busy = p;
  return p;
}
async function doRefresh({ today = false, force = false } = {}, signal) {
  need();
  let c = cal();
  dailyMaintenance(c);
  if (S.set.onboarded && checkPhase(c)) c = cal();
  if (S.set.onboarded) ensureReserve();
  const pNow = forecastNow();
  const res = { now: pNow, fc: null, rec: null, norm: null, msg: null, status: c.status, noStudy: c.noStudy, N: c.N, K: c.K, at: nowMin() };
  if (c.status !== 'plan' || c.noStudy || !S.set.exam) {
    res.fc = { ...pNow, asNow: true };
    lastRes = res; emit('update', res);
    return res;
  }
  let rec = force ? null : recommendation();
  if (!rec) {
    rec = await computeRecommendation({ signal });
    if (signal.aborted) return lastRes;
  }
  res.rec = rec;
  const m = minutesPlanned();
  const b = base({ cal: c });
  const plan = P.planAt(b, m, { points: rec?.points });
  if (signal.aborted) return lastRes;
  const td = S.plan.today;
  const noWorkToday = store.dayStats().answers === 0;
  if (!td || td.day !== c.todayKey || td.key !== normKey(c)) fixNorm(plan, c, m, !td || td.day !== c.todayKey ? 'day' : 'settings');
  else if (td.m !== m && noWorkToday) fixNorm(plan, c, m, 'rec');          // new recommendation before the first session
  res.norm = normStatus();
  res.fc = { p: plan.p, lo: plan.lo, hi: plan.hi, errors: plan.errors, A: plan.A, byCh: plan.byCh, Ach: plan.Ach, errCh: plan.errCh,
    L: plan.L, bs: plan.bs, m, learnSetN: plan.learnSetN, learnedNew: plan.learnedNew, minutes: plan.minutes, days: plan.days, shown: model.pctRange(plan), envFrom: plan.envFrom ?? null };
  // hist[today] = [now1000, fc1000, lo1000, hi1000, spentSec, normSec, learnSetN, t, done] (10.3), ≤ every 30 s;
  // done = 1 when the norm counted as done (9.9 also allows ≥ 50 % with the queue empty: the calendar of «План» must
  // not show such a day as partly done afterwards). Written at once when it flips.
  const t = nowMin(), doneNow = res.norm?.done ? 1 : 0;
  if (now() - histAt >= 30000 || !S.hist[c.todayKey] || (doneNow && !S.hist[c.todayKey][8])) {
    histAt = now();
    store.setHist(c.todayKey, [pNow.p * 1000, plan.p * 1000, plan.lo * 1000, plan.hi * 1000, store.spentToday(), S.plan.today?.normSec || 0, plan.learnSetN, t, doneNow]);
  }
  const cache = store.readCache() || {};
  store.writeCache({ ...cache, day: c.todayKey, key: stateKey(), fc: { p: plan.p, lo: plan.lo, hi: plan.hi, errors: plan.errors, m }, byCh: Array.from(plan.errCh) });
  if (today && (!S.plan.msg || S.plan.msg.day !== c.todayKey)) computeMsg(c, b, m, plan);
  res.msg = planMessage();
  store.save();
  lastRes = res;
  emit('update', res);
  return res;
}
// Once a day: Р37 re-order by the personal pace if (nS + 4rS)/(nT + 4rT) moved by > 10 % (started cards keep tiers).
function dailyMaintenance(c) {
  if (S.plan.paceDay === c.todayKey) return;
  S.plan.paceDay = c.todayKey;
  const p = pace();
  const usable = (p.counts.nS + p.counts.nT + p.counts.rS + p.counts.rT) >= 10;
  if (usable && model.paceShifted(M.pace, p)) {
    model.repace(M, { nS: p.nS, nT: p.nT, rS: p.rS, rT: p.rT, q: p.q }, { keep: (id) => !!S.c[id] });
    S.plan.tierPace = { nS: p.nS, nT: p.nT, rS: p.rS, rT: p.rT, q: p.q };
    const keep = {};
    for (const id of Object.keys(S.c)) {
      const i = M.cardIdx.get(id);
      if (i != null && M.TIER[i] !== pureTier(i)) keep[id] = M.TIER[i];
    }
    S.plan.tierKeep = keep;
    invalidate(); recDirty = true;
  }
  store.save();
}
// Р51: the consolidation anchor never locks out a learner who fell behind. Once a day, on a day inside the anchored
// phase that is longer than K(N) for today's horizon, today's plan is compared with the anchored and with the free
// calendar (K = K(N), Р6) at the learner's minutes. If the free one gives a higher chance by more than 1 п.п. (unlearned
// material and days enough to learn it), consolidation is re-anchored to today's K(N); otherwise the anchor stays
// (on-track learners keep the phase they were shown). Returns true when the phase moved.
export const PHASE_GAIN = 0.01;
function checkPhase(c) {
  const ph = S.plan.phase;
  if (!ph || ph.exam !== S.set.exam || ph.chk === c.todayKey) return false;
  ph.chk = c.todayKey;
  if (c.status !== 'plan' || c.noStudy || c.Nreal > P.MAX_DAYS || c.N - c.K > 0) return false;   // only inside the phase
  const free = P.calendar({ now: c.now, exam: S.set.exam, examTime: S.set.examTime, off: S.set.off });
  if (free.K >= c.K) return false;
  const m = minutesPlanned();
  const pa = P.planAt(base({ cal: c }), m).p;
  const pf = P.planAt(base({ cal: free, key: `${stateKey()}:free` }), m).p;
  if (!(pf > pa + PHASE_GAIN)) return false;
  S.plan.phase = { exam: S.set.exam, from: P.calDayKey(free, free.N - free.K), chk: c.todayKey, moved: { day: c.todayKey, was: ph.from, pa, pf } };
  invalidate(); recDirty = true;
  store.save();
  return true;
}
// The phase moved today (Р51): { day, was, pa, pf } or null.
export const phaseMoved = () => (S.plan.phase?.moved?.day === dayKey() ? S.plan.phase.moved : null);
// 10.7: after a merge the norm is recomputed only if no session was done today on this device (done counters are local).
function afterMerge() {
  invalidate(); recDirty = true;
  const td = S.plan.today;
  if (td && td.day === dayKey() && !Object.values(td.done || {}).some(Boolean)) td.key = '';
  refresh().catch(() => {});
}
function afterReset() { invalidate(); recState = null; recDirty = true; lastRes = null; deltaN = -1; if (M) init(D); }

// ------------------------------------------------------- plan settings, exam day --
// setExam('YYYY-MM-DD', { guess }) — exam date (guess: «примерно», Р22); examUnknown() — «Не знаю» = today + 30 days.
export function setExam(date, { guess = false } = {}) { store.setSettings({ exam: date, examGuess: !!guess }); invalidate(); recDirty = true; }
export function examUnknown() {
  const d = parseDay(dayKey()); d.setDate(d.getDate() + 30);
  setExam(dayKey(d), { guess: true });
  return S.set.exam;
}
// Weekdays off (9.7): at least one study day must stay; returns false (and changes nothing) otherwise — toast 12.4.
export function setDaysOff(off) {
  const set = [...new Set((off || []).map(Number))].filter((x) => x >= 0 && x <= 6).sort();
  if (set.length >= 7) return false;
  store.setSetting('off', set); invalidate(); recDirty = true;
  return true;
}
// Minutes (9.8): setMinutes('rec') or setMinutes(n) → «Своё» (5…1440; outside → false). warn: > 450 (12.4).
export function setMinutes(v) {
  if (v === 'rec') { store.setSetting('minMode', 'rec'); return { ok: true, warn: false }; }
  const n = Math.round(+v);
  if (!(n >= 5 && n <= 1440)) return { ok: false, warn: false };
  store.setSettings({ minMode: 'fixed', min: n });
  return { ok: true, warn: n > P.MAX_MIN };
}
// Special days (9.16, 11.3.3, Р22, Р23): what «Сегодня» should show instead of the norm.
// → { kind: 'none' | 'examToday' | 'outcome' | 'passed' | 'noStudy' | 'offDay' | 'plan', clarify (guessed date ≤ 7 days) }
export function dayMode() {
  const c = cal();
  const passed = S.outcome.some((o) => o.result === 'pass' && o.date === S.set.exam);
  const clarify = !!S.set.examGuess && c.status === 'plan' && c.N <= 7 && S.set.examAsked !== S.set.exam;
  let kind = 'plan';
  if (passed) kind = 'passed';
  else if (c.status === 'none') kind = 'none';
  else if (c.status === 'past') kind = 'outcome';
  else if (c.status === 'today') kind = 'examToday';
  else if (c.noStudy) kind = 'noStudy';
  else if (c.todayOff) kind = 'offDay';
  return { kind, clarify, N: c.N, Nreal: c.Nreal, K: c.K, consolidation: c.status === 'plan' && c.N - c.K <= 0 };
}
// «Как прошёл экзамен?»: 'pass' | 'fail' | 'moved' (+ new date for fail / moved) → S.outcome, plan recomputed.
export function recordOutcome(result, newDate = null) {
  if (S.set.exam) store.addOutcome(S.set.exam, result);
  store.setSetting('examAsked', S.set.exam || '');
  if (newDate) setExam(newDate);
}
// 10.9 backup reminder: no Gist, at least one answer, 7 days since max(backupAt, backupNag, created).
export function backupDue() {
  if (S.set.gist) return false;
  const any = Object.values(S.days).some((d) => (d[0] || 0) > 0);
  return any && nowMin() - Math.max(S.set.backupAt || 0, S.set.backupNag || 0, S.created || 0) >= 7 * DAY;
}
export const dismissBackup = () => store.setSetting('backupNag', nowMin());
// Storage banners (10.6, 3.1): { ok: false } «Прогресс не сохраняется…», { full: true } «Не хватает места…».
export const storageState = () => ({ ok: store.storage.ok, full: store.storage.full });

// 7.3: the control exam tile on «Сегодня» when it makes sense: consolidation, or P_now ≥ 60 %, or ≥ 80 % of the
// learn set known; and only with ≥ 30 questions in the reserve.
export function controlSuggested() {
  if (!controlAvailable().ok) return false;
  const c = cal();
  if (c.status === 'plan' && c.N - c.K <= 0) return true;
  if (forecastNow().p >= 0.6) return true;
  const L = S.plan.today?.L ?? 1, mask = model.learnSet(need(), L);
  let n = 0, k = 0;
  for (let i = 0; i < M.NC; i++) if (mask[i]) { n++; if (mem.levelOf(store.card(M.cardIds[i])) >= KNOW) k++; }
  return n > 0 && k / n >= 0.8;
}
// Р12: the last 7 days before the exam the control is always «Как на настоящем экзамене» (English only).
export const realForced = () => { const c = cal(); return (c.status === 'plan' || c.status === 'today') && c.N <= 7; };
// 3.4: the one-time import banner on «Сегодня»: v1 found, no import yet, the offer not declined.
export function v1Offer() { const f = v1Found(); return f.found && !S.imp?.v1 && !S.set.v1Asked ? f : null; }
// 11.3.1 p. 2: at most one banner on «Сегодня», by priority: short horizon → re-planning → clarify a guessed date →
// «Как на настоящем экзамене» (7 days before, v1) → diagnostic not done → import from v1.
// Returns { kind, text, actions: [{label, act}] } or null. act: 'close' | 'take' | 'plan' | 'clarify' | 'keep' | 'real' |
// 'notReal' | 'diag' | 'later' | 'import' | 'noImport'.
export function todayBanner(res = lastRes) {
  const c = cal();
  const rec = res?.rec || recommendation();
  if (c.status === 'plan' && rec?.short) {
    return { kind: 'short', text: `Срок слишком короткий: даже при 7,5 ч в день шанс около ${pctS(rec.Pmax)}. Подумайте о переносе даты. Ниже — лучший возможный план на оставшиеся дни`, actions: [] };
  }
  const msg = planMessage();
  if (msg) return { kind: 'replan', text: msg.text, more: msg.more, actions: msg.actions, msg };
  if (dayMode().clarify) return { kind: 'clarify', text: `Экзамен примерно ${fmtDate(parseDay(S.set.exam))}. Уточните дату — план станет точнее`, actions: [{ label: 'Уточнить', act: 'clarify' }, { label: 'Оставить', act: 'keep' }] };
  if (c.status === 'plan' && c.N <= 7 && !S.set.real && !S.set.realAsked) {
    return { kind: 'real', text: 'На настоящем экзамене перевода нет. Включить режим «Как на настоящем экзамене» для пробных экзаменов?', actions: [{ label: 'Не сейчас', act: 'notReal' }, { label: 'Включить', act: 'real' }] };
  }
  if (!S.diag && !S.set.diagAsked && !studiedInV2()) return { kind: 'diag', text: 'Пройдите стартовый замер: 20 вопросов, ≈ 8 минут. Шанс станет честнее', actions: [{ label: 'Позже', act: 'later' }, { label: 'Пройти', act: 'diag' }] };
  const v1 = v1Offer();
  if (v1) {
    return { kind: 'import', text: `Найден прогресс классической версии: ${pl(v1.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(v1.qs, ['вопрос', 'вопроса', 'вопросов'])}, ${pl(v1.runs, ['тест', 'теста', 'тестов'])}`,
      actions: [{ label: 'Не нужно', act: 'noImport' }, { label: 'Перенести', act: 'import' }] };
  }
  return null;
}

// 7.6: the diagnostic banner on «Сегодня» lives until the first session: norm counters of today or clean time on any
// earlier day of v2 (hist[day][4]); the settings row «Пройти стартовый замер» stays while the diagnostic is not done.
function studiedInV2() {
  if (Object.values(S.plan.today?.done || {}).some((x) => x > 0)) return true;
  return Object.values(S.hist || {}).some((h) => Array.isArray(h) && (h[4] || 0) > 0);
}

// ---------------------------------------------------------- import from v1 --
// 3.4: classic progress on this device: { found, cards, qs, runs } (read only).
export function v1Found() { const v1 = store.readV1(); return v1 ? { found: true, ...store.v1Summary(v1) } : { found: false, cards: 0, qs: 0, runs: 0 }; }
// «Перенести прогресс из классической версии»: imports dgt.progress.v2 (never written). Returns { cards, qs, runs, toast }.
export function importFromV1() {
  const v1 = store.readV1();
  if (!v1) return { cards: 0, qs: 0, runs: 0, toast: 'Классическая версия на этом устройстве не найдена' };
  const r = store.importV1(v1);
  const toast = r.cards + r.qs + r.runs > 0
    ? `Перенесено: ${pl(r.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(r.qs, ['вопрос', 'вопроса', 'вопросов'])}` : 'Всё уже перенесено';
  return { ...r, toast };
}

// -------------------------------------------------------------- statistics --
// Ready status (6.9) with the current P_now.
export const readyStatus = () => model.readyStatus(forecastNow().p, S.runs);
// Calibration (6.10): { bins, ece, ecePP, count, n, b, delta, nCal, text }
export function calibration() {
  const k = calib();
  const cb = model.calibrationBins(S.cal.j, k.delta);
  const text = k.nCal < 30 ? `Нужно больше ответов: ${k.nCal} из 30` : `Точность прогноза: на ${pl(cb.count, ['ответе', 'ответах', 'ответах'])} расхождение ${cb.ecePP} п.п.`;
  return { ...cb, b: k.b, delta: k.delta, nCal: k.nCal, text };
}
// Pace (8.1, 11.11): [{ key, label, sec, n, status: 'по умолчанию' | 'уточняется' | null }]
export function paceStats() {
  const p = pace();
  const rows = [['nS', 'Новый знак'], ['nT', 'Новая карточка'], ['rS', 'Повторение знака'], ['rT', 'Повторение'], ['q', 'Вопрос банка']];
  return rows.map(([key, label]) => {
    const n = p.counts[key];
    return { key, label, sec: p[key], n, status: n < 10 ? 'по умолчанию' : n < 30 ? 'уточняется' : null };
  });
}
// Tiers (11.3.1 p. 4, 11.4 p. 4, 11.11 p. 8) for learn set L: [{ t, name, n, learned, pct, mass, learnedMass, inPlan:
// 'full' | 'part' | 'none', inPlanN }] and closed = Σ y of learned cards («закрыто ≈ 62% экзамена»).
export function tierProgress(L = S.plan.today?.L ?? 1) {
  need();
  const mask = model.learnSet(M, L);
  const rows = model.TIER_NAMES.map((name, t) => ({ t, name, n: 0, learned: 0, pct: 0, mass: 0, learnedMass: 0, inPlanN: 0, inPlan: 'none' }));
  let closed = 0;
  for (let i = 0; i < M.NC; i++) {
    const r = rows[M.TIER[i]], st = store.card(M.cardIds[i]);
    r.n++; r.mass += M.Y[i];
    if (mask[i]) r.inPlanN++;
    if (mem.levelOf(st) >= KNOW) { r.learned++; r.learnedMass += M.Y[i]; closed += M.Y[i]; }
  }
  for (const r of rows) { r.pct = r.n ? r.learned / r.n : 0; r.inPlan = r.inPlanN === r.n ? 'full' : r.inPlanN > 0 ? 'part' : 'none'; }
  return { tiers: rows, closed };
}
// Route coverage of a learn set (11.2.4, 11.4 p. 4, 12.6): { L, cards, mass (Σ y in the set ≈ «Покрыто ≈ 95%»),
// outCards, outMass, partial: [{ t, name, in, n }] (tiers only partly in the set: «Детали — 540 из 892») }.
// learnedNew (the plan's new cards by the exam, simulate().learnedNew): when the minutes do not reach the end of the
// set, the route is what the plan really gets to — the learned cards plus the first learnedNew cards of the set's
// spiral queue (with 15 min a day for 7 days every variant ties at P ≈ 0 and Р17 picks L = 1: without this the
// composition claimed «все витки входят» for a plan that learns ≈ 250 cards).
export function routeCoverage(L = 1, learnedNew = null) {
  need();
  let mask = model.learnSet(M, L);
  if (learnedNew != null) {
    const snap = snapshotNow(), q = P.learnQueue(snap, L);
    if (learnedNew < q.length) {
      mask = Uint8Array.from(snap.learned);
      for (let k = 0; k < Math.max(0, learnedNew); k++) mask[q[k]] = 1;
    }
  }
  let cards = 0, mass = 0;
  const per = [0, 1, 2, 3].map((t) => ({ t, name: model.TIER_NAMES[t], in: 0, n: 0 }));
  for (let i = 0; i < M.NC; i++) { per[M.TIER[i]].n++; if (mask[i]) { cards++; mass += M.Y[i]; per[M.TIER[i]].in++; } }
  return { L, cards, mass, outCards: M.NC - cards, outMass: 1 - mass, partial: per.filter((x) => x.in > 0 && x.in < x.n), tiers: per };
}
// Current position on the spiral (11.3.1 p. 4): first tier with unlearned cards of the learn set, its first stage with
// such cards, plus previous / next stages of that tier that have cards. Null when everything is learned.
export function routeNow(L = S.plan.today?.L ?? 1) {
  need();
  const mask = model.learnSet(M, L);
  const per = new Map();                              // tier*100 + stage → { n, learned }
  for (let i = 0; i < M.NC; i++) {
    const k = M.TIER[i] * 100 + M.STAGE[i];
    if (!per.has(k)) per.set(k, { tier: M.TIER[i], stage: M.STAGE[i], n: 0, learned: 0, inSet: 0, open: 0 });
    const r = per.get(k);
    r.n++;
    const known = mem.levelOf(store.card(M.cardIds[i])) >= KNOW;
    if (known) r.learned++;
    if (mask[i]) { r.inSet++; if (!known) r.open++; }
  }
  for (let t = 0; t < 4; t++) {
    const stages = [...per.values()].filter((r) => r.tier === t).sort((a, b) => a.stage - b.stage);
    const cur = stages.findIndex((r) => r.open > 0);
    if (cur < 0) continue;
    return { tier: t, tierName: model.TIER_NAMES[t], stage: stages[cur].stage, cards: stages[cur].n, learned: stages[cur].learned,
      prev: stages[cur - 1] || null, next: stages[cur + 1] || null, stages };
  }
  return null;
}
// Questions with lastOk = 0 («Ошибки (N)», 5.12).
export const errorIds = () => Object.entries(S.q).filter(([id, a]) => a[store.QI.lastOk] === 0 && D.q.has(id)).sort((a, b) => a[1][store.QI.due] - b[1][store.QI.due]).map(([id]) => id);
// Expected mistakes by chapter: now and at the exam (by the plan forecast) — «Где теряются баллы», 11.11 p. 3.
export function chapterLosses(plan = lastRes?.fc) {
  need();
  const nowE = forecastNow().errCh;
  return M.chapters.map((id, k) => ({ id, now: nowE[k], exam: plan && plan.errCh ? plan.errCh[k] : nowE[k] }))
    .sort((a, b) => b.exam - a.exam);
}

// --------------------------------------------------------------- test access --
// Logic part of window.__DGT2_TEST__ (Р31, 14.2.1); main.js installs it only with ?test=1 and the UI adds
// current() / answer(ok) (they depend on the screen).
export function testApi() {
  return {
    state: () => JSON.parse(JSON.stringify(store.exportState())),
    model: { get W_CH() { return M.W_CH; }, get TIER() { return M.TIER; }, get ORDER_SPIRAL() { return M.ORDER_SPIRAL; }, reserve: () => reserveIds() },
    forecast: () => { const r = lastResult(); const n = M ? forecastNow() : null; return { now: n ? n.p : null, fc: r?.fc?.p ?? null, lo: r?.fc?.lo ?? null, hi: r?.fc?.hi ?? null, nCal: S.cal.n || 0 }; },
    idle,
    shiftDays(n = 1) {
      store.flush();
      const u = new URL(globalThis.location.href);
      u.searchParams.set('test', '1');
      u.searchParams.set('shift', String((parseInt(u.searchParams.get('shift') || '0', 10) || 0) + n));
      globalThis.location.href = u.toString();
    },
    current: () => null,
    answer: () => false,
  };
}

// ------------------------------------------------------------- v1 helpers --
// streak (v1) with days off by plan not breaking it (Р24)
export function streak() {
  const off = new Set(S.set.off || []);
  const d = parseDay(dayKey());
  if (!S.days[dayKey(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const k = dayKey(d);
    if (S.days[k] && (S.days[k][0] || S.days[k][1])) n++;
    else if (!off.has(d.getDay())) break;
    d.setDate(d.getDate() - 1);
  }
  return n;
}
export const interleave = (due, fresh, errors = [], bank = []) => P.interleave(due, fresh, errors, bank, S.set.intro !== false);

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// options for a card: [{text:[en,ru], img?, ok, id?}] shuffled; mode 'name' | 'sign' for sign cards (v1)
export function cardOptions(cardObj, mode = 'name', seed = now()) {
  const rand = rng(seed ^ hashStr(cardObj.id));
  if (cardObj.k !== 'sg') {
    const opts = [{ text: cardObj.a, ok: true }, ...cardObj.d.map((d) => ({ text: d, ok: false }))];
    return shuffle(opts, rand);
  }
  const pool = signPool(cardObj, rand);
  const opts = [cardObj, ...pool].map((c) => ({ id: c.id, text: c.n, img: c.img, ar: c.ar, ok: c.id === cardObj.id }));
  return shuffle(opts, rand);
}
export function signPool(cardObj, rand) {
  const taken = new Set([norm(cardObj.n[0])]);
  const out = [];
  const add = (c) => {
    if (!c || c.id === cardObj.id || out.length >= 3) return;
    const n = norm(c.n[0]);
    if (taken.has(n)) return;
    taken.add(n); out.push(c);
  };
  const conf = Object.entries(S.conf).filter(([k]) => k.split('|').includes(cardObj.id)).sort((a, b) => b[1] - a[1]);
  for (const [k] of conf) add(D.card.get(k.split('|').find((x) => x !== cardObj.id)));
  shuffle(D.cards.filter((c) => c.k === 'sg' && c.g === cardObj.g), rand).forEach(add);
  if (out.length < 3) shuffle(D.cards.filter((c) => c.k === 'sg' && c.code[0] === cardObj.code[0]), rand).forEach(add);
  if (out.length < 3) shuffle(D.cards.filter((c) => c.k === 'sg'), rand).forEach(add);
  return out;
}
// Stage progress (v1 semantics with v2 levels); tier: only cards of that tier (11.6).
export function stageProgress(n, tier = null) {
  const s = D.stage.get(n);
  const ids = s ? s.cards.filter((id) => tier == null || tierOf(id) === tier) : [];
  let learned = 0, started = 0;
  for (const id of ids) { const l = level(id); if (l >= KNOW) learned++; if (store.card(id)) started++; }
  const passed = !!S.st[n]?.pass;
  return { total: ids.length, learned, started, passed, done: ids.length > 0 && learned === ids.length && passed, pct: ids.length ? learned / ids.length : 0 };
}
export function currentStage() {
  for (const s of D.core.stages) { if (!s.cards.length) continue; if (!stageProgress(s.n).done) return s.n; }
  return null;
}
export const totalCards = () => D.cards.length;
export const startedCount = () => Object.keys(S.c).length;
export const newToday = () => store.newToday();

// v1-compatible shims for screens that were not rewritten yet (deprecated: use normStatus / sessionQueue / forecastNow).
export function plan() {
  const c = cal();
  const td = S.plan.today;
  const ready = S.set.exam ? parseDay(S.set.exam) : parseDay(dayKey());
  if (!S.set.exam) ready.setDate(ready.getDate() + 30);
  return { minutes: minutesPlanned(), capacity: td?.fresh || 0, quota: td?.fresh || 0, remaining: D.cards.length - startedCount(),
    need: null, readyDate: ready, daysLeft: S.set.exam ? c.Nreal : null };
}
export function buildSession({ minutes = null, stage = null, cards = null } = {}) {
  if (!stage && !cards) {
    const q = sessionQueue(minutes ? { budgetSec: minutes * 60 } : {});
    return { due: q.rev.concat(q.early), errors: q.err, fresh: q.fresh, bank: q.bank, seconds: q.sec, items: q.items };
  }
  const ids = cards || D.stage.get(stage)?.cards || [];
  const t = nowMin();
  const due = ids.filter((id) => { const s = store.card(id); return s && mem.hasGrades(s) && s.due <= t; });
  const fresh = ids.filter((id) => !store.card(id)).slice(0, 40);
  return { due, errors: [], fresh, bank: [], seconds: due.length * 6 + fresh.length * 14, items: interleave(due, fresh) };
}
export function readiness() {
  const f = forecastNow();
  const known = D.cards.filter((c) => isKnown(c.id)).length, total = D.cards.length || 1;
  const solved = Object.values(S.q).filter((a) => a[store.QI.lastOk] === 1).length, nq = D.questions?.length || 1;
  const pct = model.pct(f.p);
  return { knowledge: Math.floor(known / total * 100), bank: Math.floor(solved / nq * 100), exam: pct, overall: pct, known, total, solved, nq, ready: readyStatus().ready };
}
