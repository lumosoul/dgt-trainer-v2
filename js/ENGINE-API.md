# Shared engine API — `num.js`, `memory.js`, `model.js`

The three files (and `tests/unit/engine.test.mjs`) are **byte-identical** in `versions/v2-adaptive/` and
`versions/v3-intensive/`. Change them in both places at once; the test `engine files are byte-identical` fails otherwise.

- Pure ES modules: no DOM or other browser APIs, nothing at module top level except constants. They import only each
  other (`num.js ◄── memory.js ◄── model.js`). They run unchanged in Node (`node --test tests/unit/`) and the browser.
- The engine never reads or writes storage. It works on **plain objects / arrays passed in**. Packing into the
  versions' storage arrays (`dgt2.progress`, `dgt3.progress`) is the job of each version's `store.js`.
- Sources: V2 = `spec/variants/V2-adaptive.md` §4–8, V3 = `spec/variants/V3-intensive.md` §5–9 (+ 6.12, 7.10),
  decisions V2 Р46–Р49, V3 Р31–Р33.

## Units and conventions

| Quantity | Unit |
|---|---|
| Times in states (`last`, `due`, `t`, `fl`, `examT`, `lastStudyStart`, `nowM`) | **minutes** since the epoch (v1 `nowMin()`) |
| `S` (stability), intervals, `t` inside formulas | **days** (`t = minutes / 1440`) |
| `D` (difficulty) | 1…10 |
| `R`, `p`, `A`, `P`, `w`, `y` | fractions 0…1 |
| Pace samples | tenths of a second (`ms/100`, ≤ 600); pace values returned in **seconds** |
| `p1000` in journals | `round(p·1000)` |
| Ids | card ids (`'sg:P-1'`, `'spd-no-overtaking-margin'`), question ids (`'4803'`, `'r12'`), chapter ids (`'traffic-signals'`) |

## Per-version options: `PROFILES`

`PROFILES.v2` is the default of **every** function that has an option. v3 code passes `PROFILES.v3` (or `M.opts` of a
model built with it). Exception, for convenience: the functions that exist only under a v3-spec name/signature
(`next`, `dueAt`, `show`, positional `buildModel(core, cards, questions, pace)`) default to `PROFILES.v3`.
`R` and `accuracyAt` have no option. Options are merged: `{ ...PROFILES.v2, ...yourOpts }`.

| Key | v2 (default) | v3 | Spec |
|---|---|---|---|
| `r` — target retention | `0.90` | `0.95` | V2 5.8 / V3 6.7.1 |
| `sameDayFail` — G = 1 with Δt < 1 day | `'sFail'` (failure formula, any t) | `'mult'` (S·e^{w17(G−3+w18)} = ×0.501; sFail only for Δt ≥ 1) | V2 5.4/5.16 / V3 6.4.2, 15.1.1 |
| `minIvlMin` / `maxIvlDays` — interval clamp | `10` / `365` | `0` / `Infinity` | V2 5.8 / V3 6.12 `dueAt` |
| `maxS` — upper bound of S | `36500` | `Infinity` | V2 5.4 / V3 6.12 |
| `qGuess` — bank question: first correct answer at K_q < 0.35 → G = 2 | `false` | `true` | V2 5.12 / V3 Р7 |
| `lapseDue` — due of a linked card after a wrong bank answer | `'tenMin'` (now + 10 min) | `'schedule'` (6.7–6.8) | V2 5.13 / V3 6.10.2 |
| `v1StrongS` — v1 question with result 1 and n − wrong ≥ 2 | `7` | `3` | V2 5.14 / V3 Р15 |
| `tierPace` — pace used to cut tiers | `'personal'` | `'default'` (DEFAULT_PACE always) | V2 Р37, 8.3 / V3 5.6.3 |
| `deltaClamp` — fitDelta clamp | `1.5` | `2` | V2 6.4 / V3 7.4.2 |
| `deltaWeight` — meaning of journal field 5 | `'src'` (source; weight 3 when src = 3) | `'field'` (field 5 is the weight) | V2 Р8 / V3 Р14 |
| `nCalBy` — what `n_cal` counts | `'count'` (records) | `'weight'` (Σ weights) | V2 Р7 / V3 Р30 |
| `binBy` / `binMinN` — calibration chart bins | `'cal'` (by p_cal) / `10` (n < 10 faint, out of ECE) | `'raw'` (by predicted p) / `0` | V2 6.10 / V3 7.4.4 |
| `lt1` — P < 1% shows «< 1%» | `false` («0%», V2 11.8.5) | `true` | V2 6.8 / V3 7.8.1 |
| `paceBlend` | `'v2'`: n < 10 default; 10…29 `(1−k)·def + k·median`, k = (n−10)/20; ≥ 30 median | `'v3'`: `(n·median + (30−n)·def)/30`; ≥ 30 median | V2 8.2 / V3 9.1.2 |
| `reserveSeed` | `':reserve'` | `':res'` | V2 7.1 / V3 8.1.1 |
| `reserveWithin` / `reserveFill` | `'uniform'` (sorted by number, `shuffle`) / `true` (shortage → never-seen of the chapter outside DGT35) | `'weighted'` (∝ w_q) / `false` | V2 7.1 / V3 8.1.1 |
| `diagWithin` | `'uniform'` | `'weighted'` (∝ w_q) | V2 7.6 / V3 8.4.1 |
| `replacePools` — burnt reserve replacement order | `['dgt', 'day', 'any']` | `['dgt', 'any']` | V2 7.4 / V3 8.2.2 |
| `ctlKind` — `run.kind` of control exams | `'ctl'` | `'control'` | V2 10.3 / V3 11.2 |

