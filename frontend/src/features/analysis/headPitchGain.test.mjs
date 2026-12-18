import test from "node:test";
import assert from "node:assert/strict";
import { correctPitchRel, BIWI_PITCH_GAIN } from "./headPitchGain.js";

test("flexion and extension use their own gains", () => {
  assert.equal(correctPitchRel(0), 0);
  assert.ok(Math.abs(correctPitchRel(20) - 20 / 0.806) < 1e-9);
  assert.ok(Math.abs(correctPitchRel(-10) + 10 / 0.936) < 1e-9);
  assert.equal(BIWI_PITCH_GAIN.flexion, 0.806);
});
test("a measured face-card gain wins", () => {
  assert.equal(correctPitchRel(20, 0.5), 40);
  assert.ok(Math.abs(correctPitchRel(20, null) - 20 / 0.806) < 1e-9);
});
test("missing readings stay missing", () => {
  assert.equal(correctPitchRel(null), null);
  assert.ok(Number.isNaN(correctPitchRel(NaN)));
});
