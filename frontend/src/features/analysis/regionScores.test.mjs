import test from "node:test";
import assert from "node:assert/strict";
import { regionScores, pelvisLevel } from "./regionScores.js";

const m = (score, severity = "normal", extra = {}) => ({ score, severity, reliable: true, ...extra });

test("a region with no reliable metric reports insufficient data, never a score", () => {
  const r = regionScores({ metrics: { neck_lean: m(90), spine_lean: { score: 40, reliable: false } } });
  assert.equal(r.regions.head_neck.status, "measured");
  assert.equal(r.regions.trunk.status, "insufficient_data");
  assert.equal(r.regions.trunk.score, null);
  assert.ok(r.notMeasurable.includes("spine_lean"));
  assert.ok(r.measurable.includes("neck_lean"));
});

test("the worst metric drives the region", () => {
  const r = regionScores({ metrics: { shoulder_level: m(95), shoulder_elevation: m(52, "moderate"), rounded_shoulders: m(88) } });
  assert.equal(r.regions.shoulders.worst, "shoulder_elevation");
  assert.equal(r.regions.shoulders.score, 52);
  assert.equal(r.regions.shoulders.severity, "moderate");
});

test("metrics still learning a baseline are not scored", () => {
  const r = regionScores({ metrics: { shoulder_elevation: m(70, "normal", { learning: true }) } });
  assert.equal(r.regions.shoulders.status, "insufficient_data");
});

const hips = (lY, rY, vis = 0.9) => { const a = []; a[23] = { x: 0.6, y: lY, visibility: vis }; a[24] = { x: 0.4, y: rY, visibility: vis }; return a; };

test("pelvis level: + when the subject's right hip is lower, only with both hips visible", () => {
  assert.ok(pelvisLevel(hips(0.80, 0.83), 640, 480).signedDeg > 0);
  assert.ok(pelvisLevel(hips(0.83, 0.80), 640, 480).signedDeg < 0);
  assert.equal(pelvisLevel(hips(0.8, 0.8), 640, 480).signedDeg, 0);
  assert.equal(pelvisLevel(hips(0.8, 0.83, 0.3)).reliable, false);
  const r = regionScores({ metrics: {}, lms: hips(0.8, 0.83) }, 640, 480);
  assert.equal(r.regions.pelvis.status, "indicator");
  assert.equal(r.regions.pelvis.score, null);
});

test("tracking confidence is passed through", () => {
  assert.equal(regionScores({ metrics: { confidence_val: { value: 83.4 } } }).confidence, 83);
  assert.equal(regionScores(null).confidence, null);
});

test("pelvis level reads the live page's named landmark refs too", () => {
  const named = { lHip: { x: 0.6, y: 0.80, visibility: 0.9 }, rHip: { x: 0.4, y: 0.83, visibility: 0.9 } };
  assert.ok(pelvisLevel(named, 640, 480).signedDeg > 0);
});
