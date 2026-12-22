// Colours for the two AI pages (AI analysis, AI forecast) in light and dark.
// Page, card, border, text and accent match the rest of the app (App.jsx
// DARK/LIGHT): the pages used their own navy cards and a violet accent, so they
// looked like another product. The --ai-violet names stay; they hold the app blue.
// The pages read them as CSS variables, so one switch on the page root flips
// every text, card and line colour. Status colours (green/amber/red) and the
// chart lines are the same in both modes and are not listed here.
const DARK = {
  "--ai-page":   "#030b14",
  "--ai-card":   "#05101f",
  "--ai-modal":  "#05101f",
  "--ai-text":   "#f0f4f8",
  "--ai-text2":  "#c4d2e3",
  "--ai-sub":    "#94a3b8",
  "--ai-muted":  "#7b8aa3",
  "--ai-link":   "#60a5fa",
  "--ai-link2":  "#93c5fd",
  "--ai-violet": "#60a5fa",
  "--ai-violet2":"#93c5fd",
  "--ai-danger-text": "#fca5a5",
  "--ai-warn-text":   "#fbbf24",
  "--ai-ok-text":     "#34d399",
  "--ai-border": "rgba(148,163,184,.1)",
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
  "--ai-page":   "#f1f5f9",
  "--ai-card":   "#ffffff",
  "--ai-modal":  "#ffffff",
  "--ai-text":   "#0f172a",
  "--ai-text2":  "#334155",
  "--ai-sub":    "#475569",
  "--ai-muted":  "#5b6b80",
  "--ai-link":   "#1d4ed8",
  "--ai-link2":  "#1e40af",
  "--ai-violet": "#1a56db",
  "--ai-violet2":"#1e40af",
  "--ai-danger-text": "#b91c1c",
  "--ai-warn-text":   "#b45309",
  "--ai-ok-text":     "#047857",
  "--ai-border": "rgba(100,116,139,.15)",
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