Identical in both (constants, not options): FSRS-5 `W`, `S0 = w[G−1]·0.6`, overload `S0/(1 + newToday/1000)`,
anti-farming < 10 min, guess correction R < 0.35 only for cards with grades, final-wave threshold R(exam) < 0.92, levels,
u = 0.15, τ = 0.92, ρ = 0.85, τ_u = 0.7, b prior 0.45, δ prior N(−0.3, 0.5²) with 5 Newton steps, κ = 50 + min(550, n_cal/3),
tiers 0.50 / 0.80 / 0.95, look-ahead 12 for subtopic alternation.

---

## `num.js`

| Export | Signature → result | Notes |
|---|---|---|
| `rng` | `rng(seed:uint) → () => [0,1)` | xorshift32, v1 implementation unchanged |
| `shuffle` | `shuffle(arr, rand = Math.random) → new array` | Fisher–Yates on a copy (v1) |
| `hashStr` | `hashStr(s) → uint32` | FNV-1a (v1) |
| `clamp` | `clamp(v, a, b)` | v1 |
| `sigmoid`, `logit` | `sigmoid(x)`, `logit(p)` | numerically safe sigmoid |
| `lnGamma` | `lnGamma(x)` | Lanczos g = 7, 9 coefficients; reflection for x < 0.5 |
| `lnBeta`, `lnChoose` | `lnBeta(a, b)`, `lnChoose(n, k)` | via lnGamma |
| `betaInc` | `betaInc(x, a, b) → I_x(a,b)` | regularized incomplete beta, Lentz continued fraction (≤ 300 it., 1e-14), symmetry for x > (a+1)/(a+b+2) |
| `betaQuantile` | `betaQuantile(q, a, b) → x` | bisection (60 steps on x, then on ln x / ln(1−x) for roots beyond 2^-60) |
| `binomCdf` | `binomCdf(k, n, p) → P(X ≤ k)` | Binomial |
| `betaBinomCdf` | `betaBinomCdf(k, n, a, b) → P(X ≤ k)` | Beta-Binomial |
| `sum`, `median` | `sum(arr)`, `median(arr)` | median of a copy; empty → NaN |
| `largestRemainder` | `largestRemainder(weights, total, caps?) → Int32Array` | Hamilton; ties: larger remainder, then lower index; with `caps` the seats an item cannot take go to the next largest remainders (then round-robin), lost if nobody has room |
| `systematicCounts` | `systematicCounts(weights, n, rand) → Int32Array` | n points `start + k/n` on cumulative weights; E[count_i] = n·w_i/Σw |
| `weightedSample` | `weightedSample(items, weights, k, rand, accept?) → items[]` | without replacement, sequential roulette; `accept(item) → false` drops an item from the pool |
| `MaxHeap` | `new MaxHeap(); push(item, key); pop(); peek(); peekKey(); size` | max key first; ties: first pushed |

---

## `memory.js` — FSRS-5 with multiple-choice adaptations

### State objects

```js
card     { S, D, last, due, n, lapses, t, ph, fl, lg }
         // ph: 1 «знакомится» (S = 0), 0 learning. v3 has no ph: S = 0 means «знакомится» — both are recognised.
         // fl: minute of the first grade (v3; 0 = before the intensive / imported). lg: last grade G (v3).
question { S, D, last, due, n, wrong, t, lastOk, lr, ok }
         // lastOk (v2) / lr (v3): last answer correct 0/1. ok (v3): ever correct; without ok, «ever correct» = n > wrong.
```
Functions read only the fields they need (`S`, `D`, `last`, `ph`, `ok`/`n`/`wrong`); extra fields are ignored and
preserved by the `update*` helpers where noted.

