/**
 * overlayMotion.js — makes the skeleton overlay move smoothly between analyses.
 *
 * The overlay used to be drawn only when a frame was analysed. On a laptop that analyses
 * 4–6 frames a second (main-thread inference, frameBudget.js) the skeleton jumped a few
 * times a second and looked frozen in between. The overlay is now redrawn on every
 * animation frame, gliding each point toward the newest analysed position. This changes
 * only what is drawn; every measurement still comes from the analysed landmarks.
 * Pure — unit-tested in overlayMotion.test.mjs.
 */

/**
 * @param {object|null} shown   { name: {x, y, visibility?} } currently drawn (normalised)
 * @param {object} target       newest analysed points, same shape
 * @param {number} dtMs         time since the last draw
 * @param {number} [tauMs=70]   time constant: ~95 % of the way in 3·tau
 * @param {number} [snap=0.15]  a jump larger than this (share of the frame) is drawn at once
 * @returns {object} points to draw now
 */
export function easePoints(shown, target, dtMs, tauMs = 70, snap = 0.15) {
  const out = {};
  if (!target) return out;
  const a = dtMs > 0 ? 1 - Math.exp(-dtMs / tauMs) : 0;
  for (const [k, p] of Object.entries(target)) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const s = shown?.[k];
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || Math.hypot(p.x - s.x, p.y - s.y) > snap) { out[k] = { ...p }; continue; }
    out[k] = { ...p, x: s.x + a * (p.x - s.x), y: s.y + a * (p.y - s.y) };
  }
  return out;
}

/**
 * A skeleton older than this is not drawn: when analyses stop arriving (tracking lost,
 * the tab throttled, the model stalled) the overlay must not keep showing where the
 * person WAS as if it were live. 1 s is over three times the slowest analysis interval
 * (frameBudget.js caps it at 300 ms).
 */
export const OVERLAY_STALE_MS = 1000;
export const overlayIsStale = (analysedAtMs, nowMs, maxMs = OVERLAY_STALE_MS) =>
  !Number.isFinite(analysedAtMs) || nowMs - analysedAtMs > maxMs;
