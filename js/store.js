// Progress store (V2 §10): key dgt2.progress, format {app:'dgt-adaptive', fmt:1, …}, journals, merge v2 ↔ v2 (10.7),
// import of the classic version (10.8, read-only dgt.progress.v2), export (10.9), reset (10.10), save timing (10.6).
// Only dgt2.* keys are ever written. The engine (memory/model/planner) never reads storage: srs.js passes state in.
import { nowMin, now, dayKey } from './util.js';
import { fromV1Card, fromV1Question, levelOf, PROFILES } from './memory.js';
import { fitDelta, burnReserve, refillReserve } from './model.js';
import { calendar } from './planner.js';

export const KEY = 'dgt2.progress';
export const ACTIVE_KEY = 'dgt2.activeRun';
export const CACHE_KEY = 'dgt2.cache';
export const V1_KEY = 'dgt.progress.v2';          // classic version: READ ONLY (3.4)
export const APP = 'dgt-adaptive', FMT = 1;
export const LIMITS = Object.freeze({ cal: 800, pace: 300, runs: 200, hist: 400, calTrim: 400, runsTrim: 100, histTrim: 120 });
export const PACE_TYPES = Object.freeze(['nS', 'nT', 'rS', 'rT', 'q']);
// packed arrays (10.3)
export const CI = Object.freeze({ S: 0, D: 1, last: 2, due: 3, n: 4, lapses: 5, t: 6, ph: 7 });
export const QI = Object.freeze({ S: 0, D: 1, last: 2, due: 3, n: 4, wrong: 5, t: 6, lastOk: 7 });
// days[day] = [answers, cleanSec, fresh, rev, q, examSec] (10.2)
export const DAYI = Object.freeze({ answers: 0, sec: 1, fresh: 2, rev: 3, q: 4, examSec: 5 });
// hist[day] = [now1000, fc1000, lo1000, hi1000, spentSec, normSec, learnSetN, t, done 0/1] (10.3; done — the norm counted as done)

export const DEFAULT_SETTINGS = Object.freeze({
  lang: 'enru',        // en | enru | ru
  exam: null,          // 'YYYY-MM-DD'
  examGuess: false,    // «Не знаю» → today + 30 days (Р22)
  examTime: '09:00',   // Р5
  minMode: 'rec',      // 'rec' «Как рекомендовано» | 'fixed' «Своё» (Р20)
  min: 45,             // own minutes 5…1440
  off: [],             // weekdays without study, 0 = Sunday … 6 = Saturday (Р24)
  sess: 15,            // session length 5/10/15/20/30, 0 = «до конца нормы» (Р21)
  ret: 0.9,            // target retention 0.85/0.88/0.9/0.92/0.95
  intro: true, auto: true, round: 20, real: false, realAsked: false, sound: true,   // as v1
  onboarded: false,
  v1Asked: false,      // import offer declined
  diagAsked: false,    // diagnostic banner closed
  examAsked: '',       // exam date for which «Как прошёл экзамен?» / date clarification was asked
  gist: null,          // {token, id, at} — device-local, never exported
  backupAt: 0,         // last file/QR backup, minutes
  backupNag: 0,        // last time the backup reminder was dismissed, minutes (10.9)
});
const PLAN_SETTINGS = ['exam', 'examGuess', 'examTime', 'minMode', 'min', 'off', 'sess', 'ret', 'lang', 'intro', 'auto', 'round', 'real', 'realAsked', 'sound'];

// -------------------------------------------------------------- model binding --
// The seen bitmap (bit i = question index i of questions.json, 4.11) and reserve repair need the model.
let M = null;
export function bindModel(model) { M = model; seenCache = null; }
export const boundModel = () => M;

// ---------------------------------------------------------------- base64 --
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 3) {
    const a = u8[i], b = i + 1 < u8.length ? u8[i + 1] : 0, c = i + 2 < u8.length ? u8[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < u8.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < u8.length ? B64[n & 63] : '=');
  }
  return s;
}
export function b64ToBytes(str, len) {
  const out = new Uint8Array(len);
  const s = String(str || '').replace(/[^A-Za-z0-9+/]/g, '');
  let j = 0;
  for (let i = 0; i < s.length && j < len; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1] ?? 'A') << 12) | (Math.max(0, B64.indexOf(s[i + 2] ?? 'A')) << 6) | Math.max(0, B64.indexOf(s[i + 3] ?? 'A'));
    if (j < len) out[j++] = (n >> 16) & 255;
    if (j < len && i + 2 < s.length) out[j++] = (n >> 8) & 255;
    if (j < len && i + 3 < s.length) out[j++] = n & 255;
  }
  return out;
}
const seenLen = () => Math.ceil((M ? M.NQ : 2201) / 8);

