/**
 * SmartCalibration.jsx — guided, self-checking posture calibration (v2).
 *
 * Drop-in replacement for the old CalibrationWizard: same props
 * ({ uid, onDone, onSkip, cs, lang }) and the same result fields the engine
 * already reads (tolerances, offsets, distCalibFactor, knownDistCm, …), plus:
 *   - live framing checklist + silhouette; capture starts by itself when all green
 *   - same camera resolution (1280×720) and pose model (full) as the live engine,
 *     so the baseline is measured exactly the way it will be used
 *   - Face Landmarker: 3-D head pose + iris-based distance
 *   - only "good" frames are kept; robust (median/MAD) baseline instead of a plain mean
 *   - a 0–100 calibration quality score the user can see
 */
import { createPortal } from "react-dom";
import { useState, useEffect, useRef, useCallback } from "react";
import { saveCalibration } from "./firebase.js";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";
import {
  framingChecks, poseMotion, irisDiameterPx, headPoseFromMatrix, focalFromHfov,
  distanceFromIris, robustMean, median, calibrationQuality,
  DIST_RANGE_CM, LEVEL_PITCH_RANGE,
} from "./features/analysis/calibrationCore.js";
import { captureSignature, saveReferenceSignature } from "./features/analysis/cameraDrift.js";
import { bboxFromPose } from "./features/analysis/rtmwCore.js";
import { detectTagInVideo } from "./features/analysis/cardDetector.js";
import { createCardSession, NEED_VIEWS } from "./features/analysis/cardSession.js";
import { HEAD_PITCH_SIGN } from "./features/analysis/liveEnhancer.js";
import { startTiltReader } from "./features/analysis/deviceTilt.js";
import ExerciseFigure, { hasFigure } from "./components/ExerciseFigure.jsx";
import { BrandMark } from "./ui/BrandMark.jsx";

const INTRO_FIG = ["setup_sit", "setup_card", "setup_tall"];   // drawn figures for the three intro steps (fallback)
// Illustrations for the three intro steps (owner-supplied, 22 Dec 2026).
const INTRO_IMG = ["/illustrations/3-natural-posture.webp", "/illustrations/2-card.webp", "/illustrations/4-upright-posture.webp"];

// The person's own iris size from the card on the face. It belongs to the PERSON, not the
// device: on a shared laptop (school lab, office hot desk) a device-wide value would give
// the next person the previous person's eyes. So it is keyed by account, travels with the
// account's saved calibration (priorIrisMm), and is never stored for a signed-out user.
const okIris = v => v > 9 && v < 14;
const irisKey = uid => `posmoz_iris_mm:${uid}`;
const loadIrisMm = uid => { if (!uid) return null; try { const v = Number(localStorage.getItem(irisKey(uid))); return okIris(v) ? v : null; } catch { return null; } };
const storeIrisMm = (uid, mm) => { if (!uid || !okIris(mm)) return; try { localStorage.setItem(irisKey(uid), String(mm)); } catch { /* ignore */ } };
// Clean up the device-wide key an earlier version wrote.
try { localStorage.removeItem("posmoz_iris_mm"); } catch { /* ignore */ }
import { openPrintableCard } from "./features/analysis/printCard.js";
import qrcode from "qrcode-generator";


// runtime + models: self-hosted first, CDN second; CPU delegate where WebGL is software
import { loadVision, createTask, MP_SOURCES } from "./features/analysis/mediapipeLoader.js";

