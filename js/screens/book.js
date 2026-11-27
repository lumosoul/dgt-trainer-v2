// «Учебник» (6.10): textbook and summary chapters, reader with audio, signs reference.
import { D, loadBook } from '../data.js';
import { S, setRead } from '../store.js';
import { icon } from '../icons.js';
import { esc, $, $$, openModal, closeModal, pl } from '../util.js';
import { tx } from '../lang.js';
import { head, top, chapterTile, signImg } from '../ui.js';
import { startCards } from './run.js';

let tab = 'theory';
let query = '';

const BOOK_ORDER = () => [...D.core.chapters.filter((c) => c.id !== 'reform').sort((a, b) => a.n - b.n), D.chapter.get('reform')].filter(Boolean);

function readStatus(key) {
  const r = S.read[key];
  const pct = r ? r[0] : 0;
  if (pct >= 95) return { pct: 1, html: `<span class="status acc">${icon('check')}Прочитано</span>` };
  if (pct > 0) return { pct: pct / 100, html: `<span class="status">${pct}%</span>` };
  return { pct: 0, html: '<span class="status dim">Не начато</span>' };
}

function chapterRow(c, kind) {
  const st = readStatus(`${kind}:${c.id}`);
  const audio = kind === 'theory' && c.audio;
  return `<a class="item" href="#read/${kind}/${c.id}" style="align-items:flex-start">${chapterTile(c)}
    <span class="grow stack"><span class="t16 b800">${tx(c.t)}</span>
      <span class="row g12" style="margin-top:8px"><span class="bar thin grow"><i style="width:${st.pct * 100}%"></i></span>${st.html}
      <span style="flex:none; width:16px; height:16px; color:var(--dim)" ${audio ? 'aria-label="Есть аудиоурок"' : 'aria-hidden="true"'}>${audio ? icon('headphones') : ''}</span></span></span></a>`;
}

function signsTab() {
  const q = query.trim().toLowerCase();
  const groups = D.core.signGroups.map((g) => {
    const cards = g.cards.map((id) => D.card.get(id)).filter((c) => !q || c.code.toLowerCase().includes(q) || c.n[0].toLowerCase().includes(q) || c.n[1].toLowerCase().includes(q));
    if (!cards.length) return '';
    return `<section class="stack g12"><div class="section-h"><h2 class="t18">${tx(g.t)}</h2><span class="t14 muted">${cards.length}</span></div>
      <div class="sgrid">${cards.map((c) => `<button class="scell" type="button" data-sign="${esc(c.id)}"><img src="${esc(c.img)}" alt="" loading="lazy"><span>${esc(/^(MK|OF)-/.test(c.code) ? c.n[1] : c.code)}</span></button>`).join('')}</div></section>`;
  }).join('');
  return `<label class="field"><span class="row g8" style="position:relative"><span style="position:absolute; left:16px; width:20px; height:20px; color:var(--dim)">${icon('search')}</span>
    <input class="input" id="sign-q" type="search" placeholder="Код или название: R-301, stop, обгон" value="${esc(query)}" style="padding-left:48px" autocomplete="off"></span></label>
    <div class="stack g24" id="sign-list">${groups || '<div class="empty t14">Ничего не найдено</div>'}</div>`;
}

function html() {
  const chs = BOOK_ORDER();
  const nAudio = chs.filter((c) => c.audio).length;
  const tabs = `<div class="tabs" role="tablist">
    <button role="tab" type="button" data-tab="theory" aria-selected="${tab === 'theory'}">Учебник</button>
    <button role="tab" type="button" data-tab="summary" aria-selected="${tab === 'summary'}">Конспект</button>
    <button role="tab" type="button" data-tab="signs" aria-selected="${tab === 'signs'}">Знаки</button></div>`;
  const body = tab === 'theory' ? `<div class="list">${chs.map((c) => chapterRow(c, 'theory')).join('')}</div>`
    : tab === 'summary' ? `<div class="list">${chs.filter((c) => c.sum).map((c) => chapterRow(c, 'summary')).join('')}</div>`
      : signsTab();
  return `${head({ title: 'Учебник', sub: `${chs.length - 1} глав · реформа 2026 · конспект · ${pl(nAudio, ['аудиоурок', 'аудиоурока', 'аудиоуроков'])}`, body: tabs })}
    <div class="wrap page stack g24" style="padding-top:24px">${body}</div>`;
}

export function openSign(id) {
  const c = D.card.get(id);
  if (!c) return;
  const g = D.core.signGroups.find((x) => x.id === c.g);
  const m = openModal(`<div class="stack g16" style="align-items:center; text-align:center">
    ${signImg(c, 160)}
    <span class="t14 dim">${esc(/^(MK|OF)-/.test(c.code) ? '' : c.code)}</span>
    <span class="t20">${tx(c.n)}</span>
    ${c.ds[0] ? `<p class="t16 b600" style="text-align:left">${tx(c.ds)}</p>` : ''}
    ${g ? `<button class="btn primary wide" type="button" data-train>Тренировать: ${esc(g.t[1])}</button>` : ''}</div>`, { label: c.n[1] });
  m.querySelector('[data-train]')?.addEventListener('click', () => { closeModal(); startCards(g.cards, { title: g.t[1], size: 20, kind: 'topics' }); });
}

export function screen(t) {
  if (t === 'theory' || t === 'summary' || t === 'signs') tab = t;
  return {
    nav: 'book', title: 'Учебник', html: html(),
    mount(root) {
      root.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tab]');
        if (b) { tab = b.dataset.tab; history.replaceState(null, '', '#book/' + tab); root.innerHTML = html(); return; }
        const s = e.target.closest('[data-sign]');
        if (s) openSign(s.dataset.sign);
      });
      root.addEventListener('input', (e) => {
        if (e.target.id !== 'sign-q') return;
        query = e.target.value;
        const list = $('#sign-list', root);
        const tmp = document.createElement('div');
        tmp.innerHTML = signsTab();
        list.innerHTML = tmp.querySelector('#sign-list').innerHTML;
      });
    },
  };
}

