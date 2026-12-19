/**
 * Posmoz — Basic Plan Features (price in lib/plans.js)
 * Complements the AI-backed daily check-in (AICoach.jsx), weekly
 * challenge (Gamification.jsx), and pain-prediction card (HomePage.jsx)
 * with three extras that don't overlap with those:
 *
 * 1. StreakFreezeButton — one-per-month streak protection
 * 2. HabitScoreCard     — days with a session in the last 14 (lib/habitScore.js)
 * 3. WhatsAppReminder   — session reminder via WhatsApp
 */
import React, { useState, useMemo } from "react";
import { computeHabit } from "./lib/habitScore.js";
import { updateUserProfile, getAuthToken } from "./firebase.js";
import { tierAtLeast } from "./lib/tierQuality.js";

// ── Helpers ─────────────────────────────────────────────────────

function card(cs, extra = {}) {
  return {
    background: cs.card,
    border: `1px solid ${cs.border}`,
    borderRadius: 14,
    padding: "18px 20px",
    ...extra,
  };
}

// ── 1. STREAK FREEZE ─────────────────────────────────────────────
export function StreakFreezeButton({ profile, cs, isAr, addToast }) {
  const [used, setUsed]   = useState(false);
  const [loading, setLoading] = useState(false);

  const thisMonth = new Date().toISOString().slice(0, 7); // "2026-08"
  const alreadyUsed = profile?.streak_freeze_month === thisMonth;
  const streak = profile?.streak_days || 0;

  async function applyFreeze() {
    if (alreadyUsed || used || streak < 3) return;
    setLoading(true);
    try {
      await updateUserProfile(profile.uid, {
        streak_freeze_month: thisMonth,
        streak_freeze_used_at: new Date().toISOString(),
        // Keep the streak intact — just flag that today is protected
        streak_frozen_today: true,
      });
      setUsed(true);
      addToast?.(
        isAr ? `🛡️ تم تفعيل الـ Streak Freeze — الـ ${streak}-day streak بتاعتك محمية!`
             : `🛡️ Streak Freeze activated — your ${streak}-day streak is protected!`,
        "success"
      );
    } catch {
      addToast?.(isAr ? "حدث خطأ" : "Error applying freeze", "error");
    }
    setLoading(false);
  }

  if (streak < 3) return null; // No freeze for users with < 3 day streak

  const canUse = !alreadyUsed && !used;

  return (
    <div style={{ ...card(cs),
      background: canUse ? "rgba(99,102,241,.05)" : "rgba(100,116,139,.04)",
      borderColor: canUse ? "rgba(99,102,241,.25)" : cs.border }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ fontSize: 24 }}>🛡️</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: cs.text, marginBottom: 2 }}>
            {isAr ? "Streak Freeze" : "Streak Freeze"}
          </div>
          <div style={{ fontSize: 11, color: cs.muted, lineHeight: 1.5 }}>
            {alreadyUsed || used
              ? (isAr ? "✅ تم استخدام الـ Freeze هذا الشهر — سلسلتك آمنة" : "✅ Freeze used this month — your streak is safe")
              : (isAr
                  ? `بتحمي الـ ${streak}-day streak بتاعتك لو اتغيبت يوم. مرة واحدة في الشهر.`
                  : `Protects your ${streak}-day streak if you miss a day. Once per month.`)}
          </div>
        </div>
        {canUse && (
          <button onClick={applyFreeze} disabled={loading}
            style={{ padding: "8px 14px", background: "rgba(99,102,241,.15)",
              border: "1px solid rgba(99,102,241,.35)", borderRadius: 9,
              color: "#a5b4fc", fontSize: 12, fontWeight: 700,
              cursor: loading ? "not-allowed" : "pointer", flexShrink: 0, whiteSpace: "nowrap" }}>
            {loading ? "..." : (isAr ? "🛡️ حمّي السلسلة" : "🛡️ Activate")}
          </button>
        )}
      </div>
    </div>
  );
}

