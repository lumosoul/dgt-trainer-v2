// srs.js — the glue (V2 5.6–5.13, 6.3–6.4, 7, 8, 9.9–9.14, 10.4): grading through memory.js, p logged before every
// bank answer, demotion of linked cards, diagnostic without states, reserve / control / burning, exams, fixed norm,
// re-planning message, session gain, streak with days off, import from the classic version.
import '../helpers/dom-shim.mjs';
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadData, keyPlus } from '../helpers/data.mjs';
import { MemoryStorage } from '../helpers/dom-shim.mjs';
import * as util from '../../js/util.js';
import * as mem from '../../js/memory.js';
import * as mdl from '../../js/model.js';
import * as store from '../../js/store.js';
import * as srs from '../../js/srs.js';

const D = loadData();
const START = new Date(2026, 10, 26, 10, 0).getTime();
let clock = START;
util._setClock(() => clock);
const nowM = () => Math.floor(clock / 60000);
const M = srs.init(D);
const sign = D.cards.find((c) => c.k === 'sg' && (D.cardQs.get(c.id) || []).length);
const fact = D.cards.find((c) => c.k !== 'sg' && (D.cardQs.get(c.id) || []).length);

function fresh(patch = {}) {
  globalThis.localStorage = new MemoryStorage();
  clock = START;
  store._replaceState(store.fresh());
  Object.assign(store.S.set, { onboarded: true, exam: keyPlus(new Date(START), 30), minMode: 'fixed', min: 30, ...patch });
  srs.init(D);
}

describe('cards (5.6, 5.7, Р3, Р48)', () => {
  beforeEach(() => fresh());
  test('introduction → «знакомится», counted as new; fast right first answer → G = 3, S0(3); pace = intro + answer', () => {
    srs.introduce(fact.id, 4000);
    const st = store.card(fact.id);
    assert.equal(st.ph, 1); assert.equal(st.S, 0); assert.equal(srs.level(fact.id), 1);
    assert.equal(store.newToday(), 1);
    clock += 20000;
    const r = srs.gradeCard(fact.id, true, 3000);
    assert.equal(r.G, 3);
    assert.equal(store.card(fact.id).S, Math.round(mem.S0(3) * 1000) / 1000);
    assert.equal(store.card(fact.id).ph, 0);
    assert.equal(store.newToday(), 1);                                      // not counted twice
    assert.deepEqual(store.S.pace.nT, [70]);                                 // (4 000 + 3 000) ms → 70 tenths
    assert.equal(store.dayStats().answers, 1);
    assert.equal(r.role, 'fresh');
  });
  test('new card without introduction → G = 2; overload factor for the second new card of the day (Р48)', () => {
    const a = D.cards[10].id, b = D.cards[11].id;
    assert.equal(srs.gradeCard(a, true, 2000).G, 2);
    assert.equal(store.card(a).S, Math.round(mem.S0(2) * 1000) / 1000);
    srs.gradeCard(b, true, 2000);
    assert.equal(store.card(b).S, Math.round(mem.S0(2) / (1 + 1 / 1000) * 1000) / 1000);
    assert.equal(store.newToday(), 2);
  });
  test('slow, wrong, anti-farming (Р3), confusions of signs', () => {
    srs.introduce(sign.id); srs.gradeCard(sign.id, true, 7000);
    assert.equal(store.card(sign.id).lapses, 0);
    const S1 = store.card(sign.id).S;
    assert.equal(S1, Math.round(mem.S0(2) * 1000) / 1000);                  // > 6 s for a sign → G = 2
    clock += 5 * 60000;
    assert.equal(srs.gradeCard(sign.id, true, 1000).G, 3);
    assert.equal(store.card(sign.id).S, S1);                                // < 10 min: S unchanged
    const other = D.cards.find((c) => c.k === 'sg' && c.id !== sign.id);
    const r = srs.gradeCard(sign.id, false, 1000, other.id, { again: true });
    assert.equal(r.G, 1); assert.equal(store.card(sign.id).lapses, 1);
    assert.equal(store.S.conf[[sign.id, other.id].sort().join('|')], 1);
    assert.equal(store.S.pace.rS.length, 0);                                // repeats after a mistake are not paced
  });
  test('final wave (5.9, acceptance 12): a strong card answered now is due at the start of the last study day', () => {
    fresh({ exam: keyPlus(new Date(START), 10) });
    const id = fact.id;
    store.setCard(id, { S: 20, D: 5, last: nowM() - 20 * 1440, due: nowM(), n: 3, lapses: 0, ph: 0 });
    srs.gradeCard(id, true, 2000);
    const c = srs.cal();
    const st = store.card(id);
    const RT = mem.retr((c.examTmin - st.last) / 1440, st.S);
    if (RT < 0.92) assert.equal(st.due, c.lastStudyStart);
    else assert.ok(st.due > c.lastStudyStart);
    store.setCard(id, { S: 3.5, D: 5, last: nowM() - 3.5 * 1440, due: nowM(), n: 3, lapses: 0, ph: 0 });
    srs.gradeCard(id, true, 2000);
    const st2 = store.card(id);
    assert.ok(st2.S > 9.5 && mem.interval(st2.S) * 1440 > c.lastStudyStart - nowM());   // the interval passes the last study day
    assert.ok(mem.retr((c.examTmin - st2.last) / 1440, st2.S) < 0.92);
    assert.equal(st2.due, c.lastStudyStart);
  });
});

