/**
 * monitoringState.js — one name for what the live page is doing right now (pure, unit-tested).
 *
 * The live page keeps a dozen separate flags (camera status, model status, paused,
 * calibration wizard open, person absent, frame-quality gate, last analysis time, the
 * stable posture state). Each overlay read a different subset of them, so the status pill
 * could say "Live" while nobody was being measured. This turns the flags into exactly one
 * state, in a fixed priority order, so the pill, and anything else that needs to know,
 * says the same thing.
 *
 * States (in priority order, first match wins):
 *   CAMERA_PERMISSION_REQUIRED  the browser refused the camera
 *   ERROR                       no camera, or the analysis can't run at all
 *   CALIBRATING                 the calibration wizard is open
 *   SESSION_COMPLETED           a session just ended and its summary is showing
 *   CAMERA_INITIALIZING         the camera is being opened or reopened
 *   IDLE                        nothing running
 *   CAMERA_READY                preview / countdown, or the pose model still loading
 *   PAUSED                      the user paused
 *   TRACKING_UNRELIABLE         no person, the frame-quality gate failed, or no fresh analysis
 *   POSTURE_ALERT               the stable (hysteresis + dwell) posture state is "bad"
 *   CALIBRATION_REQUIRED        monitoring, but the app is asking for a calibration
 *   MONITORING                  a person is being measured from fresh frames
 */

export const MONITORING_STATES = Object.freeze([
  "IDLE", "CAMERA_PERMISSION_REQUIRED", "CAMERA_INITIALIZING", "CAMERA_READY",
  "CALIBRATION_REQUIRED", "CALIBRATING", "MONITORING", "TRACKING_UNRELIABLE",
  "POSTURE_ALERT", "PAUSED", "SESSION_COMPLETED", "ERROR",
]);

/** No fresh analysis for this long means the numbers on screen are not live any more. */
export const ANALYSIS_STALE_MS = 1500;

/**
 * @param {object} s
 * @param {"idle"|"requesting"|"ready"|"denied"|"no-device"} [s.cameraStatus]
 * @param {"loading"|"ready"|"fallback"} [s.modelStatus]   fallback = server analysis
 * @param {boolean} [s.active]        a scoring session is running
 * @param {boolean} [s.preview]       framing preview or 3-2-1 countdown
 * @param {boolean} [s.reopening]     camera being reopened after a pause
 * @param {boolean} [s.paused]
 * @param {boolean} [s.calibrating]   calibration wizard open
 * @param {boolean} [s.completed]     session summary showing
 * @param {boolean} [s.backendDown]   server analysis failing (fallback mode only)
 * @param {boolean} [s.personAbsent]  no landmarks for the absence grace period
 * @param {string|null} [s.qualityReason] frame-quality gate reason (too_close, body_cropped, ...)
 * @param {number|null} [s.analysisAgeMs] ms since the last on-device analysis; null = none yet
 * @param {"good"|"warn"|"bad"|null} [s.posture] stable posture state
 * @param {boolean} [s.calibrationNudge] the app is asking the user to calibrate
 * @returns {{state:string, reason:string|null}}
 */
export function deriveMonitoringState(s = {}) {
  const r = (state, reason = null) => ({ state, reason });
  if (s.cameraStatus === "denied") return r("CAMERA_PERMISSION_REQUIRED");
  if (s.cameraStatus === "no-device") return r("ERROR", "no_camera");
  if (s.calibrating) return r("CALIBRATING");
  if (s.completed) return r("SESSION_COMPLETED");
  if (s.cameraStatus === "requesting" || s.reopening) return r("CAMERA_INITIALIZING");
  if (!s.active) return s.preview || s.cameraStatus === "ready" ? r("CAMERA_READY") : r("IDLE");
  if (s.paused) return r("PAUSED");
  if (s.modelStatus === "loading") return r("CAMERA_READY", "model_loading");
  if (s.modelStatus === "fallback" && s.backendDown) return r("ERROR", "analysis_unreachable");
  if (s.personAbsent) return r("TRACKING_UNRELIABLE", "no_person");
  if (s.qualityReason) return r("TRACKING_UNRELIABLE", s.qualityReason);
  // On-device analysis only: server fallback has its own, slower cadence.
  if (s.modelStatus !== "fallback") {
    if (s.analysisAgeMs == null) return r("TRACKING_UNRELIABLE", "no_tracking");
    if (s.analysisAgeMs > ANALYSIS_STALE_MS) return r("TRACKING_UNRELIABLE", "stalled");
  }
  if (s.posture === "bad") return r("POSTURE_ALERT");
  if (s.calibrationNudge) return r("CALIBRATION_REQUIRED");
  return r("MONITORING");
}

