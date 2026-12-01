// Run: node --test src/features/analysis/cardCalibration.test.mjs
// End-to-end on synthetic camera images: a real AprilTag 36h11 is rendered through a
// known camera, found by the same detector the app uses, and calibrated back.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  homographyFromSquare, centerCorners, focalFromViews, poseFromHomography,
  reprojectionErrorPx, cameraTiltFromFlatTag,
} from "./cardCalibration.js";
import { detectTag, tagSvg } from "./cardDetector.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);
const D = Math.PI / 180;

function rot(rx, ry, rz) {
  const [a, b, c] = [rx * D, ry * D, rz * D];
  const Rx = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const Ry = [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]];
  const Rz = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  const mul = (A, B) => A.map((r, i) => B[0].map((_, j) => r.reduce((s, _, k) => s + A[i][k] * B[k][j], 0)));
  return mul(Rz, mul(Ry, Rx));
}
/** Project the unit tag square through camera (f, centre) at pose R,t. */
function project(R, t, f, W, H) {
  return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([X, Y]) => {
    const P = [0, 1, 2].map(i => R[i][0] * X + R[i][1] * Y + t[i]);
    return { x: f * P[0] / P[2] + W / 2, y: f * P[1] / P[2] + H / 2 };
  });
}

// Marker cells from the dictionary's own SVG (10×10 grid: 1 white margin, black border, 6×6 data).
const cells = (() => {
  const g = Array.from({ length: 10 }, () => Array(10).fill(255));
  for (const m of tagSvg(0).matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="(\w+)"/g)) {
    const [x, y, w, h] = m.slice(1, 5).map(Number); const v = m[5] === "black" ? 0 : 255;
    for (let i = y; i < y + h; i++) for (let j = x; j < x + w; j++) g[i][j] = v;
  }
  return g;
})();

/** Render the tag into a W×H RGBA image through homography (unit square → image), with noise. */
function render(R, t, f, W, H, seed = 1) {
  const Hm = homographyFromSquare(project(R, t, f, W, H));
  // inverse homography
  const [a, b, c] = Hm[0], [d, e, g] = Hm[1], [h, i, k] = Hm[2];
  const det = a * (e * k - g * i) - b * (d * k - g * h) + c * (d * i - e * h);
  const Inv = [[(e * k - g * i) / det, (c * i - b * k) / det, (b * g - c * e) / det],
               [(g * h - d * k) / det, (a * k - c * h) / det, (c * d - a * g) / det],
               [(d * i - e * h) / det, (b * h - a * i) / det, (a * e - b * d) / det]];
  const data = new Uint8ClampedArray(W * H * 4);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = Inv[0][0] * x + Inv[0][1] * y + Inv[0][2], v = Inv[1][0] * x + Inv[1][1] * y + Inv[1][2], w = Inv[2][0] * x + Inv[2][1] * y + Inv[2][2];
    const mx = (u / w) * 8 + 1, my = (v / w) * 8 + 1;           // unit square = the black border
    let val = 170;                                              // grey desk/background
    if (mx >= 0 && mx < 10 && my >= 0 && my < 10) val = cells[Math.floor(my)][Math.floor(mx)];
    val = Math.max(0, Math.min(255, val + rnd() * 12));
    const o = (y * W + x) * 4; data[o] = data[o + 1] = data[o + 2] = val; data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}

const W = 640, H = 360, F = 520;   // a 640-wide frame of a ~63° HFOV webcam

test("homography maps the unit square exactly onto its corners", () => {
  const pts = [{ x: 10, y: 20 }, { x: 110, y: 25 }, { x: 105, y: 130 }, { x: 5, y: 120 }];
  const Hm = homographyFromSquare(pts);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([X, Y], i) => {
    const w = Hm[2][0] * X + Hm[2][1] * Y + Hm[2][2];
    near((Hm[0][0] * X + Hm[0][1] * Y + Hm[0][2]) / w, pts[i].x, 1e-9);
    near((Hm[1][0] * X + Hm[1][1] * Y + Hm[1][2]) / w, pts[i].y, 1e-9);
  });
});

test("focal from exact corners of 5 tilted views", () => {
  const poses = [[25, 0, 5], [-20, 15, 0], [0, -28, 10], [30, 25, -5], [-15, -20, 20]];
  const views = poses.map(([a, b, c]) => centerCorners(project(rot(a, b, c), [-0.5, -0.5, 7.5], F, W, H), W, H));
  const r = focalFromViews(views);
  near(r.focalPx, F, 0.5, "focal");
});

test("printed size does not matter: a 30% smaller card gives the same focal", () => {
  const poses = [[25, 0, 5], [-20, 15, 0], [0, -28, 10], [30, 25, -5]];
  const big = poses.map(([a, b, c]) => centerCorners(project(rot(a, b, c), [-0.5, -0.5, 7.5], F, W, H), W, H));
  // same camera, card 0.7× the size = same geometry at 1/0.7 the distance in tag units
  const small = poses.map(([a, b, c]) => centerCorners(project(rot(a, b, c), [-0.5, -0.5, 7.5 / 0.7], F, W, H), W, H));
  near(focalFromViews(small).focalPx, focalFromViews(big).focalPx, 1);
});

test("frontal-only views are refused rather than guessed", () => {
  const views = [0, 1, 2, 3].map(() => centerCorners(project(rot(0, 0, 0), [-0.5, -0.5, 7.5], F, W, H), W, H));
  assert.equal(focalFromViews(views), null, "frontal views carry no focal information");
});

