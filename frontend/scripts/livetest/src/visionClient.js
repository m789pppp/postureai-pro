/**
 * Scene build only: stands in for src/features/analysis/visionClient.js. Same exports,
 * but the "models" read the scripted person from window.__scene (scene.js) instead of
 * estimating landmarks from the video. Worker-shaped, like the shipped default: pose
 * answers with the newest reading, face with the newest face or null.
 */
import { frame, paint } from "./scene.js";
export { unpackPose, unpackFace, POSE_OPTIONS, FACE_OPTIONS, warmUp } from "../../../src/features/analysis/visionClient.js";

// The scene: the driver sets a target pose; the person moves there over `ms`, like a person would.
if (typeof window !== "undefined" && !window.__scene) {
  let from = {}, to = {}, t0 = 0, dur = 1, cam = {}, present = true, last = null, lastAt = -1;
  const lerp = () => {
    const k = Math.min(1, (performance.now() - t0) / dur), e = k * k * (3 - 2 * k), out = {};
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) out[key] = (from[key] || 0) + ((to[key] || 0) - (from[key] || 0)) * e;
    return out;
  };
  window.__scene = {
    set(pose, ms = 800) { from = lerp(); to = { ...pose }; t0 = performance.now(); dur = Math.max(1, ms); },
    camera(c) { cam = { ...c }; },
    present(v) { present = v; },
    pose: () => lerp(),
    current() {
      const t = performance.now();
      if (t - lastAt > 15) { last = { ...frame(lerp(), cam), present }; lastAt = t; }
      return last;
    },
    paint(ctx, W, H) { const s = this.current(); if (s.present) paint(ctx, W, H, s.draw, performance.now() / 1000); else { ctx.fillStyle = "#b9b4aa"; ctx.fillRect(0, 0, W, H); } },
  };
}
const now = () => window.__scene?.current?.() || null;

export async function createMainThreadFace() {
  return { detectForVideo: () => now()?.face || { faceLandmarks: [], facialTransformationMatrixes: [] }, close() {} };
}

export async function createVisionClient() {
  await new Promise(r => setTimeout(r, 300));   // a model load takes a moment
  let lastPoseAt = 0, lastFaceAt = 0;
  return {
    mode: "worker", delegate: "GPU", source: "self-hosted",
    pose: {
      get info() { return { mode: "worker", delegate: "GPU" }; },
      setMinInterval() {},
      detectForVideo() {
        const t = performance.now();
        if (t - lastPoseAt < 45) return { pending: true, landmarks: [] };   // the worker's ~20/s
        lastPoseAt = t;
        const s = now();
        return { landmarks: s && s.present !== false ? [s.pose] : [] };
      },
    },
    face: {
      detectForVideo() {
        const t = performance.now();
        if (t - lastFaceAt < 90) return null;                                // every 2nd frame
        lastFaceAt = t;
        const s = now();
        return s && s.present !== false ? s.face : { faceLandmarks: [], facialTransformationMatrixes: [] };
      },
      get state() { return "ready"; },
    },
    close() {},
  };
}