describe('bank questions (5.12, 5.13, 6.3, 6.4, Р9)', () => {
  beforeEach(() => fresh());
  test('p is predicted before the answer and logged with first / source; b counters on first answers', () => {
    const q = D.questions[5];
    const pr = srs.predictQuestion(q.id);
    assert.equal(pr.first, true); assert.equal(pr.K, 0); assert.ok(pr.bElig);
    srs.answerQuestion(q.id, true, { src: srs.SRC.session, ms: 15000, pred: pr });
    assert.deepEqual(store.S.cal.j.at(-1).slice(0, 3), [Math.round(pr.p * 1000), 1, 1]);
    assert.equal(store.S.cal.j.at(-1)[4], 0);
    assert.equal(store.S.cal.n, 1); assert.equal(store.S.cal.bN, 1); assert.equal(store.S.cal.bOk, 1);
    assert.ok(store.isSeenBit(q.id));
    assert.deepEqual(store.S.pace.q, [150]);
    assert.equal(store.question(q.id).lastOk, 1);
    clock += 3600e3;
    const pr2 = srs.predictQuestion(q.id);
    assert.ok(pr2.Dq > 0 && pr2.p > pr.p);
    srs.answerQuestion(q.id, false, { src: srs.SRC.test });
    const rec = store.S.cal.j.at(-1);
    assert.equal(rec[0], Math.round(pr2.p * 1000)); assert.equal(rec[1], 0); assert.equal(rec[2], 0); assert.equal(rec[4], 4);
    assert.equal(store.S.cal.bN, 1);
    assert.equal(store.question(q.id).lastOk, 0);
    assert.deepEqual(srs.errorIds(), [q.id]);
    assert.equal(srs.calib().b, mdl.fitB(1, 1));
  });
  test('a wrong answer demotes the linked learned cards (G = 1, +10 min, lapses + 1, n unchanged, not in days)', () => {
    const q = D.questions.find((x) => x.c.length >= 2);
    const [c1, c2] = q.c;
    store.setCard(c1, { S: 12, D: 5, last: nowM() - 3 * 1440, due: nowM() + 9 * 1440, n: 4, lapses: 0, ph: 0 });
    store.setCard(c2, { S: 0, D: 0, last: nowM(), due: nowM(), n: 0, lapses: 0, ph: 1 });          // «знакомится»: untouched
    const before = store.dayStats();
    srs.answerQuestion(q.id, false, { src: srs.SRC.session, ms: 9000 });
    const a = store.card(c1);
    assert.ok(a.S < 12); assert.equal(a.due, nowM() + 10); assert.equal(a.lapses, 1); assert.equal(a.n, 4);
    assert.equal(store.card(c2).ph, 1);
    const after = store.dayStats();
    assert.equal(after.answers - before.answers, 1); assert.equal(after.rev - before.rev, 0); assert.equal(after.q - before.q, 1);
  });
  test('diagnostic answers: journal (source 1) and b only — no states, no demotion (Р9)', () => {
    const qs = srs.diagQuestions();
    assert.equal(qs.length, 20);
    assert.ok(qs.every((q) => !srs.inReserve(q)));
    const q = D.q.get(qs[0]);
    store.setCard(q.c[0], { S: 12, D: 5, last: nowM() - 1440, due: nowM() + 1440, n: 4, lapses: 0, ph: 0 });
    srs.answerQuestion(q.id, false, { src: srs.SRC.diag, ms: 20000 });
    assert.equal(store.question(q.id), null);
    assert.equal(store.card(q.c[0]).S, 12);
    assert.equal(store.S.cal.j.at(-1)[4], 1);
    assert.ok(store.everSeen(q.id));
    assert.ok(!srs.diagQuestions().includes(q.id));
  });
});