test("camera tilt from the tag lying flat on the desk", () => {
  // desk plane: tag normal = world up. Camera looking down by 15°, rolled 3°.
  // World up in camera frame for pitch p (down +): (0, -cos p, -sin p).
  for (const [pitch, rollDeg] of [[15, 0], [8, 3], [25, -4]]) {
    // tag axes: x along world right, y along world forward (away), normal up
    const p = pitch * D, r = rollDeg * D;
    const up = [Math.sin(r) * Math.cos(p), -Math.cos(r) * Math.cos(p), -Math.sin(p)];
    const right = [Math.cos(r), Math.sin(r), 0];
    const fwd = [up[1] * right[2] - up[2] * right[1], up[2] * right[0] - up[0] * right[2], up[0] * right[1] - up[1] * right[0]];
    // tag x = right, tag y = -fwd so that x × y = up
    const R = [0, 1, 2].map(i => [right[i], -fwd[i], up[i]]);
    const corners = project(R, [-0.5, 3, 7], F, W, H);
    const tilt = cameraTiltFromFlatTag(homographyFromSquare(centerCorners(corners, W, H)), F);
    near(tilt.pitchDeg, pitch, 0.2, "pitch");
    near(tilt.rollDeg, rollDeg, 0.2, "roll");
  }
});

test("rendered AprilTag: detected, calibrated, reprojection under 1.5 px", () => {
  const poses = [[28, 0, 4], [-24, 14, 0], [0, -30, 8], [26, 24, -6], [-18, -22, 15]];
  const views = [];
  for (const [i, [a, b, c]] of poses.entries()) {
    const img = render(rot(a, b, c), [-0.5, -0.5, 5.5], F, W, H, i + 7);
    const tag = detectTag(img);
    assert.ok(tag, `tag found in view ${i}`);
    views.push(centerCorners(tag.corners, W, H));
  }
  const r = focalFromViews(views);
  assert.ok(r, "focal solved");
  console.log(`    rendered: focal ${r.focalPx.toFixed(1)} vs ${F} (${(100 * (r.focalPx - F) / F).toFixed(2)}%)`);
  assert.ok(Math.abs(r.focalPx - F) / F < 0.03, `focal within 3%: ${r.focalPx.toFixed(1)} vs ${F}`);
  const errs = views.map(v => reprojectionErrorPx(v, homographyFromSquare(v), r.focalPx));
  assert.ok(Math.max(...errs) < 1.5, `reprojection ${errs.map(e => e.toFixed(2))}`);
});

test("pose tilt reads 0 for a frontal tag and the tilt angle otherwise", () => {
  const Hm0 = homographyFromSquare(centerCorners(project(rot(0, 0, 0), [-0.5, -0.5, 7], F, W, H), W, H));
  near(poseFromHomography(Hm0, F).tiltDeg, 0, 0.5);
  const Hm = homographyFromSquare(centerCorners(project(rot(30, 0, 0), [-0.5, -0.5, 7], F, W, H), W, H));
  near(poseFromHomography(Hm, F).tiltDeg, 30, 0.5);
});

import { createCardSession } from "./cardSession.js";

test("card session: views → focal → flat card → camera pitch, with user-facing hints", () => {
  const s = createCardSession(W, H);
  const feedPose = (R, t) => { const c = project(R, t, F, W, H); s.feed({ corners: c }); return s.feed({ corners: c }); };
  assert.equal(s.feed(null).hint, "show");
  assert.equal(feedPose(rot(0, 0, 0), [-0.5, -0.5, 7]).hint, "tiltMore", "frontal card is refused");
  const poses = [[25, 0, 5], [-22, 14, 0], [0, -28, 10], [28, 24, -6], [-16, -22, 18], [32, -12, 0]];
  let st;
  for (const p of poses) st = feedPose(rot(...p), [-0.5, -0.5, 7]);
  assert.equal(st.phase, "flat", JSON.stringify(st));
  // a repeat of an earlier angle is not counted
  // flat on the desk, camera pitched 12° down
  const p = 12 * D, up = [0, -Math.cos(p), -Math.sin(p)], right = [1, 0, 0];
  const fwd = [up[1] * right[2] - up[2] * right[1], up[2] * right[0] - up[0] * right[2], up[0] * right[1] - up[1] * right[0]];
  const R = [0, 1, 2].map(i => [right[i], -fwd[i], up[i]]);
  // the card still held at the last tilt is not mistaken for the desk
  for (let i = 0; i < 12; i++) st = s.feed({ corners: project(rot(-34, -6, 9), [-0.5, -0.5, 7], F, W, H) });
  assert.equal(st.phase, "flat", "held card ignored");
  for (let i = 0; i < 20; i++) st = s.feed({ corners: project(R, [-0.5, 3, 7], F, W, H) });
  assert.equal(st.phase, "done");
  near(st.result.focalPx, F, 1, "focal");
  near(st.result.pitchDeg, 12, 0.3, "camera pitch");
});

test("card session: a repeated angle does not count twice, and the desk step can be skipped", () => {
  const s = createCardSession(W, H);
  const feedPose = (R, t) => { const c = project(R, t, F, W, H); s.feed({ corners: c }); return s.feed({ corners: c }); };
  assert.equal(feedPose(rot(25, 0, 0), [-0.5, -0.5, 30]).hint, "closer", "a card far away is asked to come closer");
  feedPose(rot(25, 0, 0), [-0.5, -0.5, 7]);
  assert.equal(feedPose(rot(26, 0, 0), [-0.5, -0.5, 7]).hint, "turnOther");
  assert.equal(s.state.views, 1);
  for (const p of [[-22, 14, 0], [0, -28, 10], [28, 24, -6], [-16, -22, 18], [32, -12, 0]]) feedPose(rot(...p), [-0.5, -0.5, 7]);
  assert.equal(s.state.phase, "flat");
  const done = s.skipFlat();
  assert.equal(done.phase, "done");
  assert.equal(done.result.pitchDeg, undefined);
});
