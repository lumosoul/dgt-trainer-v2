// SVG components of v2 (11.1): «минуты → шанс» (.pchart), norm ring (.nring), tier bars (.tiers), chance history
// (.hchart), calibration (.calib), plan calendar (.days), phases, time bars.
// Width-dependent charts are written as a slot (<div data-chart>) and drawn at the real pixel width when the slot
// enters the document (MutationObserver) and again on resize (ResizeObserver): circles, dashes and text stay 1:1.
// A pickable .pchart dispatches the DOM event 'chartpick' with detail { m } (nearest grid point).
import { icon } from './icons.js';
import { esc } from './util.js';

export const GRID = [10, 15, 20, 30, 40, 50, 60, 75, 90, 120, 150, 180, 240, 300, 360, 450];   // planner 9.6
const XLAB = { 15: '15 мин', 30: '30', 60: '1 ч', 120: '2 ч', 240: '4 ч', 450: '7,5 ч' };
const pct = (p) => Math.max(0, Math.min(99, Math.floor(100 * (p || 0) + 1e-9)));
export function fmtMin(min) {
  min = Math.max(0, Math.round(min));
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
}
// fractional position of m minutes on the grid axis (0 … 15), clamped
export function gridPos(m) {
  if (m <= GRID[0]) return 0;
  for (let i = 1; i < GRID.length; i++) if (m <= GRID[i]) return i - 1 + (m - GRID[i - 1]) / (GRID[i] - GRID[i - 1]);
  return GRID.length - 1;
}
function curveAt(points, fi) {
  const i = Math.min(points.length - 2, Math.max(0, Math.floor(fi))), f = fi - i;
  const a = points[i], b = points[i + 1] || a;
  return { p: a.p + (b.p - a.p) * f, lo: a.lo + (b.lo - a.lo) * f, hi: a.hi + (b.hi - a.hi) * f };
}

// ------------------------------------------------------------------ slots --
const REG = new Map();
let seq = 0;
function slot(kind, data, cls, h) {
  const id = `ch${++seq}`;
  REG.set(id, { kind, data });
  return `<div class="${cls}" data-chart="${id}" style="min-height:${h}px"></div>`;
}
const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((list) => {
  for (const e of list) { const el = e.target; if (el._chart && Math.round(e.contentRect.width) !== el._w) draw(el); }
}) : null;
function hydrate(root) {
  const els = root.matches?.('[data-chart]') ? [root] : [...(root.querySelectorAll?.('[data-chart]') || [])];
  for (const el of els) {
    if (el._chart) continue;
    const entry = REG.get(el.dataset.chart);
    if (!entry) continue;
    REG.delete(el.dataset.chart);
    el._chart = entry;
    draw(el);
    ro?.observe(el);
  }
}
function draw(el) {
  const W = Math.round(el.clientWidth);
  if (!W) return;
  el._w = W;
  const { kind, data } = el._chart;
  if (kind === 'p') drawP(el, W, data);
  else if (kind === 'h') drawH(el, W, data);
}
if (typeof document !== 'undefined') {
  new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1) hydrate(n); }); })
    .observe(document.body || document.documentElement, { childList: true, subtree: true });
}
// redraw a slot with new data (e.g. «Пересчитываю…» → numbers) without re-rendering the screen
export function updateChart(el, data) { if (el?._chart) { el._chart.data = data; draw(el); } }

// ------------------------------------------------------------- .pchart --
// points: [{ m, p, lo, hi }] × 16 (recommend().points, envelope); you / rec: minutes (null = no marker);
// sm: 120 px (onboarding step 4); pick: tap selects the nearest grid point ('chartpick'); loading: «Считаю план…».
export function pchart(points, { you = null, rec = null, sm = false, pick = false, loading = false } = {}) {
  const h = (sm ? 120 : 176) + 24;
  if (loading || !points || !points.length) {
    return `<div class="pchart${sm ? ' sm' : ''} loading" style="height:${h}px" role="img" aria-label="Считаю план"><span class="pulse"></span><span class="t14 muted">Считаю план…</span></div>`;
  }
  const label = `Шанс сдать в зависимости от минут в день: ${[15, 30, 60, 120, 240, 450].map((m) => `${fmtMin(m)} — ${pct(points[GRID.indexOf(m)]?.p)}%`).join(', ')}`;
  return slot('p', { points, you, rec, sm, pick }, `pchart${sm ? ' sm' : ''}" role="img" aria-label="${esc(label)}`, h);
}

