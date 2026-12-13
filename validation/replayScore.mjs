#!/usr/bin/env node
// Replays a Posmoz research recording through score v2.
//   node validation/replayScore.mjs "Posmoz recording 2026-12-01 10-30.json" [--json]
// The recording holds measurement values only (no images). Use it to check a change
// to the scorer against real sessions before shipping it.
import fs from "node:fs";
import { createScoreV2, SCORE_VERSION } from "../frontend/src/features/analysis/scoreV2.js";
import { makeMeasurement, MEASUREMENTS } from "../frontend/src/features/analysis/measurementContract.js";

export function replay(rec, opts = {}) {
  const s = createScoreV2(opts);
  let agree = 0, compared = 0, last;
  for (const f of rec.frames || []) {
    const ms = {};
    for (const [k, v] of Object.entries(f.m || {})) {
      if (!MEASUREMENTS[k]) continue;
      // the head flexion reference decides its bands (scoreV2.classifyFrame); recordings made
      // before it was stored count as "neutral", the reference used without a desk reading
      ms[k] = makeMeasurement(k, v, { confidence: v == null ? 0 : 1, reliable: v != null, ref: f.r?.[k] ?? "neutral" });
    }
    last = s.update(f.t, ms);
    if (f.zone && last.zone) { compared++; if (f.zone === last.zone) agree++; }
  }
  return { scoreVersion: SCORE_VERSION, recordedWith: rec.scoreVersion ?? null, frames: rec.frames?.length ?? 0,
    zoneAgreement: compared ? Math.round((agree / compared) * 1000) / 10 : null, result: last ?? s.snapshot() };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error("usage: node validation/replayScore.mjs <recording.json> [--json]"); process.exit(1); }
  const out = replay(JSON.parse(fs.readFileSync(file, "utf8")));
  if (process.argv.includes("--json")) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }
  const r = out.result;
  console.log(`frames ${out.frames} · scorer ${out.scoreVersion} (recorded with ${out.recordedWith ?? "?"})`);
  console.log(`session score ${r.sessionScore ?? (r.insufficient ? "insufficient data" : "—")} · valid ${Math.round(r.validShare * 100)}%`);
  console.log(`zones green ${Math.round(r.shares.green * 100)}% · yellow ${Math.round(r.shares.yellow * 100)}% · red ${Math.round(r.shares.red * 100)}%`);
  console.log(`longest hold ${r.longestHoldSec}s · eye score ${r.eyeScore ?? "—"} · zone agreement with recording ${out.zoneAgreement ?? "—"}%`);
}
