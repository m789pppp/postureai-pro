/**
 * Side check — craniovertebral angle from one side photo (open /sidecheck.html).
 *
 * The model places a starting point on the tragus and on C7; the assessor checks and
 * drags them, with a magnifier and one-pixel nudges, the way points are placed in
 * Kinovea. The angle after the assessor's check is the measurement of record.
 * Photos and results stay on this device; the CSV goes to validation/analyze.mjs.
 *
 * For sitting photos the starting points are then moved by c7Refine.js, trained on
 * physiotherapist-marked seated profile photos (MMD-MSD). Standing photos keep the plain
 * guess: the training photos are all seated.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { loadVision, createTask, MP_SOURCES } from "../features/analysis/mediapipeLoader.js";
import { pipelineId } from "../features/analysis/pipelineInfo.js";
import {
  cvaDeg, roundDeg, initialPoints, makeTrial, sideTrialsToCsv, nextTrialNo, photoName, tiltDeg, SIDE_CHECK_VERSION,
} from "../features/analysis/sideCheck.js";
import { loadRefineModel, refinePoints, toGray, REFINE_VERSION } from "../features/analysis/c7Refine.js";
import { putPhoto, getPhoto, deletePhoto } from "./photoStore.js";
import SideCheckGuide, { SideCheckQuick } from "./SideCheckGuide.jsx";
import { BackButton } from "../ui/BackButton.jsx";
import { ACCENT, FONT, usePanelKitCSS } from "../ui/PanelKit.jsx";

const LS_KEY = "posmoz_sidecheck_trials_v1";

// The app's own colours (App.jsx), so Side check looks like every other page.
const THEMES = {
  dark: { bg: "#030b14", card: "#05101f", card2: "#080f1e", line: "rgba(148,163,184,.14)", text: "#f0f4f8", sub: "#b6c2d4", muted: "#7b8aa3", acc: "#60a5fa", soft: "rgba(96,165,250,.10)", inp: "rgba(148,163,184,.08)", warn: "#fbbf24", warnBg: "rgba(245,158,11,.12)" },
  light: { bg: "#f1f5f9", card: "#ffffff", card2: "#f8fafc", line: "rgba(100,116,139,.18)", text: "#0f172a", sub: "#334155", muted: "#5b6b80", acc: ACCENT, soft: "rgba(26,86,219,.08)", inp: "#ffffff", warn: "#b45309", warnBg: "rgba(245,158,11,.12)" },
};
const isDarkTheme = () => { try { return localStorage.getItem("darkMode") !== "false"; } catch { return true; } };
const MAX_SIDE = 3000;          // longest side of the stored photo, in pixels
const HIT_CSS = 32;             // how close a finger has to land to pick up a point
const TILT_OK = 1, TILT_WARN = 2;

const T = {
  en: {
    title: "Side check", sub: "Craniovertebral angle (CVA) from a side photo",
    basis: "The accurate way to measure in Posmoz. It is being compared with Kinovea; the result of that comparison will be shown here when it is done. The front-camera session is for prevention only.",
    participant: "Participant ID", rater: "Assessor", posture: "Posture", standing: "Standing", sitting: "Sitting",
    keep: "Keep the photo on this device (needed to re-measure or open it in Kinovea)",
    howTitle: "Taking the photo",
    how: [
      "Phone on a stand or a table at shoulder height, 2 to 3 metres away, exactly side-on.",
      "Ear and the base of the neck in view: hair behind the ear, collar down.",
      "For a study, palpate C7 and the tragus and put a small sticker on each first.",
      "The person stands or sits relaxed, looking straight ahead, for a few seconds before the photo.",
    ],
    camera: "Camera with level", choose: "Choose a photo", capture: "Take photo", cancel: "Cancel",
    tilt: "Phone tilt", tiltNa: "Tilt not available on this device, so keep the phone on a level stand",
    loading: "Loading the pose model…", modelErr: "The pose model did not load. You can still place both points yourself.",
    finding: "Finding the points…",
    noPerson: "No person found in this photo. Place both points yourself.",
    checkTitle: "Check before saving",
    checks: { ear_visible: "The ear is not clear in this photo", shoulder_visible: "The shoulder is not clear in this photo", side_on: "The person is not side-on to the camera", upright: "The head is not above the shoulder" },
    tragus: "Tragus", c7: "C7", move: "Move", nudge: "Nudge one pixel",
    drag: "Check the two dots. T goes on the small flap in front of the ear opening (tragus). C7 goes on the bony bump at the bottom of the back of the neck. Move a dot only if it is clearly off: drag it, or tap it and use the arrows.",
    earTip: "Check the tragus point first. When hair, glasses or an earring cover the ear, the model can put it in the wrong place.",
    cva: "CVA", modelGuess: "Model's first guess", reset: "Back to the model's points", save: "Save", discard: "Discard",
    meaning: "The angle between the line from C7 to the tragus and the horizontal through C7. A smaller angle means the head sits further forward. This page measures; it does not diagnose.",
    saved: "Saved", trials: "Saved measurements", none: "Nothing saved yet.",
    export: "Export CSV", hide: "Hide values (blind re-measure)",
    again: "Measure again", photo: "Photo", del: "Delete", sure: "Tap again to delete",
    trial: "Trial", auto: "Model", manual: "Assessor", noPhoto: "This photo is not on this device any more.",
    needId: "Enter a participant ID and the assessor first.",
    camErr: "The camera could not start. Choose a photo instead.",
    localOnly: "Photos and results stay on this device. Nothing is uploaded.",
    readErr: "This photo could not be read. Try another photo or a JPEG.",
    back: "Back to Posmoz", close: "Close",
    start: "Measure now", saveFor: "Each photo is saved on this device so you can compare later.",
    studyTitle: "Study details",
    bandOk: "Over 50°: above the cut-off studies use for forward head (Diab and Moustafa 2012 took 50° or less, doi 10.1177/0269215511419536).",
    bandFwd: "50° or less: the cut-off studies use for forward head (Diab and Moustafa 2012, doi 10.1177/0269215511419536). It is a measurement, not a diagnosis.",
  },
  ar: {
    title: "Side check", sub: "زاوية الرقبة CVA من صورة جانبية",
    basis: "دي طريقة القياس الدقيقة في Posmoz. بتتقارن بـ Kinovea، ونتيجة المقارنة هتظهر هنا لما تخلص. جلسة الكاميرا الأمامية للوقاية بس.",
    participant: "كود المشارك", rater: "اسم القائم بالقياس", posture: "الوضعية", standing: "واقف", sitting: "قاعد",
    keep: "احفظ الصورة على الجهاز ده (محتاجها عشان تعيد القياس أو تفتحها في Kinovea)",
    howTitle: "إزاي تاخد الصورة",
    how: [
      "حط الموبايل على حامل أو ترابيزة في مستوى الكتف، على بعد 2 لـ 3 متر، والشخص جنبه للكاميرا بالظبط.",
      "الودن وأسفل الرقبة باينين: الشعر ورا الودن والياقة نازلة.",
      "لو دي دراسة، اعمل palpation لـ C7 والـ tragus وحط على كل واحد ستيكر صغير الأول.",
      "الشخص واقف أو قاعد مرتاح وباصص قدامه، كام ثانية قبل الصورة.",
    ],
    camera: "الكاميرا مع ميزان الاستواء", choose: "اختار صورة", capture: "صوّر", cancel: "إلغاء",
    tilt: "ميل الموبايل", tiltNa: "الجهاز ده مش بيقيس الميل، فخلي الموبايل على حامل مستوي",
    loading: "بيحمّل موديل الجسم…", modelErr: "موديل الجسم ما اتحمّلش. تقدر تحط النقطتين بنفسك.",
    finding: "بيدوّر على النقط…",
    noPerson: "مفيش شخص باين في الصورة. حط النقطتين بنفسك.",
    checkTitle: "راجع قبل الحفظ",
    checks: { ear_visible: "الودن مش واضحة في الصورة", shoulder_visible: "الكتف مش واضح في الصورة", side_on: "الشخص مش جنبه للكاميرا", upright: "الراس مش فوق الكتف" },
    tragus: "Tragus", c7: "C7", move: "حرّك", nudge: "حرّك بكسل واحد",
    drag: "راجع النقطتين. T على الحتة الصغيرة اللي قدام فتحة الودن (tragus)، وC7 على العضمة البارزة في آخر الرقبة من ورا. حرّك النقطة بس لو في مكان غلط واضح: اسحبها، أو دوس عليها وحرّكها بالأسهم.",
    earTip: "راجع نقطة الـ tragus الأول. لو الشعر أو النضارة أو الحلق مغطيين الودن، الموديل ممكن يحطها في مكان غلط.",
    cva: "CVA", modelGuess: "أول تخمين للموديل", reset: "رجّع نقط الموديل", save: "احفظ", discard: "امسح",
    meaning: "الزاوية بين الخط من C7 للـ tragus والخط الأفقي اللي ماشي في C7. كل ما الزاوية تصغر كل ما الراس تكون لقدام أكتر. الصفحة دي بتقيس، مش بتشخّص.",
    saved: "اتحفظ", trials: "القياسات المحفوظة", none: "لسه مفيش قياسات.",
    export: "صدّر CSV", hide: "اخفي الأرقام (إعادة قياس من غير ما تشوف القديم)",
    again: "قيس تاني", photo: "الصورة", del: "امسح", sure: "دوس تاني عشان تمسح",
    trial: "محاولة", auto: "الموديل", manual: "القائم بالقياس", noPhoto: "الصورة دي مبقتش على الجهاز.",
    needId: "اكتب كود المشارك واسم القائم بالقياس الأول.",
    camErr: "الكاميرا ما اشتغلتش. اختار صورة بدالها.",
    localOnly: "الصور والنتائج بتفضل على الجهاز ده. مفيش حاجة بتترفع.",
    readErr: "الصورة دي ما اتقرتش. جرّب صورة تانية أو JPEG.",
    back: "ارجع لـ Posmoz", close: "قفل",
    start: "ابدأ القياس", saveFor: "كل صورة بتتحفظ على جهازك عشان تقارن بعدين.",
    studyTitle: "بيانات الدراسة",
    bandOk: "أكتر من 50°: فوق الحد اللي الدراسات بتستخدمه للراس لقدام (Diab and Moustafa 2012 استخدموا 50° أو أقل، doi 10.1177/0269215511419536).",
    bandFwd: "50° أو أقل: ده الحد اللي الدراسات بتستخدمه للراس لقدام (Diab and Moustafa 2012، doi 10.1177/0269215511419536). ده قياس، مش تشخيص.",
  },
};

const loadTrials = () => { try { return JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch { return []; } };
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Decode a photo upright (EXIF orientation applied) and cap its size; points use these pixels. */
async function toWorkingImage(blob) {
  let src;
  try { src = await createImageBitmap(blob, { imageOrientation: "from-image" }); }
  catch {
    src = await new Promise((resolve, reject) => {
      const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = URL.createObjectURL(blob);
    });
  }
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  const k = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w0 * k); canvas.height = Math.round(h0 * k);
  canvas.getContext("2d").drawImage(src, 0, 0, canvas.width, canvas.height);
  src.close?.();
  // Re-encoded without EXIF, so Kinovea shows the same upright pixels the points refer to.
  const out = await new Promise(r => canvas.toBlob(r, "image/jpeg", 0.92));
  return { canvas, width: canvas.width, height: canvas.height, blob: out };
}