describe('reserve, control, exams (7, 6.4, 10.4)', () => {
  beforeEach(() => fresh());
  test('reserve: 90 deterministic questions, never in a session queue', () => {
    const r = srs.ensureReserve();
    assert.equal(r.ids.length, 90);
    assert.deepEqual(r.ids, mdl.selectReserve(M, { id: store.S.id }));
    for (const id of store.S.c ? Object.keys(store.S.c) : []) void id;
    for (let i = 0; i < M.NC; i++) store.S.c[M.cardIds[i]] = store.packCard({ S: 30, D: 4, last: nowM() - 2880, due: nowM() + 20 * 1440, n: 3, lapses: 0, t: nowM(), ph: 0 });
    store.save(); srs.invalidate();
    const queue = srs.sessionQueue({ budgetSec: 3600, extra: true });
    assert.ok(queue.bank.length > 0);
    for (const q of queue.bank.concat(queue.err)) assert.ok(!srs.inReserve(q));
    for (const q of srs.mockQuestions(Math.random)) assert.ok(!srs.inReserve(q));
  });
  test('route coverage = what the plan reaches: 7 days × 15 min (every variant ties at P ≈ 0, Р17 picks L = 1)', () => {
    fresh({ exam: keyPlus(new Date(START), 7), min: 15 });
    const plan = srs.previewPlan({ exam: store.S.set.exam, examTime: '09:00', off: [] }, 15);
    const set = srs.routeCoverage(plan.L), real = srs.routeCoverage(plan.L, plan.learnedNew);
    assert.ok(plan.learnedNew < set.cards, `${plan.learnedNew} < ${set.cards}`);
    assert.equal(real.cards, plan.learnedNew);
    assert.ok(real.outCards > 0 && real.mass < set.mass);
    assert.ok(real.tiers[3].in === 0 && real.tiers[0].in > 0, 'reached cards come from the start of the spiral (Ядро)');
    const wide = srs.previewPlan({ exam: keyPlus(new Date(START), 90), examTime: '09:00', off: [] }, 450);
    assert.deepEqual(srs.routeCoverage(wide.L, wide.learnedNew).tiers, srs.routeCoverage(wide.L).tiers, 'a plan that completes its set shows the set');
  });
  test('burning never refills the reserve from the test being started; burned questions stay «первый раз» (7.4, 6.4)', () => {
    let checked = 0;
    for (let k = 0; k < 12; k++) {                              // several installations: reserves differ by S.id
      fresh();
      store.S.id = `inst${k}`;
      srs.ensureReserve();
      for (const t1 of D.core.tests.filter((t) => t.q.some((q) => srs.inReserve(q))).slice(0, 8)) {
        const res0 = new Set(store.S.res.ids);
        const run = srs.startExam({ src: t1.id, kind: 'test', mode: 'exam', qids: t1.q });
        assert.equal(srs.reserveCount(t1.q), 0, `${t1.id}: a question of the test went back into the reserve`);
        assert.equal(store.S.res.ids.length, 90);
        for (const q of run.burned) { assert.ok(res0.has(q)); assert.equal(run.pk[q] & 1, 1, `${q}: burned reserve question must be first-time`); }
        checked++;
      }
    }
    assert.ok(checked > 20);
  });
  test('fixed test with reserve questions burns them at the start (7.4); control takes 30 and refills (7.3)', () => {
    srs.ensureReserve();
    const test1 = D.core.tests.find((t) => t.q.some((q) => srs.inReserve(q)));
    const n = srs.reserveCount(test1.q);
    assert.ok(n > 0);
    const run = srs.startExam({ src: test1.id, kind: 'test', mode: 'exam', qids: test1.q });
    assert.equal(run.burned.length, n);
    assert.equal(srs.reserveCount(test1.q), 0);
    assert.equal(store.S.res.ids.length, 90);
    for (const q of store.S.res.ids) assert.ok(!store.everSeen(q));
    assert.equal(Object.keys(run.p).length, test1.q.length);
    assert.ok(run.exp > 0);
    const ctl = srs.takeControl();
    assert.equal(ctl.length, 30);
    assert.equal(store.S.res.ctl, 1);
    assert.equal(store.S.res.used.length, 30);
    assert.equal(store.S.res.ids.length, 90);
    for (const q of ctl) assert.ok(!store.S.res.ids.includes(q));
  });
  test('exam mode: p of all questions at the start, journal at the finish (unanswered = wrong), time ≤ 30 min', () => {
    const qids = srs.mockQuestions(mdl.toPred ? Math.random : Math.random);
    const extra = srs.startExam({ src: 'mock', kind: 'mock', mode: 'exam', qids });
    const run = { id: 'm1', src: 'mock', kind: 'mock', mode: 'exam', title: 'Пробный экзамен', ...extra, ans: {}, dur: 2400, at: nowM() };
    const right = new Set(qids.slice(0, 20));
    for (const q of qids.slice(0, 25)) run.ans[q] = 0;
    const n0 = store.S.cal.n;
    const res = srs.finishExam(run, (q) => right.has(q));
    assert.equal(res.score, 20); assert.equal(res.total, 30);
    assert.equal(store.S.cal.n - n0, 30);
    const recs = store.S.cal.j.slice(-30);
    assert.ok(recs.every((r) => r[4] === 2));
    assert.equal(recs.filter((r) => r[1] === 1).length, 20);
    for (const q of qids.slice(25)) assert.equal(store.question(q), null);     // unanswered: no state
    for (const q of qids.slice(0, 25)) assert.ok(store.question(q));
    assert.equal(store.dayStats().examSec, 1800);
    const saved = store.S.runs.find((r) => r.id === 'm1');
    assert.equal(saved.kind, 'mock'); assert.ok(saved.p && saved.exp > 0); assert.equal(saved.done, true);
    assert.equal(srs.srcOfRun('ctl'), 3); assert.equal(srs.srcOfRun('diag'), 1); assert.equal(srs.srcOfRun('stage:3'), 0);
    assert.equal(srs.srcOfRun('dgt000', 'test'), 4);
  });
  test('diagnostic run → S.diag; the recommendation is recomputed afterwards', () => {
    const qids = srs.diagQuestions();
    for (const [i, q] of qids.entries()) srs.answerQuestion(q, i < 12, { src: srs.SRC.diag, ms: 20000 });
    srs.finishExam({ id: 'd1', src: 'diag', kind: 'diag', mode: 'train', qs: qids, ans: Object.fromEntries(qids.map((q) => [q, 0])), at: nowM() },
      (q) => qids.indexOf(q) < 12);
    assert.deepEqual({ n: store.S.diag.n, ok: store.S.diag.ok, run: store.S.diag.run }, { n: 20, ok: 12, run: 'd1' });
    assert.ok(srs.diagDone());
    assert.ok(srs.calib().b > 0.45);
  });
  test('Р50: first answers that calibrate b are not counted again in δ (one mock 24/30 with nothing learned)', () => {
    const qids = D.questions.map((q) => q.id).filter((id) => !store.everSeen(id)).slice(0, 30);
    for (const [i, q] of qids.entries()) {
      const pr = srs.predictQuestion(q);
      assert.ok(pr.first && pr.bElig, 'never seen, nothing learned → b-eligible');
      srs.answerQuestion(q, i < 24, { src: srs.SRC.mock, ms: 30000, pred: pr });
    }
    assert.deepEqual([store.S.cal.bN, store.S.cal.bOk], [30, 24]);
    assert.ok(store.S.cal.j.every((r) => r[5] === 1), 'b-records carry the 6th field 1');
    assert.equal(store.S.cal.n, 30, 'they still count in n_cal');
    const k = srs.calib();
    assert.ok(Math.abs(k.b - (20 * mdl.B0 + 24) / 50) < 1e-9);
    assert.equal(k.delta, mdl.fitDelta([]), 'δ stays at the cautious prior');
    assert.ok(mdl.fitDelta(store.S.cal.j) > k.delta + 0.5, 'the old code (all records in δ) would have shifted δ up');
    // a repeated answer (not b-eligible) does enter δ
    clock += 2 * 86400e3;
    srs.answerQuestion(qids[0], true, { src: srs.SRC.session, ms: 15000 });
    assert.equal(store.S.cal.j.at(-1).length, 5);
    assert.notEqual(srs.calib().delta, k.delta);
  });
});

