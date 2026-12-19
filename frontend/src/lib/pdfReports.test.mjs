/**
 * The report's metric plumbing.
 *
 * Two failures, both invisible from the inside: keys the engine has never
 * emitted, and metrics the engine explicitly marked unmeasurable — each
 * falling through to a `?? 100` / `?? 70` default and printing as a good
 * reading on a document a user may hand to a physiotherapist.
 *
 *   node src/lib/pdfReports.test.mjs
 */
import { _metricScore } from "./pdfReports.js";
import { ZONE_METRICS } from "./clinicalMetrics.js";
import { analyzeMP, resetProportions } from "../features/analysis/postureEngine.js";
import { renderSubject } from "../features/analysis/syntheticSubject.mjs";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0; const failures = [];
const check = (name, ok, detail = "") => {
  if (ok) pass++; else { fail++; failures.push(`${name}${detail ? " — " + detail : ""}`); }
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};

// A real engine result at the framing the product actually ships into.
resetProportions();
let live = null;
for (let i = 0; i < 170; i++) live = analyzeMP(renderSubject({}, {}, { distCm: 60 }), 1280, 720, "front");
const metrics = live.metrics;

console.log("\n══ PDF report — metric plumbing ══\n");

// 1. Every metric key the file mentions must exist in the engine's output.
{
  const src = readFileSync(new URL("./pdfReports.js", import.meta.url), "utf8");
  const engineKeys = new Set(Object.keys(metrics));
  // Zone keys come from the imported module, not from scraping this file.
  //
  // They used to be scraped with /const _ZONES = \{([\s\S]*?)\};/ against a
  // literal declared here. When _ZONES became `= ZONE_METRICS` (one shared
  // definition instead of three divergent ones) that regex stopped matching,
  // zoneKeys silently became [], and this check — the only automated defence
  // against phantom metric names in the zone map — kept printing "ok" while
  // testing nothing. Importing the actual object cannot go stale that way.
  const zoneKeys = Object.values(ZONE_METRICS).flat();
  const radarKeys = [...src.matchAll(/const met(?:Keys|K3)=\[([^\]]+)\]/g)]
    .flatMap(m => [...m[1].matchAll(/"([a-z_]+)"/g)].map(x => x[1]));
  const used = [...new Set([...zoneKeys, ...radarKeys])];
  // "yaw" is deliberate, not phantom: backend.py's analyze_front() (the
  // MediaPipe-load-failure fallback path, and the Enterprise API) emits the
  // same head-turn angle postureEngine.js calls "head_yaw" under this name
  // instead -- see ZONE_METRICS's own comment on it in clinicalMetrics.js.
  // This engine (postureEngine.js, what `metrics` above comes from) never
  // emits "yaw" itself, so it belongs in this allowlist, not in engineKeys.
  const BACKEND_ONLY_ALIASES = new Set(["yaw"]);
  const phantom = used.filter(k => !engineKeys.has(k) && !BACKEND_ONLY_ALIASES.has(k));
  check("Every key the zones and radars look up exists in the engine",
        phantom.length === 0,
        phantom.length ? `no such metric: ${phantom.join(", ")}` : `${used.length} keys checked`);
}

// 2. A metric the engine could not measure has no score, rather than a good one.
{
  const unmeasured = Object.entries(metrics)
    .filter(([, v]) => v && typeof v === "object" && v.reliable === false)
    .map(([k]) => k);
  check("This framing really does leave metrics unmeasured", unmeasured.length > 0,
        unmeasured.join(", "));
  const leaked = unmeasured.filter(k => _metricScore(metrics, k) !== null);
  check("An unmeasured metric returns no score", leaked.length === 0,
        leaked.length ? `still scored: ${leaked.join(", ")}` : "");
  // and the old behaviour, for the record
  const oldWay = k => (typeof metrics[k] === "number" ? metrics[k] : (metrics[k]?.score ?? 100));
  const inflated = unmeasured.filter(k => oldWay(k) >= 85);
  check("...where the shipped code scored them 85+", inflated.length === unmeasured.length,
        `${inflated.length}/${unmeasured.length} were reported as near-perfect`);
}

// 3. A key that does not exist is not a perfect score.
check("A key the engine never emits returns no score",
      _metricScore(metrics, "hip_angle") === null &&
      _metricScore(metrics, "spine_align") === null &&
      _metricScore(metrics, "trunk_lean") === null, "");

// 4. Measured metrics still come through untouched.
check("A measured metric still returns its score",
      _metricScore(metrics, "neck_lean") === metrics.neck_lean.score &&
      Number.isFinite(_metricScore(metrics, "head_tilt")), "");

