/**
 * DemoModeUI.jsx — Standalone demo experience for Posmoz
 *
 * Entry point: page === "demo" in App.jsx, reached only via an explicit
 * "Try without signing up" link on the landing page. Never auto-triggered,
 * never mixed into the real signed-in product flow.
 *
 * Flow:
 *   1. Welcome screen — collect a first name only (or pick the permanent
 *      showcase account), no email/password.
 *   2. Hands off to the SAME live tracking page the real product uses
 *      (App.jsx page==="live") — this reuses the already-tested MediaPipe
 *      analysis engine instead of forking it. App.jsx detects `window.__demoMode`
 *      and routes session saves to localStorage via DemoMode.js instead of
 *      Firestore.
 *   3. Dashboard — shows demo session history from localStorage, with a
 *      persistent banner explaining this is a demo and inviting signup.
 */
import { BackButton } from "./ui/BackButton.jsx";
import { openSideCheck } from "./SideCheckHost.jsx";
import { useState, useEffect } from "react";
import { Icon } from "./LiveUI.jsx";
import {
  getDemoProfile, startDemoProfile, startShowcaseProfile, endDemoSession,
  getDemoSessions, deleteDemoSession, DEMO_SHOWCASE_NAME,
} from "./DemoMode.js";

const DEMO_TOKENS = {
  bg: "#030b14", card: "#05101f", border: "rgba(148,163,184,.12)",
  text: "#f0f4f8", muted: "#64748b", blue: "#1a56db", green: "#10b981",
  amber: "#f59e0b", red: "#ef4444",
};

// Same cut-offs as gradeLabel, so a "Good" session is never drawn in amber.
function gradeColor(s) { return s >= 70 ? DEMO_TOKENS.green : s >= 55 ? DEMO_TOKENS.amber : DEMO_TOKENS.red; }
function gradeLabel(s, ar) {
  return s >= 85 ? (ar ? "ممتاز" : "Excellent")
       : s >= 70 ? (ar ? "جيد" : "Good")
       : s >= 55 ? (ar ? "مقبول" : "Fair")
       : s >= 40 ? (ar ? "ضعيف" : "Poor")
       : (ar ? "منخفض" : "Low");
}

// ── Persistent demo banner — shown on every demo screen ────────────
function DemoBanner({ isAr, onExit }) {
  return (
    <div style={{
      background: "linear-gradient(135deg,rgba(26,86,219,.16),rgba(8,145,178,.10))",
      border: "1px solid rgba(26,86,219,.3)", borderRadius: 12,
      padding: "10px 16px", display: "flex", alignItems: "center",
      justifyContent: "space-between", gap: 12, marginBottom: 18, flexWrap: "wrap",
    }}>
      <div style={{ fontSize: 12.5, color: DEMO_TOKENS.text, fontWeight: 600 }}>
        {isAr ? "وضع العرض التجريبي: البيانات محفوظة على هذا الجهاز فقط، ومش مربوطة بأي حساب"
                  : "Demo mode: data is saved on this device only, not linked to any account"}
      </div>
      <button onClick={onExit} style={{
        background: "rgba(255,255,255,.06)", border: `1px solid ${DEMO_TOKENS.border}`,
        borderRadius: 8, padding: "6px 14px", color: DEMO_TOKENS.text, fontSize: 12,
        fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
      }}>
        {isAr ? "إنهاء العرض" : "Exit Demo"}
      </button>
    </div>
  );
}

