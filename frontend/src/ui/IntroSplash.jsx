// Opening scene for the landing page (owner's ask, 22 Dec 2026): a desk and a
// chair, someone sitting slouched at a laptop, Posmoz's guide line turns from
// amber to green as they sit up, the head becomes the blue dot of the mark, and
// the mark and wordmark take over before the page shows.
//
// Plays once per browser tab (sessionStorage), never for prefers-reduced-motion,
// and the Skip button or any key ends it. Flat drawing in the brand colours;
// the motion is SVG SMIL, restarted with setCurrentTime(0) on mount because an
// inline SVG's clock starts with the document, not with the element.
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "./BrandMark.jsx";

const KEY = "posmoz_intro_seen";
const TOTAL_MS = 3900;
const BG = "#030b14";
const INK = "#c7d2e3";
const FURNITURE = "#33425c";
const AMBER = "#f59e0b";
const GREEN = "#34d399";
const BLUE = "#3b82f6";

export function shouldPlayIntro() {
  try {
    if (/[?&]intro=1\b/.test(window.location.search)) return true; // force, for checking it
    if (sessionStorage.getItem(KEY) === "1") return false;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    if (/[?&](nointro|oobCode)=/.test(window.location.search)) return false;
    if (navigator.webdriver) return false; // keeps automated tests on the page itself
  } catch { return false; }
  return true;
}

// Two poses, side view. S shoulder, E top of the neck, H head centre,
// L landmarks (ear, shoulder). The hip stays at (140, 172).
const pose = (S, E, H, elbow, hand, back) => ({
  S, E, H, back,
  arm: `M${S[0]} ${S[1]} L${elbow[0]} ${elbow[1]} L${hand[0]} ${hand[1]}`,
  L: [[H[0] + 2, H[1] + 2], S],
  pts: `${H[0] + 2},${H[1] + 2} ${S[0]},${S[1]} 140,172`,
});
const P = {
  slouch: pose([166, 112], [182, 100], [192, 92], [182, 150], [238, 150], "M140 170 C 122 146, 134 116, 166 112"),
  up: pose([142, 104], [143, 90], [144, 74], [162, 146], [246, 150], "M140 170 C 136 148, 140 124, 142 104"),
};

// Hold the slouch for the first 0.65 s, then sit up over 1.45 s.
function Anim({ attr, vals, spline, times }) {
  return (
    <animate attributeName={attr} dur="2.1s" fill="freeze" values={vals.join(";")}
      keyTimes={times || "0;0.31;1"}
      {...(spline ? { calcMode: "spline", keySplines: "0 0 1 1;0.4 0 0.2 1" } : {})} />
  );
}