// ── 2. HABIT SCORE CARD ──────────────────────────────────────────
// Regularity, not posture quality: days in the last 14 with a real session.
// The arithmetic is in lib/habitScore.js (calendar days, sessions of a minute
// or longer, no hidden bonus), so the number and the strip always agree.
export function HabitScoreCard({ userSessions, cs, isAr }) {
  const h = useMemo(() => computeHabit(userSessions), [userSessions]);
  const { score, activeDays, days, level } = h;
  const R = 25, C = 2 * Math.PI * R;
  const fmt = (d) => d.toLocaleDateString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { weekday: "short", day: "numeric", month: "short" });

  return (
    <div style={{ ...card(cs), height: "100%", boxSizing: "border-box" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 14 }}>
        <div style={{ position: "relative", width: 64, height: 64, flexShrink: 0 }}>
          <svg width="64" height="64" style={{ transform: "rotate(-90deg)" }} aria-hidden="true">
            <circle cx="32" cy="32" r={R} fill="none" stroke={cs.border} strokeWidth="6" />
            {score > 0 && (
              <circle cx="32" cy="32" r={R} fill="none" stroke={level.color} strokeWidth="6"
                strokeDasharray={`${(score / 100) * C} ${C}`} strokeLinecap="round" />
            )}
          </svg>
          <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <bdi style={{ fontSize: 16, fontWeight: 800, color: cs.text, lineHeight: 1 }}>{score}</bdi>
          </div>
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: cs.text, marginBottom: 3 }}>
            {isAr ? "درجة الانتظام" : "Habit score"}
          </div>
          <div style={{ fontSize: 13, color: level.color === "#94a3b8" ? cs.muted : level.color, fontWeight: 700, marginBottom: 2 }}>
            {isAr ? level.ar : level.en}
          </div>
          <div style={{ fontSize: 12.5, color: cs.muted, lineHeight: 1.5 }}>
            {isAr
              ? <>جلسات في <bdi>{activeDays}</bdi> من آخر <bdi>14</bdi> يومًا</>
              : <>Sessions on <bdi>{activeDays}</bdi> of the last 14 days</>}
          </div>
        </div>
      </div>

      <div role="img" aria-label={isAr ? `أيام بها جلسة: ${activeDays} من 14` : `Days with a session: ${activeDays} of 14`}
        style={{ display: "flex", gap: 4 }}>
        {days.map((d, i) => {
          const isToday = i === days.length - 1;
          return (
            <div key={i}
              title={`${fmt(d.date)}: ${d.has ? (isAr ? `${d.count} جلسة` : `${d.count} session${d.count > 1 ? "s" : ""}`) : (isAr ? "لا جلسة" : "no session")}`}
              style={{ flex: 1, height: 22, borderRadius: 4,
                background: d.has ? "#1a56db" : "transparent",
                border: `1.5px solid ${d.has ? "#1a56db" : isToday ? cs.muted : cs.border}`,
                boxSizing: "border-box" }} />
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 11.5, color: cs.muted }}>
        <span>{isAr ? "قبل 14 يومًا" : "14 days ago"}</span>
        <span>{isAr ? "اليوم" : "Today"}</span>
      </div>
      <div style={{ fontSize: 11.5, color: cs.muted, marginTop: 8, lineHeight: 1.5 }}>
        {isAr
          ? "يُحسب اليوم عند وجود جلسة مدتها دقيقة أو أكثر. الانتظام هنا، ودرجة الوضعية في «تقدّمك»."
          : "A day counts when it has a session of a minute or longer. This is regularity; your posture score is in Your progress."}
      </div>
    </div>
  );
}

