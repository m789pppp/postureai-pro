// The numbers behind the Personal analytics screen, for one date range.
// Same rules as the dashboard and the PDFs: a session counts toward averages
// only if it ran a minute or longer with a real score (isScoredSession), body
// regions use ZONE_METRICS, and a missing reading is null, never 0 or 100.
import { isScoredSession, ZONE_METRICS, NON_POSTURAL_METRICS, sessionFatigue, sessionTimeMs as tsMs, mean } from "./clinicalMetrics.js";

// Firestore Timestamp, {seconds}, created_at_ms, or an ISO string (demo data).
export function sessionTimeMs(s) {
  const t = tsMs(s);
  if (t) return t;
  const d = typeof s?.created_at === "string" || typeof s?.created_at === "number" ? new Date(s.created_at).getTime() : NaN;
  return Number.isFinite(d) ? d : 0;
}

const DAY = 864e5;
const r0 = (x) => (x == null ? null : Math.round(x));
const durS = (s) => {
  const v = Number(s?.duration_s ?? s?.duration_sec ?? s?.duration ?? 0);
  return Number.isFinite(v) && v > 0 ? v : 0;
};
// A stored score of exactly 0 with no measured value is a reading that was
// never taken (older sessions saved it that way). Counting it made Analytics
// list "Shoulder Balance 0" and "Spine 0" (23 Dec).
const metricScore = (m) => {
  if (typeof m === "number") return Number.isFinite(m) && m > 0 ? m : null;
  if (!m || m.reliable === false) return null;
  if (!Number.isFinite(m.score)) return null;
  if (m.score === 0 && !Number.isFinite(Number(m.value))) return null;
  return m.score;
};

export const RANGES = { "7d": 7, "30d": 30, "90d": 90, all: null };

// Morning 5-12, afternoon 12-17, evening 17-22, night 22-5 (local time).
export const DAYPARTS = ["morning", "afternoon", "evening", "night"];
const daypartOf = (h) => (h >= 5 && h < 12 ? 0 : h >= 12 && h < 17 ? 1 : h >= 17 && h < 22 ? 2 : 3);

/**
 * @param {Array} sessions  every session document of the user, any order
 * @param {string} range    "7d" | "30d" | "90d" | "all"
 * @param {number} now      for tests
 */
export function summarize(sessions, range = "30d", now = Date.now()) {
  const days = RANGES[range] ?? null;
  const all = (sessions || []).filter(Boolean);
  const from = days ? now - days * DAY : -Infinity;
  const inRange = all.filter((s) => { const t = sessionTimeMs(s); return t > 0 && t >= from && t <= now; })
    .sort((a, b) => sessionTimeMs(a) - sessionTimeMs(b));
  const scored = inRange.filter(isScoredSession);
  const scores = scored.map((s) => s.avg_score);

  // The period before, of the same length, for the change figure.
  let prevAvg = null;
  if (days) {
    const prev = all.filter((s) => { const t = sessionTimeMs(s); return t >= from - days * DAY && t < from; }).filter(isScoredSession);
    prevAvg = r0(mean(prev.map((s) => s.avg_score)));
  }
  const avg = r0(mean(scores));

  const goodVals = scored.map((s) => Number(s.good_pct)).filter(Number.isFinite);
  const totalSec = inRange.reduce((a, s) => a + durS(s), 0);
  const scoredSec = scored.reduce((a, s) => a + durS(s), 0);
  const activeDays = new Set(scored.map((s) => new Date(sessionTimeMs(s)).toDateString())).size;

  // Series for the chart, oldest first, with a 5-session rolling average.
  const series = scored.map((s, i) => ({
    t: sessionTimeMs(s), score: Math.round(s.avg_score),
    rolling: Math.round(mean(scores.slice(Math.max(0, i - 4), i + 1))),
    id: s.id || s.session_id || i,
  }));

  // Body regions and single readings, averaged over the sessions that measured them.
  const perMetric = {};
  for (const s of scored) {
    for (const [k, m] of Object.entries(s.metrics || {})) {
      if (k.startsWith("_") || NON_POSTURAL_METRICS.has(k)) continue;
      const v = metricScore(m);
      if (v == null) continue;
      (perMetric[k] ||= []).push(v);
    }
  }
  const zones = {};
  for (const [z, keys] of Object.entries(ZONE_METRICS)) {
    const perSession = scored.map((s) => mean(keys.map((k) => metricScore(s.metrics?.[k])).filter((v) => v != null))).filter((v) => v != null);
    zones[z] = perSession.length ? { score: r0(mean(perSession)), n: perSession.length } : null;
  }
  const readings = Object.entries(perMetric)
    .map(([k, v]) => ({ k, score: r0(mean(v)), n: v.length }))
    .sort((a, b) => a.score - b.score);

  // Time outside the comfortable range, from each session's deviation_summary.
  const outSec = {};
  for (const s of scored) {
    for (const [k, d] of Object.entries(s.deviation_summary || {})) {
      const v = Number(d?.deviated_s);
      if (Number.isFinite(v) && v > 0) outSec[k] = (outSec[k] || 0) + v;
    }
  }
  const outOfRange = Object.entries(outSec)
    .map(([k, sec]) => ({ k, sec: Math.round(sec), share: scoredSec ? Math.min(1, sec / scoredSec) : null }))
    .sort((a, b) => b.sec - a.sec);

  // When: day of week and part of day.
  const wd = Array.from({ length: 7 }, () => []);
  const dp = Array.from({ length: 4 }, () => []);
  for (const s of scored) {
    const d = new Date(sessionTimeMs(s));
    wd[d.getDay()].push(s.avg_score);
    dp[daypartOf(d.getHours())].push(s.avg_score);
  }
  const weekday = wd.map((v) => ({ avg: r0(mean(v)), n: v.length }));
  const daypart = dp.map((v, i) => ({ key: DAYPARTS[i], avg: r0(mean(v)), n: v.length }));

  const bySetup = {};
  for (const s of scored) { const k = s.setup_type || "_none"; (bySetup[k] ||= []).push(s.avg_score); }
  const setups = Object.entries(bySetup).map(([key, v]) => ({ key, n: v.length, avg: r0(mean(v)) })).sort((a, b) => b.n - a.n);

  // Within a session: points lost between the first and last third.
  const fatigue = sessionFatigue([...scored].reverse(), scored.length);

  const bands = { good: 0, fair: 0, low: 0 };
  for (const v of scores) bands[v >= 70 ? "good" : v >= 55 ? "fair" : "low"]++;

  return {
    range, days, count: inRange.length, scoredCount: scored.length, shortCount: inRange.length - scored.length,
    avg, prevAvg, delta: avg != null && prevAvg != null ? avg - prevAvg : null,
    best: scores.length ? Math.round(Math.max(...scores)) : null,
    goodPct: r0(mean(goodVals)), totalSec, activeDays,
    series, zones, readings, outOfRange, weekday, daypart, setups, fatigue, bands,
    sessions: [...inRange].reverse(),
  };
}
