/**
 * pdfReports.js — every Posmoz PDF.
 *
 * Layout, type, colour and Arabic handling live in pdfKit.js so all seven
 * reports read as one product. This file holds what each report says and the
 * data behind it.
 *
 * Ground rules for every report:
 *  - A reading the engine could not take is "not measured", never a score.
 *  - Front-camera numbers are estimates for prevention. Every report says so
 *    and points to Side check for an accurate neck angle.
 *  - No number without a source: no invented population ranges, no financial
 *    figures unless the organisation entered its own inputs.
 *  - Sessions are compared only within the same desk setup, or the report
 *    says plainly that the setups differ.
 */
import { tierAtLeast } from "./tierQuality.js";
import { isScoredSession, computeSessionStats } from "./sessionStats.js";
import { ZONE_METRICS, NON_POSTURAL_METRICS } from "./clinicalMetrics.js";
import { METRIC_LABELS, METRIC_LABELS_AR, ZONE_NAMES, FIX, BREAK_TIP } from "./postureText.js";
import {
  C, createReport, pdfSafeText, scoreInk, scoreBar, scoreWord, setupLabel,
  fmtDate, fmtDateLong, fmtTime, fmtDur, fileName, toDate,
} from "./pdfKit.js";

/** Kept under its old name for callers and tests. */
export function _pdfSafeText(s, keepArabic = false) { return pdfSafeText(s, keepArabic); }

// ── Metric labels (used in PDF tables) ───────────────────────────
// Keys must match the ACTUAL keys the posture engine emits (see
// postureEngine.js metrics object): fhp_index, shoulder_level,
// rounded_shoulders, elbow_angle, monitor_height, screen_distance …
// Missing aliases previously fell through to a naive title-case that
// produced wrong labels like "Fhp Index".
// Meta/diagnostic fields the engine attaches to a metrics object that are
// not real posture metrics with an "ideal angle" to correct — the `sc =
// v?.score??100` fallback a few lines down turns any of these into a fake
// "100, Low Priority" row if they aren't excluded first. This used to be a
// locally-declared set (and three OTHER files each kept their own,
// independently drifting, copy of the same concept) — see
// NON_POSTURAL_METRICS's own doc comment in clinicalMetrics.js for the
// full list and why each entry is there. Kept under its old local name so
// the three `.has()` call sites below didn't all need touching too.
const META_METRIC_KEYS = NON_POSTURAL_METRICS;


// ── Readings ─────────────────────────────────────────────────────────
/**
 * One metric's score, or null when there isn't one: a key the engine never
 * emitted and a metric it marked unmeasurable (reliable:false) are both
 * "no reading", never a default of 100.
 */
export function _metricScore(metrics, k) {
  const m = metrics?.[k];
  if (typeof m === "number") return Number.isFinite(m) ? m : null;
  if (!m || m.reliable === false) return null;
  return Number.isFinite(m.score) ? m.score : null;
}

const _ZONES = ZONE_METRICS;

/** Average score of each body region's readings, or null when none was measured. */
function _zoneScores(metrics) {
  const out = { cervical: null, thoracic: null, lumbar: null };
  if (!metrics) return out;
  for (const [zone, keys] of Object.entries(_ZONES)) {
    const vals = keys.map(k => _metricScore(metrics, k)).filter(v => v !== null);
    out[zone] = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  }
  return out;
}

// Sentence case in English ("Forward head posture"), keeping acronyms such as RULA and ISO.
const _sentence = t => String(t).split(" ").map((w, i) => (/^[A-Z0-9]{2,}$/.test(w) ? w : i ? w.toLowerCase() : w)).join(" ");
const _fallbackLabel = k => k.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const _label = (k, ar) => (ar ? METRIC_LABELS_AR[k] || _fallbackLabel(k) : _sentence(METRIC_LABELS[k] || _fallbackLabel(k)));
const _isMetric = (metrics, k) => !k.startsWith("_") && !META_METRIC_KEYS.has(k) && metrics?.[k] != null;

function _reading(v) {
  const val = v && typeof v === "object" ? v.value : null;
  if (typeof val !== "number" || !Number.isFinite(val)) return "-";
  const unit = v.unit === "depth" || v.unit === "pts" ? "" : (v.unit === "deg" ? "°" : (v.unit || ""));
  return `${Math.round(val * 10) / 10}${unit === "cm" ? " cm" : unit}`;
}

/** Measured readings, worst first, and the names of those that were not measured. */
function _readings(metrics, ar) {
  const rows = [], missing = [];
  for (const k of Object.keys(metrics || {})) {
    if (!_isMetric(metrics, k)) continue;
    const sc = _metricScore(metrics, k);
    if (sc === null) { missing.push(_label(k, ar)); continue; }
    rows.push({ k, label: _label(k, ar), score: Math.round(sc), reading: _reading(metrics[k]) });
  }
  rows.sort((a, b) => a.score - b.score);
  return { rows, missing: [...new Set(missing)] };
}

function _fixes(rows, ar, max = 4) {
  const seen = new Set(), out = [];
  for (const r of rows) {
    if (r.score >= 70 || !FIX[r.k]) continue;
    const t = FIX[r.k][ar ? "ar" : "en"];
    if (seen.has(t)) continue;
    seen.add(t); out.push(t);
    if (out.length >= max) break;
  }
  out.push(BREAK_TIP[ar ? "ar" : "en"]);
  return out;
}

/** Desk changes as plan steps: one per weak reading, then the break tip. */
function _fixSteps(rows, ar, max = 4) {
  const seen = new Set(), out = [];
  for (const r of rows) {
    if (r.score >= 70 || !FIX[r.k]) continue;
    const t = FIX[r.k][ar ? "ar" : "en"];
    if (seen.has(t)) continue;
    seen.add(t); out.push({ title: r.label, text: t, dose: ar ? "الآن" : "Now", tone: r.score < 55 ? "high" : undefined });
    if (out.length >= max) break;
  }
  out.push({ title: ar ? "فواصل حركة" : "Movement breaks", text: BREAK_TIP[ar ? "ar" : "en"], dose: ar ? "كل 30 دقيقة" : "Every 30 min" });
  return out;
}

// ── Small helpers ────────────────────────────────────────────────────
const _ms = s => toDate(s?.created_at)?.getTime() || 0;
const _dur = s => Number(s?.duration_s ?? s?.duration_sec ?? s?.duration ?? 0) || 0;
const _avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const _round = v => (v == null ? null : Math.round(v));
const _tierOf = t => (!t ? "standard" : t.includes("elite") || t === "enterprise" || t === "premium" ? "elite"
  : t.includes("pro") || t === "growth" ? "professional" : t);
const _nameOf = (profile, user, ar) =>
  String(profile?.name || profile?.full_name || user?.displayName || user?.email?.split("@")[0] || (ar ? "مستخدم" : "User"))
    .replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();
const _sid = s => s?.id || s?.session_id || null;

/** Position of a session in the user's history, 1 = first. */
function _sessionNumber(session, all = [], given) {
  if (given) return given;
  const id = _sid(session);
  const i = id ? all.findIndex(s => _sid(s) === id) : -1;
  return i >= 0 ? all.length - i : all.length + 1;
}

function _downsample(vals, max = 120) {
  const v = (vals || []).filter(x => typeof x === "number" && Number.isFinite(x));
  if (v.length <= max) return v;
  const step = v.length / max, out = [];
  for (let i = 0; i < max; i++) {
    const seg = v.slice(Math.floor(i * step), Math.floor((i + 1) * step));
    out.push(_avg(seg));
  }
  return out;
}
function _rolling(vals, w = 5) {
  return vals.map((_, i) => _avg(vals.slice(Math.max(0, i - w + 1), i + 1)));
}
/**
 * An Arabic count with the noun in the right form: 1 and 2 have their own
 * words, 3 to 10 take the plural, 11 to 99 the accusative singular, and
 * round hundreds the plain singular ("يوم واحد", "3 أيام", "32 يوماً").
 */
