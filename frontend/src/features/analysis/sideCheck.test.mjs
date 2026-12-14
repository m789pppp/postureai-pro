import test from "node:test";
import assert from "node:assert/strict";
import { cvaDeg, roundDeg, initialPoints, backEdge, makeTrial, sideTrialsToCsv, nextTrialNo, photoName, SIDE_METRIC } from "./sideCheck.js";
import { parseCsv, loadRows, analyse } from "../../../../validation/analyze.mjs";

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("CVA matches the textbook geometry", () => {
  near(cvaDeg({ x: 200, y: 100 }, { x: 100, y: 200 }), 45);
  near(cvaDeg({ x: 130, y: 160 }, { x: 100, y: 200 }), Math.atan2(40, 30) * 180 / Math.PI); // 3-4-5: 53.13°
  near(cvaDeg({ x: 100, y: 100 }, { x: 100, y: 200 }), 90);
});

test("CVA is the same facing left or right", () => {
  near(cvaDeg({ x: 160, y: 150 }, { x: 100, y: 200 }), cvaDeg({ x: 40, y: 150 }, { x: 100, y: 200 }));
});

test("CVA is negative when the tragus is below C7, null without two points", () => {
  assert.ok(cvaDeg({ x: 200, y: 220 }, { x: 100, y: 200 }) < 0);
  assert.equal(cvaDeg(null, { x: 1, y: 1 }), null);
  assert.equal(cvaDeg({ x: 5, y: 5 }, { x: 5, y: 5 }), null);
});

test("rounding keeps one decimal like Kinovea", () => {
  assert.equal(roundDeg(48.26), 48.3);
  assert.equal(roundDeg(null), null);
});

// A person facing right in a 1000 x 1000 photo: ear at (500, 300), shoulder at (480, 500).
function sideLandmarks({ facing = 1, farShoulderDx = 0.01, earVis = 0.9 } = {}) {
  const lms = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }));
  const fx = x => (facing === 1 ? x : 1 - x);
  lms[0] = { x: fx(0.56), y: 0.31, visibility: 0.9 };            // nose, in front of the ear
  lms[7] = { x: fx(0.50), y: 0.30, visibility: earVis };          // left ear, camera side
  lms[8] = { x: fx(0.51), y: 0.30, visibility: 0.2 };
  lms[11] = { x: fx(0.48), y: 0.50, visibility: 0.9 };
  lms[12] = { x: fx(0.48 + farShoulderDx), y: 0.50, visibility: 0.3 };
  return lms;
}

test("starting points: tragus on the visible ear, C7 behind and above the shoulder", () => {
  const p = initialPoints(sideLandmarks(), 1000, 1000);
  assert.equal(p.facing, 1);
  assert.deepEqual(p.tragus, { x: 500, y: 300 });
  assert.ok(p.c7.x < 480, "C7 should be behind the shoulder");
  assert.ok(p.c7.y < 500 && p.c7.y > 300, "C7 between ear and shoulder height");
  assert.equal(p.ok, true);
});

test("starting points mirror for a person facing left", () => {
  const r = initialPoints(sideLandmarks({ facing: 1 }), 1000, 1000);
  const l = initialPoints(sideLandmarks({ facing: -1 }), 1000, 1000);
  assert.equal(l.facing, -1);
  near(l.c7.x, 1000 - r.c7.x, 1e-6);
  near(cvaDeg(l.tragus, l.c7), cvaDeg(r.tragus, r.c7), 1e-9);
});

test("a front-on photo fails the side-on check, a hidden ear fails visibility", () => {
  assert.equal(initialPoints(sideLandmarks({ farShoulderDx: 0.25 }), 1000, 1000).checks.find(c => c.id === "side_on").ok, false);
  assert.equal(initialPoints(sideLandmarks({ earVis: 0.2 }), 1000, 1000).checks.find(c => c.id === "ear_visible").ok, false);
});

