/**
 * cardDetector.js — finds the Posmoz card's AprilTag (36h11) in a frame.
 * Detection uses a vendored ESM copy of js-aruco2 (MIT) in src/vendor/aruco.
 */
import { AR } from "../../vendor/aruco/aruco.js";
import "../../vendor/aruco/apriltag36h11.js";

export const CARD_TAG_ID = 0;
const DICT = "APRILTAG_36h11";
let detector = null;
const getDetector = () => (detector ??= new AR.Detector({ dictionaryName: DICT, maxHammingDistance: 3 }));

/** SVG of a tag (10×10 viewBox, white margin included). */
export function tagSvg(id = CARD_TAG_ID) {
  return new AR.Dictionary(DICT).generateSVG(id);
}

/**
 * Detect the card tag in RGBA image data ({ width, height, data }).
 * Returns the largest marker with the card's id (any id when the card id is absent),
 * corners in image pixels, in the detector's cyclic order.
 */
export function detectTag(image, { id = CARD_TAG_ID } = {}) {
  let markers;
  try { markers = getDetector().detect(image); } catch { return null; }
  if (!markers?.length) return null;
  const area = m => {
    const c = m.corners; let a = 0;
    for (let i = 0; i < 4; i++) { const p = c[i], q = c[(i + 1) % 4]; a += p.x * q.y - q.x * p.y; }
    return Math.abs(a) / 2;
  };
  const own = markers.filter(m => m.id === id);
  const pick = (own.length ? own : markers).sort((a, b) => area(b) - area(a))[0];
  const raw = pick.corners.map(p => ({ x: p.x, y: p.y }));
  return { id: pick.id, corners: refineCorners(image, raw) || raw, areaPx: area(pick) };
}

// ── sub-pixel corner refinement ──────────────────────────────────────────────
// The detector's corners come from a polygon fit on a thresholded contour, so they
// are only pixel-accurate. Each side of the tag is a straight black/white edge:
// sample it, find the strongest gradient across it with sub-pixel precision, fit a
// line, and intersect neighbouring lines. This is what makes the focal estimate
// hold to a few percent at webcam resolution.
function lumaAt(img, x, y) {
  const { width: W, height: H, data } = img;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return NaN;
  const fx = x - x0, fy = y - y0;
  const L = (xx, yy) => { const o = (yy * W + xx) * 4; return 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]; };
  return (L(x0, y0) * (1 - fx) + L(x0 + 1, y0) * fx) * (1 - fy) + (L(x0, y0 + 1) * (1 - fx) + L(x0 + 1, y0 + 1) * fx) * fy;
}
function fitLine(pts) {
  const n = pts.length; if (n < 4) return null;
  const mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);           // principal direction
  return { px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) };
}
function intersect(a, b) {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / den;
  return { x: a.px + t * a.dx, y: a.py + t * a.dy };
}
export function refineCorners(img, c) {
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) % 4];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 12) return null;
    const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len, nx = -uy, ny = ux;
    const pts = [];
    const N = Math.min(40, Math.floor(len / 2));
    for (let k = 1; k < N; k++) {
      const s = (k / N) * 0.8 + 0.1;                           // stay clear of the corners
      const bx = p.x + (q.x - p.x) * s, by = p.y + (q.y - p.y) * s;
      let best = 0, bi = 0; const g = [];
      for (let d = -4; d <= 4; d++) {
        const a = lumaAt(img, bx + nx * (d - 0.5), by + ny * (d - 0.5)), b = lumaAt(img, bx + nx * (d + 0.5), by + ny * (d + 0.5));
        const v = Number.isFinite(a) && Number.isFinite(b) ? Math.abs(b - a) : 0;
        g.push(v); if (v > best) { best = v; bi = d; }
      }
      if (best < 20) continue;
      const i0 = bi + 4, gm = g[i0 - 1] ?? 0, gp = g[i0 + 1] ?? 0;
      const den = gm - 2 * best + gp;
      const off = den !== 0 ? 0.5 * (gm - gp) / den : 0;           // parabola peak
      pts.push({ x: bx + nx * (bi + off), y: by + ny * (bi + off) });
    }
    const L = fitLine(pts);
    if (!L) return null;
    lines.push(L);
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    const X = intersect(lines[(i + 3) % 4], lines[i]);
    if (!X || Math.hypot(X.x - c[i].x, X.y - c[i].y) > 4) return null;   // refinement must stay local
    out.push(X);
  }
  return out;
}

/**
 * Detect from a <video> through a scratch canvas, downscaled to at most maxW wide
 * for speed; corners are returned in full video pixels.
 */
// Size a canvas only when its size changes: assigning width/height clears and
// reallocates it, and doing that on every frame for a 1280x720 copy was part of
// the 150-300 ms card-step frames seen on 23 Dec.
function sized(canvas, w, h) {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  return canvas.getContext("2d", { willReadFrequently: true });
}
// Pixels of one region of the video at full resolution, copying only that region.
function videoRegion(video, holder, x0, y0, w, h) {
  const c = holder.__roi || (holder.__roi = document.createElement("canvas"));
  const ctx = sized(c, w, h);
  ctx.drawImage(video, x0, y0, w, h, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export function detectTagInVideo(video, canvas, maxW = 800, { last = null } = {}) {
  const W = video.videoWidth, H = video.videoHeight;
  if (!W || !H) return null;
  // Tracking: a card held on the forehead is only ~90 px wide at 45 cm, too few pixels
  // once the frame is shrunk to 800 px. When the tag was seen last frame, look for it
  // first in a full-resolution window around that spot (fast: a small crop).
  if (last?.corners?.length === 4) {
    const xs = last.corners.map(p => p.x), ys = last.corners.map(p => p.y);
    const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    const half = Math.max(60, side * 1.6);
    const x0 = Math.max(0, Math.floor(cx - half)), y0 = Math.max(0, Math.floor(cy - half));
    const x1 = Math.min(W, Math.ceil(cx + half)), y1 = Math.min(H, Math.ceil(cy + half));
    if (x1 - x0 > 20 && y1 - y0 > 20) {
      const t = detectTag(videoRegion(video, canvas, x0, y0, x1 - x0, y1 - y0));
      if (t) return { ...t, corners: t.corners.map(p => ({ x: p.x + x0, y: p.y + y0 })), tracked: true };
    }
  }
  const s = Math.min(1, maxW / W), w = Math.round(W * s), h = Math.round(H * s);
  const ctx = sized(canvas, w, h);
  ctx.drawImage(video, 0, 0, w, h);
  const tag = detectTag(ctx.getImageData(0, 0, w, h));
  if (!tag) return null;
  let corners = tag.corners.map(p => ({ x: p.x / s, y: p.y / s }));
  if (s < 1) {
    // Found on the small copy for speed; refine the corners on the full-resolution frame,
    // which is what the focal length precision depends on (~2 px → ~0.6 px corner error).
    const pad = 12, xs = corners.map(p => p.x), ys = corners.map(p => p.y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), y0 = Math.max(0, Math.floor(Math.min(...ys) - pad));
    const x1 = Math.min(W, Math.ceil(Math.max(...xs) + pad)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + pad));
    const roi = videoRegion(video, canvas, x0, y0, x1 - x0, y1 - y0);
    const ref = refineCorners(roi, corners.map(p => ({ x: p.x - x0, y: p.y - y0 })));
    if (ref) corners = ref.map(p => ({ x: p.x + x0, y: p.y + y0 }));
  }
  return { ...tag, corners, areaPx: tag.areaPx / (s * s) };
}