// --------------------------------------------------------------- reader --
function player(src) {
  return `<div class="player" id="player"><button class="play" type="button" data-play aria-label="Слушать">${icon('play')}</button>
    <div class="grow stack g4"><span class="t14 b700">Аудиоурок</span><input type="range" min="0" max="1000" value="0" data-seek aria-label="Позиция"></div>
    <span class="t12 muted num" data-time style="flex:none; min-width:76px; text-align:right">0:00</span>
    <button class="spd" type="button" data-speed>1×</button><audio preload="none" src="${esc(src)}"></audio></div>`;
}

export async function readScreen(kind, slug, sid) {
  const c = D.chapter.get(slug);
  if (!c) { location.replace('#book'); return null; }
  let data;
  try { data = await loadBook(kind, slug); } catch { return { title: c.t[1], html: `${top({ title: c.t[1], href: 'book' })}<div class="wrap page"><div class="empty t16">Глава недоступна без интернета. Подключитесь один раз, чтобы загрузить её.</div></div>` }; }
  const list = kind === 'summary' ? BOOK_ORDER().filter((x) => x.sum) : BOOK_ORDER();
  const idx = list.findIndex((x) => x.id === slug);
  const prev = list[idx - 1], next = list[idx + 1];
  const key = `${kind}:${slug}`;
  const html = `${top({ title: slug === 'reform' ? 'Реформа 2026' : slug === 'spain-road-signs' ? 'Знаки Испании' : `Глава ${c.n}`, sub: kind === 'summary' ? `Конспект · ${c.t[1]}` : c.t[1], href: `book/${kind}` })}
    <div class="wrap page stack g16" style="padding-top:8px; padding-bottom:32px">
      <h1 class="t28">${tx(c.t)}</h1>
      ${kind === 'theory' && c.audio ? player(c.audio) : ''}
      ${data.toc?.length ? `<button class="btn soft" type="button" data-toc style="align-self:flex-start">${icon('list')}Содержание</button>` : ''}
      <article class="read" id="article">${data.html}</article>
      <div class="row g12">${prev ? `<a class="btn soft grow" href="#read/${kind}/${prev.id}">${icon('back')}Назад</a>` : '<span class="grow"></span>'}
        ${next ? `<a class="btn primary grow" href="#read/${kind}/${next.id}" style="margin-bottom:4px">Дальше${icon('arrow')}</a>` : ''}</div>
    </div>`;
  let onScroll;
  return {
    title: c.t[1], html, keepScroll: true,
    mount(root) {
      const art = $('#article', root);
      $$('table', art).forEach((t) => { const w = document.createElement('div'); w.className = 'tbl'; t.replaceWith(w); w.appendChild(t); });
      // position: a paragraph from «Почему так?», else where the reader stopped
      if (sid) {
        const el = art.querySelector(`[data-t="${CSS.escape(sid)}"]`);
        if (el) { el.classList.add('hl'); requestAnimationFrame(() => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 120)); }
      } else {
        const r = S.read[key];
        window.scrollTo(0, r ? r[1] : 0);
      }
      let t = null;
      onScroll = () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const h = document.documentElement.scrollHeight - window.innerHeight;
          const pct = h > 0 ? (window.scrollY / h) * 100 : 100;
          setRead(key, Math.min(100, pct), window.scrollY);
        }, 400);
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      root.addEventListener('click', (e) => {
        if (e.target.closest('[data-toc]')) {
          const m = openModal(`<div class="stack g12"><h2 class="t22">Содержание</h2><div class="list">${data.toc.filter((x) => x.l <= 3).map((x) =>
            `<button class="item" type="button" data-goto="${esc(x.id)}" style="padding:12px 16px; ${x.l === 3 ? 'padding-left:32px' : ''}"><span class="grow t14 b700">${tx(x.t)}</span></button>`).join('')}</div></div>`, { label: 'Содержание' });
          m.addEventListener('click', (ev) => {
            const g = ev.target.closest('[data-goto]');
            if (!g) return;
            closeModal();
            const el = document.getElementById(g.dataset.goto);
            if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 72);
          });
        }
      });
      const p = $('#player', root);
      if (p) {
        const a = $('audio', p), btn = $('[data-play]', p), seek = $('[data-seek]', p), time = $('[data-time]', p), spd = $('[data-speed]', p);
        const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
        const speeds = [1, 1.25, 1.5, 0.75];
        btn.addEventListener('click', () => { if (a.paused) a.play().catch(() => {}); else a.pause(); });
        a.addEventListener('play', () => { btn.innerHTML = icon('pause'); btn.setAttribute('aria-label', 'Пауза'); });
        a.addEventListener('pause', () => { btn.innerHTML = icon('play'); btn.setAttribute('aria-label', 'Слушать'); });
        a.addEventListener('timeupdate', () => { if (a.duration) { seek.value = Math.round((a.currentTime / a.duration) * 1000); time.textContent = `${fmt(a.currentTime)} / ${fmt(a.duration)}`; } });
        seek.addEventListener('input', () => { if (a.duration) a.currentTime = (seek.value / 1000) * a.duration; });
        spd.addEventListener('click', () => { const i = (speeds.indexOf(a.playbackRate) + 1) % speeds.length; a.playbackRate = speeds[i]; spd.textContent = `${speeds[i]}×`; });
      }
    },
    unmount() { window.removeEventListener('scroll', onScroll); },
  };
}
