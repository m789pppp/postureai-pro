/**
 * The "what is this, why, and how" card at the top of Side check.
 *
 * Three drawings, made here in SVG so they follow the page's light or dark theme
 * and carry no licence question: the angle itself (upright head vs head forward),
 * how to set up the photo, and the four steps. The claims are sourced:
 * - adults with neck pain show more forward head posture, and it correlates with pain
 *   (Mahmoud et al. 2019, 15 studies, doi 10.1007/s12178-019-09594-y);
 * - exercise changes the CVA (Sheikhhoseini et al. 2018, 7 RCTs, 627 people,
 *   doi 10.1016/j.jmpt.2018.02.002).
 */
import { useState } from "react";

const TXT = {
  en: {
    title: "What Side check does",
    what: "It measures your neck angle (CVA) from one side photo: the angle between a line from the C7 vertebra to the ear opening (tragus) and the horizontal. The smaller the angle, the further forward the head sits.",
    upright: "Head over the shoulders", forward: "Head forward",
    whyTitle: "Why measure it",
    why: [
      "It is how forward head posture is measured in research, and exercise changes it (7 trials, 627 people).",
      "Adults with neck pain have their head further forward on average, and the angle falls as pain rises (15 studies).",
      "The laptop camera sees you from the front, so it cannot measure this angle closely. A side photo can.",
      "Measure in the same place with the same setup each time, so two results can be compared.",
    ],
    howTitle: "Setting up the photo",
    dist: "2 to 3 m", shoulder: "At shoulder height", desk: "Desk", phone: "Phone", topView: "Seen from above",
    stepsTitle: "The steps",
    steps: ["Take a photo or choose one", "The model places two points", "Check both points and drag them if needed", "Save. The angle is kept on this device"],
    sources: "Sources: Mahmoud et al. 2019 (doi 10.1007/s12178-019-09594-y); Sheikhhoseini et al. 2018 (doi 10.1016/j.jmpt.2018.02.002).",
    show: "What is Side check?", hide: "Hide",
    quickTitle: "In short",
    quick: [
      ["Someone takes a photo of you from the side", "Not a selfie and not from behind. If nobody is around, put the phone on a stand at shoulder height and use its timer."],
      ["Posmoz puts two dots", "One on the ear opening, one on the bony bump at the bottom of the back of the neck (C7). Check them and drag them if they are off."],
      ["You get your neck angle", "A bigger angle means the head sits more over the shoulders. Measure again later in the same place and compare the two numbers."],
    ],
    c7Title: "What is C7? Do I have to find it?",
    c7: [
      ["No, Posmoz puts the dot for you", "You only look at it and move it if it is clearly in the wrong place."],
      ["C7 is the bony bump at the bottom of the back of the neck", "Bend your head forward and feel where the neck meets the back: the bump that sticks out most is usually C7."],
      ["The other dot is the tragus", "The small flap of the ear just in front of the ear opening."],
    ],
    bendLabel: "Head bent forward", bump: "C7, the bump that sticks out",
  },
  ar: {
    title: "Side check بيعمل إيه؟",
    what: "بيقيس زاوية الرقبة CVA من صورة جانبية واحدة: الزاوية بين خط من فقرة C7 لفتحة الودن (tragus) والخط الأفقي. كل ما الزاوية تصغر، كل ما الراس تكون لقدام أكتر.",
    upright: "الراس فوق الكتف", forward: "الراس لقدام",
    whyTitle: "ليه تقيسها؟",
    why: [
      "دي الطريقة اللي بيتقاس بيها ميل الراس لقدام في الأبحاث، والتمارين بتحسّنها (7 تجارب، 627 شخص).",
      "الكبار اللي عندهم ألم رقبة راسهم لقدام أكتر في المتوسط، والزاوية بتقل كل ما الألم يزيد (15 دراسة).",
      "كاميرا اللابتوب بتشوفك من قدام، فمتقدرش تقيس الزاوية دي بدقة. الصورة الجانبية هي اللي بتقيسها.",
      "قيس في نفس المكان وبنفس الإعداد كل مرة، عشان تقدر تقارن الأرقام ببعض.",
    ],
    howTitle: "إزاي تجهّز الصورة",
    dist: "2 لـ 3 متر", shoulder: "في مستوى الكتف", desk: "المكتب", phone: "الموبايل", topView: "منظر من فوق",
    stepsTitle: "الخطوات",
    steps: ["صوّر أو اختار صورة", "الموديل بيحط نقطتين", "راجع النقطتين واسحبهم لو محتاج", "احفظ، والزاوية بتتسجل على جهازك"],
    sources: "المصادر: Mahmoud et al. 2019 (doi 10.1007/s12178-019-09594-y)، Sheikhhoseini et al. 2018 (doi 10.1016/j.jmpt.2018.02.002).",
    show: "يعني إيه Side check؟", hide: "اخفي",
    quickTitle: "باختصار",
    quick: [
      ["حد تاني يصوّرك من الجنب", "مش سيلفي ومش من ورا. لو مفيش حد، حط الموبايل على حامل في مستوى كتفك واستخدم المؤقت بتاعه."],
      ["Posmoz بيحط نقطتين", "واحدة على فتحة الودن، وواحدة على العضمة البارزة في آخر الرقبة من ورا (C7). راجعهم واسحبهم لو مش في مكانهم."],
      ["بتاخد زاوية رقبتك", "كل ما الزاوية تكبر كل ما راسك تكون فوق كتفك أكتر. قيس تاني بعدين في نفس المكان وقارن الرقمين."],
    ],
    c7Title: "يعني إيه C7؟ وهل لازم أدوّر عليها؟",
    c7: [
      ["لأ، Posmoz بيحط النقطة لوحده", "إنت بس بتبص عليها، ولو في مكان غلط واضح بتحرّكها."],
      ["C7 هي العضمة البارزة في آخر الرقبة من ورا", "وطّي راسك لقدام وحسّس على المكان اللي الرقبة بتقابل فيه الضهر: أكتر عضمة طالعة هناك غالبًا هي C7."],
      ["النقطة التانية هي الـ tragus", "الحتة الصغيرة اللي في الودن قدام فتحتها على طول."],
    ],
    bendLabel: "الراس واطية لقدام", bump: "C7، العضمة البارزة",
  },
};

