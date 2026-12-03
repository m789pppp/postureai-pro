// Run: node --test src/features/analysis/setupCheck.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSetupCheck } from "./setupCheck.js";

const feed = (c, n, prec) => { for (let i = 0; i < n; i++) c.push(typeof prec === "function" ? prec(i) : prec); return c; };

test("same place: nothing to say", () => {
  const c = feed(createSetupCheck({ distance_calibrated_cm: 58 }), 20, i => ({ distCm: 57 + (i % 3), camera: { moved: false }, scene: { corr: 0.85 } }));
  assert.equal(c.decide(), null);
});

test("moved the chair back: distance", () => {
  const r = feed(createSetupCheck({ distance_calibrated_cm: 58 }), 20, { distCm: 74 }).decide();
  assert.deepEqual(r.reasons, ["distance"]);
  assert.equal(r.distNow, 74); assert.equal(r.distCal, 58);
});

test("a few cm is normal sitting, not a new place", () => {
  assert.equal(feed(createSetupCheck({ distance_calibrated_cm: 58 }), 20, { distCm: 64 }).decide(), null);
});

test("camera tilted, or another room", () => {
  assert.deepEqual(feed(createSetupCheck({ distance_calibrated_cm: 58 }), 10, { distCm: 58, camera: { moved: true } }).decide().reasons, ["camera"]);
  assert.equal(feed(createSetupCheck({ distance_calibrated_cm: 58 }), 10, { distCm: 58, scene: { corr: 0.1 } }).decide(), null, "another room, same distance and tilt: still valid");
  assert.deepEqual(feed(createSetupCheck({ distance_calibrated_cm: 58 }), 10, { distCm: 80, scene: { corr: 0.1 } }).decide().reasons, ["distance", "scene"]);
});

test("decides once; too little data says nothing", () => {
  const c = feed(createSetupCheck({ distance_calibrated_cm: 58 }), 3, { distCm: 90 });
  assert.equal(c.decide(), null, "3 readings are not enough");
  feed(c, 20, { distCm: 90 });
  assert.equal(c.decide(), null, "already decided");
});
