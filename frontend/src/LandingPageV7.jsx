/**
 * Posmoz — Landing Page v8
 * CRO-optimized: Hero → Social Proof → Stats → Features →
 *   How It Works → Case Studies → Pricing → Testimonials → FAQ → CTA → Footer
 * Design: Premium dark SaaS, Stripe/Linear/Vercel quality
 * RTL-ready · Mobile-first · Accessibility: WCAG 2.1 AA
 */
import React, { useState, useEffect, useRef, useCallback, createContext, useContext } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ContactModal } from "./ContactModal.jsx";
import { LegalModal } from "./LegalCompliance.jsx";
import { ONLINE_PAYMENT_LIVE, whatsappActivationLink, activateLabel } from "./lib/salesWhatsapp.js";
// Same hand-rolled stroke-icon set used throughout the authenticated app
// (sidebar, dashboard). The Features/How-It-Works sections here used raw
// platform emoji (🎯🔮🔥🤖) as their icon language instead — emoji render
// differently per OS/browser and read as a generic template rather than a
// designed product, right in the section meant to show off the product.
import { Icon } from "./LiveUI.jsx";
import ExerciseFigure from "./components/ExerciseFigure.jsx";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || "m789pppp@gmail.com";
const CALENDLY_URL  = import.meta.env.VITE_CALENDLY_URL  || `mailto:${import.meta.env.VITE_SUPPORT_EMAIL || "m789pppp@gmail.com"}?subject=Demo%20Request%20—%20Posmoz%20PostureAI&body=Hi%2C%20I%27d%20like%20to%20book%20a%20demo.%0A%0ACompany%3A%0ATeam%20size%3A%0ACountry%3A`;

// ── SPA navigation — dispatches event instead of full-page reload ─
function navTo(path) {
  if (window.__spaNavigate) {
    window.__spaNavigate(path);
    return;
  }
  const event = new CustomEvent('spa:navigate', { detail: { path } });
  window.dispatchEvent(event);
  // Fallback: full navigation if SPA handler not registered
  setTimeout(() => {
    if (!window.__spaNavigateHandled) window.location.href = path;
  }, 100);
}

// ── Scroll-triggered reveal (Framer Motion) ────────────────────────
// Same external API as before (children, delay, y) so every call site
// elsewhere in this file keeps working unchanged — now spring-eased.
function Reveal({ children, delay = 0, y = 28, style = {}, className }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      initial={reduce ? false : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.6, delay: delay / 1000, ease: [0.22, 1, 0.36, 1] }}
    >{children}</motion.div>
  );
}

// The site's actual opening moment — first paint of the Hero, not another
// scroll-triggered reveal. Same mechanics as Reveal (every element below
// still uses it for consistency) but a touch of scale on top of the
// fade+rise, slightly longer and slower, so the page visibly "opens"
// rather than just fading in like any other section further down.
function HeroReveal({ children, delay = 0, y = 22, style = {}, className }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      initial={reduce ? false : { opacity: 0, y, scale: .97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.8, delay: delay / 1000, ease: [0.16, 1, 0.3, 1] }}
    >{children}</motion.div>
  );
}

// Stagger container — wraps a group of children so they cascade in
// one after another on scroll, instead of each needing its own delay.
// `revealed`: once a group has played its entrance, children that mount later
// (the pricing cards swap when Individual/Company changes) must appear at rest.
// whileInView only fires once, so a card that mounted after it stayed at the
// "hidden" variant — opacity 0 — until something else re-rendered the group.
const StaggerRevealed = createContext(false);
function Stagger({ children, gap = 0.08, style = {}, className, onRevealed }) {
  const reduce = useReducedMotion();
  const [revealed, setRevealed] = useState(false);
  return (
    <StaggerRevealed.Provider value={revealed || !!reduce}>
      <motion.div
        className={className}
        style={style}
        initial={reduce ? false : "hidden"}
        whileInView="show"
        animate={revealed ? "show" : undefined}
        onViewportEnter={() => { if (!revealed) { setRevealed(true); onRevealed?.(); } }}
        viewport={{ once: true, amount: 0.15 }}
        variants={{ hidden:{}, show:{ transition:{ staggerChildren: gap } } }}
      >{children}</motion.div>
    </StaggerRevealed.Provider>
  );
}
function StaggerItem({ children, y = 24, style = {}, className }) {
  const revealed = useContext(StaggerRevealed);
  return (
    <motion.div
      className={className}
      style={style}
      initial={revealed ? false : undefined}
      variants={{ hidden:{ opacity:0, y }, show:{ opacity:1, y:0,
        transition:{ duration:.55, ease:[0.22,1,0.36,1] } } }}
    >{children}</motion.div>
  );
}


// ── Currency detection ──────────────────────────────────────────────
// Real IP-based country lookup (not language!) — a Saudi visitor browsing
// in Arabic still pays USD via Stripe; an Egyptian visitor browsing in
// English still pays EGP via Kashier. Detected once per browser session,
// cached, with a silent fallback to the language heuristic if the lookup
// fails (ad-blockers, offline, slow network) — never breaks the page.
function useCurrency(arFallback) {
  const [country, setCountry] = useState(() => {
    try { return sessionStorage.getItem("posmoz_geo_country") || null; } catch { return null; }
  });
  const [override, setOverrideState] = useState(() => {
    try { return sessionStorage.getItem("posmoz_currency_override") || null; } catch { return null; }
  });

  useEffect(() => {
    if (country) return; // already cached this session
    let cancelled = false;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    fetch("https://get.geojs.io/v1/ip/country.json", { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data?.country) return;
        setCountry(data.country);
        try { sessionStorage.setItem("posmoz_geo_country", data.country); } catch {}
      })
      .catch(() => {}) // silent — falls back to language heuristic below
      .finally(() => clearTimeout(t));
    return () => { cancelled = true; ctrl.abort(); clearTimeout(t); };
  }, [country]);

  const setOverride = (code) => {
    setOverrideState(code);
    try { sessionStorage.setItem("posmoz_currency_override", code); } catch {}
  };

  const isEgypt = override ? override === "EGP" : (country ? country === "EG" : arFallback);
  return { isEgypt, setOverride };
}

// ── Design tokens (brand colors — unchanged) ───────────────────────
const LPV7_TOKENS = {
  bg:    "#030b14",
  bg1:   "#040d18",
  bg2:   "#06111e",
  surf:  "#0a1828",
  card:  "#0d1f33",
  border:"rgba(148,163,184,.08)",
  borderM:"rgba(148,163,184,.16)",
  text:  "#e8f0ff",
  sub:   "#94a3b8",
  muted: "#8896ac",
  blue:  "#4f7cf9",
  indigo:"#818cf8",
  sky:   "#22d3ee",
  green: "#10d9a0",
  amber: "#f59e0b",
  red:   "#f87171",
  violet:"#a78bfa",
  gBlue: "linear-gradient(135deg,#4f7cf9,#22d3ee)",
  gHero: "linear-gradient(130deg,#818cf8 0%,#22d3ee 45%,#10d9a0 100%)",
  gCard: "linear-gradient(140deg,rgba(79,124,249,.08),rgba(34,211,238,.04))",
};

// ── Type & layout scale ─────────────────────────────────────────────
// font-display: characterful, bilingual (AR+LAT in one face) → IBM Plex Sans Arabic
// font-mono: precision data — scores, stats, badges → IBM Plex Mono
const FONT_DISPLAY = "'IBM Plex Sans Arabic','Segoe UI',system-ui,sans-serif";
const FONT_MONO    = "'IBM Plex Mono','Segoe UI',monospace";

const TYPE = {
  hero:    { fontSize:"clamp(40px,4.6vw + 14px,72px)", lineHeight:1.06, letterSpacing:"-.03em", fontWeight:800 },
  h2:      { fontSize:"clamp(28px,2.6vw + 14px,48px)", lineHeight:1.12, letterSpacing:"-.025em", fontWeight:800 },
  h3:      { fontSize:"clamp(19px,1vw + 14px,24px)",   lineHeight:1.25, letterSpacing:"-.015em", fontWeight:700 },
  body:    { fontSize:"clamp(16px,.3vw + 15px,18px)",  lineHeight:1.7 },
  bodySm:  { fontSize:15, lineHeight:1.65 },
  eyebrow: { fontSize:13, fontWeight:600, letterSpacing:".08em", textTransform:"uppercase" },
};

// ── Shared styles ─────────────────────────────────────────────────
const btn = (variant = "primary", size = "md") => {
  const sizes = { sm: { h:40, pad:"0 18px", fs:14 }, md: { h:46, pad:"0 24px", fs:15 }, lg: { h:52, pad:"0 32px", fs:16.5 } };
  const s = sizes[size];
  const base = {
    display: "inline-flex", alignItems: "center", justifyContent:"center", gap: 8,
    height: s.h, padding: s.pad, borderRadius: 12, fontWeight: 600,
    fontSize: s.fs, cursor: "pointer",
    transition: "transform .25s cubic-bezier(.16,1,.3,1), box-shadow .25s, background .25s, border-color .25s",
    border: "none", textDecoration: "none", letterSpacing: "-.01em", whiteSpace:"nowrap",
    fontFamily: "inherit", lineHeight: 1,
  };
  if (variant === "primary") return { ...base,
    background: LPV7_TOKENS.gBlue, color: "#fff",
    boxShadow: "0 4px 24px rgba(79,124,249,.35)",
  };
  if (variant === "ghost") return { ...base,
    background: "rgba(255,255,255,.05)", color: LPV7_TOKENS.text,
    border: `1px solid ${LPV7_TOKENS.border}`,
  };
  if (variant === "outline") return { ...base,
    background: "transparent", color: LPV7_TOKENS.indigo,
    border: `1px solid rgba(129,140,248,.4)`,
  };
  return base;
};

// Pre-computed card styles — avoids object allocation on every render
const CARD_BASE = { borderRadius: 20, padding: 32 };
const CARD_GLOW  = { ...CARD_BASE, background:LPV7_TOKENS.card, border:"1px solid rgba(79,124,249,.25)", boxShadow:"0 0 40px rgba(79,124,249,.08),0 8px 32px rgba(0,0,0,.3)" };
const CARD_PLAIN = { ...CARD_BASE, background:LPV7_TOKENS.card, border:"1px solid "+LPV7_TOKENS.border, boxShadow:"0 4px 24px rgba(0,0,0,.25)" };
const card = (glow = false) => glow ? CARD_GLOW : CARD_PLAIN;

// Eyebrow pill — used above most section headings
function Eyebrow({ children, color = LPV7_TOKENS.indigo, bg = "rgba(129,140,248,.1)", border = "rgba(129,140,248,.2)" }) {
  return (
    <span style={{
      background:bg, border:`1px solid ${border}`, borderRadius:100,
      padding:"6px 16px", display:"inline-block", marginBottom:18,
      color, ...TYPE.eyebrow,
    }}>{children}</span>
  );
}

// Section heading block — eyebrow + title + optional sub, centered
function SectionHead({ eyebrow, eyebrowColor, eyebrowBg, eyebrowBorder, title, sub, subMax = 560, align = "center" }) {
  return (
    <Reveal>
      <div style={{ textAlign:align, marginBottom:"clamp(32px,4vw,56px)",
        marginInline: align==="center" ? "auto" : 0 }}>
        {eyebrow && <Eyebrow color={eyebrowColor} bg={eyebrowBg} border={eyebrowBorder}>{eyebrow}</Eyebrow>}
        <h2 style={{ ...TYPE.h2, color:LPV7_TOKENS.text, margin:"0 0 18px", fontFamily:FONT_DISPLAY }}>{title}</h2>
        {sub && <p style={{ ...TYPE.body, color:LPV7_TOKENS.sub, maxWidth:subMax, margin: align==="center" ? "0 auto" : 0 }}>{sub}</p>}
      </div>
    </Reveal>
  );
}

// ── Global stylesheet ─────────────────────────────────────────────
function GlobalStyle() {
  return (
    <style>{`
      *{box-sizing:border-box}
      html{scroll-behavior:smooth}
      ::selection{background:rgba(79,124,249,.32);color:#fff}

      .lp-wrap{max-width:1200px;margin:0 auto;width:100%;padding:0 32px}
      /* scroll-margin-top clears the 68px fixed nav — without it every anchor
         jump (#pricing, #faq, footer links, deep links) parked the section's
         eyebrow underneath the nav bar. */
      .lp-section{padding:60px 32px;scroll-margin-top:84px}

      /* cards */
      .lp-lift{transition:transform .28s cubic-bezier(.16,1,.3,1),box-shadow .28s,border-color .28s;will-change:transform}
      /* content-visibility:auto was applied to every section with a 500px
         intrinsic-size placeholder. Real sections are far taller (Pricing +
         comparison table is several thousand px), so anchor scrolling computed
         its target against the compressed layout and then the sections expanded
         mid-flight — you landed short of the target, and the scroll-progress bar
         jumped backwards as scrollHeight grew. The contain:layout style part is
         kept: it actually helps here and it doesn't fake heights. */
      .lp-section{contain:layout style}
      .lp-lift:hover{transform:translateY(-5px);box-shadow:0 20px 48px rgba(0,0,0,.38),0 0 0 1px rgba(79,124,249,.1)}

      /* buttons — shimmer sweep on hover */
      .lp-btn{transition:transform .22s cubic-bezier(.16,1,.3,1),box-shadow .22s;position:relative;overflow:hidden;will-change:transform}
      /* CSS-only reveal — replaces some Framer Motion IntersectionObservers */
      @media(prefers-reduced-motion:no-preference){
        .lp-reveal{opacity:0;transform:translateY(20px);transition:opacity .6s ease,transform .6s ease}
        .lp-reveal.lp-visible{opacity:1;transform:none}
      }
      .lp-btn::after{content:"";position:absolute;inset:0;background:linear-gradient(105deg,transparent 38%,rgba(255,255,255,.16) 50%,transparent 62%);transform:translateX(-120%);transition:transform .55s ease;pointer-events:none}
      .lp-btn:hover::after{transform:translateX(120%)}
      .lp-btn:hover{transform:translateY(-2px)}
      .lp-btn:active{transform:translateY(0) scale(.97)}
      .lp-btn-primary{background:linear-gradient(135deg,#1a56db,#0891b2)!important;box-shadow:0 4px 20px rgba(26,86,219,.38)!important}
      .lp-btn-primary:hover{box-shadow:0 10px 36px rgba(26,86,219,.52)!important}
      .lp-btn-ghost:hover{background:rgba(255,255,255,.08)!important;border-color:rgba(148,163,184,.2)!important}

      /* animations */
      @keyframes lp-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.42;transform:scale(1.65)}}
      @keyframes lp-drift-a{0%,100%{transform:translate(-50%,-50%)}50%{transform:translate(-46%,-54%)}}
      @keyframes lp-drift-b{0%,100%{transform:translate(0,0)}50%{transform:translate(3%,-4%)}}
      @keyframes lp-float-10{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}
      @keyframes lp-float-8{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
      @keyframes lp-float-6{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
      .lp-drift-a{animation:lp-drift-a 20s ease-in-out infinite;will-change:transform}
      .lp-drift-b{animation:lp-drift-b 26s ease-in-out infinite;will-change:transform}

      :focus-visible{outline:2px solid #4f7cf9;outline-offset:3px;border-radius:4px}

      /* hero */
      .lp-hero-grid{display:grid;grid-template-columns:1fr 1.05fr;gap:clamp(32px,4vw,64px);align-items:center;min-width:0}
      .lp-hero-grid>*{min-width:0}
      @media(max-width:900px){.lp-hero-grid{grid-template-columns:1fr}.lp-hero-right{display:none!important}}

      /* nav */
      @media(max-width:860px){.lp-nav-links,.lp-nav-actions{display:none!important}.lp-nav-burger{display:flex!important}}

      /* grids */
      /* min-width:0 on every grid + its direct children: by default a 1fr
         track (or flex item) refuses to shrink below its content's
         min-content size, which is how one long unbreakable string (a
         button label, a badge, a stat) can silently force the whole
         column — and the page — wider than the viewport on mobile. This
         is the general fix for the bug class that caused the hero
         overflow above, applied to every grid on the page, not just
         the hero, since it can just as easily resurface in e.g. the
         testimonial cards' outcome-badge text. */
      .lp-stats-grid,.lp-features-wrap,.lp-how-grid,.lp-cases-grid,
      .lp-pricing-grid,.lp-testi-grid,.lp-testi-inner,.lp-footer-grid,
      .lp-sp-stats{min-width:0}
      .lp-stats-grid>*,.lp-features-wrap>*,.lp-how-grid>*,.lp-cases-grid>*,
      .lp-pricing-grid>*,.lp-testi-grid>*,.lp-testi-inner>*,.lp-footer-grid>*,
      .lp-sp-stats>*{min-width:0}
      .lp-stats-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}
      .lp-features-wrap{display:grid;grid-template-columns:1fr 1fr;gap:36px;align-items:start}
      .lp-how-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:28px}
      .lp-cases-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
      .lp-pricing-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px}
      .lp-testi-grid,.lp-testi-inner{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
      .lp-footer-grid{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr 1fr;gap:32px 24px}
      .lp-sp-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
      .lp-sp-row2{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px}

      /* tablet */
      @media(max-width:1024px){
        .lp-wrap{padding:0 20px}.lp-section{padding:56px 20px}
        .lp-footer-grid{grid-template-columns:1.2fr 1fr 1fr;gap:28px 20px}
        .lp-stats-grid{grid-template-columns:repeat(2,1fr)}
        .lp-features-wrap{gap:24px}
        .lp-pricing-grid{grid-template-columns:1fr!important}
        .lp-how-grid{grid-template-columns:repeat(3,1fr);gap:16px}
        .lp-cases-grid{grid-template-columns:1fr 1fr!important}
        .lp-testi-grid,.lp-testi-inner{grid-template-columns:1fr 1fr!important}
        .lp-popular-card{transform:none!important}
        .lp-sp-row2{flex-direction:column;align-items:flex-start;gap:12px}
      }

      /* mobile */
      @media(max-width:720px){
        .lp-how-grid{grid-template-columns:1fr;gap:20px}
        .lp-testi-grid,.lp-testi-inner{grid-template-columns:1fr}
        .lp-timeline-line{display:none!important}
        .lp-timeline-node{margin-top:0!important;margin-bottom:16px!important}
      }
      /* Below ~480px two columns leaves ~174px per card, and these cards hold a
         headline number, a label AND a source caption — "On-device" broke to
         "On-" / "device" and the caption wrapped to three words a line. One
         column is the only honest fit on a phone. */
      @media(max-width:480px){
        .lp-stats-grid{grid-template-columns:1fr!important;gap:12px!important}
        .lp-sp-stats{grid-template-columns:1fr!important}
        /* lp-footer-grid:1fr!important used to live here too. Since
           !important wins regardless of source order, it silently beat the
           later, non-!important ".lp-footer-grid{grid-template-columns:1fr
           1fr}" rule below at every width under 640px — every phone visitor
           got the footer's 5 link groups fully stacked in one column with
           generous per-link padding between them, instead of the intended
           2-column layout, making it absurdly long to scroll through. */
      }
      @media(max-width:640px){
        .lp-wrap{padding:0 16px}.lp-section{padding:52px 16px}
        .lp-stats-grid{grid-template-columns:repeat(2,1fr);gap:10px}
        .lp-cases-grid{grid-template-columns:1fr}
        .lp-features-wrap{grid-template-columns:1fr}
        .lp-pricing-grid{grid-template-columns:1fr;max-width:400px;margin:0 auto}
        .lp-footer-grid{grid-template-columns:1fr 1fr}
        .lp-sp-stats{grid-template-columns:repeat(2,1fr)}
        /* CTA button text (e.g. "Free 7-Day Trial — For My Team") can't fit
           on one line at this width; white-space:nowrap forced a ~376px
           min-content size that the 1fr hero grid track had to honor,
           pushing the whole hero column past the viewport edge. Let long
           CTAs wrap to two lines instead of forcing horizontal overflow. */
        .lp-btn{white-space:normal!important;height:auto!important;min-height:46px;line-height:1.3;text-align:center}
      }

      @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.lp-btn::after{display:none}}
      @media(max-width:640px){.lp-popular-card{transform:none!important}}
      @media(max-width:900px){.lp-hero-mobile-stats{display:flex!important}}
    `}</style>
  );
}


// ── Scroll progress bar — REMOVED on the owner's instruction ───────
// A thin gradient bar fixed to the very top of the viewport that fills
// as the visitor scrolls — a generic SaaS-template trope, flagged as
// reading as obviously AI-generated rather than a deliberate design
// choice for this product.

