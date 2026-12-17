import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "./analyticsSummary.js";

const NOW = new Date(2026, 11, 17, 18, 0).getTime();
const mk = (daysAgo, score, extra = {}) => {
  const d = new Date(NOW - daysAgo * 864e5); d.setHours(extra.hour ?? 10, 0, 0, 0);
  return { id: `${daysAgo}-${score}-${extra.hour ?? 10}`, created_at: d.toISOString(), duration_s: extra.dur ?? 600, avg_score: score, good_pct: extra.good ?? 60, ...extra };
};

test("empty", () => {
  const s = summarize([], "30d", NOW);
  assert.equal(s.count, 0); assert.equal(s.avg, null); assert.equal(s.delta, null);
  assert.equal(s.zones.cervical, null);
});

test("range filter and previous period", () => {
  const s = summarize([mk(1, 80), mk(3, 70), mk(10, 50), mk(40, 40)], "7d", NOW);
  assert.equal(s.count, 2); assert.equal(s.avg, 75);
  assert.equal(s.prevAvg, 50); assert.equal(s.delta, 25);
  assert.equal(summarize([mk(1, 80), mk(40, 40)], "all", NOW).delta, null);
});

test("short sessions are counted but not averaged", () => {
  const s = summarize([mk(1, 80), mk(1, 20, { dur: 30 })], "30d", NOW);
  assert.equal(s.count, 2); assert.equal(s.scoredCount, 1); assert.equal(s.avg, 80);
});

test("rolling average and order", () => {
  const s = summarize([mk(5, 50), mk(4, 60), mk(3, 70)], "30d", NOW);
  assert.deepEqual(s.series.map((p) => p.score), [50, 60, 70]);
  assert.equal(s.series[2].rolling, 60);
  assert.equal(s.sessions[0].avg_score, 70);
});

test("regions ignore unreliable readings and do not default to 100", () => {
  const s = summarize([
    mk(1, 70, { metrics: { neck_lean: { score: 50 }, head_tilt: { score: 90, reliable: false } } }),
    mk(2, 70, { metrics: { neck_lean: { score: 70 } } }),
  ], "30d", NOW);
  assert.equal(s.zones.cervical.score, 60);
  assert.equal(s.zones.lumbar, null);
  assert.equal(s.readings[0].k, "neck_lean");
});

test("time out of range sums deviated seconds", () => {
  const s = summarize([
    mk(1, 70, { dur: 600, deviation_summary: { neck_lean: { deviated_s: 120 } } }),
    mk(2, 70, { dur: 600, deviation_summary: { neck_lean: { deviated_s: 60 }, monitor_height: { deviated_s: 30 } } }),
  ], "30d", NOW);
  assert.equal(s.outOfRange[0].k, "neck_lean"); assert.equal(s.outOfRange[0].sec, 180);
  assert.equal(s.outOfRange[0].share, 0.15);
});

test("weekday and part of day", () => {
  const s = summarize([mk(1, 80, { hour: 9 }), mk(1, 60, { hour: 20 })], "30d", NOW);
  assert.equal(s.daypart[0].avg, 80); assert.equal(s.daypart[2].avg, 60);
  assert.equal(s.weekday.filter((d) => d.n).length, 1);
});

test("within-session drop from score_curve", () => {
  const curve = [80, 80, 80, 70, 70, 70, 60, 60, 60];
  const s = summarize([mk(1, 70, { score_curve: curve })], "30d", NOW);
  assert.equal(s.fatigue.declinePoints, 20);
});
