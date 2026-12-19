/**
 * BackButton — the one back control used across Posmoz.
 *
 * A chevron that points against the reading direction (left in English,
 * right in Arabic) and the word "Back". `floating` pins it to the top start
 * corner above whatever full-screen panel is open, so every panel has the same
 * way out in the same place, also on a phone (safe-area aware).
 */
export function BackButton({ onClick, isAr = false, label, floating = false, dark = false, style }) {
  const text = label || (isAr ? "رجوع" : "Back");
  const ink = dark ? "#f8fafc" : "#0f172a";
  const base = {
    display: "inline-flex", alignItems: "center", gap: 6, height: 36, padding: "0 14px 0 10px",
    borderRadius: 999, border: `1px solid ${dark ? "rgba(255,255,255,.18)" : "rgba(15,23,42,.12)"}`,
    background: dark ? "rgba(15,23,42,.72)" : "rgba(255,255,255,.92)", color: ink,
    fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", lineHeight: 1,
    boxShadow: "0 4px 14px rgba(15,23,42,.12)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)",
    direction: isAr ? "rtl" : "ltr",
  };
  const pin = floating ? {
    position: "fixed", zIndex: 10050,
    top: "max(12px, env(safe-area-inset-top))",
    [isAr ? "right" : "left"]: "max(12px, env(safe-area-inset-left))",
  } : null;
  return (
    <button type="button" onClick={onClick} aria-label={text} data-testid="back-button"
      style={{ ...base, ...pin, ...style }}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"
        style={{ transform: isAr ? "scaleX(-1)" : "none" }}>
        <path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{text}</span>
    </button>
  );
}

export default BackButton;