/** QR code for the phone calibration page, as an SVG string (no external service). */
function qrSvg(text) {
  if (!text) return "";
  try {
    const q = qrcode(0, "M"); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch { return ""; }
}

const CAPTURE_MS = 3000;       // seconds of *good* (all-green) time we measure
const TARGET_FRAMES = 30;      // frames expected in that time even on a slow CPU-only laptop
const READY_HOLD_MS = 1200;
const PREP_MS = 2500;         // "sit up tall · 3 2 1" before the neutral is measured

/**
 * Why this neutral must not be kept, or null. Medians over the captured frames:
 *   level  head pitch outside LEVEL_PITCH_RANGE (looking down at the keyboard, or back)
 *   tilt   eyes more than 8° off level (the same 8° the old warning used)
 *   neck   head (ear midpoint) more than 15° to one side of the shoulder midpoint
 */
function neutralProblem(frames, W, H) {
  const med = xs => { const a = xs.filter(Number.isFinite).sort((p, q) => p - q); return a.length ? a[a.length >> 1] : NaN; };
  const pr = med(frames.map(f => f.pitchRel));
  if (frames.filter(f => Number.isFinite(f.pitchRel)).length >= 5 && !(pr > LEVEL_PITCH_RANGE[0] && pr < LEVEL_PITCH_RANGE[1])) return "level";
  const deg = r => r * 180 / Math.PI;
  const tilt = med(frames.map(({ pose: q }) => q[2] && q[5] ? Math.abs(deg(Math.atan2((q[5].y - q[2].y) * H, (q[5].x - q[2].x) * W))) : NaN).map(a => a > 90 ? 180 - a : a));
  if (tilt > 8) return "tilt";
  const neck = med(frames.map(({ pose: q }) => {
    if (!q[7] || !q[8] || !q[11] || !q[12]) return NaN;
    const ex = (q[7].x + q[8].x) / 2 * W, ey = (q[7].y + q[8].y) / 2 * H, sx = (q[11].x + q[12].x) / 2 * W, sy = (q[11].y + q[12].y) / 2 * H;
    return Math.abs(deg(Math.atan2(ex - sx, sy - ey)));
  }));
  if (neck > 15) return "neck";
  return null;
}
const CARD_STALL_MS = 6000;      // no tag this long → show help (Apple HIG: assist as soon as progress stalls)
const AUTO_CONTINUE_MS = 2600;   // success screen → session, when nothing needs the person's attention    // all checks green this long → capture starts
const MAX_CAPTURE_MS = 15000;
const MIN_FRAMES = 10;
const FOCAL_KEY = "posmoz_camera_focal_v1";


// ── angle helpers — identical to the legacy wizard / postureEngine.js ─────────
const angleV = (p1, p2) => { const dx = Math.abs(p2.x - p1.x), dy = Math.abs(p2.y - p1.y); return dy < 0.001 ? 90 : Math.abs(Math.atan2(dx, dy) * 180 / Math.PI); };
const angleH = (p1, p2) => { const dx = Math.abs(p2.x - p1.x), dy = Math.abs(p2.y - p1.y); return dx < 0.001 ? 90 : Math.abs(Math.atan2(dy, dx) * 180 / Math.PI); };
const angleV_signed = (p1, p2) => { const dx = p2.x - p1.x, dy = Math.abs(p2.y - p1.y); return dy < 0.001 ? 0 : (Math.atan2(Math.abs(dx), dy) * 180 / Math.PI) * Math.sign(dx); };
const angleH_signed = (p1, p2) => { const dx = Math.abs(p2.x - p1.x), dy = p2.y - p1.y; return dx < 0.001 ? 0 : (Math.atan2(Math.abs(dy), dx) * 180 / Math.PI) * Math.sign(dy); };
function neckRefPoint(nose, midEar, noseVis) {   // MUST match postureEngine.js analyzeNeckLean
  const nw = (noseVis ?? 0) > 0.7 ? 0.15 : 0.0, ew = 1 - nw;
  return { point: { x: nose.x * nw + midEar.x * ew, y: nose.y * nw + midEar.y * ew }, correction: 5.0 * nw };
}
const r1 = v => Math.round(v * 10) / 10;

function loadFocal(camKey) {
  try { return JSON.parse(localStorage.getItem(FOCAL_KEY) || "{}")[camKey] || null; } catch { return null; }
}
function storeFocal(camKey, focalPx) {
  try {
    const all = JSON.parse(localStorage.getItem(FOCAL_KEY) || "{}");
    all[camKey] = { focalPx, at: new Date().toISOString() };
    localStorage.setItem(FOCAL_KEY, JSON.stringify(all));
  } catch { /* storage blocked — fine */ }
}

const TXT = {
  en: {
    title: "Smart Calibration", sub: "Measures your upright posture, about 30 seconds",
    steps: ["Frame", "Card", "Neutral"], quickTitle: "Quick check",
    introTitle: "Let's set you up", introSub: "About 30 seconds, once. Posmoz learns how you sit upright, so your score compares you with yourself, in real degrees and centimetres.",
    introSteps: [["🪑", "Sit the way you work", "Laptop where it usually is, light in front of you"], ["🪪", "Card on your forehead", "Lean in a little and slowly nod and turn your head"], ["🧍", "Sit tall for 3 seconds", "This becomes your own neutral"]],
    go: "Let's start", noCardNow: "I don't have the card now", printLink: "Print the card",
    phoneLink: "No card? Use your phone",
    phone: { title: "Show the code on your phone", sub: "Scan this with your phone's camera, or open the link on the phone. Turn the brightness all the way up.",
      start: "The code is on my phone", back: "Back", scan: "Scan with your phone's camera", why: "Why the phone works",
      note: "The phone gives your camera's lens, so the distance from your eye is in real cm. Your eye size is taken as the adult average (11.7 mm), which puts the distance within about 4 % for most people.",
      hint: "Hold the phone flat on your forehead, screen facing the camera",
      howTitle: "How to hold it", howSteps: ["Open the link on your phone and turn the brightness all the way up", "Hold the phone flat against your forehead, screen toward the laptop camera", "Nod slowly up and down, then left and right, until the bars turn green"],
      onHead: "Phone on your forehead", flat: "Optional: lay the phone flat on the desk, screen up, where the camera can see it, to measure the camera's tilt", stall: "Can't see the code yet: turn the phone's brightness up and tilt it a little if light reflects off the screen.", stallDark: "Can't see the code yet: the room is dark, so the bright phone screen washes out. Lower the phone brightness to about half, or turn on a light in front of you." },
    likeThis: "Like this",
    stallCard: "Can't see the card yet: make sure the whole black square is visible and there's no glare on it.",
    noCardInstead: "Continue without the card",
    frameTitle: "Fit yourself in the outline", cardTitle: "Card on your forehead", neutralTitle: "Sit tall and look at the screen",
    sitBackTitle: "Card done. Now sit back the way you work", sitBackSub: "Leaning in was only for the card",
    doneTitle: "You're all set", doneSub: "Your session starts now", continueNow: "Start now",
    factDist: "Distance", factCam: "Camera tilt", factQuality: "Calibration",
    gradeNoCard: "Good, no card", whyLower: "What lowered it:", camNoCard: "needs the card",
    intro: ["Sit upright the way you want to sit while working", "Laptop at its usual spot, screen tilted toward you", "Good light in front of you, not behind"],
    start: "Start", skip: "Skip for now", loading: "Loading AI models…",
    setup: "Get into position", setupSub: "Capture starts automatically when everything is green",
    capture: "Hold still, measuring", paused: "Paused: ", readyMsg: "Perfect, hold still",
    done: "Calibration complete", finish: "Start analysis →", retry: "Recalibrate",
    card: {
      title: "Posmoz card", print: "Print the card", withCard: "Calibrate with the card", noCard: "Continue without a card",
      intro: "Hold the card on your forehead for about 15 seconds. It measures your camera's lens, your real distance and your own eye size, so every number is in real cm and degrees. Print it at actual size (100 %): it should be exactly the size of a bank card.",
      views: "Lean in a little toward the camera, hold the card flat on your forehead, tag facing the camera, and slowly nod and turn your head. You sit back after this step", flat: "Optional: lay the card flat on the desk where the camera can see it, to read the camera's tilt",
      skipFlat: "Skip this step", counter: "Angles captured",
      hints: { show: "Put the card on your forehead, tag facing the camera", closer: "Lean in toward the camera, for this step only", tiltMore: "Slowly nod and turn your head", turnOther: "Now the other way",
               hold: "Hold still a second", good: "Got it", lookStraight: "Look straight at the camera, card on your forehead", layFlat: "Lay it flat on the desk", holdFlat: "Hold, reading the desk angle", done: "Done" },
      retry: "Those angles didn't agree. Let's take them again, a bit slower.",
    },
    checksLabel: "Checks", checks: { person: "Only you", centered: "Centered", headroom: "Head height", distance: "Distance", facing: "Facing camera", level: "Head level", lighting: "Lighting", still: "Still" },
    prepTitle: "Sit up tall", prepSub: "Comfortable, not stiff: shoulders back and down, chin level, eyes on the screen",
    redo: { level: "You were looking down or up. Look at the screen and we'll take it again.", tilt: "Your head was tilted to one side. Keep it level and we'll take it again.",
            neck: "You were leaning to one side. Sit straight and we'll take it again.", spine: "Your back was leaning. Sit straight and we'll take it again." },
    hints: {
      person: "Make sure only you are in view, head and shoulders visible",
      centeredL: "Move a little to your left", centeredR: "Move a little to your right",
      headroomHigh: "Your eyes are too high in the frame. Tilt the screen back a bit",
      headroomLow: "Your head is too low in the frame. Tilt the screen forward a bit",
      headroomShoulders: "Move back a little so your shoulders show at the bottom",
      far: "Come a little closer", near: "Move back a little",
      lookDown: "You're looking down. Look at the screen", lookUp: "Your head is tipped back. Look straight at the screen",
      facing: "Look straight at the camera", dark: "Add light in front of you", bright: "Avoid strong light behind you",
      still: "Hold still for a moment",
    },
    quality: "Calibration quality", grade: { high: "High precision", good: "Good", low: "Low, recalibrate recommended" },
    reasons: { few_frames: "Not enough steady frames", movement: "You moved during measurement", outliers: "Some frames were unstable",
               distance_estimated: "Distance estimated (calibrate with the Posmoz card for real cm)", no_face_model: "Face model unavailable, head pose estimated" },
    distEst: "estimated", distMeas: "measured", distCard: "card", cam: "camera",
    labels: { neck: "Neck", tilt: "Head tilt", shoulder: "Shoulders", spine: "Spine", head: "Head pitch", dist: "Distance" },
    errCam: "Camera access denied. Please allow the camera and try again.",
    errModel: "Couldn't load the AI models. Check your internet connection and try again.",
    errFrames: "Couldn't get enough steady frames. Check the list below and try again.",
    warnNeck: "Neck was leaning during calibration. Sit taller and recalibrate.",
    warnTilt: "Head was tilted. Check chair and monitor height.",
    warnSpine: "Back was leaning. Sit against the backrest and recalibrate.",
    warnTitle: "Notes on your calibration posture",
  },
  ar: {
    title: "المعايرة الذكية", sub: "بتقيس قعدتك المظبوطة في حوالي 30 ثانية",
    steps: ["الإطار", "الكارت", "وضعك الطبيعي"], quickTitle: "فحص سريع",
    introTitle: "يلا نظبطك", introSub: "حوالي 30 ثانية ومرة واحدة بس. Posmoz بيتعلم قعدتك المظبوطة، فالسكور بيقارنك بنفسك، بالدرجة والسم الحقيقيين.",
    introSteps: [["🪑", "اقعد زي ما بتشتغل", "اللابتوب في مكانه والنور قدامك"], ["🪪", "الكارت على جبهتك", "قرّب شوية وهز راسك بالراحة فوق وتحت ويمين وشمال"], ["🧍", "اقعد مفرود ٣ ثواني", "ده هيبقى وضعك الطبيعي"]],
    go: "يلا نبدأ", noCardNow: "مش معايا الكارت دلوقتي", printLink: "اطبع الكارت",
    phoneLink: "مفيش كارت؟ استخدم موبايلك",
    phone: { title: "اعرض الكود على موبايلك", sub: "صوّر الكود ده بكاميرا الموبايل، أو افتح الرابط على الموبايل. علّي الإضاءة للآخر.",
      start: "الكود ظاهر على موبايلي", back: "رجوع", scan: "صوّره بكاميرا الموبايل", why: "ليه الموبايل بينفع",
      note: "الموبايل بيعرّفنا عدسة الكاميرا، فالمسافة من عينك بتطلع بالسم الحقيقي. مقاس عينك بيتحسب من متوسط الكبار (11.7 مم)، وده بيخلي المسافة مضبوطة في حدود 4% تقريبًا لمعظم الناس.",
      hint: "امسك الموبايل مفرود على جبهتك والشاشة ناحية الكاميرا",
      howTitle: "إزاي تمسكه", howSteps: ["افتح الرابط على الموبايل وعلّي الإضاءة للآخر", "حط الموبايل مفرود على جبهتك، والشاشة ناحية كاميرا اللابتوب", "حرّك راسك بالراحة فوق وتحت، وبعدين يمين وشمال، لحد ما الشُرط تخضر"],
      onHead: "الموبايل على جبهتك", flat: "اختياري: حط الموبايل نايم على الترابيزة والشاشة لفوق في مكان الكاميرا شايفاه، عشان نعرف ميل الكاميرا", stall: "لسه مش شايف الكود: علّي إضاءة الموبايل، وميّله شوية لو فيه نور بيعكس على الشاشة.", stallDark: "لسه مش شايف الكود: الأوضة ضلمة فشاشة الموبايل بتطلع منوّرة زيادة. وطّي إضاءة الموبايل للنص تقريبًا، أو ولّع نور قدامك." },
    likeThis: "زي كده",
    stallCard: "لسه مش شايف الكارت: اتأكد إن المربع الأسود باين كله ومفيش نور بيعكس عليه.",
    noCardInstead: "كمّل من غير كارت",
    frameTitle: "خلّي نفسك جوه الإطار", cardTitle: "الكارت على جبهتك", neutralTitle: "اقعد مفرود وبص للشاشة",
    sitBackTitle: "الكارت خلص. ارجع اقعد زي ما بتشتغل", sitBackSub: "التقريب كان عشان الكارت بس",
    doneTitle: "كده جاهز", doneSub: "الجلسة هتبدأ دلوقتي", continueNow: "ابدأ دلوقتي",
    factDist: "المسافة", factCam: "ميل الكاميرا", factQuality: "المعايرة",
    gradeNoCard: "كويسة، من غير كارت", whyLower: "اللي نزّلها:", camNoCard: "محتاج الكارت",
    intro: ["اقعد مستقيم بالشكل اللي عايز تشتغل بيه", "اللابتوب في مكانه المعتاد والشاشة مايلة ناحيتك", "خلي النور قدامك مش وراك"],
    start: "ابدأ", skip: "تخطي دلوقتي", loading: "جاري تحميل موديلات الذكاء الاصطناعي…",
    setup: "اظبط مكانك", setupSub: "التصوير هيبدأ لوحده لما كل حاجة تبقى خضرا",
    capture: "اثبت، جاري القياس", paused: "متوقف: ", readyMsg: "تمام، اثبت كده",
    done: "المعايرة خلصت", finish: "ابدأ التحليل ←", retry: "أعد المعايرة",
    card: {
      title: "كارت Posmoz", print: "اطبع الكارت", withCard: "عاير بالكارت", noCard: "كمّل من غير كارت",
      intro: "امسك الكارت على جبهتك حوالي 15 ثانية. بيقيس عدسة الكاميرا والمسافة الحقيقية ومقاس عينك إنت، فكل رقم يطلع بالسم والدرجة. اطبعه بالمقاس الحقيقي (100%): لازم يطلع قد كارت البنك بالظبط.",
      views: "قرّب شوية من الكاميرا، وحط الكارت مفرود على جبهتك والمربع باصص للكاميرا، وهز راسك بالراحة فوق وتحت ويمين وشمال. بعد الخطوة دي هترجع تقعد عادي", flat: "اختياري: حط الكارت نايم على الترابيزة في مكان الكاميرا شايفاه عشان نعرف ميل الكاميرا",
      skipFlat: "تخطّى الخطوة دي", counter: "زوايا اتسجلت",
      hints: { show: "حط الكارت على جبهتك والمربع باصص للكاميرا", closer: "قرّب وشك من الكاميرا، في الخطوة دي بس", tiltMore: "هز راسك بالراحة فوق وتحت ويمين وشمال", turnOther: "دلوقتي ناحية تانية",
               hold: "اثبت ثانية", good: "تمام", lookStraight: "بص للكاميرا على طول والكارت على جبهتك", layFlat: "حطه نايم على الترابيزة", holdFlat: "اثبت، بقيس ميل الترابيزة", done: "خلصنا" },
      retry: "الزوايا مطلعتش متفقة. هناخدها تاني بالراحة شوية.",
    },
    checksLabel: "الفحوصات", checks: { person: "إنت بس", centered: "في النص", headroom: "ارتفاع الراس", distance: "المسافة", facing: "باصص للكاميرا", level: "راسك مستقيمة", lighting: "الإضاءة", still: "ثابت" },
    prepTitle: "اقعد مفرود", prepSub: "مرتاح مش متشنج: كتافك لورا ولتحت، دقنك مستوية، وعينك على الشاشة",
    redo: { level: "كنت باصص لتحت أو لفوق. بص للشاشة وهناخدها تاني.", tilt: "راسك كانت مايلة على جنب. خليها مستقيمة وهناخدها تاني.",
            neck: "كنت مايل على جنب. اقعد مستقيم وهناخدها تاني.", spine: "ضهرك كان مايل. اقعد مستقيم وهناخدها تاني." },
    hints: {
      person: "اتأكد إنك لوحدك في الصورة وراسك وكتفك باينين",
      centeredL: "اتحرك شوية ناحية شمالك", centeredR: "اتحرك شوية ناحية يمينك",
      headroomHigh: "عينك عالية في الصورة، ميّل الشاشة لورا شوية",
      headroomLow: "راسك واطية في الصورة، ميّل الشاشة لقدام شوية",
      headroomShoulders: "ارجع لورا شوية عشان كتافك تبان تحت",
      far: "قرّب شوية", near: "ارجع لورا شوية",
      lookDown: "انت باصص لتحت. بص للشاشة", lookUp: "راسك مرجوعة لورا. بص للشاشة على طول",
      facing: "بص للكاميرا على طول", dark: "زوّد النور اللي قدامك", bright: "ابعد عن النور القوي اللي وراك",
      still: "اثبت لحظة",
    },
    quality: "جودة المعايرة", grade: { high: "دقة عالية", good: "كويسة", low: "ضعيفة، يُفضّل تعيدها" },
    reasons: { few_frames: "اللقطات الثابتة مش كفاية", movement: "اتحركت أثناء القياس", outliers: "فيه لقطات مش مستقرة",
               distance_estimated: "المسافة تقديرية (عاير بكارت Posmoz عشان سم حقيقي)", no_face_model: "موديل الوش مش متاح، ميل الراس تقديري" },
    distEst: "تقديرية", distMeas: "مقاسة", distCard: "بالكارت", cam: "الكاميرا",
    labels: { neck: "الرقبة", tilt: "ميل الراس", shoulder: "الكتفين", spine: "الضهر", head: "انحناء الراس", dist: "المسافة" },
    errCam: "الكاميرا مرفوضة. اسمح بالكاميرا وجرّب تاني.",
    errModel: "ما قدرتش أحمّل موديلات الذكاء الاصطناعي. اتأكد من النت وجرّب تاني.",
    errFrames: "ما قدرتش آخد لقطات ثابتة كفاية. بص على القايمة تحت وجرّب تاني.",
    warnNeck: "رقبتك كانت مايلة وقت المعايرة. اقعد أطول وأعدها.",
    warnTilt: "راسك كانت مايلة. راجع ارتفاع الكرسي والشاشة.",
    warnSpine: "ضهرك كان مايل. اسند على الكرسي وأعد المعايرة.",
    warnTitle: "ملاحظات على وضعك وقت المعايرة",
  },
};


export function CalibrationWizard({ uid, onDone, onSkip, cs, lang = "en", priorIrisMm = null, quick = null, carryPitch = null,
  stream: extStream = null, embedded = false, onStepChange = null }) {
  // embedded: drawn inside the live page's camera panel (same place, same look as the
  // session), and with `stream` it uses the camera the session already opened instead
  // of opening a second one, so calibration → countdown → session is one continuous view.
  const extRef = useRef(extStream);
  extRef.current = extStream;
  useBodyScrollLock();
  const t = TXT[lang] || TXT.en;
  const isAr = lang === "ar";
  const C = cs || { bg: "#0d1a2e", card: "#05101f", border: "rgba(148,163,184,.1)", text: "#f0f4f8", muted: "#7b8aa3", blue: "#1a56db" };

  // quick = the 5-second re-check after a change of place: frame + sit tall, no intro and
  // no card (the lens and the person's iris size did not change)
  const [step, setStep] = useState(quick ? "setup" : "intro");           // intro | phone | setup | card | capture | done
  const [modelsReady, setModelsReady] = useState(false);
  const [checks, setChecks] = useState(null);
  const [live, setLive] = useState({ distCm: NaN, distSource: "estimated" });
  const [progress, setProgress] = useState(0);
  const [prepLeft, setPrepLeft] = useState(0);
  const [redoMsg, setRedoMsg] = useState("");
  const [cardState, setCardState] = useState(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  // tell the page where the calibration stands (calibrationState.js); null once closed
  const stepCbRef = useRef(onStepChange); stepCbRef.current = onStepChange;
  useEffect(() => { stepCbRef.current?.(step, !!error); }, [step, error]);
  useEffect(() => () => stepCbRef.current?.(null, false), []);

  const videoRef = useRef(null), canvasRef = useRef(null), lumaCanvas = useRef(null), cardCanvas = useRef(null);
  const streamRef = useRef(null), poseRef = useRef(null), faceRef = useRef(null), rafRef = useRef(null);
  const sharedRef = useRef({ pose: false, face: false });
  const stepRef = useRef(step); stepRef.current = step;
  const st = useRef(quick ? { wantCard: false } : {});   // mutable loop state
  // Card result → loop state (same path for the automatic finish and "skip the desk step").
  const applyCardRef = useRef(null);
  // Phone/tablet: the motion sensor gives the camera pitch, so the desk step is not needed.
  const tiltRef = useRef(null);
  const startTilt = () => { if (!tiltRef.current) startTiltReader().then(r => { tiltRef.current = r; }).catch(() => {}); };
  applyCardRef.current = r => {
    const s = st.current;
    s.cardResult = r; s.focal = r.focalPx; s.focalSource = "card";
    s.cameraTilt = Number.isFinite(r.pitchDeg) ? { pitchDeg: r.pitchDeg, source: r.pitchSource || "card" } : null;
    if (r.irisMm) { s.irisMm = r.irisMm; s.irisSource = "card"; storeIrisMm(uid, r.irisMm); }
    storeFocal(s.camKey, r.focalPx);
  };

  useEffect(() => {
    const h = e => { if (e.key === "Escape") onSkip?.(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onSkip]);

  const stopAll = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (streamRef.current && streamRef.current !== extRef.current) streamRef.current.getTracks().forEach(tr => tr.stop());
    streamRef.current = null;
    // The app's own models (see useSharedModels below) stay open for the session.
    if (!sharedRef.current.pose) { try { poseRef.current?.close(); } catch { /* already closed */ } }
    if (!sharedRef.current.face) { try { faceRef.current?.close(); } catch { /* already closed */ } }
    poseRef.current = null; faceRef.current = null; sharedRef.current = { pose: false, face: false };
    tiltRef.current?.stop(); tiltRef.current = null;
  }, []);
  useEffect(() => () => stopAll(), [stopAll]);

  // ── finish: robust baseline from the good frames ──────────────────────────
  const finish = useCallback(async () => {
    stepCbRef.current?.("validating", false);
    const s = st.current;
    const frames = s.frames || [];
    if (frames.length < MIN_FRAMES) {
      setError(t.errFrames); s.frames = []; s.readySince = null; setProgress(0); setStep("setup");
      return;
    }
    const { W, H } = s;
    const series = { neck: [], tilt: [], shoulder: [], spine: [], neck_s: [], tilt_s: [], shoulder_s: [], spine_s: [], rounded: [], ipd: [], swpx: [], noseDrop: [], trunk: [], torso: [] };
    frames.forEach(({ pose: q }) => {
      const P = i => ({ x: (q[i]?.x ?? 0) * W, y: (q[i]?.y ?? 0) * H });
      const lSh = P(11), rSh = P(12), lEar = P(7), rEar = P(8), lEye = P(2), rEye = P(5), lHip = P(23), rHip = P(24);
      const nose = P(0);
      const midSh = { x: (lSh.x + rSh.x) / 2, y: (lSh.y + rSh.y) / 2 };
      const midEar = { x: (lEar.x + rEar.x) / 2, y: (lEar.y + rEar.y) / 2 };
      const midHip = { x: (lHip.x + rHip.x) / 2, y: (lHip.y + rHip.y) / 2 };
      const { point: neckRef, correction } = neckRefPoint(nose, midEar, q[0]?.visibility);
      series.neck.push(Math.max(0, angleV(midSh, neckRef) - correction));
      series.tilt.push(angleH(lEye, rEye));
      series.shoulder.push(angleH(lSh, rSh));
      series.spine.push(angleV(midHip, midSh));
      series.neck_s.push(angleV_signed(midSh, neckRef));
      series.tilt_s.push(angleH_signed(lEye, rEye));
      series.shoulder_s.push(angleH_signed(lSh, rSh));
      series.spine_s.push(angleV_signed(midHip, midSh));
      const shW = Math.abs(rSh.x - lSh.x);
      if (shW > 1) series.rounded.push((midSh.y - midEar.y) / shW);
      series.swpx.push(Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y));   // neutral shoulder width (forward-head model)
      if ((q[2]?.visibility ?? 1) > 0.5 && (q[5]?.visibility ?? 1) > 0.5) series.ipd.push(Math.abs(q[5].x - q[2].x));
      // Same neutral ratios the legacy wizard captures (postureEngine reads them):
      // nose-below-eyeline / eye span, shoulder width / IPD, shoulder-hip span / shoulder width.
      const eyeSpanPx = Math.abs(rEye.x - lEye.x);
      if (eyeSpanPx > 2 && (q[0]?.visibility ?? 0) > 0.5) series.noseDrop.push((nose.y - (lEye.y + rEye.y) / 2) / eyeSpanPx);
      if (eyeSpanPx > 2 && shW > 1) series.trunk.push(shW / eyeSpanPx);
      if (shW > 1 && (q[23]?.visibility ?? 0) > 0.5 && (q[24]?.visibility ?? 0) > 0.5) {
        const torsoPx = midHip.y - midSh.y;
        if (torsoPx > 0) series.torso.push(torsoPx / shW);
      }
    });
    const R = {}; let rejected = 0, total = 0;
    for (const k of Object.keys(series)) { R[k] = robustMean(series[k]); rejected += R[k].rejected; total += R[k].kept + R[k].rejected; }

    const heads = frames.map(f => f.head).filter(Boolean);
    const irises = frames.map(f => f.irisPx).filter(v => v > 1);
    const irisPx = median(irises);
    // The focal length comes from the card (or a previous card calibration of this
    // camera). Nobody types a distance: with a real focal length the iris gives it.
    const focal = s.focal, focalSource = s.focalSource;
    const distanceMeasured = focalSource === "card";
    const irisMm = s.irisMm || null, irisSource = s.irisSource || "population";
    // Quick re-check with the camera where it was: keep the measured camera tilt.
    if (!Number.isFinite(s.cameraTilt?.pitchDeg) && Number.isFinite(carryPitch?.pitch_deg))
      s.cameraTilt = { pitchDeg: carryPitch.pitch_deg, source: carryPitch.pitch_source || "card" };
    // No card on the desk (or no card at all): the phone's sensor, when there is one.
    if (!Number.isFinite(s.cameraTilt?.pitchDeg) && Number.isFinite(tiltRef.current?.pitch))
      s.cameraTilt = { pitchDeg: tiltRef.current.pitch, source: "sensor" };
    const distNow = distanceFromIris(irisPx, focal, irisMm);

    const baseline = {
      neck_angle: r1(R.neck.value), head_tilt: r1(R.tilt.value),
      shoulder_tilt: r1(R.shoulder.value), spine_angle: r1(R.spine.value),
      frames_used: frames.length, calibrated_at: new Date().toISOString(),
    };
    const warnings = [];
    if (baseline.neck_angle > 18) warnings.push(t.warnNeck);
    if (baseline.head_tilt > 8) warnings.push(t.warnTilt);
    if (baseline.spine_angle > 15) warnings.push(t.warnSpine);
    if (warnings.length) baseline.quality_warnings = warnings;

    const tol = (base, ok, bad) => ({ ideal: base, ok: Math.max(ok, Math.abs(base) * 0.3 + ok * 0.5), bad: Math.max(bad, Math.abs(base) * 0.5 + bad * 0.5) });
    const quality = calibrationQuality({
      validFrames: frames.length, targetFrames: TARGET_FRAMES,
      spreads: { neck: R.neck.spread, tilt: R.tilt.spread, shoulder: R.shoulder.spread, spine: R.spine.spread },
      distanceMeasured: distanceMeasured || focalSource === "stored", faceTracked: heads.length >= frames.length * 0.6,
      rejectedRatio: total ? rejected / total : 0,
    });

    const calib = {
      ...baseline,
      tolerances: {
        neck_angle: tol(baseline.neck_angle, 7, 20), head_tilt: tol(baseline.head_tilt, 3, 10),
        shoulder_tilt: tol(baseline.shoulder_tilt, 3, 10), spine_angle: tol(baseline.spine_angle, 5, 15),
      },
      offsets: { neck_angle: r1(R.neck_s.value), head_tilt: r1(R.tilt_s.value), shoulder_tilt: r1(R.shoulder_s.value), spine_angle: r1(R.spine_s.value) },
      asymmetric_correction: true,
      ...(R.rounded.kept >= 5 ? { rounded_neutral: Math.round(R.rounded.value * 1000) / 1000 } : {}),
      ...(R.noseDrop.kept >= 5 ? { nose_drop_neutral: Math.round(R.noseDrop.value * 1000) / 1000 } : {}),
      ...(R.trunk.kept    >= 5 ? { trunk_ratio_neutral: Math.round(R.trunk.value * 1000) / 1000 } : {}),
      ...(R.torso.kept    >= 5 ? { torso_ratio_neutral: Math.round(R.torso.value * 1000) / 1000 } : {}),
      // v2 additions (ignored by older engine code)
      calib_version: 2,
      calib_quality: quality,
      spreads_deg: { neck: r1(R.neck.spread), tilt: r1(R.tilt.spread), shoulder: r1(R.shoulder.spread), spine: r1(R.spine.spread) },
      camera: { width: W, height: H, focal_px: Math.round(focal), focal_source: focalSource,
        // which camera this was (per-site id from the browser): the live session uses the
        // focal length and neutral only on the same camera
        ...(s.deviceId ? { device_id: s.deviceId } : {}),
        ...(s.cardResult ? { card_views: s.cardResult.views, card_reproj_px: Math.round(s.cardResult.reprojPx * 100) / 100 } : {}),
        ...(Number.isFinite(s.cameraTilt?.pitchDeg) ? { pitch_deg: r1(s.cameraTilt.pitchDeg), pitch_source: s.cameraTilt.source || "card" } : {}) },
      ...(irisPx > 1 ? { iris_px_neutral: r1(irisPx), iris_frac_neutral: Math.round((irisPx / W) * 1e5) / 1e5 } : {}),
      // the person's own iris diameter (card held on the face); distanceFromIris() uses it
      ...(irisMm ? { iris_mm: irisMm } : {}), iris_source: irisSource,
      ...(s.cardResult?.faceDistCm ? { card_face_dist_cm: s.cardResult.faceDistCm } : {}),
      ...(s.cardResult?.headCheck ? { head_check: s.cardResult.headCheck } : {}),
      ...(R.swpx.kept >= 3 ? { shoulder_px_neutral: r1(R.swpx.value) } : {}),
      ...(heads.length ? { head_pose_neutral: {
        pitch: r1(median(heads.map(h => h.pitch))), yaw: r1(median(heads.map(h => h.yaw))), roll: r1(median(heads.map(h => h.roll))) } } : {}),
    };
    // Same distance contract the engine already uses: distCm = distCalibFactor / ipdFraction.
    // Written when the distance is measured now, or when this camera was measured before.
    const ipdFrac = R.ipd.value;
    if (Number.isFinite(distNow) && ipdFrac > 0 && (distanceMeasured || focalSource === "stored")) {
      calib.distance_calibrated_cm = Math.round(distNow);
      calib.distance_source = distanceMeasured ? "iris_card_focal" : "iris_stored_camera";
      calib.distCalibFactor = Math.round(distNow * ipdFrac * 1e5) / 1e5;
      calib.knownDistCm = Math.round(distNow);
    } else if (Number.isFinite(distNow)) {
      calib.distance_estimate_cm = Math.round(distNow);
      // Without the card the distance is an estimate, but the session must use
      // the SAME estimate the done screen showed: it used a second method
      // (shoulder width) and said 80 cm here, then 56 and 47 cm at setup
      // (23 Dec). Kept apart from distCalibFactor so readings stay marked "≈".
      if (ipdFrac > 0) calib.distEstimateFactor = Math.round(distNow * ipdFrac * 1e5) / 1e5;
    }

    // background signature for "camera moved since calibration" — kept on this device only
    try {
      const last = frames[frames.length - 1]?.pose;
      const box = last && bboxFromPose(last, 1, 1);
      const sig = box && videoRef.current && captureSignature(videoRef.current, box, {});
      if (sig) saveReferenceSignature(sig, { at: calib.calibrated_at, W, H });
    } catch { /* optional */ }
    stopAll();
    setResult(calib);
    setStep("done");
    if (uid) { try { await saveCalibration(uid, calib); } catch (e) { console.warn("Calibration save:", e); } }
    try { localStorage.setItem("posture_calibration", JSON.stringify(calib)); } catch { /* ignore */ }
  }, [stopAll, t, uid, carryPitch]);
  const finishRef = useRef(finish); finishRef.current = finish;   // loop always calls the latest

  // ── camera + models + loop (one load for setup and capture) ───────────────
  const running = step === "card" || step === "setup" || step === "capture";
  useEffect(() => {
    if (!running || rafRef.current) return;
    let destroyed = false;
    (async () => {
      try {
        const ext = extRef.current && extRef.current.getVideoTracks().some(t => t.readyState === "live") ? extRef.current : null;
        const stream = ext || await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: "user" } }, audio: false });
        if (destroyed) { if (!ext) stream.getTracks().forEach(tr => tr.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current; v.srcObject = stream; await v.play();
        const set = stream.getVideoTracks()[0]?.getSettings?.() || {};
        st.current.camKey = `${set.deviceId || "default"}@${v.videoWidth}x${v.videoHeight}`;
        st.current.deviceId = set.deviceId || null;
      } catch { setError(t.errCam); return; }

      // The app loads the pose and face models once, in the background, for the
      // live session (App.jsx, visionClient.js). Building a second pair here froze
      // the page and the video for about 3.5 s at "Loading AI models" (23 Dec, long
      // frames of 3536 and 1166 ms): starting a model compiles its GPU programs on
      // the main thread. The shared ones are already compiled and warmed up, so they
      // are used when they exist. They run on the main thread ("main" mode), which
      // answers for the frame it is given; the worker client answers one frame late,
      // which the card step cannot use, so in worker mode this still builds its own.
      // The shared pose looks for one person, so the "someone else in the picture"
      // check only applies when calibration had to build its own model.
      // If the app is still loading them, wait for those rather than build a second pair.
      for (let i = 0; i < 60 && typeof window !== "undefined" && !window.__mpPose && window.__mpLoading && !destroyed; i++) {
        await new Promise(r => setTimeout(r, 250));
      }
      if (destroyed) return;
      const shared = typeof window !== "undefined" ? window.__mpPose : null;
      // Worker mode: pose and face run off the page in the app's vision worker. Each call
      // returns the newest finished result (or "pending"), about one inference behind the
      // frame; the loop below keeps the last result until a new one arrives.
      if (shared?.detectForVideo && shared.info?.mode === "worker" && shared.faceDetector?.detectForVideo) {
        poseRef.current = shared; sharedRef.current.pose = true;
        faceRef.current = shared.faceDetector; sharedRef.current.face = true;
        st.current.async = true;
      }
      if (!poseRef.current && shared?.detectForVideo && shared.info?.mode === "main") {
        poseRef.current = shared; sharedRef.current.pose = true;
        try {
          const f = await shared.faceTask;
          if (f?.detectForVideo) { faceRef.current = f; sharedRef.current.face = true; }
        } catch { /* built below */ }
      }
      if (!poseRef.current || !faceRef.current) {
        const { mod, fileset: fr, source } = await loadVision();
        const urls = k => [...new Set([source[k], ...MP_SOURCES.map(m => m[k])])];
        const make = async (Cls, model, extra) => (await createTask(Cls, fr, model, { runningMode: "VIDEO", ...extra })).task;
        if (!poseRef.current) {
          poseRef.current = await make(mod.PoseLandmarker, urls("pose"), {
            numPoses: 2, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
        }
        if (!faceRef.current) {
          try {
            faceRef.current = await make(mod.FaceLandmarker, urls("face"), {
              numFaces: 1, outputFacialTransformationMatrixes: true, outputFaceBlendshapes: false });
          } catch (e) { console.warn("Face landmarker unavailable:", e?.message); faceRef.current = null; }
        }
      }
      if (destroyed) return;

      const v = videoRef.current;
      const s = st.current;
      Object.assign(s, { W: v.videoWidth, H: v.videoHeight, frames: [], readySince: null, captureStart: null,
        prev: null, prevT: null, motion: NaN, luma: NaN, head: null, irisPx: NaN, n: 0 });
      const stored = loadFocal(s.camKey);
      s.focal = stored?.focalPx || focalFromHfov(s.W);
      s.focalSource = stored ? "stored" : "estimated";
      s.card = createCardSession(s.W, s.H, { mode: "face", sized: !s.phoneTag });
      s.irisMm = loadIrisMm(uid) ?? (uid && okIris(priorIrisMm) ? priorIrisMm : null);
      s.irisSource = s.irisMm ? "stored" : "population";
      setModelsReady(true);

      const tick = () => {
        if (destroyed) return;
        rafRef.current = requestAnimationFrame(tick);
        const t0 = performance.now();
        try { step1(); } finally {
          const spent = performance.now() - t0;
          if (spent > 30) s.idleUntil = performance.now() + Math.min(spent, 250);
        }
      };
      const step1 = () => {
        if (v.readyState < 2) return;
        const now = performance.now();
        // Frame budget: after a frame that took T ms of work, leave at least T ms
        // free before the next one, so the browser keeps painting the video and
        // the page. Running pose + face + code finder back to back on every frame
        // held the main thread 150-300 ms at a time, and the picture fell seconds
        // behind the camera (23 Dec, card step never filled).
        if (s.idleUntil && now < s.idleUntil) return;
        s.n++;
        const mode0 = stepRef.current;
        let pose = null, people = 0;
        // The card step does not need the body every frame: the code and the
        // face do the work there. Pose runs on every 6th frame to keep framing.
        let freshPose = false;
        if (s.async || mode0 !== "card" || s.n % 6 === 0 || !s.prevPose) {
          try {
            const res = poseRef.current.detectForVideo(v, now);
            if (res?.pending) { pose = s.prevPose; people = s.prevPeople || 0; }
            else {
              people = res.landmarks?.length || 0; pose = res.landmarks?.[0] || null;
              s.prevPose = pose; s.prevPeople = people; freshPose = true;
            }
          } catch { return; }
        } else { pose = s.prevPose; people = s.prevPeople || 0; }
        if (faceRef.current && (s.async || s.n % 2 === 0)) {
          try {
            const fres = faceRef.current.detectForVideo(v, now);
            if (!fres) throw 0;                       // worker: nothing new yet, keep the last
            const face = fres.faceLandmarks?.[0];
            s.head = fres.facialTransformationMatrixes?.[0] ? headPoseFromMatrix(fres.facialTransformationMatrixes[0].data) : null;
            const ip = irisDiameterPx(face, s.W, s.H);
            // raw, same-frame reading for the card on the face (the smoothed value lags)
            s.faceRead = s.head && Number.isFinite(ip) ? { n: s.n, irisPx: ip, pitch: HEAD_PITCH_SIGN * s.head.pitch, yaw: s.head.yaw } : null;
            s.irisPx = Number.isFinite(ip) ? (Number.isFinite(s.irisPx) ? s.irisPx * 0.7 + ip * 0.3 : ip) : NaN;
          } catch { /* keep last */ }
        }
        if (s.n % 15 === 0) s.luma = frameLuma(v, lumaCanvas);
        const dtMs = s.prevT ? now - s.prevT : 0;
        const newPose = freshPose || !s.async;   // worker: a repeated pose is not a still frame
        if (newPose && pose && s.prev) {
          const m = poseMotion(s.prev, pose, (now - s.prevMoveT) / 1000);
          s.motion = Number.isFinite(s.motion) ? s.motion * 0.8 + m * 0.2 : m;
        }
        if (newPose) { s.prev = pose; s.prevMoveT = now; }
        s.prevT = now;
        const distCm = distanceFromIris(s.irisPx, s.focal, s.irisMm);
        // head pitch against the line from the camera to the eyes (see framingChecks "level")
        s.pitchRel = NaN;
        if (s.head && pose && s.focal > 0) {
          const eyeY = ((pose[2]?.y ?? pose[0].y) + (pose[5]?.y ?? pose[0].y)) / 2 * s.H;
          s.pitchRel = HEAD_PITCH_SIGN * s.head.pitch - Math.atan((s.H / 2 - eyeY) / s.focal) * 180 / Math.PI;
        }
        const ch = framingChecks({ pose, people, head: s.head, distCm, luma: s.luma, motion: s.motion, pitchRel: s.pitchRel, distMeasured: s.focalSource !== "estimated" });

        const mode = stepRef.current;
        if (window.__PZ_DEBUG) window.__pzc = { mode, ready: ch.ready, fail: ch.firstFail, since: s.readySince ? Math.round(now - s.readySince) : null, n: s.n };
        if (mode === "card") {
          // detection is ~10-30 ms on a laptop; every 2nd frame keeps the preview smooth
          const tag = s.n % 2 === 0 ? detectTagInVideo(v, cardCanvas.current || (cardCanvas.current = document.createElement("canvas")), 800, { last: s.lastTag }) : undefined;
          if (tag !== undefined) {
            // Main thread: face and code read from the same frame. Worker: the face result
            // is up to ~3 frames older; the card step asks the person to hold still.
            const faceOk = s.faceRead && (s.async ? s.n - s.faceRead.n <= 3 : s.faceRead.n === s.n);
            const cs = s.card.feed(tag, faceOk ? s.faceRead : null);
            s.lastTag = tag;
            if (tag) s.cardSeenAt = now;
            const stall = !tag && now - (s.cardSeenAt ?? now) > CARD_STALL_MS;
            // re-render only when something the person sees changes (not 15× a second)
            const key = `${cs.phase}|${cs.hint}|${cs.views}|${cs.error}|${stall}`;
            if (key !== s.cardKey) { s.cardKey = key; setCardState({ ...cs, stall }); }
            const sensorPitch = tiltRef.current?.pitch;
            if (cs.phase === "flat" && Number.isFinite(sensorPitch)) {
              const done = s.card.skipFlat();
              applyCardRef.current({ ...done.result, pitchDeg: sensorPitch, pitchSource: "sensor" }); setStep("setup");
            } else if (cs.phase === "done") { applyCardRef.current(cs.result); setStep("setup"); }
          }
          const cst = s.card.state;
          drawTag(canvasRef.current, s.lastTag, s.W, s.H, cst.hint === "good" || cst.hint === "holdFlat", cst.views, cst.need);
          return;
        }
        if (mode === "setup") {
          s.readySince = ch.ready ? (s.readySince ?? now) : null;
          if (s.readySince && now - s.readySince > READY_HOLD_MS) {
            s.readySince = null;
            if (s.wantCard && !s.cardResult) { s.cardSeenAt = now; setCardState(null); setStep("card"); }
            else { s.frames = []; s.readyMs = 0; s.prepUntil = now + PREP_MS; s.captureStart = now + PREP_MS; setPrepLeft(Math.ceil(PREP_MS / 1000)); setError(""); setStep("capture"); }
          }
        } else if (mode === "capture") {
          // a short count-in first: "sit up tall", so the neutral is the posture they mean to keep
          if (now < (s.prepUntil || 0)) {
            const left = Math.ceil((s.prepUntil - now) / 1000);
            if (left !== s.prepShown) { s.prepShown = left; setPrepLeft(left); }
          } else {
            if (s.prepShown) { s.prepShown = 0; setPrepLeft(0); }
            if (ch.ready) {
              // in worker mode only a new pose is a new frame; repeats would weight the median
              if (freshPose || !s.async) s.frames.push({ pose: pose.map(p => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility })), head: s.head, irisPx: s.irisPx, pitchRel: s.pitchRel });
              s.readyMs += Math.min(dtMs, 500);   // a stalled frame can't count as a long steady stretch (≥2 fps devices)
            }
            const p = Math.min(1, s.readyMs / CAPTURE_MS);
            setProgress(p);
            if ((p >= 1 && s.frames.length >= MIN_FRAMES) || now - s.captureStart > MAX_CAPTURE_MS) {
              // A neutral taken leaning, tilted or looking down is refused and taken again
              // (twice at most; after that it is kept with its warning, as before).
              const why = s.frames.length >= MIN_FRAMES ? neutralProblem(s.frames, s.W, s.H) : null;
              if (why && (s.redoCount || 0) < 2) {
                s.redoCount = (s.redoCount || 0) + 1;
                s.frames = []; s.readyMs = 0; s.prepUntil = now + PREP_MS + 1500; s.captureStart = s.prepUntil;
                setRedoMsg(t.redo[why]); setProgress(0);
              } else { s.redoCount = 0; setRedoMsg(""); cancelAnimationFrame(rafRef.current); rafRef.current = null; finishRef.current(); return; }
            }
          }
        }
        if (s.n % 4 === 0) {
          const key = `${ch.ready}|${ch.firstFail}|${ch.items.map(i => +i.ok).join("")}`;
          if (key !== s.checksKey) { s.checksKey = key; setChecks(ch); }
          if (s.n % 12 === 0) setLive({ distCm, distSource: s.focalSource });
        }
        draw(canvasRef.current, pose, s.W, s.H, ch.ready, mode === "capture" ? Math.min(1, s.readyMs / CAPTURE_MS) : null);
      };
      rafRef.current = requestAnimationFrame(tick);
    })().catch(e => { console.warn("Calibration init failed:", e); setError(t.errModel); });
    return () => { destroyed = true; };
    // the loop reads step through stepRef — it must not restart when step changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  // ── UI pieces ──────────────────────────────────────────────────────────────
  const hintFor = (key, value) => {
    const h = t.hints;
    if (key === "centered") return value < 0.5 ? h.centeredL : h.centeredR;
    // The head can sit well (eyes between 18 and 48 % from the top) while the check still
    // fails because the shoulders are at the bottom edge. That used to say "your head is
    // too low" to someone whose face was in the top third (23 Dec).
    if (key === "headroom") return value < 0.18 ? h.headroomHigh : value > 0.48 ? h.headroomLow : h.headroomShoulders;
    if (key === "distance") {
      if (Number.isFinite(value) && value > 1) return value > DIST_RANGE_CM[1] ? h.far : h.near;
      return value < 0.22 ? h.far : h.near;
    }
    if (key === "lighting") return value < 55 ? h.dark : h.bright;
    if (key === "level") return value > 0 ? h.lookDown : h.lookUp;
    return h[key];
  };
  const firstHint = checks && !checks.ready ? hintFor(checks.firstFail, checks.items.find(i => i.key === checks.firstFail)?.value) : null;
  const btn = (bg, color = "white") => ({ background: bg, border: "none", borderRadius: 10, padding: "12px 0", fontSize: 13, fontWeight: 600, color, cursor: "pointer" });

  // ── which of the three steps the person is on (frame → card → neutral) ──
  const wantCard = st.current.wantCard !== false;
  const stepIdx = step === "card" ? 1 : step === "capture" ? 2 : step === "setup" ? (st.current.cardResult ? 2 : 0) : step === "done" ? 3 : -1;
  const stepLabels = wantCard ? t.steps : [t.steps[0], t.steps[2]];
  const title = quick ? t.quickTitle : t.title;
  const shownIdx = wantCard ? stepIdx : (stepIdx === 3 ? 2 : stepIdx >= 2 ? 1 : stepIdx);
  const autoContinue = step === "done" && result && !(result.quality_warnings?.length) && result.calib_quality?.grade !== "low";
  const begin = (withCard, phone = false) => {
    const s = st.current;
    s.wantCard = withCard;
    if (!!s.phoneTag !== phone) {
      s.phoneTag = phone;
      if (s.W && !s.cardResult) s.card = createCardSession(s.W, s.H, { mode: "face", sized: !phone });
    }
    startTilt(); setCardState(null); setStep("setup");
  };
  const tagUrl = typeof window !== "undefined" ? `${window.location.origin}/tag.html${lang === "en" ? "?lang=en" : ""}` : "";

  // the one instruction that matters right now
  let headline = "", subline = "", good = false;
  if (step === "setup") {
    headline = st.current.cardResult ? t.sitBackTitle : t.frameTitle;
    subline = checks?.ready ? `✓ ${t.readyMsg}` : (firstHint || (st.current.cardResult ? t.sitBackSub : t.setup));
    good = !!checks?.ready;
  } else if (step === "card") {
    const phone = !!st.current.phoneTag;
    headline = cardState?.phase === "flat" ? (phone ? t.phone.flat : t.card.flat) : phone ? t.phone.onHead : t.cardTitle;
    const h = cardState?.hint || "show";
    // with the phone the person holds a phone, not a card: the "show" and "look straight" hints say so
    subline = cardState?.stall ? (phone ? (st.current.luma < 70 ? t.phone.stallDark : t.phone.stall) : t.stallCard) : phone && h === "show" ? t.phone.hint : t.card.hints[h];
    good = cardState?.hint === "good" || cardState?.hint === "holdFlat";
  } else if (step === "capture" && prepLeft > 0) {
    headline = `${t.prepTitle} · ${prepLeft}`;
    subline = redoMsg || t.prepSub;
    good = false;
  } else if (step === "capture") {
    headline = t.neutralTitle;
    subline = checks?.ready ? `${t.capture} · ${Math.round(progress * 100)}%` : `${t.paused}${firstHint || ""}`;
    good = !!checks?.ready;
  }

  const ui = (
    <div dir={isAr ? "rtl" : "ltr"} role="dialog" aria-modal="true" aria-label={t.title}
      style={{ position: embedded ? "absolute" : "fixed", inset: 0, zIndex: embedded ? 40 : 9000, background: "#020617", color: "#f8fafc", display: "flex", flexDirection: "column", fontFamily: "inherit", overflow: "hidden" }}>
      <style>{`
        @keyframes pzFade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
        @keyframes pzPop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.06);opacity:1}100%{transform:scale(1)}}
        @keyframes pzDraw{from{stroke-dashoffset:40}to{stroke-dashoffset:0}}
        @keyframes pzBar{from{transform:scaleX(0)}to{transform:scaleX(1)}}
        .pz-fade{animation:pzFade .35s ease backwards}
        .pz-link{background:none;border:none;color:#cbd5e1;cursor:pointer;font-size:13px;text-decoration:underline;text-underline-offset:3px;text-decoration-color:rgba(203,213,225,.4);padding:4px 2px;transition:color .2s ease,text-decoration-color .2s ease}
        .pz-link:hover{color:#fff;text-decoration-color:#93c5fd}
        .pz-phone{display:grid;grid-template-columns:1fr;gap:14px;--pz-qr:168px}
        @media (min-width:760px){.pz-phone{grid-template-columns:auto 1fr;gap:22px;align-items:center;--pz-qr:212px}}
        @media (max-height:700px) and (min-width:760px){.pz-phone{--pz-qr:180px}}
        @media (prefers-reduced-motion: reduce){.pz-fade,.pz-pop,.pz-pop path{animation:none!important}}
      `}</style>

      {/* top bar: brand · steps · close */}
      <div style={{ display: "flex", alignItems: "center", gap: embedded ? 8 : 12, padding: embedded ? "8px 10px" : "14px 18px", borderBottom: "1px solid rgba(148,163,184,.12)" }}>
        <BrandMark size={30} tile />
        <div style={{ fontSize: 14, fontWeight: 700 }}>{title}</div>
        <div style={{ flex: 1, display: "flex", justifyContent: "center", gap: 6, flexWrap: "wrap" }} aria-label="progress">
          {stepIdx >= 0 && stepLabels.map((l, i) => {
            const done = i < shownIdx, on = i === shownIdx;
            return (
              <div key={l} style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 11px", borderRadius: 99, fontSize: 12, fontWeight: 600,
                background: on ? "rgba(26,86,219,.22)" : done ? "rgba(16,185,129,.14)" : "rgba(148,163,184,.08)",
                color: on ? "#bfdbfe" : done ? "#6ee7b7" : "#94a3b8", border: `1px solid ${on ? "rgba(59,130,246,.5)" : "transparent"}`, transition: "all .3s" }}>
                <span>{done ? "✓" : <bdi>{i + 1}</bdi>}</span><span>{l}</span>
              </div>
            );
          })}
        </div>
        <button onClick={() => { stopAll(); onSkip?.(); }} aria-label={t.skip} title={t.skip}
          style={{ background: "rgba(148,163,184,.1)", border: "none", color: "#cbd5e1", width: 34, height: 34, borderRadius: 10, cursor: "pointer", fontSize: 16 }}>✕</button>
      </div>

      {/* Centred with two spacers, not justify-content:center: a step taller than the box
          (the phone step on a 674 px laptop screen or a small phone) was cut at the top, where
          scrolling cannot reach, and at the bottom, where its button was (24 Dec). The spacers
          shrink to nothing when the content is taller, so it scrolls from its first line. */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-start", padding: embedded ? "8px 10px 10px" : "12px 16px 16px", overflowY: "auto", WebkitOverflowScrolling: "touch" }}>
        {!(embedded && running) && <div aria-hidden="true" style={{ flex: "1 0 0" }} />}

        {step === "intro" && (
          <div className="pz-fade" style={{ width: "min(560px, 100%)", textAlign: "center" }}>
            <div style={{ fontSize: embedded ? 20 : 26, fontWeight: 800, marginBottom: 6 }}>{t.introTitle}</div>
            <div style={{ fontSize: embedded ? 12.5 : 14, color: "#94a3b8", lineHeight: 1.7, marginBottom: embedded ? 12 : 22 }}>{t.introSub}</div>
            <div style={{ display: "grid", gap: embedded ? 6 : 10, marginBottom: embedded ? 14 : 24, textAlign: "start" }}>
              {t.introSteps.map(([icon, a, b], i) => (
                <div key={i} className="pz-fade" style={{ position: "relative", display: "flex", gap: 14, alignItems: "center", background: "rgba(148,163,184,.06)", border: "1px solid rgba(148,163,184,.12)", borderRadius: 14, padding: embedded ? "7px 10px" : "13px 15px", animationDelay: `${80 + i * 70}ms`, textAlign: "start" }}>
                  <span aria-hidden="true" style={{ position: "absolute", top: 8, insetInlineEnd: 10, fontSize: 11, fontWeight: 700, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>{i + 1}/3</span>
                  <div style={{ flexShrink: 0 }} aria-hidden="true">
                    {INTRO_IMG[i] ? <img src={INTRO_IMG[i]} alt="" width={embedded ? 56 : 80} height={embedded ? 56 : 80} style={{ width: embedded ? 56 : 80, height: embedded ? 56 : 80, objectFit: "cover", borderRadius: 12, display: "block", background: "#eef2f8" }} /> : hasFigure(INTRO_FIG[i]) ? <ExerciseFigure id={INTRO_FIG[i]} size={embedded ? 48 : 64} color="#3b82f6" bg="rgba(26,86,219,.14)" /> : <span style={{ fontSize: 21 }}>{icon}</span>}
                  </div>
                  <div><div style={{ fontSize: 14, fontWeight: 700 }}>{a}</div><div style={{ fontSize: 12.5, color: "#94a3b8", marginTop: 2 }}>{b}</div></div>
                </div>
              ))}
            </div>
            <button onClick={() => begin(true)} style={{ ...btn("#1a56db"), width: "100%", padding: "14px 0", fontSize: 15, borderRadius: 12, marginBottom: 10 }}>{t.go}</button>
            <div style={{ display: "flex", justifyContent: "center", gap: 18, flexWrap: "wrap", fontSize: 13 }}>
              {/* One colour for the three secondary ways in (they were white, blue and green). */}
              <button className="pz-link link-btn" onClick={() => begin(false)}>{t.noCardNow}</button>
              <button className="pz-link link-btn" onClick={() => setStep("phone")}>{t.phoneLink}</button>
              <button className="pz-link link-btn" onClick={() => openPrintableCard(lang)}>{t.printLink}</button>
            </div>
          </div>
        )}

        {step === "phone" && (
          <div className="pz-fade" style={{ width: "min(820px, 100%)" }}>
            <div style={{ textAlign: "center", marginBottom: 14 }}>
              <div style={{ fontSize: embedded ? 19 : 23, fontWeight: 800, marginBottom: 4 }}>{t.phone.title}</div>
              <div style={{ fontSize: 13.5, color: "#94a3b8", lineHeight: 1.6 }}>{t.phone.sub}</div>
            </div>
            <div className="pz-phone">
              <div style={{ textAlign: "center" }}>
                <div style={{ background: "#fff", borderRadius: 14, padding: 10, width: "var(--pz-qr)", height: "var(--pz-qr)", margin: "0 auto 8px", boxSizing: "border-box" }}
                  role="img" aria-label={tagUrl} dangerouslySetInnerHTML={{ __html: qrSvg(tagUrl) }} />
                <div style={{ fontSize: 12.5, color: "#cbd5e1", fontWeight: 600 }}>{t.phone.scan}</div>
                <div dir="ltr" style={{ fontSize: 11.5, color: "#94a3b8", marginTop: 2, wordBreak: "break-all", userSelect: "all" }}>{tagUrl}</div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", gap: 12, alignItems: "flex-start", background: "rgba(148,163,184,.06)", border: "1px solid rgba(148,163,184,.12)", borderRadius: 14, padding: "10px 12px", marginBottom: 12 }}>
                  <img src="/illustrations/1-phone.webp" alt={t.phone.hint} width={72} height={72} style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10, display: "block", background: "#eef2f8", flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 4 }}>{t.phone.howTitle}</div>
                    <ol style={{ margin: 0, paddingInlineStart: 18, display: "grid", gap: 3, fontSize: 12.5, color: "#cbd5e1", lineHeight: 1.5 }}>
                      {t.phone.howSteps.map((x, i) => <li key={i}>{x}</li>)}
                    </ol>
                  </div>
                </div>
                <button onClick={() => begin(true, true)} style={{ ...btn("#1a56db"), width: "100%", padding: "14px 0", fontSize: 15, borderRadius: 12, marginBottom: 8 }}>{t.phone.start}</button>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <button onClick={() => setStep("intro")} style={{ background: "none", border: "none", color: "#cbd5e1", cursor: "pointer", fontSize: 13, textDecoration: "underline", padding: "6px 0" }}>{t.phone.back}</button>
                  <details style={{ fontSize: 12.5, color: "#94a3b8", textAlign: "start" }}>
                    <summary style={{ cursor: "pointer", color: "#93c5fd", padding: "6px 0" }}>{t.phone.why}</summary>
                    <div style={{ lineHeight: 1.65, marginTop: 4, maxWidth: 420 }}>{t.phone.note}</div>
                  </details>
                </div>
              </div>
            </div>
          </div>
        )}

        {running && (
          <>
            {/* the stage keeps the camera's 16:9 so the outline and the video line up */}
            {/* Embedded (the live page): the picture takes all the height there is, and the
                instruction sits on it, so the face is big on a short laptop screen. At
                1536x674 it was 665x374 px with the text under it (23 Dec). */}
            <div style={{ position: "relative", width: embedded ? "min(100%, calc((100vh - 140px) * 16 / 9))" : "min(100%, calc((100vh - 250px) * 16 / 9))", aspectRatio: "16/9", flexShrink: 0, marginInline: "auto", borderRadius: embedded ? 12 : 18, overflow: "hidden", background: "#000",
              boxShadow: `0 0 0 2px ${good ? "rgba(16,185,129,.7)" : "rgba(148,163,184,.15)"}, 0 24px 60px rgba(0,0,0,.5)`, transition: "box-shadow .3s" }}>
              <video ref={videoRef} playsInline muted autoPlay style={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }} />
              <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", transform: "scaleX(-1)" }} />
              {!modelsReady && !error && (
                <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", gap: 10, alignItems: "center", justifyContent: "center", fontSize: 13, background: "rgba(2,6,23,.75)" }}>
                  <div style={{ width: 34, height: 34, borderRadius: "50%", border: "3px solid rgba(148,163,184,.25)", borderTopColor: "#3b82f6", animation: "spin 0.9s linear infinite" }} />
                  <style>{"@keyframes spin{to{transform:rotate(360deg)}}"}</style>
                  {t.loading}
                </div>
              )}
              {step === "card" && modelsReady && cardState?.phase !== "flat" && cardState?.phase !== "iris" && (
                <div style={{ position: "absolute", top: 10, insetInlineEnd: 10, background: "rgba(2,6,23,.78)", border: "1px solid rgba(148,163,184,.2)", borderRadius: 12, padding: "6px 6px 4px", textAlign: "center" }}>
                  <img src={st.current.phoneTag ? "/illustrations/1-phone.webp" : "/illustrations/2-card.webp"} alt="" width={embedded ? 74 : 110} height={embedded ? 74 : 110} style={{ width: embedded ? 74 : 110, height: embedded ? 74 : 110, objectFit: "cover", borderRadius: 8, display: "block" }} />
                  <div style={{ fontSize: 11.5, color: "#cbd5e1", marginTop: 2 }}>{t.likeThis}</div>
                </div>
              )}
              {step === "capture" && prepLeft > 0 && (
                <div key={prepLeft} aria-hidden="true" className="pz-pop" style={{ position: "absolute", top: "18%", insetInlineEnd: "7%", width: 92, height: 92, borderRadius: "50%",
                  border: "2px solid rgba(110,231,183,.7)", background: "rgba(2,6,23,.55)", display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 46, fontWeight: 800, color: "#6ee7b7", fontVariantNumeric: "tabular-nums", animation: "pzPop .45s ease backwards" }}>{prepLeft}</div>
              )}
              {modelsReady && Number.isFinite(live.distCm) && (
                <div style={{ position: "absolute", top: 10, insetInlineStart: 10, background: "rgba(2,6,23,.7)", fontSize: 12, padding: "5px 10px", borderRadius: 99 }}>
                  <bdi dir="ltr">~{Math.round(live.distCm)} cm</bdi> · {live.distSource === "estimated" ? t.distEst : live.distSource === "card" ? t.distCard : t.distMeas}
                </div>
              )}
              {/* In the live page the checks sit on the picture: the person sees at once which of
                  the eight are done and which one is left, not only the first hint (24 Dec). */}
              {embedded && modelsReady && checks && step !== "card" && step !== "done" && (
                <div aria-label={t.checksLabel} style={{ position: "absolute", top: 10, left: "50%", transform: "translateX(-50%)", width: "min(62%, 560px)",
                  display: "flex", gap: 5, flexWrap: "wrap", justifyContent: "center", pointerEvents: "none" }}>
                  {checks.items.map(it => (
                    <span key={it.key} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 9px", borderRadius: 99, fontSize: 11.5, fontWeight: 600,
                      background: it.ok ? "rgba(6,78,59,.78)" : "rgba(2,6,23,.72)", color: it.ok ? "#6ee7b7" : "#cbd5e1",
                      border: `1px solid ${it.ok ? "rgba(16,185,129,.5)" : it.key === checks.firstFail ? "rgba(252,211,77,.7)" : "rgba(148,163,184,.2)"}`, transition: "background .25s,border-color .25s" }}>
                      <span aria-hidden="true">{it.ok ? "✓" : "○"}</span>{t.checks[it.key]}
                    </span>
                  ))}
                </div>
              )}
              {embedded && modelsReady && (
                <div style={{ position: "absolute", left: 12, right: 12, bottom: 12, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
                  <div key={step + (prepLeft > 0 ? "-prep" : "")} className="pz-fade" style={{ width: "min(620px, 100%)", textAlign: "center", background: "rgba(2,6,23,.8)", borderRadius: 12, padding: "10px 14px" }}>
                    <div style={{ fontSize: 18, fontWeight: 800 }}>{headline}</div>
                    <div aria-live="polite" style={{ fontSize: 14.5, marginTop: 4, minHeight: 20, color: good ? "#6ee7b7" : (cardState?.stall && step === "card") || redoMsg ? "#fcd34d" : "#cbd5e1" }}>{subline}</div>
                  </div>
                </div>
              )}
            </div>

            {/* one instruction at a time, big */}
            {embedded ? null : (
            <div key={step + (prepLeft > 0 ? "-prep" : "")} className="pz-fade" style={{ textAlign: "center", marginTop: 14, width: "min(640px, 100%)" }}>
              <div style={{ fontSize: 20, fontWeight: 800 }}>{headline}</div>
              <div aria-live="polite" style={{ fontSize: 14.5, marginTop: 6, minHeight: 22, color: good ? "#6ee7b7" : cardState?.stall && step === "card" ? "#fcd34d" : "#cbd5e1", transition: "color .25s" }}>{subline}</div>
            </div>)}

            {step === "card" && (
              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }} aria-label={t.card.counter}>
                  {Array.from({ length: cardState?.need || NEED_VIEWS }, (_, i) => (
                    <span key={i} style={{ width: 22, height: 7, borderRadius: 99, background: i < (cardState?.views || 0) ? "#10b981" : "rgba(148,163,184,.25)", transition: "background .25s" }} />
                  ))}
                </div>
                {cardState?.error === "retry" && <div style={{ color: "#fcd34d", fontSize: 12.5 }}>{t.card.retry}</div>}
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap", justifyContent: "center" }}>
                  {(cardState?.phase === "flat" || cardState?.phase === "iris") && (
                    <button onClick={() => { const cs2 = st.current.card.skipFlat(); applyCardRef.current(cs2.result); setCardState(cs2); setStep("setup"); }}
                      style={{ ...btn("rgba(148,163,184,.12)", "#e2e8f0"), padding: "8px 16px" }}>{t.card.skipFlat}</button>
                  )}
                  {cardState?.phase !== "flat" && cardState?.phase !== "iris" && (
                    <button onClick={() => { st.current.wantCard = false; setStep("setup"); }}
                      style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 12.5, textDecoration: "underline" }}>{t.noCardInstead}</button>
                  )}
                </div>
              </div>
            )}

            {checks && step !== "card" && !embedded && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center", marginTop: 12, width: "min(640px, 100%)" }}>
                {checks.items.map(it => (
                  <div key={it.key} style={{ display: "flex", alignItems: "center", gap: 5, padding: "5px 10px", borderRadius: 99, fontSize: 12,
                    background: it.ok ? "rgba(16,185,129,.12)" : "rgba(148,163,184,.08)", color: it.ok ? "#6ee7b7" : "#94a3b8", transition: "all .25s" }}>
                    <span aria-hidden="true">{it.ok ? "✓" : "○"}</span><span>{t.checks[it.key]}</span>
                  </div>
                ))}
              </div>
            )}
            {error && <div style={{ color: "#fca5a5", fontSize: 13, marginTop: 10, textAlign: "center" }}>{error}</div>}
          </>
        )}

        {step === "done" && result && (
          <DoneScreen result={result} t={t} btn={btn} auto={autoContinue}
            onContinue={() => onDone(result)}
            onRetry={() => { setResult(null); setProgress(0); setChecks(null); setModelsReady(false); st.current.cardResult = null; setStep("setup"); }} />
        )}
        {!(embedded && running) && <div aria-hidden="true" style={{ flex: "1 0 0" }} />}
      </div>
    </div>
  );
  // Full screen: render at the document root, so no transformed or clipped ancestor
  // (a page column, an animated panel) can shrink "position: fixed" to its own box.
  return embedded || typeof document === "undefined" ? ui : createPortal(ui, document.body);
}

