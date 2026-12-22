import React, { useState } from "react";
import { PLANS, FEATURES, planHas, planHighlights } from "./lib/plans.js";
import { BackButton } from "./ui/BackButton.jsx";
import { ONLINE_PAYMENT_LIVE, SALES_WHATSAPP_DISPLAY, whatsappActivationLink, activationPromise, activateLabel, openWhatsapp } from "./lib/salesWhatsapp.js";


// ═══════════════════════════════════════════════════════════════════
// PricingPage.jsx — SINGLE SOURCE OF TRUTH for B2C + B2B pricing
// B2C: basic/professional/elite, prices and features from lib/plans.js
// B2B: b2b_starter/b2b_growth/b2b_enterprise — FLAT-RATE platform fee
//      (2,499/6,999 EGP | $79/$199), NOT per-seat. Enterprise = Custom from $499/mo.
// Egypt: Kashier EGP | Gulf/Global: Stripe USD
// !! DO NOT change prices here without updating App.jsx TIERS/B2B_TIERS and
//    Billing.jsx PLANS/B2B_PLANS and backend _KASHIER_PRICES/_STRIPE_PRICES !!
// ═══════════════════════════════════════════════════════════════════

const B2B_PAID_PLANS = [
  {
    id: "b2b_starter",
    name:    { en: "Starter",    ar: "ستارتر" },
    tagline: { en: "For small teams getting started", ar: "للفرق الصغيرة في البداية" },
    color:   "#6366f1", badge: null,
    price: { egp_monthly: 2499, egp_yearly: 23990, usd_monthly: 79, usd_yearly: 758 },
    features: {
      en: ["Up to 30 employees", "33-landmark AI pose detection", "Real-time posture score", "PDF wellness reports", "HR analytics dashboard", "Email support"],
      ar: ["حتى 30 موظف", "كشف 33 نقطة بالـAI", "نقاط الوضعية الآنية", "تقارير PDF صحية", "لوحة تحليلات HR", "دعم بالبريد"],
    },
  },
  {
    id: "b2b_growth",
    name:    { en: "Growth",     ar: "جروث" },
    tagline: { en: "For growing teams that need deeper insight", ar: "للفرق المتنامية التي تحتاج رؤى أعمق" },
    color:   "#1a56db", badge: { en: "Recommended", ar: "ننصح بها" },
    price: { egp_monthly: 6999, egp_yearly: 67190, usd_monthly: 199, usd_yearly: 1910 },
    features: {
      en: ["Up to 100 employees", "Everything in Starter", "Custom alert rules", "Detailed PDF reports", "Advanced HR analytics", "Priority support"],
      ar: ["حتى 100 موظف", "كل مزايا ستارتر", "قواعد تنبيه مخصّصة", "تقارير PDF إكلينيكية", "تحليلات HR متقدمة", "دعم أولوية"],
    },
  },
  {
    id: "b2b_enterprise",
    name:    { en: "Enterprise", ar: "إنتربرايز" },
    tagline: { en: "For large organisations & global teams", ar: "للمنظمات الكبرى والفرق العالمية" },
    color:   "#10b981", badge: { en: "Custom",       ar: "مخصص" },
    price: null, startingAtUsd: 499,  // Custom pricing — starting at $499/mo
    features: {
      en: ["Unlimited employees", "Everything in Growth", "AI clinical narrative", "SAML SSO (Azure AD/Okta) — set up with our team", "White-label branding", "API access", "Dedicated success manager"],
      ar: ["موظفون غير محدودون", "كل مزايا جروث", "تحليل سردي بالذكاء الاصطناعي", "SAML SSO (Azure AD/Okta) — بإعداد من فريقنا", "علامة تجارية White-label", "وصول API", "مدير نجاح مخصص"],
    },
  },
];

