/**
 * SessionEntry — the start of a front-camera session.
 *
 * Inside the video (SessionEntryOverlay), only what the person lines up with:
 *   - a head-and-shoulders outline to sit inside, drawn where the camera wants
 *     the head and shoulders to be; it turns green once the picture is right
 *   - the person's own head, neck and shoulder line drawn live on top, so they
 *     can see themselves move into the outline
 *   - one instruction at a time (the first check that is not met)
 *   - a distance meter with the 50-70 cm band (OSHA 50-100 cm, CCOHS 40-74 cm)
 *
 * Beside the video (SessionEntryPanel): the three steps, the desk picker with
 * a drawing of each desk (sessions are only compared within the same setup),
 * the live checklist saying what to do for each check, and Start / Cancel.
 * Tested on a real laptop camera: with all of it on a 380 px video the chips
 * and buttons covered the face, so they moved out.
 *
 * The session never starts by itself: Chrome only lets the alert sound and the
 * voice coach play after a tap, so Start stays a button. It works only once
 * every check is met and held for two seconds: the reference for the whole
 * session is taken here, and a start from a bad position (lying down, out of
 * frame, far off) would score everything after it against that.
 *
 * Landmarks are MediaPipe's 33-point pose, normalised to the camera frame. The
 * video is mirrored and shown with object-fit cover (contain in full screen),
 * so points are mapped to the box the person actually sees.
 */
import { openSideCheck } from "./SideCheckHost.jsx";
import { useEffect, useRef, useState } from "react";
import { framingChecks, allFramingOk, framingText, DIST_TARGET, DIST_LOOSE } from "./features/analysis/framingCheck.js";
import { SETUP_TYPES } from "./LivePreflight.jsx";

const GREEN = "#34d399", AMBER = "#fbbf24", WHITE = "rgba(255,255,255,.85)";

// Where the outline sits, as fractions of the VISIBLE box. Eyes a little above
// a third of the height leaves the shoulders well inside the frame and matches
// framingCheck's "eyes in the upper half" rule.
const TARGET = { headCx: 0.5, headCy: 0.32, headRy: 0.15, shoulderY: 0.66, shoulderHalfW: 0.25 };

function useBoxSize(ref) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    ro?.observe(el);
    window.addEventListener("resize", read);
    return () => { ro?.disconnect(); window.removeEventListener("resize", read); };
  }, [ref]);
  return size;
}

/** Map a normalised camera point to the mirrored, cover/contain-fitted box. */
export function mapPoint(p, { w, h, vw, vh, fit = "cover" }) {
  if (!p || !w || !h || !vw || !vh) return null;
  const scale = fit === "contain" ? Math.min(w / vw, h / vh) : Math.max(w / vw, h / vh);
  const dw = vw * scale, dh = vh * scale;
  const dx = (w - dw) / 2, dy = (h - dh) / 2;
  return { x: (1 - p.x) * dw + dx, y: p.y * dh + dy };
}

function outlinePath(w, h) {
  const cx = TARGET.headCx * w, cy = TARGET.headCy * h;
  const ry = TARGET.headRy * h, rx = ry * 0.78;
  const neckW = rx * 0.55, neckTop = cy + ry * 0.92, shY = TARGET.shoulderY * h;
  const sw = TARGET.shoulderHalfW * Math.min(w, h * 1.33);
  const bottom = h * 0.98;
  return [
    // head
    `M ${cx} ${cy - ry}`,
    `A ${rx} ${ry} 0 1 1 ${cx - 0.01} ${cy - ry}`,
    // neck and shoulders, left then right
    `M ${cx - neckW} ${neckTop}`,
    `L ${cx - neckW} ${shY - h * 0.06}`,
    `Q ${cx - neckW} ${shY - h * 0.02} ${cx - sw * 0.55} ${shY - h * 0.01}`,
    `Q ${cx - sw} ${shY} ${cx - sw * 1.08} ${bottom}`,
    `M ${cx + neckW} ${neckTop}`,
    `L ${cx + neckW} ${shY - h * 0.06}`,
    `Q ${cx + neckW} ${shY - h * 0.02} ${cx + sw * 0.55} ${shY - h * 0.01}`,
    `Q ${cx + sw} ${shY} ${cx + sw * 1.08} ${bottom}`,
  ].join(" ");
}