/** One person in profile, facing right, with C7, tragus and the angle between them. */
function AngleFigure({ deg, label, th }) {
  const c7 = [62, 124], len = 62, a = (deg * Math.PI) / 180;
  const tr = [c7[0] + len * Math.cos(a), c7[1] - len * Math.sin(a)];
  const head = [tr[0] + 9, tr[1] - 9];
  const r = 24, arcEnd = [c7[0] + r * Math.cos(a), c7[1] - r * Math.sin(a)];
  return (
    <figure style={{ margin: 0, textAlign: "center" }}>
      <svg viewBox="0 0 170 190" width="100%" style={{ maxWidth: 190, display: "block", marginInline: "auto" }} role="img" aria-label={`${label}, CVA ${deg}°`}>
        <path d={`M40 186 C38 160 40 138 ${c7[0] - 4} ${c7[1] - 2} L${c7[0] + 40} ${c7[1] + 6} C122 138 126 160 126 186 Z`} fill={th.soft} stroke={th.line} strokeWidth="1.5" />
        <line x1={c7[0] + 8} y1={c7[1] + 2} x2={head[0] - 4} y2={head[1] + 12} stroke={th.line} strokeWidth="23" strokeLinecap="round" />
        <line x1={c7[0] + 8} y1={c7[1] + 2} x2={head[0] - 4} y2={head[1] + 12} stroke={th.card} strokeWidth="20" strokeLinecap="round" />
        <line x1={c7[0] + 8} y1={c7[1] + 2} x2={head[0] - 4} y2={head[1] + 12} stroke={th.soft} strokeWidth="20" strokeLinecap="round" />
        <circle cx={head[0]} cy={head[1]} r="27" fill={th.soft} stroke={th.line} strokeWidth="1.5" />
        <path d={`M${head[0] + 25} ${head[1] - 4} l7 6 l-6 3`} fill="none" stroke={th.line} strokeWidth="1.5" strokeLinejoin="round" />
        <line x1={c7[0]} y1={c7[1]} x2={c7[0] + 92} y2={c7[1]} stroke={th.muted} strokeWidth="1.5" strokeDasharray="4 4" />
        <line x1={c7[0]} y1={c7[1]} x2={tr[0]} y2={tr[1]} stroke={th.acc} strokeWidth="2.5" />
        <path d={`M${c7[0] + r} ${c7[1]} A${r} ${r} 0 0 0 ${arcEnd[0].toFixed(1)} ${arcEnd[1].toFixed(1)}`} fill="none" stroke={th.acc} strokeWidth="2" />
        <circle cx={c7[0]} cy={c7[1]} r="5" fill={th.acc} stroke={th.card} strokeWidth="2" />
        <circle cx={tr[0]} cy={tr[1]} r="5" fill={th.acc} stroke={th.card} strokeWidth="2" />
        <text x={c7[0] - 8} y={c7[1] + 18} fontSize="11" fill={th.muted} fontFamily="inherit" textAnchor="middle">C7</text>
        <text x={tr[0] - 12} y={tr[1] - 8} fontSize="11" fill={th.muted} fontFamily="inherit" textAnchor="end">tragus</text>
        <text x={c7[0] + r + 22} y={c7[1] + 17} fontSize="13" fontWeight="700" fill={th.acc} fontFamily="inherit" textAnchor="middle">{deg}°</text>
      </svg>
      <figcaption style={{ fontSize: 13, color: th.muted, marginBlockStart: 4 }}>{label}</figcaption>
    </figure>
  );
}

