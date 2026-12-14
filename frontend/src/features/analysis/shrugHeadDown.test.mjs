// Looking down at a phone must not read as a shoulder shrug, and a real shrug
// with the head level must still be caught. Synthetic subject, three camera heights.
import test from "node:test";
import assert from "node:assert/strict";
import { renderSubject, jitter, mulberry32 } from "./syntheticSubject.mjs";
import * as eng from "./postureEngine.js";

const W = 1280, H = 720;
function session(cam) {
  eng.resetProportions();
  const rng = mulberry32(11);
  return (pose, n) => {
    let r;
    for (let i = 0; i < n; i++) r = eng.analyzeMP(jitter(renderSubject(pose, {}, cam), 1.5, cam, rng), W, H, "laptop", null, 0, null, null, null);
    return r.metrics.shoulder_elevation;
  };
}

for (const heightCm of [-10, 0, 15]) {
  const cam = { distCm: 60, heightCm };
  test(`camera ${heightCm}cm: head bent 30-40° is not a shrug`, () => {
    const run = session(cam);
    run({}, 400);
    for (const neckFlexDeg of [30, 40]) {
      const m = run({ neckFlexDeg }, 60);
      assert.ok(!m.reliable || m.severity === "normal", `flex ${neckFlexDeg}: ${m.value}% ${m.severity}`);
    }
  });
  test(`camera ${heightCm}cm: a real 3cm shrug with the head level is still caught`, () => {
    const run = session(cam);
    run({}, 400);
    const m = run({ shoulderElevCm: 3 }, 60);
    assert.equal(m.reliable, true);
    assert.notEqual(m.severity, "normal", `${m.value}%`);
  });
  test(`camera ${heightCm}cm: a small nod (10°) keeps the shrug reading on`, () => {
    const run = session(cam);
    run({}, 400);
    assert.equal(run({ neckFlexDeg: 10 }, 60).reliable, true);
  });
}
