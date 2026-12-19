// ─────────────────────────────────────────────────────────────────────
// Self-contained Arabic reshaper for jsPDF
// ─────────────────────────────────────────────────────────────────────
// jsPDF 4.x's built-in Arabic processor mangles common strings — it drops
// the definite-article alef ("الشاشة" → "لشاشة") and breaks lam-alef and
// taa-marbuta sequences. Rather than rely on it, we pre-shape Arabic text
// into Unicode Presentation Forms (U+FE70…U+FEFF), lay it out in visual
// (right-to-left) order ourselves, and hand jsPDF the finished glyph run —
// which its processor then leaves untouched.
//
// Scope: designed for the short labels/sentences used in the PDF reports
// (Arabic runs, optionally mixed with digits / latin / punctuation). It is
// a pragmatic bidi, not a full UAX#9 implementation: it shapes Arabic runs,
// reverses their visual order, and keeps neutral/latin runs in place.

// base letter → [isolated, final, initial, medial]
const FORMS = {
  0x0621: [0xFE80, 0xFE80, 0xFE80, 0xFE80], // ء hamza (non-joining)
  0x0622: [0xFE81, 0xFE82, 0xFE81, 0xFE82], // آ alef madda
  0x0623: [0xFE83, 0xFE84, 0xFE83, 0xFE84], // أ alef hamza above
  0x0624: [0xFE85, 0xFE86, 0xFE85, 0xFE86], // ؤ waw hamza
  0x0625: [0xFE87, 0xFE88, 0xFE87, 0xFE88], // إ alef hamza below
  0x0626: [0xFE89, 0xFE8A, 0xFE8B, 0xFE8C], // ئ yaa hamza
  0x0627: [0xFE8D, 0xFE8E, 0xFE8D, 0xFE8E], // ا alef
  0x0628: [0xFE8F, 0xFE90, 0xFE91, 0xFE92], // ب baa
  0x0629: [0xFE93, 0xFE94, 0xFE93, 0xFE94], // ة taa marbuta
  0x062A: [0xFE95, 0xFE96, 0xFE97, 0xFE98], // ت taa
  0x062B: [0xFE99, 0xFE9A, 0xFE9B, 0xFE9C], // ث thaa
  0x062C: [0xFE9D, 0xFE9E, 0xFE9F, 0xFEA0], // ج jeem
  0x062D: [0xFEA1, 0xFEA2, 0xFEA3, 0xFEA4], // ح haa
  0x062E: [0xFEA5, 0xFEA6, 0xFEA7, 0xFEA8], // خ khaa
  0x062F: [0xFEA9, 0xFEAA, 0xFEA9, 0xFEAA], // د dal
  0x0630: [0xFEAB, 0xFEAC, 0xFEAB, 0xFEAC], // ذ thal
  0x0631: [0xFEAD, 0xFEAE, 0xFEAD, 0xFEAE], // ر raa
  0x0632: [0xFEAF, 0xFEB0, 0xFEAF, 0xFEB0], // ز zay
  0x0633: [0xFEB1, 0xFEB2, 0xFEB3, 0xFEB4], // س seen
  0x0634: [0xFEB5, 0xFEB6, 0xFEB7, 0xFEB8], // ش sheen
  0x0635: [0xFEB9, 0xFEBA, 0xFEBB, 0xFEBC], // ص sad
  0x0636: [0xFEBD, 0xFEBE, 0xFEBF, 0xFEC0], // ض dad
  0x0637: [0xFEC1, 0xFEC2, 0xFEC3, 0xFEC4], // ط tah
  0x0638: [0xFEC5, 0xFEC6, 0xFEC7, 0xFEC8], // ظ zah
  0x0639: [0xFEC9, 0xFECA, 0xFECB, 0xFECC], // ع ain
  0x063A: [0xFECD, 0xFECE, 0xFECF, 0xFED0], // غ ghain
  0x0641: [0xFED1, 0xFED2, 0xFED3, 0xFED4], // ف faa
  0x0642: [0xFED5, 0xFED6, 0xFED7, 0xFED8], // ق qaf
  0x0643: [0xFED9, 0xFEDA, 0xFEDB, 0xFEDC], // ك kaf
  0x0644: [0xFEDD, 0xFEDE, 0xFEDF, 0xFEE0], // ل lam
  0x0645: [0xFEE1, 0xFEE2, 0xFEE3, 0xFEE4], // م meem
  0x0646: [0xFEE5, 0xFEE6, 0xFEE7, 0xFEE8], // ن noon
  0x0647: [0xFEE9, 0xFEEA, 0xFEEB, 0xFEEC], // ه haa
  0x0648: [0xFEED, 0xFEEE, 0xFEED, 0xFEEE], // و waw
  0x0649: [0xFEEF, 0xFEF0, 0xFEEF, 0xFEF0], // ى alef maksura
  0x064A: [0xFEF1, 0xFEF2, 0xFEF3, 0xFEF4], // ي yaa
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // ـ tatweel
};