// ── Welcome / gate screen ───────────────────────────────────────────
export function DemoWelcome({ isAr, onStart, onBack }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  function go(useShowcase) {
    setBusy(true);
    const profile = useShowcase ? startShowcaseProfile() : startDemoProfile(name);
    onStart(profile, useShowcase);
  }

  return (
    <div style={{
      minHeight: "100dvh", background: DEMO_TOKENS.bg, color: DEMO_TOKENS.text,
      display: "flex", alignItems: "center", justifyContent: "center",
      padding: "24px", fontFamily: "'DM Sans',system-ui,sans-serif",
      direction: isAr ? "rtl" : "ltr",
    }}>
      <div style={{ maxWidth: 440, width: "100%" }}>
        {onBack && (
          <BackButton onClick={onBack} isAr={isAr} dark style={{ marginBottom: 24 }} />
        )}

        <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: isAr ? 0 : "0.14em",
          textTransform: isAr ? "none" : "uppercase", color: DEMO_TOKENS.blue, marginBottom: 10 }}>
          {isAr ? "عرض تجريبي · بدون تسجيل" : "DEMO · NO SIGNUP REQUIRED"}
        </div>
        <h1 style={{ fontSize: 28, fontWeight: 800, margin: "0 0 10px", letterSpacing: isAr ? 0 : "-0.02em" }}>
          {isAr ? "جرّب Posmoz الآن" : "Try Posmoz right now"}
        </h1>
        <p style={{ fontSize: 14, color: DEMO_TOKENS.muted, lineHeight: 1.7, margin: "0 0 28px" }}>
          {isAr
            ? "تتبّع وضعيتك الحية بالكاميرا فوراً. بياناتك تُحفظ على جهازك فقط، من غير إيميل ولا حساب."
            : "Live posture tracking from your camera, instantly. Your data stays on this device only, with no email and no account."}
        </p>

        <div style={{ background: DEMO_TOKENS.card, border: `1px solid ${DEMO_TOKENS.border}`,
          borderRadius: 16, padding: 24, marginBottom: 16 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: DEMO_TOKENS.muted,
            display: "block", marginBottom: 8 }}>
            {isAr ? "اسمك (اختياري)" : "Your name (optional)"}
          </label>
          <input
            value={name} onChange={e => setName(e.target.value)}
            placeholder={isAr ? "مثال: محمد" : "e.g. Sam"}
            onKeyDown={e => e.key === "Enter" && !busy && go(false)}
            style={{
              width: "100%", padding: "12px 14px", background: "rgba(255,255,255,.04)",
              border: `1px solid ${DEMO_TOKENS.border}`, borderRadius: 10, color: DEMO_TOKENS.text,
              fontSize: 14, outline: "none", boxSizing: "border-box", marginBottom: 14,
            }}
          />
          <button onClick={() => go(false)} disabled={busy} style={{
            width: "100%", padding: "13px 0", borderRadius: 10, border: "none",
            background: "linear-gradient(135deg,#1a56db,#0891b2)", color: "#fff",
            fontSize: 14, fontWeight: 700, cursor: busy ? "wait" : "pointer",
          }}>
            {isAr ? "ابدأ جلسة تجريبية مباشرة ←" : "Start Live Demo Session →"}
          </button>
        </div>

        <button onClick={() => go(true)} disabled={busy} style={{
          width: "100%", background: "rgba(255,255,255,.03)", border: `1px solid ${DEMO_TOKENS.border}`,
          borderRadius: 14, padding: "14px 16px", color: DEMO_TOKENS.text, cursor: busy ? "wait" : "pointer",
          display: "flex", alignItems: "center", gap: 12, textAlign: isAr ? "right" : "left",
        }}>
          <span style={{ display: "flex" }}><Icon name="barChart" size={22} color={DEMO_TOKENS.muted}/></span>
          <span style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{isAr ? "بيانات تجريبية" : DEMO_SHOWCASE_NAME}</div>
            <div style={{ fontSize: 11.5, color: DEMO_TOKENS.muted, marginTop: 2 }}>
              {isAr ? "شاهد البيانات والتقارير فوراً بدون كاميرا" : "See sample data & reports instantly, no camera needed"}
            </div>
          </span>
          <span style={{ color: DEMO_TOKENS.muted }}>{isAr ? "←" : "→"}</span>
        </button>
      </div>
    </div>
  );
}

