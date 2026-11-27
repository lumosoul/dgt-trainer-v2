// Minimal browser shim for store.js / srs.js / util.js in Node (V2 14.1): localStorage on a Map (optional size limit
// to provoke QuotaExceededError), window / document with no-op listeners, visibilityState, location.
export class MemoryStorage {
  constructor(limit = Infinity) { this.m = new Map(); this.limit = limit; this.writes = []; }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) {
    v = String(v);
    let size = 0;
    for (const [kk, vv] of this.m) if (kk !== k) size += kk.length + vv.length;
    if (size + k.length + v.length > this.limit) { const e = new Error('quota'); e.name = 'QuotaExceededError'; e.code = 22; throw e; }
    this.writes.push(k);
    this.m.set(k, v);
  }
  removeItem(k) { this.writes.push(`-${k}`); this.m.delete(k); }
  clear() { this.m.clear(); }
}
export function installShim({ limit = Infinity, search = '' } = {}) {
  globalThis.localStorage = new MemoryStorage(limit);
  const noop = () => {};
  globalThis.window = globalThis.window || { addEventListener: noop, removeEventListener: noop };
  globalThis.document = globalThis.document || { addEventListener: noop, removeEventListener: noop, visibilityState: 'visible', querySelector: () => null };
  if (!globalThis.location) globalThis.location = { search, hash: '', protocol: 'http:' };
  return globalThis.localStorage;
}
installShim();
