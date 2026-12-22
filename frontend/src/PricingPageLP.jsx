import React, { useState, useEffect } from "react";
import { tr } from "./lib/marketingCopy.js";
import { ONLINE_PAYMENT_LIVE, SALES_WHATSAPP_DISPLAY, whatsappActivationLink, activationPromise, activateLabel } from "./lib/salesWhatsapp.js";
import { PageShell, readLang } from "./StandaloneLayout.jsx";
import { isEgyptVisitor } from "./lib/currency.js";
import { PLANS, FEATURES } from "./lib/plans.js";

/** A label from plans.js ({en, ar}) or a string the marketing dictionary translates. */
const L = (x, ar) => (x && typeof x === "object" ? (ar ? x.ar : x.en) : tr(x, ar));

// Pricing page, redesigned Dec 2026. Every price, plan and feature below is
// the same as before; what changed is how they are shown:
//   - the price is the amount actually charged for the chosen period
//     ($79.99 / year), with the monthly equivalent underneath, instead of a
//     rounded "$7 / month" next to a struck-through monthly price;
//   - the per-plan WhatsApp message now carries that real amount (it said
//     "yearly — 7 USD" for a $79.99 plan);
//   - one primary button per card, no emoji, no scroll-triggered fades that
//     left the FAQ invisible until scrolled, Arabic for every visible line;
//   - the compare table scrolls sideways on a phone instead of disappearing.

const T = {
  bg:"#030b14", bg1:"#040d18", card:"#0b1a2c", cardHi:"#0e2238",
  line:"rgba(148,163,184,.12)", lineSoft:"rgba(148,163,184,.07)",
  text:"#e8f0ff", sub:"#a3b1c6", muted:"#8896ac",
  blue:"#4f7cf9", blueText:"#7b9bfb", green:"#10d9a0", wa:"#25D366",
};
const FD = "'IBM Plex Sans Arabic','Segoe UI',system-ui,sans-serif";
const SUPPORT = import.meta.env.VITE_SUPPORT_EMAIL || "m789pppp@gmail.com";
const NUM = { fontVariantNumeric:"tabular-nums", direction:"ltr", unicodeBidi:"isolate" };
// A value such as "10 / شهر" must follow the page direction, or it reads
// "شهر / 10"; only pure numbers and prices are forced left-to-right.
const numStyle = (text) => (/[\u0600-\u06FF]/.test(text) ? { fontVariantNumeric:"tabular-nums" } : NUM);

// ── Individual Plans ──────────────────────────────────────────────
// From lib/plans.js, the same source as the in-app pricing page, Billing and
// the payment handlers, so the price and the list here cannot drift again.
// There is no free plan: a new account gets 5 free sessions of Pro, then picks a plan.
const IND_PLANS = PLANS.map(pl => {
  const below = { professional: "basic", elite: "professional" }[pl.id];
  const feats = FEATURES.filter(f => f.plan === pl.id || (f.value && f.value[pl.id] && f.plan !== pl.id))
    .map(f => ({ t: { en: f.en, ar: f.ar }, v: f.value?.[pl.id] ? { en: f.value[pl.id].en, ar: f.value[pl.id].ar } : true }));
  if (below) feats.unshift({ t: { en: `Everything in ${PLANS.find(x => x.id === below).name.en}`, ar: `كل مزايا ${PLANS.find(x => x.id === below).name.ar}` }, v: true });
  return {
    id: pl.id, name: pl.name, color: { basic: "#94a3b8", professional: "#4f7cf9", elite: "#10d9a0" }[pl.id],
    popular: !!pl.recommended,
    price: { egp: pl.price.egp_monthly, usd: pl.price.usd_monthly },
    priceYearly: { egp: pl.price.egp_yearly, usd: pl.price.usd_yearly }, period: "month",
    desc: pl.forWho, features: feats,
    cta: { en: "Start with 5 free sessions", ar: "ابدأ بـ 5 جلسات مجانية" },
    href: `/auth?mode=signup&plan=${pl.id}`,
  };
});

