import assert from "node:assert/strict";
import { computeSessionStats, isScoredSession, scoreLabel, sessionOrdinals } from "./sessionStats.js";

const now = new Date(2026, 11, 16, 15, 0, 0).getTime();
const H = 3600000, D = 24 * H;
const s = (id, agoMs, score, dur) => ({ id, created_at_ms: now - agoMs, avg_score: score, duration_s: dur });

const list = [
  s("a", 1 * H, 70, 300),
  s("b", 2 * H, 0, 120),      // dark session: no score
  s("c", 3 * H, 90, 20),      // too short
  s("d", 1 * D, 50, 600),
  s("e", 2 * D, 60, 600),
  s("f", 9 * D, 40, 600),
  s("g", 40 * D, 80, 600),
];
const st = computeSessionStats(list, now);
assert.equal(st.count, 7);
assert.equal(st.scoredCount, 5);
assert.equal(st.avg, 60);               // (70+50+60+40+80)/5
assert.equal(st.todayCount, 3);
assert.equal(st.streak, 3);             // today, yesterday, 2 days ago
assert.equal(st.avg7, 60);              // 70, 50, 60
assert.equal(st.best, 80);
assert.equal(st.last, 70);
assert.equal(st.activeDays, 5);
assert.equal(isScoredSession({ avg_score: 0, duration_s: 600 }), false);
assert.equal(scoreLabel(85), "Excellent");
assert.equal(scoreLabel(69.9, true), "مقبول");

// streak survives until a full day without a session
const st2 = computeSessionStats([s("x", 1 * D, 70, 300), s("y", 2 * D, 70, 300)], now);
assert.equal(st2.streak, 2);
const st3 = computeSessionStats([s("x", 3 * D, 70, 300)], now);
assert.equal(st3.streak, 0);

const ord = sessionOrdinals(list);
assert.equal(ord.get("g"), 1);
assert.equal(ord.get("a"), 7);
assert.equal(computeSessionStats([], now).avg, null);
console.log("sessionStats: ok");