// ── Navigation ────────────────────────────────────────────────────
function Nav({ lang, setLang, onCTA }) {
  const [scrolled,     setScrolled]     = useState(false);
  const [mobileOpen,   setMobileOpen]   = useState(false);

  // Lock body scroll when mobile menu is open
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen]);
  const [activeSection,setActiveSection]= useState("");

  useEffect(() => {
    let ticking = false;
    const h = () => {
      if (!ticking) {
        requestAnimationFrame(() => { setScrolled(window.scrollY > 48); ticking = false; });
        ticking = true;
      }
    };
    window.addEventListener("scroll", h, { passive:true });
    return () => window.removeEventListener("scroll", h);
  }, []);

  useEffect(() => {
    // "faq" was missing, so the FAQ nav link could never show as active even
    // while you were reading it. The callback also only ever SET the active
    // section — with no else branch, the last section stayed highlighted after
    // you scrolled past everything (e.g. sitting in the footer still lit "FAQ").
    const ids = ["features","casestudies","pricing","how","faq"];
    const obs = new IntersectionObserver(
      entries => entries.forEach(e => {
        if (e.isIntersecting) setActiveSection(e.target.id);
        else setActiveSection(cur => (cur === e.target.id ? "" : cur));
      }),
      { rootMargin:"-20% 0px -50% 0px", threshold: 0.1 }
    );
    ids.forEach(id => { const el=document.getElementById(id); if(el) obs.observe(el); });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const h = () => { if(window.innerWidth>860) setMobileOpen(false); };
    let debounce;
    const dh = () => { clearTimeout(debounce); debounce = setTimeout(h, 150); };
    window.addEventListener("resize", dh);
    return () => { window.removeEventListener("resize", dh); clearTimeout(debounce); };
  }, []);

  const ar = lang === "ar";

  const navItems = ar ? [
    { label:"المنتج",    href:"/product",       id:"features",     anchor:"#features" },
    { label:"الحلول",   href:"/solutions",     id:"casestudies",  anchor:"#casestudies" },
    { label:"الأسعار",  href:"/pricing",       id:"pricing",      anchor:"#pricing" },
    { label:"كيف يعمل", href:"/how-it-works",  id:"how",          anchor:"#how" },
    { label:"الأسئلة",  href:"/faq",           id:"faq",          anchor:"#faq" },
  ] : [
    { label:"Product",     href:"/product",      id:"features",    anchor:"#features" },
    { label:"Solutions",   href:"/solutions",    id:"casestudies", anchor:"#casestudies" },
    { label:"Pricing",     href:"/pricing",      id:"pricing",     anchor:"#pricing" },
    { label:"How it works",href:"/how-it-works", id:"how",         anchor:"#how" },
    { label:"FAQ",         href:"/faq",          id:"faq",         anchor:"#faq" },
  ];

  return (
    <>
      <nav style={{
        position:"fixed", top:0, left:0, right:0, zIndex:1000,
        background: scrolled || mobileOpen
          ? "rgba(3,8,18,.95)"
          : "rgba(3,8,18,.45)",
        backdropFilter:"blur(4px)",
        WebkitBackdropFilter:"blur(4px)",
        borderBottom:`1px solid ${scrolled ? "rgba(255,255,255,.08)" : "transparent"}`,
        boxShadow: scrolled ? "0 2px 40px rgba(0,0,0,.4)" : "none",
        transition:"background .3s, border-color .3s, box-shadow .3s",
      }}>
        <div className="lp-wrap" style={{ height:68, display:"flex", alignItems:"center", justifyContent:"space-between", gap:16 }}>

          {/* ── Logo ── */}
          <button type="button" onClick={e=>{e.preventDefault(); window.scrollTo({top:0,behavior:"smooth"});}}
            aria-label={ar ? "الصفحة الرئيسية" : "Back to top"}
            style={{ display:"flex", alignItems:"center", gap:10, textDecoration:"none", flexShrink:0,
              background:"none", border:"none", padding:0, font:"inherit", color:"inherit", cursor:"pointer" }}>
            <div style={{
              width:36, height:36, borderRadius:10, flexShrink:0,
              background:"linear-gradient(135deg,#1a56db,#0891b2)",
              display:"flex", alignItems:"center", justifyContent:"center",
              fontSize:18, color:"#fff", fontWeight:900,
              boxShadow:"0 4px 16px rgba(26,86,219,.45)",
            }}><img src="/posmoz-mark-128.png" alt="Posmoz" style={{width:"100%",height:"100%",objectFit:"contain",padding:"12%",boxSizing:"border-box",background:"#0b1430",borderRadius:"inherit",display:"block"}}/></div>
            <div style={{ lineHeight:1.15 }}>
              <div style={{ fontWeight:800, fontSize:15, color:"#f1f5f9", letterSpacing:"-.025em", fontFamily:FONT_DISPLAY }}>Posmoz</div>
              <div style={{ fontSize:10.5, color:"#8896ac", letterSpacing:".05em", textTransform:"uppercase", marginTop:1 }}>{ar ? "تدريب الوضعية بالذكاء الاصطناعي" : "AI Posture Coaching"}</div>
            </div>
          </button>

          {/* ── Center links ── */}
          <div className="lp-nav-links" style={{ display:"flex", alignItems:"center", gap:1, flex:1, justifyContent:"center" }}>
            {navItems.map(({ label, href, id, anchor }) => {
              const active = activeSection === id;
              return (
                <a key={label} href={href}
                  style={{
                    position:"relative", display:"flex", alignItems:"center",
                    color: active ? "#f1f5f9" : "#8896ac",
                    textDecoration:"none", padding:"8px 14px", borderRadius:8,
                    fontSize:13.5, fontWeight: active ? 600 : 500,
                    transition:"color .2s",
                  }}
                  onMouseEnter={e => e.currentTarget.style.color="#f1f5f9"}
                  onMouseLeave={e => e.currentTarget.style.color = active ? "#f1f5f9" : "#8896ac"}>
                  {label}
                  {active && (
                    <span style={{
                      position:"absolute", bottom:2, left:"50%", transform:"translateX(-50%)",
                      width:20, height:2, borderRadius:2,
                      background:"linear-gradient(90deg,#4f7cf9,#22d3ee)",
                    }}/>
                  )}
                </a>
              );
            })}
          </div>

          {/* ── Right actions ── */}
          <div className="lp-nav-actions" style={{ display:"flex", alignItems:"center", gap:8, flexShrink:0 }}>
            {/* Language toggle */}
            <button onClick={() => setLang(ar ? "en" : "ar")} style={{
              background:"rgba(255,255,255,.05)", border:"1px solid rgba(255,255,255,.09)",
              color:"#8896ac", padding:"6px 12px", borderRadius:8,
              cursor:"pointer", fontSize:12.5, fontWeight:500, fontFamily:"inherit",
              transition:"all .18s", display:"flex", alignItems:"center", gap:5,
            }}
            onMouseEnter={e=>{e.currentTarget.style.color="#f1f5f9";e.currentTarget.style.borderColor="rgba(255,255,255,.18)"}}
            onMouseLeave={e=>{e.currentTarget.style.color="#8896ac";e.currentTarget.style.borderColor="rgba(255,255,255,.09)"}}>
              🌐 {ar ? "EN" : "عربي"}
            </button>
            {/* Log in */}
            <button type="button" onClick={e=>{e.preventDefault();navTo("/auth");}} style={{
              color:"#94a3b8", textDecoration:"none", fontSize:13.5,
              fontWeight:500, padding:"8px 10px", borderRadius:8,
              transition:"color .18s",
              background:"none", border:"none", fontFamily:"inherit", cursor:"pointer",
            }}
            onMouseEnter={e=>e.currentTarget.style.color="#f1f5f9"}
            onMouseLeave={e=>e.currentTarget.style.color="#94a3b8"}>
              {ar ? "دخول" : "Log in"}
            </button>
            {/* CTA */}
            <button type="button" className="lp-btn lp-btn-primary"
              onClick={e=>{e.preventDefault();onCTA(e);navTo("/auth?mode=signup");}}
              style={{
                ...btn("primary","sm"), borderRadius:10,
                background:"linear-gradient(135deg,#1a56db,#0891b2)",
                fontSize:13, padding:"0 18px", height:38,
              }}>
              {ar ? "ابدأ مجاناً" : "Start Free Trial"}
            </button>
          </div>

          {/* ── Burger ── */}
          <button aria-label="Menu" aria-expanded={mobileOpen}
            className="lp-nav-burger"
            onClick={() => setMobileOpen(o=>!o)}
            style={{
              display:"none", width:40, height:40, borderRadius:9, flexShrink:0,
              background:"rgba(255,255,255,.05)", border:"1px solid rgba(255,255,255,.09)",
              cursor:"pointer", alignItems:"center", justifyContent:"center",
            }}>
            <div style={{ width:18, height:12, position:"relative" }}>
              {[0,1,2].map(i => (
                <span key={i} style={{
                  position:"absolute", left:0, right:0, height:1.5, borderRadius:2,
                  background:"#e2e8f0", top: i===0?0:i===1?5.5:11,
                  transition:"transform .25s, opacity .2s",
                  transform: mobileOpen
                    ? (i===0?"translateY(5.5px) rotate(45deg)":i===1?"scaleX(0)":"translateY(-5.5px) rotate(-45deg)")
                    : "none",
                  opacity: mobileOpen&&i===1 ? 0 : 1,
                }}/>
              ))}
            </div>
          </button>
        </div>

        {/* ── Mobile panel ──
            The panel lives inside a position:fixed nav and body scroll is
            locked while it's open, so without a height cap its bottom rows
            (Log in / Start Free Trial, and the language toggle) were simply
            unreachable on short viewports — a phone in landscape has ~330px
            of viewport and this panel is ~445px tall. Cap it to what's left
            below the 68px bar and let it scroll. */}
        {mobileOpen && (
          <div style={{
            borderTop:"1px solid rgba(255,255,255,.07)",
            background:"rgba(3,8,18,.98)",
            maxHeight:"calc(100dvh - 68px)", overflowY:"auto",
            WebkitOverflowScrolling:"touch",
          }}>
            <div style={{ padding:"12px 20px 24px", display:"flex", flexDirection:"column" }}>
              {navItems.map(({ label, href }) => (
                <a key={label} href={href} onClick={()=>setMobileOpen(false)} style={{
                  color:"#94a3b8", textDecoration:"none", padding:"13px 4px",
                  fontSize:15, fontWeight:500, borderBottom:"1px solid rgba(255,255,255,.06)",
                  display:"flex", alignItems:"center", justifyContent:"space-between",
                  transition:"color .18s",
                }}
                onMouseEnter={e=>e.currentTarget.style.color="#f1f5f9"}
                onMouseLeave={e=>e.currentTarget.style.color="#94a3b8"}>
                  {label}
                  {/* chevron points along the reading direction */}
                  <span style={{ fontSize:12, color:"#8896ac" }} aria-hidden="true">{ar ? "‹" : "›"}</span>
                </a>
              ))}
              <div style={{ display:"flex", gap:10, marginTop:18 }}>
                <button type="button" onClick={e=>{e.preventDefault();setMobileOpen(false);navTo("/auth");}}
                  style={{
                    flex:1, textAlign:"center", padding:"11px", borderRadius:10,
                    border:"1px solid rgba(255,255,255,.12)", color:"#94a3b8",
                    textDecoration:"none", fontSize:14, fontWeight:500,
                    background:"none", fontFamily:"inherit", cursor:"pointer",
                  }}>
                  {ar ? "دخول" : "Log in"}
                </button>
                <button type="button" className="lp-btn lp-btn-primary"
                  onClick={e=>{e.preventDefault();setMobileOpen(false);onCTA(e);navTo("/auth?mode=signup");}}
                  style={{ ...btn("primary","md"), flex:1, borderRadius:10, fontSize:14 }}>
                  {ar ? "ابدأ مجاناً" : "Start Free Trial"}
                </button>
              </div>
              <button onClick={() => setLang(ar ? "en" : "ar")} style={{
                marginTop:12, background:"rgba(255,255,255,.05)", border:"1px solid rgba(255,255,255,.1)",
                color:"#8896ac", fontSize:12.5, cursor:"pointer", textAlign:"center",
                fontFamily:"inherit", borderRadius:8, padding:"8px 16px",
                display:"flex", alignItems:"center", justifyContent:"center", gap:6, width:"100%",
              }}>🌐 {ar ? "🇬🇧 EN — Switch to English" : "🇪🇬 عربي — التبديل للعربية"}</button>
            </div>
          </div>
        )}
      </nav>
      <style>{`@media(max-width:860px){.lp-nav-links,.lp-nav-actions{display:none!important}.lp-nav-burger{display:flex!important}}`}</style>
    </>
  );
}

