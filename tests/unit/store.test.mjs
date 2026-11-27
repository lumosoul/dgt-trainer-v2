// store.js — V2 §10, tests 14.1.6 (store part): format, save timing / rev, packing, seen bitmap, merge 10.7 field by
// field, import of v1 10.8 (conversion, idempotency, exam date, reserve without seen questions, v1 key untouched),
// exportState without gist and rev, file recognition, reset 10.10, quota trimming 3.1.
import '../helpers/dom-shim.mjs';
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readJSON, keyPlus } from '../helpers/data.mjs';
import { MemoryStorage } from '../helpers/dom-shim.mjs';
import * as util from '../../js/util.js';
import * as mdl from '../../js/model.js';
import * as mem from '../../js/memory.js';
import * as store from '../../js/store.js';

const M = mdl.buildModel({ core: readJSON('core'), cards: readJSON('cards'), questions: readJSON('questions') });
store.bindModel(M);
const NOW = new Date(2026, 10, 26, 10, 0);
let clock = NOW.getTime();
util._setClock(() => clock);
const nowM = () => Math.floor(clock / 60000);
const today = () => util.dayKey();

function reset() {
  globalThis.localStorage = new MemoryStorage();
  clock = NOW.getTime();
  store._replaceState(store.fresh());
  store.storage.ok = true; store.storage.full = false;
}
const otherState = (patch = {}) => Object.assign(store.fresh(), patch);
const cid = (i) => M.cardIds[i], qid = (i) => M.qIds[i];

describe('format and saving (10.2, 10.6)', () => {
  beforeEach(reset);
  test('fresh state: app/fmt marker without v, 8-char id, default settings', () => {
    const s = store.S;
    assert.equal(s.app, 'dgt-adaptive'); assert.equal(s.fmt, 1); assert.equal(s.v, undefined);
    assert.match(s.id, /^[a-z0-9]{8}$/);
    assert.equal(s.set.minMode, 'rec'); assert.equal(s.set.min, 45); assert.equal(s.set.sess, 15); assert.equal(s.set.ret, 0.9);
    assert.equal(s.set.examTime, '09:00'); assert.deepEqual(s.set.off, []);
    assert.deepEqual(Object.keys(s.cal).sort(), ['bN', 'bOk', 'delta', 'j', 'n', 't']);
    assert.deepEqual(Object.keys(s.plan).sort(), ['extra', 'msg', 'today']);
  });
  test('save(): debounced write of dgt2.progress, rev++ on every call, save(true) at once', async () => {
    const r0 = store.S.rev;
    store.save(); store.save();
    assert.equal(store.S.rev, r0 + 2);
    assert.equal(localStorage.getItem(store.KEY), null);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(localStorage.getItem(store.KEY));
    store.setSetting('min', 60);
    store.flush();
    assert.equal(JSON.parse(localStorage.getItem(store.KEY)).set.min, 60);
    store.save(true);
    for (const k of localStorage.writes) assert.ok(k.replace(/^-/, '').startsWith('dgt2.'), k);
  });
  test('packing precision (10.3) and v1-compatible views', () => {
    store.setCard(cid(0), { S: 1.903812, D: 5.28243, last: nowM() - 10, due: nowM() + 2000, n: 2, lapses: 1, ph: 0 });
    assert.deepEqual(store.S.c[cid(0)], [1.904, 5.28, nowM() - 10, nowM() + 2000, 2, 1, nowM(), 0]);
    const c = store.card(cid(0));
    assert.equal(c.S, 1.904); assert.equal(c.ph, 0);
    assert.deepEqual(store.cardState(cid(0)), [3, nowM() + 2000, nowM() - 10, 2, 1, nowM()]);        // level 3 «Знаю»
    store.setQuestion(qid(0), { S: 0.24, D: 7.19, last: nowM(), due: nowM() + 10, n: 1, wrong: 1, lastOk: 0 });
    assert.deepEqual(store.qState(qid(0)), [0, nowM() + 10, 1, 1, nowM()]);
    assert.equal(store.card('nope'), null);
  });
  test('seen bitmap: 2 201 bits in 368 base64 characters, bit i = question index i', () => {
    store.markSeen([qid(0), qid(7), qid(2200)]);
    assert.ok(store.isSeenBit(qid(7))); assert.ok(!store.isSeenBit(qid(8)));
    assert.equal(store.seenCount(), 3);
    store.save(true);
    const saved = JSON.parse(localStorage.getItem(store.KEY));
    assert.equal(saved.seen.length, 368);
    const bytes = store.b64ToBytes(saved.seen, 276);
    assert.equal(bytes[0], 0b10000001);
    assert.equal(bytes[275] & (1 << (2200 & 7)), 1 << (2200 & 7));
    store.addRun({ id: 'r1', qs: [qid(9)], at: nowM(), kind: 'test' });
    assert.ok(store.everSeen(qid(9)));
    store.setQuestion(qid(11), { S: 1, D: 5, last: 1, due: 1, n: 1, wrong: 0, lastOk: 1 });
    assert.ok(store.everSeen(qid(11)));
    assert.ok(!store.everSeen(qid(12)));
  });
  test('journals: calibration ≤ 800 with a counter of all records, pace ≤ 300, activity fields', () => {
    for (let i = 0; i < 850; i++) store.addCal([500, i % 2, 1, nowM() + i, 0]);
    assert.equal(store.S.cal.j.length, 800); assert.equal(store.S.cal.n, 850);
    assert.equal(store.S.cal.j[0][3], nowM() + 50);
    for (let i = 0; i < 320; i++) store.addPace('q', 200 + i);
    assert.equal(store.S.pace.q.length, 300);
    store.logActivity({ answer: 1, sec: 12.4, fresh: 1 });
    store.logActivity({ answer: 1, sec: 5, rev: 1, q: 0, examSec: 0 });
    store.logActivity(2, 30);                                               // v1 signature
    assert.deepEqual(store.S.days[today()], [4, 47, 1, 1, 0, 0]);
    assert.equal(store.spentToday(), 47); assert.equal(store.newToday(), 1);
  });
});

