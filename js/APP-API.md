# v2 «DGT Адаптив» — application API (store.js, srs.js, planner.js)

The logic layer the screens are built on. Spec: `spec/variants/V2-adaptive.md` (§ numbers below), decisions Р1–Р49.
The engine underneath (`num.js`, `memory.js`, `model.js`) is documented in `ENGINE-API.md`.

```
num.js ◄── memory.js ◄── model.js ◄── planner.js     pure: no DOM / storage / fetch; run in Node (tests/unit)
                ▲            ▲             ▲
util.js ◄── store.js (state, journals, merge, import) ◄── srs.js (glue: grading, forecasts, norm, sessions, exams)
                                                            ▲
                         screens/*.js, charts.js, ui.js, transfer.js, main.js
```

Rules for the UI:
- Time is read only through `util.now()` / `nowMin()` / `dayKey()` (test clock `?test=1&shift=N`, Р31). Never `Date.now()`.
- State is read through `store.card(id)` / `store.question(id)` (objects). `S.c` / `S.q` hold **packed v2 arrays**
  `[S, D, last, due, n, lapses|wrong, t, ph|lastOk]` — never index them as v1 arrays (`S.q[id][0]` is `S`, not «верно»).
- Every answer goes through srs (`introduce`, `gradeCard`, `answerQuestion`, `finishExam`) — they do memory, journal,
  pace, activity and norm counters. Do not call `store.logActivity` in addition (it would count time twice).
- Heavy work (`refresh`, `computeRecommendation`) is async and yields to the UI; everything else is synchronous and
  cheap (< 10 ms), except `endSession` / `marginalToday` / `previewPlan` (≈ 20–60 ms desktop, two `optimise` calls).
- Percentages for display: `model.pct(p)` / `model.pctRange({p, lo, hi})` (floor, ≤ 99, `lo ≤ p ≤ hi`, 6.8).
  Results that the user sees already carry `shown: {p, lo, hi}` (integers).

## Boot (2.5) — done in `main.js`

```js
await Promise.all([loadCore(), loadQuestions()]);   // questions are needed by the model before the first screen
srs.init(D);                                         // model.init (≤ 40 ms), binds the store, merge/reset hooks
if (TEST_MODE) window.__DGT2_TEST__ = srs.testApi(); // only with ?test=1 (Р31); UI fills current() / answer()
await route();
requestIdleCallback(() => srs.refresh({ today: true }));
```
First paint of «Сегодня» uses `srs.lastResult()` (from `dgt2.cache`, flagged `stale: true` → «обновляется…»), then
re-renders on `srs.on('update', …)`.

---

## store.js — state and persistence (§10)

### Constants
| Export | Value |
|---|---|
| `KEY`, `ACTIVE_KEY`, `CACHE_KEY` | `'dgt2.progress'`, `'dgt2.activeRun'`, `'dgt2.cache'` |
| `V1_KEY` | `'dgt.progress.v2'` — classic version, **read only** |
| `APP`, `FMT` | `'dgt-adaptive'`, `1` (file marker, Р27; no field `v`) |
| `CI`, `QI` | indices of the packed card / question arrays (`CI.S = 0 … CI.ph = 7`, `QI.lastOk = 7`) |
| `DAYI` | `days[day]` fields: `answers 0, sec 1, fresh 2, rev 3, q 4, examSec 5` |
| `DEFAULT_SETTINGS` | 10.5: `lang, exam, examGuess, examTime '09:00', minMode 'rec', min 45, off [], sess 15, ret 0.9, intro, auto, round, real, realAsked, sound, onboarded, v1Asked, diagAsked, examAsked, gist, backupAt, backupNag` |
| `LIMITS` | `{ cal: 800, pace: 300, runs: 200, hist: 400, calTrim: 400, runsTrim: 100, histTrim: 120 }` |
| `FOREIGN_FILE` | «Это не файл прогресса DGT Адаптив или классической версии» |

### `S` — the live state (10.2)
`export let S` (live binding; replaced by `resetAll()`):
`{ app, fmt, id, created, rev, set, c, q, seen, cal: {j, n, bN, bOk, delta, t}, pace: {nS, nT, rS, rT, q, t},
hist: {day: [now1000, fc1000, lo1000, hi1000, spentSec, normSec, learnSetN, t]}, plan: {today, extra, msg, phase,
tierPace, paceDay}, res: {ids, seed, at, used, burned, ctl, t} | null, diag: {at, n, ok, run} | null,
outcome: [{date, result, at}], imp: {v1: {at, cards, qs, runs}} | null, runs, conf, days, read, st }`.
`S.plan.phase` (anchored consolidation start), `tierPace`, `paceDay` are device-local helpers of srs.

