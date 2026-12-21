/**
 * Posmoz — Invoices and usage.
 *
 * One page, in the app's light or dark theme (PanelKit): the plan and how long
 * it lasts, what was used this month against the plan's limits, and every
 * payment with a receipt to download.
 *
 * Usage is counted here from the person's own data, the same numbers the rest
 * of the app enforces: sessions from their session history, coach messages
 * from users/{uid}/ai_usage/{month} (what AICoach.jsx counts against), limits
 * from lib/plans.js and lib/tierQuality.js. The old page asked a Flask
 * endpoint (/billing/usage) that is not deployed, so its Usage tab was always
 * empty.
 */
import { useEffect, useMemo, useState } from "react";
import { Sparkles, CalendarDays, MessageSquare, Timer, FileDown, Receipt, CircleCheck, Clock3, CircleAlert } from "lucide-react";
import { PanelShell, Card, Button, Note, Skeleton, isLight, ACCENT, ACCENT_SOFT, usePanelKitCSS, themeOf } from "./ui/PanelKit.jsx";
import { BillingAPI } from "./services/api.js";
import { getUserSessions } from "./firebase.js";
import { PLAN_PRICES, planHighlights, FREE_SESSIONS, freeSessionsLeft } from "./lib/plans.js";
import { featureTier, qualityFor } from "./lib/tierQuality.js";
import { computeSessionStats, sessionDurationS } from "./lib/sessionStats.js";
import { sessionTimeMs } from "./lib/clinicalMetrics.js";
import { ONLINE_PAYMENT_LIVE, SALES_WHATSAPP_DISPLAY, activationPromise } from "./lib/salesWhatsapp.js";
import { downloadReceipt, planName } from "./lib/receiptPdf.js";

const LOC = (isAr) => (isAr ? "ar-EG-u-nu-latn" : "en-GB");
function toDate(ts) {
  if (!ts) return null;
  const d = ts?.toDate ? ts.toDate() : ts?.seconds ? new Date(ts.seconds * 1000) : new Date(ts);
  return Number.isNaN(d?.getTime?.()) ? null : d;
}
const fmtDate = (ts, isAr) => {
  const d = toDate(ts);
  return d ? d.toLocaleDateString(LOC(isAr), { day: "numeric", month: "short", year: "numeric" }) : "-";
};
const egp = (n, isAr) => (Number.isFinite(Number(n)) ? `${Number(n).toLocaleString("en-US")} ${isAr ? "جنيه" : "EGP"}` : "-");

function Meter({ cs, icon: Icon, label, used, limit, unit, isAr, note, plain }) {
  const unlimited = limit == null || limit < 0;
  const pct = unlimited ? 0 : limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  const light = isLight(cs);
  const bar = pct >= 100 ? "#dc2626" : pct >= 80 ? "#d97706" : ACCENT;
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "14px 0", borderTop: `1px solid ${cs.border}` }}>
      <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 9, flexShrink: 0, background: light ? ACCENT_SOFT : "rgba(96,165,250,.12)",
        display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
        <Icon size={17} color={light ? ACCENT : "#60a5fa"} strokeWidth={1.8} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600, color: cs.text }}>{label}</span>
          <span style={{ fontSize: 13.5, fontWeight: 700, color: cs.text, whiteSpace: "nowrap" }}>
            <bdi>{used}</bdi>
            <span style={{ color: cs.muted, fontWeight: 500 }}>
              {plain ? ` ${unit}` : unlimited ? (isAr ? ` ${unit} · بلا حد` : ` ${unit} · no limit`) : ` / ${limit} ${unit}`}
            </span>
          </span>
        </div>
        {!unlimited && (
          <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}
            style={{ height: 6, borderRadius: 99, background: cs.inp, marginTop: 8, overflow: "hidden" }}>
            <div style={{ width: `${pct}%`, height: "100%", background: bar, borderRadius: 99, transition: "width .4s ease" }} />
          </div>
        )}
        {note && <div style={{ fontSize: 12, color: cs.muted, marginTop: 6 }}>{note}</div>}
      </div>
    </div>
  );
}

