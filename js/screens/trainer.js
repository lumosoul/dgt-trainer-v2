// «Тренажёр» (11.6): the spiral route by tiers (Ядро → Важное → Детали → Редкое, inside a tier stages 1 → 20), free
// training by topic (+ payoff badge of the prevailing tier), the stage screen (4.5.2) with tier chips and badges.
import { D, loadQuestions } from '../data.js';
import { S, setSetting } from '../store.js';
import * as srs from '../srs.js';
import { icon } from '../icons.js';
import { esc, pl, plural, fmtDate, parseDay, nowMin } from '../util.js';
import { tx } from '../lang.js';
import { head, top, signImg, tierBadge, fmtShare } from '../ui.js';
import { startCards } from './run.js';

let tab = 'route';
const chosen = new Set();
const opened = new Set();          // tiers expanded by the user (passed tiers are collapsed)
let roundSize = null;

function tierStatus(row, cur) {
  if (row.n && row.learned === row.n) return { cls: 'done', html: `<span class="status acc">${icon('check')}Пройден</span>` };
  if (cur && cur.tier === row.t) return { cls: 'cur', html: '<span class="status acc">Сейчас</span>' };
  if (row.inPlan === 'none') return { cls: 'out', html: '<span class="status dim" style="width:auto">Не в плане</span>' };
  return { cls: '', html: row.learned ? `<span class="status">${Math.floor(row.pct * 100)}%</span>` : '<span class="status dim">Не начат</span>' };
}

function stageRows(t, cur) {
  return D.core.stages.filter((s) => s.cards.length).map((s) => ({ s, p: srs.stageProgress(s.n, t) })).filter((x) => x.p.total > 0).map(({ s, p }) => {
    const isCur = cur && cur.tier === t && cur.stage === s.n;
    const done = p.learned === p.total;
    const status = done ? `<span class="status acc">${icon('check')}Пройден</span>` : isCur ? '<span class="status acc">Текущий</span>'
      : p.learned ? `<span class="status">${Math.floor(p.pct * 100)}%</span>` : '<span class="status dim">Не начат</span>';
    return `<a class="item" href="#stage/${s.n}/${t}" style="align-items:flex-start">
      <span class="stage"><span class="n ${done ? 'done' : isCur ? 'cur' : ''}">${done ? icon('check') : s.n}</span></span>
      <span class="grow stack"><span class="t16 b800">${esc(s.t)}</span>
        <span class="t14 muted">${p.learned} из ${pl(p.total, ['карточки', 'карточек', 'карточек'])} витка</span>
        <span class="row g12" style="margin-top:8px"><span class="bar thin grow"><i style="width:${Math.round(p.pct * 100)}%"></i></span>${status}</span></span></a>`;
  });
}

function routeTab() {
  const L = srs.lastResult()?.fc?.L ?? S.plan.today?.L ?? 1;
  const tp = srs.tierProgress(L);
  const cur = srs.routeNow(L);
  const c = srs.cal();
  const parts = tp.tiers.map((row) => {
    const st = tierStatus(row, cur);
    const rows = stageRows(row.t, cur);
    const collapsed = st.cls === 'done' && !opened.has(row.t);
    return `<section class="stack g12${st.cls === 'out' ? ' tier-out' : ''}" data-tier="${row.t}">
      <div class="stack g8"><div class="row between g12"><h2 class="t22">Виток ${row.t + 1} · ${row.name}</h2>${st.html}</div>
        <span class="row g12"><span class="t14 muted grow">${pl(row.n, ['карточка', 'карточки', 'карточек'])} · ${fmtShare(row.mass)} экзамена</span>${tierBadge(row.t)}</span>
        <div class="bar${st.cls === 'out' ? ' out' : ''}"><i style="width:${Math.round(row.pct * 100)}%"></i></div></div>
      ${collapsed ? `<button class="item" type="button" data-open="${row.t}"><span class="stage"><span class="n done">${icon('check')}</span></span><span class="grow t16 b800">${pl(rows.length, ['этап пройден', 'этапа пройдено', 'этапов пройдено'])}</span><span class="chev">${icon('chev')}</span></button>`
        : `<div class="list">${rows.join('')}</div>`}
    </section>`;
  }).join('');
  let cons = '';
  if (c.status === 'plan' && c.K > 0) {
    const d = parseDay(c.todayKey); d.setDate(d.getDate() + (c.Nreal != null && c.Nreal > c.N ? c.Nreal : c.N) - c.K);   // real date (Р30)
    cons = `<a class="item" href="#plan"><span class="stage"><span class="n">${icon('target')}</span></span>
      <span class="grow stack"><span class="t16 b800">Фаза закрепления · с ${fmtDate(d)}</span><span class="t14 muted">Повторения, пробные и контрольные экзамены</span></span><span class="chev">${icon('chev')}</span></a>`;
  }
  const hint = S.set.tierHint ? '' : `<div class="banner box"><div class="row g12" style="align-items:flex-start"><span class="bico">${icon('info')}</span>
    <p class="t14 grow">Учим по спирали: сначала Ядро — половина экзамена, затем Важное — до 80%, Детали — до 95% и Редкое. Если время кончится, недоученным останется самое малоценное</p>
    <button class="ibtn bx" type="button" data-hint-close aria-label="Закрыть">${icon('close')}</button></div></div>`;
  return `${hint}${parts}${cons}`;
}

