import test from "node:test";
import assert from "node:assert/strict";
import { deriveCalibrationState as d, CALIBRATION_STATES, baselineIsPersonal, calibrationLabel } from "./calibrationState.js";

const now = Date.parse("2026-12-13T00:00:00Z");
const good = { calibrated_at: "2026-12-01T00:00:00Z", calib_quality: { grade: "high", score: 88 } };

test("wizard steps map to setup, capture, validating and failure", () => {
  assert.equal(d({ wizardStep: "intro" }).state, "CAMERA_SETUP");
  assert.equal(d({ wizardStep: "card" }).state, "CAMERA_SETUP");
  assert.equal(d({ wizardStep: "capture" }).state, "CALIBRATION_IN_PROGRESS");
  assert.equal(d({ wizardStep: "validating" }).state, "CALIBRATION_VALIDATING");
  assert.equal(d({ wizardStep: "setup", wizardError: true }).state, "CALIBRATION_FAILED");
  assert.equal(d({ wizardStep: "done", calib: good, nowMs: now }).state, "CALIBRATED");
});

test("a saved calibration is used only while it still fits", () => {
  assert.equal(d({ calib: null }).state, "NOT_CALIBRATED");
  assert.deepEqual(d({ calib: good, nowMs: now }), { state: "CALIBRATED", reason: null });
  assert.deepEqual(d({ calib: { ...good, camera_mismatch: true }, nowMs: now }), { state: "RECALIBRATION_REQUIRED", reason: "camera_changed" });
  assert.deepEqual(d({ calib: good, setupChanged: true, nowMs: now }), { state: "RECALIBRATION_REQUIRED", reason: "setup_changed" });
  assert.deepEqual(d({ calib: { ...good, calib_quality: { grade: "low" } }, nowMs: now }), { state: "RECALIBRATION_REQUIRED", reason: "low_quality" });
  assert.deepEqual(d({ calib: { ...good, calibrated_at: "2026-10-01T00:00:00Z" }, nowMs: now }), { state: "RECALIBRATION_REQUIRED", reason: "too_old" });
  assert.equal(d({ calib: { ...good, calibrated_at: { seconds: now / 1000 - 86400 } }, nowMs: now }).state, "CALIBRATED");
});

test("only CALIBRATED counts as a personal baseline; every state has both labels", () => {
  for (const state of CALIBRATION_STATES) {
    assert.equal(baselineIsPersonal({ state }), state === "CALIBRATED");
    assert.ok(calibrationLabel({ state }, true) && calibrationLabel({ state }, false));
  }
});
