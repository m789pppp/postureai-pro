/**
 * ExerciseFigure — original animated pictograms for the break exercises and the setup.
 *
 * Drawn here, not licensed images: one simple figure, two poses (A → B → A), so the
 * movement itself is what is shown. Same line style everywhere, brand colours, and a
 * static pose A when the person prefers reduced motion.
 *
 * Pose keys (viewBox 200 × 200): h head centre, n neck, hp hip,
 * eL/eR elbows, wL/wR hands, kL/kR knees, fL/fR feet; optional sL/sR shoulders
 * (front view; side view hangs the arms from the neck).
 */
import { useEffect, useRef, useState } from "react";

const DUR = 2.6;   // seconds per A → B → A cycle; slow, like the movement should be

// seated side view, used by several poses
const SEAT = { hp: [96, 128], kL: [134, 128], kR: [134, 128], fL: [136, 172], fR: [136, 172] };
const chair = [["M", 74, 128, "L", 74, 72], ["M", 70, 132, "L", 118, 132], ["M", 76, 132, "L", 76, 182], ["M", 114, 132, "L", 114, 182]];

const P = {
  // chin tuck / turtle: head slides back, chin level
  chin: { props: chair,
    a: { ...SEAT, n: [100, 74], h: [114, 52], eL: [112, 104], eR: [112, 104], wL: [132, 112], wR: [132, 112] },
    b: { ...SEAT, n: [98, 74], h: [100, 50], eL: [112, 104], eR: [112, 104], wL: [132, 112], wR: [132, 112] } },
  // thoracic extension over the chair back, hands behind the head
  thoracic: { props: chair,
    a: { ...SEAT, n: [104, 74], h: [112, 52], eL: [124, 58], eR: [124, 58], wL: [112, 44], wR: [112, 44] },
    b: { ...SEAT, n: [88, 76], h: [88, 52], eL: [104, 50], eR: [104, 50], wL: [90, 40], wR: [90, 40] } },
  // standing back extension, hands on the low back
  backext: {
    a: { hp: [100, 118], kL: [100, 150], kR: [104, 150], fL: [100, 184], fR: [106, 184], n: [100, 60], h: [102, 38], eL: [84, 96], eR: [84, 96], wL: [94, 116], wR: [94, 116] },
    b: { hp: [104, 118], kL: [102, 150], kR: [106, 150], fL: [100, 184], fR: [106, 184], n: [90, 62], h: [84, 42], eL: [76, 98], eR: [76, 98], wL: [92, 118], wR: [92, 118] } },
  // doorway pec stretch: forearm on the frame, body steps through
  pec: { props: [["M", 64, 20, "L", 64, 186]],
    a: { hp: [100, 118], kL: [100, 150], kR: [106, 150], fL: [98, 184], fR: [108, 184], n: [98, 62], h: [100, 40], eL: [70, 64], eR: [70, 64], wL: [68, 38], wR: [68, 38] },
    b: { hp: [110, 118], kL: [118, 150], kR: [108, 150], fL: [122, 184], fR: [104, 184], n: [112, 62], h: [116, 40], eL: [70, 64], eR: [70, 64], wL: [68, 38], wR: [68, 38] } },
  // shoulder blades squeeze / butterfly wings, side view: hands on the shoulders, the
  // elbow travels from in front of the body to behind it and the chest opens
  wings: { props: chair,
    a: { ...SEAT, n: [100, 74], h: [104, 50], sL: [100, 78], sR: [100, 78], eL: [124, 86], eR: [124, 86], wL: [106, 76], wR: [106, 76] },
    b: { ...SEAT, n: [98, 72], h: [102, 48], sL: [96, 78], sR: [96, 78], eL: [76, 86], eR: [76, 86], wL: [94, 74], wR: [94, 74] } },
  // front view: shoulders up and back down (rolls, shrugs)
  shrug: {
    a: { sL: [76, 76], sR: [124, 76], n: [100, 70], h: [100, 46], hp: [100, 128], eL: [72, 104], eR: [128, 104], wL: [72, 128], wR: [128, 128], kL: [90, 156], kR: [110, 156], fL: [88, 186], fR: [112, 186] },
    b: { sL: [76, 66], sR: [124, 66], n: [100, 68], h: [100, 46], hp: [100, 128], eL: [72, 94], eR: [128, 94], wL: [72, 118], wR: [128, 118], kL: [90, 156], kR: [110, 156], fL: [88, 186], fR: [112, 186] } },
  // scapular squeeze, seated side view: arms relaxed, the shoulder goes back and down,
  // the chest lifts a little, the low back does not move
  squeeze: { props: chair,
    a: { ...SEAT, n: [101, 74], h: [105, 50], sL: [101, 79], sR: [101, 79], eL: [106, 104], eR: [106, 104], wL: [118, 124], wR: [118, 124] },
    b: { ...SEAT, n: [99, 72], h: [103, 48], sL: [95, 82], sR: [95, 82], eL: [96, 107], eR: [96, 107], wL: [110, 125], wR: [110, 125] } },
  // shoulder circles, side view: the shoulder goes up, back, down, forward (see poseAt)
  rolls: {
    a: { hp: [100, 120], kL: [100, 152], kR: [104, 152], fL: [100, 186], fR: [106, 186], n: [100, 62], h: [102, 40], sL: [100, 68], sR: [100, 68], eL: [102, 98], eR: [102, 98], wL: [106, 124], wR: [106, 124] },
    b: null },
  // tall tree: arms up, up on the toes
  tree: {
    a: { sL: [78, 76], sR: [122, 76], n: [100, 70], h: [100, 46], hp: [100, 128], eL: [72, 104], eR: [128, 104], wL: [72, 128], wR: [128, 128], kL: [92, 156], kR: [108, 156], fL: [90, 186], fR: [110, 186] },
    b: { sL: [78, 68], sR: [122, 68], n: [100, 62], h: [100, 38], hp: [100, 120], eL: [76, 40], eR: [124, 40], wL: [84, 14], wR: [116, 14], kL: [92, 150], kR: [108, 150], fL: [90, 182], fR: [110, 182] } },
  // marching on the spot
  march: {
    a: { sL: [78, 74], sR: [122, 74], n: [100, 68], h: [100, 44], hp: [100, 124], eL: [68, 98], eR: [134, 92], wL: [74, 118], wR: [128, 74], kL: [84, 128], kR: [108, 154], fL: [88, 158], fR: [110, 186] },
    b: { sL: [78, 74], sR: [122, 74], n: [100, 68], h: [100, 44], hp: [100, 124], eL: [66, 92], eR: [132, 98], wL: [72, 74], wR: [126, 118], kL: [92, 154], kR: [116, 128], fL: [90, 186], fR: [112, 158] } },
  // from slumped to sitting tall (setup: the neutral posture)
  tall: { props: chair,
    a: { ...SEAT, n: [110, 80], h: [124, 62], eL: [118, 108], eR: [118, 108], wL: [136, 116], wR: [136, 116] },
    b: { ...SEAT, n: [98, 72], h: [102, 48], eL: [112, 104], eR: [112, 104], wL: [132, 112], wR: [132, 112] } },
  // sitting tall at the laptop (setup)
  sit: { props: [...chair, ["M", 132, 104, "L", 176, 104], ["M", 150, 104, "L", 166, 76]],
    a: { ...SEAT, n: [100, 74], h: [106, 52], eL: [112, 104], eR: [112, 104], wL: [138, 102], wR: [138, 102] },
    b: { ...SEAT, n: [100, 72], h: [104, 50], eL: [112, 104], eR: [112, 104], wL: [138, 102], wR: [138, 102] } },
};

