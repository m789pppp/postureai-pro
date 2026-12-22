/**
 * SetupGuide — how to place the laptop and sit before a front-camera session.
 *
 * A physiotherapist who tried the app said it never told the user where to put
 * the laptop or how to sit, and showed no pictures. This is that guide: four
 * drawn steps, then one card that says plainly what the front camera is for.
 *
 * The front camera is PREVENTION: it compares you with how you sat at the start
 * and nudges you when you sink in the chair or lean in toward the screen. It is
 * not a validated measurement. The side photo (Side check, /sidecheck.html) is
 * the measurement path, and it is validated only once VALIDATION_PROTOCOL.md
 * has been run. Do not add accuracy figures here (CLAUDE.md).
 *
 * Numbers and their sources:
 *  - Screen top at or slightly below eye level; viewing distance 50-100 cm,
 *    "about an arm's length": OSHA eTool, Computer Workstations, Monitors.
 *    https://www.osha.gov/etools/computer-workstations/components/monitors
 *  - 50-70 cm is the range the engine already scores against (findings.js);
 *    it sits inside OSHA's 50-100 cm and CCOHS's 40-74 cm.
 *    https://www.ccohs.ca/oshanswers/ergonomics/office/monitor_positioning.html
 *  - Back supported, feet flat, thighs about parallel to the floor, elbows
 *    90-120 degrees, external keyboard when a laptop is the main computer:
 *    OSHA eTool, Good Working Positions and Evaluation checklist.
 *    https://www.osha.gov/etools/computer-workstations/positions
 *  - Head and both shoulders in frame, light in front: what the engine needs
 *    to see (findings.js "Needs both shoulders in frame").
 *
 * The drawings are plain SVG written here, so there is no image licence to
 * track (see public/exercises/CREDITS.md for why that matters).
 */
import { openSideCheck } from "./SideCheckHost.jsx";
import { useEffect, useState } from "react";

const STROKE = "currentColor";

/** Side view: a seated person, a laptop raised on books, the eye line. */
function ScreenHeightArt({ accent }) {
  return (
    <svg viewBox="0 0 240 160" width="100%" height="160" role="img" aria-hidden="true">
      {/* desk */}
      <line x1="120" y1="112" x2="232" y2="112" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="220" y1="112" x2="220" y2="156" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      {/* books */}
      <rect x="168" y="96" width="46" height="8" rx="1.5" fill="none" stroke={STROKE} strokeWidth="2" />
      <rect x="170" y="104" width="42" height="8" rx="1.5" fill="none" stroke={STROKE} strokeWidth="2" />
      {/* laptop: base + screen */}
      <line x1="166" y1="96" x2="214" y2="96" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="208" y1="96" x2="200" y2="50" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      {/* eye line */}
      <line x1="62" y1="50" x2="206" y2="50" stroke={accent} strokeWidth="2" strokeDasharray="5 4" />
      {/* person */}
      <circle cx="58" cy="50" r="13" fill="none" stroke={STROKE} strokeWidth="2.5" />
      <line x1="56" y1="63" x2="52" y2="108" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="54" y1="80" x2="96" y2="96" stroke={STROKE} strokeWidth="2.5" strokeLinecap="round" />
      <line x1="52" y1="108" x2="92" y2="110" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="92" y1="110" x2="94" y2="150" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      {/* chair */}
      <line x1="38" y1="60" x2="40" y2="114" stroke={STROKE} strokeWidth="2" opacity=".5" />
      <line x1="40" y1="114" x2="90" y2="116" stroke={STROKE} strokeWidth="2" opacity=".5" />
      <circle cx="204" cy="50" r="4" fill={accent} />
    </svg>
  );
}