function topicStats(ids) {
  let learned = 0, due = 0;
  const t = nowMin();
  for (const id of ids) { const st = srs.card(id); if (!st) continue; if (srs.level(id) >= srs.KNOW) learned++; if (st.ph !== 1 && st.due <= t) due++; }
  return { learned, due };
}

function prevailingTier(ids) {
  const cnt = [0, 0, 0, 0];
  for (const id of ids) cnt[srs.tierOf(id)]++;
  let best = 0;
  for (let t = 1; t < 4; t++) if (cnt[t] > cnt[best]) best = t;
  return best;
}

function topicsTab() {
  return D.core.sections.map((sec) => `<section class="stack g8">
    <div class="section-h"><h2 class="t18">${esc(sec.t)}</h2><button class="link" type="button" data-all="${sec.id}">${sec.topics.every((t) => chosen.has(t.id)) ? 'Снять все' : 'Выбрать все'}</button></div>
    <div class="list">${sec.topics.map((t) => {
      const st = topicStats(t.cards);
      return `<button class="item" type="button" role="checkbox" aria-checked="${chosen.has(t.id)}" data-topic="${t.id}">
        <span class="check">${icon('check')}</span><span class="grow stack"><span class="t16 b800">${tx(t.t)}</span>
        <span class="t14 muted">выучено ${st.learned} из ${t.cards.length}${st.due ? ` · к повторению ${st.due}` : ''}</span></span>${tierBadge(prevailingTier(t.cards))}</button>`;
    }).join('')}</div></section>`).join('');
}

function dock() {
  const ids = selectedCards();
  const size = roundSize ?? S.set.round;
  return `<div class="dock"><div class="page stack g12">
    <div class="row between g12"><span class="t14 b700 muted">Вопросов в раунде</span>
    <div class="opts-inline none" role="group" aria-label="Вопросов в раунде">${[10, 20, 40].map((n) => `<button type="button" data-size="${n}" aria-pressed="${size === n}">${n}</button>`).join('')}</div></div>
    <button class="btn primary wide" type="button" data-go ${ids.length ? '' : 'disabled'}>${ids.length ? `Начать · ${ids.length} ${plural(ids.length, ['карточка', 'карточки', 'карточек'])}` : 'Выберите темы'}</button></div></div>`;
}

function selectedCards() {
  const out = new Set();
  for (const sec of D.core.sections) for (const t of sec.topics) if (chosen.has(t.id)) t.cards.forEach((c) => out.add(c));
  return [...out];
}

function html() {
  const n = D.cards.length;
  const tabs = `<div class="tabs" role="tablist">
    <button role="tab" type="button" data-tab="route" aria-selected="${tab === 'route'}">Маршрут</button>
    <button role="tab" type="button" data-tab="topics" aria-selected="${tab === 'topics'}">По темам</button></div>`;
  return `${head({ title: 'Тренажёр', sub: `4 витка · 20 этапов · ${pl(n, ['карточка', 'карточки', 'карточек'])}`, body: tabs })}
    <div class="wrap page stack g24" style="padding-top:24px; ${tab === 'topics' ? 'padding-bottom:176px' : ''}">${tab === 'route' ? routeTab() : topicsTab()}</div>
    ${tab === 'topics' ? dock() : ''}`;
}