// ------------------------------------------------------------------ state --
function newId() {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const r = new Uint8Array(8);
  try { globalThis.crypto.getRandomValues(r); } catch { for (let i = 0; i < 8; i++) r[i] = Math.floor(Math.random() * 256); }
  return Array.from(r, (x) => abc[x % 36]).join('');
}
export function fresh() {
  return {
    app: APP, fmt: FMT, id: newId(), created: nowMin(), rev: 0,
    set: { ...DEFAULT_SETTINGS, off: [], t: 0 },
    c: {}, q: {}, seen: '',
    cal: { j: [], n: 0, bN: 0, bOk: 0, delta: -0.3, t: 0 },
    pace: { nS: [], nT: [], rS: [], rT: [], q: [], t: 0 },
    hist: {}, plan: { today: null, extra: {}, msg: null },
    res: null, diag: null, outcome: [], imp: null,
    runs: [], conf: {}, days: {}, read: {}, st: {},
  };
}
// Fill missing fields of a loaded / received v2 state (never throws on partial data).
export function normalize(s) {
  const f = fresh();
  const o = s && typeof s === 'object' ? s : {};
  o.app = APP; o.fmt = FMT;
  if (typeof o.id !== 'string' || !o.id) o.id = f.id;
  if (!(o.created > 0)) o.created = f.created;
  if (!(o.rev >= 0)) o.rev = 0;
  o.set = { ...DEFAULT_SETTINGS, ...(o.set || {}) };
  if (!Array.isArray(o.set.off)) o.set.off = [];
  o.set.t ||= 0;
  for (const k of ['c', 'q', 'hist', 'conf', 'days', 'read', 'st']) if (!o[k] || typeof o[k] !== 'object' || Array.isArray(o[k])) o[k] = {};
  if (typeof o.seen !== 'string') o.seen = '';
  o.cal = { ...f.cal, ...(o.cal || {}) };
  if (!Array.isArray(o.cal.j)) o.cal.j = [];
  o.pace = { ...f.pace, ...(o.pace || {}) };
  for (const k of PACE_TYPES) if (!Array.isArray(o.pace[k])) o.pace[k] = [];
  o.plan = { ...f.plan, ...(o.plan || {}) };
  if (!o.plan.extra || typeof o.plan.extra !== 'object') o.plan.extra = {};
  if (o.res && !Array.isArray(o.res.ids)) o.res = null;
  if (o.res) { o.res.used ||= []; o.res.burned ||= []; o.res.ctl ||= 0; o.res.seed ||= o.id; }
  if (!Array.isArray(o.outcome)) o.outcome = [];
  if (!Array.isArray(o.runs)) o.runs = [];
  o.diag ??= null; o.imp ??= null;
  return o;
}

export const storage = { ok: true, full: false, error: null };   // 10.6 banners: !ok «не сохраняется», full «нет места»
function lsGet(k) { try { return globalThis.localStorage.getItem(k); } catch (e) { storage.ok = false; storage.error = e; return null; } }
function load() {
  try { void globalThis.localStorage.length; } catch (e) { storage.ok = false; storage.error = e; }
  try {
    const raw = lsGet(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && s.app === APP && s.fmt === FMT) return normalize(s);
    }
  } catch { /* corrupt: start fresh */ }
  return fresh();
}

export let S = load();
// Replace the whole state (tests, reset). Listeners are notified on the next save.
export function _replaceState(s) { S = normalize(s); seenCache = null; return S; }

