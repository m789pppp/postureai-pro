import test from "node:test";
import assert from "node:assert/strict";
import { createEscalation, ESCALATION, loudText } from "./alertEscalation.js";

const MIN = 60 * 1000;

test("stage 1 is quiet, stage 2 audible, stage 3 loud", () => {
  const e = createEscalation();
  const a = e.onReminder("neck", 0);
  const b = e.onReminder("neck", 5 * MIN);
  const c = e.onReminder("neck", 12 * MIN);
  assert.deepEqual([a.stage, a.audible, a.loud], [1, false, false]);
  assert.deepEqual([b.stage, b.audible, b.loud], [2, true, false]);
  assert.deepEqual([c.stage, c.audible, c.loud], [3, true, true]);
});

test("loud channels are capped to one per LOUD_GAP_MS across causes", () => {
  const e = createEscalation();
  for (const t of [0, 1, 2]) e.onReminder("neck", t * MIN);
  const again = e.onReminder("neck", 3 * MIN);
  assert.equal(again.loud, false);
  for (const t of [4, 5]) e.onReminder("shoulders", t * MIN);
  assert.equal(e.onReminder("shoulders", 6 * MIN).loud, false, "other cause shares the cap");
  assert.equal(e.onReminder("neck", 2 * MIN + ESCALATION.LOUD_GAP_MS).loud, true);
});

test("each cause climbs on its own", () => {
  const e = createEscalation();
  e.onReminder("neck", 0); e.onReminder("neck", MIN);
  assert.equal(e.onReminder("distance", 2 * MIN).stage, 1);
});

test("a full minute of good posture resets the ladder", () => {
  const e = createEscalation();
  e.onReminder("neck", 0); e.onReminder("neck", MIN);
  assert.equal(e.markGood(2 * MIN), false);
  assert.equal(e.markGood(2 * MIN + 30000), false);
  assert.equal(e.markGood(3 * MIN), true);
  assert.equal(e.onReminder("neck", 4 * MIN).stage, 1);
});

test("a bad moment inside the good minute keeps the count", () => {
  const e = createEscalation();
  e.onReminder("neck", 0); e.onReminder("neck", MIN);
  e.markGood(2 * MIN); e.markBad(); e.markGood(2 * MIN + 40000);
  assert.equal(e.markGood(3 * MIN), false, "streak restarted at 2:40");
  assert.equal(e.onReminder("neck", 3 * MIN).stage, 3);
});

test("loud text reads as a repeat in both languages", () => {
  assert.equal(loudText("Lift your chin", false), "Repeated alert: Lift your chin");
  assert.equal(loudText("ارفع دقنك", true), "تنبيه متكرر: ارفع دقنك");
});