const NS = 'http://www.w3.org/2000/svg';
function drawP(el, W, d) {
  const H = d.sm ? 120 : 176, PT = 28, PB = 8, PL = 8, PR = 20;
  const pw = W - PL - PR;
  const x = (fi) => PL + (fi / (GRID.length - 1)) * pw;
  const y = (p) => PT + (1 - Math.max(0, Math.min(1, p))) * (H - PT - PB);
  const pts = d.points;
  const line = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(q.p).toFixed(1)}`).join(' ');
  const band = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(q.hi ?? q.p).toFixed(1)}`).join(' ')
    + ' ' + pts.slice().reverse().map((q, k) => `L${x(pts.length - 1 - k).toFixed(1)} ${y(q.lo ?? q.p).toFixed(1)}`).join(' ') + ' Z';
  const grid = [0.5, 0.9].map((v) => `<line x1="${PL}" x2="${W - PR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1" stroke-dasharray="4 4"/>
    <text x="${PL}" y="${y(v) - 6}" class="ax">${Math.round(v * 100)}%</text>`).join('');
  const xl = GRID.map((m, i) => (XLAB[m] ? `<text x="${x(i)}" y="${H + 18}" class="ax" text-anchor="${i === GRID.length - 1 ? 'end' : 'middle'}" ${i === GRID.length - 1 ? `dx="${PR - 4}"` : ''}>${XLAB[m]}</text>` : '')).join('');
  // markers
  let marks = '';
  const same = d.you != null && d.rec != null && Math.abs(gridPos(d.you) - gridPos(d.rec)) < 0.05;
  const anchorFor = (px, w) => (px - w / 2 < 0 ? ['start', -6] : px + w / 2 > W ? ['end', 6] : ['middle', 0]);
  const lbl = (px, py, text, cls, below = false) => {
    const w = text.length * 7.2;
    const [a, dx] = anchorFor(px, w);
    return `<text x="${px + dx}" y="${below ? py + 26 : py - 16}" class="${cls}" text-anchor="${a}">${text}</text>`;
  };
  if (d.rec != null) {
    const fi = gridPos(d.rec), px = x(fi), py = y(curveAt(pts, fi).p);
    marks += `<circle cx="${px}" cy="${py}" r="10" fill="none" stroke="var(--acc)" stroke-opacity=".4" stroke-width="4"/><circle cx="${px}" cy="${py}" r="8" fill="var(--acc)"/>`
      + lbl(px, py, same ? 'вы · рекомендуем' : 'рекомендуем', 'mk acc');
  }
  if (d.you != null && !same) {
    const fi = gridPos(d.you), px = x(fi), py = y(curveAt(pts, fi).p);
    const near = d.rec != null && Math.abs(x(gridPos(d.rec)) - px) < 96;
    marks += `<circle cx="${px}" cy="${py}" r="6" fill="var(--text)" stroke="var(--bg)" stroke-width="2"/>` + lbl(px, py, 'вы', 'mk', near);
  }
  el.innerHTML = `<svg width="${W}" height="${H + 24}" viewBox="0 0 ${W} ${H + 24}" aria-hidden="true">
    ${grid}<path d="${band}" fill="var(--acc)" fill-opacity=".08"/>
    <path d="${line}" fill="none" stroke="var(--acc)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    ${xl}<line class="guide" x1="0" x2="0" y1="${PT - 8}" y2="${H}" stroke="var(--dash)" stroke-width="1" visibility="hidden"/>${marks}</svg>
    <span class="chip tip" hidden></span>`;
  // touch / drag: guide + chip «45 мин → 81%»; pick: nearest grid point
  const svg = el.firstElementChild, guide = svg.querySelector('.guide'), tip = el.querySelector('.tip');
  const nearest = (ev) => {
    const r = svg.getBoundingClientRect();
    return Math.max(0, Math.min(GRID.length - 1, Math.round(((ev.clientX - r.left - PL) / pw) * (GRID.length - 1))));
  };
  const show = (i) => {
    const px = x(i);
    guide.setAttribute('x1', px); guide.setAttribute('x2', px); guide.setAttribute('visibility', 'visible');
    tip.textContent = `${fmtMin(GRID[i])} → ${pct(pts[i].p)}%`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(W - tw, px - tw / 2))}px`;
  };
  const hide = () => { guide.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  let down = false;
  svg.addEventListener('pointerdown', (ev) => { down = true; show(nearest(ev)); });
  svg.addEventListener('pointermove', (ev) => { if (down || ev.pointerType === 'mouse') show(nearest(ev)); });
  svg.addEventListener('pointerleave', () => { if (!down) hide(); });
  svg.addEventListener('pointercancel', () => { down = false; hide(); });
  svg.addEventListener('pointerup', (ev) => {
    down = false;
    const i = nearest(ev);
    if (d.pick) el.dispatchEvent(new CustomEvent('chartpick', { bubbles: true, detail: { m: GRID[i] } }));
    setTimeout(hide, 1200);
  });
  if (d.pick) svg.style.cursor = 'pointer';
}

// --------------------------------------------------------------- .nring --
// norm ring 88×88: spent / norm minutes; done → full ring and a check
export function nring({ spent = 0, norm = 0, done = false }) {
  const r = 40, c = 2 * Math.PI * r;
  const f = done ? 1 : norm > 0 ? Math.max(0, Math.min(1, spent / norm)) : 0;
  const arc = f >= 1 ? `<circle cx="44" cy="44" r="${r}" fill="none" stroke="var(--acc)" stroke-width="8"/>` : f > 0 ? `<circle cx="44" cy="44" r="${r}" fill="none" stroke="var(--acc)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(Math.max(0.01, f) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 44 44)"/>` : '';
  const center = done ? `<span class="nr-ok acc">${icon('check')}</span>`
    : `<span class="t20 num">${Math.floor(spent)}</span><span class="t12 muted">из ${Math.round(norm)} мин</span>`;
  return `<div class="nring" role="img" aria-label="${done ? 'Норма выполнена' : `${Math.floor(spent)} из ${Math.round(norm)} минут нормы`}">
    <svg viewBox="0 0 88 88" aria-hidden="true"><circle cx="44" cy="44" r="${r}" fill="none" stroke="var(--line)" stroke-width="8"/>${arc}</svg>
    <span class="nr-c">${center}</span></div>`;
}

// --------------------------------------------------------------- .tiers --
// rows: [{ name, right (text), pct (0…1), state: 'done' | 'cur' | 'out' | '' }]
export function tiers(rows) {
  return `<div class="tiers">${rows.map((r) => `<div class="tr ${r.state || ''}">
    <div class="row between g12"><span class="t14 b800 row g4 tn">${r.state === 'done' ? icon('check') : ''}${esc(r.name)}</span>
      ${r.state === 'out' ? '<span class="tag">не в плане</span>' : `<span class="t12 muted num">${esc(r.right || '')}</span>`}</div>
    <div class="bar${r.state === 'out' ? ' out' : ''}"><i style="width:${r.state === 'out' ? 0 : Math.round((r.pct || 0) * 1000) / 10}%"></i></div></div>`).join('')}</div>`;
}

// -------------------------------------------------------------- .hchart --
// rows: [{ day 'YYYY-MM-DD', now, fc, lo, hi }] sorted by day (fractions)
export function hchart(rows) {
  return slot('h', { rows }, `hchart" role="img" aria-label="${esc(`История шанса сдать: ${rows.length} дней`)}`, 184);
}
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
function drawH(el, W, { rows }) {
  const H = 160, PT = 16, PB = 8, PL = 8, PR = 8;
  const dayN = (k) => { const [a, b, c] = k.split('-').map(Number); return Math.round(Date.UTC(a, b - 1, c) / 86400000); };
  const d0 = dayN(rows[0].day), d1 = Math.max(d0 + 1, dayN(rows[rows.length - 1].day));
  const x = (k) => PL + ((dayN(k) - d0) / (d1 - d0)) * (W - PL - PR);
  const y = (p) => PT + (1 - Math.max(0, Math.min(1, p))) * (H - PT - PB);
  const path = (f) => rows.map((r, i) => `${i ? 'L' : 'M'}${x(r.day).toFixed(1)} ${y(f(r)).toFixed(1)}`).join(' ');
  const band = path((r) => r.hi) + ' ' + rows.slice().reverse().map((r) => `L${x(r.day).toFixed(1)} ${y(r.lo).toFixed(1)}`).join(' ') + ' Z';
  const grid = [0.5, 0.9].map((v) => `<line x1="${PL}" x2="${W - PR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-dasharray="4 4"/><text x="${PL}" y="${y(v) - 6}" class="ax">${Math.round(v * 100)}%</text>`).join('');
  const nl = Math.min(6, rows.length), step = (rows.length - 1) / Math.max(1, nl - 1);
  const labs = [];
  for (let k = 0; k < nl; k++) {
    const r = rows[Math.round(k * step)], [, mo, dd] = r.day.split('-').map(Number);
    labs.push(`<text x="${x(r.day)}" y="${H + 18}" class="ax" text-anchor="${k === 0 ? 'start' : k === nl - 1 ? 'end' : 'middle'}">${dd} ${MON[mo - 1]}</text>`);
  }
  const dots = rows.length === 1 ? `<circle cx="${x(rows[0].day)}" cy="${y(rows[0].fc)}" r="4" fill="var(--acc)"/>` : '';
  el.innerHTML = `<svg width="${W}" height="${H + 24}" viewBox="0 0 ${W} ${H + 24}" aria-hidden="true">${grid}
    <path d="${band}" fill="var(--acc)" fill-opacity=".10"/>
    <path d="${path((r) => r.now)}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="6 4" stroke-linejoin="round"/>
    <path d="${path((r) => r.fc)}" fill="none" stroke="var(--acc)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}${labs.join('')}</svg>`;
}