// Letters that connect to the following letter (can take initial/medial forms).
const DUAL = new Set([
  0x0626,0x0628,0x062A,0x062B,0x062C,0x062D,0x062E,0x0633,0x0634,0x0635,0x0636,
  0x0637,0x0638,0x0639,0x063A,0x0641,0x0642,0x0643,0x0644,0x0645,0x0646,0x0647,
  0x0649,0x064A,0x0640,
]);

// Lam-alef ligatures: [lam+alef base] → [isolated, final]
const LAM_ALEF = {
  0x0622: [0xFEF5, 0xFEF6], // lam + alef madda
  0x0623: [0xFEF7, 0xFEF8], // lam + alef hamza above
  0x0625: [0xFEF9, 0xFEFA], // lam + alef hamza below
  0x0627: [0xFEFB, 0xFEFC], // lam + alef
};

const isArabicLetter = cp => FORMS[cp] !== undefined;
const isDiacritic    = cp => (cp >= 0x064B && cp <= 0x065F) || cp === 0x0670 || (cp >= 0x06D6 && cp <= 0x06ED);
const isArabicChar   = cp => isArabicLetter(cp) || isDiacritic(cp) || cp === 0x0640;

export function hasArabic(str) {
  if (!str) return false;
  for (const ch of String(str)) { const c = ch.codePointAt(0); if (c >= 0x0600 && c <= 0x06FF) return true; }
  return false;
}

// Shape one pure-Arabic run into visual-order presentation forms.
function shapeRun(chars) {
  // chars: array of code points (logical order), Arabic letters + diacritics
  // Step 1: strip diacritics into "attach to previous letter" (we drop them
  // for layout simplicity — Cairo renders base letters cleanly; diacritics in
  // these short labels are cosmetic and jsPDF positions them poorly anyway).
  const letters = chars.filter(cp => !isDiacritic(cp));

  const out = [];
  for (let i = 0; i < letters.length; i++) {
    const cp = letters[i];
    // lam-alef ligature
    if (cp === 0x0644 && i + 1 < letters.length && LAM_ALEF[letters[i + 1]]) {
      const prev = letters[i - 1];
      const connectsBefore = prev !== undefined && DUAL.has(prev);
      out.push(LAM_ALEF[letters[i + 1]][connectsBefore ? 1 : 0]);
      i++; // consume alef
      continue;
    }
    const form = FORMS[cp];
    if (!form) { out.push(cp); continue; }
    const prev = letters[i - 1];
    const next = letters[i + 1];
    // prev must be a dual-joining letter (and not have been a lam-alef alef)
    const joinBefore = prev !== undefined && DUAL.has(prev);
    const joinAfter  = next !== undefined && isArabicLetter(next) && DUAL.has(cp);
    let g;
    if (joinBefore && joinAfter) g = form[3];      // medial
    else if (joinBefore)         g = form[1];      // final
    else if (joinAfter)          g = form[2];      // initial
    else                         g = form[0];      // isolated
    out.push(g);
  }
  out.reverse(); // logical → visual (RTL)
  return out;
}

// Reshape a full string for a right-to-left line.
//
// A small bidi pass for one RTL paragraph (UAX#9 in spirit, not in full):
//   - Arabic runs are shaped into presentation forms.
//   - Latin letters and digits are strong left-to-right; a sign or separator
//     touching them ("-7", "40%", "01:35", "4.2cm") travels with them, and a
//     space between two left-to-right words keeps "Mohamed Yasser" in order.
//   - Every other neutral (spaces, brackets, "·", "،") takes the paragraph
//     direction, so it is reversed with the Arabic and brackets are mirrored.
// The old version kept whole non-Arabic runs in place, which put the space on
// the wrong side of a number ("100من") and printed "(للوقاية)" as ")للوقاية(".
const MIRROR = { 0x28: 0x29, 0x29: 0x28, 0x5B: 0x5D, 0x5D: 0x5B, 0x7B: 0x7D, 0x7D: 0x7B, 0x3C: 0x3E, 0x3E: 0x3C };
const isLtrStrong = cp => (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A) || (cp >= 0xC0 && cp <= 0x24F);
const JOINS_LTR = new Set([0x25, 0x2B, 0x2D, 0xB0, 0x27, 0x40, 0x5F, 0x26]); // % + - ° ' @ _ & join a touching left-to-right character
// Separators join only when they sit between two left-to-right characters
// ("4.2", "01:35", "1,200", "50/100"); a full stop after a number at the end
// of an Arabic sentence belongs to the sentence ("دوران الرأس 0°.").
const SEPARATORS = new Set([0x2E, 0x2C, 0x3A, 0x2F]); // . , : /