// ── 3. WHATSAPP REMINDER ─────────────────────────────────────────
export function WhatsAppReminder({ profile, cs, isAr, addToast }) {
  const [phone, setPhone]   = useState(profile?.whatsapp_phone || "");
  const [time, setTime]     = useState(profile?.reminder_time  || "09:00");
  const [enabled, setEnabled] = useState(!!profile?.whatsapp_reminder_enabled);
  const [saving, setSaving] = useState(false);
  const [testSending, setTestSending] = useState(false);

  async function save() {
    if (!phone.trim()) {
      addToast?.(isAr ? "أدخل رقم WhatsApp" : "Enter WhatsApp number", "warn");
      return;
    }
    setSaving(true);
    try {
      await updateUserProfile(profile.uid, {
        whatsapp_phone: phone.trim(),
        reminder_time:  time,
        whatsapp_reminder_enabled: enabled,
      });
      addToast?.(isAr ? "✅ تم حفظ إعدادات WhatsApp" : "✅ WhatsApp reminder saved", "success");
    } catch {
      addToast?.(isAr ? "خطأ في الحفظ" : "Save failed", "error");
    }
    setSaving(false);
  }

  async function sendTest() {
    if (!phone.trim()) {
      addToast?.(isAr ? "أدخل رقم WhatsApp الأول" : "Enter your WhatsApp number first", "warn");
      return;
    }
    // WhatsApp delivery (Twilio) isn't configured on this deployment yet —
    // the backend always 503s here, and the old error message
    // ("Check the number and internet connection") sent the user chasing
    // their own phone/wifi for something that was never going to work,
    // which looks broken rather than upcoming. Say plainly that delivery
    // itself is coming soon instead of attempting a call we know will
    // fail. The number/time are still saved via the Save button above, so
    // nothing the user enters here is lost — it'll just start sending
    // once WhatsApp delivery is live.
    addToast?.(isAr
      ? "📱 إرسال رسائل WhatsApp قريباً — بنركّز الأول على جانب العلاج الطبيعي. وقتك محفوظ وهيبدأ يوصلك أول ما نفعّلها."
      : "📱 WhatsApp delivery is coming soon — we're focusing first on the physiotherapy side. Your time is saved and reminders will start once it's live.",
      "info");
    return;
    // eslint-disable-next-line no-unreachable
    setTestSending(true);
    try {
      const token = await getAuthToken().catch(() => null);
      const res = await fetch("/api/habits/whatsapp-test", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          phone: phone.trim(),
          name: profile?.name || "User",
          lang: isAr ? "ar" : "en",
        }),
      });
      if (res.ok) {
        addToast?.(isAr ? "📱 تم إرسال رسالة تجريبية على WhatsApp!" : "📱 Test message sent to WhatsApp!", "success");
      } else {
        addToast?.(isAr ? "تأكد من الرقم والاتصال بالإنترنت" : "Check the number and internet connection", "error");
      }
    } catch {
      addToast?.(isAr ? "خطأ في الإرسال" : "Send failed", "error");
    }
    setTestSending(false);
  }

  const inp = {
    width: "100%", boxSizing: "border-box",
    background: "rgba(255,255,255,.04)",
    border: `1px solid ${cs.border}`,
    borderRadius: 9, padding: "10px 13px",
    fontSize: 13, color: cs.text, outline: "none",
  };

  return (
    <div style={card(cs)}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
        <span style={{ fontSize: 22 }}>📱</span>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: cs.text, display:"flex", alignItems:"center", gap:7 }}>
            {isAr ? "تذكير WhatsApp" : "WhatsApp Reminder"}
            <span style={{fontSize:9,fontWeight:800,padding:"2px 7px",borderRadius:99,
              background:"rgba(217,119,6,.15)",border:"1px solid rgba(217,119,6,.35)",
              color:"#d97706",letterSpacing:".03em"}}>
              {isAr?"قريباً":"COMING SOON"}
            </span>
          </div>
          <div style={{ fontSize: 11, color: cs.muted }}>
            {isAr
              ? "بنركّز الأول على جانب العلاج الطبيعي — إرسال الرسائل الفعلي هيتفعّل بعده"
              : "Focusing first on the physiotherapy side — actual message delivery goes live after that"}
          </div>
        </div>
        {/* Enabled toggle */}
        <button onClick={() => setEnabled(v => !v)}
          style={{ marginInlineStart: "auto", width: 38, height: 22, borderRadius: 99, border: "none",
            background: enabled ? "#10b981" : "rgba(255,255,255,.1)", cursor: "pointer",
            position: "relative", transition: "background .2s", flexShrink: 0 }}>
          <div style={{ position: "absolute", top: 3, insetInlineStart: enabled ? 18 : 3, width: 16, height: 16,
            borderRadius: "50%", background: "#fff", transition: "inset-inline-start .2s" }} />
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, marginBottom: 10 }}>
        <input
          value={phone} onChange={e => setPhone(e.target.value)}
          placeholder={isAr ? "رقم WhatsApp (مثال: +201012345678)" : "WhatsApp number (e.g. +201012345678)"}
          style={{ ...inp }} dir="ltr"
        />
        <input type="time" value={time} onChange={e => setTime(e.target.value)}
          style={{ ...inp, width: "auto", minWidth: 90 }} />
      </div>

      <div style={{ fontSize: 10.5, color: cs.muted, marginBottom: 12, lineHeight: 1.5 }}>
        {isAr
          ? "📌 هتوصلك رسالة WhatsApp من Posmoz كل يوم في الوقت ده تذكّرك تبدأ جلستك."
          : "📌 You'll get a WhatsApp message from Posmoz every day at this time to start your session."}
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={save} disabled={saving}
          style={{ flex: 1, padding: "10px", background: "linear-gradient(135deg,#25d366,#128c7e)",
            border: "none", borderRadius: 9, color: "#fff", fontSize: 13, fontWeight: 700,
            cursor: saving ? "not-allowed" : "pointer", opacity: saving ? .7 : 1 }}>
          {saving ? "..." : (isAr ? "💾 حفظ الإعدادات" : "💾 Save")}
        </button>
        <button onClick={sendTest} disabled={testSending}
          style={{ padding: "10px 14px", background: "rgba(37,211,102,.1)",
            border: "1px solid rgba(37,211,102,.3)", borderRadius: 9,
            color: "#25d366", fontSize: 12, fontWeight: 600,
            cursor: testSending ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}>
          {testSending ? "..." : (isAr ? "📤 جرّب" : "📤 Test")}
        </button>
      </div>
    </div>
  );
}