function DistanceMeter({ cm, isAr, h, approx }) {
  const lo = 30, hi = 100, band = approx ? DIST_LOOSE : DIST_TARGET;
  const H = Math.max(120, Math.min(220, h * 0.5));
  const y = v => H - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * H;
  const inBand = cm != null && cm >= band[0] && cm <= band[1];
  return (
    <div aria-hidden="true" style={{ position: "absolute", top: "50%", transform: "translateY(-50%)",
      [isAr ? "left" : "right"]: 12, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: "rgba(255,255,255,.75)", letterSpacing: ".02em" }}>
        {isAr ? "المسافة" : "Distance"}
      </div>
      <div style={{ position: "relative", width: 10, height: H, borderRadius: 99, background: "rgba(255,255,255,.18)" }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: y(band[1]), height: y(band[0]) - y(band[1]),
          background: "rgba(52,211,153,.55)", borderRadius: 99 }} />
        {cm != null && (
          <div style={{ position: "absolute", left: -5, width: 20, height: 4, borderRadius: 2, top: y(cm) - 2,
            background: inBand ? GREEN : AMBER, boxShadow: "0 0 0 2px rgba(0,0,0,.35)", transition: "top 200ms linear" }} />
        )}
      </div>
      <div style={{ fontSize: 12, fontWeight: 800, color: cm == null ? "rgba(255,255,255,.6)" : inBand ? GREEN : AMBER,
        fontVariantNumeric: "tabular-nums", minWidth: 44, textAlign: "center" }}>
        {cm == null ? "—" : `${approx ? "~" : ""}${Math.round(cm)} ${isAr ? "سم" : "cm"}`}
      </div>
    </div>
  );
}

const CHECK_LABEL = {
  person: { en: "You", ar: "انت" },
  shoulders: { en: "Shoulders", ar: "الكتاف" },
  upright: { en: "Sitting upright", ar: "القعدة معتدلة" },
  centred: { en: "Centre", ar: "النص" },
  head_height: { en: "Eye level", ar: "مستوى العين" },
  distance: { en: "Distance", ar: "المسافة" },
  light: { en: "Light", ar: "الإضاءة" },
};

/**
 * The entry's state, worked out once and shared by the overlay on the video
 * and the panel beside it, so both always say the same thing.
 * frame: { lms, vw, vh, distCm, lowLight, modelReady }
 */
export function useEntryState(frame, setupType) {
  const lms = frame?.lms || null;
  const analysis = { lms, distCm: frame?.distCm ?? null, qualityReason: lms ? null : "no_person" };
  const aspect = frame?.vw && frame?.vh ? frame.vw / frame.vh : 4 / 3;
  const checks = framingChecks({ analysis, lowLight: !!frame?.lowLight, distCalibrated: !!frame?.distCalibrated, aspect });
  const modelReady = !!frame?.modelReady;
  const ready = modelReady && allFramingOk(checks);
  const firstBad = checks.find(c => !c.ok) || null;
  const needSetup = !setupType;

  // Hold the green state briefly before calling the picture ready, so a single
  // good frame while the person is still moving does not flash "ready".
  const [steady, setSteady] = useState(false);
  useEffect(() => {
    if (!ready) { setSteady(false); return; }
    const t = setTimeout(() => setSteady(true), 2000);
    return () => clearTimeout(t);
  }, [ready]);
  const allGood = steady && !needSetup;
  const distCheck = checks.find(c => c.id === "distance");
  const distCm = distCheck?.cm ?? null;
  return { checks, modelReady, ready, steady, allGood, needSetup, firstBad, distCm, distApprox: !!distCheck?.approx };
}