const AR_NOUN = {
  day:      ["يوم واحد", "يومان", "أيام", "يوماً", "يوم"],
  person:   ["شخص واحد", "شخصان", "أشخاص", "شخصاً", "شخص"],
  member:   ["عضو واحد", "عضوان", "أعضاء", "عضواً", "عضو"],
  employee: ["موظف واحد", "موظفان", "موظفين", "موظفاً", "موظف"],
  session:  ["جلسة واحدة", "جلستان", "جلسات", "جلسة", "جلسة"],
};
export function arCount(n, noun) {
  const w = AR_NOUN[noun]; const k = Math.abs(Math.round(Number(n) || 0)), r = k % 100;
  if (k === 1) return w[0];
  if (k === 2) return w[1];
  if (r >= 3 && r <= 10) return `${k} ${w[2]}`;
  if (r >= 11 && r <= 99) return `${k} ${w[3]}`;
  return `${k} ${w[4]}`;
}
const _mmss = sec => { const v = Math.max(0, Math.round(sec || 0)); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`; };

// Weekly goal and exercise plan (Elite) — mirrors EliteGoals.jsx / ExercisePlan.jsx.
function _exWeekKey(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  return `${y}-W${String(Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7)).padStart(2, "0")}`;
}
function _exWindowAvg(sessions, fromMs, toMs) {
  const sc = (sessions || []).filter(s => { const m = _ms(s); return m >= fromMs && m < toMs && isScoredSession(s); }).map(s => s.avg_score);
  return sc.length ? Math.round(_avg(sc)) : null;
}
function _exSlopePerDay(sessions, days = 30) {
  const cutoff = Date.now() - days * 86400000;
  const pts = (sessions || []).filter(isScoredSession).map(s => ({ t: _ms(s), y: s.avg_score })).filter(p => p.t >= cutoff).sort((a, b) => a.t - b.t);
  if (pts.length < 4) return null;
  const xs = pts.map(p => (p.t - pts[0].t) / 86400000), ys = pts.map(p => p.y), n = xs.length;
  const sx = xs.reduce((a, b) => a + b, 0), sy = ys.reduce((a, b) => a + b, 0);
  const sxy = xs.reduce((a, x, i) => a + x * ys[i], 0), sx2 = xs.reduce((a, x) => a + x * x, 0);
  const den = n * sx2 - sx * sx;
  return Math.abs(den) < 1e-6 ? null : (n * sxy - sx * sy) / den;
}

function _goalSection(R, goal, sessions) {
  const ar = R.isAr, now = Date.now(), WK = 7 * 86400000;
  const cur = _exWindowAvg(sessions, now - WK, now + 1), prev = _exWindowAvg(sessions, now - 2 * WK, now - WK);
  const slope = _exSlopePerDay(sessions);
  R.h2(ar ? "هدفك الأسبوعي" : "Your weekly goal");
  R.stats([
    { value: cur ?? "-", label: ar ? "متوسط آخر 7 أيام" : "Last 7 days average", color: scoreInk(cur) },
    { value: goal, label: ar ? "الهدف" : "Goal", color: C.ink },
    { value: cur != null && prev != null ? `${cur - prev > 0 ? "+" : ""}${cur - prev}` : "-", label: ar ? "مقارنة بالأسبوع السابق" : "Change from the week before",
      color: cur != null && prev != null ? (cur - prev > 0 ? C.good : cur - prev < 0 ? C.low : C.ink) : C.ink },
  ]);
  const msg = cur != null && cur >= goal
    ? (ar ? "وصلت إلى هدفك. حافظ عليه أسبوعاً كاملاً قبل أن ترفعه." : "You reached your goal. Hold it for a full week before raising it.")
    : slope != null && slope > 0.05
      ? (ar ? `بالمعدل الحالي، وهو +${slope.toFixed(1)} نقطة يومياً، تصل إلى الهدف خلال ${Math.ceil((goal - (cur || 0)) / slope)} يوماً تقريباً.`
            : `At the current rate (+${slope.toFixed(1)} points a day) you reach the goal in about ${Math.ceil((goal - (cur || 0)) / slope)} days.`)
      : slope != null && slope < -0.05
        ? (ar ? "النتيجة تنخفض في آخر 30 يوماً. راجع خطة التمارين وإعداد المكتب." : "Your score is going down over the last 30 days. Look again at the exercise plan and the desk setup.")
        : (ar ? "النتيجة ثابتة. جلسة إضافية في اليوم تساعد على التحرك نحو الهدف." : "Your score is flat. One extra session a day helps you move towards the goal.");
  R.para(msg);
}

const _EX_AREA = {
  neck:      { en: "Neck and forward head", ar: "الرقبة وتقدم الرأس" },
  shoulders: { en: "Shoulders and chest",   ar: "الكتفان والصدر" },
  spine:     { en: "Back and trunk",        ar: "الظهر والجذع" },
  recovery:  { en: "Recovery and habits",   ar: "التعافي والعادات" },
};
function _planSection(R, plan) {
  const ar = R.isAr;
  let done = 0, total = 0;
  plan.days.forEach(d => (d.exercises || []).forEach(e => { total++; if (e.done) done++; }));
  R.h2(ar ? "خطة تمارين هذا الأسبوع" : "This week's exercise plan",
    ar ? `أنجزت ${done} من ${total} تمريناً` : `${done} of ${total} exercises done`);
  R.table(
    [{ label: ar ? "اليوم" : "Day", w: 1 }, { label: ar ? "التركيز" : "Focus", w: 2.2 }, { label: ar ? "التمارين" : "Exercises", w: 4.2 }, { label: ar ? "تم" : "Done", w: 1.1, align: "end" }],
    plan.days.map(d => {
      const ex = d.exercises || [];
      const d0 = ex.filter(e => e.done).length;
      return [ar ? `اليوم ${d.day}` : `Day ${d.day}`, _EX_AREA[d.area]?.[ar ? "ar" : "en"] || d.area,
        ex.map(e => (ar ? e.ar : e.en)).filter(Boolean).join(ar ? "، " : ", "),
        { text: `${d0}/${ex.length}`, color: d0 === ex.length && ex.length ? C.good : C.body, bold: true }];
    }));
}

// ══════════════════════════════════════════════════════════════════════
// SHARED BLOCKS (Session 162 template)
// ══════════════════════════════════════════════════════════════════════
// Reference range for each reading, with its source. ISO 11226 (static
// working postures) gives the neutral zones for head and trunk; OSHA's
// computer workstation eTool gives the desk numbers. Forward head has no
// validated cut-off in centimetres, so it is graded by score only.
const REFS = {
  fhp_index:          { en: "No validated cm cut-off ¹",  ar: "لا يوجد حد معتمد بالسنتيمتر ¹" },
  neck_lean:          { en: "0-25° · ISO 11226",          ar: "0-25° · ISO 11226" },
  head_tilt:          { en: "±10° · ISO 11226",           ar: "±10° · ISO 11226" },
  spine_lean:         { en: "0-20° · ISO 11226",          ar: "0-20° · ISO 11226" },
  monitor_height:     { en: "At or below eye level · OSHA", ar: "عند مستوى العين أو أسفله · OSHA" },
  screen_distance:    { en: "50-100 cm · OSHA",           ar: "50-100 سم · OSHA" },
  elbow_angle:        { en: "90-120° · OSHA",             ar: "90-120° · OSHA" },
};
const GROUPS = [
  { id: "head",    en: "Head & neck",  ar: "الرأس والرقبة", keys: ["fhp_index", "neck_lean", "head_tilt", "head_yaw", "yaw"] },
  { id: "shoulders", en: "Shoulders",  ar: "الكتفان",       keys: ["shoulder_level", "shoulder_elevation", "rounded_shoulders"] },
  { id: "trunk",   en: "Trunk",        ar: "الجذع",         keys: ["spine_lean", "torso_flexion", "trunk_rotation"] },
  { id: "desk",    en: "Workstation",  ar: "مكان العمل",    keys: ["monitor_height", "screen_distance", "elbow_angle"] },
];
const REF_NOTE = {
  en: "References: ISO 11226 acceptable zones for head and trunk; OSHA computer workstation eTool for the desk. The 0-100 scores and the priority bands (High below 55, Medium 55-69, Low 70+) are Posmoz's own scale, not clinical cut-offs. ¹ Forward head is graded clinically by the craniovertebral angle from a side photo (Side check in the app); a distance in cm from the front camera has no validated cut-off, so it is graded by score.",
  // Arabic notes avoid brackets and semicolons: a line break inside a mixed
  // Arabic and Latin bracket leaves each half on its own line, hard to read.
  ar: "المراجع: المناطق المقبولة في ISO 11226 للرأس والجذع، ودليل OSHA لمكان العمل بالكمبيوتر. النتائج من 0 إلى 100 ودرجات الأولوية مقياس خاص بـ Posmoz وليست حدوداً طبية: عالية تحت 55، ومتوسطة من 55 إلى 69، ومنخفضة من 70 فأكثر. ¹ يُقاس تقدم الرأس طبياً بزاوية CVA من صورة جانبية عبر Side check في التطبيق. أما المسافة بالسنتيمتر من الكاميرا الأمامية فليس لها حد معتمد، لذلك تُقيَّم بالنتيجة فقط.",
};

/** Coach text for a report: an Arabic report leaves out a note written in English (an older stored tip). */
function _coach(text, ar) {
  const t = pdfSafeText(text || "", ar);
  return ar && t && !/[\u0600-\u06FF]/.test(t) ? "" : t;
}
function _num(v) { return v && typeof v === "object" && Number.isFinite(v.value) ? v.value : null; }
function _unit(v, ar) {
  const u = v && typeof v === "object" ? v.unit : "";
  if (u === "deg") return "°";
  if (u === "cm") return ar ? "سم" : "cm";
  if (u === "depth" || u === "pts") return "";
  return u || "";
}

/** Readings grouped as in the template's Results table. Not-measured rows stay, greyed. */
function _resultGroups(metrics, ar) {
  const seen = new Set();
  return GROUPS.map(g => ({
    id: g.id, name: ar ? g.ar : g.en,
    rows: g.keys.filter(k => metrics?.[k] != null && !seen.has(k === "yaw" ? "head_yaw" : k)).map(k => {
      seen.add(k === "yaw" ? "head_yaw" : k);
      const sc = _metricScore(metrics, k);
      return { k, label: _label(k, ar), measured: sc === null ? "-" : _reading(metrics[k]), ref: (REFS[k] || {})[ar ? "ar" : "en"] || "-", score: sc === null ? null : Math.round(sc) };
    }),
  }));
}

/** Up to three plain findings, most important first. */
function _findings(groups, ar) {
  const rows = groups.flatMap(g => g.rows.map(r => ({ ...r, g: g.id }))).filter(r => r.score != null);
  const out = [];
  if (!rows.length) return [{ tone: "medium", lead: ar ? "لم تُقَس أي قراءة" : "No reading was measured", text: ar ? "راجع وضع الكاميرا والإضاءة ثم أعد الجلسة." : "check the camera framing and the light, then run the session again." }];
  const sorted = [...rows].sort((a, b) => a.score - b.score);
  const high = sorted.filter(r => r.score < 55), med = sorted.filter(r => r.score >= 55 && r.score < 70);
  const w = sorted[0];
  if (high.length) {
    out.push({ tone: "high", lead: `${w.label}${w.measured !== "-" ? (ar ? " " : " of ") + w.measured : ""}`,
      text: high.length === 1
        ? (ar ? "القراءة الوحيدة بأولوية عالية، والسبب الرئيسي لانخفاض النتيجة." : "the only high-priority result, and the main reason the score dropped.")
        : (ar ? `أضعف ${high.length} قراءات بأولوية عالية.` : `the weakest of ${high.length} high-priority results.`) });
  } else if (med.length) {
    out.push({ tone: "medium", lead: `${w.label}${w.measured !== "-" ? (ar ? " " : " of ") + w.measured : ""}`,
      text: ar ? "أضعف قراءة، بأولوية متوسطة. لا توجد قراءة بأولوية عالية." : "the weakest reading, medium priority. Nothing is high priority." });
  } else {
    out.push({ tone: "low", lead: ar ? "كل القراءات المقاسة في النطاق الجيد" : "Every measured reading is in the good range", text: ar ? "لا شيء يحتاج تغييراً عاجلاً." : "nothing needs an urgent change." });
  }
  const okBody = rows.filter(r => (r.g === "head" || r.g === "shoulders") && r.score >= 70 && r !== w).slice(0, 3);
  if (okBody.length) out.push({ tone: "low", lead: ar ? "محاذاة الرأس والكتفين مقبولة" : "Head and shoulder alignment is acceptable",
    text: okBody.map(r => `${ar ? r.label : r.label.toLowerCase()} ${r.measured}`).join(ar ? "، " : ", ") + "." });
  const desk = rows.filter(r => r.g === "desk");
  if (desk.length) {
    const idx = Math.round(_avg(desk.map(r => r.score)));
    const bad = desk.filter(r => r.score < 70);
    out.push(bad.length
      ? { tone: priorityOfLocal(Math.min(...bad.map(r => r.score))), lead: ar ? "مكان العمل يحتاج تعديلاً" : "The workstation needs a change", text: bad.map(r => r.label).join(ar ? " و" : " and ") + (ar ? ` خارج المدى. مؤشر مكان العمل ${idx}/100.` : ` out of range; ergonomic index ${idx}/100.`) }
      : { tone: "low", lead: ar ? "مكان العمل مطابق للمعايير" : "The workstation meets the standard", text: ar ? `مؤشر مكان العمل ${idx}/100.` : `ergonomic index ${idx}/100.` });
  }
  return out.slice(0, 3);
}
const priorityOfLocal = s => (s < 55 ? "high" : s < 70 ? "medium" : "low");

const _CARD_TEXT = {
  fhp_index: (r, ar) => ar ? `الأذن أمام خط الكتف بمقدار ${r.measured}. تُقيَّم بالنتيجة لأن السنتيمتر من الكاميرا الأمامية ليس له حد معتمد.` : `The ear sits ${r.measured} ahead of the shoulder line. Graded by score, as a front-camera distance has no validated cut-off.`,
  neck_lean: (r, ar) => r.score >= 70 ? (ar ? `${r.measured} داخل المنطقة المقبولة في ISO 11226 (0-25°).` : `${r.measured} sits inside the ISO 11226 acceptable zone (0-25°).`) : (ar ? `${r.measured} خارج المنطقة المقبولة في ISO 11226 (0-25°). ارفع الشاشة حتى تصبح حافتها العليا عند مستوى العين.` : `${r.measured} is outside the ISO 11226 acceptable zone (0-25°). Raise the screen so its top edge is at eye level.`),
  head_tilt: (r, ar) => r.score >= 70 ? (ar ? `ميل جانبي ${r.measured} داخل المدى المقبول في ISO 11226 (±10°).` : `A ${r.measured} side bend is inside the ISO 11226 acceptable range (±10°).`) : (ar ? `ميل جانبي ${r.measured}. أبقِ الرأس مستوياً والشاشة أمامك.` : `A ${r.measured} side bend. Keep the head level and the screen straight ahead.`),
  head_yaw: (r, ar) => r.score >= 70 ? (ar ? "الرأس يواجه الشاشة مباشرة." : "The head faces the screen squarely.") : (ar ? "الرأس ملتفت عن الشاشة. وجّه الشاشة والكرسي أمامك." : "The head is turned away from the screen. Turn the screen and chair to face it."),
  shoulder_level: (r, ar) => r.score >= 70 ? (ar ? "فرق صغير بين الكتفين، مقبول. تابعه." : "A small left-right difference. Acceptable; keep an eye on it.") : (ar ? "كتف أعلى من الآخر. راجع مسندي الذراعين." : "One shoulder sits higher. Check that the armrests are level."),
  shoulder_elevation: (r, ar) => r.score >= 70 ? (ar ? "لا يوجد رفع للكتفين." : "No shrugging or raised shoulders detected.") : (ar ? "الكتفان مرفوعان. أرخهما للأسفل." : "The shoulders are raised. Let them drop and relax."),
  rounded_shoulders: (r, ar) => r.score >= 70 ? (ar ? "الكتفان في وضع جيد." : "The shoulders sit back well.") : (ar ? "الكتفان مائلان للأمام. اترك لوحي الكتف يرجعان للخلف." : "The shoulders roll forward. Let the shoulder blades settle back."),
  spine_lean: (r, ar) => r.score >= 70 ? (ar ? "الجذع داخل المنطقة المقبولة في ISO 11226 (0-20°)." : "The trunk is inside the ISO 11226 acceptable zone (0-20°).") : (ar ? "الجذع مائل. اجلس للخلف في الكرسي." : "The trunk leans. Sit back fully in the chair."),
  torso_flexion: (r, ar) => r.score >= 70 ? (ar ? "لا يوجد انحناء ملحوظ للأمام." : "No clear forward slouch.") : (ar ? "انحناء للأمام. اسند ظهرك على الكرسي." : "A forward slouch. Let the backrest support you."),
  trunk_rotation: (r, ar) => r.score >= 70 ? (ar ? "الجذع يواجه الشاشة." : "The trunk faces the screen.") : (ar ? "الجذع ملتف. وجّه الكرسي نحو الشاشة." : "The trunk is turned. Face the chair to the screen."),
};
const _SCALES = {
  neck_lean: { min: 0, max: 45, okTo: 25, unit: "°" },
  head_tilt: { min: 0, max: 20, okTo: 10, unit: "°" },
  spine_lean: { min: 0, max: 40, okTo: 20, unit: "°" },
};
function _cardsFor(rows, ar) {
  return rows.map(r => {
    const m = r.measured && r.measured !== "-" ? r.measured.match(/^(-?[\d.]+)(.*)$/) : null;
    const sc = _SCALES[r.k];
    return {
      title: r.label, value: m ? m[1] : "-", unit: m ? m[2] : "", score: r.score,
      text: r.score == null ? (ar ? "لم تُقَس في وضع الكاميرا هذا." : "Not measured at this camera framing.") : (_CARD_TEXT[r.k] ? _CARD_TEXT[r.k](r, ar) : ""),
      scale: sc && m ? { ...sc, value: Math.abs(Number(m[1])) } : null,
    };
  });
}

// Exercise for forward head: 7 RCTs (627 people) showed a large gain in craniovertebral
// angle (Sheikhhoseini et al. 2018, doi 10.1016/j.jmpt.2018.02.002). The doses and the
// 30-minute break interval are Posmoz's starting points, not taken from one trial.
const PLAN_NOTE = {
  en: "Exercise improved the neck angle in people with forward head posture across 7 trials (Sheikhhoseini et al. 2018, doi 10.1016/j.jmpt.2018.02.002). The doses and the 30-minute break are Posmoz's suggested starting points, not a prescription; a physiotherapist can change them. Desk changes follow OSHA.",
  ar: "أظهرت التمارين تحسناً في زاوية الرقبة عند من لديهم تقدم الرأس في 7 تجارب. الجرعات وفاصل الـ 30 دقيقة نقطة بداية يقترحها Posmoz وليست وصفة علاجية، ويمكن لأخصائي العلاج الطبيعي تغييرها. تعديلات المكتب من إرشادات OSHA.\nالمصدر: Sheikhhoseini et al. 2018 · doi 10.1016/j.jmpt.2018.02.002",
};
const DOSE = {
  chin:    { en: ["Chin tucks", "Glide the head straight back until the ears sit over the shoulders; hold 5 s.", "10 reps · 3x daily"], ar: ["سحب الذقن", "اسحب الرأس للخلف بشكل مستقيم حتى تصبح الأذنان فوق الكتفين، وثبّت 5 ثوانٍ.", "10 مرات · 3 مرات يومياً"] },
  chest:   { en: ["Doorway chest stretch", "Forearms on the door frame, step through until the chest feels a stretch.", "30 s · 3x"], ar: ["إطالة الصدر عند الباب", "الساعدان على إطار الباب، وتقدّم خطوة حتى تشعر بشد في الصدر.", "30 ثانية · 3 مرات"] },
  thor:    { en: ["Upper-back extension", "Hands behind the head, lean back gently over the top of the backrest.", "10 reps · 2x"], ar: ["مد أعلى الظهر", "اليدان خلف الرأس، ومِل للخلف برفق فوق حافة ظهر الكرسي.", "10 مرات · مرتان"] },
  pelvic:  { en: ["Pelvic tilt", "Lying on the back, flatten the lower back gently into the floor.", "10 reps · 3x"], ar: ["إمالة الحوض", "مستلقياً على ظهرك، اضغط أسفل الظهر برفق نحو الأرض.", "10 مرات · 3 مرات"] },
  breaks:  { en: ["Movement breaks", "Stand up and move for a minute or two, then look at something about 6 m away for 20 s.", "Every 30 min"], ar: ["فواصل حركة", "قف وتحرك دقيقة أو دقيقتين، ثم انظر إلى شيء على بعد 6 أمتار تقريباً لمدة 20 ثانية.", "كل 30 دقيقة"] },
  rescan:  { en: ["Check again with Posmoz", "Run a session in the same desk setup to see if the weak reading improves.", "Within 7 days"], ar: ["أعد القياس مع Posmoz", "شغّل جلسة بنفس إعداد المكتب لترى هل تحسنت القراءة الأضعف.", "خلال 7 أيام"] },
};
/** Action plan: desk fixes for weak readings first, then movements for the weakest region, then breaks. */
function _actionSteps(groups, zones, ar) {
  const L = ar ? "ar" : "en";
  const rows = groups.flatMap(g => g.rows).filter(r => r.score != null).sort((a, b) => a.score - b.score);
  const steps = [];
  const weakest = Object.entries(zones).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0];
  const zoneMoves = { cervical: ["chin", "chest"], thoracic: ["thor", "chest"], lumbar: ["pelvic"] };
  if (weakest && weakest[1] < 70) zoneMoves[weakest[0]].forEach(k => steps.push({ title: DOSE[k][L][0], text: DOSE[k][L][1], dose: DOSE[k][L][2], tone: weakest[1] < 55 ? "high" : "medium" }));
  rows.filter(r => r.score < 70 && FIX[r.k]).slice(0, 2).forEach(r => steps.push({ title: r.label, text: FIX[r.k][L], dose: ar ? "الآن" : "Now" }));
  steps.push({ title: DOSE.breaks[L][0], text: DOSE.breaks[L][1], dose: DOSE.breaks[L][2] });
  steps.push({ title: DOSE.rescan[L][0], text: DOSE.rescan[L][1], dose: DOSE.rescan[L][2] });
  return steps.slice(0, 5);
}

const ZONE_TEXT = {
  cervical: { en: ["Cervical spine · neck", "C1-C7", "Neck lean, forward head and head rotation."],
              ar: ["الفقرات العنقية · الرقبة", "C1-C7", "ميل الرقبة وتقدم الرأس ودوران الرأس."] },
  thoracic: { en: ["Thoracic spine · upper back", "T1-T12", "Shoulder level, raised and rounded shoulders."],
              ar: ["الفقرات الصدرية · أعلى الظهر", "T1-T12", "مستوى الكتفين، ورفعهما وتقوّسهما للأمام."] },
  lumbar:   { en: ["Lumbar spine · lower back", "L1-S1", "Trunk lean, forward slouch and trunk rotation."],
              ar: ["الفقرات القطنية · أسفل الظهر", "L1-S1", "ميل الجذع والانحناء للأمام ودوران الجذع."] },
};
/** Spine map plus the priority focus panel. Scores, not risk percentages: no study links these readings to a risk %. */
function _spineSection(R, zones, groups, sub) {
  const ar = R.isAr, L = ar ? "ar" : "en";
  const measured = Object.entries(zones).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]);
  const focus = measured[0];
  R.h2(ar ? "خريطة مناطق العمود الفقري" : "Spinal zone map", sub || (ar ? "تقدير Posmoz: متوسط قراءات كل منطقة في هذه الجلسة" : "Posmoz estimate: the average of each region's readings this session"), { keep: 70 });
  R.spine(["cervical", "thoracic", "lumbar"].map(z => ({
    name: ZONE_TEXT[z][L][0], sub: zones[z] == null ? `${ZONE_TEXT[z][L][1]} · ${ar ? "لم تُقَس" : "Not measured"}` : ZONE_TEXT[z][L][1],
    score: zones[z], text: zones[z] == null ? (ar ? "لا تظهر هذه المنطقة للكاميرا في هذه الجلسة." : "Not visible to the camera in this session.") : ZONE_TEXT[z][L][2],
    tag: focus && focus[0] === z && focus[1] < 85 ? (ar ? "منطقة الأولوية" : "Priority zone") : null,
  })));
  if (focus && focus[1] < 85) {
    const zr = groups.flatMap(g => g.rows).filter(r => r.score != null && ZONE_METRICS[focus[0]].includes(r.k)).sort((a, b) => a.score - b.score)[0];
    R.note(zr
      ? (ar ? `أقل منطقة في النتيجة، لذلك فيها أكبر مساحة للتحسن. ${zr.label} (${zr.measured}، ${zr.score}/100) هي القراءة الأضعف فيها.`
            : `The lowest-scoring region, so it has the most room to improve. ${zr.label} (${zr.measured}, ${zr.score}/100) is its weakest reading.`)
      : (ar ? "أقل منطقة في النتيجة، لذلك فيها أكبر مساحة للتحسن." : "The lowest-scoring region, so it has the most room to improve."),
    { tone: "focus", label: ar ? "منطقة التركيز" : "Priority focus zone", title: `${ZONE_TEXT[focus[0]][L][0]} · ${focus[1]}/100` });
  }
}

/** Progress tiles over the whole history. */
function _progressSection(R, all) {
  const ar = R.isAr;
  const st = computeSessionStats(all);
  if (!st.count) return;
  const weeks = Math.max(1, (Date.now() - Math.min(...st.sorted.map(s => _ms(s)).filter(Boolean))) / (7 * 86400000));
  R.h2(ar ? "التقدم والانتظام" : "Progress & consistency", ar ? `عبر كل الجلسات (${st.count})` : `Across all ${st.count} sessions`, { keep: 40 });
  R.tiles([
    { value: st.count, label: ar ? "إجمالي الجلسات" : "Total sessions", color: C.brand },
    { value: st.best ?? "-", label: ar ? "أفضل نتيجة" : "Best score", color: scoreInk(st.best) },
    { value: ar ? arCount(st.streak, "day") : `${st.streak} day${st.streak === 1 ? "" : "s"}`, label: ar ? "الأيام المتتالية الحالية" : "Current streak", color: st.streak ? C.fair : C.ink },
    { value: st.avg ?? "-", label: ar ? "المتوسط العام" : "All-time average", color: C.ink },
    { value: (st.count / weeks).toFixed(1), label: ar ? "جلسات في الأسبوع" : "Sessions per week", color: [124, 58, 237] },
    { value: st.activeDays, label: ar ? "أيام نشطة" : "Active days", color: C.ink },
  ]);
}

/** Method, limitations and disclaimer, small print at the end of a personal report. */
function _smallPrint(R, { camera = "front" } = {}) {
  const ar = R.isAr;
  R.smallPrint(ar ? [
    { title: "الطريقة", text: camera === "side" ? "يقدّر Posmoz نقاط الجسم من صورة جانبية ويحسب زاوية الرقبة منها." : "يقدّر Posmoz نقاط الجسم من فيديو الكاميرا أثناء الجلوس، ويحسب كل قراءة منها، ثم يحوّلها إلى نتيجة من 0 إلى 100." },
    { title: "الحدود", text: "النتائج تتأثر بزاوية الكاميرا والإضاءة والملابس. القراءات المكتوب عليها \"لم تُقَس\" لم تظهر للكاميرا. أرقام الكاميرا الأمامية للوقاية؛ لقياس دقيق استخدم Side check." },
    { title: "تنبيه", text: "هذا التقرير أداة تدريب على القوام وليس تشخيصاً طبياً. إذا كان لديك ألم مستمر أو تنميل أو ضعف فراجع أخصائي علاج طبيعي أو طبيباً." },
  ] : [
    { title: "Method", text: camera === "side" ? "Posmoz estimates body landmarks from a side photo and measures the neck angle from them." : "Posmoz estimates body landmarks from a webcam recording of the seated user, derives each metric from their positions over the session, and scores it 0-100." },
    { title: "Limitations", text: "Results depend on camera angle, lighting and clothing. Readings marked \"Not measured\" were not visible to the camera. Front-camera numbers are for prevention; for an accurate neck angle use Side check." },
    { title: "Disclaimer", text: "This report is a posture-coaching aid, not a medical diagnosis. Persistent pain, numbness or weakness should be assessed by a physiotherapist or physician." },
  ]);
}

/** Facts strip for a personal report header. */
function _meta(R, { name, uid, sessionNo, when, dur }) {
  const ar = R.isAr;
  return [
    [ar ? "العميل" : "Client", name],
    uid ? [ar ? "رقم العميل" : "Client ID", String(uid).slice(0, 14)] : null,
    sessionNo != null ? [ar ? "الجلسة" : "Session", `#${sessionNo}`] : null,
    when ? [ar ? "التاريخ · الوقت" : "Date · time", `${fmtDate(when, ar)} · ${fmtTime(when, ar)}`] : null,
    dur != null ? [ar ? "المدة" : "Duration", fmtDur(dur, ar)] : null,
  ];
}
const _planName = (tier, ar) => {
  const t = _tierOf(tier);
  if (t === "elite") return ar ? "Elite" : "Elite";
  if (t === "professional") return "Pro";
  return null;
};

