// «Тесты» (6.7, V2 11.7): mock exam (by w_ch, no reserve), errors, the control exam tile (reserve), DGT exams and
// tests of the day with reserve marks and the burning warning (7.4, 12.3), questions by topic (reserve hidden).
import { D, loadQuestions } from '../data.js';
import { S, question as qSt } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, openModal, closeModal } from '../util.js';
import { tx } from '../lang.js';
import { head, chapterTile } from '../ui.js';
import { controlSheet } from './today.js';

let tab = 'dgt';

export function testStatus(testId) {
  const runs = S.runs.filter((r) => r.src === testId && r.done);
  if (!runs.length) return { label: 'Не пройден', cls: 'dim', best: null };
  const best = runs.reduce((a, r) => (r.score > a.score ? r : a));
  const last = runs[runs.length - 1];
  const passed = last.total - last.score <= 3;
  return { label: passed ? 'Сдан' : 'Не сдан', cls: passed ? 'acc' : 'err-t', best: `${best.score}/${best.total}` };
}

function testRow(t) {
  const st = testStatus(t.id);
  const name = t.g === 'dgt' ? `Экзамен DGT ${t.n}` : `Тест дня ${t.n}`;
  const res = srs.reserveCount(t.q);
  return `<button class="item" type="button" data-test="${t.id}" data-name="${esc(name)}" data-res="${res}">
    <span class="tile gray t16 b800" style="color:var(--text)">${t.n}</span>
    <span class="grow stack"><span class="t16 b800">${name}</span><span class="t14 muted">${pl(t.q.length, ['вопрос', 'вопроса', 'вопросов'])}${st.best ? ` · лучший ${st.best}` : ''}</span>
      ${res ? `<span class="t14 muted row g4"><span style="width:14px;height:14px;display:inline-flex;flex:none">${icon('lock')}</span>резерв: ${res}</span>` : ''}</span>
    <span class="status ${st.cls}">${st.label}</span></button>`;
}

function topicRows() {
  return D.core.chapters.filter((c) => c.q).map((c) => {
    const ids = (D.questions || []).filter((q) => q.ch === c.id).map((q) => q.id);
    let ok = 0, tried = 0;
    for (const id of ids) { const s = qSt(id); if (s) { tried++; if (s.lastOk === 1) ok++; } }
    const pc = tried ? Math.round((ok / tried) * 100) : null;
    return `<button class="item" type="button" data-topic="${c.id}">${chapterTile(c)}
      <span class="grow stack"><span class="t16 b800">${tx(c.t)}</span><span class="t14 muted">решено ${ok} из ${c.q}${pc != null ? ` · верных ${pc}%` : ''}</span>
      <span class="bar thin" style="margin-top:8px"><i style="width:${c.q ? (ok / c.q) * 100 : 0}%"></i></span></span></button>`;
  }).join('');
}

function tiles() {
  const errs = srs.errorIds().length;
  const ca = srs.controlAvailable();
  const ctl = ca.ok
    ? `<button class="item" type="button" data-control style="grid-column:1 / -1; background:linear-gradient(135deg,var(--card1),var(--card2))">
        <span class="tile gray">${icon('target')}</span><span class="grow stack"><span class="t16 b800">Контрольный экзамен</span>
        <span class="t14 muted">30 вопросов, которых вы ещё не видели · в резерве ${ca.n}</span></span><span class="chev">${icon('chev')}</span></button>`
    : `<div class="item" aria-disabled="true" style="grid-column:1 / -1; opacity:.6"><span class="tile gray">${icon('lock')}</span><span class="grow stack"><span class="t16 b800">Контрольный экзамен</span>
        <span class="t14 muted">Резерв исчерпан: осталось ${pl(ca.n, ['вопрос', 'вопроса', 'вопросов'])}</span></span></div>`;
  return `<div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px">
      <a class="item" href="#exam/mock/exam" style="flex-direction:column; align-items:flex-start; gap:12px; background:linear-gradient(135deg,var(--card1),var(--card2))">
        <span class="tile" style="background:var(--acc); color:var(--on-acc)">${icon('timer')}</span><span class="stack"><span class="t16 b800">Пробный экзамен</span><span class="t14 muted">30 вопросов · 30 мин</span></span></a>
      <a class="item" href="${errs ? '#exam/errors/train' : '#tests'}" style="flex-direction:column; align-items:flex-start; gap:12px; background:linear-gradient(135deg,var(--card1),var(--card2))">
        <span class="tile gray">${icon('repeat')}</span><span class="stack"><span class="t16 b800">Ошибки${errs ? ` (${errs})` : ''}</span><span class="t14 muted">${errs ? 'Только неверные' : 'Пока нет'}</span></span></a>
      ${ctl}
    </div>
    ${ca.ok ? '<p class="t14 muted" style="margin-top:-12px">Самая честная проверка: вопросы, которых вы ещё не видели.</p>' : ''}`;
}

