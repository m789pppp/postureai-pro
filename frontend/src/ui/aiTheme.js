// Colours for the two AI pages (AI analysis, AI forecast) in light and dark.
// The pages read them as CSS variables, so one switch on the page root flips
// every text, card and line colour. Status colours (green/amber/red) and the
// chart lines are the same in both modes and are not listed here.
const DARK = {
  "--ai-page":   "#030b14",
  "--ai-card":   "rgba(15,28,52,.9)",
  "--ai-modal":  "rgba(8,14,28,.98)",
  "--ai-text":   "#e8f0fb",
  "--ai-text2":  "#c4d2e3",
  "--ai-sub":    "#94a3b8",
  "--ai-muted":  "#6b82a6",
  "--ai-link":   "#60a5fa",
  "--ai-link2":  "#93c5fd",
  "--ai-violet": "#a78bfa",
  "--ai-violet2":"#c4b5fd",
  "--ai-danger-text": "#fca5a5",
  "--ai-warn-text":   "#fbbf24",
  "--ai-ok-text":     "#34d399",
  "--ai-border": "rgba(148,163,184,.08)",
  "--ai-w02": "rgba(255,255,255,.02)",
  "--ai-w04": "rgba(255,255,255,.04)",
  "--ai-w05": "rgba(255,255,255,.05)",
  "--ai-w06": "rgba(255,255,255,.06)",
  "--ai-w07": "rgba(255,255,255,.07)",
  "--ai-w08": "rgba(255,255,255,.08)",
  "--ai-w09": "rgba(255,255,255,.09)",
  "--ai-w10": "rgba(255,255,255,.1)",
  "--ai-w12": "rgba(255,255,255,.12)",
};
const LIGHT = {
  "--ai-page":   "#f6f8fb",
  "--ai-card":   "#ffffff",
  "--ai-modal":  "#ffffff",
  "--ai-text":   "#0f172a",
  "--ai-text2":  "#334155",
  "--ai-sub":    "#475569",
  "--ai-muted":  "#64748b",
  "--ai-link":   "#1d4ed8",
  "--ai-link2":  "#1e40af",
  "--ai-violet": "#6d28d9",
  "--ai-violet2":"#5b21b6",
  "--ai-danger-text": "#b91c1c",
  "--ai-warn-text":   "#b45309",
  "--ai-ok-text":     "#047857",
  "--ai-border": "rgba(15,23,42,.1)",
  "--ai-w02": "rgba(15,23,42,.025)",
  "--ai-w04": "rgba(15,23,42,.04)",
  "--ai-w05": "rgba(15,23,42,.06)",
  "--ai-w06": "rgba(15,23,42,.07)",
  "--ai-w07": "rgba(15,23,42,.09)",
  "--ai-w08": "rgba(15,23,42,.1)",
  "--ai-w09": "rgba(15,23,42,.12)",
  "--ai-w10": "rgba(15,23,42,.12)",
  "--ai-w12": "rgba(15,23,42,.15)",
};

/** Style object to spread on the page root: `style={{ ...aiThemeVars(dark), ... }}`. */
export function aiThemeVars(dark = true) {
  return dark ? DARK : LIGHT;
}

export const AI_THEME_KEYS = Object.keys(DARK);
export const AI_THEME_LIGHT = LIGHT;
export const AI_THEME_DARK = DARK;