// ── Hero ──────────────────────────────────────────────────────────
function Hero({ lang, onCTA, mode, setMode }) {
  const ar = lang === "ar";
  const reduce = useReducedMotion();
  const isCompany = mode === "company";
  const [demoScore, setDemoScore] = useState(89);
  // #11: camera demo consent gate — user must click "Start Demo" first
  const [demoStarted, setDemoStarted] = useState(false);
  const heroRef = useRef(null);
  useEffect(() => {
    // Smooth demo score oscillation — looks realistic without being jarring.
    // This ran on an unconditional setInterval before, re-rendering React
    // every 2.2s for as long as the tab stayed open — including long after
    // the visitor had scrolled past the hero and it was off-screen, for
    // the entire rest of the page. Paused via IntersectionObserver so it
    // only ticks while the hero is actually visible.
    const el = heroRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const sequence = [89,91,88,93,90,87,92,89,94,91,88,90];
    let idx = 0, iv = null;
    const start = () => { if (!iv) iv = setInterval(() => {
      idx = (idx + 1) % sequence.length;
      setDemoScore(sequence[idx]);
    }, 2200); };
    const stop = () => { if (iv) { clearInterval(iv); iv = null; } };
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) start(); else stop();
    }, { threshold:.1 });
    obs.observe(el);
    return () => { stop(); obs.disconnect(); };
  }, []);

  const scoreColor = demoScore >= 80 ? LPV7_TOKENS.green : demoScore >= 60 ? LPV7_TOKENS.amber : LPV7_TOKENS.red;
  // CSS-driven float: no JS thread involvement, GPU-composited
  const float = (delay = 0, dist = 10) => reduce ? {} : {
    style: { animation: `lp-float-${dist} ${5 + delay}s ease-in-out ${delay}s infinite` },
  };

  return (
    <section ref={heroRef} style={{
      // 100dvh, not 100vh: on iOS Safari / Chrome Android 100vh is the
      // expanded-chrome height, so the hero's CTA row and scroll cue sat below
      // the actually-visible fold on first paint. StandaloneLayout already
      // uses dvh; this file hadn't been updated.
      minHeight: "100dvh", display:"flex", alignItems:"center",
      padding:"clamp(68px,8vw,110px) 24px clamp(48px,5vw,72px)", position:"relative", overflow:"hidden",
    }}>
      {/* Ambient background — fades in on load instead of being fully
          opaque from the very first frame, so the page's atmosphere
          settles in alongside the foreground content rather than the
          background just snapping to full strength while only the text
          animates. */}
      <motion.div
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1.4, ease: "easeOut" }}
        style={{ position:"absolute", inset:0, pointerEvents:"none" }}>
        <div className="lp-drift-a" style={{
          position:"absolute", top:"8%", left:"58%",
          width:680, height:680,
          background:"radial-gradient(circle,rgba(79,124,249,.16) 0%,transparent 70%)",
          borderRadius:"50%", transform:"translate(-50%,-50%)",
        }}/>
        <div className="lp-drift-b" style={{
          position:"absolute", bottom:"12%", left:"14%",
          width:460, height:460,
          background:"radial-gradient(circle,rgba(16,217,160,.1) 0%,transparent 70%)",
          borderRadius:"50%",
        }}/>
        <div style={{
          position:"absolute", top:"42%", right:"6%",
          width:320, height:320,
          background:"radial-gradient(circle,rgba(34,211,238,.08) 0%,transparent 70%)",
          borderRadius:"50%",
        }}/>
        {/* Grid */}
        <svg aria-hidden="true" focusable="false" style={{ position:"absolute", inset:0, width:"100%", height:"100%", opacity:.04 }}
          xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0L0 0 0 40" fill="none" stroke={LPV7_TOKENS.text} strokeWidth=".5"/>
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)"/>
        </svg>
      </motion.div>

      <div className="lp-wrap" style={{ width:"100%", position:"relative" }}>
        <div className="lp-hero-grid" style={{ direction: ar ? "rtl" : "ltr" }}>
        {/* Left */}
        <div>
          <HeroReveal>
            {/* Individual / Company toggle — drives the rest of the page */}
            <div style={{
              display:"inline-flex", alignItems:"center", gap:3,
              background:"rgba(255,255,255,.05)", border:`1px solid ${LPV7_TOKENS.border}`,
              borderRadius:100, padding:4, marginBottom:24,
            }}>
              {[
                { id:"individual", en:"👤 Individual", ar:"👤 فردي" },
                { id:"company",    en:"🏢 Company & Teams", ar:"🏢 شركات وفرق" },
              ].map(m => (
                <button key={m.id} onClick={()=>setMode(m.id)} style={{
                  padding:"8px 18px", borderRadius:99, border:"none",
                  fontSize:13.5, fontWeight:600, cursor:"pointer",
                  // Was the full 3-stop hero gradient on a small toggle button
                  // — the same treatment reserved for the headline and primary
                  // CTA, reused here for a secondary control. A solid fill
                  // reads as a deliberate choice; the gradient everywhere
                  // reads as a theme applied uniformly rather than designed
                  // per element.
                  background: mode===m.id ? LPV7_TOKENS.blue : "transparent",
                  color: mode===m.id ? "#06121f" : LPV7_TOKENS.sub,
                  boxShadow: mode===m.id ? "0 2px 12px rgba(79,124,249,.3)" : "none",
                  transition:"background .25s, color .25s, box-shadow .25s",
                }}>
                  {ar ? m.ar : m.en}
                </button>
              ))}
            </div>
          </HeroReveal>

          {/* "Now Available · Free to Start" pill removed — a second rounded
              badge stacked directly above the headline, saying nothing the
              CTA button and the trust checkmarks below don't already say.
              Two badges in a row before the headline even starts is the
              generic-template beat; cutting straight to the toggle, then the
              headline, reads more deliberate. */}

          <HeroReveal delay={160}>
            <h1 style={{
              ...TYPE.hero, color:LPV7_TOKENS.text, margin:"0 0 24px", fontFamily:FONT_DISPLAY,
            }}>
              {isCompany ? (
                ar
                  ? <><span style={{ background:LPV7_TOKENS.gHero, WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>وضعية أحسن لفريقك</span>{" "}بدون أجهزة إضافية</>
                  : <>Better Posture <span style={{ background:LPV7_TOKENS.gHero, WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>Habits</span><br/>with AI Posture Coaching</>
              ) : (
                // Was "...in 2 Weeks" / "...في أسبوعين فقط" — a specific medical
                // timeline this product has no data to support, sitting right
                // next to the 47% stat that IS properly attributed below. A
                // health product promising a cure timeframe it can't back up is
                // exactly the kind of claim this pass is here to remove.
                ar
                  ? <>قعدة أحسن على مكتبك<br/><span style={{ background:LPV7_TOKENS.gHero, WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>من النهاردة</span></>
                  : <>Better Posture at Your Desk<br/><span style={{ background:LPV7_TOKENS.gHero, WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>Starting Today</span></>
              )}
            </h1>
          </HeroReveal>

          <HeroReveal delay={300}>
            <p style={{ ...TYPE.body, color:LPV7_TOKENS.sub, maxWidth:520, margin:"0 0 40px" }}>
              {/* The 47% figure is an ergonomics-research average, not a measured
                  Posmoz outcome — the Stats section already labels it that way
                  ("Ergonomics research average"). The hero used to assert it as
                  our own result, which the product has no data to support.
                  Attributed here so the headline number stays honest. */}
              {isCompany
                ? (ar
                    ? "منصة لمتابعة وضعية الموظفين بالذكاء الاصطناعي من كاميرا اللابتوب، مبنية لفرق الشرق الأوسط."
                    : "Real-time AI posture coaching from the laptop camera, built for MENA teams.")
                : (ar
                    ? "كاميرا اللابتوب بتاعك كافية. الذكاء الاصطناعي بيتابع وضعيتك في الخلفية ويبعتلك تنبيه لو انحنيت — من غير أي أجهزة أو اشتراك مكلف."
                    : "Your laptop camera is all you need. AI monitors your posture in the background and alerts you when you slouch — no hardware, no expensive subscriptions.")
              }
            </p>
          </HeroReveal>

          <HeroReveal delay={430}>
            <div style={{ display:"flex", gap:14, flexWrap:"wrap", marginBottom:16 }}>
              {isCompany ? (
                <button type="button" className="lp-btn lp-btn-primary" onClick={(e)=>{e.preventDefault();onCTA(e);navTo("/auth?mode=signup")}} style={btn("primary","lg")}>
                  {ar ? "🚀 تجربة مجانية 7 أيام — لفريقي" : "🚀 Free 7-Day Trial — For My Team"}
                </button>
              ) : (
                // plan was "personal_pro", which is not a key in TIERS or
                // B2B_TIERS (App.jsx validates against those raw maps, and
                // personal_pro exists only in the legacy TIER_NORMALIZE alias
                // map) — so the plan intent was dropped and signup pre-selected
                // nothing. "professional" is the real id for the Pro tier.
                <button type="button" className="lp-btn lp-btn-primary" onClick={(e)=>{e.preventDefault();onCTA(e);navTo("/auth?mode=signup&plan=professional")}} style={btn("primary","lg")}>
                  {ar ? "🚀 تجربة مجانية 7 أيام" : "🚀 Start 7-Day Free Trial"}
                </button>
              )}
              {/* Was an in-page "#pricing" scroll to this same page's embedded
                  Pricing section. The site has its own dedicated pricing
                  page (PricingPageLP.jsx, at /pricing) — a button labelled
                  "View Pricing" should go there, not jump partway down the
                  page it's already on. */}
              <a href="/pricing" onClick={onCTA} className="lp-btn lp-btn-ghost" style={btn("ghost","lg")}>
                {ar ? "عرض الأسعار" : "View Pricing"}
              </a>
            </div>
            {/* Trust micro-badges — address common objections immediately under CTA */}
            <div style={{ display:"flex", gap:"6px 18px", flexWrap:"wrap", alignItems:"center" }}>
              {(ar
                ? ["✓ مجاني 7 أيام","✓ بدون بطاقة بنكية","✓ بدون تحميل برنامج","✓ أي كاميرا لابتوب"]
                : ["✓ 7-day free trial","✓ No credit card","✓ No software to install","✓ Any laptop camera"]
              ).map(tr=>(
                <span key={tr} style={{ fontSize:12, color:LPV7_TOKENS.muted, fontWeight:500 }}>{tr}</span>
              ))}
            </div>
          </HeroReveal>

          {/* Mobile-only mini stats */}
          <HeroReveal delay={500}>
            <div className="lp-hero-mobile-stats" style={{
              display:"none", gap:0,
              background:"rgba(255,255,255,.03)", border:`1px solid ${LPV7_TOKENS.border}`,
              borderRadius:16, overflow:"hidden", marginTop:20,
            }}>
              {(ar
                // "4.9 stars" and "2 wks to improve" were removed earlier:
                // there is no review platform behind the rating and no
                // measured cohort behind the improvement time.
                //
                // "50+ beta users" has now gone the same way. Nothing
                // supports it — the software has not yet been run by a
                // measured group of users — and an invented user count on
                // the page a university pilot is about to be judged on is
                // the worst possible place for one. Replaced with a fact
                // about the engine that is true and checkable in the code.
                ? [["13","مقياس وضعية","🎯"],["عربي/EN","ثنائي اللغة","🌐"],["0","فيديو محفوظ","🛡"]]
                : [["13","posture metrics","🎯"],["AR/EN","fully bilingual","🌐"],["0","video stored","🛡"]]
              ).map(([val,label,icon],i)=>(
                <div key={label} style={{
                  flex:1, textAlign:"center", padding:"14px 8px",
                  // logical property: as borderRight this drew on the strip's
                  // outer edge in RTL and dropped the divider between the last
                  // two cells
                  borderInlineEnd: i<3 ? `1px solid ${LPV7_TOKENS.border}` : "none",
                }}>
                  <div style={{ fontSize:12, marginBottom:3 }}>{icon}</div>
                  <div style={{ fontSize:16, fontWeight:800, color:LPV7_TOKENS.text, fontFamily:FONT_MONO, lineHeight:1 }}>{val}</div>
                  <div style={{ fontSize:11, color:LPV7_TOKENS.muted, marginTop:3 }}>{label}</div>
                </div>
              ))}
            </div>
          </HeroReveal>
        </div>

        {/* Right — Camera demo */}
        <HeroReveal delay={220} className="lp-hero-right">
          <div style={{ position:"relative", paddingTop:20, paddingBottom:20, minWidth:320 }}>
            {/* Main camera card */}
            <div style={{ ...card(true), padding:0, overflow:"hidden" }}>
              {/* Browser chrome */}
              <div style={{ display:"flex", alignItems:"center", gap:8,
                padding:"12px 16px", borderBottom:`1px solid ${LPV7_TOKENS.border}`,
                background:"rgba(255,255,255,.02)" }}>
                <span style={{ width:9, height:9, borderRadius:"50%", background:"#f87171" }}/>
                <span style={{ width:9, height:9, borderRadius:"50%", background:"#f59e0b" }}/>
                <span style={{ width:9, height:9, borderRadius:"50%", background:"#10d9a0" }}/>
                <div style={{ flex:1, display:"flex", justifyContent:"center" }}>
                  <span style={{ fontSize:11.5, color:LPV7_TOKENS.muted, fontFamily:FONT_MONO,
                    background:"rgba(255,255,255,.04)", padding:"3px 14px", borderRadius:6 }}>
                    posmoz.com
                  </span>
                </div>
              </div>

              {/* Camera feed + skeleton overlay */}
              <div style={{ position:"relative", background:"#0a1628", aspectRatio:"4/3", overflow:"hidden" }}>
                {/* #11 Demo consent gate — show blurred preview until user clicks Start Demo */}
                {!demoStarted && (
                  <div style={{
                    position:"absolute", inset:0, zIndex:20,
                    background:"rgba(5,12,28,.75)", backdropFilter:"blur(6px)",
                    display:"flex", flexDirection:"column",
                    alignItems:"center", justifyContent:"center", gap:14,
                  }}>
                    <div style={{ fontSize:32, lineHeight:1 }}>📷</div>
                    <div style={{ fontSize:13.5, fontWeight:700, color:"#f0f6ff", textAlign:"center", lineHeight:1.4 }}>
                      {ar ? "شاهد كيف يعمل Posmoz" : "See Posmoz in action"}
                    </div>
                    <div style={{ fontSize:11, color:"#8896ac", textAlign:"center", maxWidth:180, lineHeight:1.5 }}>
                      {ar ? "عرض توضيحي — لا توجد كاميرا حقيقية" : "Simulated demo — no real camera"}
                    </div>
                    <button onClick={() => setDemoStarted(true)} style={{
                      background:"linear-gradient(135deg,#1a56db,#0891b2)",
                      border:"none", borderRadius:10, padding:"10px 22px",
                      fontSize:13, fontWeight:700, color:"#fff", cursor:"pointer",
                      boxShadow:"0 4px 20px rgba(26,86,219,.4)",
                      display:"flex", alignItems:"center", gap:7,
                    }}>
                      ▶ {ar ? "ابدأ العرض التجريبي" : "Start Demo"}
                    </button>
                  </div>
                )}
                {/* Simulated camera background — gradient silhouette */}
                <div style={{ position:"absolute", inset:0,
                  background:"radial-gradient(ellipse 60% 80% at 50% 30%, rgba(30,50,80,.9) 0%, rgba(5,12,25,.98) 100%)" }}/>

                {/* Person silhouette SVG */}
                <svg aria-hidden="true" focusable="false" style={{ position:"absolute", inset:0, width:"100%", height:"100%" }}
                  viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">
                  {/* Desk background hint */}
                  <rect x="0" y="240" width="400" height="60" fill="rgba(20,35,60,.6)" rx="0"/>
                  {/* Monitor on desk */}
                  <rect x="140" y="190" width="120" height="72" rx="4" fill="rgba(30,60,100,.5)" stroke="rgba(100,150,220,.3)" strokeWidth="1.5"/>
                  <rect x="185" y="262" width="30" height="8" rx="2" fill="rgba(50,80,120,.5)"/>
                  <rect x="165" y="270" width="70" height="4" rx="2" fill="rgba(50,80,120,.5)"/>
                  {/* Screen glow */}
                  <rect x="146" y="196" width="108" height="60" rx="2" fill="rgba(79,124,249,.12)"/>

                  {/* Body silhouette */}
                  {/* Torso */}
                  <ellipse cx="200" cy="178" rx="28" ry="38" fill="rgba(40,65,105,.6)"/>
                  {/* Head */}
                  <ellipse cx="200" cy="108" rx="22" ry="26" fill="rgba(50,80,130,.55)"/>
                  {/* Neck */}
                  <rect x="194" y="130" width="12" height="16" rx="4" fill="rgba(45,72,118,.55)"/>
                  {/* Arms */}
                  <ellipse cx="167" cy="180" rx="10" ry="28" fill="rgba(38,62,100,.55)" transform="rotate(-8,167,180)"/>
                  <ellipse cx="233" cy="180" rx="10" ry="28" fill="rgba(38,62,100,.55)" transform="rotate(8,233,180)"/>

                  {/* Skeleton overlay — MediaPipe landmarks */}
                  {/* Spine line */}
                  <line x1="200" y1="134" x2="200" y2="210" stroke="rgba(16,217,160,.7)" strokeWidth="2.5" strokeLinecap="round"/>
                  {/* Shoulder line */}
                  <line x1="170" y1="152" x2="230" y2="152" stroke="rgba(16,217,160,.7)" strokeWidth="2.5" strokeLinecap="round"/>
                  {/* Neck line */}
                  <line x1="200" y1="130" x2="200" y2="152" stroke="rgba(16,217,160,.7)" strokeWidth="2" strokeLinecap="round"/>
                  {/* Head top */}
                  <line x1="200" y1="96" x2="200" y2="130" stroke="rgba(245,158,11,.8)" strokeWidth="2" strokeLinecap="round"/>
                  {/* Left arm */}
                  <line x1="170" y1="152" x2="162" y2="196" stroke="rgba(16,217,160,.55)" strokeWidth="2" strokeLinecap="round"/>
                  <line x1="162" y1="196" x2="158" y2="230" stroke="rgba(16,217,160,.45)" strokeWidth="2" strokeLinecap="round"/>
                  {/* Right arm */}
                  <line x1="230" y1="152" x2="238" y2="196" stroke="rgba(16,217,160,.55)" strokeWidth="2" strokeLinecap="round"/>
                  <line x1="238" y1="196" x2="242" y2="230" stroke="rgba(16,217,160,.45)" strokeWidth="2" strokeLinecap="round"/>

                  {/* Landmark dots */}
                  {[[200,96],[200,130],[170,152],[230,152],[200,152],[162,196],[238,196],[158,230],[242,230],[200,210]]
                    .map(([x,y],i) => (
                      <circle key={i} cx={x} cy={y} r={i===3?5:4} fill={i===3?"rgba(245,158,11,.9)":"rgba(16,217,160,.9)"}/>
                  ))}

                  {/* Neck forward angle indicator */}
                  <path d="M200,96 L206,110" stroke="rgba(245,158,11,.9)" strokeWidth="1.5" strokeDasharray="3,2"/>
                  <path d="M200,96 L200,110" stroke="rgba(255,255,255,.25)" strokeWidth="1" strokeDasharray="3,2"/>
                  {/* Angle label */}
                  <text x="210" y="108" fill="rgba(245,158,11,.95)" fontSize="10" fontFamily="monospace" fontWeight="bold">12°</text>
                </svg>

                {/* LIVE badge */}
                <div style={{ position:"absolute", top:12, left:12, display:"flex", alignItems:"center",
                  gap:6, background:"rgba(0,0,0,.50)",
                  borderRadius:99, padding:"4px 10px", border:"1px solid rgba(16,217,160,.3)" }}>
                  <span style={{ width:6, height:6, borderRadius:"50%", background:LPV7_TOKENS.green,
                    boxShadow:`0 0 6px ${LPV7_TOKENS.green}`, animation:"lp-pulse 1.5s ease-in-out infinite" }}/>
                  <span style={{ fontSize:11, color:LPV7_TOKENS.green, fontWeight:700, fontFamily:FONT_MONO }}>LIVE</span>
                </div>

                {/* Score overlay — bottom right */}
                <div style={{ position:"absolute", bottom:12, right:12,
                  background:"rgba(0,0,0,.55)",
                  borderRadius:14, padding:"10px 14px", border:"1px solid rgba(16,217,160,.25)",
                  textAlign:"center" }}>
                  <div style={{ fontSize:28, fontWeight:800, color:scoreColor,
                    fontFamily:FONT_MONO, transition:"color .4s", lineHeight:1 }}>{demoScore}</div>
                  <div style={{ fontSize:11, color:LPV7_TOKENS.muted, marginTop:2 }}>{ar ? "نقطة" : "score"}</div>
                </div>

                {/* Alert badge — top right */}
                <div style={{ position:"absolute", top:12, right:12,
                  background:"rgba(40,30,0,.85)",
                  borderRadius:10, padding:"6px 10px", border:"1px solid rgba(245,158,11,.35)" }}>
                  <div style={{ fontSize:10, color:"#fbbf24", fontWeight:600 }}>
                    ⚠️ {ar ? "رقبة للأمام 12°" : "Neck forward 12°"}
                  </div>
                </div>
              </div>

              {/* Metrics strip below camera */}
              <div style={{ padding:"14px 20px", display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:10,
                borderTop:`1px solid ${LPV7_TOKENS.border}` }}>
                {(ar
                  ? [["انحناء الرقبة","12°",LPV7_TOKENS.amber],["وضع الكتف","جيد ✓",LPV7_TOKENS.green],["المسافة","58cm",LPV7_TOKENS.blue]]
                  : [["Neck Tilt","12°",LPV7_TOKENS.amber],["Shoulder","Good ✓",LPV7_TOKENS.green],["Distance","58cm",LPV7_TOKENS.blue]]
                ).map(([label, val, color]) => (
                  <div key={label} style={{ textAlign:"center" }}>
                    <div style={{ fontSize:17, fontWeight:700, color, fontFamily:FONT_MONO }}>{val}</div>
                    <div style={{ fontSize:10.5, color:LPV7_TOKENS.muted, marginTop:2 }}>{label}</div>
                  </div>
                ))}
              </div>

              {/* AI tip */}
              <div style={{ margin:"0 16px 16px", padding:"11px 14px",
                background:"rgba(79,124,249,.08)", borderRadius:12,
                border:"1px solid rgba(79,124,249,.15)",
                display:"flex", gap:10, alignItems:"flex-start" }}>
                <span style={{ fontSize:16 }}>🤖</span>
                <p style={{ margin:0, fontSize:12.5, color:LPV7_TOKENS.sub, lineHeight:1.5 }}>
                  {ar
                    ? "رقبتك للأمام قليلاً. ارفع الشاشة 2 سم وحاول تمرين سحب الرقبة 10 مرات."
                    : "Neck is slightly forward. Raise your monitor 2cm and try 10 chin tucks now."}
                </p>
              </div>
            </div>

            {/* The top floating "-47%" card was removed — the demo mockup
                already carries a browser-chrome bar, a LIVE badge, a score
                overlay, an alert badge AND two floating external cards: six
                overlapping UI pieces on one visual, and this one repeated a
                stat the page states properly (with its research-average
                attribution) in the Social Proof section just below the
                fold. One floating card reads as a deliberate highlight;
                two reads as decoration for its own sake. */}

            {/* Floating card — bottom */}
            <motion.div {...float(1.4, 8)} style={{ willChange:"transform",
              position:"absolute", bottom:-6, [ar?"right":"left"]:-22,
              background:"rgba(8,18,32,.92)",
              border:`1px solid ${LPV7_TOKENS.borderM}`, borderRadius:16,
              padding:"11px 15px", boxShadow:"0 12px 32px rgba(0,0,0,.4)",
              display:"flex", alignItems:"center", gap:9, zIndex:2, maxWidth:200,
            }}>
              <span style={{ width:8, height:8, borderRadius:"50%", background:LPV7_TOKENS.green, flexShrink:0,
                boxShadow:`0 0 8px ${LPV7_TOKENS.green}` }}/>
              <span style={{ fontSize:11.5, color:LPV7_TOKENS.sub, lineHeight:1.4 }}>
                {ar ? "جلسة 45 دق — تحسن 18 نقطة 🎯" : "45 min session — +18 score 🎯"}
              </span>
            </motion.div>
          </div>
        </HeroReveal>
        </div>{/* end lp-hero-grid */}
      </div>{/* end lp-wrap */}

      {/* Scroll cue */}
      {!reduce && (
        <div aria-hidden="true"
          style={{ position:"absolute", bottom:28, left:"50%", transform:"translateX(-50%)",
            color:LPV7_TOKENS.muted, fontSize:20, opacity:.6,
            animation:"lp-float-8 1.8s ease-in-out infinite" }}>
          ↓
        </div>
      )}

      <style>{`
        @media(max-width:860px){.lp-hero-grid{grid-template-columns:1fr!important}}
        @media(max-width:480px){.lp-hero-grid h1{font-size:30px!important}}
      `}</style>
    </section>
  );
}

// ── Social proof bar ──────────────────────────────────────────────
function SocialProof({ lang }) {
  const ar = lang === "ar";
  return (
    <section style={{ borderTop:`1px solid ${LPV7_TOKENS.border}`, borderBottom:`1px solid ${LPV7_TOKENS.border}`,
      padding:"32px 24px", background:"rgba(255,255,255,.012)" }}>
      <Reveal>
        <div className="lp-wrap">
          {/* 4 stat cards */}
          <div className="lp-sp-stats" style={{ marginBottom:20 }}>
            {/* Same removal as the stat strip above: "50+ active beta users"
                was not measured and is not true. */}
            {(ar ? [
              ["13","مقياس وضعية","🎯"],["عربي/EN","واجهة ثنائية اللغة","🌐"],
              ["على جهازك","تتم المعالجة","⚙"],["0","لا نحفظ فيديو","🛡"],
            ] : [
              ["13","posture metrics","🎯"],["AR/EN","fully bilingual","🌐"],
              ["On-device","processing","⚙"],["0","video data stored","🛡"],
            ]).map(([num, label, icon]) => (
              <div key={label} style={{
                background:"rgba(255,255,255,.03)", border:`1px solid ${LPV7_TOKENS.border}`,
                borderRadius:14, padding:"16px 12px", textAlign:"center",
              }}>
                <div style={{ fontSize:13, marginBottom:5 }}>{icon}</div>
                <div style={{ fontSize:20, fontWeight:800, color:LPV7_TOKENS.text, fontFamily:FONT_MONO, lineHeight:1 }}>{num}</div>
                <div style={{ fontSize:11, color:LPV7_TOKENS.muted, marginTop:4 }}>{label}</div>
              </div>
            ))}
          </div>
          {/* Row 2 — used at + security badges */}
          <div className="lp-sp-row2">
            <div style={{ display:"flex", alignItems:"center", gap:12, flexWrap:"wrap" }}>
              {/* "Currently used at" overstated it — this is a pilot, not a
                  deployment, so the label now says what it actually is. */}
              <span style={{ fontSize:11, color:LPV7_TOKENS.muted, fontWeight:600, letterSpacing:".06em", textTransform:"uppercase" }}>
                {ar ? "تجربة ميدانية مخطط لها مع" : "Pilot planned with"}
              </span>
              {/* Reverted to Coventry. An earlier edit replaced the real
                  institution with "Cairo University" to resolve a naming
                  mismatch — but it resolved it toward the name that ISN'T
                  real. Coventry is corroborated independently by
                  SolutionsPage.jsx and DemoMode.js, and confirmed by the owner
                  as the actual pilot. */}
              <div style={{ background:"rgba(255,255,255,.04)", border:`1px solid ${LPV7_TOKENS.border}`,
                borderRadius:9, padding:"6px 14px", fontSize:13.5, fontWeight:700, color:LPV7_TOKENS.text }}>
                {ar ? "جامعة كوفنتري" : "Coventry University"}
              </div>
              <span style={{ fontSize:12, color:LPV7_TOKENS.muted }}>
                {ar ? "مرحلة مبكرة · قبل الإطلاق" : "Early stage · pre-launch"}
              </span>
            </div>
            {/* Was 4 separate bordered pill-badges (AES-256 / GDPR /
                On-device AI / No install), each its own boxed element —
                right below 4 stat cards that already say "on-device" and
                "0 video stored". Eight boxed chips in one section before
                the fold is noise, not information. One line of plain text
                keeps every fact, costs far less visual weight, and doesn't
                compete with the stat cards for the same attention. */}
            <div style={{ fontSize:12, color:LPV7_TOKENS.muted, fontFamily:FONT_MONO }}>
              {ar
                ? "AES-256 · جاهز لـGDPR · بدون تثبيت — كله من المتصفح"
                : "AES-256 · GDPR-ready · No install — runs entirely in the browser"}
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}

// ── Stats ─────────────────────────────────────────────────────────
function Stats({ lang }) {
  const ar = lang === "ar";
  // Every tile here now names its own source in the third field, and the two
  // that had none were removed:
  //  - "98% Beta user satisfaction" — no survey was ever run.
  //  - "15min Team onboarding time / Tested with beta users" — not measured.
  // The two that remain are legitimate BECAUSE they are labelled as what they
  // are: an ergonomics-literature average and a cost model, neither of them a
  // Posmoz result. They are kept for exactly that reason — the sourcing line
  // is not decoration, it is what makes the figure honest, and it renders
  // directly beneath the number.
  // Icons were raw platform emoji (🏥💰⚙) — the one section on the page
  // that was missed when the rest of the emoji icons (Features,
  // HowItWorks, Schools) were converted to the shared SVG set.
  const stats = ar
    ? [["13","مقياس للوضعية","من كاميرا اللابتوب","heartPulse"],
       ["0","أجهزة إضافية","كاميرا اللابتوب كفاية","wallet"],
       ["على جهازك","المعالجة بالكامل","الفيديو مايغادرش الجهاز أبداً","settings"]]
    : [["13","posture metrics","From the laptop camera","heartPulse"],
       ["0","extra hardware","Your laptop camera is enough","wallet"],
       ["On-device","processing","Video never leaves the device","settings"]];
  return (
    <section id="stats" className="lp-section">
      <div className="lp-wrap">
        <div className="lp-stats-grid">
        {stats.map(([val, label, source, icon], i) => {
          const col = [LPV7_TOKENS.green,LPV7_TOKENS.blue,LPV7_TOKENS.indigo,LPV7_TOKENS.sky][i];
          return (
          <Reveal key={label} delay={i * 80} y={20}>
            <div className="lp-lift" style={{
              ...card(), textAlign:"center",
              padding:"clamp(20px,3vw,36px) clamp(16px,2vw,24px)",
              borderTop:`2px solid ${col}`,
              position:"relative", overflow:"hidden",
            }}>
              <div style={{
                position:"absolute", top:0, left:0, right:0, height:60,
                background:`radial-gradient(ellipse at 50% 0%,${col}18,transparent 70%)`,
                pointerEvents:"none",
              }}/>
              {/* Icon */}
              <div style={{
                width:44, height:44, borderRadius:12, margin:"0 auto 16px",
                background:`${col}14`, border:`1px solid ${col}28`,
                display:"flex", alignItems:"center", justifyContent:"center",
                position:"relative",
              }}><Icon name={icon} size={20} color={col} strokeWidth={1.8}/></div>
              <div style={{
                fontSize:"clamp(30px,3vw,48px)", fontWeight:700, letterSpacing:"-.02em",
                color:col, lineHeight:1, marginBottom:10,
                fontFamily:FONT_MONO, position:"relative",
              }}>{val}</div>
              <div style={{ fontSize:"clamp(13px,1.2vw,14px)", color:LPV7_TOKENS.sub, lineHeight:1.5, position:"relative", fontWeight:500 }}>{label}</div>
              {source&&<div style={{ fontSize:10.5, color:col, opacity:.65, marginTop:6, lineHeight:1.4, position:"relative", fontFamily:FONT_MONO }}>{source}</div>}
            </div>
          </Reveal>
          );
        })}
        </div>
      </div>
    </section>
  );
}

// ── Features ──────────────────────────────────────────────────────
function Features({ lang }) {
  const ar = lang === "ar";
  const [active, setActive] = useState(0);
  useEffect(() => { setActive(0); }, [ar]);

  const FEAT = [
    {
      icon:"target", accentColor:"#4f7cf9",
      badge:{ en:"All Plans", ar:"كل الخطط" }, badgeC:"#10b981",
      title:{ en:"Posture Score Engine", ar:"محرك درجة الوضعية" },
      sub:{ en:"33 body landmarks · 13 posture metrics · ~20 fps on-device", ar:"33 نقطة جسم · 13 مقياس وضعية · ~20 إطار/ثانية على الجهاز" },
      bullets:{
        en:["MediaPipe Pose tracks 33 body landmarks in the browser, every frame",
            "13 measured metrics: forward head, neck and trunk lean, shoulder symmetry, screen distance and more",
            "Each reading carries its own reliability flag — an unmeasurable metric is reported as unmeasured, never guessed",
            "Live 0–100 score with green/amber/red alerts once a fault persists"],
        ar:["MediaPipe Pose بتتبع 33 نقطة في الجسم داخل المتصفح، كل إطار",
            "13 مقياس فعلي: الرأس الأمامي، ميل الرقبة والجذع، تماثل الكتفين، مسافة الشاشة وغيرها",
            "كل قراءة معاها مؤشر موثوقية — والمقياس اللي مينفعش يتقاس بيتقال إنه مش متاح، مش بيتخمّن",
            "درجة حية 0-100 مع تنبيهات ملونة لما الخطأ يستمر"],
      },
      // NOT a landmark count, and NOT an accuracy percentage.
      //
      // This said "478 landmarks tracked", with a comment asserting the pose
      // model tracks 478. It does not: the product loads MediaPipe's
      // `pose_landmarker_full`, which returns 33 body landmarks. 478 is the
      // FaceMesh count, and postureEngine.js's own header states the engine
      // "has no FaceMesh/solvePnP access". An engineer in a pitch audience
      // recognises 478 on sight and asks the one question the product cannot
      // answer. The honest figure is the more meaningful one anyway — a user
      // does not care how many dots there are, they care how many things are
      // being measured about them.
      stat:{ v:"13",  l:{ en:"posture metrics measured", ar:"مقياس وضعية" } },
      mock:"score",
    },
    {
      icon:"crystal", accentColor:"#8b5cf6",
      badge:{ en:"Basic +", ar:"أساسي +" }, badgeC:"#1a56db",
      title:{ en:"Posture Strain Alerts", ar:"تنبيهات إجهاد الوضعية" },
      sub:{ en:"Shows posture strain patterns from your recent sessions", ar:"بيوضح أنماط إجهاد الوضعية من جلساتك الأخيرة" },
      bullets:{
        en:["Analyses 14-day posture history to spot strain patterns",
            "Risk scores for neck, lower back, shoulders & wrists",
            "Donut chart visualises body risk zones at a glance",
            "WhatsApp reminder when posture strain builds up"],
        ar:["يحلل 14 يوماً من تاريخ الوضعية للكشف عن أنماط الإجهاد",
            "درجة خطر للرقبة، أسفل الظهر، الكتفين والمعصمين",
            "مخطط دائري يُظهر مناطق خطر الجسم بلمحة",
            "تذكير واتساب لما إجهاد الوضعية يزيد"],
      },
      // "48h early warning window" — nothing in PredictiveAI.jsx works on a
      // 48-hour horizon. forecast() projects 7 days ahead and the preventive
      // pain forecast buckets by weekday/day-part across whole weeks, so the
      // real, code-backed number is a 7-day horizon over 14 days of history.
      stat:{ v:"7-day", l:{ en:"forecast horizon", ar:"أفق التوقع" } },
      mock:"pain",
    },
    {
      icon:"flame", accentColor:"#f59e0b",
      badge:{ en:"Basic +", ar:"أساسي +" }, badgeC:"#1a56db",
      title:{ en:"Habits & Streaks", ar:"العادات والسلاسل" },
      sub:{ en:"Daily check-ins · weekly challenge · 1× freeze/month", ar:"تسجيل يومي · تحدي أسبوعي · تجميد مرة/شهر" },
      bullets:{
        en:["Morning check-in: mood, pain level + AI personalised tip",
            "Weekly posture challenge with badge on completion",
            "Streak counter with one freeze-per-month protection",
            "14-day consistency grid + Habit Score 0–100"],
        ar:["تسجيل صباحي: المزاج، مستوى الألم + نصيحة AI مخصصة",
            "تحدي وضعية أسبوعي مع شارة عند الإكمال",
            "عداد سلسلة مع حماية تجميد مرة في الشهر",
            "شبكة اتساق 14 يوماً + درجة عادة 0-100"],
      },
      // was "+34% habit consistency vs. no reminders" — no cohort comparison
      // was ever run. States what the feature tracks instead.
      stat:{ v:"14", l:{ en:"day consistency grid", ar:"شبكة اتساق 14 يوم" } },
      mock:"streak",
    },
    {
      icon:"sparkle", accentColor:"#6366f1",
      badge:{ en:"Basic → Elite", ar:"أساسي ← إيليت" }, badgeC:"#6366f1",
      title:{ en:"Posmoz AI Coach", ar:"مدرب AI — Posmoz Coach" },
      sub:{ en:"10 → 30 → Unlimited msgs/mo · Arabic & English", ar:"10 ← 30 ← غير محدود رسالة/شهر · عربي وإنجليزي" },
      bullets:{
        en:["Remembers your full session history — no re-explaining needed",
            "Stretch & ergonomics tips based on your score",
            "Explains exactly why your score dropped and what to fix first",
            "Elite: voice replies in Egyptian & Gulf Arabic dialects"],
        ar:["يحفظ كامل تاريخ جلساتك — لا حاجة للشرح مجدداً",
            "نصائح تمدد وهندسة بيئة عمل مبنية على أدلة بحسب درجتك",
            "يشرح بدقة سبب انخفاض درجتك وأول شيء تصلحه",
            "Elite: ردود صوتية بالعربية المصرية والخليجية"],
      },
      // was "87% improved score after coaching week" — never measured.
      stat:{ v:"AR/EN", l:{ en:"coaching in both languages", ar:"تدريب بالعربي والإنجليزي" } },
      mock:"coach",
    },
    {
      icon:"chat", accentColor:"#25d366",
      badge:{ en:"Basic +", ar:"أساسي +" }, badgeC:"#1a56db",
      title:{ en:"WhatsApp Reminders", ar:"تذكيرات واتساب" },
      sub:{ en:"Smart nudges in your time window · Cairo UTC+3", ar:"تنبيهات ذكية في نافذة وقتك · القاهرة UTC+3" },
      bullets:{
        en:["Set your reminder window (e.g. 9 AM–5 PM Cairo time)",
            "AI picks the sharpest message based on your recent score",
            "Posture strain alerts when patterns worsen",
            "Twilio-powered — works on any phone, no app download needed"],
        ar:["حدد نافذة التذكير (مثلاً 9 صباحاً–5 مساءً بتوقيت القاهرة)",
            "الـ AI يختار أقوى رسالة بناءً على درجتك الأخيرة",
            "تنبيهات ألم استباقية تُرسل تلقائياً عند ارتفاع الخطر",
            "مدعوم بـ Twilio — يعمل على أي هاتف بدون تنزيل تطبيق"],
      },
      // was "3x more check-ins vs. no reminders" — no such comparison exists.
      stat:{ v:"0", l:{ en:"apps to install", ar:"تطبيقات للتثبيت" } },
      mock:"whatsapp",
    },
    {
      icon:"barChart", accentColor:"#10b981",
      badge:{ en:"B2B", ar:"B2B" }, badgeC:"#10b981",
      title:{ en:"HR Intelligence Dashboard", ar:"لوحة HR الذكية" },
      sub:{ en:"Team posture analytics for HR managers", ar:"تحليلات وضعية الفريق لمدراء الموارد البشرية" },
      bullets:{
        en:["Department-level risk maps and 30-day posture trends",
            "Automatic weekly PDF wellness reports per employee",
            "High-risk Slack / Teams / email alerts in real time",
            "CSV + Excel export for compliance & insurance reporting"],
        ar:["خرائط مخاطر على مستوى الأقسام واتجاهات الوضعية لمدة 30 يوماً",
            "تقارير PDF صحية أسبوعية تلقائية لكل موظف",
            "تنبيهات عالية الخطورة إلى Slack / Teams / بريد فورياً",
            "تصدير CSV + Excel لتقارير الامتثال والتأمين"],
      },
      // was "down 40% back pain complaints in 90 days" — an unmeasured clinical
      // outcome, and the most legally exposed of this group.
      stat:{ v:"CSV/PDF", l:{ en:"exportable HR reports", ar:"تقارير HR قابلة للتصدير" } },
      mock:"hr",
    },
    {
      icon:"shield", accentColor:"#f59e0b",
      badge:{ en:"Enterprise", ar:"إنتربرايز" }, badgeC:"#f59e0b",
      title:{ en:"Enterprise Security", ar:"أمان المستوى المؤسسي" },
      sub:{ en:"SSO · RBAC · AES-256 · Audit logs · GDPR", ar:"SSO · RBAC · AES-256 · سجلات تدقيق · GDPR" },
      bullets:{
        en:["SAML 2.0 / Azure AD / Okta single sign-on (provisioned with our team)",
            "Role-based access — HR, Manager & Employee tiers",
            "AES-256 at rest + TLS 1.3 in transit, zero data sold",
            "Full audit-log export + GDPR right-to-erasure API"],
        ar:["تسجيل دخول موحد SAML 2.0 / Azure AD / Okta (بإعداد من فريقنا)",
            "تحكم وصول بالأدوار — HR، مدير، موظف",
            "AES-256 للبيانات المخزنة + TLS 1.3 أثناء النقل، لا بيانات تُباع",
            "تصدير سجل تدقيق كامل + API حق الحذف GDPR"],
      },
      // was "99.9% uptime SLA". An SLA is a CONTRACTUAL commitment with
      // remedies attached — advertising one without a signed agreement or any
      // uptime monitoring behind it creates an obligation the product cannot
      // honour. The on-device processing claim below is true and is the
      // stronger security point anyway.
      stat:{ v:"0", l:{ en:"video frames leave your device", ar:"لقطات فيديو تغادر جهازك" } },
      mock:"security",
    },
  ];

  function FeatureMock({ type, accent }) {
    const s = { borderRadius:12, overflow:"hidden", fontSize:12 };
    if (type === "score") return (
      <div style={{ ...s, background:"rgba(255,255,255,.04)", border:"1px solid rgba(255,255,255,.07)", padding:"18px 20px", display:"flex", alignItems:"center", gap:20 }}>
        <div style={{ position:"relative", width:72, height:72, flexShrink:0 }}>
          <svg aria-hidden="true" focusable="false" viewBox="0 0 72 72" width="72" height="72">
            <circle cx="36" cy="36" r="30" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="7"/>
            <circle cx="36" cy="36" r="30" fill="none" stroke={accent} strokeWidth="7"
              strokeDasharray={`${2*Math.PI*30*0.78} ${2*Math.PI*30}`}
              strokeDashoffset={2*Math.PI*30*0.25} strokeLinecap="round"/>
          </svg>
          <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center", justifyContent:"center", flexDirection:"column" }}>
            <span style={{ fontSize:18, fontWeight:800, color:"#f0f6ff", lineHeight:1 }}>78</span>
            <span style={{ fontSize:9, color:"#8896ac" }}>/100</span>
          </div>
        </div>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:11, color:"#8896ac", marginBottom:6 }}>{ar?"الجلسة الحالية":"Live session"}</div>
          {/* metric labels were hardcoded English while the heading above them
              was already translated — the mock rendered half-Arabic in AR */}
          {(ar
            ? [["زاوية الرقبة","12°","#10b981"],["ميل الكتف","4°","#f59e0b"],["تقدّم الرأس","8mm","#10b981"]]
            : [["Neck angle","12°","#10b981"],["Shoulder tilt","4°","#f59e0b"],["Head forward","8mm","#10b981"]]
          ).map(([l,v,c])=>(
            <div key={l} style={{ display:"flex", justifyContent:"space-between", marginBottom:3 }}>
              <span style={{ color:"#8896ac", fontSize:11 }}>{l}</span>
              <span style={{ color:c, fontWeight:600, fontSize:11 }}>{v}</span>
            </div>
          ))}
        </div>
      </div>
    );
    if (type === "pain") return (
      <div style={{ ...s, background:"rgba(255,255,255,.04)", border:"1px solid rgba(255,255,255,.07)", padding:"16px 18px" }}>
        <div style={{ fontSize:11, color:"#8896ac", marginBottom:10 }}>{ar?"مناطق خطر الجسم":"Body risk zones"}</div>
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
          {[[ar?"الرقبة":"Neck","72%","#ef4444"],[ar?"أسفل الظهر":"Lower back","48%","#f59e0b"],[ar?"الكتفان":"Shoulders","31%","#10b981"],[ar?"المعصمان":"Wrists","19%","#10b981"]].map(([z,p,c])=>(
            <div key={z} style={{ background:"rgba(255,255,255,.04)", borderRadius:8, padding:"8px 10px" }}>
              <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
                <span style={{ color:"#8896ac", fontSize:10.5 }}>{z}</span>
                <span style={{ color:c, fontWeight:700, fontSize:10.5 }}>{p}</span>
              </div>
              <div style={{ height:3, borderRadius:99, background:"rgba(255,255,255,.08)" }}>
                <div style={{ height:3, borderRadius:99, background:c, width:p }}/>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
    if (type === "streak") return (
      <div style={{ ...s, background:"rgba(255,255,255,.04)", border:"1px solid rgba(255,255,255,.07)", padding:"16px 18px" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
          <span style={{ fontSize:11, color:"#8896ac" }}>{ar?"14 يوم اتساق":"14-day consistency"}</span>
          <span style={{ fontSize:13, fontWeight:700, color:accent }}>🔥 12 {ar?"يوم":"days"}</span>
        </div>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:4 }}>
          {[1,1,1,1,0,1,1,1,1,1,1,1,0,1].map((v,i)=>(
            <div key={i} style={{ height:22, borderRadius:5, background: v ? `${accent}cc` : "rgba(255,255,255,.06)" }}/>
          ))}
        </div>
        <div style={{ marginTop:10, display:"flex", gap:8 }}>
          <div style={{ flex:1, background:"rgba(255,255,255,.04)", borderRadius:8, padding:"6px 10px", textAlign:"center" }}>
            <div style={{ fontSize:14, fontWeight:700, color:"#f0f6ff" }}>83</div>
            <div style={{ fontSize:11, color:"#8896ac" }}>{ar?"درجة العادة":"Habit Score"}</div>
          </div>
          <div style={{ flex:1, background:"rgba(255,255,255,.04)", borderRadius:8, padding:"6px 10px", textAlign:"center" }}>
            <div style={{ fontSize:14, fontWeight:700, color:"#f0f6ff" }}>5/7</div>
            <div style={{ fontSize:11, color:"#8896ac" }}>{ar?"هذا الأسبوع":"This week"}</div>
          </div>
        </div>
      </div>
    );
    if (type === "coach") return (
      <div style={{ ...s, background:"rgba(255,255,255,.04)", border:"1px solid rgba(255,255,255,.07)", padding:"14px 16px", display:"flex", flexDirection:"column", gap:8 }}>
        <div style={{ alignSelf:"flex-start", background:"rgba(79,124,249,.15)", border:"1px solid rgba(79,124,249,.25)", borderRadius:"14px 14px 14px 4px", padding:"9px 13px", maxWidth:"80%" }}>
          <div style={{ fontSize:10.5, color:"#818cf8", marginBottom:3, fontWeight:600 }}>Posmoz Coach</div>
          <div style={{ fontSize:11.5, color:"#d1d5db", lineHeight:1.5 }}>{ar?"درجتك انخفضت 8 نقاط — الرقبة في وضع أمامي 47 دقيقة. جرّب تمرين الـ chin tuck الآن.":"Your score dropped 8pts — forward head for 47 min. Try a chin tuck stretch now."}</div>
        </div>
        <div style={{ alignSelf:"flex-end", background:"rgba(255,255,255,.07)", borderRadius:"14px 14px 4px 14px", padding:"9px 13px", maxWidth:"70%" }}>
          <div style={{ fontSize:11.5, color:"#d1d5db" }}>{ar?"كيف أعمل الـ chin tuck صح؟":"How do I do chin tuck correctly?"}</div>
        </div>
        <div style={{ alignSelf:"flex-start", background:"rgba(79,124,249,.15)", border:"1px solid rgba(79,124,249,.25)", borderRadius:"14px 14px 14px 4px", padding:"9px 13px", maxWidth:"85%" }}>
          <div style={{ fontSize:10.5, color:"#818cf8", marginBottom:3, fontWeight:600 }}>Posmoz Coach</div>
          <div style={{ fontSize:11.5, color:"#d1d5db", lineHeight:1.5 }}>{ar?"اسحب ذقنك للخلف دون خفض رأسك — 10 تكرارات كل ساعة.":"Pull chin straight back without dropping head — 10 reps, every hour."}</div>
        </div>
      </div>
    );
    if (type === "whatsapp") return (
      <div style={{ ...s, background:"#0b1f14", border:"1px solid rgba(37,211,102,.18)", padding:"14px 16px", display:"flex", flexDirection:"column", gap:7 }}>
        <div style={{ fontSize:10, color:"#25d366", fontWeight:600, marginBottom:2 }}>● Posmoz Health · {ar?"واتساب":"WhatsApp"}</div>
        {[
          ar?"⚠️ درجتك انخفضت إلى 61 — الرقبة في وضع إجهاد عالٍ. استرح 5 دقائق الآن."
            :"⚠️ Your score dropped to 61 — neck in high-strain. Take a 5-min break now.",
          ar?"🔥 سلسلة 12 يوم! تسجيل اليوم؟ اضغط ✅"
            :"🔥 12-day streak! Log today? Tap ✅ to confirm.",
          ar?"📊 تقرير الأسبوع: متوسط درجتك 74 (+6 من الأسبوع الماضي) 🎉"
            :"📊 Weekly: avg score 74 (+6 from last week) 🎉",
        ].map((msg,i)=>(
          <div key={i} style={{ background:"rgba(37,211,102,.08)", border:"1px solid rgba(37,211,102,.12)", borderRadius:"12px 12px 12px 4px", padding:"8px 11px" }}>
            <div style={{ fontSize:11.5, color:"#d1fae5", lineHeight:1.45 }}>{msg}</div>
            <div style={{ fontSize:11, color:"#25d366", marginTop:3, opacity:.7 }}>{["9:04 AM","12:00 PM","Mon 9:00 AM"][i]} ✓✓</div>
          </div>
        ))}
      </div>
    );
    if (type === "hr") return (
      <div style={{ ...s, background:"rgba(255,255,255,.04)", border:"1px solid rgba(255,255,255,.07)", padding:"16px 18px" }}>
        <div style={{ fontSize:11, color:"#8896ac", marginBottom:10 }}>{ar?"متوسط درجة الأقسام — هذا الأسبوع":"Department avg score — this week"}</div>
        {[[ar?"هندسة":"Engineering","82",accent],[ar?"تصميم":"Design","76","#f59e0b"],[ar?"مبيعات":"Sales","61","#ef4444"],[ar?"دعم":"Support","88",accent]].map(([d,v,c])=>(
          <div key={d} style={{ marginBottom:6 }}>
            <div style={{ display:"flex", justifyContent:"space-between", marginBottom:3 }}>
              <span style={{ color:"#8896ac", fontSize:11 }}>{d}</span>
              <span style={{ color:c, fontWeight:700, fontSize:11 }}>{v}/100</span>
            </div>
            <div style={{ height:5, borderRadius:99, background:"rgba(255,255,255,.06)" }}>
              <div style={{ height:5, borderRadius:99, background:c, width:`${v}%` }}/>
            </div>
          </div>
        ))}
        <div style={{ marginTop:10, padding:"8px 12px", background:"rgba(239,68,68,.08)", border:"1px solid rgba(239,68,68,.2)", borderRadius:9, fontSize:11, color:"#fca5a5" }}>
          🚨 {ar?"قسم المبيعات — إجهاد وضعية مرتفع":"Sales team — high posture strain"}
        </div>
      </div>
    );
    if (type === "security") return (
      <div style={{ ...s, background:"rgba(255,255,255,.04)", border:"1px solid rgba(255,255,255,.07)", padding:"16px 18px" }}>
        {/* descriptions were English-only; the product names stay in English
            deliberately (SAML/AES/RBAC/GDPR are used as-is in Arabic too) */}
        {(ar
          ? [["SAML 2.0 SSO","Azure AD · Okta · Google — Enterprise"],["تشفير AES-256","أثناء التخزين + TLS 1.3 أثناء النقل"],["RBAC","أدوار HR · مدير · موظف"],["محو ذاتي","احذف حسابك وكل بياناتك فوراً"],["تصدير البيانات","نزّل كل اللي عندنا عنك بصيغة JSON"]]
          : [["SAML 2.0 SSO","Azure AD · Okta · Google — Enterprise"],["AES-256 Encryption","at rest + TLS 1.3 in transit"],["RBAC","HR · Manager · Employee roles"],["Self-serve erasure","delete your account and all data instantly"],["Data export","download everything we hold, as JSON"]]
        ).map(([t,s2])=>(
          <div key={t} style={{ display:"flex", alignItems:"center", gap:10, padding:"7px 0", borderBottom:"1px solid rgba(255,255,255,.05)" }}>
            <span style={{ color:accent, fontWeight:700, fontSize:14, flexShrink:0 }}>✓</span>
            <div>
              <div style={{ fontSize:12, color:"#e2e8f0", fontWeight:600 }}>{t}</div>
              <div style={{ fontSize:10.5, color:"#8896ac" }}>{s2}</div>
            </div>
          </div>
        ))}
      </div>
    );
    return null;
  }

  const f = FEAT[active];

  return (
    <section id="features" className="lp-section">
      <div className="lp-wrap">
        <SectionHead
          eyebrow={ar ? "المنصة" : "Platform"}
          title={ar ? "كل ما تحتاجه — فرداً كنت أو شركة" : "Everything you need — individual or enterprise"}
          sub={ar ? "من تحليل الوضعية الفوري إلى لوحات HR المؤسسية — منصة واحدة تخدم الجميع"
                  : "From real-time posture analysis to enterprise HR dashboards — one platform for everyone"}
        />

        <div className="lp-features-wrap">
          <div style={{ display:"flex", flexDirection:"column", gap:4 }} className="lp-features-tabs">
            {FEAT.map((item, i) => {
              const isActive = active === i;
              return (
                <button key={i} onClick={() => setActive(i)} style={{
                  background: isActive ? `${item.accentColor}12` : "transparent",
                  border: isActive ? `1px solid ${item.accentColor}38` : "1px solid transparent",
                  borderRadius:14, padding:"13px 15px",
                  cursor:"pointer", textAlign: ar ? "right" : "left",
                  transition:"background .2s,border-color .2s",
                  display:"flex", alignItems:"center", gap:12,
                  flexDirection: ar ? "row-reverse" : "row",
                }}>
                  <div style={{ width:3, height:32, borderRadius:99, flexShrink:0, background: isActive ? item.accentColor : "transparent", transition:"background .2s" }}/>
                  <span style={{ width:36, height:36, borderRadius:10, flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center", background: isActive ? `${item.accentColor}22` : "rgba(255,255,255,.05)", border: isActive ? `1px solid ${item.accentColor}44` : "1px solid transparent", transition:"background .2s,border-color .2s" }}>
                    <Icon name={item.icon} size={17} color={isActive ? item.accentColor : LPV7_TOKENS.sub} strokeWidth={1.8}/>
                  </span>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:13.5, fontWeight:600, color: isActive ? LPV7_TOKENS.text : LPV7_TOKENS.sub, lineHeight:1.3 }}>{ar ? item.title.ar : item.title.en}</div>
                    {/* was color:"transparent" when inactive — visually hidden
                        but still read aloud, so a screen-reader user heard all
                        seven subtitles while a sighted user saw one. Hidden from
                        the a11y tree too when it isn't shown. */}
                    <div aria-hidden={!isActive} style={{ fontSize:11, color: isActive ? item.accentColor : "transparent", marginTop:1, fontWeight:500, transition:"color .2s", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{ar ? item.sub.ar : item.sub.en}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <motion.div key={active}
            initial={{ opacity:0, y:12 }} animate={{ opacity:1, y:0 }}
            transition={{ duration:.35, ease:[0.22,1,0.36,1] }}
            style={{ display:"flex", flexDirection:"column", gap:0, ...card(true), padding:0, overflow:"hidden" }}>
            <div style={{ background:`linear-gradient(135deg, ${f.accentColor}18 0%, transparent 70%)`, padding:"26px 28px 20px", borderBottom:"1px solid rgba(255,255,255,.07)" }}>
              <div style={{ display:"flex", alignItems:"flex-start", gap:14, marginBottom:14 }}>
                <span style={{ width:52, height:52, borderRadius:14, flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center", background:`${f.accentColor}22`, border:`1.5px solid ${f.accentColor}44` }}>
                  <Icon name={f.icon} size={25} color={f.accentColor} strokeWidth={1.7}/>
                </span>
                <div style={{ flex:1 }}>
                  <span style={{ display:"inline-block", fontSize:10, fontWeight:700, letterSpacing:".06em", padding:"3px 10px", borderRadius:99, marginBottom:6, background:`${f.badgeC}18`, border:`1px solid ${f.badgeC}40`, color:f.badgeC }}>{ar ? f.badge.ar : f.badge.en}</span>
                  <h3 style={{ fontSize:22, fontWeight:800, color:LPV7_TOKENS.text, margin:0, fontFamily:FONT_DISPLAY, lineHeight:1.2 }}>{ar ? f.title.ar : f.title.en}</h3>
                  <p style={{ fontSize:13.5, color:f.accentColor, margin:"4px 0 0", fontWeight:500, opacity:.9 }}>{ar ? f.sub.ar : f.sub.en}</p>
                </div>
              </div>
              <div style={{ display:"inline-flex", alignItems:"center", gap:10, background:"rgba(255,255,255,.05)", border:`1px solid ${f.accentColor}30`, borderRadius:10, padding:"8px 16px" }}>
                <span style={{ fontSize:24, fontWeight:800, color:f.accentColor, fontFamily:FONT_DISPLAY }}>{f.stat.v}</span>
                <span style={{ fontSize:12, color:LPV7_TOKENS.muted, maxWidth:120, lineHeight:1.3 }}>{ar ? f.stat.l.ar : f.stat.l.en}</span>
              </div>
            </div>
            <div style={{ padding:"20px 28px 24px", display:"flex", flexDirection:"column", gap:18 }}>
              <ul style={{ margin:0, padding:0, listStyle:"none", display:"flex", flexDirection:"column", gap:9 }}>
                {(ar ? f.bullets.ar : f.bullets.en).map((b,i)=>(
                  <li key={i} style={{ display:"flex", alignItems:"flex-start", gap:10 }}>
                    <span style={{ width:18, height:18, borderRadius:99, background:`${f.accentColor}20`, border:`1px solid ${f.accentColor}50`, color:f.accentColor, fontSize:10, fontWeight:800, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, marginTop:1 }}>✓</span>
                    <span style={{ fontSize:13.5, color:LPV7_TOKENS.sub, lineHeight:1.5 }}>{b}</span>
                  </li>
                ))}
              </ul>
              <FeatureMock type={f.mock} accent={f.accentColor} />
            </div>
          </motion.div>
        </div>
      </div>
      <style>{`
        @media(max-width:860px){
          .lp-features-wrap{grid-template-columns:1fr!important}
          .lp-features-tabs{flex-direction:row!important;overflow-x:auto;gap:6px!important;padding-bottom:6px;-webkit-overflow-scrolling:touch}
          .lp-features-tabs button{flex-shrink:0;min-width:140px}
          .lp-features-tabs button>div:last-child>div:last-child{display:none}
        }
      `}</style>
    </section>
  );
}

// ── How It Works ──────────────────────────────────────────────────
function HowItWorks({ lang }) {
  const ar = lang === "ar";
  const steps = ar ? [
    { n:"01", title:"الإعداد السريع", desc:"أضف موظفيك بالCSV أو رابط الدعوة. الإعداد الكامل في 15 دقيقة.", time:"~15 دقيقة", icon:"rocket" },
    { n:"02", title:"التحليل الفوري", desc:"يستخدم الموظفون الكاميرا للتحليل. لا يلزم أي جهاز خاص.", time:"~2 دقيقة/موظف", icon:"camera" },
    { n:"03", title:"رؤى قابلة للتنفيذ", desc:"احصل على تقارير HR أسبوعية وتنبيهات فورية للمخاطر المهنية.", time:"تلقائي · أسبوعياً", icon:"barChart" },
  ] : [
    { n:"01", title:"Quick Setup", desc:"Add your team via CSV or invite link. Full onboarding in 15 minutes.", time:"~15 min", icon:"rocket" },
    { n:"02", title:"Instant Analysis", desc:"Employees use their webcam for analysis. No special hardware needed.", time:"~2 min/employee", icon:"camera" },
    { n:"03", title:"Actionable Insights", desc:"Get weekly HR reports and real-time alerts for occupational risks.", time:"Automated · Weekly", icon:"barChart" },
  ];

  return (
    <section id="how" className="lp-section" style={{ background:LPV7_TOKENS.bg1 }}>
      <div className="lp-wrap">
        <SectionHead eyebrow={ar ? "كيف يعمل" : "How It Works"}
          title={ar ? "ابدأ في 3 خطوات بسيطة" : "Up and running in 3 simple steps"}
          sub={ar ? "ثلاث خطوات بسيطة لبداية موثوقة" : "Three simple steps to a healthier team"}/>

        <Stagger className="lp-how-grid" gap={0.12}>
          {steps.map((s, i) => {
            const cols = [LPV7_TOKENS.blue, LPV7_TOKENS.indigo, LPV7_TOKENS.green];
            const col = cols[i];
            return (
              <StaggerItem key={s.n}>
                <div className="lp-lift" style={{
                  ...card(), textAlign:"center", padding:"36px 28px 32px",
                  borderTop:`2px solid ${col}`,
                  position:"relative", overflow:"hidden",
                }}>
                  {/* Glow bg */}
                  <div style={{
                    position:"absolute", top:0, left:0, right:0, height:80,
                    background:`radial-gradient(ellipse at 50% 0%,${col}14,transparent 70%)`,
                    pointerEvents:"none",
                  }}/>
                  {/* Step number */}
                  <div style={{
                    width:48, height:48, borderRadius:"50%", margin:"0 auto 16px",
                    background:`${col}18`, border:`1.5px solid ${col}40`,
                    display:"flex", alignItems:"center", justifyContent:"center",
                    fontFamily:FONT_MONO, fontSize:16, fontWeight:700, color:col,
                    position:"relative",
                  }}>{s.n}</div>
                  {/* Icon */}
                  <div style={{ display:"flex", justifyContent:"center", marginBottom:14 }}>
                    <Icon name={s.icon} size={26} color={col} strokeWidth={1.6}/>
                  </div>
                  <h3 style={{ ...TYPE.h3, color:LPV7_TOKENS.text, margin:"0 0 10px", fontFamily:FONT_DISPLAY }}>
                    {s.title}
                  </h3>
                  <p style={{ ...TYPE.bodySm, color:LPV7_TOKENS.sub, margin:"0 0 18px", lineHeight:1.65 }}>
                    {s.desc}
                  </p>
                  <div style={{
                    display:"inline-flex", alignItems:"center", gap:5,
                    background:`${col}10`, border:`1px solid ${col}28`,
                    borderRadius:99, padding:"5px 14px",
                  }}>
                    <span style={{ fontSize:11.5, color:col, fontWeight:600, fontFamily:FONT_MONO }}>⏱ {s.time}</span>
                  </div>
                </div>
              </StaggerItem>
            );
          })}
        </Stagger>
      </div>
    </section>
  );
}

// ── A session, from the person's side ─────────────────────────────
// How It Works above is the company's view (roster, reports). This is what one person
// actually does and sees, drawn, so a visitor understands it in five seconds.
function SessionMock({ ar }) {
  return (
    <svg viewBox="0 0 200 200" width="150" height="150" role="img" aria-label={ar ? "شاشة الجلسة" : "Live session screen"}
      style={{ display:"block", background:"rgba(59,130,246,.08)", borderRadius:18 }}>
      <rect x="22" y="30" width="156" height="104" rx="10" fill="#0f172a" stroke="rgba(148,163,184,.4)" strokeWidth="3"/>
      <circle cx="68" cy="82" r="28" fill="none" stroke="rgba(148,163,184,.25)" strokeWidth="8"/>
      <circle cx="68" cy="82" r="28" fill="none" stroke="#10b981" strokeWidth="8" strokeLinecap="round" strokeDasharray="144 176" transform="rotate(-90 68 82)"/>
      <text x="68" y="89" textAnchor="middle" fontSize="20" fontWeight="800" fill="#e2e8f0">82</text>
      <rect x="110" y="62" width="54" height="8" rx="4" fill="#10b981"/>
      <rect x="110" y="78" width="38" height="8" rx="4" fill="#f59e0b"/>
      <rect x="110" y="94" width="18" height="8" rx="4" fill="#ef4444"/>
      <rect x="84" y="140" width="32" height="8" rx="3" fill="rgba(148,163,184,.5)"/>
      <rect x="60" y="150" width="80" height="6" rx="3" fill="rgba(148,163,184,.35)"/>
    </svg>
  );
}

function SessionJourney({ lang }) {
  const ar = lang === "ar";
  const steps = [
    { fig:"setup_card", t: ar ? "الكارت على جبهتك" : "Card on your forehead",
      d: ar ? "١٥ ثانية مرة واحدة: الكاميرا تعرف المسافة الحقيقية ومقاس عينك." : "15 seconds, once: the camera learns your real distance and your own eye size." },
    { fig:"setup_tall", t: ar ? "اقعد واشتغل عادي" : "Sit and work as usual",
      d: ar ? "القياس بيحصل على جهازك. الفيديو مبيطلعش منه." : "Measuring happens on your device. The video never leaves it." },
    { mock:true, t: ar ? "تشوف راسك فين بالدرجة" : "See where your head is, in degrees",
      d: ar ? "تنبيه هادي لما راسك تفضل مايلة لفترة، مش على كل حركة." : "A quiet nudge when your head stays down for a while, not on every movement." },
    { fig:"scap_squeeze", t: ar ? "بريك على حسب اللي اتقاس" : "A break built from what was measured",
      d: ar ? "٣ دقايق حركات للمشكلة اللي ظهرت في جلستك." : "Three minutes of movements for what your session showed." },
  ];
  return (
    <section className="lp-section" style={{ background:LPV7_TOKENS.bg }}>
      <div className="lp-wrap">
        <SectionHead eyebrow={ar ? "جلستك" : "Your session"}
          title={ar ? "سهلة من أول دقيقة" : "Easy from the first minute"}
          sub={ar ? "ده كل اللي هتعمله وهتشوفه" : "This is everything you will do and see"}/>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(210px,1fr))", gap:16 }}>
          {steps.map((s, i) => (
            <div key={i} className="lp-lift" style={{ ...card(), padding:"22px 18px 20px", textAlign:"center", display:"flex", flexDirection:"column", alignItems:"center", gap:12 }}>
              <div style={{ position:"relative" }}>
                {s.mock ? <SessionMock ar={ar}/> : <ExerciseFigure id={s.fig} size={150} color={LPV7_TOKENS.blue} label={s.t}/>}
                <span style={{ position:"absolute", top:-8, insetInlineStart:-8, width:28, height:28, borderRadius:"50%", background:LPV7_TOKENS.blue,
                  color:"#fff", fontSize:13, fontWeight:700, display:"flex", alignItems:"center", justifyContent:"center", fontFamily:FONT_MONO }}>{i + 1}</span>
              </div>
              <h3 style={{ ...TYPE.h3, color:LPV7_TOKENS.text, margin:0, fontFamily:FONT_DISPLAY, fontSize:17 }}>{s.t}</h3>
              <p style={{ ...TYPE.bodySm, color:LPV7_TOKENS.sub, margin:0, lineHeight:1.65 }}>{s.d}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Case Studies ──────────────────────────────────────────────────
function CaseStudies({ lang }) {
  const ar = lang === "ar";
  // These three "case studies" — a 2,400-employee telecom, a national bank and
  // a tech startup, each with a named executive, a headline percentage and a
  // savings figure — were removed on the owner's instruction because none of
  // them was real. Nothing in this codebase ever evidenced them, and inventing
  // customer outcomes is a legal exposure rather than a marketing choice: the
  // first HR buyer who asks for a reference call ends the conversation, and the
  // company with it.
  //
  // Replaced with the single thing that IS true today: a pilot underway at
  // Coventry University (corroborated independently by SolutionsPage.jsx and
  // DemoMode.js, which both referenced Coventry all along — a landing-page edit
  // had at some point swapped it for "Cairo University", which was itself not
  // real and is reverted below).
  //
  // DELIBERATELY NO NUMBERS HERE. The pilot is in progress, so there are no
  // results yet. Anything quantitative in this section would recreate exactly
  // the problem that was just removed. When the pilot produces measured
  // before/after data, that is what belongs here — and it will be worth more
  // than the three invented ones ever were.

  return (
    <section id="casestudies" className="lp-section">
      <div className="lp-wrap">
        {/* This said "Our first field pilot is running now" and "Posmoz is
            currently in a field pilot with Coventry University". Neither is
            true yet: the pilot has not started, ethics approval has not been
            granted, and the software has not been run by a participant. A
            public claim of an active study at a named university, made before
            that university has approved it, is the kind of thing an ethics
            committee is entitled to be unhappy about — and it is also simply
            false. Rewritten to describe the actual state. */}
        <SectionHead eyebrow={ar ? "أين نحن الآن" : "Where we are"}
          eyebrowColor={LPV7_TOKENS.green} eyebrowBg="rgba(16,217,160,.08)" eyebrowBorder="rgba(16,217,160,.2)"
          title={ar ? "بنجهّز أول تجربة ميدانية" : "We're preparing our first field pilot"}
          sub={ar
            ? "إحنا في مرحلة مبكرة وبنقولها بصراحة: Posmoz لسه ما بدأش تجربة ميدانية. بنجهّز حالياً لتجربة مع فريق في جامعة كوفنتري، وهتبدأ بعد موافقة لجنة أخلاقيات البحث. مفيش أرقام نتائج هنا لأننا لسه ما قِسناش حاجة — وأول ما نقيس، الأرقام الحقيقية هي اللي هتتنشر، مش تقديرات."
            : "We're early, and we'd rather say so. Posmoz has not run a field pilot yet. We're preparing one with a team at Coventry University, to begin once research-ethics approval is in place. There are no outcome numbers here because we haven't measured anything yet — when we do, the measured results will appear here, not estimates."}/>

        <div style={{ maxWidth:720, margin:"0 auto" }}>
          <div className="lp-lift" style={{ ...card(), padding:"28px 30px" }}>
            <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:16, flexWrap:"wrap" }}>
              <span style={{ width:8, height:8, borderRadius:"50%", background:LPV7_TOKENS.green, flexShrink:0,
                boxShadow:`0 0 0 4px ${LPV7_TOKENS.green}22` }}/>
              <span style={{ fontSize:13, fontWeight:700, color:LPV7_TOKENS.green, letterSpacing:".03em" }}>
                {ar ? "قيد التجهيز" : "In preparation"}
              </span>
            </div>
            <h3 style={{ fontSize:20, fontWeight:700, color:LPV7_TOKENS.text, margin:"0 0 10px", fontFamily:FONT_DISPLAY }}>
              {ar ? "جامعة كوفنتري" : "Coventry University"}
            </h3>
            <p style={{ ...TYPE.bodySm, color:LPV7_TOKENS.sub, margin:"0 0 20px", lineHeight:1.7 }}>
              {ar
                ? "بنجهّز مع فريق هناك لتجربة ميدانية لتحليل الوضعية أثناء العمل المكتبي. لسه ما بدأتش — هتبدأ بعد موافقة لجنة الأخلاقيات. الهدف إننا نقيس فرق حقيقي قبل وبعد، مش نطلع برقم من أبحاث غيرنا."
                : "We're preparing a field pilot of workplace posture analysis with a team there. It hasn't started — it begins once the ethics committee approves it. The goal is a measured before/after of our own, not a figure borrowed from someone else's research."}
            </p>
            <div style={{ borderTop:`1px solid ${LPV7_TOKENS.border}`, paddingTop:18,
              display:"flex", gap:12, flexWrap:"wrap", alignItems:"center" }}>
              <a href={CALENDLY_URL} target="_blank" rel="noopener noreferrer"
                style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", gap:6,
                  padding:"11px 22px", borderRadius:10, fontSize:13.5, fontWeight:600,
                  color:LPV7_TOKENS.indigo, border:`1px solid rgba(129,140,248,.25)`,
                  background:"rgba(129,140,248,.06)", textDecoration:"none",
                  transition:"background .2s, border-color .2s" }}
                onMouseEnter={e=>{ e.currentTarget.style.background="rgba(129,140,248,.12)"; e.currentTarget.style.borderColor="rgba(129,140,248,.4)"; }}
                onMouseLeave={e=>{ e.currentTarget.style.background="rgba(129,140,248,.06)"; e.currentTarget.style.borderColor="rgba(129,140,248,.25)"; }}>
                {ar ? "كن من أوائل الفرق المشاركة ←" : "Join as an early pilot team →"}
              </a>
              <span style={{ fontSize:12.5, color:LPV7_TOKENS.muted }}>
                {ar ? "بنقبل عدد محدود من فرق التجربة" : "We're taking a limited number of pilot teams"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Pricing ───────────────────────────────────────────────────────
function Pricing({ lang, onCTA, mode: modeProp, onModeChange, isEgypt, setCurrencyOverride }) {
  const ar = lang === "ar";
  const [billing, setBilling] = useState("yearly");
  const [priceVis, setPriceVis] = useState(true);
  const toggleBilling = (b) => { setPriceVis(false); setTimeout(() => { setBilling(b); setPriceVis(true); }, 140); };
  const [localMode, setLocalMode] = useState(modeProp || "company");
  // Which plan's column the mobile card view shows — null means "default
  // to whichever column is marked popular", resolved once COLS exists.
  const [mobileCol, setMobileCol] = useState(null);

  // Sync if parent changes mode (e.g. nav toggle)
  // Only sync from parent when parent explicitly changes (not on initial render)
  const prevModeProp = useRef(modeProp);
  useEffect(() => {
    if (modeProp && modeProp !== prevModeProp.current) {
      prevModeProp.current = modeProp;
      setLocalMode(modeProp);
      setMobileCol(null);
    }
  }, [modeProp]);
  const switchLocalMode = (m) => { if (m === localMode) return; setLocalMode(m); setMobileCol(null); onModeChange?.(m); };

  const isCompany = localMode === "company";

  // ── Single source of truth — MUST match App.jsx TIERS/B2B_TIERS,
  //    Billing.jsx PLANS/B2B_PLANS, and PricingPage.jsx exactly ──
  // Yearly prices below match App.jsx TIERS / B2B_TIERS and
  // backend/config/pricing.py exactly (a 2-agent audit found this page had
  // drifted to independently-hardcoded ~20%-off-monthly numbers instead of
  // the real annual prices actually charged — e.g. Basic showed 1,910 EGP/yr
  // here but the real charge, everywhere else including checkout, is 1,590).
  // Feature lists mirror App.jsx TIERS exactly. They previously advertised
  // entitlements the product does not grant at those tiers — Free listed
  // "AI Coach (5 msgs/day)" (Free has no AI Coach at all), Basic listed
  // "AI Coach (unlimited)" (Basic is 10 msgs/MONTH; unlimited is Elite) plus
  // "Export CSV/PDF" (a Pro feature), and Elite omitted the unlimited AI
  // Coach that is its headline entitlement. The page's own comparison table
  // further down already had the correct values, so the cards contradicted
  // the table on the same screen. Keep these in sync with App.jsx TIERS.
  const b2cPlans = [
    {
      id:"standard", name: ar?"مجاني":"Free",
      priceUSD:{ monthly:0, yearly:0 }, priceEGP:{ monthly:0, yearly:0 },
      color:LPV7_TOKENS.muted,
      features: ar
        ? ["5 جلسات / شهر (بحد أقصى 3/يوم)","نقاط الوضعية","تنبيهات أساسية"]
        : ["5 sessions / month (max 3/day)","Posture score","Basic alerts"],
    },
    {
      id:"basic", name: ar?"أساسي":"Basic",
      priceUSD:{ monthly:9.99, yearly:79.99 }, priceEGP:{ monthly:199, yearly:1590 },
      color:LPV7_TOKENS.sub,
      features: ar
        ? ["جلسات غير محدودة","مدرب AI (10 رسائل/شهر)","تتبع الاستمرارية","الأهداف","إجهاد الوضعية"]
        : ["Unlimited sessions","AI Coach (10 msgs/mo)","Streak tracking","Goals","Posture strain alerts"],
    },
    {
      id:"professional", name: ar?"احترافي":"Pro",
      priceUSD:{ monthly:19.99, yearly:159.99 }, priceEGP:{ monthly:399, yearly:3190 },
      popular:true, color:LPV7_TOKENS.blue,
      features: ar
        ? ["كل مزايا أساسي","رؤى AI","تقارير","مقارنة الجلسات","لوحة المتصدرين","تصدير CSV/PDF"]
        : ["Everything in Basic","AI Insights","Reports","Session compare","Leaderboard","Export CSV/PDF"],
    },
    {
      id:"elite", name: ar?"إيليت":"Elite",
      priceUSD:{ monthly:39.99, yearly:299.99 }, priceEGP:{ monthly:699, yearly:5590 },
      color:LPV7_TOKENS.green,
      features: ar
        ? ["كل مزايا احترافي","مدرب AI غير محدود","AI تنبؤي","تقرير PDF","دعم أولوية","معايرة متقدمة"]
        : ["Everything in Pro","AI Coach unlimited","Predictive AI","PDF report","Priority support","Calibration"],
    },
  ];

  // These used to advertise a completely different, per-seat pricing model
  // ("$5-8/user/mo", "10-100 employees", ids "b2b_starter"/"b2b_business")
  // than what the backend actually charges — flat-rate regardless of team
  // size, and "b2b_business" isn't even a valid tier id (real id is
  // "b2b_growth"; backend/config/pricing.py ALL_TIERS would reject it).
  // Replaced with the real flat-rate plans/copy, matching App.jsx
  // B2B_TIERS exactly (confirmed with the user which model is correct).
  const b2bPlans = [
    {
      id:"b2b_starter", name: ar?"ستارتر":"Starter",
      priceUSD:{ monthly:79, yearly:758 }, priceEGP:{ monthly:2499, yearly:23990 },
      color:LPV7_TOKENS.sub,
      features: ar
        ? ["حتى 30 موظف","كشف 33 نقطة بالـAI","نقاط الوضعية الآنية","تقارير PDF صحية","لوحة تحليلات HR","دعم بالبريد"]
        : ["Up to 30 employees","33-landmark AI pose detection","Real-time posture score","PDF wellness reports","HR analytics dashboard","Email support"],
    },
    {
      id:"b2b_growth", name: ar?"جروث":"Growth",
      priceUSD:{ monthly:199, yearly:1910 }, priceEGP:{ monthly:6999, yearly:67190 },
      popular:true, color:LPV7_TOKENS.blue,
      features: ar
        ? ["حتى 100 موظف","كل مزايا ستارتر","قواعد تنبيه مخصّصة","تقارير PDF إكلينيكية","تحليلات HR متقدمة","تنبيهات Slack/Teams","تقارير HR تنفيذية","دعم أولوية"]
        : ["Up to 100 employees","Everything in Starter","Custom alert rules","Detailed PDF reports","Advanced HR analytics","Slack/Teams alerts","Executive HR reports","Priority support"],
    },
    {
      id:"b2b_enterprise", name: ar?"إنتربرايز":"Enterprise",
      priceUSD:{ monthly:null, yearly:null, startingAt:499 }, priceEGP:{ monthly:null, yearly:null },
      isEnterprise:true, color:LPV7_TOKENS.green,
      features: ar
        ? ["موظفون غير محدودون","كل مزايا جروث","تحليل سردي بالذكاء الاصطناعي","SAML SSO (Azure AD / Okta) — بإعداد من فريقنا","علامة تجارية White-label","وصول API + Webhooks","مدير نجاح مخصص","التزام تشغيل بالاتفاق"]
        : ["Unlimited employees","Everything in Growth","Posmoz AI clinical narrative","SAML SSO (Azure AD / Okta) — provisioned with our team","White-label branding","API + Webhooks access","Dedicated success manager","Negotiated availability commitment"],
    },
  ];

  const plans = isCompany ? b2bPlans : b2cPlans;
  // Real discount vs. monthly×12 (used to say a flat, wrong "save 20%" —
  // B2C annual is priced at 8× the monthly rate across every plan, i.e.
  // ~33% off, not 20%). Computed from the actual numbers above so this
  // can't drift out of sync with the prices again.
  //
  // This was also always computed from b2cPlans[1] (Basic) regardless of
  // which segment (Individual/Company) was selected — so switching the
  // "Individual/Company" toggle to Company still showed the B2C ~33%
  // figure next to the Yearly button, even though B2B's real annual
  // discount is genuinely only ~20%. Now derived from whichever plan set
  // is actually on screen (`plans`, already mode-aware above).
  const _refPlan = plans.find(p => p.priceEGP?.monthly && p.priceEGP?.yearly);
  const yearlyDiscountPct = _refPlan
    ? Math.round((1 - (_refPlan.priceEGP.yearly / (_refPlan.priceEGP.monthly*12))) * 100)
    : 20;

  return (
    <section id="pricing" className="lp-section" style={{ background:LPV7_TOKENS.bg1 }}>
      <div className="lp-wrap">
        <Reveal>
          <div style={{ textAlign:"center", marginBottom:48 }}>
            <h2 style={{ ...TYPE.h2, color:LPV7_TOKENS.text, margin:"0 0 16px", fontFamily:FONT_DISPLAY }}>
              {ar ? "أسعار بسيطة وشفافة" : "Simple, transparent pricing"}
            </h2>
            <p style={{ ...TYPE.body, color:LPV7_TOKENS.sub, marginBottom:30 }}>
              {ar ? "تجربة مجانية 7 أيام · لا بطاقة ائتمان" : "7-day free trial · No credit card required"}
            </p>

            {/* Individual/Company and Monthly/Yearly used to sit side by
                side with identical pill styling and no label or divider —
                two independent controls that read as one confusing 4-way
                toggle ("Individual / Company / Monthly / Yearly?"). Stacked
                with a label on the second control so each one's job is
                unambiguous at a glance. */}
            <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:18 }}>
              {/* Individual / Company toggle */}
              <div style={{
                display:"inline-flex", alignItems:"center", gap:4,
                background:"rgba(255,255,255,.06)", borderRadius:12,
                padding:4, border:`1px solid ${LPV7_TOKENS.border}`,
              }}>
                {[
                  { id:"individual", icon:"users", en:"Individual", ar:"فرد" },
                  { id:"company",    icon:"building", en:"Company / HR", ar:"شركة / HR" },
                ].map(seg => (
                  <button key={seg.id} onClick={() => switchLocalMode(seg.id)} style={{
                    display:"inline-flex", alignItems:"center", gap:7,
                    background: localMode === seg.id
                      ? (seg.id === "company" ? LPV7_TOKENS.indigo : LPV7_TOKENS.blue)
                      : "transparent",
                    color: localMode === seg.id ? "#fff" : LPV7_TOKENS.muted,
                    border:"none", borderRadius:9,
                    padding:"9px 22px",
                    cursor:"pointer", fontWeight:600, fontSize:14,
                    transition:"background .18s,color .18s",
                    whiteSpace:"nowrap",
                  }}>
                    <Icon name={seg.icon} size={15} color={localMode===seg.id?"#fff":LPV7_TOKENS.muted} strokeWidth={1.8}/>
                    {ar ? seg.ar : seg.en}
                  </button>
                ))}
              </div>

              {/* Monthly / Yearly toggle */}
              <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:8 }}>
                <div style={{ fontSize:11, fontWeight:700, color:LPV7_TOKENS.muted, letterSpacing:".08em", textTransform:"uppercase", fontFamily:FONT_MONO }}>
                  {ar ? "دورة الفوترة" : "Billing cycle"}
                </div>
                <div style={{
                  display:"inline-flex", alignItems:"center",
                  background:"rgba(255,255,255,.05)", borderRadius:100,
                  padding:4, border:`1px solid ${LPV7_TOKENS.border}`,
                }}>
                  {["monthly","yearly"].map(b => (
                    <button key={b} onClick={() => toggleBilling(b)} style={{
                      background: billing === b ? LPV7_TOKENS.blue : "transparent",
                      color: billing === b ? "#fff" : LPV7_TOKENS.sub,
                      border:"none", borderRadius:100, padding:"10px 22px",
                      cursor:"pointer", fontWeight:500, fontSize:14.5,
                      transition:"background .2s,color .2s",
                    }}>
                      {b === "monthly"
                        ? (ar ? "شهري" : "Monthly")
                        : (ar ? `سنوي (وفّر ${yearlyDiscountPct}%)` : `Yearly (save ${yearlyDiscountPct}%)`)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div style={{ marginTop:16, fontSize:13, color:LPV7_TOKENS.muted }}>
              {isEgypt
                ? (ar ? "🇪🇬 الأسعار معروضة بالجنيه المصري" : "🇪🇬 Prices shown in EGP")
                : (ar ? "🌍 الأسعار معروضة بالدولار الأمريكي" : "🌍 Prices shown in USD")}
              {" · "}
              <button onClick={() => setCurrencyOverride(isEgypt ? "USD" : "EGP")} style={{
                background:"none", border:"none", color:LPV7_TOKENS.indigo, cursor:"pointer",
                fontSize:13, textDecoration:"underline", padding:0, fontFamily:"inherit",
              }}>
                {isEgypt
                  ? (ar ? "اعرض بالدولار" : "Show in USD")
                  : (ar ? "اعرض بالجنيه" : "Show in EGP")}
              </button>
            </div>
          </div>
        </Reveal>

        {/* alignItems was "start", which content-sizes each grid item — that
            makes the card's own height:100% resolve to auto and the features
            list's flex:1 never expand, so the "Get started" buttons sat at a
            different height on every card (Free has 3 features, Growth has 8).
            "stretch" is what the equal-height card layout below assumes. */}
        <Stagger className="lp-pricing-grid" style={{ alignItems:"stretch", opacity:priceVis?1:0, transition:"opacity 140ms ease" }}>
          {plans.map((p) => (
            <StaggerItem key={p.id}>
              <div className={p.popular ? "lp-lift lp-glow lp-popular-card" : "lp-lift"} style={{
                ...card(p.popular),
                border: p.popular ? `1px solid rgba(79,124,249,.45)` : `1px solid ${LPV7_TOKENS.border}`,
                position:"relative", height:"100%", display:"flex", flexDirection:"column",
                padding:"clamp(28px,2.6vw,36px)",
                transform: p.popular ? "scale(1.035)" : "none",
              }}>
                {p.popular && (
                  <div style={{
                    position:"absolute", top:-14, left:"50%", transform:"translateX(-50%)",
                    background:LPV7_TOKENS.gBlue, color:"#fff", borderRadius:100,
                    padding:"5px 18px", fontSize:12.5, fontWeight:600, whiteSpace:"nowrap",
                    boxShadow:"0 4px 16px rgba(79,124,249,.5)",
                  }}>{ar ? "✦ الأكثر شيوعاً" : "✦ Most Popular"}</div>
                )}
                <div style={{ marginBottom:24 }}>
                  <div style={{ fontSize:13.5, color:p.color, fontWeight:600,
                    marginBottom:10, textTransform:"uppercase", letterSpacing:".06em",
                    display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                    {p.name}
                    {p.perUser && (
                      <span style={{ fontSize:10, fontWeight:700, color:"#60a5fa",
                        background:"rgba(96,165,250,.12)", borderRadius:99, padding:"2px 7px",
                        textTransform:"none", letterSpacing:0 }}>
                        {ar?"لكل مستخدم":"per user"}
                      </span>
                    )}
                  </div>
                  {p.isEnterprise ? (
                    <div>
                      <div style={{ fontSize:32, fontWeight:800, color:LPV7_TOKENS.text, fontFamily:FONT_DISPLAY }}>
                        {ar ? "تواصل معنا" : "Contact us"}
                      </div>
                      {p.priceUSD?.startingAt && (
                        <div style={{ fontSize:12.5, color:LPV7_TOKENS.muted, marginTop:6, fontFamily:FONT_MONO }}>
                          {ar ? `يبدأ من $${p.priceUSD.startingAt}/شهر` : `Starting at $${p.priceUSD.startingAt}/mo`}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      {isEgypt ? (
                        <>
                          <div style={{ display:"flex", alignItems:"baseline", gap:6, flexWrap:"wrap" }}>
                            <span style={{ fontSize:40, fontWeight:800, color:LPV7_TOKENS.text, fontFamily:FONT_MONO, letterSpacing:"-.02em" }}>
                              {billing==="monthly"
                                ? (p.priceEGP.monthly ?? 0).toLocaleString("en-US")
                                : p.priceEGP.yearly
                                  ? Math.round(p.priceEGP.yearly/12).toLocaleString("en-US")
                                  : (p.priceEGP.monthly ?? 0).toLocaleString("en-US")}
                            </span>
                            <span style={{ fontSize:14.5, color:LPV7_TOKENS.muted }}>
                              {p.perUser ? (ar ? "ج.م./مستخدم/شهر" : "EGP/user/mo") : (ar ? "ج.م./شهر" : "EGP/mo")}
                            </span>
                          </div>
                          {billing==="yearly" && p.priceEGP.yearly && (
                            <div style={{ fontSize:12.5, color:LPV7_TOKENS.muted, marginTop:6, fontFamily:FONT_MONO }}>
                              {/* Arabic dropped the currency entirely — it read
                                  "23,990 سنوياً" (just "annually"), with no EGP
                                  anywhere, while English read "23,990 EGP/yr".
                                  Locale pinned to en-US so the digits stay Latin
                                  and match every other hardcoded number on the
                                  page (an ar-EG browser locale would otherwise
                                  render ٢٣٬٩٩٠ here and nowhere else). */}
                              {(p.priceEGP.yearly).toLocaleString("en-US")} {ar?"ج.م. سنوياً":"EGP/yr"}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div style={{ display:"flex", alignItems:"baseline", gap:6, flexWrap:"wrap" }}>
                            <span style={{ fontSize:40, fontWeight:800, color:LPV7_TOKENS.text, fontFamily:FONT_MONO, letterSpacing:"-.02em" }}>
                              {/* Was `p.priceUSD[billing]` — for "yearly" that indexed the stored
                                  ANNUAL TOTAL (e.g. $95.9), rendered straight under a hardcoded
                                  "/mo" label, so switching to Yearly made the price jump ~10x
                                  instead of showing the ~20%-cheaper monthly-equivalent. Mirrors
                                  the EGP branch just above, which already divided by 12 correctly. */}
                              ${billing==="monthly"
                                ? (p.priceUSD.monthly ?? 0)
                                : p.priceUSD.yearly
                                  ? +(p.priceUSD.yearly/12).toFixed(2)
                                  : (p.priceUSD.monthly ?? "—")}
                            </span>
                            <span style={{ fontSize:14.5, color:LPV7_TOKENS.muted }}>
                              {p.perUser ? (ar ? "/مستخدم/شهر" : "/user/mo") : (ar ? "/شهر" : "/mo")}
                            </span>
                          </div>
                          {billing==="yearly" && p.priceUSD.yearly && (
                            <div style={{ fontSize:12.5, color:LPV7_TOKENS.muted, marginTop:6, fontFamily:FONT_MONO }}>
                              ${p.priceUSD.yearly} {ar?"سنوياً":"billed yearly"}
                            </div>
                          )}
                          {p.priceEGP.yearly || p.priceEGP.monthly ? (
                            <div style={{ fontSize:12.5, color:LPV7_TOKENS.muted, marginTop:6, fontFamily:FONT_MONO }}>
                              ≈ {billing==="monthly" || !p.priceEGP.yearly
                                ? (p.priceEGP.monthly ?? 0).toLocaleString("en-US")
                                : Math.round(p.priceEGP.yearly/12).toLocaleString("en-US")
                              } {ar ? "ج.م./شهر" : "EGP/mo"}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  )}
                </div>

                <ul style={{ listStyle:"none", padding:0, margin:"0 0 28px", flex:1 }}>
                  {p.features.map(f => (
                    <li key={f} style={{ display:"flex", gap:10, alignItems:"flex-start",
                      marginBottom:12, fontSize:14.5, color:LPV7_TOKENS.sub }}>
                      <span style={{
                        width:18, height:18, borderRadius:"50%", flexShrink:0, marginTop:1,
                        display:"flex", alignItems:"center", justifyContent:"center",
                        background:"rgba(255,255,255,.08)",
                        color:p.color, fontSize:11, fontWeight:700,
                      }}>✓</span>
                      {f}
                    </li>
                  ))}
                </ul>

                {p.isEnterprise ? (
                  <a href={CALENDLY_URL} target="_blank" rel="noopener noreferrer" className="lp-btn lp-btn-outline"
                    style={{ ...btn("outline","lg"), display:"flex", width:"100%" }}>
                    {ar ? "احجز عرضاً" : "Book a Demo"}
                  </a>
                ) : (
                  <>
                    {/* Primary CTA — free trial / signup */}
                    <a href={`/auth?mode=signup&plan=${p.id}&billing=${billing}`} onClick={onCTA}
                      className={p.popular ? "lp-btn lp-btn-primary" : "lp-btn lp-btn-ghost"}
                      style={{ ...(p.popular ? btn("primary","lg") : btn("ghost","lg")),
                        display:"flex", width:"100%" }}>
                      {ar ? "ابدأ الآن" : "Get started"}
                    </a>
                    {/* WhatsApp manual-activation — shown only when online checkout is off and plan has a price */}
                    {!ONLINE_PAYMENT_LIVE && p.priceEGP && (p.priceEGP.monthly > 0 || p.priceEGP.yearly > 0) && (
                      <a
                        href={whatsappActivationLink({
                          planName: ar ? (p.nameAr || p.name) : p.name,
                          billing,
                          price: billing === "yearly" ? Math.round((p.priceEGP.yearly||0)/12) : (p.priceEGP.monthly||0),
                          currency: "EGP",
                          isAr: ar,
                        })}
                        target="_blank" rel="noopener noreferrer"
                        style={{
                          display:"flex", alignItems:"center", justifyContent:"center", gap:8,
                          width:"100%", marginTop:8, padding:"10px 16px", borderRadius:10,
                          background:"#25d366", color:"#fff", fontWeight:600, fontSize:14,
                          textDecoration:"none", boxSizing:"border-box",
                          transition:"filter .15s",
                        }}
                        onMouseEnter={e=>e.currentTarget.style.filter="brightness(1.08)"}
                        onMouseLeave={e=>e.currentTarget.style.filter=""}
                      >
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                        </svg>
                        {activateLabel(ar)} · {ar ? (p.nameAr || p.name) : p.name}
                      </a>
                    )}
                  </>
                )}
              </div>
            </StaggerItem>
          ))}
        </Stagger>

        {/* ── Feature Comparison Table — switches with isCompany ─────────── */}
        {(()=>{
          // Column labels/keys track the real B2B_TIERS in App.jsx. The middle
          // column used to be labelled "Business" while the plan cards directly
          // above call the same plan "Growth" (real id b2b_growth) — one screen,
          // two names for one plan. The `business` row key is kept as the
          // internal field name so the row data below stays untouched.
          const COLS = isCompany ? [
            { key:"starter",    label:ar?"ستارتر":"Starter",       color:"#8896ac" },
            { key:"business",   label:ar?"جروث":"Growth",          color:"#6366f1", popular:true },
            { key:"enterprise", label:ar?"إنتربرايز":"Enterprise", color:"#f59e0b" },
          ] : [
            // "Basic"/"Pro"/"Elite" were hardcoded English regardless of
            // language — every other label on this table (and the plan
            // cards right above it) is Arabic in Arabic mode, so this read
            // as a half-translated table. Matches the plan cards' own
            // Arabic names for the same tiers.
            { key:"free",  label:ar?"مجاني":"Free",   color:"#8896ac" },
            { key:"basic", label:ar?"أساسي":"Basic",   color:"#1a56db" },
            { key:"pro",   label:ar?"احترافي":"Pro",   color:"#6366f1", popular:true },
            { key:"elite", label:ar?"إيليت":"Elite",   color:"#f59e0b" },
          ];
          const B2B_GROUPS = [
            {
              en:"Core HR",ar:"الأساسيات",
              rows:[
                // Seat caps are the real B2B_TIERS.seats values (30 / 100 / -1).
                // These previously read "10–100" and "10–5,000" — 3× and 50×
                // what the plans actually sell, and contradicting the plan
                // cards on the same screen ("Up to 30" / "Up to 100").
                { en:"Employees",            ar:"الموظفون",              starter:ar?"حتى 30":"Up to 30", business:ar?"حتى 100":"Up to 100", enterprise:ar?"غير محدود":"Unlimited" },
                { en:"HR Dashboard",         ar:"لوحة HR",               starter:"✅",              business:"✅",           enterprise:"✅" },
                { en:"Department Mgmt",      ar:"إدارة الأقسام",         starter:"✅",              business:"✅",           enterprise:"✅" },
                { en:"Auto Weekly Reports",  ar:"تقارير أسبوعية تلقائية",starter:"✅",              business:"✅",           enterprise:"✅" },
                { en:"Employee Invites",     ar:"دعوة الموظفين",         starter:"✅",              business:"✅",           enterprise:"✅" },
                { en:"CSV Import",           ar:"استيراد CSV",           starter:"✅",              business:"✅",           enterprise:"✅" },
              ],
            },
            {
              en:"Analytics & AI",ar:"التحليلات والذكاء الاصطناعي",
              rows:[
                { en:"Workforce Analytics",  ar:"تحليلات القوى العاملة",  starter:"—",              business:"✅",           enterprise:"✅" },
                { en:"Posture Strain",      ar:"إجهاد الوضعية",             starter:"—",              business:"✅",           enterprise:"✅" },
                // "توقع الإنهاء" reads as predicting *termination* (firing someone)
                // in an HR product — wrong and alarming. Churn/attrition is التسرب.
                { en:"Churn Prediction",     ar:"توقع تسرب الموظفين",     starter:"—",              business:"✅",           enterprise:"✅" },
                { en:"AI Executive Summary", ar:"ملخص AI تنفيذي",         starter:"—",              business:"✅",           enterprise:"✅" },
                { en:"Quarterly PDF Report", ar:"تقرير PDF ربع سنوي",    starter:"—",              business:ar?"إضافي":"Add-on",enterprise:"✅" },
              ],
            },
            {
              en:"Integrations",ar:"التكاملات",
              rows:[
                // Gating below matches B2B_TIERS in App.jsx: Slack/Teams is a
                // Growth feature, API + Webhooks and SSO/SAML are Enterprise
                // only. This table used to grant Slack and API to Starter and
                // SSO to Growth — features those plans don't include.
                { en:"Slack / Teams Alerts", ar:"تنبيهات Slack/Teams",   starter:"—",              business:"✅",           enterprise:"✅" },
                { en:"API Access",           ar:"وصول API",               starter:"—",              business:"—",           enterprise:"✅" },
                { en:"SSO / SAML 2.0",       ar:"تسجيل دخول موحد",        starter:"—",              business:"—",           enterprise:"✅" },
                { en:"SCIM provisioning",    ar:"توفير المستخدمين SCIM",  starter:"—",              business:"—",           enterprise:"✅" },
                { en:"On-Premise Option",    ar:"خيار On-Premise",        starter:"—",              business:"—",           enterprise:"✅" },
              ],
            },
            {
              en:"Support & SLA",ar:"الدعم والـ SLA",
              rows:[
                // "99.9%" here was a contractual availability commitment on a
                // self-serve tier. There is no uptime monitoring, no status
                // feed and no credit process behind it, so it promised
                // something we cannot measure, let alone honour. Enterprise
                // keeps a negotiated commitment because that one is written
                // into a signed agreement.
                { en:"Uptime commitment",    ar:"التزام التشغيل",         starter:ar?"أفضل جهد":"Best effort",business:ar?"أفضل جهد":"Best effort",enterprise:ar?"بالاتفاق":"By agreement" },
                { en:"Support Channel",      ar:"قناة الدعم",             starter:ar?"إيميل":"Email",   business:ar?"أولوية":"Priority",enterprise:ar?"مدير مخصص":"Dedicated CSM" },
                { en:"Onboarding",           ar:"التأهيل",                 starter:"—",              business:"✅",           enterprise:ar?"مخصص":"White-glove" },
              ],
            },
          ];

          const GROUPS = isCompany ? B2B_GROUPS : [
            {
              en:"Core",ar:"الأساسيات",
              rows:[
                { en:"Sessions",            ar:"الجلسات",               free:ar?"5/شهر":"5/mo",   basic:"∞", pro:"∞", elite:"∞" },
                { en:"Posture Score",        ar:"درجة الوضعية",          free:"✅", basic:"✅", pro:"✅", elite:"✅" },
                { en:"Demo Session",         ar:"جلسة تجريبية",          free:"✅", basic:"—",  pro:"—",  elite:"—" },
                { en:"Sessions Countdown",   ar:"عداد الجلسات",          free:"✅", basic:"—",  pro:"—",  elite:"—" },
                { en:"Pain Self-Report",     ar:"تقرير الألم الذاتي",    free:"✅", basic:"✅", pro:"✅", elite:"✅" },
                { en:"First Session Badge",  ar:"شارة الجلسة الأولى",   free:"✅", basic:"✅", pro:"✅", elite:"✅" },
                { en:"Weekly Email Report",  ar:"تقرير أسبوعي (إيميل)", free:"✅", basic:"✅", pro:"✅", elite:"✅" },
              ],
            },
            {
              en:"Basic Habits",ar:"عادات أساسي",
              rows:[
                { en:"Daily Check-in",       ar:"تسجيل يومي",           free:"—", basic:"✅", pro:"✅", elite:"✅" },
                { en:"Weekly Challenge",     ar:"تحدي أسبوعي",          free:"—", basic:"✅", pro:"✅", elite:"✅" },
                { en:"Posture Strain Card", ar:"بطاقة إجهاد الوضعية",     free:"—", basic:"✅", pro:"✅", elite:"✅" },
                { en:"Streak Freeze",        ar:"تجميد الـ Streak",      free:"—", basic:"✅", pro:"✅", elite:"✅" },
                { en:"Posture Habit Score",  ar:"درجة عادة الوضعية",    free:"—", basic:"✅", pro:"✅", elite:"✅" },
                { en:"WhatsApp Reminders",   ar:"تذكيرات واتساب",       free:"—", basic:"✅", pro:"✅", elite:"✅" },
                { en:"AI Coach",             ar:"مدرب AI",               free:"—", basic:ar?"10 رسائل/شهر":"10 msgs/mo", pro:ar?"30 رسائل/شهر":"30 msgs/mo", elite:ar?"غير محدود":"Unlimited" },
              ],
            },
            {
              en:"Pro Intelligence",ar:"ذكاء احترافي",
              rows:[
                { en:"Weekly Intelligence Report", ar:"تقرير ذكاء أسبوعي",         free:"—", basic:"—", pro:"✅", elite:"✅" },
                { en:"Shareable PDF Report",        ar:"تقرير PDF قابل للمشاركة",  free:"—", basic:"—", pro:"✅", elite:"✅" },
                { en:"Body Heatmap",                ar:"خريطة حرارة الجسم",         free:"—", basic:"—", pro:"✅", elite:"✅" },
                { en:"Focus Mode Integration",      ar:"تكامل وضع التركيز",         free:"—", basic:"—", pro:"✅", elite:"✅" },
                { en:"Custom Alert Rules",          ar:"قواعد تنبيه مخصصة",         free:"—", basic:"—", pro:"✅", elite:"✅" },
                { en:"Family / Partner Mode (+1)",  ar:"وضع الأسرة (+1)",           free:"—", basic:"—", pro:"✅", elite:"✅" },
              ],
            },
            {
              en:"Elite Exclusive",ar:"حصري إيليت",
              rows:[
                { en:"Predictive AI (detailed)",     ar:"ذكاء اصطناعي تنبؤي تفصيلي", free:"—", basic:"—", pro:"—", elite:"✅" },
                { en:"Voice Coach (Arabic)",          ar:"مدرب صوتي عربي",             free:"—", basic:"—", pro:"—", elite:"✅" },
                { en:"Monthly Physiotherapist",       ar:"أخصائي علاج طبيعي شهري",    free:"—", basic:"—", pro:"—", elite:"✅" },
                { en:"Posture DNA Report (quarterly)",ar:"تقرير Posture DNA (ربع سنوي)",free:"—",basic:"—",pro:"—", elite:"✅" },
                { en:"Priority WhatsApp Support",     ar:"دعم واتساب أولوية",          free:"—", basic:"—", pro:"—", elite:"✅" },
                { en:"Elite Early Access",            ar:"وصول مبكر إيليت",            free:"—", basic:"—", pro:"—", elite:"✅" },
              ],
            },
          ]; // end B2C GROUPS

          const cell = (val, colColor) => {
            if(val==="✅") return <span style={{color:"#10b981",fontSize:16}}>✓</span>;
            // #334155 on this table's #0d1f33 background is 1.61:1 — effectively
            // invisible, and this dash is the only signal that a plan does NOT
            // include a feature (~24 rows × 3-4 columns read as blank cells).
            // LPV7_TOKENS.muted (#8896ac) clears 4.5:1 on the same background.
            if(val==="—")  return <span style={{color:LPV7_TOKENS.muted,fontSize:14}} aria-label="Not included">—</span>;
            return <span style={{color:colColor||"#94a3b8",fontSize:12.5,fontWeight:600}}>{val}</span>;
          };

          return (
            <div style={{marginTop:56}}>
              <div style={{textAlign:"center",marginBottom:28}}>
                <h3 style={{fontSize:22,fontWeight:800,color:LPV7_TOKENS.text,margin:"0 0 8px",fontFamily:FONT_DISPLAY}}>
                  {ar?"قارن كل المميزات":"Compare all features"}
                </h3>
                <p style={{fontSize:13.5,color:LPV7_TOKENS.muted,margin:0}}>
                  {ar?"كل ما تحتاجه في مكان واحد":"Everything you need, side by side"}
                </p>
              </div>

              {/* A 580px-minWidth table in a scrollable div, on a ~340px
                  viewport, with no visible scrollbar and nothing peeking in
                  from the next column, read as a broken single-plan table —
                  not a comparison of 4. A "swipe to scroll" hint fixed the
                  discoverability but not the actual experience: scrubbing a
                  dense data table sideways on a phone is still a bad way to
                  compare plans. Replaced on mobile with the pattern this
                  actually calls for — pick one plan, read its full feature
                  list top to bottom, switch plans with a tap. The table
                  itself still renders on wider screens, where there's room
                  for all 4 columns side by side and it works fine. */}
              {(() => {
                const activeKey = mobileCol || COLS.find(c => c.popular)?.key || COLS[0].key;
                const activeC = COLS.find(c => c.key === activeKey) || COLS[0];
                return (
                  <div className="lp-cmp-cards" style={{ display:"none" }}>
                    <div style={{ display:"flex", gap:6, overflowX:"auto", WebkitOverflowScrolling:"touch", padding:"2px 2px 10px", marginBottom:6 }}>
                      {COLS.map(c => (
                        <button key={c.key} onClick={() => setMobileCol(c.key)} style={{
                          flexShrink:0, display:"flex", alignItems:"center", gap:6,
                          padding:"9px 16px", borderRadius:10, cursor:"pointer",
                          fontSize:13.5, fontWeight:700, fontFamily:FONT_MONO, whiteSpace:"nowrap",
                          background: c.key===activeKey ? c.color : "rgba(255,255,255,.05)",
                          color: c.key===activeKey ? "#fff" : LPV7_TOKENS.sub,
                          border: `1px solid ${c.key===activeKey ? c.color : LPV7_TOKENS.border}`,
                        }}>
                          {c.label}
                          {c.popular && <span style={{
                            fontSize:9, fontWeight:700, padding:"1px 6px", borderRadius:99,
                            background: c.key===activeKey ? "rgba(255,255,255,.25)" : `${c.color}22`,
                            color: c.key===activeKey ? "#fff" : c.color,
                          }}>{ar?"الأشهر":"TOP"}</span>}
                        </button>
                      ))}
                    </div>
                    <div style={{ borderRadius:16, border:`1px solid ${activeC.color}35`, background:LPV7_TOKENS.card, overflow:"hidden" }}>
                      {GROUPS.map((g, gi) => (
                        <div key={`mgrp${gi}`}>
                          <div style={{
                            padding:"10px 16px 6px", fontSize:10.5, fontWeight:700, color:LPV7_TOKENS.muted,
                            letterSpacing:".08em", textTransform:"uppercase",
                            background:"rgba(255,255,255,.025)",
                            borderTop: gi>0 ? `1px solid ${LPV7_TOKENS.border}` : "none",
                          }}>
                            {ar?g.ar:g.en}
                          </div>
                          {g.rows.map((row, ri) => (
                            <div key={`${gi}-${ri}`} style={{
                              display:"flex", alignItems:"center", justifyContent:"space-between", gap:12,
                              padding:"11px 16px",
                              borderBottom:`1px solid rgba(255,255,255,.04)`,
                              background: ri%2===1 ? "rgba(255,255,255,.018)" : "transparent",
                            }}>
                              <span style={{ fontSize:13.5, color:LPV7_TOKENS.sub, textAlign:ar?"right":"left" }}>{ar?row.ar:row.en}</span>
                              {cell(row[activeKey], activeC.color)}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Desktop/tablet table — hidden below 768px, see .lp-cmp-cards above */}
              <div className="lp-cmp-scroll" style={{position:"relative",overflowX:"auto",WebkitOverflowScrolling:"touch",borderRadius:18,border:`1px solid ${LPV7_TOKENS.border}`}}>
                <table style={{width:"100%",minWidth:580,borderCollapse:"collapse",background:LPV7_TOKENS.card}}>
                  {/* sticky header */}
                  <thead>
                    <tr>
                      <th style={{
                        padding:"16px 18px",textAlign:ar?"right":"left",
                        fontSize:12,fontWeight:600,color:LPV7_TOKENS.muted,
                        background:LPV7_TOKENS.card,borderBottom:`1px solid ${LPV7_TOKENS.border}`,
                        width:"38%",
                      }}>
                        {ar?"الميزة":"Feature"}
                      </th>
                      {COLS.map(c=>(
                        <th key={c.key} style={{
                          padding: c.popular ? "10px 12px 14px" : "16px 12px",
                          textAlign:"center",
                          fontSize:14,fontWeight:700,color:c.color,
                          background: c.popular ? `${c.color}12` : LPV7_TOKENS.card,
                          borderBottom:`1px solid ${LPV7_TOKENS.border}`,
                          borderInlineStart: c.popular ? `2px solid ${c.color}55` : "none",
                          borderInlineEnd:   c.popular ? `2px solid ${c.color}55` : "none",
                          whiteSpace:"nowrap",
                        }}>
                          {/* Was a plain 9px uppercase label stacked directly on
                              top of the plan name with only 3px of gap — read
                              as two mismatched text sizes crammed together
                              rather than a deliberate "most popular" callout. */}
                          {c.popular && <div style={{marginBottom:6}}>
                            <span style={{fontSize:9,fontWeight:700,color:"#fff",letterSpacing:".05em",
                              background:c.color,borderRadius:99,padding:"2.5px 9px",whiteSpace:"nowrap"}}>
                              {ar?"الأكثر شيوعاً":"POPULAR"}
                            </span>
                          </div>}
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {/* React.Fragment with an explicit key — the shorthand <>
                        cannot carry one, so this list was keyless (React logged
                        a warning on every render and reconciled the group blocks
                        by index when the B2C/B2B toggle flips). */}
                    {GROUPS.map((g,gi)=>(
                      <React.Fragment key={`grp${gi}`}>
                        {/* group header row */}
                        <tr>
                          <td colSpan={COLS.length + 1} style={{
                            padding:"10px 18px 6px",
                            fontSize:10.5,fontWeight:700,color:LPV7_TOKENS.muted,
                            letterSpacing:".08em",textTransform:"uppercase",
                            background:`rgba(255,255,255,.025)`,
                            borderTop: gi>0?`1px solid ${LPV7_TOKENS.border}`:"none",
                          }}>
                            {ar?g.ar:g.en}
                          </td>
                        </tr>

                        {g.rows.map((row,ri)=>(
                          <tr key={`${gi}-${ri}`} style={{
                            background: ri%2===1 ? "rgba(255,255,255,.018)" : "transparent",
                          }}>
                            <td style={{
                              padding:"11px 18px",
                              fontSize:13.5,color:LPV7_TOKENS.sub,
                              borderBottom:`1px solid rgba(255,255,255,.04)`,
                              textAlign:ar?"right":"left",
                            }}>
                              {ar?row.ar:row.en}
                            </td>
                            {COLS.map(c=>(
                              <td key={c.key} style={{
                                padding:"11px 12px",textAlign:"center",
                                borderBottom:`1px solid rgba(255,255,255,.04)`,
                                background: c.popular ? `${c.color}08` : "transparent",
                                borderInlineStart: c.popular ? `2px solid ${c.color}30` : "none",
                                borderInlineEnd:   c.popular ? `2px solid ${c.color}30` : "none",
                              }}>
                                {cell(row[c.key], c.color)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* CTA under table */}
              <div style={{textAlign:"center",marginTop:28,display:"flex",gap:12,justifyContent:"center",flexWrap:"wrap"}}>
                {!isCompany && (
                  <a href="/auth?mode=signup" onClick={onCTA}
                    className="lp-btn lp-btn-primary"
                    style={{...btn("primary","md"),minWidth:180}}>
                    {ar?"ابدأ تجربتك المجانية":"Start your free trial"}
                  </a>
                )}
                <a href={CALENDLY_URL} target="_blank" rel="noopener noreferrer"
                  className={isCompany?"lp-btn lp-btn-primary":"lp-btn lp-btn-ghost"}
                  style={{...(isCompany?btn("primary","md"):btn("ghost","md")),minWidth:180}}>
                  {ar?"احجز عرضاً للشركات":"Book enterprise demo"}
                </a>
              </div>
            </div>
          );
        })()}

      </div>
      <style>{`
        @media(max-width:600px){.lp-pricing-grid{grid-template-columns:1fr!important}
        .lp-pricing-grid > div > div{transform:none!important}}
        .lp-pricing-card{contain:layout style;}
        @media(max-width:768px){
          .lp-cmp-cards{display:block!important}
          .lp-cmp-scroll{display:none!important}
        }
      `}</style>
    </section>
  );
}

// ── Testimonials ──────────────────────────────────────────────────
// ── Testimonials — REMOVED ────────────────────────────────────────
// This section carried three testimonials with named roles, company
// descriptions and star ratings ("5/5", "4.9/5", "4.8/5"). They were removed
// alongside the fabricated case studies, for the same reason and on the same
// instruction: nothing evidenced them, and one of them was attributed to
// "Major Telecom Company" — a customer that had just been deleted from this
// same page as invented, so leaving it would have been incoherent as well as
// untrue.
//
// TO RESTORE: real quotes from the 50+ beta users are genuinely worth showing.
// They need to be things people actually said, attributable if asked, and
// without invented star ratings. Re-add the component here and mount it back
// in the page body where <Testimonials/> used to sit.


// ── FAQ — REMOVED from the landing page on the owner's instruction ──
// The embedded FAQ section (7 Q&As, same content as the standalone /faq
// page linked from every page's nav) is gone from here; the dedicated
// FAQPage.jsx is still reachable from the nav for anyone who wants it,
// this just stops repeating it inline before the final CTA.
// FAQItem/FAQ used to live here if this needs restoring later.

// ── Mid-page CTA

function FinalCTA({ lang, onCTA }) {
  const ar = lang === "ar";
  return (
    <section style={{ padding:"clamp(44px,6vw,80px) 16px" }}>
      <div style={{ maxWidth:760, margin:"0 auto" }}>
        <Reveal>
          <div style={{
            background:"linear-gradient(135deg,rgba(26,86,219,.12),rgba(8,145,178,.08))",
            border:`1px solid rgba(79,124,249,.22)`,
            borderRadius:24, padding:"clamp(36px,5vw,64px) clamp(20px,4vw,48px)",
            textAlign:"center",
          }}>
            <div style={{
              width:64, height:64, borderRadius:18, margin:"0 auto 22px",
              background:"linear-gradient(135deg,#1a56db,#0891b2)",
              display:"flex", alignItems:"center", justifyContent:"center",
              fontSize:30, color:"#fff", fontWeight:800,
              boxShadow:"0 8px 28px rgba(26,86,219,.45)",
            }}><img src="/posmoz-mark-128.png" alt="Posmoz" style={{width:"100%",height:"100%",objectFit:"contain",padding:"12%",boxSizing:"border-box",background:"#0b1430",borderRadius:"inherit",display:"block"}}/></div>
            <h2 style={{ ...TYPE.h2, color:LPV7_TOKENS.text, margin:"0 0 14px", fontFamily:FONT_DISPLAY,
              fontSize:"clamp(22px,3vw,34px)" }}>
              {ar ? "ابدأ تحسين صحة فريقك اليوم" : "Start improving your team's health today"}
            </h2>
            <p style={{ ...TYPE.body, color:LPV7_TOKENS.sub, maxWidth:460, margin:"0 auto 32px",
              fontSize:"clamp(14px,1.2vw,16px)" }}>
              {/* Was "50+ teams" — same contradiction as the FinalCTA above.
                  The Arabic side already avoided the number; both now do. */}
              {ar
                ? "انضم إلى الشركات التي تستخدم Posmoz. تجربة مجانية 7 أيام، بدون بطاقة بنكية."
                : "Reduce workplace pain with AI posture coaching. 7-day free trial, no credit card."}
            </p>
            <div style={{ display:"flex", gap:12, justifyContent:"center", flexWrap:"wrap" }}>
              <button type="button" className="lp-btn lp-btn-primary"
                onClick={(e)=>{e.preventDefault();onCTA(e);navTo("/auth?mode=signup")}}
                style={btn("primary","lg")}>
                {ar ? "🚀 ابدأ تجربتك المجانية" : "🚀 Start Free Trial"}
              </button>
              <a href={CALENDLY_URL} target="_blank" rel="noopener noreferrer"
                className="lp-btn lp-btn-ghost" style={btn("ghost","lg")}>
                {ar ? "احجز عرضاً" : "Book Demo"}
              </a>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

// ── Schools Section ───────────────────────────────────────────────
function SchoolsSection({ lang, onCTA }) {
  const ar = lang === "ar";
  return (
    <section id="schools" className="lp-section" style={{ padding:"80px 0", background:"rgba(99,102,241,.04)" }}>
      <div style={{ maxWidth:1100, margin:"0 auto", padding:"0 24px" }}>
        <div style={{ textAlign:"center", marginBottom:48 }}>
          <div style={{ display:"inline-flex", alignItems:"center", gap:8,
            background:"rgba(99,102,241,.12)", borderRadius:99, padding:"6px 16px",
            fontSize:12, fontWeight:700, color:"#a5b4fc", marginBottom:16 }}>
            🎓 {ar ? "Posmoz للتعليم" : "Posmoz for Education"}
          </div>
          <h2 style={{ fontSize:"clamp(24px,4vw,38px)", fontWeight:900, color:"#f0f6ff",
            margin:"0 0 14px", lineHeight:1.2 }}>
            {ar ? "بنِ جيل يعرف يجلس صح" : "Build a generation that sits right"}
          </h2>
          <p style={{ fontSize:15, color:"#8896ac", maxWidth:560, margin:"0 auto", lineHeight:1.7 }}>
            {ar
              ? "سعر خاص للجامعات والمدارس — 49 جنيه للطالب شهرياً. جامعة بـ5,000 طالب = 245,000 جنيه شهرياً."
              : "Special pricing for universities & schools — 49 EGP/student/month. 5,000 students = 245,000 EGP monthly recurring."}
          </p>
        </div>

        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))", gap:20, marginBottom:48 }}>
          {[
            { icon:"star", en:"Full Pro features", ar:"كل مميزات الباقة الاحترافية" },
            { icon:"building", en:"Academic dashboard", ar:"لوحة إدارة أكاديمية" },
            { icon:"barChart", en:"Periodic wellness reports", ar:"تقارير صحية دورية" },
            { icon:"trophy", en:"Certificates for graduates", ar:"شهادات للخريجين" },
            { icon:"sparkle", en:"AI Coach for students", ar:"مدرب AI — Posmoz Coach للطلاب" },
            { icon:"chat", en:"WhatsApp support", ar:"دعم WhatsApp مخصص" },
          ].map(f => (
            <div key={f.en} style={{ background:"rgba(255,255,255,.03)",
              border:"1px solid rgba(255,255,255,.07)",
              borderRadius:12, padding:"18px 16px", display:"flex", alignItems:"center", gap:12 }}>
              <Icon name={f.icon} size={19} color="#a5b4fc" strokeWidth={1.7}/>
              <span style={{ fontSize:13, color:"#8896ac" }}>{ar ? f.ar : f.en}</span>
            </div>
          ))}
        </div>

        {/* Pricing cards */}
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))", gap:16, marginBottom:40 }}>
          {[
            { size: ar?"500 طالب":"500 students", price:"24,500", highlight:false },
            { size: ar?"1,000 طالب":"1,000 students", price:"49,000", highlight:false },
            { size: ar?"5,000 طالب":"5,000 students", price:"245,000", highlight:true },
            { size: ar?"أكثر من 10,000":"10,000+", price:ar?"تفاوض":"Custom", highlight:false },
          ].map(c=>(
            <div key={c.size} style={{
              background: c.highlight ? "linear-gradient(135deg,rgba(99,102,241,.2),rgba(99,102,241,.06))" : "rgba(255,255,255,.03)",
              border:`1px solid ${c.highlight?"rgba(99,102,241,.4)":"rgba(255,255,255,.07)"}`,
              borderRadius:14, padding:"20px 16px", textAlign:"center" }}>
              <div style={{ fontSize:13, color:"#8896ac", marginBottom:8 }}>{c.size}</div>
              <div style={{ fontSize:22, fontWeight:900, color:c.highlight?"#a5b4fc":"#f0f6ff" }}>
                {c.price !== "Custom" && c.price !== "تفاوض" ? `${c.price}` : c.price}
              </div>
              {c.price !== "Custom" && c.price !== "تفاوض" && (
                <div style={{ fontSize:10, color:"#8896ac", marginTop:4 }}>
                  {ar ? "جنيه / شهر" : "EGP / month"}
                </div>
              )}
            </div>
          ))}
        </div>

        <div style={{ textAlign:"center" }}>
          <button onClick={()=>onCTA?.("schools")} style={{
            padding:"14px 36px", fontSize:15, fontWeight:800,
            background:"linear-gradient(135deg,#6366f1,#4f46e5)",
            border:"none", borderRadius:12, color:"#fff", cursor:"pointer",
            boxShadow:"0 8px 30px rgba(99,102,241,.35)" }}>
            🎓 {ar ? "احجز عرض لمؤسستك التعليمية" : "Book a Demo for Your Institution"}
          </button>
          <div style={{ fontSize:11, color:"#8896ac", marginTop:12 }}>
            {ar ? "رد خلال 24 ساعة · لا بطاقة بنكية" : "Response within 24h · No credit card"}
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Footer ────────────────────────────────────────────────────────
function Footer({ lang }) {
  const ar = lang === "ar";

  const cols = ar ? [
    { title:"المنتج", links:[
      { label:"المميزات",       href:"/product" },
      { label:"كيف يعمل",      href:"/how-it-works" },
      { label:"الأسعار",       href:"/pricing" },
      { label:"الأسئلة الشائعة", href:"/faq" },
    ]},
    { title:"الحلول", links:[
      { label:"فرق HR",          href:"/solutions" },
      { label:"أين نحن الآن",    href:"#casestudies",  anchor:true },
      { label:"التسعير المؤسسي", href:"/pricing" },
      // the #schools section renders in both languages, but only the English
      // footer had a link to it
      { label:"للجامعات والمدارس", href:"#schools",   anchor:true },
      { label:"احجز عرضاً",     href:CALENDLY_URL },
    ]},
    { title:"الموارد", links:[
      { label:"حالة التجربة الميدانية", href:"#casestudies",  anchor:true },
      { label:"تواصل معنا",     modal:"contact" },
      { label:"الدعم الفني",    href:`mailto:${SUPPORT_EMAIL}?subject=Support` },
    ]},
    { title:"الشركة", links:[
      { label:"من نحن",           href:`mailto:${SUPPORT_EMAIL}?subject=About Posmoz` },
      { label:"سياسة الخصوصية",   modal:"privacy" },
      { label:"شروط الاستخدام",   modal:"tos" },
      { label:"سياسة الاسترداد",  modal:"refund" },
      { label:"شراكات",          href:`mailto:${SUPPORT_EMAIL}?subject=Partnership` },
    ]},
  ] : [
    { title:"Product", links:[
      { label:"Features",     href:"/product" },
      { label:"How it works", href:"/how-it-works" },
      { label:"Pricing",      href:"/pricing" },
      { label:"FAQ",          href:"/faq" },
    ]},
    { title:"Solutions", links:[
      { label:"HR Teams",         href:"/solutions" },
      { label:"Where We Are",     href:"#casestudies", anchor:true },
      { label:"Enterprise Plans", href:"/pricing" },
      { label:"For Schools",      href:"#schools",     anchor:true },
      { label:"Book a Demo",      href:CALENDLY_URL },
    ]},
    { title:"Resources", links:[
      { label:"Pilot Status",  href:"#casestudies",  anchor:true },
      { label:"Contact us",    modal:"contact" },
      { label:"Support",       href:`mailto:${SUPPORT_EMAIL}?subject=Support` },
    ]},
    { title:"Company", links:[
      { label:"About us",          href:`mailto:${SUPPORT_EMAIL}?subject=About Posmoz` },
      { label:"Privacy Policy",    modal:"privacy" },
      { label:"Terms of Service",  modal:"tos" },
      { label:"Refund Policy",     modal:"refund" },
      { label:"Partnerships",      href:`mailto:${SUPPORT_EMAIL}?subject=Partnership` },
    ]},
  ];

  // NOTE: social links removed — verified via web search that none of the
  // previously hardcoded LinkedIn/X/YouTube/Instagram handles correspond to
  // a real Posmoz account (they 404 or belong to unrelated accounts/people).
  // Dead or wrong social links actively hurt credibility more than having
  // none. Add real handles back here once they exist.

  const scrollTo = id => {
    const el = document.getElementById(id.replace("#",""));
    if(el) el.scrollIntoView({ behavior:"smooth", block:"start" });
  };

  const [legalOpen, setLegalOpen] = useState(null);   // "tos" | "privacy" | "refund" | "dpa" | null
  const [contactOpen, setContactOpen] = useState(false);
  const openLink = (link) => {
    if (link.modal === "contact") setContactOpen(true);
    else if (link.modal) setLegalOpen(link.modal);
    else if (link.anchor) scrollTo(link.href);
  };

  return (
    <>
    <footer style={{ background:"#030812", borderTop:"1px solid rgba(255,255,255,.07)" }}>
      {/* Main grid */}
      <div className="lp-wrap" style={{ padding:"56px 32px 40px" }}>
        <div className="lp-footer-grid">
          {/* Brand column */}
          <div>
            {/* Logo */}
            <div style={{ display:"flex", alignItems:"center", gap:9, marginBottom:16 }}>
              <div style={{
                width:34, height:34, borderRadius:9, flexShrink:0,
                background:"linear-gradient(135deg,#1a56db,#0891b2)",
                display:"flex", alignItems:"center", justifyContent:"center",
                fontSize:17, color:"#fff", fontWeight:900,
                boxShadow:"0 4px 14px rgba(26,86,219,.4)",
              }}><img src="/posmoz-mark-128.png" alt="Posmoz" style={{width:"100%",height:"100%",objectFit:"contain",padding:"12%",boxSizing:"border-box",background:"#0b1430",borderRadius:"inherit",display:"block"}}/></div>
              <div style={{ lineHeight:1.2 }}>
                <div style={{ fontWeight:800, fontSize:15, color:"#f1f5f9", letterSpacing:"-.025em", fontFamily:FONT_DISPLAY }}>Posmoz</div>
                <div style={{ fontSize:10.5, color:"#8896ac", letterSpacing:".05em", textTransform:"uppercase" }}>{ar ? "تدريب الوضعية بالذكاء الاصطناعي" : "AI Posture Coaching"}</div>
              </div>
            </div>

            {/* Tagline */}
            <p style={{ fontSize:13, color:"#8896ac", lineHeight:1.8, maxWidth:200, margin:"0 0 20px" }}>
              {/* Was an unqualified "Cut sick leave 47%" with no attribution —
                  sitting in the footer, far from the Stats section's own
                  "Ergonomics research average — not our result" disclaimer.
                  A reader who scrolls straight to the footer sees it as a flat
                  claim with nothing to the contrary. Rewritten to match the
                  site's actual, honest positioning. */}
              {ar
                ? "منصة ذكاء اصطناعي لمراقبة وضعية الجسم في بيئات العمل. مبني لفرق MENA."
                : "AI-powered workplace posture monitoring for healthier, more productive teams."}
            </p>

            {/* Social icons removed — see note above socials declaration */}

            {/* Trust badges */}
            <div style={{ display:"flex", flexWrap:"wrap", gap:5, marginTop:18 }}>
              {/* "ISO 27001" was rendered here as a bare badge, in the visual
                  language certifications use — which reads as "we are
                  certified". Posmoz is not: there is no audit, no certificate,
                  no statement of applicability. The hedged "ISO 27001 aligned"
                  elsewhere is not much better, since "aligned" is
                  self-declared and unverifiable. Removed rather than softened.
                  The two that remain are defensible: Firestore encrypts at
                  rest with AES-256, and GDPR describes principles the product
                  actually implements (deletion, export, minimisation). */}
              {["AES-256","GDPR","On-device AI"].map(b=>(
                <span key={b} style={{
                  fontSize:11, color:"#8896ac", padding:"3px 8px",
                  border:"1px solid rgba(255,255,255,.07)", borderRadius:99,
                  fontFamily:FONT_MONO, fontWeight:600,
                }}>{b}</span>
              ))}
            </div>
          </div>

          {/* Link columns */}
          {cols.map(col => (
            <div key={col.title}>
              <div style={{
                fontSize:10.5, fontWeight:700, letterSpacing:".08em",
                textTransform:"uppercase", color:"#8896ac", marginBottom:16,
              }}>{col.title}</div>
              <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                {col.links.map(({ label, href, anchor, modal }) => (
                  (anchor || modal)
                    ? <button key={label}
                        onClick={() => openLink({ href, anchor, modal })}
                        style={{
                          background:"none", border:"none", padding:0, cursor:"pointer",
                          textAlign: ar ? "right" : "left", color:"#8896ac",
                          fontSize:13.5, fontWeight:400, fontFamily:"inherit",
                          transition:"color .18s",
                        }}
                        onMouseEnter={e=>e.currentTarget.style.color="#94a3b8"}
                        onMouseLeave={e=>e.currentTarget.style.color="#8896ac"}>
                        {label}
                      </button>
                    : <a key={label} href={href}
                        target={href.startsWith("http") ? "_blank" : undefined}
                        rel={href.startsWith("http") ? "noopener noreferrer" : undefined}
                        style={{ color:"#8896ac", fontSize:13.5, textDecoration:"none", transition:"color .18s" }}
                        onMouseEnter={e=>e.currentTarget.style.color="#94a3b8"}
                        onMouseLeave={e=>e.currentTarget.style.color="#8896ac"}>
                        {label}
                      </a>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom bar */}
      <div style={{ borderTop:"1px solid rgba(255,255,255,.05)" }}>
        <div className="lp-wrap" style={{ padding:"18px 32px", display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:12 }}>
          <span style={{ fontSize:12, color:"#8896ac" }}>
            © {new Date().getFullYear()} Posmoz.{" "}
            {ar ? "جميع الحقوق محفوظة." : "All rights reserved."}
          </span>
          <div style={{ display:"flex", gap:20, alignItems:"center" }}>
            <a href={`mailto:${SUPPORT_EMAIL}`}
              style={{ fontSize:12, color:"#8896ac", textDecoration:"none", transition:"color .18s" }}
              onMouseEnter={e=>e.currentTarget.style.color="#8896ac"}
              onMouseLeave={e=>e.currentTarget.style.color="#8896ac"}>
              {SUPPORT_EMAIL}
            </a>
            <span style={{ fontSize:11.5, color:"#8896ac" }}>
              {ar ? "صُنع بـ ❤ في مصر" : "Made with ❤ in Egypt"}
            </span>
          </div>
        </div>
      </div>
    </footer>
    {contactOpen && <ContactModal isAr={ar} supportEmail={SUPPORT_EMAIL} onClose={() => setContactOpen(false)} />}
    {legalOpen && <LegalModal doc={legalOpen} onClose={() => setLegalOpen(null)} />}
    </>
  );
}

// ── Root ──────────────────────────────────────────────────────────
export default function LandingPage({ onNavigate, lang: langProp, setLang: setLangProp }) {
  // App.jsx owns `lang` and persists it to localStorage, and it passes both
  // lang and setLang here — but this component used to ignore them and keep a
  // private state seeded only from navigator.language. Two visible bugs came
  // from that: a returning Arabic user landed on an English page unless their
  // browser locale was ar, and toggling the language here then clicking any
  // CTA dropped you on a sign-up screen still rendered in the other language
  // (App's own lang never changed). Now the prop is the source of truth when
  // present, with the old local state kept only as a standalone fallback for
  // rendering this page outside App (e.g. a static/marketing mount).
  const [langLocal, setLangLocal] = useState(
    typeof navigator !== "undefined" && navigator.language.startsWith("ar") ? "ar" : "en"
  );
  const lang    = langProp    ?? langLocal;
  const setLang = setLangProp ?? setLangLocal;
  // Individual vs Company — drives Hero copy + Pricing plan set across the whole page.
  // Defaults to "company" since this is primarily a B2B workforce intelligence product,
  // but individuals get an equally first-class path via the toggle.
  // Opens on the individual pitch, not the company one. The page used to
  // default to "company", so the first thing a visitor saw was a B2B offer
  // and a primary CTA reading "Free 7-Day Trial — For My Team", while the
  // organisation signup flow is deliberately disabled and the pilot is
  // individual accounts. The toggle is still there for anyone who wants the
  // team pitch.
  const [mode, setMode] = useState("individual"); // "individual" | "company"

  // Real country detection (IP-based) decides which currency is primary
  // in Pricing — independent of UI language. Falls back to the language
  // heuristic if the lookup fails or hasn't resolved yet.
  const { isEgypt, setOverride } = useCurrency(lang === "ar");

  const handleCTA = useCallback(e => {
    // Track conversion click
    try { if (window.posthog) window.posthog.capture("landing_cta_click", { mode }); } catch {}
  }, [mode]);

  useEffect(() => {
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = lang;
  }, [lang]);

  // Deep-link support: /#casestudies (from ProductPage.jsx etc.) should
  // land the visitor on that section, not just the top of the page.
  // Runs once on mount, after the sections below have painted.
  useEffect(() => {
    const h = window.location.hash.replace(/^#\/?/, "");
    if (!h) return;
    const t = setTimeout(() => {
      document.getElementById(h)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 150);
    return () => clearTimeout(t);
  }, []);

  return (
    <div dir={lang==="ar"?"rtl":"ltr"} style={{ background:LPV7_TOKENS.bg, minHeight:"100dvh", color:LPV7_TOKENS.text, fontFamily:FONT_DISPLAY }}>
      <GlobalStyle/>
      <Nav lang={lang} setLang={setLang} onCTA={handleCTA} mode={mode} setMode={setMode}/>
      <Hero lang={lang} onCTA={handleCTA} mode={mode} setMode={setMode}/>
      <SocialProof lang={lang}/>
      <Stats lang={lang}/>
      <Features lang={lang}/>
      <HowItWorks lang={lang}/>
      <SessionJourney lang={lang}/>
      <CaseStudies lang={lang}/>
      <Pricing lang={lang} onCTA={handleCTA} mode={mode} onModeChange={setMode} isEgypt={isEgypt} setCurrencyOverride={setOverride}/>
      {/* <Testimonials/> and <FAQ/> removed — see the notes at their former definitions. */}
      {/* BUG FIX: was routing "Book a Demo for Your Institution" straight
          to self-serve signup, same as every other CTA on the page —
          every OTHER "Book a Demo" button on this page correctly opens
          CALENDLY_URL. An institution clicking this got dumped into
          signup instead of an actual demo request. */}
      <SchoolsSection lang={lang} onCTA={()=>window.open(CALENDLY_URL,"_blank","noopener,noreferrer")}/>
      <FinalCTA lang={lang} onCTA={handleCTA}/>
      <Footer lang={lang}/>
    </div>
  );
}