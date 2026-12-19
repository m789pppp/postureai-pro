/**
 * framingCheck.js — the checks shown before a front-camera session starts.
 *
 * Desk posture apps that use a webcam (Zen, Nekoze, Upright-style monitors)
 * all start the same way: get the person framed, then take their own upright
 * sitting as the reference. Photo-based assessment (PostureScreen and the
 * photogrammetry protocols it follows) asks the same of the camera: the whole
 * region being measured in view, the subject centred, even light.
 *
 * These checks are about the PICTURE, not the posture: they say whether the
 * camera can see enough to give useful prevention nudges. None of them makes
 * the front camera a measurement; the side photo (Side check) is that.
 *
 * Input is what the live page already has: the engine's last result
 * (normalized landmarks 0..1, qualityReason, distCm), the light gate, and the
 * mode's preferred distance band. Output is a fixed list, one entry per check.
 */
const VIS = 0.5;
// The distance people are told to aim for: the same 50-70 cm as the advice in
// findings.js and the set-up guide (inside OSHA's 50-100 cm and CCOHS's 40-74 cm).
// Scoring itself still tolerates the wider OSHA band (MODES.laptop.distRange).
export const DIST_TARGET = [50, 70];
// Without a card calibration the camera's field of view is a guess (77° in
// estimateDistanceCm; laptop webcams run about 60-80°) and the eye-to-eye
// width varies between adults (mean 63 mm, SD about 4 mm; Dodgson 2004), so the
// number can be off by roughly a third. A person truly at 50-70 cm then reads
// anywhere from about 40 to 90. The start is held only outside that wider band,
// and the number is shown as approximate. After a card calibration the 50-70
// band applies as it is.
export const DIST_LOOSE = [40, 90];
// Sitting up, as the camera sees it: shoulders near level, head above them.
// Lying on a side tips the shoulder line past this; lying back drops the head
// toward the shoulder line. Normal shoulder height difference is a few degrees.
const MAX_SHOULDER_TILT = 12, MAX_EYE_TILT = 20, MIN_HEAD_RISE = 0.3;
const vis = p => !!p && (p.visibility == null || p.visibility >= VIS);

export const FRAMING_IDS = ["person", "shoulders", "upright", "centred", "head_height", "distance", "light"];

const tiltDeg = (a, b, aspect) => {
  const dx = Math.abs(a.x - b.x) * aspect, dy = Math.abs(a.y - b.y);
  return dx < 1e-6 ? 90 : Math.atan(dy / dx) * 180 / Math.PI;
};

export function framingChecks({ analysis, lowLight = false, optDist = DIST_TARGET, distCalibrated = false, aspect = 4 / 3 } = {}) {
  const lms = analysis?.lms;
  const reason = analysis?.qualityReason || null;
  const seen = Array.isArray(lms) && lms.length >= 25 && reason !== "no_body" && reason !== "no_person";
  const nose = seen ? lms[0] : null;
  const lSh = seen ? lms[11] : null, rSh = seen ? lms[12] : null;
  const lEye = seen ? lms[2] : null, rEye = seen ? lms[5] : null;

  const shouldersIn = seen && vis(nose) && vis(lSh) && vis(rSh) && reason !== "body_cropped"
    && [lSh, rSh].every(p => p.x > 0.02 && p.x < 0.98 && p.y < 0.98);

  const centred = seen && vis(nose) && nose.x >= 0.3 && nose.x <= 0.7;

  // Upright: shoulder line near level, eye line near level, and the nose well
  // above the middle of the shoulders (measured against shoulder width, in the
  // same pixel units, so it does not depend on how far away the person sits).
  let upright = null;
  if (seen && vis(nose) && vis(lSh) && vis(rSh)) {
    const shTilt = tiltDeg(lSh, rSh, aspect);
    const eyeTilt = vis(lEye) && vis(rEye) ? tiltDeg(lEye, rEye, aspect) : 0;
    const shW = Math.abs(lSh.x - rSh.x) * aspect;
    const rise = shW > 1e-6 ? (((lSh.y + rSh.y) / 2) - nose.y) / shW : 0;
    upright = shTilt <= MAX_SHOULDER_TILT && eyeTilt <= MAX_EYE_TILT && rise >= MIN_HEAD_RISE ? "ok"
      : shTilt > MAX_SHOULDER_TILT || eyeTilt > MAX_EYE_TILT ? "tilted" : "low";
  }

  // Eyes in the upper half of the picture: the camera is near eye height and the
  // shoulders have room below. Eyes low in the frame mean the screen is tilted too
  // far back or sits above the face; eyes at the very top crop the head.
  const eyeY = vis(lEye) && vis(rEye) ? (lEye.y + rEye.y) / 2 : null;
  const headHeight = eyeY == null ? null : eyeY < 0.12 ? "high" : eyeY > 0.5 ? "low" : "ok";

  const d = Number.isFinite(analysis?.distCm) && analysis.distCm > 0 ? analysis.distCm : null;
  const band = distCalibrated ? optDist : DIST_LOOSE;
  const distance = reason === "too_close" ? "close" : reason === "too_far" ? "far"
    : d == null ? null : d < band[0] ? "close" : d > band[1] ? "far" : "ok";

  return [
    { id: "person", ok: seen },
    { id: "shoulders", ok: !!shouldersIn },
    { id: "upright", ok: upright === "ok", hint: upright },
    { id: "centred", ok: !!centred },
    { id: "head_height", ok: headHeight === "ok", hint: headHeight },
    { id: "distance", ok: distance === "ok", hint: distance, cm: d == null ? null : Math.round(d), approx: !distCalibrated },
    { id: "light", ok: !lowLight },
  ];
}