// ----------------------------------------------------------------- saving --
const listeners = new Set();
export const onSave = (f) => (listeners.add(f), () => listeners.delete(f));
let saveTimer = null;
function serialize() { syncSeen(); return JSON.stringify(S); }
function trimForQuota() {
  S.cal.j = S.cal.j.slice(-LIMITS.calTrim);
  S.runs = S.runs.slice(-LIMITS.runsTrim);
  const days = Object.keys(S.hist).sort();
  for (const d of days.slice(0, Math.max(0, days.length - LIMITS.histTrim))) delete S.hist[d];
}
function write() {
  saveTimer = null;
  if (!storage.ok) { listeners.forEach((f) => f()); return; }
  try {
    globalThis.localStorage.setItem(KEY, serialize());
    storage.full = false;
  } catch (e) {
    if (!isQuota(e)) { storage.ok = false; storage.error = e; }
    else {
      trimForQuota();                                         // 3.1: journal 400, runs 100, hist 120 days
      try { globalThis.localStorage.setItem(KEY, serialize()); storage.full = false; } catch (e2) {
        storage.error = e2;
        // a zero quota (private mode) cannot store even a tiny value → «не сохраняется»; otherwise «нет места»
        try { globalThis.localStorage.setItem('dgt2.probe', '1'); globalThis.localStorage.removeItem('dgt2.probe'); storage.full = true; } catch { storage.ok = false; }
      }
    }
  }
  listeners.forEach((f) => f());
}
const isQuota = (e) => e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
// save(): debounced 250 ms (after every answer, 10.6); save(true) writes at once. Every call increments S.rev
// (the cache key of snapshots and forecasts, 9.15).
export function save(immediate = false) {
  S.rev = (S.rev || 0) + 1;
  clearTimeout(saveTimer);
  if (immediate) write(); else saveTimer = setTimeout(write, 250);
}
export function flush() { if (saveTimer) { clearTimeout(saveTimer); write(); } }
try {
  globalThis.window?.addEventListener?.('pagehide', () => flush());
  globalThis.document?.addEventListener?.('visibilitychange', () => { if (globalThis.document.visibilityState === 'hidden') flush(); });
} catch { /* no DOM (tests) */ }

export function setSetting(k, v) { S.set[k] = v; S.set.t = nowMin(); save(); }
export function setSettings(obj) { Object.assign(S.set, obj); S.set.t = nowMin(); save(); }

// ------------------------------------------------------------ cards, questions --
const num = (x, d = 0) => (Number.isFinite(+x) ? +x : d);
const r3 = (x) => Math.round(num(x) * 1000) / 1000, r2 = (x) => Math.round(num(x) * 100) / 100;
export const packCard = (o) => [r3(o.S), r2(o.D), Math.round(num(o.last)), Math.round(num(o.due)), num(o.n), num(o.lapses), Math.round(num(o.t)), o.ph ? 1 : 0];
export const unpackCard = (a) => (Array.isArray(a) ? { S: a[0], D: a[1], last: a[2], due: a[3], n: a[4], lapses: a[5], t: a[6], ph: a[7] } : null);
export const packQ = (o) => [r3(o.S), r2(o.D), Math.round(num(o.last)), Math.round(num(o.due)), num(o.n), num(o.wrong), Math.round(num(o.t)), o.lastOk ? 1 : 0];
export const unpackQ = (a) => (Array.isArray(a) ? { S: a[0], D: a[1], last: a[2], due: a[3], n: a[4], wrong: a[5], t: a[6], lastOk: a[7] } : null);
const validArr = (a) => Array.isArray(a) && a.length >= 8 && a.slice(0, 8).every((x) => Number.isFinite(+x));

// v2 objects (memory.js shapes): card(id) → {S, D, last, due, n, lapses, t, ph} | null; question(id) → {S, D, last, due, n, wrong, t, lastOk}
export const card = (id) => unpackCard(S.c[id]);
export const question = (id) => unpackQ(S.q[id]);
export function setCard(id, o) { S.c[id] = packCard({ ...o, t: o.t ?? nowMin() }); save(); }
export function setQuestion(id, o) { S.q[id] = packQ({ ...o, t: o.t ?? nowMin() }); save(); }
// v1-compatible read views for screens that still speak v1 (deprecated):
//   cardState(id) → [level 0…6, due, last, n, lapses, t]; qState(id) → [lastOk, due, n, wrong, t]
export function cardState(id) {
  const a = S.c[id];
  if (!a) return undefined;
  return [levelOf(unpackCard(a)), a[CI.due], a[CI.last], a[CI.n], a[CI.lapses], a[CI.t]];
}
export function qState(id) {
  const a = S.q[id];
  if (!a) return undefined;
  return [a[QI.lastOk], a[QI.due], a[QI.n], a[QI.wrong], a[QI.t]];
}

