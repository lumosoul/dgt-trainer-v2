// Scenarios of the e2e suite (V2 14.2 E1–E10 and beyond): every scenario gets a fresh browser context `t` (lib.mjs).
// Answers go through the UI: the option the test hook marks as right is checked against the data first (lib
// verifyCorrect), then tapped; wrong answers tap another option. User thinking time is simulated with the fake clock.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { norm, parseMin, parseRange, pctOf, fmtMin, T, startServer, APP_DIR, VERSIONS } from './lib.mjs';

export const SCENARIOS = [];
const sc = (name, fn, opts = {}) => SCENARIOS.push({ name, fn, opts });
const num = (s) => +String(s).replace(/[^\d]/g, '');
const firstNum = (re, s) => { const m = re.exec(s); return m ? +m[1] : null; };

// ------------------------------------------------------------------ E1 --
sc('E1 first launch: 5 steps, date, time, curve, minutes, days', async (t) => {
  await t.open();
  t.must((await t.hash()).startsWith('#welcome'), `not redirected to #welcome: ${await t.hash()}`);
  let v = await t.text();
  t.check(/DGT Адаптив/.test(v) && /Шанс сдать/.test(v) && /План под ваш срок/.test(v) && /Сначала самое ценное/.test(v), `step 1 texts: ${v.slice(0, 200)}`);
  t.check(!/Найден прогресс классической версии/.test(v), 'step 1: no v1 banner on a clean origin');
  t.check(await t.p.title() === 'Добро пожаловать · DGT Адаптив', `title: ${await t.p.title()}`);
  await t.screen('step 1'); await t.shot('w1-what');

  // step 2 «Когда экзамен?»
  await t.after(() => t.click('[data-next]'));
  t.check((await t.hash()) === '#welcome/2', 'step 2 address');
  t.check(await t.has('[data-next][disabled]'), 'step 2: «Дальше» disabled without a date');
  t.check(await t.p.$eval('#w-date', (e) => e.min) === await t.dayKey(1), 'date min = tomorrow');
  await t.click('[data-nodate]');
  let st = await t.state();
  t.check(st.set.examGuess === true && st.set.exam === await t.dayKey(30), `«Не знаю» → +30 days guessed: ${st.set.exam} ${st.set.examGuess}`);
  t.check(/Посчитаем на 30 дней/.test(await t.text()), '«Посчитаем на 30 дней» hint');
  await t.p.fill('#w-date', await t.dayKey(0));
  await t.p.waitForTimeout(200);
  t.check(/позже сегодняшней/.test(await t.lastToast()), `past date refused: toast «${await t.lastToast()}»`);
  await t.click('[data-quick="28"]');
  st = await t.state();
  t.check(st.set.examGuess === false && st.set.exam === await t.dayKey(28), '«4 нед» → +28 days, exact');
  t.check(await t.p.$eval('[data-quick="28"]', (e) => e.getAttribute('aria-pressed')) === 'true', 'chip pressed');
  await t.click('[data-time-edit]');
  await t.p.fill('#w-time', '10:30'); await t.p.waitForTimeout(200);
  t.check((await t.state()).set.examTime === '10:30' && /Время экзамена: 10:30/.test(await t.text()), 'exam time 10:30');
  await t.screen('step 2'); await t.shot('w2-date');

  // step 3 «Ваш план»
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.p.waitForFunction(() => document.querySelector('#w-curve .pchart:not(.loading) svg'), null, { timeout: 30000 });
  await t.settle(200);
  v = await t.text();
  t.check(/Экзамен \d+ \S+ — через 28 дней/.test(v), `step 3 subtitle: ${v.slice(0, 120)}`);
  const rec = parseMin(/Рекомендуем (.+?) в день/.exec(v)?.[1]);
  const recP = parseRange(/Шанс сдать ≈ ([^A-Яа-я]+)/.exec(v)?.[1] || '');
  t.check(rec != null && rec % 5 === 0 && rec >= 60 && rec <= 200, `recommendation for 28 days: ${rec}`);
  t.check(recP && recP.lo <= recP.p && recP.p <= recP.hi && recP.p >= 70, `recommended chance ${JSON.stringify(recP)}`);
  const pMax = firstNum(/даже 7,5 ч в день дают (\d+)%/, v);
  const p60 = firstNum(/1 ч в день — (\d+)%/, v), p30 = firstNum(/30 мин(?: в день)? — (\d+)%/, v);
  t.check(pMax != null && pMax >= recP?.p, `P_max ${pMax} ≥ recommended ${recP?.p}`);
  if (rec > 60) t.check(p60 != null && p30 != null && p30 <= p60 && p60 <= pMax, `monotone 30 → 60 → max: ${p30} ${p60} ${pMax}`);
  t.check(/предварительная оценка/.test(v) && /Оценка уточнится по вашим ответам/.test(v), 'preliminary tag');
  const marks = await t.texts('#w-curve svg text');
  t.check(marks.some((x) => /рекомендуем/.test(x)), `curve marker «рекомендуем»: ${marks.join('|')}`);
  t.check(marks.some((x) => /7,5 ч/.test(x)) && marks.some((x) => /15 мин/.test(x)), 'curve axis labels');
  await t.screen('step 3'); await t.shot('w3-plan');
  await t.click('[data-how]');
  const how = await t.text('.modal');
  t.check(/Как считается шанс\?/.test(how) && /при 95%|95% верных ответов/.test(how) && /≈ 65%/.test(how), `«Как считается шанс?»: ${how.slice(0, 80)}`);
  await t.screen('how sheet'); await t.shot('w3-how');
  await t.click('.modal [data-close]');

  // step 4 «Сколько вы реально можете?»
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.p.waitForFunction(() => !/Считаю план/.test(document.querySelector('#w-result')?.innerText || ''), null, { timeout: 30000 });
  const res = async () => { const s = await t.text('#w-result'); return { s, m: parseMin(/При (.+?) в день/.exec(s)?.[1]), r: parseRange(s), out: num(/Не входит ([\d ]+) мал/.exec(s)?.[1] || '0') }; };
  t.check(await t.p.$eval('[data-ps-rec]', (e) => e.getAttribute('aria-checked')) === 'true', '«Как рекомендовано» is the default');
  t.check(new RegExp(`Как рекомендовано · ${fmtMin(rec)}`).test(norm(await t.text('[data-ps-rec]'))), 'rec minutes on the radio row');
  const r0 = await res();
  t.check(r0.m === rec, `«При ${fmtMin(rec)} в день»: ${r0.s.slice(0, 60)}`);
  t.check(r0.r && recP && Math.abs(r0.r.p - recP.p) <= 1, `step 4 chance at the recommendation ${r0.r?.p} = step 3 ${recP?.p}`);
  await t.click('[data-ps-min="15"]'); await t.settle(200);
  const r15 = await res();
  t.check(r15.m === 15 && r15.r && r15.r.p <= r0.r.p, `15 min: ${r15.r?.p} ≤ ${r0.r?.p}`);
  t.check(/— нет| из /.test(r15.s) && r15.out > 0, `15 min drops cards: ${r15.s}`);
  t.check((await t.state()).set.minMode === 'fixed' && (await t.state()).set.min === 15, 'preset → fixed 15');
  t.check(/Покрыто ≈ \d+(,\d)?% экзамена\. Не входит [\d ]+ малоценн\S+ карточ\S+ \(≈ \d+(,\d)?% экзамена\)/.test(r15.s), `coverage line: ${r15.s}`);
  await t.click('[data-why-skip]');
  const why = await t.text('.modal');
  t.check(/Почему некоторые карточки пропущены/.test(why) && why.includes(String(r15.out).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')) && /В ваши 15 мин в день/.test(why), `why sheet: ${why.slice(0, 160)}`);
  await t.click('.modal [data-close]');
  await t.click('[data-ps-min="240"]'); await t.settle(200);
  const r240 = await res();
  t.check(r240.r && r240.r.p >= r0.r.p && r240.r.p >= r15.r.p, `240 min ${r240.r?.p} ≥ rec ${r0.r?.p} ≥ 15 min ${r15.r?.p}`);
  await t.p.fill('#ps-own', '3'); await t.p.waitForTimeout(150);
  t.check(await t.p.$eval('#ps-own', (e) => e.classList.contains('bad')) && /От 5 до 1 440 минут/.test(await t.text('#ps-own-msg')), 'own value 3 → «От 5 до 1 440 минут»');
  t.check((await t.state()).set.min === 240, 'invalid own value is not accepted');
  await t.p.fill('#ps-own', '500'); await t.p.press('#ps-own', 'Enter'); await t.settle(250);
  const r500 = await res();
  t.check((await t.state()).set.min === 500 && r500.m === 500, `own 500 accepted (${r500.m})`);
  t.check(/Больше 7,5 ч в день обычно уже не помогает/.test(await t.text('#view')), '> 450 → warning 12.4');
  t.check(r500.r && r500.r.p >= r240.r.p, `500 min ${r500.r?.p} ≥ 240 min ${r240.r?.p} (envelope)`);
  await t.click('[data-ps-min="45"]'); await t.settle(200);
  const r45 = await res();
  t.check(r45.r && r15.r.p <= r45.r.p && r45.r.p <= r240.r.p, `45 min between: ${r15.r?.p} ≤ ${r45.r?.p} ≤ ${r240.r?.p}`);
  t.check((await t.texts('#w-result svg text')).some((x) => /вы/.test(x)), 'small curve marker «вы»');
  await t.click('[data-ps-wd="0"]');
  await t.p.waitForFunction(() => !/Считаю план/.test(document.querySelector('#w-result')?.innerText || ''), null, { timeout: 30000 }); await t.settle(300);
  const rOff = await res();
  t.check((await t.state()).set.off.includes(0), 'Sunday off');
  t.check(rOff.r && rOff.r.p <= r45.r.p, `a day off does not raise the chance: ${rOff.r?.p} ≤ ${r45.r?.p}`);
  await t.screen('step 4'); await t.shot('w4-minutes');
  await t.click('[data-ps-wd="0"]');
  await t.p.waitForFunction(() => !/Считаю план/.test(document.querySelector('#w-result')?.innerText || ''), null, { timeout: 30000 }); await t.settle(300);
  t.check((await res()).r?.p === r45.r.p, 'Sunday back → same chance');

  // step 5 «Стартовый замер»
  await t.after(() => t.click('[data-next]:not([disabled])'));
  st = await t.state();
  t.check(st.res && st.res.ids.length === 90, `reserve chosen at the end of step 4: ${st.res?.ids?.length}`);
  v = await t.text();
  t.check(/Стартовый замер/.test(v) && /20 настоящих вопросов/.test(v) && /Пройти замер/.test(v) && /Пропустить/.test(v) && /Установите на экран «Домой»/.test(v), 'step 5 texts');
  await t.screen('step 5'); await t.shot('w5-diag');
  await t.after(() => t.p.evaluate(() => history.back()));
  t.check((await t.hash()) === '#welcome/4' && /При 45 мин в день/.test(await t.text('#w-result')), 'back to step 4 keeps the choice');
  await t.after(() => t.p.evaluate(() => history.forward()));
  await t.after(() => t.click('[data-skip]'));
  st = await t.state();
  t.check(st.set.onboarded === true && (await t.hash()) === '#today', 'onboarded → «Сегодня»');
  t.check(await t.p.title() === 'Сегодня · DGT Адаптив', `title ${await t.p.title()}`);
  const n = await t.checkToday('today after onboarding', { prelim: true });
  t.check(n.N === 28 && n.normMin === 45 && /Начать подход · 15 мин/.test(n.btn), `norm card: ${n.norm}`);
  t.check(n.chips.length > 0 && n.chips.every((c) => /^\d/.test(c)), `composition chips: ${n.chips.join(' | ')}`);
  t.check(/Шанс сдать к \d+ \S+/.test(n.head) && n.now != null && n.now <= n.P, `head: ${n.head}`);
  t.check(n.tiers.length === 4 && /Ядро/.test(n.tiers[0]), `route tiers: ${n.tiers.join(' | ')}`);
  t.check(n.loss.length === 3 && n.loss.every((x) => /≈ \d+,\d из 30/.test(x)), `«Где теряются баллы»: ${n.loss.join(' | ')}`);
  await t.shot('today-first');
});

// ------------------------------------------------------------------ E2 --
sc('E2 diagnostic: 20 answers (12 right) → b, journal, no errors', async (t) => {
  await t.onboard();
  let n = await t.todayNums();
  t.check(n.bannerKind === 'diag' && /Пройдите стартовый замер/.test(n.banner), `diag banner: ${n.banner}`);
  const b0 = (await t.srs((s) => s.calib())).b;
  await t.after(() => t.click('[data-banner="diag"] [data-bact="diag"]'));
  t.check((await t.hash()) === '#exam/diag/train', 'diag route');
  const top = await t.text('.top');
  t.check(/Стартовый замер/.test(top) && /20 вопросов · ≈ 8 минут/.test(top), `diag top bar: ${top}`);
  await t.screen('diag question'); await t.shot('diag-question');
  const r = await t.answerMany(20, { wrongAt: (k) => k % 5 >= 3, think: 18000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(400);
  t.check(r.done === 20 && r.wrong === 8, `answered ${JSON.stringify(r)}`);
  const v = await t.text();
  t.check(/Итог замера/.test(v) && /60%/.test(v) && /верно на 60% вопросов \(12 из 20\)/.test(v), `diag result: ${v.slice(0, 200)}`);
  t.check(/Для сдачи нужно ≈ 90%/.test(v) && /Шанс сдать сейчас: \d+%\. К экзамену по плану: \d+%/.test(v), `diag chance line: ${v}`);
  await t.screen('diag result'); await t.shot('diag-result');
  const st = await t.state();
  t.check(st.diag && st.diag.n === 20 && st.diag.ok === 12, `S.diag ${JSON.stringify(st.diag)}`);
  t.check(st.cal.j.filter((x) => x[4] === 1).length === 20, 'journal: 20 records with source 1');
  t.check(Object.keys(st.q).length === 0, 'Р9: diagnostic answers do not create question states');
  const b1 = (await t.srs((s) => s.calib())).b;
  t.check(b1 !== b0 && b1 > 0.3 && b1 < 0.7, `b changed ${b0} → ${b1}`);
  await t.after(() => t.click('a[href^="#review/"]'));
  let rv = await t.text();
  t.check(/Разбор · 1 из 20/.test(rv) && (await t.has('#view .opt.ok')), `review 1: ${rv.slice(0, 60)}`);
  await t.screen('diag review');
  await t.after(() => t.click('.bottom-bar a.btn.primary'));
  t.check(/Разбор · 2 из 20/.test(await t.text()), 'review → next');
  await t.click('[data-grid]');
  t.check((await t.p.$$('.modal .qgrid button')).length === 20, 'review grid with 20 cells');
  await t.p.keyboard.press('Escape');
  await t.go('today');
  n = await t.checkToday('today after diag');
  t.check(n.bannerKind !== 'diag', 'diag banner gone');
  t.check(/Ошибок пока нет/.test(await t.text()), 'diag mistakes are not «Ошибки»');
  await t.go('settings');
  t.check(!/Пройти стартовый замер/.test(await t.text()), 'settings: no «Пройти стартовый замер» after it');
  await t.go('exam/diag/train', { check: false });
  await t.p.waitForTimeout(300);
  t.check((await t.hash()).startsWith('#result/'), `diag again → its result: ${await t.hash()}`);
});

// ------------------------------------------------------------------ E3 --
sc('E3 session: mixed answers, quit / resume, summary, norm numbers', async (t) => {
  await t.onboard({ min: 45 });
  const n0 = await t.checkToday('today 0', { prelim: true });
  t.check(n0.normMin === 45 && n0.spent === 0 && /Начать подход · 15 мин/.test(n0.btn), `start: ${n0.norm}`);
  const err0 = await t.srs((s) => s.forecastNow().errors);
  await t.after(() => t.click('#t-norm [data-start]'));
  t.check((await t.hash()) === '#run', 'session route');
  const top = await t.text('.top');
  t.check(/Подход/.test(top) && /Сегодня · 15 минут/.test(top), `session top bar: ${top}`);
  t.check(/^0 \/ \d+$/.test(await t.text('#view .t14.b800.muted.num')), 'progress «0 / N»');
  // a few items by hand with screenshots: introduction, card question, wrong answer sheet
  let shotIntro = false, shotQ = false, shotWrong = false, shotBank = false;
  const tally = { done: 0, wrong: 0, right: 0, counted: 0, countedRight: 0 };
  for (let k = 0; k < 60 && !(shotIntro && shotQ && shotWrong); k++) {
    const cur = await t.current();
    if (!cur) break;
    if (cur.kind === 'intro' && !shotIntro) { await t.screen('intro'); await t.shot('run-intro'); shotIntro = true; }
    if (cur.kind === 'card' && !cur.answered && !shotQ) {
      await t.screen('card question'); await t.shot('run-card'); shotQ = true;
      t.check(await t.has('#view .tierb'), 'payoff badge .tierb on the card');
    }
    if (cur.kind === 'q' && !shotBank) { await t.shot('run-bank-q'); shotBank = true; }
    if ((cur.kind === 'card' || cur.kind === 'q') && !cur.answered && !shotWrong && tally.done >= 2) {
      const v = await t.p.evaluate(() => window.__DGT2_TEST__.current());
      await t.ff(15000);
      const n = await t.p.$$eval('#view [data-opt]', (e) => e.length);
      await t.p.click(`#view [data-opt="${[0, 1, 2, 3].find((i) => i !== v.correct && i < n)}"]`);
      await t.p.waitForSelector('.sheet.err');
      t.check(/Неверно/.test(await t.text('.sheet')) && /Правильно/.test(await t.text('.sheet')), 'wrong-answer sheet');
      await t.screen('wrong sheet'); await t.shot('run-wrong');
      await t.click('.sheet [data-why]');
      t.check(await t.has('.modal'), '«Почему так?» sheet');
      await t.shot('run-why');
      await t.p.keyboard.press('Escape');
      await t.waitAdvance(() => t.p.click('.sheet [data-next]'), { ...v, answered: true });
      tally.done++; tally.wrong++; shotWrong = true; if (!v.again) tally.counted++;
      continue;
    }
    const a = await t.answerUI(true, { think: 20000 });
    if (a.kind === 'card' || a.kind === 'q') { tally.done++; tally.right++; if (!a.again) { tally.counted++; tally.countedRight++; } }
  }
  const r1 = await t.answerMany(10, { wrongAt: (k) => k % 4 === 3, think: 20000 });
  tally.done += r1.done; tally.wrong += r1.wrong; tally.right += r1.right; tally.counted += r1.counted; tally.countedRight += r1.countedRight;
  const prog = await t.text('#view .t14.b800.muted.num');
  t.check(+prog.split(' / ')[0] >= 1, `progress «${prog}»`);
  await t.after(() => t.click('[data-act="quit"]'));
  const n1 = await t.checkToday('today mid-session');
  t.check(n1.spent >= 3 && n1.spent < 15, `spent after the first block: ${n1.spent}`);
  t.check(/Продолжить подход/.test(n1.btn), `resume button: ${n1.btn}`);
  t.check(/\d+ из 45 мин/.test(n1.ttl) && n1.left != null, `«a из 45 мин · осталось ≈ M»: ${n1.ttl}`);
  let st = await t.state();
  const today = await t.dayKey();
  t.check(st.days[today] && st.days[today][0] === tally.done && st.days[today][1] >= n1.spent * 60 - 1, `days[today] ${JSON.stringify(st.days[today])} vs ${tally.done} answers`);
  await t.shot('today-progress');
  await t.after(() => t.click('#t-norm [data-resume]'));
  t.check((await t.hash()) === '#run' && (await t.current()) != null, 'resumed the same session');
  const r2 = await t.answerMany(300, { wrongAt: (k) => k % 5 === 4, think: 25000 });
  tally.done += r2.done; tally.wrong += r2.wrong; tally.right += r2.right; tally.counted += r2.counted; tally.countedRight += r2.countedRight;
  await t.settle(300);
  const v = await t.text();
  t.check(/Итог подхода/.test(v) && /Подход завершён/.test(v), `summary: ${v.slice(0, 100)}`);
  const gain = /\+(\d+(?:,\d)?) п\.п\./.exec(v);
  t.check(gain && +gain[1].replace(',', '.') >= 0, `gain «+X п.п.»: ${gain?.[0]}`);
  t.check(/вклад в шанс сдать к \d+ \S+/.test(v), '«вклад в шанс сдать к …»');
  const pl = /Прогноз (\d+)% · сейчас (\d+)% → (\d+)%/.exec(v);
  t.check(pl && +pl[3] >= +pl[2], `«Прогноз P% · сейчас a% → b%»: ${pl?.[0]}`);
  const ok = /(\d+) \/ (\d+) верных ответов/.exec(v);
  t.check(ok && +ok[1] === tally.countedRight && +ok[2] === tally.counted, `«${ok?.[0]}» vs ${tally.countedRight} / ${tally.counted} (repeats after a mistake are not counted, as v1)`);
  t.check(tally.wrong >= 3 && tally.right > tally.wrong, `a real mix of answers: ${tally.right} right, ${tally.wrong} wrong`);
  const nb = /(\d+) из 45 мин/.exec(v);
  t.check(nb && +nb[1] >= 15, `norm bar: ${nb?.[0]}`);
  t.check(/осталось ≈ \d+ мин/.test(v) && /Следующий подход · 15 мин/.test(v) && /Готово/.test(v), 'norm left + next session button');
  const bk = [...v.matchAll(/(Завтра|Через 2–7 дней|Позже) (\d+) карточ/g)].map((m) => +m[2]);
  t.check(bk.length === 3, `«Повторение» buckets: ${bk}`);
  await t.screen('summary'); await t.shot('run-summary');
  await t.after(() => t.click('[data-done]'));
  const n2 = await t.checkToday('today after the session');
  t.check(n2.spent >= 15 && n2.spent < 45 && /Следующий подход · 15 мин/.test(n2.btn), `after: ${n2.ttl} / ${n2.btn}`);
  const err2 = await t.srs((s) => s.forecastNow().errors);
  t.check(err2 < err0, `expected mistakes now decrease after learning: ${err0} → ${err2}`);
  st = await t.state();
  t.check(Object.values(st.c).some((a) => a[0] > 0) && Object.values(st.c).some((a) => a[5] > 0), 'cards have S and lapses');
  t.check(st.hist[today] && st.hist[today].length >= 6, 'hist[today]');
  const errN = Object.values(st.q).filter((a) => a[7] === 0).length;
  const tile = /Ошибки \((\d+)\)/.exec(await t.text());
  t.check(errN === 0 ? /Ошибок пока нет/.test(await t.text()) : tile && +tile[1] === errN, `«Ошибки (N)» ${tile?.[1]} vs ${errN}`);
  await t.shot('today-after-session');
});

// ------------------------------------------------------------- norm done --
sc('norm done → «Норма выполнена», «Ещё 10 минут», session length sheet', async (t) => {
  await t.onboard({ min: 15 });
  await t.click('#t-norm [data-sess]');
  t.check(/Длина подхода/.test(await t.text('.modal')), 'session length sheet');
  await t.shot('today-sess-sheet');
  await t.click('.modal [data-len="10"]');
  let n = await t.todayNums();
  t.check(/Начать подход · 10 мин/.test(n.btn) && /Подход: 10 мин ▾/.test(n.sess), `session 10: ${n.btn} / ${n.sess}`);
  await t.click('#t-norm [data-sess]'); await t.click('.modal [data-len="0"]');
  n = await t.todayNums();
  t.check(/Начать подход · 15 мин/.test(n.btn) && /до конца нормы/.test(n.sess), `«до конца нормы»: ${n.btn} / ${n.sess}`);
  await t.after(() => t.click('#t-norm [data-start]'));
  const r = await t.answerMany(400, { wrongAt: (k) => k % 8 === 5, think: 7000 });
  await t.settle(300);
  let v = await t.text();
  t.check(r.done > 10 && /Итог подхода/.test(v) && /Норма выполнена ✓/.test(v), `summary with the norm done (${r.done}): ${v.slice(0, 200)}`);
  const extraBtn = /Ещё 10 минут/.test(v);
  await t.shot('run-summary-done');
  await t.after(() => t.click('[data-done]'));
  n = await t.checkToday('today norm done');
  t.check(n.done && /Норма выполнена ✓/.test(n.norm), `done card: ${n.norm}`);
  const m = /Ещё 10 мин: \+(\d+(?:,\d)?) п\.п\. к шансу/.exec(n.norm);
  t.check(m || /Сегодня сделано всё полезное/.test(n.norm), `marginal line: ${n.norm}`);
  t.check(!!m === extraBtn, 'summary «Ещё 10 минут» ⇔ today marginal');
  await t.shot('today-done');
  await t.go('plan');
  t.check(await t.has('.days .dc.today.done'), 'plan calendar: today done');
  if (m) {
    await t.go('today');
    await t.after(() => t.click('#t-norm [data-extra]'));
    t.check(/Ещё 10 минут/.test(await t.text('.top')), 'extra session top bar');
    await t.answerMany(4, { think: 15000 });
    await t.quitRun();
    const st = await t.state();
    t.check(st.plan.extra[await t.dayKey()] === 10, `extra minutes recorded: ${JSON.stringify(st.plan.extra)}`);
    await t.checkToday('today after extra');
  }
});

// ------------------------------------------------------- session by time --
// 9.11 / 14.5.8: a session of a given length ends by time. A fast learner (3 s a step) empties the queue built from the
// estimated pace early: the rest of the budget is filled from the norm queue, the session ends at ≈ its length.
sc('session of 10 min ends by time for a fast learner (queue topped up)', async (t) => {
  await t.onboard({ min: 45 });
  await t.click('#t-norm [data-sess]'); await t.click('.modal [data-len="10"]');
  await t.after(() => t.click('#t-norm [data-start]'));
  const q0 = await t.ev(async () => (await import('./js/srs.js')).activeSession().items.length);
  const r = await t.answerMany(600, { wrongAt: (k) => k % 10 === 7, think: 3000 });
  await t.settle(300);
  const st = await t.state(), sec = st.days[await t.dayKey()][1];
  t.check(/Итог подхода/.test(await t.text('.top')), 'summary at the end');
  t.check(sec >= 600 - 5 && sec <= 600 + 60, `clean time of the session ≈ 10 min: ${sec} s`);
  t.check(r.done + r.intros > q0 + r.wrong, `the queue was topped up: ${r.done + r.intros} steps > ${q0} queued at the start + ${r.wrong} repeats`);
  const n = /(\d+) из 45 мин/.exec(await t.text());
  t.check(n && +n[1] === 10, `norm bar «10 из 45 мин»: ${n?.[0]}`);
});

// ------------------------------------------------------------------ E4 --
sc('E4 «План»: 45 → 15 → recommended, phases, calendar, composition', async (t) => {
  await t.onboard({ min: 45 });
  const today0 = await t.todayNums();
  await t.go('plan');
  let v = await t.text();
  t.check(/Экзамен \d+ \S+ · через 28 дней/.test(v), `plan subtitle: ${v.slice(0, 80)}`);
  const yours = (s) => parseRange(/Ваш план: .+? в день → ([^Р]+)/.exec(s)?.[1] || '');
  const recOf = (s) => ({ m: parseMin(/Рекомендуем: (.+?) →/.exec(s)?.[1]), r: parseRange(/Рекомендуем: .+? → ([^\n]+?%\))/.exec(s)?.[1] || '') });
  const y45 = yours(v), r45 = recOf(v);
  t.check(/Ваш план: 45 мин в день →/.test(v) && y45, `«Ваш план: 45 мин…»: ${v.slice(0, 200)}`);
  t.check(y45 && y45.p === today0.P, `plan ${y45?.p}% = today ${today0.P}%`);
  t.check(r45.m && r45.r && r45.r.p >= y45.p, `recommended ${r45.m} → ${r45.r?.p} ≥ ${y45?.p}`);
  // phases: N = 28 → K = round(5.6) = 6
  t.check(/Изучение · до \d+ \S+ · 22 дня/.test(v) && /Закрепление · 6 дней/.test(v), `phases: ${/Фазы.{0,120}/.exec(v)?.[0]}`);
  const cells = await t.p.$$eval('.days .dc:not(.empty):not(.pre)', (e) => e.map((x) => x.className));
  t.check(cells.filter((c) => /\bexam\b/.test(c)).length === 1 && cells.some((c) => /today/.test(c)), 'calendar: exam day and today');
  const planned = await t.p.$$eval('.days .dc.plan .dm', (e) => e.map((x) => x.textContent.trim()));
  t.check(planned.length >= 20 && planned.every((x) => /^\d+$/.test(x)), `planned minutes per day: ${planned.slice(0, 8)}`);
  await t.screen('plan 45'); await t.shot('plan-45');
  await t.click('.days .dc.plan:not(.today)');
  const ds = await t.text('.modal');
  t.check(/^\S+, \d+ \S+ · \d+ мин: /.test(ds) && /(повторени|нов|вопрос|экзамен)/.test(ds), `day sheet: ${ds}`);
  await t.shot('plan-day-sheet');
  await t.click('.modal [data-close]');
  // 45 → 15
  await t.setOwnMinutes(15); await t.settle(300);
  t.check(/План пересчитан: норма на сегодня 15 мин/.test((await t.toasts()).join('|')), `toast: ${(await t.toasts()).join('|')}`);
  v = await t.text();
  const y15 = yours(v);
  t.check(/Ваш план: 15 мин в день/.test(v) && y15 && y15.p <= y45.p, `15 min: ${y15?.p} ≤ ${y45?.p}`);
  t.check(/не входит|частично/.test(v) && /Почему некоторые карточки пропущены/.test(v), 'composition: something dropped at 15 min');
  const planned15 = await t.p.$$eval('.days .dc.plan:not(.today) .dm', (e) => e.map((x) => +x.textContent.trim()).filter((x) => x > 0));
  t.check(planned15.length && Math.max(...planned15) <= 16 && Math.max(...planned15) < Math.max(...planned.map(Number)), `calendar redrawn for 15 min: ${planned15.slice(0, 8)}`);
  { const ns = (await t.state()).plan.today.normSec; t.check(ns > 600 && ns <= 900 + 60 && Math.round(ns / 60) === 15, `norm re-fixed to ≈ 15 min (9.9: day 0 of the 15-min plan): ${ns}`); }
  await t.screen('plan 15'); await t.shot('plan-15');
  await t.click('[data-why-skip]');
  t.check(/В ваши 15 мин в день/.test(await t.text('.modal')), 'why sheet with 15 min');
  await t.click('.modal [data-close]');
  // → recommended
  await t.click('[data-ps-rec]'); await t.settle(400);
  v = await t.text();
  const yr = yours(v), rr = recOf(v);
  t.check(yr && rr.m && new RegExp(`Ваш план: ${fmtMin(rr.m)} в день`).test(v), `rec mode: ${/Ваш план.{0,60}/.exec(v)?.[0]}`);
  t.check(yr && yr.p >= y45.p, `recommended ${yr?.p} ≥ 45 min ${y45?.p}`);
  t.check(Math.abs((await t.state()).plan.today.normSec / 60 - rr.m) <= 0.5, 'norm = recommendation');
  await t.go('today');
  const n = await t.checkToday('today rec mode');
  t.check(n.normMin === rr.m && n.P === yr.p, `today: norm ${n.normMin} = ${rr.m}, P ${n.P} = ${yr?.p}`);
  // curve pick: tapping the curve selects the nearest grid point
  await t.go('plan');
  const box = await (await t.p.$('#pl-curve .pchart svg')).boundingBox();
  await t.p.mouse.click(box.x + box.width * 0.02 + 20, box.y + box.height / 2);
  await t.settle(400);
  const st = await t.state();
  t.check(st.set.minMode === 'fixed' && [10, 15, 20].includes(st.set.min), `curve tap picks a grid point: ${st.set.minMode} ${st.set.min}`);
});

// ------------------------------------------------------------- settings --
sc('settings change → re-planning, toggles, reset', async (t) => {
  await t.onboard({ min: 45 });
  const fc45 = (await t.forecast()).fc;
  await t.go('settings');
  await t.shot('settings');
  await t.setOwnMinutes(30); await t.settle(300);
  t.check(/План пересчитан: норма на сегодня 30 мин/.test((await t.toasts()).join('|')), `toast after 30 min: ${(await t.toasts()).join('|')}`);
  const fc30 = (await t.forecast()).fc;
  t.check(fc30 <= fc45 + 1e-9, `30 min forecast ${fc30} ≤ 45 min ${fc45}`);
  // days off: Saturday + Sunday
  await t.click('[data-ps-wd="6"]'); await t.settle(300);
  await t.click('[data-ps-wd="0"]'); await t.settle(400);
  let st = await t.state();
  t.check(st.set.off.includes(0) && st.set.off.includes(6), `off ${st.set.off}`);
  const fcOff = (await t.forecast()).fc;
  t.check(fcOff <= fc30 + 1e-9, `weekends off: ${fcOff} ≤ ${fc30}`);
  for (const d of [1, 2, 3, 4, 5]) await t.click(`[data-ps-wd="${d}"]`);
  st = await t.state();
  t.check(st.set.off.length === 6 && /Оставьте хотя бы один день занятий/.test((await t.toasts()).join('|')), `the last study day cannot be switched off: off=${st.set.off}`);
  await t.click('[data-ps-wd="1"]'); await t.click('[data-ps-wd="2"]'); await t.click('[data-ps-wd="3"]'); await t.click('[data-ps-wd="4"]'); await t.settle(400);
  // session length, retention, exam time, exam date
  await t.click('[data-ps-sess="20"]');
  await t.click('[data-ps-ret="0.95"]'); await t.settle(500);
  t.check((await t.state()).set.ret === 0.95, 'retention 0.95');
  await t.p.fill('#ps-time', '13:00'); await t.settle(300);
  t.check((await t.state()).set.examTime === '13:00', 'exam time 13:00');
  await t.p.fill('#ps-date', await t.dayKey(60)); await t.settle(600);
  st = await t.state();
  t.check(st.set.exam === await t.dayKey(60) && !st.set.examGuess, 'exam date +60');
  await t.screen('settings changed');
  // toggles of v1
  for (const k of ['intro', 'auto', 'sound']) {
    const before = (await t.state()).set[k];
    await t.click(`[data-toggle="${k}"]`);
    t.check((await t.state()).set[k] === !before, `toggle ${k}`);
    await t.click(`[data-toggle="${k}"]`);
  }
  await t.click('[data-round="40"]');
  t.check((await t.state()).set.round === 40, 'round 40');
  await t.click('[data-lang-set="ru"]');
  t.check((await t.state()).set.lang === 'ru' && await t.ev(() => document.documentElement.dataset.lang) === 'ru', 'default language RU');
  await t.go('today');
  let n = await t.checkToday('today after settings');
  t.check(n.N === 60 && /Начать подход · 20 мин/.test(n.btn) && /Подход: 20 мин ▾/.test(n.sess), `today: ${n.pill} / ${n.btn}`);
  t.check(n.normMin === 30 || (await t.ev(async () => (await import('./js/srs.js')).dayMode().kind)) === 'offDay', `norm 30 min (or a day off): ${n.normMin}`);
  await t.go('plan');
  t.check((await t.p.$$('.days .dc.off')).length >= 8, 'weekends shown as «вых»');
  await t.click('[data-ps-unknown]'); await t.settle(600);
  st = await t.state();
  t.check(st.set.examGuess && st.set.exam === await t.dayKey(30), '«Не знаю» in the plan → +30, guessed');
  await t.go('today');
  n = await t.todayNums();
  t.check(/Дата ≈ \d+ \S+/.test(n.pill), `pill with a guessed date: ${n.pill}`);
  // reset
  await t.go('settings');
  await t.click('[data-reset]');
  t.check(/Сбросить прогресс\?/.test(await t.text('.modal')), 'reset confirmation');
  await t.after(() => t.click('.modal [data-confirm]'));
  st = await t.state();
  t.check(/Прогресс сброшен/.test((await t.toasts()).join('|')) && Object.keys(st.c).length === 0 && st.set.onboarded && st.set.min === 30, 'reset keeps the plan settings');
  await t.checkToday('today after reset');
});

// ------------------------------------------------------- horizons and budget --
async function horizon(t, days) {
  await t.onboard({ days, min: 'rec' });
  const n = await t.checkToday(`today ${days} d`);
  const rec = await t.p.evaluate(async () => (await import('./js/srs.js')).recommendation());
  t.check(n.normMin === rec.rec, `${days} d: rec-mode norm ${n.normMin} = recommendation ${rec.rec}`);
  await t.go('plan');
  const v = await t.text();
  const y = parseRange(/Ваш план: .+? в день → ([^Р]+)/.exec(v)?.[1] || '');
  await t.setOwnMinutes(15); await t.settle(400);
  const v15 = await t.text();
  const y15 = parseRange(/Ваш план: 15 мин в день → ([^Р]+)/.exec(v15)?.[1] || '');
  t.check(y && y15 && y15.p <= y.p, `${days} d: 15 min ${y15?.p} ≤ recommended ${y?.p}`);
  t.check(/не входит|частично/.test(v15), `${days} d: 15 min drops a part of the route`);
  await t.go('today');
  const n15 = await t.checkToday(`today ${days} d 15 min`);
  t.check(n15.normMin === 15 && n15.P === y15?.p, `${days} d: norm 15 / P ${n15.P} = ${y15?.p}`);
  return { rec, n, y, y15, v };
}
sc('short horizon: exam in 7 days, 15 min vs recommended', async (t) => {
  const h = await horizon(t, 7);
  t.check(h.rec.rec >= 240 && h.rec.rec <= 450 && h.rec.Pmax >= 0.7, `7 d: rec ${h.rec.rec}, P_max ${h.rec.Pmax}`);
  t.check(h.n.N === 7 && h.n.bannerKind === 'real', `7 d: pill ${h.n.pill}; «Как на настоящем экзамене» banner (${h.n.bannerKind})`);
  t.check(/Изучение · до \d+ \S+ · 6 дней/.test(h.v) && /Закрепление · 1 день/.test(h.v), `7 d phases: ${/Фазы.{0,100}/.exec(h.v)?.[0]}`);
  t.check(h.y15.p + 5 <= h.y.p, `7 d: 15 min is clearly worse: ${h.y15.p} vs ${h.y.p}`);
  await t.go('plan'); await t.click('[data-ps-rec]'); await t.settle(400);
  t.check((await t.p.$$('.days .dc .dx')).length >= 1, '7 d: mock exams marked in the calendar');
  await t.shot('plan-7d');
  await t.go('today');
  await t.click('[data-banner="real"] [data-bact="real"]');
  t.check((await t.state()).set.real === true, '«Включить» real exam mode');
});
sc('long horizon: exam in 90 days, 15 min vs recommended', async (t) => {
  const h = await horizon(t, 90);
  t.check(h.rec.rec >= 30 && h.rec.rec <= 100 && h.rec.Pmax >= 0.9, `90 d: rec ${h.rec.rec}, P_max ${h.rec.Pmax}`);
  t.check(/Изучение · до \d+ \S+ · 83 дня/.test(h.v) && /Закрепление · 7 дней/.test(h.v), `90 d phases: ${/Фазы.{0,100}/.exec(h.v)?.[0]}`);
  await t.go('plan');
  const btn = await t.text('[data-weeks]');
  t.check(/Показать все недели \(\d+\)/.test(btn), `collapsed calendar: ${btn}`);
  const before = (await t.p.$$('.days .dc')).length;
  await t.click('[data-weeks]');
  const after = (await t.p.$$('.days .dc')).length;
  t.check(after > before + 7, `all weeks: ${before} → ${after}`);
  await t.screen('plan 90 all weeks'); await t.shot('plan-90d');
});
sc('very short horizon: exam in 2 days → «Срок слишком короткий»', async (t) => {
  await t.open();
  await t.click('[data-next]');
  await t.p.fill('#w-date', await t.dayKey(2)); await t.p.waitForTimeout(150);
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.p.waitForFunction(() => document.querySelector('#w-curve .pchart:not(.loading)'), null, { timeout: 30000 });
  await t.settle(200);
  const v = await t.text();
  t.check(/Срок слишком короткий: даже при 7,5 ч в день шанс около \d+%/.test(v), `step 3 short banner: ${v.slice(0, 300)}`);
  await t.screen('step 3 short'); await t.shot('w3-short');
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.after(() => t.click('[data-skip]'));
  const n = await t.checkToday('today short');
  t.check(n.bannerKind === 'short' && /Подумайте о переносе даты/.test(n.banner), `today short banner: ${n.banner}`);
  await t.shot('today-short');
  await t.go('plan');
  t.check(/Срок слишком короткий/.test(await t.text()) && /Закрепление · 1 день/.test(await t.text()), 'plan: short banner, 1 consolidation day');
});

// ------------------------------------------------------------------ E5 --
sc('E5 «Тесты»: DGT exam with reserve questions → burn and refill', async (t) => {
  await t.onboard();
  await t.go('tests');
  const v = await t.text();
  t.check(/Контрольный экзамен/.test(v) && /30 вопросов, которых вы ещё не видели · в резерве 90/.test(v), 'control tile «в резерве 90»');
  await t.shot('tests');
  const row = await t.p.$('[data-test][data-res]:not([data-res="0"])');
  t.must(row, 'a DGT exam with reserve questions');
  const nRes = +(await row.getAttribute('data-res'));
  t.check(new RegExp(`резерв: ${nRes}`).test(norm(await row.innerText())), 'row mark «резерв: n»');
  const res0 = (await t.state()).res.ids;
  await row.click(); await t.p.waitForTimeout(200);
  const m = await t.text('.modal');
  t.check(/контрольного резерва/.test(m) && /станут обычными/.test(m), `burn warning: ${m.slice(0, 120)}`);
  await t.screen('mode sheet'); await t.shot('tests-mode-sheet');
  await t.after(() => t.click('.modal a[href$="/exam"]'));
  const s = await t.state();
  const qs = await t.ev(() => JSON.parse(localStorage.getItem('dgt2.activeRun')).qs);
  t.check(!qs.some((q) => s.res.ids.includes(q)), 'the test questions left the reserve');
  t.check(s.res.ids.length === 90 && s.res.burned.length === nRes && res0.length === 90, `reserve refilled ${s.res.ids.length}, burned ${s.res.burned.length}`);
  await t.go('tests/day');
  t.check(/Тест дня/.test(await t.text()), 'tests of the day tab');
  await t.go('tests/topic');
  await t.click('[data-topic]');
  const tm = await t.text('.modal');
  t.check(/Умная подборка 30/.test(tm) && /Все по порядку/.test(tm) && /Только ошибки/.test(tm), `topic sheet: ${tm.slice(0, 100)}`);
  await t.p.keyboard.press('Escape');
});

// ------------------------------------------------------------------ E6 --
sc('E6 mock exam: 24/30 → result → review; leave / resume; errors', async (t) => {
  await t.onboard();
  const res = (await t.state()).res.ids;
  const fc0 = (await t.todayNums()).P;
  await t.go('exam/mock/exam');
  let top = await t.text('.top');
  t.check(/Пробный экзамен/.test(top) && /Результат в конце/.test(top), `mock top: ${top}`);
  t.check(/^\d+:\d\d$/.test(await t.text('#timer > span')), 'timer');
  await t.screen('mock question'); await t.shot('exam-question');
  let r = await t.answerMany(5, { think: 15000 });
  // leave and come back: the run is kept (dgt2.activeRun)
  await t.click('[data-act="quit"]');
  t.check(/Выйти из экзамена\?/.test(await t.text('.modal')), 'leave dialog');
  await t.after(() => t.click('.modal [data-leave]'));
  t.check((await t.hash()).startsWith('#tests'), 'left to «Тесты»');
  await t.reload();
  await t.go('exam/mock/exam');
  t.check(/6 \/ 30/.test(await t.text('[data-grid]')), `resumed at question 6 after a reload: ${await t.text('[data-grid]')}`);
  await t.click('[data-grid]');
  t.check(/Без ответа: 25/.test(await t.text('.modal')), 'grid: 25 unanswered');
  await t.shot('exam-grid');
  await t.p.keyboard.press('Escape');
  const r2 = await t.answerMany(25, { wrongAt: (k) => k % 4 === 1, think: 15000 });
  r = { done: r.done + r2.done, wrong: r2.wrong };
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(600);
  let v = await t.text();
  const W = r.wrong;                                    // k % 4 === 1 over 25 answers → 6 mistakes
  t.check(r.done === 30 && W === 6, `answered ${JSON.stringify(r)}`);
  t.check(/Не сдан/.test(v) && new RegExp(`${30 - W} / 30`).test(v) && new RegExp(`${W} ошиб\\S* · можно 3`).test(v), `mock result: ${v.slice(0, 200)}`);
  t.check(new RegExp(`Модель ожидала ≈ \\d+,\\d ошиб\\S* — у вас ${W}`).test(v), `«Модель ожидала…»: ${/Модель ожидала.{0,40}/.exec(v)?.[0]}`);
  const ch = /Шанс сдать к \d+ \S+: (\d+)% \(было (\d+)%\)/.exec(v);
  t.check(ch && +ch[2] === fc0, `«Шанс сдать к …: P% (было P0%)»: ${ch?.[0]} (today was ${fc0})`);
  await t.screen('mock result'); await t.shot('exam-result');
  const s = await t.state(), run = s.runs.find((x) => x.kind === 'mock');
  t.check(run && run.qs.length === 30 && !run.qs.some((q) => res.includes(q)), 'no reserve questions in the mock');
  t.check(s.cal.j.filter((x) => x[4] === 2).length === 30, 'journal: 30 records with source 2');
  t.check(await t.ev(() => localStorage.getItem('dgt2.activeRun')) === null, 'active run cleared');
  await t.after(() => t.click('a[href^="#review/"].btn.soft'));
  v = await t.text();
  t.check(/Разбор · \d+ из 30/.test(v) && (await t.has('#view .opt.bad')) && (await t.has('#view .opt.ok')), 'review of a mistake');
  await t.screen('review'); await t.shot('exam-review');
  await t.click('[data-why]');
  t.check(await t.has('.modal'), '«Почему так?» in review');
  await t.p.keyboard.press('Escape');
  await t.go(`result/${run.id}`);
  // the errors tile → errors training
  await t.go('today');
  const errs = s ? Object.values((await t.state()).q).filter((a) => a[7] === 0).length : 0;
  t.check(errs === W && new RegExp(`Ошибки \\(${errs}\\)`).test(await t.text()), `«Ошибки (${errs})» on «Сегодня»`);
  await t.go('exam/errors/train');
  const r3 = await t.answerMany(W, { think: 15000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(300);
  t.check(r3.done === W && Object.values((await t.state()).q).filter((a) => a[7] === 0).length === 0, 'errors fixed');
  // a clean mock: «Сдан»
  await t.go('exam/mock/exam');
  await t.answerMany(30, { think: 12000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(400);
  t.check(/Сдан/.test(await t.text('.hero')) && /30 \/ 30/.test(await t.text('.hero')), 'clean mock «Сдан»');
  await t.go('stats');
  v = await t.text();
  t.check(/Пробные и контрольные экзамены/.test(v) && (await t.p.$$('#view .dot10')).length === 2 && /ожидали ≈ \d+,\d ошибки/.test(v), 'statistics: two exams with status dots');
  t.check(/3 последних пробных сданы \S* ?1 из 3/.test(v), `ready checklist: ${/Готов к экзамену\?.{0,160}/.exec(v)?.[0]}`);
});

// ------------------------------------------------------------------ E7 --
sc('E7 control exam: 30 reserve questions → refill, source 3', async (t) => {
  await t.onboard();
  const res = (await t.state()).res.ids;
  await t.go('tests');
  await t.click('[data-control]');
  const m = await t.text('.modal');
  t.check(/30 вопросов, которых вы ещё ни разу не видели/.test(m) && /Не сейчас/.test(m) && /Начать/.test(m), `control sheet: ${m.slice(0, 100)}`);
  await t.shot('control-sheet');
  await t.click('.modal [data-no]');
  t.check(!(await t.has('.modal')) && (await t.state()).res.ctl === 0, '«Не сейчас» takes nothing');
  await t.click('[data-control]');
  await t.after(() => t.click('.modal [data-go]'));
  const top = await t.text('.top');
  t.check(/Контрольный экзамен/.test(top) && /Новые для вас вопросы · результат в конце/.test(top), `control top: ${top}`);
  await t.shot('control-question');
  const r = await t.answerMany(30, { wrongAt: (k) => k % 6 === 5, think: 15000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(500);
  const s = await t.state(), run = s.runs.find((x) => x.kind === 'ctl');
  t.check(r.done === 30 && run && run.qs.length === 30 && run.qs.every((q) => res.includes(q)), '30 questions from the reserve');
  t.check(s.res.ids.length === 90 && s.res.ctl === 1 && !s.res.ids.some((q) => run.qs.includes(q)), `reserve refilled without them: ${s.res.ids.length}`);
  t.check(s.cal.j.filter((x) => x[4] === 3).length === 30, 'journal: 30 records with source 3');
  const v = await t.text();
  t.check(/Контрольный не сдан/.test(v) && /Эти 30 вопросов вы видели впервые/.test(v) && /Модель ожидала/.test(v), `control result: ${v.slice(0, 160)}`);
  await t.screen('control result'); await t.shot('control-result');
});

// ------------------------------------------------------------------ E8 --
// In «Как рекомендовано» the recommendation of the new day grows and covers most of a missed day: with 7 days left the
// drop is 0–0.8 п.п. depending on the hour (below the 0.5 п.п. threshold at night — the banner is then rightly silent);
// with 5 days it is ≈ 10 п.п. at any hour. «Своё» (E8b) shows the other branch: route cut, «Сегодня могу больше».
sc('E8 missed day → «Вчера занятий не было…», catch-up', async (t) => {
  await t.onboard({ days: 5, min: 'rec' });
  await t.click('[data-banner="real"] [data-bact="notReal"]');
  await t.p.evaluate(() => window.__DGT2_TEST__.shiftDays(1));
  await t.p.waitForFunction(() => /shift=1/.test(location.search) && window.__DGT2_TEST__ && document.querySelector('#t-norm'), null, { timeout: 30000 });
  await t.settle(1200);
  let n = await t.todayNums();
  const m = /Вчера занятий не было → прогноз снизился с (\d+)% до (\d+)%/.exec(n.banner);
  t.check(n.bannerKind === 'replan' && m && +m[1] > +m[2], `banner: ${n.banner}`);
  t.check(n.N === 4, `a day later: ${n.pill}`);
  await t.screen('replan banner'); await t.shot('today-replan');
  const take = await t.p.$('[data-banner="replan"] [data-bact="take"]');
  if (take) {
    const c = +(await take.getAttribute('data-c'));
    await take.click(); await t.settle(500);
    t.check(/Сегодня .+ — прогноз вернётся к \d+%/.test(await t.lastToast()), `catch-up toast: ${await t.lastToast()}`);
    n = await t.checkToday('today after catch-up');
    t.check(Math.abs(n.normMin - c) <= 1, `norm = catch-up ${c}: ${n.normMin}`);
  } else {
    t.check(/Открыть план|Вернуть прежний прогноз уже нельзя|нужно .+ в день/.test(n.banner), `banner without «Взять»: ${n.banner}`);
  }
  await t.reload();
  t.check((await t.todayNums()).bannerKind !== 'replan' || take == null, 'the banner does not come back after an action');
});

sc('E8b missed day in «Своё» → route cut, «Сегодня могу больше» → «Взять»', async (t) => {
  await t.onboard({ days: 14, min: 90 });
  await t.p.evaluate(() => window.__DGT2_TEST__.shiftDays(1));
  await t.p.waitForFunction(() => /shift=1/.test(location.search) && window.__DGT2_TEST__ && document.querySelector('#t-norm'), null, { timeout: 30000 });
  await t.settle(1200);
  let n = await t.todayNums();
  const m = /Вчера занятий не было → прогноз снизился с (\d+)% до (\d+)%\./.exec(n.banner);
  t.check(n.bannerKind === 'replan' && m && +m[1] > +m[2], `banner: ${n.banner}`);
  t.check(!/В ваши/.test(n.banner) || /В ваши 1 ч 30 мин маршрут сокращён на \d[\d\s]* карточ\S+( из «(Ядро|Важное|Детали|Редкое)»)?/.test(n.banner), `cut phrase: ${n.banner}`);
  const more = await t.p.$('[data-banner="replan"] [data-bmore]');
  t.must(more, '«Сегодня могу больше» link');
  t.check(/Сегодня могу больше/.test(await more.innerText()), 'link text');
  t.check(!(await t.p.$eval('[data-banner="replan"] [data-bmore-body]', (e) => !e.hidden)), 'catch-up hidden until the link is tapped');
  await more.click(); await t.p.waitForTimeout(200);
  const body = norm(await t.p.$eval('[data-banner="replan"] [data-bmore-body]', (e) => (e.hidden ? '' : e.innerText)));
  const c = /Чтобы вернуть, сегодня (.+?) Взять/.exec(body);
  t.check(c, `«Чтобы вернуть, сегодня …»: ${body}`);
  await t.shot('today-replan-fixed');
  const take = await t.p.$('[data-banner="replan"] [data-bact="take"]');
  t.must(take, '«Взять» button');
  const cm = +(await take.getAttribute('data-c'));
  t.check(c && parseMin(c[1]) === cm, `minutes in the text and on the button: ${c?.[1]} / ${cm}`);
  await take.click(); await t.settle(500);
  t.check(/^Сегодня .+ — прогноз вернётся к \d+%$/.test(await t.lastToast()), `catch-up toast: ${await t.lastToast()}`);
  n = await t.checkToday('today after catch-up (fixed)');
  t.check(Math.abs(n.normMin - cm) <= 1, `norm = catch-up ${cm}: ${n.normMin}`);
  t.check(n.bannerKind !== 'replan', 'banner closed after «Взять»');
  await t.reload();
  t.check((await t.todayNums()).bannerKind !== 'replan', 'the banner does not come back after a reload');
});

// ---------------------------------------------------------- special days --
sc('special days: day off, consolidation, exam day, outcome, passed', async (t) => {
  await t.open();
  await t.click('[data-next]');
  await t.click('[data-quick="14"]');
  await t.click('[data-time-edit]'); await t.p.fill('#w-time', '23:30'); await t.p.waitForTimeout(150);
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.p.waitForFunction(() => document.querySelector('#w-curve .pchart:not(.loading)'), null, { timeout: 30000 });
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.setOwnMinutes(45);
  await t.after(() => t.click('[data-next]:not([disabled])'));
  await t.after(() => t.click('[data-skip]'));
  // day off today
  const dow = await t.ev(async () => (await import('./js/util.js')).nowDate().getDay());
  await t.go('plan'); await t.click(`[data-ps-wd="${dow}"]`); await t.settle(500);
  await t.go('today');
  let v = await t.text('#t-norm');
  t.check(/Выходной по плану/.test(v) && /Сегодня по плану отдых/.test(v) && /Всё равно позаниматься · 10 мин/.test(v), `day off: ${v}`);
  await t.screen('today off'); await t.shot('today-off');
  await t.after(() => t.click('#t-norm [data-extra]'));
  t.check(/Сегодня · 10 минут/.test(await t.text('.top')), `off-day session: ${await t.text('.top')}`);
  await t.answerMany(3, { think: 15000 });
  await t.quitRun();
  await t.go('plan'); await t.click(`[data-ps-wd="${dow}"]`); await t.settle(500);
  // consolidation: N = 14 → K = 3, from day 11
  const shift = async (n) => {
    await t.p.evaluate((k) => window.__DGT2_TEST__.shiftDays(k), n);
    await t.p.waitForFunction(() => window.__DGT2_TEST__ && document.querySelector('#view'), null, { timeout: 30000 });
    await t.settle(800);
    if (!(await t.hash()).startsWith('#today')) await t.go('today');
  };
  await t.go('today');
  await shift(11);
  v = await t.text('#t-norm');
  t.check(/Закрепление: новых карточек нет/.test(v) && !/\d+ новых/.test(v), `consolidation: ${v}`);
  await t.checkToday('today consolidation'); await t.shot('today-consolidation');
  await t.go('trainer');
  t.check(/Фаза закрепления · с \d+ \S+/.test(await t.text()), 'trainer: consolidation row');
  await t.go('today');
  // exam day (time 23:30 → «Сегодня экзамен» all day)
  await shift(3);
  v = await t.text();
  t.check(/Сегодня экзамен в 23:30/.test(v) && /Шанс сдать: \d+%/.test(v) && /Возьмите документ/.test(v) && /Разминка 10 минут/.test(v), `exam day: ${v.slice(0, 300)}`);
  t.check(/Экзамен сегодня/.test(await t.text('.head .pill')), 'pill «Экзамен сегодня»');
  await t.screen('exam day'); await t.shot('today-exam-day');
  await t.after(() => t.click('#t-norm [data-warmup]'));
  t.check(/Разминка 10 минут/.test(await t.text('.top')), 'warm-up session');
  await t.answerMany(3, { think: 15000 });
  await t.finishRun();
  t.check(/Удачи! Вы готовились по плану/.test(await t.text('#t-norm')), '«Удачи!» after the warm-up');
  await t.go('plan');
  t.check(/Сегодня экзамен/.test(await t.text()), 'plan on the exam day');
  await t.go('today');
  // date passed → «Не сдал(а)» → new date
  await shift(1);
  v = await t.text('#t-norm');
  t.check(/Как прошёл экзамен\?/.test(v) && /Сдал\(а\)/.test(v) && /Не сдал\(а\)/.test(v) && /Экзамен перенесли/.test(v), `outcome: ${v}`);
  await t.screen('outcome'); await t.shot('today-outcome');
  await t.click('[data-outcome="fail"]');
  t.check(/Ничего страшного: прогресс сохранён/.test(await t.text('.modal')), 'new date sheet with the note');
  await t.shot('today-new-date');
  await t.click('.modal [data-nd="14"]');
  await t.click('.modal [data-nd-save]'); await t.settle(800);
  let st = await t.state();
  t.check(st.outcome.some((o) => o.result === 'fail') && st.set.exam === await t.dayKey(14), `outcome fail + new date: ${JSON.stringify(st.outcome)} ${st.set.exam}`);
  await t.checkToday('today after a new date');
  // the new exam passed → «Сдал(а)» → free mode
  await shift(15);
  await t.click('[data-outcome="pass"]'); await t.settle(500);
  v = await t.text();
  t.check(/Поздравляем — экзамен сдан!/.test(v) && /Экзамен сдан \d+ \S+/.test(await t.text('.head')) && /Новая дата экзамена/.test(v), `passed: ${v.slice(0, 200)}`);
  t.check(!/Где теряются баллы/.test(v), 'free mode: no losses block');
  await t.screen('passed'); await t.shot('today-passed');
  await t.click('[data-newdate]');
  await t.click('.modal [data-nd="28"]'); await t.click('.modal [data-nd-save]'); await t.settle(800);
  st = await t.state();
  t.check(st.set.exam === await t.dayKey(28), 'a new date after passing');
  await t.checkToday('today after passing + new date');
});

// ----------------------------------------------------------------- languages --
sc('languages EN / EN+RU / RU: session, exam, book; real exam mode', async (t) => {
  await t.onboard();
  const vis = (sel) => t.p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const en = e.querySelector('.en'), ru = e.querySelector('.ru'); return { en: !!en && getComputedStyle(en).display !== 'none', ru: !!ru && getComputedStyle(ru).display !== 'none' }; }, sel);
  await t.after(() => t.click('#t-norm [data-start]'));
  for (let k = 0; k < 6; k++) { const c = await t.current(); if (c?.kind === 'card' || c?.kind === 'q') break; await t.answerUI(true); }
  const cur = await t.current();
  t.must(cur && (cur.kind === 'card' || cur.kind === 'q'), 'a question on screen');
  for (const [lang, want] of [['en', { en: true, ru: false }], ['ru', { en: false, ru: true }], ['enru', { en: true, ru: true }]]) {
    await t.click(`.top [data-lang-set="${lang}"]`);
    const sel = cur.kind === 'q' ? '#view .q-text' : '#view .opt .txt';
    const s = await vis(sel);
    t.check(s && s.en === want.en && s.ru === want.ru, `${lang}: ${JSON.stringify(s)} on ${sel}`);
    t.check((await t.state()).set.lang === lang, `lang ${lang} saved`);
    await t.screen(`session ${lang}`); await t.shot(`run-lang-${lang}`);
  }
  await t.click('.top [data-lang-set="ru"]');
  await t.reload();
  t.check(await t.ev(() => document.documentElement.dataset.lang) === 'ru', 'language survives a reload');
  await t.go('read/theory/traffic-signals', { label: 'book theory RU' });
  await t.shot('book-read-ru');
  // real exam mode: no switch, English only
  await t.go('settings');
  await t.click('[data-toggle="real"]');
  await t.go('exam/mock/exam');
  t.check(!(await t.has('.top [data-lang-set]')) && await t.ev(() => document.documentElement.dataset.lang) === 'en', 'real exam mode: English only, no switch');
  await t.shot('exam-real');
  await t.go('today');
  t.check(await t.ev(() => document.documentElement.dataset.lang) === 'ru', 'language restored after the exam');
});

// --------------------------------------------------------------- persistence --
sc('persistence across reload: state, numbers, active exam', async (t) => {
  await t.onboard({ min: 30 });
  await t.after(() => t.click('#t-norm [data-start]'));
  await t.answerMany(12, { wrongAt: (k) => k % 3 === 2, think: 20000 });
  await t.quitRun();
  await t.go('exam/mock/exam');
  await t.answerMany(4, { think: 12000 });
  const a = await t.state();
  const run0 = await t.ev(() => localStorage.getItem('dgt2.activeRun'));
  await t.go('today');
  const n0 = await t.todayNums();
  await t.reload();
  const b = await t.state();
  for (const k of ['c', 'q', 'days', 'runs', 'res', 'cal', 'set', 'seen']) t.check(JSON.stringify(a[k]) === JSON.stringify(b[k]), `${k} survives a reload`);
  const n1 = await t.checkToday('today after reload');
  t.check(n1.P === n0.P && n1.lo === n0.lo && n1.hi === n0.hi && n1.spent === n0.spent && n1.normMin === n0.normMin, `numbers after reload: ${n0.P}/${n0.spent}/${n0.normMin} → ${n1.P}/${n1.spent}/${n1.normMin}`);
  t.check(await t.ev(() => localStorage.getItem('dgt2.activeRun')) === run0, 'active exam kept');
  await t.go('exam/mock/exam');
  t.check(/5 \/ 30/.test(await t.text('[data-grid]')), 'exam resumed at question 5');
  const keys = await t.ev(() => Object.keys(localStorage).sort());
  t.check(keys.every((k) => k.startsWith('dgt2.')), `only dgt2.* keys: ${keys}`);
  const size = await t.ev(() => localStorage.getItem('dgt2.progress').length);
  t.check(size < 600 * 1024, `dgt2.progress size ${size}`);
});

// --------------------------------------------------------------------- E9 --
sc('E9 offline after install: reload, routes, session, exam', async (t) => {
  await t.onboard();
  await t.p.evaluate(() => navigator.serviceWorker.ready);
  await t.p.waitForFunction(() => navigator.serviceWorker.controller || true);
  // the install puts CORE + data into adaptive-shell-<VERSION>
  await t.waitAsync(async () => { const k = (await caches.keys()).find((x) => x.startsWith('adaptive-shell-')); if (!k) return false; return (await (await caches.open(k)).keys()).length >= 70; }, null, { timeout: 30000, polling: 500 });
  const info = await t.p.evaluate(async () => { const k = (await caches.keys()).filter((x) => x.startsWith('adaptive-shell-')); const n = (await (await caches.open(k[0])).keys()).map((r) => new URL(r.url).pathname); return { k, n }; });
  t.check(info.k.length === 1, `one shell cache: ${info.k}`);
  const sw = await t.ev(async () => (await fetch('sw.js')).text());
  const ver = /const VERSION = '([0-9a-f]{10})'/.exec(sw)?.[1];
  t.check(info.k[0] === `adaptive-shell-${ver}`, `cache name ${info.k[0]} = VERSION ${ver}`);
  t.check(info.n.some((u) => u.endsWith('/data/questions.json')) && info.n.some((u) => u.endsWith('/js/planner.js')), 'shell holds data and the planner');
  await t.reload();
  t.check(await t.ev(() => !!navigator.serviceWorker.controller), 'page controlled by the SW');
  await t.ctx.setOffline(true);
  t.allowHttp.push(/\/img\//, /\/audio\//);         // media not downloaded yet answers 504 offline (13.1: on demand)
  await t.reload();
  t.must(await t.has('#t-norm'), 'offline: «Сегодня» opened');
  await t.checkToday('offline today');
  for (const r of ['plan', 'tests', 'trainer', 'book', 'profile', 'stats', 'settings', 'about']) await t.go(r, { label: `offline ${r}` });
  await t.go('today');
  await t.after(() => t.click('#t-norm [data-start]'));
  const r = await t.answerMany(5, { wrongAt: (k) => k === 2, think: 15000 });
  t.check(r.done === 5, `offline session: ${JSON.stringify(r)}`);
  await t.quitRun();
  await t.go('exam/mock/exam');
  t.check((await t.answerMany(3, { think: 12000 })).done === 3, 'offline mock exam');
  await t.shot('offline-exam');
  await t.ctx.setOffline(false);
  // media errors offline are tolerated only for /img/ and /audio/ (allowHttp); console lines about them too
  t.errs = t.errs.filter((e) => !/Failed to load resource: the server responded with a status of 504/.test(e));
});

// ---------------------------------------------------------------- trainer --
sc('trainer: spiral route, stage × tier, topics, stage control', async (t) => {
  await t.onboard();
  await t.go('trainer');
  let v = await t.text();
  t.check(/4 витка · 20 этапов · 3 314 карточек/.test(v), `trainer subtitle: ${v.slice(0, 80)}`);
  t.check(/Виток 1 · Ядро/.test(v) && /Сейчас/.test(v) && /Виток 4 · Редкое/.test(v), 'tier sections');
  t.check(/Учим по спирали/.test(v), 'spiral hint shown once');
  await t.shot('trainer-route');
  await t.click('[data-hint-close]');
  t.check((await t.state()).set.tierHint === true && !/Учим по спирали/.test(await t.text()), 'hint closed and remembered');
  const first = await t.p.$eval('#view a.item[href^="#stage/"]', (a) => a.getAttribute('href'));
  await t.go(first.slice(1));
  v = await t.text();
  t.check(/Этап \d+/.test(v) && /Ядро \d+/.test(v) && /Шаги этапа/.test(v) && /Карточки этапа/.test(v), `stage: ${v.slice(0, 120)}`);
  t.check((await t.p.$$('#stage-cards .tierb')).length > 0, 'badges in the stage cards');
  await t.shot('trainer-stage');
  await t.after(() => t.click('[data-learn]'));
  const r = await t.answerMany(6, { wrongAt: (k) => k === 1, think: 15000 });
  t.check(r.done >= 1, `stage training answers: ${JSON.stringify(r)}`);
  await t.quitRun();
  v = await t.text();
  t.check(/Итоги тренировки/.test(v) && /Тренировка завершена/.test(v), `free training summary: ${v.slice(0, 80)}`);
  t.check(!/п\.п\./.test(v), 'no chance gain for free training');
  await t.shot('trainer-summary');
  await t.after(() => t.click('[data-done]'));
  await t.go('trainer/topics');
  await t.click('[data-topic]');
  const go = await t.text('[data-go]');
  t.check(/Начать · \d+ карточ/.test(go), `topics start button: ${go}`);
  await t.shot('trainer-topics');
  await t.after(() => t.click('[data-go]'));
  t.check((await t.hash()) === '#run' && (await t.current()) != null, 'topic training started');
  await t.answerMany(3, { think: 12000 });
  await t.quitRun();
  await t.after(() => t.click('[data-done]'));
  const stage = first.split('/')[1];
  await t.go(`exam/stage:${stage}/train`);
  const r2 = await t.answerMany(15, { wrongAt: (k) => k === 0, think: 12000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(300);
  t.check(r2.done >= 1 && /Контрольная|Не сдана/.test(await t.text('.hero')), `stage control result: ${await t.text('.hero')}`);
});

// ------------------------------------------------------------------ routes --
// every route of 11.0 opens without errors, with its title, no NaN / undefined / overflow; the bottom navigation works
sc('routes: every screen opens, titles, navigation, unknown address', async (t) => {
  await t.onboard({ min: 30 });
  await t.after(() => t.click('#t-norm [data-start]'));
  await t.answerMany(8, { wrongAt: (k) => k % 3 === 1, think: 15000 });
  await t.quitRun();
  await t.go('exam/mock/exam', { check: false });
  await t.answerMany(30, { wrongAt: (k) => k % 7 === 3, think: 10000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(400);
  const rid = (await t.hash()).split('/')[1];
  t.must(rid, 'a finished mock exam');
  // with 90 of the 801 DGT35 questions in the reserve almost every DGT exam holds one (P(none) ≈ 0.03 per exam);
  // tests of the day overlap DGT35 only partly, so look there too
  let free = null;
  for (const tab of ['tests/dgt', 'tests/day']) {
    await t.go(tab, { check: false });
    free = await t.p.$eval('[data-test][data-res="0"]', (e) => e.dataset.test).catch(() => null);
    if (free) break;
  }
  t.must(free, 'a fixed test without reserve questions');
  const topic = await t.ev(async () => (await import('./js/data.js')).D.core.chapters.find((c) => c.id !== 'spain-road-signs').id);
  const R = [
    // [hash, title, text that must be on the screen, expected final hash (when the screen redirects)]
    ['today', 'Сегодня', /Шанс сдать к .+Норма на сегодня/s],
    ['plan', 'План', /Ваш план: .+ в день → \d+% \(\d+–\d+%\).+Фазы.+Календарь.+Состав маршрута.+Настройки плана/s],
    ['tests', 'Тесты', /Пробный экзамен.+Контрольный экзамен/s],
    ['tests/dgt', 'Тесты', /Экзамен DGT/], ['tests/day', 'Тесты', /Тест дня/], ['tests/topic', 'Тесты', /вопрос/],
    ['trainer', 'Тренажёр', /Виток 1 · Ядро/], ['trainer/route', 'Тренажёр', /Виток 2 · Важное/], ['trainer/topics', 'Тренажёр', /карточ/],
    ['stage/1', 'Этап 1', /Ядро \d+/], ['stage/7/2', 'Этап 7', /Важное \d+/], ['stage/20/4', 'Этап 20', /Редкое \d+/],
    ['book', 'Учебник', /глав/], ['book/summary', 'Учебник', /Конспект/], ['book/signs', 'Учебник', /Знаки/],
    [`read/theory/${topic}`, null, /\w{4}/], [`read/summary/${topic}`, null, /\w{4}/],
    ['profile', 'Профиль', /Шанс сдать к .+Статистика.+План.+Перенос прогресса.+Настройки.+О подготовке/s],
    ['stats', 'Статистика', /Шанс сдать.+Готов к экзамену\?.+Ожидаемые ошибки по главам.+Калибровка.+Время.+Темп.+Витки/s],
    ['settings', 'Настройки', /Дата экзамена.+Время экзамена.+Минут в день.+Дни занятий.+Длина подхода.+Целевая вероятность памяти/s],
    ['transfer', 'Перенос прогресса', /QR|файл/i], ['about', 'О подготовке', /DGT Адаптив 2\.0/],
    [`result/${rid}`, 'Результат', /Модель ожидала ≈ \d+,\d ошиб/], [`review/${rid}/0`, 'Разбор', /Разбор · 1 из 30/], [`review/${rid}/29`, 'Разбор', /Разбор · 30 из 30.+К итогам/s],
    [`exam/${free}/train`, null, /1 \/ 30/], ['exam/errors/train', 'Ошибки', /\d+ \/ \d+|Ошибок/],
    [`exam/topic:${topic}:smart/train`, 'По теме', /\d+ \/ \d+/], ['exam/stage:1/train', 'Контрольная', /\d+ \/ \d+/],
    ['welcome/1', 'Добро пожаловать', /DGT Адаптив/], ['welcome/3', 'Добро пожаловать', /Ваш план/],
    ['nonexistent/route', 'Сегодня', /Норма на сегодня/, '#today'],
  ];
  for (const [h, title, re, final] of R) {
    await t.go(h, { label: `#${h}` });
    if (h === 'welcome/3') await t.p.waitForFunction(() => document.querySelector('#w-curve .pchart:not(.loading)'), null, { timeout: 30000 }).catch(() => {});
    const ttl = await t.p.title(), v = await t.text(), hh = await t.hash();
    t.check(hh === (final || `#${h}`), `#${h}: ended at ${hh}`);
    t.check(title ? ttl === `${title} · DGT Адаптив` : / · DGT Адаптив$/.test(ttl), `#${h}: title «${ttl}»`);
    t.check(re.test(v), `#${h}: ${re} not in «${v.slice(0, 160)}»`);
    if (h.startsWith('exam/')) { await t.click('[data-act="quit"]'); const m = await t.has('.modal [data-leave]'); if (m) await t.click('.modal [data-leave]'); }
  }
  await t.ev(() => localStorage.removeItem('dgt2.activeRun'));
  for (const h of ['plan', 'stats', 'settings']) { await t.go(h, { check: false }); await t.shot(`route-${h}`); }
  // bottom navigation: each tab marks itself current
  await t.go('today');
  for (const r of ['tests', 'trainer', 'book', 'profile', 'today']) {
    await t.after(() => t.click(`.nav a[href="#${r}"]`));
    t.check((await t.hash()) === `#${r}` && await t.p.$eval(`.nav a[href="#${r}"]`, (a) => a.getAttribute('aria-current')) === 'page', `nav → ${r}`);
  }
  // brand everywhere
  t.check(/DGT Адаптив/.test(await t.p.$eval('.nav .side-brand', (e) => e.textContent)), 'side brand «DGT Адаптив»');
  t.check(await t.ev(() => document.querySelector('link[rel="manifest"]')?.getAttribute('href')) === 'manifest.webmanifest', 'manifest link');
  const man = await t.ev(async () => (await fetch('manifest.webmanifest')).json());
  t.check(man.id === 'dgt-adaptive' && man.name === 'DGT Адаптив' && man.short_name === 'DGT Адаптив' && man.start_url === './#today', `manifest ${JSON.stringify(man).slice(0, 120)}`);
});

// --------------------------------------------------------------- profile/stats --
sc('profile and statistics: numbers agree with the state', async (t) => {
  await t.onboard({ min: 30 });
  await t.go('stats');
  let v = await t.text();
  t.check(/График появится со второго дня занятий/.test(v), 'no history chart on day 1');
  t.check(/Нужно больше ответов: 0 из 30/.test(v) && /пока ответов нет, модель начинает осторожно — поправка −0,3/.test(v), `calibration before answers: ${/Калибровка.{0,160}/.exec(v)?.[0]}`);
  await t.go('today');
  await t.after(() => t.click('#t-norm [data-start]'));
  await t.answerMany(40, { wrongAt: (k) => k % 4 === 2, think: 20000 });
  await t.quitRun();
  await t.go('exam/mock/exam', { check: false });
  await t.answerMany(30, { wrongAt: (k) => k % 5 === 0, think: 12000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(500);
  const st = await t.state(), fc = await t.forecast();
  await t.go('profile');
  v = await t.text();
  const m = /Шанс сдать к \d+ \S+ (\d+)% (\d+)–(\d+)%/.exec(v);
  t.check(m && +m[2] <= +m[1] && +m[1] <= +m[3] && +m[1] === pctOf(fc.fc), `profile chance ${m?.[0]} vs forecast ${fc.fc}`);
  t.check(/1 день подряд/.test(v) && /1 день занятий/.test(v), `streak / days: ${/\d+ \S+ подряд.{0,60}/.exec(v)?.[0]}`);
  const tot = firstNum(/(\d+) минут всего/, v), spent = Object.values(st.days).reduce((a, d) => a + (d[1] || 0), 0) / 60;
  t.check(tot != null && Math.abs(tot - Math.round(spent)) <= 1 && tot > 5, `«минут всего» ${tot} vs ${spent.toFixed(1)}`);
  t.check(new RegExp(`Шанс сейчас ${pctOf(fc.now)}% · калибровка на ${fc.nCal} ответах`).test(v) || new RegExp(`Шанс сейчас ${pctOf(fc.now)}%`).test(v), `stats menu line: ${/Статистика.{0,60}/.exec(v)?.[0]}`);
  t.check(/30 мин в день · экзамен \d+ \S+/.test(v) && /Подход 15 мин · язык EN\+RU/.test(v), `plan / settings menu lines: ${v.slice(0, 400)}`);
  await t.shot('profile');
  await t.go('stats');
  v = await t.text();
  const l1 = /К экзамену (\d+)% \((\d+)–(\d+)%\) · сейчас (\d+)% \((\d+)–(\d+)%\)/.exec(v);
  t.check(l1 && +l1[1] === pctOf(fc.fc) && +l1[4] === pctOf(fc.now), `stats line «К экзамену … · сейчас …»: ${l1?.[0]} vs ${JSON.stringify(fc)}`);
  const dec = (x) => +x.replace(',', '.');
  const sumLine = /Сумма — ожидаемые ошибки из 30: (\d+,\d) → (\d+,\d)/.exec(v);
  const errRows = [...v.replace(/Сумма — ожидаемые ошибки из 30: .*$/s, '').matchAll(/(\d+,\d) → (\d+,\d)/g)].map((x) => [dec(x[1]), dec(x[2])]);
  t.check(errRows.length === 18, `18 chapters with «сейчас → к экзамену»: ${errRows.length}`);
  t.check(errRows.every((r, i) => i === 0 || r[1] <= errRows[i - 1][1]), 'chapters sorted by the forecast, descending');
  const sumExam = errRows.reduce((a, r) => a + r[1], 0), sumNow = errRows.reduce((a, r) => a + r[0], 0);
  const fcErr = await t.srs((s) => ({ now: s.forecastNow().errors, fc: s.lastResult()?.fc?.errors }));
  t.check(sumLine && Math.abs(dec(sumLine[1]) - fcErr.now) <= 0.06 && Math.abs(dec(sumLine[2]) - fcErr.fc) <= 0.06, `«Сумма — ожидаемые ошибки из 30: ${sumLine?.[1]} → ${sumLine?.[2]}» vs ${fcErr.now?.toFixed(2)} → ${fcErr.fc?.toFixed(2)}`);
  t.check(Math.abs(sumExam - fcErr.fc) <= 18 * 0.05 + 0.1 && Math.abs(sumNow - fcErr.now) <= 18 * 0.05 + 0.1, `chapter rows add up: ${sumNow.toFixed(1)} / ${sumExam.toFixed(1)} vs expected mistakes ${fcErr.now?.toFixed(2)} / ${fcErr.fc?.toFixed(2)}`);
  t.check(errRows.every(([a, b]) => b <= a + 0.05), 'per chapter the exam forecast is not worse than now');
  const nAns = st.cal.n;
  t.check(new RegExp(`на ${nAns} ответ\\S* расхождение \\d+ п\\.п\\.`).test(v) || (nAns < 30 && /Нужно больше ответов/.test(v)), `calibration line for ${nAns}: ${/Точность прогноза.{0,60}|Нужно больше.{0,30}/.exec(v)?.[0]}`);
  t.check(/здравый смысл \d+%/i.test(v) && /поправка [−+]\d/.test(v), `b and δ in words: ${/здравый смысл.{0,80}/i.exec(v)?.[0]}`);
  const tag = '(?: (?:по умолчанию|уточняется))?';
  t.check(['Новый знак', 'Новая карточка', 'Повторение знака', 'Повторение', 'Вопрос банка'].every((k) => new RegExp(`${k}${tag} \\d+ с`).test(v)), `pace rows: ${/Темп.{0,160}/.exec(v)?.[0]}`);
  t.check(/Всего \d+/.test(v) && /закрыто ≈ \d+(,\d)?% экзамена/.test(v), 'time total and tiers');
  t.check((await t.p.$$('#view .calib')).length === 1 && (await t.p.$$('#view .dot10')).length === 1, 'calibration chart and one exam row');
  await t.shot('stats-filled');
});

// -------------------------------------------------------------- days lived --
// three days with the norm done every day: forecast / now / streak / history / calendar move the right way
sc('three days of norm work: numbers move sensibly day by day', async (t) => {
  await t.onboard({ days: 28, min: 30 });
  const shift = async (n) => {
    await t.p.evaluate((k) => window.__DGT2_TEST__.shiftDays(k), n);
    await t.p.waitForFunction(() => window.__DGT2_TEST__ && document.querySelector('#view'), null, { timeout: 30000 });
    await t.settle(800);
    if (!(await t.hash()).startsWith('#today')) await t.go('today');
  };
  const seen = [];
  for (let day = 0; day < 3; day++) {
    const n0 = await t.checkToday(`day ${day} start`);
    t.check(n0.N === 28 - day && n0.spent === 0 && !n0.done, `day ${day}: ${n0.pill}, spent ${n0.spent}`);
    for (let s = 0; s < 6 && !(await t.todayNums()).done; s++) {
      const btn = await t.p.$('#t-norm [data-start], #t-norm [data-resume]');
      if (!btn) break;
      await t.after(() => btn.click());
      await t.answerMany(400, { wrongAt: (k) => k % 12 === 5, think: 6000 });   // ≈ default pace (8.1), ≈ 8 % mistakes
      await t.settle(300);
      if (/Итог подхода/.test(await t.text('.top'))) await t.after(() => t.click('[data-done]'));
      else await t.quitRun();
    }
    const n1 = await t.checkToday(`day ${day} done`);
    t.check(n1.done, `day ${day}: norm done (${n1.ring})`);
    const fc = await t.forecast();
    seen.push({ now: fc.now, fc: fc.fc, nCal: fc.nCal, P: n1.P, nowPct: n1.now });
    if (day < 2) await shift(1);
  }
  t.note(`day by day: ${seen.map((x) => `now ${(x.now * 100).toFixed(1)} fc ${(x.fc * 100).toFixed(1)} n ${x.nCal}`).join(' → ')}`);
  t.check(seen[2].now > seen[0].now, `«сейчас» grows with learning: ${seen.map((x) => x.now.toFixed(3))}`);
  t.check(seen[2].nCal > seen[0].nCal, `bank questions get answered in the sessions: ${seen.map((x) => x.nCal)}`);
  t.check(seen.every((x, i) => i === 0 || x.fc >= seen[i - 1].fc - 0.05), `doing the norm keeps the forecast (no drop > 5 п.п.): ${seen.map((x) => x.fc.toFixed(3))}`);
  t.check(seen.every((x) => x.P === pctOf(x.fc) && x.nowPct === pctOf(x.now)), 'shown numbers = computed');
  const st = await t.state();
  t.check(Object.keys(st.hist).length >= 3, `hist days: ${Object.keys(st.hist).length}`);
  t.check(!(await t.todayNums()).banner || !/снизился/.test((await t.todayNums()).banner), 'no «прогноз снизился» after doing the norm');
  await t.go('profile');
  t.check(/3 дня подряд/.test(await t.text()) && /3 дня занятий/.test(await t.text()), `streak 3: ${/\d+ \S+ подряд/.exec(await t.text())?.[0]}`);
  await t.go('stats');
  t.check(await t.has('#view .hchart svg path'), 'history chart from day 2');
  await t.shot('stats-3days');
  await t.go('plan');
  t.check((await t.p.$$('.days .dc.done')).length >= 3, `plan calendar: ${(await t.p.$$('.days .dc.done')).length} done days`);
  await t.shot('plan-3days');
}, { timeout: 1200 });

// ------------------------------------------------------------- isolation --
// 14.4 / 3: one origin, one browser context. V1 makes real progress through its own UI (cards, an exam left open, its
// service worker); then V2 (and V3, when it boots) are used. dgt.progress.v2 / dgt.activeRun stay byte-identical, the
// V1 caches keep exactly their entries, V2 creates only dgt2.* keys and adaptive-* caches; the explicit import works
// and is idempotent; V1 still works afterwards, online and offline.
async function v1Progress(t, base) {
  const p = t.p, V1 = `${base}v1-classic/`;
  await p.goto(V1, { waitUntil: 'load' });
  await p.waitForSelector('#view [data-next]', { timeout: 30000 });
  await t.click('[data-next]');
  await p.waitForSelector('#w-date');
  const date = await p.evaluate(() => { const d = new Date(Date.now() + 40 * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await p.fill('#w-date', date); await p.dispatchEvent('#w-date', 'change');
  await t.click('[data-min="20"]');
  await t.click('[data-next]');
  if (await p.$('[data-done]')) await t.click('[data-done]');
  await p.waitForFunction(() => location.hash === '#today', null, { timeout: 10000 });
  await t.click('[data-start]', { wait: 400 });
  let answered = 0;
  for (let k = 0; k < 120 && answered < 14; k++) {
    if (!(await p.evaluate(() => location.hash)).startsWith('#run')) break;
    const opt = await p.$('#view [data-opt]:not(.ok):not(.bad)');
    const done = await p.$('#view .opt.ok, #view .opt.bad');
    if (opt && !done) { const n = (await p.$$('#view [data-opt]')).length; await t.ff(5000); await p.click(`#view [data-opt="${(answered * 7) % n}"]`); answered++; await p.waitForTimeout(250); continue; }
    const next = await p.$('[data-next]');
    if (next && await next.isVisible()) { await t.ff(3000); await next.click(); await p.waitForTimeout(150); } else { await t.ff(700); await p.waitForTimeout(200); }
  }
  // an exam left in the middle → dgt.activeRun
  await p.evaluate(() => { location.hash = 'exam/mock/exam'; });
  await p.waitForSelector('#view [data-opt]', { timeout: 10000 });
  for (let k = 0; k < 2; k++) { await t.ff(8000); await p.click('#view [data-opt="0"]'); await p.waitForTimeout(150); await t.click('[data-next]'); }
  await p.evaluate(() => { location.hash = 'today'; });
  await p.waitForTimeout(500);
  // its service worker installs shell-* (and keeps media-v1 for pictures)
  await t.waitAsync(async () => (await caches.keys()).some((k) => k.startsWith('shell-')), null, { timeout: 30000, polling: 500 }).catch(() => {});
  await p.waitForTimeout(1500);
  return { answered };
}
// ------------------------------------------------------------- transfer --
// 10.9 / acceptance 13–14: «Сохранить файл» on one device → «Открыть файл» on another merges (10.7); a classic backup
// file is imported (5.14); a foreign file is refused with the 12.8 text; the classic version refuses a v2 file (Р27).
sc('transfer by file: save → merge on a second device, V1 file import, foreign file, V1 refuses a V2 file', async (t, env) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dgt2-e2e-'));
  // device A: some learning, then «Сохранить файл»
  await t.onboard({ min: 30 });
  await t.after(() => t.click('#t-norm [data-start]'));
  await t.answerMany(10, { wrongAt: (k) => k === 4, think: 9000 });
  await t.quitRun();
  const A = await t.state();
  t.must(Object.keys(A.c).length >= 3, `device A learned cards: ${Object.keys(A.c).length}`);
  await t.go('transfer');
  const [dl] = await Promise.all([t.p.waitForEvent('download', { timeout: 15000 }), t.click('[data-save]', { wait: 400 })]);
  const fname = dl.suggestedFilename();
  t.check(/^dgt-adaptive-\d{4}-\d{2}-\d{2}\.(dgt|json)$/.test(fname), `file name ${fname}`);
  const fileA = path.join(tmp, fname);
  await dl.saveAs(fileA);
  t.check(/Файл прогресса сохранён/.test(await t.lastToast()), `save toast «${await t.lastToast()}»`);
  t.check((await t.state()).set.backupAt > 0, 'backupAt set after saving');

  // device B: its own progress, then «Открыть файл» with A's file → merged by 10.7
  const b = await T.create(env, { name: `${t.name}-B` });
  try {
    await b.onboard({ min: 45 });
    await b.after(() => b.click('#t-norm [data-start]'));
    await b.answerMany(6, { think: 9000 });
    await b.quitRun();
    const B0 = await b.state();
    await b.go('transfer');
    await b.p.setInputFiles('#file-in', fileA);
    await b.p.waitForFunction(() => (window.__toasts || []).some((x) => /Прогресс объединён/.test(x)), null, { timeout: 10000 }).catch(() => {});
    b.check(/^Прогресс объединён \(\d+ изменени\S*\)$/.test(await b.lastToast()), `merge toast «${await b.lastToast()}»`);
    await b.settle(300);
    const B1 = await b.state();
    b.check(Object.keys(A.c).every((id) => B1.c[id]) && Object.keys(B0.c).every((id) => B1.c[id]), 'cards of both devices after the merge');
    b.check(A.runs.every((r) => B1.runs.some((x) => x.id === r.id)), 'runs united');
    b.check(B1.cal.j.length >= Math.max(A.cal.j.length, B0.cal.j.length), 'calibration journals united');
    b.check(B1.id === (A.created < B0.created || (A.created === B0.created && A.id <= B0.id) ? A.id : B0.id), `Р33: id of the earlier installation, ties → smaller id (${B1.id}; A ${A.id}@${A.created}, B ${B0.id}@${B0.created})`);
    b.check(B1.res && B1.res.ids.length === 90 && B1.res.ids.every((q) => !B1.q[q]), 'reserve: 90, none of them answered');
    b.check(!('gist' in B1.set) && !('rev' in B1), 'exportState(): no gist, no rev');
    await b.go('today');
    await b.checkToday('today after a merge');

    // a classic backup file (v: 2 without app) → import with the 5.14 conversion
    const cardId = await b.ev(async (ids) => { const { D } = await import('./js/data.js'); return D.cards.find((c) => !ids.includes(c.id) && c.k !== 'sg').id; }, Object.keys(B1.c));
    const qId = await b.ev(async (ids) => { const { D } = await import('./js/data.js'); const r = window.__DGT2_TEST__.model.reserve(); return D.questions.find((q) => !ids.includes(q.id) && !r.includes(q.id)).id; }, Object.keys(B1.q));
    const tMin = Math.floor(Date.now() / 60000) - 600;
    const v1file = path.join(tmp, 'dgt-progress-2026-11-20.json');
    fs.writeFileSync(v1file, JSON.stringify({ v: 2, c: { [cardId]: [4, tMin + 4 * 1440, tMin, 3, 0, tMin] }, q: { [qId]: [1, tMin + 1440, 2, 0, tMin] }, runs: [], set: {} }));
    await b.go('transfer');
    await b.p.setInputFiles('#file-in', v1file);
    await b.p.waitForFunction(() => (window.__toasts || []).some((x) => /Перенесено/.test(x)), null, { timeout: 10000 }).catch(() => {});
    b.check(/^Перенесено: 1 карточка, 1 вопрос$/.test(await b.lastToast()), `V1 file toast «${await b.lastToast()}»`);
    const B2 = await b.state();
    b.check(B2.c[cardId] && Math.abs(B2.c[cardId][0] - 7) < 1e-9 && B2.c[cardId][1] === 5 && B2.c[cardId][2] === tMin, `5.14: level 4 → S 7, D 5 (${JSON.stringify(B2.c[cardId])})`);
    b.check(B2.q[qId] && B2.q[qId][7] === 1 && Math.abs(B2.q[qId][0] - 7) < 1e-9, `5.14: question result 1, n − wrong ≥ 2 → S 7 (${JSON.stringify(B2.q[qId])})`);
    b.check(B2.imp?.v1?.cards === 1, 'S.imp.v1 recorded');
    await b.settle(300);
    await b.p.setInputFiles('#file-in', v1file);
    await b.p.waitForTimeout(600);
    b.check(/^Всё уже перенесено$/.test(await b.lastToast()), `same V1 file again: «${await b.lastToast()}»`);

    // a foreign file
    const foreign = path.join(tmp, 'notes.json');
    fs.writeFileSync(foreign, JSON.stringify({ hello: 'world' }));
    await b.p.setInputFiles('#file-in', foreign);
    await b.p.waitForTimeout(600);
    b.check((await b.lastToast()) === 'Это не файл прогресса DGT Адаптив или классической версии', `foreign file: «${await b.lastToast()}»`);
    const garbage = path.join(tmp, 'broken.dgt');
    fs.writeFileSync(garbage, Buffer.from([0x1f, 0x8b, 1, 2, 3, 4, 5]));
    await b.p.setInputFiles('#file-in', garbage);
    await b.p.waitForTimeout(600);
    b.check((await b.lastToast()) === 'Это не файл прогресса DGT Адаптив или классической версии', `broken file: «${await b.lastToast()}»`);
    await b.shot('transfer-after-files');

    // the classic version refuses a v2 file and keeps its progress untouched (Р27)
    await b.p.goto(`${env.base}v1-classic/#today`, { waitUntil: 'load' });
    await b.p.waitForSelector('#view', { timeout: 15000 });
    await b.p.evaluate(async () => { const st = await import('./js/store.js'); st.setSetting('onboarded', true); st.save(true); });
    const v1Before = await b.p.evaluate(() => localStorage.getItem('dgt.progress.v2'));
    await b.p.goto(`${env.base}v1-classic/#transfer`, { waitUntil: 'load' });
    await b.p.waitForSelector('#file-in', { state: 'attached', timeout: 15000 });
    await b.p.setInputFiles('#file-in', fileA);
    await b.p.waitForTimeout(800);
    const v1toast = norm((await b.p.evaluate(() => window.__toasts || [])).at(-1));
    b.check(/Это не файл прогресса DGT Trainer/.test(v1toast), `V1 on a V2 file: «${v1toast}»`);
    b.check((await b.p.evaluate(() => localStorage.getItem('dgt.progress.v2'))) === v1Before, 'V1 progress unchanged by the V2 file');
  } finally {
    t.fails.push(...b.fails.map((f) => `[B] ${f}`)); t.errs.push(...b.errs.map((e) => `[B] ${e}`)); t.nChecks += b.nChecks;
    await b.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const v1Snapshot = (p) => p.evaluate(async () => {
  const caches_ = {};
  for (const k of await caches.keys()) if (!k.startsWith('adaptive-') && !k.startsWith('intensive-')) caches_[k] = (await (await caches.open(k)).keys()).map((r) => r.url).sort();
  return { prog: localStorage.getItem('dgt.progress.v2'), run: localStorage.getItem('dgt.activeRun'), keys: Object.keys(localStorage).sort(), caches: caches_ };
});
sc('isolation with V1 on one origin, explicit import, V1 still works (14.4)', async (t, env) => {
  const p = t.p;
  const v1 = await v1Progress(t, env.base);
  const s1 = await v1Snapshot(p);
  const prog1 = JSON.parse(s1.prog || 'null');
  t.must(prog1 && Object.keys(prog1.c || {}).length >= 5, `V1 made progress: ${Object.keys(prog1?.c || {}).length} cards after ${v1.answered} answers`);
  t.check(!!s1.run, 'V1 has an exam in progress (dgt.activeRun)');
  t.check(Object.keys(s1.caches).some((k) => k.startsWith('shell-')), `V1 shell cache installed: ${Object.keys(s1.caches)}`);
  const v1Cards = Object.values(prog1.c).filter((a) => a[0] >= 1).length, v1Qs = Object.keys(prog1.q || {}).length, v1Runs = (prog1.runs || []).length;

  // V2 first launch: the import offer, «Начать с нуля»
  await t.open();
  let v = await t.text();
  const offer = /Найден прогресс классической версии: (\d+) карточ\S+, (\d+) вопрос\S*, (\d+) тест\S*/.exec(v);
  t.check(offer && +offer[1] === v1Cards && +offer[2] === v1Qs && +offer[3] === v1Runs, `import offer «${offer?.[0]}» vs ${v1Cards} / ${v1Qs} / ${v1Runs}`);
  await t.shot('w1-import-offer');
  await t.click('[data-bact="fresh"]');
  t.check(!/Найден прогресс классической версии/.test(await t.text()) && Object.keys((await t.state()).c).length === 0, '«Начать с нуля» imports nothing');
  await t.onboard({ min: 30 });
  t.check((await t.todayNums()).bannerKind !== 'import', 'no import banner after «Начать с нуля»');
  await t.after(() => t.click('#t-norm [data-start]'));
  await t.answerMany(15, { wrongAt: (k) => k % 4 === 1, think: 9000 });
  await t.quitRun();
  await t.go('exam/mock/exam', { check: false });
  await t.answerMany(30, { wrongAt: (k) => k % 6 === 2, think: 9000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(500);
  await t.waitAsync(async () => (await caches.keys()).some((k) => k.startsWith('adaptive-shell-')), null, { timeout: 30000, polling: 500 }).catch(() => {});
  await t.p.waitForTimeout(1500);
  let s2 = await v1Snapshot(p);
  t.check(s2.prog === s1.prog, 'dgt.progress.v2 byte-identical after V2');
  t.check(s2.run === s1.run, 'dgt.activeRun byte-identical after V2');
  t.check(JSON.stringify(s2.caches) === JSON.stringify(s1.caches), `V1 caches untouched: ${JSON.stringify(Object.fromEntries(Object.entries(s2.caches).map(([k, x]) => [k, x.length])))} vs ${JSON.stringify(Object.fromEntries(Object.entries(s1.caches).map(([k, x]) => [k, x.length])))}`);
  const newKeys = s2.keys.filter((k) => !s1.keys.includes(k));
  t.check(newKeys.length > 0 && newKeys.every((k) => k.startsWith('dgt2.')), `V2 created only dgt2.* keys: ${newKeys}`);
  const allCaches = await p.evaluate(async () => (await caches.keys()).sort());
  const v2Caches = allCaches.filter((k) => !(k in s1.caches));
  const ver = /const VERSION = '([0-9a-f]{10})'/.exec(fs.readFileSync(path.join(APP_DIR, 'sw.js'), 'utf8'))?.[1];
  t.check(v2Caches.includes(`adaptive-shell-${ver}`) && v2Caches.every((k) => k.startsWith('adaptive-')), `V2 caches: ${v2Caches} (VERSION ${ver})`);
  const regs = await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname).sort());
  t.check(regs.includes('/v1-classic/') && regs.includes('/v2-adaptive/') && regs.every((r) => /^\/v\d-[a-z]+\/$/.test(r)), `SW scopes: ${regs}`);

  // V3 on the same origin (when it boots): must not touch V1 either; its own errors are not V2's (notes only)
  if (fs.existsSync(path.join(VERSIONS, 'v3-intensive/index.html'))) {
    const e0 = t.errs.length;
    await p.goto(`${env.base}v3-intensive/?test=1`, { waitUntil: 'load' }).catch(() => {});
    await p.waitForTimeout(3000);
    const v3errs = t.errs.splice(e0);
    if (v3errs.length) t.note(`V3 page reported ${v3errs.length} error(s) (not V2's): ${v3errs[0].slice(0, 120)}`);
    s2 = await v1Snapshot(p);
    t.check(s2.prog === s1.prog && s2.run === s1.run, 'V1 keys byte-identical after V3');
    t.check(JSON.stringify(s2.caches) === JSON.stringify(s1.caches), 'V1 caches untouched after V3');
    await t.open();
  }

  // explicit import: Settings → «Перенести прогресс из классической версии»
  await t.go('settings');
  v = await t.text();
  t.check(new RegExp(`Перенести прогресс из классической версии Найдено: ${v1Cards} карточ\\S+, ${v1Qs} вопрос\\S*, ${v1Runs} тест`).test(v), `settings import row: ${/Перенести прогресс.{0,80}/.exec(v)?.[0]}`);
  const before = await t.state();
  await t.click('[data-import-v1]', { wait: 400 });
  const toast1 = await t.lastToast();
  const after = await t.state();
  const m = /Перенесено: (\d+) карточ\S+, (\d+) вопрос/.exec(toast1);
  t.check(m && +m[1] > 0 && +m[1] <= v1Cards, `import toast «${toast1}»`);
  const LV = [0, 0.3, 1, 3, 7, 16, 35];
  const untouched = Object.entries(prog1.c).filter(([id, a]) => a[0] >= 1 && !before.c[id]);
  t.check(untouched.length > 0 && untouched.every(([id, a]) => after.c[id] && Math.abs(after.c[id][0] - LV[a[0]]) < 1e-6 && after.c[id][1] === 5 && after.c[id][2] === a[2] && after.c[id][3] === a[1]), `5.14: V1 levels → S (${untouched.length} cards): ${untouched.slice(0, 3).map(([id, a]) => `${a[0]}→${after.c[id]?.[0]}`)}`);
  t.check(Object.entries(prog1.q || {}).every(([id]) => after.q[id]) && after.imp?.v1, 'questions imported, S.imp.v1 recorded');
  t.check((await t.p.evaluate(() => localStorage.getItem('dgt.progress.v2'))) === s1.prog, 'dgt.progress.v2 still byte-identical after the import');
  await t.settle(400);
  await t.click('[data-import-v1]', { wait: 400 });
  t.check(/Всё уже перенесено/.test(await t.lastToast()), `second import: «${await t.lastToast()}»`);
  t.check(JSON.stringify((await t.state()).c) === JSON.stringify(after.c), 'second import changes nothing');
  t.check(/Перенесено \d+ \S+: \d+ карточ/.test(await t.text()), `settings after import: ${/Перенес.{0,60}/.exec(await t.text())?.[0]}`);
  await t.go('today');
  await t.checkToday('today after import');
  await t.shot('today-after-import');

  // back to V1: it opens with its progress, online and offline
  await p.goto(`${env.base}v1-classic/#today`, { waitUntil: 'load' });
  await p.waitForSelector('#view', { timeout: 15000 }); await p.waitForTimeout(600);
  t.check(/Сегодня|Занятие|Готовность/i.test(await t.text()), `V1 today: ${(await t.text()).slice(0, 80)}`);
  t.check(Object.keys(JSON.parse(await p.evaluate(() => localStorage.getItem('dgt.progress.v2'))).c).length === Object.keys(prog1.c).length, 'V1 progress intact');
  await t.ctx.setOffline(true);
  t.allowHttp.push(/\/img\//, /\/audio\//);
  await p.reload({ waitUntil: 'load' }).catch(() => {});
  await p.waitForSelector('#view', { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(800);
  t.check(/Сегодня|Занятие|Готовность/i.test(await t.text()), 'V1 works offline after V2 was used');
  await t.ctx.setOffline(false);
  t.errs = t.errs.filter((e) => !/status of 504|ERR_INTERNET_DISCONNECTED/.test(e));
}, { timeout: 900 });

// ----------------------------------------------------------- SW update --
// 14.4 p. 4: a new V2 VERSION activates → the old adaptive-shell-* is deleted, V1 caches stay. Served from a private
// copy of versions/ (symlinks to the real files, a real copy of v2-adaptive/sw.js only) on its own port; versions/ is
// never written.
sc('service worker update: old adaptive-shell removed, V1 caches stay, app works', async (t, env) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dgt2-e2e-'));
  const v2dir = path.join(root, 'v2-adaptive');
  fs.symlinkSync(path.join(VERSIONS, 'v1-classic'), path.join(root, 'v1-classic'));
  fs.mkdirSync(v2dir);
  for (const e of fs.readdirSync(APP_DIR)) if (e !== 'sw.js') fs.symlinkSync(path.join(APP_DIR, e), path.join(v2dir, e));
  const sw0 = fs.readFileSync(path.join(APP_DIR, 'sw.js'), 'utf8');
  fs.writeFileSync(path.join(v2dir, 'sw.js'), sw0);
  const srv = await startServer(root);
  const t2 = await T.create({ ...env, base: srv.base }, { name: 'sw-update' });
  try {
    const p = t2.p;
    await p.goto(`${srv.base}v1-classic/`, { waitUntil: 'load' });
    await t2.waitAsync(async () => (await caches.keys()).some((k) => k.startsWith('shell-')), null, { timeout: 30000, polling: 500 });
    await p.waitForTimeout(1000);
    await t2.onboard({ min: 30 });
    const old = /const VERSION = '([0-9a-f]{10})'/.exec(sw0)[1];
    await t2.waitAsync(async (k) => { if (!(await caches.keys()).includes(k)) return false; return (await (await caches.open(k)).keys()).length >= 70; }, `adaptive-shell-${old}`, { timeout: 30000, polling: 500 });
    const s1 = await v1Snapshot(p);
    const prog = await p.evaluate(() => localStorage.getItem('dgt2.progress'));
    const NEW = old === '0e2e000001' ? '0e2e000002' : '0e2e000001';
    fs.writeFileSync(path.join(v2dir, 'sw.js'), sw0.replace(`const VERSION = '${old}'`, `const VERSION = '${NEW}'`));
    await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
    await t2.waitAsync(async ([n, o]) => { const k = await caches.keys(); return k.includes(n) && !k.includes(o); }, [`adaptive-shell-${NEW}`, `adaptive-shell-${old}`], { timeout: 30000, polling: 500 }).catch((e) => t2.note(`wait: ${e.message.split('\n')[0]}`));
    const keys = await p.evaluate(async () => (await caches.keys()).sort());
    const sizes = await p.evaluate(async (ks) => Promise.all(ks.map(async (k) => `${k}:${(await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname.split('/').pop()).slice(0, 4).join(',')}…${(await (await caches.open(k)).keys()).length}`)), keys);
    t2.check(keys.includes(`adaptive-shell-${NEW}`) && !keys.includes(`adaptive-shell-${old}`), `after the update: ${sizes.join(' | ')}`);
    const s2 = await v1Snapshot(p);
    t2.check(JSON.stringify(s2.caches) === JSON.stringify(s1.caches), 'V1 caches survive the V2 activation');
    await t2.reload();
    t2.check(await p.evaluate(() => !!navigator.serviceWorker.controller) && await t2.has('#t-norm'), 'V2 opens under the new worker');
    t2.check(await p.evaluate(() => localStorage.getItem('dgt2.progress')) === prog || (await t2.state()).set.onboarded, 'progress kept across the update');
    await t2.ctx.setOffline(true);
    t2.allowHttp.push(/\/img\//, /\/audio\//);
    await t2.reload();
    t2.check(await t2.has('#t-norm'), 'offline from the new shell');
    await t2.ctx.setOffline(false);
    t2.errs = t2.errs.filter((e) => !/status of 504/.test(e));
  } finally {
    t.fails.push(...t2.fails); t.errs.push(...t2.errs); t.notes.push(...t2.notes); t.nChecks += t2.nChecks;
    await t2.close();
    await srv.kill();
    for (const e of fs.readdirSync(v2dir)) fs.unlinkSync(path.join(v2dir, e));     // symlinks only: targets untouched
    fs.rmdirSync(v2dir); fs.unlinkSync(path.join(root, 'v1-classic')); fs.rmdirSync(root);
  }
});

// ------------------------------------------------------------- view matrix --
// 14.3: sizes 320…1366 × EN / EN+RU / RU over the main screens and states: no horizontal scroll, no NaN & co, font
// sizes only from the scale 44/28/22/20/18/16/14/12 (except the book text .read and SVG), touch targets ≥ 44 px,
// charts inside their containers. Screenshots of every screen at 390 and 1366 (EN+RU) and 320 (RU).
function typeCheck() {
  const allowed = new Set([12, 14, 16, 18, 20, 22, 28, 44]);
  const fonts = new Map(), small = [], charts = [];
  for (const el of document.querySelectorAll('#app *')) {
    if (el.closest('svg, .read, .modal .read')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (own && !el.classList.contains('logo')) { const f = Math.round(parseFloat(cs.fontSize) * 10) / 10; if (!allowed.has(f)) fonts.set(`${f}px ${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`, (el.innerText || '').trim().slice(0, 24)); }
  }
  for (const el of document.querySelectorAll('#app button, #app a.btn, #app a.item, #app .ibtn, #app [role="tab"], #app .opts-inline > *, #app .seg-ctl > *')) {
    // exempt: inline text links (.link), calendar cells (56 px), the book's audio player (v1, unchanged by the spec)
    if (el.closest('.read, .player') || el.classList.contains('link') || el.closest('.days')) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    // an invisible hit area (::after, position absolute, negative insets) counts, as v1 does for .lang buttons
    const af = getComputedStyle(el, '::after');
    const ext = af.content !== 'none' && af.position === 'absolute' ? (k) => Math.max(0, -parseFloat(af[k]) || 0) : () => 0;
    let h = b.height + ext('top') + ext('bottom');
    const w = b.width + ext('left') + ext('right');
    if (el.parentElement.classList.contains('seg-ctl') && b.height >= 36) h = 44;   // v1 segmented control: 36 px buttons on a 44 px track
    if (h < 43.5 || w < 43.5) small.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}[${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 16)}] ${Math.round(b.width)}×${Math.round(b.height)}`);
  }
  for (const svg of document.querySelectorAll('#app .pchart svg, #app .hchart svg, #app .nring svg, #app .calib, #app .days')) {
    const b = svg.getBoundingClientRect(), pb = svg.parentElement.getBoundingClientRect();
    if (b.width && (b.right > pb.right + 1 || b.left < pb.left - 1)) charts.push(`${svg.tagName.toLowerCase()} in ${svg.parentElement.className}`);
  }
  // key blocks must not overlap: the norm title vs the «50» sticker, the labels of the route road
  const overlaps = [];
  const textRects = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].filter((x) => x.width && x.height); };
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const stk = document.querySelector('#t-norm .sticker');
  if (stk) {
    const sb = stk.getBoundingClientRect(), core = { left: sb.left + 16, right: sb.right - 16, top: sb.top + 16, bottom: sb.bottom - 16 };
    for (const e of document.querySelectorAll('#t-norm .t-ttl > *')) if (textRects(e).some((x) => hit(x, core))) overlaps.push(`norm title «${e.innerText.trim().slice(0, 20)}» under the sticker`);
  }
  const lbls = [...document.querySelectorAll('.route .lbl')].map((e) => ({ e, rs: textRects(e) }));
  for (let i = 0; i < lbls.length; i++) for (let j = i + 1; j < lbls.length; j++) {
    if (lbls[i].rs.some((a) => lbls[j].rs.some((b) => hit(a, b)))) overlaps.push(`route labels «${lbls[i].e.innerText.trim().slice(0, 16)}» / «${lbls[j].e.innerText.trim().slice(0, 16)}»`);
  }
  return { fonts: [...fonts].slice(0, 6).map(([k, v]) => `${k} «${v}»`), small: small.slice(0, 6), charts, overlaps };
}
sc('view matrix 320…1366 × EN / EN+RU / RU', async (t) => {
  await t.onboard({ min: 45 });
  await t.after(() => t.click('#t-norm [data-start]'));
  await t.answerMany(10, { wrongAt: (k) => k % 4 === 1, think: 9000 });
  await t.quitRun();
  await t.go('exam/mock/exam', { check: false });
  await t.answerMany(30, { wrongAt: (k) => k % 5 === 1, think: 9000 });
  await t.p.waitForFunction(() => location.hash.startsWith('#result/'), null, { timeout: 10000 }).catch(() => {});
  await t.settle(300);
  const rid = (await t.hash()).split('/')[1];
  const routes = ['today', 'plan', 'tests', 'trainer', 'trainer/topics', 'stage/7/2', `result/${rid}`, `review/${rid}/0`, 'book', 'read/theory/speed', 'profile', 'stats', 'settings', 'transfer', 'about', 'welcome/4', 'run'];
  const issues = { fonts: new Set(), small: new Set(), charts: new Set(), overlaps: new Set() };
  for (const [w, h] of [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024], [1366, 900]]) {
    await t.p.setViewportSize({ width: w, height: h });
    t.W = w;
    for (const lang of ['en', 'enru', 'ru']) {
      await t.ev(async (l) => (await import('./js/lang.js')).setLang(l), lang);
      for (const r of routes) {
        if (r === 'run') { await t.go('today', { check: false }); await t.after(() => t.click('#t-norm [data-start], #t-norm [data-resume], #t-norm [data-extra]')); await t.screen(`${w} ${lang} #run`); }
        else await t.go(r, { label: `${w} ${lang} #${r}` });
        if (r === 'welcome/4') await t.p.waitForFunction(() => !/Считаю план/.test(document.querySelector('#w-result')?.innerText || ''), null, { timeout: 30000 }).catch(() => {});
        const c = await t.p.evaluate(typeCheck);
        c.overlaps.forEach((x) => issues.overlaps.add(`${w} ${r}: ${x}`));
        c.fonts.forEach((x) => issues.fonts.add(`${r}: ${x}`)); c.small.forEach((x) => issues.small.add(`${r}: ${x}`)); c.charts.forEach((x) => issues.charts.add(`${w} ${r}: ${x}`));
        if ((lang === 'enru' && (w === 390 || w === 1366)) || (lang === 'ru' && w === 320)) await t.shot(`${lang}-${r.replace(/\//g, '_').replace(rid, 'id')}`);
        if (r === 'run') await t.quitRun();
      }
    }
  }
  t.check(!issues.fonts.size, `font sizes outside the scale: ${[...issues.fonts].slice(0, 40).join('; ')}`);
  t.check(!issues.small.size, `touch targets < 44 px: ${[...new Set([...issues.small].map((x) => x.replace(/^[^:]+: /, '')))].slice(0, 60).join('; ')}`);
  t.check(!issues.overlaps.size, `overlapping blocks: ${[...issues.overlaps].slice(0, 8).join('; ')}`);
  t.check(!issues.charts.size, `charts outside their containers: ${[...issues.charts].slice(0, 6).join('; ')}`);
}, { slow: true, timeout: 1500 });
