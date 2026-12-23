// After calibration, sitting exactly as during calibration must read as no
// shrug, whatever the person's shoulder width is relative to the population
// eye-span estimate. A real session (23 Dec) read "shoulders held up 10-37%"
// from the first second because calibration and session divided the same gap
// by different shoulder widths.
import test from "node:test";
import assert from "node:assert/strict";
import { renderSubject, jitter, mulberry32 } from "./syntheticSubject.mjs";
import * as eng from "./postureEngine.js";

const W = 1280, H = 720;
const cam = { distCm: 60, heightCm: 0 };

// rounded_neutral exactly as SmartCalibration.jsx finish() computes it.
function calibNeutral(frames) {
  const v = frames.map(q => {
    const P = i => ({ x: q[i].x * W, y: q[i].y * H });
    const lSh = P(11), rSh = P(12), lEar = P(7), rEar = P(8);
    return (((lSh.y + rSh.y) / 2) - ((lEar.y + rEar.y) / 2)) / Math.abs(rSh.x - lSh.x);
  }).sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

for (const shoulderWidthCm of [34, 42, 50]) {
  test(`shoulders ${shoulderWidthCm} cm: relaxed after calibration is not a shrug`, () => {
    const body = { shoulderWidthCm };
    const rng = mulberry32(7);
    const calFrames = Array.from({ length: 60 }, () => jitter(renderSubject({}, body, cam), 1.5, cam, rng));
    const calib = { rounded_neutral: calibNeutral(calFrames) };
    eng.resetProportions();
    let m;
    for (let i = 0; i < 300; i++)
      m = eng.analyzeMP(jitter(renderSubject({}, body, cam), 1.5, cam, rng), W, H, "laptop", null, 0, null, calib, null).metrics.shoulder_elevation;
    assert.equal(m.reliable, true);
    assert.ok(m.value < 3, `relaxed read as ${m.value}% (${m.severity})`);
  });
  test(`shoulders ${shoulderWidthCm} cm: a 3 cm shrug after calibration is caught`, () => {
    const body = { shoulderWidthCm };
    const rng = mulberry32(9);
    const calFrames = Array.from({ length: 60 }, () => jitter(renderSubject({}, body, cam), 1.5, cam, rng));
    const calib = { rounded_neutral: calibNeutral(calFrames) };
    eng.resetProportions();
    let m;
    for (let i = 0; i < 200; i++) eng.analyzeMP(jitter(renderSubject({}, body, cam), 1.5, cam, rng), W, H, "laptop", null, 0, null, calib, null);
    for (let i = 0; i < 60; i++)
      m = eng.analyzeMP(jitter(renderSubject({ shoulderElevCm: 3 }, body, cam), 1.5, cam, rng), W, H, "laptop", null, 0, null, calib, null).metrics.shoulder_elevation;
    assert.notEqual(m.severity, "normal", `${m.value}%`);
  });
}
