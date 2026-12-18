// Checks the browser refiner gives the same points as the Python code that trained it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decodeModel, refineRaw, refinePoints, REFINE_VERSION } from "./c7Refine.js";

const model = decodeModel(JSON.parse(fs.readFileSync(new URL("../../../public/models/sidecheck-c7-v1.json", import.meta.url))));
const fx = JSON.parse(fs.readFileSync(new URL("./c7Refine.fixture.json", import.meta.url)));
const { W, H } = fx;
const gray = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
  gray[y * W + x] = 128 + 60 * Math.sin(x / 17) + 40 * Math.cos(y / 23) + 20 * Math.sin((x + y) / 7);

test("model file loads", () => {
  assert.equal(model.c7.length, 3);
  assert.equal(model.tr.length, 3);
  assert.throws(() => decodeModel({ version: "other" }));
  assert.equal(REFINE_VERSION, "c7refine-1");
});

for (const [facing, c] of Object.entries(fx.cases)) {
  test(`same points as the Python reference (facing ${facing})`, () => {
    const r = refineRaw(gray, W, H, c.lms, c.auto, model);
    for (const k of ["tragus", "c7"]) {
      assert.ok(Math.abs(r[k].x - c.expect[k].x) < 0.05, `${k}.x ${r[k].x} vs ${c.expect[k].x}`);
      assert.ok(Math.abs(r[k].y - c.expect[k].y) < 0.05, `${k}.y ${r[k].y} vs ${c.expect[k].y}`);
    }
  });
}

test("keeps the plain guess when the result is off the photo or moves too far", () => {
  const c = fx.cases["-1"];
  assert.equal(refinePoints(gray, W, H, c.lms, c.auto, model), null);   // synthetic stripes, not a person
  assert.equal(refinePoints(gray, W, H, null, c.auto, model), null);
  assert.equal(refinePoints(gray, W, H, c.lms, c.auto, null), null);
});