// ── Compound: BasicDashboard — the 3 extras that complement the
// AI-backed daily check-in / weekly challenge / pain-prediction card
// already on the dashboard elsewhere (HomePage.jsx PainRiskCard,
// Gamification.jsx WeeklyChallengeCard, AICoach.jsx DailyCheckinPanel).
// DailyCheckIn / WeeklyChallenge / PainPredictionCard used to live here
// too but were dropped — duplicates of those, and this file's versions
// were client-only with a hardcoded if/else "AI tip" (not real AI, just
// templated text), vs the backend-verified LLM + Firestore/Redis
// versions kept elsewhere.
export function BasicDashboard({ profile, userSessions, cs, isAr, addToast, tier }) {
  // Was tierAtLeast(profile?.tier, ...) — self-gating directly off the raw
  // Firestore field bypasses trial-awareness by construction, regardless
  // of what the caller already correctly gated on. This component wasn't
  // even given a tier/effectiveTier prop before, so a trial Basic+ user's
  // caller-side gate (now fixed to use the effective tier) could pass,
  // yet this component would still independently decide "standard" and
  // return null. Falls back to profile?.tier only if no prop is passed,
  // so any other caller that hasn't been updated still behaves as before.
  const isAnyPaid = tierAtLeast(tier ?? profile?.tier ?? "standard", "basic");

  if (!isAnyPaid) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <HabitScoreCard userSessions={userSessions} cs={cs} isAr={isAr} />
      {/* StreakFreezeButton moved to the Progress & Achievements panel,
          next to the streak display it protects — see Gamification.jsx.
          WhatsAppReminder moved to Settings — delivery is Coming Soon, so
          neither needs a prime spot on the main dashboard anymore. */}
    </div>
  );
}
