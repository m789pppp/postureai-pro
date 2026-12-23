/**
 * scene.js — a scripted person in front of a scripted camera, for the scene build.
 *
 * The live page, the calibration and the score all run as shipped; only the two
 * MediaPipe models are replaced by this scene, which says exactly where every
 * landmark is (the person's true pose) instead of estimating it. That makes the
 * whole app testable against known angles: "the head is 25° down for 8 s, does the
 * score fall, and by how much".
 *
 * What it does not test is the models' own error. Head pitch from the face model was
 * measured separately on BIWI (validation/, 1.3-2.9° mean error up to 30°).
 *
 * Body: syntheticSubject.mjs (the engine's own test rig). Face: MediaPipe's canonical
 * face model (canonicalFace.json, 468 points, Apache-2.0, google-ai-edge/mediapipe,
 * face_geometry/data/canonical_face_model.obj) placed on the same head, plus the ten
 * iris points at 11.7 mm, posed by the same rotations, with the transformation matrix
 * the real FaceLandmarker returns.
 */
import { buildSubject3D, DEFAULT_BODY, DEFAULT_CAMERA, NEUTRAL_POSE } from "../../../src/features/analysis/syntheticSubject.mjs";
import CANON from "./canonicalFace.json";

const rad = d => (d * Math.PI) / 180;
const V = (x, y, z) => ({ x, y, z });
const add = (a, b) => V(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => V(a.x - b.x, a.y - b.y, a.z - b.z);
const rotX = (p, d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return V(p.x, p.y * c - p.z * s, p.y * s + p.z * c); };
const rotY = (p, d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return V(p.x * c + p.z * s, p.y, -p.x * s + p.z * c); };
const rotZ = (p, d) => { const c = Math.cos(rad(d)), s = Math.sin(rad(d)); return V(p.x * c - p.y * s, p.x * s + p.y * c, p.z); };

// canonical ears (234, 454) → the rig's ear line; the rig's ears sit 2 cm behind the head midline
const EAR_MID = (() => { const a = CANON[234], b = CANON[454]; return V((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); })();
const IRIS_R = 1.17 / 2;   // cm, population mean iris diameter 11.7 mm
const eyeCentre = (i, j) => { const a = CANON[i], b = CANON[j]; return V((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.05, (a[2] + b[2]) / 2 + 0.3); };
// MediaPipe order: 468 right-eye centre, 469-472 its ring; 473 left-eye centre, 474-477
const IRIS = (() => {
  const out = [];
  for (const c of [eyeCentre(33, 133), eyeCentre(362, 263)]) {
    out.push(c, V(c.x + IRIS_R, c.y, c.z), V(c.x, c.y + IRIS_R, c.z), V(c.x - IRIS_R, c.y, c.z), V(c.x, c.y - IRIS_R, c.z));
  }
  return out;
})();
const FACE_LOCAL = [...CANON.map(p => V(p[0], p[1], p[2])), ...IRIS].map(p => add(sub(p, EAR_MID), V(0, 0, -DEFAULT_BODY.earBackCm)));

/** The same head and body transforms as buildSubject3D, for any head-local point. */
function headToWorld(p, P, B) {
  let q = p;
  if (P.headRollDeg) q = rotZ(q, -P.headRollDeg);
  if (P.headYawDeg) q = rotY(q, P.headYawDeg);
  if (P.neckFlexDeg) q = rotX(q, P.neckFlexDeg);
  q = add(q, V(0, B.torsoLenCm + B.neckLenCm, 0));
  if (P.neckFlexDeg) q = add(q, V(0, (Math.cos(rad(P.neckFlexDeg)) - 1) * B.neckLenCm, Math.sin(rad(P.neckFlexDeg)) * B.neckLenCm));
  if (P.forwardHeadCm) q = add(q, V(0, 0, P.forwardHeadCm));
  if (P.trunkFlexDeg) q = rotX(q, P.trunkFlexDeg);
  if (P.lateralLeanDeg) q = rotZ(q, P.lateralLeanDeg);
  return q;
}

/**
 * One frame of the scene.
 * @param {object} pose   syntheticSubject pose (+ headRollDeg)
 * @param {object} cam    { W, H, distCm, heightCm, focalPx1280 }
 * @returns {{ pose: object[], face: {faceLandmarks, facialTransformationMatrixes}, draw: object }}
 */
export function frame(pose = {}, cam = {}, body = {}, rng = Math.random, noisePx = cam.noisePx ?? 0.6) {
  // estimation noise like the real models: landmarks ±noisePx, head angles ±jitterDeg
  if (cam.jitterDeg) {
    const j = () => (rng() + rng() + rng() - 1.5) * cam.jitterDeg;
    pose = { ...pose, neckFlexDeg: (pose.neckFlexDeg || 0) + j(), headRollDeg: (pose.headRollDeg || 0) + j(), headYawDeg: (pose.headYawDeg || 0) + j() };
  }
  // neck 16 cm (ear line above the shoulder line), not the rig's 12: a real nose sits about
  // half a shoulder width above the shoulders, which the setup page's "upright" check expects
  const B = { ...DEFAULT_BODY, neckLenCm: 16, ...body }, P = { ...NEUTRAL_POSE, headRollDeg: 0, ...pose }, C = { ...DEFAULT_CAMERA, ...cam };
  const f = (C.focalPx1280 * C.W) / 1280;
  const camPos = V(0, B.torsoLenCm + C.heightCm, C.distCm);
  const n = () => (rng() - 0.5) * 2 * noisePx;
  const proj = q => { const r = sub(q, camPos), depth = -r.z; return { x: (C.W / 2 + (f * r.x) / depth + n()) / C.W, y: (C.H / 2 - (f * r.y) / depth + n()) / C.H, depth }; };

  // body: the rig's own projection, plus a little landmark noise
  const pts = buildSubject3D(P, B);
  const hipZ = (pts[23].z + pts[24].z) / 2;
  const lms = new Array(33).fill(null).map(() => ({ x: 0, y: 0, z: 0, visibility: 0 }));
  for (const [k, q] of Object.entries(pts)) {
    const p = proj(q), out = Math.max(Math.abs(p.x - 0.5) - 0.5, Math.abs(p.y - 0.5) - 0.5, 0);
    lms[k] = { x: p.x, y: p.y, z: -(q.z - hipZ) / ((p.depth * C.W) / f), visibility: out === 0 ? 0.95 : Math.max(0.02, 0.95 * Math.exp(-out * 14)) };
  }

  // face: 478 points and the matrix (canonical → camera space, cm, column-major)
  const o = headToWorld(V(0, 0, 0), P, B);
  const ax = sub(headToWorld(V(1, 0, 0), P, B), o), ay = sub(headToWorld(V(0, 1, 0), P, B), o), az = sub(headToWorld(V(0, 0, 1), P, B), o);
  const centre = headToWorld(sub(V(0, 0, 0), sub(EAR_MID, V(0, 0, -B.earBackCm))), P, B);   // canonical origin
  const t = sub(centre, camPos);
  const m = new Float32Array([ax.x, ax.y, ax.z, 0, ay.x, ay.y, ay.z, 0, az.x, az.y, az.z, 0, t.x, t.y, t.z, 1]);
  const refDepth = -t.z;
  const faceLm = FACE_LOCAL.map(q => { const w = headToWorld(q, P, B), p = proj(w); return { x: p.x, y: p.y, z: (p.depth - refDepth) / ((refDepth * C.W) / f) }; });

  return {
    pose: lms,
    face: { faceLandmarks: [faceLm], facialTransformationMatrixes: [{ data: m }] },
    draw: { lms, faceLm },
  };
}

/** Draws something person-shaped so brightness, framing and the background checks have a picture. */
export function paint(ctx, W, H, d, t) {
  ctx.fillStyle = "#b9b4aa"; ctx.fillRect(0, 0, W, H);                       // wall
  ctx.fillStyle = "#8d8479"; ctx.fillRect(0, H * 0.72, W, H * 0.28);           // desk / room
  ctx.fillStyle = "#6f7d8c"; ctx.fillRect(W * 0.06, H * 0.1, W * 0.12, H * 0.3);  // a picture on the wall (texture for the scene check)
  ctx.fillStyle = "#3d4a5a"; ctx.fillRect(W * 0.82, H * 0.18, W * 0.1, H * 0.5);
  const P = i => ({ x: d.lms[i].x * W, y: d.lms[i].y * H });
  const ls = P(11), rs = P(12), lh = P(23), rh = P(24);
  ctx.fillStyle = "#2f3d52";                                                    // shirt
  ctx.beginPath(); ctx.moveTo(ls.x + 30, ls.y - 10); ctx.lineTo(rs.x - 30, rs.y - 10); ctx.lineTo(rh.x - 60, rh.y); ctx.lineTo(lh.x + 60, lh.y); ctx.closePath(); ctx.fill();
  const xs = d.faceLm.map(p => p.x * W), ys = d.faceLm.map(p => p.y * H);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  ctx.fillStyle = "#c69c7d"; ctx.beginPath();
  ctx.ellipse(cx, cy, (Math.max(...xs) - Math.min(...xs)) / 2, (Math.max(...ys) - Math.min(...ys)) / 2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#1d1a18";
  for (const i of [468, 473]) ctx.fillRect(d.faceLm[i].x * W - 3, d.faceLm[i].y * H - 3, 6, 6);
  ctx.fillStyle = "rgba(0,0,0,.04)"; ctx.fillRect((t * 37) % W, 0, 2, H);    // sensor-like change between frames
}
