/**
 * scoreV2.js — posture score from exposure, after ISO 11226 (pure, unit-tested).
 *
 * ISO 11226 (Evaluation of static working postures) judges a posture in two steps:
 * the angle first, then how long it is held. Head inclination 0–25° is acceptable,
 * 25–85° only for limited holding times, extension or > 85° is not recommended, and
 * only postures held longer than 4 s count. This module follows that structure:
 *
 *   θ_eff      head flexion and forward head (protraction) combined into one angle with
 *              mechanical meaning: d = L·sin(flexion) + protraction, θ_eff = asin(d / L).
 *              L ≈ C7 → head centre of mass. Leaning the whole body toward the screen
 *              moves head and shoulders together, so it does not change θ_eff.
 *   zone       depends on what the head angle is measured against:
 *              - gravity (the card read the camera's tilt on the desk): ISO 11226 HEAD
 *                inclination: green ≤ 25°, yellow 25–85° (time-limited), red > 85°;
 *              - the user's own neutral (no desk reading): this is close to NECK flexion,
 *                because a seated laptop user's trunk stays near upright. ISO 11226 /
 *                EN 1005-4 rate neck flexion above 25° "not recommended" (no time-limited
 *                band), and RULA scores it 3 from 20°: green ≤ 15°, yellow 15–25°, red > 25°.
 *              Until 2026-12 the head-inclination bands were used for both, so a neck held
 *              60° down from neutral was only "yellow".
 *              Extension (chin up) past the limit is red in both.
 *   weight w   yellow: intensity × (1 + hold / T_MAX), capped at 1; red: 1; green: 0;
 *              plus small RULA-style modifiers for side bend and uneven shoulders.
 *   score      100 × (1 − Σ w·dt / valid time). Session and a rolling live window.
 *
 * Distance to the screen is an eye-health measure and is scored separately; it never
 * lowers the posture score. The numbers marked CALIBRATE are design choices to be
 * tuned against physiotherapist RULA/ROSA ratings in the validation study.
 */
export const SCORE_VERSION = "2.1.0";

export const PARAMS = Object.freeze({
  GREEN_MAX_DEG: 25,          // ISO 11226 head inclination (gravity reference): acceptable
  RED_MIN_DEG: 85,            // ISO 11226 head inclination: not recommended
  INTENSITY_FULL_DEG: 60,     // CALIBRATE: θ_eff where yellow intensity reaches 1 (head inclination)
  NECK_YELLOW_DEG: 15,        // neck flexion from neutral: approaching the limit (RULA neck 2 → 3 at 20°)
  NECK_RED_DEG: 25,           // ISO 11226 / EN 1005-4: neck flexion > 25° not recommended
  EXTENSION_RED_DEG: -10,     // CALIBRATE: extension past neutral (RULA scores any extension worst;
                              // 10° leaves room for face-model noise)
  T_MAX_S: 300,               // CALIBRATE: holding time that doubles a yellow weight
  MIN_HOLD_S: 4,              // ISO 11226: postures shorter than this are not static
  RECOVERY_S: 20,             // CALIBRATE: continuous green that resets the holding clock
  SIDE_BEND_DEG: 10, SIDE_BEND_W: 0.1,        // CALIBRATE (RULA-style modifier)
  SHOULDER_TILT_DEG: 5, SHOULDER_W: 0.1,      // CALIBRATE
  MIN_VALID_SHARE: 0.7,       // below this share of valid time the session has no score
  MIN_CONFIDENCE: 0.35,       // a frame below this confidence is not scored
  MAX_GAP_S: 2,               // camera stalls / paused tab are not counted
  LIVE_WINDOW_S: 30,          // live display reacts within ~30 s; the session score covers everything
  NECK_LEVER_CM: { adult: 12, child: 9 },     // C7 → head centre of mass, horizontal lever at 90°
  EYE: { MIN_CM: 50, MAX_CM: 100 },           // OSHA: 20–40 inches to the screen
});

const DEG = 180 / Math.PI;
const val = m => (m && m.reliable && Number.isFinite(m.value) ? m.value : null);

/** Combined head angle (deg). Missing protraction → flexion alone; missing flexion → null. */
export function effectiveHeadAngle(flexionDeg, protractionCm, leverCm = PARAMS.NECK_LEVER_CM.adult) {
  if (!Number.isFinite(flexionDeg)) return null;
  const f = Math.max(-89, Math.min(89, flexionDeg)) / DEG;
  const d = leverCm * Math.sin(f) + (Number.isFinite(protractionCm) ? Math.max(0, protractionCm) : 0);
  return Math.asin(Math.max(-1, Math.min(1, d / leverCm))) * DEG;
}

