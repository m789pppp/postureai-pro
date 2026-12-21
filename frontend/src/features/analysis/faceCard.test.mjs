// Run: node --test src/features/analysis/faceCard.test.mjs
// The card held on the forehead of a simulated head: the head nods and turns, the card
// moves with it. Checks focal, the person's own iris size, face distance and the
// MediaPipe head-pitch check, through the same session the app runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCardSession } from "./cardSession.js";
import { cardAngles, personalIris, headAngleCheck, pitchCheckUsable, TAG_BORDER_MM } from "./faceCard.js";
import { homographyFromSquare, centerCorners } from "./cardCalibration.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);
const D = Math.PI / 180;
const W = 1280, H = 720, F = 1000;
const IRIS_MM = 12.3;                       // this person's iris (population default is 11.7)
const HEAD = [0, 20, 450];                  // eye midpoint, mm, camera frame
const CARD_LOCAL = [0, -38, -10];           // forehead: 38 mm above the eyes, 10 mm in front of them

function rot(rx, ry) {
  const [a, b] = [rx * D, ry * D];
  const Rx = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const Ry = [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]];
  return Ry.map((r, i) => Rx[0].map((_, j) => r.reduce((s, _, k) => s + Ry[i][k] * Rx[k][j], 0)));
}
const apply = (R, v) => [0, 1, 2].map(i => R[i][0] * v[0] + R[i][1] * v[1] + R[i][2] * v[2]);

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);

/** One frame: head pose (rx + = chin down, ry = turn) → tag corners + MediaPipe-like face reading. */
function frame(rx, ry, { mpGain = 1, noisePx = 0.25, tagMm = TAG_BORDER_MM } = {}) {
  const R = rot(rx, ry);
  const centre = apply(R, CARD_LOCAL).map((v, i) => v + HEAD[i]);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([X, Y]) => {
    const local = [(X - 0.5) * tagMm, (Y - 0.5) * tagMm, 0];
    const P = apply(R, local).map((v, i) => v + centre[i]);
    return { x: F * P[0] / P[2] + W / 2 + rnd() * noisePx, y: F * P[1] / P[2] + H / 2 + rnd() * noisePx };
  });
  const irisPx = F * IRIS_MM / HEAD[2] * (1 + rnd() * 0.01);
  return { tag: { corners }, face: { irisPx, pitch: mpGain * rx + rnd() * 0.8, yaw: ry + rnd() * 0.8 } };
}

const MOVES = [[0, 0], [0, 0], [1, -1], [24, 0], [-22, 4], [2, 26], [-4, -27], [20, 20], [-20, -18], [26, -14], [-16, 22], [0, 0]];

function run(opts, sessionOpts = {}) {
  seed = 7;
  const s = createCardSession(W, H, { mode: "face", ...sessionOpts });
  for (const [rx, ry] of MOVES) {
    for (let k = 0; k < 6; k++) {        // the head pauses at each pose: steady detections
      const f = frame(rx, ry, opts);
      s.feed(f.tag, f.face);
    }
  }
  return s;
}

test("card angles: frontal reads 0, chin down reads + (contract sign)", () => {
  const f0 = frame(0, 0, { noisePx: 0 }), f1 = frame(20, 0, { noisePx: 0 });
  const a0 = cardAngles(homographyFromSquare(centerCorners(f0.tag.corners, W, H)), F);
  const a1 = cardAngles(homographyFromSquare(centerCorners(f1.tag.corners, W, H)), F);
  near(a0.flexDeg, 0, 0.5, "frontal");
  near(a1.flexDeg, 20, 0.5, "chin down");
});

test("card on the forehead: focal, personal iris and face distance from head motion alone", () => {
  const s = run({ mpGain: 1 });
  let st = s.state;
  assert.equal(st.phase, "flat", JSON.stringify(st));
  st = s.skipFlat();
  const r = st.result;
  near(r.focalPx, F, 0.03 * F, "focal");
  console.log(`# face card: focal ${(100 * (r.focalPx / F - 1)).toFixed(2)} %, iris ${r.irisMm} mm (true ${IRIS_MM}), distance ${r.faceDistCm} cm (true ${HEAD[2] / 10})`);
  near(r.irisMm, IRIS_MM, 0.35, "personal iris (mm)");
  near(r.faceDistCm, HEAD[2] / 10, 1.5, "face distance (cm)");
});

