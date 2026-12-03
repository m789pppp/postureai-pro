/**
 * setupCheck.js — "did the person change place since the calibration?"
 *
 * A calibration has two parts with different lifetimes:
 *   - the camera's lens (focal) and the person's own iris size: they do not change when
 *     the person moves, so they are kept;
 *   - where the camera sits relative to the person (distance, camera tilt, the neutral
 *     angles): these change with a new chair, a new desk, the laptop on the lap.
 * So when the place changes, only the second part needs redoing: a 5-second check
 * (frame + sit tall), not the card again.
 *
 * Read during the first seconds of a session. Signals, each with a margin wide enough
 * that normal sitting does not trip it:
 *   distance   median eye-to-camera now vs at calibration: off by > 15 % and > 8 cm
 *   camera     the background moved like a camera tilt (cameraDrift: > 3° pitch / > 2° roll)
 *   scene      the background no longer matches at all (correlation < 0.3): another room,
 *              or the laptop turned around. Only reported WITH one of the two above: a
 *              plain wall also correlates poorly, and a new room at the same distance and
 *              camera tilt leaves the calibration valid anyway.
 */
export const SETUP_WINDOW_S = 12;        // read this long into a session, then decide once
const MIN_SAMPLES = 6;
const DIST_FRAC = 0.15, DIST_CM = 8;
const SCENE_CORR = 0.3;

const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

export function createSetupCheck(calib) {
  const calDist = calib?.distance_calibrated_cm || calib?.distance_estimate_cm || null;
  const dist = [], corr = [];
  let moved = 0, seen = 0, decided = null;
  return {
    /** One precision reading (prec from liveEnhancer.process). */
    push(prec) {
      if (decided || !prec) return;
      if (Number.isFinite(prec.distCm)) dist.push(prec.distCm);
      if (prec.camera) { seen++; if (prec.camera.moved) moved++; }
      if (Number.isFinite(prec.scene?.corr)) corr.push(prec.scene.corr);
    },
    /** Decide once, after SETUP_WINDOW_S. Returns null (same place) or { reasons, distNow, distCal }. */
    decide() {
      if (decided) return decided.result;
      const reasons = [];
      const dNow = median(dist);
      if (calDist && dist.length >= MIN_SAMPLES && Math.abs(dNow - calDist) > Math.max(DIST_CM, DIST_FRAC * calDist)) reasons.push("distance");
      if (seen >= 3 && moved / seen > 0.5) reasons.push("camera");
      if (reasons.length && corr.length >= 3 && median(corr) < SCENE_CORR) reasons.push("scene");
      const result = reasons.length ? { reasons, distNow: Number.isFinite(dNow) ? Math.round(dNow) : null, distCal: calDist ? Math.round(calDist) : null } : null;
      decided = { result };
      return result;
    },
  };
}