export function screen(t) {
  if (t === 'topics' || t === 'route') tab = t;
  return {
    nav: 'trainer', title: 'Тренажёр', html: html(),
    mount(root) {
      const rerender = () => { const y = window.scrollY; root.innerHTML = html(); window.scrollTo(0, y); };
      if (tab === 'route') requestAnimationFrame(() => {
        const cur = root.querySelector('.stage .n.cur');
        if (cur) { const y = cur.getBoundingClientRect().top + window.scrollY - 200; if (y > 0) window.scrollTo(0, y); }
      });
      root.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (b) { tab = b.dataset.tab; history.replaceState(null, '', '#trainer/' + tab); root.innerHTML = html(); return; }
        const op = e.target.closest('[data-open]');
        if (op) { opened.add(+op.dataset.open); rerender(); return; }
        if (e.target.closest('[data-hint-close]')) { setSetting('tierHint', true); rerender(); return; }
        const tp = e.target.closest('[data-topic]');
        if (tp) { const id = tp.dataset.topic; chosen.has(id) ? chosen.delete(id) : chosen.add(id); rerender(); return; }
        const all = e.target.closest('[data-all]');
        if (all) {
          const sec = D.core.sections.find((s) => s.id === all.dataset.all);
          const every = sec.topics.every((x) => chosen.has(x.id));
          sec.topics.forEach((x) => (every ? chosen.delete(x.id) : chosen.add(x.id)));
          rerender(); return;
        }
        const sz = e.target.closest('[data-size]');
        if (sz) { roundSize = +sz.dataset.size; rerender(); return; }
        if (e.target.closest('[data-go]')) {
          const ids = selectedCards();
          const names = D.core.sections.flatMap((s) => s.topics).filter((x) => chosen.has(x.id));
          startCards(ids, { title: names.length === 1 ? names[0].t[1] : 'Тренировка по темам', size: roundSize ?? S.set.round, kind: 'topics' });
        }
      });
    },
  };
}

// ------------------------------------------------------------ stage (4.5.2) --
function cardLine(c) {
  const lv = srs.level(c.id);
  return `<div class="item" style="padding:12px 16px">${c.k === 'sg' ? signImg(c, 40) : ''}
    <span class="grow stack"><span class="t14 b700">${tx(c.k === 'sg' ? c.n : c.q)}</span>${c.k === 'sg' ? '' : `<span class="t14 acc">${tx(c.a)}</span>`}</span>
    <span class="stack none" style="align-items:flex-end; gap:8px">${tierBadge(srs.tierOf(c.id))}<span class="t12 ${lv >= srs.KNOW ? 'acc' : 'dim'}">${srs.LEVELS[lv]}</span></span></div>`;
}

