/**
 * clinicalMetrics.js — the one place that turns stored session data into the
 * figures the AI surfaces (Coach, Insights, Reports, Predictive) are allowed to
 * show or send to a model.
 *
 * WHY THIS FILE EXISTS
 *
 * Those four screens each grew their own copy of the same derivations, and each
 * copy drifted into inventing numbers. The pattern was always the same shape:
 * take avg_score, apply an invented coefficient, attach a clinical label and
 * often a real academic citation, and render the result as a measurement.
 *
 *   neck_risk   = 100 - avg_score + (avg_score < 60 ? 20 : 0)     "71% neck"
 *   fatigue     = (100 - week_avg) * 0.6 + (sessions < 5 ? 30 : 10)
 *   burnout     = fatigue * 0.8 + (week_sessions > 5 ? 15 : 0)
 *   cervAngle   = avg_score < 55 ? "35-50" : ...                   "(Hansraj 2014)"
 *   cervLoad    = avg_score < 55 ? "18-27 kg" : ...
 *
 * Unrolled, burnout was 0.48 x (100 - week_avg): the posture score, printed a
 * third time under a third name. The four "independent" risk figures in the
 * clinical profile could never disagree with each other, because they were one
 * number. And the cervical angle keyed off a composite of thirteen metrics
 * including elbow angle and monitor height, so a user with a perfect neck and a
 * bad desk setup was told their neck was flexed 35-50 degrees.
 *
 * THE RULES THIS MODULE ENFORCES
 *
 * 1. A figure is computed from the metric it is named after, or it is null.
 * 2. null means "not measured" and must survive all the way to the screen and
 *    into the prompt. It is never coerced to 0 — a zero reads as a confident
 *    measurement of "none", which is the opposite of the truth.
 * 3. Unreliable readings are excluded. The engine already flags them; every
 *    consumer here honours `reliable !== false`.
 * 4. No coefficient without a source. Where the engine computes a real
 *    biomechanical figure (fhp_index.extra_load_kg, neck_angle_deg), that is
 *    what gets used. Where nothing measures the thing (burnout), no number is
 *    produced at all.
 *
 * Everything here is pure and synchronously testable; see clinicalMetrics.test.mjs.
 */