describe('merge v2 ↔ v2 (10.7)', () => {
  beforeEach(reset);
  test('cards / questions by larger t; seen OR; runs union by id, sorted, ≤ 200', () => {
    store.S.c[cid(0)] = [1, 5, 10, 20, 1, 0, 100, 0];
    store.S.c[cid(1)] = [2, 5, 10, 20, 1, 0, 300, 0];
    store.S.q[qid(0)] = [1, 5, 10, 20, 1, 0, 100, 1];
    store.markSeen(qid(1));
    store.S.runs = [{ id: 'a', at: 5 }, { id: 'b', at: 50 }];
    const o = otherState();
    o.c[cid(0)] = [3, 5, 10, 20, 2, 0, 200, 0];                             // newer
    o.c[cid(1)] = [9, 5, 10, 20, 9, 0, 250, 0];                             // older
    o.c[cid(2)] = [4, 5, 10, 20, 1, 0, 10, 0];                              // new
    o.c.bad = [1, 2];                                                       // invalid → ignored
    o.q[qid(0)] = [2, 5, 10, 20, 2, 1, 50, 0];                              // older
    const bits = new Uint8Array(276); bits[0] = 0b100; o.seen = store.bytesToB64(bits);
    o.runs = [{ id: 'b', at: 50 }, { id: 'c', at: 20 }];
    const n = store.mergeState(o);
    assert.equal(store.S.c[cid(0)][0], 3); assert.equal(store.S.c[cid(1)][0], 2); assert.equal(store.S.c[cid(2)][0], 4);
    assert.equal(store.S.c.bad, undefined);
    assert.equal(store.S.q[qid(0)][0], 1);
    assert.ok(store.isSeenBit(qid(1)) && store.isSeenBit(qid(2)));
    assert.deepEqual(store.S.runs.map((r) => r.id), ['a', 'c', 'b']);
    assert.equal(n, 3);                                                     // 2 cards + 1 run
    assert.equal(store.mergeState(o), 0);                                   // idempotent
    const many = otherState({ runs: Array.from({ length: 250 }, (_, i) => ({ id: `x${i}`, at: 1000 + i })) });
    store.mergeState(many);
    assert.equal(store.S.runs.length, 200);
    assert.equal(store.S.runs.at(-1).id, 'x249');
  });
  test('calibration journal: union without duplicates, sorted, ≤ 800; counters from the side with more; δ refitted', () => {
    store.S.cal = { j: [[700, 1, 1, 10, 0], [600, 0, 1, 30, 2]], n: 2, bN: 1, bOk: 1, delta: 0, t: 30 };
    const o = otherState();
    o.cal = { j: [[700, 1, 1, 10, 0], [800, 1, 0, 20, 3]], n: 900, bN: 20, bOk: 9, delta: 0.4, t: 40 };
    store.mergeState(o);
    assert.deepEqual(store.S.cal.j.map((r) => r[3]), [10, 20, 30]);
    assert.equal(store.S.cal.n, 900); assert.equal(store.S.cal.bN, 20); assert.equal(store.S.cal.bOk, 9);
    assert.equal(store.S.cal.delta, mdl.fitDelta(store.S.cal.j));
  });
  test('pace by pace.t; hist by spentSec then t; days max per field; read/st/conf as v1; plan.extra max', () => {
    store.S.pace = { nS: [1], nT: [2], rS: [3], rT: [4], q: [5], t: 10 };
    store.S.hist = { d1: [1, 2, 3, 4, 100, 9, 9, 5], d2: [1, 2, 3, 4, 100, 9, 9, 5] };
    store.S.days = { d1: [1, 100, 0, 0, 0, 0] };
    store.S.conf = { 'a|b': 2 }; store.S.read = { k: [10, 1, 5] }; store.S.st = { 3: { pass: false, t: 9 } };
    store.S.plan.extra = { d1: 10 }; store.S.plan.today = { day: 'd1', mine: true }; store.S.plan.msg = { day: 'd1', mine: true };
    const o = otherState();
    o.pace = { nS: [9], nT: [9], rS: [9], rT: [9], q: [9], t: 20 };
    o.hist = { d1: [7, 7, 7, 7, 200, 9, 9, 1], d2: [7, 7, 7, 7, 100, 9, 9, 6] };
    o.days = { d1: [5, 50, 3, 1, 2, 60], d2: [1, 1, 1, 1, 1, 1] };
    o.conf = { 'a|b': 1, 'c|d': 4 }; o.read = { k: [50, 2, 9] }; o.st = { 3: { pass: true, t: 10 } };
    o.plan = { extra: { d1: 5, d2: 20 }, today: { day: 'd1' }, msg: { day: 'd1' } };
    store.mergeState(o);
    assert.deepEqual(store.S.pace.nS, [9]); assert.equal(store.S.pace.t, 20);
    assert.equal(store.S.hist.d1[0], 7); assert.equal(store.S.hist.d2[0], 7);
    assert.deepEqual(store.S.days.d1, [5, 100, 3, 1, 2, 60]); assert.deepEqual(store.S.days.d2, [1, 1, 1, 1, 1, 1]);
    assert.deepEqual(store.S.conf, { 'a|b': 2, 'c|d': 4 });
    assert.deepEqual(store.S.read.k, [50, 2, 9]); assert.equal(store.S.st[3].pass, true);
    assert.deepEqual(store.S.plan.extra, { d1: 10, d2: 20 });
    assert.equal(store.S.plan.today.mine, true); assert.equal(store.S.plan.msg.mine, true);
  });
  test('reserve / id / created by Р33 (earlier installation), used/burned union, ctl max, seen questions replaced', () => {
    const mine = mdl.selectReserve(M, { id: store.S.id });
    store.S.res = { ids: mine, seed: store.S.id, at: 1, used: ['u1'], burned: ['b1'], ctl: 1 };
    store.S.created = 1000;
    const o = otherState({ id: 'earlier1', created: 500 });
    const theirs = mdl.selectReserve(M, { id: 'earlier1' });
    o.res = { ids: theirs, seed: 'earlier1', at: 1, used: ['u2'], burned: [], ctl: 3 };
    o.q[theirs[0]] = [3, 5, 10, 20, 1, 0, 50, 1];                           // seen on the other device
    store.mergeState(o);
    assert.equal(store.S.id, 'earlier1'); assert.equal(store.S.created, 500);
    assert.equal(store.S.res.ids.length, 90);
    assert.ok(!store.S.res.ids.includes(theirs[0]));
    assert.ok(store.S.res.burned.includes(theirs[0]) && store.S.res.burned.includes('b1'));
    assert.deepEqual(new Set(store.S.res.used), new Set(['u1', 'u2']));
    assert.equal(store.S.res.ctl, 3);
    const keep = theirs.filter((q) => q !== theirs[0]);
    for (const q of keep) assert.ok(store.S.res.ids.includes(q));
    for (const q of store.S.res.ids) assert.ok(!store.everSeen(q));
  });
  test('Р33 with equal `created`: the smaller id wins on both devices, whatever the direction of the merge', () => {
    const mk = (id) => { const s = otherState({ id, created: 777 }); s.res = { ids: mdl.selectReserve(M, { id }), seed: id, at: 1, used: [], burned: [], ctl: 0 }; return s; };
    const a = mk('aaaa1111'), b = mk('zzzz9999');
    const mergedOn = (mine, theirs) => {
      reset();
      store._replaceState(JSON.parse(JSON.stringify(mine)));
      store.mergeState(JSON.parse(JSON.stringify(theirs)));
      return { id: store.S.id, res: store.S.res.ids.slice().sort() };
    };
    const onA = mergedOn(a, b), onB = mergedOn(b, a);
    assert.equal(onA.id, 'aaaa1111'); assert.equal(onB.id, 'aaaa1111');
    assert.deepEqual(onA.res, onB.res);
  });
  test('diag: earlier; outcome: union by date; imp: fresher; set: fresher, gist and onboarded local', () => {
    store.S.diag = { at: 50, n: 20, ok: 9 };
    store.S.outcome = [{ date: '2026-12-01', result: 'fail', at: 5 }];
    store.S.imp = { v1: { at: 10, cards: 1 } };
    store.S.set = { ...store.S.set, min: 30, t: 10, gist: { token: 'mine' }, onboarded: true };
    const o = otherState();
    o.diag = { at: 40, n: 20, ok: 12 };
    o.outcome = [{ date: '2027-01-14', result: 'pass', at: 9 }];
    o.imp = { v1: { at: 20, cards: 2 } };
    o.set = { ...o.set, min: 90, t: 20, gist: { token: 'theirs' }, onboarded: false };
    store.mergeState(o);
    assert.equal(store.S.diag.ok, 12);
    assert.deepEqual(store.S.outcome.map((x) => x.date), ['2026-12-01', '2027-01-14']);
    assert.equal(store.S.imp.v1.cards, 2);
    assert.equal(store.S.set.min, 90); assert.equal(store.S.set.gist.token, 'mine'); assert.equal(store.S.set.onboarded, true);
  });
  test('recognition (10.9): v2 → merge, v1 → import, otherwise an error', () => {
    assert.equal(store.recognise(otherState()), 'v2');
    assert.equal(store.recognise({ v: 2, c: {} }), 'v1');
    assert.equal(store.recognise({ v: 3 }), null);
    assert.equal(store.recognise({ app: 'dgt-intensive', fmt: 1 }), null);
    assert.throws(() => store.acceptData({ foo: 1 }), /Это не файл прогресса DGT Адаптив или классической версии/);
    assert.throws(() => store.mergeState({ v: 2 }), /не файл/);
    assert.equal(store.acceptData(otherState()).kind, 'v2');
    assert.equal(store.acceptData({ v: 2, c: {}, q: {} }).kind, 'v1');
    assert.equal(typeof store.merge(otherState()), 'number');
  });
});