// ══════════════════════════════════════════════════════════════════════
// SESSION REPORT
// ══════════════════════════════════════════════════════════════════════
export async function generateSessionPDF({ session, profile, user, lang = "en", sessionIndex, allSessions = [], aiSummary = "" }) {
  if (!session) throw new Error(lang === "ar" ? "لا توجد بيانات جلسة لهذا التقرير." : "No session data available for this report.");
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير تحليل القوام" : "Posture Analysis Report", short: lang === "ar" ? "تقرير تحليل القوام" : "Posture Analysis Report" });
  const ar = R.isAr;
  const all = Array.isArray(allSessions) ? allSessions : [];
  const tier = profile?.tier || session?.tier;
  const isElite = tierAtLeast(_tierOf(tier), "elite");

  const avg = Math.round(session.avg_score || 0);
  const num = _sessionNumber(session, all, sessionIndex);
  const when = session.created_at || new Date();
  const metrics = session.metrics || {};
  const groups = _resultGroups(metrics, ar);
  const { rows } = _readings(metrics, ar);
  const hist = _downsample(session.score_history || []);
  const dur = _dur(session);
  const name = _nameOf(profile, user, ar);
  const zones = _zoneScores(metrics);
  const front = session.camera_view !== "side";

  R.heading(ar ? `جلوس على المكتب · ${front ? "تقدير من الكاميرا الأمامية" : "كاميرا جانبية"} · ${setupLabel(session.setup_type, ar)}`
               : `Seated desk posture · ${front ? "webcam landmark estimate" : "side camera"} · ${setupLabel(session.setup_type, ar)}`, {
    meta: _meta(R, { name, uid: user?.uid || profile?.uid, sessionNo: num, when, dur }),
    pill: _planName(tier, ar), id: `${ar ? "تقرير" : "Report"} PMZ-${num}`,
    footer: { center: `${name} · ${ar ? "جلسة" : "Session"} #${num}` },
  });

  // 01 Summary
  const at = all.findIndex(s => _sid(s) && _sid(s) === _sid(session));
  const prev = all.slice(at >= 0 ? at + 1 : 0).find(s => _sid(s) !== _sid(session) && isScoredSession(s));
  const prevScore = prev ? Math.round(prev.avg_score || 0) : null;
  const d = prevScore != null ? avg - prevScore : null;
  const scoredAll = all.filter(isScoredSession);
  const allAvg = scoredAll.length ? Math.round(_avg(scoredAll.map(s => s.avg_score))) : null;
  R.h2(ar ? "الملخص" : "Summary", ar ? "الجلسة في لمحة" : "This session at a glance", { keep: 70 });
  R.summary({
    score: avg,
    delta: d == null ? null : { text: ar ? `${d > 0 ? "+" : ""}${d} عن الجلسة السابقة (${prevScore})` : `${d > 0 ? "+" : ""}${d} vs previous session (${prevScore})`, color: d >= 0 ? C.good : C.low },
  }, _findings(groups, ar));
  const measured = groups.flatMap(g => g.rows).filter(r => r.score != null);
  const flagged = measured.filter(r => r.score < 55).length;
  const vsAll = allAvg != null ? avg - allAvg : null;
  R.stats([
    { value: `${Math.round(session.good_pct || 0)}%`, label: ar ? "وقت الجلوس الجيد" : "Time in good posture", color: scoreInk(session.good_pct) },
    { value: session.alerts_count || 0, label: ar ? "تنبيهات الوضعية" : "Posture alerts", color: C.ink },
    { value: ar ? `${flagged}/${measured.length}` : `${flagged} of ${measured.length}`, label: ar ? "بأولوية عالية" : "Flagged high priority", color: flagged ? C.low : C.good },
    vsAll != null ? { value: `${vsAll > 0 ? "+" : ""}${vsAll}`, label: ar ? `مقارنة بمتوسطك (${allAvg})` : `vs all-time average (${allAvg})`, color: vsAll >= 0 ? C.good : C.low }
                  : { value: fmtDur(dur, ar), label: ar ? "المدة" : "Duration", color: C.ink },
  ]);

  // 02 Results
  R.h2(ar ? "النتائج" : "Results", ar ? "النتيجة من 0 إلى 100 · الأعلى أفضل" : "Score 0-100 · higher is better", { keep: 60 });
  if (measured.length) R.results(groups, { footnote: REF_NOTE[ar ? "ar" : "en"] });
  else R.para(ar ? "لم تُقَس أي قراءة في هذه الجلسة." : "No reading was measured in this session.", { color: C.muted });

  // 03 Head & neck
  const head = groups.find(g => g.id === "head").rows;
  if (head.length) {
    R.need(120);
    R.h2(ar ? "تحليل الرأس والرقبة" : "Head & neck analysis", ar ? "أين فُقدت النقاط" : "Where the score was lost", { keep: 90 });
    const figW = R.cw * 0.42, gap = 7, top = R.y;
    const fhp = head.find(r => r.k === "fhp_index"), nl = head.find(r => r.k === "neck_lean");
    const labels = [fhp?.score != null && { value: fhp.measured, label: ar ? "تقدم الرأس" : "Forward head" }, nl?.score != null && { value: nl.measured, label: ar ? "ميل الرقبة" : "Neck lean" }].filter(Boolean);
    R.figure(R.bx(0, figW), top, figW, 98, {
      fhp: _num(metrics.fhp_index), neck: _num(metrics.neck_lean), labels,
      caption: ar ? "نقاط Posmoz (الأذن · الرقبة · الكتف · الكوع · الرسغ) مع قيمك المقاسة. رسم توضيحي وليس صورة من الجلسة."
                  : "Posmoz landmark tracking (ear · neck · shoulder · elbow · wrist) with your measured values. A drawing, not a session frame.",
    });
    const endY = R.cards(_cardsFor(head, ar), { x: figW + gap, w: R.cw - figW - gap, startY: top });
    R.y = Math.max(top + 98, endY) + 6;
  }

  // 04 Shoulders & trunk
  const body = [...groups.find(g => g.id === "shoulders").rows, ...groups.find(g => g.id === "trunk").rows];
  if (body.length) {
    R.h2(ar ? "الكتفان والجذع" : "Shoulders & trunk", ar ? "التماثل والارتفاع" : "Symmetry and elevation", { keep: 40 });
    R.cards(_cardsFor(body, ar), { cols: 2 });
    R.space(2);
  }

  // 05 Score during the session
  R.h2(ar ? "النتيجة خلال الجلسة" : "Score during the session", `0:00-${_mmss(dur)}`, { keep: 56 });
  if (hist.length > 1) {
    R.chart([{ values: hist, color: C.brand, width: 0.8 }], {
      xLabels: ["0:00", _mmss(dur / 4), _mmss(dur / 2), _mmss(3 * dur / 4), _mmss(dur)], marks: [],
      band: { from: 70, label: ar ? "النطاق الجيد 70+" : "Good zone 70+" }, tag: { text: ar ? `نتيجة الجلسة ${avg}` : `Session score ${avg}`, at: avg },
    });
  } else R.para(ar ? "لم تُسجَّل قراءات كافية لرسم الخط في هذه الجلسة." : "Not enough readings were recorded to draw this session.", { color: C.muted });
  const v2 = session.v2;
  if (v2?.zone_share) {
    const zs = v2.zone_share, tot = Math.max(1e-6, (zs.green || 0) + (zs.yellow || 0) + (zs.red || 0));
    const pct = k => Math.round((100 * (zs[k] || 0)) / tot);
    R.label(ar ? "وضع الرأس خلال الجلسة · مناطق ISO 11226 (تقدير من الكاميرا الأمامية)" : "Head position during the session · ISO 11226 zones (front-camera estimate)");
    R.splitBar([
      { frac: zs.green || 0, color: C.goodBar, label: `${ar ? "مقبول" : "Acceptable"} ${pct("green")}%` },
      { frac: zs.yellow || 0, color: C.fairBar, label: `${ar ? "لوقت محدود" : "Limited time"} ${pct("yellow")}%` },
      { frac: zs.red || 0, color: C.lowBar, label: `${ar ? "غير موصى به" : "Not recommended"} ${pct("red")}%` },
    ]);
  }

  // 06 Spinal zone map
  if (Object.values(zones).some(v => v != null)) _spineSection(R, zones, groups);

  // 07 Action plan
  R.h2(ar ? "خطة العمل" : "Your action plan", ar ? "اقتراح من Posmoz يبدأ بمنطقة الأولوية" : "A Posmoz suggestion, starting with the priority zone", { keep: 50 });
  R.plan(_actionSteps(groups, zones, ar));
  R.para(PLAN_NOTE[ar ? "ar" : "en"], { size: 8, color: C.muted });

  // 08 Workstation
  const desk = groups.find(g => g.id === "desk").rows;
  const deskMeasured = desk.filter(r => r.score != null);
  if (deskMeasured.length) {
    const idx = Math.round(_avg(deskMeasured.map(r => r.score)));
    R.h2(ar ? "بيئة مكان العمل" : "Workstation ergonomics", ar ? "إعدادك مقارنةً بمعايير مكان العمل" : "Your set-up vs desk-ergonomics standards", { keep: 40 });
    R.stats([
      { value: `${idx}/100`, label: ar ? "مؤشر مكان العمل" : "Ergonomic index", color: scoreInk(idx), note: ar ? `${deskMeasured.length} من ${desk.length} قراءات مقاسة` : `${deskMeasured.length} of ${desk.length} checks measured` },
      { value: setupLabel(session.setup_type, ar), label: ar ? "إعداد المكتب" : "Desk setup", color: C.ink },
    ]);
    R.table(
      [{ label: ar ? "الفحص" : "Check", w: 2.4 }, { label: ar ? "المقاس" : "Measured", w: 1.2, align: "end" }, { label: ar ? "المعيار" : "Standard", w: 3 },
       { label: ar ? "النتيجة" : "Score", w: 1.1, align: "end" }, { label: ar ? "الحكم" : "Result", w: 1.7, align: "end" }],
      desk.map(r => [{ text: r.label, bold: true, color: r.score == null ? C.faint : C.ink }, r.measured, r.ref,
        { text: r.score == null ? "-" : `${r.score}/100`, bold: true, color: scoreInk(r.score) },
        { text: r.score == null ? (ar ? "لم تُقَس" : "Not measured") : r.score >= 70 ? (ar ? "مطابق" : "Meets standard") : (ar ? "يحتاج تعديلاً" : "Change needed"), color: r.score == null ? C.faint : r.score >= 70 ? C.good : C.low }]));
  }

  // Coach note
  const coach = _coach(session.ai_tip || session.ai_insight || session.claude_analysis || aiSummary || "", ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician"); R.para(coach); }

  if (isElite) {
    const snaps = Array.isArray(session.worst_snapshots) ? session.worst_snapshots.slice(0, 3) : [];
    if (snaps.length) {
      R.h2(ar ? "أضعف لحظات الجلسة" : "Lowest moments of the session", ar ? "صور التُقطت تلقائياً عند أقل نتيجة" : "Captured automatically at the lowest scores");
      R.pictures(snaps.map(s => ({ img: s.img, caption: `${s.score}/100${s.time ? ` · ${s.time}` : ""}` })));
    }
    const goal = Number(profile?.goal_score) || null;
    if (goal) _goalSection(R, goal, all);
    const plan = profile?.exercise_plan?.week === _exWeekKey() ? profile.exercise_plan : null;
    if (plan?.days?.length) _planSection(R, plan);
  }

  // 09 Progress
  _progressSection(R, all.length ? all : [session]);
  _smallPrint(R, { camera: front ? "front" : "side" });
  return R.finish(fileName("Session Report"));
}

// ══════════════════════════════════════════════════════════════════════
// REPORT FOR A PHYSIOTHERAPIST
// ══════════════════════════════════════════════════════════════════════
const MOVES = {
  cervical: [
    { en: ["Chin tuck", "3 x 10, hold 5 s", "Slide the chin straight back, keeping the eyes level."],
      ar: ["سحب الذقن", "3 × 10، ثبات 5 ثوانٍ", "اسحب الذقن للخلف بشكل مستقيم مع إبقاء النظر مستوياً."] },
    { en: ["Doorway chest stretch", "3 x 30 s", "Forearms on the door frame, step through until the chest feels a stretch."],
      ar: ["إطالة الصدر عند الباب", "3 × 30 ثانية", "ضع الساعدين على إطار الباب وتقدّم خطوة حتى تشعر بشد في الصدر."] },
  ],
  thoracic: [
    { en: ["Thoracic extension over a chair back", "2 x 10", "Hands behind the head, lean back gently over the top of the backrest."],
      ar: ["مد أعلى الظهر على ظهر الكرسي", "2 × 10", "اليدان خلف الرأس، ومِل للخلف برفق فوق حافة ظهر الكرسي."] },
    { en: ["Wall angels", "2 x 10", "Back against the wall, slide the arms up and down slowly."],
      ar: ["تمرين الملاك على الحائط", "2 × 10", "ظهرك على الحائط، وحرّك الذراعين لأعلى ولأسفل ببطء."] },
  ],
  lumbar: [
    { en: ["Pelvic tilt", "3 x 10", "Lying on the back, flatten the lower back gently into the floor."],
      ar: ["إمالة الحوض", "3 × 10", "مستلقياً على ظهرك، اضغط أسفل الظهر برفق نحو الأرض."] },
  ],
};

export async function generateClinicalPDF({ session, profile, user, lang = "en", sessionIndex, allSessions = [], aiSummary = "" }) {
  if (!session) throw new Error(lang === "ar" ? "لا توجد بيانات جلسة لهذا التقرير." : "No session data available for this report.");
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير أخصائي العلاج الطبيعي" : "Physiotherapist Report",
    short: lang === "ar" ? "تقرير للأخصائي" : "Physiotherapist Report" });
  const ar = R.isAr;
  const avg = Math.round(session.avg_score || 0);
  const when = session.created_at || new Date();
  const metrics = session.metrics || {};
  const { rows } = _readings(metrics, ar);
  const groups = _resultGroups(metrics, ar);
  const zones = _zoneScores(metrics);
  const hist = _downsample(session.score_history || []);
  const dur = _dur(session);
  const name = _nameOf(profile, user, ar);
  const num = _sessionNumber(session, allSessions, sessionIndex);

  R.heading(ar ? `جلسة واحدة لمشاركتها مع أخصائي العلاج الطبيعي · تقدير من الكاميرا الأمامية · ${setupLabel(session.setup_type, ar)}`
               : `One session to share with a physiotherapist · webcam landmark estimate · ${setupLabel(session.setup_type, ar)}`, {
    meta: [
      [ar ? "العميل" : "Client", name],
      profile?.dob ? [ar ? "تاريخ الميلاد" : "Date of birth", profile.dob] : null,
      [ar ? "الجلسة" : "Session", `#${num}`],
      [ar ? "التاريخ · الوقت" : "Date · time", `${fmtDate(when, ar)} · ${fmtTime(when, ar)}`],
      [ar ? "المدة" : "Duration", fmtDur(dur, ar)],
    ],
    id: `${ar ? "تقرير" : "Report"} PMZ-${num}-PT`,
    footer: { center: `${name} · ${ar ? "جلسة" : "Session"} #${num}` },
  });

  R.h2(ar ? "الملخص" : "Summary", ar ? "الجلسة في لمحة" : "This session at a glance", { keep: 70 });
  R.summary({ score: avg }, _findings(groups, ar));
  const measured = groups.flatMap(g => g.rows).filter(r => r.score != null);
  const flagged = measured.filter(r => r.score < 55).length;
  R.stats([
    { value: `${Math.round(session.good_pct || 0)}%`, label: ar ? "وقت الجلوس الجيد" : "Time in good posture", color: scoreInk(session.good_pct) },
    { value: session.alerts_count || 0, label: ar ? "التنبيهات" : "Posture alerts", color: C.ink },
    { value: ar ? `${flagged}/${measured.length}` : `${flagged} of ${measured.length}`, label: ar ? "بأولوية عالية" : "Flagged high priority", color: flagged ? C.low : C.good },
    { value: fmtDur(dur, ar), label: ar ? "المدة" : "Duration", color: C.ink },
  ]);

  R.h2(ar ? "النتائج" : "Results", ar ? "كل قراءة قيست · النتيجة من 0 إلى 100" : "Every reading measured · score 0-100", { keep: 60 });
  if (measured.length) R.results(groups, { footnote: REF_NOTE[ar ? "ar" : "en"] });
  else R.para(ar ? "لم تُقَس أي قراءة في هذه الجلسة." : "No reading was measured in this session.", { color: C.muted });

  if (hist.length > 1) {
    R.h2(ar ? "النتيجة خلال الجلسة" : "Score during the session", `0:00-${_mmss(dur)}`, { keep: 56 });
    R.chart([{ values: hist, color: C.brand, width: 0.8 }], {
      xLabels: ["0:00", _mmss(dur / 2), _mmss(dur)], marks: [],
      band: { from: 70, label: ar ? "النطاق الجيد 70+" : "Good zone 70+" }, tag: { text: ar ? `نتيجة الجلسة ${avg}` : `Session score ${avg}`, at: avg },
    });
  }

  if (Object.values(zones).some(v => v != null)) _spineSection(R, zones, groups);

  const low = Object.keys(MOVES).filter(k => zones[k] != null && zones[k] < 70);
  if (low.length) {
    R.h2(ar ? "تمارين شائعة للمناطق الأضعف" : "Common movements for the weaker regions",
      ar ? "اقتراح Posmoz؛ يقرر الأخصائي ما يناسب المريض، وهذه ليست خطة علاج." : "A Posmoz suggestion; the physiotherapist decides what suits the patient. This is not a treatment plan.", { keep: 30 });
    R.plan(low.flatMap(k => MOVES[k].map(m => { const [t, dose, how] = m[ar ? "ar" : "en"]; return { title: t, text: how, dose, tone: zones[k] < 55 ? "high" : "medium" }; })));
  }

  R.h2(ar ? "تعديلات مكان العمل" : "Workstation changes", ar ? "الأرقام من إرشادات OSHA" : "Numbers from OSHA guidance", { keep: 24 });
  R.plan(_fixSteps(rows, ar, 4));
  R.para(PLAN_NOTE[ar ? "ar" : "en"], { size: 8, color: C.muted });

  R.h2(ar ? "متى تُعاد المتابعة" : "When to check again", ar ? "اقتراح من Posmoz" : "A Posmoz suggestion", { keep: 28 });
  R.table(
    [{ label: ar ? "بعد" : "After", w: 1.3 }, { label: ar ? "الخطوة" : "Step", w: 6 }],
    [[{ text: ar ? "أسبوعين" : "2 weeks", bold: true, color: C.ink }, ar ? "عدة جلسات بعد التعديلات أعلاه، على نفس إعداد المكتب، ثم المقارنة." : "A few sessions after the changes above, on the same desk setup, then compare."],
     [{ text: ar ? "6 أسابيع" : "6 weeks", bold: true, color: C.ink }, ar ? "مراجعة الاتجاه، وقياس زاوية الرقبة بدقة باستخدام Side check." : "Look at the trend, and measure the neck angle accurately with Side check."],
     [{ text: ar ? "12 أسبوعاً" : "12 weeks", bold: true, color: C.ink }, ar ? "مراجعة أخصائي العلاج الطبيعي إذا بقي ألم أو تيبس." : "See a physiotherapist if any pain or stiffness remains."]]);

  const coach = _coach(aiSummary, ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician"); R.para(coach); }

  R.h2(ar ? "للأخصائي" : "For the physiotherapist", null, { keep: 50 });
  R.writeLines([ar ? "الاسم / العيادة" : "Name / clinic", ar ? "التوقيع" : "Signature", ar ? "التاريخ" : "Date"],
    { boxLabel: ar ? "ملاحظات" : "Notes" });

  _smallPrint(R);
  return R.finish(fileName("Physiotherapist Report"));
}