function PlanCard({ plan, billing, region, onSelect, currentPlan, highlighted, lang, cs }) {
  const isAr    = lang === "ar";
  const isEGP   = region === "egypt";
  const isCurr  = currentPlan === plan.id;
  const isPopular = !!plan.badge;

  const price     = plan.price
    ? (isEGP
        ? (billing==="yearly" ? plan.price.egp_yearly : plan.price.egp_monthly)
        : (billing==="yearly" ? plan.price.usd_yearly : plan.price.usd_monthly))
    : null;
  const perMonth  = (billing==="yearly" && price)
    ? (isEGP ? Math.round(price/12) : (price/12).toFixed(2))
    : null;
  // Was a hardcoded "Save 20%" — B2C plans are actually priced at 8x
  // monthly (~33% off, e.g. Basic: 199*12=2,388 vs 1,590 charged), while
  // B2B plans really are ~20% off. Computing it from the real numbers
  // means the label is correct for both and can't drift from the price.
  const monthlyPrice = plan.price
    ? (isEGP ? plan.price.egp_monthly : plan.price.usd_monthly)
    : null;
  const discountPct = (billing==="yearly" && price && monthlyPrice)
    ? Math.round((1 - price/(monthlyPrice*12)) * 100)
    : null;

  return (
    <div style={{
      background: isPopular ? `${plan.color}08` : "rgba(255,255,255,.03)",
      // A deep-linked plan (?plan=... in the URL) gets its own ring instead
      // of piggybacking on isPopular's border color — a link to a
      // non-"popular" plan (e.g. Elite) used to land on a page where nothing
      // visually distinguished which plan the visitor actually clicked.
      border: highlighted ? `2px solid ${plan.color}` : `1.5px solid ${isPopular ? plan.color : "rgba(255,255,255,.08)"}`,
      boxShadow: highlighted ? `0 0 0 4px ${plan.color}22` : "none",
      borderRadius: 16, padding: "28px 24px", flex: 1, minWidth: 240, maxWidth: 320,
      position: "relative", transition: "transform .2s",
    }}>
      {isPopular && (
        <div style={{
          position: "absolute", top: -12, left: "50%", transform: "translateX(-50%)",
          background: plan.color, color: "#fff", fontSize: 11, fontWeight: 700,
          padding: "3px 14px", borderRadius: 20,
        }}>
          {isAr ? plan.badge?.ar : plan.badge?.en}
        </div>
      )}

      <div style={{ fontSize: 11, fontWeight: 700, color: plan.color, marginBottom: 4, letterSpacing: 1 }}>
        {isAr ? plan.name.ar : plan.name.en}
      </div>
      <div style={{ fontSize: 11, color: cs.muted, marginBottom: 20 }}>
        {isAr ? plan.tagline.ar : plan.tagline.en}
      </div>

      {/* Price */}
      <div style={{ marginBottom: 20 }}>
        {price == null ? (
          <div>
            <div style={{ fontSize:22, fontWeight:800, color:cs.text }}>
              {isAr ? "تواصل معنا" : "Contact Sales"}
            </div>
            {plan.startingAtUsd && (
              <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>
                {isAr ? `يبدأ من $${plan.startingAtUsd}/شهر` : `Starting at $${plan.startingAtUsd}/mo`}
              </div>
            )}
          </div>
        ) : (
          <>
            <span style={{ fontSize: 40, fontWeight: 900, color: cs.text }}>
              {!isEGP && "$"}{billing === "yearly" ? perMonth : price}
            </span>
            <span style={{ fontSize: 13, color: cs.muted, marginLeft: isAr?0:4, marginRight: isAr?4:0 }}>
              {isEGP && "EGP "}/{isAr?"شهر":"mo"}
            </span>
            {billing === "yearly" && discountPct != null && (
              <div style={{ fontSize: 11, color: "#10b981", marginTop: 4 }}>
                {isAr ? `${isEGP?price+" EGP":"$"+price} / سنة — وفّر ${discountPct}%`
                       : `${isEGP?price+" EGP":"$"+price} / year — Save ${discountPct}%`}
              </div>
            )}
          </>
        )}
      </div>

      {/* Features */}
      <div style={{ marginBottom: 24 }}>
        {(isAr ? plan.features.ar : plan.features.en).map((f, i) => (
          <div key={i} style={{ fontSize: 12, color: "#94a3b8", marginBottom: 7, display: "flex", gap: 8 }}>
            <span style={{ color: plan.color }}>✓</span> {f}
          </div>
        ))}
      </div>

      <button
        onClick={() => price == null
          // Enterprise has no price to pay, so routing it through onSelect
          // opened the individual Basic/Pro/Elite billing modal — a
          // "Contact Sales" click that contacted no one and showed a payment
          // screen for the wrong product. Go straight to the sales WhatsApp
          // thread instead.
          ? openWhatsapp({ kind: "b2b", planName: isAr ? plan.name.ar : plan.name.en, isAr })
          : onSelect(plan.id)}
        disabled={isCurr}
        style={{
          width: "100%", padding: "12px 0", borderRadius: 10, border: "none",
          background: isCurr ? cs.border : plan.color,
          color: isCurr ? cs.muted : "#fff", fontWeight: 700, fontSize: 14,
          cursor: isCurr ? "default" : "pointer",
        }}
      >
        {isCurr
          ? (isAr ? "خطتك الحالية" : "Current Plan")
          : price == null
          ? (isAr ? "تواصل مع المبيعات" : "Contact Sales")
          : (isAr ? "اشترك الآن" : "Get Started")}
      </button>

      {/* Opens WhatsApp with THIS plan already in the message. The button
          above opens the billing modal, which offers the same thing — but
          while online checkout is off, making someone go through a checkout
          screen to reach a WhatsApp link is a step that buys them nothing. */}
      {!ONLINE_PAYMENT_LIVE && !isCurr && price != null && price > 0 && (
        <a href={whatsappActivationLink({
             // plan.name here is { en, ar } — this file's shape, unlike
             // Billing.jsx's flat name/nameAr. Reading it as a string
             // rendered "[object Object]" into the WhatsApp message and the
             // button label; caught by loading the page, not by lint or the
             // build, both of which were perfectly happy.
             planName: isAr ? plan.name.ar : plan.name.en,
             billing, price, currency: isEGP ? "EGP" : "USD", isAr,
           })}
           target="_blank" rel="noopener noreferrer"
           style={{
             display:"flex", alignItems:"center", justifyContent:"center", gap:7,
             marginTop:9, padding:"10px 14px", borderRadius:10,
             fontSize:12.5, fontWeight:700, color:"#25D366",
             background:"rgba(37,211,102,.07)", border:"1px solid rgba(37,211,102,.28)",
             textDecoration:"none", transition:"background .18s",
           }}
           onMouseEnter={e=>{ e.currentTarget.style.background="rgba(37,211,102,.14)"; }}
           onMouseLeave={e=>{ e.currentTarget.style.background="rgba(37,211,102,.07)"; }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink:0 }}>
            <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.87 9.87 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm0 18.02h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.19 8.19 0 0 1-1.26-4.37c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.82c0 4.54-3.7 8.22-8.24 8.22z"/>
          </svg>
          {isAr ? `فعّل ${plan.name.ar} على واتساب` : `Pay for ${plan.name.en} on WhatsApp`}
        </a>
      )}
    </div>
  );
}

