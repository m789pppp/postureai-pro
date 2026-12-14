import assert from "node:assert/strict";
import { meanLuma, nextLowLight, LOW_LIGHT_ON, LOW_LIGHT_OFF } from "./lightGate.js";

const px = (r, g, b, n = 4) => { const a = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) a.set([r, g, b, 255], i * 4); return a; };

let passed = 0;
const t = (name, fn) => { fn(); passed++; };

t("mean luma of a flat grey frame is its grey level", () => {
  assert.ok(Math.abs(meanLuma(px(100, 100, 100)) - 100) < 1e-9);
});
t("empty data gives NaN", () => { assert.ok(Number.isNaN(meanLuma(new Uint8ClampedArray(0)))); });
t("a dark room turns low light on", () => { assert.equal(nextLowLight(false, 30), true); });
t("a normal room stays measurable", () => { assert.equal(nextLowLight(false, 120), false); });
t("hysteresis: once low, a reading between the two thresholds stays low", () => {
  assert.equal(nextLowLight(true, (LOW_LIGHT_ON + LOW_LIGHT_OFF) / 2), true);
});
t("hysteresis: when not low, the same reading stays measurable", () => {
  assert.equal(nextLowLight(false, (LOW_LIGHT_ON + LOW_LIGHT_OFF) / 2), false);
});
t("clears once back above the off threshold", () => { assert.equal(nextLowLight(true, LOW_LIGHT_OFF + 1), false); });
t("an unreadable frame keeps the previous state", () => {
  assert.equal(nextLowLight(true, NaN), true);
  assert.equal(nextLowLight(false, NaN), false);
});
t("matches the calibration lighting threshold", () => { assert.equal(LOW_LIGHT_ON, 55); });

console.log(`lightGate: ${passed} tests passed`);