function entryInstruction(entry, isAr) {
  if (!entry.modelReady) return isAr ? "بنجهّز الكاميرا…" : "Getting the camera ready…";
  if (entry.firstBad) return framingText(entry.firstBad, isAr);
  if (entry.needSetup) return isAr ? "اختار انت قاعد على إيه" : "Pick your desk setup";
  return entry.steady ? (isAr ? "تمام كده، اضغط ابدأ" : "All set, press Start")
    : (isAr ? "اثبت كده لحظة…" : "Hold still a moment…");
}

/**
 * Inside the video: only what the person lines their body up with. The
 * outline, their own head and shoulder line, one instruction and the distance
 * meter. The steps, the checklist and the buttons are in the panel beside the
 * video (SessionEntryPanel), so nothing covers the face.
 */
export function SessionEntryOverlay({ frame, entry, isAr, fit = "cover" }) {
  const boxRef = useRef(null);
  const { w, h } = useBoxSize(boxRef);
  const lms = frame?.lms || null;
  const { allGood, ready } = entry;

  const stroke = allGood ? GREEN : ready ? AMBER : WHITE;
  const map = p => mapPoint(p, { w, h, vw: frame?.vw, vh: frame?.vh, fit });

  let skel = null;
  if (lms && w) {
    const nose = map(lms[0]), lE = map(lms[7]), rE = map(lms[8]);
    const lS = map(lms[11]), rS = map(lms[12]);
    const vis = i => (lms[i]?.visibility ?? 1) >= 0.5;
    const col = allGood ? GREEN : ready ? AMBER : "#93c5fd";
    if (nose && lS && rS && vis(11) && vis(12)) {
      const mid = { x: (lS.x + rS.x) / 2, y: (lS.y + rS.y) / 2 };
      const earSpan = lE && rE && vis(7) && vis(8) ? Math.hypot(lE.x - rE.x, lE.y - rE.y) : Math.abs(lS.x - rS.x) * 0.38;
      const r = Math.max(14, earSpan * 0.62);
      skel = (
        <g stroke={col} strokeWidth={4} strokeLinecap="round" fill="none" opacity={0.95}>
          {/* once they fit, the outline's own head is enough: two circles read as a glitch (23 Dec) */}
          {!allGood && <circle cx={nose.x} cy={nose.y - r * 0.15} r={r} />}
          <line x1={nose.x} y1={nose.y + r * 0.85} x2={mid.x} y2={mid.y} />
          <line x1={lS.x} y1={lS.y} x2={rS.x} y2={rS.y} />
          <circle cx={lS.x} cy={lS.y} r={5} fill={col} />
          <circle cx={rS.x} cy={rS.y} r={5} fill={col} />
        </g>
      );
    }
  }

  const small = w > 0 && w < 520;
  return (
    <div ref={boxRef} dir={isAr ? "rtl" : "ltr"} style={{ position: "absolute", inset: 0, zIndex: 15, pointerEvents: "none" }}>
      <svg width={w} height={h} style={{ position: "absolute", inset: 0 }} aria-hidden="true">
        <defs>
          <mask id="se-dim">
            <rect width={w} height={h} fill="white" />
            {w > 0 && <ellipse cx={TARGET.headCx * w} cy={TARGET.headCy * h} rx={TARGET.headRy * h * 0.78} ry={TARGET.headRy * h} fill="black" />}
          </mask>
        </defs>
        <rect width={w} height={h} fill="rgba(2,8,16,.28)" mask="url(#se-dim)" />
        {w > 0 && (
          <path d={outlinePath(w, h)} fill="none" stroke={stroke} strokeWidth={3}
            strokeDasharray={allGood ? "none" : "10 8"} strokeLinecap="round"
            style={{ transition: "stroke 250ms linear" }} />
        )}
        {skel}
      </svg>

      <div aria-live="polite" style={{ position: "absolute", bottom: 12, left: 12, right: 12, textAlign: "center" }}>
        <span style={{ display: "inline-block", padding: small ? "6px 10px" : "8px 14px", borderRadius: 10,
          background: "rgba(2,8,16,.78)", color: allGood ? GREEN : "#fff", fontSize: small ? 13 : 15, fontWeight: 800,
          lineHeight: 1.4, maxWidth: 520 }}>
          {entryInstruction(entry, isAr)}
        </span>
      </div>

      {entry.modelReady && <DistanceMeter cm={entry.distCm} isAr={isAr} h={h} approx={entry.distApprox} />}
    </div>
  );
}