const MAP = {
  neck_glide: "chin", kid_turtle: "chin", thoracic_ext: "thoracic", back_extension: "backext", pec_stretch: "pec",
  scap_squeeze: "squeeze", kid_butterfly: "wings", shoulder_shrugs: "shrug", kid_rolls: "rolls",
  kid_tree: "tree", kid_march: "march", setup_sit: "sit", setup_tall: "tall",
};
const SPECIAL = new Set(["kid_hands", "finger_extensions", "eyes_202020", "kid_eyes", "setup_card"]);
export const hasFigure = id => !!MAP[id] || SPECIAL.has(id);

function usePrefersReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    try {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      setR(m.matches);
      const on = e => setR(e.matches);
      m.addEventListener?.("change", on);
      return () => m.removeEventListener?.("change", on);
    } catch { return undefined; }
  }, []);
  return r;
}

const segs = q => {
  const out = [["n", "h"], ["n", "hp"], ["hp", "kL"], ["kL", "fL"], ["hp", "kR"], ["kR", "fR"]];
  if (q.sL) out.push(["n", "sL"], ["n", "sR"], ["sL", "eL"], ["eL", "wL"], ["sR", "eR"], ["eR", "wR"]);
  else out.push(["n", "eL"], ["eL", "wL"], ["n", "eR"], ["eR", "wR"]);
  return out;
};

