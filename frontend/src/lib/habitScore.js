// Habit score: how many of the last 14 calendar days had at least one real
// session (a minute or longer with a score, the same rule as every average in
// the app). It measures regularity, not how good the posture was; the score
// itself lives in "Your progress".
//
// Before this file the card counted rolling 24-hour windows (so a session at
// 23:00 yesterday and one at 01:00 today could be the same "day"), counted
// sessions of a few seconds, and added up to 20 hidden points for the daily
// check-in streak. Its own 14-day strip used calendar days, so the number and
// the strip could disagree. Now both come from here.
//
// Why 14 days and why a missed day is not punished: in Lally et al. 2010
// (Eur J Soc Psychol 40:998-1009, n=96) missing a single day did not
// measurably slow habit formation, while overall repetition did.
import { isScoredSession } from "./clinicalMetrics.js";

export const HABIT_WINDOW_DAYS = 14;

function timeOf(s) {
  const t = s?.created_at?.toDate?.() ?? new Date(s?.created_at || 0);
  const ms = t instanceof Date ? t.getTime() : NaN;
  return Number.isFinite(ms) ? ms : 0;
}
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export const HABIT_LEVELS = [
  { min: 80, key: "steady",   en: "Steady habit",  ar: "عادة ثابتة",  color: "#10b981" },
  { min: 50, key: "building", en: "Building",      ar: "تتكوّن",      color: "#1a56db" },
  { min: 25, key: "irregular",en: "Irregular",     ar: "غير منتظمة",  color: "#f59e0b" },
  { min: 0,  key: "starting", en: "Just starting", ar: "في البداية",   color: "#94a3b8" },
];

export function habitLevel(score) {
  return HABIT_LEVELS.find((l) => score >= l.min) || HABIT_LEVELS[HABIT_LEVELS.length - 1];
}

/**
 * @param {Array} sessions  session documents, any order
 * @param {number} now      for tests
 * @returns {{score:number, activeDays:number, days:Array<{date:Date, has:boolean, count:number}>, level:object}}
 *          days runs oldest to newest, the last entry is today.
 */
export function computeHabit(sessions, now = Date.now()) {
  const perDay = new Map();
  for (const s of sessions || []) {
    if (!s || !isScoredSession(s)) continue;
    const ms = timeOf(s);
    if (!ms || ms > now) continue;
    const k = dayKey(ms);
    perDay.set(k, (perDay.get(k) || 0) + 1);
  }
  const days = [];
  for (let i = HABIT_WINDOW_DAYS - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const count = perDay.get(dayKey(d.getTime())) || 0;
    days.push({ date: d, has: count > 0, count });
  }
  const activeDays = days.filter((d) => d.has).length;
  const score = Math.round((activeDays / HABIT_WINDOW_DAYS) * 100);
  return { score, activeDays, days, level: habitLevel(score) };
}