const fmtMoney = (v, egp) => egp ? `${Number(v).toLocaleString("en-US")}` : `$${v}`;

/** A plan card for individuals: who it is for, the price, one button, and what it adds. */
function IndividualPlanCard({ plan, prev, billing, egp, isAr, onSelect, current, highlighted, cs, dark }) {
  const p = plan.price;
  const monthly = egp ? p.egp_monthly : p.usd_monthly;
  const yearly  = egp ? p.egp_yearly : p.usd_yearly;
  const shown   = billing === "yearly" ? (egp ? Math.round(yearly / 12) : (yearly / 12).toFixed(2)) : monthly;
  const brand = "#2563eb";
  const ring = plan.recommended || highlighted;
  const isCurr = current === plan.id;
  return (
    <div style={{ position: "relative", flex: "1 1 280px", maxWidth: 360, minWidth: 260, display: "flex", flexDirection: "column",
      background: cs.card, borderRadius: 20, padding: "26px 24px 24px",
      border: ring ? `2px solid ${brand}` : `1px solid ${cs.border}`,
      boxShadow: ring ? "0 18px 40px rgba(37,99,235,.16)" : (dark ? "none" : "0 6px 20px rgba(15,23,42,.05)") }}>
      {plan.recommended && (
        <div style={{ position: "absolute", top: -13, insetInlineStart: 24, background: brand, color: "#fff",
          fontSize: 12, fontWeight: 700, padding: "4px 12px", borderRadius: 999 }}>
          {isAr ? "ننصح بها" : "Recommended"}
        </div>
      )}
      <div style={{ fontSize: 20, fontWeight: 800, color: cs.text }}>{isAr ? plan.name.ar : plan.name.en}</div>
      <div style={{ fontSize: 13.5, color: cs.muted, marginTop: 4, minHeight: 38 }}>{isAr ? plan.forWho.ar : plan.forWho.en}</div>

      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 18, direction: "ltr", justifyContent: isAr ? "flex-end" : "flex-start" }}>
        <span style={{ fontSize: 42, fontWeight: 900, color: cs.text, letterSpacing: "-.02em" }}>{fmtMoney(shown, egp)}</span>
        <span style={{ fontSize: 14, color: cs.muted, fontWeight: 600 }}>{egp ? (isAr ? "جنيه / شهر" : "EGP / month") : (isAr ? "/ شهر" : "/ month")}</span>
      </div>
      <div style={{ fontSize: 12.5, color: billing === "yearly" ? "#059669" : cs.muted, marginTop: 4, minHeight: 18 }}>
        {billing === "yearly"
          ? (isAr ? `${fmtMoney(yearly, egp)}${egp ? " جنيه" : ""} في السنة، شهران مجاناً` : `${fmtMoney(yearly, egp)}${egp ? " EGP" : ""} a year, two months free`)
          : (isAr ? "يتجدد شهرياً، ويمكن الإلغاء في أي وقت" : "Renews monthly, cancel any time")}
      </div>

      <button type="button" disabled={isCurr} onClick={() => onSelect(plan.id)}
        style={{ marginTop: 18, width: "100%", padding: "13px 0", borderRadius: 12, fontSize: 15, fontWeight: 800, cursor: isCurr ? "default" : "pointer",
          fontFamily: "inherit", border: ring ? "none" : `1.5px solid ${brand}`,
          background: isCurr ? cs.border : ring ? brand : "transparent", color: isCurr ? cs.muted : ring ? "#fff" : brand }}>
        {isCurr ? (isAr ? "خطتك الحالية" : "Your current plan") : (isAr ? `اختر ${plan.name.ar}` : `Choose ${plan.name.en}`)}
      </button>

      <div style={{ height: 1, background: cs.border, margin: "22px 0 16px" }} />
      <div style={{ fontSize: 12.5, fontWeight: 700, color: cs.muted, marginBottom: 10 }}>
        {prev ? (isAr ? `كل مزايا ${prev.name.ar}، بالإضافة إلى:` : `Everything in ${prev.name.en}, plus:`) : (isAr ? "يشمل:" : "Includes:")}
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
        {planHighlights(plan.id, isAr).map((f, i) => (
          <li key={i} style={{ display: "flex", gap: 10, fontSize: 14, color: cs.text, lineHeight: 1.45 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }}>
              <circle cx="12" cy="12" r="11" fill={ring ? "rgba(37,99,235,.12)" : "rgba(16,185,129,.12)"} />
              <path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke={ring ? brand : "#059669"} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{f}</span>
          </li>
        ))}
      </ul>

      {!ONLINE_PAYMENT_LIVE && !isCurr && (
        <a href={whatsappActivationLink({ planName: isAr ? plan.name.ar : plan.name.en, billing,
             price: billing === "yearly" ? yearly : monthly, currency: egp ? "EGP" : "USD", isAr })}
           target="_blank" rel="noopener noreferrer"
           style={{ marginTop: "auto", paddingTop: 18, fontSize: 13, fontWeight: 700, color: "#16a34a", textDecoration: "none", textAlign: "center" }}>
          {isAr ? `الدفع والتفعيل على واتساب` : `Pay and activate on WhatsApp`}
        </a>
      )}
    </div>
  );
}

