// Progress transfer (V2 10.9): animated QR codes with a fountain code (offline, v1 coder unchanged), file, GitHub Gist sync.
// v2 names: file dgt-adaptive-YYYY-MM-DD.dgt (.json without gzip), Gist file dgt-adaptive-progress.json «DGT Adaptive
// progress» — v1 and v2 never share a file. Opened / received data is recognised (store.acceptData): v2 → merge,
// classic v1 → import, anything else → «Это не файл прогресса DGT Адаптив или классической версии».
import { S, exportState, acceptData, mergeState, setSetting } from './store.js';
import { nowMin, dayKey } from './util.js';

// ------------------------------------------------------------ packing --
async function gzip(bytes) {
  if (!('CompressionStream' in window)) return { z: 0, bytes };
  const out = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return { z: 1, bytes: new Uint8Array(out) };
}
async function gunzip(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
export async function packState() {
  const json = new TextEncoder().encode(JSON.stringify(exportState()));
  return gzip(json);
}
export async function unpackState(bytes, z) {
  const raw = z ? await gunzip(bytes) : bytes;
  return JSON.parse(new TextDecoder().decode(raw));
}

// ------------------------------------------------------- fountain code --
// Frame: 'DG' | ver 1 | z | session(2) | K(2) | len(4) | seed(4) | payload(B)
const B = 360;           // bytes per block: QR version ~15 at level L stays easy to scan
const HDR = 16;

function prng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function blocksFor(seed, K) {
  if (seed < K) return [seed];                        // systematic part: plain blocks first
  const r = prng(seed);                               // repair frames: each block with probability 1/2
  const ids = [];
  for (let i = 0; i < K; i++) if (r() < 0.5) ids.push(i);
  if (!ids.length) ids.push(Math.floor(r() * K));
  return ids;
}

export function encoder(bytes, z) {
  const K = Math.max(1, Math.ceil(bytes.length / B));
  const session = Math.floor(Math.random() * 65535);
  const block = (i) => { const b = new Uint8Array(B); b.set(bytes.subarray(i * B, Math.min(bytes.length, (i + 1) * B))); return b; };
  const cache = Array.from({ length: K }, (_, i) => block(i));
  let seed = 0;
  return {
    K,
    next() {
      const s = seed++;
      const ids = blocksFor(s, K);
      const data = new Uint8Array(B);
      for (const i of ids) { const b = cache[i]; for (let k = 0; k < B; k++) data[k] ^= b[k]; }
      const f = new Uint8Array(HDR + B);
      const dv = new DataView(f.buffer);
      f[0] = 68; f[1] = 71; f[2] = 1; f[3] = z;
      dv.setUint16(4, session); dv.setUint16(6, K); dv.setUint32(8, bytes.length); dv.setUint32(12, s);
      f.set(data, HDR);
      return f;
    },
  };
}

// Gaussian elimination over GF(2): any K independent frames rebuild the data
export function decoder() {
  let K = 0, len = 0, z = 0, session = -1;
  let piv = [], got = 0;
  const seen = new Set();
  function reset(f, dv) { session = dv.getUint16(4); K = dv.getUint16(6); len = dv.getUint32(8); z = f[3]; piv = new Array(K); got = 0; seen.clear(); }
  function insert(mask, data) {
    for (let c = 0; c < K; c++) {
      if (!mask[c]) continue;
      const p = piv[c];
      if (!p) { piv[c] = { mask, data }; got++; return; }
      for (let k = c; k < K; k++) mask[k] ^= p.mask[k];
      for (let k = 0; k < B; k++) data[k] ^= p.data[k];
    }
  }
  return {
    push(frame) {
      if (frame.length < HDR + B || frame[0] !== 68 || frame[1] !== 71) return false;
      const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      if (dv.getUint16(4) !== session) reset(frame, dv);
      const seed = dv.getUint32(12);
      if (seen.has(seed) || got === K) return true;
      seen.add(seed);
      const mask = new Uint8Array(K);
      for (const i of blocksFor(seed, K)) mask[i] = 1;
      insert(mask, frame.slice(HDR, HDR + B));
      return true;
    },
    get progress() { return K ? got / K : 0; },
    get done() { return K > 0 && got === K; },
    result() {
      for (let c = K - 1; c >= 0; c--) {               // back substitution
        const p = piv[c];
        for (let k = c + 1; k < K; k++) if (p.mask[k]) { const q = piv[k]; for (let b = 0; b < B; b++) p.data[b] ^= q.data[b]; p.mask[k] = 0; }
      }
      const out = new Uint8Array(K * B);
      for (let c = 0; c < K; c++) out.set(piv[c].data, c * B);
      return { bytes: out.subarray(0, len), z };
    },
  };
}

// --------------------------------------------------------------- QR draw --
let qrLib = null;
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
async function qr() {
  if (!qrLib) { await loadScript('vendor/qrcode.js'); qrLib = window.qrcode; }
  return qrLib;
}
export async function drawFrame(canvas, bytes) {
  const lib = await qr();
  const q = lib(0, 'L');
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  q.addData(s, 'Byte');
  q.make();
  const n = q.getModuleCount(), quiet = 2, size = n + quiet * 2;
  if (canvas.width !== size) { canvas.width = size; canvas.height = size; }
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) ctx.fillRect(c + quiet, r + quiet, 1, 1);
}

