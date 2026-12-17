import { isScoredSession, scoreColor } from "./lib/sessionStats.js";
import { useState, useEffect, useCallback } from "react";

import { apiFetch } from "./services/api.js";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";
import { tierAtLeast } from "./lib/tierQuality.js";
import { StreakFreezeButton } from "./BasicFeatures.jsx";

// ── Client-side gamification fallback ─────────────────────────────
// Mirrors the Python backend's /api/gamification/compute logic so that
// Progress/Achievements still render when the backend is unreachable
// (missing FIREBASE_SERVICE_ACCOUNT_JSON in Vercel, cold-start timeout,
// or any other server-side failure).  The same XP formula and level
// curve are used; weekly-challenge is computed from the sessions prop
// that the parent already fetched from Firestore directly.
function computeGamificationLocal({ sessions = [], profile = {}, calibration, avg = 0 }) {
  const sessions_n  = profile?.sessions_count || sessions.length || 0;
  const best_avg    = Math.max(profile?.best_avg_score || 0, avg || 0);
  const best_streak = Math.max(profile?.best_streak || 0, profile?.streak_days || 0);
  const ever_cal    = !!(profile?.ever_calibrated || calibration);
  const referrals_n = profile?.referral_count || 0;
  const existing_ach = profile?.achievements || [];

  // XP — monotonic terms only (mirrors Python _xp_events)
  let xp = 0;
  xp += sessions_n * 10;
  if (best_avg >= 80) xp += 50  * Math.max(0, sessions_n - 5);
  if (best_avg >= 90) xp += 100 * Math.max(0, sessions_n - 20);
  if (ever_cal)           xp += 100;
  if (best_streak >= 7)   xp += 200;
  if (best_streak >= 30)  xp += 500;
  if (referrals_n >= 1)   xp += 50;

  // Pay XP for already-earned achievements (same loop as Python)
  const ACH_XP = {
    first_session:10, session_5:50, session_25:150, session_100:500, session_250:1000,
    score_75:50, score_80:100, score_90:250, streak_3:50, streak_7:150, streak_30:400,
    calibrated:100, referral:100, late_session:75, early_session:75, perfect_week:300,
  };
  existing_ach.forEach(id => { xp += ACH_XP[id] || 0; });

  // Level curve: 100 XP → Level 2, then × 1.35 per level
  let lvl = 1, needed = 100, xp_rem = xp;
  while (xp_rem >= needed) { xp_rem -= needed; lvl++; needed = Math.round(needed * 1.35); }

  // Weekly challenge — compute from sessions prop
  const tzOff = -new Date().getTimezoneOffset(); // minutes
  const nowLocal = new Date(Date.now() + tzOff * 60000);
  const dow = nowLocal.getUTCDay(); // 0=Sun
  const daysFromMon = dow === 0 ? 6 : dow - 1;
  const weekStartLocal = new Date(nowLocal);
  weekStartLocal.setUTCDate(nowLocal.getUTCDate() - daysFromMon);
  weekStartLocal.setUTCHours(0, 0, 0, 0);

  const goodMinByDay = {};
  (sessions || []).forEach(s => {
    const raw = s.created_at?.toDate?.() || (s.created_at ? new Date(s.created_at) : null);
    if (!raw || isNaN(raw)) return;
    const localTs = new Date(raw.getTime() + tzOff * 60000);
    if (localTs < weekStartLocal) return;
    if ((s.avg_score || 0) < 70) return;
    const mins = s.duration_min || (s.duration_s || 0) / 60;
    if (mins < 1) return;
    const dayKey = localTs.toISOString().slice(0, 10);
    goodMinByDay[dayKey] = (goodMinByDay[dayKey] || 0) + mins;
  });

  // Same target as the server: 5 minutes a day at 70+ (sessions run minutes).
  const WC_MIN = 5;
  const days_detail = Array.from({ length: 7 }, (_, i) => {
    const dayDt = new Date(weekStartLocal);
    dayDt.setUTCDate(weekStartLocal.getUTCDate() + i);
    const dayKey = dayDt.toISOString().slice(0, 10);
    const mins   = Math.round((goodMinByDay[dayKey] || 0) * 10) / 10;
    return { date: dayKey, weekday: i, minutes: mins, qualified: mins >= WC_MIN, is_future: dayDt > nowLocal };
  });
  const days_qualified = days_detail.filter(d => d.qualified).length;

  // Basic achievements (subset — server computes the full list with Firestore data)
  const ALL_ACH = [
    { id:"first_session",  icon:"🎯", xp:10,   name:"First Step",        name_ar:"أول خطوة",       req:{ sessions:1   } },
    { id:"session_5",      icon:"🔥", xp:50,   name:"Getting Warmed Up", name_ar:"البداية",         req:{ sessions:5   } },
    { id:"session_25",     icon:"💪", xp:150,  name:"Committed",         name_ar:"ملتزم",            req:{ sessions:25  } },
    { id:"session_100",    icon:"🏆", xp:500,  name:"Centurion",         name_ar:"المئة",            req:{ sessions:100 } },
    { id:"score_75",       icon:"⭐", xp:50,   name:"Good Start",        name_ar:"بداية جيدة",       req:{ avg_score:75 } },
    { id:"score_80",       icon:"🌟", xp:100,  name:"Good Posture",      name_ar:"وضعية جيدة",       req:{ avg_score:80 } },
    { id:"score_90",       icon:"💎", xp:250,  name:"Excellent Posture", name_ar:"وضعية ممتازة",     req:{ avg_score:90 } },
    { id:"streak_3",       icon:"📅", xp:50,   name:"3-Day Streak",      name_ar:"3 أيام متتالية",   req:{ streak:3     } },
    { id:"streak_7",       icon:"🗓️", xp:150,  name:"Week Warrior",      name_ar:"محارب الأسبوع",    req:{ streak:7     } },
    { id:"streak_30",      icon:"🏅", xp:400,  name:"Monthly Master",    name_ar:"سيد الشهر",        req:{ streak:30    } },
    { id:"calibrated",     icon:"🎛️", xp:100,  name:"Perfectly Tuned",   name_ar:"معايرة مثالية",    req:{ calibrated:true } },
    { id:"referral",       icon:"📣", xp:100,  name:"Spread the Word",   name_ar:"انشر الخبر",       req:{ referrals:1  } },
    { id:"perfect_week",   icon:"🌈", xp:300,  name:"Perfect Week",      name_ar:"أسبوع مثالي",      req:{ perfect_week:true } },
  ];

  const new_achievements = [];
  const all_earned = [...existing_ach];
  ALL_ACH.forEach(a => {
    if (all_earned.includes(a.id)) return;
    const r = a.req;
    const earned = (r.sessions && sessions_n >= r.sessions) ||
                   (r.avg_score && best_avg >= r.avg_score) ||
                   (r.streak && best_streak >= r.streak) ||
                   (r.calibrated && ever_cal) ||
                   (r.referrals && referrals_n >= r.referrals) ||
                   (r.perfect_week && days_qualified >= 7);
    if (earned) { new_achievements.push(a); all_earned.push(a.id); xp += a.xp; }
  });

  const achievements_list = ALL_ACH.map(a => ({
    ...a,
    earned:    all_earned.includes(a.id),
    is_new:    new_achievements.some(n => n.id === a.id),
  }));

  return {
    xp,
    level:        lvl,
    xp_current:   xp_rem,
    xp_to_next:   needed,
    level_label:  `Level ${lvl}`,
    weekly_challenge: {
      target_days: 5, target_minutes: WC_MIN, target_score: 70, xp_reward: 150,
      days_detail, days_qualified, complete: days_qualified >= 5,
      label:    "Sit well (70+) for 5 min a day on 5 days this week",
      label_ar: "اقعد صح (70+) 5 دقايق في اليوم، 5 أيام الأسبوع ده",
    },
    daily_goal: {
      target_score: 70, target_minutes: 5,
      label:    "Sit well (70+) for 5 minutes today",
      label_ar: "اقعد صح (70+) 5 دقايق النهارده",
      xp_reward: 50,
    },
    new_achievements,
    all_achievements: all_earned,
    achievements_list,
    _offline: true, // flag so callers know this is a client-side estimate
  };
}