### Constants

`W` (19 FSRS-5 weights), `F = 19/81`, `C = −0.5`, `DAY_MIN = 1440`, `S0_FACTOR = 0.6`, `OVERLOAD_PER = 1000`,
`ANTI_FARM_MIN = 10`, `GUESS_R = 0.35`, `WAVE_R = 0.92`, `S_MIN = 0.01`, `SLOW_MS = { sign: 6000, other: 10000 }`,
`LEVELS = ['Новая', 'Знакомлюсь', 'Учу', 'Знаю', 'Хорошо знаю', 'Уверенно', 'Навсегда']`,
`LEVEL_S = [0.5, 1.5, 4, 10, 30]`, `KNOW = 3`, `V1_S = [0, 0.3, 1, 3, 7, 16, 35]`,
`R_OPTIONS = [0.85, 0.88, 0.9, 0.92, 0.95]` (v2 «для опытных»), `PROFILES` (above).

### Curve and first grade

| Export | Signature → result | Notes |
|---|---|---|
| `retr`, `R` | `retr(tDays, S) → R` | `(1 + F·t/S)^C`; `S ≤ 0` → 0; `t < 0` → treated as 0. `R` is the v3 name (same function) |
| `interval` | `interval(S, r = 0.90) → days` | `(S/F)(r^{1/C} − 1)`; r = 0.9 → S. **v3: pass r = 0.95 explicitly** (or use `dueAt`) |
| `ivlRatio` | `ivlRatio(r) → I/S` | 0.85 → 1.637, 0.88 → 1.242, 0.92 → 0.774, 0.95 → 0.461 |
| `S0`, `D0` | `S0(G)`, `D0(G)` | `S0 = w[G−1]·0.6` (0.2415 / 0.7103 / 1.9038 / 9.4146), `D0 = clamp(w4 − e^{w5(G−1)} + 1, 1, 10)` |
| `overload` | `overload(newToday) → factor` | `1/(1 + newToday/1000)` (600 → 0.625) |
| `firstS` | `firstS(G, newToday = 0) → days` | `S0(G)·overload(newToday)` |

### One grade

| Export | Signature → result | Notes |
|---|---|---|
| `nextD` | `nextD(D, G) → D''` | `D' = D − w6(G−3)(10−D)/9`, mean reversion to `D0(4)` with w7, clamp [1, 10] |
| `sSuccess` | `sSuccess(S, D, R, G) → S'` | FSRS success (G ≥ 2, Δt ≥ 1); G = 2 × w15, G = 4 × w16 |
| `sFail` | `sFail(S, D, R) → S'` | `min(S, w11·D^{−w12}·((S+1)^{w13} − 1)·e^{w14(1−R)})` |
| `sameDayFactor` | `sameDayFactor(G)` | `e^{w17(G − 3 + w18)}`: 0.501 / 0.840 / 1.408 |
| `isIntro`, `hasGrades` | `isIntro(st)`, `hasGrades(st)` | «знакомится» = `ph === 1` or `!(S > 0)` |
| `review` | `review(st, G, nowM, opts?) → { S, D, last: nowM }` | `st = {S, D, last}` or null/«знакомится» → first grade `firstS(G, opts.newToday)`, `D0(G)`. Otherwise: G = 1 → `sFail` (v2) or, if Δt < 1 and `sameDayFail: 'mult'`, ×0.501 (v3); success with `nowM − last < 10` → S unchanged (anti-farming, D still updated); Δt < 1 → × sameDayFactor; else `sSuccess`. S clamped to [0.01, maxS]. opts: `{ newToday, sameDayFail, antiFarmMin, maxS }` |
| `next` | `next(st, G, tMin, opts?)` | **v3 6.12 name; defaults to PROFILES.v3** — same as `review(st, G, tMin, PROFILES.v3)` |

### Grades

| Export | Signature → result | Notes |
|---|---|---|
| `gradeOf` | `gradeOf({ correct, ms, sign \| isSign, R, introduced \| Rbefore, fresh }) → 1…3` | v2 spelling `{sign, R, introduced}` or v3 `{isSign, Rbefore}`. Wrong → 1; `fresh` (new card answered without introduction) → 2; R < 0.35 **only for cards that already have grades** (v2: `introduced` false; v3: `Rbefore` not null) → 2; slow (> 6 s sign / > 10 s other) → 2; else 3. First answer after an introduction (R = 0) fast and right → **3** |
| `gradeQuestion` | `gradeQuestion({ correct, everCorrect, K }, opts?) → 1…3` | v2: 3 / 1. v3 (`qGuess`): right, never right before and `K < 0.35` → 2 |