/**
 * Model starting points. Some devices cannot hand a canvas to the model (no WebGL), so
 * the pixels are passed as ImageData on a second try.
 */
function detectPoints(lm, img, refiner = null) {
  let res;
  try { res = lm.detect(img.canvas); }
  catch { res = lm.detect(img.canvas.getContext("2d").getImageData(0, 0, img.width, img.height)); }
  let mask = null;
  const m = res.segmentationMasks?.[0];
  if (m) {
    try { mask = { data: new Float32Array(m.getAsFloat32Array()), width: m.width, height: m.height }; }
    catch { mask = null; }                    // C7 keeps its geometric guess
    m.close?.();
  }
  const lms = res.landmarks?.[0];
  const guess = initialPoints(lms, img.width, img.height, mask);
  if (!guess || !refiner) return guess;
  try {
    const rgba = img.canvas.getContext("2d").getImageData(0, 0, img.width, img.height).data;
    const r = refinePoints(toGray(rgba, img.width, img.height), img.width, img.height, lms, guess, refiner);
    if (r) return { ...guess, tragus: r.tragus, c7: r.c7, refined: true, plain: { tragus: guess.tragus, c7: guess.c7 } };
  } catch { /* the plain guess stays */ }
  return guess;
}

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function SideCheck({ embedded = false, onClose } = {}) {
  const [lang, setLang] = useState(() => (localStorage.getItem("lang") === "en" ? "en" : "ar"));
  const t = T[lang], isAr = lang === "ar";
  const th = isDarkTheme() ? THEMES.dark : THEMES.light;
  usePanelKitCSS();
  const [participantId, setParticipantId] = useState("");
  const [rater, setRater] = useState(() => localStorage.getItem("posmoz_sidecheck_rater") || "");
  const [posture, setPosture] = useState("standing");
  const [keepPhoto, setKeepPhoto] = useState(true);
  const [model, setModel] = useState({ status: "idle" });
  const [trials, setTrials] = useState(loadTrials);
  const [photo, setPhoto] = useState(null);          // { canvas, width, height, blob, photoId, rollDeg }
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(null);            // initialPoints() result or null
  const [pts, setPts] = useState(null);              // { tragus, c7 }
  const [selected, setSelected] = useState("tragus");
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState("");
  const [camera, setCamera] = useState(null);        // { stream } while the live camera is open
  const [tilt, setTilt] = useState(null);
  const [hide, setHide] = useState(false);
  const [armed, setArmed] = useState(null);
  const boxRef = useRef(null), canvasRef = useRef(null), videoRef = useRef(null), fileRef = useRef(null);
  const drag = useRef(null), landmarker = useRef(null), refiner = useRef(null);
  const [boxW, setBoxW] = useState(360);

  useEffect(() => { localStorage.setItem(LS_KEY, JSON.stringify(trials)); }, [trials]);
  useEffect(() => { localStorage.setItem("posmoz_sidecheck_rater", rater); }, [rater]);

  // The pose model is built when the first photo comes in, not when Side check opens.
  // Building it compiles its GPU programs on the main thread and holds the page for
  // a few seconds; opening Side check to read the guide used to pay that, and the
  // hold could land after the sheet was closed, on the dashboard (23 Dec, a 6 s
  // frame). Now it happens once, behind "Finding the points".
  const modelLoad = useRef(null), closed = useRef(false);
  const ensureModel = useCallback(() => {
    if (!modelLoad.current) {
      setModel({ status: "loading" });
      modelLoad.current = (async () => {
        try {
          const { mod, fileset, source } = await loadVision();
          const made = await createTask(mod.PoseLandmarker, fileset, [...new Set([source.pose, ...MP_SOURCES.map(m => m.pose)])],
            { runningMode: "IMAGE", numPoses: 1, outputSegmentationMasks: true });
          if (closed.current) { made.task.close?.(); return; }
          landmarker.current = made.task;
          refiner.current = await loadRefineModel();
          const ref = refiner.current ? `+${REFINE_VERSION}` : "";
          if (!closed.current) setModel({ status: "ready", pipeline: `${pipelineId({ vision: { mode: "main", delegate: made.delegate } })}+${SIDE_CHECK_VERSION}${ref}` });
        } catch { if (!closed.current) setModel({ status: "error", pipeline: `manual-only+${SIDE_CHECK_VERSION}` }); }
      })();
    }
    return modelLoad.current;
  }, []);
  useEffect(() => {
    closed.current = false;
    return () => { closed.current = true; landmarker.current?.close?.(); landmarker.current = null; modelLoad.current = null; };
  }, []);

  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxW(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [photo]);

  // ── Photo in, starting points out ─────────────────────────────────────────
  const loadPhoto = useCallback(async (blob, { photoId = newId(), rollDeg = null } = {}) => {
    setBusy(true); setNote("");
    try {
      const img = await toWorkingImage(blob);
      // let "Finding the points" paint before the model build holds the page
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
      await ensureModel();
      let guess = null, modelFailed = !landmarker.current;
      if (landmarker.current) {
        try { guess = detectPoints(landmarker.current, img, posture === "sitting" ? refiner.current : null); }
        catch { modelFailed = true; }          // e.g. no WebGL: the assessor places both points
      }
      const start = guess
        ? { tragus: guess.tragus, c7: guess.c7 }
        : { tragus: { x: img.width * 0.55, y: img.height * 0.3 }, c7: { x: img.width * 0.45, y: img.height * 0.42 } };
      if (!guess) setNote(modelFailed ? t.modelErr : t.noPerson);
      setAuto(guess); setPts(start); setSelected("tragus");
      setPhoto({ ...img, photoId, rollDeg });
    } catch (e) {
      setNote(`${t.readErr} (${e?.message || e})`);
    } finally { setBusy(false); }
  }, [t, posture, ensureModel]);

  // In the app a person measures themselves, so the study fields are not asked for.
  const pid = embedded ? (participantId.trim() || "me") : participantId.trim();
  const who = embedded ? "self" : rater.trim();
  const ready = () => {
    if (!pid || !who) { setNote(t.needId); return false; }
    return true;
  };

  const onFile = e => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (f && ready()) loadPhoto(f);
  };

  // ── Live camera with a level ──────────────────────────────────────────────
  const openCamera = async () => {
    if (!ready()) return;
    try { if (typeof DeviceMotionEvent?.requestPermission === "function") await DeviceMotionEvent.requestPermission(); } catch { /* level stays unavailable */ }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      setCamera({ stream });
    } catch { setNote(t.camErr); }
  };
  const closeCamera = useCallback(() => {
    setCamera(c => { c?.stream.getTracks().forEach(tr => tr.stop()); return null; });
    setTilt(null);
  }, []);

  useEffect(() => {
    if (!camera) return;
    const v = videoRef.current;
    if (v) { v.srcObject = camera.stream; v.play().catch(() => {}); }
    const onMotion = e => {
      const g = e.accelerationIncludingGravity;
      if (g) setTilt(tiltDeg(g.x, g.y));
    };
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, [camera]);

  const capture = async () => {
    const v = videoRef.current; if (!v?.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.95));
    const roll = tilt;
    closeCamera();
    if (blob) loadPhoto(blob, { rollDeg: roll });
  };

  useEffect(() => () => camera?.stream.getTracks().forEach(tr => tr.stop()), [camera]);

  // ── Drawing ───────────────────────────────────────────────────────────────
  const view = photo ? (() => {
    const maxH = Math.max(240, Math.round(window.innerHeight * 0.68));
    const s = Math.min(boxW / photo.width, maxH / photo.height);
    return { s, w: Math.round(photo.width * s), h: Math.round(photo.height * s) };
  })() : null;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !photo || !pts || !view) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = view.w * dpr; cv.height = view.h * dpr;
    const ctx = cv.getContext("2d");
    const k = dpr * view.s, u = 1 / view.s;        // u: one css pixel in image pixels
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(photo.canvas, 0, 0);
    const { tragus: tp, c7 } = pts;
    const reach = Math.max(Math.abs(tp.x - c7.x) * 1.4, 60 * u), dir = tp.x >= c7.x ? 1 : -1;
    ctx.lineWidth = 2 * u;
    ctx.setLineDash([6 * u, 5 * u]); ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.beginPath(); ctx.moveTo(c7.x, c7.y); ctx.lineTo(c7.x + dir * reach, c7.y); ctx.stroke();
    ctx.setLineDash([]); ctx.strokeStyle = "#22d3ee";
    ctx.beginPath(); ctx.moveTo(c7.x, c7.y); ctx.lineTo(tp.x, tp.y); ctx.stroke();
    const ang = Math.atan2(tp.y - c7.y, tp.x - c7.x), r = Math.min(Math.hypot(tp.x - c7.x, tp.y - c7.y) * 0.45, 80 * u);
    ctx.strokeStyle = "#facc15"; ctx.beginPath();
    if (dir === 1) ctx.arc(c7.x, c7.y, r, ang, 0); else ctx.arc(c7.x, c7.y, r, Math.PI, ang);
    ctx.stroke();
    for (const [key, p, label] of [["tragus", tp, "T"], ["c7", c7, "C7"]]) {
      const on = key === selected;
      ctx.lineWidth = 2 * u;
      ctx.strokeStyle = "#000"; ctx.fillStyle = on ? "rgba(250,204,21,0.35)" : "rgba(34,211,238,0.25)";
      ctx.beginPath(); ctx.arc(p.x, p.y, 9 * u, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = on ? "#facc15" : "#22d3ee"; ctx.lineWidth = 1.5 * u;
      ctx.beginPath(); ctx.arc(p.x, p.y, 10.5 * u, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x - 5 * u, p.y); ctx.lineTo(p.x + 5 * u, p.y); ctx.moveTo(p.x, p.y - 5 * u); ctx.lineTo(p.x, p.y + 5 * u); ctx.stroke();
      ctx.font = `${13 * u}px system-ui, sans-serif`; ctx.fillStyle = "#fff"; ctx.strokeStyle = "#000"; ctx.lineWidth = 3 * u;
      ctx.strokeText(label, p.x + 13 * u, p.y - 11 * u); ctx.fillText(label, p.x + 13 * u, p.y - 11 * u);
    }
    // Magnifier on the picked point: at least four screen pixels per photo pixel.
    const p = pts[selected];
    if (p) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const size = Math.min(132, Math.round(view.w * 0.38)), zoom = Math.max(4, view.s * 3), span = size / zoom;
      const left = p.x * view.s > view.w / 2 ? 8 : view.w - size - 8;
      ctx.save();
      ctx.beginPath(); ctx.arc(left + size / 2, 8 + size / 2, size / 2, 0, Math.PI * 2); ctx.clip();
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = "#111"; ctx.fillRect(left, 8, size, size);
      ctx.drawImage(photo.canvas, p.x - span / 2, p.y - span / 2, span, span, left, 8, size, size);
      ctx.strokeStyle = "#facc15"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(left + size / 2, 8); ctx.lineTo(left + size / 2, 8 + size); ctx.moveTo(left, 8 + size / 2); ctx.lineTo(left + size, 8 + size / 2); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(left + size / 2, 8 + size / 2, size / 2, 0, Math.PI * 2); ctx.stroke();
    }
  }, [photo, pts, selected, view?.w, view?.h, view?.s, dragging]);

  // ── Moving points ─────────────────────────────────────────────────────────
  const toImage = e => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / view.s, y: (e.clientY - rect.top) / view.s };
  };
  const clampPt = p => ({ x: Math.min(photo.width - 0.5, Math.max(0, p.x)), y: Math.min(photo.height - 0.5, Math.max(0, p.y)) });

  const onDown = e => {
    const at = toImage(e);
    let best = null, bestD = HIT_CSS / view.s;
    for (const key of ["tragus", "c7"]) {
      const d = Math.hypot(pts[key].x - at.x, pts[key].y - at.y);
      if (d < bestD) { best = key; bestD = d; }
    }
    if (!best) return;
    e.preventDefault();
    canvasRef.current.setPointerCapture(e.pointerId);
    setSelected(best); setDragging(true);
    drag.current = { key: best, from: at, start: pts[best] };
  };
  const onMove = e => {
    const d = drag.current; if (!d) return;
    const at = toImage(e);
    // Relative move, so the point stays where it was under the finger and is not hidden by it.
    setPts(p => ({ ...p, [d.key]: clampPt({ x: d.start.x + at.x - d.from.x, y: d.start.y + at.y - d.from.y }) }));
  };
  const onUp = () => { drag.current = null; setDragging(false); };

  const nudge = (dx, dy) => setPts(p => ({ ...p, [selected]: clampPt({ x: p[selected].x + dx, y: p[selected].y + dy }) }));

  useEffect(() => {
    if (!photo) return;
    const onKey = e => {
      const step = e.shiftKey ? 10 : 1;
      const m = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (m && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); nudge(...m); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ── Save, export, re-measure ──────────────────────────────────────────────
  const save = async () => {
    const trial = makeTrial({
      participantId: pid, rater: who, posture,
      trial: nextTrialNo(trials, pid, posture), capturedAt: new Date().toISOString(),
      image: photo, photoId: photo.photoId, rollDeg: photo.rollDeg, pipeline: model.pipeline || "",
      auto: auto ? { tragus: auto.tragus, c7: auto.c7, ok: auto.ok, checks: auto.checks, refined: !!auto.refined } : null, manual: pts,
    });
    if (keepPhoto) { try { await putPhoto(photo.photoId, photo.blob); } catch { /* the measurement still saves */ } }
    setTrials(ts => [...ts, trial]);
    setNote(`${t.saved}: ${trial.participantId} · ${t.trial} ${trial.trial} · ${t.cva} ${trial.manual.cva}°`);
    setPhoto(null); setPts(null); setAuto(null);
  };

  const exportCsv = () => {
    const d = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    download(`posmoz_sidecheck_${d}.csv`, new Blob(["﻿" + sideTrialsToCsv(trials)], { type: "text/csv;charset=utf-8" }));
  };

  const downloadPhoto = async tr => {
    const b = await getPhoto(tr.photoId).catch(() => null);
    if (!b) { setNote(t.noPhoto); return; }
    download(photoName(tr), b);
  };

  const again = async tr => {
    const b = await getPhoto(tr.photoId).catch(() => null);
    if (!b) { setNote(t.noPhoto); return; }
    setParticipantId(tr.participantId); setPosture(tr.posture);
    window.scrollTo({ top: 0, behavior: "smooth" });
    loadPhoto(b, { photoId: tr.photoId, rollDeg: tr.rollDeg });
  };

  const remove = async tr => {
    if (armed !== tr.capturedAt + tr.rater) { setArmed(tr.capturedAt + tr.rater); setTimeout(() => setArmed(null), 4000); return; }
    const rest = trials.filter(x => x !== tr);
    setTrials(rest); setArmed(null);
    if (!rest.some(x => x.photoId === tr.photoId)) deletePhoto(tr.photoId).catch(() => {});
  };

  // ── Layout ────────────────────────────────────────────────────────────────
  const manualCva = pts ? roundDeg(cvaDeg(pts.tragus, pts.c7)) : null;
  const autoCva = auto ? roundDeg(cvaDeg(auto.tragus, auto.c7)) : null;
  const failed = auto?.checks?.filter(c => !c.ok) || [];
  const tiltColor = tilt == null ? "#94a3b8" : tilt <= TILT_OK ? "#22c55e" : tilt <= TILT_WARN ? "#f59e0b" : "#ef4444";

  const S = {
    page: { minHeight: embedded ? "100%" : "100vh", background: th.bg, color: th.text, fontFamily: FONT, paddingBlockEnd: 24 },
    wrap: { maxWidth: 760, marginInline: "auto", display: "grid", gap: 12, paddingInline: 12, paddingBlockStart: 12 },
    card: { background: th.card, border: `1px solid ${th.line}`, borderRadius: 14, padding: 16 },
    label: { fontSize: 13, color: th.muted, display: "block", marginBlockEnd: 4 },
    input: { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: `1px solid ${th.line}`, background: th.inp, color: th.text, fontSize: 15, fontFamily: "inherit" },
    btn: { padding: "10px 14px", borderRadius: 10, border: `1px solid ${th.line}`, background: th.card2, color: th.text, fontSize: 14.5, cursor: "pointer", fontFamily: "inherit" },
    primary: { padding: "11px 18px", borderRadius: 10, border: "none", background: ACCENT, color: "#fff", fontWeight: 700, fontSize: 15, cursor: "pointer", fontFamily: "inherit" },
    row: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" },
    small: { fontSize: 13, color: th.muted, lineHeight: 1.6 },
  };
  const chip = on => ({ ...S.btn, background: on ? ACCENT : th.card2, color: on ? "#fff" : th.text, border: `1px solid ${on ? ACCENT : th.line}`, fontWeight: on ? 700 : 500 });
  const goBack = () => { if (embedded) onClose?.(); else window.location.assign("/"); };
  const flipLang = () => { const n = isAr ? "en" : "ar"; setLang(n); localStorage.setItem("lang", n); };

  return (
    <div dir={isAr ? "rtl" : "ltr"} lang={lang} style={S.page}>
      <header style={{ position: "sticky", top: 0, zIndex: 5, background: th.bg, borderBlockEnd: `1px solid ${th.line}` }}>
        <div style={{ maxWidth: 760, marginInline: "auto", padding: "10px 12px", display: "flex", alignItems: "center", gap: 10 }}>
          <BackButton onClick={goBack} isAr={isAr} dark={th === THEMES.dark} label={embedded ? undefined : t.back} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 17, fontWeight: 800, lineHeight: 1.3 }}>{embedded ? t.title : `Posmoz · ${t.title}`}</h1>
            <div style={{ fontSize: 12.5, color: th.muted }}>{t.sub}</div>
          </div>
          <button type="button" className="pk-btn" onClick={flipLang}
            style={{ height: 36, padding: "0 14px", borderRadius: 999, border: `1px solid ${th.line}`, background: th.card, color: th.text, fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
            {isAr ? "English" : "العربية"}
          </button>
        </div>
      </header>
      <div style={S.wrap}>
        {!photo && !camera && <SideCheckQuick isAr={isAr} th={th} />}
        {!photo && !camera && <SideCheckGuide isAr={isAr} th={th} howList={embedded ? t.how.filter((_, i) => i !== 2) : t.how} />}

        {!photo && !camera && (
          <div style={S.card}>
            {!embedded && (
              <>
                <div style={{ fontWeight: 700, marginBlockEnd: 8 }}>{t.studyTitle}</div>
                <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginBlockEnd: 10 }}>
                  <label><span style={S.label}>{t.participant}</span><input style={S.input} value={participantId} onChange={e => setParticipantId(e.target.value)} dir="ltr" /></label>
                  <label><span style={S.label}>{t.rater}</span><input style={S.input} value={rater} onChange={e => setRater(e.target.value)} /></label>
                </div>
              </>
            )}
            <div style={S.row}>
              <span style={S.small}>{t.posture}:</span>
              <button type="button" className="pk-btn" style={chip(posture === "standing")} onClick={() => setPosture("standing")}>{t.standing}</button>
              <button type="button" className="pk-btn" style={chip(posture === "sitting")} onClick={() => setPosture("sitting")}>{t.sitting}</button>
            </div>
            <label style={{ ...S.row, marginBlockStart: 10, ...S.small }}>
              <input type="checkbox" checked={keepPhoto} onChange={e => setKeepPhoto(e.target.checked)} /> {embedded ? t.saveFor : t.keep}
            </label>
            <div style={{ ...S.row, marginBlockStart: 12 }}>
              <button type="button" className="pk-btn" style={S.primary} onClick={openCamera} disabled={busy}>{t.camera}</button>
              <button type="button" className="pk-btn" style={S.btn} onClick={() => ready() && fileRef.current?.click()} disabled={busy}>{t.choose}</button>
              <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={onFile} />
            </div>
            <div style={{ ...S.small, marginBlockStart: 8 }}>
              {busy ? <><span className="sc-spin" aria-hidden="true" /> {model.status === "loading" ? t.loading : t.finding}</>
                : model.status === "error" ? t.modelErr : ""}
              <style>{`.sc-spin{display:inline-block;width:12px;height:12px;margin-inline-end:6px;vertical-align:-2px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:scSpin .8s linear infinite}@keyframes scSpin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion: reduce){.sc-spin{animation:none}}`}</style>
            </div>
            <div style={{ ...S.small, marginBlockStart: 4 }}>{t.localOnly}</div>
            {!embedded && <div style={{ ...S.small, marginBlockStart: 8 }}>{t.basis}</div>}
          </div>
        )}

        {camera && (
          <div style={S.card}>
            <div style={{ position: "relative", borderRadius: 10, overflow: "hidden", background: "#000" }}>
              <video ref={videoRef} playsInline muted style={{ width: "100%", display: "block" }} />
              <div style={{ position: "absolute", insetInline: 0, top: "50%", borderTop: `2px dashed ${tiltColor}` }} />
              <div style={{ position: "absolute", insetBlock: 0, left: "50%", borderInlineStart: `2px dashed ${tiltColor}` }} />
              <div style={{ position: "absolute", top: 8, insetInlineStart: 8, background: "rgba(0,0,0,0.65)", padding: "6px 10px", borderRadius: 8, fontSize: 14, color: tiltColor }}>
                {tilt == null ? t.tiltNa : <>{t.tilt}: <bdi dir="ltr">{tilt.toFixed(1)}°</bdi></>}
              </div>
            </div>
            <div style={{ ...S.row, marginBlockStart: 10 }}>
              <button style={S.primary} onClick={capture}>{t.capture}</button>
              <button style={S.btn} onClick={closeCamera}>{t.cancel}</button>
            </div>
          </div>
        )}

        {photo && pts && (
          <div style={S.card}>
            <div style={{ ...S.small, marginBlockEnd: 8 }}>{t.drag}</div>
            <div style={{ fontSize: 14, marginBlockEnd: 8, padding: "8px 10px", borderRadius: 10, background: th.warnBg, color: th.warn }}>{t.earTip}</div>
            <div ref={boxRef} style={{ width: "100%" }}>
              <canvas ref={canvasRef} style={{ width: view.w, height: view.h, display: "block", marginInline: "auto", touchAction: "none", borderRadius: 8 }}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
            </div>
            <div style={{ ...S.row, justifyContent: "space-between", marginBlockStart: 12 }}>
              <div>
                <div style={S.small}>{t.cva}</div>
                <div style={{ fontSize: 34, fontWeight: 800 }}><bdi dir="ltr">{manualCva == null ? "–" : `${manualCva.toFixed(1)}°`}</bdi></div>
                {autoCva != null && <div style={S.small}>{t.modelGuess}: <bdi dir="ltr">{autoCva.toFixed(1)}°</bdi></div>}
                {photo.rollDeg != null && <div style={S.small}>{t.tilt}: <bdi dir="ltr">{photo.rollDeg.toFixed(1)}°</bdi></div>}
              </div>
              <div style={{ display: "grid", gap: 6, justifyItems: "center" }}>
                <div style={S.row}>
                  <button style={chip(selected === "tragus")} onClick={() => setSelected("tragus")}>{t.tragus}</button>
                  <button style={chip(selected === "c7")} onClick={() => setSelected("c7")}>{t.c7}</button>
                </div>
                <div dir="ltr" aria-label={t.nudge} style={{ display: "grid", gridTemplateColumns: "repeat(3, 44px)", gap: 4 }}>
                  <span /><button style={S.btn} onClick={() => nudge(0, -1)} aria-label="up">↑</button><span />
                  <button style={S.btn} onClick={() => nudge(-1, 0)} aria-label="left">←</button><span />
                  <button style={S.btn} onClick={() => nudge(1, 0)} aria-label="right">→</button>
                  <span /><button style={S.btn} onClick={() => nudge(0, 1)} aria-label="down">↓</button><span />
                </div>
              </div>
            </div>
            {failed.length > 0 && (
              <div style={{ marginBlockStart: 10, padding: 10, borderRadius: 10, background: th.warnBg, color: th.warn, fontSize: 14 }}>
                <div style={{ fontWeight: 700 }}>{t.checkTitle}</div>
                {failed.map(c => <div key={c.id}>{t.checks[c.id]}</div>)}
              </div>
            )}
            {manualCva != null && (
              <div style={{ marginBlockStart: 10, padding: "10px 12px", borderRadius: 10, background: th.soft, fontSize: 14, lineHeight: 1.6, color: th.text }}>
                {manualCva > 50 ? t.bandOk : t.bandFwd}
              </div>
            )}
            <div style={{ ...S.small, marginBlockStart: 10 }}>{t.meaning}</div>
            <div style={{ ...S.row, marginBlockStart: 12 }}>
              <button style={S.primary} onClick={save}>{t.save}</button>
              {auto && <button style={S.btn} onClick={() => setPts({ tragus: auto.tragus, c7: auto.c7 })}>{t.reset}</button>}
              <button style={S.btn} onClick={() => { setPhoto(null); setPts(null); setAuto(null); setNote(""); }}>{t.discard}</button>
            </div>
          </div>
        )}

        {note && <div role="status" style={{ ...S.card, color: th.warn }}>{note}</div>}

        <div style={S.card}>
          <div style={{ ...S.row, justifyContent: "space-between" }}>
            <div style={{ fontWeight: 700 }}>{t.trials} (<bdi dir="ltr">{trials.length}</bdi>)</div>
            <div style={S.row}>
              <label style={{ ...S.row, ...S.small }}><input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} /> {t.hide}</label>
              <button style={S.btn} onClick={exportCsv} disabled={!trials.length}>{t.export}</button>
            </div>
          </div>
          {!trials.length && <div style={{ ...S.small, marginBlockStart: 8 }}>{t.none}</div>}
          <div style={{ display: "grid", gap: 6, marginBlockStart: 8 }}>
            {[...trials].reverse().map(tr => (
              <div key={tr.capturedAt + tr.rater} style={{ ...S.row, justifyContent: "space-between", borderBlockStart: `1px solid ${th.line}`, paddingBlockStart: 6 }}>
                <div style={{ fontSize: 14 }}>
                  <bdi>{tr.participantId}</bdi> · {tr.posture === "sitting" ? t.sitting : t.standing} · {t.trial} <bdi dir="ltr">{tr.trial}</bdi> · <bdi>{tr.rater}</bdi>
                  <div style={S.small}>
                    {hide ? "••" : <>{t.manual}: <bdi dir="ltr">{tr.manual.cva ?? "–"}°</bdi>{tr.auto && <> · {t.auto}: <bdi dir="ltr">{tr.auto.cva ?? "–"}°</bdi></>}</>}
                  </div>
                </div>
                <div style={S.row}>
                  <button style={S.btn} onClick={() => again(tr)}>{t.again}</button>
                  <button style={S.btn} onClick={() => downloadPhoto(tr)}>{t.photo}</button>
                  <button style={{ ...S.btn, color: armed === tr.capturedAt + tr.rater ? "#ef4444" : S.btn.color }} onClick={() => remove(tr)}>
                    {armed === tr.capturedAt + tr.rater ? t.sure : t.del}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
