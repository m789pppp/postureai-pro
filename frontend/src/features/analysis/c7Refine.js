/**
 * Side check: moves the model's C7 and tragus starting points closer to where a
 * physiotherapist would mark them, from the photo itself.
 *
 * How: a linear correction of C7 from the pose landmarks, then three steps of cascaded
 * regression (Supervised Descent Method, Xiong & De la Torre 2013) on HOG patches around
 * each point. Trained on MMD-MSD seated profile photos with markers placed by two
 * physiotherapists (Markova et al., Algorithms 2024, doi 10.3390/a17050187).
 *
 * The weights come from mlwork/refine.py; every step below matches that file, and
 * c7Refine.test.mjs checks the two give the same points on a fixed photo.
 * The assessor still checks and moves both points before a trial is saved.
 */

export const REFINE_VERSION = "c7refine-1";
export const REFINE_MODEL_URL = "/models/sidecheck-c7-v1.json";

const SW = 160;            // ear-shoulder distance in working pixels
const N = 800;             // working image side
const GEO = [0, 2, 5, 7, 8, 11, 12, 23, 24];
const SWAP = { 2: 5, 5: 2, 7: 8, 8: 7, 11: 12, 12: 11, 23: 24, 24: 23 };
const DIM = 3528;

/** Luma from RGBA bytes, same weights as OpenCV's grey conversion. */
export function toGray(rgba, W, H) {
  const g = new Float32Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  return g;
}

function b64ToF32(s) {
  const bin = typeof atob === "function" ? atob(s) : Buffer.from(s, "base64").toString("binary");
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Float32Array(u8.buffer);
}

/** Turns the JSON weights into arrays. */
export function decodeModel(json) {
  if (!json || json.version !== REFINE_VERSION) throw new Error("c7 refine model: wrong version");
  const stage = s => ({ W: b64ToF32(s.W), b: s.b });
  const m = { A: { W: b64ToF32(json.A.W), b: json.A.b }, c7: json.c7.map(stage), tr: json.tr.map(stage) };
  if (m.A.W.length !== 22 * 2 || m.c7.some(s => s.W.length !== DIM * 2) || m.tr.some(s => s.W.length !== DIM * 2))
    throw new Error("c7 refine model: wrong size");
  return m;
}

let cached = null;
/** Loads the weights once per page. Resolves to null if they cannot be loaded. */
export function loadRefineModel(fetchFn = globalThis.fetch) {
  if (!cached) {
    cached = fetchFn(REFINE_MODEL_URL)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(decodeModel)
      .catch(() => { cached = null; return null; });
  }
  return cached;
}

function frame(L, facing) {
  const ear = L[7].v >= L[8].v ? L[7] : L[8];
  const sh = L[11].v >= L[12].v ? L[11] : L[12];
  const S = Math.max(1, Math.hypot(ear.x - sh.x, ear.y - sh.y));
  return { ear, sh, S, f: facing > 0 ? -1 : 1, k: SW / S, cx: (ear.x + sh.x) / 2, cy: (ear.y + sh.y) / 2 };
}
const toCanon = (F, p) => [F.f * (p.x - F.sh.x) / F.S, (p.y - F.sh.y) / F.S];
const fromCanon = (F, q) => ({ x: F.sh.x + F.f * q[0] * F.S, y: F.sh.y + q[1] * F.S });
const toWork = (F, p) => [N / 2 + F.f * (p.x - F.cx) * F.k, N / 2 + (p.y - F.cy) * F.k];
const fromWork = (F, w) => ({ x: F.cx + F.f * (w[0] - N / 2) / F.k, y: F.cy + (w[1] - N / 2) / F.k });