### Saving (10.6)
| Export | |
|---|---|
| `save(immediate = false)` | debounced 250 ms (immediately with `true`); **every call increments `S.rev`** (cache key) |
| `flush()` | write a pending save now (also on `pagehide` / hidden tab) |
| `onSave(fn) → unsubscribe` | after every write |
| `setSetting(k, v)`, `setSettings(obj)` | set + `set.t = nowMin()` + save |
| `storage` | `{ ok, full, error }` — `!ok`: «Прогресс не сохраняется…» (private mode), `full`: «Не хватает места…» (after trimming journal 400 / runs 100 / hist 120 days, 3.1). Foreign keys are never removed |

### Cards, questions, seen
| Export | Returns |
|---|---|
| `card(id)` | `{S, D, last, due, n, lapses, t, ph}` or `null` (`ph = 1`: «знакомится», `S = 0`) |
| `question(id)` | `{S, D, last, due, n, wrong, t, lastOk}` or `null` |
| `setCard(id, obj)`, `setQuestion(id, obj)` | pack (S 0.001, D 0.01) + save — **srs only** |
| `cardState(id)`, `qState(id)` | v1-shaped read views `[level, due, last, n, lapses, t]` / `[lastOk, due, n, wrong, t]` (deprecated, for old screens) |
| `markSeen(qid | qid[])`, `isSeenBit(qid)`, `seenCount()` | bitmap of ever shown questions (Р39) |
| `everSeen(qid)` | state, seen bit or in any run — «never seen» = `!everSeen` (reserve, diagnostic) |
| `packCard`, `unpackCard`, `packQ`, `unpackQ`, `bytesToB64`, `b64ToBytes` | helpers |

### Journals and activity
| Export | |
|---|---|
| `logActivity({answer, sec, fresh, rev, q, examSec})` (or v1 `(answers, seconds)`) | `days[today]` (10.4); seconds are accumulated with their fractions |
| `dayStats(day = today) → {answers, sec, fresh, rev, q, examSec}`, `spentToday()`, `newToday()` | |
| `addCal(rec)`, `addB(ok)`, `addPace(type, tenths)`, `setHist(day, arr)`, `addOutcome(date, result)` | used by srs |
| `addRun(run)` | `runs` (≤ 200), marks its questions seen |
| `confuse(a, b)`, `setRead(key, pct, pos)` | v1 |

### Cache and the active run (not exported, not merged)
`readCache() / writeCache(obj)` (`dgt2.cache`: `{day, key, rec: {key, day, points, Pmax, rec, short}, fc: {p, lo, hi, errors, m}, byCh}`),
`loadActiveRun() / saveActiveRun(run) / clearActiveRun()` (`dgt2.activeRun`, v1 format + `p`, `pk`, `exp`, `burned`; 6 h).

### Transfer, import, reset
| Export | |
|---|---|
| `recognise(obj) → 'v2' \| 'v1' \| null` | 10.9: `app === 'dgt-adaptive' && fmt === 1` / `v === 2 && !app` |
| `acceptData(obj) → {kind, changed, cards?, qs?, runs?}` | v2 → `mergeState`, v1 → `importV1`, else throws `FOREIGN_FILE` |
| `merge(obj) → number` | v1-compatible name = `acceptData(obj).changed` |
| `mergeState(v2) → changed` | 10.7 field by field; reserve of the earlier installation (Р33, 7.5); refill; `rev++`; `hooks.afterMerge` (srs: recompute, norm re-fixed only if no session today on this device) |
| `readV1() → v1 \| null`, `v1Summary(v1) → {cards, qs, runs}` | 3.4 |
| `importV1(v1) → {cards, qs, runs}` | 10.8 (5.14 conversion, idempotent, exam date only if none / guessed, settings only before onboarding, reserve repaired) |
| `exportState()` | copy without `rev` and `set.gist` |
| `resetAll()` | 10.10: new `id`/`created`, plan settings + toggles kept, `onboarded = true`, `gist = null` (Р44) |
| `reserveFix({refill})`, `hooks`, `bindModel(M)`, `fresh()`, `normalize(s)`, `_replaceState(s)` | internals / tests |

