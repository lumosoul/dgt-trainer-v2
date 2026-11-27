// Pure math for the shared engine (v2 «Адаптив» and v3 «Интенсив» ship this file byte-identically).
// No DOM or other browser APIs: imports nothing, runs unchanged in Node (`node --test`) and in the browser.
// rng / shuffle / hashStr / clamp are moved here from v1 util.js without changes (util.js re-exports them).

// ------------------------------------------------------------------ v1 helpers --
// Deterministic PRNG (xorshift32) for reproducible shuffles. Returns () => [0, 1).
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
// Fisher–Yates on a copy.
export function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// FNV-1a 32-bit hash of a string → unsigned int (seed for rng).
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ------------------------------------------------------------------- logistic --
export const sigmoid = (x) => (x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x)));
export const logit = (p) => Math.log(p / (1 - p));

// -------------------------------------------------------------- special funcs --
// ln Γ(x): Lanczos approximation, g = 7, 9 coefficients (|rel. error| < 1e-15 for x > 0).
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
const LN_SQRT_2PI = 0.5 * Math.log(2 * Math.PI);
export function lnGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);   // reflection
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return LN_SQRT_2PI + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
export const lnBeta = (a, b) => lnGamma(a) + lnGamma(b) - lnGamma(a + b);
export const lnChoose = (n, k) => lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1);

// Continued fraction for the incomplete beta (modified Lentz, ≤ 300 iterations, eps 1e-14).
function betaCF(x, a, b) {
  const TINY = 1e-300, EPS = 1e-14;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
// Regularized incomplete beta I_x(a, b) ∈ [0, 1]; symmetry I_x(a,b) = 1 − I_{1−x}(b,a) for x > (a+1)/(a+b+2).
export function betaInc(x, a, b) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const lnFront = a * Math.log(x) + b * Math.log1p(-x) - lnBeta(a, b);
  if (x < (a + 1) / (a + b + 2)) return Math.exp(lnFront) * betaCF(x, a, b) / a;
  return 1 - Math.exp(lnFront) * betaCF(1 - x, b, a) / b;
}
// Quantile of Beta(a, b): x with I_x(a, b) = q. Bisection on [0, 1], 60 steps (x to ≈ 1e-18); when the root lies
// below 2^-60 (tiny a) or above 1 − 2^-60 (tiny b), a second bisection on ln x / ln(1 − x) finishes it.
export function betaQuantile(q, a, b) {
  if (q <= 0) return 0;
  if (q >= 1) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (betaInc(mid, a, b) < q) lo = mid; else hi = mid;
  }
  if (lo === 0) {                                   // root in (0, 2^-60]: bisect ln x ∈ [−745, ln hi]
    let l = -745, h = Math.log(hi);
    for (let i = 0; i < 80; i++) { const m = (l + h) / 2; if (betaInc(Math.exp(m), a, b) < q) l = m; else h = m; }
    return Math.exp((l + h) / 2);
  }
  if (hi === 1) {                                   // root in [1 − 2^-60, 1): bisect ln(1 − x) by symmetry
    return 1 - betaQuantile(1 - q, b, a);
  }
  return (lo + hi) / 2;
}
// P(X ≤ k), X ~ Binomial(n, p).
export function binomCdf(k, n, p) {
  if (p <= 0) return 1;
  if (p >= 1) return k >= n ? 1 : 0;
  let s = 0;
  const lp = Math.log(p), lq = Math.log1p(-p);
  for (let x = 0; x <= Math.min(k, n); x++) s += Math.exp(lnChoose(n, x) + x * lp + (n - x) * lq);
  return Math.min(1, s);
}
// P(X ≤ k), X ~ BetaBinomial(n, a, b).
export function betaBinomCdf(k, n, a, b) {
  let s = 0;
  const base = lnBeta(a, b);
  for (let x = 0; x <= Math.min(k, n); x++) s += Math.exp(lnChoose(n, x) + lnBeta(x + a, n - x + b) - base);
  return Math.min(1, s);
}