/** Side view: the distance from the eyes to the screen. */
function DistanceArt({ accent }) {
  return (
    <svg viewBox="0 0 240 160" width="100%" height="160" role="img" aria-hidden="true">
      <line x1="120" y1="112" x2="232" y2="112" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="150" y1="112" x2="198" y2="112" stroke={STROKE} strokeWidth="3" />
      <line x1="196" y1="112" x2="186" y2="62" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <circle cx="58" cy="54" r="13" fill="none" stroke={STROKE} strokeWidth="2.5" />
      <line x1="56" y1="67" x2="52" y2="110" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="54" y1="82" x2="104" y2="84" stroke={STROKE} strokeWidth="2.5" strokeLinecap="round" />
      <line x1="52" y1="110" x2="92" y2="112" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="92" y1="112" x2="94" y2="150" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      {/* arm's-length arrow, eyes to screen */}
      <line x1="74" y1="36" x2="182" y2="36" stroke={accent} strokeWidth="2.5" />
      <polyline points="80,31 74,36 80,41" fill="none" stroke={accent} strokeWidth="2.5" />
      <polyline points="176,31 182,36 176,41" fill="none" stroke={accent} strokeWidth="2.5" />
    </svg>
  );
}

/** Side view: back on the backrest, feet flat, knees about hip height. */
function SittingArt({ accent }) {
  return (
    <svg viewBox="0 0 240 160" width="100%" height="160" role="img" aria-hidden="true">
      {/* chair back and seat */}
      <line x1="70" y1="34" x2="74" y2="104" stroke={STROKE} strokeWidth="2.5" opacity=".5" />
      <line x1="74" y1="104" x2="136" y2="106" stroke={STROKE} strokeWidth="2.5" opacity=".5" />
      <line x1="104" y1="106" x2="104" y2="150" stroke={STROKE} strokeWidth="2.5" opacity=".5" />
      {/* person */}
      <circle cx="86" cy="30" r="13" fill="none" stroke={STROKE} strokeWidth="2.5" />
      <line x1="84" y1="43" x2="80" y2="100" stroke={accent} strokeWidth="3.5" strokeLinecap="round" />
      <line x1="82" y1="62" x2="96" y2="86" stroke={STROKE} strokeWidth="2.5" strokeLinecap="round" />
      <line x1="96" y1="86" x2="130" y2="84" stroke={STROKE} strokeWidth="2.5" strokeLinecap="round" />
      <line x1="80" y1="100" x2="140" y2="102" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="140" y1="102" x2="142" y2="148" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <line x1="142" y1="148" x2="160" y2="148" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      {/* floor */}
      <line x1="40" y1="152" x2="220" y2="152" stroke={STROKE} strokeWidth="1.5" opacity=".35" />
      {/* elbow angle mark */}
      <path d="M 104 85 A 10 10 0 0 0 94 78" fill="none" stroke={accent} strokeWidth="2" />
    </svg>
  );
}

/** Front view through the camera: head and both shoulders inside the frame. */
function FramingArt({ accent }) {
  return (
    <svg viewBox="0 0 240 160" width="100%" height="160" role="img" aria-hidden="true">
      <rect x="40" y="12" width="160" height="128" rx="10" fill="none" stroke={accent} strokeWidth="2.5" strokeDasharray="7 5" />
      <circle cx="120" cy="56" r="20" fill="none" stroke={STROKE} strokeWidth="2.5" />
      <path d="M 70 132 Q 72 92 120 88 Q 168 92 170 132" fill="none" stroke={STROKE} strokeWidth="3" strokeLinecap="round" />
      <circle cx="74" cy="104" r="4" fill={accent} />
      <circle cx="166" cy="104" r="4" fill={accent} />
      {/* light from the front */}
      <g stroke={STROKE} strokeWidth="2" opacity=".6" strokeLinecap="round">
        <line x1="214" y1="30" x2="226" y2="24" />
        <line x1="214" y1="42" x2="228" y2="42" />
        <line x1="214" y1="54" x2="226" y2="60" />
      </g>
    </svg>
  );
}