---

## srs.js — the glue

### Events
`srs.on(event, fn) → unsubscribe`:
| Event | Payload | When |
|---|---|---|
| `'update'` | `lastResult()` object (below) | after every `refresh()` |
| `'busy'` | `true` / `false` | background computation started / finished (→ «Пересчитываю…», «обновляется…») |
| `'norm'` | `{ reason: 'day' \| 'settings' \| 'rec' \| 'extra', today }` | the daily norm was (re)fixed → toast «План пересчитан: норма на сегодня {M}» |
| `'msg'` | `S.plan.msg` | the day's re-planning message was computed |

### Refresh and results (9.12, 9.15)
| Export | |
|---|---|
| `refresh({ today, force }) → Promise<result>` | recommendation (once a day / on date, days, r, diagnostic, import change), plan forecast, fixed norm (Р29), `hist[today]` (≤ every 30 s), `dgt2.cache`; with `today: true` (call it from «Сегодня») the once-a-day re-planning message. A newer call cancels an older one. Call after every session, exam, training, import, merge, settings change |
| `lastResult()` | last result, or `{ fc: {...cache, stale: true}, rec, stale: true }` from `dgt2.cache`, or `null` |
| `idle() → Promise` | resolves when background work is done (tests) |
| `invalidate()` | drop snapshot / forecast caches (srs does it itself after its own writes) |

**result** = `{ now, fc, rec, norm, msg, status, noStudy, N, K, at }`:
- `now` — «Если бы экзамен был сегодня»: `forecastNow()` (below).
- `fc` — «Шанс сдать к {дата}»: `{ p, lo, hi, errors, A, byCh, Ach, errCh (Float64Array(18), 30·w·(1−A_ch)), L, bs, m,
  learnSetN, minutes, days[], shown, envFrom }`; `days[d] = { d, sec, fresh, rev, q, err, early, exam: 'mock'|'ctl'|null, examQ }`
  is the plan per day (calendar of «План», 11.4 p. 3). `envFrom` — minutes of the smaller plan used by the envelope (Р15).
  Without a plan (`status !== 'plan'` or no study days) `fc = { ...now, asNow: true }` (6.8.3).
- `rec` — `{ key, day, points: [{m, p, lo, hi, raw, L}] × 16 (GRID, envelope), Pmax, rec (min, multiple of 5), short (Pmax < 0.5) }`.
- `norm` — `normStatus()`; `msg` — `planMessage()`; `status` — `'none' | 'plan' | 'today' | 'past'`.

### Forecasts and the recommendation
| Export | Returns |
|---|---|
| `forecastNow()` | `{ p, lo, hi, errors, A, byCh, Ach, errCh, nCal, prelim (cal.n < 30 → «предварительная оценка»), shown }` (≤ 5 ms, cached per state and minute) |
| `planForecast({ m })` | plan (simulator result, see planner) for the current state, or `null` without a plan |
| `minutesPlanned()` | minutes a day of the plan: `'rec'` → today's recommendation, `'fixed'` → `S.set.min` |
| `recommendation()` | today's recommendation if computed (memory / cache) else `null` |
| `computeRecommendation({ signal, preview }) → Promise` | 9.6 in the background; `preview = { exam, examTime, off }` for onboarding steps 3–4 (not cached). Result `{ key, day, points, Pmax, rec, short, recPlan }` or `null` (aborted) |
| `previewPlan(preview, m)` | plan for m minutes with a candidate date (step 4: «При 45 мин в день → Шанс ≈ 82%») — `{ p, lo, hi, L, learnSetN, errCh, days, … }` |
| `routeCoverage(L, learnedNew?)` | `{ L, cards, mass («Покрыто ≈ 95%»), outCards, outMass, partial: [{t, name, in, n}] («Детали — 540 из 892»), tiers }`. Pass the plan's `learnedNew` (`plan.learnedNew`, `lastResult().fc.learnedNew`): when the minutes do not reach the end of the set, the route is the learned cards + the first `learnedNew` cards of the set's queue |
| `calib()` | `{ b, delta, nCal, prelim }` |
| `pace()`, `costs()` | personal pace (8.2, seconds + counts), simulator costs |
| `cal(preview?)` | `planner.calendar(...)` of the settings (anchored consolidation, see planner) |