describe('Р51: the consolidation anchor does not lock out a learner who fell behind', () => {
  beforeEach(() => fresh({ min: 120 }));
  const examKey = () => store.S.set.exam;
  test('behind: 30 days set, nothing done for 24 days → the phase moves later, chance rises, banner explains', async () => {
    srs.cal();
    const from0 = store.S.plan.phase.from;
    assert.equal(from0, keyPlus(new Date(START), 24), 'anchored: K(30) = 6 days before the exam');
    clock += 24 * 86400e3;
    const c = srs.cal();
    assert.equal(c.N - c.K, 0, 'today is inside the anchored phase: no learning days left');
    const pa = (await import('../../js/planner.js')).planAt(srs.base({ cal: c }), 120).p;
    const r = await srs.refresh({ today: true });
    assert.ok(store.S.plan.phase.from > from0, `moved: ${store.S.plan.phase.from}`);
    assert.equal(store.S.plan.phase.exam, examKey());
    const c2 = srs.cal();
    assert.ok(c2.N - c2.K >= 4, 'learning days are back');
    assert.ok(r.fc.p > pa + 0.2, `chance ${pa} → ${r.fc.p}`);
    assert.ok(srs.phaseMoved());
    assert.match(srs.planMessage().text, /^Закрепление перенесено на .+: ещё \d+ дн(я|ей|ь) учим новое/);
    // once a day: a second refresh does not move it again
    const from1 = store.S.plan.phase.from;
    await srs.refresh({ today: true });
    assert.equal(store.S.plan.phase.from, from1);
  });
  test('on track: everything learned and strong → the anchored phase stays', async () => {
    srs.cal();
    const from0 = store.S.plan.phase.from;
    clock += 24 * 86400e3;
    const t = nowM();
    for (const c of D.cards) store.setCard(c.id, { S: 400, D: 4, last: t - 1440, due: t + 300 * 1440, n: 6, lapses: 0, ph: 0 });
    srs.invalidate();
    await srs.refresh({ today: true });
    assert.equal(store.S.plan.phase.from, from0);
    assert.equal(srs.phaseMoved(), null);
  });
  test('before the phase nothing is checked', async () => {
    srs.cal();
    const from0 = store.S.plan.phase.from;
    clock += 10 * 86400e3;
    await srs.refresh({ today: true });
    assert.equal(store.S.plan.phase.from, from0);
  });
});

