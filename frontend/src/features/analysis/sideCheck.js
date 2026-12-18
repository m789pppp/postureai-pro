/**
 * sideCheck — craniovertebral angle (CVA) from one side photo, measured the way
 * physiotherapists measure it in Kinovea or ImageJ: a point on the tragus, a point on
 * the C7 spinous process, and the angle between the line joining them and the horizontal
 * through C7.
 *
 * The pose model has an ear landmark and no C7, so the points it places are a starting
 * guess. The measurement of record is the one taken after the assessor has checked or
 * moved both points ("manual"). Both are exported so the study can report how far the
 * automatic guess is from the assessor and from Kinovea.
 *
 * Nothing here establishes that a value is correct. Agreement with Kinovea and repeat
 * reliability come from the study in VALIDATION_PROTOCOL.md, not from this file.
 */
import { PL } from "./postureEngine.js";
import { CSV_HEADER, csvText, csvNum } from "./clinicalMeasure.js";

/** Bump when the angle, the automatic guess or the export can change for the same photo. */
export const SIDE_CHECK_VERSION = "sidecheck-1.1";
export const SIDE_METRIC = "cva_photo";

/**
 * CVA in degrees from image pixel coordinates (x to the right, y down), as Kinovea's angle
 * tool gives it against a horizontal line through C7. Positive when the tragus is above C7.
 * Facing left or right gives the same value. Returns null for missing or coincident points.
 */
export function cvaDeg(tragus, c7) {
  if (!tragus || !c7) return null;
  const dx = Math.abs(tragus.x - c7.x), dy = c7.y - tragus.y;
  if (dx === 0 && dy === 0) return null;
  return Math.atan2(dy, dx) * 180 / Math.PI;
}

/** One decimal, the precision Kinovea shows and the export keeps. */
export const roundDeg = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);

const VIS_MIN = 0.5;
/** Shoulder span over neck length above this means the photo is not side-on. */
export const SIDE_ON_MAX = 0.6;

/**
 * Starting points from pose landmarks (normalised 0..1) on a W x H photo.
 * `mask` is an optional person mask { data: Float32Array, width, height } (0..1); when
 * given, C7 is moved to the back edge of the neck at the guessed height.
 * Returns { tragus, c7, facing, checks: [{ id, ok }], ok } in image pixels.
 */
export function initialPoints(lms, W, H, mask = null) {
  if (!lms || !W || !H) return null;
  const px = i => (lms[i] ? { x: lms[i].x * W, y: lms[i].y * H, v: lms[i].visibility ?? 1 } : null);
  const lE = px(PL.L_EAR), rE = px(PL.R_EAR), lS = px(PL.L_SHOULDER), rS = px(PL.R_SHOULDER), nose = px(PL.NOSE);
  if (!lE || !rE || !lS || !rS || !nose) return null;
  // The side facing the camera is the one the model sees best.
  const ear = lE.v >= rE.v ? lE : rE;
  const sh = lS.v >= rS.v ? lS : rS;
  const facing = nose.x >= ear.x ? 1 : -1;        // +1: face points to the right of the photo
  const neck = Math.max(1, sh.y - ear.y);

  // C7 sits behind the shoulder joint and a little above it.
  const y = sh.y - 0.2 * neck;
  let x = sh.x - facing * 0.35 * neck;
  let fromMask = false;
  if (mask?.data && mask.width && mask.height) {
    const edge = backEdge(mask, sh.x * mask.width / W, y * mask.height / H, -facing, 1.5 * neck * mask.width / W);
    if (edge != null) { x = edge * W / mask.width + facing * 0.04 * neck; fromMask = true; }
  }

  const span = Math.abs(lS.x - rS.x);
  const checks = [
    { id: "ear_visible", ok: ear.v >= VIS_MIN },
    { id: "shoulder_visible", ok: sh.v >= VIS_MIN },
    { id: "side_on", ok: span / neck <= SIDE_ON_MAX },
    { id: "upright", ok: sh.y > ear.y },
  ];
  return {
    tragus: { x: ear.x, y: ear.y }, c7: { x, y }, facing, fromMask,
    checks, ok: checks.every(c => c.ok),
  };
}

