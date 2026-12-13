/**
 * calibrationState.js — one calibration state for the live page (pure, unit-tested).
 *
 * The calibration facts were spread over the wizard's own step, the saved calibration,
 * its quality grade, its age, the camera check and the "setup changed" check. This turns
 * them into one of seven states so the page can say plainly whether the readings are
 * measured against the person's own baseline or only against default values.
 *
 *   NOT_CALIBRATED          no calibration on this device
 *   CAMERA_SETUP            wizard open, framing / card / lighting checks
 *   CALIBRATION_IN_PROGRESS wizard capturing the neutral posture
 *   CALIBRATION_VALIDATING  capture finished, quality being computed
 *   CALIBRATED              a usable calibration for this camera and setup
 *   CALIBRATION_FAILED      the wizard stopped on an error
 *   RECALIBRATION_REQUIRED  a calibration exists but no longer fits (other camera,
 *                           moved setup, older than 30 days, or low quality)
 */

export const CALIBRATION_STATES = Object.freeze([
  "NOT_CALIBRATED", "CAMERA_SETUP", "CALIBRATION_IN_PROGRESS", "CALIBRATION_VALIDATING",
  "CALIBRATED", "CALIBRATION_FAILED", "RECALIBRATION_REQUIRED",
]);

export const CALIBRATION_MAX_AGE_DAYS = 30;

const ageDays = (at, nowMs) => {
  const t = at?.toMillis ? at.toMillis() : at?.seconds ? at.seconds * 1000 : new Date(at).getTime();
  return Number.isFinite(t) ? (nowMs - t) / 86400000 : null;
};

/**
 * @param {object} s
 * @param {string|null} [s.wizardStep]  intro | setup | card | capture | validating | done | null (closed)
 * @param {boolean} [s.wizardError]
 * @param {object|null} [s.calib]       the calibration in effect (effCalib)
 * @param {boolean} [s.setupChanged]    setupCheck found another place or distance
 * @param {number} [s.nowMs]
 * @returns {{state:string, reason:string|null}}
 */
export function deriveCalibrationState(s = {}) {
  const r = (state, reason = null) => ({ state, reason });
  if (s.wizardStep) {
    if (s.wizardError) return r("CALIBRATION_FAILED", "wizard_error");
    if (s.wizardStep === "capture") return r("CALIBRATION_IN_PROGRESS");
    if (s.wizardStep === "validating") return r("CALIBRATION_VALIDATING");
    if (s.wizardStep !== "done") return r("CAMERA_SETUP");
  }
  const c = s.calib;
  if (!c) return r("NOT_CALIBRATED");
  if (c.camera_mismatch) return r("RECALIBRATION_REQUIRED", "camera_changed");
  if (s.setupChanged) return r("RECALIBRATION_REQUIRED", "setup_changed");
  if (c.calib_quality?.grade === "low") return r("RECALIBRATION_REQUIRED", "low_quality");
  const days = ageDays(c.calibrated_at, s.nowMs ?? Date.now());
  if (days != null && days > CALIBRATION_MAX_AGE_DAYS) return r("RECALIBRATION_REQUIRED", "too_old");
  return r("CALIBRATED");
}

/** Readings are against the person's own baseline only when calibrated. */
export const baselineIsPersonal = ({ state }) => state === "CALIBRATED";

const LABELS = {
  NOT_CALIBRATED: ["مفيش معايرة، القراية تقديرية", "Not calibrated, readings are estimates"],
  CAMERA_SETUP: ["بنظبط الكاميرا", "Setting up the camera"],
  CALIBRATION_IN_PROGRESS: ["بنسجل وضعك الطبيعي", "Recording your neutral posture"],
  CALIBRATION_VALIDATING: ["بنراجع جودة المعايرة", "Checking calibration quality"],
  CALIBRATED: ["متعاير على وضعك", "Calibrated to you"],
  CALIBRATION_FAILED: ["المعايرة ما نجحتش", "Calibration failed"],
  RECALIBRATION_REQUIRED: ["محتاج تعيد المعايرة", "Recalibration needed"],
};
const REASONS = {
  camera_changed: ["الكاميرا اتغيرت، أعد المعايرة", "Different camera, recalibrate"],
  setup_changed: ["مكانك اتغير، أعد المعايرة", "Your setup changed, recalibrate"],
  low_quality: ["جودة المعايرة ضعيفة، أعدها", "Low calibration quality, recalibrate"],
  too_old: ["المعايرة أقدم من 30 يوم", "Calibration older than 30 days"],
};
export function calibrationLabel({ state, reason }, isAr) {
  const i = isAr ? 0 : 1;
  return (reason && REASONS[reason] ? REASONS[reason] : LABELS[state] || LABELS.NOT_CALIBRATED)[i];
}