function bilinear(img, W, H, x, y) {
  x = x < 0 ? 0 : x > W - 1 ? W - 1 : x;
  y = y < 0 ? 0 : y > H - 1 ? H - 1 : y;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, W - 1), y1 = Math.min(y0 + 1, H - 1);
  const ax = x - x0, ay = y - y0;
  return img[y0 * W + x0] * (1 - ax) * (1 - ay) + img[y0 * W + x1] * ax * (1 - ay)
    + img[y1 * W + x0] * (1 - ax) * ay + img[y1 * W + x1] * ax * ay;
}

function workImage(F, gray, W, H) {
  const k = F.k, m = Math.max(1, Math.min(6, Math.ceil(1 / k)));
  const acc = new Float64Array(N * N);
  const xs = new Float64Array(N), ys = new Float64Array(N);
  for (let a = 0; a < m; a++) {
    const da = ((a + 0.5) / m - 0.5) / k;
    for (let b = 0; b < m; b++) {
      const db = ((b + 0.5) / m - 0.5) / k;
      for (let i = 0; i < N; i++) {
        const u = i + 0.5 - N / 2;
        xs[i] = F.cx + F.f * (u / k + da) - 0.5;
        ys[i] = F.cy + (u / k + db) - 0.5;
      }
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) acc[r * N + c] += bilinear(gray, W, H, xs[c], ys[r]);
    }
  }
  for (let i = 0; i < acc.length; i++) acc[i] /= m * m;
  return equalise(acc);
}

// Python's np.round rounds halves to even; this matches it.
function roundHalfEven(v) {
  const r = Math.round(v);
  return Math.abs(v - Math.trunc(v)) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

function equalise(w) {
  const v = new Uint8Array(w.length), hist = new Float64Array(256);
  for (let i = 0; i < w.length; i++) { const x = Math.min(255, Math.max(0, roundHalfEven(w[i]))); v[i] = x; hist[x]++; }
  const cdf = new Float64Array(256); let s = 0, cmin = -1;
  for (let i = 0; i < 256; i++) { s += hist[i]; cdf[i] = s; if (cmin < 0 && hist[i] > 0) cmin = s; }
  const lut = new Float64Array(256), den = Math.max(1, w.length - cmin);
  for (let i = 0; i < 256; i++) lut[i] = Math.max(0, roundHalfEven((cdf[i] - cmin) / den * 255));
  const out = new Float64Array(w.length);
  for (let i = 0; i < w.length; i++) out[i] = lut[v[i]];
  return out;
}

function half(w, n) {
  const h = n / 2, out = new Float64Array(h * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < h; c++) {
    const i = 2 * r * n + 2 * c;
    out[r * h + c] = (w[i] + w[i + n] + w[i + 1] + w[i + n + 1]) / 4;
  }
  return out;
}

function crop(img, n, cx, cy, step) {
  const c = new Float64Array(64 * 64), g = new Float64Array(64);
  for (let i = 0; i < 64; i++) g[i] = (i + 0.5 - 32) * step - 0.5;
  for (let r = 0; r < 64; r++) for (let q = 0; q < 64; q++) c[r * 64 + q] = bilinear(img, n, n, cx + g[q], cy + g[r]);
  return c;
}

function hog(c, out, off) {
  const cells = new Float64Array(8 * 8 * 9);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const gx = x === 0 ? c[y * 64 + 1] - c[y * 64] : x === 63 ? c[y * 64 + 63] - c[y * 64 + 62] : c[y * 64 + x + 1] - c[y * 64 + x - 1];
    const gy = y === 0 ? c[64 + x] - c[x] : y === 63 ? c[63 * 64 + x] - c[62 * 64 + x] : c[(y + 1) * 64 + x] - c[(y - 1) * 64 + x];
    const mag = Math.hypot(gx, gy);
    let ang = Math.atan2(gy, gx) * 180 / Math.PI;
    ang = ((ang % 180) + 180) % 180;
    const pos = ang / 20 - 0.5;
    let b0 = Math.floor(pos); const fr = pos - b0;
    const b1 = (((b0 + 1) % 9) + 9) % 9; b0 = ((b0 % 9) + 9) % 9;
    const base = ((y >> 3) * 8 + (x >> 3)) * 9;
    cells[base + b0] += mag * (1 - fr);
    cells[base + b1] += mag * fr;
  }
  const v = new Float64Array(36);
  for (let by = 0; by < 7; by++) for (let bx = 0; bx < 7; bx++) {
    let j = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const base = ((by + dy) * 8 + bx + dx) * 9;
      for (let b = 0; b < 9; b++) v[j++] = cells[base + b];
    }
    let s = 0; for (let i = 0; i < 36; i++) s += v[i] * v[i];
    let nrm = Math.sqrt(s + 1e-6), s2 = 0;
    for (let i = 0; i < 36; i++) { v[i] = Math.min(v[i] / nrm, 0.2); s2 += v[i] * v[i]; }
    nrm = Math.sqrt(s2 + 1e-6);
    for (let i = 0; i < 36; i++) out[off++] = v[i] / nrm;
  }
  return off;
}

