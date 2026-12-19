/**
 * pdf-preview.mjs — renders every PDF report, in English and Arabic, with
 * realistic engine-shaped data, so the layout can be looked at page by page.
 *
 *   node scripts/pdf-preview.mjs            -> frontend/pdf-preview-output/*.pdf
 *
 * The smoke test (pdf-smoke-test.mjs) stresses long names and edge cases;
 * this one shows what a normal user sees.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, "..", "pdf-preview-output");
fs.mkdirSync(outDir, { recursive: true });
const P = await import("../src/lib/pdfReports.js");

const now = Date.now(), DAY = 86400000;
const m = (value, score, unit, extra = {}) => ({ value, score, unit, reliable: true, ...extra });
const metricsA = {
  fhp_index: m(7.4, 29, "cm"), neck_lean: m(1, 91, "°"), head_tilt: m(4, 88, "°"), head_yaw: m(0, 100, "°"),
  shoulder_level: m(5, 77, "°"), shoulder_elevation: m(0, 90, "%"), rounded_shoulders: m(0.2, 81, "depth"),
  spine_lean: { value: null, score: 90, unit: "°", reliable: false }, torso_flexion: m(3, 86, "%"), trunk_rotation: m(2, 92, "°"),
  monitor_height: m(8.4, 100, "cm"), screen_distance: m(57, 100, "cm"), elbow_angle: { value: null, score: 80, unit: "°", reliable: false },
  session_fatigue: { value: 2, score: 76, unit: "pts" },
};
const metricsB = { ...metricsA, fhp_index: m(4.1, 62, "cm"), neck_lean: m(18, 72, "°"), shoulder_level: m(9, 58, "°"), screen_distance: m(44, 61, "cm") };
const hist = Array.from({ length: 90 }, (_, i) => Math.round(84 - (i > 35 ? 9 : 0) - 3 * Math.sin(i / 6) - (i > 60 ? 2 : 0)));
const mk = (i, over = {}) => ({
  id: `s${i}`, created_at: new Date(now - i * DAY * 0.8), created_at_ms: now - i * DAY * 0.8, avg_score: 60 + ((i * 37) % 30), duration_s: 600 + (i % 5) * 300,
  good_pct: 50 + ((i * 13) % 45), alerts_count: i % 4, score_history: hist, metrics: i % 2 ? metricsB : metricsA,
  setup_type: i % 3 ? "laptop_desk" : "monitor", camera_view: "front", tier: "personal_elite", ...over,
});
const sessions = Array.from({ length: 40 }, (_, i) => mk(i));
sessions[0] = mk(0, { avg_score: 78, good_pct: 78, alerts_count: 0, duration_s: 1322,
  v2: { zone_share: { green: 0.71, yellow: 0.22, red: 0.07 }, longest_hold_s: 94, valid_share: 0.93 } });
sessions[1] = mk(1, { avg_score: 83 });
const profile = { name: "Mohamed Yasser", tier: "personal_elite", goal_score: 85 };
const profileAr = { name: "محمد ياسر", tier: "personal_elite", goal_score: 85 };
const user = { uid: "local_KwqM5ytm", displayName: "Mohamed Yasser", email: "m@example.com" };
const team = ["Sara Ali", "Omar Hassan", "Mona Adel", "Karim Fathy", "Laila Samir", "Youssef Nabil", "Nour Tarek", "Hany Saad"]
  .map((name, i) => ({ name, email: `${name.split(" ")[0].toLowerCase()}@co.com`, avg_score: 45 + ((i * 11) % 45), sessions: 5 + i * 3,
    department: ["Engineering", "Sales", "Support"][i % 3], last_session: new Date(now - i * DAY) }));
const coachEn = "Your neck position held well for most of the session; the score dropped after about ten minutes, when the head moved forward towards the screen. Raising the screen a little and a short break at the 20-minute mark are the two changes most likely to help.";

const coachAr = "بقيت الرقبة في وضع جيد معظم الجلسة، ثم انخفضت النتيجة بعد نحو عشر دقائق عندما تقدم الرأس نحو الشاشة. رفع الشاشة قليلاً وفاصل قصير عند الدقيقة 20 هما أكثر تغييرين قد يساعدان.";

const cases = [];
for (const lang of ["en", "ar"]) {
  const pr = lang === "ar" ? profileAr : profile;
  const coach = lang === "ar" ? coachAr : coachEn;
  cases.push(
    [`01 Session ${lang}`, () => P.generateSessionPDF({ session: sessions[0], profile: pr, user, lang, allSessions: sessions, aiSummary: coach })],
    [`02 Physio ${lang}`, () => P.generateClinicalPDF({ session: sessions[0], profile: pr, user, lang, allSessions: sessions, aiSummary: coach })],
    [`03 Comparison ${lang}`, () => P.generateComparisonPDF({ session1: sessions[3], session2: sessions[0], sessions, profile: pr, user, lang, allSessions: sessions, aiSummary: coach })],
    [`04 Progress ${lang}`, () => P.generateLongitudinalPDF({ sessions, profile: pr, user, lang, aiSummary: coach })],
    [`05 Team ${lang}`, () => P.generateTeamPDF({ users: team, company: "Nile Tech", dateRange: 30, profile: pr, lang, aiSummary: coach })],
    [`06 Quarterly ${lang}`, () => P.generateQuarterlyWellnessReport({ users: team, company: "Nile Tech", quarter: "Q4 2026", lang, profile: pr, aiExecutiveSummary: coach })],
    [`07 DNA ${lang}`, () => P.generatePostureDNAReport({ sessions, profile: pr, user, profession: "developer", lang })],
    [`08 AI ${lang}`, () => P.generateAIPDF({ sessions, profile: pr, aiSummary: coach, lang })],
  );
}
const only = process.argv[2];
let bad = 0;
for (const [label, fn] of cases) {
  if (only && !label.includes(only)) continue;
  try {
    process.chdir(outDir);
    const f = await fn();
    fs.renameSync(path.join(outDir, f), path.join(outDir, `${label}.pdf`));
    console.log("ok ", label);
  } catch (e) { bad++; console.error("FAIL", label, e?.stack?.split("\n").slice(0, 4).join("\n")); }
}
process.exit(bad ? 1 : 0);