export function shapeArabic(input) {
  const str = String(input);
  if (!hasArabic(str)) return str;
  const cps = Array.from(str, ch => ch.codePointAt(0));

  // 1. Shape each Arabic run in logical order; mark every unit R or L or N.
  const units = []; // { cps:[...], dir:"R"|"L"|"N" }
  for (let i = 0; i < cps.length;) {
    if (isArabicChar(cps[i])) {
      let j = i; while (j < cps.length && isArabicChar(cps[j])) j++;
      const visual = shapeRun(cps.slice(i, j));          // visual order
      units.push({ cps: visual.reverse(), dir: "R" });   // back to logical
      i = j;
    } else {
      const cp = cps[i];
      units.push({ cps: [cp], dir: isLtrStrong(cp) ? "L" : (cp >= 0x0600 && cp <= 0x06FF ? "R" : "N") });
      i++;
    }
  }
  // 2. Signs touching a left-to-right character join it.
  for (let pass = 0; pass < 2; pass++) {
    units.forEach((u, k) => {
      if (u.dir !== "N") return;
      if (JOINS_LTR.has(u.cps[0]) && (units[k - 1]?.dir === "L" || units[k + 1]?.dir === "L")) u.dir = "L";
      else if (SEPARATORS.has(u.cps[0]) && units[k - 1]?.dir === "L" && units[k + 1]?.dir === "L") u.dir = "L";
    });
  }
  // 3a. A bracket pair takes one direction for both halves: left-to-right only
  // when the text on both sides of the pair is left-to-right ("Ali (PT) Ahmed"),
  // otherwise the paragraph's ("الجلسة 37 (81)"). Without this the opening
  // bracket went with the number before it and the pair came out split.
  const OPEN = { 0x28: 0x29, 0x5B: 0x5D, 0x7B: 0x7D };
  const stack = [];
  units.forEach((u, k) => {
    const c = u.cps.length === 1 ? u.cps[0] : null;
    if (u.dir !== "N" || c == null) return;
    if (OPEN[c]) stack.push(k);
    else if (stack.length && OPEN[units[stack[stack.length - 1]].cps[0]] === c) {
      const a = stack.pop();
      let before = a - 1; while (before >= 0 && units[before].dir === "N") before--;
      let after = k + 1; while (after < units.length && units[after].dir === "N") after++;
      const dir = units[before]?.dir === "L" && units[after]?.dir === "L" ? "L" : "R";
      units[a].dir = dir; units[k].dir = dir; units[a].fixed = units[k].fixed = true;
    }
  });
  // 3. Neutrals between two left-to-right units are left-to-right; the rest are RTL.
  for (let k = 0; k < units.length; k++) {
    if (units[k].dir !== "N") continue;
    let a = k; while (a >= 0 && units[a].dir === "N") a--;
    let b = k; while (b < units.length && units[b].dir === "N") b++;
    // A fixed bracket counts as a strong character for the neutrals next to it.
    const bracketR = (units[a]?.fixed && units[a].dir === "R") || (units[b]?.fixed && units[b].dir === "R");
    const dir = !bracketR && units[a]?.dir === "L" && units[b]?.dir === "L" ? "L" : "R";
    for (let m = k; m < b; m++) units[m].dir = dir;
    k = b - 1;
  }
  // 4. Visual order: reverse everything, then put each left-to-right stretch back.
  const vis = [...units].reverse();
  const out = [];
  for (let k = 0; k < vis.length;) {
    if (vis[k].dir === "L") {
      let j = k; while (j < vis.length && vis[j].dir === "L") j++;
      for (let m = j - 1; m >= k; m--) out.push(...vis[m].cps);
      k = j;
    } else {
      const u = vis[k];
      if (u.cps.length === 1 && MIRROR[u.cps[0]]) out.push(MIRROR[u.cps[0]]);
      else out.push(...[...u.cps].reverse());
      k++;
    }
  }
  return String.fromCodePoint(...out);
}

// Install a wrapper on a jsPDF doc so every doc.text() call auto-reshapes
// Arabic. Idempotent per doc. Presentation-form output is left untouched by
// jsPDF's own processor, so no double-shaping occurs.
export function installArabicText(doc) {
  if (!doc || doc.__arShaped) return doc;
  const orig = doc.text.bind(doc);
  doc.text = function (text, x, y, options, ...rest) {
    let t = text;
    if (typeof t === "string") t = shapeArabic(t);
    else if (Array.isArray(t)) t = t.map(s => (typeof s === "string" ? shapeArabic(s) : s));
    // Neutralise jsPDF's own RTL/arabic handling — we already produced visual order.
    // jsPDF runs every string through its bidi engine, which by default reads
    // the input as visual and rewrites it in logical order: that reversed our
    // already-visual Arabic a second time and printed every line backwards.
    // Telling it input and output are both visual leaves the run as we built it.
    const opts = { ...(options && typeof options === "object" ? options : {}), isInputVisual: true, isOutputVisual: true };
    return orig(t, x, y, opts, ...rest);
  };
  doc.__arShaped = true;
  return doc;
}