### Daily norm (9.9)
`normStatus()` → `null` (no norm today) or `{ ...S.plan.today, spent, leftSec, left, examPending, queueEmpty, done, chips }`:
- `S.plan.today = { day, normSec, fresh, rev, err, q, early, exam, L, bs, m, fc, lo, hi, at, done: {fresh, rev, err, q, early, exam}, key, consolidation, practice, off }`
  — fixed at the first refresh of the day (Р29); re-fixed on a change of minutes mode / own minutes / days / session
  length / r / exam / extra, or by a new recommendation **before the first answer of the day**.
- `chips = { rev, fresh, err, q, early, exam }` — what is left («12 повторений · 30 новых · 3 ошибки · 8 вопросов · пробный экзамен»).
- `done` — «Норма выполнена» (`spent ≥ normSec`, or ≥ 50 % and the norm queue is empty).
- `examPending` — a planned mock / control not done today («Осталось: пробный экзамен», duration `planner.examMinutes(srs.costs())`).

`addExtra(min, { refix = true, set = false })` — extra minutes today (`S.plan.extra`, 9.8: «Сегодня могу больше», «Ещё 10 минут»).
`takeCatchUp(M) → toast` — «Взять {M}»: extra = M − m, norm re-fixed, «Сегодня {M} — прогноз вернётся к {P}%».

### Sessions (9.10, 9.11, 9.14)
| Export | |
|---|---|
| `sessionBudget()` | seconds: `min(S.set.sess, norm left)`, ≥ 3 min; `sess = 0` → the rest of the norm |
| `sessionQueue({ budgetSec, extra, chapter, warmup })` | `planner.buildNormQueue` → `{ items, rev, err, fresh, bank, early, sec, left }`; `items: [{t:'card', id, intro?} \| {t:'q', id}]`. `extra`: «Ещё 10 минут» / «Всё равно позаниматься»; `chapter`: «Тренировать» (Р41, 10 min); `warmup`: exam-day «Разминка 10 минут» |
| `beginSession({ kind, budgetSec, extra, chapter, warmup, title })` | builds the queue and remembers what the gain needs; returns `{ id, kind, budgetSec, items, queue, startedAt, spentBefore, baseBefore, pNowBefore, m }`; `activeSession()` returns it («Продолжить подход») |
| `sessionSpent(s)` | clean seconds since the start (progress bar «по времени подхода») |
| `endSession(s, seenCardIds) → summary` | `{ gain, gainPP (one decimal or null < 0.05), after, skip, pNowBefore, pNowAfter, errors, fc, norm, buckets: {tomorrow, week, later} }` — «+1,8 п.п.», «Сейчас: 12% → 14%», «Ожидаемых ошибок к экзамену: 3,1», block «Повторение» |
| `dropSession()` | forget the active session |
| `marginalToday(extraSec = 600)` | `{ delta, pp }` — «Ещё 10 мин: +0,4 п.п. к шансу»; `pp = null` → «Сегодня сделано всё полезное…» (9.13) |

The screen ends a session when `sessionSpent() ≥ budgetSec` after an answered item, or when the items run out; a card
answered wrongly is re-inserted 3–5 positions later as `{..., again: true}` (pass `{ again: true }` to `gradeCard`).

### Answers (5.6–5.13, 6.3–6.4, 8.1, 10.4)
| Export | |
|---|---|
| `introduce(id, ms)` | introduction shown and closed («Понятно»): «знакомится» state, counted as a new card, time `ms` into the day |
| `gradeCard(id, correct, ms, chosenId, { again }) → { G, before, after, levelBefore, levelAfter, role, fresh }` | `ms` from options shown to the tap; «Не знаю» = `correct: false`, `chosenId: null`; `role`: `'fresh' \| 'rev' \| 'early'` |
| `predictQuestion(qid) → { p, K, Dq, first, bElig }` | call when a bank question is **shown**; keep the object |
| `answerQuestion(qid, correct, { src, ms, pred, mode }) → { G, p, first, role }` | sessions, trainer, train-mode tests, diagnostic. `pred` = the object of `predictQuestion` (journal gets p before the answer); `src`: `SRC.session 0` (подход, «Ещё 10 минут», «Тренировать главу», тренажёр, контрольная этапа), `SRC.diag 1`, `SRC.test 4` (tests tab). Diagnostic: journal + b only, no states (Р9). A wrong answer demotes the linked learned cards (G = 1, due +10 min, Р25) |
| `gradeQuestion(qid, ok, opts)` | v1 name = `answerQuestion` with `src: SRC.test` |
| `level(id)`, `isKnown(id)`, `tierOf(id)`, `yieldOf(id)`, `cardR(id, t)`, `LEVELS`, `KNOW`, `TIER_NAMES` | levels 0…6 (5.11), tier 0 Ядро … 3 Редкое |

