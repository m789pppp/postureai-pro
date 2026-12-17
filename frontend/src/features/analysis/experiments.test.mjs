// Run: node --test src/features/analysis/experiments.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseExperiments, DEFAULT_ON } from "./experiments.js";

const D = [...DEFAULT_ON];

test("only the four safe switches are on by default", () => {
  assert.deepEqual(D, ["sevlabel", "edge", "fhpguard", "tiltguard"]);
  assert.deepEqual(parseExperiments("", ""), D);
  assert.deepEqual(parseExperiments("?foo=1", null), D);
});

test("?exp= turns experiments on, a stored value is used when the address has none", () => {
  assert.deepEqual(parseExperiments("?exp=head3d", ""), [...D, "head3d"]);
  assert.deepEqual(parseExperiments("?exp=head3d, other", "x"), [...D, "head3d", "other"]);
  assert.deepEqual(parseExperiments("", "head3d"), [...D, "head3d"]);
  assert.deepEqual(parseExperiments("?exp=head3d", "", []), ["head3d"]);
});

test("?exp=off clears the device's own switches, ?exp=none turns everything off, no-x turns one default off", () => {
  assert.deepEqual(parseExperiments("?exp=off", "head3d"), D);
  assert.deepEqual(parseExperiments("?exp=none", "head3d"), []);
  assert.deepEqual(parseExperiments("?exp=none,head3d", ""), ["head3d"]);
  assert.deepEqual(parseExperiments("?exp=no-edge", ""), D.filter(n => n !== "edge"));
  assert.deepEqual(parseExperiments("?exp=<script>,head3d,,HEAD3D", ""), [...D, "head3d"]);
});

test("App.jsx uses the worker, the adaptive rate and the uncalibrated 3-D head pitch only behind their switches", async () => {
  const src = await readFile(new URL("../../App.jsx", import.meta.url), "utf8");
  assert.match(src, /const HEAD3D = experimentEnabled\("head3d"\)/);
  assert.match(src, /HEAD3D\?\{head:headPose,moderateCap:true\}:\{\}/);
  assert.match(src, /EXP_EDGE\?\{edgeGuard:true\}:\{\}/);
  assert.match(src, /const engineExt=\(head3dOn\|\|HEAD3D\|\|EXP_EDGE\|\|EXP_FHPGUARD\|\|EXP_TRUNKLEAN\|\|EXP_MODCAP\|\|EXP_TILTGUARD\)\?/);
  // without the switch, the 3-D head pitch is used only with a MEASURED neutral: calibrated on
  // this camera, or taken at the session entry while every framing check was green
  assert.match(src, /const head3dOn=HEAD3D\|\|\(Number\.isFinite\(effCalib\?\.head_pose_neutral\?\.pitch\)&&!effCalib\?\.camera_mismatch\)\|\|!!enhancerRef\.current\?\.hasMeasuredNeutral\?\.\(\);/);
  // the entry neutral is sampled only while the entry reads ready, and seeded at session start
  assert.match(src, /if\(Number\.isFinite\(hp\)&&entryReadyRef\.current\)/);
  assert.match(src, /enhancerRef\.current\?\.seedNeutral\?\.\(entryNeutralRef\.current\)/);
  assert.match(src, /EXP_TILTGUARD\?\{tiltGuard:true\}:\{\}/);
  assert.match(src, /EXP_MODCAP\?\{moderateCap:true\}:\{\}/);
  assert.match(src, /EXP_TRUNKLEAN\?\{trunkLean:true\}:\{\}/);
  assert.match(src, /EXP_FHPGUARD\?\{fhpGuard:true\}:\{\}/);
  assert.match(src, /learnNeutral:HEAD3D/);
  assert.match(src, /createVisionClient\(\{worker:EXP_WORKER\}\)/);
  assert.match(src, /\(!EXP_ADAPTIVE \|\| clinicalSinkRef\.current\) \? 50 :/);
});

test("?exp=camp turns on every camp switch plus diag, and mixes with others", () => {
  const camp = parseExperiments("?exp=camp", "");
  for (const n of ["diag", "sevlabel", "edge", "fhpguard", "trunklean", "modcap", "head3d", "tiltguard", "slump"]) assert.ok(camp.includes(n), n);
  assert.ok(!camp.includes("camp"));
  assert.deepEqual(parseExperiments("?exp=camp,worker", "").slice(-1), ["worker"]);
  assert.deepEqual(parseExperiments("", "camp"), camp);
});