### Scheduling

| Export | Signature → result | Notes |
|---|---|---|
| `schedule` | `schedule({ last, S, r?, examT?, lastStudyStart? }, opts?) → due (minutes, integer)` | `last + clamp(I(S, r)·1440, minIvlMin, maxIvlDays·1440)`; final wave: `cap = lastStudyStart` (v2: 00:00 of the last study day before the exam date, Р4) or, when omitted, `examT − 1440` (v3 6.8). If `last < cap`, `due > cap` and `R((examT − last)/1440, S) < 0.92` → `due = cap`. Grades at/after `cap` are never limited. `r` defaults to `opts.r` |
| `dueAt` | `dueAt(st, tExamMin, r = 0.95, opts?)` | **v3 6.12 signature, PROFILES.v3 defaults** (= `schedule({last, S, r, examT}, PROFILES.v3)`) |

### Levels and R of states

| Export | Signature → result | Notes |
|---|---|---|
| `levelOf` | `levelOf(st) → 0…6` | 0 no state; 1 «знакомится» or S < 0.5; 2 < 1.5; 3 < 4; 4 < 10; 5 < 30; 6 ≥ 30 |
| `levelName` | `levelName(st) → LEVELS[...]` | |
| `isKnown` | `isKnown(st)` | level ≥ KNOW (S ≥ 1.5) — «выучено» |
| `isLearned` | `isLearned(st, nowM, rMin = 0.9)` | v3 6.11.1: level ≥ 3 and R(now) ≥ 0.9 |
| `cardR` | `cardR(st, nowM) → R` | 0 for no state / «знакомится» |
| `everCorrect` | `everCorrect(qst)` | `ok > 0` if `ok` present, else `n > wrong` |
| `questionDq` | `questionDq(qst, nowM) → Dq` | `R(t, S_q)` if ever correct, else 0 |

### Whole-state updates (return new objects; inputs untouched)