/** Success: confirm, show the three numbers that matter, then carry on by itself. */
function DoneScreen({ result, t, btn, auto, onContinue, onRetry }) {
  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(onContinue, AUTO_CONTINUE_MS);
    return () => clearTimeout(id);
  }, [auto, onContinue]);
  const q = result.calib_quality;
  const dist = result.distance_calibrated_cm || result.distance_estimate_cm;
  const facts = [
    [t.factDist, dist ? `${dist} cm` : "—", result.distance_calibrated_cm ? t.distMeas : t.distEst],
    [t.factCam, Number.isFinite(result.camera?.pitch_deg) ? `${result.camera.pitch_deg}°` : "—", Number.isFinite(result.camera?.pitch_deg) ? "" : t.camNoCard],
    // "High precision" only when the card measured the distance; without it the
    // distance is an estimate, so it said "High precision" on an estimate (23 Dec).
    [t.factQuality, q ? (q.grade === "high" && !result.distance_calibrated_cm ? t.gradeNoCard : t.grade[q.grade]) : "—", q ? `${q.score}/100` : ""],
  ];
  return (
    <div className="pz-fade" style={{ width: "min(560px, 100%)", textAlign: "center" }}>
      <div className="pz-pop" style={{ width: 84, height: 84, borderRadius: "50%", margin: "0 auto 16px", background: "rgba(16,185,129,.15)", border: "2px solid #10b981",
        display: "flex", alignItems: "center", justifyContent: "center", color: "#10b981", animation: "pzPop .5s ease backwards" }}>
        <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true"><path d="M11 23 l8 8 l15 -17" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"
          style={{ strokeDasharray: 40, strokeDashoffset: 0, animation: "pzDraw .45s .25s ease backwards" }} /></svg>
      </div>
      <div style={{ fontSize: 26, fontWeight: 800 }}>{t.doneTitle}</div>
      <div style={{ fontSize: 14, color: "#94a3b8", marginTop: 4, marginBottom: 20 }}>{auto ? t.doneSub : t.warnTitle}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8, marginBottom: 16 }}>
        {facts.map(([l, v, sub]) => (
          <div key={l} style={{ background: "rgba(148,163,184,.07)", border: "1px solid rgba(148,163,184,.12)", borderRadius: 12, padding: "12px 8px" }}>
            <div style={{ fontSize: 11.5, color: "#94a3b8" }}>{l}</div>
            <div style={{ fontSize: 18, fontWeight: 800, marginTop: 3 }}><bdi dir="ltr">{v}</bdi></div>
            {sub && <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{sub}</div>}
          </div>
        ))}
      </div>
      {result.quality_warnings?.length > 0 && (
        <div style={{ background: "rgba(245,158,11,.08)", border: "1px solid rgba(245,158,11,.3)", borderRadius: 12, padding: "10px 14px", marginBottom: 14, textAlign: "start" }}>
          {result.quality_warnings.map((w, i) => <div key={i} style={{ fontSize: 12.5, color: "#fcd34d", lineHeight: 1.7 }}>• {w}</div>)}
        </div>
      )}
      {q?.reasons?.length > 0 && (
        <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 14, lineHeight: 1.6 }}>{t.whyLower} {q.reasons.map(r => t.reasons[r]).join(" · ")}</div>
      )}
      <button onClick={onContinue} style={{ ...btn("#10b981"), width: "100%", padding: "13px 0", fontSize: 15, borderRadius: 12, position: "relative", overflow: "hidden" }}>
        {auto && <span aria-hidden="true" style={{ position: "absolute", inset: 0, background: "rgba(255,255,255,.18)", transformOrigin: "left", animation: `pzBar ${AUTO_CONTINUE_MS}ms linear both` }} />}
        <span style={{ position: "relative" }}>{t.continueNow}</span>
      </button>
      <button onClick={onRetry} style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 13, marginTop: 10, textDecoration: "underline" }}>{t.retry}</button>
    </div>
  );
}

