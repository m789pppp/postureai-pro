// Opening scene for the landing page and the app's loading screen (owner's ask, 22 Dec 2026),
// built the way the Posmoz Fight Lab front page opens: stage lights, the scene flies in, two lines
// of words, a flash, then the page.
//
// The scene is a desk and a chair, someone slouched at a laptop who then sits up; the landmarks
// Posmoz reads (ear, shoulder, hip) and the plumb line from the hip turn from amber to green.
// Two still drawings cross-fade, so every moving part is an opacity or transform on an HTML box,
// which keeps it smooth while the page loads underneath.
//
// Landing: every page load (owner wants it back on refresh), about 3.4 s; Skip, a click or any key
// ends it. Not shown for prefers-reduced-motion, automated browsers or email action links.
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "./BrandMark.jsx";
import "./intro.css";

const INK_D = "#c7d2e3";
const ARM_D = "#a9b7cc";
const FURN_D = "#33425c";
const AMBER = "#f59e0b";
const GREEN = "#34d399";
const BLUE = "#3b82f6";
const BG_D = "#030b14";

// Two poses, side view; the hip stays at (140, 172). S shoulder, E top of the neck, H head centre.
const POSES = {
  down: { S: [166, 112], E: [182, 100], H: [192, 92], elbow: [182, 150], hand: [238, 150],
    back: "M140 170 C 122 146, 134 116, 166 112", tone: AMBER, head: null },
  up: { S: [142, 104], E: [143, 90], H: [144, 74], elbow: [162, 146], hand: [246, 150],
    back: "M140 170 C 136 148, 140 124, 142 104", tone: GREEN, head: BLUE },
};

/** One still of the desk scene. */
export function DeskScene({ pose = "up", light = false }) {
  const p = POSES[pose];
  const INK = light ? "#334155" : INK_D, ARM = light ? "#64748b" : ARM_D;
  const FURNITURE = light ? "#cbd5e1" : FURN_D, BG = light ? "#ffffff" : BG_D;
  const ear = [p.H[0] + 2, p.H[1] + 2];
  return (
    <svg viewBox="0 0 400 290" aria-hidden="true">
      <line x1="30" y1="252" x2="380" y2="252" stroke={FURNITURE} strokeWidth="2" strokeLinecap="round" />
      <rect x="226" y="160" width="150" height="8" rx="3" fill={FURNITURE} />
      <line x1="240" y1="168" x2="240" y2="252" stroke={FURNITURE} strokeWidth="6" strokeLinecap="round" />
      <line x1="362" y1="168" x2="362" y2="252" stroke={FURNITURE} strokeWidth="6" strokeLinecap="round" />
      <line x1="252" y1="156" x2="312" y2="156" stroke={INK} strokeWidth="4" strokeLinecap="round" />
      <line x1="312" y1="156" x2="324" y2="112" stroke={INK} strokeWidth="5" strokeLinecap="round" />
      <circle cx="321" cy="122" r="2.2" fill={BLUE} />
      <rect x="100" y="176" width="76" height="8" rx="3" fill={FURNITURE} />
      <line x1="104" y1="178" x2="94" y2="114" stroke={FURNITURE} strokeWidth="7" strokeLinecap="round" />
      <line x1="140" y1="184" x2="140" y2="232" stroke={FURNITURE} strokeWidth="5" strokeLinecap="round" />
      <line x1="112" y1="234" x2="168" y2="234" stroke={FURNITURE} strokeWidth="5" strokeLinecap="round" />
      <circle cx="114" cy="246" r="5" fill={FURNITURE} />
      <circle cx="166" cy="246" r="5" fill={FURNITURE} />
      <line x1="140" y1="40" x2="140" y2="176" stroke={p.tone} strokeOpacity=".4" strokeWidth="1.5" strokeDasharray="4 5" />
      <path d="M134 170 L206 170 L208 238 L228 240" fill="none" stroke={INK} strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
      <path d={p.back} fill="none" stroke={INK} strokeWidth="24" strokeLinecap="round" />
      <line x1={p.S[0]} y1={p.S[1]} x2={p.E[0]} y2={p.E[1]} stroke={INK} strokeWidth="11" strokeLinecap="round" />
      <circle cx={p.H[0]} cy={p.H[1]} r="17" fill={p.head || INK} />
      <path d={`M${p.S[0]} ${p.S[1]} L${p.elbow[0]} ${p.elbow[1]} L${p.hand[0]} ${p.hand[1]}`} fill="none" stroke={ARM}
        strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
      <polyline points={`${ear[0]},${ear[1]} ${p.S[0]},${p.S[1]} 140,172`} fill="none" stroke={p.tone} strokeWidth="2.5" strokeLinejoin="round" />
      {[ear, p.S, [140, 172]].map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r="4.5" fill={p.tone} stroke={BG} strokeWidth="1.5" />
      ))}
    </svg>
  );
}

