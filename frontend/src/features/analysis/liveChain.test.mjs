/**
 * The live chain end to end, without a camera: synthetic person → real engine
 * (analyzeMP) → deviation tracker → region scores → live monitoring state.
 * Each step uses the same modules the live page uses. This checks that they are
 * connected and agree with each other; it says nothing about accuracy on real people.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMP, resetProportions } from "./postureEngine.js";
import { renderSubject } from "./syntheticSubject.mjs";
import { createDeviationTracker } from "./deviationTracker.js";
import { regionScores } from "./regionScores.js";
import { deriveMonitoringState, readingsAreLive } from "./monitoringState.js";
import { createPostureStateMachine } from "./postureState.js";

const W = 1280, H = 720, STEP = 200; // 5 analyses a second, the live page's slow end

function session(phases, camera = {}) {
  resetProportions();
  let now = Date.now();
  const tracker = createDeviationTracker();
  const sm = createPostureStateMachine();
  const events = [];
  let last = null, posture = "good", lastLms = null;
  for (const { pose, ms, hide } of phases) {
    for (let t = 0; t < ms; t += STEP) {
      now += STEP;
      analyzeMP.__testNowMs = now;
      const lms = renderSubject(pose, {}, camera);
      const r = analyzeMP(hide ? lms.map(p => ({ ...p, visibility: 0 })) : lms, W, H, "front");
      if (r?.overall != null) posture = sm.update(now, r.overall).state;
      const out = tracker.update(now, r?.metrics);
      events.push(...out.events);
      last = r; lastLms = lms;
    }
  }
  analyzeMP.__testNowMs = null;
  // the live page passes landmarks with the result (App.jsx analyzeMP wrapper); do the same
  return { last: last && { ...last, lms: lastLms }, events, tracker, posture };
}

const HIPS_IN_SHOT = { distCm: 140 };

test("a side lean held for over a minute becomes a sustained trunk deviation, then recovers", () => {
  const { events, tracker } = session([
    { pose: {}, ms: 20000 },
    { pose: { lateralLeanDeg: 15 }, ms: 75000 },
    { pose: {}, ms: 10000 },
  ], HIPS_IN_SHOT);
  const sustained = events.filter(e => e.type === "sustained").map(e => e.key);
  assert.ok(sustained.includes("spine_lean"), `sustained: ${sustained}`);
  const rec = events.find(e => e.type === "recovered" && e.key === "spine_lean");
  assert.ok(rec && rec.phase === "sustained", JSON.stringify(rec));
  assert.ok(tracker.summary().spine_lean.deviatedMs >= 60000);
});

test("a neutral session produces no sustained deviation and every scored region reads normal", () => {
  const { events, last } = session([{ pose: {}, ms: 30000 }]);
  assert.equal(events.filter(e => e.type === "sustained").length, 0);
  const rs = regionScores(last, W, H);
  for (const [k, r] of Object.entries(rs.regions)) {
    if (r.status === "measured") assert.equal(r.severity, "normal", `${k}: ${r.worst}`);
  }
});

test("the region panel names the trunk while the person leans sideways, when the hips are in view", () => {
  const { last } = session([{ pose: {}, ms: 20000 }, { pose: { lateralLeanDeg: 15 }, ms: 10000 }], HIPS_IN_SHOT);
  const rs = regionScores(last, W, H);
  assert.equal(rs.regions.trunk.status, "measured");
  assert.notEqual(rs.regions.trunk.severity, "normal");
  assert.equal(rs.regions.trunk.worst, "spine_lean");
  assert.equal(rs.regions.pelvis.status, "indicator");
});

test("at desk distance the hips are out of frame: trunk and pelvis say not measurable, no number", () => {
  const { last } = session([{ pose: {}, ms: 20000 }, { pose: { lateralLeanDeg: 15 }, ms: 10000 }]);
  const rs = regionScores(last, W, H);
  assert.equal(rs.regions.trunk.status, "insufficient_data");
  assert.equal(rs.regions.trunk.score, null);
  assert.equal(rs.regions.pelvis.status, "insufficient_data");
  assert.ok(rs.notMeasurable.includes("spine_lean"));
  // the lean still shows where it can be seen: the shoulder line
  assert.notEqual(rs.regions.shoulders.severity, "normal");
});

test("losing the person never shows as a posture alert", () => {
  const { last } = session([{ pose: {}, ms: 10000 }, { pose: {}, ms: 3000, hide: true }]);
  assert.equal(last?.overall ?? null, null);
  const s = deriveMonitoringState({ cameraStatus: "ready", modelStatus: "ready", active: true,
    qualityReason: last?.qualityReason || "no_body", analysisAgeMs: 100, posture: "bad" });
  assert.equal(s.state, "TRACKING_UNRELIABLE");
  assert.equal(readingsAreLive(s), false);
});
