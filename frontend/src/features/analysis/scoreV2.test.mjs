// Run: node --test src/features/analysis/scoreV2.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createScoreV2, effectiveHeadAngle, classifyFrame, eyeScore, PARAMS, SCORE_VERSION } from "./scoreV2.js";
import { makeMeasurement } from "./measurementContract.js";
import { buildLiveMeasurements } from "./liveMeasurements.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);
// ref "gravity" (head inclination, the card read the desk) unless a test says "neutral"
const M = (flex, { prot = null, roll = null, sh = null, dist = 60, conf = 0.9, ref = "gravity" } = {}) => ({
  head_flexion_deg: makeMeasurement("head_flexion_deg", flex, { confidence: conf, reliable: true, ref }),
  protraction_cm: makeMeasurement("protraction_cm", prot, { confidence: conf, reliable: prot != null }),
  head_roll_deg: makeMeasurement("head_roll_deg", roll, { confidence: conf, reliable: roll != null }),
  shoulder_tilt_deg: makeMeasurement("shoulder_tilt_deg", sh, { confidence: conf, reliable: sh != null }),
  view_distance_cm: makeMeasurement("view_distance_cm", dist, { confidence: conf, reliable: dist != null }),
});
/** Run a constant posture for `sec` seconds at 10 fps. */
function run(scorer, ms, sec, t0 = 0) {
  let s; for (let i = 0; i <= sec * 10; i++) s = scorer.update(t0 + i * 100, ms);
  return s;
}

test("θ_eff: flexion alone, protraction alone, both", () => {
  near(effectiveHeadAngle(20, null), 20, 1e-9);
  near(effectiveHeadAngle(0, 0), 0, 1e-9);
  near(effectiveHeadAngle(0, 12 * Math.sin(30 * Math.PI / 180)), 30, 1e-6, "6 cm forward = 30° at a 12 cm lever");
  assert.ok(effectiveHeadAngle(20, 3) > 20);
  assert.equal(effectiveHeadAngle(NaN, 3), null);
});

test("leaning the whole body closer does not lower the posture score", () => {
  // closer to the screen, head upright over the shoulders: protraction stays 0
  const s = createScoreV2();
  const r = run(s, M(5, { prot: 0, dist: 38 }), 120);
  assert.equal(r.sessionScore, 100, "posture untouched by distance");
  assert.ok(r.eyeScore < 100, "distance shows up in the eye score instead");
});

test("neck flexion from neutral (ISO 11226 neck rule, RULA): 0–15 green, 15–25 yellow, over 25 red", () => {
  const N = (f, o = {}) => M(f, { ...o, ref: "neutral" });
  assert.equal(classifyFrame(N(10)).zone, "green");
  assert.equal(classifyFrame(N(15)).zone, "green");
  assert.equal(classifyFrame(N(20)).zone, "yellow");
  assert.equal(classifyFrame(N(26)).zone, "red");
  assert.equal(classifyFrame(N(60)).zone, "red", "was yellow before 2.1.0");
  assert.equal(classifyFrame(N(-12)).zone, "red", "extension");
  assert.equal(classifyFrame(N(18, { prot: 3 })).zone, "red", "flexion plus forward head crosses 25°");
  // a neck held past the limit costs the full weight once held 4 s
  assert.equal(run(createScoreV2(), N(30), 60).sessionScore <= 10, true);
});

test("ISO zones: 0–25 green, 25–85 yellow, extension red", () => {
  assert.equal(classifyFrame(M(10)).zone, "green");
  assert.equal(classifyFrame(M(24)).zone, "green");
  assert.equal(classifyFrame(M(30)).zone, "yellow");
  assert.equal(classifyFrame(M(-20)).zone, "red");
  assert.equal(classifyFrame(M(-12)).zone, "red");
  assert.equal(classifyFrame(M(20, { prot: 5 })).zone, "yellow", "flexion plus forward head crosses 25°");
});

test("holding time: a yellow posture costs more the longer it is held", () => {
  const short = run(createScoreV2(), M(35), 60).sessionScore;
  const long = run(createScoreV2(), M(35), 600).sessionScore;
  assert.ok(long < short, `${long} < ${short}`);
});

test("postures under 4 s do not count (ISO 11226)", () => {
  const s = createScoreV2();
  let t = 0, r;
  for (let k = 0; k < 20; k++) { r = run(s, M(40), 3, t); t += 3000; r = run(s, M(5), 20, t); t += 20000; }
  assert.equal(r.sessionScore, 100);
});