const STEPS = [
  {
    Art: ScreenHeightArt, img: "/illustrations/5-eye-level.webp",
    en: { t: "Raise the screen to eye level", d: "Put the laptop on books or a stand so the top of the screen is at, or a little below, your eyes. With the laptop raised, type on a separate keyboard and mouse." },
    ar: { t: "ارفع الشاشة لمستوى عينيك", d: "ضع اللابتوب على كتب أو حامل، بحيث تكون الحافة العليا للشاشة عند مستوى عينيك أو أقل قليلًا. ومع رفع اللابتوب استخدم كيبورد وماوس منفصلين." },
  },
  {
    Art: DistanceArt, img: "/illustrations/6-arm-length.webp",
    en: { t: "Sit about an arm's length away", d: "Keep 50–70 cm between your eyes and the screen. If text is hard to read, make it bigger instead of leaning in." },
    ar: { t: "اجلس على بُعد ذراع من الشاشة", d: "اترك بين عينيك والشاشة من 50 إلى 70 سم. إذا كان الخط صغيرًا فكبّره بدل أن تقترب من الشاشة." },
  },
  {
    Art: SittingArt, img: "/illustrations/7-seated-posture.webp",
    en: { t: "Back on the backrest, feet flat", d: "Sit back so the chair supports your back. Feet flat on the floor, thighs about level, elbows bent 90–120° close to your body." },
    ar: { t: "ظهرك على المسند وقدماك على الأرض", d: "اجلس للخلف حتى يسند الكرسي ظهرك. قدماك على الأرض، وفخذاك تقريبًا موازيان للأرض، ومرفقاك قريبان من جسمك بزاوية بين 90 و120 درجة." },
  },
  {
    Art: FramingArt, img: "/illustrations/8-camera-frame.webp",
    en: { t: "Head and both shoulders in the picture", d: "Tilt the screen until your head and both shoulders are in the camera view. Face a window or lamp, not one behind you." },
    ar: { t: "رأسك وكتفاك داخل الصورة", d: "حرّك زاوية الشاشة حتى يظهر رأسك وكتفاك في الكاميرا. واجعل النافذة أو الإضاءة أمامك، وليست خلفك." },
  },
];

const SOURCE = { en: "Based on OSHA and CCOHS office ergonomics guidance.", ar: "مبني على إرشادات OSHA وCCOHS لبيئة العمل المكتبي." };