/**
 * Beside the video: the three steps, the live checklist with what to do for
 * each one, the desk picker and the buttons.
 */
export function SessionEntryPanel({ entry, isAr, cs, setupType, onSetupType, onStart, onCancel, onGuide }) {
  const { checks, needSetup, ready, allGood, modelReady } = entry;
  const steps = [
    { n: 1, on: !needSetup, t: isAr ? "اختار مكتبك" : "Pick your desk" },
    { n: 2, on: ready, t: isAr ? "اقعد جوه الإطار" : "Fit the outline" },
    { n: 3, on: allGood, t: isAr ? "ابدأ" : "Start" },
  ];
  const okCount = checks.filter(c => c.ok).length;
  const head = { fontSize: 14, fontWeight: 800, color: cs.text };
  const sub = { fontSize: 12.5, color: cs.muted, lineHeight: 1.6 };
  return (
    <div dir={isAr ? "rtl" : "ltr"} style={{ margin: "14px 16px 0", background: cs.card, border: `1px solid ${cs.border}`,
      borderRadius: 14, overflow: "hidden" }}>
      <div style={{ padding: "16px 18px 12px", borderBottom: `1px solid ${cs.border}` }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: cs.text }}>{isAr ? "جهّز جلستك" : "Get set up"}</div>
        <div style={{ ...sub, marginTop: 2 }}>
          {isAr ? "اقعد قدام الكاميرا لحد ما الإطار على الفيديو يبقى أخضر." : "Sit in front of the camera until the outline on the video turns green."}
        </div>
        <ol style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {steps.map(s => (
            <li key={s.n} style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 11px", borderRadius: 99,
              fontSize: 12.5, fontWeight: 700, color: cs.text,
              background: s.on ? "rgba(52,211,153,.14)" : cs.inp, border: `1px solid ${s.on ? "rgba(52,211,153,.5)" : cs.border}` }}>
              <span aria-hidden="true" style={{ width: 18, height: 18, borderRadius: "50%", display: "inline-flex", alignItems: "center",
                justifyContent: "center", fontSize: 11, background: s.on ? GREEN : cs.border, color: s.on ? "#04210f" : cs.text }}>
                {s.on ? "✓" : s.n}
              </span>
              {s.t}
            </li>
          ))}
        </ol>
      </div>

      <div style={{ padding: "14px 18px", borderBottom: `1px solid ${cs.border}` }}>
        <SetupPicker isAr={isAr} cs={cs} setupType={setupType} onSetupType={onSetupType} bare />
      </div>

      <div style={{ padding: "14px 18px", borderBottom: `1px solid ${cs.border}` }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
          <div style={head}>{isAr ? "2. مكانك قدام الكاميرا" : "2. Your place in front of the camera"}</div>
          {modelReady && (
            <div style={{ fontSize: 12, fontWeight: 700, color: okCount === checks.length ? GREEN : cs.muted, fontVariantNumeric: "tabular-nums" }}>
              {okCount}/{checks.length}
            </div>
          )}
        </div>
        <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "grid", gap: 6 }}>
          {checks.map(c => (
            <li key={c.id} style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13, lineHeight: 1.5,
              color: c.ok ? cs.text : cs.text }}>
              <span aria-hidden="true" style={{ flexShrink: 0, marginTop: 2, width: 18, height: 18, borderRadius: "50%",
                display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800,
                background: !modelReady ? cs.inp : c.ok ? "rgba(52,211,153,.2)" : "rgba(251,191,36,.18)",
                color: !modelReady ? cs.muted : c.ok ? GREEN : AMBER }}>
                {!modelReady ? "·" : c.ok ? "✓" : "!"}
              </span>
              <span style={{ color: !modelReady ? cs.muted : c.ok ? cs.muted : cs.text, fontWeight: c.ok ? 500 : 700 }}>
                {modelReady ? framingText(c, isAr) : (isAr ? CHECK_LABEL[c.id].ar : CHECK_LABEL[c.id].en)}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
        <button type="button" onClick={allGood ? onStart : undefined} disabled={!allGood} aria-disabled={!allGood}
          style={{ ...btnSolid(allGood ? "go" : "off", cs), width: "100%", minHeight: 48, fontSize: 15.5 }}>
          {allGood ? (isAr ? "ابدأ الجلسة" : "Start session")
            : ready && !needSetup ? (isAr ? "اثبت كده لحظة…" : "Hold still a moment…")
            : (isAr ? "كمّل الخطوات عشان تبدأ" : "Finish the steps to start")}
        </button>
        {!allGood && (
          <div style={{ ...sub, textAlign: "center", marginTop: -4 }}>
            {isAr ? "الجلسة بتقارنك بقعدتك في الأول، فلازم تبدأ وانت قاعد صح." : "The session compares you with how you sit at the start, so it starts only from a good position."}
          </div>
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" onClick={onGuide} style={{ ...btnPlain(cs), flex: 1 }}>{isAr ? "إزاي أقعد؟" : "How to set up"}</button>
          <button type="button" onClick={onCancel} style={{ ...btnPlain(cs), flex: 1 }}>{isAr ? "إلغاء" : "Cancel"}</button>
        </div>
        <div style={{ ...sub, fontSize: 12, borderTop: `1px solid ${cs.border}`, paddingTop: 10 }}>
          {isAr
            ? "الكاميرا الأمامية للوقاية: بتنبّهك لما تنزل في الكرسي أو تميل لقدام أو تقرّب. لقياس الرقبة بدقة استخدم "
            : "The front camera is for prevention: it nudges you when you sink, lean in or get too close. For an accurate neck measurement use "}
          <button type="button" onClick={openSideCheck} style={{ background: "none", border: "none", padding: 0, color: "#60a5fa", fontWeight: 700, cursor: "pointer", font: "inherit", textDecoration: "underline" }}>Side check</button>.
        </div>
      </div>
    </div>
  );
}

function btnSolid(kind, cs) {
  const base = { padding: "10px 16px", borderRadius: 12, fontWeight: 800, cursor: "pointer", fontFamily: "inherit",
    border: "1px solid transparent", color: "#fff", transition: "background 200ms linear, box-shadow 200ms linear" };
  if (kind === "go") return { ...base, background: "#059669", boxShadow: "0 0 0 3px rgba(52,211,153,.3)" };
  if (kind === "off") return { ...base, background: cs?.inp || "rgba(148,163,184,.15)", color: cs?.muted || "#94a3b8",
    border: `1px solid ${cs?.border || "rgba(148,163,184,.3)"}`, cursor: "not-allowed" };
  return { ...base, background: "#1a56db" };
}

function btnPlain(cs) {
  return { minHeight: 42, padding: "9px 14px", borderRadius: 12, fontSize: 14, fontWeight: 700, cursor: "pointer",
    fontFamily: "inherit", background: cs.inp, color: cs.text, border: `1px solid ${cs.border}` };
}

function DeskDrawing({ id, on }) {
  const s = on ? "#93c5fd" : "#94a3b8";
  const common = { fill: "none", stroke: s, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };
  return (
    <svg width="84" height="56" viewBox="0 0 84 56" aria-hidden="true">
      <line x1="4" y1="50" x2="80" y2="50" {...common} />
      {id === "laptop_desk" && (<>
        <path d="M30 50 L58 50 L62 47 L34 47 Z" {...common} />
        <path d="M36 47 L40 30 L62 30 L58 47" {...common} />
      </>)}
      {id === "laptop_stand" && (<>
        <rect x="40" y="36" width="20" height="14" {...common} />
        <path d="M38 36 L62 36" {...common} />
        <path d="M42 36 L46 16 L66 16 L62 36" {...common} />
        <path d="M14 50 L32 50 L34 47 L16 47 Z" {...common} />
      </>)}
      {id === "monitor" && (<>
        <rect x="36" y="10" width="34" height="24" rx="2" {...common} />
        <path d="M53 34 L53 44 M46 44 L60 44" {...common} />
        <circle cx="53" cy="13" r="1.4" fill={s} stroke="none" />
        <path d="M12 50 L32 50 L34 47 L14 47 Z" {...common} />
      </>)}
    </svg>
  );
}

const TIP = {
  laptop_desk: {
    en: "The screen sits below eye level, so the head tips down. Raise it on books and use a separate keyboard if you can.",
    ar: "الشاشة تحت مستوى عينك فراسك بتنزل. لو تقدر، ارفعه على كتب واستخدم كيبورد لوحده.",
  },
  laptop_stand: {
    en: "Keep the top of the screen at or a little below eye level, keyboard close.",
    ar: "خلّي أعلى الشاشة على مستوى عينك أو تحته شوية، والكيبورد قريب منك.",
  },
  monitor: {
    en: "Put the camera on top of the screen you look at, in the middle.",
    ar: "حط الكاميرا فوق الشاشة اللي بتبص فيها وفي نصها.",
  },
};

/** Desk setup cards, shown under the video during the preview. */
export function SetupPicker({ isAr, cs, setupType, onSetupType, bare = false }) {
  const shell = bare
    ? { display: "flex", flexDirection: "column", gap: 10 }
    : { margin: "10px 14px 0", background: cs.card, border: `1px solid ${cs.border}`,
        borderRadius: 12, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 };
  return (
    <div dir={isAr ? "rtl" : "ltr"} style={shell}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontSize: 14, fontWeight: 800, color: cs.text }}>
          {isAr ? "1. انت قاعد على إيه؟" : "1. What are you sitting at?"}
        </div>
        <div style={{ fontSize: 12, color: cs.muted }}>
          {isAr ? "الجلسات بتتقارن ببعض بس على نفس التجهيز" : "Sessions are compared only on the same setup"}
        </div>
      </div>
      <div role="radiogroup" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8 }}>
        {SETUP_TYPES.map(s => {
          const on = setupType === s.id;
          return (
            <button key={s.id} type="button" role="radio" aria-checked={on} onClick={() => onSetupType(s.id)}
              style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, padding: "8px 6px",
                borderRadius: 10, cursor: "pointer", fontFamily: "inherit", fontSize: 12.5, fontWeight: on ? 800 : 600,
                color: cs.text, background: on ? "rgba(26,86,219,.14)" : cs.inp,
                border: `1.5px solid ${on ? "#1a56db" : cs.border}` }}>
              <DeskDrawing id={s.id} on={on} />
              {isAr ? s.ar : s.en}
            </button>
          );
        })}
      </div>
      {setupType && (
        <div style={{ fontSize: 12.5, color: cs.muted, lineHeight: 1.6 }}>
          {isAr ? TIP[setupType].ar : TIP[setupType].en}
        </div>
      )}
      {!bare && <div style={{ fontSize: 12, color: cs.muted, lineHeight: 1.6, borderTop: `1px solid ${cs.border}`, paddingTop: 8 }}>
        {isAr
          ? "الكاميرا الأمامية للوقاية: بتنبّهك لما تنزل في الكرسي أو تميل لقدام أو تقرّب. لقياس الرقبة بدقة استخدم "
          : "The front camera is for prevention: it nudges you when you sink, lean in or get too close. For an accurate neck measurement use "}
        <button type="button" onClick={openSideCheck} style={{ background: "none", border: "none", padding: 0, color: "#60a5fa", fontWeight: 700, cursor: "pointer", font: "inherit", textDecoration: "underline" }}>Side check</button>.
      </div>}
    </div>
  );
}
