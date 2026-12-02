// Run: node --test src/features/analysis/distanceGate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDistanceGate } from "./distanceGate.js";

test("a blink spike is held back, a real move is accepted", () => {
  const g = createDistanceGate();
  assert.equal(g.push(60), 60);
  assert.equal(g.push(61), 61);
  assert.equal(g.push(85), null, "one-frame spike");
  assert.equal(g.push(61.5), 61.5, "back to normal, spike forgotten");
  assert.equal(g.push(45), null);
  assert.equal(g.push(45.5), null);
  assert.equal(g.push(45.2), 45.2, "three frames in a row: the person really moved");
  assert.equal(g.push(NaN), null);
});
