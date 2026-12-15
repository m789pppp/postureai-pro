import { test } from "node:test";
import assert from "node:assert/strict";
import { createSinkTracker, LEARN_SKIP_MS, LEARN_MS, HOLD_MS } from "./sinkCue.js";

// Shoulders 0.30 of the frame apart, centred at height y.
const frame = (y, vis = 0.9) => {
  const a = []; a[11] = { x: 0.35, y, visibility: vis }; a[12] = { x: 0.65, y, visibility: vis }; return a;
};
const learned = () => {
  const s = createSinkTracker();
  for (let t = 0; t <= LEARN_SKIP_MS + LEARN_MS; t += 100) s.update(frame(0.70), t);
  return s;
};

test("learns the person's own neutral before judging", () => {
  const s = createSinkTracker();
  assert.equal(s.update(frame(0.9), 0).state, "learning");
  assert.equal(s.learning, true);
  const l = learned();
  assert.equal(l.learning, false);
});

test("a sink held for HOLD_MS fires; a brief one does not", () => {
  const s = learned();
  const t1 = LEARN_SKIP_MS + LEARN_MS + 100;
  // 0.30 * 0.25 = 0.075 lower: a quarter of a shoulder width
  assert.equal(s.update(frame(0.775), t1).state, "ok");
  assert.equal(s.update(frame(0.775), t1 + HOLD_MS - 100).state, "ok");
  assert.equal(s.update(frame(0.775), t1 + HOLD_MS).state, "sunk");
  // sitting back up clears it at once
  assert.equal(s.update(frame(0.70), t1 + HOLD_MS + 100).state, "ok");
});

test("a small shift under the threshold never fires", () => {
  const s = learned();
  const t1 = LEARN_SKIP_MS + LEARN_MS + 100;
  for (let t = t1; t < t1 + 30000; t += 500) assert.equal(s.update(frame(0.73), t).state, "ok"); // 0.1 widths
});

test("does not depend on distance: the same sink closer to the camera still reads the same", () => {
  const near = []; near[11] = { x: 0.25, y: 0.70, visibility: 0.9 }; near[12] = { x: 0.75, y: 0.70, visibility: 0.9 };
  const s = createSinkTracker();
  for (let t = 0; t <= LEARN_SKIP_MS + LEARN_MS; t += 100) s.update(near, t);
  const t1 = LEARN_SKIP_MS + LEARN_MS + 100;
  const sunk = []; sunk[11] = { x: 0.25, y: 0.70 + 0.5 * 0.25, visibility: 0.9 }; sunk[12] = { x: 0.75, y: 0.70 + 0.5 * 0.25, visibility: 0.9 };
  s.update(sunk, t1);
  assert.equal(s.update(sunk, t1 + HOLD_MS).state, "sunk");
});

test("hidden shoulders give no answer rather than a guess", () => {
  const s = learned();
  assert.equal(s.update(frame(0.9, 0.2), 20000), null);
  assert.equal(s.update([], 20000), null);
});

test("reset starts over", () => {
  const s = learned();
  s.reset();
  assert.equal(s.learning, true);
});
