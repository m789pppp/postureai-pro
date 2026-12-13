import test from "node:test";
import assert from "node:assert/strict";
import { createDeviationTracker, phaseOf, DEFAULT_TIMING } from "./deviationTracker.js";

const M = (severity, extra = {}) => ({ neck_lean: { severity, reliable: true, ...extra } });
const run = (tr, from, to, metrics, step = 200, ctx) => { let out; for (let t = from; t <= to; t += step) out = tr.update(t, metrics, ctx); return out; };

test("phases follow the episode's own duration", () => {
  assert.equal(phaseOf(1000), "brief");
  assert.equal(phaseOf(10000), "temporary");
  assert.equal(phaseOf(DEFAULT_TIMING.sustainedMs), "sustained");
});

test("a brief movement is neither counted nor announced", () => {
  const tr = createDeviationTracker({}, ["neck_lean"]);
  run(tr, 0, 1000, M("normal"));
  run(tr, 1200, 2400, M("moderate"));
  const out = run(tr, 2600, 7000, M("normal"));
  assert.deepEqual(out.events, []);
  assert.equal(tr.summary().neck_lean.episodes, 0);
});

test("a deviation held for a minute is announced once as sustained, then recovery is reported", () => {
  const tr = createDeviationTracker({}, ["neck_lean"]);
  run(tr, 0, 1000, M("normal"));
  const seen = [];
  for (let t = 1200; t <= 70000; t += 200) seen.push(...tr.update(t, M("moderate")).events);
  assert.equal(seen.filter(e => e.type === "sustained").length, 1);
  assert.equal(tr.active()[0].phase, "sustained");
  const rec = [];
  for (let t = 70200; t <= 75000; t += 200) rec.push(...tr.update(t, M("normal")).events);
  assert.equal(rec.length, 1);
  assert.equal(rec[0].type, "recovered");
  assert.equal(rec[0].phase, "sustained");
  const s = tr.summary().neck_lean;
  assert.ok(s.deviatedMs > 68000 && s.deviatedMs < 70000, String(s.deviatedMs));
  assert.equal(s.sustainedEpisodes, 1);
});

test("unreliable frames pause the clock instead of counting as posture", () => {
  const tr = createDeviationTracker({}, ["neck_lean"]);
  run(tr, 0, 10000, M("mild"));
  run(tr, 10200, 12000, { neck_lean: { severity: "mild", reliable: false } }); // 1.8 s gap < gapMs
  run(tr, 12200, 20000, M("mild"));
  const d = tr.active()[0].durationMs;
  assert.ok(d >= 17000 && d <= 18000, String(d)); // 10 s + 7.8 s; the 2.2 s gap is not counted
});

test("a long tracking loss closes the episode as lost, not recovered", () => {
  const tr = createDeviationTracker({}, ["neck_lean"]);
  run(tr, 0, 8000, M("severe"));
  const out = run(tr, 8200, 14000, { neck_lean: { reliable: false } });
  const all = [...out.events];
  assert.equal(tr.active().length, 0);
  assert.equal(tr.summary().neck_lean.episodes, 1);
  assert.ok(all.every(e => e.type !== "recovered"));
});

test("camera movement does not count as posture", () => {
  const tr = createDeviationTracker({}, ["neck_lean"]);
  run(tr, 0, 30000, M("severe"), 200, { cameraMoved: true });
  assert.equal(tr.active().length, 0);
  assert.equal(tr.summary().neck_lean.reliableMs, 0);
});