### Exams, reserve, diagnostic (§7, 6.4, 11.8)
| Export | |
|---|---|
| `mockQuestions(rand)` | 30 ids of a mock exam (Р13: systematic by w_ch, never reserve) |
| `controlAvailable() → { ok (≥ 30), n }`, `controlSuggested()` | tile «Контрольный экзамен» on «Тесты» / «Сегодня» (7.3) |
| `takeControl() → 30 ids \| null` | call on «Начать»: questions move to `used`, `ctl + 1`, the reserve is refilled to 90 |
| `realForced()` | the last 7 days: control always «Как на настоящем экзамене» (Р12) |
| `reserveIds()`, `inReserve(qid)`, `reserveCount(qids)` | «резерв: 3», «216 вопросов, 10 в резерве скрыты». Hide reserve questions everywhere except fixed tests |
| `burnForTest(qids)` | done by `startExam` for fixed tests; warning text 12.3 before the start |
| `diagQuestions()`, `diagDone()` | 20 ids of the starting diagnostic (`#exam/diag/train`), once |
| `ensureReserve()` | 7.1: call at the end of onboarding step 4 (also done by `refresh` when onboarded) |
| `startExam({ src, kind, mode, qids }) → { qs, burned, p, pk, exp }` | merge into the run record at the start: burns reserve questions of fixed tests (7.4); exam mode: `p` of every question at the start, `exp` = expected mistakes («Модель ожидала ≈ 2,6 ошибки») |
| `finishExam(run, correct(qid) → bool) → { score, total, errors, expected }` | exam mode: grades answered questions, journal for all (unanswered = wrong) with source 2 / 3 / 4, time `min(dur, 30 min)`; train mode: per-answer work was done by `answerQuestion`; saves the run (`kind` `'mock' \| 'ctl' \| 'diag' \| 'test' \| 'stage' \| 'topic' \| 'errors'`); diagnostic → `S.diag` |
| `srcOfRun(src, kind)` | journal source of a test |
| `errorIds()` | «Ошибки (N)» — questions with `lastOk = 0` |

Run record: v1 fields `id, src, kind, mode, title, qs, order, ans, score, total, dur, at, done` + `p`, `pk`, `exp`, `burned`.

### Re-planning message (9.12, 12.5)
`planMessage()` → today's open banner `S.plan.msg = { day, kind: 'catchUp' | 'cut' | 'cantInDay' | 'gain', text, c, closed, data, more, actions }` or `null`;
`actions: [{ label, act: 'close' | 'take' | 'plan', c }]`, `more: { link: 'Сегодня могу больше', text }` (mode «Своё»).
`closeMessage()` (✕ or any button), `takeCatchUp(c)`. Text builders: `msgText(msg, m)`, `fmtMin(min)` («45 мин», «2 ч 15 мин»), `dayWord(key)` («Вчера», «В пятницу», «23 декабря»).

### «Сегодня» helpers
| Export | |
|---|---|
| `todayBanner(result)` | the single banner by priority (11.3.1 p. 2): `{ kind: 'short' \| 'replan' \| 'clarify' \| 'real' \| 'diag' \| 'import', text, actions: [{label, act}] }` or `null` (texts 12.4) |
| `dayMode()` | `{ kind: 'plan' \| 'none' \| 'examToday' \| 'outcome' \| 'passed' \| 'noStudy' \| 'offDay', clarify, N, Nreal, K, consolidation }` (9.16, 11.3.3) |
| `routeNow(L)` | current tier / stage of the spiral: `{ tier, tierName, stage, cards, learned, prev, next, stages }` or `null` (all learned) |
| `tierProgress(L)` | `{ tiers: [{t, name, n, learned, pct, mass, learnedMass, inPlanN, inPlan: 'full'\|'part'\|'none'}], closed }` |
| `chapterLosses(plan)` | `[{ id, now, exam }]` by expected mistakes at the exam (desc) — «Где теряются баллы», statistics p. 3 |
| `readyStatus()` | 6.9 `{ ready, pOk, mocksOk, ctlOk, pNow, mockErrors, mocksPassed, ctlPassed }` |
| `streak()` | days in a row; planned days off do not break it (Р24) |

