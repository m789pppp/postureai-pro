// Run: node --test src/features/analysis/deviceTilt.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraPitchFromOrientation, steadyPitch } from "./deviceTilt.js";

const near = (a, b, t = 0.05) => assert.ok(Math.abs(a - b) <= t, `${a} vs ${b}`);

test("phone angles → camera pitch (+ = looking down)", () => {
  near(cameraPitchFromOrientation(90, 0), 0);        // portrait, upright
  near(cameraPitchFromOrientation(0, 90), 0);        // landscape, upright
  near(cameraPitchFromOrientation(0, 0), -90);       // flat on the table, screen up: camera looks at the ceiling
  near(cameraPitchFromOrientation(75, 0), -15);      // portrait leaning back 15°: camera looks up
  near(cameraPitchFromOrientation(100, 0), 10);      // tipped toward the user: camera looks down
  near(cameraPitchFromOrientation(0, 70), -20);      // landscape leaning back 20°
  assert.equal(cameraPitchFromOrientation(null, 3), null);
});

test("only a steady, plausible reading is used", () => {
  assert.equal(steadyPitch(Array(10).fill(-12)), null, "too few samples");
  assert.equal(steadyPitch(Array(25).fill(-12)), -12);
  assert.equal(steadyPitch(Array.from({ length: 25 }, (_, i) => -12 + (i % 2 ? 6 : -6))), null, "phone still moving");
  assert.equal(steadyPitch(Array(25).fill(-85)), null, "lying flat is not a camera position");
});
