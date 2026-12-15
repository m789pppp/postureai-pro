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
const vis = p => !!p && (p.visibility == null || p.visibility >= VIS);

export const FRAMING_IDS = ["person", "shoulders", "centred", "head_height", "distance", "light"];

export function framingChecks({ analysis, lowLight = false, optDist = DIST_TARGET } = {}) {
  const lms = analysis?.lms;
  const reason = analysis?.qualityReason || null;
  const seen = Array.isArray(lms) && lms.length >= 25 && reason !== "no_body" && reason !== "no_person";
  const nose = seen ? lms[0] : null;
  const lSh = seen ? lms[11] : null, rSh = seen ? lms[12] : null;
  const lEye = seen ? lms[2] : null, rEye = seen ? lms[5] : null;

  const shouldersIn = seen && vis(nose) && vis(lSh) && vis(rSh) && reason !== "body_cropped"
    && [lSh, rSh].every(p => p.x > 0.02 && p.x < 0.98 && p.y < 0.98);

  const centred = seen && vis(nose) && nose.x >= 0.3 && nose.x <= 0.7;

  // Eyes in the upper half of the picture: the camera is near eye height and the
  // shoulders have room below. Eyes low in the frame mean the screen is tilted too
  // far back or sits above the face; eyes at the very top crop the head.
  const eyeY = vis(lEye) && vis(rEye) ? (lEye.y + rEye.y) / 2 : null;
  const headHeight = eyeY == null ? null : eyeY < 0.12 ? "high" : eyeY > 0.5 ? "low" : "ok";

  const d = Number.isFinite(analysis?.distCm) && analysis.distCm > 0 ? analysis.distCm : null;
  const distance = reason === "too_close" ? "close" : reason === "too_far" ? "far"
    : d == null ? null : d < optDist[0] ? "close" : d > optDist[1] ? "far" : "ok";

  return [
    { id: "person", ok: seen },
    { id: "shoulders", ok: !!shouldersIn },
    { id: "centred", ok: !!centred },
    { id: "head_height", ok: headHeight === "ok", hint: headHeight },
    { id: "distance", ok: distance === "ok", hint: distance, cm: d == null ? null : Math.round(d) },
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
    case "centred": return c.ok ? (isAr ? "انت في نص الصورة" : "You are centred")
      : (isAr ? "اتحرك لحد ما تبقى في نص الصورة" : "Move until you are in the middle of the picture");
    case "head_height": return c.ok ? (isAr ? "الكاميرا قريبة من مستوى عينك" : "Camera near eye height")
      : c.hint === "low" ? (isAr ? "ارفع الشاشة أو اقفلها شوية لحد ما عينك تبقى في النص اللي فوق" : "Raise the screen or tilt it forward until your eyes are in the top half")
      : c.hint === "high" ? (isAr ? "ميّل الشاشة لورا شوية، راسك مقصوصة من فوق" : "Tilt the screen back a little, the top of your head is cut off")
      : (isAr ? "مش شايف عينيك كويس" : "Your eyes are not clearly visible");
    case "distance": return c.ok ? (isAr ? `المسافة كويسة (${c.cm} سم)` : `Good distance (${c.cm} cm)`)
      : c.hint === "close" ? (isAr ? `ارجع لورا، الأحسن ${range} سم` : `Move back, aim for ${range} cm`)
      : c.hint === "far" ? (isAr ? `قرّب شوية، الأحسن ${range} سم` : `Move a little closer, aim for ${range} cm`)
      : (isAr ? "بقيس المسافة..." : "Measuring distance...");
    case "light": return c.ok ? (isAr ? "الإضاءة كفاية" : "Enough light")
      : (isAr ? "النور ضعيف: اقعد قدام شباك أو لمبة" : "Too dark: face a window or a lamp");
    default: return "";
  }
}