### Settings and special days
`setExam(date, { guess })`, `examUnknown()` (today + 30, «примерно», Р22), `setDaysOff(off) → bool` (false: «Оставьте хотя бы один день занятий»),
`setMinutes('rec' | n) → { ok, warn }` (`ok: false` outside 5…1 440; `warn` > 450 → 12.4), `recordOutcome('pass' | 'fail' | 'moved', newDate?)` (Р23),
`backupDue()` / `dismissBackup()` (10.9), `storageState()` (10.6). Other settings: `store.setSetting(k, v)` then `srs.refresh()`.

### Statistics (11.11)
`calibration()` → `{ bins: [{lo, hi, n, exp, got, faint}], ece, ecePP, count, n, b, delta, nCal, text }` («Точность прогноза: на 412 ответах расхождение 3 п.п.»);
`paceStats()` → `[{ key, label, sec, n, status: 'по умолчанию' | 'уточняется' | null }]`; history: `S.hist`; time: `S.days`.

### Import from the classic version (3.4)
`v1Found() → { found, cards, qs, runs }`, `v1Offer()` (banner condition), `importFromV1() → { cards, qs, runs, toast }`
(«Перенесено: 812 карточек, 340 вопросов» / «Всё уже перенесено»). `dgt.progress.v2` is only read.

### v1 helpers kept
`cardOptions(card, mode, seed)`, `signPool`, `interleave(due, fresh, errors, bank)` (with `S.set.intro`), `stageProgress(n, tier?)`,
`currentStage()`, `totalCards()`, `startedCount()`, `newToday()`. Deprecated shims for the not yet rewritten screens:
`plan()`, `buildSession(opts)`, `readiness()`.

### Test access (Р31, 14.2.1)
`testApi()` → `{ state(), model: { W_CH, TIER, ORDER_SPIRAL, reserve() }, forecast() → {now, fc, lo, hi, nCal}, idle(), shiftDays(n), current, answer }`;
`main.js` installs it as `window.__DGT2_TEST__` with `?test=1`. **UI:** replace `current()` / `answer(ok)` (run / exam screens).

---

## planner.js — pure planning (§9)

Pure functions over the model `M` and plain state; srs.js wraps them. Useful directly for charts and «План»:

| Export | |
|---|---|
| `calendar({ now (ms), exam, examTime, off, consolidationFrom }) → cal` | `{ today0, todayKey, t0, dow0, todayOff, N (≤ 365), Nreal, examT (days), examTmin, K, learnDays, lastStudy, lastStudyStart, study[], practice[], studyDays, status: 'none'\|'plan'\|'today'\|'past', noStudy }` |
| `calDate(cal, d)`, `calDayKey(cal, d)`, `phases(cal) → { N, K, learnDays, consolidationFrom }` | «Изучение · до 8 января · 19 дней», «Закрепление · 5 дней» |
| `examMinutes(costs)` | planned exam duration for the button («≈ 15 мин») |
| `GRID`, `LS`, `BS`, `NEW_CAP` (600, Р46), `MAX_MIN` (450), `MAX_DAYS` (365), `EXAM_MIN_CAP` | constants |
| `snapshot(M, st, cal)`, `makeBase(o)`, `withMinutes(base, m, {cap0})`, `simulate(ctx, {L, bs})` | 9.2–9.3 |
| `optimise(base, m, {cap0})`, `planAt(base, m, {points})`, `recommend(base, {signal}) / recommendSync(base)` | 9.5–9.6 (memoised, LRU 400) |
| `buildNormQueue(...)`, `interleave(...)`, `isDueForNorm(st, now, endOfDay)`, `normFromPlan`, `remainingQuotas`, `normDone` | 9.9–9.10 |
| `replanMessage(...)`, `catchUp`, `catchUpDaily`, `cutTier`, `marginal`, `deltaPP`, `sessionGain`, `studyDaysBetween` | 9.12–9.14 |

