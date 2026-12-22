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
  const ease = "0.4 0 0.2 1";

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
        <div style={{ width: "min(86vw, 560px)", animation: "pzIntroIn .5s ease backwards" }}>
          <svg ref={svgRef} viewBox="0 0 400 290" width="100%" style={{ display: "block", overflow: "visible" }}>
            {/* floor */}
            <line x1="30" y1="252" x2="380" y2="252" stroke={FURNITURE} strokeWidth="2" strokeLinecap="round" />

            {/* desk */}
            <rect x="226" y="160" width="150" height="8" rx="3" fill={FURNITURE} />
            <line x1="240" y1="168" x2="240" y2="252" stroke={FURNITURE} strokeWidth="6" strokeLinecap="round" />
            <line x1="362" y1="168" x2="362" y2="252" stroke={FURNITURE} strokeWidth="6" strokeLinecap="round" />

            {/* laptop: base on the desk, screen facing the person */}
            <line x1="262" y1="156" x2="322" y2="156" stroke={INK} strokeWidth="4" strokeLinecap="round" />
            <line x1="322" y1="156" x2="334" y2="112" stroke={INK} strokeWidth="5" strokeLinecap="round" />
            <circle cx="331" cy="122" r="2.2" fill={BLUE} />

            {/* chair */}
            <rect x="104" y="176" width="72" height="8" rx="3" fill={FURNITURE} />
            <line x1="108" y1="178" x2="98" y2="112" stroke={FURNITURE} strokeWidth="7" strokeLinecap="round" />
            <line x1="140" y1="184" x2="140" y2="232" stroke={FURNITURE} strokeWidth="5" strokeLinecap="round" />
            <line x1="112" y1="234" x2="168" y2="234" stroke={FURNITURE} strokeWidth="5" strokeLinecap="round" />
            <circle cx="114" cy="246" r="5" fill={FURNITURE} />
            <circle cx="166" cy="246" r="5" fill={FURNITURE} />

            {/* legs */}
            <path d="M136 172 L206 172 L208 238 L228 240" fill="none" stroke={INK} strokeWidth="13"
              strokeLinecap="round" strokeLinejoin="round" />

            {/* upper body: leans forward at the hip, then sits up */}
            <g>
              <animateTransform attributeName="transform" type="rotate" values="10 136 172;10 136 172;0 136 172"
                keyTimes="0;0.31;1" dur="2.1s" fill="freeze" calcMode="spline" keySplines={`0 0 1 1;${ease}`} />

              {/* Posmoz guide line along the back */}
              <line x1="122" y1="172" x2="124" y2="70" stroke={AMBER} strokeWidth="2.5" strokeDasharray="5 6"
                strokeLinecap="round">
                <animate attributeName="stroke" values={`${AMBER};${AMBER};${GREEN}`} keyTimes="0;0.6;1"
                  dur="2.1s" fill="freeze" />
                <animate attributeName="stroke-dashoffset" from="0" to="-44" dur="1.4s" repeatCount="indefinite" />
              </line>

              {/* back: rounded while slouched, straight once upright */}
              <path fill="none" stroke={INK} strokeWidth="15" strokeLinecap="round"
                d="M136 172 C 126 146, 132 118, 150 104">
                <animate attributeName="d" dur="2.1s" fill="freeze" calcMode="spline"
                  keyTimes="0;0.31;1" keySplines={`0 0 1 1;${ease}`}
                  values="M136 172 C 126 146, 132 118, 150 104;M136 172 C 126 146, 132 118, 150 104;M136 172 C 136 150, 138 124, 140 102" />
              </path>

              {/* arm to the keyboard */}
              <path fill="none" stroke={INK} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round"
                d="M150 108 L174 142 L226 138">
                <animate attributeName="d" dur="2.1s" fill="freeze" calcMode="spline"
                  keyTimes="0;0.31;1" keySplines={`0 0 1 1;${ease}`}
                  values="M150 108 L174 142 L226 138;M150 108 L174 142 L226 138;M140 108 L168 146 L264 150" />
              </path>

              {/* neck and head: the head drops forward, then comes back over the shoulders */}
              <g>
                <animateTransform attributeName="transform" type="rotate" values="22 146 102;22 146 102;0 140 100"
                  keyTimes="0;0.31;1" dur="2.1s" fill="freeze" calcMode="spline" keySplines={`0 0 1 1;${ease}`} />
                <line x1="142" y1="100" x2="143" y2="88" stroke={INK} strokeWidth="10" strokeLinecap="round" />
                <circle cx="144" cy="72" r="15" fill={INK}>
                  <animate attributeName="fill" values={`${INK};${INK};${BLUE}`} keyTimes="0;0.75;1"
                    dur="2.1s" fill="freeze" />
                </circle>
              </g>
            </g>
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