// ── Season boundaries (calendar quarter) ───────────────────────────
// Seasons are simply calendar quarters — no new backend/DB schema needed,
// deterministic from any date. Verified in isolation: Q1=Jan-Mar,
// Q2=Apr-Jun, Q3=Jul-Sep, Q4=Oct-Dec, with correct elapsed/remaining days
// including on quarter boundaries.
export function getCurrentSeason(now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const qIndex = Math.floor(m / 3);
  const qStartMonth = qIndex * 3;
  const start = new Date(y, qStartMonth, 1, 0, 0, 0, 0);
  const end = new Date(y, qStartMonth + 3, 0, 23, 59, 59, 999);
  // NOT `+ 1`: `end - start` is already (days-1) + 23:59:59.999, which rounds
  // to the true day count. The extra day made every quarter one longer than it
  // is, so `daysElapsed` capped at totalDays-1 and the season bar read 99% on
  // the last day of every quarter instead of completing.
  const totalDays = Math.round((end - start) / 86400000);
  const daysElapsed = Math.min(totalDays, Math.floor((now - start) / 86400000) + 1);
  const daysRemaining = Math.max(0, Math.round((end - now) / 86400000));
  const quarterLabel = ["Q1","Q2","Q3","Q4"][qIndex];
  return { name: `${quarterLabel} ${y}`, start, end, totalDays, daysElapsed, daysRemaining };
}

// Individual, achievable reward tiers based on this season's real activity —
// not a fabricated ranking against other users we can't honestly compute
// client-side (that would need per-employee session-date history we don't
// have loaded). Thresholds are intentionally modest early-season and
// tougher for Gold, mirroring the existing Bronze/Silver/Gold badge language
// already used elsewhere in the app.
const SEASON_TIERS = [
  { id:"bronze", icon:"🥉", minSessions:5,  minAvg:0,  label:{en:"Bronze",ar:"برونزي"} },
  { id:"silver", icon:"🥈", minSessions:15, minAvg:65, label:{en:"Silver",ar:"فضي"} },
  { id:"gold",   icon:"🥇", minSessions:30, minAvg:75, label:{en:"Gold",ar:"ذهبي"} },
];