describe('forecast, norm, re-planning, sessions (9.9–9.14)', () => {
  beforeEach(() => fresh());
  test('refresh(): plan forecast with a range, a fixed norm (Р29), hist and cache', async () => {
    const r = await srs.refresh({ today: true });
    assert.ok(r.fc.p >= 0 && r.fc.lo <= r.fc.p && r.fc.p <= r.fc.hi);
    assert.ok(r.now.p >= 0 && r.now.prelim);
    const td = store.S.plan.today;
    assert.equal(td.day, util.dayKey());
    assert.ok(td.normSec > 0 && td.normSec <= 30 * 60 + 60);
    assert.ok(store.S.hist[util.dayKey()]);
    assert.ok(store.readCache().fc);
    const norm0 = td.normSec;
    const ids = srs.sessionQueue().fresh.slice(0, 5);
    for (const id of ids) { srs.introduce(id, 3000); srs.gradeCard(id, true, 3000); }
    await srs.refresh();
    assert.equal(store.S.plan.today.normSec, norm0);                       // fixed for the day
    assert.ok(store.S.plan.today.done.fresh >= 5);
    const td1 = JSON.stringify(store.S.plan.today);
    store.setSetting('sess', 0);
    await srs.refresh();
    assert.equal(JSON.stringify(store.S.plan.today), td1);                 // the session length does not re-plan the day
    store.setSetting('min', 60);
    await srs.refresh();
    assert.ok(store.S.plan.today.normSec > norm0);                         // minutes changed → recomputed
    const ns = srs.normStatus();
    assert.ok(ns.spent > 0 && ns.leftSec > 0 && !ns.done);
  });
  test('«Как рекомендовано»: m = the recommendation; minutesPlanned()', async () => {
    fresh({ minMode: 'rec' });
    const r = await srs.refresh();
    assert.ok(r.rec && r.rec.rec % 5 === 0);
    assert.equal(srs.minutesPlanned(), r.rec.rec);
    assert.equal(store.S.plan.today.m, r.rec.rec);
    assert.ok(srs.recommendation());
  });
  test('a missed day gives the honest message (9.12, 12.5) once a day', async () => {
    await srs.refresh();
    const y = keyPlus(new Date(START), -1);
    store.S.hist[y] = [0, 990, 980, 999, 0, 1800, 2002, nowM() - 1440];
    store.S.plan.msg = null;
    const r = await srs.refresh({ today: true });
    assert.ok(r.msg, 'message expected');
    assert.match(r.msg.text, /^Вчера занятий не было → прогноз снизился с 99% до \d+%\./);
    assert.ok(['cut', 'cantInDay', 'catchUp'].includes(r.msg.kind));
    srs.closeMessage();
    assert.equal(srs.planMessage(), null);
    const again = await srs.refresh({ today: true });
    assert.equal(again.msg, null);
  });
  test('message texts (12.5): short day, several days, weekday names, catch-up', () => {
    const t = srs.msgText({ kind: 'catchUp', day: '2026-11-25', before: 0.92, now: 0.89, what: { short: '2026-11-25', miss: 1500 }, c: 70 });
    assert.equal(t.text, 'Вчера не хватило 25 мин → прогноз снизился с 92% до 89%. Чтобы вернуть, сегодня 1 ч 10 мин');
    assert.deepEqual(t.actions.map((a) => a.label), ['Обычная норма', 'Взять 1 ч 10 мин']);
    const d = srs.msgText({ kind: 'cantInDay', before: 0.9, now: 0.81, what: { days: 3 }, daily: 95 });
    assert.equal(d.text, 'Пропущено 3 дня → прогноз снизился с 90% до 81%. Чтобы вернуть, нужно 1 ч 35 мин в день до экзамена');
    const c = srs.msgText({ kind: 'cut', before: 0.92, now: 0.88, what: { skip: '2026-11-20' }, c: 70, cut: 120, tier: 2 }, 45);
    assert.equal(c.text, 'В пятницу занятий не было → прогноз снизился с 92% до 88%. В ваши 45 мин маршрут сокращён на 120 карточек из «Детали»');
    assert.equal(srs.dayWord('2026-11-10'), '10 ноября');
    const g = srs.msgText({ kind: 'gain', day: '2026-11-25', before: 0.85, now: 0.87 });
    assert.equal(g.text, 'Вчера вы сделали больше нормы → прогноз вырос с 85% до 87%');
    assert.equal(srs.fmtMin(45), '45 мин'); assert.equal(srs.fmtMin(120), '2 ч'); assert.equal(srs.fmtMin(135), '2 ч 15 мин');
  });
  test('session: queue within the budget, counterfactual gain, buckets; «Взять M»', async () => {
    await srs.refresh();
    const s = srs.beginSession();
    assert.ok(s.items.length > 0);
    assert.ok(s.budgetSec >= 180 && s.budgetSec <= 15 * 60);
    const seen = [];
    for (const it of s.items.slice(0, 30)) {
      if (it.t === 'card' && it.intro) { srs.introduce(it.id, 4000); continue; }
      if (it.t === 'card') { srs.gradeCard(it.id, true, 3000); seen.push(it.id); } else srs.answerQuestion(it.id, true, { ms: 15000 });
      clock += 5000;
    }
    const end = srs.endSession(s, seen);
    assert.ok(end.gain >= 0);
    assert.ok(end.buckets.tomorrow + end.buckets.week + end.buckets.later === new Set(seen).size);
    assert.ok(end.norm.spent > 0);
    const m = srs.marginalToday();
    assert.ok(m.delta >= 0);
    const toast = srs.takeCatchUp(60);
    assert.match(toast, /Сегодня 1 ч|План пересчитан/);
    assert.equal(store.S.plan.extra[util.dayKey()], 30);
  });
  test('no plan states: no date / exam today → forecast = now', async () => {
    fresh({ exam: null });
    let r = await srs.refresh();
    assert.ok(r.fc.asNow); assert.equal(r.status, 'none');
    fresh({ exam: util.dayKey(), examTime: '18:00' });
    r = await srs.refresh();
    assert.equal(r.status, 'today'); assert.ok(r.fc.asNow);
    const warm = srs.sessionQueue({ warmup: true, budgetSec: 600 });
    assert.equal(warm.fresh.length, 0);
  });
});