const LABELS = {
  IDLE: ["الكاميرا متوقفة", "Camera off"],
  CAMERA_PERMISSION_REQUIRED: ["الكاميرا مرفوضة، اسمح بيها", "Camera blocked, allow it"],
  CAMERA_INITIALIZING: ["بنفتح الكاميرا", "Opening camera"],
  CAMERA_READY: ["معاينة", "Previewing"],
  CALIBRATION_REQUIRED: ["بنقيس، والمعايرة هتحسن الدقة", "Measuring, calibration would help"],
  CALIBRATING: ["معايرة", "Calibrating"],
  MONITORING: ["بنقيس دلوقتي", "Measuring"],
  TRACKING_UNRELIABLE: ["القراءة مش موثوقة دلوقتي", "Reading not reliable now"],
  POSTURE_ALERT: ["الوضعية محتاجة تتعدل", "Posture needs a change"],
  PAUSED: ["متوقفة، الكاميرا مقفولة", "Paused, camera off"],
  SESSION_COMPLETED: ["الجلسة خلصت", "Session finished"],
  ERROR: ["التحليل مش شغال", "Analysis not running"],
};
const REASONS = {
  model_loading: ["بنجهز الموديل", "Loading the model"],
  no_camera: ["مفيش كاميرا", "No camera found"],
  analysis_unreachable: ["سيرفر التحليل مش بيرد", "Analysis server not responding"],
  no_person: ["مش شايفينك", "You're out of view"],
  no_tracking: ["مش متابعينك دلوقتي", "Not tracking you right now"],
  stalled: ["القراءة وقفت", "Readings paused"],
  too_close: ["قريب جدًا", "Too close"],
  too_far: ["بعيد جدًا", "Too far"],
  body_cropped: ["كتافك مش باينة", "Shoulders not in view"],
  reclined: ["راجع لورا أوي للقياس", "Leaning back too far to measure"],
  no_body: ["مش شايفينك", "You're out of view"],
  low_light: ["الإضاءة ضعيفة، القياس واقف", "Too dark to measure"],
};
const TONES = {
  MONITORING: "ok", CALIBRATION_REQUIRED: "ok", POSTURE_ALERT: "alert",
  TRACKING_UNRELIABLE: "warn", CAMERA_INITIALIZING: "warn", CAMERA_READY: "info",
  CALIBRATING: "info", PAUSED: "muted", IDLE: "muted", SESSION_COMPLETED: "muted",
  CAMERA_PERMISSION_REQUIRED: "error", ERROR: "error",
};

/** Short text for the status pill. A reason, when there is one, replaces the generic label. */
export function monitoringLabel({ state, reason }, isAr) {
  const i = isAr ? 0 : 1;
  const why = reason && REASONS[reason];
  return why ? why[i] : (LABELS[state] || LABELS.IDLE)[i];
}

/** ok | info | warn | alert | error | muted */
export const monitoringTone = ({ state }) => TONES[state] || "muted";

/** Numbers on screen may be shown as live only in these states. */
export const readingsAreLive = ({ state }) =>
  state === "MONITORING" || state === "POSTURE_ALERT" || state === "CALIBRATION_REQUIRED";