// ── Company Plans ─────────────────────────────────────────────────
// Was a per-seat model ("$5-8/user/mo", "Team"/"Business" names, ids that
// don't exist in the backend) that didn't match what the backend actually
// charges: flat-rate regardless of headcount, up to a seat cap. Replaced
// with the real plans (App.jsx B2B_TIERS / backend/config/pricing.py),
// confirmed with the user which model is correct.
const CO_PLANS = [
  {
    name:"Starter", color:"#4f7cf9", popular:false,
    price:{ egp:2499, usd:79 }, priceYearly:{ egp:23990, usd:758 }, period:"month",
    desc:"Flat-rate, for teams up to 30 employees.",
    features:[
      { t:"Employees", v:"Up to 30" },
      { t:"33-landmark AI pose detection", v:true },
      { t:"HR analytics dashboard", v:true },
      { t:"Weekly auto-reports", v:true },
      { t:"Slack / Teams alerts", v:true },
      { t:"CSV import", v:true },
      { t:"SSO / SAML 2.0", v:false },
      { t:"HR system connectors", v:false },
    ],
    // Company signup is closed (AuthPage.jsx COMPANY_SIGNUP_OPEN), so team
    // plans start with a demo request instead of a personal signup.
    cta:"Book a demo", href:`mailto:${SUPPORT}?subject=Posmoz Demo (Starter)`,
  },
  {
    name:"Growth", color:"#818cf8", popular:true,
    price:{ egp:6999, usd:199 }, priceYearly:{ egp:67190, usd:1910 }, period:"month",
    desc:"Flat-rate, for teams up to 100 employees.",
    features:[
      { t:"Employees", v:"Up to 100" },
      { t:"Everything in Starter", v:true },
      { t:"Custom alert rules", v:true },
      { t:"Detailed PDF reports", v:true },
      { t:"Advanced HR analytics", v:true },
      { t:"Slack / Teams alerts", v:true },
      { t:"Executive HR reports", v:true },
      { t:"Priority support", v:true },
    ],
    cta:"Book a demo", href:`mailto:${SUPPORT}?subject=Posmoz Demo (Growth)`,
  },
  {
    name:"Enterprise", color:"#22d3ee", popular:false,
    price:null, period:"custom",
    desc:"For unlimited-headcount organisations. Starting at $499/mo.",
    features:[
      { t:"Employees", v:"Unlimited" },
      { t:"Everything in Growth", v:true },
      { t:"Posmoz AI clinical narrative", v:true },
      { t:"SAML SSO (Azure AD / Okta) — provisioned with our team", v:true },
      { t:"White-label branding", v:true },
      { t:"API + Webhooks access", v:true },
      { t:"Dedicated success manager", v:true },
      { t:"Custom SLA guarantee", v:true },
    ],
    cta:"Contact sales", href:`mailto:${SUPPORT}?subject=Posmoz Enterprise`,
  },
];

// ── Compare table: every feature in lib/plans.js, one column per plan ──
const ORDER = { basic: 1, professional: 2, elite: 3 };
const COMPARE = [
  { cat: { en: "What each plan includes", ar: "ما تشمله كل باقة" },
    rows: FEATURES.map(f => [{ en: f.en, ar: f.ar },
      ...PLANS.map(pl => ORDER[pl.id] < ORDER[f.plan] ? "—"
        : f.value?.[pl.id] ? { en: f.value[pl.id].en, ar: f.value[pl.id].ar } : "✓")]) },
];

/** "$79.99", "$7", "EGP 1,590". */
function money(n, egp) {
  if (egp) return `EGP ${Math.round(n).toLocaleString("en-US")}`;
  return `$${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2)}`;
}

/** What a plan costs for the chosen period, and its monthly equivalent. */
export function planPrice(plan, { egp, billing }) {
  if (!plan.price) return { kind:"custom" };
  const monthly = egp ? plan.price.egp : plan.price.usd;
  if (monthly === 0) return { kind:"free" };
  const yearly = plan.priceYearly ? (egp ? plan.priceYearly.egp : plan.priceYearly.usd) : null;
  if (billing === "yearly" && yearly) {
    const perMonth = egp ? Math.round(yearly / 12) : Math.round((yearly / 12) * 100) / 100;
    const savePct = Math.round((1 - yearly / (monthly * 12)) * 100);
    return { kind:"paid", charge:yearly, period:"year", perMonth, savePct };
  }
  return { kind:"paid", charge:monthly, period:"month" };
}