test("the mask moves C7 to the back of the neck", () => {
  const W = 100, H = 100, data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 30; x < 60; x++) data[y * W + x] = 1;   // body from x 30 to 59
  assert.equal(backEdge({ data, width: W, height: H }, 48, 46, -1, 40), 30);
  assert.equal(backEdge({ data, width: W, height: H }, 10, 46, -1, 40), null, "start outside the body");
  const p = initialPoints(sideLandmarks(), 1000, 1000, { data, width: W, height: H });
  assert.equal(p.fromMask, true);
  near(p.c7.x, 300 + 0.04 * 200, 1e-6);
});

const trialOf = (pid, trial, manualDy, rater = "A") => makeTrial({
  participantId: pid, rater, posture: "standing", trial, capturedAt: `2026-12-14T10:0${trial}:00Z`,
  image: { width: 1000, height: 1000 }, photoId: `${pid}-${trial}`,
  auto: { tragus: { x: 600, y: 300 }, c7: { x: 450, y: 450 }, ok: true },
  manual: { tragus: { x: 600, y: 300 + manualDy }, c7: { x: 450, y: 450 } },
});

test("trial keeps auto and manual angles and how far each point moved", () => {
  const t = trialOf("P01", 1, 30);
  assert.equal(t.auto.cva, 45);
  assert.equal(t.manual.cva, roundDeg(cvaDeg({ x: 600, y: 330 }, { x: 450, y: 450 })));
  assert.equal(t.movedPx.tragus, 30);
  assert.equal(t.movedPx.c7, 0);
});

test("export is read by the study analysis, with auto and manual kept apart", () => {
  const trials = [];
  for (let i = 1; i <= 8; i++) { trials.push(trialOf(`P${i}`, 1, i * 3)); trials.push(trialOf(`P${i}`, 2, i * 3 + 2)); }
  const records = parseCsv(sideTrialsToCsv(trials));
  assert.equal(records.length, trials.length * 2);
  // The assessor fills in the Kinovea reading: here the manual value plus a small offset.
  for (const r of records) r.reference_value = String(Number(r.median) + 0.4);
  const { rows, errors } = loadRows(records);
  assert.deepEqual(errors, []);
  const { results } = analyse(rows, { primary_posture: "standing", loa_max: {}, icc_lower_min: 0.75, min_participants: 30 });
  const manual = results.find(r => r.metric === SIDE_METRIC && r.method === "manual" && r.analysis === "criterion_validity");
  assert.ok(manual, "criterion validity computed for the manual method");
  near(manual.bias, -0.4, 1e-6);
  assert.ok(results.some(r => r.method === "auto"), "auto analysed on its own");
  assert.ok(results.some(r => r.method === "manual" && r.analysis === "test_retest_A"), "repeat reliability per rater");
});

test("trial numbers count per participant and posture; photo names are safe", () => {
  const ts = [trialOf("P1", 1, 0), trialOf("P1", 2, 0), trialOf("P2", 1, 0)];
  assert.equal(nextTrialNo(ts, "P1", "standing"), 3);
  assert.equal(nextTrialNo(ts, "P1", "sitting"), 1);
  assert.equal(photoName({ participantId: "P/1 ../x", posture: "standing", trial: 2, rater: "Dr A" }), "P_1_x_standing_t2_Dr_A.jpg");
});

test("formula-like participant ids are neutralised in the export", () => {
  const csv = sideTrialsToCsv([trialOf("=HYPERLINK(1)", 1, 0)]);
  assert.ok(csv.includes(`"'=HYPERLINK(1)"`));
});

test("tilt reads the roll away from upright in either orientation", async () => {
  const { tiltDeg } = await import("./sideCheck.js");
  near(tiltDeg(0, 9.8), 0);
  near(tiltDeg(0, -9.8), 0);
  near(tiltDeg(9.8, 0), 0);
  const r = 3 * Math.PI / 180;
  near(tiltDeg(9.8 * Math.sin(r), 9.8 * Math.cos(r)), 3, 1e-9);
  near(tiltDeg(-9.8 * Math.sin(r), -9.8 * Math.cos(r)), 3, 1e-9);
  assert.equal(tiltDeg(0, 0), null);
});