/**
 * Seen from above: the person faces their desk, the phone stands at their side, 2 to 3 m
 * away, so the photo shows the ear and the neck in profile. A view from the side cannot
 * show "side-on" (the camera would sit where the viewer is), so this is a plan view.
 */
function SetupFigure({ t, th }) {
  const head = [96, 112];
  return (
    <svg viewBox="0 0 320 200" width="100%" style={{ maxWidth: 420, display: "block", marginInline: "auto" }} role="img" aria-label={t.howTitle}>
      <rect x="36" y="22" width="120" height="30" rx="6" fill={th.soft} stroke={th.line} strokeWidth="1.5" />
      <rect x="72" y="30" width="48" height="6" rx="2" fill={th.muted} opacity=".5" />
      <text x="96" y="16" fontSize="11" fill={th.muted} fontFamily="inherit" textAnchor="middle">{t.desk}</text>
      <ellipse cx={head[0]} cy={head[1] + 22} rx="46" ry="17" fill={th.soft} stroke={th.line} strokeWidth="1.5" />
      <circle cx={head[0]} cy={head[1]} r="20" fill={th.card} stroke={th.line} strokeWidth="1.5" />
      <path d={`M${head[0] - 6} ${head[1] - 19} L${head[0]} ${head[1] - 28} L${head[0] + 6} ${head[1] - 19}`} fill={th.card} stroke={th.line} strokeWidth="1.5" strokeLinejoin="round" />
      <ellipse cx={head[0] + 20} cy={head[1]} rx="3.5" ry="6" fill={th.acc} />
      <line x1={head[0] + 26} y1={head[1]} x2="262" y2={head[1]} stroke={th.acc} strokeWidth="1.5" strokeDasharray="5 5" />
      <rect x="262" y={head[1] - 16} width="16" height="32" rx="3" fill={th.card} stroke={th.acc} strokeWidth="2" />
      <circle cx="265" cy={head[1]} r="2.2" fill={th.acc} />
      <text x="270" y={head[1] + 32} fontSize="11" fill={th.acc} fontFamily="inherit" textAnchor="middle">{t.phone}</text>
      <line x1={head[0] + 26} y1="172" x2="262" y2="172" stroke={th.text} strokeWidth="1.5" />
      <path d={`M${head[0] + 26} 172 l7 -4 v8 z M262 172 l-7 -4 v8 z`} fill={th.text} />
      <text x={(head[0] + 288) / 2} y="190" fontSize="12" fill={th.text} fontFamily="inherit" textAnchor="middle" fontWeight="700">{t.dist}</text>
      <text x="200" y={head[1] - 8} fontSize="11" fill={th.muted} fontFamily="inherit" textAnchor="middle">{t.shoulder}</text>
      <text x="262" y="20" fontSize="10.5" fill={th.muted} fontFamily="inherit" textAnchor="middle">{t.topView}</text>
    </svg>
  );
}