function Poses({ light }) {
  return (
    <>
      <div className="pzi-pose down"><DeskScene pose="down" light={light} /></div>
      <div className="pzi-pose up"><DeskScene pose="up" light={light} /></div>
    </>
  );
}

export function shouldPlayIntro() {
  try {
    if (/[?&]intro=1\b/.test(window.location.search)) return true; // force, for checking it
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
    if (/[?&](nointro|oobCode)=/.test(window.location.search)) return false;
    if (navigator.webdriver) return false; // keeps automated tests on the page itself
    // Once per page load: the landing page and the sign-in page share it.
    if (window.__pzIntroShown) return false;
    // A refresh or a fresh visit plays it. Moving between our own pages by a
    // link (landing to sign in, sign in back to home) does not, so nobody sees
    // the same three seconds twice in a row.
    const nav = performance.getEntriesByType?.("navigation")?.[0];
    if (nav && nav.type !== "reload" && document.referrer &&
        new URL(document.referrer).origin === window.location.origin) return false;
  } catch { return false; }
  return true;
}

export default function IntroSplash({ lang = "en", onDone }) {
  const isAr = lang === "ar";
  const [out, setOut] = useState(false);
  const doneRef = useRef(false);
  const timers = useRef([]);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    setOut(true);
    document.documentElement.style.overflow = "";
    timers.current.push(setTimeout(() => onDone?.(), 560));
  };

  useEffect(() => {
    const list = timers.current;
    window.__pzIntroShown = true;
    document.documentElement.style.overflow = "hidden";
    timers.current.push(setTimeout(finish, 2900));
    const onKey = () => finish();
    window.addEventListener("keydown", onKey);
    return () => {
      list.forEach(clearTimeout);
      window.removeEventListener("keydown", onKey);
      document.documentElement.style.overflow = "";
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`pzi${out ? " out" : ""}`} role="presentation" aria-hidden="true" onClick={finish}>
      <div className="pzi-beams"><i /><i /><i /></div>
      <div className="pzi-mark"><BrandMark size={26} /><span>POSMOZ</span></div>
      <div className="pzi-stage"><div className="pzi-scene"><div className="pzi-fly"><Poses /></div></div></div>
      <div className="pzi-words" dir={isAr ? "rtl" : "ltr"}>
        <p className="pzi-w1">{isAr ? <>ظهرك <em>منحنٍ؟</em></> : <>Slouching <em>again?</em></>}</p>
        <p className="pzi-w2">{isAr ? <>كل درجة، <em>مُقاسة.</em></> : <>Every degree, <em>measured.</em></>}</p>
      </div>
      <div className="pzi-flash" />
      <button type="button" className="pzi-skip" onClick={e => { e.stopPropagation(); finish(); }}>
        {isAr ? "تخطي" : "Skip"}
      </button>
    </div>
  );
}

/** The app's loading screen picture: the same person sitting up, on a loop. */
export function BootScene({ light = false }) {
  return <div className="pzb-scene" aria-hidden="true"><Poses light={light} /></div>;
}
