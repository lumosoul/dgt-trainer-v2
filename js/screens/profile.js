// «Профиль» (11.10): chance summary, storage / backup banners, menu (Статистика · План · Перенос · Настройки · О подготовке);
// honest «Статистика» (11.11), «Настройки» (11.12) with the plan block and import from v1, transfer (10.9), about.
import { D, loadQuestions, loadFiles } from '../data.js';
import { S, setSetting, resetAll, acceptData, FOREIGN_FILE } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, plural, nf, fmtDate, dayKey, parseDay, openModal, closeModal, toast, $, sleep } from '../util.js';
import { tx, LANGS, applyLang } from '../lang.js';
import { head, top, chapterTile, banner, BRAND, fmtShare } from '../ui.js';
import { packState, unpackState, encoder, decoder, drawFrame, scanner, saveFile, openFileResult, gistConnect, gistSync } from '../transfer.js';
import { hchart, calib, tiers, timeBars, fmtMin } from '../charts.js';
import { planSettingsHtml, bindPlanSettings } from './plan.js';
import { go } from '../main.js';

const pct = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
const errText = (e) => String((Math.round(Math.max(0, e) * 10) / 10).toFixed(1)).replace('.', ',');
const totalSeconds = () => Object.values(S.days).reduce((a, d) => a + (d[1] || 0), 0);
const examName = () => (S.set.exam ? fmtDate(parseDay(S.set.exam)) : null);
const fmtHours = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`; };

function chance() {
  const res = srs.lastResult();
  const f = res?.fc || srs.forecastNow();
  const s = f.shown || (() => { const p = pct(f.p); return { p, lo: Math.min(p, pct(f.lo)), hi: Math.max(p, pct(f.hi)) }; })();
  return { s, asNow: !res?.fc || !!res.fc.asNow };
}

function summary() {
  const n = srs.streak();
  const sessions = Object.values(S.days).filter((d) => (d[0] || 0) > 0 || (d[1] || 0) > 0).length;
  const { s, asNow } = chance();
  const ex = examName();
  return `<div class="hero" style="gap:16px"><span class="t14 b800 acc">${ex && !asNow ? `Шанс сдать к ${ex}` : 'Шанс сдать сейчас'}</span>
    <span class="row g8" style="align-items:baseline"><span class="t44 num">${s.p}<span style="font-size:28px;color:var(--acc)">%</span></span><span class="t16 muted num">${s.lo}–${s.hi}%</span></span>
    <div class="nums">
      <div class="stack"><span class="t20 num">${n}</span><span class="t12 muted">${plural(n, ['день', 'дня', 'дней'])} подряд</span></div>
      <div class="stack"><span class="t20 num">${sessions}</span><span class="t12 muted">${plural(sessions, ['день', 'дня', 'дней'])} занятий</span></div>
      <div class="stack"><span class="t20 num">${nf(Math.round(totalSeconds() / 60))}</span><span class="t12 muted">минут всего</span></div>
    </div></div>`;
}

// Toast of an opened file / received QR (12.8): classic data → «Перенесено: …» / «Всё уже перенесено», v2 → «Прогресс объединён (…)».
const transferToast = (r) => (r.kind === 'v1'
  ? (r.cards + r.qs + r.runs > 0 ? `Перенесено: ${pl(r.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(r.qs, ['вопрос', 'вопроса', 'вопросов'])}` : 'Всё уже перенесено')
  : `Прогресс объединён (${pl(r.changed, ['изменение', 'изменения', 'изменений'])})`);
const menuItem = (href, ic, title, sub) => `<a class="item" href="#${href}"><span class="tile gray">${icon(ic)}</span>
  <span class="grow stack"><span class="t16 b800">${title}</span><span class="t14 muted">${sub}</span></span><span class="chev">${icon('chev')}</span></a>`;

function profileBanner() {
  const st = srs.storageState();
  if (!st.ok) return banner({ ic: 'warn', close: false, text: 'Прогресс не сохраняется: браузер запретил хранилище. Откройте приложение в обычном окне' });
  if (st.full) return banner({ ic: 'warn', close: false, text: 'Не хватает места для сохранения прогресса. Сохраните копию в файл и освободите место в браузере', actions: [{ label: 'Сохранить копию', act: 'save' }] });
  if (srs.backupDue()) {
    const last = S.set.backupAt ? `Последняя копия прогресса — ${fmtDate(new Date(S.set.backupAt * 60000))}.` : 'Копии ещё не было.';
    return banner({ ic: 'file', close: false, text: `${last} Сохраните файл или включите автосинхронизацию, чтобы не потерять прогресс`, actions: [{ label: 'Позже', act: 'later' }, { label: 'Сохранить копию', act: 'save' }] });
  }
  return '';
}

export function screen() {
  const since = S.created ? fmtDate(new Date(S.created * 60000)) : '';
  const k = srs.calib();
  const backup = S.set.gist ? 'Автосинхронизация включена' : S.set.backupAt ? `Последняя копия ${fmtDate(new Date(S.set.backupAt * 60000))}` : 'QR-коды, файл, автосинхронизация';
  const now = srs.forecastNow();
  const render = () => `${head({ title: 'Профиль', sub: since ? `Занимаетесь с ${since}` : '' })}
    <div class="wrap page stack g24" style="padding-top:24px">
      ${summary()}
      ${profileBanner()}
      <div class="list">
        ${menuItem('stats', 'chart', 'Статистика', `Шанс сейчас ${pct(now.p)}% · ${k.nCal ? `калибровка на ${pl(k.nCal, ['ответе', 'ответах', 'ответах'])}` : 'калибровки пока нет'}`)}
        ${menuItem('plan', 'calendar', 'План', `${fmtMin(srs.minutesPlanned())} в день${examName() ? ` · экзамен ${examName()}` : ''}`)}
        ${menuItem('transfer', 'qr', 'Перенос прогресса', backup)}
        ${menuItem('settings', 'settings', 'Настройки', `Подход ${S.set.sess ? `${S.set.sess} мин` : 'до конца нормы'} · язык ${(LANGS.find(([x]) => x === S.set.lang) || ['', 'EN+RU'])[1]}`)}
        ${menuItem('about', 'info', 'О подготовке', 'Материалы, покрытие банка, версия')}
      </div></div>`;
  return {
    nav: 'profile', title: 'Профиль', html: render(),
    mount(root) {
      root.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-bact]');
        if (!b) return;
        if (b.dataset.bact === 'save') { const r = await saveFile(); if (r !== 'cancel') toast('Файл прогресса сохранён'); root.innerHTML = render(); }
        if (b.dataset.bact === 'later') { srs.dismissBackup(); root.innerHTML = render(); }
      });
    },
  };
}

// ------------------------------------------------------------------ stats --
function histRows() {
  const keys = Object.keys(S.hist).sort().slice(-60);
  return keys.map((k) => { const h = S.hist[k]; return { day: k, now: (h[0] || 0) / 1000, fc: (h[1] || 0) / 1000, lo: (h[2] || 0) / 1000, hi: (h[3] || 0) / 1000 }; });
}
async function statsHtml() {
  await loadQuestions();
  const res = srs.lastResult();
  const fc = res?.fc && !res.fc.asNow ? res.fc : null;
  const nowF = srs.forecastNow();
  const ns = nowF.shown;
  // 1. chance history
  const rows = histRows();
  const ch1 = rows.length >= 2 ? `<div class="box stack g12">${hchart(rows)}
      <div class="row g16 t12 muted"><span class="lgd"><i></i>прогноз к экзамену</span><span class="lgd"><i class="now"></i>сейчас</span></div></div>`
    : '<p class="t14 muted">График появится со второго дня занятий</p>';
  const line1 = fc ? `К экзамену ${fc.shown.p}% (${fc.shown.lo}–${fc.shown.hi}%) · сейчас ${ns.p}% (${ns.lo}–${ns.hi}%)` : `Сейчас ${ns.p}% (${ns.lo}–${ns.hi}%)`;
  // 2. ready checklist
  const rd = srs.readyStatus();
  const ck = (on, t, v) => `<div class="ckl"><span class="ck${on ? ' on' : ''}">${on ? icon('check') : ''}</span><span class="grow t16 b700">${t}</span><span class="t14 muted num" style="text-align:right">${v}</span></div>`;
  // 3. expected errors by chapter
  const losses = srs.chapterLosses(fc || undefined);
  const maxL = Math.max(0.01, ...losses.map((l) => l.exam));
  const sumE = losses.reduce((a, l) => a + l.exam, 0);
  // 4. calibration
  const cb = srs.calibration();
  const dNum = `${cb.delta < 0 ? '−' : '+'}${errText(Math.abs(cb.delta))}`;
  const dWord = !cb.nCal ? `пока ответов нет, модель начинает осторожно — поправка ${dNum}`
    : cb.delta < -0.05 ? `модель была слишком уверенной — поправка ${dNum}`
      : cb.delta > 0.05 ? `модель была слишком осторожной — поправка ${dNum}` : 'модель точна — поправки почти нет';
  // 5. mocks and controls
  const exams = S.runs.filter((r) => r.done && (r.kind === 'mock' || r.kind === 'ctl') && r.mode === 'exam').slice(-15).reverse();
  // 6. time
  const today = parseDay(dayKey());
  const tRows = [];
  for (let k = 13; k >= 0; k--) {
    const x = new Date(today); x.setDate(today.getDate() - k);
    const key = dayKey(x);
    tRows.push({ label: k === 0 ? 'сег' : k % 2 ? '' : String(x.getDate()), min: (S.days[key]?.[1] || 0) / 60, norm: (S.hist[key]?.[5] || 0) / 60 });
  }
  const studied = Object.values(S.days).filter((d) => (d[1] || 0) > 0).length;
  // 8. tiers
  const tp = srs.tierProgress(fc?.L ?? 1);
  const tierRows = tp.tiers.map((t) => ({ name: t.name, right: `${Math.floor(t.pct * 100)}%`, pct: t.pct, state: t.n && t.learned === t.n ? 'done' : '' }));
  // 9. by topic (v1)
  const topicRows = D.core.chapters.filter((c) => c.id !== 'spain-road-signs').map((c) => {
    const cards = D.cards.filter((x) => x.ch === c.id);
    const learned = cards.filter((x) => srs.isKnown(x.id)).length;
    const qs = D.questions.filter((q) => q.ch === c.id);
    const solved = qs.filter((q) => srs.question(q.id)?.lastOk === 1).length;
    return `<div class="item" style="align-items:flex-start">${chapterTile(c)}<span class="grow stack g4"><span class="t16 b800">${tx(c.t)}</span>
      <span class="t14 muted">карточки ${learned} из ${cards.length} · вопросы ${solved} из ${qs.length}</span>
      <span class="bar thin" style="margin-top:4px"><i style="width:${qs.length ? (solved / qs.length) * 100 : 0}%"></i></span></span></div>`;
  });
  const signs = D.cards.filter((x) => x.k === 'sg');
  const sLearned = signs.filter((x) => srs.isKnown(x.id)).length;
  topicRows.unshift(`<div class="item" style="align-items:flex-start"><span class="tile red">${icon('sign')}</span><span class="grow stack g4"><span class="t16 b800">Знаки, разметка, регулировщик</span>
    <span class="t14 muted">выучено ${sLearned} из ${signs.length}</span><span class="bar thin" style="margin-top:4px"><i style="width:${(sLearned / signs.length) * 100}%"></i></span></span></div>`);

  return `<section class="stack g12"><h2 class="t22">Шанс сдать</h2>${ch1}<p class="t14 b700 num">${line1}</p></section>
    <section class="stack g12"><h2 class="t22">Готов к экзамену?</h2><div class="box stack g16">
      ${ck(rd.pOk, 'Шанс сейчас ≥ 90%', `сейчас ${pct(rd.pNow)}%`)}
      ${ck(rd.mocksOk, '3 последних пробных сданы', `${rd.mocksPassed} из 3`)}
      ${ck(rd.ctlOk, 'Контрольный сдан', rd.ctlOk ? 'сдан' : 'пока нет')}</div>
      ${rd.ready ? '<p class="t14 b800 acc">Готов к экзамену ✓</p>' : ''}</section>
    <section class="stack g12"><div class="section-h"><h2 class="t22">Ожидаемые ошибки по главам</h2></div>
      <p class="t14 muted">сейчас → к экзамену${fc ? '' : ' (без плана — как сейчас)'}</p>
      <div class="list">${losses.map((l) => {
        const c = D.chapter.get(l.id);
        return `<div class="item" style="padding:12px 16px">${c ? chapterTile(c) : ''}<span class="grow stack g8"><span class="row between g8"><span class="t14 b800">${esc(c ? c.t[1] : l.id)}</span>
          <span class="t14 b800 num" style="white-space:nowrap">${errText(l.now)} → ${errText(l.exam)}</span></span>
          <span class="bar thin"><i style="width:${Math.round((l.exam / maxL) * 100)}%"></i></span></span></div>`;
      }).join('')}</div>
      <p class="t14 muted num">Сумма — ожидаемые ошибки из 30: ${errText(losses.reduce((a, l) => a + l.now, 0))} → ${errText(sumE)}</p></section>
    <section class="stack g12"><h2 class="t22">Калибровка</h2><p class="t14 b700">${esc(cb.text)}</p>
      <div class="box">${calib(cb.bins)}</div>
      <p class="t14 muted">Здравый смысл ${Math.round(cb.b * 100)}% · ${dWord}</p></section>
    <section class="stack g12"><h2 class="t22">Пробные и контрольные экзамены</h2><div class="list">${exams.length ? exams.map((r) => {
      const errs = r.total - r.score, pass = errs <= 3;
      return `<a class="item" href="#result/${r.id}" style="padding:12px 16px"><span class="dot10" style="background:${pass ? 'var(--ok)' : 'var(--err)'}"></span>
        <span class="grow stack"><span class="t16 b700">${esc(r.title)}</span><span class="t14 muted">${fmtDate(new Date(r.at * 60000))}${r.exp != null ? ` · ожидали ≈ ${errText(r.exp)} ошибки` : ''}</span></span>
        <span class="t16 b800 num">${r.score}/${r.total}</span></a>`;
    }).join('') : '<div class="empty t14">Экзаменов пока не было</div>'}</div></section>
    <section class="stack g12"><div class="section-h"><h2 class="t22">Время</h2><span class="t14 muted">14 дней</span></div>
      <div class="box">${timeBars(tRows)}</div>
      <p class="t14 muted">Всего ${fmtHours(totalSeconds())}${studied ? ` · в среднем ${fmtHours(totalSeconds() / studied)} в учебный день` : ''}. Черта — норма дня.</p></section>
    <section class="stack g12"><h2 class="t22">Темп</h2><div class="box stack g12">${srs.paceStats().map((p) => `<div class="row between g12"><span class="t16 b700">${p.label}</span>
      <span class="row g8">${p.status ? `<span class="tag"><span>${p.status}</span></span>` : ''}<span class="t16 b800 num">${Math.round(p.sec)} с</span></span></div>`).join('')}</div></section>
    <section class="stack g12"><h2 class="t22">Витки</h2><div class="box stack g16">${tiers(tierRows)}<p class="t14 muted">закрыто ≈ ${fmtShare(tp.closed)} экзамена</p></div></section>
    <section class="stack g12"><h2 class="t22">По темам</h2><div class="list">${topicRows.join('')}</div></section>`;
}

// --------------------------------------------------------------- settings --
function switchRow(key, title, sub) {
  return `<button class="item" type="button" role="switch" aria-checked="${!!S.set[key]}" data-toggle="${key}">
    <span class="grow stack"><span class="t16 b800">${title}</span>${sub ? `<span class="t14 muted">${sub}</span>` : ''}</span><span class="switch"></span></button>`;
}

function progressItems() {
  const out = [];
  if (!srs.diagDone()) {
    out.push(`<a class="item" href="#exam/diag/train"><span class="tile gray">${icon('target')}</span><span class="grow stack"><span class="t16 b800">Пройти стартовый замер</span>
      <span class="t14 muted">20 вопросов, ≈ 8 минут. Шанс станет честнее</span></span><span class="chev">${icon('chev')}</span></a>`);
  }
  const v1 = srs.v1Found();
  const imp = S.imp?.v1;
  const sub = imp ? `Перенесено ${fmtDate(new Date(imp.at * 60000))}: ${pl(imp.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(imp.qs, ['вопрос', 'вопроса', 'вопросов'])}`
    : v1.found ? `Найдено: ${pl(v1.cards, ['карточка', 'карточки', 'карточек'])}, ${pl(v1.qs, ['вопрос', 'вопроса', 'вопросов'])}, ${pl(v1.runs, ['тест', 'теста', 'тестов'])}`
      : 'Классическая версия на этом устройстве не найдена. Её файл копии можно открыть в «Переносе прогресса»';
  out.push(v1.found
    ? `<button class="item" type="button" data-import-v1><span class="tile gray">${icon('sync')}</span><span class="grow stack"><span class="t16 b800">Перенести прогресс из классической версии</span><span class="t14 muted">${esc(sub)}</span></span><span class="chev">${icon('chev')}</span></button>`
    : `<div class="item" aria-disabled="true"><span class="tile gray">${icon('sync')}</span><span class="grow stack"><span class="t16 b800 muted">Перенести прогресс из классической версии</span><span class="t14 muted">${esc(sub)}</span></span></div>`);
  return out.join('');
}

function settingsHtml() {
  return `<section class="stack g12"><div class="section-h"><h2 class="t22">План</h2><a class="link" href="#plan">Открыть план${icon('chev')}</a></div>
      ${planSettingsHtml({ ret: true })}</section>
    <section class="stack g12"><h2 class="t22">Тренажёр</h2><div class="list">
      ${switchRow('intro', 'Знакомство с новыми карточками', 'Сначала показать ответ, потом спросить')}
      ${switchRow('auto', 'Автопереход после верного ответа', 'Следующая карточка через 0,6 секунды')}
      <div class="item"><span class="grow stack"><span class="t16 b800">Вопросов в раунде</span><span class="t14 muted">Для тренировки по темам</span></span>
        <div class="opts-inline none" role="group">${[10, 20, 40].map((n) => `<button type="button" data-round="${n}" aria-pressed="${S.set.round === n}">${n}</button>`).join('')}</div></div>
    </div></section>
    <section class="stack g12"><h2 class="t22">Экзамен и язык</h2><div class="list">
      ${switchRow('real', 'Как на настоящем экзамене', 'В пробных экзаменах только английский, без перевода')}
      <div class="item"><span class="grow stack"><span class="t16 b800">Язык содержания</span><span class="t14 muted">По умолчанию</span></span>
        <div class="opts-inline none" role="group">${LANGS.map(([k, t]) => `<button type="button" data-lang-set="${k}" aria-pressed="${S.set.lang === k}">${t}</button>`).join('')}</div></div>
      ${switchRow('sound', 'Звук и вибрация', 'Короткий отклик при ответе')}
    </div></section>
    <section class="stack g12"><h2 class="t22">Прогресс</h2><div class="list">${progressItems()}</div></section>
    <section class="stack g12"><h2 class="t22">Без интернета</h2><div class="box stack g12" id="offline"><span class="t14 muted">Проверяю…</span></div></section>
    <section class="stack g12"><h2 class="t22">Сброс</h2>
      <button class="btn danger" type="button" data-reset style="align-self:flex-start">Сбросить прогресс</button></section>`;
}

async function offlineBox(box) {
  if (!box) return;
  const files = await loadFiles();
  const mb = (b) => `${Math.round(b / 1048576)} МБ`;
  let have = 0;
  try {
    const c = await caches.open('adaptive-media-v1');
    const keys = await c.keys();
    have = keys.length;
  } catch { /* caches unavailable */ }
  const total = files.img.length + files.audio.length;
  const done = have >= total;
  box.innerHTML = `<div class="row g12"><span class="grow stack"><span class="t16 b800">Картинки и аудио</span>
    <span class="t14 muted">${done ? 'Всё загружено, работает без интернета' : `${mb(files.bytes.img + files.bytes.audio)} · загружено ${Math.min(have, total)} из ${total}`}</span></span></div>
    ${done ? '' : '<button class="btn primary" type="button" data-download style="align-self:flex-start">Загрузить всё</button>'}
    <div class="bar" id="dl-bar" hidden><i style="width:0%"></i></div>`;
  box.querySelector('[data-download]')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const bar = $('#dl-bar', box);
    bar.hidden = false;
    const list = [...files.img, ...files.audio];
    const c = await caches.open('adaptive-media-v1');
    let n = 0, failed = 0;
    const work = list.slice();
    const worker = async () => {
      while (work.length) {
        const f = work.shift();
        try { if (!(await c.match(f))) { const r = await fetch(f); if (r.ok) await c.put(f, r); else failed++; } } catch { failed++; }
        n++; bar.firstElementChild.style.width = `${(n / list.length) * 100}%`;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    toast(failed ? `Загружено, но ${failed} файлов не удалось. Повторите позже.` : 'Всё загружено. Приложение работает без интернета.');
    offlineBox(box);
  });
}

// --------------------------------------------------------------- transfer --
function transferHtml() {
  const g = S.set.gist;
  return `<p class="t16 muted">Прогресс двух устройств объединяется: по каждой карточке берётся самое свежее состояние. Ничего не теряется.</p>
    <section class="stack g12"><h2 class="t22">Без интернета — QR-коды</h2><div class="list">
      <button class="item" type="button" data-send><span class="tile" style="background:var(--acc);color:var(--on-acc)">${icon('qr')}</span><span class="grow stack"><span class="t16 b800">Передать прогресс</span><span class="t14 muted">Показать QR-коды на этом устройстве</span></span><span class="chev">${icon('chev')}</span></button>
      <button class="item" type="button" data-receive><span class="tile gray">${icon('camera')}</span><span class="grow stack"><span class="t16 b800">Получить прогресс</span><span class="t14 muted">Навести камеру на экран другого устройства</span></span><span class="chev">${icon('chev')}</span></button>
    </div></section>
    <section class="stack g12"><h2 class="t22">Файл</h2><div class="list">
      <button class="item" type="button" data-save><span class="tile gray">${icon('file')}</span><span class="grow stack"><span class="t16 b800">Сохранить файл</span><span class="t14 muted">AirDrop, Telegram, почта, USB${S.set.backupAt ? ` · последняя копия ${fmtDate(new Date(S.set.backupAt * 60000))}` : ''}</span></span><span class="chev">${icon('chev')}</span></button>
      <label class="item" style="cursor:pointer"><span class="tile gray">${icon('upload')}</span><span class="grow stack"><span class="t16 b800">Открыть файл</span><span class="t14 muted">Файл прогресса с другого устройства или копия классической версии</span></span><span class="chev">${icon('chev')}</span>
        <input type="file" id="file-in" accept=".dgt,.json,application/gzip,application/json" hidden></label>
    </div></section>
    <section class="stack g12"><h2 class="t22">Автосинхронизация</h2><div class="box stack g12">
      ${g ? `<span class="t16 b800">Включена</span><span class="t14 muted">Прогресс выравнивается между устройствами, когда есть интернет.${g.at ? ` Последний раз: ${fmtDate(new Date(g.at * 60000))}.` : ''}</span>
        <div class="btns"><button class="btn soft" type="button" data-sync>${icon('sync')}Синхронизировать</button><button class="btn soft" type="button" data-link>${icon('qr')}Подключить устройство</button><button class="btn danger" type="button" data-unlink>Отключить</button></div>`
      : `<span class="t14 muted">Один раз введите ключ GitHub (личный токен с правом «gist»). Прогресс хранится в вашем приватном хранилище Gist, без сторонних серверов. Второе устройство подключается по QR-коду.</span>
        <input class="input" id="gh-token" type="password" placeholder="Ключ GitHub (ghp_… или github_pat_…)" autocomplete="off">
        <div class="btns" style="align-items:flex-start"><button class="btn primary" type="button" data-connect>Включить</button><button class="btn soft" type="button" data-scan-link>${icon('camera')}Подключить по QR</button></div>`}
    </div></section>`;
}

async function sendQR() {
  const { bytes, z } = await packState();
  const enc = encoder(bytes, z);
  let stop = false;
  const m = openModal(`<div class="stack g16" style="align-items:center; text-align:center"><h2 class="t22">Передача прогресса</h2>
    <div class="qr-box"><canvas id="qr"></canvas></div>
    <p class="t14 muted">На другом устройстве: Профиль → Перенос прогресса → «Получить прогресс». Держите экраны рядом, яркость повыше. Кадров: ${enc.K}.</p>
    <button class="btn soft wide" type="button" data-stop>Готово</button></div>`, { label: 'Передача прогресса', onClose: () => { stop = true; } });
  const canvas = m.querySelector('#qr');
  m.querySelector('[data-stop]').addEventListener('click', () => closeModal());
  try { await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  while (!stop) { await drawFrame(canvas, enc.next()); await sleep(enc.K === 1 ? 400 : 125); }
}

async function receiveQR(onData = null) {
  let stopCam = null, finished = false;
  const m = openModal(`<div class="stack g16" style="text-align:center"><h2 class="t22">${onData ? 'Подключение устройства' : 'Получение прогресса'}</h2>
    <div class="cam"><video muted playsinline></video></div>
    <div class="bar"><i id="rx" style="width:0%"></i></div><p class="t14 muted" id="rx-t">Наведите камеру на QR-коды другого устройства</p>
    <button class="btn soft wide" type="button" data-stop>Отмена</button></div>`, { label: 'Получение прогресса', onClose: () => stopCam?.() });
  m.querySelector('[data-stop]').addEventListener('click', () => closeModal());
  const dec = decoder();
  try {
    stopCam = await scanner(m.querySelector('video'), async (frame) => {
      if (finished) return;
      if (onData) { finished = true; closeModal(); onData(frame); return; }
      dec.push(frame);
      m.querySelector('#rx').style.width = `${Math.round(dec.progress * 100)}%`;
      m.querySelector('#rx-t').textContent = `Принято ${Math.round(dec.progress * 100)}%`;
      if (dec.done) {
        finished = true;
        try {
          const { bytes, z } = dec.result();
          const r = acceptData(await unpackState(bytes, z));
          closeModal();
          toast(transferToast(r));
          go('profile');
        } catch (e) { closeModal(); toast(e.message === FOREIGN_FILE ? FOREIGN_FILE : `Не получилось: ${e.message}`); }
      }
    });
  } catch {
    m.querySelector('#rx-t').textContent = 'Нет доступа к камере. Разрешите камеру в настройках браузера или используйте файл.';
  }
}

async function linkQR() {
  const g = S.set.gist;
  const payload = new TextEncoder().encode(JSON.stringify({ t: g.token, g: g.id }));
  const frame = new Uint8Array(payload.length + 2);
  frame[0] = 71; frame[1] = 75; frame.set(payload, 2);   // 'GK'
  const m = openModal(`<div class="stack g16" style="align-items:center; text-align:center"><h2 class="t22">Подключить устройство</h2>
    <div class="qr-box"><canvas id="qr"></canvas></div><p class="t14 muted">На втором устройстве: Профиль → Перенос прогресса → «Подключить по QR». Код содержит ваш ключ — не показывайте его посторонним.</p>
    <button class="btn soft wide" type="button" data-stop>Готово</button></div>`, { label: 'Подключить устройство' });
  m.querySelector('[data-stop]').addEventListener('click', () => closeModal());
  await drawFrame(m.querySelector('#qr'), frame);
}

// ------------------------------------------------------------------ about --
async function aboutHtml() {
  await loadQuestions();
  const qs = D.questions;
  const covered = qs.filter((q) => q.c?.length).length;
  const text = D.cards.filter((c) => c.k !== 'sg').length;
  const files = await loadFiles().catch(() => ({ v: '—' }));
  return `<section class="stack g12"><h2 class="t22">Материалы</h2><div class="box stack g8 t16 b600">
      <p>Все вопросы, учебник, конспект, знаки, картинки и аудио — материалы Practicatest (English B). Русский перевод — перевод этих же материалов. Посторонних источников нет.</p></div></section>
    <section class="stack g12"><h2 class="t22">Покрытие банка</h2><div class="box stack g12">
      ${[['Вопросов в банке', qs.length], ['Связаны с карточками', `${nf(covered)} (${Math.floor((covered / qs.length) * 100)} %)`],
        ['Карточек знаний', D.cards.length], ['из них фактов и правил', text], ['из них знаков, разметки, сигналов', D.cards.length - text], ['Экзаменов DGT', D.core.tests.filter((t) => t.g === 'dgt').length],
        ['Тестов дня', D.core.tests.filter((t) => t.g === 'day').length], ['Версия данных', files.v], ['Версия приложения', `${BRAND} 2.0`]].map(([k, v]) =>
        `<div class="row between g12"><span class="t16 b700">${k}</span><span class="t16 b800 num" style="text-align:right">${typeof v === 'number' ? nf(v) : esc(v)}</span></div>`).join('')}
    </div><p class="t14 muted">Тот, кто выучил все карточки, знает факты, нужные для любого вопроса банка. Шанс сдать считается по модели экзамена — см. «Как считается шанс?» на «Сегодня».</p></section>
    <section class="stack g12"><h2 class="t22">Лицензии</h2><div class="box t14 muted">Шрифт Manrope — SIL Open Font License. QR: qrcode-generator (MIT, Kazuhiko Arase), jsQR (Apache 2.0, Cosmo Wolfe).</div></section>`;
}

// ------------------------------------------------------------- sub screens --
export async function subScreen(name) {
  const titles = { settings: 'Настройки', transfer: 'Перенос прогресса', stats: 'Статистика', about: 'О подготовке' };
  const body = async () => (name === 'settings' ? settingsHtml() : name === 'transfer' ? transferHtml() : name === 'stats' ? statsHtml() : aboutHtml());
  const wrap = (b) => `${top({ title: titles[name], href: 'profile', right: '' })}<div class="wrap page stack g24" style="padding-top:8px">${b}</div>`;
  let offs = [];
  return {
    title: titles[name], html: wrap(await body()),
    mount(root) {
      const rerender = async () => { const y = window.scrollY; root.innerHTML = wrap(await body()); window.scrollTo(0, y); if (name === 'settings') offlineBox($('#offline', root)); };
      if (name === 'settings') {
        offlineBox($('#offline', root));
        let wantToast = false;      // «План пересчитан…» only after a plan setting changed here
        bindPlanSettings(root, (kind) => { wantToast = kind !== 'sess'; rerender(); srs.refresh({ force: kind === 'exam' || kind === 'off' || kind === 'time' || kind === 'ret' }).catch(() => {}); });
        offs.push(srs.on('norm', (e) => { if (wantToast && e.reason !== 'day') { wantToast = false; toast(`План пересчитан: норма на сегодня ${fmtMin(e.today.normSec / 60)}`); } }));
        offs.push(srs.on('update', () => { if (!root.querySelector('input:focus')) rerender(); }));
      }
      if (name === 'stats') offs.push(srs.on('update', () => rerender()));
      root.addEventListener('change', async (e) => {
        if (e.target.id === 'file-in' && e.target.files[0]) {
          try {
            const r = await openFileResult(e.target.files[0]);
            toast(transferToast(r));
            srs.refresh({ force: true }).catch(() => {});
          } catch (err) { toast(err.message === FOREIGN_FILE ? FOREIGN_FILE : `Не получилось открыть файл: ${err.message}`); }
          e.target.value = '';
        }
      });
      root.addEventListener('click', async (e) => {
        const t = e.target.closest('[data-toggle]');
        if (t) { setSetting(t.dataset.toggle, !S.set[t.dataset.toggle]); t.setAttribute('aria-checked', String(!!S.set[t.dataset.toggle])); return; }
        const rd = e.target.closest('[data-round]');
        if (rd) { setSetting('round', +rd.dataset.round); rerender(); return; }
        if (e.target.closest('[data-lang-set]')) { setTimeout(rerender, 0); return; }
        if (e.target.closest('[data-import-v1]')) { const r = srs.importFromV1(); toast(r.toast); srs.refresh({ force: true }).catch(() => {}); rerender(); return; }
        if (e.target.closest('[data-reset]')) {
          const m = openModal(`<div class="stack g16"><h2 class="t22">Сбросить прогресс?</h2><p class="t16 muted">Все карточки, ответы и тесты будут удалены с этого устройства. Сначала лучше сохранить копию.</p>
            ${S.set.gist ? '<p class="t14 b700">Автосинхронизация будет отключена</p>' : ''}
            <div class="stack g8"><button class="btn soft wide" type="button" data-backup>Сохранить копию файлом</button>
            <button class="btn danger wide" type="button" data-confirm>Сбросить</button></div></div>`);
          m.addEventListener('click', async (ev) => {
            if (ev.target.closest('[data-backup]')) await saveFile();
            if (ev.target.closest('[data-confirm]')) { resetAll(); applyLang(); closeModal(); toast('Прогресс сброшен'); srs.refresh({ force: true }).catch(() => {}); go('today'); }
          });
          return;
        }
        if (e.target.closest('[data-send]')) { sendQR(); return; }
        if (e.target.closest('[data-receive]')) { receiveQR(); return; }
        if (e.target.closest('[data-save]')) { const r = await saveFile(); if (r !== 'cancel') toast('Файл прогресса сохранён'); return; }
        if (e.target.closest('[data-connect]')) {
          const tok = $('#gh-token', root).value.trim();
          if (!tok) { toast('Введите ключ GitHub'); return; }
          try { await gistConnect(tok); toast('Автосинхронизация включена'); rerender(); } catch (err) { toast(`Не получилось: ${err.message}`); }
          return;
        }
        if (e.target.closest('[data-sync]')) { try { const n = await gistSync(); toast(n == null ? 'Нет интернета' : 'Синхронизировано'); rerender(); } catch (err) { toast(`Не получилось: ${err.message}`); } return; }
        if (e.target.closest('[data-unlink]')) { setSetting('gist', null); rerender(); return; }
        if (e.target.closest('[data-link]')) { linkQR(); return; }
        if (e.target.closest('[data-scan-link]')) {
          receiveQR(async (frame) => {
            try {
              if (frame[0] !== 71 || frame[1] !== 75) throw new Error('это не код подключения');
              const { t: tk, g } = JSON.parse(new TextDecoder().decode(frame.slice(2)));
              await gistConnect(tk, g); toast('Устройство подключено'); rerender();
            } catch (err) { toast(`Не получилось: ${err.message}`); }
          });
        }
      });
    },
    unmount() { offs.forEach((f) => f()); offs = []; },
  };
}