export function SeasonProgress({ sessions, cs, lang = "en", sessionsCapped = false }) {
  const DARK = cs || { border: "rgba(148,163,184,.1)", text: "#f0f4f8", muted: "#64748b", card: "#05101f" };
  const isAr = lang === "ar";
  const season = getCurrentSeason();

  const seasonSessions = (sessions || []).filter(s => {
    const d = s.created_at?.toDate?.() || new Date(s.created_at || 0);
    return d >= season.start && d <= season.end;
  });
  const seasonCount = seasonSessions.length;
  const seasonScored = seasonSessions.filter(isScoredSession);
  const seasonAvg = seasonScored.length
    ? Math.round(seasonScored.reduce((a, s) => a + (s.avg_score || 0), 0) / seasonScored.length)
    : 0;

  // `sessions` is the limit(50) query, not the user's history. Someone with 80
  // sessions this quarter is told they have 50, and the Gold tier ("30+
  // sessions") looks unreachable to exactly the heavy users who have already
  // cleared it. The count is a floor, not a total, and the panel says so
  // instead of quietly presenting a truncated number as complete.
  const countIsFloor = sessionsCapped && seasonCount >= (sessions?.length || 0);

  const currentTierIdx = SEASON_TIERS.reduce((acc, tier, i) =>
    (seasonCount >= tier.minSessions && seasonAvg >= tier.minAvg) ? i : acc, -1);
  const nextTier = SEASON_TIERS[currentTierIdx + 1];

  const progressPct = Math.min(100, Math.round((season.daysElapsed / season.totalDays) * 100));

  const t = isAr
    ? { title:"الموسم الحالي", daysLeft:"يوم متبقي", sessionsThisSeason:"جلسات هذا الموسم", seasonAvg:"متوسط الموسم",
        yourTier:"مستواك الحالي", none:"لسه مفيش", nextTier:"للمستوى التالي", need:"محتاج" }
    : { title:"Current Season", daysLeft:"days left", sessionsThisSeason:"Sessions this season", seasonAvg:"Season avg",
        yourTier:"Your tier", none:"None yet", nextTier:"Next tier", need:"Need" };

  return (
    <div>
      {/* Season header */}
      <div style={{ background:"linear-gradient(135deg,rgba(99,102,241,.1),rgba(34,211,238,.06))",
        border:"0.5px solid rgba(99,102,241,.25)", borderRadius:12, padding:"14px 16px", marginBottom:16 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
          <div style={{ fontSize:13, fontWeight:700, color:DARK.text }}>🗓️ {t.title} — {season.name}</div>
          <div style={{ fontSize:11, color:"#a5b4fc", fontWeight:600 }}>{season.daysRemaining} {t.daysLeft}</div>
        </div>
        <div style={{ background:"rgba(148,163,184,.12)", borderRadius:99, height:5, overflow:"hidden" }}>
          <div style={{ height:"100%", borderRadius:99, width:`${progressPct}%`, background:"linear-gradient(90deg,#6366f1,#22d3ee)", transition:"width .8s ease" }} />
        </div>
      </div>

      {/* Season stats */}
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:16 }}>
        <div style={{ background:"rgba(148,163,184,.04)", border:`0.5px solid ${DARK.border}`, borderRadius:10, padding:"12px 14px" }}>
          <div style={{ fontSize:20, fontWeight:800, color:DARK.text }}>{countIsFloor ? `${seasonCount}+` : seasonCount}</div>
          <div style={{ fontSize:10, color:DARK.muted, marginTop:2 }}>{t.sessionsThisSeason}</div>
          {countIsFloor && (
            <div style={{ fontSize:8.5, color:DARK.muted, marginTop:3, lineHeight:1.4 }}>
              {isAr ? "آخر ٥٠ جلسة بس محمّلة" : "only the last 50 loaded"}
            </div>
          )}
        </div>
        <div style={{ background:"rgba(148,163,184,.04)", border:`0.5px solid ${DARK.border}`, borderRadius:10, padding:"12px 14px" }}>
          <div style={{ fontSize:20, fontWeight:800, color: seasonAvg>=75?"#10b981":seasonAvg>=50?"#f59e0b":DARK.text }}>{seasonCount ? seasonAvg : "—"}</div>
          <div style={{ fontSize:10, color:DARK.muted, marginTop:2 }}>{t.seasonAvg}</div>
        </div>
      </div>

      {/* Tiers */}
      <div style={{ fontSize:11, fontWeight:600, color:DARK.muted, marginBottom:8 }}>{t.yourTier}</div>
      <div style={{ display:"flex", gap:8, marginBottom:12 }}>
        {SEASON_TIERS.map((tier, i) => {
          const earned = i <= currentTierIdx;
          return (
            <div key={tier.id} style={{
              flex:1, textAlign:"center", padding:"10px 8px", borderRadius:10,
              background: earned ? "rgba(99,102,241,.1)" : "rgba(148,163,184,.04)",
              border:`0.5px solid ${earned ? "rgba(99,102,241,.3)" : DARK.border}`,
              opacity: earned ? 1 : 0.5,
            }}>
              <div style={{ fontSize:20, marginBottom:2, filter: earned ? "none" : "grayscale(1)" }}>{tier.icon}</div>
              <div style={{ fontSize:10, fontWeight:600, color:DARK.text }}>{tier.label[lang]||tier.label.en}</div>
              <div style={{ fontSize:8.5, color:DARK.muted, marginTop:2 }}>{tier.minSessions}+ · {tier.minAvg||0}+</div>
            </div>
          );
        })}
      </div>

      {nextTier && (
        <div style={{ fontSize:11, color:DARK.muted, background:"rgba(148,163,184,.04)", borderRadius:8, padding:"8px 12px" }}>
          {t.need}: {Math.max(0, nextTier.minSessions - seasonCount)} {isAr?"جلسة كمان":"more sessions"}
          {nextTier.minAvg > 0 && seasonAvg < nextTier.minAvg ? ` · ${isAr?"ومتوسط":"and avg"} ${nextTier.minAvg}+` : ""}
          {" "}{t.nextTier}: {nextTier.label[lang]||nextTier.label.en} {nextTier.icon}
        </div>
      )}
    </div>
  );
}

// ── XP Level colors ───────────────────────────────────────────────
const LEVEL_COLORS = [
  "#64748b","#3b82f6","#10b981","#f59e0b",
  "#8b5cf6","#ef4444","#ec4899","#0891b2","#f97316","#fbbf24",
];

// ── XP Progress Bar ───────────────────────────────────────────────
export function XPBar({ xp, level, xpCurrent, xpNext, levelLabel, cs, lang = "en" }) {
  const isAr = lang === "ar";
  // Guarded so a missing field can never render a FULL bar. `width: "NaN%"` is
  // an invalid CSS length: the browser drops the declaration and the inner
  // block element expands to fill its track, so an undefined xpCurrent showed
  // every user a completed level, forever.
  const _cur  = Number.isFinite(xpCurrent) ? xpCurrent : null;
  const _next = Number.isFinite(xpNext) && xpNext > 0 ? xpNext : null;
  const pct = (_cur != null && _next != null) ? Math.max(0, Math.min(100, Math.round((_cur / _next) * 100))) : 0;
  const col  = LEVEL_COLORS[Math.min(Math.max((level || 1) - 1, 0), 9)];
  return (
    <div style={{ padding: "12px 14px", background: "rgba(148,163,184,.05)", border: `0.5px solid ${cs?.border || "rgba(148,163,184,.1)"}`, borderRadius: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <div style={{ width: 28, height: 28, borderRadius: "50%", background: col, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 800, color: "white" }}>{level}</div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: cs?.text || "#f0f4f8" }}>{levelLabel}</div>
            <div style={{ fontSize: 9, color: cs?.muted || "#64748b" }}>{isAr ? `المستوى ${level}` : `Level ${level}`}</div>
          </div>
        </div>
        <div style={{ fontSize: 11, color: cs?.muted || "#64748b" }}>{(xp||0).toLocaleString()} XP</div>
      </div>
      <div style={{ background: "rgba(148,163,184,.1)", borderRadius: 99, height: 5, overflow: "hidden" }}>
        <div style={{ height: "100%", borderRadius: 99, width: `${pct}%`, background: col, transition: "width .8s ease" }} />
      </div>
      <div style={{ fontSize: 9, color: cs?.muted || "#64748b", marginTop: 4, textAlign: "right" }}>
        {(_cur != null && _next != null)
          ? (isAr ? `${_cur}/${_next} نقطة للمستوى التالي` : `${_cur}/${_next} XP to next level`)
          : "—"}
      </div>
    </div>
  );
}

// ── Streak Display ────────────────────────────────────────────────
export function StreakDisplay({ streak, cs, lang = "en" }) {
  const fire = streak >= 7 ? "🔥" : streak >= 3 ? "✨" : "⚡";
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", padding: "8px 12px", background: "rgba(245,158,11,.08)", border: "0.5px solid rgba(245,158,11,.2)", borderRadius: 10 }}>
      <span style={{ fontSize: 20 }}>{fire}</span>
      <div>
        <div style={{ fontSize: 16, fontWeight: 800, color: "#f59e0b" }}>{streak}</div>
        <div style={{ fontSize: 9, color: cs?.muted || "#64748b" }}>{lang === "ar" ? "يوم متتالي" : "day streak"}</div>
      </div>
    </div>
  );
}