/** Every feature against every plan, for people who compare line by line. */
function CompareTable({ isAr, cs }) {
  const L = isAr ? "ar" : "en";
  const cell = { padding: "13px 12px", borderBottom: `1px solid ${cs.border}`, fontSize: 14, color: cs.text, textAlign: "center" };
  return (
    <div style={{ marginTop: 56, background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 20, overflow: "hidden" }}>
      <div style={{ padding: "22px 22px 8px", fontSize: 20, fontWeight: 800, color: cs.text }}>{isAr ? "قارن بين الخطط" : "Compare the plans"}</div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
          <thead>
            <tr>
              <th style={{ ...cell, textAlign: "start", color: cs.muted, fontWeight: 600, fontSize: 13 }}>{isAr ? "الميزة" : "Feature"}</th>
              {PLANS.map(p => (
                <th key={p.id} style={{ ...cell, fontWeight: 800, color: p.recommended ? "#2563eb" : cs.text, width: "18%" }}>{p.name[L]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FEATURES.map(f => (
              <tr key={f.id}>
                <td style={{ ...cell, textAlign: "start" }}>
                  <div style={{ fontWeight: 600 }}>{f[L]}</div>
                  {f[isAr ? "noteAr" : "noteEn"] && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 3 }}>{f[isAr ? "noteAr" : "noteEn"]}</div>}
                </td>
                {PLANS.map(p => (
                  <td key={p.id} style={cell}>
                    {f.value?.[p.id] ? <span style={{ fontSize: 13 }}>{f.value[p.id][L]}</span>
                      : planHas(p.id, f)
                        ? <svg width="20" height="20" viewBox="0 0 24 24" aria-label={isAr ? "متاحة" : "Included"}><path d="M6 12.5l4 4L18 8" fill="none" stroke="#059669" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        : <span aria-label={isAr ? "غير متاحة" : "Not included"} style={{ color: cs.muted }}>—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Segmented({ options, value, onChange, cs }) {
  return (
    <div role="tablist" style={{ display: "inline-flex", padding: 4, borderRadius: 999, background: cs.chip, border: `1px solid ${cs.border}` }}>
      {options.map(o => (
        <button key={o.id} type="button" role="tab" aria-selected={value === o.id} onClick={() => onChange(o.id)}
          style={{ padding: "8px 16px", borderRadius: 999, border: "none", cursor: "pointer", fontFamily: "inherit",
            fontSize: 13.5, fontWeight: 700, background: value === o.id ? cs.card : "transparent",
            color: value === o.id ? cs.text : cs.muted, boxShadow: value === o.id ? "0 2px 8px rgba(15,23,42,.10)" : "none" }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Egypt pays in EGP. Default to it for Arabic and for a Cairo clock. */
function guessRegion(isAr) {
  try { if (Intl.DateTimeFormat().resolvedOptions().timeZone === "Africa/Cairo") return "egypt"; } catch { /* no Intl */ }
  return isAr ? "egypt" : "gulf";
}

export function PricingPage({ lang = "en", darkMode, currentPlan, onSelect, onSelectPlan, onBack, cs: csProp, defaultSeg, defaultBilling, highlightPlanId }) {
  // defaultBilling/highlightPlanId come from a ?plan=&billing= deep link (App.jsx).
  const isAr = lang === "ar";
  const [billing, setBilling] = useState(defaultBilling || "monthly");
  const [region,  setRegion]  = useState(() => guessRegion(isAr));
  const [seg,     setSeg]     = useState(defaultSeg || "b2c");  // "b2c" | "b2b"
  const isB2B = seg === "b2b";
  const egp = region === "egypt";

  const D = { bg:"#020d1f", card:"#0b1730", border:"rgba(148,163,184,.16)", text:"#f0f6ff", muted:"#94a3b8", chip:"rgba(255,255,255,.04)" };
  const Lc = { bg:"#f8fafc", card:"#ffffff", border:"rgba(15,23,42,.09)", text:"#0f172a", muted:"#64748b", chip:"#eef2f7" };
  const cs = { ...(darkMode ? D : Lc), ...(csProp || {}), chip: (csProp && csProp.chip) || (darkMode ? D.chip : Lc.chip) };

  const handleSelect = (planId) => {
    if (onSelectPlan) onSelectPlan(planId, billing, region);
    else if (onSelect) onSelect(planId);
  };

  return (
    <div dir={isAr ? "rtl" : "ltr"} style={{ fontFamily: isAr ? "'IBM Plex Sans Arabic',Inter,sans-serif" : "Inter,sans-serif", padding: "24px 20px 56px", maxWidth: 1140, margin: "0 auto" }}>
      {onBack && <div style={{ marginBottom: 12 }}><BackButton isAr={isAr} dark={!!darkMode} onClick={onBack} /></div>}

      <div style={{ textAlign: "center", marginBottom: 28 }}>
        <h1 style={{ fontSize: 34, fontWeight: 900, color: cs.text, margin: "8px 0 8px", letterSpacing: "-.02em" }}>
          {isAr ? "خطط Posmoz" : "Posmoz plans"}
        </h1>
        <div style={{ fontSize: 15.5, color: cs.muted, maxWidth: 560, margin: "0 auto", lineHeight: 1.6 }}>
          {isB2B
            ? (isAr ? "خطة واحدة للفريق كله بسعر ثابت." : "One flat price for the whole team.")
            : (isAr ? "أول 5 جلسات مجانية بكل مزايا Pro. بعدها اختار الباقة اللي تناسبك، وتقدر تلغي في أي وقت." : "Your first 5 sessions are free with every Pro feature. Then pick the plan that fits, and cancel any time.")}
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "center", marginBottom: 36 }}>
        <Segmented cs={cs} value={seg} onChange={setSeg}
          options={[{ id: "b2c", label: isAr ? "أفراد" : "Individuals" }, { id: "b2b", label: isAr ? "شركات" : "Companies" }]} />
        <Segmented cs={cs} value={region} onChange={setRegion}
          options={[{ id: "egypt", label: isAr ? "مصر · جنيه" : "Egypt · EGP" }, { id: "gulf", label: isAr ? "خارج مصر · دولار" : "Outside Egypt · USD" }]} />
        <Segmented cs={cs} value={billing} onChange={setBilling}
          options={[{ id: "monthly", label: isAr ? "شهري" : "Monthly" }, { id: "yearly", label: isAr ? "سنوي · شهران مجاناً" : "Yearly · 2 months free" }]} />
      </div>

      {!isB2B ? (
        <>
          <div style={{ display: "flex", gap: 20, justifyContent: "center", flexWrap: "wrap", alignItems: "stretch" }}>
            {PLANS.map((plan, i) => (
              <IndividualPlanCard key={plan.id} plan={plan} prev={PLANS[i - 1]} billing={billing} egp={egp} isAr={isAr}
                onSelect={handleSelect} current={currentPlan} highlighted={highlightPlanId === plan.id} cs={cs} dark={!!darkMode} />
            ))}
          </div>
          <CompareTable isAr={isAr} cs={cs} />
        </>
      ) : (
        <div style={{ display: "flex", gap: 20, justifyContent: "center", flexWrap: "wrap" }}>
          {B2B_PAID_PLANS.map(plan => (
            <PlanCard key={plan.id} plan={plan} billing={billing} region={region} onSelect={handleSelect}
              currentPlan={currentPlan} highlighted={highlightPlanId === plan.id} lang={lang} cs={cs} />
          ))}
        </div>
      )}

      {!ONLINE_PAYMENT_LIVE && (
        <div style={{ maxWidth: 640, margin: "36px auto 0", padding: "16px 18px", borderRadius: 14,
          background: "rgba(37,211,102,.06)", border: "1px solid rgba(37,211,102,.22)", textAlign: "center", fontSize: 13.5, color: cs.text, lineHeight: 1.7 }}>
          <div style={{ fontWeight: 700 }}>
            {isAr ? "الدفع والتفعيل على واتساب: أرسل لنا الخطة التي تريدها ونفعّل حسابك." : "Payment and activation are on WhatsApp: send us the plan you want and we activate your account."}
          </div>
          <a href={whatsappActivationLink({ isAr })} target="_blank" rel="noopener noreferrer"
            style={{ display: "inline-flex", alignItems: "center", gap: 8, marginTop: 10, padding: "11px 18px", borderRadius: 12,
              background: "#25D366", color: "#06281a", fontWeight: 800, textDecoration: "none", direction: "ltr" }}>
            <span>{activateLabel(isAr)}</span><span style={{ opacity: .72 }}>· {SALES_WHATSAPP_DISPLAY}</span>
          </a>
          <div style={{ color: cs.muted, marginTop: 8, fontSize: 12.5 }}>{activationPromise(isAr)}</div>
        </div>
      )}

      <div style={{ textAlign: "center", marginTop: 28, fontSize: 12.5, color: cs.muted }}>
        {isAr ? "الأسعار بالجنيه المصري داخل مصر وبالدولار خارجها، بلا رسوم إضافية." : "Prices in EGP in Egypt and in USD elsewhere, with no extra fees."}
      </div>
    </div>
  );
}

export default PricingPage;
