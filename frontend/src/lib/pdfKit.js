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

export const SETUP_LABELS = {
  laptop_desk:  { en: "Laptop on the desk",          ar: "لابتوب على المكتب" },
  laptop_stand: { en: "Laptop raised with keyboard", ar: "لابتوب مرفوع مع لوحة مفاتيح" },
  monitor:      { en: "External screen",             ar: "شاشة خارجية" },
};
export const setupLabel = (id, isAr) => SETUP_LABELS[id]?.[isAr ? "ar" : "en"] || (isAr ? "غير محدد" : "Not recorded");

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
let _cairo = null, _logo = null;
async function loadAssets(isAr) {
  if (isAr && !_cairo) {
    try { _cairo = (await import("../assets/cairoFont.js")).CAIRO_B64; } catch { _cairo = null; }
  }
  if (!_logo) {
    try { _logo = (await import("../assets/posmozLogo.js")).LOGO_SM_B64; } catch { _logo = null; }
  }
}

const PT = 0.3528; // mm per point

/**
 * One report. All positions are millimetres on A4 portrait.
 * @param {{lang:"en"|"ar", title:string, short?:string}} opts
 */
export async function createReport({ lang = "en", title, short }) {
  const { jsPDF } = await import("jspdf");
  const isAr = lang === "ar";
  await loadAssets(isAr);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  let hasCairo = false;
  if (isAr && _cairo) {
    try {
      doc.addFileToVFS("Cairo-Regular.ttf", _cairo);
      doc.addFont("Cairo-Regular.ttf", "cairo", "normal");
      installArabicText(doc);
      hasCairo = true;
    } catch { hasCairo = false; }
  }
  const ar = isAr && hasCairo; // Arabic layout only when the font is really there

  const W = 210, H = 297, ml = 18, cw = W - 2 * ml;
  const TOP = 30, BOTTOM = H - 22;
  const R = {
    doc, isAr: ar, W, H, ml, cw, y: TOP, title, short: short || title,
    sa: ar ? "right" : "left", ea: ar ? "left" : "right",
  };

  // ── primitives ──
  R.clean = s => pdfSafeText(s, ar);
  R.font = (size = 10, bold = false) => {
    doc.setFont(ar ? "cairo" : "helvetica", ar ? "normal" : (bold ? "bold" : "normal"));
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
  R.put = (str, x, y, { size = 10, bold = false, color = C.body, align = "start", maxW } = {}) => {
    R.font(size, bold); R.color(color);
    let s = R.clean(str);
    if (maxW && s) s = R.fit(s, maxW);
    if (!s) return;
    const a = align === "start" ? R.sa : align === "end" ? R.ea : align; // "center" | "left" | "right" stay as given
    // Cairo has one weight; Arabic bold is drawn as fill plus a hairline stroke.
    if (ar && bold) {
      doc.setLineWidth(0.12); R.stroke(color);
      doc.text(s, x, y, { align: a, renderingMode: "fillThenStroke" });
      doc.setLineWidth(0.2);
    } else {
      doc.text(s, x, y, { align: a });
    }
  };
  R.width = (str, size = 10, bold = false) => { R.font(size, bold); return doc.getTextWidth(R.clean(str)); };
  R.fit = (s, maxW) => {
    if (doc.getTextWidth(s) <= maxW) return s;
    let t = s;
    while (t.length > 1 && doc.getTextWidth(t + "...") > maxW) t = t.slice(0, -1);
    return t.trimEnd() + "...";
  };
  R.wrap = (str, maxW, size = 10, bold = false) => {
    R.font(size, bold);
    const s = R.clean(str);
    if (!s) return [];
    return s.split("\n").flatMap(p => (p.trim() ? doc.splitTextToSize(p, maxW) : [""]));
  };
  R.box = (x, y, w, h, fill, line = C.rule, r = 2) => {
    if (fill) R.fill(fill);
    if (line) { R.stroke(line); doc.setLineWidth(0.25); }
    doc.roundedRect(x, y, w, h, r, r, fill && line ? "FD" : fill ? "F" : "S");
  };
  R.hline = (y, color = C.rule, w = 0.25) => { R.stroke(color); doc.setLineWidth(w); doc.line(ml, y, W - ml, y); };

  // ── flow ──
  R.page = () => { doc.addPage(); R.y = TOP; };
  R.need = h => { if (R.y + h > BOTTOM) R.page(); };
  R.space = mm => { R.y += mm; };
  R.left = () => BOTTOM - R.y;

  /** Page-1 title block. */
  R.heading = (sub) => {
    R.put(title, R.sx(0), R.y + 7, { size: 20, bold: true, color: C.ink, maxW: cw });
    R.y += 12;
    if (sub) {
      R.wrap(sub, cw, 10).forEach(l => { R.put(l, R.sx(0), R.y + 3, { size: 10, color: C.muted }); R.y += R.lh(10); });
    }
    R.y += 6;
  };

  /** Section heading with a rule under it. */
  R.h2 = (text, sub, { keep = 34 } = {}) => {
    R.need((sub ? 18 : 13) + keep);
    R.y += 4;
    R.put(text, R.sx(0), R.y + 4.5, { size: 13, bold: true, color: C.ink, maxW: cw });
    R.y += 7;
    if (sub) {
      R.wrap(sub, cw, 9).forEach(l => { R.put(l, R.sx(0), R.y + 2.5, { size: 9, color: C.muted }); R.y += R.lh(9); });
    }
    R.hline(R.y + 1.5);
    R.y += 6;
  };

  R.para = (text, { size = 10, color = C.body, indent = 0, gap = 2.5, bold = false } = {}) => {
    const lines = R.wrap(text, cw - indent, size, bold);
    const lh = R.lh(size);
    for (const l of lines) { R.need(lh); R.put(l, R.sx(indent), R.y + lh * 0.72, { size, color, bold }); R.y += lh; }
    R.y += gap;
  };

  /** Numbered or dotted list. */
  R.list = (items, { numbered = false, size = 10, color = C.body } = {}) => {
    const lh = R.lh(size);
    items.filter(Boolean).forEach((it, i) => {
      const lines = R.wrap(it, cw - 7, size);
      R.need(lh * Math.min(lines.length, 2));
      if (numbered) R.put(`${i + 1}.`, R.sx(0), R.y + lh * 0.72, { size, bold: true, color: C.ink });
      else { R.fill(C.brand); doc.circle(R.sx(1.6), R.y + lh * 0.5, 0.8, "F"); }
      lines.forEach(l => { R.need(lh); R.put(l, R.sx(7), R.y + lh * 0.72, { size, color }); R.y += lh; });
      R.y += 1.6;
    });
    R.y += 1.5;
  };

  /** Row of 2 to 4 number tiles. tiles: [{value, label, color, note, noteColor}] */
  R.stats = tiles => {
    const n = tiles.length, gap = 4, w = (cw - gap * (n - 1)) / n;
    const h = tiles.some(t => t.note) ? 28 : 23;
    R.need(h + 4);
    tiles.forEach((t, i) => {
      const x = R.bx(i * (w + gap), w);
      R.box(x, R.y, w, h, C.panel);
      const sx = ar ? x + w - 4 : x + 4;
      R.put(String(t.value), sx, R.y + 10.5, { size: 18, bold: true, color: t.color || C.ink, maxW: w - 8 });
      R.put(t.label, sx, R.y + 16.5, { size: 8.5, color: C.muted, maxW: w - 8 });
      if (t.note) R.put(t.note, sx, R.y + 22.5, { size: 8, color: t.noteColor || C.muted, maxW: w - 8 });
    });
    R.y += h + 5;
  };

  /** Label/value grid. pairs: [[label, value], ...] */
  R.kv = (pairs, cols = 2) => {
    const list = pairs.filter(p => p && p[1] != null && p[1] !== "");
    const colW = cw / cols, rowH = 11.5;
    for (let i = 0; i < list.length; i += cols) {
      R.need(rowH);
      list.slice(i, i + cols).forEach(([k, v], j) => {
        R.put(k, R.sx(j * colW), R.y + 3, { size: 8.5, color: C.muted, maxW: colW - 4 });
        R.put(v, R.sx(j * colW), R.y + 8.3, { size: 10, bold: true, color: C.ink, maxW: colW - 4 });
      });
      R.y += rowH;
    }
    R.y += 2;
  };

  /**
   * Table. cols: [{label, w (share of width), align:"start"|"end"|"center"}].
   * rows: arrays of cells; a cell is a string/number or {text, color, bold}.
   */
  R.table = (cols, rows, { size = 9.5 } = {}) => {
    const tot = cols.reduce((a, c) => a + c.w, 0);
    const ws = cols.map(c => (c.w / tot) * cw);
    const offs = ws.map((_, i) => ws.slice(0, i).reduce((a, b) => a + b, 0));
    const pad = 2.5, hh = 8, rh = 7.8;
    const head = () => {
      R.need(hh + rh * Math.max(1, Math.min(3, rows.length)));
      R.fill(C.panel); doc.rect(ml, R.y, cw, hh, "F");
      cols.forEach((c, i) => cell(c.label, i, R.y + 5.4, { size: 8.5, bold: true, color: C.muted }));
      R.y += hh;
    };
    const cell = (v, i, y, st) => {
      const c = cols[i], a = c.align || "start", wmax = ws[i] - pad * 2;
      const x = a === "start" ? R.sx(offs[i] + pad) : a === "end" ? R.sx(offs[i] + ws[i] - pad) : R.sx(offs[i] + ws[i] / 2);
      R.put(v, x, y, { ...st, align: a, maxW: wmax });
    };
    head();
    rows.forEach(r => {
      if (R.y + rh > BOTTOM) { R.page(); head(); }
      r.forEach((v, i) => {
        const o = v && typeof v === "object" ? v : { text: v };
        cell(o.text ?? "-", i, R.y + 5.2, { size, bold: !!o.bold, color: o.color || C.body });
      });
      R.y += rh;
      R.stroke(C.rule); doc.setLineWidth(0.2); doc.line(ml, R.y, W - ml, R.y);
    });
    R.y += 4;
  };

  /** Horizontal bars. rows: [{label, frac 0..1, value, color}] */
  R.bars = rows => {
    const labW = cw * 0.34, valW = 22, barW = cw - labW - valW - 4, rh = 8.5;
    rows.forEach(r => {
      R.need(rh);
      R.put(r.label, R.sx(0), R.y + 5.6, { size: 9.5, color: C.ink, maxW: labW - 2 });
      const bx = R.bx(labW, barW);
      R.fill(C.rule); doc.roundedRect(bx, R.y + 2.6, barW, 3.6, 1.2, 1.2, "F");
      const f = Math.max(0, Math.min(1, r.frac || 0));
      if (f > 0) {
        R.fill(r.color || C.brand);
        const fw = Math.max(barW * f, 2);
        doc.roundedRect(ar ? bx + barW - fw : bx, R.y + 2.6, fw, 3.6, 1.2, 1.2, "F");
      }
      R.put(r.value, R.sx(cw), R.y + 5.6, { size: 9.5, bold: true, color: r.valueColor || C.ink, align: "end" });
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
      if (w > 0.2) { R.fill(p.color); doc.rect(x, R.y, w, 5, "F"); x += w; }
    });
    R.y += 10;
    const colW = cw / parts.length;
    parts.forEach((p, i) => {
      R.fill(p.color); doc.circle(ar ? R.sx(i * colW) - 1.3 : R.sx(i * colW) + 1.3, R.y - 1.2, 1.3, "F");
      R.put(p.label, R.sx(i * colW + 4), R.y, { size: 9, color: C.body, maxW: colW - 6 });
    });
    R.y += 6;
  };

  /**
   * Line chart on a fixed 0-100 scale, so a small wobble does not look like a
   * big swing. series: [{values, color, width, dots}]; marks: horizontal lines.
   */
  R.chart = (series, { h = 52, marks = [55, 70], xLabels = [], yLabel } = {}) => {
    R.need(h + 10);
    const x0 = ml + 9, x1 = W - ml - 2, y0 = R.y + 3, y1 = R.y + h - 7;
    const Y = v => y1 - (Math.max(0, Math.min(100, v)) / 100) * (y1 - y0);
    R.box(ml, R.y, cw, h, C.white, C.rule);
    [0, 50, 100].forEach(v => R.put(String(v), x0 - 2, Y(v) + 1.2, { size: 8, color: C.faint, align: "end" }));
    marks.forEach(v => {
      R.stroke(v >= 70 ? C.goodBar : C.fairBar); doc.setLineWidth(0.2);
      doc.setLineDashPattern([1, 1], 0); doc.line(x0, Y(v), x1, Y(v)); doc.setLineDashPattern([], 0);
      R.put(String(v), x0 + 1, Y(v) - 1, { size: 8, color: v >= 70 ? C.good : C.fair, align: "left" });
    });
    // `put` mirrors "start"; these labels are positioned in page space.
    const n = Math.max(...series.map(s => s.values.length), 1);
    const X = i => (n <= 1 ? (x0 + x1) / 2 : x0 + (i / (n - 1)) * (x1 - x0));
    series.forEach(s => {
      const pts = s.values.map((v, i) => (ok(v) ? [X(i), Y(v)] : null));
      R.stroke(s.color || C.brand); doc.setLineWidth(s.width || 0.7);
      for (let i = 1; i < pts.length; i++) if (pts[i] && pts[i - 1]) doc.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      if (s.dots || pts.filter(Boolean).length === 1) {
        pts.forEach(p => { if (p) { R.fill(s.color || C.brand); doc.circle(p[0], p[1], s.dotR || 0.9, "F"); } });
      }
    });
    if (xLabels.length) {
      const k = xLabels.length;
      xLabels.forEach((t, i) => {
        const x = k === 1 ? (x0 + x1) / 2 : x0 + (i / (k - 1)) * (x1 - x0);
        doc.setFont(ar ? "cairo" : "helvetica", "normal"); doc.setFontSize(8); R.color(C.muted);
        doc.text(R.clean(t), x, y1 + 4.6, { align: i === 0 ? "left" : i === k - 1 ? "right" : "center" });
      });
    }
    R.y += h + 2;
    if (yLabel) { R.put(yLabel, R.sx(0), R.y + 2, { size: 8, color: C.muted }); R.y += 5; }
    R.y += 2;
  };

  /** Columns, one per item, coloured by score. items: [{label, value}] */
  R.columns = (items, { h = 46 } = {}) => {
    R.need(h + 6);
    R.box(ml, R.y, cw, h, C.white, C.rule);
    const n = items.length, slot = (cw - 8) / n, bw = Math.min(12, slot * 0.55);
    const base = R.y + h - 9, top = R.y + 8;
    const seq = ar ? [...items].reverse() : items;
    seq.forEach((it, i) => {
      const cx = ml + 4 + slot * i + slot / 2;
      if (ok(it.value)) {
        const bh = Math.max(1, (it.value / 100) * (base - top));
        R.fill(scoreBar(it.value)); doc.rect(cx - bw / 2, base - bh, bw, bh, "F");
        R.put(String(Math.round(it.value)), cx, base - bh - 1.5, { size: 8.5, bold: true, color: C.ink, align: "center" });
      } else {
        R.put("-", cx, base - 2, { size: 9, color: C.faint, align: "center" });
      }
      R.put(it.label, cx, base + 5, { size: 8.5, color: C.muted, align: "center", maxW: slot - 1 });
    });
    R.y += h + 5;
  };

  /** Tinted box with an optional bold first line. tone: info | good | fair | low */
  R.note = (text, { title: t, tone = "info" } = {}) => {
    const fill = { info: C.brandSoft, good: C.goodSoft, fair: C.fairSoft, low: C.lowSoft }[tone] || C.brandSoft;
    const bar  = { info: C.brand, good: C.goodBar, fair: C.fairBar, low: C.lowBar }[tone] || C.brand;
    const lines = R.wrap(text, cw - 12, 9.5);
    const lh = R.lh(9.5), h = 7 + (t ? 6 : 0) + lines.length * lh;
    R.need(h + 3);
    R.box(ml, R.y, cw, h, fill, null);
    R.fill(bar); doc.rect(ar ? W - ml - 1.4 : ml, R.y, 1.4, h, "F");
    let yy = R.y + 6;
    if (t) { R.put(t, R.sx(6), yy, { size: 10, bold: true, color: C.ink, maxW: cw - 12 }); yy += 6; }
    lines.forEach(l => { R.put(l, R.sx(6), yy, { size: 9.5, color: C.body }); yy += lh; });
    R.y += h + 4;
  };

  /** Pictures in a row with a caption under each. items: [{img, caption}] */
  R.pictures = items => {
    const n = items.length, gap = 5, w = (cw - gap * (n - 1)) / n, h = w * 0.75;
    R.need(h + 10);
    items.forEach((it, i) => {
      const x = R.bx(i * (w + gap), w);
      try { doc.addImage(it.img, "JPEG", x, R.y, w, h); }
      catch { R.box(x, R.y, w, h, C.panel); }
      R.stroke(C.rule); doc.setLineWidth(0.25); doc.rect(x, R.y, w, h, "S");
      R.put(it.caption, ar ? x + w : x, R.y + h + 5, { size: 9, color: C.body, maxW: w });
    });
    R.y += h + 9;
  };

  /** Lines to write on: labels under each line. */
  R.writeLines = (labels, { boxLabel } = {}) => {
    R.need(48);
    if (boxLabel) {
      R.put(boxLabel, R.sx(0), R.y + 3, { size: 9, color: C.muted });
      R.y += 5;
      R.box(ml, R.y, cw, 24, C.white, C.rule);
      R.y += 30;
    }
    const n = labels.length, gap = 10, w = (cw - gap * (n - 1)) / n;
    labels.forEach((l, i) => {
      const x = R.bx(i * (w + gap), w);
      R.stroke(C.faint); doc.setLineWidth(0.25); doc.line(x, R.y + 6, x + w, R.y + 6);
      R.put(l, ar ? x + w : x, R.y + 10.5, { size: 8.5, color: C.muted });
    });
    R.y += 16;
  };

  /** Header and footer on every page, then save. Returns the file name. */
  R.finish = async (name, { footerNote } = {}) => {
    const n = doc.getNumberOfPages();
    const made = fmtDate(new Date(), ar);
    for (let p = 1; p <= n; p++) {
      doc.setPage(p);
      const lx = ar ? W - ml - 8 : ml;
      if (_logo) { try { doc.addImage(_logo, "PNG", lx, 9, 8, 8); } catch { /* text only */ } }
      R.put("Posmoz", ar ? W - ml - 10 : ml + 10, 14.6, { size: 11, bold: true, color: C.ink });
      R.put(R.short, R.sx(cw), 14.6, { size: 9, color: C.muted, align: "end", maxW: cw - 40 });
      R.hline(19.5);
      R.hline(H - 15);
      R.put(footerNote || (ar ? "Posmoz · ليس تشخيصاً طبياً" : "Posmoz · Not a medical diagnosis"), R.sx(0), H - 9.5, { size: 8, color: C.muted, maxW: cw - 45 });
      R.put(ar ? `صفحة ${p} من ${n} · ${made}` : `Page ${p} of ${n} · ${made}`, R.sx(cw), H - 9.5, { size: 8, color: C.muted, align: "end" });
    }
    await doc.save(name, { returnPromise: true });
    return name;
  };

  return R;
}
