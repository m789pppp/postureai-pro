/**
 * pdfKit.js — the one layout every Posmoz PDF is built from.
 *
 * Seven report types used to carry seven designs: a dark cover here, a gold
 * one there, body text at 4.5 to 6.5 pt, emoji that printed as "Ø=ÞÈ", and
 * Arabic laid out left to right. Every report now goes through this file, so
 * they share one header, one footer, one type scale, one set of score colours
 * and one way of handling Arabic.
 *
 * Type scale (pt): title 20, section 13, body 10, table 9.5, labels 8.5,
 * nothing below 8. Score colours follow the app's bands (lib/sessionStats.js:
 * 85 / 70 / 55 / 40) in darker print tones that keep at least 4.5:1 contrast
 * on white (WCAG 2.2, 1.4.3).
 *
 * Arabic: the report is mirrored (start = right). Text is wrapped while it is
 * still in logical order and shaped line by line (arabicShaper.js), so long
 * Arabic paragraphs wrap in the right order. Charts keep time running left to
 * right, the usual convention in Arabic charts too.
 */
import { SCORE_BANDS } from "./sessionStats.js";
import { installArabicText } from "./arabicShaper.js";

export const C = {
  ink: [15, 23, 42], body: [51, 65, 85], muted: [100, 116, 139], faint: [148, 163, 184],
  rule: [226, 232, 240], panel: [248, 250, 252], white: [255, 255, 255],
  brand: [37, 99, 235], brandSoft: [239, 246, 255],
  good: [21, 128, 61], fair: [180, 83, 9], low: [185, 28, 28],
  goodSoft: [240, 253, 244], fairSoft: [255, 251, 235], lowSoft: [254, 242, 242],
  goodBar: [34, 197, 94], fairBar: [245, 158, 11], lowBar: [239, 68, 68],
};

const ok = v => typeof v === "number" && Number.isFinite(v);
export const scoreInk  = s => !ok(s) ? C.faint : s >= 70 ? C.good : s >= 55 ? C.fair : C.low;
export const scoreBar  = s => !ok(s) ? C.rule  : s >= 70 ? C.goodBar : s >= 55 ? C.fairBar : C.lowBar;
export const scoreSoft = s => !ok(s) ? C.panel : s >= 70 ? C.goodSoft : s >= 55 ? C.fairSoft : C.lowSoft;
export function scoreWord(s, isAr) {
  if (!ok(s)) return isAr ? "غير مقاس" : "Not measured";
  const b = SCORE_BANDS.find(x => s >= x.min) || SCORE_BANDS[SCORE_BANDS.length - 1];
  return isAr ? b.ar : b.en;
}

export { SETUP_LABELS, setupLabel } from "./postureText.js";