export const allFramingOk = checks => checks.every(c => c.ok);

/** Words for each check, written as what to do when it is not met. */
export function framingText(c, isAr, optDist = DIST_TARGET) {
  const range = `${optDist[0]}–${optDist[1]}`;
  switch (c.id) {
    case "person": return c.ok ? (isAr ? "الكاميرا شايفاك" : "The camera can see you")
      : (isAr ? "اقعد قدام الكاميرا" : "Sit in front of the camera");
    case "shoulders": return c.ok ? (isAr ? "راسك وكتافك جوه الصورة" : "Head and both shoulders in the picture")
      : (isAr ? "خلّي راسك وكتافك الاتنين جوه الصورة" : "Get your head and both shoulders in the picture");
    case "upright": return c.ok ? (isAr ? "قاعد معتدل" : "Sitting upright")
      : c.hint === "tilted" ? (isAr ? "اقعد معتدل: كتافك مستوية وراسك مش مايلة" : "Sit upright: shoulders level, head not tipped")
      : c.hint === "low" ? (isAr ? "اقعد مفرود على الكرسي، مش مسنود لورا أو نايم" : "Sit up on the chair, not leaning back or lying down")
      : (isAr ? "اقعد معتدل قدام الكاميرا" : "Sit upright in front of the camera");
    case "centred": return c.ok ? (isAr ? "انت في نص الصورة" : "You are centred")
      : (isAr ? "اتحرك لحد ما تبقى في نص الصورة" : "Move until you are in the middle of the picture");
    case "head_height": return c.ok ? (isAr ? "الكاميرا قريبة من مستوى عينك" : "Camera near eye height")
      : c.hint === "low" ? (isAr ? "ارفع الشاشة أو اقفلها شوية لحد ما عينك تبقى في النص اللي فوق" : "Raise the screen or tilt it forward until your eyes are in the top half")
      : c.hint === "high" ? (isAr ? "ميّل الشاشة لورا شوية، راسك مقصوصة من فوق" : "Tilt the screen back a little, the top of your head is cut off")
      : (isAr ? "مش شايف عينيك كويس" : "Your eyes are not clearly visible");
    case "distance": return c.ok ? (c.approx ? (isAr ? `المسافة كويسة (حوالي ${c.cm} سم)` : `Good distance (about ${c.cm} cm)`)
        : (isAr ? `المسافة كويسة (${c.cm} سم)` : `Good distance (${c.cm} cm)`))
      : c.hint === "close" ? (isAr ? `ارجع لورا، الأحسن ${range} سم` : `Move back, aim for ${range} cm`)
      : c.hint === "far" ? (isAr ? `قرّب شوية، الأحسن ${range} سم` : `Move a little closer, aim for ${range} cm`)
      : (isAr ? "بقيس المسافة..." : "Measuring distance...");
    case "light": return c.ok ? (isAr ? "الإضاءة كفاية" : "Enough light")
      : (isAr ? "النور ضعيف: اقعد قدام شباك أو لمبة" : "Too dark: face a window or a lamp");
    default: return "";
  }
}