test("recovery: enough continuous green resets the holding clock", () => {
  const s = createScoreV2();
  run(s, M(40), 120);
  assert.ok(s.snapshot().holdSec > 100);
  const r = run(s, M(5), PARAMS.RECOVERY_S + 2, 121000);
  assert.equal(r.holdSec, 0);
});

test("modifiers: side bend and uneven shoulders cost a little even in green", () => {
  const plain = run(createScoreV2(), M(5), 60).sessionScore;
  const bent = run(createScoreV2(), M(5, { roll: 15, sh: 8 }), 60).sessionScore;
  assert.equal(plain, 100);
  near(bent, 80, 1);
});

test("worked example from the plan: 70% green, 25% yellow (w≈0.5), 5% red ≈ 82", () => {
  // intensity 0.5 ↔ θ_eff 42.5°; hold kept short by alternating with green
  const s = createScoreV2({ params: { ...PARAMS, T_MAX_S: 1e9 } });
  let t = 0;
  for (let k = 0; k < 20; k++) {
    run(s, M(5), 42, t); t += 42000;
    run(s, M(42.5), 15, t); t += 15000;
    run(s, M(-30), 3, t); t += 3000;
  }
  const r = s.snapshot();
  assert.ok(r.sessionScore >= 80 && r.sessionScore <= 92, `${r.sessionScore}`);
});

test("low-confidence frames are not scored, and too little valid time gives no session score", () => {
  const s = createScoreV2();
  const r = run(s, M(40, { conf: 0.1 }), 60);
  assert.equal(r.validSec, 0);
  assert.equal(r.insufficient, true);
  assert.equal(r.sessionScore, null);
});

test("camera stalls longer than 2 s are not counted", () => {
  const s = createScoreV2();
  s.update(0, M(5)); s.update(100, M(5)); s.update(60_000, M(40));
  assert.ok(s.snapshot().trackedSec < 2);
});

test("eye score: 50–100 cm is fine, 25 cm off is 0", () => {
  assert.equal(eyeScore(70), 100); assert.equal(eyeScore(25), 0); assert.equal(eyeScore(40), 60); assert.equal(eyeScore(NaN), null);
});

test("version is reported for every snapshot", () => {
  assert.equal(createScoreV2().snapshot().version, SCORE_VERSION);
});

test("live measurements: gravity reference when the card read the desk", () => {
  const prec = { headFlexion: 10, head: { pitch: 14, yaw: 2, roll: 1 }, protractionCm: 2, distCm: 62, distSource: "calibrated", confidence: 90 };
  const calib = { head_pose_neutral: { pitch: 4, yaw: 1, roll: 0 }, camera: { pitch_deg: 12 } };
  const ms = buildLiveMeasurements({ prec, engine: { bodyModules: {} }, calib });
  assert.equal(ms.head_flexion_deg.ref, "gravity");
  near(ms.head_flexion_deg.value, 26, 1e-9, "10 change + 4 neutral + 12 camera");
  const ms2 = buildLiveMeasurements({ prec, engine: { bodyModules: {} }, calib: { head_pose_neutral: { pitch: 4 } } });
  assert.equal(ms2.head_flexion_deg.ref, "neutral");
  near(ms2.head_flexion_deg.value, 10, 1e-9);
  assert.equal(ms.shoulder_tilt_deg.value, null, "missing body module gives null, not a number");
});

test("replay: a recording replays to the same zones it recorded", async () => {
  const { replay } = await import("../../../../validation/replayScore.mjs");
  const { createSessionRecorder } = await import("./sessionRecorder.js");
  const { measurementValues, measurementRefs } = await import("./liveMeasurements.js");
  const rec = createSessionRecorder({ hz: 10 });
  const s = createScoreV2();
  for (let i = 0; i < 1200; i++) {
    // a desk-read (gravity) half and a neutral-referenced half: the reference travels with the frame
    const ms = M(i < 600 ? 8 : 38, { prot: i < 600 ? 0 : 2, ref: i < 900 ? "gravity" : "neutral" });
    rec.push(i * 100, measurementValues(ms), s.update(i * 100, ms), measurementRefs(ms));
  }
  const out = replay(rec.toJSON({ scoreVersion: SCORE_VERSION }));
  assert.equal(out.zoneAgreement, 100);
  assert.equal(out.result.sessionScore, s.snapshot().sessionScore);
});
