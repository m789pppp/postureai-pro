// Posmoz mark (22 Dec 2026): a P drawn as one solid stroke, round like the
// natural curve of the back, and a blue dot for the head whose position is what
// Posmoz measures. Same construction as the Posmoz Fight Lab mark (owner's ask:
// "اعمل زي اللوجو"), in Posmoz blue. One shape, no gradients, readable at 16 px.
// The PNG icons in /public are drawn from the same geometry (64-unit box).
const P_PATH = "M6 12.7H27.44A14.47 14.47 0 0 1 27.44 41.65H18.87V51.3H6Z M18.87 22.35H27.44A4.82 4.82 0 0 1 27.44 32H18.87Z";

/** The mark alone. tile: on its navy square (app icon look); light: for light backgrounds. */
export function BrandMark({ size = 32, tile = false, light = false, title = "Posmoz", style }) {
  const fg = tile ? "#F5F7FB" : light ? "#0B1430" : "#F5F7FB";
  const dot = light && !tile ? "#1A56DB" : "#3B82F6";
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={title}
      style={{ display: "block", flexShrink: 0, ...style }}>
      {tile && <rect width="64" height="64" rx="14" fill="#0B1430" />}
      <g transform={tile ? "translate(6.4 6.4) scale(.8)" : undefined}>
        <path d={P_PATH} fill={fg} fillRule="evenodd" />
        <circle cx="52.64" cy="27.18" r="5.36" fill={dot} />
      </g>
    </svg>
  );
}

/** Mark + POSMOZ, letter-spaced, with an optional line under it. */
export function BrandLogo({ size = 30, light = false, sub = null, wordSize, onDark = !light }) {
  const ws = wordSize || Math.round(size * 0.52);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.28), lineHeight: 1 }}>
      <BrandMark size={size} light={light} />
      <span style={{ display: "flex", flexDirection: "column", gap: Math.round(ws * 0.34) }}>
        <span dir="ltr" style={{ fontWeight: 800, fontSize: ws, letterSpacing: ".18em", color: onDark ? "#F5F7FB" : "#0B1430",
          fontFamily: "'Inter','DM Sans',system-ui,sans-serif", marginInlineEnd: "-.18em" }}>POSMOZ</span>
        {sub && <span style={{ fontWeight: 600, fontSize: Math.max(9, Math.round(ws * 0.5)), letterSpacing: ".14em",
          textTransform: "uppercase", color: onDark ? "#60A5FA" : "#1A56DB" }}>{sub}</span>}
      </span>
    </span>
  );
}
