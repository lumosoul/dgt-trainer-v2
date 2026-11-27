// Loads the static data built by tools/build.py and keeps indexes.

export const D = {
  core: null, cards: [], card: new Map(), questions: null, q: new Map(), dict: null,
  cardQs: new Map(), // card id -> question ids that need it
  stageOf: new Map(), // card id -> stage number
  signByCode: new Map(),
  files: null,
};

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

export async function loadCore() {
  const [core, cards] = await Promise.all([getJSON('data/core.json'), getJSON('data/cards.json')]);
  D.core = core;
  D.cards = cards;
  for (const c of cards) {
    D.card.set(c.id, c);
    D.stageOf.set(c.id, c.st);
    if (c.k === 'sg') D.signByCode.set(c.code, c);
  }
  D.chapter = new Map(core.chapters.map((c) => [c.id, c]));
  D.test = new Map(core.tests.map((t) => [t.id, t]));
  D.stage = new Map(core.stages.map((s) => [s.n, s]));
  return D;
}

let qPromise = null;
export function loadQuestions() {
  if (D.questions) return Promise.resolve(D.questions);
  qPromise ??= getJSON('data/questions.json').then((qs) => {
    D.questions = qs;
    for (const q of qs) {
      D.q.set(q.id, q);
      for (const cid of q.c || []) {
        if (!D.cardQs.has(cid)) D.cardQs.set(cid, []);
        D.cardQs.get(cid).push(q.id);
      }
    }
    return qs;
  });
  return qPromise;
}

let dPromise = null;
export function loadDict() {
  dPromise ??= getJSON('data/dict.json').then((d) => (D.dict = d)).catch(() => (D.dict = { g: [], w: {} }));
  return dPromise;
}

const bookCache = new Map();
export function loadBook(kind, slug) {
  const key = `${kind}/${slug}`;
  if (!bookCache.has(key)) bookCache.set(key, getJSON(`data/${kind === 'summary' ? 'summary' : 'theory'}/${slug}.json`));
  return bookCache.get(key);
}

export async function loadFiles() {
  D.files ??= await getJSON('data/files.json');
  return D.files;
}

// paragraph id 'theory:speed#s12' -> {kind, slug, sid}
export function parsePara(pid) {
  const m = /^(theory|summary|reform):([\w-]+)#(\w+)$/.exec(pid || '');
  if (!m) return null;
  return { kind: m[1] === 'summary' ? 'summary' : 'theory', slug: m[1] === 'reform' ? 'reform' : m[2], sid: m[3] };
}

export async function paragraph(pid) {
  const p = parsePara(pid);
  if (!p) return null;
  const book = await loadBook(p.kind, p.slug);
  const doc = new DOMParser().parseFromString(`<div>${book.html}</div>`, 'text/html');
  const el = doc.querySelector(`[data-t="${p.sid}"]`);
  if (!el) return null;
  let heading = '';
  for (let n = el; n; n = n.previousElementSibling || n.parentElement) {
    if (/^H[2-5]$/.test(n.tagName) && n !== el) { heading = n.innerHTML; break; }
    if (n.parentElement && n.parentElement.tagName === 'DIV' && !n.previousElementSibling) break;
  }
  return { ...p, html: el.tagName === 'LI' ? `<ul><li data-t="${p.sid}">${el.innerHTML}</li></ul>` : el.outerHTML, heading };
}