// ══════════════════════════════════════════════════════════════════════
// TWO-SESSION COMPARISON
// ══════════════════════════════════════════════════════════════════════
export async function generateComparisonPDF({ session1, session2, sessions = [], profile, user, lang = "en", allSessions: _allIn = [], aiSummary = "" }) {
  const all = _allIn.length ? _allIn : sessions;
  if (!session1 && sessions.length >= 2) { session1 = sessions[1]; session2 = sessions[0]; }
  if (!session1 || !session2) throw new Error(lang === "ar" ? "تحتاج جلستين على الأقل لتقرير المقارنة." : "You need at least 2 sessions for a comparison report.");
  // Older session first, so "change" always reads as later minus earlier.
  if (_ms(session1) > _ms(session2)) [session1, session2] = [session2, session1];

  const R = await createReport({ lang, title: lang === "ar" ? "تقرير مقارنة الجلسات" : "Session Comparison Report", short: lang === "ar" ? "مقارنة الجلسات" : "Session Comparison" });
  const ar = R.isAr;
  const n1 = _sessionNumber(session1, all), n2 = _sessionNumber(session2, all);
  const a1 = Math.round(session1.avg_score || 0), a2 = Math.round(session2.avg_score || 0), delta = a2 - a1;
  const same = n1 === n2;
  const A = same ? (ar ? "الجلسة الأقدم" : "Earlier session") : (ar ? `الجلسة ${n1}` : `Session ${n1}`);
  const B = same ? (ar ? "الجلسة الأحدث" : "Later session") : (ar ? `الجلسة ${n2}` : `Session ${n2}`);
  const name = _nameOf(profile, user, ar);

  R.heading(ar ? "جلستان جنباً إلى جنب · تقدير من الكاميرا الأمامية" : "Two sessions side by side · webcam landmark estimate", {
    meta: [
      [ar ? "العميل" : "Client", name],
      [A, fmtDate(session1.created_at, ar)],
      [B, fmtDate(session2.created_at, ar)],
      [ar ? "الفرق" : "Change", `${delta > 0 ? "+" : ""}${delta}`],
    ],
    footer: { center: `${name} · ${A} / ${B}` },
  });

  const dc = delta > 0 ? C.good : delta < 0 ? C.low : C.ink;
  const m1 = session1.metrics || {}, m2 = session2.metrics || {};
  const keys = [...new Set([...Object.keys(m1), ...Object.keys(m2)])].filter(k => _isMetric({ ...m1, ...m2 }, k));
  const both = [], one = [];
  for (const k of keys) {
    const s1 = _metricScore(m1, k), s2 = _metricScore(m2, k);
    if (s1 != null && s2 != null) both.push({ k, s1: Math.round(s1), s2: Math.round(s2), d: Math.round(s2 - s1) });
    else if (s1 != null || s2 != null) one.push(_label(k, ar));
  }
  both.sort((x, y) => x.d - y.d);

  R.h2(ar ? "الملخص" : "Summary", ar ? "ما الذي تغيّر" : "What changed", { keep: 70 });
  const findings = [];
  const worst = both[0], best = both[both.length - 1];
  if (best && best.d > 2) findings.push({ tone: "low", lead: ar ? `أكبر تحسن: ${_label(best.k, ar)}` : `Biggest gain: ${_label(best.k, ar).toLowerCase()}`, text: ar ? `من ${best.s1} إلى ${best.s2}.` : `from ${best.s1} to ${best.s2}.` });
  if (worst && worst.d < -2) findings.push({ tone: worst.s2 < 55 ? "high" : "medium", lead: ar ? `أكبر تراجع: ${_label(worst.k, ar)}` : `Biggest drop: ${_label(worst.k, ar).toLowerCase()}`, text: ar ? `من ${worst.s1} إلى ${worst.s2}.` : `from ${worst.s1} to ${worst.s2}.` });
  if ((session1.setup_type || session2.setup_type) && session1.setup_type !== session2.setup_type) {
    findings.push({ tone: "medium", lead: ar ? "إعدادان مختلفان للمكتب" : "Different desk setups",
      text: ar ? `(${setupLabel(session1.setup_type, ar)} و${setupLabel(session2.setup_type, ar)})، لذلك قد يأتي الفرق من الإعداد وليس من الوضعية.`
               : `(${setupLabel(session1.setup_type, ar)} and ${setupLabel(session2.setup_type, ar)}), so part of the difference may come from the setup.` });
  }
  if (!findings.length) findings.push({ tone: "low", lead: ar ? "لا تغيير كبير" : "No large change", text: ar ? "القراءات متقاربة في الجلستين." : "the readings are close in both sessions." });
  R.summary({ score: a2, label: ar ? `نتيجة ${B}` : `${B} score`,
    delta: { text: ar ? `${delta > 0 ? "+" : ""}${delta} عن ${A} (${a1})` : `${delta > 0 ? "+" : ""}${delta} vs ${A.toLowerCase()} (${a1})`, color: dc } }, findings.slice(0, 3));
  R.stats([
    { value: a1, label: A, color: scoreInk(a1), note: scoreWord(a1, ar), noteColor: scoreInk(a1) },
    { value: a2, label: B, color: scoreInk(a2), note: scoreWord(a2, ar), noteColor: scoreInk(a2) },
    { value: `${delta > 0 ? "+" : ""}${delta}`, label: ar ? "الفرق" : "Change", color: dc },
  ]);

  const sign = v => (v == null ? "-" : `${v > 0 ? "+" : ""}${v}`);
  const col = v => (v == null || v === 0 ? C.body : v > 0 ? C.good : C.low);
  R.h2(ar ? "الجلستان" : "The sessions", null, { keep: 40 });
  const gp1 = Math.round(session1.good_pct || 0), gp2 = Math.round(session2.good_pct || 0);
  const al1 = session1.alerts_count || 0, al2 = session2.alerts_count || 0;
  R.table(
    [{ label: "", w: 2.6 }, { label: A, w: 1.5, align: "end" }, { label: B, w: 1.5, align: "end" }, { label: ar ? "الفرق" : "Change", w: 1.3, align: "end" }],
    [[ar ? "النتيجة" : "Score", a1, a2, { text: sign(delta), color: col(delta), bold: true }],
     [ar ? "وقت الجلوس الجيد" : "Time in good posture", `${gp1}%`, `${gp2}%`, { text: sign(gp2 - gp1), color: col(gp2 - gp1) }],
     [ar ? "التنبيهات" : "Alerts", al1, al2, { text: sign(al2 - al1), color: col(al1 - al2) }],
     [ar ? "المدة" : "Duration", fmtDur(_dur(session1), ar), fmtDur(_dur(session2), ar), ""],
     [ar ? "إعداد المكتب" : "Desk setup", setupLabel(session1.setup_type, ar), setupLabel(session2.setup_type, ar), ""]]);

  R.h2(ar ? "القراءات" : "Readings", ar ? "القراءات التي قيست في الجلستين، الأكثر تراجعاً أولاً" : "Readings measured in both sessions, biggest drop first");
  if (both.length) {
    R.table(
      [{ label: ar ? "القراءة" : "Reading", w: 3 }, { label: A, w: 1.3, align: "end" }, { label: B, w: 1.3, align: "end" }, { label: ar ? "الفرق" : "Change", w: 1.3, align: "end" }],
      both.map(r => [_label(r.k, ar), { text: r.s1, color: scoreInk(r.s1) }, { text: r.s2, color: scoreInk(r.s2) }, { text: sign(r.d), color: col(r.d), bold: true }]));
  } else {
    R.para(ar ? "لا توجد قراءة قيست في الجلستين معاً." : "No reading was measured in both sessions.", { color: C.muted });
  }
  if (one.length) R.para(`${ar ? "قيست في جلسة واحدة فقط ولم تُقارَن: " : "Measured in only one session, so not compared: "}${[...new Set(one)].join(ar ? "، " : ", ")}`, { size: 9, color: C.muted });

  const z1 = _zoneScores(m1), z2 = _zoneScores(m2);
  R.h2(ar ? "حسب منطقة الجسم" : "By body region");
  R.table(
    [{ label: ar ? "المنطقة" : "Region", w: 3 }, { label: A, w: 1.3, align: "end" }, { label: B, w: 1.3, align: "end" }, { label: ar ? "الفرق" : "Change", w: 1.3, align: "end" }],
    Object.keys(ZONE_NAMES).map(k => {
      const dz = z1[k] != null && z2[k] != null ? z2[k] - z1[k] : null;
      return [ZONE_NAMES[k][ar ? "ar" : "en"], { text: z1[k] ?? "-", color: scoreInk(z1[k]) }, { text: z2[k] ?? "-", color: scoreInk(z2[k]) }, { text: sign(dz), color: col(dz) }];
    }));

  const coach = _coach(aiSummary, ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician"); R.para(coach); }
  _smallPrint(R);
  return R.finish(fileName("Session Comparison"));
}

// ══════════════════════════════════════════════════════════════════════
// TEAM REPORT
// ══════════════════════════════════════════════════════════════════════
function _bandCounts(users) {
  const s = u => u.avg_score || 0;
  return [
    { key: "excellent", min: 85, en: "Excellent (85 and above)", ar: "ممتاز: 85 فأكثر", color: C.goodBar, list: users.filter(u => s(u) >= 85) },
    { key: "good", min: 70, en: "Good (70 to 84)", ar: "جيد: من 70 إلى 84", color: C.goodBar, list: users.filter(u => s(u) >= 70 && s(u) < 85) },
    { key: "fair", min: 55, en: "Fair (55 to 69)", ar: "مقبول: من 55 إلى 69", color: C.fairBar, list: users.filter(u => s(u) >= 55 && s(u) < 70) },
    { key: "low", min: 0, en: "Below 55", ar: "أقل من 55", color: C.lowBar, list: users.filter(u => s(u) < 55) },
  ];
}
function _teamRecs(total, below, top, ar) {
  if (!total) return [ar ? "لا توجد جلسات مسجلة بعد. ادعُ الفريق لأول جلسة، ثم أعد إصدار التقرير بعد أسبوعين." : "No sessions are recorded yet. Invite the team to a first session, then run this report again in two weeks."];
  const out = [];
  const share = Math.round((below / total) * 100);
  out.push(below
    ? (ar ? `${share}% من الفريق متوسطهم أقل من 55. ابدأ بمراجعة مكاتبهم: ارتفاع الشاشة والمسافة والكرسي.` : `${share}% of the team average below 55. Start by reviewing their desks: screen height, distance and chair.`)
    : (ar ? "لا أحد متوسطه أقل من 55. حافظ على التذكيرات واستراحات الحركة." : "Nobody averages below 55. Keep the reminders and movement breaks going."));
  out.push(ar ? "اعرض إرشادات إعداد المكتب داخل التطبيق على كل الفريق، فهي تأخذ دقيقتين." : "Share the desk setup guide in the app with the whole team; it takes two minutes.");
  if (top) out.push(ar ? `${arCount(top, "person")} من الفريق في النطاق الممتاز، ${top === 1 ? "ويمكنه مشاركة ما يناسبه في إعداد مكتبه" : "ويمكنهم مشاركة ما يناسبهم في إعداد مكاتبهم"}.` : `${top} people are in the excellent range. They can share what works in their desk setup.`);
  out.push(ar ? "أعد إصدار التقرير بعد 30 يوماً وقارن على نفس الفترة." : "Run this report again in 30 days and compare the same period.");
  return out;
}

export async function generateTeamPDF({ users = [], company = "", dateRange = 30, profile, lang = "en", aiSummary = "" }) {
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير قوام الفريق" : "Team Posture Report", short: lang === "ar" ? "تقرير الفريق" : "Team Posture Report" });
  const ar = R.isAr;
  const active = users.filter(u => u.avg_score != null && (u.avg_score || 0) > 0);
  const total = active.length;
  const teamAvg = total ? Math.round(_avg(active.map(u => u.avg_score))) : null;
  const bands = _bandCounts(active);
  const below = bands[3].list.length, top = bands[0].list.length;

  const org = company || profile?.company || (ar ? "المؤسسة" : "Organisation");
  R.heading(ar ? "تقرير المؤسسة · تقديرات الكاميرا الأمامية للوقاية" : "Organisation report · front-camera estimates for prevention", {
    meta: [[ar ? "المؤسسة" : "Organisation", org], [ar ? "الفترة" : "Period", ar ? `آخر ${dateRange} يوماً` : `Last ${dateRange} days`],
      [ar ? "الأعضاء" : "Members", String(total)], [ar ? "تاريخ التقرير" : "Report date", fmtDate(new Date(), ar)]],
    footer: { center: org },
  });
  R.h2(ar ? "الملخص" : "Summary", ar ? "الفريق في لمحة" : "The team at a glance", { keep: 70 });
  R.summary({ score: teamAvg, label: ar ? "متوسط الفريق" : "Team average" }, [
    below ? { tone: "high", lead: ar ? `${below} من ${total} أقل من 55` : `${below} of ${total} members below 55`, text: ar ? "ابدأ بمراجعة مكاتبهم." : "start desk reviews with them." }
          : { tone: "low", lead: ar ? "لا أحد أقل من 55" : "Nobody is below 55", text: ar ? "لا يحتاج أحد مراجعة عاجلة." : "no one needs an urgent review." },
    { tone: "low", lead: ar ? `${arCount(bands[0].list.length + bands[1].list.length, "member")} عند 70 أو أعلى` : `${bands[0].list.length + bands[1].list.length} members at 70 or above`, text: ar ? "في النطاق الجيد." : "in the good range." },
    { tone: "low", lead: ar ? "أرقام للوقاية" : "Numbers for prevention", text: ar ? "استخدمها لمراجعة المكاتب، لا لتقييم الأفراد." : "use them for desk reviews, not to judge individuals." },
  ]);
  R.stats([
    { value: teamAvg ?? "-", label: ar ? "متوسط الفريق" : "Team average", color: scoreInk(teamAvg), note: teamAvg != null ? scoreWord(teamAvg, ar) : "", noteColor: scoreInk(teamAvg) },
    { value: total, label: ar ? "أعضاء لديهم جلسات" : "Members with sessions", color: C.ink },
    { value: bands[0].list.length + bands[1].list.length, label: ar ? "70 فأكثر" : "70 and above", color: C.good },
    { value: below, label: ar ? "أقل من 55" : "Below 55", color: below ? C.low : C.ink },
  ]);

  R.h2(ar ? "التوزيع" : "Distribution", ar ? "عدد الأعضاء في كل نطاق" : "How many members fall in each range");
  R.bars(bands.map(b => ({ label: ar ? b.ar : b.en, frac: total ? b.list.length / total : 0, color: b.color, value: `${b.list.length}` })));

  R.h2(ar ? "الأعضاء" : "Members", ar ? "المتوسط لكل عضو، الأعلى أولاً" : "Each member's average, highest first");
  const sorted = [...active].sort((a, b) => (b.avg_score || 0) - (a.avg_score || 0)).slice(0, 40);
  if (sorted.length) {
    R.table(
      [{ label: "#", w: 0.6 }, { label: ar ? "الاسم" : "Name", w: 4 }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" },
       { label: ar ? "النطاق" : "Range", w: 1.5, align: "end" }, { label: ar ? "آخر جلسة" : "Last session", w: 1.8, align: "end" }],
      sorted.map((u, i) => { const sc = Math.round(u.avg_score || 0); return [i + 1, u.name || u.email || "-", { text: sc, bold: true, color: scoreInk(sc) },
        { text: scoreWord(sc, ar), color: scoreInk(sc) }, u.last_session ? fmtDate(u.last_session, ar) : "-"]; }));
    if (active.length > sorted.length) R.para(ar ? `و${active.length - sorted.length} آخرين.` : `And ${active.length - sorted.length} more.`, { size: 9, color: C.muted });
  } else {
    R.para(ar ? "لا توجد جلسات مسجلة بعد." : "No sessions are recorded yet.", { color: C.muted });
  }

  R.h2(ar ? "الخطوات التالية" : "Next steps", null, { keep: 24 });
  R.list(_teamRecs(total, below, top, ar), { numbered: true });
  const coach = _coach(aiSummary, ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician"); R.para(coach); }

  R.note(ar
    ? "النتائج تقديرات من الكاميرا الأمامية هدفها الوقاية. استخدمها لتوجيه مراجعة المكاتب، لا للحكم على الأفراد أو تقييم أدائهم."
    : "Scores are front-camera estimates meant for prevention. Use them to guide desk reviews, not to judge individuals or their work.",
  { title: ar ? "عن هذه الأرقام" : "About these numbers" });
  return R.finish(fileName("Team Report", company), { footerNote: ar ? "Posmoz · سري · ليس تشخيصاً طبياً" : "Posmoz · Confidential · Not a medical diagnosis" });
}

// ══════════════════════════════════════════════════════════════════════
// PROGRESS REPORT (many sessions)
// ══════════════════════════════════════════════════════════════════════
export async function generateLongitudinalPDF({ sessions = [], profile, user, lang = "en", aiSummary = "", reportKind = "longitudinal", neck = null }) {
  if (!sessions.length) throw new Error(lang === "ar" ? "لا توجد جلسات لهذا التقرير." : "No sessions available for this report.");
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير التقدم" : "Progress Report", short: lang === "ar" ? "تقرير التقدم" : "Progress Report" });
  const ar = R.isAr;
  // Same rule as the app: a session under a minute has no score. These used
  // avg_score > 0, so the PDF's averages counted sessions the dashboard leaves out.
  const scored = sessions.filter(isScoredSession);
  const sorted = [...scored].sort((a, b) => _ms(a) - _ms(b));
  const scores = sorted.map(s => Math.round(s.avg_score));
  const avgAll = scores.length ? Math.round(_avg(scores)) : null;
  const cut90 = Date.now() - 90 * 86400000;
  const s90 = sorted.filter(s => _ms(s) >= cut90).map(s => s.avg_score);
  const avg90 = s90.length ? Math.round(_avg(s90)) : null;
  const n3 = Math.max(1, Math.floor(scores.length / 3));
  const change = scores.length >= 6 ? Math.round(_avg(scores.slice(-n3)) - _avg(scores.slice(0, n3))) : null;
  const first = sorted[0], last = sorted[sorted.length - 1];
  const weeks = first ? Math.max(1, Math.ceil((Date.now() - _ms(first)) / (7 * 86400000))) : 1;

  const name = _nameOf(profile, user, ar);
  R.heading(ar ? "كل الجلسات عبر الزمن · تقدير من الكاميرا الأمامية" : "All sessions over time · webcam landmark estimate", {
    meta: [[ar ? "العميل" : "Client", name], [ar ? "الجلسات" : "Sessions", String(sessions.length)],
      [ar ? "من" : "From", first ? fmtDate(first.created_at, ar) : "-"], [ar ? "إلى" : "To", last ? fmtDate(last.created_at, ar) : "-"]],
    pill: _planName(profile?.tier, ar),
    footer: { center: name },
  });
  const zsAll = sorted.filter(s => s.metrics).map(s => _zoneScores(s.metrics));
  const zAvg = k => { const v = zsAll.map(z => z[k]).filter(x => x != null); return v.length ? Math.round(_avg(v)) : null; };
  const zoneAvg = { cervical: zAvg("cervical"), thoracic: zAvg("thoracic"), lumbar: zAvg("lumbar") };
  const weakZone = Object.entries(zoneAvg).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0];
  R.h2(ar ? "الملخص" : "Summary", ar ? "التقدم في لمحة" : "Your progress at a glance", { keep: 70 });
  const pf = [];
  if (change != null) pf.push(change > 2
    ? { tone: "low", lead: ar ? `تحسن ${change} نقطة` : `Up ${change} points`, text: ar ? "آخر ثلث من جلساتك أعلى من أول ثلث." : "your last third of sessions averages higher than your first third." }
    : change < -2
      ? { tone: "high", lead: ar ? `تراجع ${-change} نقطة` : `Down ${-change} points`, text: ar ? "آخر ثلث من جلساتك أقل من أول ثلث." : "your last third of sessions averages lower than your first third." }
      : { tone: "low", lead: ar ? "نتيجة ثابتة" : "A steady score", text: ar ? "متوسطك ثابت تقريباً من البداية." : "your average has stayed about the same since the start." });
  if (weakZone) pf.push({ tone: priorityOfLocal(weakZone[1]), lead: ar ? `المنطقة الأضعف: ${ZONE_NAMES[weakZone[0]].ar}` : `Weakest region: ${ZONE_NAMES[weakZone[0]].en.toLowerCase()}`, text: ar ? `بمتوسط ${weakZone[1]}/100.` : `averaging ${weakZone[1]}/100.` });
  pf.push({ tone: "low", lead: ar ? `${(sessions.length / weeks).toFixed(1)} جلسة في الأسبوع` : `${(sessions.length / weeks).toFixed(1)} sessions a week`, text: ar ? `على مدى ${weeks} أسبوعاً.` : `over ${weeks} week${weeks === 1 ? "" : "s"}.` });
  R.summary({ score: avgAll, label: ar ? "المتوسط العام" : "Overall average",
    delta: avg90 != null ? { text: ar ? `آخر 90 يوماً: ${avg90}` : `Last 90 days: ${avg90}`, color: C.muted } : null }, pf);
  R.stats([
    { value: avgAll ?? "-", label: ar ? "المتوسط العام" : "Overall average", color: scoreInk(avgAll), note: avgAll != null ? scoreWord(avgAll, ar) : "", noteColor: scoreInk(avgAll) },
    { value: avg90 ?? "-", label: ar ? "آخر 90 يوماً" : "Last 90 days", color: scoreInk(avg90) },
    { value: change == null ? "-" : `${change > 0 ? "+" : ""}${change}`, label: ar ? "التغير من البداية" : "Change since the start",
      color: change == null ? C.ink : change > 2 ? C.good : change < -2 ? C.low : C.ink },
    { value: (sessions.length / weeks).toFixed(1), label: ar ? "جلسة في الأسبوع" : "Sessions a week", color: C.ink },
  ]);

  const aiText = _coach(aiSummary, ar);
  if (aiText) {
    R.h2(ar ? "ملخص المدرب" : "Coach summary", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician");
    R.para(aiText);
  }

  // Side check: the neck angle (CVA) measured from a side photo, the measuring path
  // next to the webcam's prevention score. Kept on the device, so only when present.
  if (neck?.latest) _neckSection(R, neck, ar);

  R.h2(ar ? "النتيجة عبر الجلسات" : "Score across sessions",
    ar ? "كل نقطة جلسة، والخط الأزرق متوسط آخر 5 جلسات." : "Each dot is a session; the blue line is the average of the last 5.", { keep: 62 });
  if (scores.length > 1) {
    R.chart([{ values: scores, color: C.faint, width: 0.2, dots: true, dotR: 0.8 }, { values: _rolling(scores, 5), color: C.brand, width: 0.9 }],
      { xLabels: [fmtDate(first.created_at, ar), fmtDate(last.created_at, ar)], marks: [], band: { from: 70, label: ar ? "النطاق الجيد 70+" : "Good zone 70+" } });
  } else {
    R.para(ar ? "جلسة واحدة فقط حتى الآن." : "Only one session so far.", { color: C.muted });
  }

  // Setups: a trend across different desks mixes two things.
  const bySetup = {};
  sorted.forEach(s => { const k = s.setup_type || "_none"; (bySetup[k] ||= []).push(s.avg_score); });
  const setupKeys = Object.keys(bySetup);
  if (setupKeys.length > 1) {
    R.h2(ar ? "حسب إعداد المكتب" : "By desk setup",
      ar ? "قارن الجلسات على نفس الإعداد فقط؛ تغيير الإعداد يغيّر النتيجة." : "Compare sessions on the same setup only; changing the setup changes the score.");
    R.table(
      [{ label: ar ? "الإعداد" : "Setup", w: 3.5 }, { label: ar ? "الجلسات" : "Sessions", w: 1.3, align: "end" }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" }],
      setupKeys.map(k => { const a = Math.round(_avg(bySetup[k])); return [k === "_none" ? (ar ? "غير مسجل" : "Not recorded") : setupLabel(k, ar), bySetup[k].length, { text: a, bold: true, color: scoreInk(a) }]; }));
  }

  // Weekday pattern
  const days = Array.from({ length: 7 }, () => []);
  sorted.forEach(s => { const t = _ms(s); if (t) days[new Date(t).getDay()].push(s.avg_score); });
  const dayAvg = days.map(d => (d.length ? Math.round(_avg(d)) : null));
  if (dayAvg.filter(v => v != null).length >= 2) {
    const names = ar ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    R.h2(ar ? "حسب يوم الأسبوع" : "By day of the week", null, { keep: 56 });
    R.columns(dayAvg.map((v, i) => ({ label: names[i], value: v })));
    const valid = dayAvg.map((v, i) => [v, i]).filter(([v]) => v != null);
    const best = valid.reduce((a, b) => (b[0] > a[0] ? b : a)), worst = valid.reduce((a, b) => (b[0] < a[0] ? b : a));
    if (best[0] - worst[0] >= 5) {
      R.para(ar ? `أفضل أيامك ${names[best[1]]} بمتوسط ${best[0]}، وأضعفها ${names[worst[1]]} بمتوسط ${worst[0]}.` : `Your best day is ${names[best[1]]} (${best[0]}) and your weakest is ${names[worst[1]]} (${worst[0]}).`);
    }
  }

  // Regions over all sessions
  if (Object.values(zoneAvg).some(v => v != null)) _spineSection(R, zoneAvg, [], ar ? "متوسط كل الجلسات التي قيست فيها المنطقة" : "Average over the sessions that measured each region");

  const isElite = tierAtLeast(_tierOf(profile?.tier), "elite");
  const goal = Number(profile?.goal_score) || null;
  if (isElite && goal) _goalSection(R, goal, sessions);

  R.h2(ar ? "آخر الجلسات" : "Recent sessions", ar ? "أحدث 15 جلسة" : "The latest 15", { keep: 40 });
  R.table(
    [{ label: ar ? "التاريخ" : "Date", w: 2 }, { label: ar ? "النتيجة" : "Score", w: 1.1, align: "end" }, { label: ar ? "الجلوس الجيد" : "Good posture", w: 1.5, align: "end" },
     { label: ar ? "المدة" : "Duration", w: 1.5, align: "end" }, { label: ar ? "الإعداد" : "Setup", w: 2.6, align: "end" }],
    [...sorted].reverse().slice(0, 15).map(s => { const sc = Math.round(s.avg_score); return [fmtDate(s.created_at, ar), { text: sc, bold: true, color: scoreInk(sc) },
      `${Math.round(s.good_pct || 0)}%`, fmtDur(_dur(s), ar), setupLabel(s.setup_type, ar)]; }));

  _progressSection(R, sessions);
  _smallPrint(R);
  return R.finish(fileName(reportKind === "ai" ? "Progress Report with Coach Summary" : "Progress Report"));
}

function _neckSection(R, neck, ar) {
  const { latest, prev, change, forward } = neck;
  R.h2(ar ? "زاوية الرقبة من صورة جانبية" : "Neck angle from a side photo",
    ar ? "قياس Side check (CVA)، مش جزء من نتيجة الجلسات" : "Side check measurement (CVA), not part of the session score", { keep: 50 });
  R.stats([
    { value: `${latest.cva}°`, label: ar ? `آخر قياس · ${fmtDate(latest.at, ar)}` : `Latest · ${fmtDate(latest.at, ar)}`, color: forward ? C.fair : C.good },
    { value: prev ? `${prev.cva}°` : "-", label: ar ? "القياس السابق" : "The one before", color: C.ink },
    { value: change == null ? "-" : `${change > 0 ? "+" : ""}${change}°`, label: ar ? "التغير" : "Change", color: change == null ? C.ink : change > 0.5 ? C.good : change < -0.5 ? C.low : C.ink },
  ]);
  R.para(forward
    ? (ar ? "50° أو أقل: الحد الذي تستخدمه الدراسات لميل الرأس للأمام (Diab and Moustafa 2012). هذا قياس وليس تشخيصاً." : "50° or less: the cut-off studies use for forward head posture (Diab and Moustafa 2012). A measurement, not a diagnosis.")
    : (ar ? "أكثر من 50°: فوق الحد الذي تستخدمه الدراسات لميل الرأس للأمام (Diab and Moustafa 2012)." : "Over 50°: above the cut-off studies use for forward head posture (Diab and Moustafa 2012)."),
    { color: C.muted });
}

/** The coach-summary version of the progress report. */
export async function generateAIPDF({ sessions = [], profile, aiSummary = "", lang = "en", neck = null }) {
  return generateLongitudinalPDF({ sessions, profile, lang, aiSummary, reportKind: "ai", neck });
}

// ══════════════════════════════════════════════════════════════════════
// QUARTERLY REPORT (organisation)
// ══════════════════════════════════════════════════════════════════════
export async function generateQuarterlyWellnessReport({ users = [], company = "", quarter = "", lang = "en", profile, org = null, aiExecutiveSummary = "" }) {
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير القوام الربع سنوي" : "Quarterly Posture Report", short: lang === "ar" ? "التقرير الربع سنوي" : "Quarterly Posture Report" });
  const ar = R.isAr;
  const active = users.filter(u => (u.avg_score || 0) > 0);
  const total = active.length;
  const teamAvg = total ? Math.round(_avg(active.map(u => u.avg_score))) : null;
  const bands = _bandCounts(active);
  const below = bands[3].list;

  // Financial projection — only from the organisation's own figures. With no
  // inputs there is no currency figure at all; with inputs, every input is
  // printed next to the result.
  const _num = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  const _rate = v => { const n = _num(v); if (n === null) return null; if (n < 1) return n; if (n < 100) return n / 100; return null; };
  const _in = k => org?.[k] ?? profile?.[k];
  const roiIn = { salary: _num(_in("roi_avg_salary_egp")), sickDays: _num(_in("roi_sick_days_at_risk")), prodLoss: _rate(_in("roi_productivity_loss_pct")), workDays: _num(_in("roi_working_days_per_month")) ?? 22 };
  const roiReady = roiIn.salary !== null && roiIn.sickDays !== null && roiIn.prodLoss !== null;
  const sick = roiReady ? Math.round(below.length * roiIn.sickDays * (roiIn.salary / roiIn.workDays)) : null;
  const prod = roiReady ? Math.round(below.length * roiIn.salary * roiIn.prodLoss) : null;
  const B2B_FLAT_EGP_MONTHLY = { b2b_starter: 2499, b2b_growth: 6999 };
  const cost = Math.round((B2B_FLAT_EGP_MONTHLY[profile?.tier] || B2B_FLAT_EGP_MONTHLY.b2b_starter) * 3);

  const orgName = company || (ar ? "المؤسسة" : "Organisation");
  R.heading(ar ? "تقرير المؤسسة الربع سنوي · تقديرات الكاميرا الأمامية للوقاية" : "Quarterly organisation report · front-camera estimates for prevention", {
    meta: [[ar ? "المؤسسة" : "Organisation", orgName], [ar ? "الربع" : "Quarter", quarter || "-"], [ar ? "الموظفون" : "Employees", String(total)], [ar ? "تاريخ التقرير" : "Report date", fmtDate(new Date(), ar)]],
    footer: { center: `${orgName}${quarter ? ` · ${quarter}` : ""}` },
  });
  R.h2(ar ? "الملخص" : "Summary", ar ? "الربع في لمحة" : "The quarter at a glance", { keep: 70 });
  R.summary({ score: teamAvg, label: ar ? "متوسط المؤسسة" : "Organisation average" }, [
    below.length ? { tone: "high", lead: ar ? `${below.length} من ${total} أقل من 55` : `${below.length} of ${total} employees below 55`, text: ar ? "ابدأ بمراجعة مكاتبهم." : "start desk reviews with them." }
                 : { tone: "low", lead: ar ? "لا أحد أقل من 55" : "Nobody is below 55", text: ar ? "لا يحتاج أحد مراجعة عاجلة." : "no one needs an urgent review." },
    { tone: "low", lead: ar ? `${arCount(bands[0].list.length + bands[1].list.length, "employee")} عند 70 أو أعلى` : `${bands[0].list.length + bands[1].list.length} employees at 70 or above`, text: ar ? "في النطاق الجيد." : "in the good range." },
    { tone: "low", lead: ar ? "أرقام للوقاية" : "Numbers for prevention", text: ar ? "استخدمها لمراجعة المكاتب، لا لتقييم الأفراد." : "use them for desk reviews, not to judge individuals." },
  ]);
  R.stats([
    { value: total, label: ar ? "موظفون لديهم جلسات" : "Employees with sessions", color: C.ink },
    { value: teamAvg ?? "-", label: ar ? "المتوسط" : "Average", color: scoreInk(teamAvg), note: teamAvg != null ? scoreWord(teamAvg, ar) : "", noteColor: scoreInk(teamAvg) },
    { value: bands[0].list.length + bands[1].list.length, label: ar ? "70 فأكثر" : "70 and above", color: C.good },
    { value: below.length, label: ar ? "أقل من 55" : "Below 55", color: below.length ? C.low : C.ink },
  ]);

  const coach = _coach(aiExecutiveSummary, ar);
  if (coach) { R.h2(ar ? "ملخص المدرب" : "Coach summary", ar ? "من Posmoz Coach، مساعد آلي" : "From Posmoz Coach, an AI assistant"); R.para(coach); }

  R.h2(ar ? "التوزيع" : "Distribution", ar ? "عدد الموظفين في كل نطاق" : "How many employees fall in each range", { keep: 40 });
  R.bars(bands.map(b => ({ label: ar ? b.ar : b.en, frac: total ? b.list.length / total : 0, color: b.color, value: `${b.list.length}` })));

  const depts = {};
  active.forEach(u => { const d = u.department || (ar ? "غير محدد" : "Not set"); (depts[d] ||= []).push(u); });
  const deptList = Object.entries(depts).sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  if (deptList.length > 1) {
    R.h2(ar ? "حسب القسم" : "By department", null, { keep: 30 });
    R.table(
      [{ label: ar ? "القسم" : "Department", w: 3.2 }, { label: ar ? "الموظفون" : "Employees", w: 1.3, align: "end" }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" }, { label: ar ? "أقل من 55" : "Below 55", w: 1.3, align: "end" }],
      deptList.map(([d, list]) => { const a = Math.round(_avg(list.map(u => u.avg_score))); const lo = list.filter(u => u.avg_score < 55).length;
        return [d, list.length, { text: a, bold: true, color: scoreInk(a) }, { text: lo, color: lo ? C.low : C.body }]; }));
  }

  R.h2(ar ? "الموظفون الأقل من 55" : "Employees below 55", null, { keep: 20 });
  if (!below.length) {
    R.para(ar ? "لا يوجد موظف متوسطه أقل من 55 في هذا الربع." : "No employee averaged below 55 this quarter.");
  } else if (org?.aggregate_only === false) {
    R.table(
      [{ label: "#", w: 0.6 }, { label: ar ? "الاسم" : "Name", w: 4.5 }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" }],
      [...below].sort((a, b) => a.avg_score - b.avg_score).slice(0, 20).map((u, i) => { const sc = Math.round(u.avg_score); return [i + 1, u.name || u.email || "-", { text: sc, bold: true, color: scoreInk(sc) }]; }));
  } else {
    R.para(ar
      ? `${arCount(below.length, "employee")}، دون أسماء: المؤسسة مضبوطة على التقارير المجمعة، فيرى كل شخص نتيجته فقط.`
      : `${below.length} employees, not named: this organisation uses aggregate reporting, so each person sees only their own score.`);
  }

  R.h2(ar ? "التأثير المالي" : "Financial impact", ar ? "من أرقام مؤسستكم فقط" : "From your organisation's own figures only", { keep: 30 });
  if (!roiReady) {
    R.note(ar
      ? "لا يحتوي هذا التقرير على توقع مالي. التوقع يحتاج أرقام مؤسستكم: متوسط الراتب الشهري، وأيام المرض الإضافية للموظف الأقل من 55، ونسبة خسارة الإنتاجية. بدونها يكون أي رقم افتراضاً منا لا من بياناتكم."
      : "There is no financial projection in this report. It needs your organisation's own figures: average monthly salary, the extra sick days you attribute to an employee below 55, and the productivity loss you assign to one. Without them any figure would be our assumption, not your data.",
    { tone: "fair" });
  } else {
    const roi = cost > 0 ? Math.round(((sick + prod - cost) / cost) * 100) : null;
    const egp = v => `${v.toLocaleString("en-US")} ${ar ? "ج.م" : "EGP"}`;
    R.table(
      [{ label: "", w: 4 }, { label: ar ? "القيمة" : "Amount", w: 2, align: "end" }],
      [[ar ? "تكلفة الإجازات المرضية المتوقعة" : "Projected sick-leave cost", egp(sick)],
       [ar ? "خسارة الإنتاجية المقدرة" : "Estimated productivity loss", egp(prod)],
       [{ text: ar ? "المجموع" : "Total", bold: true }, { text: egp(sick + prod), bold: true }],
       [ar ? "تكلفة Posmoz للربع" : "Posmoz cost for the quarter", egp(cost)],
       [{ text: ar ? "العائد المتوقع" : "Projected return", bold: true }, { text: roi == null ? "-" : `${roi}%`, bold: true }]]);
    R.para(ar
      ? `محسوب من أرقامكم: راتب ${roiIn.salary.toLocaleString("en-US")} ج.م شهرياً، و${roiIn.sickDays} يوم مرض إضافي، وخسارة إنتاجية ${Math.round(roiIn.prodLoss * 100)}%، و${roiIn.workDays} يوم عمل في الشهر، مطبقة على ${below.length} موظفاً أقل من 55. الخسارة تكبر مع عدد الموظفين بينما الاشتراك ثابت، لذلك تعكس النسبة حجم الفريق بقدر ما تعكس الوضعية.`
      : `From your organisation's figures: ${roiIn.salary.toLocaleString("en-US")} EGP monthly salary, ${roiIn.sickDays} extra sick days, ${Math.round(roiIn.prodLoss * 100)}% productivity loss and ${roiIn.workDays} working days a month, applied to ${below.length} employees below 55. The loss grows with headcount while the licence is flat, so the percentage reflects team size as much as posture.`,
    { size: 9, color: C.muted });
  }

  R.h2(ar ? "الخطوات التالية" : "Next steps", null, { keep: 24 });
  R.list(_teamRecs(total, below.length, bands[0].list.length, ar), { numbered: true });
  R.note(ar
    ? "النتائج تقديرات من الكاميرا الأمامية هدفها الوقاية. استخدمها لتوجيه مراجعة المكاتب، لا للحكم على الأفراد."
    : "Scores are front-camera estimates meant for prevention. Use them to guide desk reviews, not to judge individuals.",
  { title: ar ? "عن هذه الأرقام" : "About these numbers" });
  return R.finish(fileName("Quarterly Report", quarter, company), { footerNote: ar ? "Posmoz · سري، للاستخدام الداخلي · ليس تشخيصاً طبياً" : "Posmoz · Confidential, internal use · Not a medical diagnosis" });
}

// ══════════════════════════════════════════════════════════════════════
// POSTURE DNA (Elite) — patterns over the last 90 days
// ══════════════════════════════════════════════════════════════════════
const DNA_COPY = {
  behavioral: {
    en: ["Gets worse in longer sessions", "Your weakest readings drop as a session goes on. Posmoz reads this as tiredness or habit (an estimate from your sessions, not a test), so reminders and short breaks are the first things to try."],
    ar: ["تسوء في الجلسات الأطول", "قراءاتك الأضعف تنخفض كلما طالت الجلسة. يقدّر Posmoz أن السبب تعب أو عادة (تقدير من جلساتك وليس اختباراً)، لذلك التذكيرات والاستراحات القصيرة أول ما تجربه."],
  },
  structural: {
    en: ["About the same in short and long sessions", "Your weakest readings stay similar whether you sit for 5 minutes or 50. Posmoz reads this as something fixed, such as the desk setup or how you sit (an estimate, not a test). It is worth mentioning to a physiotherapist."],
    ar: ["متقاربة في الجلسات القصيرة والطويلة", "قراءاتك الأضعف متقاربة سواء جلست 5 دقائق أو 50. يقدّر Posmoz أن السبب شيء ثابت مثل إعداد المكتب أو طريقة جلوسك (تقدير وليس اختباراً). يستحق أن تذكره لأخصائي العلاج الطبيعي."],
  },
  mixed: {
    en: ["No clear pattern yet", "The data does not lean either way yet. More sessions over the coming weeks will make it clearer."],
    ar: ["لا يوجد نمط واضح بعد", "البيانات لا تميل لأي اتجاه بعد. جلسات أكثر خلال الأسابيع القادمة ستوضح الصورة."],
  },
};

export async function generatePostureDNAReport({ sessions = [], profile, user, profession = "other", lang = "en" }) {
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير بصمة الوضعية" : "Posture DNA Report", short: lang === "ar" ? "بصمة الوضعية" : "Posture DNA Report" });
  const ar = R.isAr;
  const A = _dnaAnalyze(sessions);
  const name = _nameOf(profile, user, ar);
  R.heading(ar ? "أنماط جلساتك في آخر 90 يوماً · تقدير من الكاميرا الأمامية" : "Patterns across your last 90 days · webcam landmark estimate", {
    meta: [[ar ? "العميل" : "Client", name], [ar ? "الفترة" : "Period", ar ? "آخر 90 يوماً" : "Last 90 days"],
      [ar ? "الجلسات" : "Sessions", String(A.sessionCount)], [ar ? "تاريخ التقرير" : "Report date", fmtDate(new Date(), ar)]],
    pill: _planName(profile?.tier, ar),
    footer: { center: name },
  });

  if (A.sessionCount < 5 || A.daySpan < 7) {
    R.note(ar
      ? `يحتاج هذا التحليل 5 جلسات على الأقل موزعة على أسبوع. لديك الآن ${A.sessionCount} جلسة على مدى ${A.daySpan} يوم. أكمل جلساتك ثم أصدر التقرير مرة أخرى.`
      : `This analysis needs at least 5 sessions spread over a week. You have ${A.sessionCount} sessions over ${A.daySpan} days. Keep going and run the report again.`,
    { title: ar ? "لا توجد بيانات كافية بعد" : "Not enough data yet", tone: "fair" });
    return R.finish(fileName("Posture DNA Report"));
  }

  const narrative = await _dnaAINarrative(A, ar);
  const pc = DNA_COPY[A.profileType][ar ? "ar" : "en"];
  R.h2(ar ? "الملخص" : "Summary", ar ? "النمط في لمحة" : "The pattern at a glance", { keep: 70 });
  const tc = A.topConcerns[0];
  R.summary({ score: Math.round(A.overallAvg || 0), label: ar ? "المتوسط" : "Average" }, [
    { tone: A.profileType === "structural" ? "medium" : "low", lead: pc[0], text: ar ? "انظر القسم 03." : "see section 03." },
    tc ? { tone: priorityOfLocal(tc.avgScore), lead: ar ? `أكثر قراءة تكراراً كمشكلة: ${_label(tc.key, ar)}` : `Most frequent weak reading: ${_label(tc.key, ar).toLowerCase()}`, text: ar ? `بمتوسط ${Math.round(tc.avgScore)}/100.` : `averaging ${Math.round(tc.avgScore)}/100.` } : null,
    { tone: "low", lead: ar ? `${arCount(A.sessionCount, "session")} على مدى ${arCount(A.daySpan, "day")}` : `${A.sessionCount} sessions over ${A.daySpan} days`, text: ar ? `${Math.round(A.totalMinutes)} دقيقة متابعة.` : `${Math.round(A.totalMinutes)} minutes tracked.` },
  ].filter(Boolean));
  R.stats([
    { value: Math.round(A.overallAvg || 0), label: ar ? "المتوسط" : "Average", color: scoreInk(A.overallAvg), note: scoreWord(A.overallAvg, ar), noteColor: scoreInk(A.overallAvg) },
    { value: A.sessionCount, label: ar ? "الجلسات" : "Sessions", color: C.ink },
    { value: Math.round(A.totalMinutes), label: ar ? "دقائق متابعة" : "Minutes tracked", color: C.ink },
    { value: A.daySpan, label: ar ? "أيام" : "Days covered", color: C.ink },
  ]);

  R.h2(ar ? "أكثر ثلاث قراءات تكراراً كمشكلة" : "Three readings that come up most",
    ar ? "الأقل متوسطاً أولاً، مع المقارنة بين الجلسات القصيرة والطويلة" : "Lowest average first, with short and long sessions side by side");
  R.table(
    [{ label: ar ? "القراءة" : "Reading", w: 3 }, { label: ar ? "المتوسط" : "Average", w: 1.2, align: "end" }, { label: ar ? "الجلسات" : "Sessions", w: 1.2, align: "end" },
     { label: ar ? "الجلسات القصيرة" : "Short sessions", w: 1.6, align: "end" }, { label: ar ? "الجلسات الطويلة" : "Long sessions", w: 1.6, align: "end" }],
    A.topConcerns.map(m => { const v = Math.round(m.avgScore); return [_label(m.key, ar), { text: v, bold: true, color: scoreInk(v) }, m.n, _round(m.shortAvg) ?? "-", _round(m.longAvg) ?? "-"]; }));

  R.h2(ar ? "ما الذي يشير إليه النمط" : "What the pattern suggests", null, { keep: 30 });
  R.note(pc[1], { title: pc[0] });
  R.para(ar ? "هذا تصنيف استكشافي من أنماط الجلسات، وليس تشخيصاً." : "This is an exploratory reading of session patterns, not a diagnosis.", { size: 9, color: C.muted });

  if (narrative) {
    R.h2(ar ? "تحليل المدرب" : "Coach analysis", ar ? "من Posmoz Coach بناءً على أرقامك أعلاه، وهو مساعد آلي وليس أخصائياً" : "From Posmoz Coach, based on your numbers above; an AI assistant, not a clinician");
    R.para(narrative);
  }

  R.h2(ar ? "الخطوات التالية" : "Next steps", null, { keep: 24 });
  R.list(A.profileType === "behavioral"
    ? [ar ? "قف وتحرك دقيقة أو دقيقتين كل 30 دقيقة من الجلوس." : "Stand up and move for a minute or two every 30 minutes of sitting.",
       ar ? "شغّل التذكيرات في الجلسات الطويلة تحديداً." : "Turn reminders on for longer sessions in particular.",
       ar ? "جرّب إطالات قصيرة في منتصف يوم العمل." : "Try short stretches in the middle of the working day."]
    : A.profileType === "structural"
      ? [ar ? "شارك هذا التقرير مع أخصائي علاج طبيعي." : "Share this report with a physiotherapist.",
         ar ? "راجع إعداد المكتب: ارتفاع الشاشة والمسافة والكرسي." : "Review the desk setup: screen height, distance and chair.",
         ar ? "قس زاوية الرقبة بدقة باستخدام Side check وقارنها كل شهر." : "Measure your neck angle accurately with Side check and compare it monthly."]
      : [ar ? "أكمل الجلسات بضعة أسابيع أخرى لصورة أوضح." : "Keep logging sessions for a few more weeks for a clearer picture.",
         ar ? "راجع إعداد المكتب كخطوة أولى." : "Review the desk setup as a first step."], { numbered: true });

  _smallPrint(R);
  return R.finish(fileName("Posture DNA Report"));
}

// ── Entry point used by AIReports.jsx ────────────────────────────────
export async function exportPDFReport({ type, sessions, session, profile, aiSummary, lang = "en", neck = null }) {
  const latest = session || sessions?.[0];
  switch (type) {
    case "session":      return generateSessionPDF({ session: latest, profile, aiSummary, lang, allSessions: sessions });
    case "clinical":     return generateClinicalPDF({ session: latest, profile, aiSummary, lang, allSessions: sessions });
    case "comparison":   return generateComparisonPDF({ sessions, profile, aiSummary, lang });
    case "longitudinal": return generateLongitudinalPDF({ sessions, profile, aiSummary, lang, neck });
    case "ai": default:  return generateAIPDF({ sessions, profile, aiSummary, lang, neck });
  }
}
function _dnaAnalyze(sessions) {
  const cutoff = Date.now() - 90 * 24 * 3600 * 1000;
  const recent = (sessions || []).filter(s => {
    const t = (s.created_at?.toDate?.() ?? new Date(s.created_at || 0)).getTime();
    return t >= cutoff && isScoredSession(s);
  });

  const durations = recent.map(s => s.duration_min ?? (s.duration_s || s.duration_sec || 0) / 60).filter(m => m > 0);
  const sortedDur = [...durations].sort((a, b) => a - b);
  const shortCut = sortedDur[Math.floor(sortedDur.length * 0.33)] ?? 0;
  const longCut  = sortedDur[Math.floor(sortedDur.length * 0.67)] ?? Infinity;

  // Per-metric aggregation across all recent sessions
  const byMetric = {}; // key -> { scores:[], shortScores:[], longScores:[] }
  recent.forEach(s => {
    const mins = s.duration_min ?? (s.duration_s || s.duration_sec || 0) / 60;
    const metrics = s.metrics || {};
    Object.keys(metrics).forEach(k => {
      if (k.startsWith("_") || META_METRIC_KEYS.has(k)) return;
      // A reading the engine marked unmeasurable is not a score.
      const sc = _metricScore(metrics, k);
      if (sc == null) return;
      if (!byMetric[k]) byMetric[k] = { scores: [], shortScores: [], longScores: [] };
      byMetric[k].scores.push(sc);
      if (mins > 0 && mins <= shortCut) byMetric[k].shortScores.push(sc);
      if (mins >= longCut) byMetric[k].longScores.push(sc);
    });
  });

  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const stdev = a => {
    if (a.length < 2) return null;
    const m = avg(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
  };

  const metricStats = Object.entries(byMetric)
    .map(([k, d]) => ({
      key: k,
      avgScore: avg(d.scores),
      stdev: stdev(d.scores),
      shortAvg: avg(d.shortScores),
      longAvg: avg(d.longScores),
      n: d.scores.length,
    }))
    .filter(m => m.avgScore != null && m.n >= 2) // need at least 2 samples per metric
    .sort((a, b) => a.avgScore - b.avgScore);

  const topConcerns = metricStats.slice(0, 3);

  // Classification heuristic across the top concerns
  let fatigueSignals = 0, structuralSignals = 0, evaluated = 0;
  topConcerns.forEach(m => {
    if (m.shortAvg == null || m.longAvg == null) return;
    evaluated++;
    const drop = m.shortAvg - m.longAvg; // positive = worse when session is longer
    if (drop >= 8) fatigueSignals++;
    else if (m.stdev != null && m.stdev < 9) structuralSignals++;
  });

  let profileType = "mixed";
  if (evaluated > 0) {
    if (fatigueSignals > structuralSignals) profileType = "behavioral";
    else if (structuralSignals > fatigueSignals) profileType = "structural";
  }

  const overallAvg = avg(recent.map(s => s.avg_score));
  const totalMinutes = durations.reduce((a, b) => a + b, 0);

  return {
    recent, overallAvg, totalMinutes, sessionCount: recent.length,
    daySpan: recent.length ? Math.round((Date.now() - Math.min(...recent.map(s => (s.created_at?.toDate?.() ?? new Date(s.created_at || 0)).getTime()))) / 86400000) : 0,
    metricStats, topConcerns, profileType, evaluated,
  };
}

// Elite-only AI narrative for the Posture DNA report — a real Gemini
// (server-side, via backendAnalysisOnly -> POST /api/llm) reading of the
// *actual* computed stats (top concerns, their real avg/stdev/short-vs-
// long numbers, profile classification, profession benchmark), not a
// generic canned paragraph. Returns "" (never throws) if no genuine AI
// answer comes back, so callers can just omit the section — see
// backendAnalysisOnly's own comment for why the rule-based offline
// fallback is deliberately NOT used here.
async function _dnaAINarrative(A, isAr) {
  try {
    const { backendAnalysisOnly } = await import("../localAI.js");
    const topLines = A.topConcerns.map((m, i) => {
      const lbl = (isAr ? METRIC_LABELS_AR[m.key] : METRIC_LABELS[m.key]) || m.key.replace(/_/g, " ");
      const short = m.shortAvg != null ? Math.round(m.shortAvg) : "n/a";
      const long  = m.longAvg  != null ? Math.round(m.longAvg)  : "n/a";
      const sd    = m.stdev    != null ? m.stdev.toFixed(1)     : "n/a";
      return `${i + 1}. ${lbl}: avg ${Math.round(m.avgScore)}/100 across ${m.n} sessions (stdev ${sd}; short-session avg ${short}, long-session avg ${long})`;
    }).join("\n");

    const prompt = [
      `Posture tracking data, last ${A.daySpan} days: ${A.sessionCount} sessions, ${Math.round(A.totalMinutes)} total minutes, overall avg score ${Math.round(A.overallAvg)}/100.`,
      `Computed pattern classification: ${A.profileType} (behavioral = gets worse the longer a session runs, points to fatigue/habit; structural = stays consistent regardless of session length, points to a fixed factor; mixed = not enough signal to tell).`,
      `Top 3 recurring low-scoring areas:\n${topLines}`,
      `Write a 120-180 word expert narrative for the "Coach analysis" section of this person's Posture DNA report. Reference the specific numbers above — do not write generic advice that could apply to anyone. Explain what this pattern most likely means for THIS person specifically, then give exactly 2 concrete next steps tailored to their #1 concern above. Do not add medical-disclaimer language — that already appears elsewhere on the report. Plain, warm, specific; describe what the numbers show and do not diagnose. No bullet points, no markdown, no emoji.`,
      isAr ? "Write it in simple Modern Standard Arabic." : "Write it in plain English.",
    ].join("\n\n");

    const systemPrompt = "You are Posmoz Coach, an AI posture coach (not a physiotherapist or clinician, and never say you are), writing the analysis section of a premium posture report for a paying Elite-tier user. Be precise and specific to the numbers given.";

    // At most 12 s: the AI pool can take 26 s, and a report that waits that
    // long reads as a button that did nothing. Without the narrative the
    // report says so and still downloads.
    const text = await Promise.race([
      backendAnalysisOnly(prompt, systemPrompt, 500),
      new Promise((res) => setTimeout(() => res(""), 12000)),
    ]);
    return _pdfSafeText(text || "", isAr);
  } catch {
    return "";
  }
}
