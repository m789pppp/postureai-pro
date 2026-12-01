/**
 * cardSession.js — the card calibration flow as a pure state machine (unit-tested).
 * The UI feeds it one detection per processed frame and shows `hint`.
 *
 *   phase "views": hold the card in front of the camera and tilt it different ways.
 *                  A view is kept when the tag is steady, tilted ≥ MIN_TILT, and at
 *                  least MIN_SPREAD away from every kept view. NEED_VIEWS views → focal.
 *   phase "flat":  lay the card on the desk where the camera sees it → camera pitch/roll.
 *                  Optional: the UI may call skipFlat() (camera can't see the desk).
 *   phase "done":  result = { focalPx, reprojPx, views, pitchDeg? }
 */
import {
  homographyFromSquare, centerCorners, focalFromViews, poseFromHomography,
  reprojectionErrorPx, cameraTiltFromFlatTag, viewSpreadDeg, focalGuess,
} from "./cardCalibration.js";

export const NEED_VIEWS = 6;
const MAX_VIEWS = 10;
const MIN_TILT = 18;          // deg — a frontal card says nothing about focal length
const MIN_SPREAD = 10;        // deg between kept views
const STEADY_PX = 2.0;        // mean corner motion between detections
const MAX_REPROJ_PX = 2.5;
const FLAT_MIN_TILT = 50;     // a card lying on the desk is seen very obliquely (simulated 64–78°)
const FLAT_PITCH_RANGE = [-15, 50];  // plausible camera pitch (deg); outside = the card is still in the hand
const FLAT_SETTLE = 6;        // detections ignored right after the views finish (card still in the hand)
const FLAT_HOLD = 8;          // steady detections needed
const FLAT_MAX_SD = 1.5;      // deg

// The focal length is only as good as the perspective in the views: a small card far
// away looks almost affine. Simulated webcams (720p, 1080p, 480p) need the card to fill
// about 1/12 of the frame width (≈ 30 cm from a laptop camera) for ~1-2 % focal error.
const MIN_SIDE_FRAC = 0.075;
const sideLen = c => c.reduce((s, p, i) => s + Math.hypot(c[(i + 1) % 4].x - p.x, c[(i + 1) % 4].y - p.y), 0) / 4;
const meanMove = (a, b) => a.reduce((s, p, i) => s + Math.hypot(p.x - b[i].x, p.y - b[i].y), 0) / 4;
const sd = xs => { const m = xs.reduce((s, x) => s + x, 0) / xs.length; return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length); };
const med = xs => [...xs].sort((a, b) => a - b)[xs.length >> 1];

export function createCardSession(W, H) {
  let phase = "views", hint = "show", prev = null, error = null;
  let views = [];               // { c: centred corners, Hm }
  let focal = null, reproj = null, flat = [], tilt = null, settle = 0;
  const guess = focalGuess(W);

  function solve() {
    const r = focalFromViews(views.map(v => v.c));
    if (!r || r.focalPx < 0.4 * W || r.focalPx > 3 * W) return false;
    // Typical (median) reprojection error, judged against the card's size in the image:
    // a soft-focus webcam blurs corners by a pixel or two on a 130 px card, which is fine.
    const errs = views.map(v => reprojectionErrorPx(v.c, v.Hm, r.focalPx)).sort((a, b) => a - b);
    reproj = errs[errs.length >> 1];
    const side = views.reduce((a, v) => a + sideLen(v.c), 0) / views.length;
    if (reproj > Math.max(MAX_REPROJ_PX, 0.025 * side)) return false;
    focal = r.focalPx;
    return true;
  }

  return {
    get state() {
      return { phase, hint, error, views: views.length, need: NEED_VIEWS,
        result: phase === "done" ? { focalPx: focal, reprojPx: reproj, views: views.length,
          ...(tilt ? { pitchDeg: tilt.pitchDeg } : {}) } : null };
    },
    /** @param {{corners:Array<{x,y}>}|null} tag  detection in full-resolution pixels */
    feed(tag) {
      if (phase === "done") return this.state;
      if (!tag) { prev = null; hint = "show"; return this.state; }
      const c = centerCorners(tag.corners, W, H);
      const steady = prev && meanMove(prev, c) <= STEADY_PX;
      prev = c;
      const Hm = homographyFromSquare(c);
      if (!Hm) { hint = "show"; return this.state; }

      if (phase === "views") {
        if (sideLen(c) < MIN_SIDE_FRAC * W) { hint = "closer"; return this.state; }
        const { tiltDeg } = poseFromHomography(Hm, focal || guess);
        if (tiltDeg < MIN_TILT) { hint = "tiltMore"; return this.state; }
        const spread = views.length ? Math.min(...views.map(v => viewSpreadDeg(v.Hm, Hm, guess))) : 180;
        if (spread < MIN_SPREAD) { hint = "turnOther"; return this.state; }
        if (!steady) { hint = "hold"; return this.state; }
        views.push({ c, Hm });
        hint = "good"; error = null;
        if (views.length >= NEED_VIEWS) {
          if (solve()) { phase = "flat"; hint = "layFlat"; settle = 0; }
          else if (views.length >= MAX_VIEWS) { views = []; error = "retry"; hint = "show"; }
        }
        return this.state;
      }

      // phase "flat"
      if (settle++ < FLAT_SETTLE) { hint = "layFlat"; return this.state; }
      const { tiltDeg } = poseFromHomography(Hm, focal);
      if (tiltDeg < FLAT_MIN_TILT) { flat = []; hint = "layFlat"; return this.state; }
      const ct = cameraTiltFromFlatTag(Hm, focal);
      // A card still held in the hand at an angle is not the desk: its "pitch" lands
      // outside anything a webcam is mounted at.
      if (ct.pitchDeg < FLAT_PITCH_RANGE[0] || ct.pitchDeg > FLAT_PITCH_RANGE[1]) {
        flat = []; hint = "layFlat"; return this.state;
      }
      if (!steady) { flat = []; hint = "hold"; return this.state; }
      flat.push(ct);
      hint = "holdFlat";
      if (flat.length >= FLAT_HOLD) {
        const recent = flat.slice(-FLAT_HOLD);
        if (sd(recent.map(t => t.pitchDeg)) <= FLAT_MAX_SD) {
          // Roll is poorly conditioned for a card seen this obliquely (±20° jitter in
          // simulation) while pitch holds to ~1°, so only pitch is reported.
          tilt = { pitchDeg: med(recent.map(t => t.pitchDeg)) };
          phase = "done"; hint = "done";
        } else flat = flat.slice(-FLAT_HOLD + 1);
      }
      return this.state;
    },
    /** The desk is not in view: finish with the focal length only. */
    skipFlat() { if (phase === "flat") { phase = "done"; hint = "done"; } return this.state; },
    reset() { phase = "views"; hint = "show"; prev = null; error = null; views = []; focal = null; reproj = null; flat = []; tilt = null; settle = 0; },
  };
}