// ------------------------------------------------------------------ seen --
let seenCache = null, seenOwner = null, seenDirty = false;
function seenBits() {
  if (!seenCache || seenOwner !== S) { seenCache = b64ToBytes(S.seen, seenLen()); seenOwner = S; seenDirty = false; }
  return seenCache;
}
function syncSeen() { if (seenCache && seenOwner === S && seenDirty) { S.seen = bytesToB64(seenCache); seenDirty = false; } }
const qIndex = (qid) => (M ? M.qIdx.get(String(qid)) : undefined);
export function isSeenBit(qid) {
  const i = qIndex(qid);
  return i != null && !!(seenBits()[i >> 3] & (1 << (i & 7)));
}
// markSeen(qid | qid[]): the question was shown at least once (Р39). Does not save by itself.
export function markSeen(ids) {
  const bits = seenBits();
  for (const qid of Array.isArray(ids) ? ids : [ids]) {
    const i = qIndex(qid);
    if (i == null) continue;
    if (!(bits[i >> 3] & (1 << (i & 7)))) { bits[i >> 3] |= 1 << (i & 7); seenDirty = true; }
  }
}
export function seenCount() { let n = 0; for (const b of seenBits()) for (let x = b; x; x &= x - 1) n++; return n; }
// «never seen» for reserve / diagnostic (7.1): no state, not in runs, not in the diagnostic, seen bit 0.
export function everSeen(qid) { return !!S.q[qid] || isSeenBit(qid) || runQs().has(String(qid)); }
let runQsCache = null, runQsKey = '';
function runQs() {
  const key = `${S.runs.length}|${S.runs.at(-1)?.id || ''}|${S.id}`;
  if (!runQsCache || runQsKey !== key) { runQsCache = new Set(); for (const r of S.runs) for (const q of r?.qs || []) runQsCache.add(String(q)); runQsKey = key; }
  return runQsCache;
}

// --------------------------------------------------------------- journals --
// Calibration record [p1000, ok, first, tMin, src] (Р8); keeps the last 800, cal.n counts all (Р7).
export function addCal(rec) {
  S.cal.j.push(rec);
  if (S.cal.j.length > LIMITS.cal) S.cal.j = S.cal.j.slice(-LIMITS.cal);
  S.cal.n = (S.cal.n || 0) + 1;
  S.cal.t = nowMin();
}
// «здравый смысл» counters (6.3)
export function addB(ok) { S.cal.bN = (S.cal.bN || 0) + 1; S.cal.bOk = (S.cal.bOk || 0) + (ok ? 1 : 0); }
// Pace sample (8.1) in tenths of a second; ≤ 300 per type.
export function addPace(type, tenths) {
  if (!PACE_TYPES.includes(type) || !Number.isFinite(tenths)) return;
  const a = S.pace[type];
  a.push(Math.round(tenths));
  if (a.length > LIMITS.pace) S.pace[type] = a.slice(-LIMITS.pace);
  S.pace.t = nowMin();
}
// Activity of today (10.4): logActivity({ answer, sec, fresh, rev, q, examSec }) or v1 logActivity(answers, seconds).
const secCarry = new Map();          // day → fractional seconds not yet stored (days[] keeps integers, 10.3)
export function logActivity(o = {}, seconds) {
  if (typeof o === 'number') o = { answer: o, sec: seconds || 0 };
  const k = dayKey();
  const d = (S.days[k] || []).slice();
  while (d.length < 6) d.push(0);
  const sec = (secCarry.get(k) || 0) + Math.max(0, o.sec || 0);
  secCarry.set(k, sec - Math.floor(sec));
  d[0] += o.answer || 0; d[1] += Math.floor(sec); d[2] += o.fresh || 0; d[3] += o.rev || 0; d[4] += o.q || 0; d[5] += Math.round(o.examSec || 0);
  S.days[k] = d;
  save();
}
export const dayStats = (k = dayKey()) => { const d = S.days[k] || []; return { answers: d[0] || 0, sec: d[1] || 0, fresh: d[2] || 0, rev: d[3] || 0, q: d[4] || 0, examSec: d[5] || 0 }; };
export const spentToday = () => dayStats().sec;
export const newToday = () => dayStats().fresh;