| Export | Signature → result | Notes |
|---|---|---|
| `introduceCard` | `introduceCard(nowM, prev?) → card` | `{S: 0, D: 0, ph: 1, last = due = t = nowM, fl: 0, lg: 0}`, keeps `n`/`lapses` of `prev` |
| `updateCard` | `updateCard(st, G, nowM, ctx?, opts?) → card` | ctx `{ newToday, examT, lastStudyStart, r }`. `review` + `schedule`; `n + 1`; `lapses + 1` when G = 1; `ph: 0`; `fl` = nowM on the first grade, kept afterwards; `lg = G` |
| `lapseCard` | `lapseCard(st, nowM, ctx?, opts?) → card` | wrong linked bank question (V2 5.13, V3 6.10.2): G = 1 with current R, `last = nowM`, `lapses + 1`, `n` unchanged, `lg = 1`; due: v2 now + 10 min, v3 schedule. Cards without grades are returned unchanged (same object). Does not touch days/pace/journal — the caller must not count it either |
| `updateQuestion` | `updateQuestion(st, correct, nowM, ctx?, opts?) → question` | ctx `{ K, examT, lastStudyStart, r }` (K only for v3 guess correction). Sets `n`, `wrong`, `lastOk` and `lr`, `ok`, `due`, and `G` (grade used) |
| `roundSD` | `roundSD(st) → copy` | S to 0.001, D to 0.01 (both stores' write precision) |

### v1 conversion

| Export | Signature → result | Notes |
|---|---|---|
| `fromV1Card` | `fromV1Card([level, due, last, n, wrong, t]) → card \| null` | S by `V1_S` (0.3 / 1 / 3 / 7 / 16 / 35), D = 5, due kept, `lapses = wrong`, `ph: 0`, `fl: 0`, `lg: 0`; level 0 → null |
| `fromV1Question` | `fromV1Question([result, due, n, wrong, t], ctx?, opts?) → question` | result 1: S = (n − wrong ≥ 2 ? `v1StrongS` : 3), D = 5, `lastOk = lr = ok = 1`, `last = t`, due = `schedule()` with ctx `{examT, lastStudyStart, r}`; result 0: S = 0.3, D = 7, `lastOk = lr = 0`, due kept, `ok = n > wrong` |

---

## `model.js` — exam model, probabilities, calibration, selections, pace

### Constants

`U = 0.15`, `TAU = 0.92`, `RHO = 0.85`, `TAU_U = 0.7`, `B0 = 0.45`, `REFORM_W = 0.05`, `REFORM = 'reform'`,
`SIGNS_CH = 'traffic-signals'`, `BOOK_ONLY = 'spain-road-signs'` (not a model chapter), `EXAM_N = 30`, `PASS_MAX_ERR = 3`,
`TIER_NAMES = ['Ядро', 'Важное', 'Детали', 'Редкое']`, `TIER_BOUNDS = [0.5, 0.8, 0.95]`,
`LEARNSET_L = [0.5, 0.65, 0.8, 0.9, 0.95, 0.98, 1]`, `DEFAULT_PACE = { nS: 10, nT: 14, rS: 5, rT: 6, q: 22 }` (s),
`SRC = { session: 0, diag: 1, mock: 2, ctl: 3, test: 4 }` (v2 journal sources), `P_CLAMP = [0.001, 0.999]`,
`DELTA_MU = −0.3`, `DELTA_SD = 0.5`, `DELTA_ITERS = 5`, `CAL_EDGES = [0, 0.5, 0.7, 0.85, 0.95, 1]`, `ALT_WINDOW = 12`.
Re-exported from memory.js: `PROFILES`, `retr`, `DAY_MIN`.

### Building the model

| Export | Signature → result | Notes |
|---|---|---|
| `buildModel` | `buildModel({ core, cards, questions }, opts?) → M` | data = parsed `data/core.json`, `cards.json`, `questions.json` (v1 `D` object works). opts = profile + `{ pace }`. ≈ 5 ms in Node |
| | `buildModel(core, cards, questions, pace?) → M` | V3 5.9 positional form → **PROFILES.v3** |
| `init` / `currentModel` | `init(D, opts?) → M`, `currentModel() → M` | V2 4.11 form; remembers the model for `accuracy(R, DQ, cal)` |
| `repace` | `repace(M, pace, { keep? }) → M` (mutates) | recomputes `COST`, `PI`, tiers (only `tierPace: 'personal'`), orders, learn sets. `keep`: predicate(id) / Set — cards that keep their tier (V2 Р37: started cards). Call once a day when `paceShifted()` |

**`M` fields** (all data-derived; no user state). Indices: cards `0…3313` (order of `cards.json`), questions `0…2200`
(order of `questions.json`), chapters `0…17` (`core.chapters` order without `spain-road-signs`).

| Field | Type | Meaning |
|---|---|---|
| `opts` | object | profile used |
| `NC`, `NQ`, `NCH` | int | 3314, 2201, 18 |
| `chapters`, `chIdx` | `string[]`, `Map(id → k)` | model chapters |
| `cardIds`, `cardIdx`, `qIds`, `qIdx` | arrays / Maps | id ↔ index |
| `cards`, `questions`, `core` | data | as passed |
| `C_CH` Int8, `SIGN` Uint8, `STAGE` Int8, `POS` Int32, `SUB` Int16, `subNames` | per card | chapter, sign flag, v1 stage, `stage·1000 + position`, subtopic (signs `g:<group>`, facts = first topic of `core.sections`) |
| `Q_CH` Int8 | per question | chapter |
| `F_Q`, `FD_Q` Uint8 | per question | frequency in 75 tests / in 35 DGT exams |
| `IN_TESTS`, `DGT35`, `DAY40` Uint8 | masks | in any test / DGT exam / day test |
| `SLOTS` Float64(NCH), `slotsTotal` | | slots per chapter (2 250) |
| `W_CH` Float64(NCH), `W_Q` Float64(NQ), `Y` Float64(NC) | | `w_ch`, `w_q`, `y_c` (each sums to 1) |
| `Q_OFF` Int32(NQ+1), `Q_CARDS` Int16 | CSR | question → cards (2 677 links) |
| `C_OFF` Int32(NC+1), `C_QS` Int16 | CSR | card → questions |
| `N_CH`, `CH_CARDS[k]` Int16, `CH_QS[k]` int[], `CH_Y` | per chapter | card count, cards, questions, Σy |
| `reformK` | int | index of `reform` |
| `pace`, `COST`, `PI`, `PI_T` | | normalised pace, `cost_c` (s), `π_c = y/cost`, π used for tiers |
| `ORDER_PI` Int16, `YB` Float64, `RANK` Int16 | | order «по отдаче», Σy before position j, position of a card |
| `TIER` Int8 | per card | 0 Ядро … 3 Редкое |
| `ORDER_SPIRAL` Int16, `SPIRAL_POS` Int16 | | spiral learning order and position |
| `LEARNSET` | Map | cache of learn-set masks |
| `w`, `wq`, `f`, `fd`, `y`, `pi`, `tier`, `N`, `cardsOf` | plain objects by id | V3 7.10-style views (`w['spain-road-signs'] = 0`) |
| `order` | `string[]` | spiral order as ids (V3 `model.order`) |
| `tiers` | `[{t, name, n, cum, mass, signs, linked, costSec, newSec}]` | per-tier stats at default pace (486/624/892/1312) |
| `chOf(c)` | fn | chapter id of a card object or id |

### Order and sets

| Export | Signature → result | Notes |
|---|---|---|
| `alternate` | `alternate(list, SUB, win = 12) → list` | subtopic round robin in a sliding look-ahead of 12 (V2 4.9 / V3 5.8.1); deterministic |
| `spiralOrder` | `spiralOrder(M) → Int16Array` | tier → stage 1…20 → π desc (tie position) with `alternate` |
| `learnSet` | `learnSet(M, L) → Uint8Array mask` | prefix of `ORDER_PI` while Σy before the card < L (the card reaching L is included). 0.5 → 486, 0.65 → 749, 0.8 → 1110, 0.9 → 1512, 0.95 → 2002, 0.98 → 2678, 1 → 3314 |
| `learnSetCount` | `learnSetCount(M, L) → int` | |
| `newCards` | `newCards(M, { L = 1, started, limit }) → ids` | spiral order ∩ learnSet(L), skipping `started(id)` (predicate / Set / object) |
| `tierStats` | `tierStats(M)` | same as `M.tiers` |
| `closedByTier` | `closedByTier(M) → [{n, w}] × 4` | questions whose cards are all in tiers ≤ t: 937 / 1671 / 2201 (w 0.520 / 0.856 / 1) |
| `qCards`, `cardQs` | `qCards(M, qi)`, `cardQs(M, ci)` → typed subarray of indices | |
| `qCardIds`, `cardQIds` | `qCardIds(M, qid)`, `cardQIds(M, cid)` → ids | |
| `costOf` | `costOf(isSign, pace?) → s` | `c_new + 4·c_rev` (30 / 38 by default) |
| `normPace` | `normPace(p) → {nS, nT, rS, rT, q}` | accepts v2 keys or v3 keys `{ns, nf, rs, rf, q}` |
| `paceRatio`, `paceShifted` | `paceRatio(p)`, `paceShifted(old, new, tol = 0.1)` | V2 Р37 trigger |
| `qidCmp`, `toPred`, `toGetter` | helpers | natural id order; predicate / getter from function, Set, Map, array or object |

### Probabilities

| Export | Signature → result | Notes |
|---|---|---|
| `stateArrays` | `stateArrays(M, { c, q }, T) → { R: Float64(NC), DQ: Float64(NQ) }` | `c`, `q`: getter(id) / Map / object of state objects; T in minutes |
| `Kq` | `Kq(M, qi, R) → K` | Π R of the question's cards |
| `pqRaw`, `pq` | `pqRaw(K, Dq, b)`, `pq(M, qi, R, DQ, b)` | `b + (1−b)(1 − (1 − τK)(1 − ρDq))`, before δ |
| `predictQ` | `predictQ(M, qid, snap, T, b) → { p, K, Dq }` | the raw p to put in the journal before an answer; K, Dq for `bEligible` and v3 guess correction |
| `calP` | `calP(p, delta) → p_cal` | `σ(logit(clamp(p, 0.001, 0.999)) + δ)` |
| `accuracy` | `accuracy(M, R, DQ, { b, delta }) → { A, byCh, Ach, errCh, errors }` | A_cal(T) (V2 6.2): `byCh[k]` chapter's share of A, `Ach[k] = byCh/w_ch`, `errCh[k] = 30·w_ch·(1 − Ach)`, `errors = 30(1 − A) = Σ errCh`. V2 form `accuracy(R, DQ, cal)` uses `init()`'s model. Checkpoints: nothing → 0.45, all R = Dq = 1 → 0.9696, R = 1, Dq = 0 → 0.9379 |
| `accuracyAt` | `accuracyAt(T, st, M, cal) → A_cal` | V3 7.10 signature (`st = {c, q}` snapshot) |

### Calibration

| Export | Signature → result | Notes |
|---|---|---|
| `bEligible` | `bEligible(K, Dq)` | first answer with K < 0.1 and Dq = 0 counts for b |
| `fitB` | `fitB(bN, bOk) → b` | `clamp((20·0.45 + bOk)/(20 + bN), 0.3, 0.7)` |
| `journalEntry` | `journalEntry(p, ok, first, tMin, fifth) → [p1000, ok, first, tMin, fifth]` | fifth = v2 source (`SRC`) / v3 weight (1 or 3) |
| `recordWeight` | `recordWeight(rec, opts?)` | v2: 3 if `rec[4] === 3` else 1; v3: `rec[4]`; or `opts.weight(rec)` |
| `nCalIncrement` | `nCalIncrement(rec, opts?)` | what to add to the `n_cal` counter: v2 1, v3 the weight |
| `fitDelta` | `fitDelta(journal, opts?) → δ` | MAP, prior N(mu = −0.3, sd = 0.5), 5 Newton steps, weights per `deltaWeight`, clamp ±`deltaClamp` (v2 1.5, v3 2). Options also `{ mu, sd, iters, weight }`. Empty → −0.3; 10 × p = 0.8 with 7 right → −0.380 |
| `calibrationBins` | `calibrationBins(journal, delta, opts?) → { bins, ece, ecePP, count, n }` | bins `[0,.5) [.5,.7) [.7,.85) [.85,.95) [.95,1]` with weighted `n`, `exp` (mean p_cal), `got`, `faint`; `ece` = Σ n·\|exp − got\| / Σ n over non-faint bins; `ecePP` rounded п.п.; `count` = records |

### Pass probability and display

| Export | Signature → result | Notes |
|---|---|---|
| `kappaOf` | `kappaOf(nCal) → κ` | `50 + min(550, nCal/3)` |
| `passProbK` | `passProbK(A, κ) → { p, P, lo, hi, errors, kappa }` | ē = clamp(1 − A, 1e-4, 1 − 1e-4); p = P(X ≤ 3), X ~ BetaBinomial(30, ēκ, (1−ē)κ); `lo`/`hi` = Binomial(30) at the 90th / 10th percentile of Beta(ēκ, (1−ē)κ); `errors = 30ē`. κ = Infinity → plain Binomial. `P` = `p` (v3 name) |
| `passProb` | `passProb(A, nCal) → same` | `passProbK(A, kappaOf(nCal))`. A = 0.95 / 0.90 / 0.85 / 0.80 → binomial 0.939 / 0.647 / 0.322 / 0.123; κ = 50: 0.899 / 0.646 / 0.378 / 0.186; κ = 600: 0.935 / 0.647 / 0.328 / 0.129 |
| `pct` | `pct(P) → int` | `min(99, floor(100P))` (+1e-9 against float noise) |
| `pctRange` | `pctRange({p, lo, hi}) → {p, lo, hi}` ints | each floored, then `lo ≤ p ≤ hi` forced by aligning to p (V2 6.8.1) |
| `pctText` | `pctText(P, opts?) → '63%'` | `lt1` (v3) → `'<\u00a01%'` below 1% (non-breaking space) |
| `rangeText` | `rangeText({p, lo, hi}) → '12–33%'` | en dash, % once |
| `show` | `show(P)` | V3 7.10 name = `pctText(P, PROFILES.v3)` |
| `fmtErrors` | `fmtErrors(e) → '2,4'` | one decimal, decimal comma |
| `readyStatus` | `readyStatus(pNow, runs, opts?) → { ready, pOk, mocksOk, ctlOk, pNow, mockErrors, mocksPassed, ctlPassed }` | «Готов к экзамену»: `pNow ≥ 0.90` (exact), the last 3 `kind: 'mock'` runs in exam mode (by `at`) all ≤ 3 errors, ≥ 1 passed control (`kind === opts.ctlKind`). runs: v1 records `{kind, mode, done, score, total, at}` |

### Reserve, control, diagnostic, mock

`seen` / `reserve` / `exclude` arguments accept a predicate(id), Set, Map, array or object keyed by question id.
«Never seen» is decided by the caller (v2: no state, not in `runs[].qs`, not in the diagnostic, `seen` bitmap; v3: no
state in `S.q`, not in any run).

| Export | Signature → result | Notes |
|---|---|---|
| `reserveQuotas` | `reserveQuotas(M, total = 90) → {chapterId: seats}` | largest remainder of `total·w_ch/Σ_{≠reform}` (traffic-signals 14 … ADAS 2) |
| `selectReserve` | `selectReserve(M, { id, seed?, seen, total = 90 }, opts = M.opts) → ids` | seed string = `seed ?? id + reserveSeed`; DGT35 never-seen questions of each chapter (core order); v2 sorted by number + `shuffle`, shortage filled from never-seen non-DGT35 of the chapter; v3 ∝ w_q, DGT35 only. Result grouped by chapter |
| `burnReserve` | `burnReserve(M, ids, burnIds, { seen, seed, n0 = 0, exclude }, opts = M.opts) → { ids, burned, added, replaced }` | every burnt id is replaced **in place** by a never-seen question of its chapter (`replacePools`); j-th replacement uses `rng(hashStr(seed + ':top:' + (n0 + j)))` — v2: `seed = S.id`, `n0 = used.length + burned.length` before the call. No candidate → dropped (`replaced` has `[old, null]`). Also use it after import/merge to replace reserve questions that became seen |
| `refillReserve` | `refillReserve(M, ids, { seen, seed, n0, exclude, total = 90 }, opts = M.opts) → { ids, added }` | tops every chapter up to `reserveQuotas` (v2 after a control / merge) |
| `controlQuotas` | `controlQuotas(M, ids, n = 30) → {chapterId: seats}` | v2 7.3: largest remainder of `n·w_ch/Σ`, capped by what the reserve has; spare seats move to the next largest remainder |
| `selectControl` | `selectControl(M, ids, { seed, n = 30 }) → ids` | v2 7.3: seed = `S.id + ':ctl:' + S.res.ctl`; shuffled exam order. Returns fewer than 30 if the reserve is smaller (caller checks ≥ 30) |
| `dealControls` | `dealControls(M, ids, k = 3) → ids[][]` | v3 8.1.3: chapters by size desc (tie core order), question i → control `i mod k`; 30/30/30, chapter shares differ by ≤ 1 |
| `diagQuotas` | `diagQuotas(M, n = 20)` | largest remainder of `n·w_ch` with reform (traffic-signals 3, …, reform 1) |
| `selectDiagnostic` | `selectDiagnostic(M, { id, seed?, reserve, seen, n = 20 }, opts = M.opts) → ids` | seed = `seed ?? id + ':diag'`; not reserve, never seen, from the 75 tests (reform: any reform question), ≤ 1 question per card; v2 shuffle, v3 ∝ w_q; final order shuffled |
| `selectMock` | `selectMock(M, { rand, exclude, n = 30 }) → ids` | systematic sampling of chapter counts over `w_ch` (random start, E = 30·w_ch), inside a chapter ∝ (1 + f_q) without replacement; `exclude` = reserve (+ v3: solved in the last 12 h); shortfalls drawn ∝ w_q from the rest; shuffled |

### Pace

| Export | Signature → result | Notes |
|---|---|---|
| `paceValue` | `paceValue(samples, def, opts?) → s` | samples: numbers or `[value, minute]` pairs in tenths of a second (`opts.scale = 0.1`); blending per `paceBlend` |
| `paceOf` | `paceOf(windows, opts?) → { nS, nT, rS, rT, q, ns, nf, rs, rf, counts }` | windows with v2 keys `{nS, nT, rS, rT, q}` or v3 keys `{ns, nf, rs, rf, q}`; output carries both key sets (seconds) |
| `paceSample` | `paceSample(ms) → tenths` | `round(min(ms, 60 000)/100)` |

---

## Typical calls

```js
import { PROFILES } from './memory.js';
import * as mem from './memory.js';
import * as model from './model.js';

// v2
const M = model.buildModel(D);                                // or model.init(D)
const st2 = mem.updateCard(prev, mem.gradeOf({ correct, ms, sign, R: mem.cardR(prev, now), fresh: !prev,
  introduced: mem.isIntro(prev) }), now, { newToday, examT, lastStudyStart, r: S.set.r });
const { R, DQ } = model.stateArrays(M, { c: getCardObj, q: getQObj }, now);
const { A, errCh } = model.accuracy(M, R, DQ, { b, delta });
const pp = model.passProb(A, cal.n);                          // { p, lo, hi, errors }
const shown = model.pctRange(pp);                             // integers for the UI

// v3
const P3 = PROFILES.v3;
const M3 = model.buildModel(D, { ...P3, pace });              // or buildModel(core, cards, questions, pace)
const st3 = mem.next(prev, G, now);                           // v3 defaults
const due = mem.dueAt(st3, examT);                            // r = 0.95, cap = exam − 1 day
const d = model.fitDelta(S.cl, P3);                           // clamp ±2, field 5 = weight
const txt = model.show(model.passProb(model.accuracyAt(now, snap, M3, { b, delta: d }), S.ncal).P);
const controls = model.dealControls(M3, model.selectReserve(M3, { id: S.id }));
```

## Tests

`node --test tests/unit/` in either version folder (`engine.test.mjs`, no dependencies, real `data/*.json`).
It covers V2 §14.1.1–14.1.3 and 14.1.7 and V3 §15.1.1–15.1.3 engine checkpoints, purity (no browser globals, imports
only engine modules), byte identity of the engine files between the two versions, and timings.
