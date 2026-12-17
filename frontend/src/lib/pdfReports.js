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
import { isScoredSession } from "./sessionStats.js";
import { ZONE_METRICS, NON_POSTURAL_METRICS } from "./clinicalMetrics.js";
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
const METRIC_LABELS = {
  neck_lean:"Neck Lean", neck_lean_side:"Neck Lean (Side)",
  head_tilt:"Head Tilt", head_yaw:"Head Rotation",
  shoulder:"Shoulder Balance", shoulder_level:"Shoulder Level",
  spine_lean:"Spine Lean",
  spine_align:"Spine Alignment", fhp:"Forward Head Posture",
  fhp_index:"Forward Head Posture", fhp_side:"Forward Head (Side)",
  rounded:"Rounded Shoulders", rounded_shoulders:"Rounded Shoulders",
  elbow:"Elbow Angle", elbow_angle:"Elbow Angle",
  monitor:"Monitor Height", monitor_height:"Monitor Height",
  distance:"Viewing Distance", screen_distance:"Screen Distance",
  trunk_lean:"Trunk Lean", torso_flexion:"Torso Flexion", trunk_rotation:"Trunk Rotation", shoulder_elevation:"Shoulder Elevation",
  hip_angle:"Hip Angle", knee_angle:"Knee Angle",
  session_fatigue:"Fatigue Adjustment", confidence_val:"Detection Confidence",
  // These three are acronyms — the naive title-case fallback a few lines
  // down (`k.replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase())`) turns
  // them into "Rula Score"/"Iso 11226"/"Rsi Risk" on a document aimed at
  // physiotherapists and HR clients who read these as standard abbreviations.
  rula_score:"RULA Score", iso_11226:"ISO 11226", rsi_risk:"RSI Risk",
};
const METRIC_LABELS_AR = {
  neck_lean:"ميل الرقبة", neck_lean_side:"ميل الرقبة (جانبي)",
  head_tilt:"انحناء الرأس", head_yaw:"دوران الرأس",
  shoulder:"توازن الكتفين", shoulder_level:"مستوى الكتفين",
  spine_lean:"ميل العمود الفقري",
  spine_align:"محاذاة العمود الفقري", fhp:"تقدم الرأس للأمام",
  fhp_index:"تقدم الرأس للأمام", fhp_side:"تقدم الرأس (جانبي)",
  rounded:"تقوّس الأكتاف", rounded_shoulders:"تقوّس الأكتاف",
  elbow:"زاوية الكوع", elbow_angle:"زاوية الكوع",
  monitor:"ارتفاع الشاشة", monitor_height:"ارتفاع الشاشة",
  distance:"مسافة المشاهدة", screen_distance:"مسافة الشاشة",
  trunk_lean:"ميل الجذع", torso_flexion:"انحناء الجذع للأمام", trunk_rotation:"دوران الجذع", shoulder_elevation:"ارتفاع الكتفين",
  hip_angle:"زاوية الورك", knee_angle:"زاوية الركبة",
  session_fatigue:"تعديل الإجهاد", confidence_val:"دقة الكشف",
  rula_score:"درجة RULA", iso_11226:"معيار ISO 11226", rsi_risk:"خطر RSI (إصابة الإجهاد التكراري)",
};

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
const ZONE_NAMES = {
  cervical: { en: "Neck (cervical)",       ar: "الرقبة (الفقرات العنقية)" },
  thoracic: { en: "Upper back (thoracic)", ar: "أعلى الظهر (الفقرات الصدرية)" },
  lumbar:   { en: "Lower back (lumbar)",   ar: "أسفل الظهر (الفقرات القطنية)" },
};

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

const _label = (k, ar) => (ar ? METRIC_LABELS_AR[k] : METRIC_LABELS[k]) || k.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const _isMetric = (metrics, k) => !k.startsWith("_") && !META_METRIC_KEYS.has(k) && metrics?.[k] != null;

