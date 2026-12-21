/**
 * plans.js — the one place that says what each individual plan costs and
 * what it includes. The pricing page, the landing page, Billing, the trial
 * page and the in-app gates all read from here; backend.py and the Kashier
 * handler keep the same numbers, and tests/test_pricing_consistency.py fails
 * if any of them drift.
 *
 * Prices (raised 19 Dec 2026 on the founder's call that 79 EGP read as too
 * cheap for a health tool; see docs/PRICING.md):
 *   Egypt  149 / 249 / 399 EGP a month. Elite stays under one physiotherapy
 *          visit in Cairo (Vezeeta, median examination fee 400 EGP).
 *   Global $5.99 / $9.99 / $14.99. Posture Pal is $6.99, Zen up to $8.99.
 *   Yearly = 10 months (two months free).
 *
 * Features are gated by level with canUse(tier, feature); the level ladder
 * itself is tierQuality.js (standard < basic < professional < elite).
 */
import { tierAtLeast } from "./tierQuality.js";

/** Lowest plan level that includes each gated feature. */
export const FEATURE_LEVEL = Object.freeze({
  session_pdf: "basic",
  symptom_log: "basic",
  side_check: "professional",
  compare: "professional",
  ai_analysis: "professional",
  voice_coach: "professional",
  progress_pdf: "professional",
  physio_pdf: "professional",
  partner_seat: "professional",
  ai_forecast: "elite",
  dna_report: "elite",
  share_link: "elite",
});

export function canUse(tier, feature) {
  const level = FEATURE_LEVEL[feature];
  return level ? tierAtLeast(tier, level) : true;
}

export const PLAN_PRICES = Object.freeze({
  basic:        { egp_monthly: 149, egp_yearly: 1490, usd_monthly: 5.99,  usd_yearly: 59.99 },
  professional: { egp_monthly: 249, egp_yearly: 2490, usd_monthly: 9.99,  usd_yearly: 99.99 },
  elite:        { egp_monthly: 399, egp_yearly: 3990, usd_monthly: 14.99, usd_yearly: 149.99 },
});

/** Coach messages a month per plan (-1 = no limit), as tierQuality.js / backend enforce. */
export const COACH_LIMIT = Object.freeze({ basic: 10, professional: 30, elite: -1 });

/**
 * One row per feature, for the plan cards and the comparison table.
 * plan: the lowest plan that has it. value: per-plan text where it differs.
 */
export const FEATURES = [
  { id: "sessions", plan: "basic",
    en: "Unlimited live sessions with posture alerts", ar: "جلسات مباشرة بلا حد مع تنبيهات الوضعية",
    noteEn: "Slouching, head down and screen distance, from your laptop camera", noteAr: "الانحناء ونزول الرأس والمسافة من الشاشة، بكاميرا اللابتوب" },
  { id: "setup", plan: "basic",
    en: "Desk setup guide and camera checks", ar: "دليل إعداد المكتب وفحص الكاميرا",
    noteEn: "Six checks before each session and again after a pause", noteAr: "6 فحوصات قبل كل جلسة وبعد كل إيقاف مؤقت" },
  { id: "history", plan: "basic",
    en: "Session history and analytics", ar: "سجل الجلسات والتحليلات" },
  { id: "session_pdf", plan: "basic",
    en: "Session PDF report", ar: "تقرير PDF لكل جلسة" },
  { id: "symptom_log", plan: "basic",
    en: "Symptom log", ar: "سجل الأعراض",
    noteEn: "Note neck or back pain and see if it follows your sitting", noteAr: "سجّل ألم الرقبة أو الظهر وشوف هل له علاقة بقعدتك" },
  { id: "coach", plan: "basic",
    en: "Posmoz Coach", ar: "Posmoz Coach",
    value: { basic: { en: "10 messages a month", ar: "10 رسائل في الشهر" },
             professional: { en: "30 messages a month", ar: "30 رسالة في الشهر" },
             elite: { en: "No monthly limit", ar: "بلا حد شهري" } } },
  { id: "side_check", plan: "professional",
    en: "Side check: measure your neck angle", ar: "Side check: قياس زاوية الرقبة",
    noteEn: "The craniovertebral angle from a side photo, a measure physiotherapists use", noteAr: "زاوية CVA من صورة جانبية، وهي قياس يستخدمه أخصائيو العلاج الطبيعي" },
  { id: "compare", plan: "professional",
    en: "Compare sessions", ar: "مقارنة الجلسات" },
  { id: "voice_coach", plan: "professional",
    en: "Voice coach during sessions", ar: "مدرب صوتي أثناء الجلسة",
    noteEn: "Spoken cues, also while you work in another window", noteAr: "تنبيه بالصوت حتى وانت شغال في نافذة تانية" },
  { id: "ai_analysis", plan: "professional",
    en: "AI analysis of your sessions", ar: "تحليل AI لجلساتك" },
  { id: "progress_pdf", plan: "professional",
    en: "Progress and comparison PDF reports", ar: "تقارير PDF للتقدم والمقارنة" },
  { id: "physio_pdf", plan: "professional",
    en: "Report for your physiotherapist", ar: "تقرير لأخصائي العلاج الطبيعي" },
  { id: "partner_seat", plan: "professional",
    en: "One extra account for a partner", ar: "حساب إضافي لشريك أو فرد من الأسرة" },
  { id: "ai_forecast", plan: "elite",
    en: "AI forecast", ar: "توقعات AI",
    noteEn: "Where your score is heading and the patterns that repeat", noteAr: "اتجاه نتيجتك والأنماط اللي بتتكرر" },
  { id: "dna_report", plan: "elite",
    en: "Posture DNA report", ar: "تقرير بصمة الوضعية",
    noteEn: "Your patterns across 90 days", noteAr: "أنماطك على مدى 90 يوماً" },
  { id: "share_link", plan: "elite",
    en: "Shareable report links", ar: "روابط مشاركة للتقارير" },
];