// ── Dashboard ─────────────────────────────────────────────────────
export function DemoDashboard({ isAr, onStartSession, onExit, onUpgrade }) {
  const [profile, setProfile] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [armedDelete, setArmedDelete] = useState(null);

  useEffect(() => {
    setProfile(getDemoProfile());
    setSessions(getDemoSessions());
  }, []);

  function refresh() { setSessions(getDemoSessions()); }

  // Two taps to delete: the first arms the button for 4 s, the second deletes.
  function handleDelete(id) {
    if (armedDelete !== id) {
      setArmedDelete(id);
      setTimeout(() => setArmedDelete(a => (a === id ? null : a)), 4000);
      return;
    }
    setArmedDelete(null);
    deleteDemoSession(id);
    refresh();
  }

  const avg = sessions.length
    ? Math.round(sessions.reduce((a, s) => a + (s.avg_score || 0), 0) / sessions.length)
    : 0;
  const best = sessions.length ? Math.max(...sessions.map(s => s.avg_score || 0)) : 0;

  return (
    <div style={{
      minHeight: "100dvh", background: DEMO_TOKENS.bg, color: DEMO_TOKENS.text,
      padding: "32px 5vw 60px", fontFamily: "'DM Sans',system-ui,sans-serif",
      direction: isAr ? "rtl" : "ltr",
    }}>
      <div style={{ maxWidth: 880, margin: "0 auto" }}>
        <DemoBanner isAr={isAr} onExit={onExit} />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between",
          marginBottom: 24, flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, color: DEMO_TOKENS.muted, fontWeight: 600 }}>
              {profile?.isShowcase
                ? (isAr ? "حساب العرض بالبيانات التجريبية" : "Sample data account")
                : isAr ? <>أهلاً يا <bdi>{profile?.name && profile.name !== "Guest" ? profile.name : "ضيف"}</bdi></> : `Hey, ${profile?.name || "Guest"}`}
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 800, margin: "4px 0 0" }}>
              {isAr ? "لوحة العرض التجريبي" : "Demo Dashboard"}
            </h1>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button onClick={onStartSession} style={{
            background: "linear-gradient(135deg,#1a56db,#0891b2)", border: "none",
            borderRadius: 10, padding: "11px 20px", color: "#fff", fontSize: 13,
            fontWeight: 700, cursor: "pointer",
          }}>
            {isAr ? "ابدأ جلسة جديدة" : "Start New Session"}
          </button>
          <button type="button" onClick={openSideCheck} style={{
            border: `1px solid ${DEMO_TOKENS.border}`, borderRadius: 10, padding: "10px 16px",
            color: DEMO_TOKENS.text, fontSize: 13, fontWeight: 600, background: "none", cursor: "pointer",
          }}>
            {isAr ? "قياس الرقبة من صورة جانبية" : "Neck angle from a side photo"}
          </button>
          </div>
        </div>

        {profile?.isShowcase && (
          <div style={{ background: "rgba(245,158,11,.08)", border: "1px solid rgba(245,158,11,.25)",
            borderRadius: 12, padding: "10px 14px", marginBottom: 16, fontSize: 12.5,
            color: DEMO_TOKENS.text, lineHeight: 1.6 }}>
            {isAr
              ? "دي بيانات تجريبية متولدة عشان تشوف شكل الشاشات، ومش متقاسة من أي شخص."
              : "This is generated sample data to show the screens. It was not measured from anyone."}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, marginBottom: 24 }}>
          {[
            { label: isAr ? "الجلسات" : "Sessions", val: sessions.length, color: "#a855f7" },
            { label: isAr ? "المتوسط" : "Avg Score", val: avg || "—", color: "#3b82f6" },
            { label: isAr ? "الأفضل" : "Best", val: best || "—", color: "#10b981" },
          ].map(m => (
            <div key={m.label} style={{ background: DEMO_TOKENS.card, border: `1px solid ${DEMO_TOKENS.border}`,
              borderRadius: 12, padding: "14px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 22, fontWeight: 800, color: m.color }}>{m.val}</div>
              <div style={{ fontSize: 10.5, color: DEMO_TOKENS.muted, marginTop: 3 }}>{m.label}</div>
            </div>
          ))}
        </div>

        {sessions.length >= 2 && (() => {
          const recent = sessions.slice(0, 14).reverse();
          return (
            <div style={{ background: DEMO_TOKENS.card, border: `1px solid ${DEMO_TOKENS.border}`,
              borderRadius: 16, padding: "16px 18px", marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: DEMO_TOKENS.muted, marginBottom: 12 }}>
                {isAr ? "السكور في آخر الجلسات" : "Score across recent sessions"}
              </div>
              {/* 96, not 90: an ad blocker on the owner's Chrome turned this box,
                  exactly 90 px tall like a 728×90 banner, into a block, which
                  stacked the bars down over the session list. */}
              <div role="img" aria-label={isAr ? "رسم بياني للسكور" : "Score chart"}
                style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 96, direction: "ltr" }}>
                {recent.map((s, i) => {
                  const sc = s.avg_score || 0;
                  return (
                    <div key={s.id || i} title={String(sc)} style={{ flex: 1, display: "flex",
                      flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
                      <div style={{ fontSize: 9.5, color: DEMO_TOKENS.muted, marginBottom: 3 }}>{sc || ""}</div>
                      <div style={{ width: "100%", maxWidth: 26, height: `${Math.max(4, sc) * 0.7}%`,
                        background: gradeColor(sc), opacity: 0.85, borderRadius: "4px 4px 0 0" }} />
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10,
                color: DEMO_TOKENS.muted, marginTop: 6 }}>
                <span>{isAr ? "الأقدم" : "Oldest"}</span>
                <span>{isAr ? "الأحدث" : "Newest"}</span>
              </div>
            </div>
          );
        })()}

        {sessions.length === 0 ? (
          <div style={{ background: DEMO_TOKENS.card, border: `1px solid ${DEMO_TOKENS.border}`, borderRadius: 16,
            padding: "48px 24px", textAlign: "center" }}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>📋</div>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
              {isAr ? "لا توجد جلسات بعد" : "No sessions yet"}
            </div>
            <div style={{ fontSize: 12.5, color: DEMO_TOKENS.muted, marginBottom: 20 }}>
              {isAr ? "ابدأ جلستك الأولى لترى نتائج حقيقية من الكاميرا" : "Start your first session to see real camera-based results"}
            </div>
            <button onClick={onStartSession} style={{
              background: "linear-gradient(135deg,#1a56db,#0891b2)", border: "none",
              borderRadius: 10, padding: "11px 22px", color: "#fff", fontSize: 13,
              fontWeight: 700, cursor: "pointer",
            }}>
              {isAr ? "ابدأ الآن" : "Start Now"}
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sessions.map((s, i) => {
              const d = new Date(s.created_at || Date.now());
              const sc = s.avg_score || 0;
              const col = gradeColor(sc);
              const dur = s.duration_s || s.duration_sec || 0;
              const durStr = dur >= 60
                ? (isAr ? `${Math.floor(dur / 60)} د ${dur % 60} ث` : `${Math.floor(dur / 60)}m ${dur % 60}s`)
                : dur > 0 ? (isAr ? `${dur} ث` : `${dur}s`) : "";
              return (
                <div key={s.id || i} style={{
                  background: DEMO_TOKENS.card, border: `1px solid ${DEMO_TOKENS.border}`, borderRadius: 12,
                  padding: "13px 16px", display: "flex", gap: 12, alignItems: "center",
                }}>
                  <div style={{ width: 42, height: 42, borderRadius: 8, flexShrink: 0,
                    background: `${col}18`, display: "flex", alignItems: "center",
                    justifyContent: "center", fontSize: 15, fontWeight: 800, color: col }}>
                    {sc || "—"}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      {isAr ? <>جلسة <bdi>#{sessions.length - i}</bdi></> : `Session #${sessions.length - i}`}
                      {s.isShowcaseSample && (
                        <span style={{ fontSize: 9, color: DEMO_TOKENS.muted, background: "rgba(255,255,255,.06)",
                          padding: "1px 7px", borderRadius: 99 }}>
                          {isAr ? "نموذج" : "sample"}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: DEMO_TOKENS.muted, marginTop: 2 }}>
                      {d.toLocaleDateString(isAr ? "ar-EG" : "en-US", { month: "short", day: "numeric" })}
                      {durStr && ` · ${durStr}`}
                      {s.good_pct > 0 && ` · ${s.good_pct}% ${isAr ? "جيدة" : "good"}`}
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: 99,
                    background: `${col}18`, color: col }}>
                    {gradeLabel(sc, isAr)}
                  </span>
                  <button onClick={() => handleDelete(s.id)}
                    aria-label={isAr ? "حذف الجلسة" : "Delete session"} style={{
                    background: armedDelete === s.id ? "rgba(239,68,68,.25)" : "rgba(239,68,68,.1)",
                    border: "1px solid rgba(239,68,68,.3)", borderRadius: 7, padding: "5px 10px",
                    color: "#f87171", fontSize: 11.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
                  }}>
                    {armedDelete === s.id ? (isAr ? "دوس تاني للحذف" : "Tap again to delete") : (isAr ? "حذف" : "Delete")}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: 32, background: "linear-gradient(135deg,rgba(26,86,219,.1),rgba(8,145,178,.06))",
          border: "1px solid rgba(26,86,219,.2)", borderRadius: 16, padding: "24px 28px",
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
              {isAr ? "عجبك العرض؟" : "Liked what you saw?"}
            </div>
            <div style={{ fontSize: 12.5, color: DEMO_TOKENS.muted }}>
              {isAr ? "اعمل حساب مجاني وسجل جلساتك يفضل محفوظ في حسابك" : "Create a free account and keep your session history in your account"}
            </div>
          </div>
          <button onClick={onUpgrade} style={{
            background: "linear-gradient(135deg,#1a56db,#0891b2)", border: "none",
            borderRadius: 10, padding: "12px 22px", color: "#fff", fontSize: 13,
            fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap",
          }}>
            {isAr ? "ابدأ بـ 5 جلسات مجانية" : "Start with 5 free sessions"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function clearDemoOnExit(setPage) {
  endDemoSession();
  if (typeof window !== "undefined") window.__demoMode = false;
  setPage("landing");
}