// ------------------------------------------------------------------ statistics --
export function sum(arr) { let s = 0; for (let i = 0; i < arr.length; i++) s += arr[i]; return s; }
// Median of numbers (copy, not in place). Empty → NaN.
export function median(arr) {
  const n = arr.length;
  if (!n) return NaN;
  const a = Array.from(arr).sort((x, y) => x - y);
  return n % 2 ? a[(n - 1) >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

// ------------------------------------------------------------------- allocation --
// Largest remainder (Hamilton) apportionment of `total` seats by `weights`.
// caps (optional): max seats per item; seats an item cannot take go to the next largest remainder
// (and, if all remainders are exhausted, round-robin by remainder order to items with room left).
// Ties: larger remainder first, then lower index. Returns Int32Array of seats.
export function largestRemainder(weights, total, caps = null) {
  const n = weights.length;
  const out = new Int32Array(n);
  let W = 0;
  for (let i = 0; i < n; i++) W += Math.max(0, weights[i]);
  if (!(W > 0) || total <= 0) return out;
  const cap = (i) => (caps ? caps[i] : Infinity);
  const rem = new Float64Array(n);
  let left = total;
  for (let i = 0; i < n; i++) {
    const exact = total * Math.max(0, weights[i]) / W;
    const fl = Math.floor(exact + 1e-12);
    out[i] = Math.min(fl, cap(i));
    rem[i] = exact - fl;
    left -= out[i];
  }
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => weights[i] > 0)
    .sort((a, b) => rem[b] - rem[a] || a - b);
  while (left > 0) {
    let gave = false;
    for (const i of order) {
      if (left <= 0) break;
      if (out[i] < cap(i)) { out[i]++; left--; gave = true; }
    }
    if (!gave) break;                                   // nobody has room: seats are lost
  }
  return out;
}
// Systematic sampling: `n` points start + k/n (start ~ U[0, 1/n)) on the cumulative weights.
// Returns Int32Array of counts per item; E[count_i] = n·w_i/Σw exactly.
export function systematicCounts(weights, n, rand = Math.random) {
  const out = new Int32Array(weights.length);
  let W = 0;
  for (const w of weights) W += Math.max(0, w);
  if (!(W > 0) || n <= 0) return out;
  const step = 1 / n;
  let u = rand() * step, cum = 0, i = 0;
  for (let k = 0; k < n; k++) {
    const pt = u + k * step;
    while (i < weights.length - 1 && cum + Math.max(0, weights[i]) / W <= pt) { cum += Math.max(0, weights[i]) / W; i++; }
    out[i]++;
  }
  return out;
}
// Weighted sampling without replacement (sequential roulette). items: array, weights: same length (≥ 0),
// k: how many; accept(item) → false skips an item (it is dropped from the pool). Deterministic for a given rand.
export function weightedSample(items, weights, k, rand = Math.random, accept = null) {
  const pool = items.map((it, i) => ({ it, w: Math.max(0, weights[i]) }));
  const out = [];
  while (out.length < k && pool.length) {
    let W = 0;
    for (const p of pool) W += p.w;
    let j;
    if (W > 0) {
      let x = rand() * W;
      for (j = 0; j < pool.length - 1; j++) { x -= pool[j].w; if (x < 0) break; }
    } else j = Math.floor(rand() * pool.length);
    const [p] = pool.splice(j, 1);
    if (!accept || accept(p.it)) out.push(p.it);
  }
  return out;
}

// -------------------------------------------------------------------- MaxHeap --
// Binary max-heap by numeric key. push(item, key), pop() → item with the largest key (ties: first pushed).
export class MaxHeap {
  constructor() { this.k = []; this.v = []; this.s = []; this.n = 0; this.seq = 0; }
  get size() { return this.n; }
  _gt(i, j) { return this.k[i] > this.k[j] || (this.k[i] === this.k[j] && this.s[i] < this.s[j]); }
  _swap(i, j) {
    [this.k[i], this.k[j]] = [this.k[j], this.k[i]];
    [this.v[i], this.v[j]] = [this.v[j], this.v[i]];
    [this.s[i], this.s[j]] = [this.s[j], this.s[i]];
  }
  push(item, key) {
    let i = this.n++;
    this.k[i] = key; this.v[i] = item; this.s[i] = this.seq++;
    while (i > 0) { const p = (i - 1) >> 1; if (!this._gt(i, p)) break; this._swap(i, p); i = p; }
  }
  peek() { return this.n ? this.v[0] : undefined; }
  peekKey() { return this.n ? this.k[0] : undefined; }
  pop() {
    if (!this.n) return undefined;
    const top = this.v[0];
    this.n--;
    if (this.n) {
      this.k[0] = this.k[this.n]; this.v[0] = this.v[this.n]; this.s[0] = this.s[this.n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.n && this._gt(l, m)) m = l;
        if (r < this.n && this._gt(r, m)) m = r;
        if (m === i) break;
        this._swap(i, m); i = m;
      }
    }
    this.k.length = this.v.length = this.s.length = this.n;
    return top;
  }
}