export function addRun(run) {
  S.runs = S.runs.filter((r) => r.id !== run.id);
  S.runs.push(run);
  if (S.runs.length > LIMITS.runs) S.runs = S.runs.slice(-LIMITS.runs);
  if (Array.isArray(run.qs)) markSeen(run.qs);
  save();
}
export function confuse(a, b) {
  if (!a || !b || a === b) return;
  const k = [a, b].sort().join('|');
  S.conf[k] = (S.conf[k] || 0) + 1;
  save();
}
export function setRead(key, pct, pos) {
  const r = S.read[key] || [0, 0, 0];
  S.read[key] = [Math.max(r[0], Math.round(pct)), Math.round(pos), nowMin()];
  save();
}
export function setHist(day, arr) {
  S.hist[day] = arr.map((x) => Math.round(x));
  const keys = Object.keys(S.hist);
  if (keys.length > LIMITS.hist) for (const d of keys.sort().slice(0, keys.length - LIMITS.hist)) delete S.hist[d];
}
export function addOutcome(date, result) {
  S.outcome = S.outcome.filter((o) => o.date !== date);
  S.outcome.push({ date, result, at: nowMin() });
  save();
}

// ------------------------------------------------------------------- cache --
// dgt2.cache (9.15): computation cache between launches; never exported or merged.
export function readCache() { try { const s = JSON.parse(lsGet(CACHE_KEY) || 'null'); return s && typeof s === 'object' ? s : null; } catch { return null; } }
export function writeCache(obj) { try { globalThis.localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch { /* not critical */ } }
// dgt2.activeRun: unfinished test / exam (format v1 + p, burned), lives 6 h (7.3)
export function loadActiveRun() { try { return JSON.parse(lsGet(ACTIVE_KEY) || 'null'); } catch { return null; } }
export function saveActiveRun(run) { try { globalThis.localStorage.setItem(ACTIVE_KEY, JSON.stringify(run)); } catch { /* ignore */ } }
export function clearActiveRun() { try { globalThis.localStorage.removeItem(ACTIVE_KEY); } catch { /* ignore */ } }

// --------------------------------------------------------- reserve repair --
// 7.4 / 7.5: reserve questions that got a state, a seen bit or a run are burned and replaced; refill tops every
// chapter up to its quota. Needs the bound model. Returns the number of replaced questions.
export function reserveFix({ refill = false } = {}) {
  if (!M || !S.res || !Array.isArray(S.res.ids)) return 0;
  const res = S.res;
  const seen = (id) => everSeen(id);
  const bad = res.ids.filter(seen);
  let n = 0;
  if (bad.length) {
    const r = burnReserve(M, res.ids, bad, { seen, seed: S.id, n0: res.used.length + res.burned.length, exclude: [...res.used, ...res.burned] });
    res.ids = r.ids;
    res.burned = [...new Set([...res.burned, ...r.burned])];
    n += r.burned.length;
  }
  if (refill) {
    const r = refillReserve(M, res.ids, { seen, seed: S.id, n0: res.used.length + res.burned.length, exclude: [...res.used, ...res.burned] });
    res.ids = r.ids;
  }
  res.t = nowMin();
  return n;
}

// ------------------------------------------------------------- recognition --
// 10.9: v2 file → 'v2'; classic file / localStorage object → 'v1'; anything else → null.
export function recognise(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.app === APP && obj.fmt === FMT) return 'v2';
  if (obj.v === 2 && !obj.app) return 'v1';
  return null;
}
export const FOREIGN_FILE = 'Это не файл прогресса DGT Адаптив или классической версии';
// Hooks set by srs.js: afterMerge(kind, result) — recompute forecasts and norm; afterReset().
export const hooks = { afterMerge: null, afterReset: null };