// --------------------------------------------------------------- .calib --
// bins: model.calibrationBins().bins → pairs «ожидали» (outline) / «получили» (amber)
export function calib(bins) {
  const names = ['< 50', '50–70', '70–85', '85–95', '> 95'];
  return `<div class="calib" role="img" aria-label="${esc(`Калибровка: ${bins.map((b, k) => `${names[k]}% — ожидали ${Math.round(b.exp * 100)}%, получили ${Math.round(b.got * 100)}%`).join('; ')}`)}">
    <div class="cb-area">${bins.map((b) => `<div class="cb-g${b.faint ? ' faint' : ''}${b.n ? '' : ' empty'}"><span class="t12 dim num">n = ${Math.round(b.n)}</span>
      <div class="cb-bars"><i class="exp" style="height:${b.n ? Math.round(b.exp * 100) : 0}%"></i><i class="got" style="height:${b.n ? Math.round(b.got * 100) : 0}%"></i></div></div>`).join('')}</div>
    <div class="cb-x">${names.map((n) => `<span class="t12 dim">${n}</span>`).join('')}</div>
    <div class="row g16 t12 muted cb-leg"><span class="row g8"><i class="exp"></i>ожидали</span><span class="row g8"><i class="got"></i>получили</span></div></div>`;
}