describe('v1 helpers and import (Р24, 10.8)', () => {
  beforeEach(() => fresh());
  test('streak: planned days off do not break the series', () => {
    const k = (n) => keyPlus(new Date(START), n);
    const thu = new Date(START).getDay();
    store.S.set.off = [(thu + 6) % 7];                                     // yesterday is a day off
    store.S.days[k(0)] = [5, 300, 0, 0, 0, 0];
    store.S.days[k(-2)] = [5, 300, 0, 0, 0, 0];
    store.S.days[k(-3)] = [5, 300, 0, 0, 0, 0];
    assert.equal(srs.streak(), 3);
    store.S.set.off = [];
    assert.equal(srs.streak(), 1);
  });
  test('«Перенести прогресс из классической версии»: reads dgt.progress.v2, never writes it', () => {
    const v1 = { v: 2, c: { [D.cards[0].id]: [4, nowM() + 100, nowM() - 10, 3, 0, nowM() - 10] }, q: { [D.questions[0].id]: [1, 0, 2, 0, nowM() - 5] }, runs: [], set: {} };
    const raw = JSON.stringify(v1);
    localStorage.setItem('dgt.progress.v2', raw);
    assert.deepEqual(srs.v1Found(), { found: true, cards: 1, qs: 1, runs: 0 });
    const r = srs.importFromV1();
    assert.equal(r.toast, 'Перенесено: 1 карточка, 1 вопрос');
    assert.equal(srs.level(D.cards[0].id), 4);
    assert.equal(srs.importFromV1().toast, 'Всё уже перенесено');
    assert.equal(localStorage.getItem('dgt.progress.v2'), raw);
  });
  test('cardOptions / interleave / stage progress (v1 behaviour on v2 levels)', () => {
    const opts = srs.cardOptions(fact, 'name', 42);
    assert.equal(opts.filter((o) => o.ok).length, 1);
    const sopts = srs.cardOptions(sign, 'name', 42);
    assert.equal(sopts.length, 4); assert.equal(new Set(sopts.map((o) => o.id)).size, 4);
    store.S.set.intro = false;
    assert.equal(srs.interleave([], ['a', 'b']).filter((x) => x.intro).length, 0);
    const sp = srs.stageProgress(1);
    assert.equal(sp.total, D.stage.get(1).cards.length);
    assert.equal(srs.stageProgress(1, 0).total, D.stage.get(1).cards.filter((id) => srs.tierOf(id) === 0).length);
    const tp = srs.tierProgress(0.95);
    assert.deepEqual(tp.tiers.map((t) => t.n), [486, 624, 892, 1312]);
    assert.deepEqual(tp.tiers.map((t) => t.inPlan), ['full', 'full', 'full', 'none']);
    const route = srs.routeNow(0.95);
    assert.equal(route.tier, 0); assert.equal(route.stage, 1);
    assert.equal(srs.paceStats()[0].status, 'по умолчанию');
    assert.match(srs.calibration().text, /^Нужно больше ответов: 0 из 30$/);
    assert.equal(srs.readyStatus().ready, false);
  });
});

