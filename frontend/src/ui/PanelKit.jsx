/**
 * PanelKit — the shared look for every full-screen tool opened from the
 * sidebar (Symptom log, Compare, AI Coach, AI Reports).
 *
 * It copies the Personal analytics page (AnalyticsDashboard.jsx), which is the
 * reference design: the app's light or dark theme (cs), one sticky header with
 * the Back button, the title and an optional row of controls, cards with a
 * 14 px radius, a 15 / 13.5 / 12.5 px type scale and colour only where it
 * carries meaning. Panels slide in by 12 px over 220 ms and do not move at all
 * when the system asks for reduced motion.
 *
 * Panels built on PanelShell bring their own Back button, so App.jsx leaves
 * them out of the floating one (OWN_BACK_PANELS).
 */
import { useEffect } from "react";
import { BackButton } from "./BackButton.jsx";
import { useBodyScrollLock } from "../lib/useBodyScrollLock.js";

export const PANEL_FALLBACK = {
  bg: "#030b14", card: "#05101f", card2: "#080f1e", border: "rgba(148,163,184,.14)",
  text: "#f0f4f8", muted: "#8b9ab3", inp: "rgba(148,163,184,.08)", inpB: "rgba(148,163,184,.15)", blue: "#1a56db",
};
export const ACCENT = "#1a56db";
export const ACCENT_SOFT = "rgba(26,86,219,.12)";
export const FONT = "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif";

/** Theme object with every key a panel reads, whatever the caller passed. */
export const themeOf = (cs) => ({ ...PANEL_FALLBACK, ...(cs || {}) });

/** True when the page background is light (the light theme). */
export const isLight = (cs) => /^#(f|e)/i.test(String(themeOf(cs).bg));

const CSS = `
@keyframes pk-in{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes pk-fade{from{opacity:0}to{opacity:1}}
.pk-in{animation:pk-in .22s cubic-bezier(.2,.8,.2,1) backwards}
.pk-stagger>*{animation:pk-in .26s cubic-bezier(.2,.8,.2,1) backwards}
.pk-stagger>*:nth-child(2){animation-delay:.04s}.pk-stagger>*:nth-child(3){animation-delay:.08s}
.pk-stagger>*:nth-child(4){animation-delay:.12s}.pk-stagger>*:nth-child(n+5){animation-delay:.16s}
.pk-btn{transition:background .15s ease,border-color .15s ease,transform .12s ease}
.pk-btn:not(:disabled):active{transform:scale(.98)}
.pk-btn:focus-visible,.pk-seg:focus-visible{outline:2px solid ${ACCENT};outline-offset:2px}
@media (prefers-reduced-motion:reduce){.pk-in,.pk-stagger>*{animation:none!important}.pk-btn{transition:none}}
`;
let injected = false;
/** Adds the shared animations and focus styles once; safe to call on every render. */
export function usePanelKitCSS() { injectCSS(); }
function injectCSS() {
  if (injected || typeof document === "undefined") return;
  const el = document.createElement("style");
  el.setAttribute("data-panelkit", "");
  el.textContent = CSS;
  document.head.appendChild(el);
  injected = true;
}

/**
 * Full-screen panel: sticky header (Back, title, subtitle, controls) over a
 * centred column. `width` is the column's max width in px.
 */
export function PanelShell({ cs: csIn, isAr, title, subtitle, onBack, controls, children, width = 760, label }) {
  injectCSS();
  useBodyScrollLock();
  const cs = themeOf(csIn);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onBack?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);
  return (
    <div role="dialog" aria-modal="true" aria-label={label || title}
      style={{ position: "fixed", inset: 0, zIndex: 2000, overflowY: "auto", background: cs.bg, color: cs.text,
        fontFamily: FONT, direction: isAr ? "rtl" : "ltr", animation: "pk-fade .18s ease backwards" }}>
      <header style={{ position: "sticky", top: 0, zIndex: 5, background: cs.bg, borderBottom: `1px solid ${cs.border}`,
        paddingTop: "env(safe-area-inset-top)" }}>
        <div style={{ maxWidth: width, margin: "0 auto", padding: "12px 20px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <BackButton onClick={onBack} isAr={isAr} dark={!isLight(cs)} style={{ boxShadow: "none" }} />
          <div style={{ flex: 1, minWidth: 160 }}>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: cs.text, lineHeight: 1.3 }}>{title}</h1>
            {subtitle && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 2, lineHeight: 1.5 }}>{subtitle}</div>}
          </div>
          {controls}
        </div>
      </header>
      <main className="pk-in" style={{ maxWidth: width, margin: "0 auto", padding: "20px 20px calc(32px + env(safe-area-inset-bottom))",
        display: "flex", flexDirection: "column", gap: 16 }}>
        {children}
      </main>
    </div>
  );
}

