/**
 * faceCard.js — what the card gives when it is held on the person's face (forehead or
 * cheek, beside the eye) instead of in the hand.
 *
 * Because the card moves with the skull and sits at about the same depth as the eye,
 * the same views that give the focal length also give:
 *   1. the face's real distance (card pose, no assumption about the person),
 *   2. this person's own iris diameter in mm, so the iris becomes a personal ruler for
 *      the rest of the session (population 11.7 mm varies about ±4 % between adults),
 *   3. a check of MediaPipe's head pitch/yaw against the card's angle (ground truth
 *      for "head up / head down": sign and gain).
 *
 * Assumptions (stated, not hidden):
 *   - the black border of the tag is TAG_BORDER_MM when the card is printed at 100 %
 *     (print-shop card, or a home print the size of a bank card);
 *   - the iris plane is EYE_BEHIND_CARD_MM behind the card. Forehead ≈ 10–15 mm,
 *     cheek ≈ 0–8 mm; 10 mm at 45 cm is a 2 % depth term, ±5 mm is ±1 %.
 * Pure functions, unit-tested in faceCard.test.mjs.
 */
import { poseFromHomography } from "./cardCalibration.js";

export const TAG_BORDER_MM = 40;        // tag drawn 50 mm wide = 10 cells; the black border is 8
export const EYE_BEHIND_CARD_MM = 10;
export const IRIS_MM_RANGE = [10.2, 13.2]; // adult HVID range; outside = a bad print scale or bad samples
const FRONTAL_MAX_DEG = 10;             // iris samples only from near-frontal frames (foreshortening)
const MIN_IRIS_SAMPLES = 5;
const MIN_ANGLE_RANGE = 12;             // deg of head motion needed to judge pitch/yaw gain
const DEG = 180 / Math.PI;

const median = xs => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

/** Card angles in the camera frame. flexDeg + = chin down (contract), yawDeg + = turned to image right. */
export function cardAngles(Hm, focalPx) {
  const { R, t, tiltDeg } = poseFromHomography(Hm, focalPx);
  let n = [R[0][2], R[1][2], R[2][2]];
  if (n[2] < 0) n = n.map(v => -v);                 // normal pointing away from the camera
  const centre = [0, 1, 2].map(i => R[i][0] * 0.5 + R[i][1] * 0.5 + t[i]);   // tag centre, in tag-border units
  return {
    flexDeg: Math.atan2(-n[1], n[2]) * DEG,
    yawDeg: Math.atan2(n[0], n[2]) * DEG,
    tiltDeg,
    zUnits: centre[2],
  };
}

/**
 * Personal iris diameter from samples taken while the card was on the face.
 * @param samples [{ Hm, irisPx }]  irisPx = MediaPipe iris diameter in the same frame
 * @returns {{ irisMm, distCm, n } | null}
 */
export function personalIris(samples, focalPx, tagMm = TAG_BORDER_MM, eyeBehindMm = EYE_BEHIND_CARD_MM) {
  const ok = [];
  for (const s of samples) {
    if (!(s.irisPx > 1) || !s.Hm) continue;
    const a = cardAngles(s.Hm, focalPx);
    if (a.tiltDeg > FRONTAL_MAX_DEG || !(a.zUnits > 0)) continue;
    const zEyeMm = a.zUnits * tagMm + eyeBehindMm;
    ok.push({ mm: s.irisPx * zEyeMm / focalPx, cm: zEyeMm / 10 });
  }
  if (ok.length < MIN_IRIS_SAMPLES) return null;
  const irisMm = median(ok.map(o => o.mm));
  if (!(irisMm >= IRIS_MM_RANGE[0] && irisMm <= IRIS_MM_RANGE[1])) return null;
  return { irisMm: Math.round(irisMm * 100) / 100, distCm: Math.round(median(ok.map(o => o.cm)) * 10) / 10, n: ok.length };
}

/** Least-squares gain of y on x (both centred) and the correlation. */
function fit(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  if (sxx < 1e-9 || syy < 1e-9) return null;
  return { gain: sxy / sxx, r: sxy / Math.sqrt(sxx * syy), range: Math.max(...xs) - Math.min(...xs) };
}

/**
 * MediaPipe head angles against the card's angles.
 * @param samples [{ Hm, pitch, yaw }]  pitch already multiplied by the engine's HEAD_PITCH_SIGN
 * @returns {{ pitch?: {gain,r,range,n}, yaw?: {gain,r,range,n} } | null}
 *   gain ≈ +1 → MediaPipe agrees with the card; −1 → sign flipped; 0.7 → reads 30 % low.
 */
export function headAngleCheck(samples, focalPx) {
  const rows = samples.filter(s => s.Hm && Number.isFinite(s.pitch))
    .map(s => ({ ...cardAngles(s.Hm, focalPx), pitch: s.pitch, yaw: s.yaw }));
  if (rows.length < 6) return null;
  const out = {};
  const p = fit(rows.map(r => r.flexDeg), rows.map(r => r.pitch));
  if (p && p.range >= MIN_ANGLE_RANGE) out.pitch = { ...round(p), n: rows.length };
  const yr = rows.filter(r => Number.isFinite(r.yaw));
  const y = yr.length >= 6 ? fit(yr.map(r => r.yawDeg), yr.map(r => r.yaw)) : null;
  if (y && y.range >= MIN_ANGLE_RANGE) out.yaw = { ...round(y), n: yr.length };
  return Object.keys(out).length ? out : null;
}
const round = o => ({ gain: Math.round(o.gain * 1000) / 1000, r: Math.round(o.r * 1000) / 1000, range: Math.round(o.range * 10) / 10 });

/** The check is trusted enough to correct head flexion with. */
export const pitchCheckUsable = c => !!c && Math.abs(c.r) >= 0.9 && Math.abs(c.gain) >= 0.5 && Math.abs(c.gain) <= 2;
