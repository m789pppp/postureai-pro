import { test } from "node:test";
import assert from "node:assert/strict";
import { createFrameBudget } from "./frameBudget.js";

test("a fast device keeps the 20/s ceiling", () => {
  const b = createFrameBudget();
  for (let i = 0; i < 30; i++) b.push(12);
  assert.equal(b.intervalMs, 50);
});

test("a slow device is spaced so analysis blocks the page at most 40 % of the time", () => {
  const b = createFrameBudget();
  for (let i = 0; i < 60; i++) b.push(80);
  assert.equal(b.intervalMs, 200);                 // 80 ms of 200 ms = 40 %
});

test("never slower than the maximum interval", () => {
  const b = createFrameBudget();
  for (let i = 0; i < 60; i++) b.push(350);
  assert.equal(b.intervalMs, 300);
});

test("one spike (shader compile, tab switch) does not slow the loop for long", () => {
  const b = createFrameBudget();
  for (let i = 0; i < 30; i++) b.push(15);
  b.push(3000);
  assert.ok(b.intervalMs < 300, `after one spike: ${b.intervalMs}`);
  for (let i = 0; i < 20; i++) b.push(15);
  assert.equal(b.intervalMs, 50);
});

test("bad samples are ignored and nothing measured means the ceiling", () => {
  const b = createFrameBudget();
  b.push(NaN); b.push(-5);
  assert.equal(b.intervalMs, 50);
  assert.equal(b.costMs, null);
});