// -------------------------------------------------------------- merge 10.7 --
const keyCal = (r) => `${r[3]}|${r[0]}|${r[1]}|${r[4]}`;
// mergeState(other): merges a v2 state into S by the rules of 10.7 (never removes data). Returns the number of
// changed records (cards + questions + runs), as in v1. Calls hooks.afterMerge('v2', changed).
export function mergeState(other) {
  if (recognise(other) !== 'v2') throw new Error(FOREIGN_FILE);
  const o = normalize(JSON.parse(JSON.stringify(other)));
  let changed = 0;
  // c, q: record with the larger t
  for (const [id, a] of Object.entries(o.c)) {
    if (!validArr(a)) continue;
    const mine = S.c[id];
    if (!mine || (+a[CI.t] || 0) > (+mine[CI.t] || 0)) { S.c[id] = a.slice(0, 8).map(Number); changed++; }
  }
  for (const [id, a] of Object.entries(o.q)) {
    if (!validArr(a)) continue;
    const mine = S.q[id];
    if (!mine || (+a[QI.t] || 0) > (+mine[QI.t] || 0)) { S.q[id] = a.slice(0, 8).map(Number); changed++; }
  }
  // seen: bitwise OR
  const bits = seenBits(), theirs = b64ToBytes(o.seen, bits.length);
  for (let i = 0; i < bits.length; i++) if ((bits[i] | theirs[i]) !== bits[i]) { bits[i] |= theirs[i]; seenDirty = true; }
  // runs: union by id, sorted by at, last 200
  const runs = new Map(S.runs.map((r) => [r.id, r]));
  for (const r of o.runs) if (r && r.id && !runs.has(r.id)) { runs.set(r.id, r); changed++; if (Array.isArray(r.qs)) markSeen(r.qs); }
  S.runs = [...runs.values()].sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-LIMITS.runs);
  // cal: union without duplicates, by tMin, last 800; counters from the side with more records; δ refitted
  const seenRec = new Set(S.cal.j.map(keyCal));
  const j = S.cal.j.slice();
  for (const r of o.cal.j) if (Array.isArray(r) && r.length >= 5 && !seenRec.has(keyCal(r))) { seenRec.add(keyCal(r)); j.push(r); }
  j.sort((a, b) => a[3] - b[3]);
  S.cal.j = j.slice(-LIMITS.cal);
  if ((o.cal.n || 0) > (S.cal.n || 0)) { S.cal.n = o.cal.n; S.cal.bN = o.cal.bN || 0; S.cal.bOk = o.cal.bOk || 0; }
  S.cal.delta = fitDelta(S.cal.j.filter((r) => r[5] !== 1), PROFILES.v2);   // Р50: b-records are not in δ
  S.cal.t = Math.max(S.cal.t || 0, o.cal.t || 0);
  // pace: per type the side with the larger pace.t
  if ((o.pace.t || 0) > (S.pace.t || 0)) { for (const k of PACE_TYPES) if (Array.isArray(o.pace[k])) S.pace[k] = o.pace[k].slice(-LIMITS.pace); S.pace.t = o.pace.t; }
  // hist: per day the record with more spentSec, then the larger t
  for (const [d, h] of Object.entries(o.hist)) {
    if (!Array.isArray(h)) continue;
    const a = S.hist[d];
    if (!a || (h[4] || 0) > (a[4] || 0) || ((h[4] || 0) === (a[4] || 0) && (h[7] || 0) > (a[7] || 0))) S.hist[d] = h.slice();
  }
  // days: per day and field the maximum
  for (const [d, x] of Object.entries(o.days)) {
    if (!Array.isArray(x)) continue;
    const a = S.days[d] || [];
    const len = Math.max(6, a.length, x.length);
    S.days[d] = Array.from({ length: len }, (_, i) => Math.max(+a[i] || 0, +x[i] || 0));
  }
  // read, st, conf: as v1
  for (const [k, n] of Object.entries(o.conf)) S.conf[k] = Math.max(S.conf[k] || 0, +n || 0);
  for (const [k, r] of Object.entries(o.read)) if (Array.isArray(r) && (!S.read[k] || (r[2] || 0) > (S.read[k][2] || 0))) S.read[k] = r;
  for (const [k, r] of Object.entries(o.st)) { const a = S.st[k]; if (r && (!a || (r.t || 0) > (a.t || 0))) S.st[k] = r; }
  // plan.extra: per day the maximum (today/msg are recomputed on this device)
  for (const [d, x] of Object.entries(o.plan.extra || {})) S.plan.extra[d] = Math.max(S.plan.extra[d] || 0, +x || 0);
  // diag: the earlier; outcome: union by date; imp: the fresher
  if (o.diag && (!S.diag || (o.diag.at || 0) < (S.diag.at || 0))) S.diag = o.diag;
  const oc = new Map(S.outcome.map((x) => [x.date, x]));
  for (const x of o.outcome) if (x && x.date && (!oc.has(x.date) || (x.at || 0) > (oc.get(x.date).at || 0))) oc.set(x.date, x);
  S.outcome = [...oc.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (o.imp?.v1 && (!S.imp?.v1 || (o.imp.v1.at || 0) > (S.imp.v1.at || 0))) S.imp = o.imp;
  // res, id, created (Р33, 7.5): the reserve of the earlier installation; its id becomes common
  const resO = o.res, resS = S.res;
  // equal `created` (two installations in the same minute): the smaller id wins on both sides, so the devices converge
  // to one id and reserve whatever the order of synchronisation (Р33)
  const cS = S.created || Infinity, cO = o.created || Infinity;
  const mineFirst = cS < cO || (cS === cO && String(S.id) <= String(o.id));
  if (!mineFirst) { S.id = o.id; S.created = o.created; }
  if (resS || resO) {
    const base = mineFirst ? (resS || resO) : (resO || resS);
    S.res = {
      ...base, ids: [...(base.ids || [])], seed: S.id,
      used: [...new Set([...(resS?.used || []), ...(resO?.used || [])])],
      burned: [...new Set([...(resS?.burned || []), ...(resO?.burned || [])])],
      ctl: Math.max(resS?.ctl || 0, resO?.ctl || 0),
    };
  }
  // set: the fresher settings, but gist and onboarded stay local (as v1)
  if ((o.set.t || 0) > (S.set.t || 0)) {
    const keep = { gist: S.set.gist, onboarded: S.set.onboarded || o.set.onboarded };
    S.set = { ...DEFAULT_SETTINGS, ...o.set, ...keep };
  }
  reserveFix({ refill: true });
  save(true);
  hooks.afterMerge?.('v2', changed);
  return changed;
}

