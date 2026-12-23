// One place that turns a user's session documents into the numbers the app
// shows. Before this file, the dashboard, Sessions, Details, Trend, Season,
// the reports and the PDFs each did their own arithmetic on different inputs
// (the stale profile doc, an arbitrary 50 sessions, all sessions, only long
// ones), so one account showed six session counts and six averages at once.
//
// Rules, applied everywhere:
//   count        every saved session document.
//   scored       a session counts toward averages only if it ran at least
//                MIN_SCORED_SECONDS and has a real score (> 0). Short or
//                dark/empty sessions are kept in history but do not pull the
//                average around.
//   avg          mean avg_score of scored sessions, rounded.
//   streak       consecutive local days with a session, ending today or
//                yesterday (a streak is not broken until a full day passes).
//   bands        the same five bands as the live score (postureEngine
//                gradeScore): 85 / 70 / 55 / 40.
import { sessionTimeMs, bySessionTimeDesc, isScoredSession, MIN_SCORED_SECONDS } from "./clinicalMetrics.js";

export { isScoredSession, MIN_SCORED_SECONDS };
const DAY = 86400000;

export function sessionDurationS(s) {
  const v = Number(s?.duration_s ?? s?.duration_sec ?? s?.duration ?? 0);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

export function sessionScore(s) {
  const v = Number(s?.avg_score);
  return Number.isFinite(v) ? v : null;
}

export const SCORE_BANDS = [
  { min: 85, key: "excellent", en: "Excellent", ar: "ممتاز", color: "#10b981" },
  { min: 70, key: "good",      en: "Good",      ar: "جيد",   color: "#22c55e" },
  { min: 55, key: "fair",      en: "Fair",      ar: "مقبول", color: "#f59e0b" },
  { min: 40, key: "poor",      en: "Poor",      ar: "ضعيف",  color: "#ef4444" },
  { min: 0,  key: "low",       en: "Low",       ar: "منخفض", color: "#ef4444" },
];

export function scoreBand(score) {
  const v = Number(score);
  if (!Number.isFinite(v)) return null;
  return SCORE_BANDS.find((b) => v >= b.min) || SCORE_BANDS[SCORE_BANDS.length - 1];
}

export function scoreLabel(score, isAr = false) {
  const b = scoreBand(score);
  return b ? (isAr ? b.ar : b.en) : "—";
}

export function scoreColor(score) {
  return scoreBand(score)?.color || "#94a3b8";
}

function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const r0 = (v) => (v == null ? null : Math.round(v));

/**
 * @param {Array} sessions  session documents, any order
 * @param {number} now      for tests
 */
export function computeSessionStats(sessions, now = Date.now()) {
  const all = [...(sessions || [])].filter(Boolean).sort(bySessionTimeDesc);
  const scored = all.filter(isScoredSession);
  const scores = scored.map(sessionScore);

  const today0 = startOfDay(now);
  const d = new Date(now);
  const month0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const within = (arr, lo) => arr.filter((s) => sessionTimeMs(s) >= lo);

  const days = new Set(all.map((s) => sessionTimeMs(s)).filter((t) => t > 0).map(dayKey));
  let streak = 0;
  // Start from today if there is a session today, otherwise yesterday.
  let cursor = days.has(dayKey(today0)) ? today0 : today0 - DAY;
  while (days.has(dayKey(cursor))) {
    streak++;
    cursor = startOfDay(cursor - DAY / 2);
  }

  const last7 = within(scored, now - 7 * DAY);
  const prev7 = scored.filter((s) => {
    const t = sessionTimeMs(s);
    return t >= now - 14 * DAY && t < now - 7 * DAY;
  });

  const last30 = within(scored, now - 30 * DAY);
  const prev30 = scored.filter((s) => {
    const t = sessionTimeMs(s);
    return t >= now - 60 * DAY && t < now - 30 * DAY;
  });

  const bands = { excellent: 0, good: 0, fair: 0, poor: 0, low: 0 };
  for (const sc of scores) bands[scoreBand(sc).key]++;

  const totalSeconds = all.reduce((a, s) => a + sessionDurationS(s), 0);

  return {
    count: all.length,
    scoredCount: scored.length,
    shortCount: all.length - scored.length,
    avg: r0(mean(scores)),
    best: scores.length ? Math.round(Math.max(...scores)) : null,
    last: scored.length ? Math.round(sessionScore(scored[0])) : null,
    lastAny: all.length ? sessionScore(all[0]) : null,
    avg7: r0(mean(last7.map(sessionScore))),
    avgPrev7: r0(mean(prev7.map(sessionScore))),
    n7: last7.length,
    avg30: r0(mean(last30.map(sessionScore))),
    avgPrev30: r0(mean(prev30.map(sessionScore))),
    todayCount: within(all, today0).length,
    monthCount: within(all, month0).length,
    activeDays: days.size,
    streak,
    totalMinutes: Math.round(totalSeconds / 60),
    bands,
    sorted: all,
    scored,
  };
}

/**
 * Display numbers for a list of sessions: the position of each session in the
 * user's own history (1 = first ever), counted from the documents rather than
 * the stored session_number, which restarted and duplicated (#1-#10 twice) when
 * the profile counter was reset.
 */
export function sessionOrdinals(sessions) {
  const asc = [...(sessions || [])].filter(Boolean).sort((a, b) => sessionTimeMs(a) - sessionTimeMs(b));
  const map = new Map();
  asc.forEach((s, i) => map.set(s.id ?? s, i + 1));
  return map;
}

/**
 * The profile document with its derived numbers replaced by ones computed from
 * the session documents. The stored fields drifted (128 vs 156 sessions, an
 * average of 50 against a real 56.7, a 30-day trend stuck at 0), and dozens of
 * screens read them straight off the profile. App.jsx exposes this overlay as
 * `profile`, so every one of those screens gets the same numbers as the
 * dashboard without each being rewritten. Until sessions load, the stored
 * values stand.
 */
export function withSessionStats(profile, sessions, now = Date.now()) {
  if (!profile || !Array.isArray(sessions) || sessions.length === 0) return profile;
  const st = computeSessionStats(sessions, now);
  return {
    ...profile,
    sessions_count: st.count,
    avg_score: st.avg ?? 0,
    streak_days: st.streak,
    // An average, not the best single session: achievements like "average
    // 90+" were unlocked by one good session.
    best_avg_score: Math.max(Number(profile.best_avg_score) || 0, st.avg || 0),
    best_streak: Math.max(Number(profile.best_streak) || 0, st.streak),
    sessions_this_month: st.monthCount,
    score_trend_30d: st.avg30 != null && st.avgPrev30 != null ? st.avg30 - st.avgPrev30 : 0,
    _stats: st,
  };
}

// Session average, recency-weighted: later samples get up to 3x the weight of
// the first ones, so 45 min of slumping after 5 good minutes shows. One
// function for both the live "Session average" tile and the saved avg_score,
// so the two can never disagree again.
export function sessionAverage(hist) {
  const h = (hist || []).filter(Number.isFinite);
  const n = h.length;
  if (!n) return 0;
  let wSum = 0, wTotal = 0;
  h.forEach((s, i) => {
    const w = 1 + (i / Math.max(n - 1, 1)) * 2;
    wSum += s * w; wTotal += w;
  });
  return Math.round(wSum / wTotal);
}