function _reading(v) {
  const val = v && typeof v === "object" ? v.value : null;
  if (typeof val !== "number" || !Number.isFinite(val)) return "-";
  const unit = v.unit === "depth" ? "" : (v.unit === "deg" ? "°" : (v.unit || ""));
  return `${Math.round(val * 10) / 10}${unit}`;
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

// What to change for a low reading. Desk numbers follow OSHA's computer
// workstation guidance and CCOHS: top of the screen at or slightly below eye
// level, about an arm's length away, elbows near 90 degrees.
const FIX = {
  monitor_height:   { en: "Set the screen so its top edge is at or slightly below eye level.", ar: "اضبط الشاشة بحيث تكون حافتها العليا عند مستوى العين أو أسفله قليلاً." },
  screen_distance:  { en: "Sit about an arm's length (50 to 70 cm) from the screen, and enlarge the text instead of leaning in.", ar: "اجلس على بعد ذراع تقريباً (50 إلى 70 سم) من الشاشة، وكبّر الخط بدلاً من الميل للأمام." },
  neck_lean:        { en: "Bring the head back over the shoulders so the ears line up with them.", ar: "أرجع الرأس فوق الكتفين بحيث تكون الأذنان على خط الكتفين." },
  fhp_index:        { en: "Draw the chin back a little so the head sits over the shoulders, not in front of them.", ar: "أرجع الذقن قليلاً للخلف حتى يستقر الرأس فوق الكتفين لا أمامهما." },
  head_tilt:        { en: "Keep the head level and the screen straight in front of you.", ar: "أبقِ الرأس مستوياً والشاشة أمامك مباشرة." },
  head_yaw:         { en: "Turn the screen and the chair so you face the screen straight on.", ar: "وجّه الشاشة والكرسي بحيث تواجه الشاشة مباشرة." },
  yaw:              { en: "Turn the screen and the chair so you face the screen straight on.", ar: "وجّه الشاشة والكرسي بحيث تواجه الشاشة مباشرة." },
  shoulder_level:   { en: "Let both shoulders drop and relax, and check that the armrests are level.", ar: "أرخِ الكتفين للأسفل، وتأكد أن مسندي الذراعين على نفس الارتفاع." },
  rounded_shoulders:{ en: "Let the shoulder blades settle back and keep the elbows close to the body.", ar: "اترك لوحي الكتف يرجعان للخلف، وأبقِ المرفقين قريبين من الجسم." },
  elbow_angle:      { en: "Set the chair or desk height so the elbows rest at about 90 to 110 degrees.", ar: "اضبط ارتفاع الكرسي أو المكتب بحيث تكون زاوية المرفق بين 90 و110 درجات تقريباً." },
  spine_lean:       { en: "Sit back fully in the chair so the backrest supports the lower back.", ar: "اجلس للخلف تماماً في الكرسي ليسند ظهر الكرسي أسفل ظهرك." },
  trunk_lean:       { en: "Sit back fully in the chair so the backrest supports the lower back.", ar: "اجلس للخلف تماماً في الكرسي ليسند ظهر الكرسي أسفل ظهرك." },
  torso_flexion:    { en: "Sit back fully in the chair so the backrest supports the lower back.", ar: "اجلس للخلف تماماً في الكرسي ليسند ظهر الكرسي أسفل ظهرك." },
  trunk_rotation:   { en: "Turn the screen and the chair so you face the screen straight on.", ar: "وجّه الشاشة والكرسي بحيث تواجه الشاشة مباشرة." },
  shoulder_elevation:{ en: "Let both shoulders drop and relax, and check that the armrests are level.", ar: "أرخِ الكتفين للأسفل، وتأكد أن مسندي الذراعين على نفس الارتفاع." },
};
const BREAK_TIP = { en: "Stand up and move for a minute or two every 30 minutes of sitting.", ar: "قف وتحرك دقيقة أو دقيقتين كل 30 دقيقة من الجلوس." };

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
const _mmss = sec => { const v = Math.max(0, Math.round(sec || 0)); return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`; };

/** The short note every personal report ends with. */
function _closing(R) {
  const ar = R.isAr;
  R.note(ar
    ? "أرقام الكاميرا الأمامية تقديرية وهدفها الوقاية، وليست قياساً طبياً. لقياس دقيق لزاوية الرقبة استخدم Side check داخل التطبيق. هذا التقرير ليس تشخيصاً؛ إذا كان لديك ألم أو تنميل أو ضعف فراجع أخصائي علاج طبيعي أو طبيباً."
    : "Front-camera numbers are estimates for prevention, not a medical measurement. For an accurate neck angle, use Side check in the app. This report is not a diagnosis; if you have pain, numbness or weakness, see a physiotherapist or doctor.",
  { title: ar ? "عن هذه الأرقام" : "About these numbers" });
}

// Weekly goal and exercise plan (Elite) — mirrors EliteGoals.jsx / ExercisePlan.jsx.
function _exWeekKey(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  return `${y}-W${String(Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7)).padStart(2, "0")}`;
}
function _exWindowAvg(sessions, fromMs, toMs) {
  const sc = (sessions || []).filter(s => { const m = _ms(s); return m >= fromMs && m < toMs && (s.avg_score || 0) > 0; }).map(s => s.avg_score);
  return sc.length ? Math.round(_avg(sc)) : null;
}
function _exSlopePerDay(sessions, days = 30) {
  const cutoff = Date.now() - days * 86400000;
  const pts = (sessions || []).map(s => ({ t: _ms(s), y: s.avg_score || 0 })).filter(p => p.t >= cutoff && p.y > 0).sort((a, b) => a.t - b.t);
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
// SESSION REPORT
// ══════════════════════════════════════════════════════════════════════
export async function generateSessionPDF({ session, profile, user, lang = "en", sessionIndex, allSessions = [], aiSummary = "" }) {
  if (!session) throw new Error(lang === "ar" ? "لا توجد بيانات جلسة لهذا التقرير." : "No session data available for this report.");
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير الجلسة" : "Session report" });
  const ar = R.isAr;
  const all = Array.isArray(allSessions) ? allSessions : [];
  const isElite = tierAtLeast(_tierOf(profile?.tier || session?.tier), "elite");

  const avg = Math.round(session.avg_score || 0);
  const num = _sessionNumber(session, all, sessionIndex);
  const when = session.created_at || new Date();
  const { rows, missing } = _readings(session.metrics || {}, ar);
  const hist = _downsample(session.score_history || []);
  const dur = _dur(session);

  R.heading(_nameOf(profile, user, ar));

  // Score against the session before this one in time.
  const at = all.findIndex(s => _sid(s) && _sid(s) === _sid(session));
  const prev = all.slice(at >= 0 ? at + 1 : 0).find(s => _sid(s) !== _sid(session) && isScoredSession(s));
  const d = prev ? avg - Math.round(prev.avg_score || 0) : null;
  R.stats([
    { value: avg, label: ar ? "النتيجة من 100" : "Score out of 100", color: scoreInk(avg),
      note: d == null ? scoreWord(avg, ar) : `${scoreWord(avg, ar)} · ${d > 0 ? "+" : ""}${d} ${ar ? "عن السابقة" : "vs previous"}`,
      noteColor: scoreInk(avg) },
    { value: `${Math.round(session.good_pct || 0)}%`, label: ar ? "وقت الجلوس الجيد" : "Time in good posture", color: C.ink },
    { value: session.alerts_count || 0, label: ar ? "التنبيهات" : "Alerts", color: C.ink },
    { value: fmtDur(dur, ar), label: ar ? "المدة" : "Duration", color: C.ink },
  ]);
  R.kv([
    [ar ? "التاريخ" : "Date", `${fmtDateLong(when, ar)}${ar ? "، " : ", "}${fmtTime(when, ar)}`],
    [ar ? "رقم الجلسة" : "Session number", String(num)],
    [ar ? "إعداد المكتب" : "Desk setup", setupLabel(session.setup_type, ar)],
    [ar ? "الكاميرا" : "Camera", session.camera_view === "side" ? (ar ? "جانبية" : "Side") : (ar ? "أمامية، للوقاية" : "Front, for prevention")],
  ]);

  R.h2(ar ? "النتيجة خلال الجلسة" : "Score during the session",
    ar ? "الخط المتقطع عند 70 هو بداية النطاق الجيد، وعند 55 بداية النطاق المقبول." : "The dashed line at 70 is where the good range starts; the one at 55 is where fair starts.", { keep: 62 });
  if (hist.length > 1) R.chart([{ values: hist, color: C.brand, width: 0.8 }], { xLabels: ["0:00", _mmss(dur / 2), _mmss(dur)] });
  else R.para(ar ? "لم تُسجَّل قراءات كافية لرسم الخط في هذه الجلسة." : "Not enough readings were recorded to draw this session.", { color: C.muted });

  const v2 = session.v2;
  if (v2?.zone_share) {
    const zs = v2.zone_share, tot = Math.max(1e-6, (zs.green || 0) + (zs.yellow || 0) + (zs.red || 0));
    const pct = k => Math.round((100 * (zs[k] || 0)) / tot);
    R.h2(ar ? "وضع الرأس خلال الجلسة" : "Head position during the session",
      ar ? "مناطق ISO 11226 لميل الرأس" : "Head-angle zones from ISO 11226");
    R.splitBar([
      { frac: zs.green || 0, color: C.goodBar, label: `${ar ? "مريح" : "Neutral"} ${pct("green")}%` },
      { frac: zs.yellow || 0, color: C.fairBar, label: `${ar ? "مقبول لفترة قصيرة" : "Fine for a while"} ${pct("yellow")}%` },
      { frac: zs.red || 0, color: C.lowBar, label: `${ar ? "مُجهِد" : "Strained"} ${pct("red")}%` },
    ]);
    R.kv([
      [ar ? "أطول مدة خارج الوضع المريح" : "Longest time out of neutral", _mmss(v2.longest_hold_s)],
      [ar ? "الجزء الذي أمكن قياسه" : "Share of the session measured", `${Math.round((v2.valid_share || 0) * 100)}%`],
    ]);
  }

  R.h2(ar ? "القراءات" : "Readings", ar ? "تقديرات الكاميرا الأمامية، الأضعف أولاً" : "Front-camera estimates, weakest first");
  if (rows.length) {
    R.table(
      [{ label: ar ? "القراءة" : "Reading", w: 3.2 }, { label: ar ? "القيمة" : "Value", w: 1.4, align: "end" },
       { label: ar ? "النتيجة" : "Score", w: 1.2, align: "end" }, { label: ar ? "الحالة" : "Status", w: 1.6, align: "end" }],
      rows.map(r => [r.label, r.reading, { text: r.score, bold: true, color: scoreInk(r.score) }, { text: scoreWord(r.score, ar), color: scoreInk(r.score) }]));
  } else {
    R.para(ar ? "لم تُقَس أي قراءة في هذه الجلسة." : "No reading was measured in this session.", { color: C.muted });
  }
  if (missing.length) R.para(`${ar ? "لم تُقَس في هذا الوضع للكاميرا: " : "Not measured at this camera framing: "}${missing.join(ar ? "، " : ", ")}`, { size: 9, color: C.muted });

  R.h2(ar ? "ما الذي تغيّره" : "What to change");
  R.list(_fixes(rows, ar), { numbered: true });

  const coach = pdfSafeText(session.ai_tip || session.ai_insight || session.claude_analysis || aiSummary || "", ar);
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

  _closing(R);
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
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير الوضعية للأخصائي" : "Posture report for a physiotherapist",
    short: lang === "ar" ? "تقرير للأخصائي" : "Report for a physiotherapist" });
  const ar = R.isAr;
  const avg = Math.round(session.avg_score || 0);
  const when = session.created_at || new Date();
  const metrics = session.metrics || {};
  const { rows, missing } = _readings(metrics, ar);
  const zones = _zoneScores(metrics);
  const hist = _downsample(session.score_history || []);
  const dur = _dur(session);

  R.heading(ar ? "ملخص جلسة واحدة لمشاركته مع أخصائي العلاج الطبيعي" : "A one-session summary to share with a physiotherapist");
  R.kv([
    [ar ? "الاسم" : "Name", _nameOf(profile, user, ar)],
    [ar ? "تاريخ الميلاد" : "Date of birth", profile?.dob || null],
    [ar ? "تاريخ الجلسة" : "Session date", `${fmtDateLong(when, ar)} ${fmtTime(when, ar)}`],
    [ar ? "رقم الجلسة" : "Session number", String(_sessionNumber(session, allSessions, sessionIndex))],
    [ar ? "المدة" : "Duration", fmtDur(dur, ar)],
    [ar ? "إعداد المكتب" : "Desk setup", setupLabel(session.setup_type, ar)],
    [ar ? "طريقة القياس" : "Method", ar ? "كاميرا أمامية، تقديرات للوقاية" : "Front camera, estimates for prevention"],
  ]);

  R.h2(ar ? "الملخص" : "Summary");
  R.stats([
    { value: avg, label: ar ? "النتيجة من 100" : "Score out of 100", color: scoreInk(avg), note: scoreWord(avg, ar), noteColor: scoreInk(avg) },
    { value: `${Math.round(session.good_pct || 0)}%`, label: ar ? "وقت الجلوس الجيد" : "Time in good posture", color: C.ink },
    { value: session.alerts_count || 0, label: ar ? "التنبيهات" : "Alerts", color: C.ink },
  ]);
  R.para(avg >= 70
    ? (ar ? "بقيت الوضعية في النطاق الجيد معظم الجلسة." : "Posture stayed in the good range for most of the session.")
    : avg >= 55
      ? (ar ? "خرجت الوضعية عن النطاق الجيد في أجزاء من الجلسة، والقراءات أدناه تبيّن أين." : "Posture left the good range for parts of the session; the readings below show where.")
      : (ar ? "كانت الوضعية خارج النطاق الجيد في معظم الجلسة، والقراءات أدناه تبيّن أين." : "Posture was outside the good range for much of the session; the readings below show where."));

  if (hist.length > 1) {
    R.h2(ar ? "النتيجة خلال الجلسة" : "Score during the session", null, { keep: 62 });
    R.chart([{ values: hist, color: C.brand, width: 0.8 }], { xLabels: ["0:00", _mmss(dur / 2), _mmss(dur)] });
  }

  R.h2(ar ? "القراءات" : "Readings", ar ? "كل قراءة قيست في هذه الجلسة، الأضعف أولاً" : "Every reading measured in this session, weakest first");
  if (rows.length) {
    R.table(
      [{ label: ar ? "القراءة" : "Reading", w: 3.2 }, { label: ar ? "القيمة" : "Value", w: 1.4, align: "end" },
       { label: ar ? "النتيجة" : "Score", w: 1.2, align: "end" }, { label: ar ? "الحالة" : "Status", w: 1.6, align: "end" }],
      rows.map(r => [r.label, r.reading, { text: r.score, bold: true, color: scoreInk(r.score) }, { text: scoreWord(r.score, ar), color: scoreInk(r.score) }]));
  }
  if (missing.length) R.para(`${ar ? "لم تُقَس في هذا الوضع للكاميرا: " : "Not measured at this camera framing: "}${missing.join(ar ? "، " : ", ")}`, { size: 9, color: C.muted });

  R.h2(ar ? "حسب منطقة الجسم" : "By body region",
    ar ? "نتيجة المنطقة هي متوسط قراءاتها، وليست مقياساً لخطر الإصابة." : "A region's score is the average of its readings, not a measure of injury risk.");
  R.table(
    [{ label: ar ? "المنطقة" : "Region", w: 3 }, { label: ar ? "النتيجة" : "Score", w: 1.2, align: "end" }, { label: ar ? "الحالة" : "Status", w: 1.8, align: "end" }],
    Object.keys(ZONE_NAMES).map(k => [ZONE_NAMES[k][ar ? "ar" : "en"],
      { text: zones[k] ?? "-", bold: true, color: scoreInk(zones[k]) }, { text: scoreWord(zones[k], ar), color: scoreInk(zones[k]) }]));

  const low = Object.keys(MOVES).filter(k => zones[k] != null && zones[k] < 70);
  if (low.length) {
    R.h2(ar ? "تمارين شائعة للمناطق الأضعف" : "Common movements for the weaker regions",
      ar ? "يقرر الأخصائي ما يناسب المريض؛ هذه ليست خطة علاج." : "The physiotherapist decides what suits the patient; this is not a treatment plan.");
    R.table(
      [{ label: ar ? "التمرين" : "Movement", w: 2.4 }, { label: ar ? "العدد" : "Dose", w: 1.6 }, { label: ar ? "الطريقة" : "How", w: 4.6 }],
      low.flatMap(k => MOVES[k].map(m => m[ar ? "ar" : "en"])));
  }

  R.h2(ar ? "تعديلات مكان العمل" : "Workstation changes");
  R.list(_fixes(rows, ar, 5), { numbered: true });

  R.h2(ar ? "متى تُعاد المتابعة" : "When to check again");
  R.table(
    [{ label: ar ? "بعد" : "After", w: 1.3 }, { label: ar ? "الخطوة" : "Step", w: 6 }],
    [[ar ? "أسبوعين" : "2 weeks", ar ? "عدة جلسات بعد التعديلات أعلاه، على نفس إعداد المكتب، ثم المقارنة." : "A few sessions after the changes above, on the same desk setup, then compare."],
     [ar ? "6 أسابيع" : "6 weeks", ar ? "مراجعة الاتجاه، وقياس زاوية الرقبة بدقة باستخدام Side check." : "Look at the trend, and measure the neck angle accurately with Side check."],
     [ar ? "12 أسبوعاً" : "12 weeks", ar ? "مراجعة أخصائي العلاج الطبيعي إذا بقي ألم أو تيبس." : "See a physiotherapist if any pain or stiffness remains."]]);

  const coach = pdfSafeText(aiSummary || "", ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician"); R.para(coach); }

  R.h2(ar ? "للأخصائي" : "For the physiotherapist");
  R.writeLines([ar ? "الاسم / العيادة" : "Name / clinic", ar ? "التوقيع" : "Signature", ar ? "التاريخ" : "Date"],
    { boxLabel: ar ? "ملاحظات" : "Notes" });

  _closing(R);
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

  const R = await createReport({ lang, title: lang === "ar" ? "مقارنة جلستين" : "Session comparison" });
  const ar = R.isAr;
  const n1 = _sessionNumber(session1, all), n2 = _sessionNumber(session2, all);
  const a1 = Math.round(session1.avg_score || 0), a2 = Math.round(session2.avg_score || 0), delta = a2 - a1;
  const same = n1 === n2;
  const A = same ? (ar ? "الجلسة الأقدم" : "Earlier session") : (ar ? `الجلسة ${n1}` : `Session ${n1}`);
  const B = same ? (ar ? "الجلسة الأحدث" : "Later session") : (ar ? `الجلسة ${n2}` : `Session ${n2}`);

  R.heading(_nameOf(profile, user, ar));
  R.kv([[A, fmtDateLong(session1.created_at, ar)], [B, fmtDateLong(session2.created_at, ar)]]);

  if ((session1.setup_type || session2.setup_type) && session1.setup_type !== session2.setup_type) {
    R.note(ar
      ? `الجلستان على إعدادين مختلفين للمكتب (${setupLabel(session1.setup_type, ar)} و${setupLabel(session2.setup_type, ar)})، لذلك قد يأتي الفرق من الإعداد وليس من الوضعية.`
      : `These sessions used different desk setups (${setupLabel(session1.setup_type, ar)} and ${setupLabel(session2.setup_type, ar)}), so the difference may come from the setup rather than your posture.`,
    { tone: "fair", title: ar ? "إعدادان مختلفان" : "Different setups" });
  }

  const dc = delta > 0 ? C.good : delta < 0 ? C.low : C.ink;
  R.stats([
    { value: a1, label: A, color: scoreInk(a1), note: scoreWord(a1, ar), noteColor: scoreInk(a1) },
    { value: a2, label: B, color: scoreInk(a2), note: scoreWord(a2, ar), noteColor: scoreInk(a2) },
    { value: `${delta > 0 ? "+" : ""}${delta}`, label: ar ? "الفرق" : "Change", color: dc },
  ]);
  R.para(delta > 2
    ? (ar ? `تحسنت النتيجة ${delta} نقطة بين الجلستين.` : `Your score rose by ${delta} points between the two sessions.`)
    : delta < -2
      ? (ar ? `انخفضت النتيجة ${-delta} نقطة. القراءات أدناه تبيّن أين.` : `Your score fell by ${-delta} points. The readings below show where.`)
      : (ar ? "النتيجة شبه ثابتة بين الجلستين." : "Your score is about the same in both sessions."));

  const sign = v => (v == null ? "-" : `${v > 0 ? "+" : ""}${v}`);
  const col = v => (v == null || v === 0 ? C.body : v > 0 ? C.good : C.low);
  R.h2(ar ? "الجلسة" : "The sessions");
  const gp1 = Math.round(session1.good_pct || 0), gp2 = Math.round(session2.good_pct || 0);
  const al1 = session1.alerts_count || 0, al2 = session2.alerts_count || 0;
  R.table(
    [{ label: "", w: 2.6 }, { label: A, w: 1.5, align: "end" }, { label: B, w: 1.5, align: "end" }, { label: ar ? "الفرق" : "Change", w: 1.3, align: "end" }],
    [[ar ? "النتيجة" : "Score", a1, a2, { text: sign(delta), color: col(delta), bold: true }],
     [ar ? "وقت الجلوس الجيد" : "Time in good posture", `${gp1}%`, `${gp2}%`, { text: sign(gp2 - gp1), color: col(gp2 - gp1) }],
     [ar ? "التنبيهات" : "Alerts", al1, al2, { text: sign(al2 - al1), color: col(al1 - al2) }],
     [ar ? "المدة" : "Duration", fmtDur(_dur(session1), ar), fmtDur(_dur(session2), ar), ""],
     [ar ? "إعداد المكتب" : "Desk setup", setupLabel(session1.setup_type, ar), setupLabel(session2.setup_type, ar), ""]]);

  const m1 = session1.metrics || {}, m2 = session2.metrics || {};
  const keys = [...new Set([...Object.keys(m1), ...Object.keys(m2)])].filter(k => _isMetric({ ...m1, ...m2 }, k));
  const both = [], one = [];
  for (const k of keys) {
    const s1 = _metricScore(m1, k), s2 = _metricScore(m2, k);
    if (s1 != null && s2 != null) both.push({ k, s1: Math.round(s1), s2: Math.round(s2), d: Math.round(s2 - s1) });
    else if (s1 != null || s2 != null) one.push(_label(k, ar));
  }
  both.sort((x, y) => x.d - y.d);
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

  const coach = pdfSafeText(aiSummary || "", ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note"); R.para(coach); }
  _closing(R);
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
  if (top) out.push(ar ? `${top} من الفريق في النطاق الممتاز. يمكنهم مشاركة ما يناسبهم في إعداد مكاتبهم.` : `${top} people are in the excellent range. They can share what works in their desk setup.`);
  out.push(ar ? "أعد إصدار التقرير بعد 30 يوماً وقارن على نفس الفترة." : "Run this report again in 30 days and compare the same period.");
  return out;
}

export async function generateTeamPDF({ users = [], company = "", dateRange = 30, profile, lang = "en", aiSummary = "" }) {
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير الوضعية للفريق" : "Team posture report" });
  const ar = R.isAr;
  const active = users.filter(u => u.avg_score != null && (u.avg_score || 0) > 0);
  const total = active.length;
  const teamAvg = total ? Math.round(_avg(active.map(u => u.avg_score))) : null;
  const bands = _bandCounts(active);
  const below = bands[3].list.length, top = bands[0].list.length;

  R.heading(company || profile?.company || (ar ? "المؤسسة" : "Organisation"));
  R.kv([[ar ? "الفترة" : "Period", ar ? `آخر ${dateRange} يوماً` : `Last ${dateRange} days`], [ar ? "تاريخ التقرير" : "Report date", fmtDateLong(new Date(), ar)]]);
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

  R.h2(ar ? "الخطوات التالية" : "Next steps");
  R.list(_teamRecs(total, below, top, ar), { numbered: true });
  const coach = pdfSafeText(aiSummary || "", ar);
  if (coach) { R.h2(ar ? "ملاحظة المدرب" : "Coach note"); R.para(coach); }

  R.note(ar
    ? "النتائج تقديرات من الكاميرا الأمامية هدفها الوقاية. استخدمها لتوجيه مراجعة المكاتب، لا للحكم على الأفراد أو تقييم أدائهم."
    : "Scores are front-camera estimates meant for prevention. Use them to guide desk reviews, not to judge individuals or their work.",
  { title: ar ? "عن هذه الأرقام" : "About these numbers" });
  return R.finish(fileName("Team Report", company), { footerNote: ar ? "Posmoz · سري · ليس تشخيصاً طبياً" : "Posmoz · Confidential · Not a medical diagnosis" });
}

// ══════════════════════════════════════════════════════════════════════
// PROGRESS REPORT (many sessions)
// ══════════════════════════════════════════════════════════════════════
export async function generateLongitudinalPDF({ sessions = [], profile, user, lang = "en", aiSummary = "", reportKind = "longitudinal" }) {
  if (!sessions.length) throw new Error(lang === "ar" ? "لا توجد جلسات لهذا التقرير." : "No sessions available for this report.");
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير التقدم" : "Progress report" });
  const ar = R.isAr;
  const scored = sessions.filter(s => (s.avg_score || 0) > 0);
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

  R.heading(_nameOf(profile, user, ar));
  R.kv([[ar ? "عدد الجلسات" : "Sessions", String(sessions.length)],
    [ar ? "الفترة" : "Period", first ? (ar ? `من ${fmtDate(first.created_at, ar)} إلى ${fmtDate(last.created_at, ar)}` : `${fmtDate(first.created_at, ar)} to ${fmtDate(last.created_at, ar)}`) : "-"]]);
  R.stats([
    { value: avgAll ?? "-", label: ar ? "المتوسط العام" : "Overall average", color: scoreInk(avgAll), note: avgAll != null ? scoreWord(avgAll, ar) : "", noteColor: scoreInk(avgAll) },
    { value: avg90 ?? "-", label: ar ? "آخر 90 يوماً" : "Last 90 days", color: scoreInk(avg90) },
    { value: change == null ? "-" : `${change > 0 ? "+" : ""}${change}`, label: ar ? "التغير من البداية" : "Change since the start",
      color: change == null ? C.ink : change > 2 ? C.good : change < -2 ? C.low : C.ink },
    { value: (sessions.length / weeks).toFixed(1), label: ar ? "جلسة في الأسبوع" : "Sessions a week", color: C.ink },
  ]);
  if (change != null) {
    R.para(change > 2
      ? (ar ? `متوسط آخر ثلث من جلساتك أعلى بـ ${change} نقطة من أول ثلث.` : `Your last third of sessions averages ${change} points higher than your first third.`)
      : change < -2
        ? (ar ? `متوسط آخر ثلث من جلساتك أقل بـ ${-change} نقطة من أول ثلث.` : `Your last third of sessions averages ${-change} points lower than your first third.`)
        : (ar ? "متوسط جلساتك ثابت تقريباً من البداية." : "Your average has stayed about the same since the start."));
  }

  const aiText = pdfSafeText(aiSummary || "", ar);
  if (aiText) {
    R.h2(ar ? "ملخص المدرب" : "Coach summary", ar ? "من Posmoz Coach، مساعد آلي وليس أخصائياً" : "From Posmoz Coach, an AI assistant, not a clinician");
    R.para(aiText);
  }

  R.h2(ar ? "النتيجة عبر الجلسات" : "Score across sessions",
    ar ? "كل نقطة جلسة، والخط الأزرق متوسط آخر 5 جلسات." : "Each dot is a session; the blue line is the average of the last 5.", { keep: 62 });
  if (scores.length > 1) {
    R.chart([{ values: scores, color: C.faint, width: 0.2, dots: true, dotR: 0.8 }, { values: _rolling(scores, 5), color: C.brand, width: 0.9 }],
      { xLabels: [fmtDate(first.created_at, ar), fmtDate(last.created_at, ar)] });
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
  const zs = sorted.filter(s => s.metrics).map(s => _zoneScores(s.metrics));
  const zAvg = k => { const v = zs.map(z => z[k]).filter(x => x != null); return v.length ? Math.round(_avg(v)) : null; };
  R.h2(ar ? "حسب منطقة الجسم" : "By body region", ar ? "متوسط كل الجلسات التي قيست فيها المنطقة" : "Average over the sessions that measured each region");
  R.table(
    [{ label: ar ? "المنطقة" : "Region", w: 3 }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" }, { label: ar ? "الحالة" : "Status", w: 1.8, align: "end" }],
    Object.keys(ZONE_NAMES).map(k => { const v = zAvg(k); return [ZONE_NAMES[k][ar ? "ar" : "en"], { text: v ?? "-", bold: true, color: scoreInk(v) }, { text: scoreWord(v, ar), color: scoreInk(v) }]; }));

  const isElite = tierAtLeast(_tierOf(profile?.tier), "elite");
  const goal = Number(profile?.goal_score) || null;
  if (isElite && goal) _goalSection(R, goal, sessions);

  R.h2(ar ? "آخر الجلسات" : "Recent sessions");
  R.table(
    [{ label: ar ? "التاريخ" : "Date", w: 2 }, { label: ar ? "النتيجة" : "Score", w: 1.1, align: "end" }, { label: ar ? "الجلوس الجيد" : "Good posture", w: 1.5, align: "end" },
     { label: ar ? "المدة" : "Duration", w: 1.5, align: "end" }, { label: ar ? "الإعداد" : "Setup", w: 2.6, align: "end" }],
    [...sorted].reverse().slice(0, 15).map(s => { const sc = Math.round(s.avg_score); return [fmtDate(s.created_at, ar), { text: sc, bold: true, color: scoreInk(sc) },
      `${Math.round(s.good_pct || 0)}%`, fmtDur(_dur(s), ar), setupLabel(s.setup_type, ar)]; }));

  _closing(R);
  return R.finish(fileName(reportKind === "ai" ? "Progress Report with Coach Summary" : "Progress Report"));
}

/** The coach-summary version of the progress report. */
export async function generateAIPDF({ sessions = [], profile, aiSummary = "", lang = "en" }) {
  return generateLongitudinalPDF({ sessions, profile, lang, aiSummary, reportKind: "ai" });
}

// ══════════════════════════════════════════════════════════════════════
// QUARTERLY REPORT (organisation)
// ══════════════════════════════════════════════════════════════════════
export async function generateQuarterlyWellnessReport({ users = [], company = "", quarter = "", lang = "en", profile, org = null, aiExecutiveSummary = "" }) {
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير الوضعية الربع سنوي" : "Quarterly posture report" });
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

  R.heading(company || (ar ? "المؤسسة" : "Organisation"));
  R.kv([[ar ? "الربع" : "Quarter", quarter || "-"], [ar ? "تاريخ التقرير" : "Report date", fmtDateLong(new Date(), ar)]]);
  R.stats([
    { value: total, label: ar ? "موظفون لديهم جلسات" : "Employees with sessions", color: C.ink },
    { value: teamAvg ?? "-", label: ar ? "المتوسط" : "Average", color: scoreInk(teamAvg), note: teamAvg != null ? scoreWord(teamAvg, ar) : "", noteColor: scoreInk(teamAvg) },
    { value: bands[0].list.length + bands[1].list.length, label: ar ? "70 فأكثر" : "70 and above", color: C.good },
    { value: below.length, label: ar ? "أقل من 55" : "Below 55", color: below.length ? C.low : C.ink },
  ]);

  const coach = pdfSafeText(aiExecutiveSummary || "", ar);
  if (coach) { R.h2(ar ? "ملخص المدرب" : "Coach summary", ar ? "من Posmoz Coach، مساعد آلي" : "From Posmoz Coach, an AI assistant"); R.para(coach); }

  R.h2(ar ? "التوزيع" : "Distribution");
  R.bars(bands.map(b => ({ label: ar ? b.ar : b.en, frac: total ? b.list.length / total : 0, color: b.color, value: `${b.list.length}` })));

  const depts = {};
  active.forEach(u => { const d = u.department || (ar ? "غير محدد" : "Not set"); (depts[d] ||= []).push(u); });
  const deptList = Object.entries(depts).sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  if (deptList.length > 1) {
    R.h2(ar ? "حسب القسم" : "By department");
    R.table(
      [{ label: ar ? "القسم" : "Department", w: 3.2 }, { label: ar ? "الموظفون" : "Employees", w: 1.3, align: "end" }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" }, { label: ar ? "أقل من 55" : "Below 55", w: 1.3, align: "end" }],
      deptList.map(([d, list]) => { const a = Math.round(_avg(list.map(u => u.avg_score))); const lo = list.filter(u => u.avg_score < 55).length;
        return [d, list.length, { text: a, bold: true, color: scoreInk(a) }, { text: lo, color: lo ? C.low : C.body }]; }));
  }

  R.h2(ar ? "الموظفون الأقل من 55" : "Employees below 55");
  if (!below.length) {
    R.para(ar ? "لا يوجد موظف متوسطه أقل من 55 في هذا الربع." : "No employee averaged below 55 this quarter.");
  } else if (org?.aggregate_only === false) {
    R.table(
      [{ label: "#", w: 0.6 }, { label: ar ? "الاسم" : "Name", w: 4.5 }, { label: ar ? "المتوسط" : "Average", w: 1.3, align: "end" }],
      [...below].sort((a, b) => a.avg_score - b.avg_score).slice(0, 20).map((u, i) => { const sc = Math.round(u.avg_score); return [i + 1, u.name || u.email || "-", { text: sc, bold: true, color: scoreInk(sc) }]; }));
  } else {
    R.para(ar
      ? `${below.length} موظفاً، دون أسماء: المؤسسة مضبوطة على التقارير المجمعة، فيرى كل شخص نتيجته فقط.`
      : `${below.length} employees, not named: this organisation uses aggregate reporting, so each person sees only their own score.`);
  }

  R.h2(ar ? "التأثير المالي" : "Financial impact");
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

  R.h2(ar ? "الخطوات التالية" : "Next steps");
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
    en: ["Gets worse in longer sessions", "Your weakest readings drop as a session goes on. That usually points to tiredness and habit through the day, which reminders and short breaks help with."],
    ar: ["تسوء في الجلسات الأطول", "قراءاتك الأضعف تنخفض كلما طالت الجلسة. هذا يشير عادة إلى التعب والعادة خلال اليوم، وتساعد فيه التذكيرات والاستراحات القصيرة."],
  },
  structural: {
    en: ["About the same in short and long sessions", "Your weakest readings stay similar whether you sit for 5 minutes or 50. That can come from the desk setup or from how your body sits, and is worth mentioning to a physiotherapist."],
    ar: ["متقاربة في الجلسات القصيرة والطويلة", "قراءاتك الأضعف متقاربة سواء جلست 5 دقائق أو 50. قد يأتي ذلك من إعداد المكتب أو من طريقة جلوس جسمك، ويستحق أن تذكره لأخصائي العلاج الطبيعي."],
  },
  mixed: {
    en: ["No clear pattern yet", "The data does not lean either way yet. More sessions over the coming weeks will make it clearer."],
    ar: ["لا يوجد نمط واضح بعد", "البيانات لا تميل لأي اتجاه بعد. جلسات أكثر خلال الأسابيع القادمة ستوضح الصورة."],
  },
};

export async function generatePostureDNAReport({ sessions = [], profile, user, profession = "other", lang = "en" }) {
  const R = await createReport({ lang, title: lang === "ar" ? "تقرير بصمة الوضعية" : "Posture DNA report" });
  const ar = R.isAr;
  const A = _dnaAnalyze(sessions);
  R.heading(_nameOf(profile, user, ar));
  R.kv([[ar ? "الفترة" : "Period", ar ? "آخر 90 يوماً" : "Last 90 days"], [ar ? "تاريخ التقرير" : "Report date", fmtDateLong(new Date(), ar)]]);

  if (A.sessionCount < 5 || A.daySpan < 7) {
    R.note(ar
      ? `يحتاج هذا التحليل 5 جلسات على الأقل موزعة على أسبوع. لديك الآن ${A.sessionCount} جلسة على مدى ${A.daySpan} يوم. أكمل جلساتك ثم أصدر التقرير مرة أخرى.`
      : `This analysis needs at least 5 sessions spread over a week. You have ${A.sessionCount} sessions over ${A.daySpan} days. Keep going and run the report again.`,
    { title: ar ? "لا توجد بيانات كافية بعد" : "Not enough data yet", tone: "fair" });
    return R.finish(fileName("Posture DNA Report"));
  }

  const narrative = await _dnaAINarrative(A, ar);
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

  const pc = DNA_COPY[A.profileType][ar ? "ar" : "en"];
  R.h2(ar ? "ما الذي يشير إليه النمط" : "What the pattern suggests");
  R.note(pc[1], { title: pc[0] });
  R.para(ar ? "هذا تصنيف استكشافي من أنماط الجلسات، وليس تشخيصاً." : "This is an exploratory reading of session patterns, not a diagnosis.", { size: 9, color: C.muted });

  if (narrative) {
    R.h2(ar ? "تحليل المدرب" : "Coach analysis", ar ? "من Posmoz Coach بناءً على أرقامك أعلاه، وهو مساعد آلي وليس أخصائياً" : "From Posmoz Coach, based on your numbers above; an AI assistant, not a clinician");
    R.para(narrative);
  }

  R.h2(ar ? "الخطوات التالية" : "Next steps");
  R.list(A.profileType === "behavioral"
    ? [ar ? "خذ استراحة دقيقتين أو ثلاث كل 25 إلى 30 دقيقة جلوس." : "Take a 2 to 3 minute break every 25 to 30 minutes of sitting.",
       ar ? "شغّل التذكيرات في الجلسات الطويلة تحديداً." : "Turn reminders on for longer sessions in particular.",
       ar ? "جرّب إطالات قصيرة في منتصف يوم العمل." : "Try short stretches in the middle of the working day."]
    : A.profileType === "structural"
      ? [ar ? "شارك هذا التقرير مع أخصائي علاج طبيعي." : "Share this report with a physiotherapist.",
         ar ? "راجع إعداد المكتب: ارتفاع الشاشة والمسافة والكرسي." : "Review the desk setup: screen height, distance and chair.",
         ar ? "قس زاوية الرقبة بدقة باستخدام Side check وقارنها كل شهر." : "Measure your neck angle accurately with Side check and compare it monthly."]
      : [ar ? "أكمل الجلسات بضعة أسابيع أخرى لصورة أوضح." : "Keep logging sessions for a few more weeks for a clearer picture.",
         ar ? "راجع إعداد المكتب كخطوة أولى." : "Review the desk setup as a first step."], { numbered: true });

  _closing(R);
  return R.finish(fileName("Posture DNA Report"));
}

// ── Entry point used by AIReports.jsx ────────────────────────────────
export async function exportPDFReport({ type, sessions, session, profile, aiSummary, lang = "en" }) {
  const latest = session || sessions?.[0];
  switch (type) {
    case "session":      return generateSessionPDF({ session: latest, profile, aiSummary, lang, allSessions: sessions });
    case "clinical":     return generateClinicalPDF({ session: latest, profile, aiSummary, lang, allSessions: sessions });
    case "comparison":   return generateComparisonPDF({ sessions, profile, aiSummary, lang });
    case "longitudinal": return generateLongitudinalPDF({ sessions, profile, aiSummary, lang });
    case "ai": default:  return generateAIPDF({ sessions, profile, aiSummary, lang });
  }
}
function _dnaAnalyze(sessions) {
  const cutoff = Date.now() - 90 * 24 * 3600 * 1000;
  const recent = (sessions || []).filter(s => {
    const t = (s.created_at?.toDate?.() ?? new Date(s.created_at || 0)).getTime();
    return t >= cutoff && (s.avg_score || 0) > 0;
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
