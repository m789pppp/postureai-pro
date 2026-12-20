/**
 * LegalCompliance.jsx — Posmoz Phase 14
 * Cookie consent banner, ToS, Privacy Policy, DPA — GDPR/CCPA compliant
 */
import { useState, useEffect } from "react";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";

// legal@ and privacy@posmoz.com had no DNS behind them, so these links
// bounced. Same inbox as every other contact link until a domain is set up.
const CONTACT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || "m789pppp@gmail.com";

const COOKIE_KEY = "posmoz_cookie_consent_v1";

// ── Consent read helper (used by main.jsx to gate analytics init) ──
export function getStoredConsent() {
  try {
    const raw = localStorage.getItem(COOKIE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function hasAnalyticsConsent() {
  return getStoredConsent()?.analytics === true;
}

function persistConsent(consent) {
  try { localStorage.setItem(COOKIE_KEY, JSON.stringify(consent)); } catch (e) {}
  // Let main.jsx (already loaded, banner shows after boot) react immediately
  // instead of only taking effect on next page load.
  try { window.dispatchEvent(new CustomEvent("posmoz-consent-updated", { detail: consent })); } catch (e) {}
}

// ── Cookie Consent Banner ───────────────────────────────────────
// Where the banner may appear: the public marketing pages only. On the sign-in
// and sign-up screens and inside the app it covered the form a visitor came
// to use, on the very first visit (owner's report, 20 Dec 2026). Analytics
// stay off until someone answers, so not asking there costs nothing.
const MARKETING_PATHS = new Set(["/", "/pricing", "/faq"]);
const MARKETING_HASHES = new Set(["", "landing", "features", "casestudies", "how", "faq", "pricing", "schools"]);
function onMarketingPage() {
  try {
    const path = window.location.pathname.replace(/\/+$/, "") || "/";
    if (!MARKETING_PATHS.has(path)) return false;
    if (path !== "/") return true;
    if (new URLSearchParams(window.location.search).get("try")) return false;
    const h = (window.location.hash || "").replace(/^#\/?/, "");
    return MARKETING_HASHES.has(h);
  } catch { return false; }
}

export function CookieConsent({ cs }) {
  const [answered, setAnswered] = useState(() => {
    try { return !!localStorage.getItem(COOKIE_KEY); } catch { return true; }
  });
  const [here, setHere] = useState(onMarketingPage);
  // Not on first paint: the visitor sees the page first. The card comes after
  // a short wait or the first scroll, whichever is sooner.
  const [ready, setReady] = useState(false);
  const [detail, setDetail] = useState(false);
  const [prefs, setPrefs]   = useState({ necessary: true, analytics: false, marketing: false });
  const [showPrivacy, setShowPrivacy] = useState(false);
  // Follows the page's language: the <html lang> the page sets, else the saved choice.
  const readAr = () => {
    try { return (document.documentElement.lang || localStorage.getItem("lang") || "") === "ar"; } catch { return false; }
  };
  const [ar, setAr] = useState(readAr);

  useEffect(() => {
    const mo = new MutationObserver(() => setAr(readAr()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "dir"] });
    const onNav = () => setHere(onMarketingPage());
    window.addEventListener("hashchange", onNav);
    window.addEventListener("popstate", onNav);
    const show = () => setReady(true);
    const t = setTimeout(show, 4000);
    window.addEventListener("scroll", show, { once: true, passive: true });
    return () => {
      mo.disconnect();
      window.removeEventListener("hashchange", onNav);
      window.removeEventListener("popstate", onNav);
      window.removeEventListener("scroll", show);
      clearTimeout(t);
    };
  }, []);

  const finish = (consent) => { persistConsent({ ...consent, ts: Date.now() }); setAnswered(true); };
  const acceptAll      = () => finish({ necessary: true, analytics: true, marketing: true });
  const acceptSelected = () => finish({ ...prefs });
  const rejectAll      = () => finish({ necessary: true, analytics: false, marketing: false });

  if (answered || !here || !ready) return null;

  const text = cs?.text || "#e8f0ff";
  const dim  = cs?.textDim || "#94a3b8";
  const side = ar ? { right: 16 } : { left: 16 };
  return (
    <div dir={ar ? "rtl" : "ltr"} role="region" aria-label={ar ? "ملفات تعريف الارتباط" : "Cookies"}
      style={{ position: "fixed", bottom: 16, ...side, zIndex: 9999, width: "min(340px, calc(100vw - 32px))",
        background: cs?.card || "rgba(15,23,42,.97)", borderRadius: 14, padding: "14px 16px",
        border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 30px rgba(0,0,0,0.35)",
        fontFamily: "'IBM Plex Sans Arabic','Segoe UI',system-ui,sans-serif" }}>
      <p style={{ fontSize: 12.5, color: dim, margin: "0 0 10px", lineHeight: 1.6 }}>
        {ar ? "نستخدم ملفات تعريف الارتباط لفهم الاستخدام. " : "We use cookies to understand usage. "}
        <button onClick={() => setShowPrivacy(true)} style={{ background: "none", border: "none", padding: 0, color: "#60a5fa", textDecoration: "underline", cursor: "pointer", font: "inherit" }}>{ar ? "سياسة الخصوصية" : "Privacy policy"}</button>
      </p>
      {showPrivacy && <LegalModal doc="privacy" cs={cs} onClose={() => setShowPrivacy(false)} />}

      {detail && (
        <div style={{ marginBottom: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          {[
            { key: "necessary", label: ar ? "ضرورية" : "Necessary", desc: ar ? "تسجيل الدخول والأمان، تعمل دائمًا" : "Sign-in and security, always on", locked: true },
            { key: "analytics", label: ar ? "تحليلات" : "Analytics", desc: ar ? "إحصاءات الاستخدام وتتبع الأخطاء" : "Usage stats and error tracking" },
            { key: "marketing", label: ar ? "تسويق" : "Marketing", desc: ar ? "تتبع الإحالات" : "Referral tracking" },
          ].map(cat => {
            const on = prefs[cat.key] || cat.locked;
            return (
              <button key={cat.key} type="button" role="switch" aria-checked={on} disabled={cat.locked}
                onClick={() => setPrefs(p => ({ ...p, [cat.key]: !p[cat.key] }))}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "7px 10px",
                  background: "rgba(255,255,255,0.04)", border: "none", borderRadius: 8, cursor: cat.locked ? "default" : "pointer",
                  textAlign: "start", font: "inherit" }}>
                <span>
                  <span style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: text }}>{cat.label}</span>
                  <span style={{ display: "block", fontSize: 11, color: dim }}>{cat.desc}</span>
                </span>
                <span aria-hidden="true" style={{ width: 34, height: 19, borderRadius: 10, background: on ? "#0f766e" : "rgba(255,255,255,0.15)",
                  position: "relative", flexShrink: 0, opacity: cat.locked ? 0.6 : 1 }}>
                  <span style={{ position: "absolute", top: 2.5, insetInlineStart: on ? 17 : 3, width: 14, height: 14, borderRadius: "50%", background: "#fff", transition: "inset-inline-start .2s" }} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <button onClick={detail ? acceptSelected : acceptAll} style={{ background: "#0f766e", border: "none", color: "#fff", borderRadius: 8, padding: "7px 14px", cursor: "pointer", fontWeight: 700, fontSize: 12.5, fontFamily: "inherit" }}>
          {detail ? (ar ? "حفظ" : "Save") : (ar ? "موافق" : "Accept")}
        </button>
        <button onClick={rejectAll} style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.15)", color: dim, borderRadius: 8, padding: "7px 12px", cursor: "pointer", fontSize: 12.5, fontFamily: "inherit" }}>
          {ar ? "رفض" : "Decline"}
        </button>
        <button onClick={() => setDetail(p => !p)} style={{ background: "transparent", border: "none", color: dim, cursor: "pointer", fontSize: 12, marginInlineStart: "auto", textDecoration: "underline", fontFamily: "inherit" }}>
          {detail ? (ar ? "إخفاء" : "Hide") : (ar ? "تخصيص" : "Options")}
        </button>
      </div>
    </div>
  );
}

// ── Legal Modal (ToS / Privacy / DPA) ──────────────────────────
export function LegalModal({ doc, cs, onClose }) {
  useBodyScrollLock();
  const docs = {
    tos: {
      title: "Terms of Service",
      lastUpdated: "2026-06-01",
      sections: [
        { heading: "1. Acceptance", body: "By accessing or using Posmoz, you agree to be bound by these Terms. If you do not agree, do not use the Service." },
        { heading: "2. Service Description", body: "Posmoz provides AI-powered posture analysis via camera, health reporting, and related enterprise tools. The Service is not a medical device and does not provide medical advice." },
        { heading: "3. Account Obligations", body: "You are responsible for maintaining the security of your account credentials. You agree not to share your login or API keys with unauthorised parties." },
        { heading: "4. Acceptable Use", body: "You may not use the Service to: (a) violate laws; (b) infringe IP rights; (c) transmit malware; (d) reverse-engineer proprietary models; (e) scrape data without authorisation." },
        { heading: "5. Data & Privacy", body: "Camera frames are processed in-memory and never stored on our servers. Session scores and metadata are stored per our Privacy Policy. You retain ownership of your data and may export or delete it at any time." },
        { heading: "6. Billing", body: "Subscriptions are billed monthly or annually at the price shown before you pay. There are no usage or overage charges. Today a subscription is activated over WhatsApp and paid by bank transfer, Vodafone Cash or InstaPay. Payments are final except as described in our Refund Policy." },
        { heading: "7. Uptime & Availability", body: "The Service is provided on a commercially reasonable, best-effort basis. We do not currently offer a contractual uptime guarantee or automatic service credits on self-serve plans. A specific availability commitment, with agreed remedies, can be negotiated as part of an Enterprise agreement. Posture analysis itself runs in your browser and continues to work during a backend outage; only syncing, reports and dashboards are affected." },
        { heading: "8. IP Rights", body: "Posmoz owns all IP in the Service. We grant you a limited, non-exclusive licence to use the Service per your plan. Nothing here transfers ownership of our models or code." },
        { heading: "9. Limitation of Liability", body: "To the maximum extent permitted by law, Posmoz is not liable for indirect, incidental, or consequential damages. Our total liability shall not exceed the fees paid in the 3 months preceding the claim." },
        { heading: "10. Governing Law", body: "These Terms are governed by the laws of England and Wales. Disputes shall be resolved in the courts of London, UK." },
        { heading: "11. Changes", body: "We may update these Terms with 30 days' notice. Continued use after the effective date constitutes acceptance." },
      ],
    },
    privacy: {
      title: "Privacy Policy",
      lastUpdated: "2026-06-01",
      sections: [
        { heading: "1. Data We Collect", body: "Email, name, company (on signup). Session metadata: posture scores, timestamps, device type. Usage analytics: page views, feature clicks. Payment: we receive a transfer reference for your subscription; we never collect or store card numbers." },
        { heading: "2. Camera & Biometric Data", body: "Video frames are processed locally in your browser using MediaPipe, which is served from our own domain so the analysis works without contacting any third party. Frames are not stored — not on your device, not on our servers — and no image of you is written to your session history. Only the derived score (a number 0-100) and anonymised keypoint measurements are sent. One exception, stated plainly: if the on-device model cannot load at all (an unsupported browser, or a network that blocks it), the app asks whether to continue with server-side analysis, which does send frames for processing. They are analysed in memory and discarded, never stored, and you can decline and stop instead." },
        { heading: "3. How We Use Data", body: "To provide the Service; improve AI models (aggregate only, never individual frames); send reports and alerts you configure; process billing; comply with legal obligations." },
        { heading: "4. Data Sharing", body: "We share data only with the services that run Posmoz: Google Firebase (account and session data), Vercel (hosting), the AI providers that write coach replies and reports (Google Gemini and Groq, which receive your posture numbers and your messages, never video), our email provider (Resend or SendGrid), Sentry (error logs) and PostHog (usage analytics), and your employer if you use a company plan. We never sell personal data." },
        { heading: "5. Data Retention", body: "Camera frames: never stored, and no image of you is written to your session history. Session data (scores and angle measurements) is kept for as long as your account exists — we do not currently run an automatic purge after a fixed period, and we would rather say so than state a schedule we do not enforce. Payment records are kept for 10 years as required by law. You can download everything we hold about you, or delete your account and all of its data, at any time from Settings — deletion is immediate and irreversible. For time-boxed pilots and research deployments we agree a deletion date in advance and delete on it." },
        { heading: "6. Your Rights (GDPR)", body: `Right to access, rectify, erase, restrict, portability, and object. You can export or delete your data yourself in Settings, or email ${CONTACT_EMAIL}. We respond within 30 days.` },
        { heading: "7. CCPA Rights", body: `California residents may opt out of sale of personal information (we don't sell), request disclosure, and request deletion. Email ${CONTACT_EMAIL}.` },
        { heading: "8. Cookies", body: "We use necessary cookies (session), analytics cookies (with consent), and no third-party advertising cookies. Manage preferences via the cookie banner." },
        { heading: "9. Security", body: "Data is encrypted in transit (TLS 1.2 or newer) and at rest (AES-256) by our infrastructure provider, Google Cloud / Firebase. Access is restricted by role-based access control. We are not currently SOC 2 or ISO 27001 certified and do not claim to be; enterprise customers can request our security questionnaire responses." },
        { heading: "10. Contact", body: `Data Controller: Posmoz. Privacy and data-protection requests: ${CONTACT_EMAIL}.` },
      ],
    },
    refund: {
      title: "Refund Policy",
      lastUpdated: "2026-08-24",
      sections: [
        { heading: "1. General Policy", body: "All subscription payments are final and non-refundable, except in the exceptional circumstances described below. By subscribing, you acknowledge and accept this policy." },
        { heading: "2. Exceptional Cases", body: "A refund may be issued at our discretion where: (a) a technical failure on our side prevented you from accessing the Service you paid for and the issue could not be resolved within a reasonable time; (b) you were charged in error (e.g. duplicate charge, incorrect amount, or a charge after a subscription was already cancelled); or (c) applicable consumer-protection law in your country grants you a mandatory refund right we cannot contractually waive." },
        { heading: "3. What Is Not Covered", body: "Refunds are not provided for change of mind, underuse or non-use of the Service, dissatisfaction with AI accuracy or results, or cancelling partway through a billing period — cancellation stops future renewals but does not refund the current period." },
        { heading: "4. How to Request", body: `Email ${CONTACT_EMAIL} with your account email, payment reference, and the reason for your request within 14 days of the charge. We aim to respond within 3 business days.` },
        { heading: "5. Processing", body: "Approved refunds are returned to the original payment method within 5–10 business days, subject to your payment provider's own processing times." },
        { heading: "6. Enterprise & Custom Contracts", body: "Enterprise agreements with a separately negotiated order form are governed by the refund/termination terms in that order form where they conflict with this policy." },
      ],
    },
    dpa: {
      title: "Data Processing Agreement",
      lastUpdated: "2026-06-01",
      sections: [
        { heading: "1. Parties", body: "This DPA is between Posmoz ('Processor') and the Customer ('Controller'). It supplements the main Terms of Service." },
        { heading: "2. Subject Matter", body: "Posmoz processes personal data on behalf of the Customer solely to provide the Service described in the Terms of Service." },        { heading: "3. Categories of Data", body: "Employee names and emails; posture session scores; usage metadata. Special category data (health-related scores) is processed under Article 9(2)(b) GDPR (employment context)." },
        { heading: "4. Customer Obligations", body: "The Customer warrants it has lawful basis to provide employee data; has informed employees of processing; has obtained necessary consents where required." },
        { heading: "5. Posmoz Obligations", body: "Process data only on documented Customer instructions; ensure personnel are bound by confidentiality; implement Article 32 security measures; assist with DSAR requests within 5 business days." },
        { heading: "6. Sub-processors", body: "Current sub-processors: Google Firebase (database), Vercel (hosting), Google Gemini and Groq (AI text), Resend or SendGrid (email), Sentry (error logs), PostHog (usage analytics). 30 days' notice given for changes." },
        { heading: "7. International Transfers", body: "Some of these providers process data outside the country you live in. Where a provider offers Standard Contractual Clauses, they apply. The storage region is the one set for the Posmoz Firebase project." },
        { heading: "8. Data Breach", body: "Posmoz will notify the Customer within 72 hours of becoming aware of a personal data breach, with information per Article 33(3) GDPR." },
        { heading: "9. Deletion", body: "On termination, Posmoz will delete or return all personal data within 30 days, unless retention is required by law." },
        { heading: "10. Audit", body: "Posmoz will provide information necessary to demonstrate compliance and allow Customer audits (or third-party auditor) with 30 days' notice, at Customer's cost." },
      ],
    },
  };

  const content = docs[doc];
  if (!content) return null;

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 3000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: cs?.card || "#1e293b", borderRadius: 20, width: "100%", maxWidth: 760, height: "88dvh", display: "flex", flexDirection: "column", overflow: "hidden", border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 32px 80px rgba(0,0,0,0.5)" }}>
        <div style={{ padding: "20px 28px", borderBottom: "1px solid rgba(255,255,255,0.08)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 20, color: cs?.text || "#fff" }}>{content.title}</div>
            <div style={{ fontSize: 12, color: cs?.textDim || "#94a3b8", marginTop: 3 }}>Last updated: {content.lastUpdated} · Posmoz</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => window.print?.()} style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)", color: cs?.textDim || "#94a3b8", borderRadius: 9, padding: "7px 14px", cursor: "pointer", fontSize: 12 }}>🖨 Print</button>
            <button onClick={onClose} style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)", color: cs?.text || "#fff", borderRadius: 9, padding: "7px 14px", cursor: "pointer", fontSize: 13 }} aria-label="Close">✕</button>
          </div>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "24px 32px" }}>
          {content.sections.map((s, i) => (
            <div key={i} style={{ marginBottom: 22 }}>
              <div style={{ fontWeight: 700, color: cs?.text || "#fff", fontSize: 14, marginBottom: 6 }}>{s.heading}</div>
              <p style={{ fontSize: 13, color: cs?.textDim || "#94a3b8", lineHeight: 1.7, margin: 0 }}>{s.body}</p>
            </div>
          ))}
          <div style={{ marginTop: 32, padding: 16, background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.2)", borderRadius: 10, fontSize: 12, color: cs?.textDim || "#94a3b8", lineHeight: 1.6 }}>
            Questions? Contact <a href={`mailto:${CONTACT_EMAIL}?subject=Legal`} style={{ color: "#6366f1" }}>{CONTACT_EMAIL}</a>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Footer links that open legal modals ────────────────────────
export function LegalFooter({ cs, isAr = false }) {
  const [open, setOpen] = useState(null);
  const links = isAr
    ? [["tos","شروط الاستخدام"],["privacy","سياسة الخصوصية"],["refund","سياسة الاسترداد"],["dpa","اتفاقية معالجة البيانات"]]
    : [["tos","Terms of Service"],["privacy","Privacy Policy"],["refund","Refund Policy"],["dpa","DPA"]];
  return (
    <>
      <div style={{ display: "flex", gap: 16, justifyContent: "center", flexWrap: "wrap", padding: "12px 0", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        {links.map(([k,l]) => (
          <button key={k} onClick={() => setOpen(k)} style={{ background: "none", border: "none", color: cs?.textDim || "#94a3b8", fontSize: 11, cursor: "pointer", textDecoration: "underline", padding: 0, fontFamily: "inherit" }}>{l}</button>
        ))}
        <a href={`mailto:${CONTACT_EMAIL}?subject=Privacy%20request`} style={{ color: cs?.textDim || "#94a3b8", fontSize: 11, textDecoration: "underline" }}>{isAr ? "طلبات الخصوصية" : "Privacy requests"}</a>
      </div>
      {open && <LegalModal doc={open} cs={cs} onClose={() => setOpen(null)} />}
    </>
  );
}