// One rAF loop moves the figure by setting SVG attributes directly: no React re-render
// per frame, works the same in every browser (SMIL is patchy), and stops when unmounted.
const ease = x => 0.5 - 0.5 * Math.cos(Math.PI * x);     // 0 → 1 → smooth
function useCycle(rootRef, still, apply) {
  useEffect(() => {
    if (still) { apply(rootRef.current, 0, 0); return undefined; }
    let raf = 0; const t0 = performance.now();
    const tick = now => {
      const ph = ((now - t0) / 1000 / DUR) % 1;            // 0..1 over one A → B → A cycle
      apply(rootRef.current, ease(ph < 0.5 ? ph * 2 : 2 - ph * 2), ph);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [still, apply, rootRef]);
}
const lerp = (A, B, k, u) => [A[k][0] + (B[k][0] - A[k][0]) * u, A[k][1] + (B[k][1] - A[k][1]) * u];
/** The pose at this moment: A↔B for most, a circle for shoulder rolls. */
function poseAt(key, u, ph) {
  const { a: A, b: B } = P[key];
  if (key === "rolls") {
    const th = ph * Math.PI * 2, dx = -6 * Math.sin(th), dy = -6 * Math.cos(th) + 6;   // up → back → down → forward
    const q = { ...A };
    for (const k of ["sL", "sR", "eL", "eR", "wL", "wR"]) q[k] = [A[k][0] + dx, A[k][1] + dy];
    return q;
  }
  const q = {};
  for (const k of Object.keys(A)) q[k] = lerp(A, B, k, u);
  return q;
}

export default function ExerciseFigure({ id, size = 180, color = "#3b82f6", accent = "#10b981", bg = "rgba(59,130,246,.08)", label }) {
  const still = usePrefersReducedMotion();
  const key = MAP[id];
  const root = useRef(null);
  const applyRef = useRef(null);
  applyRef.current = (svg, u, ph) => {
    if (!svg) return;
    if (key) {
      const Q = poseAt(key, u, ph);
      svg.querySelectorAll("[data-seg]").forEach(el => {
        const [p, q] = el.dataset.seg.split("-");
        const pa = Q[p], pb = Q[q];
        el.setAttribute("x1", pa[0]); el.setAttribute("y1", pa[1]); el.setAttribute("x2", pb[0]); el.setAttribute("y2", pb[1]);
      });
      const h = Q.h, head = svg.querySelector("[data-head]");
      if (head) { head.setAttribute("cx", h[0]); head.setAttribute("cy", h[1]); }
    } else {
      svg.querySelectorAll("[data-from]").forEach(el => {
        const [x0, y0] = el.dataset.from.split(",").map(Number), [x1, y1] = el.dataset.to.split(",").map(Number);
        el.setAttribute(el.dataset.ax || "x2", x0 + (x1 - x0) * u); el.setAttribute(el.dataset.ay || "y2", y0 + (y1 - y0) * u);
      });
      // card on the face: nod (features up/down) then turn (features left/right), never a
      // sideways tilt — that is not what the calibration asks for
      const g = svg.querySelector("[data-feat]");
      if (g) {
        const th = ph * Math.PI * 2;
        const nod = ph < 0.5 ? 10 * Math.sin(th * 2) : 0, turn = ph >= 0.5 ? 12 * Math.sin(th * 2) : 0;
        g.setAttribute("transform", `translate(${turn} ${nod})`);
      }
    }
  };
  const apply = useRef((svg, u, ph) => applyRef.current(svg, u, ph)).current;
  useCycle(root, still, apply);
  const frame = children => (
    <svg ref={root} viewBox="0 0 200 200" width={size} height={size} role="img" aria-label={label || id} style={{ display: "block", background: bg, borderRadius: 18 }}>
      {children}
    </svg>
  );

  if (key) {
    const { a: A, b: B, props = [] } = P[key];
    return frame(<>
      <line x1="10" y1="188" x2="190" y2="188" stroke="rgba(148,163,184,.35)" strokeWidth="2" />
      {props.map((d, i) => <path key={i} d={d.join(" ")} fill="none" stroke="rgba(148,163,184,.55)" strokeWidth="4" strokeLinecap="round" />)}
      {segs(A).map(([a, b]) => <line key={a + b} data-seg={`${a}-${b}`} x1={A[a][0]} y1={A[a][1]} x2={A[b][0]} y2={A[b][1]} stroke={color} strokeWidth={9} strokeLinecap="round" />)}
      <circle data-head="" cx={A.h[0]} cy={A.h[1]} r="15" fill={color} />
    </>);
  }
  if (id === "kid_hands" || id === "finger_extensions") {
    // a hand closing to a fist and opening wide
    const fingers = [[-42, 56], [-18, 64], [0, 66], [18, 62], [40, 44]];
    return frame(<>
      <circle cx="100" cy="116" r="30" fill={color} />
      <rect x="84" y="140" width="32" height="34" rx="10" fill={color} />
      {fingers.map(([ang, len], i) => {
        const r = (ang - 90) * Math.PI / 180, x0 = 100 + Math.cos(r) * 22, y0 = 116 + Math.sin(r) * 22;
        const xa = 100 + Math.cos(r) * 30, ya = 116 + Math.sin(r) * 30, xb = 100 + Math.cos(r) * len, yb = 116 + Math.sin(r) * len;
        return (
          <line key={i} x1={x0} y1={y0} x2={xa} y2={ya} data-from={`${xa},${ya}`} data-to={`${xb},${yb}`} stroke={color} strokeWidth="12" strokeLinecap="round" />
        );
      })}
    </>);
  }
  if (id === "eyes_202020" || id === "kid_eyes") {
    // the eye looks from the screen near by to a tree far away
    return frame(<>
      <rect x="14" y="120" width="44" height="30" rx="4" fill="none" stroke="rgba(148,163,184,.7)" strokeWidth="4" />
      <path d="M150 150 L166 108 L182 150 Z" fill={accent} opacity=".85" /><rect x="163" y="150" width="6" height="14" fill={accent} opacity=".85" />
      <path d="M62 78 Q100 46 138 78 Q100 110 62 78 Z" fill="none" stroke={color} strokeWidth="6" />
      <circle cx="88" cy="84" r="12" fill={color} data-from="88,84" data-to="112,74" data-ax="cx" data-ay="cy" />
      <path d="M112 92 Q140 110 158 116" fill="none" stroke={accent} strokeWidth="3" strokeDasharray="5 6" opacity=".8" />
    </>);
  }
  if (id === "setup_card") {
    // a face with the card on the forehead, nodding and turning
    return frame(<>
      <ellipse cx="100" cy="112" rx="46" ry="58" fill={color} />
      <g data-feat="">
        <rect x="74" y="62" width="52" height="34" rx="5" fill="white" />
        <rect x="88" y="68" width="22" height="22" fill="#0f172a" /><rect x="93" y="73" width="12" height="12" fill="white" /><rect x="96" y="76" width="6" height="6" fill="#0f172a" />
        <circle cx="84" cy="116" r="5" fill="white" /><circle cx="116" cy="116" r="5" fill="white" />
        <path d="M92 138 Q100 143 108 138" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" />
      </g>
      {/* arrows: up-down and left-right */}
      <path d="M100 30 L100 44 M94 36 L100 30 L106 36" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M100 194 L100 180 M94 188 L100 194 L106 188" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M30 112 L44 112 M36 106 L30 112 L36 118" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M170 112 L156 112 M164 106 L170 112 L164 118" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </>);
  }
  return null;
}
