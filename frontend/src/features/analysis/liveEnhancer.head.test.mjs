// Head pitch in the precision layer: shared face model, card correction, camera mismatch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveEnhancer } from "./liveEnhancer.js";
import { BIWI_PITCH_GAIN } from "./headPitchGain.js";

const DEG = Math.PI / 180;
/** Column-major 4×4 face matrix rotated `deg` about x (pitch), translated 50 cm away. */
const matrix = deg => {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  const R = [[1, 0, 0], [0, c, -s], [0, s, c]];
  const d = new Array(16).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) d[j * 4 + i] = R[i][j];
  d[12] = 0; d[13] = 0; d[14] = -50; d[15] = 1;
  return d;
};
const face = () => {
  let pitch = 0, closed = false, calls = 0;
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  return {
    set pitch(v) { pitch = v; }, get closed() { return closed; }, get calls() { return calls; },
    detectForVideo() { calls++; return { faceLandmarks: [lm], facialTransformationMatrixes: [{ data: matrix(pitch) }] }; },
    close() { closed = true; },
  };
};
const tick = () => new Promise(r => setTimeout(r, 0));
/** Feeds a few frames and returns the last headPitch() reading. */
async function read(enh, f, deg, t0 = 1000) {
  f.pitch = deg;
  let t = t0;
  for (let i = 0; i < 6; i++) { enh.process({}, null, 1280, 720, t); await tick(); t += 50; }
  return { hp: enh.headPitch(t - 50), prec: enh.process({}, null, 1280, 720, t) };
}

test("the shared face model is used and is not closed with the session", async () => {
  const f = face();
  const enh = createLiveEnhancer({ head_pose_neutral: { pitch: 5 } }, { rtmw: false, faceTask: Promise.resolve(f) });
  const { hp } = await read(enh, f, 25);
  assert.ok(f.calls > 0, "face model was called");
  // 20° from neutral as MediaPipe reads it; without a card check the BIWI default gain applies
  assert.ok(Math.abs(hp.pitchDeg - (5 + 20 / BIWI_PITCH_GAIN.flexion)) < 0.6 && hp.neutralDeg === 5, JSON.stringify(hp));
  enh.close();
  assert.equal(f.closed, false);
});

test("a clean card-on-face check corrects the head angle around the neutral", async () => {
  const f = face();
  // MediaPipe read the card's nods at 0.8 of their real size
  const calib = { head_pose_neutral: { pitch: 5 }, head_check: { pitch: { gain: 0.8, r: 0.97, range: 30, n: 40 } } };
  const enh = createLiveEnhancer(calib, { rtmw: false, faceTask: Promise.resolve(f) });
  const { hp, prec } = await read(enh, f, 21);           // 16° from neutral as MediaPipe reads it
  assert.ok(Math.abs(hp.pitchDeg - hp.neutralDeg - 20) < 0.6, `engine gets ${hp.pitchDeg - hp.neutralDeg}°, want 20°`);
  assert.ok(Math.abs(prec.headFlexion - 20) < 0.6, `HUD gets ${prec.headFlexion}°`);
});

test("a weak card check (r below 0.9) is ignored: the default gain applies", async () => {
  const f = face();
  const calib = { head_pose_neutral: { pitch: 5 }, head_check: { pitch: { gain: 0.8, r: 0.7, range: 30, n: 40 } } };
  const enh = createLiveEnhancer(calib, { rtmw: false, faceTask: Promise.resolve(f) });
  const { hp } = await read(enh, f, 21);
  assert.ok(Math.abs(hp.pitchDeg - hp.neutralDeg - 16 / BIWI_PITCH_GAIN.flexion) < 0.6, `${hp.pitchDeg - hp.neutralDeg}`);
});

test("on another camera the calibrated neutral is not used", async () => {
  const f = face();
  const enh = createLiveEnhancer({ head_pose_neutral: { pitch: 5 }, camera_mismatch: true }, { rtmw: false, faceTask: Promise.resolve(f) });
  const { hp } = await read(enh, f, 25);
  assert.notEqual(hp.neutralDeg, 5);
});

test("a neutral measured at the session entry is used without calibration, and survives the session reset", async () => {
  const f = face();
  const enh = createLiveEnhancer(null, { rtmw: false, faceTask: Promise.resolve(f) });
  // preview: sampleHead runs the face model and returns the raw pitch
  f.pitch = 8;
  let t = 1000, raw = null;
  for (let i = 0; i < 6; i++) { raw = enh.sampleHead({}, 1280, 720, t) ?? raw; await tick(); t += 50; }
  assert.ok(Number.isFinite(raw), "preview gets a head pitch");
  assert.equal(enh.hasMeasuredNeutral(), false);
  enh.resetSession();
  enh.seedNeutral(raw);
  assert.equal(enh.hasMeasuredNeutral(), true);
  const { hp } = await read(enh, f, 8 - 15, t);          // head tipped 15° back from where it sat
  assert.ok(Number.isFinite(hp.neutralDeg), JSON.stringify(hp));
  const rel = hp.pitchDeg - hp.neutralDeg;
  assert.ok(Math.abs(Math.abs(rel) - 15) < 0.8, `relative ${rel}°`);
  enh.seedNeutral(null);
  assert.equal(enh.hasMeasuredNeutral(), false);
});

test("a bench correction for head flexion is not doubled by the default gain", async () => {
  const f = face();
  const calib = { head_pose_neutral: { pitch: 5 }, correction: { targets: { head_flexion_deg: { intercept: 0, features: ["pitch_rel"], weights: [1] } } } };
  const enh = createLiveEnhancer(calib, { rtmw: false, faceTask: Promise.resolve(f) });
  const { hp } = await read(enh, f, 21);
  assert.ok(Math.abs(hp.pitchDeg - hp.neutralDeg - 16) < 0.6, `${hp.pitchDeg - hp.neutralDeg}`);
});