export function Card({ cs: csIn, title, sub, action, children, style, pad = "18px 20px" }) {
  const cs = themeOf(csIn);
  return (
    <section style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 14, padding: pad, minWidth: 0, ...style }}>
      {(title || action) && (
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: children ? 14 : 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {title && <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: cs.text }}>{title}</h2>}
            {sub && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 3, lineHeight: 1.55 }}>{sub}</div>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Tile({ cs: csIn, label, value, valueColor, note }) {
  const cs = themeOf(csIn);
  return (
    <div style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, padding: "14px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 12.5, color: cs.muted, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, color: valueColor || cs.text, lineHeight: 1.15, marginTop: 6 }}><bdi>{value}</bdi></div>
      {note && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 4, lineHeight: 1.45 }}>{note}</div>}
    </div>
  );
}

/** Segmented control (tabs or a period picker). options: [{id, label}] */
export function Segmented({ cs: csIn, value, onChange, options, ariaLabel, full }) {
  const cs = themeOf(csIn);
  return (
    <div role="tablist" aria-label={ariaLabel}
      style={{ display: full ? "flex" : "inline-flex", background: cs.inp, border: `1px solid ${cs.border}`, borderRadius: 10, padding: 3, gap: 2, maxWidth: "100%", overflowX: "auto" }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button key={o.id} type="button" role="tab" aria-selected={on} className="pk-seg" onClick={() => onChange(o.id)}
            style={{ flex: full ? 1 : "0 0 auto", minHeight: 34, padding: "5px 14px", border: "none", borderRadius: 8, cursor: "pointer",
              fontFamily: "inherit", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap",
              background: on ? cs.card : "transparent", color: on ? cs.text : cs.muted,
              boxShadow: on ? "0 1px 3px rgba(0,0,0,.18)" : "none", transition: "background .15s ease,color .15s ease" }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Button({ cs: csIn, kind = "secondary", children, style, ...rest }) {
  const cs = themeOf(csIn);
  const primary = kind === "primary";
  return (
    <button type="button" className="pk-btn" {...rest}
      style={{ minHeight: 40, padding: "8px 16px", borderRadius: 10, fontFamily: "inherit", fontSize: 13.5, fontWeight: 700,
        cursor: rest.disabled ? "not-allowed" : "pointer", opacity: rest.disabled ? 0.55 : 1,
        background: primary ? ACCENT : cs.inp, color: primary ? "#fff" : cs.text,
        border: primary ? "1px solid transparent" : `1px solid ${cs.border}`, ...style }}>
      {children}
    </button>
  );
}

/** Quiet message box: empty states, notes, errors (tone="error"). */
export function Note({ cs: csIn, tone, children, action }) {
  const cs = themeOf(csIn);
  const err = tone === "error";
  return (
    <div style={{ background: err ? "rgba(239,68,68,.08)" : cs.card, border: `1px solid ${err ? "rgba(239,68,68,.28)" : cs.border}`,
      borderRadius: 12, padding: "14px 16px", fontSize: 13.5, lineHeight: 1.65, color: err ? (isLight(cs) ? "#b91c1c" : "#fca5a5") : cs.muted }}>
      {children}
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

/** Grey blocks shown while a panel loads. */
export function Skeleton({ cs: csIn, heights = [96, 180, 140] }) {
  const cs = themeOf(csIn);
  return heights.map((h, i) => (
    <div key={i} aria-hidden="true" style={{ height: h, borderRadius: 14, background: cs.card, border: `1px solid ${cs.border}`,
      animation: `pk-fade .6s ease ${i * 0.08}s backwards` }} />
  ));
}

export default PanelShell;

/**
 * Scroll to the top of the panel that holds `node` (and the window). Used when
 * a tab changes inside a panel: the new tab used to open at the old tab's
 * scroll position, part-way down (23 Dec).
 */
export function scrollPanelTop(node) {
  try {
    let el = node?.parentElement;
    while (el && el !== document.body) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) { el.scrollTop = 0; break; }
      el = el.parentElement;
    }
    window.scrollTo(0, 0);
  } catch { /* nothing to scroll */ }
}
