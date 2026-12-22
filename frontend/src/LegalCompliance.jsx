/**
 * LegalCompliance.jsx — Posmoz Phase 14
 * Cookie consent banner, ToS, Privacy Policy, DPA — GDPR/CCPA compliant
 */
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";
import { legalDoc, LEGAL_UPDATED, LEGAL_CONTACT } from "./lib/legalDocs.js";

// legal@ and privacy@posmoz.com had no DNS behind them, so these links
// bounced. Same inbox as every other contact link until a domain is set up.
const CONTACT_EMAIL = LEGAL_CONTACT;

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

/**
 * Change the cookie choice later, from Settings. Egypt Law 151/2020 art. 2 and
 * GDPR art. 7(3): withdrawing consent must be as easy as giving it, and the
 * cookie card only shows once.
 */
export function setCookieChoice({ analytics, marketing }) {
  const prev = getStoredConsent() || {};
  persistConsent({
    necessary: true,
    analytics: typeof analytics === "boolean" ? analytics : prev.analytics === true,
    marketing: typeof marketing === "boolean" ? marketing : prev.marketing === true,
    ts: Date.now(),
  });
}

// ── Cookie Consent Banner ───────────────────────────────────────
// Where the banner may appear: the public marketing pages only. On the sign-in
// and sign-up screens and inside the app it covered the form a visitor came
// to use, on the very first visit (owner's report, 20 Dec 2026). Analytics
// stay off until someone answers, so not asking there costs nothing.
const MARKETING_PATHS = new Set(["/", "/pricing", "/faq", "/features", "/how-it-works", "/where-we-are"]);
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
      {showPrivacy && <LegalModal doc="privacy" cs={cs} isAr={ar} onClose={() => setShowPrivacy(false)} />}

      {detail && (
        <div style={{ marginBottom: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          {[
            { key: "necessary", label: ar ? "ضرورية" : "Necessary", desc: ar ? "تسجيل الدخول والأمان، تعمل دائمًا" : "Sign-in and security, always on", locked: true },
            { key: "analytics", label: ar ? "تحليلات" : "Analytics", desc: ar ? "إحصاءات مجمّعة عن استخدام الموقع" : "Aggregated usage statistics" },
            { key: "marketing", label: ar ? "تسويق" : "Marketing", desc: ar ? "معرفة من أين جاءت الزيارة" : "Where a visit came from" },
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
                <span aria-hidden="true" style={{ width: 34, height: 19, borderRadius: 10, background: on ? "#1a56db" : "rgba(255,255,255,0.15)",
                  position: "relative", flexShrink: 0, opacity: cat.locked ? 0.6 : 1 }}>
                  <span style={{ position: "absolute", top: 2.5, insetInlineStart: on ? 17 : 3, width: 14, height: 14, borderRadius: "50%", background: "#fff", transition: "inset-inline-start .2s" }} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <button onClick={detail ? acceptSelected : acceptAll} style={{ background: "#1a56db", border: "none", color: "#fff", borderRadius: 8, padding: "7px 14px", cursor: "pointer", fontWeight: 700, fontSize: 12.5, fontFamily: "inherit" }}>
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
export function LegalModal({ doc, cs, onClose, isAr: isArProp }) {
  useBodyScrollLock();
  // Callers on the public pages pass no language; read it from the page.
  const isAr = typeof isArProp === "boolean" ? isArProp : readPageAr();
  // Light or dark from the theme passed in, else from the page itself.
  const light = cs?.bg ? /^#(f|e)/i.test(String(cs.bg)) : readPageLight();
  const C = light
    ? { card: "#ffffff", text: "#0f172a", sub: "#475569", line: "#e2e8f0", soft: "#f1f5f9", acc: "#1a56db" }
    : { card: "#0b1526", text: "#f1f5f9", sub: "#a3b1c6", line: "rgba(148,163,184,.18)", soft: "rgba(148,163,184,.08)", acc: "#60a5fa" };
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const content = legalDoc(doc, isAr);
  if (!content) return null;
  const date = new Date(LEGAL_UPDATED + "T00:00:00").toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "long", year: "numeric" });

  // Portalled to <body>: inside Settings the modal sat in an animated card,
  // and a transform on an ancestor turns position:fixed into "fixed to that
  // card", so the dialog opened half off-screen with no dimmed backdrop.
  const node = (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(2,6,23,0.6)", zIndex: 3000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div role="dialog" aria-modal="true" aria-label={content.title} dir={isAr ? "rtl" : "ltr"} onClick={(e) => e.stopPropagation()}
        style={{ background: C.card, color: C.text, borderRadius: 18, width: "100%", maxWidth: 720, height: "88dvh", display: "flex", flexDirection: "column", overflow: "hidden", border: `1px solid ${C.line}`, boxShadow: "0 32px 80px rgba(0,0,0,0.35)", fontFamily: "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif" }}>
        <div style={{ padding: "18px 24px", borderBottom: `1px solid ${C.line}`, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 19 }}>{content.title}</div>
            <div style={{ fontSize: 12.5, color: C.sub, marginTop: 3 }}>{isAr ? `آخر تحديث: ${date}` : `Last updated: ${date}`} · Posmoz</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => window.print?.()} style={{ background: C.soft, border: `1px solid ${C.line}`, color: C.sub, borderRadius: 9, padding: "7px 14px", cursor: "pointer", fontSize: 12.5, fontFamily: "inherit" }}>{isAr ? "طباعة" : "Print"}</button>
            <button onClick={onClose} style={{ background: C.soft, border: `1px solid ${C.line}`, color: C.text, borderRadius: 9, padding: "7px 12px", cursor: "pointer", fontSize: 13, fontFamily: "inherit" }} aria-label={isAr ? "إغلاق" : "Close"}>✕</button>
          </div>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "22px 28px 28px" }}>
          {content.summary && (
            <div style={{ marginBottom: 22, padding: "14px 16px", background: C.soft, border: `1px solid ${C.line}`, borderRadius: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>{isAr ? "باختصار" : "In short"}</div>
              <p style={{ fontSize: 14, color: C.sub, lineHeight: 1.8, margin: 0 }}>{content.summary}</p>
            </div>
          )}
          {/* Contents: each heading jumps to its section, like a real policy page. */}
          <nav aria-label={isAr ? "المحتويات" : "Contents"} style={{ marginBottom: 24 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>{isAr ? "المحتويات" : "Contents"}</div>
            <ol style={{ margin: 0, paddingInlineStart: 20, columns: content.sections.length > 8 ? 2 : 1, columnGap: 24, fontSize: 13.5, lineHeight: 1.9 }}>
              {content.sections.map(([heading], i) => (
                <li key={i}><a href={`#legal-${doc}-${i}`} onClick={(e) => { e.preventDefault(); document.getElementById(`legal-${doc}-${i}`)?.scrollIntoView({ behavior: "smooth", block: "start" }); }} style={{ color: C.acc, textDecoration: "none" }}>{heading}</a></li>
              ))}
            </ol>
          </nav>
          {content.sections.map(([heading, body], i) => {
            const parts = Array.isArray(body) ? body : [body];
            const blocks = [];
            for (const part of parts) {
              if (typeof part === "string" && part.startsWith("- ")) {
                const last = blocks[blocks.length - 1];
                if (last && last.list) last.items.push(part.slice(2));
                else blocks.push({ list: true, items: [part.slice(2)] });
              } else blocks.push({ list: false, text: part });
            }
            return (
              <section key={i} id={`legal-${doc}-${i}`} style={{ marginBottom: 22, scrollMarginTop: 12 }}>
                <h3 style={{ fontWeight: 700, fontSize: 15.5, margin: "0 0 8px" }}>{i + 1}. {heading}</h3>
                {blocks.map((b, j) => b.list ? (
                  <ul key={j} style={{ margin: "0 0 10px", paddingInlineStart: 22, fontSize: 14, color: C.sub, lineHeight: 1.8 }}>
                    {b.items.map((it, k) => <li key={k} style={{ marginBottom: 4 }}>{it}</li>)}
                  </ul>
                ) : (
                  <p key={j} style={{ fontSize: 14, color: C.sub, lineHeight: 1.8, margin: "0 0 10px" }}>{b.text}</p>
                ))}
              </section>
            );
          })}
          <div style={{ marginTop: 26, padding: 14, background: C.soft, border: `1px solid ${C.line}`, borderRadius: 10, fontSize: 13, color: C.sub, lineHeight: 1.7 }}>
            {isAr ? "لأي سؤال راسلنا على " : "Questions? Email "}
            <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(isAr ? "سؤال عن الخصوصية" : "Privacy question")}`} style={{ color: C.acc }} dir="ltr">{CONTACT_EMAIL}</a>
          </div>
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(node, document.body) : node;
}

function readPageAr() {
  try {
    const l = document.documentElement.lang || localStorage.getItem("lang") || localStorage.getItem("lp_lang") || "";
    return l.toLowerCase().startsWith("ar");
  } catch { return true; }
}
function readPageLight() {
  try {
    if (document.body.classList.contains("light")) return true;
    if (document.body.classList.contains("dark")) return false;
    return localStorage.getItem("darkMode") === "false";
  } catch { return false; }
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
      {open && <LegalModal doc={open} cs={cs} isAr={isAr} onClose={() => setOpen(null)} />}
    </>
  );
}