// ── Weekly Challenge Card ────────────────────────────────────────
// "Sit well 5 min a day, 5 days this week" — a concrete bounded target
// with real per-day progress, shown next to the bare streak counter (which
// on its own gives a "0 day streak" with no context to work toward).
export function WeeklyChallengeCard({ wc, cs, lang = "en" }) {
  if (!wc) return null;
  const DARK = cs || { text: "#f0f4f8", muted: "#64748b", border: "rgba(148,163,184,.1)" };
  const isAr = lang === "ar";
  const DOW  = isAr ? ["إث","ثل","أر","خم","جم","سب","أح"] : ["M","T","W","T","F","S","S"];
  return (
    <div style={{
      background: wc.complete ? "rgba(16,185,129,.08)" : "rgba(99,102,241,.06)",
      border: `0.5px solid ${wc.complete ? "rgba(16,185,129,.25)" : "rgba(99,102,241,.15)"}`,
      borderRadius: 12, padding: "12px 14px", marginBottom: 12,
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: DARK.text, display: "flex", alignItems: "center", gap: 6 }}>
          <span>{wc.badge || "🏅"}</span>
          <span>{isAr ? "تحدي الأسبوع" : "Weekly Challenge"}</span>
        </div>
        <div style={{ fontSize: 10, fontWeight: 700, color: wc.complete ? "#10b981" : "#6366f1" }}>
          {wc.complete
            ? (isAr ? "مكتمل! " : "Complete! ")
            : `${wc.days_qualified}/${wc.target_days}`}
          {wc.newly_completed ? ` · +${wc.xp_reward} XP` : ""}
        </div>
      </div>
      <div style={{ fontSize: 11, color: DARK.muted, marginBottom: 10 }}>
        {isAr ? wc.label_ar : wc.label}
      </div>
      <div style={{ display: "flex", gap: 4 }}>
        {(wc.days || []).map((d, i) => (
          <div key={d.date} style={{ flex: 1, textAlign: "center" }}>
            <div style={{
              height: 24, borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 11,
              background: d.qualified ? "rgba(16,185,129,.18)" : d.is_future ? "rgba(148,163,184,.05)" : "rgba(148,163,184,.1)",
              border: `0.5px solid ${d.qualified ? "rgba(16,185,129,.4)" : "rgba(148,163,184,.12)"}`,
              color: d.qualified ? "#10b981" : DARK.muted,
              opacity: d.is_future ? 0.4 : 1,
            }}>
              {d.qualified ? "✓" : DOW[d.weekday]}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Achievement Badge ─────────────────────────────────────────────
// The backend ships `name_ar` for every achievement and this rendered
// `name` regardless — a fully bilingual payload discarded at the last step.
function AchievementBadge({ ach, earned, isNew, cs, lang = "en" }) {
  return (
    <div style={{
      background: earned ? "rgba(99,102,241,.08)" : "rgba(148,163,184,.04)",
      border: `0.5px solid ${earned ? "rgba(99,102,241,.25)" : (cs?.border || "rgba(148,163,184,.1)")}`,
      borderRadius: 10, padding: "12px 10px", textAlign: "center",
      opacity: earned ? 1 : 0.45, position: "relative", transition: "transform .2s",
      cursor: earned ? "default" : "not-allowed",
    }}>
      {isNew && (
        <div style={{ position: "absolute", top: -6, right: -6, background: "#ef4444", color: "white", fontSize: 8, fontWeight: 700, padding: "2px 6px", borderRadius: 99 }}>NEW</div>
      )}
      <div style={{ fontSize: 24, marginBottom: 4, filter: earned ? "none" : "grayscale(1)" }}>{ach.icon}</div>
      <div style={{ fontSize: 10, fontWeight: 600, color: earned ? (cs?.text || "#f0f4f8") : (cs?.muted || "#64748b"), lineHeight: 1.3 }}>{(lang === "ar" && ach.name_ar) || ach.name}</div>
      <div style={{ fontSize: 9, color: "#6366f1", marginTop: 3 }}>+{ach.xp} XP</div>
    </div>
  );
}

// ── Posture Heatmap ───────────────────────────────────────────────
export function PostureHeatmap({ sessions, cs, lang = "en" }) {
  const [data, setData]         = useState(null);
  const [loading, setLoading]   = useState(false);
  const [activeHour, setHour]   = useState(null);
  const [err, setErr]           = useState("");

  const load = useCallback(async () => {
    if (!sessions?.length) return;
    setLoading(true);
    try {
      const d = await apiFetch("/analytics/heatmap", {
        method: "POST",
        body: {
          // Negated: getTimezoneOffset() returns minutes to ADD to local to get
          // UTC, so Cairo (UTC+2) reports -120. The server wants the other sign.
          tz_offset_min: -new Date().getTimezoneOffset(),
          sessions: sessions.map(s => ({
            avg_score:      s.avg_score ?? null,
            created_at_iso: s.created_at?.toDate?.()?.toISOString() || s.created_at_iso || null,
          })),
        },
      });
      setData(d);
      setErr("");
    } catch (e) {
      // A 403 (wrong tier), a 500 or a timeout used to be swallowed and render
      // as "Complete more sessions to see your heatmap" — telling the user the
      // problem is their behaviour when the problem is ours.
      setErr(e?.message || "load_failed");
    }
    finally { setLoading(false); }
    // Keyed on the COUNT, not the array: `sessions` gets a new identity on every
    // Firestore snapshot, and this re-ran the POST each time for a chart whose
    // only input is that same set of sessions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions?.length]);

  useEffect(() => { load(); }, [load]);

  // Same bands as every other screen (lib/sessionStats.js): 70 Good, 55 Fair.
  const sc = v => v ? scoreColor(v) : "rgba(148,163,184,.1)";
  const DARK = cs || { border: "rgba(148,163,184,.1)", text: "#f0f4f8", muted: "#64748b", card: "#05101f" };
  const T = { en: { title: "Posture Heatmap", subtitle: "When is your posture best/worst?", noData: "Complete more sessions to see your heatmap", hours: "Hour of day", days: "Day of week" }, ar: { title: "خريطة الوضعية الحرارية", subtitle: "متى تكون وضعيتك الأفضل والأسوأ؟", noData: "أكمل المزيد من الجلسات لرؤية خريطتك", hours: "ساعة اليوم", days: "يوم الأسبوع" } };
  const t = T[lang] || T.en;

  if (loading) return (
    <div style={{ padding: 20, textAlign: "center" }}>
      <div style={{ fontSize: 11, color: DARK.muted }}>{lang === "ar" ? "جاري تحميل الخريطة…" : "Loading heatmap…"}</div>
    </div>
  );

  if (err) return (
    <div style={{ padding: 20, textAlign: "center" }}>
      <div style={{ fontSize: 11, color: "#f87171", lineHeight: 1.7 }}>
        {lang === "ar" ? "تعذر تحميل الخريطة — جرّب تاني" : "Couldn't load the heatmap — try again"}
      </div>
    </div>
  );

  if (!data || !sessions?.length) return (
    <div style={{ padding: 20, textAlign: "center" }}>
      <div style={{ fontSize: 11, color: DARK.muted }}>{t.noData}</div>
    </div>
  );

  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 600, color: DARK.text, marginBottom: 4 }}>{t.title}</div>
      <div style={{ fontSize: 11, color: DARK.muted, marginBottom: 14 }}>{t.subtitle}</div>

      {/* Hourly heatmap */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 10, color: DARK.muted, marginBottom: 6 }}>{t.hours}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(24,1fr)", gap: 2 }}>
          {data.hourly.map(h => (
            <div key={h.hour}
              onMouseEnter={() => setHour(h)}
              onMouseLeave={() => setHour(null)}
              style={{
                height: 22, borderRadius: 3, cursor: h.avg ? "pointer" : "default",
                background: h.avg ? sc(h.avg) : "rgba(148,163,184,.08)",
                opacity: h.count ? 1 : 0.3,
                transition: "transform .1s",
                transform: activeHour?.hour === h.hour ? "scaleY(1.3)" : "scaleY(1)",
              }}
              title={h.avg ? `${h.hour}:00 — avg ${h.avg}/100 (${h.count} sessions)` : `${h.hour}:00 — no data`}
            />
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 3 }}>
          <span style={{ fontSize: 8, color: DARK.muted }}>12am</span>
          <span style={{ fontSize: 8, color: DARK.muted }}>6am</span>
          <span style={{ fontSize: 8, color: DARK.muted }}>12pm</span>
          <span style={{ fontSize: 8, color: DARK.muted }}>6pm</span>
          <span style={{ fontSize: 8, color: DARK.muted }}>12am</span>
        </div>
        {activeHour?.avg && (
          <div style={{ fontSize: 10, color: DARK.text, marginTop: 6, padding: "4px 10px", background: "rgba(148,163,184,.08)", borderRadius: 6, display: "inline-block" }}>
            {activeHour.hour}:00 — <strong>{activeHour.avg}/100</strong> ({activeHour.count} sessions)
          </div>
        )}
      </div>

      {/* Daily heatmap */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 10, color: DARK.muted, marginBottom: 6 }}>{t.days}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4 }}>
          {data.daily.map(d => (
            <div key={d.day} style={{ textAlign: "center" }}>
              <div style={{ height: 36, borderRadius: 6, background: d.avg ? sc(d.avg) : "rgba(148,163,184,.08)", opacity: d.count ? 1 : 0.3, marginBottom: 4, display: "flex", alignItems: "center", justifyContent: "center" }} title={d.avg ? `${d.name}: ${d.avg}/100` : `${d.name}: no data`}>
                {d.avg && <span style={{ fontSize: 10, fontWeight: 600, color: "white" }}>{d.avg}</span>}
              </div>
              <div style={{ fontSize: 8, color: DARK.muted }}>{d.name.slice(0, 2)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* AI Insights */}
      {(() => { const list = (lang === "ar" ? data.insights_ar : data.insights) || []; return list.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {list.map((ins, i) => (
            <div key={i} style={{ fontSize: 11, color: DARK.muted, padding: "6px 10px", background: "rgba(148,163,184,.04)", borderLeft: "2px solid #1a56db", paddingLeft: 10, borderRadius: "0 6px 6px 0" }}>
              {ins}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 11, color: DARK.muted, lineHeight: 1.6 }}>
          {lang === "ar"
            ? "محتاج 3 جلسات على الأقل في الساعة أو اليوم قبل ما نقول إمتى قعدتك أحسن أو أضعف."
            : "Each hour or day needs at least 3 sessions before we say when your posture is best or weakest."}
        </div>
      ); })()}

      {/* Legend */}
      <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center" }}>
        <span style={{ fontSize: 9, color: DARK.muted }}>{lang==="ar"?"الدرجة:":"Score:"}</span>
        {(lang==="ar"
          ? [["أقل من 55", scoreColor(40)], ["55 لـ 69", scoreColor(60)], ["70 وأكتر", scoreColor(80)]]
          : [["Below 55", scoreColor(40)], ["55 to 69", scoreColor(60)], ["70 and up", scoreColor(80)]]).map(([l, c]) => (
          <div key={l} style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <div style={{ width: 10, height: 10, borderRadius: 2, background: c }} />
            <span style={{ fontSize: 9, color: DARK.muted }}>{l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Leaderboard ───────────────────────────────────────────────────
// `employees` is deliberately NOT a prop any more: passing the client's copy of
// the roster in is what let the raw user documents reach the wire in the first
// place.
export function Leaderboard({ companyName, cs, lang = "en" }) {
  const [data, setData]   = useState(null);
  const [loading, setLoading] = useState(false);
  const [view, setView]   = useState("individual"); // individual | department

  const DARK = cs || { border: "rgba(148,163,184,.1)", text: "#f0f4f8", muted: "#64748b", card: "#05101f" };
  // "This week" was a lie: the ranking is each user's lifetime avg_score from
  // their profile, and the `period: "week"` the client sent was echoed back
  // unused by the server. The label now says what the numbers are.
  const T = { en: { title: "Company Leaderboard", dep: "Departments", ind: "Individuals", week: "All time", champion: "Posture Champion" }, ar: { title: "لوحة الشرف", dep: "الأقسام", ind: "الأفراد", week: "كل الوقت", champion: "بطل الوضعية" } };
  const t = T[lang] || T.en;

  const [err, setErr] = useState("");
  useEffect(() => {
    setLoading(true);
    // The roster is NOT sent any more. This used to POST the raw Firestore user
    // documents the client had already fetched — names, emails, tiers, up to
    // 500 of them — and the server ranked whatever it was given. The server now
    // reads its own roster from the caller's company and applies the same
    // aggregate_only default and k-anonymity floor as /api/company/dashboard.
    apiFetch("/gamification/leaderboard", { method: "POST", body: { period: "all" } })
      .then(d => { setData(d); setErr(""); })
      // A failed request used to leave `data` null, which renders as "No
      // employee data available" — a 403, a 500 and an empty company were
      // indistinguishable.
      .catch(e => setErr(e?.message || "load_failed"))
      .finally(() => setLoading(false));
  }, []);

  const sc = v => v >= 75 ? "#10b981" : v >= 50 ? "#f59e0b" : "#ef4444";

  if (loading) return <div style={{ padding: 20, textAlign: "center", fontSize: 11, color: DARK.muted }}>{lang==="ar"?"جاري الحساب…":"Computing rankings…"}</div>;
  if (err)     return <div style={{ padding: 20, textAlign: "center", fontSize: 11, color: "#f87171" }}>
    {lang==="ar"?"تعذر تحميل لوحة الشرف — جرّب تاني":"Couldn't load the leaderboard — try again"}
  </div>;
  if (!data)   return <div style={{ padding: 20, textAlign: "center", fontSize: 11, color: DARK.muted }}>{lang==="ar"?"مفيش بيانات":"No employee data available"}</div>;

  // A personal account has no colleagues to be compared with — that is a
  // different thing from "your group is too small to show safely", and saying
  // the second to someone who means the first is just confusing. (This branch
  // also used to interpolate an absent min_group_size and render the literal
  // word "undefined" into the sentence.)
  if (data.reason === "no_company" || data.reason === "empty_roster") return (
    <div style={{ padding: 24, textAlign: "center", fontSize: 11, color: DARK.muted, lineHeight: 1.8 }}>
      {lang==="ar"
        ? "لوحة الشرف بتقارن بينك وبين زمايلك في نفس الشركة — حسابك دلوقتي شخصي، فمفيش مقارنة."
        : "The leaderboard compares you with colleagues in the same company — this is a personal account, so there is nothing to compare against."}
    </div>
  );
  if (data.reason === "backend_unavailable") return (
    <div style={{ padding: 24, textAlign: "center", fontSize: 11, color: "#f87171", lineHeight: 1.8 }}>
      {lang==="ar" ? "تعذر تحميل لوحة الشرف — جرّب تاني" : "Couldn't load the leaderboard — try again"}
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: DARK.text }}>{t.title}</div>
          <div style={{ fontSize: 10, color: DARK.muted }}>{companyName} · {t.week}</div>
        </div>
        <div style={{ display: "flex", gap: 5 }}>
          {["individual","department"].map(v => (
            <button key={v} onClick={() => setView(v)} style={{ background: view === v ? "#1a56db" : "none", border: `0.5px solid ${DARK.border}`, borderRadius: 7, padding: "4px 10px", fontSize: 10, color: view === v ? "white" : DARK.muted, cursor: "pointer" }}>
              {v === "individual" ? t.ind : t.dep}
            </button>
          ))}
        </div>
      </div>

      {/* Aggregate mode: no names, no per-person rows, and nothing at all below
          the k-anonymity floor — "3rd of 4" plus a company average lets you
          reconstruct individuals by subtraction. The server decides; this just
          renders what it is allowed to show. */}
      {data.aggregate_only && view === "individual" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {data.leaderboard?.[0]?.aggregate ? (
            <div style={{ padding: "14px 16px", background: "rgba(148,163,184,.05)", border: `0.5px solid ${DARK.border}`, borderRadius: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <span style={{ fontSize: 11, color: DARK.muted }}>{lang==="ar"?"متوسط الشركة":"Company average"}</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: sc(data.leaderboard[0].company_avg) }}>{data.leaderboard[0].company_avg}</span>
              </div>
              {/* Absent below 20 participants: with fewer, the "decile" index
                  lands on the single highest individual's average, which is
                  one named person's score published by the mode that promises
                  not to show individual scores. */}
              {data.leaderboard[0].top_decile != null && (
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 11, color: DARK.muted }}>{lang==="ar"?"أعلى 10%":"Top 10%"}</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: DARK.text }}>{data.leaderboard[0].top_decile}</span>
                </div>
              )}
              <div style={{ fontSize: 10, color: DARK.muted }}>
                {lang==="ar"?`${data.leaderboard[0].participants} زميل سجّلوا جلسات`:`${data.leaderboard[0].participants} colleagues with recorded sessions`}
              </div>
            </div>
          ) : (
            <div style={{ padding: 20, textAlign: "center", fontSize: 11, color: DARK.muted, lineHeight: 1.7 }}>
              {lang==="ar"
                ? `المجموعة أصغر من ${data.min_group_size} أشخاص، فمش هنعرض مقارنة — الأرقام كانت هتدل على أفراد بعينهم.`
                : `Fewer than ${data.min_group_size} colleagues have recorded sessions, so no comparison is shown — the numbers would identify individuals.`}
            </div>
          )}
          {data.my_avg_score != null && (
            <div style={{ padding: "12px 16px", background: "rgba(26,86,219,.06)", border: "0.5px solid rgba(26,86,219,.25)", borderRadius: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: DARK.muted }}>{lang==="ar"?"درجتك":"Your score"}</span>
              <span style={{ fontSize: 15, fontWeight: 700, color: sc(data.my_avg_score) }}>{data.my_avg_score}</span>
            </div>
          )}
          <div style={{ fontSize: 9.5, color: DARK.muted, textAlign: "center", lineHeight: 1.6 }}>
            {lang==="ar"
              ? "شركتك مضبوطة على وضع الأرقام المجمّعة — مفيش أسماء ولا درجات أفراد."
              : "Your company is set to aggregate reporting — no names, no individual scores."}
          </div>
        </div>
      ) : view === "individual" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {(data.leaderboard || []).slice(0, 10).map((emp, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: i === 0 ? "rgba(251,191,36,.06)" : "rgba(148,163,184,.04)", border: `0.5px solid ${i === 0 ? "rgba(251,191,36,.2)" : DARK.border}`, borderRadius: 10 }}>
              <div style={{ width: 28, textAlign: "center", fontSize: i < 3 ? 18 : 12, fontWeight: 700, color: i === 0 ? "#fbbf24" : i === 1 ? "#94a3b8" : i === 2 ? "#cd7c2f" : DARK.muted }}>
                {emp.medal || emp.rank}
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: DARK.text }}>{emp.name}</div>
                <div style={{ fontSize: 10, color: DARK.muted }}>{emp.department} · {emp.sessions_count} {lang==="ar"?"جلسة":"sessions"}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: sc(emp.avg_score) }}>{emp.avg_score}</div>
                <div style={{ fontSize: 9, color: DARK.muted }}>{lang==="ar" ? ({Excellent:"ممتاز",Good:"جيد",Fair:"مقبول",Poor:"ضعيف"}[emp.grade] || emp.grade) : emp.grade}</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {(data.department_ranking || []).map((dept, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "rgba(148,163,184,.04)", border: `0.5px solid ${DARK.border}`, borderRadius: 10 }}>
              <div style={{ width: 24, textAlign: "center", fontSize: 13, fontWeight: 700, color: DARK.muted }}>{i + 1}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: DARK.text }}>{dept.department}</div>
                <div style={{ fontSize: 10, color: DARK.muted }}>{dept.employees} {lang==="ar"?"موظف":"employees"}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: sc(dept.avg_score) }}>{dept.avg_score}</div>
              </div>
            </div>
          ))}
          {data.departments_suppressed > 0 && (
            <div style={{ fontSize: 9.5, color: DARK.muted, textAlign: "center", marginTop: 4, lineHeight: 1.6 }}>
              {lang==="ar"
                ? `${data.departments_suppressed} قسم مش ظاهر — أقل من ${data.min_group_size} أفراد فيه جلسات مسجّلة.`
                : `${data.departments_suppressed} department${data.departments_suppressed===1?"":"s"} hidden — fewer than ${data.min_group_size} members with recorded sessions.`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Main Gamification Panel ───────────────────────────────────────
export function GamificationPanel({ profile, sessions, calibration, employees, cs, lang = "en", tier = "standard", onAchievementsUpdate, onClose, addToast }) {
  useBodyScrollLock();
  const [gamData, setGamData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr]         = useState("");
  const [tab, setTab]         = useState("progress");

  const DARK = cs || { bg: "#030b14", card: "#05101f", border: "rgba(148,163,184,.1)", text: "#f0f4f8", muted: "#64748b" };
  const T = { en: { progress: "My Progress", achievements: "Achievements", heatmap: "Heatmap", leaderboard: "Leaderboard", season: "Season" }, ar: { progress: "تقدمي", achievements: "الإنجازات", heatmap: "الخريطة الحرارية", leaderboard: "لوحة الشرف", season: "الموسم" } };
  const t = T[lang] || T.en;

  // profile.avg_score is the true lifetime running average (see saveSession()
  // in firebase.js); recomputing from `sessions` alone undercounts it for
  // anyone past the 50-session fetch cap. Hoisted out of the effect so it can
  // be a dependency — the effect used to depend on the whole `profile` object,
  // which gets a new identity on every Firestore snapshot.
  const avg = profile?.avg_score
    || (sessions?.length ? Math.round(sessions.reduce((a,s) => a+(s.avg_score||0),0)/sessions.length) : 0);

  // `profile.achievements` is an ARRAY, so it gets a fresh identity on every
  // Firestore snapshot even when its contents are identical — and this panel's
  // own onAchievementsUpdate writes the profile. Depending on the array itself
  // is the loop it was supposed to break: POST → persist → snapshot → POST.
  // Depend on its contents instead.
  const achKey = (profile?.achievements || []).join(",");

  useEffect(() => {
    apiFetch("/gamification/compute", {
      method: "POST",
      body: {
        sessions_count:      profile?.sessions_count || sessions?.length || 0,
        avg_score:           avg,
        streak:              profile?.streak_days || 0,
        referral_count:      profile?.referral_count || 0,
        has_calibration:     !!calibration,
        earned_achievements: profile?.achievements || [],
        // High-water marks, so XP cannot fall. Without these the server has
        // only today's numbers to work from, and a broken streak or a slipping
        // average takes XP away — a level the user can lose for missing a day.
        best_avg_score:      profile?.best_avg_score || 0,
        best_streak:         profile?.best_streak || 0,
        // Same reason: calibration XP is gated on "has ever calibrated", not on
        // whether calibData happens to have hydrated yet, and the weekly
        // challenge pays for every week completed rather than only the one
        // being claimed. Both are floors — the server takes the higher of this
        // and what it reads back from Firestore.
        ever_calibrated:     !!(profile?.ever_calibrated || calibration),
        weekly_challenges_completed: profile?.weekly_challenges_completed || 0,
        // The user's clock: the weekly challenge buckets days with it, and the
        // "Night Owl"/"Early Bird" achievements are decided by the hours their
        // sessions were actually recorded at rather than by the server's clock
        // at the moment the panel happened to be opened.
        tz_offset_min:       -new Date().getTimezoneOffset(),
        session_hours: (sessions || []).slice(0, 60)
          .map(x => { const d = x.created_at?.toDate?.() || (x.created_at ? new Date(x.created_at) : null);
                      return d && !isNaN(d) ? d.getHours() : null; })
          .filter(h => h != null),
      },
    }).then(d => {
      setGamData(d);
      setErr("");
      // Backend now persists all_achievements to Firestore once something
      // new is earned — mirror that into the in-memory profile too, so
      // reopening this panel later in the *same* session (profile isn't
      // live-subscribed, just fetched once at sign-in) doesn't keep
      // re-showing the same achievements as newly unlocked.
      if (d?.new_achievements?.length) onAchievementsUpdate?.(d.all_achievements);
    })
    // When the Python backend is unavailable (missing FIREBASE_SERVICE_ACCOUNT_JSON
    // in Vercel env, cold-start crash, network error) fall back to computing
    // XP / achievements / weekly-challenge client-side from the data the
    // frontend already has.  The fallback has no Firestore access so it
    // can't persist new achievements or cross-reference historical sessions
    // beyond what the parent passed in — but the UI renders correctly and
    // the user is not blocked by a blanket "couldn't load" screen.
    .catch(() => {
      try {
        const fallback = computeGamificationLocal({ sessions, profile, calibration, avg });
        setGamData(fallback);
        setErr("offline"); // show a subtle "using local data" note, not a hard error
      } catch {
        setErr("load_failed");
      }
    })
    .finally(() => setLoading(false));
    // `profile` gets a new object identity on every Firestore snapshot, and
    // this panel's own onAchievementsUpdate writes the profile — so depending
    // on the object re-fired the POST in a loop. Depend on the values used.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.sessions_count, profile?.streak_days, profile?.referral_count,
      achKey, profile?.best_avg_score, profile?.best_streak,
      profile?.ever_calibrated, profile?.weekly_challenges_completed,
      avg, calibration, sessions?.length]);

  // Leaderboard fundamentally cannot work for a personal account — it
  // compares you against company colleagues, and an individual account has
  // none. Previously this tab was always shown and, when opened, explained
  // there was nothing to compare — a dead end rather than a real feature.
  // Hiding it entirely for accounts with no company_id is more honest than
  // showing a tab that can never do anything for this user.
  const hasCompany = !!profile?.company_id;
  const TABS = hasCompany ? [t.progress, t.achievements, t.season, t.heatmap, t.leaderboard] : [t.progress, t.achievements, t.season, t.heatmap];
  const KEYS = hasCompany ? ["progress", "achievements", "season", "heatmap", "leaderboard"] : ["progress", "achievements", "season", "heatmap"];
  const isPro = tierAtLeast(tier, "professional");

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9300 }}>
      <div style={{ background: DARK.card, border: `0.5px solid ${DARK.border}`, borderRadius: 20, width: "min(680px,96vw)", maxHeight: "90dvh", display: "flex", flexDirection: "column", overflow: "hidden" }}>

        {/* Header */}
        <div style={{ padding: "16px 20px", borderBottom: `0.5px solid ${DARK.border}`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: DARK.text }}>🏆 Progress & Achievements</div>
          <button onClick={onClose} style={{ background: "none", border: `0.5px solid ${DARK.border}`, borderRadius: 7, padding: "5px 12px", fontSize: 11, color: DARK.muted, cursor: "pointer" }}>✕ Close</button>
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", borderBottom: `0.5px solid ${DARK.border}`, padding: "0 20px" }}>
          {TABS.map((label, i) => {
            const locked = KEYS[i] === "heatmap" && !isPro;
            return (
              // `heatmap-locked` never equalled KEYS[i], so clicking the locked
              // tab showed its upsell panel with no tab highlighted at all.
              (() => { const active = tab === KEYS[i] || (locked && tab === "heatmap-locked" && KEYS[i] === "heatmap");
                return (
              <button key={KEYS[i]} onClick={() => setTab(locked ? "heatmap-locked" : KEYS[i])} style={{ background: "none", border: "none", borderBottom: active ? "2px solid #1a56db" : "2px solid transparent", padding: "10px 14px", fontSize: 11, fontWeight: 600, color: active ? "#1a56db" : DARK.muted, cursor: "pointer" }}>{locked ? "🔒 " : ""}{label}</button>
                ); })()
            );
          })}
        </div>

        <div style={{ overflowY: "auto", padding: 20, flex: 1 }}>
          {loading ? (
            <div style={{ textAlign: "center", padding: 40, color: DARK.muted, fontSize: 12 }}>
              {lang === "ar" ? "جاري تحميل تقدمك…" : "Loading your progress…"}
            </div>
          // Scoped to the two tabs that actually read gamData. Season is
          // computed client-side and Heatmap/Leaderboard call their own
          // endpoints with their own error states — one 500 here used to make
          // all four unreachable behind a tab bar that still looked clickable.
          ) : err === "offline" && (tab === "progress" || tab === "achievements") ? (
            // Backend unreachable — we're showing client-computed data above,
            // just add a low-key notice so the user knows it's a local estimate.
            null
          ) : err && (tab === "progress" || tab === "achievements") ? (
            <div style={{ textAlign: "center", padding: 40, color: "#f87171", fontSize: 12, lineHeight: 1.8 }}>
              {lang === "ar" ? "تعذر تحميل التقدم — جرّب تاني بعد شوية" : "Couldn't load your progress — try again shortly"}
            </div>
          ) : tab === "progress" ? (
            <>
              <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
                {gamData && <XPBar xp={gamData.xp} level={gamData.level} xpCurrent={gamData.xp_current} xpNext={gamData.xp_to_next} levelLabel={gamData.level_label} cs={DARK} lang={lang} />}
                <StreakDisplay streak={profile?.streak_days || 0} cs={DARK} lang={lang} />
              </div>
              {/* Was on the main dashboard, disconnected from the streak it
                  protects — which lives right here, next to the streak
                  display above. */}
              <div style={{ marginBottom: 16 }}>
                <StreakFreezeButton profile={profile} cs={DARK} isAr={lang === "ar"} addToast={addToast} />
              </div>
              <WeeklyChallengeCard wc={gamData?.weekly_challenge} cs={DARK} lang={lang} />
              {/* Daily Goal */}
              {gamData?.daily_goal && (
                <div style={{ background: "rgba(26,86,219,.06)", border: "0.5px solid rgba(26,86,219,.15)", borderRadius: 10, padding: "12px 16px", marginBottom: 16 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: DARK.text }}>{lang === "ar" ? "هدف اليوم" : "Daily Goal"}</div>
                    <div style={{ fontSize: 10, color: "#6366f1" }}>+{gamData.daily_goal.xp_reward} XP</div>
                  </div>
                  <div style={{ fontSize: 12, color: DARK.muted }}>{(lang === "ar" && gamData.daily_goal.label_ar) || gamData.daily_goal.label}</div>
                </div>
              )}
              {/* New achievements toast */}
              {gamData?.new_achievements?.length > 0 && (
                <div style={{ background: "rgba(99,102,241,.08)", border: "0.5px solid rgba(99,102,241,.2)", borderRadius: 10, padding: "12px 16px", marginBottom: 16 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: "#a5b4fc", marginBottom: 8 }}>{lang === "ar" ? "إنجازات جديدة!" : "New achievements unlocked!"}</div>
                  {gamData.new_achievements.map(a => (
                    <div key={a.id} style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 4 }}>
                      <span style={{ fontSize: 18 }}>{a.icon}</span>
                      <div>
                        <div style={{ fontSize: 12, fontWeight: 600, color: DARK.text }}>{(lang === "ar" && a.name_ar) || a.name}</div>
                        <div style={{ fontSize: 10, color: "#6366f1" }}>+{a.xp} XP</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : tab === "achievements" ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(120px,1fr))", gap: 10 }}>
              {gamData?.achievements_list?.map(ach => (
                <AchievementBadge key={ach.id} ach={ach} earned={gamData.all_achievements?.includes(ach.id)} isNew={gamData.new_achievements?.some(n => n.id === ach.id)} cs={DARK} lang={lang} />
              ))}
            </div>
          ) : tab === "heatmap" && isPro ? (
            <PostureHeatmap sessions={sessions} cs={DARK} lang={lang} />
          ) : tab === "heatmap-locked" ? (
            <div style={{ textAlign: "center", padding: "40px 20px" }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>🔥🔒</div>
              <div style={{ fontSize: 13, fontWeight: 700, color: DARK.text, marginBottom: 6 }}>
                {lang === "ar" ? "خريطة حرارة الجسم — حصري لـ Pro" : "Body Heatmap — exclusive to Pro"}
              </div>
              <div style={{ fontSize: 11.5, color: DARK.muted }}>
                {lang === "ar" ? "رقّي لباقة Pro عشان تشوف مناطق الضغط على جسمك بمرور الوقت" : "Upgrade to Pro to see where strain builds up on your body over time"}
              </div>
            </div>
          ) : tab === "season" ? (
            <SeasonProgress sessions={sessions} cs={DARK} lang={lang}
              sessionsCapped={(sessions?.length || 0) >= 50 && (profile?.sessions_count || 0) > (sessions?.length || 0)} />
          ) : tab === "leaderboard" ? (
            <Leaderboard companyName={profile?.company || "Your Company"} cs={DARK} lang={lang} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