function html() {
  const dgt = D.core.tests.filter((t) => t.g === 'dgt'), day = D.core.tests.filter((t) => t.g === 'day');
  const tabs = `<div class="tabs" role="tablist">
    <button role="tab" type="button" data-tab="dgt" aria-selected="${tab === 'dgt'}">Экзамены DGT</button>
    <button role="tab" type="button" data-tab="day" aria-selected="${tab === 'day'}">Тесты дня</button>
    <button role="tab" type="button" data-tab="topic" aria-selected="${tab === 'topic'}">По темам</button></div>`;
  const list = tab === 'dgt' ? dgt.map(testRow).join('') : tab === 'day' ? day.map(testRow).join('')
    : (D.questions ? topicRows() : '<div class="empty t14">Загружаю вопросы…</div>');
  return `${head({ title: 'Тесты', sub: `${dgt.length} экзаменов DGT · ${day.length} тестов дня · ${pl(D.core.chapters.reduce((a, c) => a + c.q, 0), ['вопрос', 'вопроса', 'вопросов'])}`, body: tabs })}
  <div class="wrap page stack g24" style="padding-top:24px">
    ${tiles()}
    <div class="list">${list}</div>
  </div>`;
}

function chooseMode(src, name, res) {
  const warn = res ? `<div class="banner box"><div class="row g12" style="align-items:flex-start"><span class="bico">${icon('lock')}</span>
    <p class="t14 grow">В этом тесте ${pl(res, ['вопрос', 'вопроса', 'вопросов'])} из контрольного резерва. Они станут обычными, а резерв пополнится другими вопросами. Резерв нужен для честной проверки на вопросах, которых вы не видели</p></div></div>` : '';
  const m = openModal(`<div class="stack g16"><h2 class="t22">${esc(name)}</h2>${warn}<div class="list">
    <a class="item" href="#exam/${src}/exam" data-close><span class="tile" style="background:var(--acc);color:var(--on-acc)">${icon('timer')}</span>
      <span class="grow stack"><span class="t16 b800">Экзамен</span><span class="t14 muted">Таймер 30 минут, результат в конце — как на DGT</span></span><span class="chev">${icon('chev')}</span></a>
    <a class="item" href="#exam/${src}/train" data-close><span class="tile gray">${icon('book')}</span>
      <span class="grow stack"><span class="t16 b800">Тренировка</span><span class="t14 muted">Без таймера, ответ и пояснение сразу</span></span><span class="chev">${icon('chev')}</span></a>
  </div></div>`, { label: name });
  m.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => closeModal()));
}

function chooseTopic(slug) {
  const c = D.chapter.get(slug);
  const all = D.questions.filter((q) => q.ch === slug).map((q) => q.id);
  const ids = all.filter((id) => !srs.inReserve(id));
  const hidden = all.length - ids.length;
  const errs = ids.filter((id) => qSt(id)?.lastOk === 0).length;
  const m = openModal(`<div class="stack g16"><h2 class="t22">${tx(c.t)}</h2><div class="list">
    <a class="item" href="#exam/topic:${slug}:smart/train" data-close><span class="tile" style="background:var(--acc);color:var(--on-acc)">${icon('target')}</span>
      <span class="grow stack"><span class="t16 b800">Умная подборка 30</span><span class="t14 muted">Сначала ошибки и нерешённые</span></span><span class="chev">${icon('chev')}</span></a>
    <a class="item" href="#exam/topic:${slug}:all/train" data-close><span class="tile gray">${icon('list')}</span>
      <span class="grow stack"><span class="t16 b800">Все по порядку</span><span class="t14 muted">${pl(ids.length, ['вопрос', 'вопроса', 'вопросов'])}${hidden ? `, ${hidden} в резерве скрыты` : ''}</span></span><span class="chev">${icon('chev')}</span></a>
    <a class="item" href="${errs ? `#exam/topic:${slug}:err/train` : '#tests'}" data-close ${errs ? '' : 'aria-disabled="true" style="opacity:.5"'}><span class="tile gray">${icon('repeat')}</span>
      <span class="grow stack"><span class="t16 b800">Только ошибки</span><span class="t14 muted">${errs ? pl(errs, ['вопрос', 'вопроса', 'вопросов']) : 'Ошибок нет'}</span></span><span class="chev">${icon('chev')}</span></a>
  </div></div>`, { label: c.t[1] });
  m.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => closeModal()));
}

export function screen(t) {
  if (t === 'dgt' || t === 'day' || t === 'topic') tab = t;
  return {
    nav: 'tests', title: 'Тесты', html: html(),
    mount(root) {
      if (!D.questions) loadQuestions().then(() => { if (tab === 'topic') root.innerHTML = html(); });
      root.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (b) { tab = b.dataset.tab; history.replaceState(null, '', '#tests/' + tab); root.innerHTML = html(); return; }
        if (e.target.closest('[data-control]')) { controlSheet(); return; }
        const tt = e.target.closest('[data-test]');
        if (tt) { chooseMode(tt.dataset.test, tt.dataset.name, +tt.dataset.res || 0); return; }
        const tp = e.target.closest('[data-topic]');
        if (tp && D.questions) chooseTopic(tp.dataset.topic);
      });
    },
  };
}
