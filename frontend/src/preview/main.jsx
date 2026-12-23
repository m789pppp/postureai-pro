/**
 * Preview builds only (vite.config.js adds this page when VERCEL_ENV is not
 * "production"): renders one sidebar tool with generated sample sessions so
 * its look can be checked without an account.
 *   ?p=sessions|compare|symptom|coach|insights|predict|settings|calibguide  &theme=dark|light  &lang=ar|en
 * Nothing here is measured from anyone.
 */
import { createRoot } from "react-dom/client";
import { useState } from "react";
import SessionComparison from "../SessionComparison.jsx";
import { SymptomCorrelation } from "../SymptomCorrelation.jsx";
import { AICoach } from "../AICoach.jsx";
import { PanelSessions, PanelSettings } from "../HomePage.jsx";
import { AIInsights } from "../AIInsights.jsx";
import { PredictiveAI } from "../PredictiveAI.jsx";
import HomePage from "../HomePage.jsx";
import { Profiler } from "react";
import SideCheckHost from "../SideCheckHost.jsx";

const DARK = { bg:"#030b14", card:"#05101f", card2:"#080f1e", border:"rgba(148,163,184,.1)", text:"#f0f4f8", muted:"#7b8aa3", textDim:"#7b8aa3", red:"#ef4444", blue:"#1a56db", inp:"rgba(148,163,184,.08)", inpB:"rgba(148,163,184,.15)" };
const LIGHT = { bg:"#f1f5f9", card:"#ffffff", card2:"#f8fafc", border:"rgba(100,116,139,.15)", text:"#0f172a", muted:"#5b6b80", textDim:"#5b6b80", red:"#dc2626", blue:"#1a56db", inp:"rgba(100,116,139,.07)", inpB:"rgba(100,116,139,.2)" };

const q = new URLSearchParams(location.search);
const cs = q.get("theme") === "light" ? LIGHT : DARK;
const lang = q.get("lang") === "en" ? "en" : "ar";
const page = q.get("p") || "sessions";

const now = Date.now();
const m = (v, s, reliable = true) => ({ value: v, score: s, reliable });
const sessions = [0, 1, 2, 3, 4, 5, 8].map((d, i) => ({
  id: `s${i}`,
  created_at: new Date(now - d * 864e5 - i * 37e5).toISOString(),
  duration_s: i === 2 ? 40 : 600 + i * 420,
  avg_score: i === 2 ? 0 : [68, 64, 0, 61, 66, 58, 55][i],
  good_pct: [73, 66, 0, 59, 69, 52, 48][i],
  alerts_count: [3, 5, 0, 7, 4, 9, 11][i],
  setup_type: "laptop_desk",
  metrics: {
    neck_lean: m(14 + i, 70 - i * 3), head_tilt: m(4 + i % 3, 82 - i), head_yaw: m(6, 78),
    shoulder_level: m(3 + i % 2, 75), spine_lean: m(0, 0, false), screen_distance: m(58 - i, 72 - i * 2),
  },
}));

// ?p=home: the signed-in dashboard with ?n= generated sessions (default 165), to time renders.
function bigSessions(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const hist = Array.from({ length: 60 }, (_, k) => 50 + ((i * 7 + k * 3) % 45));
    out.push({
      id: `b${i}`, session_id: `b${i}`,
      created_at: i % 3 === 0 ? new Date(now - i * 0.55 * 864e5).toISOString() : { seconds: Math.floor((now - i * 0.55 * 864e5) / 1000), nanoseconds: 0 },
      duration_s: 300 + (i * 97) % 2400, duration_sec: 300 + (i * 97) % 2400,
      avg_score: 45 + (i * 13) % 50, good_pct: 30 + (i * 11) % 65, alerts_count: (i * 5) % 30,
      setup_type: "laptop_desk", camera_view: "front", mode: "individual",
      score_history: hist, score_curve: hist.slice(0, 30), score_curve_span_s: 900,
      alert_causes: Array.from({ length: 12 }, (_, k) => ({ cause: ["neck_lean", "shoulder_level", "head_tilt"][k % 3], hour: String((9 + k) % 24), severity: k % 4 ? "mild" : "moderate" })),
      metrics: {
        neck_lean: m(10 + i % 15, 60 + i % 30), head_tilt: m(2 + i % 6, 70 + i % 20), head_yaw: m(4 + i % 5, 75), shoulder_level: m(1 + i % 5, 72),
        shoulder_elevation: m(2 + i % 4, 70), monitor_height: m(5 + i % 9, 66), spine_lean: m(0, 0, false), screen_distance: m(50 + i % 20, 70),
      },
    });
  }
  return out;
}
window.__renders = [];
const onRender = (id, phase, actual) => window.__renders.push({ id, phase, ms: Math.round(actual), at: Math.round(performance.now()) });
function HomePreview() {
  const [sess] = useState(() => bigSessions(+(q.get("n") || 165)));
  const [profile, setProfile] = useState({ uid: "preview", name: "Sample", email: "sample@example.com", total_sessions: sess.length, plan: "elite" });
  const noop = () => {};
  const Stub = () => null;
  return (
    <Profiler id="home" onRender={onRender}>
      <SideCheckHost />
      <HomePage user={{ uid: "preview", email: "sample@example.com", emailVerified: true, providerData: [] }} profile={profile} setProfile={setProfile}
        cs={cs} lang={lang} isAr={lang === "ar"} dir={lang === "ar" ? "rtl" : "ltr"} userSessions={sess} setUserSessions={noop} sessionsLoading={false}
        allUsers={[]} setAllUsers={noop} tier="elite" setTier={noop} mode="individual" setMode={noop} setPage={noop} startCamera={noop}
        addToast={noop} toast={noop} goToBreak={noop} t={k => k} logOut={noop} setUser={noop} darkMode={q.get("theme") !== "light"} setDarkMode={noop} setLang={noop}
        Toasts={Stub} toasts={[]} dismissToast={noop} NavAvatarDropdown={Stub} UpgradePrompt={Stub} AccountSwitcher={Stub} CalibrationWizard={Stub}
        calibData={{ calibrated_at: new Date().toISOString() }} isAdmin={false} isHRAdmin={false} />
    </Profiler>
  );
}