describe('settings helpers, banners, special days (9.7, 9.8, 9.16, 10.9, 11.3, Р22, Р23)', () => {
  beforeEach(() => fresh());
  test('setMinutes / setDaysOff / examUnknown', () => {
    assert.deepEqual(srs.setMinutes(4), { ok: false, warn: false });
    assert.deepEqual(srs.setMinutes(500), { ok: true, warn: true });
    assert.equal(store.S.set.minMode, 'fixed'); assert.equal(store.S.set.min, 500);
    srs.setMinutes('rec'); assert.equal(store.S.set.minMode, 'rec');
    assert.equal(srs.setDaysOff([0, 1, 2, 3, 4, 5, 6]), false);
    assert.equal(srs.setDaysOff([6, 0, 6]), true); assert.deepEqual(store.S.set.off, [0, 6]);
    const d = srs.examUnknown();
    assert.equal(d, keyPlus(new Date(START), 30)); assert.equal(store.S.set.examGuess, true);
  });
  test('dayMode: plan, exam today, outcome, passed, days off, no study days, clarify a guessed date', () => {
    assert.equal(srs.dayMode().kind, 'plan');
    fresh({ exam: util.dayKey(), examTime: '18:00' }); assert.equal(srs.dayMode().kind, 'examToday');
    fresh({ exam: keyPlus(new Date(START), -1) }); assert.equal(srs.dayMode().kind, 'outcome');
    srs.recordOutcome('pass'); assert.equal(srs.dayMode().kind, 'passed');
    fresh({ off: [new Date(START).getDay()] }); assert.equal(srs.dayMode().kind, 'offDay');
    fresh({ exam: keyPlus(new Date(START), 3), off: [0, 1, 2, 3, 4, 5] });
    const wd = new Date(START).getDay();
    store.S.set.off = [0, 1, 2, 3, 4, 5, 6].filter((x) => x !== (wd + 5) % 7);
    assert.equal(srs.dayMode().kind, 'noStudy');
    fresh({ exam: keyPlus(new Date(START), 5), examGuess: true });
    assert.equal(srs.dayMode().clarify, true);
    assert.equal(srs.todayBanner(null).kind, 'clarify');
    fresh({ exam: keyPlus(new Date(START), 5) });
    store.S.set.diagAsked = true;
    store.S.set.realAsked = false;
    assert.equal(srs.todayBanner(null).kind, 'real');
  });
  test('banners: diagnostic first, then the import offer; backup reminder after 7 days', () => {
    assert.equal(srs.todayBanner(null).kind, 'diag');
    // 7.6: the diagnostic banner lives until the first session
    store.S.hist['2026-11-25'] = [0, 100, 0, 0, 600, 900, 1500, 0, 0];
    assert.equal(srs.todayBanner(null), null);
    delete store.S.hist['2026-11-25'];
    assert.equal(srs.todayBanner(null).kind, 'diag');
    store.S.set.diagAsked = true;
    localStorage.setItem('dgt.progress.v2', JSON.stringify({ v: 2, c: { [D.cards[0].id]: [2, 0, 0, 1, 0, 1] }, q: {}, runs: [] }));
    const b = srs.todayBanner(null);
    assert.equal(b.kind, 'import');
    assert.equal(b.text, 'Найден прогресс классической версии: 1 карточка, 0 вопросов, 0 тестов');
    store.S.set.v1Asked = true;
    assert.equal(srs.todayBanner(null), null);
    assert.equal(srs.backupDue(), false);
    store.logActivity({ answer: 1, sec: 5 });
    clock += 8 * 86400e3;
    assert.equal(srs.backupDue(), true);
    srs.dismissBackup();
    assert.equal(srs.backupDue(), false);
  });
  test('control suggestion, realForced, coverage', () => {
    srs.ensureReserve();
    assert.equal(srs.controlSuggested(), false);
    fresh({ exam: keyPlus(new Date(START), 10) });
    srs.ensureReserve();
    assert.equal(srs.cal().K, 2);                                         // anchored: consolidation from day 8
    assert.equal(store.S.plan.phase.from, keyPlus(new Date(START), 8));
    clock += 9 * 86400e3;                                                // day 9: N = 1, still consolidation (anchor)
    const c = srs.cal();
    assert.equal(c.N, 1); assert.equal(c.K, 1);
    assert.equal(srs.dayMode().consolidation, true);
    assert.equal(srs.controlSuggested(), true);
    assert.equal(srs.realForced(), true);
    const cov = srs.routeCoverage(0.9);
    assert.equal(cov.cards, 1512); assert.equal(cov.partial[0].name, 'Детали');
  });
});

