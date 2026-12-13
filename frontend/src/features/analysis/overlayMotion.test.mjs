import { test } from "node:test";
import assert from "node:assert/strict";
import { easePoints, overlayIsStale, OVERLAY_STALE_MS } from "./overlayMotion.js";

const P = (x, y, visibility = 0.9) => ({ x, y, visibility });

test("first draw shows the analysed points as they are", () => {
  const t = { lSh: P(0.4, 0.7), rSh: P(0.6, 0.7) };
  assert.deepEqual(easePoints(null, t, 16), t);
});

test("between analyses the point glides toward the target and arrives", () => {
  let shown = { nose: P(0.5, 0.5) };
  const target = { nose: P(0.52, 0.5) };
  shown = easePoints(shown, target, 16);
  assert.ok(shown.nose.x > 0.5 && shown.nose.x < 0.52, String(shown.nose.x));
  for (let i = 0; i < 30; i++) shown = easePoints(shown, target, 16);   // ~0.5 s
  assert.ok(Math.abs(shown.nose.x - 0.52) < 1e-4, String(shown.nose.x));
});

test("a big jump (person moved, tracker re-found) is drawn at once, visibility follows the target", () => {
  const out = easePoints({ lHip: P(0.4, 0.9, 0.9) }, { lHip: P(0.4, 0.5, 0.2) }, 16);
  assert.deepEqual(out.lHip, P(0.4, 0.5, 0.2));
});

test("points missing from the target are dropped, bad points ignored", () => {
  const out = easePoints({ a: P(0.1, 0.1), b: P(0.2, 0.2) }, { a: P(0.1, 0.1), c: { x: NaN, y: 0 } }, 16);
  assert.deepEqual(Object.keys(out), ["a"]);
});

test("a skeleton from an analysis older than a second is stale and not drawn", () => {
  assert.equal(overlayIsStale(1000, 1500), false);
  assert.equal(overlayIsStale(1000, 1000 + OVERLAY_STALE_MS + 1), true);
  assert.equal(overlayIsStale(undefined, 10), true);
});