function StatusChip({ status, isAr }) {
  const map = {
    confirmed: { Icon: CircleCheck, color: "#16a34a", en: "Paid", ar: "مدفوع" },
    pending: { Icon: Clock3, color: "#d97706", en: "Being checked", ar: "بنراجعه" },
    rejected: { Icon: CircleAlert, color: "#dc2626", en: "Not confirmed", ar: "متأكدش" },
    failed: { Icon: CircleAlert, color: "#dc2626", en: "Failed", ar: "فشل" },
  };
  const m = map[status] || map.pending;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, color: m.color,
      background: `${m.color}14`, borderRadius: 99, padding: "3px 9px", whiteSpace: "nowrap" }}>
      <m.Icon size={13} strokeWidth={2} aria-hidden="true" />{isAr ? m.ar : m.en}
    </span>
  );
}

export function BillingDashboard({ profile, user, cs: csIn, isAr, onClose, onUpgrade }) {
  usePanelKitCSS();
  const cs = themeOf(csIn);
  const uid = profile?.uid || user?.uid;
  const tier = featureTier(profile?.tier);
  const paid = tier === "basic" || tier === "professional" || tier === "elite";
  const trial = !!profile?.is_trial;

  const [payments, setPayments] = useState(null);
  const [payErr, setPayErr] = useState(false);
  const [sessions, setSessions] = useState(null);
  const [coachUsed, setCoachUsed] = useState(null);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");

  useEffect(() => {
    BillingAPI.payments()
      .then((d) => setPayments(d?.payments || []))
      .catch(() => { setPayments([]); setPayErr(true); });
  }, []);

  useEffect(() => {
    if (!uid) { setSessions([]); setCoachUsed(0); return; }
    getUserSessions(uid).then(setSessions).catch(() => setSessions([]));
    const month = new Date().toISOString().slice(0, 7);
    import("./firebase.js").then(({ db, doc, getDoc }) =>
      getDoc(doc(db, "users", uid, "ai_usage", month))
        .then((snap) => setCoachUsed(snap.exists() ? snap.data()?.coach_messages || 0 : 0))
        .catch(() => setCoachUsed(0)),
    ).catch(() => setCoachUsed(0));
  }, [uid]);

  const stats = useMemo(() => (sessions ? computeSessionStats(sessions) : null), [sessions]);
  const monthMinutes = useMemo(() => {
    if (!stats) return 0;
    const d = new Date();
    const month0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const secs = stats.sorted
      .filter((s) => sessionTimeMs(s) >= month0)
      .reduce((a, s) => a + sessionDurationS(s), 0);
    return Math.round(secs / 60);
  }, [stats]);

  const exp = toDate(profile?.tier_expires);
  const freeLeft = trial ? freeSessionsLeft(profile) : null;
  const price = paid ? PLAN_PRICES[tier]?.egp_monthly : null;
  const coachLimit = qualityFor(profile?.tier)?.aiCoach?.monthlyLimit;
  const monthName = new Date().toLocaleDateString(LOC(isAr), { month: "long", year: "numeric" });

  const showToast = (m) => { setToast(m); setTimeout(() => setToast(""), 3200); };
  const receipt = async (p) => {
    const key = p.ref_code || p.id;
    setBusy(key);
    try {
      await downloadReceipt(p, { isAr, email: profile?.email || user?.email || "", name: profile?.name || user?.displayName || "" });
    } catch {
      showToast(isAr ? "معرفناش نعمل الإيصال، جرّب تاني" : "Could not make the receipt. Try again.");
    } finally { setBusy(""); }
  };

  const planTitle = trial ? (isAr ? "تجربة مجانية" : "Free trial") : paid ? planName(tier) : (isAr ? "بدون باقة" : "No plan");
  const statusLine = trial
    ? (freeLeft != null
        ? (isAr ? `باقي ${freeLeft} من ${FREE_SESSIONS} جلسات مجانية` : `${freeLeft} of ${FREE_SESSIONS} free sessions left`)
        : (isAr ? "تجربة مجانية" : "Free trial"))
    : paid
      ? (exp ? (isAr ? `مفعّلة لحد ${fmtDate(exp, true)}` : `Active until ${fmtDate(exp, false)}`) : (isAr ? "مفعّلة" : "Active"))
      : (isAr ? "مفيش باقة مفعّلة" : "No active plan");
  const good = paid && !trial;
  const acc = isLight(cs) ? ACCENT : "#60a5fa";

  return (
    <PanelShell cs={cs} isAr={isAr} onBack={onClose} width={820}
      title={isAr ? "الفواتير والاستخدام" : "Invoices and usage"}
      subtitle={profile?.email || user?.email || ""}>

      {/* Plan */}
      <Card cs={cs} pad="0">
        <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "18px 20px", flexWrap: "wrap" }}>
          <span aria-hidden="true" style={{ width: 46, height: 46, borderRadius: 12, flexShrink: 0, background: isLight(cs) ? ACCENT_SOFT : "rgba(96,165,250,.12)",
            display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            <Sparkles size={21} color={acc} strokeWidth={1.8} />
          </span>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 20, fontWeight: 800, color: cs.text }}>{planTitle}</span>
              {price && !trial && <span style={{ fontSize: 13.5, color: cs.muted }}>{isAr ? `${price} جنيه / شهر` : `${price} EGP / month`}</span>}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, fontSize: 13, fontWeight: 600, color: good ? "#16a34a" : cs.muted }}>
              <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 99, background: good ? "#16a34a" : "#d97706" }} />
              {statusLine}
            </div>
          </div>
          <Button cs={cs} kind="primary" onClick={() => onUpgrade?.()}>
            {good ? (isAr ? "تغيير الباقة" : "Change plan") : (isAr ? "اختر باقة" : "Choose a plan")}
          </Button>
        </div>
        {paid && (
          <div style={{ padding: "12px 20px", borderTop: `1px solid ${cs.border}`, background: cs.inp, fontSize: 12.5, color: cs.muted, lineHeight: 1.6,
            borderRadius: "0 0 14px 14px" }}>
            {planHighlights(tier, isAr).slice(0, 4).join(" · ")}
          </div>
        )}
      </Card>

      {/* Usage */}
      <Card cs={cs} title={isAr ? "استخدامك الشهر ده" : "Your usage this month"} sub={monthName}>
        {!stats || coachUsed == null ? (
          <Skeleton cs={cs} heights={[52, 52, 52]} />
        ) : (
          <div style={{ marginTop: -4 }}>
            <Meter cs={cs} isAr={isAr} icon={CalendarDays}
              label={trial ? (isAr ? "الجلسات المجانية" : "Free sessions") : (isAr ? "الجلسات" : "Sessions")}
              used={trial && freeLeft != null ? FREE_SESSIONS - freeLeft : stats.monthCount}
              limit={trial && freeLeft != null ? FREE_SESSIONS : -1}
              unit={isAr ? "جلسة" : "sessions"} />
            <Meter cs={cs} isAr={isAr} icon={MessageSquare}
              label={isAr ? "رسائل Posmoz Coach" : "Posmoz Coach messages"}
              used={coachUsed} limit={coachLimit}
              unit={isAr ? "رسالة" : "messages"}
              note={coachLimit > 0 && coachUsed >= coachLimit ? (isAr ? "وصلت لحد باقتك الشهر ده، وبيرجع أول الشهر الجاي." : "You have reached this month's limit. It resets on the 1st.") : null} />
            <Meter cs={cs} isAr={isAr} icon={Timer}
              label={isAr ? "وقت القياس" : "Time measured"}
              used={monthMinutes} limit={-1} plain unit={isAr ? "دقيقة" : "min"} />
          </div>
        )}
      </Card>

      {/* Payments */}
      <Card cs={cs} title={isAr ? "المدفوعات والإيصالات" : "Payments and receipts"}
        sub={isAr ? "كل دفعة اتأكدت ليها إيصال PDF تقدر تنزّله." : "Every confirmed payment has a PDF receipt you can download."}>
        {payments == null ? (
          <Skeleton cs={cs} heights={[56, 56]} />
        ) : payments.length === 0 ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "22px 10px 8px", gap: 8 }}>
            <span aria-hidden="true" style={{ width: 44, height: 44, borderRadius: 12, background: cs.inp, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Receipt size={21} color={cs.muted} strokeWidth={1.8} />
            </span>
            <div style={{ fontSize: 14, fontWeight: 700, color: cs.text }}>
              {payErr ? (isAr ? "معرفناش نجيب مدفوعاتك دلوقتي" : "We could not load your payments right now") : (isAr ? "مفيش مدفوعات لسه" : "No payments yet")}
            </div>
            <div style={{ fontSize: 12.5, color: cs.muted, maxWidth: 380, lineHeight: 1.6 }}>
              {payErr
                ? (isAr ? "جرّب تفتح الصفحة تاني بعد شوية." : "Try opening this page again in a little while.")
                : (isAr ? "أول ما تدفع ونأكد الدفعة، هتلاقي الإيصال هنا." : "Once you pay and we confirm it, the receipt shows here.")}
            </div>
          </div>
        ) : (
          <div style={{ marginTop: -4 }}>
            {payments.map((p, i) => {
              const key = p.ref_code || p.id || i;
              return (
                <div key={key} style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 0", borderTop: `1px solid ${cs.border}`, flexWrap: "wrap" }}>
                  <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, color: cs.text }}>
                      {isAr ? `باقة ${planName(p.tier)}` : `${planName(p.tier)} plan`}
                      <span style={{ color: cs.muted, fontWeight: 500 }}>
                        {" · "}{p.billing_cycle === "yearly" ? (isAr ? "سنوي" : "yearly") : (isAr ? "شهري" : "monthly")}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: cs.muted, marginTop: 2 }}>
                      {fmtDate(p.created_at || p.paid_at, isAr)}{p.payment_method_name ? ` · ${p.payment_method_name}` : ""}
                    </div>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: cs.text, minWidth: 90, textAlign: isAr ? "left" : "right" }}>
                    <bdi>{egp(p.amount, isAr)}</bdi>
                  </div>
                  <div style={{ minWidth: 110 }}><StatusChip status={p.status} isAr={isAr} /></div>
                  <div style={{ minWidth: 112, display: "flex", justifyContent: "flex-end" }}>
                    {p.status === "confirmed" ? (
                      <Button cs={cs} disabled={busy === key} onClick={() => receipt(p)}
                        style={{ minHeight: 34, padding: "4px 12px", fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <FileDown size={14} strokeWidth={1.9} aria-hidden="true" />
                        {busy === key ? (isAr ? "بنجهّزه..." : "Preparing...") : (isAr ? "الإيصال" : "Receipt")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {!ONLINE_PAYMENT_LIVE && (
          <div style={{ marginTop: 12 }}>
            <Note cs={cs}>
              {isAr
                ? `الدفع دلوقتي عن طريق واتساب على ${SALES_WHATSAPP_DISPLAY}. ${activationPromise(true)}`
                : `Payment is through WhatsApp on ${SALES_WHATSAPP_DISPLAY} for now. ${activationPromise(false)}`}
            </Note>
          </div>
        )}
      </Card>

      {toast && (
        <div role="status" style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", zIndex: 3000,
          background: cs.text, color: cs.bg, padding: "10px 16px", borderRadius: 10, fontSize: 13, fontWeight: 600 }}>{toast}</div>
      )}
    </PanelShell>
  );
}

export default BillingDashboard;