describe('personal pace re-order (Р37, 8.3)', () => {
  beforeEach(() => fresh());
  test('started cards keep their tier after a re-order, also after a reload; new cards follow the new pace', async () => {
    // a learner who is much faster with signs: (nS + 4 rS)/(nT + 4 rT) moves by far more than 10 %
    const fast = { nS: 4, nT: 14, rS: 2, rT: 6, q: 22 };
    const Mnew = mdl.buildModel({ core: D.core, cards: D.cards, questions: D.questions }, { pace: fast });
    const M0 = srs.getModel();
    const moved = [];
    for (let i = 0; i < M0.NC; i++) if (Mnew.TIER[i] !== M0.TIER[i]) moved.push(M0.cardIds[i]);
    assert.ok(moved.length > 20, `cards changing tier: ${moved.length}`);
    const started = moved.slice(0, 10), untouched = moved.slice(10, 20);
    const tier0 = Object.fromEntries(moved.map((id) => [id, srs.tierOf(id)]));
    for (const id of started) store.setCard(id, { S: 3, D: 5, last: nowM() - 1440, due: nowM() + 1440, n: 2, lapses: 0, ph: 0 });
    for (const k of ['nS', 'nT', 'rS', 'rT']) store.S.pace[k] = Array(40).fill(fast[k] * 10);
    store.S.plan.paceDay = null;
    await srs.refresh();
    assert.ok(store.S.plan.tierPace, 're-ordered by the personal pace');
    for (const id of started) assert.equal(srs.tierOf(id), tier0[id], `started ${id} keeps its tier`);
    for (const id of untouched) assert.equal(srs.tierOf(id), Mnew.TIER[Mnew.cardIdx.get(id)], `new ${id} follows the new pace`);
    assert.deepEqual(Object.keys(store.S.plan.tierKeep).sort(), started.slice().sort());
    // reload: the model is rebuilt from S.plan.tierPace, the overrides are applied again
    srs.init(D);
    for (const id of started) assert.equal(srs.tierOf(id), tier0[id], `after reload ${id} keeps its tier`);
    for (const id of untouched) assert.equal(srs.tierOf(id), Mnew.TIER[Mnew.cardIdx.get(id)]);
    const M1 = srs.getModel();
    assert.equal(new Set(Array.from(M1.ORDER_SPIRAL)).size, M1.NC);         // spiral order is still a permutation
  });
});