export default function SetupGuide({ isAr = false, cs = {}, onDone, onClose }) {
  const [i, setI] = useState(0);
  const last = STEPS.length;            // index of the closing card
  const accent = cs.blue || "#3b82f6";
  const text = cs.text || "#f0f6ff";
  const muted = cs.muted || "#94a3b8";
  const border = cs.border || "rgba(255,255,255,.1)";
  const L = isAr ? "ar" : "en";

  useEffect(() => {
    const onKey = e => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const step = STEPS[i];
  const btn = (primary) => ({
    flex: primary ? 1 : "none", minHeight: 44, borderRadius: 11, padding: "0 18px",
    fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
    background: primary ? accent : "transparent", color: primary ? "#fff" : text,
    border: primary ? "none" : `1px solid ${border}`,
  });

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="setup-guide-title" dir={isAr ? "rtl" : "ltr"}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.72)", display: "flex",
        alignItems: "center", justifyContent: "center", zIndex: 10000, padding: 16 }}>
      <div style={{ background: cs.card || "#111827", border: `1px solid ${border}`, borderRadius: 18,
        maxWidth: 440, width: "100%", padding: "20px 22px", color: text,
        boxShadow: "0 24px 60px rgba(0,0,0,.4)" }}>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBlockEnd: 12 }}>
          <span style={{ fontSize: 12, color: muted }}>
            {i < last
              ? (isAr ? <>الخطوة <bdi>{i + 1}</bdi> من <bdi>{STEPS.length}</bdi></> : <>Step <bdi>{i + 1}</bdi> of <bdi>{STEPS.length}</bdi></>)
              : (isAr ? "قبل أن تبدأ" : "Before you start")}
          </span>
          <button type="button" onClick={onClose} aria-label={isAr ? "إغلاق" : "Close"}
            style={{ background: "none", border: "none", color: muted, fontSize: 20, cursor: "pointer",
              minWidth: 44, minHeight: 44 }}>✕</button>
        </div>

        {i < last ? (
          <>
            <div style={{ color: text, background: "rgba(255,255,255,.03)", borderRadius: 14,
              border: `1px solid ${border}`, padding: step.img ? 0 : "8px 10px", overflow: "hidden", marginBlockEnd: 14 }}>
              {step.img
                ? <img src={step.img} alt={step[L].t} width={1536} height={1024}
                    style={{ width:"100%", height:"auto", aspectRatio:"3 / 2", objectFit:"cover", borderRadius:12, display:"block", background:"#eef2f8" }}/>
                : <step.Art accent={accent} />}
            </div>
            <h2 id="setup-guide-title" style={{ fontSize: 18, fontWeight: 800, margin: "0 0 8px" }}>{step[L].t}</h2>
            <p style={{ fontSize: 14, lineHeight: 1.7, color: muted, margin: 0, unicodeBidi: "plaintext" }}>{step[L].d}</p>
          </>
        ) : (
          <>
            <h2 id="setup-guide-title" style={{ fontSize: 18, fontWeight: 800, margin: "0 0 10px" }}>
              {isAr ? "هذه الجلسة للوقاية" : "This session is for prevention"}
            </h2>
            <ul style={{ fontSize: 14, lineHeight: 1.7, color: muted, margin: "0 0 12px", paddingInlineStart: 18 }}>
              <li>{isAr
                ? "يتعلّم Posmoz جلستك في أول ثوانٍ، وينبّهك إذا نزلت في الكرسي أو مِلت للأمام أو اقتربت من الشاشة."
                : "Posmoz learns how you sit in the first seconds, then nudges you if you sink in the chair, lean forward or get too close to the screen."}</li>
              <li>{isAr
                ? "الكاميرا الأمامية لا تقيس زاوية الرقبة بدقة. للقياس استخدم Side check بصورة من الجنب."
                : "The front camera does not measure neck angle accurately. For a measurement, use Side check with a photo from the side."}</li>
              <li>{isAr
                ? "قارن جلساتك فقط عندما تكون في نفس المكان وبنفس الإعداد."
                : "Compare sessions only when you are in the same place with the same setup."}</li>
            </ul>
            <button type="button" onClick={openSideCheck} style={{ fontSize: 13, color: accent, fontWeight: 700, background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "start" }}>
              {isAr ? "افتح Side check" : "Open Side check"}
            </button>
          </>
        )}

        <div style={{ display: "flex", gap: 6, justifyContent: "center", margin: "16px 0 14px" }} aria-hidden="true">
          {[...STEPS, null].map((_, k) => (
            <span key={k} style={{ width: k === i ? 18 : 7, height: 7, borderRadius: 99,
              background: k === i ? accent : border, transition: "width 200ms" }} />
          ))}
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          {i > 0 && (
            <button type="button" style={btn(false)} onClick={() => setI(i - 1)}>
              {isAr ? "السابق" : "Back"}
            </button>
          )}
          {i < last ? (
            <button type="button" style={btn(true)} onClick={() => setI(i + 1)}>
              {isAr ? "التالي" : "Next"}
            </button>
          ) : (
            <button type="button" style={btn(true)} onClick={onDone}>
              {isAr ? "جاهز، ابدأ" : "Ready, start"}
            </button>
          )}
        </div>
        <div style={{ fontSize: 11, color: muted, textAlign: "center", marginBlockStart: 10 }}>{SOURCE[L]}</div>
      </div>
    </div>
  );
}
export { ScreenHeightArt, DistanceArt, SittingArt, FramingArt };