describe('import of the classic version (10.8)', () => {
  beforeEach(reset);
  const v1 = () => ({
    v: 2, id: 'v1device', created: 1,
    set: { exam: keyPlus(NOW, 40), lang: 'ru', intro: false, auto: false, real: true, sound: false, min: 20 },
    c: Object.fromEntries([1, 2, 3, 4, 5, 6].map((lv, i) => [cid(i), [lv, nowM() + 100 * lv, nowM() - 50, 3, 1, nowM() - 40]])),
    q: { [qid(0)]: [1, 0, 3, 1, nowM() - 30], [qid(1)]: [1, 0, 2, 1, nowM() - 30], [qid(2)]: [0, nowM() + 600, 2, 2, nowM() - 20] },
    runs: [{ id: 'run1', kind: 'mock', mode: 'exam', qs: [qid(3), qid(4)], score: 27, total: 30, at: nowM() - 100, done: true }],
    conf: { 'x|y': 3 }, days: { '2026-11-20': [10, 600, 4] }, read: { r: [30, 1, 1] }, st: { 2: { pass: true, t: 5 } },
  });
  test('conversion 5.14, seen questions, runs, rest; summary; v1 key untouched', () => {
    const raw = JSON.stringify(v1());
    localStorage.setItem(store.V1_KEY, raw);
    localStorage.writes.length = 0;
    const found = store.readV1();
    assert.deepEqual(store.v1Summary(found), { cards: 6, qs: 3, runs: 1 });
    store.S.res = { ids: mdl.selectReserve(M, { id: store.S.id }), seed: store.S.id, at: 1, used: [], burned: [], ctl: 0 };
    const r = store.importV1(found);
    assert.deepEqual(r, { cards: 6, qs: 3, runs: 1 });
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((lv, i) => store.card(cid(i)).S), [0.3, 1, 3, 7, 16, 35]);
    const c3 = store.card(cid(2));
    assert.equal(c3.D, 5); assert.equal(c3.due, nowM() + 300); assert.equal(c3.lapses, 1); assert.equal(c3.ph, 0); assert.equal(c3.t, nowM() - 40);
    assert.equal(store.question(qid(0)).S, 7);                              // n − wrong = 3 − 1 = 2 → S = 7
    assert.equal(store.question(qid(1)).S, 3);                              // 2 − 1 = 1 → 3
    const q2 = store.question(qid(2));
    assert.equal(q2.S, 0.3); assert.equal(q2.D, 7); assert.equal(q2.lastOk, 0); assert.equal(q2.due, nowM() + 600);
    for (const q of [qid(0), qid(1), qid(2), qid(3), qid(4)]) assert.ok(store.everSeen(q));
    assert.equal(store.S.runs[0].imp, 'v1');
    assert.equal(store.S.conf['x|y'], 3);
    assert.deepEqual(store.S.days['2026-11-20'], [10, 600, 4, 0, 0, 0]);
    assert.equal(store.S.set.exam, keyPlus(NOW, 40)); assert.equal(store.S.set.examGuess, false);
    assert.equal(store.S.set.lang, 'ru'); assert.equal(store.S.set.intro, false);              // not onboarded yet
    assert.equal(store.S.imp.v1.cards, 6);
    for (const q of store.S.res.ids) assert.ok(!store.everSeen(q));
    assert.equal(store.S.res.ids.length, 90);
    assert.equal(localStorage.getItem(store.V1_KEY), raw);                 // byte-identical
    assert.ok(!localStorage.writes.includes(store.V1_KEY) && !localStorage.writes.includes(`-${store.V1_KEY}`));
  });
  test('idempotent; newer v2 records win; exam date only if none or guessed; settings only before onboarding', () => {
    store.S.set.exam = keyPlus(NOW, 10); store.S.set.examGuess = false; store.S.set.onboarded = true; store.S.set.lang = 'en';
    const data = v1();
    const first = store.importV1(data);
    assert.equal(first.cards, 6);
    assert.equal(store.S.set.exam, keyPlus(NOW, 10));                      // v2 date kept
    assert.equal(store.S.set.lang, 'en');
    const snap = JSON.stringify({ c: store.S.c, q: store.S.q, runs: store.S.runs, days: store.S.days, conf: store.S.conf });
    const again = store.importV1(data);
    assert.deepEqual(again, { cards: 0, qs: 0, runs: 0 });
    assert.equal(JSON.stringify({ c: store.S.c, q: store.S.q, runs: store.S.runs, days: store.S.days, conf: store.S.conf }), snap);
    store.S.c[cid(0)][store.CI.t] = nowM() + 5;                             // answered in v2 later
    store.S.c[cid(0)][store.CI.S] = 99;
    store.importV1(data);
    assert.equal(store.card(cid(0)).S, 99);
    store.S.set.examGuess = true;
    store.importV1(data);
    assert.equal(store.S.set.exam, keyPlus(NOW, 40));                      // guessed date replaced
    reset();
    const past = v1(); past.set.exam = keyPlus(NOW, -2);
    store.importV1(past);
    assert.equal(store.S.set.exam, null);                                    // a past date is not taken
  });
  test('readV1: only v === 2 with at least one card or question', () => {
    assert.equal(store.readV1(), null);
    localStorage.setItem(store.V1_KEY, JSON.stringify({ v: 2, c: {}, q: {} }));
    assert.equal(store.readV1(), null);
    localStorage.setItem(store.V1_KEY, JSON.stringify({ v: 1, c: { a: [1] } }));
    assert.equal(store.readV1(), null);
    localStorage.setItem(store.V1_KEY, '{broken');
    assert.equal(store.readV1(), null);
  });
});

