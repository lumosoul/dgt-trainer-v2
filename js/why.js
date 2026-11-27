// «Почему так?» (7): the textbook paragraph behind a card or a bank question.
import { D, paragraph, loadQuestions } from './data.js';
import { openModal, closeModal, esc } from './util.js';
import { tx } from './lang.js';
import { icon } from './icons.js';
import { level, LEVELS } from './srs.js';
import { signImg } from './ui.js';

async function quotes(pids) {
  const out = [];
  for (const pid of pids) {
    if (!pid || pid.startsWith('q:')) continue;
    const p = await paragraph(pid);
    if (!p) continue;
    const ch = D.chapter.get(p.slug);
    out.push(`<div class="stack g8">
      <span class="t12 dim">${p.kind === 'summary' ? 'Конспект' : p.slug === 'reform' ? 'Пособие по реформе' : 'Учебник'} · ${esc(ch ? ch.t[1] : '')}</span>
      <div class="quote read">${p.html}</div>
      <a class="link" href="#read/${p.kind}/${p.slug}/${p.sid}" data-close>Открыть главу${icon('chev')}</a></div>`);
    if (out.length >= 2) break;
  }
  return out.join('');
}

export async function whyCard(card) {
  let head;
  if (card.k === 'sg') {
    head = `<div class="row g16" style="align-items:flex-start">${signImg(card, 72)}<div class="stack g4 grow">
      <span class="t12 dim">${esc(card.code.startsWith('MK-') || card.code.startsWith('OF-') ? '' : card.code)}</span>
      <span class="t18">${tx(card.n)}</span>${card.ds[0] ? `<span class="t14">${tx(card.ds)}</span>` : ''}</div></div>`;
  } else {
    head = `<div class="stack g8"><span class="t16 b800">${tx(card.q)}</span>
      <span class="t18 acc">${tx(card.a)}</span>${card.x ? `<span class="t14 muted">${tx(card.x)}</span>` : ''}</div>`;
  }
  const m = openModal(`<div class="stack g16"><h2 class="t22">Почему так?</h2>${head}<div class="stack g16" id="why-q"><span class="t14 dim">Загружаю абзац учебника…</span></div></div>`, { label: 'Почему так?' });
  const src = card.k === 'sg' ? [] : card.src;
  const q = await quotes(src);
  const box = m.querySelector('#why-q');
  if (box) box.innerHTML = q || (card.k === 'sg' ? '' : '<span class="t14 dim">Этот факт взят из ответа вопроса экзамена.</span>');
  bindClose(m);
}

export async function whyQuestion(qid) {
  await loadQuestions();
  const q = D.q.get(qid);
  if (!q) return;
  const cards = (q.c || []).map((id) => D.card.get(id)).filter(Boolean);
  const m = openModal(`<div class="stack g16"><h2 class="t22">Почему так?</h2>
    <div class="stack g8"><span class="t12 dim">Правильный ответ</span><span class="t16 b800 ok-t">${tx(q.o[q.a])}</span></div>
    <div class="stack g16" id="why-q"><span class="t14 dim">Загружаю абзац учебника…</span></div>
    ${cards.length ? `<div class="stack g8"><span class="t12 dim">Карточки тренажёра по этому вопросу</span>
      ${cards.map((c) => `<div class="item" style="padding:12px 16px">${c.k === 'sg' ? signImg(c, 40) : ''}<span class="grow stack">
        <span class="t14 b700">${tx(c.k === 'sg' ? c.n : c.q)}</span>${c.k === 'sg' ? '' : `<span class="t14 acc">${tx(c.a)}</span>`}</span>
        <span class="t12 dim" style="flex:none">${LEVELS[level(c.id)]}</span></div>`).join('')}</div>` : ''}
  </div>`, { label: 'Почему так?' });
  const box = m.querySelector('#why-q');
  const html = await quotes(q.p || []);
  if (box) box.innerHTML = html || '<span class="t14 dim">Для этого вопроса в учебнике нет отдельного абзаца.</span>';
  bindClose(m);
}

function bindClose(m) {
  m.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => closeModal()));
}
