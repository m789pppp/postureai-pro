/**
 * goodPose.js — the "line of your good posture".
 *
 * A short reference of where the head and shoulders sat while the person was
 * sitting well, drawn as a faint dashed outline under the live skeleton. When
 * they slouch, the live figure visibly moves away from the outline, which reads
 * in a second without any number.
 *
 * Captured once per session from the first few seconds of clearly good
 * posture, or on demand ("this is my good posture"). Nothing here changes the
 * score: it is a picture of the person's own reference, not a measurement.
 */

const KEYS = ["lEar", "rEar", "lSh", "rSh", "midEar", "midSh"];
const VIS_MIN = 0.5;

const ok = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility == null || p.visibility > VIS_MIN);

/** Copy the points the outline needs, or null if any of them is not seen well. */
export function captureGoodPose(lm) {
  if (!lm) return null;
  const out = {};
  for (const k of KEYS) {
    if (!ok(lm[k])) return null;
    out[k] = { x: lm[k].x, y: lm[k].y };
  }
  return out;
}

/** Score must stay at or above `min` for `holdMs` before the reference is taken. */
export const GOOD_POSE = Object.freeze({ min: 80, holdMs: 3000 });

export function createGoodPoseCapture(cfg = {}) {
  const C = { ...GOOD_POSE, ...cfg };
  let since = null;
  return {
    /** Returns a reference when it is time to take one, otherwise null. */
    update(score, lm, now) {
      if (!Number.isFinite(score) || score < C.min) { since = null; return null; }
      if (since == null) { since = now; return null; }
      if (now - since < C.holdMs) return null;
      const ref = captureGoodPose(lm);
      if (ref) since = null;
      return ref;
    },
    reset() { since = null; },
  };
}

/** Draw the dashed outline. Coordinates are normalised (0..1), like the landmarks. */
export function drawGoodPose(ctx, ref, W, H, { color = "rgba(255,255,255,0.6)", scale = 1 } = {}) {
  if (!ctx || !ref) return false;
  const P = (p) => [p.x * W, p.y * H];
  const [lex, ley] = P(ref.lEar), [rex, rey] = P(ref.rEar);
  const [mex, mey] = P(ref.midEar), [msx, msy] = P(ref.midSh);
  const [lsx, lsy] = P(ref.lSh), [rsx, rsy] = P(ref.rSh);
  const r = Math.max(8 * scale, Math.hypot(lex - rex, ley - rey) * 0.8);
  ctx.save();
  ctx.setLineDash([6 * scale, 5 * scale]);
  ctx.lineWidth = 2 * scale;
  ctx.strokeStyle = color;
  ctx.beginPath(); ctx.arc(mex, mey, r, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(mex, mey + r); ctx.lineTo(msx, msy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(lsx, lsy); ctx.lineTo(rsx, rsy); ctx.stroke();
  ctx.restore();
  return true;
}

/**
 * How far the head has moved from the reference, as a share of shoulder width.
 * Used only to colour the outline; never part of the score.
 */
export function driftFromGood(ref, lm) {
  if (!ref || !lm || !ok(lm.midEar) || !ok(lm.lSh) || !ok(lm.rSh)) return null;
  const sw = Math.hypot(ref.lSh.x - ref.rSh.x, ref.lSh.y - ref.rSh.y);
  if (!(sw > 0)) return null;
  return Math.hypot(lm.midEar.x - ref.midEar.x, lm.midEar.y - ref.midEar.y) / sw;
}

/**
 * Screen blur for the "blur when you slouch" demo mode: nothing at or above
 * the alert gate, then up to `max` px as the score falls further.
 */
export function blurForScore(score, gate, max = 10) {
  if (!Number.isFinite(score) || !Number.isFinite(gate) || score >= gate) return 0;
  return Math.min(max, Math.round(((gate - score) / 2.5) * 10) / 10);
}