test("head check: MediaPipe reading 30 % low is caught, a flipped sign is caught", () => {
  const low = run({ mpGain: 0.7 }).skipFlat().result.headCheck;
  near(low.pitch.gain, 0.7, 0.08, "gain");
  assert.ok(low.pitch.r > 0.95 && pitchCheckUsable(low.pitch));
  const flipped = run({ mpGain: -1 }).skipFlat().result.headCheck;
  assert.ok(flipped.pitch.gain < -0.9, "sign flip");
  near(run({ mpGain: 1 }).skipFlat().result.headCheck.yaw.gain, 1, 0.1, "yaw agrees");
});

test("personal iris refuses implausible results and too few straight-on frames", () => {
  const f = frame(0, 0, { noisePx: 0 });
  const Hm = homographyFromSquare(centerCorners(f.tag.corners, W, H));
  assert.equal(personalIris([{ Hm, irisPx: f.face.irisPx }], F), null, "one sample is not enough");
  const many = Array.from({ length: 8 }, () => ({ Hm, irisPx: f.face.irisPx }));
  assert.ok(personalIris(many, F));
  assert.equal(personalIris(many, F, TAG_BORDER_MM * 0.7), null, "card printed 70 % gives an impossible iris");
  assert.equal(headAngleCheck(many.map(m => ({ ...m, pitch: 0, yaw: 0 })), F), null, "no head motion, no check");
});

test("face mode waits for straight-on frames when the nods gave none", () => {
  seed = 7;
  const s = createCardSession(W, H, { mode: "face" });
  for (const [rx, ry] of MOVES.filter(([a, b]) => Math.hypot(a, b) > 15))
    for (let k = 0; k < 6; k++) { const f = frame(rx, ry); s.feed(f.tag, f.face); }
  assert.equal(s.state.phase, "iris");
  assert.equal(s.state.hint, "lookStraight");
  for (let k = 0; k < 10; k++) { const f = frame(0, 0); s.feed(f.tag, f.face); }
  assert.equal(s.state.phase, "flat");
  near(s.skipFlat().result.irisMm, IRIS_MM, 0.35);
});

test("code on a phone screen (size unknown): focal still right, no personal iris, distance from the average iris", () => {
  const PHONE_TAG_MM = 57;                  // whatever size the phone happens to draw it
  const s = run({ tagMm: PHONE_TAG_MM }, { sized: false });
  assert.equal(s.state.phase, "flat", "no wait for straight-on frames");
  const r = s.skipFlat().result;
  near(r.focalPx, F, 0.03 * F, "focal does not depend on the code's size");
  assert.equal(r.irisMm, undefined, "no personal iris from a code of unknown size");
  assert.equal(r.sized, false);
  // the app then reads distance as focal × 11.7 mm / iris px; this person's iris is 12.3 mm
  const distCm = r.focalPx * 11.7 / (F * IRIS_MM / HEAD[2]) / 10;
  near(distCm, HEAD[2] / 10 * 11.7 / IRIS_MM, 1.5, "distance (cm)");
  console.log(`# phone code: focal ${(100 * (r.focalPx / F - 1)).toFixed(2)} %, distance ${distCm.toFixed(1)} cm (true ${HEAD[2] / 10}, iris 12.3 vs 11.7 mm average)`);
});

test("the same phone code read as a printed card would give a wrong personal iris", () => {
  const s = run({ tagMm: 57 });             // sized (default): assumes the 40 mm print
  const st = s.state.phase === "iris" ? null : s.skipFlat();
  const iris = st?.result?.irisMm;
  assert.ok(iris === undefined || Math.abs(iris - IRIS_MM) > 1, `iris ${iris}`);
});