describe('export, reset, quota (10.9, 10.10, 3.1)', () => {
  beforeEach(reset);
  test('exportState(): without rev and set.gist, seen encoded, a v2 file', () => {
    store.S.set.gist = { token: 'secret', id: 'g' };
    store.markSeen(qid(3));
    const e = store.exportState();
    assert.equal(e.rev, undefined); assert.equal(e.set.gist, undefined);
    assert.equal(store.S.set.gist.token, 'secret');
    assert.equal(store.recognise(e), 'v2');
    assert.ok(e.seen.length === 368);
  });
  test('resetAll(): new id and created, plan settings kept, onboarded, gist dropped (Р44)', () => {
    Object.assign(store.S.set, { exam: '2027-01-14', examGuess: true, examTime: '10:30', minMode: 'fixed', min: 75, off: [0], sess: 20,
      ret: 0.92, lang: 'ru', intro: false, gist: { token: 't' }, onboarded: true, diagAsked: true });
    store.S.c[cid(0)] = [1, 5, 1, 1, 1, 0, 1, 0];
    store.S.diag = { at: 1 };
    const oldId = store.S.id;
    clock += 60000 * 5;
    store.resetAll();
    assert.notEqual(store.S.id, oldId);
    assert.equal(store.S.created, nowM());
    assert.deepEqual(store.S.c, {}); assert.equal(store.S.diag, null); assert.equal(store.S.res, null);
    const s = store.S.set;
    assert.equal(s.exam, '2027-01-14'); assert.equal(s.examGuess, true); assert.equal(s.examTime, '10:30'); assert.equal(s.minMode, 'fixed');
    assert.equal(s.min, 75); assert.deepEqual(s.off, [0]); assert.equal(s.sess, 20); assert.equal(s.ret, 0.92); assert.equal(s.lang, 'ru');
    assert.equal(s.intro, false); assert.equal(s.onboarded, true); assert.equal(s.gist, null); assert.equal(s.diagAsked, false);
  });
  test('QuotaExceededError: journal 400, runs 100, hist 120 days; then the «нет места» flag', () => {
    globalThis.localStorage = new MemoryStorage(Infinity);
    for (let i = 0; i < 800; i++) store.S.cal.j.push([500, 1, 1, i, 0]);
    store.S.runs = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, at: i, qs: [], pad: 'x'.repeat(400) }));
    for (let d = 0; d < 300; d++) store.S.hist[keyPlus(NOW, -d)] = [1, 2, 3, 4, 5, 6, 7, 8];
    store.save(true);
    const full = localStorage.getItem(store.KEY).length;
    globalThis.localStorage = new MemoryStorage(full - 1000);
    localStorage.setItem('other.app', 'x');
    store.save(true);
    assert.equal(store.S.cal.j.length, 400); assert.equal(store.S.runs.length, 100); assert.equal(Object.keys(store.S.hist).length, 120);
    assert.equal(store.storage.full, false);
    assert.ok(localStorage.getItem(store.KEY));
    assert.equal(localStorage.getItem('other.app'), 'x');                  // foreign keys never removed
    globalThis.localStorage = new MemoryStorage(200);
    localStorage.setItem(store.KEY, '{}');
    store.save(true);
    assert.equal(store.storage.full, true);
  });
  test('cache and active run use only dgt2.* keys', () => {
    store.writeCache({ day: 'x' });
    assert.deepEqual(store.readCache(), { day: 'x' });
    store.saveActiveRun({ id: 'r' });
    assert.deepEqual(store.loadActiveRun(), { id: 'r' });
    store.clearActiveRun();
    assert.equal(store.loadActiveRun(), null);
    for (const k of localStorage.writes) assert.ok(k.replace(/^-/, '').startsWith('dgt2.'), k);
    void mem;
  });
});