/**
 * Where C7 is: a profile with the head bent forward, the neck's back line, and the
 * bump that stands out where the neck meets the back. C7 is called the vertebra
 * prominens because its spinous process is usually the most prominent one there.
 */
function C7Figure({ t, th }) {
  // Same figure as AngleFigure (shoulders, neck, head facing right), with the head
  // bowed forward and the bumps down the back of the neck; C7 is the big one at its base.
  const c7 = [62, 124], deg = 32, len = 62, a = (deg * Math.PI) / 180;
  const end = [c7[0] + len * Math.cos(a), c7[1] - len * Math.sin(a)];
  const head = [end[0] + 12, end[1] - 4];
  const u = [Math.cos(a), -Math.sin(a)], n = [-Math.sin(a), -Math.cos(a)];
  const back = f => [c7[0] + 8 + u[0] * len * f + n[0] * 9, c7[1] + 2 + u[1] * len * f + n[1] * 9];
  return (
    <figure style={{ margin: 0, textAlign: "center" }}>
      <svg viewBox="0 0 190 190" width="100%" style={{ maxWidth: 230, display: "block", marginInline: "auto" }} role="img" aria-label={t.bump}>
        <path d={`M40 186 C38 160 40 138 ${c7[0] - 4} ${c7[1] - 2} L${c7[0] + 40} ${c7[1] + 6} C122 138 126 160 126 186 Z`} fill={th.soft} stroke={th.line} strokeWidth="1.5" />
        <line x1={c7[0] + 8} y1={c7[1] + 2} x2={end[0]} y2={end[1]} stroke={th.line} strokeWidth="23" strokeLinecap="round" />
        <line x1={c7[0] + 8} y1={c7[1] + 2} x2={end[0]} y2={end[1]} stroke={th.card} strokeWidth="20" strokeLinecap="round" />
        <line x1={c7[0] + 8} y1={c7[1] + 2} x2={end[0]} y2={end[1]} stroke={th.soft} strokeWidth="20" strokeLinecap="round" />
        <circle cx={head[0]} cy={head[1]} r="27" fill={th.soft} stroke={th.line} strokeWidth="1.5" />
        <path d={`M${head[0] + 22} ${head[1] + 12} l8 5 l-7 3`} fill="none" stroke={th.line} strokeWidth="1.5" strokeLinejoin="round" />
        {[0.35, 0.55, 0.75].map(f => { const [x, y] = back(f); return <circle key={f} cx={x} cy={y} r="2.6" fill={th.muted} opacity=".7" />; })}
        <circle cx={c7[0] + 2} cy={c7[1] - 6} r="6.5" fill={th.acc} stroke={th.card} strokeWidth="2" />
        <circle cx={head[0] - 4} cy={head[1] + 2} r="4" fill={th.acc} stroke={th.card} strokeWidth="1.5" />
        <text x={head[0] - 4} y={head[1] - 12} fontSize="11" fill={th.muted} fontFamily="inherit" textAnchor="middle">tragus</text>
        <defs><marker id="c7arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill={th.acc} /></marker></defs>
        <path d={`M${c7[0] - 34} ${c7[1] - 40} L${c7[0] - 6} ${c7[1] - 12}`} stroke={th.acc} strokeWidth="1.8" markerEnd="url(#c7arrow)" />
        <text x={c7[0] - 38} y={c7[1] - 46} fontSize="12" fontWeight="700" fill={th.acc} fontFamily="inherit" textAnchor="middle">C7</text>
      </svg>
      <figcaption style={{ fontSize: 13, color: th.muted, marginBlockStart: 2 }}>{t.bendLabel}</figcaption>
    </figure>
  );
}

/** Three steps in plain words, shown above everything else (his ask, 23 Dec:
 *  "as someone who doesn't understand anything, there has to be a summary"). */
