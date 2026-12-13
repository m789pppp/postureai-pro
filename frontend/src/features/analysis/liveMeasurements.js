/**
 * liveMeasurements.js — the single source of measurements for the live page
 * (pure, unit-tested). Everything that scores, alerts, displays or saves a posture
 * number reads it from here, in the units and signs of measurementContract.js.
 *
 * Head numbers come from the precision layer (Face Landmarker + iris), body numbers
 * from the pose engine. Each carries a confidence; a missing or unreliable source
 * gives a null value, never a placeholder number.
 */
import { makeMeasurement, REFS, faceAnglesToContract } from "./measurementContract.js";

const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : v);

/**
 * @param {object} prec    liveEnhancer.process() output
 * @param {object} engine  analyzeMP() output (bodyModules)
 * @param {object} calib   calibration record (camera.pitch_deg when the card saw the desk)
 */
export function buildLiveMeasurements({ prec, engine, calib } = {}) {
  const conf = Math.max(0, Math.min(1, (prec?.confidence ?? 0) / 100));
  const bm = engine?.bodyModules || {};
  const cameraPitch = calib?.camera?.pitch_deg;
  const hasGravity = Number.isFinite(cameraPitch);

  // Head flexion relative to the neutral anchor; with the card's desk reading it is
  // also expressed relative to gravity (neutral absolute + change since neutral).
  let flex = prec?.headFlexion, flexRef = REFS.NEUTRAL;
  const neutralPitch = calib?.head_pose_neutral?.pitch;
  if (hasGravity && Number.isFinite(flex) && Number.isFinite(neutralPitch)) {
    flex = flex + neutralPitch + cameraPitch; flexRef = REFS.GRAVITY;
  }
  const headOk = prec?.head != null;
  // face-model angles in the contract's anatomical signs (yaw is flipped: see faceAnglesToContract)
  const now = faceAnglesToContract(prec?.head), neu = faceAnglesToContract(calib?.head_pose_neutral) || {};
  const roll = headOk && now.roll != null ? now.roll - (neu.roll ?? 0) : null;
  const yaw = headOk && now.yaw != null ? now.yaw - (neu.yaw ?? 0) : null;

  const body = (mod, field) => (mod?.reliable && Number.isFinite(mod[field]) ? mod[field] : null);
  const bodyConf = mod => (mod?.reliable ? Math.max(0, Math.min(1, (mod.confidence ?? 70) / 100)) : 0);

  return {
    head_flexion_deg: makeMeasurement("head_flexion_deg", r1(flex), { confidence: conf, reliable: headOk, source: "face_matrix", ref: flexRef }),
    head_roll_deg:    makeMeasurement("head_roll_deg", r1(roll), { confidence: conf, reliable: headOk, source: "face_matrix", ref: REFS.NEUTRAL }),
    head_yaw_deg:     makeMeasurement("head_yaw_deg", r1(yaw), { confidence: conf, reliable: headOk, source: "face_matrix", ref: REFS.NEUTRAL }),
    protraction_cm:   makeMeasurement("protraction_cm", r1(prec?.protractionCm), { confidence: conf, reliable: prec?.protractionCm != null, source: "iris+shoulders", ref: REFS.NEUTRAL }),
    view_distance_cm: makeMeasurement("view_distance_cm", prec?.distCm ?? null, {
      confidence: prec?.distSource === "calibrated" ? conf : conf * 0.6, reliable: prec?.distCm != null,
      source: prec?.distSource === "calibrated" ? "iris+card_focal" : "iris+estimated_focal", ref: REFS.CAMERA }),
    shoulder_tilt_deg: makeMeasurement("shoulder_tilt_deg", r1(body(bm.shoulder, "signedAngle")), { confidence: bodyConf(bm.shoulder), reliable: !!bm.shoulder?.reliable, source: "pose", ref: REFS.NEUTRAL }),
    shoulder_elev_pct: makeMeasurement("shoulder_elev_pct", r1(body(bm.shoulderElev, "elevPct")), { confidence: bodyConf(bm.shoulderElev), reliable: !!bm.shoulderElev?.reliable, source: "pose", ref: REFS.NEUTRAL }),
    trunk_flexion_pct: makeMeasurement("trunk_flexion_pct", r1(body(bm.torsoFlex, "shrinkPct")), { confidence: bodyConf(bm.torsoFlex), reliable: !!bm.torsoFlex?.reliable, source: "pose", ref: REFS.NEUTRAL }),
    trunk_rotation_deg: makeMeasurement("trunk_rotation_deg", r1(body(bm.trunkRot, "angle")), { confidence: bodyConf(bm.trunkRot), reliable: !!bm.trunkRot?.reliable, source: "pose", ref: REFS.NEUTRAL }),
    ...(hasGravity ? { camera_pitch_deg: makeMeasurement("camera_pitch_deg", r1(cameraPitch), { confidence: 1, reliable: true, source: "card", ref: REFS.GRAVITY }) } : {}),
  };
}

/** Plain { key: value } view for saving and replay (no confidences). */
export function measurementValues(ms) {
  const out = {};
  for (const [k, m] of Object.entries(ms || {})) out[k] = m.reliable ? m.value : null;
  return out;
}

/** The reference of each measurement whose reference changes how it is scored (head flexion). */
export function measurementRefs(ms) {
  const m = ms?.head_flexion_deg;
  return m && m.reliable ? { head_flexion_deg: m.ref } : null;
}
