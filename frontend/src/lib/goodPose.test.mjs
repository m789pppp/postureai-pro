import assert from "node:assert/strict";
import { captureGoodPose, createGoodPoseCapture, driftFromGood, blurForScore, drawGoodPose } from "./goodPose.js";

const p = (x, y, v = 0.9) => ({ x, y, visibility: v });
const lm = { lEar: p(0.45, 0.3), rEar: p(0.55, 0.3), lSh: p(0.35, 0.55), rSh: p(0.65, 0.55), midEar: p(0.5, 0.3), midSh: p(0.5, 0.55) };

assert.ok(captureGoodPose(lm), "captures when all points are seen");
assert.equal(captureGoodPose({ ...lm, lEar: p(0.45, 0.3, 0.2) }), null, "no capture when an ear is hidden");
assert.equal(captureGoodPose(null), null);

const cap = createGoodPoseCapture({ min: 80, holdMs: 3000 });
assert.equal(cap.update(85, lm, 0), null);
assert.equal(cap.update(85, lm, 2000), null);
assert.ok(cap.update(85, lm, 3100), "captures after the hold");
assert.equal(cap.update(70, lm, 3200), null, "a dip resets");
assert.equal(cap.update(90, lm, 3300), null);

assert.equal(driftFromGood(lm, lm), 0);
const fwd = { ...lm, midEar: p(0.5, 0.36) };
assert.ok(Math.abs(driftFromGood(lm, fwd) - 0.2) < 1e-9, "6% of a 30% shoulder width is 0.2");

assert.equal(blurForScore(80, 65), 0);
assert.equal(blurForScore(65, 65), 0);
assert.equal(blurForScore(60, 65), 2);
assert.equal(blurForScore(20, 65), 10, "capped");
assert.equal(blurForScore(NaN, 65), 0);

const calls = [];
const ctx = new Proxy({}, { get: (_, k) => (k === "save" || k === "restore" || typeof k === "symbol") ? () => {} : (...a) => calls.push(k), set: () => true });
assert.equal(drawGoodPose(ctx, captureGoodPose(lm), 640, 480), true);
assert.equal(drawGoodPose(ctx, null, 640, 480), false);
console.log("goodPose: ok");