const ORDER = { basic: 1, professional: 2, elite: 3 };
export const planHas = (planId, feature) => ORDER[planId] >= ORDER[feature.plan];

export const PLANS = [
  { id: "basic", name: { en: "Basic", ar: "Basic" },
    forWho: { en: "Build the habit at your desk", ar: "لبناء عادة جلوس صحيحة على المكتب" } },
  { id: "professional", name: { en: "Pro", ar: "Pro" }, recommended: true,
    forWho: { en: "Measure your neck angle, hear the coach, follow your progress", ar: "لقياس زاوية الرقبة ومدرب صوتي ومتابعة التقدم" } },
  { id: "elite", name: { en: "Elite", ar: "Elite" },
    forWho: { en: "Everything, with forecasts and the deepest reports", ar: "كل المزايا مع التوقعات وأعمق التقارير" } },
].map(p => ({ ...p, price: PLAN_PRICES[p.id] }));

/** Short feature list for a card: what this plan adds over the one below it. */
export function planHighlights(planId, isAr) {
  const L = isAr ? "ar" : "en";
  return FEATURES.filter(f => f.plan === planId || (f.value && f.value[planId] && f.plan !== planId))
    .map(f => (f.value?.[planId] ? `${f[L]}: ${f.value[planId][L]}` : f[L]));
}

/**
 * The referral program promises an EGP credit, but subscriptions are paid by
 * hand over WhatsApp, so nothing can apply that credit yet. Hidden until online
 * payment is live (decision 2026-12-20). The backend keeps tracking ?ref= links.
 */
export const REFERRAL_OPEN = false;

/**
 * New accounts start with this many full sessions (Pro features), with no card
 * and no time limit, then choose a plan (founder's call, 21 Dec 2026, so people
 * can try Posmoz before paying). Accounts made before this keep their 7-day
 * trial, which still ends on its date.
 */
export const FREE_SESSIONS = 5;

/** Free sessions left, or null when the account is not on the session trial (paid, or an older 7-day trial). */
export function freeSessionsLeft(profile) {
  if (!profile?.is_trial || profile?.trial_expires_at) return null;
  return Math.max(0, FREE_SESSIONS - (Number(profile.sessions_count) || 0));
}

/** True once a trial is over: the 5 sessions are used, or an older 7-day trial has passed its date. */
export function trialIsOver(profile, now = Date.now()) {
  if (!profile?.is_trial) return false;
  const exp = profile.trial_expires_at;
  if (exp) {
    const t = exp.toDate?.()?.getTime?.() ?? (exp instanceof Date ? exp.getTime() : new Date(exp).getTime());
    return Number.isFinite(t) ? now > t : true;
  }
  return (Number(profile.sessions_count) || 0) >= FREE_SESSIONS;
}