export function SideCheckQuick({ isAr, th }) {
  const t = isAr ? TXT.ar : TXT.en;
  return (
    <section aria-label={t.quickTitle} style={{ background: th.card, border: `1px solid ${th.line}`, borderRadius: 14, padding: 16 }}>
      <h2 style={{ margin: "0 0 12px", fontSize: 17, fontWeight: 800, color: th.text }}>{t.quickTitle}</h2>
      <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12 }}>
        {t.quick.map(([head, body], i) => (
          <li key={head} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <span style={{ flexShrink: 0, width: 30, height: 30, borderRadius: 999, background: th.acc, color: "#fff", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 14 }}>{i + 1}</span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: th.text }}>{head}</div>
              <div style={{ fontSize: 13.5, color: th.sub, lineHeight: 1.6, marginTop: 2 }}>{body}</div>
            </div>
          </li>
        ))}
      </ol>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBlockStart: 12 }}>
        <AngleFigure deg={55} label={t.upright} th={th} />
        <AngleFigure deg={40} label={t.forward} th={th} />
      </div>
      <div style={{ borderTop: `1px solid ${th.line}`, marginBlockStart: 14, paddingBlockStart: 14 }}>
        <h3 style={{ margin: "0 0 10px", fontSize: 15.5, fontWeight: 800, color: th.text }}>{t.c7Title}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, alignItems: "center" }}>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 10 }}>
            {t.c7.map(([head, body]) => (
              <li key={head}>
                <div style={{ fontSize: 14, fontWeight: 700, color: th.text }}>{head}</div>
                <div style={{ fontSize: 13.5, color: th.sub, lineHeight: 1.6, marginTop: 2 }}>{body}</div>
              </li>
            ))}
          </ul>
          <C7Figure t={t} th={th} />
        </div>
      </div>
    </section>
  );
}

export default function SideCheckGuide({ isAr, th, howList }) {
  const t = isAr ? TXT.ar : TXT.en;
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem("posmoz_sidecheck_guide_seen") !== "1"; } catch { return true; }
  });
  const toggle = () => {
    setOpen(o => {
      if (o) { try { localStorage.setItem("posmoz_sidecheck_guide_seen", "1"); } catch { /* private mode */ } }
      return !o;
    });
  };
  const h = { fontSize: 15, fontWeight: 800, margin: "16px 0 8px", color: th.text };
  const p = { fontSize: 14, lineHeight: 1.7, color: th.sub, margin: 0 };
  if (!open) {
    return (
      <button type="button" onClick={toggle} className="pk-btn"
        style={{ justifySelf: "start", padding: "8px 14px", borderRadius: 999, border: `1px solid ${th.line}`, background: th.card, color: th.acc, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>
        {t.show}
      </button>
    );
  }
  return (
    <section style={{ background: th.card, border: `1px solid ${th.line}`, borderRadius: 14, padding: 16 }} aria-label={t.title}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: th.text }}>{t.title}</h2>
        <button type="button" onClick={toggle} className="pk-btn"
          style={{ padding: "6px 12px", borderRadius: 999, border: `1px solid ${th.line}`, background: "transparent", color: th.muted, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
          {t.hide}
        </button>
      </div>
      <p style={{ ...p, marginBlockStart: 8 }}>{t.what}</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBlockStart: 12 }}>
        <AngleFigure deg={55} label={t.upright} th={th} />
        <AngleFigure deg={40} label={t.forward} th={th} />
      </div>

      <h3 style={h}>{t.whyTitle}</h3>
      <ul style={{ ...p, paddingInlineStart: 20, display: "grid", gap: 4 }}>{t.why.map(w => <li key={w}>{w}</li>)}</ul>

      <h3 style={h}>{t.howTitle}</h3>
      <SetupFigure t={t} th={th} />
      <ol style={{ ...p, paddingInlineStart: 20, display: "grid", gap: 4, marginBlockStart: 8 }}>{howList.map(x => <li key={x}>{x}</li>)}</ol>

      <h3 style={h}>{t.stepsTitle}</h3>
      <ol style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {t.steps.map((s, i) => (
          <li key={s} style={{ display: "flex", gap: 10, alignItems: "center", background: th.soft, borderRadius: 12, padding: "10px 12px", fontSize: 13.5, color: th.text, lineHeight: 1.5 }}>
            <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 999, background: th.acc, color: "#fff", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 13 }}>{i + 1}</span>
            {s}
          </li>
        ))}
      </ol>
      <p style={{ fontSize: 12, color: th.muted, marginBlock: "12px 0 0", lineHeight: 1.6 }}>{t.sources}</p>
    </section>
  );
}