// ---------------------------------------------------------------- .days --
// cells: [{ key, num, min (text), state: 'done' | 'part' | 'miss' | 'plan' | 'off' | 'exam' | 'empty', frac, today, examMark }]
export function days(cells) {
  const head = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => `<span class="t12 dim">${d}</span>`).join('');
  const arc = (f) => {
    const r = 9, c = 2 * Math.PI * r;
    return `<svg class="arc" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="${r}" fill="none" stroke="var(--line)" stroke-width="3"/><circle cx="12" cy="12" r="${r}" fill="none" stroke="var(--acc)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${(Math.max(0.05, f) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 12 12)"/></svg>`;
  };
  return `<div class="days">${head}${cells.map((c) => {
    if (c.state === 'empty') return '<span class="dc empty"></span>';
    if (c.state === 'pre') return `<span class="dc pre"><span class="dn">${c.num}</span></span>`;
    const inner = c.state === 'exam' ? `<span class="dn">${c.num}</span><span class="dm">${icon('target')}</span>`
      : c.state === 'off' ? `<span class="dn">${c.num}</span><span class="dm">вых</span>`
        : `<span class="dn">${c.num}</span><span class="dm">${c.state === 'done' ? icon('check') : ''}${esc(c.min)}</span>${c.state === 'part' ? arc(c.frac) : ''}${c.examMark ? `<span class="dx">${icon('timer')}</span>` : ''}`;
    return `<button class="dc ${c.state}${c.today ? ' today' : ''}" type="button" data-day="${c.key}" aria-label="${esc(c.aria || c.key)}">${inner}</button>`;
  }).join('')}</div>`;
}

// ------------------------------------------------------------- phases --
// learn / consolidation segments in proportion to days; texts under the bar
export function phases({ learnDays, K, learnText, consText, examText }) {
  const tot = Math.max(1, learnDays + K);
  return `<div class="stack g8"><div class="row g8"><div class="phases grow">
      ${learnDays > 0 ? `<i class="ph-l" style="flex:${learnDays / tot}"></i>` : ''}${K > 0 ? `<i class="ph-c" style="flex:${K / tot}"></i>` : ''}</div>
      <span class="acc ph-flag">${icon('target')}</span></div>
    <div class="row between g12" style="flex-wrap:wrap; align-items:flex-start">
      <span class="stack"><span class="t14 b800">${esc(learnText)}</span>${consText ? `<span class="t14 muted">${esc(consText)}</span>` : ''}</span>
      <span class="t14 b800 acc" style="white-space:nowrap">${esc(examText)}</span></div></div>`;
}

// -------------------------------------------------------- time bars (v1 .chart) --
// rows: [{ label, min, norm }] — minutes a day with the day's norm (thin --dash mark)
export function timeBars(rows) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.min, r.norm || 0)));
  return `<div class="chart tb">${rows.map((r) => `<div><span class="t12 b800 num" style="color:var(--muted)">${r.min ? Math.round(r.min) : ''}</span>
    <span class="tb-col"><i class="${r.min ? '' : 'zero'}" style="height:${r.min ? Math.max(2, (r.min / max) * 80) : 2}px"></i>${r.norm ? `<b style="bottom:${(r.norm / max) * 80}px"></b>` : ''}</span><span>${esc(r.label)}</span></div>`).join('')}</div>`;
}