function Tick() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink:0, marginTop:3 }}>
      <path d="M3.5 8.4l2.9 2.9 6.1-6.6" fill="none" stroke={T.green} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function WaIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink:0 }}>
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.87 9.87 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm0 18.02h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.19 8.19 0 0 1-1.26-4.37c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.82c0 4.54-3.7 8.22-8.24 8.22z"/>
    </svg>
  );
}

/** Two- or three-way switch. */
function Segmented({ value, onChange, options, label }) {
  return (
    <div role="group" aria-label={label} className="pp-seg">
      {options.map(([val, text]) => (
        <button key={val} type="button" aria-pressed={value===val} onClick={()=>onChange(val)}
          className={value===val ? "pp-seg-btn on" : "pp-seg-btn"}>{text}</button>
      ))}
    </div>
  );
}

function PlanCard({ plan, egp, billing, ar }) {
  const p = planPrice(plan, { egp, billing });
  const paid = p.kind === "paid";
  const ctaHref = paid && plan.href.startsWith("/auth") ? `${plan.href}&billing=${billing}` : plan.href;
  const features = plan.features.filter(f => f.v !== false);

  return (
    <div className={plan.popular ? "pp-card pop" : "pp-card"}>
      <div className="pp-card-top">
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8, minHeight:24 }}>
          <h3 style={{ fontSize:18, fontWeight:700, color:T.text, margin:0 }}>{L(plan.name, ar)}</h3>
          {plan.popular && <span className="pp-pop-label">{L("Most Popular", ar)}</span>}
        </div>
        <p style={{ fontSize:13.5, color:T.muted, lineHeight:1.6, margin:"6px 0 0", minHeight:43 }}>{L(plan.desc, ar)}</p>

        <div style={{ margin:"22px 0 20px", minHeight:76 }}>
          {p.kind === "custom" && (<>
            <div style={{ fontSize:32, fontWeight:700, color:T.text, lineHeight:1.15 }}>{L("Custom", ar)}</div>
            <div className="pp-price-note">{L("Contact us for pricing", ar)}</div>
          </>)}
          {p.kind === "free" && (<>
            <div style={{ fontSize:32, fontWeight:700, color:T.text, lineHeight:1.15 }}>{L("Free", ar)}</div>
            <div className="pp-price-note">{L("No credit card needed", ar)}</div>
          </>)}
          {paid && (<>
            <div style={{ display:"flex", alignItems:"baseline", gap:6, flexWrap:"wrap" }}>
              <span style={{ fontSize:32, fontWeight:700, color:T.text, lineHeight:1.15, ...NUM }}>{money(p.charge, egp)}</span>
              <span style={{ fontSize:14, color:T.muted }}>{L(p.period === "year" ? "/ year" : "/ month", ar)}</span>
            </div>
            <div className="pp-price-note">
              {p.period === "year"
                ? (ar
                    ? <>يعادل <span style={NUM}>{money(p.perMonth, egp)}</span> في الشهر، وتوفّر {p.savePct}%</>
                    : <><span style={NUM}>{money(p.perMonth, egp)}</span> a month, you save {p.savePct}%</>)
                : L("Billed monthly", ar)}
            </div>
          </>)}
        </div>

        <a href={ctaHref} className={plan.popular ? "pp-cta primary" : "pp-cta"}>{L(plan.cta, ar)}</a>
        {!ONLINE_PAYMENT_LIVE && paid && (
          <a className="pp-wa-link" target="_blank" rel="noopener noreferrer"
             href={whatsappActivationLink({
               planName: L(plan.name, ar), billing, price: p.charge,
               currency: egp ? "EGP" : "USD", isAr: ar,
             })}>
            <WaIcon size={14}/>{L("Or pay now on WhatsApp", ar)}
          </a>
        )}
      </div>

      <ul className="pp-feats">
        {features.map(({ t, v }) => (
          <li key={L(t, false)}>
            <Tick/>
            <span>
              {L(t, ar)}
              {v !== true && <span style={{ color:T.text, fontWeight:600 }}>{": "}<span style={numStyle(L(v, ar))}>{L(v, ar)}</span></span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Cell({ v, ar }) {
  if (v === "✓") return <svg width="16" height="16" viewBox="0 0 16 16" role="img" aria-label={ar ? "متاح" : "Included"}><path d="M3.5 8.4l2.9 2.9 6.1-6.6" fill="none" stroke={T.green} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>;
  if (v === "—") return <span aria-label={ar ? "غير متاح" : "Not included"} style={{ color:"#4b5a70" }}>—</span>;
  const text = typeof v === "object" ? L(v, ar) : L(v.replace("/mo", " / month"), ar);
  return <span style={{ color:T.text, fontSize:13.5, ...numStyle(text) }}>{text}</span>;
}

const FAQ = [
  [{ en: "Can I switch plans anytime?", ar: "هل يمكنني تغيير الباقة في أي وقت؟" },
   { en: "Yes. Send us the new plan on WhatsApp and we change it on your account. A move to a cheaper plan starts when the period you paid for ends.",
     ar: "نعم. أرسل لنا الباقة الجديدة على واتساب ونغيّرها على حسابك. الانتقال لباقة أرخص يبدأ بعد انتهاء المدة المدفوعة." }],
  [{ en: "How do I pay?", ar: "كيف أدفع؟" },
   { en: "For now we take payment and activate subscriptions over WhatsApp, by bank transfer, Vodafone Cash or InstaPay. Send us the plan you want and it is active within 30 minutes of payment.",
     ar: "حاليًا نستلم الدفع ونفعّل الاشتراك عبر واتساب، بتحويل بنكي أو فودافون كاش أو InstaPay. أرسل لنا الباقة التي تريدها ويُفعَّل الاشتراك خلال 30 دقيقة من الدفع." }],
  [{ en: "What happens after the free sessions?", ar: "ماذا يحدث بعد الجلسات المجانية؟" },
   { en: "Every new account gets 5 free sessions with every Pro feature, with no card and no time limit. After the fifth session you pick a plan to keep using Posmoz. Your sessions and history stay saved.",
     ar: "كل حساب جديد يحصل على 5 جلسات مجانية بكل مميزات Pro، دون بطاقة ودون مدة محددة. بعد الجلسة الخامسة تختار باقة لتكمل. جلساتك وسجلك يبقيان محفوظين." }],
  [{ en: "Do you have prices for universities and schools?", ar: "هل توجد أسعار للجامعات والمدارس؟" },
   { en: "Yes. Universities and schools pay 49 EGP per student a month with every Pro feature. For NGOs and charities, contact us and we agree a price with you.",
     ar: "نعم. الجامعات والمدارس تدفع 49 جنيهًا للطالب في الشهر بكل مميزات Pro. للجمعيات والمؤسسات غير الربحية تواصل معنا ونتفق على السعر." }],
  [{ en: "Is the company plan per active user?", ar: "هل باقة الشركات بعدد المستخدمين الفعليين؟" },
   { en: "No. Company plans are a flat monthly price that covers your whole team up to the plan's cap (30 people on Starter, 100 on Growth), however many use it.",
     ar: "لا. باقات الشركات سعر شهري ثابت يغطي فريقك كله حتى الحد الأقصى للباقة (30 شخصًا في Starter و100 في Growth)، مهما كان عدد من يستخدمه." }],
  [{ en: "Can I get a custom quote?", ar: "هل يمكنني الحصول على عرض سعر خاص؟" },
   { en: "Yes. Teams over 100 people go on Enterprise, priced by agreement from $499 a month. Book a call and we build the package with you.",
     ar: "نعم. الفرق الأكبر من 100 شخص تكون على باقة Enterprise بسعر نتفق عليه يبدأ من 499 دولارًا في الشهر. احجز مكالمة ونجهّز الباقة معك." }],
];

export default function PricingPageStandalone() {
  const [lang, setLang] = useState(readLang);
  const ar = lang === "ar";
  const [mode, setMode] = useState("individual");
  const [billing, setBilling] = useState("yearly");
  // Start from the time zone and language so an Egyptian visitor sees pounds even
  // before (or without) the IP lookup below.
  const [egp, setEgp] = useState(() => isEgyptVisitor({ isAr: readLang() === "ar" }));

  useEffect(() => {
    try {
      const cached = sessionStorage.getItem("posmoz_geo_country");
      if (cached) { setEgp(cached==="EG"); return; }
    } catch {}
    fetch("https://get.geojs.io/v1/ip/country.json")
      .then(r=>r.json()).then(d => {
        setEgp(d?.country==="EG");
        try { sessionStorage.setItem("posmoz_geo_country", d?.country||""); } catch {}
      }).catch(()=>{});
  }, []);

  const plans = mode==="individual" ? IND_PLANS : CO_PLANS;
  // The yearly saving differs by plan (33% to 37% for individuals, 20% for
  // teams), so the switch says "up to" the largest one when they differ.
  const saves = plans.filter(p=>p.priceYearly).map(p=>Math.round((1 - p.priceYearly.usd / (p.price.usd*12)) * 100));
  const maxSave = saves.length ? Math.max(...saves) : 0;
  const saveText = saves.length && Math.min(...saves) !== maxSave
    ? (ar ? `وفّر حتى ${maxSave}%` : `Save up to ${maxSave}%`)
    : (ar ? `وفّر ${maxSave}%` : `Save ${maxSave}%`);

  return (
    <PageShell lang={lang} setLang={setLang} activePage="pricing">
      <style>{`
        body { background:${T.bg}; }
        .pp-wrap { max-width:1140px; margin:0 auto; padding:0 32px; }
        .pp-controls { display:flex; flex-wrap:wrap; gap:12px; justify-content:center; align-items:center; }
        .pp-seg { display:inline-flex; padding:4px; gap:2px; border-radius:12px; background:rgba(255,255,255,.04); border:1px solid ${T.line}; }
        .pp-seg-btn { border:0; cursor:pointer; font:inherit; font-size:14px; font-weight:600; color:${T.muted};
          background:transparent; padding:8px 16px; border-radius:9px; transition:background .15s,color .15s; }
        .pp-seg-btn:hover { color:${T.text}; }
        .pp-seg-btn.on { background:rgba(79,124,249,.18); color:${T.text}; box-shadow:inset 0 0 0 1px rgba(79,124,249,.4); }
        .pp-seg-btn:focus-visible, .pp-cta:focus-visible, .pp-wa-link:focus-visible { outline:2px solid ${T.blueText}; outline-offset:2px; }
        .pp-save { font-size:12.5px; font-weight:700; color:${T.green}; }
        .pp-grid { display:grid; gap:16px; align-items:stretch; margin-top:36px; }
        .pp-grid.n4 { grid-template-columns:repeat(4,minmax(0,1fr)); }
        .pp-grid.n3 { grid-template-columns:repeat(3,minmax(0,1fr)); max-width:900px; margin-left:auto; margin-right:auto; }
        .pp-card { background:${T.card}; border:1px solid ${T.line}; border-radius:16px; padding:24px; display:flex; flex-direction:column; min-width:0; }
        .pp-card.pop { background:${T.cardHi}; border-color:rgba(79,124,249,.55); box-shadow:0 0 0 1px rgba(79,124,249,.25); }
        .pp-pop-label { font-size:11.5px; font-weight:700; color:${T.blueText}; background:rgba(79,124,249,.12); border-radius:99px; padding:3px 10px; white-space:nowrap; }
        .pp-price-note { font-size:13px; color:${T.muted}; margin-top:6px; line-height:1.5; }
        .pp-cta { display:flex; align-items:center; justify-content:center; height:44px; border-radius:10px; font-size:14.5px; font-weight:700;
          text-decoration:none; color:${T.text}; background:rgba(255,255,255,.06); border:1px solid ${T.line}; transition:background .15s; }
        .pp-cta:hover { background:rgba(255,255,255,.1); }
        .pp-cta.primary { background:#1d5fe0; border-color:#1d5fe0; color:#fff; }
        .pp-cta.primary:hover { background:#2a6cf0; }
        .pp-wa-link { display:flex; align-items:center; justify-content:center; gap:6px; margin-top:10px; font-size:13px; font-weight:600;
          color:${T.wa}; text-decoration:none; }
        .pp-wa-link:hover { text-decoration:underline; }
        .pp-feats { list-style:none; margin:22px 0 0; padding:20px 0 0; border-top:1px solid ${T.lineSoft}; display:flex; flex-direction:column; gap:11px; }
        .pp-feats li { display:flex; gap:9px; font-size:13.5px; color:${T.sub}; line-height:1.5; }
        .pp-facts { display:flex; flex-wrap:wrap; justify-content:center; gap:8px 24px; margin-top:28px; font-size:13.5px; color:${T.muted}; }
        .pp-wa-box { max-width:640px; margin:28px auto 0; padding:16px 20px; border-radius:14px; border:1px solid rgba(37,211,102,.25);
          background:rgba(37,211,102,.05); display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; }
        .pp-wa-btn { display:inline-flex; align-items:center; gap:8px; background:${T.wa}; color:#06281a; font-weight:700; font-size:14px;
          padding:10px 16px; border-radius:10px; text-decoration:none; white-space:nowrap; }
        .pp-h2 { font-size:clamp(22px,2.6vw,30px); font-weight:700; color:${T.text}; margin:0 0 24px; letter-spacing:-.01em; }
        .pp-table-scroll { overflow-x:auto; border:1px solid ${T.line}; border-radius:16px; background:${T.card}; }
        .pp-table { width:100%; min-width:620px; border-collapse:collapse; font-size:14px; }
        .pp-table th, .pp-table td { padding:13px 16px; border-bottom:1px solid ${T.lineSoft}; text-align:center; }
        .pp-table th:first-child, .pp-table td:first-child { text-align:start; color:${T.sub}; width:38%; }
        .pp-table thead th { position:sticky; top:0; background:#0f2136; color:${T.text}; font-weight:700; }
        .pp-table .cat td { background:rgba(255,255,255,.02); color:${T.muted}; font-size:12.5px; font-weight:700; padding:10px 16px; }
        .pp-table tbody tr:last-child td { border-bottom:0; }
        .pp-faq { display:grid; grid-template-columns:1fr 1fr; gap:0 40px; }
        .pp-faq details { border-top:1px solid ${T.lineSoft}; padding:16px 0; }
        .pp-faq summary { cursor:pointer; list-style:none; font-size:15px; font-weight:600; color:${T.text}; display:flex; justify-content:space-between; gap:12px; }
        .pp-faq summary::-webkit-details-marker { display:none; }
        .pp-faq summary::after { content:"+"; color:${T.muted}; font-weight:400; font-size:18px; line-height:1; }
        .pp-faq details[open] summary::after { content:"−"; }
        .pp-faq p { font-size:14px; color:${T.muted}; line-height:1.75; margin:10px 0 0; }
        @media (max-width:1000px) { .pp-grid.n4 { grid-template-columns:repeat(2,minmax(0,1fr)); } }
        @media (max-width:760px) { .pp-faq { grid-template-columns:1fr; } .pp-grid.n3 { grid-template-columns:1fr; max-width:440px; } }
        @media (max-width:600px) {
          .pp-wrap { padding:0 16px; }
          .pp-grid.n4 { grid-template-columns:1fr; max-width:440px; margin-left:auto; margin-right:auto; }
          .pp-wa-box { justify-content:center; text-align:center; }
        }
      `}</style>

      {/* Hero: short, so the plans are on the first screen */}
      <section className="pp-wrap" style={{ paddingTop:56, textAlign:"center" }}>
        <h1 style={{ fontSize:"clamp(30px,4vw,44px)", fontWeight:700, color:T.text, margin:0, letterSpacing:"-.02em", lineHeight:1.2 }}>
          {L("Plans and prices", ar)}
        </h1>
        <p style={{ fontSize:16.5, color:T.sub, margin:"12px auto 28px", maxWidth:560, lineHeight:1.7 }}>
          {L("Start free. Paid plans are activated on WhatsApp within 30 minutes of your message.", ar)}
        </p>
        <div className="pp-controls">
          <Segmented label={ar ? "نوع الباقة" : "Plan type"} value={mode} onChange={setMode}
            options={[["individual", L("Individual", ar)], ["company", L("For Teams", ar)]]}/>
          <Segmented label={ar ? "مدة الدفع" : "Billing period"} value={billing} onChange={setBilling}
            options={[["monthly", L("Monthly", ar)], ["yearly", L("Yearly", ar)]]}/>
          <Segmented label={ar ? "العملة" : "Currency"} value={egp ? "egp" : "usd"} onChange={v=>setEgp(v==="egp")}
            options={[["usd", ar ? "دولار" : "USD"], ["egp", ar ? "جنيه" : "EGP"]]}/>
        </div>
        <div style={{ marginTop:10, minHeight:19 }}>
          {maxSave > 0 && (
            <span className="pp-save">{billing === "yearly" ? saveText : (ar ? `الدفع السنوي يوفّر حتى ${maxSave}%` : `Yearly billing saves up to ${maxSave}%`)}</span>
          )}
        </div>
      </section>

      {/* Plans */}
      <section className="pp-wrap">
        <div className={`pp-grid n${plans.length}`}>
          {plans.map(plan => <PlanCard key={plan.id || L(plan.name, false)} plan={plan} egp={egp} billing={billing} ar={ar}/>)}
        </div>

        <div className="pp-facts">
          {["5 free sessions to start", "No credit card", "Cancel anytime"].map(t => (
            <span key={t}>{L(t, ar)}</span>
          ))}
        </div>

        {!ONLINE_PAYMENT_LIVE && (
          <div className="pp-wa-box">
            <div style={{ textAlign:"start" }}>
              <div style={{ fontSize:14.5, fontWeight:700, color:T.text }}>{L("Payment is on WhatsApp for now", ar)}</div>
              <div style={{ fontSize:13, color:T.muted, marginTop:3 }}>{activationPromise(ar)}</div>
            </div>
            <a className="pp-wa-btn" href={whatsappActivationLink({ isAr: ar })} target="_blank" rel="noopener noreferrer">
              <WaIcon size={16}/>{activateLabel(ar)}<span dir="ltr" style={{ opacity:.75 }}>{SALES_WHATSAPP_DISPLAY}</span>
            </a>
          </div>
        )}
      </section>

      {/* Compare table (individual plans) */}
      {mode==="individual" && (
        <section className="pp-wrap" style={{ paddingTop:72 }}>
          <h2 className="pp-h2">{L("Compare all features", ar)}</h2>
          <div className="pp-table-scroll">
            <table className="pp-table">
              <thead>
                <tr>
                  <th scope="col">{L("Feature", ar)}</th>
                  {IND_PLANS.map(p => {
                    const pr = planPrice(p, { egp, billing });
                    return (
                      <th scope="col" key={p.id || L(p.name, false)}>
                        <div>{L(p.name, ar)}</div>
                        <div style={{ fontSize:12, fontWeight:500, color:T.muted, marginTop:2 }}>
                          {pr.kind === "free" ? <span style={NUM}>{money(0, egp)}</span>
                            : <><span style={NUM}>{money(pr.charge, egp)}</span> {L(pr.period === "year" ? "/ year" : "/ month", ar)}</>}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {COMPARE.map(({ cat, rows }) => (
                  <React.Fragment key={L(cat, false)}>
                    <tr className="cat"><td colSpan={IND_PLANS.length + 1}>{L(cat, ar)}</td></tr>
                    {rows.map(([label, ...vals]) => (
                      <tr key={L(label, false)}>
                        <th scope="row" style={{ fontWeight:400 }}>{L(label, ar)}</th>
                        {vals.map((v, i) => <td key={i}><Cell v={v} ar={ar}/></td>)}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* FAQ */}
      <section className="pp-wrap" style={{ paddingTop:72 }}>
        <h2 className="pp-h2">{L("Pricing FAQ", ar)}</h2>
        <div className="pp-faq">
          {FAQ.map(([q, a]) => (
            <details key={L(q, false)}>
              <summary>{L(q, ar)}</summary>
              <p>{L(a, ar)}</p>
            </details>
          ))}
        </div>
        <a href="/faq" style={{ display:"inline-block", marginTop:18, fontSize:14, fontWeight:600, color:T.blueText, textDecoration:"none" }}>
          {L("See all FAQ", ar)}
        </a>
      </section>

      {/* Closing */}
      <section className="pp-wrap" style={{ padding:"72px 32px 88px", textAlign:"center" }}>
        <h2 className="pp-h2" style={{ marginBottom:10 }}>{L("Start for free today", ar)}</h2>
        <p style={{ fontSize:15.5, color:T.sub, margin:"0 auto 24px", maxWidth:480, lineHeight:1.7 }}>
          {L("Posture coaching from the laptop camera, with the video kept on your device.", ar)}
        </p>
        <div style={{ display:"flex", gap:12, justifyContent:"center", flexWrap:"wrap" }}>
          <a href="/auth?mode=signup" className="pp-cta primary" style={{ padding:"0 28px" }}>{ar ? "ابدأ التجربة المجانية" : "Start free trial"}</a>
          {mode === "company" && (
            <a href={`mailto:${SUPPORT}?subject=Posmoz Demo`} className="pp-cta" style={{ padding:"0 24px" }}>{L("Book a demo", ar)}</a>
          )}
        </div>
      </section>
    </PageShell>
  );
}