export async function stageScreen(n, tParam) {
  n = +n;
  const s = D.stage.get(n);
  if (!s) { location.replace('#trainer'); return null; }
  await loadQuestions();
  const cur = srs.routeNow();
  const counts = [0, 1, 2, 3].map((t) => s.cards.filter((id) => srs.tierOf(id) === t).length);
  let tier = tParam != null && tParam !== '' ? +tParam : cur && cur.stage === n ? cur.tier : counts.findIndex((x) => x > 0);
  if (!(tier >= 0 && tier <= 3) || !counts[tier]) tier = counts.findIndex((x) => x > 0);
  const p = srs.stageProgress(n, tier);
  const all = srs.stageProgress(n);
  const ctl = S.st[n];
  const chapters = s.ch.map((c) => D.chapter.get(c)).filter(Boolean);
  const signStage = [3, 4, 6, 10].includes(n);
  const brief = signStage
    ? `<a class="link" href="#book/signs">Справочник знаков${icon('chev')}</a>`
    : chapters.map((c) => `${c.sum ? `<a class="link" href="#read/summary/${c.id}">Конспект: ${esc(c.t[1])}${icon('chev')}</a>` : ''}
        ${c.audio ? `<a class="link" href="#read/theory/${c.id}">${icon('headphones')}&nbsp;Аудиоурок${icon('chev')}</a>` : ''}
        <a class="link" href="#read/theory/${c.id}">Глава учебника${icon('chev')}</a>`).join('');
  const nq = s.q.filter((id) => !srs.inReserve(id)).length;
  const steps = [
    ['Кратко о теме', '1–3 минуты: выжимка, аудио. Можно пропустить.', `<div class="row" style="flex-wrap:wrap; column-gap:16px">${brief}</div>`, false],
    ['Изучение', `Выучено ${all.learned} из ${pl(all.total, ['карточки', 'карточек', 'карточек'])} этапа`, `<div class="bar thin"><i style="width:${Math.round(all.pct * 100)}%"></i></div>`, all.learned === all.total],
    ['Контрольная', nq ? `${Math.min(15, nq)} вопросов экзамена по этапу, не больше 1 ошибки${ctl ? ` · лучший результат ${ctl.best}` : ''}` : 'Вопросы экзамена по этапу появятся после подготовки карт',
      nq ? `<a class="btn ghost" href="#exam/stage:${n}/train" style="align-self:flex-start">Пройти контрольную</a>` : '', !!ctl?.pass],
    ['Итог', all.done ? 'Этап пройден' : 'Этап засчитывается, когда карточки выучены до «Знаю» и контрольная сдана', '', all.done],
  ];
  const tierIds = s.cards.filter((id) => srs.tierOf(id) === tier);
  const cards = s.cards.map((id) => D.card.get(id)).filter(Boolean).sort((a, b) => srs.tierOf(a.id) - srs.tierOf(b.id));
  const chips = counts.map((k, t) => (k ? `<a class="chip${t === tier ? ' on' : ''}" href="#stage/${n}/${t}" style="background:${t === tier ? 'var(--line)' : 'var(--panel)'}; color:${t === tier ? 'var(--text)' : 'var(--muted)'}">${srs.TIER_NAMES[t]} ${k}</a>` : '')).join('');
  const html = `${top({ title: `Этап ${n}`, sub: s.s, href: 'trainer/route' })}
    <div class="wrap page stack g24" style="padding-top:8px">
      <div class="stack g8"><h1 class="t28">${esc(s.t)}</h1><p class="t14 muted">${chapters.length ? chapters.map((c) => esc(c.t[1])).join(' · ') : 'Справочник знаков'}</p>
        <div class="row g8" style="flex-wrap:wrap">${chips}</div></div>
      <div class="hero"><div class="stack" style="gap:2px"><span class="t14 b800 acc row g8">${p.learned === p.total ? `${srs.TIER_NAMES[tier]} · пройдено` : `Изучение · ${srs.TIER_NAMES[tier]}`}${tierBadge(tier)}</span>
        <span class="t28 num">${p.learned} / ${p.total}</span><span class="t14 muted">${plural(p.total, ['карточка витка выучена', 'карточки витка выучены', 'карточек витка выучено'])} до уровня «Знаю»</span></div>
        <button class="btn primary wide" type="button" data-learn>${p.started ? 'Продолжить' : 'Начать'}${icon('arrow')}</button></div>
      <section class="stack g12"><h2 class="t22">Шаги этапа</h2><div class="list">${steps.map(([t, d, extra, ok], i) => `
        <div class="item" style="align-items:flex-start"><span class="stage"><span class="n ${ok ? 'done' : ''}">${ok ? icon('check') : i + 1}</span></span>
        <span class="grow stack g8"><span class="stack"><span class="t16 b800">${t}</span><span class="t14 muted">${d}</span></span>${extra}</span></div>`).join('')}</div></section>
      <section class="stack g12"><div class="section-h"><h2 class="t22">Карточки этапа</h2><span class="t14 muted">${cards.length}</span></div>
        <div class="list" id="stage-cards">${cards.slice(0, 12).map(cardLine).join('')}</div>
        ${cards.length > 12 ? `<button class="btn soft wide" type="button" data-more>Показать все ${cards.length}</button>` : ''}</section>
    </div>`;
  return {
    title: `Этап ${n}`, html,
    mount(root) {
      root.addEventListener('click', (e) => {
        if (e.target.closest('[data-learn]')) startCards(tierIds, { title: `Этап ${n} · ${srs.TIER_NAMES[tier]}`, sub: s.t, size: 20, kind: 'stage', stage: n, tier });
        if (e.target.closest('[data-more]')) { root.querySelector('#stage-cards').innerHTML = cards.map(cardLine).join(''); e.target.closest('[data-more]').remove(); }
      });
    },
  };
}