// 5. The Posture DNA report builds with real-shaped sessions. A score passed
//    to jsPDF as a number ("66") threw and took the whole report down.
{
  const { jsPDF } = await import("jspdf");
  let saved = 0;
  const realSave = jsPDF.API.save;
  jsPDF.API.save = function () { saved++; return this; };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  const { generatePostureDNAReport } = await import("./pdfReports.js");
  const now = Date.now();
  const sessions = Array.from({ length: 24 }, (_, i) => ({
    id: "s" + i, uid: "u", avg_score: 50 + (i * 7) % 40, duration_s: 120 + i * 30,
    created_at: new Date(now - i * 2 * 86400000), camera_view: "front", setup_type: "laptop_desk",
  }));
  for (const lang of ["ar", "en"]) {
    let err = null;
    const before = saved;
    try { await generatePostureDNAReport({ sessions, profile: { name: "Test" }, user: { uid: "u" }, lang }); }
    catch (e) { err = e; }
    check(`Posture DNA report builds (${lang})`, !err && saved === before + 1, err ? err.message : "");
  }
  jsPDF.API.save = realSave; globalThis.fetch = realFetch;
}

// 6. Arabic: every isolated letter has a glyph, and mixed lines keep their order.
{
  const { jsPDF } = await import("jspdf");
  const { CAIRO_B64 } = await import("../assets/cairoFont.js");
  const { shapeArabic } = await import("./arabicShaper.js");
  const doc = new jsPDF();
  doc.addFileToVFS("C.ttf", CAIRO_B64); doc.addFont("C.ttf", "cairo", "normal"); doc.setFont("cairo", "normal");
  const iso = [0xFE8D, 0xFE93, 0xFE95, 0xFEA9, 0xFEAD, 0xFEED, 0xFEF1];
  // The font's own character map: a width check passes for a missing glyph.
  const cmap = doc.getFont().metadata?.cmap?.unicode?.codeMap || {};
  const bad = iso.filter(cp => !cmap[cp]);
  check("Cairo draws the isolated Arabic forms (alef, taa marbuta, dal...)", bad.length === 0,
        bad.length ? bad.map(c => c.toString(16)).join(", ") : "");
  const rtl = s => [...shapeArabic(s)].reverse().join("");
  check("A number keeps its space next to Arabic", /ﻣﻦ 001$/.test(rtl("النتيجة من 100")), rtl("النتيجة من 100"));
  check("Brackets are mirrored in Arabic", rtl("أمامية (للوقاية)").includes(")ﻟﻠﻮﻗﺎﻳﺔ("), rtl("أمامية (للوقاية)"));
  check("A Latin name stays in order", shapeArabic("الاسم Mohamed Yasser").includes("Mohamed Yasser"));
  check("A full stop after a number ends the Arabic sentence", shapeArabic("دوران الرأس 0°.").startsWith(".0°"), shapeArabic("دوران الرأس 0°."));
  const { arCount } = await import("./pdfReports.js");
  check("Arabic counts take the right noun form",
        arCount(1, "member") === "عضو واحد" && arCount(3, "member") === "3 أعضاء" && arCount(32, "day") === "32 يوماً" && arCount(100, "day") === "100 يوم",
        [arCount(1, "member"), arCount(3, "member"), arCount(32, "day"), arCount(100, "day")].join(" | "));
  check("A number in brackets after a number stays enclosed", shapeArabic("الجلسة 37 (81)").startsWith("(81) 37"), shapeArabic("الجلسة 37 (81)"));
  check("A decimal point stays inside the number", shapeArabic("تقدم 7.4 cm").includes("7.4 cm"));

  // jsPDF's own bidi pass must leave the shaped run as it is: it used to read
  // it as visual input and reverse it again, printing every Arabic line backwards.
  const { installArabicText } = await import("./arabicShaper.js");
  const seen = [];
  jsPDF.API.events.push(["postProcessText", a => { seen.push(a.text); }]);
  try {
    const d2 = new jsPDF();
    d2.addFileToVFS("C.ttf", CAIRO_B64); d2.addFont("C.ttf", "cairo", "normal"); d2.setFont("cairo", "normal");
    installArabicText(d2);
    const line = "جلوس على المكتب";
    d2.text(line, 100, 40, { align: "right" });
    let drawn = seen.pop();
    while (Array.isArray(drawn)) drawn = drawn[0];
    check("Arabic reaches the page in the shaped order, not reversed by jsPDF", drawn === shapeArabic(line),
          `${drawn} vs ${shapeArabic(line)}`);
  } finally { jsPDF.API.events.pop(); }
}

console.log(`\n${"─".repeat(58)}\n${pass} passed · ${fail} failed\n${"─".repeat(58)}`);
if (fail) { console.log("\nFailures:"); failures.forEach(f => console.log("  · " + f)); process.exit(1); }
