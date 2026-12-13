import test from "node:test";
import assert from "node:assert/strict";
import { deriveMonitoringState as d, MONITORING_STATES, monitoringLabel, monitoringTone, readingsAreLive } from "./monitoringState.js";

const live = { cameraStatus: "ready", modelStatus: "ready", active: true, analysisAgeMs: 100, posture: "good" };

test("every derived state is one of the named states", () => {
  const cases = [{}, { cameraStatus: "denied" }, { cameraStatus: "no-device" }, { calibrating: true }, { completed: true },
    { cameraStatus: "requesting" }, { cameraStatus: "ready" }, live, { ...live, paused: true }, { ...live, posture: "bad" },
    { ...live, personAbsent: true }, { ...live, analysisAgeMs: 5000 }, { ...live, calibrationNudge: true }];
  for (const c of cases) assert.ok(MONITORING_STATES.includes(d(c).state), JSON.stringify(c));
});

test("a running session with fresh frames is MONITORING", () => {
  assert.deepEqual(d(live), { state: "MONITORING", reason: null });
  assert.equal(readingsAreLive(d(live)), true);
});

test("readings stop being live when nobody is measured or analysis stalls", () => {
  assert.deepEqual(d({ ...live, personAbsent: true }), { state: "TRACKING_UNRELIABLE", reason: "no_person" });
  assert.deepEqual(d({ ...live, analysisAgeMs: 2000 }), { state: "TRACKING_UNRELIABLE", reason: "stalled" });
  assert.deepEqual(d({ ...live, analysisAgeMs: null }), { state: "TRACKING_UNRELIABLE", reason: "no_tracking" });
  assert.deepEqual(d({ ...live, qualityReason: "body_cropped" }), { state: "TRACKING_UNRELIABLE", reason: "body_cropped" });
  for (const c of [{ ...live, personAbsent: true }, { ...live, analysisAgeMs: 2000 }]) assert.equal(readingsAreLive(d(c)), false);
});

test("an unreliable frame never reads as a posture alert", () => {
  assert.equal(d({ ...live, posture: "bad", personAbsent: true }).state, "TRACKING_UNRELIABLE");
  assert.equal(d({ ...live, posture: "bad" }).state, "POSTURE_ALERT");
});

test("server fallback is not judged by on-device analysis age", () => {
  assert.equal(d({ ...live, modelStatus: "fallback", analysisAgeMs: null }).state, "MONITORING");
  assert.deepEqual(d({ ...live, modelStatus: "fallback", backendDown: true }), { state: "ERROR", reason: "analysis_unreachable" });
});

test("priority: permission, calibration and pause come before tracking", () => {
  assert.equal(d({ ...live, cameraStatus: "denied" }).state, "CAMERA_PERMISSION_REQUIRED");
  assert.equal(d({ ...live, calibrating: true, personAbsent: true }).state, "CALIBRATING");
  assert.equal(d({ ...live, paused: true, analysisAgeMs: 99999 }).state, "PAUSED");
  assert.equal(d({ ...live, reopening: true }).state, "CAMERA_INITIALIZING");
  assert.deepEqual(d({ ...live, modelStatus: "loading" }), { state: "CAMERA_READY", reason: "model_loading" });
  assert.equal(d({ cameraStatus: "ready", active: false }).state, "CAMERA_READY");
  assert.equal(d({ cameraStatus: "idle" }).state, "IDLE");
});

test("labels exist in both languages and a reason replaces the generic label", () => {
  for (const state of MONITORING_STATES) {
    assert.ok(monitoringLabel({ state }, true)); assert.ok(monitoringLabel({ state }, false));
    assert.ok(monitoringTone({ state }));
  }
  assert.equal(monitoringLabel({ state: "TRACKING_UNRELIABLE", reason: "too_close" }, false), "Too close");
});