/** Zone and base weight for one frame (no holding time yet). */
export function classifyFrame(ms, { age = "adult", params = PARAMS } = {}) {
  const flex = val(ms?.head_flexion_deg);
  const conf = ms?.head_flexion_deg?.confidence ?? 0;
  if (flex == null || conf < params.MIN_CONFIDENCE) return { valid: false };
  const theta = effectiveHeadAngle(flex, val(ms.protraction_cm), params.NECK_LEVER_CM[age] ?? params.NECK_LEVER_CM.adult);
  // gravity reference → ISO head inclination bands; neutral (or camera) → neck flexion bands
  const gravity = ms?.head_flexion_deg?.ref === "gravity";
  const [lo, hi, full] = gravity
    ? [params.GREEN_MAX_DEG, params.RED_MIN_DEG, params.INTENSITY_FULL_DEG]
    : [params.NECK_YELLOW_DEG, params.NECK_RED_DEG, params.NECK_RED_DEG];
  let zone = "green", intensity = 0;
  if (theta > hi || flex < params.EXTENSION_RED_DEG) { zone = "red"; intensity = 1; }
  else if (theta > lo) {
    zone = "yellow";
    intensity = Math.max(0.05, Math.min(1, (theta - lo) / (full - lo)));
  }
  let mods = 0; const modifiers = [];
  const roll = val(ms.head_roll_deg);
  if (roll != null && Math.abs(roll) > params.SIDE_BEND_DEG) { mods += params.SIDE_BEND_W; modifiers.push("side_bend"); }
  const sh = val(ms.shoulder_tilt_deg);
  if (sh != null && Math.abs(sh) > params.SHOULDER_TILT_DEG) { mods += params.SHOULDER_W; modifiers.push("shoulder_tilt"); }
  return { valid: true, thetaEff: Math.round(theta * 10) / 10, zone, intensity, mods, modifiers };
}

/** Eye-distance score 0–100 (separate from posture). */
export function eyeScore(distCm, { params = PARAMS } = {}) {
  if (!Number.isFinite(distCm)) return null;
  const { MIN_CM, MAX_CM } = params.EYE;
  if (distCm >= MIN_CM && distCm <= MAX_CM) return 100;
  const off = distCm < MIN_CM ? MIN_CM - distCm : distCm - MAX_CM;
  return Math.max(0, Math.round(100 - off * 4));      // 25 cm off → 0
}

/**
 * Session scorer. Feed one measurement set per frame with its timestamp (ms).
 * @returns object with live and session scores, zone shares and holding times
 */
export function createScoreV2({ age = "adult", params = PARAMS } = {}) {
  let lastT = null, tracked = 0, valid = 0, weighted = 0;
  let hold = 0, greenRun = 0, candidate = 0, longestHold = 0;
  const share = { green: 0, yellow: 0, red: 0 };
  let eyeSum = 0, eyeT = 0;
  // rolling window in 1-second buckets: [validSec, weightedSec]
  const buckets = []; let bucketT = null;
  let last = { valid: false };

  function pushBucket(t, dv, dw) {
    const sec = Math.floor(t);
    if (bucketT !== sec) { buckets.push([0, 0]); bucketT = sec; if (buckets.length > params.LIVE_WINDOW_S) buckets.shift(); }
    const b = buckets[buckets.length - 1]; b[0] += dv; b[1] += dw;
  }
  const scoreOf = (v, w) => (v > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - w / v)))) : null);

  return {
    update(tMs, ms) {
      const t = tMs / 1000, dt = lastT == null ? 0 : t - lastT;
      lastT = t;
      const f = classifyFrame(ms, { age, params });
      last = f;
      if (dt <= 0 || dt > params.MAX_GAP_S) return this.snapshot();
      tracked += dt;
      const dist = val(ms?.view_distance_cm);
      const es = eyeScore(dist, { params });
      if (es != null) { eyeSum += es * dt; eyeT += dt; }
      if (!f.valid) { pushBucket(t, 0, 0); return this.snapshot(); }

      // holding clock: yellow/red time accumulates; continuous green long enough resets it.
      if (f.zone === "green") {
        greenRun += dt; candidate = 0;
        if (greenRun >= params.RECOVERY_S) hold = 0;
      } else {
        greenRun = 0;
        candidate += dt;
        if (candidate >= params.MIN_HOLD_S) hold += dt;
        longestHold = Math.max(longestHold, hold);
      }
      let w = f.mods;
      if (f.zone === "yellow") w += candidate >= params.MIN_HOLD_S ? f.intensity * (1 + hold / params.T_MAX_S) : 0;
      else if (f.zone === "red") w = candidate >= params.MIN_HOLD_S ? 1 : f.mods;
      w = Math.min(1, w);
      f.w = w;
      valid += dt; weighted += w * dt; share[f.zone] += dt;
      pushBucket(t, dt, w * dt);
      return this.snapshot();
    },
    snapshot() {
      const winV = buckets.reduce((s, b) => s + b[0], 0), winW = buckets.reduce((s, b) => s + b[1], 0);
      const validShare = tracked > 0 ? valid / tracked : 0;
      const insufficient = tracked >= 30 && validShare < params.MIN_VALID_SHARE;
      return {
        version: SCORE_VERSION,
        liveScore: scoreOf(winV, winW),
        sessionScore: insufficient ? null : scoreOf(valid, weighted),
        insufficient,
        validShare: Math.round(validShare * 100) / 100,
        trackedSec: Math.round(tracked), validSec: Math.round(valid),
        zone: last.valid ? last.zone : null,
        thetaEff: last.valid ? last.thetaEff : null,
        modifiers: last.valid ? last.modifiers : [],
        holdSec: Math.round(hold), longestHoldSec: Math.round(longestHold),
        shares: valid > 0 ? { green: share.green / valid, yellow: share.yellow / valid, red: share.red / valid } : { green: 0, yellow: 0, red: 0 },
        eyeScore: eyeT > 0 ? Math.round(eyeSum / eyeT) : null,
      };
    },
    reset() {
      lastT = null; tracked = valid = weighted = hold = greenRun = candidate = longestHold = 0;
      share.green = share.yellow = share.red = 0; eyeSum = eyeT = 0; buckets.length = 0; bucketT = null; last = { valid: false };
    },
  };
}
