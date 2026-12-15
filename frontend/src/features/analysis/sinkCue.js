/**
 * sinkCue.js — "you have sunk down in the chair", from a front laptop camera.
 *
 * Prevention, not measurement. With the hips out of frame (the usual laptop
 * framing) torso_flexion is unmeasurable and the learned slump layer is off, so
 * nothing told a person who slid down in the chair. This compares the shoulders'
 * height in the picture with where they sat in the first seconds of the session:
 * a camera that has not moved sees the shoulders drop when the person sinks.
 *
 * The drop is measured in shoulder widths, so it does not depend on distance or
 * camera resolution. 0.20 shoulder widths is about 7-10 cm for shoulders 36-48 cm
 * wide: a clear sink, not a breath or a shift in the seat. It is a provisional
 * screening threshold with no published source behind it, and it has not been
 * checked on real recordings; change it only with data. It must be held for
 * HOLD_MS before the cue fires, so reaching for a cup does not trigger it.
 *
 * Pure: no React, no engine state. update() takes MediaPipe's normalised landmarks
 * and a timestamp in ms; reset() starts a new session.
 */
export const LEARN_SKIP_MS = 3000;   // the person is still settling into the chair
export const LEARN_MS = 5000;        // then learn their own neutral for this long
export const DROP_FRAC = 0.20;       // shoulder widths
export const HOLD_MS = 5000;
const VIS = 0.5;
const L_SH = 11, R_SH = 12;

const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

export function createSinkTracker({ learnSkipMs = LEARN_SKIP_MS, learnMs = LEARN_MS, dropFrac = DROP_FRAC, holdMs = HOLD_MS } = {}) {
  let t0 = null, base = null, since = null;
  const ys = [], ws = [];
  return {
    reset() { t0 = null; base = null; since = null; ys.length = 0; ws.length = 0; },
    get learning() { return base === null; },
    /** @returns {null | {state:"learning"|"ok"|"sunk", drop:number|null}} */
    update(lms, tMs) {
      const l = lms?.[L_SH], r = lms?.[R_SH];
      if (!l || !r || (l.visibility ?? 1) < VIS || (r.visibility ?? 1) < VIS) return null;
      const y = (l.y + r.y) / 2, w = Math.hypot(l.x - r.x, l.y - r.y);
      if (!(w > 0.02)) return null;
      if (t0 === null) t0 = tMs;
      const age = tMs - t0;
      if (base === null) {
        if (age < learnSkipMs) return { state: "learning", drop: null };
        ys.push(y); ws.push(w);
        if (age >= learnSkipMs + learnMs && ys.length >= 5) base = { y: median(ys), w: median(ws) };
        return { state: "learning", drop: null };
      }
      const drop = (y - base.y) / base.w;           // image y grows downward
      if (drop > dropFrac) {
        if (since === null) since = tMs;
        return { state: tMs - since >= holdMs ? "sunk" : "ok", drop };
      }
      since = null;
      return { state: "ok", drop };
    },
  };
}