function frameLuma(video, ref) {
  try {
    if (!ref.current) { ref.current = document.createElement("canvas"); ref.current.width = 32; ref.current.height = 18; }
    const ctx = ref.current.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, 32, 18);
    const d = ctx.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return sum / (d.length / 4);
  } catch { return NaN; }
}

// ── overlay: the outline the person fits into ────────────────────────────────
// Head oval + shoulders, the same geometry framingChecks() scores against. Outside
// the outline the picture is dimmed (like Face ID's circle), so the eye goes where
// the body should be. Colour: white = not found yet, amber = adjust, green = good.
function silhouette(W, H) {
  const hx = W / 2, hy = H * 0.36, rx = W * 0.075, ry = H * 0.16;
  const p = new Path2D();
  p.ellipse(hx, hy, rx, ry, 0, 0, Math.PI * 2);
  const body = new Path2D();
  body.moveTo(W * 0.22, H);
  body.bezierCurveTo(W * 0.23, H * 0.74, W * 0.34, H * 0.66, hx - rx * 0.5, hy + ry * 0.98);
  body.lineTo(hx + rx * 0.5, hy + ry * 0.98);
  body.bezierCurveTo(W * 0.66, H * 0.66, W * 0.77, H * 0.74, W * 0.78, H);
  body.closePath();
  return { head: p, body, hx, hy, rx, ry };
}