/** Walk from (x0, y) in direction dir until the mask drops below 0.5; returns the last x inside. */
export function backEdge(mask, x0, y, dir, maxLen) {
  const row = Math.round(y);
  if (row < 0 || row >= mask.height) return null;
  const at = x => mask.data[row * mask.width + x];
  let x = Math.round(x0);
  if (x < 0 || x >= mask.width || at(x) < 0.5) return null;
  for (let s = 0; s <= maxLen; s++) {
    const nx = x + dir;
    if (nx < 0 || nx >= mask.width || at(nx) < 0.5) return x;
    x = nx;
  }
  return null;                                     // no edge within reach: keep the geometric guess
}

/** A saved measurement. Points are in image pixels of the photo as stored. */
export function makeTrial({ participantId, rater, posture, trial, capturedAt, image, auto, manual, rollDeg = null, pipeline = "", photoId = "" }) {
  const autoCva = roundDeg(cvaDeg(auto?.tragus, auto?.c7));
  const manualCva = roundDeg(cvaDeg(manual?.tragus, manual?.c7));
  const moved = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null);
  return {
    version: SIDE_CHECK_VERSION, participantId, rater, posture, trial, capturedAt,
    image: { width: image.width, height: image.height }, photoId, pipeline, rollDeg,
    auto: auto ? { tragus: auto.tragus, c7: auto.c7, cva: autoCva, ok: auto.ok !== false, checks: auto.checks || [], refined: !!auto.refined } : null,
    manual: { tragus: manual.tragus, c7: manual.c7, cva: manualCva },
    movedPx: auto ? { tragus: moved(auto.tragus, manual.tragus), c7: moved(auto.c7, manual.c7) } : null,
  };
}

const r1 = v => (v == null ? "" : String(Math.round(v * 10) / 10));

/**
 * Long-format rows in the same columns as the study capture panel, so validation/analyze.mjs
 * reads them unchanged. Two rows per photo: method "auto" (model guess) and "manual"
 * (after the assessor's check). reference_value is left for the Kinovea reading.
 */
export function sideTrialsToCsv(trials) {
  const rows = [CSV_HEADER.join(",")];
  for (const t of trials) {
    const notes = [`photo=${t.photoId}`, `roll_deg=${t.rollDeg == null ? "" : r1(t.rollDeg)}`,
      `moved_tragus_px=${r1(t.movedPx?.tragus)}`, `moved_c7_px=${r1(t.movedPx?.c7)}`, `refined=${t.auto?.refined ? 1 : 0}`,
      `image=${t.image.width}x${t.image.height}`].join(";");
    const line = (method, value, usable) => [
      csvText(t.participantId), csvNum(t.trial), csvText("side"), csvText(t.posture), csvText(t.rater),
      csvText(t.capturedAt), csvText(t.version), csvText(SIDE_METRIC), csvText("deg"), csvText(method),
      csvNum(value), csvNum(value), "", "1", "0", usable ? "1" : "0", csvText(t.pipeline), "", csvText(notes),
    ].join(",");
    if (t.auto) rows.push(line("auto", t.auto.cva, t.auto.ok && t.auto.cva != null));
    rows.push(line("manual", t.manual.cva, t.manual.cva != null));
  }
  return rows.join("\n") + "\n";
}

/** Next trial number for this participant and posture. */
export function nextTrialNo(trials, participantId, posture) {
  const n = trials.filter(t => t.participantId === participantId && t.posture === posture).map(t => t.trial);
  return n.length ? Math.max(...n) + 1 : 1;
}

/** File name for the photo, so the Kinovea reading can be matched back to the row. */
export function photoName(t) {
  const safe = s => String(s || "").replace(/[^\w-]+/g, "_").slice(0, 40) || "x";
  return `${safe(t.participantId)}_${safe(t.posture)}_t${t.trial}_${safe(t.rater)}.jpg`;
}

/**
 * How far the phone is rolled away from upright or flat-on-its-side, in degrees, from the
 * gravity reading in the screen plane (DeviceMotionEvent accelerationIncludingGravity x, y).
 * A rolled phone tilts the horizon of the photo and every CVA read from it by the same angle.
 */
export function tiltDeg(gx, gy) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy) || (gx === 0 && gy === 0)) return null;
  const a = Math.atan2(gx, gy) * 180 / Math.PI;
  const d = ((a % 90) + 90) % 90;
  return Math.min(d, 90 - d);
}