// ------------------------------------------------------------ import v1 10.8 --
// readV1(): the classic version's progress on this device (read only), if it has at least one card or question.
export function readV1() {
  try {
    const v1 = JSON.parse(lsGet(V1_KEY) || 'null');
    if (v1 && v1.v === 2 && ((v1.c && Object.keys(v1.c).length) || (v1.q && Object.keys(v1.q).length))) return v1;
  } catch { /* corrupt */ }
  return null;
}
// What an import would bring: { cards, qs, runs } (11.2.1 «812 карточек, 340 вопросов, 12 тестов»).
export function v1Summary(v1) {
  if (!v1) return { cards: 0, qs: 0, runs: 0 };
  const cards = Object.values(v1.c || {}).filter((a) => Array.isArray(a) && a.length >= 6 && a[0] >= 1).length;
  const qs = Object.values(v1.q || {}).filter((a) => Array.isArray(a) && a.length >= 5).length;
  return { cards, qs, runs: (v1.runs || []).filter((r) => r && r.id).length };
}
// importV1(v1) — 5.14 conversion, idempotent (equal t → no change). dataHas: { card(id), q(id) } predicates of the
// loaded data (defaults to the bound model). Returns { cards, qs, runs } — records actually updated.
export function importV1(v1, { hasCard, hasQ } = {}) {
  if (recognise(v1) !== 'v1') throw new Error(FOREIGN_FILE);
  const okCard = hasCard || ((id) => (M ? M.cardIdx.has(id) : true));
  const okQ = hasQ || ((id) => (M ? M.qIdx.has(id) : true));
  let cards = 0, qs = 0, runs = 0;
  // exam date: only if v2 has none or a guessed one (Р32)
  if (v1.set?.exam && (!S.set.exam || S.set.examGuess) && v1.set.exam > dayKey()) { S.set.exam = v1.set.exam; S.set.examGuess = false; S.set.t = nowMin(); }
  if (!S.set.onboarded) for (const k of ['lang', 'intro', 'auto', 'real', 'sound']) if (k in (v1.set || {})) S.set[k] = v1.set[k];
  const cal = calendar({ now: now(), exam: S.set.exam, examTime: S.set.examTime, off: S.set.off });
  const qctx = { examT: S.set.exam ? cal.examTmin : null, lastStudyStart: S.set.exam ? cal.lastStudyStart : null, r: S.set.ret };
  for (const [id, a] of Object.entries(v1.c || {})) {
    if (!okCard(id) || !Array.isArray(a) || a.length < 6 || !(a[0] >= 1)) continue;
    const st = fromV1Card(a);
    if (!st) continue;
    const p = packCard(st);
    if (!S.c[id] || (S.c[id][CI.t] || 0) < p[CI.t]) { S.c[id] = p; cards++; }
  }
  for (const [id, a] of Object.entries(v1.q || {})) {
    if (!okQ(id) || !Array.isArray(a) || a.length < 5) continue;
    const st = fromV1Question(a, qctx, PROFILES.v2);
    if (!st) continue;
    const p = packQ(st);
    if (!S.q[id] || (S.q[id][QI.t] || 0) < p[QI.t]) { S.q[id] = p; qs++; }
    markSeen(id);
  }
  for (const r of v1.runs || []) {
    if (r?.id && !S.runs.some((x) => x.id === r.id)) { S.runs.push({ ...r, imp: 'v1' }); if (Array.isArray(r.qs)) markSeen(r.qs); runs++; }
  }
  S.runs.sort((a, b) => (a.at || 0) - (b.at || 0));
  if (S.runs.length > LIMITS.runs) S.runs = S.runs.slice(-LIMITS.runs);
  // rest as v1: conf (max), days (max of fields 0–2: answers, seconds, new cards), read, st
  for (const [k, n] of Object.entries(v1.conf || {})) S.conf[k] = Math.max(S.conf[k] || 0, +n || 0);
  for (const [k, d] of Object.entries(v1.days || {})) {
    if (!Array.isArray(d)) continue;
    const a = (S.days[k] || []).slice();
    while (a.length < 6) a.push(0);
    for (let i = 0; i < 3; i++) a[i] = Math.max(a[i] || 0, +d[i] || 0);
    S.days[k] = a;
  }
  for (const [k, r] of Object.entries(v1.read || {})) if (Array.isArray(r) && (!S.read[k] || (r[2] || 0) > (S.read[k][2] || 0))) S.read[k] = r;
  for (const [k, r] of Object.entries(v1.st || {})) { const a = S.st[k]; if (r && (!a || (r.t || 0) > (a.t || 0))) S.st[k] = r; }
  S.imp = { v1: { at: nowMin(), cards, qs, runs } };
  reserveFix({ refill: true });
  save(true);
  hooks.afterMerge?.('v1', { cards, qs, runs });
  return { cards, qs, runs };
}
// Accept a received / opened object (10.9): v2 → mergeState, v1 → importV1, otherwise throws FOREIGN_FILE.
// Returns { kind: 'v2' | 'v1', changed, cards?, qs?, runs? }.
export function acceptData(obj) {
  const kind = recognise(obj);
  if (kind === 'v2') return { kind, changed: mergeState(obj) };
  if (kind === 'v1') { const r = importV1(obj); return { kind, changed: r.cards + r.qs + r.runs, ...r }; }
  throw new Error(FOREIGN_FILE);
}
// v1-compatible name used by the transfer screens: merge(obj) → number of changes (v2 or v1 data).
export const merge = (obj) => acceptData(obj).changed;

// ---------------------------------------------------------------- export --
// exportState(): the state without rev and set.gist (10.9).
export function exportState() {
  syncSeen();
  const copy = JSON.parse(JSON.stringify(S));
  delete copy.rev;
  delete copy.set.gist;
  return copy;
}

// ----------------------------------------------------------------- reset --
// 10.10: new state with a new id and created (new reserve), plan settings + toggles kept, onboarded = true,
// gist dropped (auto sync is switched off, Р44).
export function resetAll() {
  const keep = {};
  for (const k of PLAN_SETTINGS) keep[k] = Array.isArray(S.set[k]) ? S.set[k].slice() : S.set[k];
  const rev = S.rev || 0;
  S = fresh();
  Object.assign(S.set, keep, { onboarded: true, gist: null, t: nowMin() });
  S.rev = rev;
  seenCache = null;
  save(true);
  hooks.afterReset?.();
  return S;
}