export default function IntroSplash({ lang = "en", onDone }) {
  const isAr = lang === "ar";
  const svgRef = useRef(null);
  const [phase, setPhase] = useState("scene"); // scene -> logo -> out
  const [score, setScore] = useState(48);
  const doneRef = useRef(false);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    try { sessionStorage.setItem(KEY, "1"); } catch {}
    onDone?.();
  };

  useEffect(() => {
    try { svgRef.current?.setCurrentTime?.(0); } catch {}
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Score rises while the figure sits up (0.9 s to 2.0 s).
    const t0 = performance.now();
    let raf = 0;
    const tick = now => {
      const k = Math.min(1, Math.max(0, (now - t0 - 900) / 1100));
      const e = 1 - Math.pow(1 - k, 3);
      setScore(Math.round(48 + (94 - 48) * e));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const a = setTimeout(() => setPhase("logo"), 2300);
    const b = setTimeout(() => setPhase("out"), 3400);
    const c = setTimeout(finish, TOTAL_MS);
    const onKey = () => finish();
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf); clearTimeout(a); clearTimeout(b); clearTimeout(c);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const upright = score >= 80;
  const tone = upright ? GREEN : AMBER;

  return (
    <div role="presentation" aria-hidden="true" onClick={finish}
      style={{
        position: "fixed", inset: 0, zIndex: 10000, background: BG,
        display: "flex", alignItems: "center", justifyContent: "center",
        opacity: phase === "out" ? 0 : 1, transition: "opacity .5s ease",
        cursor: "pointer",
      }}>
      <style>{`
        @keyframes pzIntroIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes pzIntroLogo { from { opacity: 0; transform: translateY(10px) } to { opacity: 1; transform: none } }
      `}</style>

      {/* The scene */}
      <div style={{
        position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center",
        opacity: phase === "scene" ? 1 : 0, transform: phase === "scene" ? "none" : "scale(.94)",
        transition: "opacity .45s ease, transform .6s cubic-bezier(.4,0,.2,1)",
      }}>
        <div style={{ width: "min(90vw, 700px, 120vh)", animation: "pzIntroIn .5s ease backwards" }}>
          <svg ref={svgRef} viewBox="0 0 400 290" width="100%" style={{ display: "block", overflow: "visible" }}>
            {/* floor */}
            <line x1="30" y1="252" x2="380" y2="252" stroke={FURNITURE} strokeWidth="2" strokeLinecap="round" />

            {/* desk */}
            <rect x="226" y="160" width="150" height="8" rx="3" fill={FURNITURE} />
            <line x1="240" y1="168" x2="240" y2="252" stroke={FURNITURE} strokeWidth="6" strokeLinecap="round" />
            <line x1="362" y1="168" x2="362" y2="252" stroke={FURNITURE} strokeWidth="6" strokeLinecap="round" />

            {/* laptop: base on the desk, screen facing the person */}
            <line x1="252" y1="156" x2="312" y2="156" stroke={INK} strokeWidth="4" strokeLinecap="round" />
            <line x1="312" y1="156" x2="324" y2="112" stroke={INK} strokeWidth="5" strokeLinecap="round" />
            <circle cx="321" cy="122" r="2.2" fill={BLUE} />

            {/* chair */}
            <rect x="100" y="176" width="76" height="8" rx="3" fill={FURNITURE} />
            <line x1="104" y1="178" x2="94" y2="114" stroke={FURNITURE} strokeWidth="7" strokeLinecap="round" />
            <line x1="140" y1="184" x2="140" y2="232" stroke={FURNITURE} strokeWidth="5" strokeLinecap="round" />
            <line x1="112" y1="234" x2="168" y2="234" stroke={FURNITURE} strokeWidth="5" strokeLinecap="round" />
            <circle cx="114" cy="246" r="5" fill={FURNITURE} />
            <circle cx="166" cy="246" r="5" fill={FURNITURE} />

            {/* plumb line from the hip: ear and shoulder belong on it */}
            <line x1="140" y1="40" x2="140" y2="176" strokeOpacity=".4" strokeWidth="1.5" strokeDasharray="4 5" stroke={AMBER}>
              <Anim attr="stroke" vals={[AMBER, AMBER, GREEN]} />
            </line>

            {/* legs */}
            <path d="M134 170 L206 170 L208 238 L228 240" fill="none" stroke={INK} strokeWidth="16"
              strokeLinecap="round" strokeLinejoin="round" />

            {/* back: rounded while slouched, straight once upright */}
            <path fill="none" stroke={INK} strokeWidth="24" strokeLinecap="round" d={P.slouch.back}>
              <Anim attr="d" vals={[P.slouch.back, P.slouch.back, P.up.back]} spline />
            </path>

            {/* neck and head */}
            <line x1={P.slouch.S[0]} y1={P.slouch.S[1]} x2={P.slouch.E[0]} y2={P.slouch.E[1]} stroke={INK} strokeWidth="11" strokeLinecap="round">
              <Anim attr="x1" vals={[P.slouch.S[0], P.slouch.S[0], P.up.S[0]]} spline />
              <Anim attr="y1" vals={[P.slouch.S[1], P.slouch.S[1], P.up.S[1]]} spline />
              <Anim attr="x2" vals={[P.slouch.E[0], P.slouch.E[0], P.up.E[0]]} spline />
              <Anim attr="y2" vals={[P.slouch.E[1], P.slouch.E[1], P.up.E[1]]} spline />
            </line>
            <circle r="17" cx={P.slouch.H[0]} cy={P.slouch.H[1]} fill={INK}>
              <Anim attr="cx" vals={[P.slouch.H[0], P.slouch.H[0], P.up.H[0]]} spline />
              <Anim attr="cy" vals={[P.slouch.H[1], P.slouch.H[1], P.up.H[1]]} spline />
              <Anim attr="fill" vals={[INK, INK, BLUE]} times="0;0.8;1" />
            </circle>

            {/* arm to the keyboard */}
            <path fill="none" stroke="#a9b7cc" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" d={P.slouch.arm}>
              <Anim attr="d" vals={[P.slouch.arm, P.slouch.arm, P.up.arm]} spline />
            </path>

            {/* Posmoz landmarks: ear, shoulder, hip */}
            <polyline fill="none" strokeWidth="2.5" strokeLinejoin="round" stroke={AMBER} points={P.slouch.pts}>
              <Anim attr="points" vals={[P.slouch.pts, P.slouch.pts, P.up.pts]} spline />
              <Anim attr="stroke" vals={[AMBER, AMBER, GREEN]} />
            </polyline>
            {[["ear", 0], ["shoulder", 1]].map(([k, i]) => (
              <circle key={k} r="4.5" stroke={BG} strokeWidth="1.5" fill={AMBER}
                cx={P.slouch.L[i][0]} cy={P.slouch.L[i][1]}>
                <Anim attr="cx" vals={[P.slouch.L[i][0], P.slouch.L[i][0], P.up.L[i][0]]} spline />
                <Anim attr="cy" vals={[P.slouch.L[i][1], P.slouch.L[i][1], P.up.L[i][1]]} spline />
                <Anim attr="fill" vals={[AMBER, AMBER, GREEN]} />
              </circle>
            ))}
            <circle r="4.5" cx="140" cy="172" stroke={BG} strokeWidth="1.5" fill={AMBER}>
              <Anim attr="fill" vals={[AMBER, AMBER, GREEN]} />
            </circle>
          </svg>

          {/* read-out under the drawing */}
          <div style={{ display: "flex", justifyContent: "center", marginTop: 18 }}>
            <div dir={isAr ? "rtl" : "ltr"} style={{
              display: "inline-flex", alignItems: "center", gap: 12, padding: "8px 16px", borderRadius: 99,
              border: `1px solid ${tone}55`, background: `${tone}14`, transition: "border-color .4s, background .4s",
              fontFamily: "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif",
            }}>
              <span style={{ fontSize: 22, fontWeight: 800, color: tone, fontVariantNumeric: "tabular-nums", transition: "color .4s" }}>
                {score}
              </span>
              <span style={{ fontSize: 14, fontWeight: 600, color: "#e6edf6" }}>
                {upright ? (isAr ? "جلسة مستقيمة" : "Sitting upright") : (isAr ? "الظهر منحنٍ" : "Slouching")}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* The mark */}
      {phase !== "scene" && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16,
          animation: "pzIntroLogo .55s cubic-bezier(.2,.8,.3,1) backwards" }}>
          <BrandMark size={92} />
          <div style={{ fontFamily: "'DM Sans',system-ui,sans-serif", fontSize: 22, fontWeight: 800,
            letterSpacing: ".3em", color: "#f5f7fb", paddingInlineStart: ".3em" }}>POSMOZ</div>
          <div dir={isAr ? "rtl" : "ltr"} style={{ fontFamily: "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif",
            fontSize: 14, color: "#94a3b8" }}>
            {isAr ? "تنبيه من كاميرا اللابتوب عندما ينحني ظهرك" : "A nudge from your laptop camera when you slouch"}
          </div>
        </div>
      )}

      <button type="button" onClick={e => { e.stopPropagation(); finish(); }}
        style={{
          position: "absolute", bottom: 24, insetInlineEnd: 24, background: "transparent",
          border: "1px solid rgba(148,163,184,.3)", color: "#94a3b8", borderRadius: 99,
          padding: "7px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer",
          fontFamily: "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif",
        }}>
        {isAr ? "تخطي" : "Skip"}
      </button>
    </div>
  );
}