function App() {
  const [open, setOpen] = useState(true);
  if (page === "home") return <HomePreview />;
  const back = () => setOpen(false);
  if (!open) return <div style={{ padding: 40, fontFamily: "system-ui" }}>closed (reload to reopen)</div>;
  if (page === "compare") return <SessionComparison sessions={sessions} cs={cs} lang={lang} effectiveTier="elite" onClose={back} />;
  if (page === "insights") return <AIInsights profile={{ name: "Sample" }} sessions={sessions} cs={cs} lang={lang} effectiveTier="elite" onClose={back} dark={q.get("theme") !== "light"} />;
  if (page === "predict") return <PredictiveAI profile={{ name: "Sample" }} sessions={sessions} cs={cs} lang={lang} effectiveTier="elite" onClose={back} dark={q.get("theme") !== "light"} />;
  if (page === "symptom") return <SymptomCorrelation cs={cs} lang={lang} onClose={back} />;
  if (page === "settings") return <SettingsPreview />;
  if (page === "calibguide") return (
    <div style={{ minHeight: "100vh", background: "#020617", display: "flex", gap: 24, flexWrap: "wrap", alignItems: "center", justifyContent: "center", padding: 24 }}>
      {["1-phone", "2-card", "3-natural-posture", "4-upright-posture", "5-eye-level", "6-arm-length", "7-seated-posture", "8-camera-frame", "9-shoulder-squeeze"].map(n => (
        <img key={n} src={`/illustrations/${n}.webp`} alt={n} style={{ height: 180, borderRadius: 12 }} />
      ))}
    </div>
  );

  if (page === "coach") return <AICoach profile={{ name: "Sample" }} sessions={sessions} cs={cs} lang={lang} effectiveTier="professional" onClose={back} />;
  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} style={{ minHeight: "100vh", background: cs.bg, padding: 20, fontFamily: "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        <PanelSessions userSessions={sessions} sessionsLoading={false} profile={{ name: "Sample" }} cs={cs} isAr={lang === "ar"}
          setPage={() => {}} startCamera={() => {}} onDownloadPDF={async () => {}} onDownloadClinicalPDF={async () => {}}
          onComparisonPDF={async () => {}} onLongitudinalPDF={async () => {}} onPostureDNA={async () => {}} onShareReport={async () => {}}
          onDeleteSession={async () => {}} onTrend={() => {}} tier="elite" addToast={() => {}} />
      </div>
    </div>
  );
}

// Settings with a working theme and language switch, so both can be checked.
function SettingsPreview() {
  const [dark, setDark] = useState(q.get("theme") !== "light");
  const [lg, setLg] = useState(lang);
  const [profile, setProfile] = useState({ name: "Sample", email: "sample@example.com", newsletter: false });
  const c = dark ? DARK : LIGHT;
  return (
    <div dir={lg === "ar" ? "rtl" : "ltr"} style={{ minHeight: "100vh", background: c.bg, padding: 20 }}>
      <PanelSettings user={{ uid: "preview", email: "sample@example.com", providerData: [] }} profile={profile}
        setProfile={setProfile} cs={c} isAr={lg === "ar"} addToast={() => {}} onSignOut={() => {}} tier="professional"
        onBilling={() => {}} lang={lg} setLang={setLg} darkMode={dark} setDarkMode={setDark} onRevokeCameraConsent={() => {}} />
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