/** Mean, or null for an empty list — never 0, which is a real score. */
export function mean(xs) {
  const v = (xs || []).filter(Number.isFinite);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

const r0 = (x) => (x == null ? null : Math.round(x));
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/**
 * Pull one field off one metric across the most recent `n` sessions, keeping
 * only readings the engine marked reliable.
 *
 * `reliable` is absent on a few metrics that are always trustworthy, so the
 * test is `!== false` rather than `=== true`.
 */
export function metricSamples(sessions, key, field = "score", n = 10) {
  return (sessions || [])
    .slice(0, n)
    .map((s) => s?.metrics?.[key])
    .filter((m) => m && m.reliable !== false && Number.isFinite(m[field]))
    .map((m) => m[field]);
}

/** Mean *score* (0-100, higher is better) for a metric, or null. */
export function metricScore(sessions, key, n = 10) {
  return r0(mean(metricSamples(sessions, key, "score", n)));
}

/** Mean *measured value* for a metric — degrees, cm, whatever its unit is. */
export function metricValue(sessions, key, n = 10) {
  return r1(mean(metricSamples(sessions, key, "value", n)));
}

/**
 * The canonical body-zone metric map — ONE definition, because three existed
 * and they disagreed.
 *
 * pdfReports.js, firebase.js and SharedReportPage.jsx each had their own list,
 * each with a different set of names the engine never emits, so the same
 * session produced different zone risks depending on which artefact the patient
 * handed to their physiotherapist. All three now import this.
 *
 * Only metrics that genuinely localise to the zone. `monitor_height` and
 * `screen_distance` are environmental causes, not body measurements, so they
 * are deliberately absent; nothing below the trunk appears at all, because a
 * seated upper-body camera view cannot observe the hips or pelvis.
 */
export const ZONE_METRICS = {
  // "yaw" alongside "head_yaw": postureEngine.js (most sessions) emits this
  // reading as "head_yaw"; backend.py's analyze_front() (the MediaPipe-load-
  // failure fallback path, and the Enterprise API) computes the same head-
  // turn angle via solvePnP but stores it as "yaw" -- a session recorded
  // through that path had this reading sitting in its metrics object under
  // a name this zone never looked for, same gap as WorkforceAnalytics.jsx's
  // "arms" zone had for elbow_angle/wrist_angle. zoneRisk() below only
  // averages whatever keys actually resolve to a reading, so listing both
  // names can't double-count a session (each one only ever emits one).
  cervical: ["neck_lean", "head_tilt", "head_yaw", "yaw", "fhp_index"],
  thoracic: ["shoulder_level", "rounded_shoulders", "shoulder_elevation"],
  lumbar:   ["spine_lean", "torso_flexion", "trunk_rotation"],
};

/**
 * Risk for a body region, as the complement of the mean score of the metrics
 * that genuinely bear on it. Metrics with no reliable reading are dropped
 * rather than defaulted.
 *
 * The important part is `keys.filter(has a reading)`: an earlier version of
 * this idea (in the shared report) listed metric names the engine does not
 * emit — `fhp`, `spine_align`, `hip_angle` — and defaulted each missing one to
 * a perfect 100. With three of four names phantom, thoracic risk could not
 * mathematically exceed 25%, so a patient with severe rounded shoulders got a
 * green "4% - Low" on the report they handed their physiotherapist. Returning
 * null on no data, and counting only what was actually read, is what stops
 * that class of silent flooring.
 */
export function zoneRisk(sessions, keys, n = 10) {
  const per = keys
    .map((k) => metricScore(sessions, k, n))
    .filter((v) => v != null);
  if (!per.length) return null;
  return { risk: r0(100 - mean(per)), from: per.length, of: keys.length };
}

/**
 * Cervical load in kg above neutral, straight from the engine's own Hansraj
 * (2014) implementation.
 *
 * postureEngine computes this per frame from *measured* forward-head
 * displacement: pitch = atan2(distCm, 15cm), load = 4.5/cos(pitch) - 4.5. That
 * is the actual published method against an actual measurement — which is
 * exactly what the four hardcoded `avg_score < 55 ? "18-27 kg"` lookup tables
 * were pretending to be while the real number sat unread on every session doc.
 */
// Only side-view sessions count. The front camera cannot see head flexion: its
// forward-head figure is an estimate from how big the face looks, and quoting a
// kilogram load or a flexion angle from it told users a number nobody measured.
// The side photo (Side check) is the measurement path, so the load and angle
// come only from sessions saved with camera_view "side".
const sideOnly = (sessions) => (sessions || []).filter((s) => s?.camera_view === "side");

export function cervicalLoadKg(sessions, n = 10) {
  return r1(mean(metricSamples(sideOnly(sessions), "fhp_index", "extra_load_kg", n)));
}

/** Measured head flexion in degrees (the Hansraj input), or null. */
export function neckFlexionDeg(sessions, n = 10) {
  const fromFhp = mean(metricSamples(sideOnly(sessions), "fhp_index", "neck_angle_deg", n));
  if (fromFhp != null) return r0(fromFhp);
  // Sessions written before the engine emitted neck_angle_deg carry the
  // neck-lean angle, which is a different (lateral/sagittal lean) measurement
  // but still a measured angle rather than a bucket off the overall score.
  return null;
}

/**
 * Evenly-spaced sample of a series, preserving its overall shape.
 *
 * Sessions store `score_history` as a TAIL slice — App.jsx keeps the last 60
 * samples and firebase.js caps that to 30 — so at one sample per two seconds a
 * session document has carried only the final MINUTE of a session, however long
 * it ran. A "within-session decline" computed from that measures the first
 * twenty seconds of the last minute against the last twenty, which is not what
 * the label says and would have been a fresh instance of exactly the defect
 * this module exists to remove.
 *
 * The full series is in memory at save time (App.jsx's fullHistRef); decimating
 * it to the same 30 points costs no extra storage and keeps the whole span.
 */
export function decimate(arr, n = 30) {
  const a = (arr || []).filter(Number.isFinite);
  if (a.length <= n) return a;
  const out = [];
  for (let i = 0; i < n; i++) out.push(a[Math.round((i * (a.length - 1)) / (n - 1))]);
  return out;
}

/**
 * Within-session score decline — the only fatigue signal this product actually
 * has.
 *
 * Every session stores `score_history`, a series sampled through the session.
 * Comparing the last third against the first third measures whether the user's
 * posture degraded while they sat there, which is what "fatigue" is supposed to
 * mean. Returns points of decline (positive = got worse) averaged over the
 * sessions long enough to split into thirds, plus how many that was.
 *
 * Sessions with fewer than 9 samples are skipped rather than split into thirds
 * of two or three points, where a single noisy sample would dominate.
 *
 * This replaces `(100 - week_avg) * 0.6 + (sessions.length < 5 ? 30 : 10)`,
 * which measured no such thing: it was the weekly posture average inverted,
 * plus a step that made a user's "fatigue" drop 20 points the moment their
 * fifth session was recorded, and which could never read below 10 — so a
 * flawless week still reported fatigue.
 */
export function sessionFatigue(sessions, n = 10) {
  const declines = [];
  for (const s of (sessions || []).slice(0, n)) {
    // score_curve ONLY. `score_history` is a tail slice covering the last
    // minute of a session (see decimate() above), so computing a whole-session
    // decline from it would be a fabrication with measured-sounding
    // provenance. Sessions written before score_curve existed simply have no
    // reading, and every consumer already renders null as "not measured".
    const h = (s?.score_curve || []).filter(Number.isFinite);
    if (h.length < 9) continue;
    const t = Math.floor(h.length / 3);
    const first = mean(h.slice(0, t));
    const last = mean(h.slice(-t));
    if (first == null || last == null) continue;
    declines.push(first - last);
  }
  if (!declines.length) return null;
  return { declinePoints: r1(mean(declines)), from: declines.length };
}

const asDate = (v) => (v?.toDate ? v.toDate() : new Date(v || 0));
const DAY = 864e5;

/**
 * This week and last week, each reporting its own session count, and an average
 * that is null when that week had no sessions.
 *
 * `avg([])` returning 0 was fed to the clinical prompts across all four screens
 * as a literal `Last week: 0/100`, so a user who took a week off was described
 * to a physiotherapist persona as having scored zero out of a hundred — and the
 * trend it produced was `-100%`, which fired the decline and safety language.
 * The screens themselves rendered an honest em-dash while the prompt beside
 * them asserted the zero.
 */
/**
 * A session counts toward averages, bands and trends only if it ran at least a
 * minute and carries a real score. Shorter or score-0 sessions (dark room,
 * nobody in frame, stopped at once) stay in history but are not averaged.
 * Re-exported by lib/sessionStats.js, which every screen uses.
 */
export const MIN_SCORED_SECONDS = 60;
export function isScoredSession(s) {
  const sc = Number(s?.avg_score);
  const dur = Number(s?.duration_s ?? s?.duration_sec ?? s?.duration ?? 0);
  return Number.isFinite(sc) && sc > 0 && Number.isFinite(dur) && dur >= MIN_SCORED_SECONDS;
}

export function weekWindows(sessions, now = Date.now()) {
  const inWindow = (lo, hi) =>
    (sessions || []).filter((s) => {
      const ms = now - asDate(s.created_at).getTime();
      return ms >= lo && ms < hi;
    });
  const thisWeek = inWindow(0, 7 * DAY);
  const lastWeek = inWindow(7 * DAY, 14 * DAY);
  const scoreOf = (arr) => arr.filter(isScoredSession).map((s) => s.avg_score);
  const wAvg = r0(mean(scoreOf(thisWeek)));
  const lAvg = r0(mean(scoreOf(lastWeek)));
  return {
    thisWeek: { n: thisWeek.length, avg: wAvg },
    lastWeek: { n: lastWeek.length, avg: lAvg },
    // A trend needs both endpoints. Either side missing means "no comparison
    // possible", which is not the same as 0% ("measured, unchanged").
    trendPct: wAvg != null && lAvg != null && lAvg > 0
      ? Math.round(((wAvg - lAvg) / lAvg) * 100)
      : null,
  };
}

/**
 * Lifetime session count, and whether it is exact.
 *
 * The session list now holds every document for the user (firebase.js
 * getUserSessions, capped at 2000), so its length is the true count. The
 * profile's sessions_count drifted from it (128 stored vs 156 documents for one
 * account), so it is only used while the list has not loaded yet, or when the
 * list hit the cap.
 */
export function lifetimeSessions(profile, sessions, queryLimit = 2000) {
  const len = (sessions || []).length;
  if (len > 0 && len < queryLimit) return { count: len, exact: true };
  const n = profile?.sessions_count;
  if (Number.isFinite(n) && n >= len) return { count: n, exact: true };
  return { count: len, exact: len < queryLimit };
}

/**
 * How much of what we showed was actually measured — a real confidence signal,
 * to replace the invented "±15% error margin" that four screens quoted to a
 * clinical persona as instrument accuracy. Nothing in this codebase has ever
 * measured calibrated-vs-uncalibrated error, so no number was available to
 * quote; this one is at least computed from the engine's own reliability flags.
 */
export function readingReliability(sessions, n = 10) {
  let ok = 0;
  let total = 0;
  for (const s of (sessions || []).slice(0, n)) {
    for (const m of Object.values(s?.metrics || {})) {
      if (!m || typeof m !== "object" || !("reliable" in m)) continue;
      total++;
      if (m.reliable !== false) ok++;
    }
  }
  return total ? { pct: Math.round((ok / total) * 100), of: total } : null;
}

/**
 * Render a nullable measurement for a prompt or a label. Callers pass the unit;
 * null becomes an explicit "not measured" rather than a silent 0.
 */
export function fmtMeasure(v, unit, isAr = false) {
  if (v == null) return isAr ? "غير متاح (لم يُقَس)" : "not measured";
  return `${v}${unit || ""}`;
}

/**
 * Metrics that are internal scoring adjustments or raw diagnostic readouts,
 * not postural findings. They must never be rendered as a metric row or
 * folded into a zone.
 *
 * `position_penalty` is a deduction in points and `session_fatigue` is a
 * scoring adjustment, both with a `score` field that looks exactly like a
 * real metric's. The rest carry no `score` field at all (backend.py's
 * analyze_front() never put one on them) — a generic walk that defaults a
 * missing score to 100 (every one of this file's four other callers used
 * to, independently, before each was pointed at this shared set) turns
 * them into fake "100, Low Priority" rows: `neck_source`/`head_pose_detail`/
 * `shoulder_width_ratio` are pure diagnostic readouts (neck_source.value is
 * literally the string "solvePnP+nose_blend"), `spine_upper`/`spine_mid`/
 * `spine_lower` are the three raw segment angles `spine_lean` (a real,
 * already-listed metric) is already a weighted composite of, `kyphosis_pen`
 * is a correction term folded into spine_lean's value rather than a fault
 * of its own, and `head_creep`'s own severity ("severe"/"mild") never gets
 * read this way, so a genuinely severe forward-head-creep trend could print
 * as "Low Priority" right next to the real posture metrics.
 *
 * This set used to be re-declared ad hoc in pdfReports.js, SharedReportPage.jsx,
 * ui/index.jsx and App.jsx — each independently, each missing a different
 * subset of these names, which is exactly how the bug above kept recurring.
 * Every one of those now imports this one set instead of keeping its own.
 */
export const NON_POSTURAL_METRICS = new Set([
  "session_fatigue",
  "position_penalty",
  "confidence_val",
  "neck_source",
  "head_pose_detail",
  "shoulder_width_ratio",
  "spine_upper",
  "spine_mid",
  "spine_lower",
  "kyphosis_pen",
  "head_creep",
]);

/**
 * Session time in ms, tolerant of every shape `created_at` takes.
 *
 * A Firestore `serverTimestamp()` is NULL in the local cache until the server
 * acknowledges the write, so the session a user just finished has no usable
 * timestamp for the length of the round trip. Every sort in the app read
 * `created_at` and fell back to 0, which put that session at the very bottom
 * of the user's own history — indistinguishable from "it didn't save".
 * `created_at_ms` is a client-clock copy written alongside it.
 */
export function sessionTimeMs(s) {
  const c = s?.created_at;
  let t = c?.toDate?.()?.getTime?.()
       ?? (c?.seconds != null ? c.seconds * 1000 : null)
       ?? (c?._seconds != null ? c._seconds * 1000 : null);
  // Sessions saved through the server or the offline queue carry created_at as
  // an ISO string, a Date or epoch ms. Those used to read as 0, so Analytics
  // ("All") saw 49 of 165 sessions and 1 h 33 of 246 minutes (23 Dec).
  if (t == null && c != null) {
    const v = c instanceof Date ? c.getTime() : typeof c === "number" ? c : Date.parse(c);
    if (Number.isFinite(v) && v > 0) t = v;
  }
  return t ?? s?.created_at_ms ?? 0;
}

/** Newest first. */
export const bySessionTimeDesc = (a, b) => sessionTimeMs(b) - sessionTimeMs(a);

/**
 * "N points better than your first sessions" — the first three sessions that
 * carry a real score, against the three most recent.
 *
 * Returns null rather than a number whenever the comparison would not mean
 * anything. Three separate ways it used to mean nothing:
 *
 *   - Sessions with no score counted as ZERO. `(s.avg_score || 0)` turned a
 *     session that failed to record a score into a session scored 0, and those
 *     are almost always the earliest ones — so the oldest window averaged near
 *     zero and the widget congratulated a first-week user on a fifty-point
 *     improvement they had not made.
 *   - At four sessions the two windows OVERLAPPED: slice(0,3) is [0,1,2] and
 *     slice(-3) is [1,2,3], sharing two of three. The "comparison" was largely
 *     a session against itself. Six is the first count at which they are
 *     disjoint.
 *   - A swing wider than 60 points is not posture improving, it is data. The
 *     score range that real sessions occupy is nothing like that wide.
 *
 * @param {Array} sessions newest-first
 */
export function sessionTrend(sessions, { minSessions = 6, noise = 2, implausible = 60 } = {}) {
  const scored = (sessions || []).filter(s => Number.isFinite(s?.avg_score) && s.avg_score > 0);
  if (scored.length < minSessions) return null;
  const recent3 = scored.slice(0, 3);
  const first3  = scored.slice(-3);
  const firstAvg = Math.round(first3.reduce((a, s) => a + s.avg_score, 0) / first3.length);
  const lastAvg  = Math.round(recent3.reduce((a, s) => a + s.avg_score, 0) / recent3.length);
  const diff = lastAvg - firstAvg;
  if (Math.abs(diff) < noise || Math.abs(diff) > implausible) return null;
  return { diff, firstAvg, lastAvg, improving: diff > 0, n: scored.length };
}