// -------------------------------------------------------------- scanning --
let jsqr = null;
export async function scanner(video, onFrame) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  await video.play();
  // jsQR everywhere: the built-in BarcodeDetector returns text and can corrupt binary frames
  const detector = null;
  if (!jsqr) { await loadScript('vendor/jsQR.js'); jsqr = window.jsQR; }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stop = false;
  const loop = async () => {
    if (stop) return;
    try {
      if (detector) {
        const codes = await detector.detect(video);
        for (const c of codes) if (c.rawValue) onFrame(latin1(c.rawValue));
      } else if (video.videoWidth) {
        const w = Math.min(960, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
        canvas.width = w; canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const res = jsqr(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (res?.binaryData) onFrame(new Uint8Array(res.binaryData));
      }
    } catch { /* keep scanning */ }
    setTimeout(loop, 60);
  };
  loop();
  return () => { stop = true; stream.getTracks().forEach((t) => t.stop()); };
}
function latin1(s) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; }

// ------------------------------------------------------------------ file --
export async function saveFile() {
  const { bytes, z } = await packState();
  const blob = new Blob([bytes], { type: z ? 'application/gzip' : 'application/json' });
  const name = `dgt-adaptive-${dayKey()}.${z ? 'dgt' : 'json'}`;
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Прогресс DGT Адаптив' }); setSetting('backupAt', nowMin()); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancel'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  setSetting('backupAt', nowMin());
  return 'saved';
}
// Opens a progress file of v2 (merge) or of the classic version (import). Returns the number of changes;
// openFileResult() gives the full { kind: 'v2' | 'v1', changed, cards?, qs?, runs? }.
export async function openFileResult(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const gz = buf[0] === 0x1f && buf[1] === 0x8b;
  let data;
  try { data = await unpackState(buf, gz ? 1 : 0); } catch { throw new Error('Это не файл прогресса DGT Адаптив или классической версии'); }
  return acceptData(data);
}
export async function openFile(file) { return (await openFileResult(file)).changed; }

// ------------------------------------------------------------------ gist --
const API = 'https://api.github.com';
const FILE = 'dgt-adaptive-progress.json';
const DESCRIPTION = 'DGT Adaptive progress';
async function gh(path, token, opts = {}) {
  const r = await fetch(API + path, { ...opts, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(r.status === 401 ? 'Ключ не подходит' : `GitHub ответил ${r.status}`);
  return r.json();
}
export async function gistConnect(token, id = null) {
  if (!id) {
    const list = await gh('/gists?per_page=100', token);
    const found = list.find((g) => g.files && g.files[FILE]);
    if (found) id = found.id;
    else {
      const g = await gh('/gists', token, { method: 'POST', body: JSON.stringify({ description: DESCRIPTION, public: false, files: { [FILE]: { content: JSON.stringify(exportState()) } } }) });
      id = g.id;
    }
  }
  setSetting('gist', { token, id, at: 0 });
  return gistSync();
}
export async function gistSync() {
  const g = S.set.gist;
  if (!g?.token || !g?.id || !navigator.onLine) return null;
  const data = await gh(`/gists/${g.id}`, g.token);
  const f = data.files?.[FILE];
  let changed = 0;
  if (f) {
    let content = f.content;
    if (f.truncated && f.raw_url) content = await (await fetch(f.raw_url)).text();
    try { changed = mergeState(JSON.parse(content)); } catch { /* empty or foreign file */ }
  }
  await gh(`/gists/${g.id}`, g.token, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(exportState()) } } }) });
  setSetting('gist', { ...g, at: nowMin() });
  return changed;
}