**Simulator result** (plan): `{ p, lo, hi, errors, kappa, A, byCh, Ach, errCh, days[], learnedNew, learnSetN, L, bs, m, minutes, slack }`.

Implementation notes (decisions taken where the spec is silent or self-contradictory):
- **Re-practice of bank questions** (step 7) runs every study day with the Р49 threshold `Dq(T) < 0.9` (9.3 runs it daily;
  Р49 replaced the 0.92 threshold). With it the long horizons reach the 9.6 reference values (90 days: 60 min ≈ 95 %).
- **Cohort splitting**: a review cohort that does not fit the day is split (the part that fits is reviewed, the rest is
  overdue) instead of being postponed whole — otherwise large imported cohorts would never fit a short day.
- **Anchored consolidation phase**: srs stores the first consolidation day when an exam date is first seen
  (`S.plan.phase`); `K` then counts the days from max(today, anchor) to the exam, so the phase does not creep forward
  as `N` shrinks (with the bare formula `N = 6 → K = 1`).
- **Envelope for a single budget** (`planAt`): the plan for m minutes is the better of `optimise(m)` and the best
  smaller grid point of the day's curve (with more time the smaller plan can always be followed, Р15).
- **Р46 and the 14.1.4 ranges**: with 600 new cards a day short horizons get higher chances than the 250-limit table
  (N = 7: P_max ≈ 95 %, N = 3: ≈ 64 %); the tests use N = 7 → P_max ∈ [0.70; 0.98] and «short» for N = 2.

---

## transfer.js and util.js

- `saveFile()` → `dgt-adaptive-ГГГГ-ММ-ДД.dgt` (gzip) / `.json`, share title «Прогресс DGT Адаптив».
- `openFile(file) → changes` / `openFileResult(file) → { kind: 'v2' | 'v1', changed, … }` (v2 merge or v1 import; foreign → throws `FOREIGN_FILE`).
- Gist: file `dgt-adaptive-progress.json`, description «DGT Adaptive progress»; `gistSync()` merges only v2 data.
- QR: v1 coder unchanged; payload = `packState()` (v2 export). The receiving side calls `store.merge(await unpackState(...))`.
- `util.js`: `now()`, `nowMin()`, `nowDate()`, `dayKey()` with the test clock; `TEST_MODE`, `CLOCK_SHIFT_DAYS`;
  `rng`, `shuffle`, `hashStr`, `clamp` re-exported from `num.js`; `_setClock(fn)` for unit tests.

## UI layer (done)

Screens are v2: `welcome.js` (5 steps), `today.js`, `plan.js` (+ shared plan settings `planSettingsHtml` /
`bindPlanSettings`, `newDateSheet`), `run.js` (`startNorm`, `startCards`, `pendingSession`, `resume`), `exam.js`
(mock / control / diagnostic / fixed tests, results), `tests.js`, `trainer.js` (`stageScreen(n, tier)`), `profile.js`
(stats, settings, transfer, about). `charts.js`: `pchart`, `nring`, `tiers`, `hchart`, `calib`, `days`, `phases`,
`timeBars` (width-dependent charts are slots drawn at the real width; `chartpick` event). `ui.js`: `BRAND`, `tierBadge`,
`banner`, `howSheet`, `whySkippedSheet`, `prelimTag`, `fmtShare`, `setTestHook` (run / exam screens fill
`window.__DGT2_TEST__.current/answer`). Glue changes made by the UI pass: `srs.endSession` builds the counterfactual
with today's calibration; `srs.previewPlan(preview, m, points)` takes the curve for the envelope. Notes: spec
«Приложение: заметки реализации». E2E: `tests/e2e/run.mjs`.
- After changing any file of `sw.js` CORE: `node tools/bump-sw.mjs` (the static test checks it).

## Дополнения (Р50, Р51)

- `srs.deltaJournal(j)` — журнал без записей, откалибровавших b (шестое поле `1`); по нему оценивается δ (`calib()`, слияние в `store.js`). Записи `answerQuestion` / `finishExam`, обновившие счётчики b, получают шестое поле `1`.
- `srs.PHASE_GAIN = 0.01` — на сколько свободный календарь должен обгонять якорный, чтобы закрепление перенеслось (Р51).
- `srs.phaseMoved()` → `{ day, was, pa, pf } | null` — перенос закрепления сегодня. `S.plan.phase = { exam, from, chk?, moved? }`.