function paintFrame(ctx, W, H, col) {
  const g = silhouette(W, H);
  ctx.save();
  ctx.fillStyle = "rgba(2,6,23,.55)";
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "destination-out";
  ctx.fill(g.head); ctx.fill(g.body);
  ctx.globalCompositeOperation = "source-over";
  ctx.lineWidth = Math.max(2.5, W / 380); ctx.strokeStyle = col; ctx.globalAlpha = 0.95;
  ctx.stroke(g.head); ctx.stroke(g.body);
  ctx.restore();
  return g;
}

function drawTag(canvas, tag, W, H, good, views = 0, need = 0) {
  if (!canvas || !W) return;
  if (canvas.width !== W) { canvas.width = W; canvas.height = H; }
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const g = paintFrame(ctx, W, H, tag ? (good ? "#10b981" : "#f59e0b") : "rgba(255,255,255,.85)");
  // Face ID-style ticks around the head: one per angle the card still needs
  if (need > 0) {
    const R = Math.max(g.rx, g.ry) + Math.max(14, W / 70);
    for (let i = 0; i < need; i++) {
      const a0 = -Math.PI / 2 + (i / need) * Math.PI * 2 + 0.08, a1 = a0 + (Math.PI * 2) / need - 0.16;
      ctx.beginPath(); ctx.lineWidth = Math.max(5, W / 160); ctx.lineCap = "round";
      ctx.strokeStyle = i < views ? "#10b981" : "rgba(148,163,184,.35)";
      ctx.ellipse(g.hx, g.hy, g.rx + (R - Math.max(g.rx, g.ry)), g.ry + (R - Math.max(g.rx, g.ry)), 0, a0, a1);
      ctx.stroke();
    }
  }
  if (!tag) return;
  ctx.save();
  ctx.strokeStyle = good ? "#10b981" : "#f59e0b"; ctx.lineWidth = Math.max(3, W / 300); ctx.lineJoin = "round";
  ctx.beginPath(); tag.corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
  ctx.restore();
}