function patchFeats(W0, W1, p) {
  const out = new Float64Array(DIM);
  const o = hog(crop(W0, N, p[0], p[1], 1.5), out, 0);
  hog(crop(W1, N / 2, p[0] / 2, p[1] / 2, 1.5), out, o);
  return out;
}

function step(p, x, s) {
  let dx = s.b[0], dy = s.b[1];
  for (let i = 0; i < DIM; i++) { dx += x[i] * s.W[2 * i]; dy += x[i] * s.W[2 * i + 1]; }
  return [p[0] + dx, p[1] + dy];
}

/** Same as refinePoints without the safety checks; used by the parity test. */
export function refineRaw(gray, W, H, lms, auto, model) {
  const L = lms.map(l => ({ x: l.x * W, y: l.y * H, v: l.visibility ?? 1 }));
  const F = frame(L, auto.facing);
  const geo = [];
  for (const i of GEO) geo.push(...toCanon(F, L[F.f < 0 ? (SWAP[i] ?? i) : i]));
  geo.push(...toCanon(F, auto.c7), ...toCanon(F, auto.tragus));
  const q = toCanon(F, auto.c7);
  for (let j = 0; j < 2; j++) {
    let d = model.A.b[j];
    for (let i = 0; i < 22; i++) d += geo[i] * model.A.W[2 * i + j];
    q[j] += d;
  }
  const W0 = workImage(F, gray, W, H), W1 = half(W0, N);
  let c7 = toWork(F, fromCanon(F, q)), tr = toWork(F, auto.tragus);
  for (const s of model.c7) c7 = step(c7, patchFeats(W0, W1, c7), s);
  for (const s of model.tr) tr = step(tr, patchFeats(W0, W1, tr), s);
  return { tragus: fromWork(F, tr), c7: fromWork(F, c7), neck: F.S };
}

// Largest moves seen in training (ear-shoulder lengths): C7 0.69, tragus 0.21.
// A bigger move means the photo is unlike the training photos, so the plain guess stays.
export const MAX_MOVE = { c7: 1.0, tragus: 0.4 };

/**
 * gray: Float32Array W*H (toGray). lms: MediaPipe pose landmarks (normalised 0..1).
 * auto: initialPoints() result for the same photo. Returns { tragus, c7 } in image pixels,
 * or null when the inputs are missing or the result looks wrong.
 */
export function refinePoints(gray, W, H, lms, auto, model) {
  if (!gray || !lms || lms.length < 25 || !auto?.tragus || !auto?.c7 || !model) return null;
  const r = refineRaw(gray, W, H, lms, auto, model);
  const inside = p => Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x <= W && p.y <= H;
  const moved = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) / r.neck;
  if (!inside(r.tragus) || !inside(r.c7)) return null;
  if (moved(r.c7, auto.c7) > MAX_MOVE.c7 || moved(r.tragus, auto.tragus) > MAX_MOVE.tragus) return null;
  return { tragus: r.tragus, c7: r.c7 };
}
