import { test } from "node:test";
import assert from "node:assert/strict";
import { computeHabit, habitLevel } from "./habitScore.js";

const NOW = new Date(2026, 11, 17, 15, 0).getTime(); // 17 Dec 2026 15:00 local
const at = (dayOffset, h = 10, dur = 300, score = 70) => {
  const d = new Date(NOW); d.setDate(d.getDate() - dayOffset); d.setHours(h, 0, 0, 0);
  return { created_at: d.toISOString(), duration_sec: dur, avg_score: score };
};

test("empty history scores 0", () => {
  const h = computeHabit([], NOW);
  assert.equal(h.score, 0); assert.equal(h.activeDays, 0); assert.equal(h.days.length, 14);
});

test("counts calendar days, not rolling 24h windows", () => {
  // 23:00 yesterday and 01:00 today are two days
  const h = computeHabit([at(1, 23), at(0, 1)], NOW);
  assert.equal(h.activeDays, 2);
  assert.equal(h.days[13].has, true); assert.equal(h.days[12].has, true);
});

test("several sessions on one day count once", () => {
  assert.equal(computeHabit([at(0, 9), at(0, 11), at(0, 13)], NOW).activeDays, 1);
});

test("short or unscored sessions do not count", () => {
  assert.equal(computeHabit([at(0, 9, 20), at(1, 9, 300, 0)], NOW).activeDays, 0);
});

test("days outside the 14-day window do not count", () => {
  assert.equal(computeHabit([at(14), at(13)], NOW).activeDays, 1);
});

test("score is active days out of 14, no hidden bonus", () => {
  const s = [0, 1, 2, 3, 4, 5, 6].map((i) => at(i));
  const h = computeHabit(s, NOW);
  assert.equal(h.score, 50); assert.equal(h.level.key, "building");
  assert.equal(computeHabit(Array.from({ length: 14 }, (_, i) => at(i)), NOW).score, 100);
});

test("levels", () => {
  assert.equal(habitLevel(79).key, "building");
  assert.equal(habitLevel(80).key, "steady");
  assert.equal(habitLevel(24).key, "starting");
});