function draw(canvas, pose, W, H, ready, progress) {
  if (!canvas || !W) return;
  if (canvas.width !== W) { canvas.width = W; canvas.height = H; }
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  const col = !pose ? "rgba(255,255,255,.85)" : ready ? "#10b981" : "#f59e0b";
  const g = paintFrame(ctx, W, H, col);
  ctx.save();
  if (progress != null) {
    // Measuring: a ring of short ticks around the head that light up as the neutral is
    // taken (the enrolment ring people know from face unlock), and a faint line that
    // sweeps from the head to the shoulders, so it reads as a scan in progress.
    const N = 72, lw = Math.max(3, W / 320);
    ctx.lineCap = "round"; ctx.lineWidth = lw;
    for (let k = 0; k < N; k++) {
      const a = -Math.PI / 2 + (k / N) * Math.PI * 2, on = k / N < progress;
      const c = Math.cos(a), sn = Math.sin(a), r0 = 16, r1 = on ? 34 : 28;
      ctx.strokeStyle = on ? "#10b981" : "rgba(255,255,255,.28)";
      ctx.beginPath();
      ctx.moveTo(g.hx + (g.rx + r0) * c, g.hy + (g.ry + r0) * sn);
      ctx.lineTo(g.hx + (g.rx + r1) * c, g.hy + (g.ry + r1) * sn);
      ctx.stroke();
    }
    if (progress < 1) {
      const top = g.hy - g.ry, bottom = pose ? Math.max(pose[11].y, pose[12].y) * H : g.hy + g.ry * 2.2;
      const y = top + ((performance.now() / 1400) % 1) * Math.max(20, bottom - top);
      const grad = ctx.createLinearGradient(0, y - 18, 0, y + 2);
      grad.addColorStop(0, "rgba(16,185,129,0)"); grad.addColorStop(1, "rgba(16,185,129,.35)");
      ctx.fillStyle = grad; ctx.fillRect(g.hx - g.rx * 3.2, y - 18, g.rx * 6.4, 20);
      ctx.fillStyle = "rgba(110,231,183,.85)"; ctx.fillRect(g.hx - g.rx * 3.2, y, g.rx * 6.4, Math.max(1.5, W / 640));
    }
  }
  if (pose) {
    // the few points the measurement uses, small and quiet (not a full skeleton)
    ctx.globalAlpha = 0.9; ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = Math.max(2, W / 520);
    const P = i => [pose[i].x * W, pose[i].y * H];
    ctx.beginPath(); ctx.moveTo(...P(11)); ctx.lineTo(...P(12)); ctx.stroke();
    [0, 2, 5, 7, 8, 11, 12].forEach(i => { ctx.beginPath(); ctx.arc(...P(i), Math.max(3.5, W / 300), 0, Math.PI * 2); ctx.fill(); });
  }
  ctx.restore();
}

export default CalibrationWizard;
export const __calibTest = { draw, drawTag, DoneScreen, TXT };   // visual checks only