// ── Text the fonts can draw ─────────────────────────────────────────
// Helvetica covers Latin-1 only and Cairo adds Arabic. Markdown, curly
// quotes, dashes and emoji arrive from AI text and from labels; this turns
// them into characters that print instead of letter-spaced garbage.
export function pdfSafeText(s, keepArabic = false) {
  let t = String(s ?? "");
  t = t.replace(/\r/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1")
    .replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|$)/g, "$1$2")
    .replace(/`+/g, "")
    .replace(/^\s*[-*•●▪◦]\s+/gm, "- ")
    .replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"').replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u2013\u2014\u2212]/g, "-").replace(/\u2026/g, "...")
    .replace(/[\u2022\u25CF\u25AA\u25E6]/g, "-")
    .replace(/\u2192/g, "->").replace(/\u2190/g, "<-").replace(/\u2264/g, "<=").replace(/\u2265/g, ">=")
    .replace(/\u00D7/g, "x")
    .replace(/\u00A0/g, " ").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "").replace(/\uFE0F/g, "");
  t = t.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "");
  t = keepArabic
    // eslint-disable-next-line no-control-regex
    ? t.replace(/[^\u0000-\u00FF\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g, "")
    // eslint-disable-next-line no-control-regex
    : t.replace(/[^\u0000-\u00FF]/g, "");
  return t.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// ── Dates and durations ─────────────────────────────────────────────
export function toDate(ts) {
  if (!ts) return null;
  try { const d = ts?.toDate ? ts.toDate() : new Date(ts); return Number.isNaN(d.getTime()) ? null : d; }
  catch { return null; }
}
// Western digits in Arabic too, the same as the app, so a date and a score
// in one line do not use two digit systems.
const LOC = isAr => (isAr ? "ar-EG-u-nu-latn" : "en-GB");
export function fmtDate(ts, isAr) {
  const d = toDate(ts); if (!d) return "-";
  return d.toLocaleDateString(LOC(isAr), { day: "numeric", month: "short", year: "numeric" });
}
export function fmtDateLong(ts, isAr) {
  const d = toDate(ts); if (!d) return "-";
  return d.toLocaleDateString(LOC(isAr), { day: "numeric", month: "long", year: "numeric" });
}
export function fmtTime(ts, isAr) {
  const d = toDate(ts); if (!d) return "-";
  return d.toLocaleTimeString(LOC(isAr), { hour: "2-digit", minute: "2-digit" });
}
export function fmtDur(sec, isAr) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60), r = s % 60;
  if (isAr) return m ? (r ? `${m} د ${r} ث` : `${m} د`) : `${r} ث`;
  return m ? (r ? `${m} min ${r} s` : `${m} min`) : `${r} s`;
}
// File names in plain words with spaces, e.g. "Posmoz Session Report 17 Dec 2026.pdf".
export function fileName(...parts) {
  const d = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const clean = parts.filter(Boolean).map(p => String(p).replace(/[\\/:*?"<>|_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim());
  return `${["Posmoz", ...clean, d].join(" ")}.pdf`;
}

// ── Fonts and logo (loaded once) ────────────────────────────────────
let _cairo = null, _logo = null, _inter = null;
async function loadAssets(isAr) {
  if (isAr && !_cairo) {
    try { _cairo = (await import("../assets/cairoFont.js")).CAIRO_B64; } catch { _cairo = null; }
  }
  if (!isAr && !_inter) {
    try { _inter = await import("../assets/interFont.js"); } catch { _inter = null; }
  }
  if (!_logo) {
    try { _logo = (await import("../assets/posmozLogo.js")).LOGO_SM_B64; } catch { _logo = null; }
  }
}

const PT = 0.3528; // mm per point

/** Priority from a 0-100 score, on the app's bands: below 55 high, 55-69 medium, 70+ low. */
export function priorityOf(s) {
  if (!ok(s)) return null;
  return s < 55 ? "high" : s < 70 ? "medium" : "low";
}
const PRI = {
  high:   { en: "High",   ar: "عالية",   ink: [185, 28, 28], soft: [254, 226, 226] },
  medium: { en: "Medium", ar: "متوسطة",  ink: [180, 83, 9],  soft: [254, 243, 199] },
  low:    { en: "Low",    ar: "منخفضة",  ink: [21, 128, 61], soft: [220, 252, 231] },
  na:     { en: "N/A",    ar: "غير مقاس", ink: [100, 116, 139], soft: [241, 245, 249] },
};

/**
 * One report. All positions are millimetres on A4 portrait.
 * @param {{lang:"en"|"ar", title:string, short?:string}} opts
 *   title: the report name, e.g. "Session report". The last word is printed
 *   in the brand colour on page 1, as in the Session 162 template.
 */
export async function createReport({ lang = "en", title, short }) {
  const { jsPDF } = await import("jspdf");
  const isAr = lang === "ar";
  await loadAssets(isAr);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  let hasCairo = false, hasInter = false;
  if (isAr && _cairo) {
    try {
      doc.addFileToVFS("Cairo-Regular.ttf", _cairo);
      doc.addFont("Cairo-Regular.ttf", "cairo", "normal");
      installArabicText(doc);
      hasCairo = true;
    } catch { hasCairo = false; }
  }
  if (!isAr && _inter) {
    try {
      doc.addFileToVFS("Inter-400.ttf", _inter.INTER_400); doc.addFont("Inter-400.ttf", "inter", "normal");
      doc.addFileToVFS("Inter-600.ttf", _inter.INTER_600); doc.addFont("Inter-600.ttf", "inter", "bold");
      doc.addFileToVFS("Inter-800.ttf", _inter.INTER_800); doc.addFont("Inter-800.ttf", "inter-heavy", "normal");
      hasInter = true;
    } catch { hasInter = false; }
  }
  const ar = isAr && hasCairo; // Arabic layout only when the font is really there

  const W = 210, H = 297, ml = 15, cw = W - 2 * ml;
  const TOP1 = 27, TOP = 26, BOTTOM = H - 18;
  const R = {
    doc, isAr: ar, W, H, ml, cw, y: TOP1, title, short: short || title,
    sa: ar ? "right" : "left", ea: ar ? "left" : "right", _sec: 0, meta: {},
  };

  // ── primitives ──
  R.clean = s => pdfSafeText(s, ar);
  /** weight: false | true (semi-bold) | "heavy" */
  R.font = (size = 10, bold = false) => {
    if (ar) doc.setFont("cairo", "normal");
    else if (hasInter) bold === "heavy" ? doc.setFont("inter-heavy", "normal") : doc.setFont("inter", bold ? "bold" : "normal");
    else doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    R._bold = !!bold;
  };
  R.color = c => doc.setTextColor(...c);
  R.fill = c => doc.setFillColor(...c);
  R.stroke = c => doc.setDrawColor(...c);
  // x of a point `off` mm from the start edge (left in English, right in Arabic)
  R.sx = off => (ar ? W - ml - off : ml + off);
  // left x of a box that starts `off` mm from the start edge and is `w` wide
  R.bx = (off, w) => (ar ? W - ml - off - w : ml + off);
  R.lh = size => size * PT * 1.45;

  /** Draw one line. align: "start" | "end" | "center"; x is the anchor in page mm. */
  R.put = (str, x, y, { size = 10, bold = false, color = C.body, align = "start", maxW, caps = false, track = 0 } = {}) => {
    R.font(size, bold); R.color(color);
    let s = R.clean(str);
    // Small capitals with tracking for labels, Latin only: spacing breaks Arabic joins.
    if (caps && !ar) s = s.toUpperCase();
    const cs = !ar && track ? track : 0;
    if (cs) doc.setCharSpace(cs);
    if (maxW && s) s = R.fit(s, maxW);
    if (!s) { if (cs) doc.setCharSpace(0); return; }
    const a = align === "start" ? R.sa : align === "end" ? R.ea : align; // "center" | "left" | "right" stay as given
    // Cairo has one weight; Arabic bold is drawn as fill plus a hairline stroke.
    if (ar && bold) {
      doc.setLineWidth(bold === "heavy" ? 0.22 : 0.12); R.stroke(color);
      doc.text(s, x, y, { align: a, renderingMode: "fillThenStroke" });
      doc.setLineWidth(0.2);
    } else {
      doc.text(s, x, y, { align: a });
    }
    if (cs) doc.setCharSpace(0);
  };
  R.width = (str, size = 10, bold = false) => { R.font(size, bold); return doc.getTextWidth(R.clean(str)); };
  R.fit = (s, maxW) => {
    if (doc.getTextWidth(s) <= maxW) return s;
    let t = s;
    while (t.length > 1 && doc.getTextWidth(t + "...") > maxW) t = t.slice(0, -1);
    // Cut at a word boundary when one is close, so no word is left half printed ("O...").
    const sp = t.lastIndexOf(" ");
    if (sp > t.length * 0.6) t = t.slice(0, sp);
    return t.trimEnd().replace(/[\s·,،:;-]+$/, "") + "...";
  };
  R.wrap = (str, maxW, size = 10, bold = false) => {
    R.font(size, bold);
    const s = R.clean(str);
    if (!s) return [];
    return s.split("\n").flatMap(p => (p.trim() ? doc.splitTextToSize(p, maxW) : [""]));
  };
  R.box = (x, y, w, h, fill, line = C.rule, r = 2.5) => {
    if (fill) R.fill(fill);
    if (line) { R.stroke(line); doc.setLineWidth(0.25); }
    doc.roundedRect(x, y, w, h, r, r, fill && line ? "FD" : fill ? "F" : "S");
  };
  R.hline = (y, color = C.rule, w = 0.25, x0 = ml, x1 = W - ml) => { R.stroke(color); doc.setLineWidth(w); doc.line(x0, y, x1, y); };
  /** A small rounded label. Returns its width. anchor is the start edge in reading direction. */
  R.pill = (text, x, y, { ink = C.brand, soft = C.brandSoft, size = 7, align = "start" } = {}) => {
    const t = R.clean(text); if (!t) return 0;
    const w = R.width(t, size, true) + 5, h = 4.4;
    const left = align === "end" ? (ar ? x : x - w) : (ar ? x - w : x);
    R.fill(soft); doc.roundedRect(left, y - 3.2, w, h, 2.2, 2.2, "F");
    R.put(t, left + w / 2, y, { size, bold: true, color: ink, align: "center" });
    return w;
  };
  /** Priority pill for a score. */
  R.priority = (score, x, y, opts = {}) => {
    const p = PRI[priorityOf(score) || "na"];
    return R.pill(ar ? p.ar : p.en, x, y, { ink: p.ink, soft: p.soft, ...opts });
  };
  R.priorityName = score => { const p = PRI[priorityOf(score) || "na"]; return ar ? p.ar : p.en; };
  /** Track with a coloured fill and an optional marker dot. frac 0..1. */
  R.track = (x, y, w, frac, { color, h = 2.2, marker = true, zones } = {}) => {
    if (zones) {
      let acc = 0;
      zones.forEach(z => {
        const zw = w * Math.max(0, Math.min(1, z.to) - acc);
        R.fill(z.color); doc.rect(ar ? x + w - (acc * w) - zw : x + acc * w, y, zw, h, "F");
        acc = Math.min(1, z.to);
      });
    } else {
      R.fill([235, 239, 245]); doc.roundedRect(x, y, w, h, h / 2, h / 2, "F");
      if (ok(frac) && frac > 0) {
        R.fill(color || C.brand);
        const fw = Math.max(w * Math.min(1, frac), h);
        doc.roundedRect(ar ? x + w - fw : x, y, fw, h, h / 2, h / 2, "F");
      }
    }
    if (marker && ok(frac)) {
      const cx = ar ? x + w - w * Math.max(0, Math.min(1, frac)) : x + w * Math.max(0, Math.min(1, frac));
      R.fill(C.white); doc.circle(cx, y + h / 2, 1.9, "F");
      R.fill(color || C.ink); doc.circle(cx, y + h / 2, 1.35, "F");
    }
  };

  // ── flow ──
  R.page = () => { doc.addPage(); R.y = TOP; };
  R.need = h => { if (R.y + h > BOTTOM) R.page(); };
  R.space = mm => { R.y += mm; };
  R.left = () => BOTTOM - R.y;

  /**
   * Page-1 title block, as in the template: title with the last word in the
   * brand colour, a subtitle, an optional plan pill and report number, then a
   * strip of facts between two rules.
   * meta: [[label, value], ...]; pill: e.g. "Elite"; id: e.g. "PMZ-162".
   */
  R.heading = (sub, { meta = [], pill, id, footer } = {}) => {
    if (footer) R.meta = { ...R.meta, ...footer };
    const words = R.clean(title).split(" ");
    const last = words.length > 1 ? words.pop() : null;
    const first = words.join(" ");
    const size = 23, y0 = R.y + 8;
    R.put(first, R.sx(0), y0, { size, bold: "heavy", color: C.ink });
    if (last) {
      const w1 = R.width(first, size, "heavy") + R.width("a a", size, "heavy") - R.width("aa", size, "heavy");
      R.put(last, R.sx(w1), y0, { size, bold: "heavy", color: C.brand });
    }
    if (pill) {
      R.pill(pill, R.sx(cw), R.y + 4, { ink: C.white, soft: C.brand, size: 6.5, align: "end" });
    }
    if (id) R.put(id, R.sx(cw), R.y + 10, { size: 7.5, color: C.muted, align: "end" });
    R.y += 12;
    if (sub) {
      R.wrap(sub, cw - 40, 9).forEach(l => { R.put(l, R.sx(0), R.y + 2.5, { size: 9, color: C.muted }); R.y += R.lh(9); });
    }
    R.y += 4;
    const list = meta.filter(m => m && m[1] != null && m[1] !== "");
    if (list.length) {
      R.hline(R.y, C.rule, 0.3);
      const weights = list.map(m => Math.max(1, Math.min(2.2, R.width(String(m[1]), 9.5, true) / 22)));
      const tot = weights.reduce((a, b) => a + b, 0);
      let off = 0;
      list.forEach(([k, v], i) => {
        const w = (weights[i] / tot) * cw;
        R.put(k, R.sx(off), R.y + 5, { size: 6.3, bold: true, color: C.muted, caps: true, track: 0.35, maxW: w - 3 });
        R.put(v, R.sx(off), R.y + 10.3, { size: 9.5, bold: true, color: C.ink, maxW: w - 3 });
        off += w;
      });
      R.y += 13.5;
      R.hline(R.y, C.rule, 0.3);
      R.y += 5;
    }
  };

  /** Numbered section heading: "01  Summary ............ caption". */
  R.h2 = (text, sub, { keep = 34 } = {}) => {
    const subLines = sub ? R.wrap(sub, cw * 0.42, 7.5) : [];
    const inline = subLines.length === 1;
    R.need(12 + (inline || !sub ? 0 : subLines.length * 4) + keep);
    R.y += 3;
    R._sec += 1;
    const num = String(R._sec).padStart(2, "0");
    R.put(num, R.sx(0), R.y + 5, { size: 8.5, bold: true, color: C.brand });
    R.put(text, R.sx(10), R.y + 5, { size: 13, bold: true, color: C.ink, maxW: inline ? cw * 0.55 : cw - 10 });
    if (inline) R.put(subLines[0], R.sx(cw), R.y + 5, { size: 7.5, color: C.muted, align: "end" });
    R.y += 8;
    if (sub && !inline) {
      R.wrap(sub, cw - 10, 8.5).forEach(l => { R.put(l, R.sx(10), R.y + 2.5, { size: 8.5, color: C.muted }); R.y += R.lh(8.5); });
    }
    R.y += 4;
  };

  /** Small capital label over a block, e.g. "KEY FINDINGS". */
  R.label = (text, { color = C.muted, gap = 5 } = {}) => {
    R.put(text, R.sx(0), R.y + 3, { size: 6.5, bold: true, color, caps: true, track: 0.45 });
    R.y += gap;
  };

  R.para = (text, { size = 9.5, color = C.body, indent = 0, gap = 2.5, bold = false } = {}) => {
    const lines = R.wrap(text, cw - indent, size, bold);
    const lh = R.lh(size);
    for (const l of lines) { R.need(lh); R.put(l, R.sx(indent), R.y + lh * 0.72, { size, color, bold }); R.y += lh; }
    R.y += gap;
  };

  /** Numbered list with filled number badges, or a dotted list. */
  R.list = (items, { numbered = false, size = 9.5, color = C.body } = {}) => {
    const lh = R.lh(size);
    items.filter(Boolean).forEach((it, i) => {
      const lines = R.wrap(it, cw - 9, size);
      R.need(lh * Math.min(lines.length, 2) + 1);
      if (numbered) {
        R.fill(C.brand); doc.circle(R.sx(2.2), R.y + lh * 0.5, 2.2, "F");
        R.put(String(i + 1), R.sx(2.2), R.y + lh * 0.5 + 1.05, { size: 7, bold: true, color: C.white, align: "center" });
      } else { R.fill(C.brand); doc.circle(R.sx(1.6), R.y + lh * 0.5, 0.8, "F"); }
      lines.forEach(l => { R.need(lh); R.put(l, R.sx(7.5), R.y + lh * 0.72, { size, color }); R.y += lh; });
      R.y += 2;
    });
    R.y += 1.5;
  };

  /** One row of 2 to 4 numbers in a framed strip with dividers. tiles: [{value, label, color, note, noteColor}] */
  R.stats = tiles => {
    const n = tiles.length, w = cw / n;
    const h = tiles.some(t => t.note) ? 22 : 18;
    R.need(h + 4);
    R.box(ml, R.y, cw, h, C.white, C.rule);
    tiles.forEach((t, i) => {
      const x = R.bx(i * w, w);
      if (i) { R.stroke(C.rule); doc.setLineWidth(0.25); const lx = ar ? x + w : x; doc.line(lx, R.y + 3, lx, R.y + h - 3); }
      const sx = ar ? x + w - 4.5 : x + 4.5;
      R.put(String(t.value), sx, R.y + 9, { size: 14, bold: "heavy", color: t.color || C.ink, maxW: w - 8 });
      R.put(t.label, sx, R.y + 14.2, { size: 7.5, color: C.muted, maxW: w - 8 });
      if (t.note) R.put(t.note, sx, R.y + 18.6, { size: 7, color: t.noteColor || C.muted, maxW: w - 8 });
    });
    R.y += h + 5;
  };

  /** Label/value grid. pairs: [[label, value], ...] */
  R.kv = (pairs, cols = 2) => {
    const list = pairs.filter(p => p && p[1] != null && p[1] !== "");
    const colW = cw / cols, rowH = 11;
    for (let i = 0; i < list.length; i += cols) {
      R.need(rowH);
      list.slice(i, i + cols).forEach(([k, v], j) => {
        R.put(k, R.sx(j * colW), R.y + 3, { size: 6.5, bold: true, color: C.muted, caps: true, track: 0.3, maxW: colW - 4 });
        R.put(v, R.sx(j * colW), R.y + 8.3, { size: 9.5, bold: true, color: C.ink, maxW: colW - 4 });
      });
      R.y += rowH;
    }
    R.y += 2;
  };

  /**
   * Table. cols: [{label, w (share of width), align:"start"|"end"|"center"}].
   * rows: arrays of cells; a cell is a string/number or {text, color, bold}.
   * A row {group: "Head & neck"} prints a band with that name.
   */
  R.table = (cols, rows, { size = 9 } = {}) => {
    const tot = cols.reduce((a, c) => a + c.w, 0);
    const ws = cols.map(c => (c.w / tot) * cw);
    const offs = ws.map((_, i) => ws.slice(0, i).reduce((a, b) => a + b, 0));
    const pad = 2, hh = 7, rh = 7.4;
    const head = () => {
      R.need(hh + rh * Math.max(1, Math.min(3, rows.length)));
      cols.forEach((c, i) => cell(c.label, i, R.y + 4.6, { size: 6.3, bold: true, color: C.muted, caps: true, track: 0.3 }));
      R.y += hh;
      R.hline(R.y, C.rule, 0.35);
    };
    const cell = (v, i, y, st) => {
      const c = cols[i], a = c.align || "start", wmax = ws[i] - pad * 2;
      const x = a === "start" ? R.sx(offs[i] + pad) : a === "end" ? R.sx(offs[i] + ws[i] - pad) : R.sx(offs[i] + ws[i] / 2);
      R.put(v, x, y, { ...st, align: a, maxW: wmax });
    };
    head();
    rows.forEach(r => {
      if (r && !Array.isArray(r) && r.group) {
        if (R.y + 6 + rh > BOTTOM) { R.page(); head(); }
        R.fill(C.panel); doc.rect(ml, R.y, cw, 6, "F");
        R.put(r.group, R.sx(pad), R.y + 4.1, { size: 6.3, bold: true, color: C.muted, caps: true, track: 0.35 });
        R.y += 6;
        return;
      }
      if (R.y + rh > BOTTOM) { R.page(); head(); }
      r.forEach((v, i) => {
        const o = v && typeof v === "object" ? v : { text: v };
        cell(o.text ?? "-", i, R.y + 4.9, { size, bold: !!o.bold, color: o.color || C.body });
      });
      R.y += rh;
      R.stroke([237, 241, 246]); doc.setLineWidth(0.2); doc.line(ml, R.y, W - ml, R.y);
    });
    R.y += 4;
  };

  /** Horizontal bars. rows: [{label, frac 0..1, value, color}] */
  R.bars = rows => {
    const labW = cw * 0.34, valW = 22, barW = cw - labW - valW - 4, rh = 8.2;
    rows.forEach(r => {
      R.need(rh);
      R.put(r.label, R.sx(0), R.y + 5.4, { size: 9, bold: true, color: C.ink, maxW: labW - 2 });
      R.track(R.bx(labW, barW), R.y + 3.1, barW, r.frac || 0, { color: r.color || C.brand, marker: false, h: 2.6 });
      R.put(r.value, R.sx(cw), R.y + 5.4, { size: 9, bold: true, color: r.valueColor || C.ink, align: "end" });
      R.y += rh;
    });
    R.y += 3;
  };

  /** A single bar split into parts, with a legend under it. parts: [{frac, color, label}] */
  R.splitBar = parts => {
    R.need(18);
    let x = ml;
    const tot = parts.reduce((a, p) => a + (p.frac || 0), 0) || 1;
    const seq = ar ? [...parts].reverse() : parts;
    seq.forEach(p => {
      const w = cw * (p.frac || 0) / tot;
      if (w > 0.2) { R.fill(p.color); doc.rect(x, R.y, w, 4, "F"); x += w; }
    });
    R.y += 9;
    const colW = cw / parts.length;
    parts.forEach((p, i) => {
      R.fill(p.color); doc.circle(ar ? R.sx(i * colW) - 1.3 : R.sx(i * colW) + 1.3, R.y - 1.2, 1.3, "F");
      R.put(p.label, R.sx(i * colW + 4), R.y, { size: 8.5, color: C.body, maxW: colW - 6 });
    });
    R.y += 6;
  };

  /**
   * Line chart on a fixed scale (0-100 by default), with the area under the
   * line tinted. series: [{values, color, width, dots, fill}]; marks: lines.
   * band: {from, label} shades the good zone; tag: text near the first point.
   */
  R.chart = (series, { h = 48, marks = [55, 70], xLabels = [], yLabel, band, tag, yMin = 0 } = {}) => {
    R.need(h + 10);
    const x0 = ml + 9, x1 = W - ml - 2, y0 = R.y + 4, y1 = R.y + h - 7;
    const Y = v => y1 - ((Math.max(yMin, Math.min(100, v)) - yMin) / (100 - yMin)) * (y1 - y0);
    R.box(ml, R.y, cw, h, C.white, C.rule);
    if (band) {
      R.fill([240, 253, 244]); doc.rect(x0, Y(100), x1 - x0, Y(band.from) - Y(100), "F");
      if (band.label) R.put(band.label, x1 - 1.5, Y(100) + 3.4, { size: 6.3, bold: true, color: C.good, caps: true, track: 0.3, align: "right" });
    }
    [yMin, Math.round((yMin + 100) / 2), 100].forEach(v => R.put(String(v), x0 - 2, Y(v) + 1.1, { size: 7, color: C.faint, align: "right" }));
    marks.forEach(v => {
      R.stroke(v >= 70 ? C.goodBar : C.fairBar); doc.setLineWidth(0.2);
      doc.setLineDashPattern([1, 1], 0); doc.line(x0, Y(v), x1, Y(v)); doc.setLineDashPattern([], 0);
    });
    const n = Math.max(...series.map(s => s.values.length), 1);
    const X = i => (n <= 1 ? (x0 + x1) / 2 : x0 + (i / (n - 1)) * (x1 - x0));
    series.forEach((s, si) => {
      const pts = s.values.map((v, i) => (ok(v) ? [X(i), Y(v)] : null));
      const real = pts.filter(Boolean);
      if ((s.fill ?? si === 0) && real.length > 1) {
        // Tinted area under the line, as one closed shape.
        R.fill(s.fillColor || [224, 234, 255]);
        let run = [];
        const flush = () => {
          if (run.length > 1) {
            const segs = [];
            for (let i = 1; i < run.length; i++) segs.push([run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]]);
            const last = run[run.length - 1];
            segs.push([0, y1 - last[1]], [run[0][0] - last[0], 0]);
            doc.lines(segs, run[0][0], run[0][1], [1, 1], "F", true);
          }
          run = [];
        };
        pts.forEach(p => { if (p) run.push(p); else flush(); });
        flush();
      }
      R.stroke(s.color || C.brand); doc.setLineWidth(s.width || 0.7);
      for (let i = 1; i < pts.length; i++) if (pts[i] && pts[i - 1]) doc.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      if (s.dots || real.length === 1) {
        pts.forEach(p => { if (p) { R.fill(s.color || C.brand); doc.circle(p[0], p[1], s.dotR || 0.9, "F"); } });
      }
    });
    if (tag) R.put(tag.text, x0 + 2, Math.min(y1 - 1.5, Y(tag.at) + 4.5), { size: 7, bold: true, color: C.ink, align: "left" });
    if (xLabels.length) {
      const k = xLabels.length;
      xLabels.forEach((t, i) => {
        const x = k === 1 ? (x0 + x1) / 2 : x0 + (i / (k - 1)) * (x1 - x0);
        R.put(t, x, y1 + 4.4, { size: 7, color: C.muted, align: i === 0 ? "left" : i === k - 1 ? "right" : "center" });
      });
    }
    R.y += h + 2;
    if (yLabel) { R.put(yLabel, R.sx(0), R.y + 2, { size: 7.5, color: C.muted }); R.y += 5; }
    R.y += 2;
  };

  /** Columns, one per item, coloured by score. items: [{label, value}] */
  R.columns = (items, { h = 44 } = {}) => {
    R.need(h + 6);
    R.box(ml, R.y, cw, h, C.white, C.rule);
    const n = items.length, slot = (cw - 8) / n, bw = Math.min(11, slot * 0.5);
    const base = R.y + h - 9, top = R.y + 8;
    const seq = ar ? [...items].reverse() : items;
    seq.forEach((it, i) => {
      const cx = ml + 4 + slot * i + slot / 2;
      if (ok(it.value)) {
        const bh = Math.max(1, (it.value / 100) * (base - top));
        R.fill(scoreBar(it.value)); doc.roundedRect(cx - bw / 2, base - bh, bw, bh, 1.2, 1.2, "F");
        R.put(String(Math.round(it.value)), cx, base - bh - 1.5, { size: 8, bold: true, color: C.ink, align: "center" });
      } else {
        R.put("-", cx, base - 2, { size: 9, color: C.faint, align: "center" });
      }
      R.put(it.label, cx, base + 5, { size: 7.5, color: C.muted, align: "center", maxW: slot - 1 });
    });
    R.y += h + 5;
  };

  /**
   * Tinted panel with an optional small-caps label and a bold title.
   * tone: info | good | fair | low | focus (the warm "priority focus" panel).
   */
  R.note = (text, { title: t, tone = "info", label } = {}) => {
    const fill = { info: C.brandSoft, good: C.goodSoft, fair: C.fairSoft, low: C.lowSoft, focus: [255, 247, 237] }[tone] || C.brandSoft;
    const ink  = { info: C.brand, good: C.good, fair: C.fair, low: C.low, focus: [194, 65, 12] }[tone] || C.brand;
    const lines = R.wrap(text, cw - 14, 9);
    const lh = R.lh(9), h = 8 + (label ? 5 : 0) + (t ? 6.5 : 0) + lines.length * lh;
    R.need(h + 3);
    R.box(ml, R.y, cw, h, fill, null, 3);
    let yy = R.y + 6.5;
    if (label) { R.put(label, R.sx(7), yy, { size: 6.5, bold: true, color: ink, caps: true, track: 0.45 }); yy += 5; }
    if (t) { R.put(t, R.sx(7), yy, { size: 11, bold: true, color: C.ink, maxW: cw - 14 }); yy += 6.5; }
    lines.forEach(l => { R.put(l, R.sx(7), yy, { size: 9, color: C.body }); yy += lh; });
    R.y += h + 5;
  };

  /** Pictures in a row with a caption under each. items: [{img, caption}] */
  R.pictures = items => {
    const n = items.length, gap = 5, w = (cw - gap * (n - 1)) / n, h = w * 0.75;
    R.need(h + 10);
    items.forEach((it, i) => {
      const x = R.bx(i * (w + gap), w);
      try { doc.addImage(it.img, "JPEG", x, R.y, w, h); }
      catch { R.box(x, R.y, w, h, C.panel); }
      R.stroke(C.rule); doc.setLineWidth(0.25); doc.roundedRect(x, R.y, w, h, 2, 2, "S");
      R.put(it.caption, ar ? x + w : x, R.y + h + 5, { size: 8.5, color: C.body, maxW: w });
    });
    R.y += h + 9;
  };

  /** Lines to write on: labels under each line. */
  R.writeLines = (labels, { boxLabel } = {}) => {
    R.need(48);
    if (boxLabel) {
      R.put(boxLabel, R.sx(0), R.y + 3, { size: 8.5, color: C.muted });
      R.y += 5;
      R.box(ml, R.y, cw, 24, C.white, C.rule);
      R.y += 30;
    }
    const n = labels.length, gap = 10, w = (cw - gap * (n - 1)) / n;
    labels.forEach((l, i) => {
      const x = R.bx(i * (w + gap), w);
      R.stroke(C.faint); doc.setLineWidth(0.25); doc.line(x, R.y + 6, x + w, R.y + 6);
      R.put(l, ar ? x + w : x, R.y + 10.5, { size: 8, color: C.muted });
    });
    R.y += 16;
  };

  // ── Template blocks ───────────────────────────────────────────────

  /** Score ring. cx, cy centre; frac 0..1. */
  R.ring = (cx, cy, r, frac, color) => {
    doc.setLineWidth(2.4); R.stroke([226, 232, 240]); doc.circle(cx, cy, r, "S");
    const f = Math.max(0, Math.min(1, ok(frac) ? frac : 0));
    if (f > 0) {
      R.stroke(color); doc.setLineCap && doc.setLineCap("round");
      const steps = Math.max(8, Math.round(f * 90)), a0 = -Math.PI / 2;
      let px = cx + r * Math.cos(a0), py = cy + r * Math.sin(a0);
      for (let i = 1; i <= steps; i++) {
        const a = a0 + (ar ? -1 : 1) * 2 * Math.PI * f * (i / steps);
        const nx = cx + r * Math.cos(a), ny = cy + r * Math.sin(a);
        doc.line(px, py, nx, ny); px = nx; py = ny;
      }
      doc.setLineCap && doc.setLineCap("butt");
    }
    doc.setLineWidth(0.2);
  };

  /**
   * Summary row: score card on the start side, key findings on the other.
   * card: {score, label, word, delta: {text, color}}
   * findings: [{tone: "high"|"medium"|"low", lead, text}]
   */
  R.summary = (card, findings = []) => {
    const cardW = cw * 0.36, gap = 7, fw = cw - cardW - gap;
    const flines = findings.map(f => R.wrap(`${f.lead ? f.lead + " - " : ""}${f.text || ""}`, fw - 9, 8.8));
    const fh = 7 + flines.reduce((a, l) => a + l.length * R.lh(8.8) + 3.2, 0);
    const h = Math.max(46, fh);
    R.need(h + 4);
    const cx0 = R.bx(0, cardW);
    R.box(cx0, R.y, cardW, h, C.panel, C.rule, 3);
    const s = card.score;
    const col = scoreInk(s);
    const rcx = ar ? cx0 + cardW - 15 : cx0 + 15, rcy = R.y + h / 2 - 2;
    R.ring(rcx, rcy, 9, ok(s) ? s / 100 : 0, scoreBar(s));
    const tx = ar ? cx0 + cardW - 30 : cx0 + 30;
    R.put(card.label || (ar ? "النتيجة العامة" : "Overall score"), tx, R.y + 10, { size: 6.3, bold: true, color: C.muted, caps: true, track: 0.4 });
    R.put(ok(s) ? String(Math.round(s)) : "-", tx, R.y + 24, { size: 30, bold: "heavy", color: col });
    const nw = R.width(ok(s) ? String(Math.round(s)) : "-", 30, "heavy");
    R.put("/100", ar ? tx - nw - 1 : tx + nw + 1, R.y + 24, { size: 9, color: C.muted });
    R.put(card.word || scoreWord(s, ar), tx, R.y + 30.5, { size: 10, bold: true, color: col });
    if (card.delta?.text) R.wrap(card.delta.text, cardW - 33, 7.5).slice(0, 2).forEach((l, i) => R.put(l, tx, R.y + 36 + i * 3.6, { size: 7.5, color: card.delta.color || C.muted }));
    // findings
    const fx = cardW + gap;
    R.put(ar ? "أهم النتائج" : "Key findings", R.sx(fx), R.y + 3.5, { size: 6.5, bold: true, color: C.muted, caps: true, track: 0.45 });
    let yy = R.y + 9;
    findings.forEach((f, i) => {
      const tone = PRI[f.tone] || PRI.low;
      const dot = f.tone === "high" ? C.lowBar : f.tone === "medium" ? C.fairBar : C.ink;
      R.fill(dot); doc.circle(R.sx(fx + 2.3), yy + 0.6, 2.2, "F");
      R.put(String(i + 1), R.sx(fx + 2.3), yy + 1.65, { size: 7, bold: true, color: C.white, align: "center" });
      flines[i].forEach((l, j) => {
        // the lead phrase is bold on the first line
        if (j === 0 && f.lead) {
          const lead = R.clean(f.lead);
          const rest = l.startsWith(lead) ? l.slice(lead.length) : l;
          if (l.startsWith(lead)) {
            R.put(lead, R.sx(fx + 7), yy + 1.6, { size: 8.8, bold: true, color: C.ink });
            const lw = R.width(lead, 8.8, true) + (R.width("a a", 8.8) - R.width("aa", 8.8));
            R.put(rest, R.sx(fx + 7 + lw), yy + 1.6, { size: 8.8, color: C.body });
          } else R.put(l, R.sx(fx + 7), yy + 1.6, { size: 8.8, color: C.body });
        } else R.put(l, R.sx(fx + 7), yy + 1.6, { size: 8.8, color: C.body });
        yy += R.lh(8.8);
      });
      void tone;
      yy += 3.2;
      if (i < findings.length - 1) R.hline(yy - 2.2, [237, 241, 246], 0.2, ar ? ml : ml + fx + 7, ar ? W - ml - fx - 7 : W - ml);
    });
    R.y += h + 5;
  };

  /**
   * Results table as in the template: grouped rows with the measured value,
   * the reference, a 0-100 track, the score and a priority pill.
   * groups: [{name, rows: [{label, measured, ref, score}]}]; score null = not measured.
   */
  R.results = (groups, { footnote } = {}) => {
    const c = { label: 0, meas: 0.27, ref: 0.385, bar: 0.6, score: 0.83, pri: 0.92 };
    const xw = f => cw * f;
    const rh = 7.6, hh = 7;
    const head = () => {
      R.need(hh + rh * 3);
      const st = { size: 6, bold: true, color: C.muted, caps: true, track: 0.3 };
      R.put(ar ? "القراءة" : "Metric", R.sx(2), R.y + 4.6, st);
      R.put(ar ? "المقاس" : "Measured", R.sx(xw(c.ref) - 3), R.y + 4.6, { ...st, align: "end" });
      R.put(ar ? "المرجع" : "Reference", R.sx(xw(c.ref)), R.y + 4.6, st);
      const bw = xw(c.score) - xw(c.bar) - 4;
      [0, 50, 100].forEach((v, i) => R.put(String(v), R.sx(xw(c.bar) + bw * (i / 2)), R.y + 4.6, { ...st, align: i === 0 ? "start" : i === 2 ? "end" : "center" }));
      R.put(ar ? "النتيجة" : "Score", R.sx(xw(c.pri) - 2), R.y + 4.6, { ...st, align: "end" });
      R.put(ar ? "الأولوية" : "Priority", R.sx(cw - 1), R.y + 4.6, { ...st, align: "end" });
      R.y += hh; R.hline(R.y, C.rule, 0.35);
    };
    head();
    groups.filter(g => g.rows.length).forEach(g => {
      if (R.y + 6 + rh > BOTTOM) { R.page(); head(); }
      R.put(g.name, R.sx(2), R.y + 4.4, { size: 6.3, bold: true, color: C.muted, caps: true, track: 0.4 });
      R.y += 6.2;
      g.rows.forEach(r => {
        if (R.y + rh > BOTTOM) { R.page(); head(); }
        const has = ok(r.score);
        const ink = has ? C.ink : C.faint;
        R.put(r.label, R.sx(2), R.y + 4.9, { size: 8.8, bold: true, color: ink, maxW: xw(c.meas) + 6 });
        R.put(r.measured ?? "-", R.sx(xw(c.ref) - 3), R.y + 4.9, { size: 8.8, bold: true, color: ink, align: "end", maxW: xw(c.ref) - xw(c.meas) - 2 });
        R.put(r.ref || "-", R.sx(xw(c.ref)), R.y + 4.9, { size: 7.5, color: C.muted, maxW: xw(c.bar) - xw(c.ref) - 3 });
        const bw = xw(c.score) - xw(c.bar) - 4;
        if (has) R.track(R.bx(xw(c.bar), bw), R.y + 3.3, bw, r.score / 100, { color: scoreBar(r.score), h: 2 });
        else R.put(ar ? "لم يُقَس" : "Not measured", R.sx(xw(c.bar)), R.y + 4.9, { size: 7.5, color: C.faint });
        if (has && ar) {
          R.put(`${Math.round(r.score)}/100`, R.sx(xw(c.pri) - 2), R.y + 4.9, { size: 9, bold: "heavy", color: scoreInk(r.score), align: "end" });
        } else if (has) {
          const sv = String(Math.round(r.score));
          R.put("/100", R.sx(xw(c.pri) - 2), R.y + 4.9, { size: 6.5, color: C.muted, align: "end" });
          const w100 = R.width("/100", 6.5);
          R.put(sv, R.sx(xw(c.pri) - 2 - w100 - 0.3), R.y + 4.9, { size: 9.5, bold: "heavy", color: scoreInk(r.score), align: "end" });
        } else R.put("-", R.sx(xw(c.pri) - 2), R.y + 4.9, { size: 9, color: C.faint, align: "end" });
        R.priority(has ? r.score : null, R.sx(cw - 1), R.y + 5, { align: "end", size: 6.3 });
        R.y += rh;
        R.stroke([237, 241, 246]); doc.setLineWidth(0.2); doc.line(ml, R.y, W - ml, R.y);
      });
    });
    R.y += 2.5;
    if (footnote) R.wrap(footnote, cw, 7).forEach(l => { R.put(l, R.sx(0), R.y + 2.5, { size: 7, color: C.muted }); R.y += R.lh(7); });
    R.y += 4;
  };

  /**
   * Metric cards. items: [{title, value, unit, score, text, scale: {min, mid, max, ok: [a,b]}}]
   * cols 1 or 2. x/w let a caller place a column of cards beside a figure.
   */
  R.cards = (items, { cols = 1, x: off = 0, w: width = cw, startY } = {}) => {
    const gap = 6, colW = (width - gap * (cols - 1)) / cols;
    let y = startY ?? R.y;
    const heights = items.map(it => 15 + (it.scale ? 8 : 4) + R.wrap(it.text || "", colW - 2, 8.5).length * R.lh(8.5) + 4);
    for (let i = 0; i < items.length; i += cols) {
      const rowH = Math.max(...heights.slice(i, i + cols));
      if (startY == null) { R.need(rowH); y = R.y; }
      items.slice(i, i + cols).forEach((it, j) => {
        const o = off + j * (colW + gap);
        const has = ok(it.score);
        R.put(it.title, R.sx(o), y + 5, { size: 10.5, bold: true, color: has ? C.ink : C.faint, maxW: colW - 30 });
        const v = it.value ?? "-";
        const uw = it.unit ? R.width(it.unit, 7.5) + 0.6 : 0;
        if (ar) {
          // A number and its unit read left to right in Arabic too ("7.4 cm", "1°"),
          // so the unit sits to the right of the number.
          const x0 = R.sx(o + colW), vw = R.width(String(v), 16, "heavy");
          R.put(v, x0, y + 5.5, { size: 16, bold: "heavy", color: has ? scoreInk(it.score) : C.faint, align: "left" });
          R.put(it.unit || "", x0 + vw + (it.unit === "°" || it.unit === "%" ? 0.2 : 0.8), y + 5.5, { size: 7.5, color: C.muted, align: "left" });
        } else {
          R.put(it.unit || "", R.sx(o + colW), y + 5.5, { size: 7.5, color: C.muted, align: "end" });
          R.put(v, R.sx(o + colW - uw), y + 5.5, { size: 16, bold: "heavy", color: has ? scoreInk(it.score) : C.faint, align: "end" });
        }
        R.priority(has ? it.score : null, R.sx(o), y + 11, { size: 6.3 });
        if (has) R.put(`${Math.round(it.score)}/100`, R.sx(o + colW), y + 11, { size: 7.5, bold: true, color: scoreInk(it.score), align: "end" });
        let yy = y + 14.5;
        const tw = colW;
        if (it.scale) {
          const { min = 0, max = 100, okTo, okFrom = min, value: sv } = it.scale;
          const frac = ok(sv) ? (sv - min) / (max - min) : null;
          const goodTo = ok(okTo) ? (okTo - min) / (max - min) : 1;
          const goodFrom = (okFrom - min) / (max - min);
          R.track(R.bx(o, tw), yy, tw, frac, {
            color: has ? scoreBar(it.score) : C.faint, h: 1.8,
            zones: [
              ...(goodFrom > 0 ? [{ to: goodFrom, color: [254, 226, 226] }] : []),
              { to: goodTo, color: [220, 252, 231] }, { to: 1, color: [254, 226, 226] }],
          });
          yy += 5;
          [min, (min + max) / 2, max].forEach((t, k) => R.put(`${Math.round(t * 10) / 10}${it.scale.unit ?? ""}`, R.sx(o + tw * (k / 2)), yy, { size: 6.3, color: C.muted, align: k === 0 ? "start" : k === 2 ? "end" : "center" }));
          yy += 3.5;
        } else {
          R.track(R.bx(o, tw), yy, tw, has ? it.score / 100 : null, { color: has ? scoreBar(it.score) : C.faint, h: 1.8 });
          yy += 4.5;
        }
        R.wrap(it.text || "", colW - 2, 8.5).forEach(l => { R.put(l, R.sx(o), yy + 2.2, { size: 8.5, color: C.body }); yy += R.lh(8.5); });
      });
      y += rowH;
      if (i + cols < items.length) R.hline(y - 1.5, [237, 241, 246], 0.2, ar ? W - ml - off - width : ml + off, ar ? W - ml - off : ml + off + width);
      if (startY == null) R.y = y; 
    }
    return y;
  };

  /**
   * Seated figure at a desk with the tracked points joined, drawn as vectors
   * so it prints sharp and needs no photo. fhp: forward head in cm (moves the
   * head), neck: neck lean in degrees. Labels show the measured values.
   */
  R.figure = (x, y, w, h, { fhp, neck, labels = [], caption } = {}) => {
    R.box(x, y, w, h, [241, 245, 249], null, 3);
    const capH = caption ? 13 : 0, dh = h - capH;
    if (caption) { R.fill(C.white); doc.rect(x + 0.3, y + dh, w - 0.6, capH - 0.3, "F"); R.stroke(C.rule); doc.setLineWidth(0.25); doc.roundedRect(x, y, w, h, 3, 3, "S"); }
    const flip = ar ? -1 : 1;              // Arabic: figure faces the other way
    const X = v => (ar ? x + w - v * w : x + v * w), Yv = v => y + v * dh;
    // desk and screen
    R.fill([203, 213, 225]); doc.rect(Math.min(X(0.0), X(0.36)), Yv(0.62), Math.abs(X(0.36) - X(0.0)), 1.6, "F");
    R.fill([51, 65, 85]); doc.roundedRect(Math.min(X(0.1), X(0.14)), Yv(0.38), Math.abs(X(0.14) - X(0.1)), Yv(0.6) - Yv(0.38), 0.6, 0.6, "F");
    R.fill([148, 163, 184]); doc.rect(Math.min(X(0.12), X(0.2)), Yv(0.6), Math.abs(X(0.2) - X(0.12)), 0.8, "F");
    // chair
    R.fill([71, 85, 105]);
    doc.roundedRect(Math.min(X(0.72), X(0.76)), Yv(0.42), Math.abs(X(0.76) - X(0.72)), Yv(0.68) - Yv(0.42), 1, 1, "F");
    doc.rect(Math.min(X(0.44), X(0.76)), Yv(0.68), Math.abs(X(0.76) - X(0.44)), 2, "F");
    R.stroke([71, 85, 105]); doc.setLineWidth(0.8);
    doc.line(X(0.48), Yv(0.69), X(0.46), Yv(0.94)); doc.line(X(0.72), Yv(0.69), X(0.74), Yv(0.94));
    // body: points in figure space
    const lean = ok(fhp) ? Math.max(-3, Math.min(14, fhp)) / 100 * 1.6 : 0.04;   // head forward offset
    const hip = [0.62, 0.66], sh = [0.6, 0.34], neckB = [0.6 - lean * 0.4, 0.27];
    const ear = [0.58 - lean, 0.2], elbow = [0.5, 0.5], wrist = [0.3, 0.55], knee = [0.36, 0.67], ankle = [0.38, 0.92];
    const P = p => [X(p[0]), Yv(p[1])];
    // limbs (soft)
    R.stroke([148, 163, 184]); doc.setLineWidth(3.2); doc.setLineCap && doc.setLineCap("round");
    [[hip, knee], [knee, ankle]].forEach(([a, b]) => doc.line(...P(a), ...P(b)));
    R.stroke([100, 116, 139]); doc.setLineWidth(4.2);
    doc.line(...P(hip), ...P(sh));
    R.stroke([148, 163, 184]); doc.setLineWidth(2.4);
    [[sh, elbow], [elbow, wrist]].forEach(([a, b]) => doc.line(...P(a), ...P(b)));
    R.stroke([100, 116, 139]); doc.setLineWidth(2.2); doc.line(...P(sh), ...P(neckB)); doc.line(...P(neckB), ...P([ear[0] + 0.01, ear[1] + 0.03]));
    doc.setLineCap && doc.setLineCap("butt");
    R.fill([100, 116, 139]); doc.circle(...P([ear[0] - 0.035, ear[1] - 0.03]), Math.min(w, h) * 0.085, "F");
    // tracked points and links
    const pts = [ear, neckB, sh, elbow, wrist];
    R.stroke(C.white); doc.setLineWidth(0.7);
    for (let i = 1; i < pts.length; i++) doc.line(...P(pts[i - 1]), ...P(pts[i]));
    pts.forEach((p, i) => { R.fill(C.white); doc.circle(...P(p), 1.6, "F"); R.fill(i === 0 && ok(fhp) && fhp > 5 ? C.lowBar : C.brand); doc.circle(...P(p), 1.05, "F"); });
    // vertical reference through the shoulder
    R.stroke(C.lowBar); doc.setLineWidth(0.35); doc.setLineDashPattern([0.8, 0.8], 0);
    doc.line(...P([sh[0], sh[1]]), ...P([sh[0], ear[1] - 0.04])); doc.setLineDashPattern([], 0);
    // labels
    labels.slice(0, 2).forEach((lb, i) => {
      const lx = i === 0 ? 0.62 : 0.66, ly = i === 0 ? 0.06 : 0.27;
      const bx = Math.min(X(lx), X(lx + 0.3)), bw = Math.abs(X(lx + 0.3) - X(lx));
      R.fill(i === 0 ? C.lowBar : C.white); doc.roundedRect(bx, Yv(ly), bw, 8.5, 1.2, 1.2, "F");
      const tc = i === 0 ? C.white : C.ink;
      R.put(lb.value, ar ? bx + bw - 2 : bx + 2, Yv(ly) + 4.2, { size: 9.5, bold: "heavy", color: tc });
      R.put(lb.label, ar ? bx + bw - 2 : bx + 2, Yv(ly) + 7.2, { size: 5.5, bold: true, color: tc, caps: true, track: 0.2, maxW: bw - 3 });
    });
    void flip;
    if (caption) {
      const lines = R.wrap(caption, w - 8, 7);
      lines.slice(0, 3).forEach((l, i) => R.put(l, ar ? x + w - 4 : x + 4, y + dh + 4.5 + i * 3.2, { size: 7, color: C.muted }));
    }
  };

  /**
   * Spine map: a drawn column of vertebrae beside one row per region.
   * zones: [{name, sub, score, text, tag}] in order neck, upper back, lower back.
   */
  R.spine = zones => {
    const figW = 44, gap = 6, tx = figW + gap, tw = cw - tx;
    const rows = zones.map(z => ({ ...z, lines: R.wrap(z.text || "", tw - 30, 8.3) }));
    const rhs = rows.map(r => 13 + r.lines.length * R.lh(8.3) + 4);
    const h = Math.max(70, rhs.reduce((a, b) => a + b, 0));
    R.need(h + 4);
    const fx = R.bx(0, figW);
    R.box(fx, R.y, figW, h, C.panel, null, 3);
    // vertebrae: 7 cervical, 12 thoracic, 5 lumbar
    const counts = [7, 12, 5], top = R.y + 6, bot = R.y + h - 6, total = 24;
    const step = (bot - top) / total;
    let k = 0;
    counts.forEach((n, zi) => {
      const sc = zones[zi]?.score;
      const col = ok(sc) ? scoreBar(sc) : [203, 213, 225];
      const zTop = top + k * step;
      for (let i = 0; i < n; i++, k++) {
        const yy = top + k * step, bw = 9 + (k / total) * 7;
        const cx = fx + figW * 0.62 + Math.sin(k / total * Math.PI * 2) * 2.4;
        R.fill(col); doc.roundedRect(cx - bw / 2, yy + 0.4, bw, step - 1.1, 0.8, 0.8, "F");
      }
      const zMid = (zTop + top + k * step) / 2;
      const lx = ar ? fx + figW - 4 : fx + 4;
      R.put(ok(sc) ? `${Math.round(sc)}` : "-", lx, zMid, { size: 10, bold: "heavy", color: ok(sc) ? scoreInk(sc) : C.faint, align: ar ? "right" : "left" });
      R.put(["C1-C7", "T1-T12", "L1-S1"][zi], lx, zMid + 3.6, { size: 6, color: C.muted, align: ar ? "right" : "left" });
    });
    let yy = R.y + 2;
    rows.forEach((r, i) => {
      const has = ok(r.score);
      R.put(r.name, R.sx(tx), yy + 5, { size: 10, bold: true, color: has ? C.ink : C.faint, maxW: tw - 32 });
      R.put(r.sub, R.sx(tx), yy + 9.5, { size: 7.3, color: C.muted, maxW: tw - 40 });
      if (r.tag) R.pill(r.tag, R.sx(tx + R.width(r.sub, 7.3) + 3), yy + 9.6, { ink: [194, 65, 12], soft: [255, 237, 213], size: 6 });
      R.put(has ? `${Math.round(r.score)}` : "-", R.sx(cw), yy + 7, { size: 17, bold: "heavy", color: has ? scoreInk(r.score) : C.faint, align: "end" });
      R.put(has ? `${ar ? "من 100 · " : "/100 · "}${scoreWord(r.score, ar)}` : (ar ? "لم يُقَس" : "Not measured"), R.sx(cw), yy + 11, { size: 6.5, bold: true, color: C.muted, align: "end", caps: true, track: 0.2 });
      let ly = yy + 14;
      r.lines.forEach(l => { R.put(l, R.sx(tx), ly + 1.5, { size: 8.3, color: C.body }); ly += R.lh(8.3); });
      yy += rhs[i];
      if (i < rows.length - 1) R.hline(yy - 1.5, [237, 241, 246], 0.2, ar ? ml : ml + tx, ar ? W - ml - tx : W - ml);
    });
    R.y += h + 5;
  };

  /** Action plan: numbered steps with a dose on the end side. steps: [{title, text, dose, tone}] */
  R.plan = steps => {
    steps.filter(Boolean).forEach((s, i) => {
      const lines = R.wrap(s.text || "", cw - 52, 8.5);
      const h = 7 + lines.length * R.lh(8.5) + 3;
      R.need(h);
      const col = s.tone === "high" ? C.lowBar : C.brand;
      R.fill(col); doc.roundedRect(R.bx(0, 6), R.y + 1, 6, 6, 1.3, 1.3, "F");
      R.put(String(i + 1), R.sx(3), R.y + 5.2, { size: 8, bold: true, color: C.white, align: "center" });
      R.put(s.title, R.sx(10), R.y + 4.6, { size: 9.8, bold: true, color: C.ink, maxW: cw - 52 });
      if (s.dose) R.put(s.dose, R.sx(cw), R.y + 4.6, { size: 7.5, bold: true, color: C.brand, align: "end", maxW: 38 });
      let yy = R.y + 8.6;
      lines.forEach(l => { R.put(l, R.sx(10), yy + 1.2, { size: 8.5, color: C.body }); yy += R.lh(8.5); });
      R.y += h + 1.5;
    });
    R.y += 2;
  };

  /** Grid of number tiles. items: [{value, label, color}] */
  R.tiles = (items, { cols = 3 } = {}) => {
    const w = cw / cols, h = 17;
    const rows = Math.ceil(items.length / cols);
    R.need(rows * h + 4);
    R.box(ml, R.y, cw, rows * h, C.white, C.rule);
    items.forEach((t, i) => {
      const r = Math.floor(i / cols), c = i % cols;
      const x = R.bx(c * w, w), y = R.y + r * h;
      if (c) { R.stroke(C.rule); doc.setLineWidth(0.25); const lx = ar ? x + w : x; doc.line(lx, y + 2, lx, y + h - 2); }
      if (r) { R.stroke(C.rule); doc.setLineWidth(0.25); doc.line(x + 2, y, x + w - 2, y); }
      const sx = ar ? x + w - 4.5 : x + 4.5;
      R.put(String(t.value), sx, y + 9, { size: 15, bold: "heavy", color: t.color || C.ink, maxW: w - 8 });
      R.put(t.label, sx, y + 13.8, { size: 7.5, color: C.muted, maxW: w - 8 });
    });
    R.y += rows * h + 5;
  };

  /** Three short columns of small print, e.g. Method / Limitations / Disclaimer. cols: [{title, text}] */
  R.smallPrint = cols => {
    const n = cols.length, gap = 6, w = (cw - gap * (n - 1)) / n;
    const lines = cols.map(c => R.wrap(c.text, w, 7.5));
    const h = 6 + Math.max(...lines.map(l => l.length)) * R.lh(7.5);
    R.need(h + 3);
    cols.forEach((c, i) => {
      const off = i * (w + gap);
      R.put(c.title, R.sx(off), R.y + 3, { size: 8.5, bold: true, color: C.ink });
      lines[i].forEach((l, j) => R.put(l, R.sx(off), R.y + 7.5 + j * R.lh(7.5), { size: 7.5, color: C.body }));
    });
    R.y += h + 4;
  };

  /** Header and footer on every page, then save. Returns the file name. */
  R.finish = async (name, { footerNote, footerCenter } = {}) => {
    const n = doc.getNumberOfPages();
    const made = fmtDate(new Date(), ar);
    const center = footerCenter ?? R.meta.center ?? "";
    for (let p = 1; p <= n; p++) {
      doc.setPage(p);
      // thin brand bar across the top edge, blue to violet
      const steps = 40;
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        R.fill([Math.round(37 + (124 - 37) * t), Math.round(99 + (58 - 99) * t), Math.round(235 + (237 - 235) * t)]);
        doc.rect(i * (W / steps), 0, W / steps + 0.2, 1.3, "F");
      }
      const lx = ar ? W - ml - 8 : ml;
      if (_logo) { try { doc.addImage(_logo, "PNG", lx, 7.5, 8, 8); } catch { /* text only */ } }
      R.put("POSMOZ", ar ? W - ml - 10 : ml + 10, 11.8, { size: 10.5, bold: "heavy", color: C.ink, track: ar ? 0 : 0.9, align: ar ? "right" : "left" });
      if (p === 1) {
        R.put(ar ? "مدرب القوام بالذكاء الاصطناعي" : "AI posture coaching", ar ? W - ml - 10 : ml + 10, 15.4, { size: 5.6, bold: true, color: C.brand, caps: true, track: 0.7, align: ar ? "right" : "left" });
      } else {
        const right = [R.short, R.meta.center].filter(Boolean).join(" · ");
        R.put(right, R.sx(cw), 13, { size: 7.5, color: C.muted, align: "end", maxW: cw - 45 });
        R.hline(18.5, C.rule, 0.3);
      }
      R.hline(H - 12.5, C.rule, 0.25);
      const fy = H - 8;
      R.put(footerNote || (ar ? "Posmoz · سري · ليس تشخيصاً طبياً" : "Posmoz · Confidential · Not a medical diagnosis"), R.sx(0), fy, { size: 7, color: C.muted, maxW: cw * 0.42 });
      if (center) R.put(center, W / 2 + (ar ? -12 : 12), fy, { size: 7, color: C.muted, align: "center", maxW: cw * 0.3 });
      R.put(`${p} / ${n}`, R.sx(cw), fy, { size: 7, color: C.muted, align: "end" });
      void made;
    }
    await doc.save(name, { returnPromise: true });
    return name;
  };

  return R;
}
