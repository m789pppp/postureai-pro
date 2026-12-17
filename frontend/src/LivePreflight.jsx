/**
 * LivePreflight — the card shown before a front-camera session starts.
 *
 * Three parts, in the order a person needs them:
 *   1. What this session is: prevention, not a measurement (the side photo is).
 *   2. Your desk: which setup you are sitting at. Saved with the session, so a
 *      session is only compared with sessions from the same setup.
 *   3. The picture: live checks from framingCheck.js, ticked as they are met.
 * Start stays available when a check is not met; the checks guide, they do not lock.
 */
import { openSideCheck } from "./SideCheckHost.jsx";
import { framingChecks, allFramingOk, framingText, DIST_TARGET } from "./features/analysis/framingCheck.js";

export const SETUP_TYPE_KEY = "posmoz_setup_type";
export const SETUP_TYPES = [
  { id: "laptop_desk",  en: "Laptop on the desk",            ar: "لابتوب على المكتب" },
  { id: "laptop_stand", en: "Laptop raised + keyboard",       ar: "لابتوب مرفوع + كيبورد" },
  { id: "monitor",      en: "External screen",               ar: "شاشة خارجية" },
];
export function readSetupType() {
  try { const v = localStorage.getItem(SETUP_TYPE_KEY); return SETUP_TYPES.some(s => s.id === v) ? v : null; } catch { return null; }
}

const TIP = {
  laptop_desk: {
    en: "A laptop flat on the desk puts the screen below eye level, so the head tips down. If you can, raise it on books and use a separate keyboard.",
    ar: "اللابتوب على المكتب بيخلّي الشاشة تحت مستوى عينك فراسك بتنزل. لو تقدر، ارفعه على كتب واستخدم كيبورد لوحده.",
  },
  laptop_stand: {
    en: "Good setup. Keep the top of the screen at or a little below eye level and the keyboard close.",
    ar: "تجهيز كويس. خلّي أعلى الشاشة على مستوى عينك أو تحته شوية، والكيبورد قريب منك.",
  },
  monitor: {
    en: "Put the camera on top of the screen you look at, centred, so the picture matches where you face.",
    ar: "حط الكاميرا فوق الشاشة اللي بتبص فيها وفي نصها، عشان الصورة تبقى من نفس الاتجاه اللي بتبص له.",
  },
};

export default function LivePreflight({ analysis, lowLight, optDist = DIST_TARGET, isAr, cs, setupType, onSetupType, onGuide }) {
  const checks = framingChecks({ analysis, lowLight, optDist });
  const ready = allFramingOk(checks);
  const ok = "#4FAE8E", warn = "#D6A24C";
  return (
    <div dir={isAr ? "rtl" : "ltr"} style={{ margin: "10px 16px", background: cs.card, border: `1px solid ${cs.border}`,
      borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 14 }}>

      <div style={{ background: "rgba(96,165,250,.08)", border: "1px solid rgba(96,165,250,.25)", borderRadius: 10, padding: "10px 12px" }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: cs.text }}>
          {isAr ? "الجلسة دي من الكاميرا الأمامية: للوقاية" : "This is a front-camera session: prevention"}
        </div>
        <div style={{ fontSize: 13, color: cs.muted, lineHeight: 1.6, marginTop: 4 }}>
          {isAr
            ? "هتظبط قعدتك ومسافتك وتنبّهك لما تنزل في الكرسي أو تميل لقدام أو تقرّب. الأرقام هنا تقريبية وممكن يكون فيها أخطاء لأن الكاميرا مش من الجنب. لو عايز قياس دقيق للرقبة استخدم "
            : "It keeps your sitting and distance in check and nudges you when you sink, lean in or get too close. The numbers here are estimates and can be off because the camera is not side-on. For an accurate neck measurement use "}
          <button type="button" onClick={openSideCheck} style={{ background: "none", border: "none", padding: 0, color: "#60a5fa", fontWeight: 700, cursor: "pointer", font: "inherit", textDecoration: "underline" }}>Side check</button>
          .
        </div>
      </div>

      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: cs.text, marginBottom: 8 }}>
          {isAr ? "إنت قاعد على إيه؟" : "What are you sitting at?"}
        </div>
        <div role="radiogroup" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {SETUP_TYPES.map(s => {
            const on = setupType === s.id;
            return (
              <button key={s.id} type="button" role="radio" aria-checked={on} onClick={() => onSetupType(s.id)}
                style={{ minHeight: 36, padding: "7px 12px", borderRadius: 99, cursor: "pointer", fontFamily: "inherit",
                  fontSize: 13, fontWeight: on ? 700 : 500, color: on ? "#fff" : cs.text,
                  background: on ? "#1a56db" : cs.inp, border: `1px solid ${on ? "#1a56db" : cs.border}` }}>
                {isAr ? s.ar : s.en}
              </button>
            );
          })}
        </div>
        {setupType && (
          <div style={{ fontSize: 12.5, color: cs.muted, lineHeight: 1.6, marginTop: 8 }}>
            {isAr ? TIP[setupType].ar : TIP[setupType].en}{" "}
            {isAr ? "الجلسات بتتقارن ببعض بس لو على نفس التجهيز." : "Sessions are only compared with sessions on the same setup."}
          </div>
        )}
      </div>

      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: cs.text }}>
            {ready ? (isAr ? "الصورة جاهزة، ابدأ الجلسة" : "The picture is ready, start the session")
                   : (isAr ? "ظبط الصورة قبل ما تبدأ" : "Set up the picture before you start")}
          </div>
          <button type="button" onClick={onGuide}
            style={{ background: "transparent", border: "none", color: "#60a5fa", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
            {isAr ? "إزاي أقعد؟" : "How to set up"}
          </button>
        </div>
        <ul aria-live="polite" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {checks.map(c => (
            <li key={c.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: c.ok ? cs.text : cs.text }}>
              <span aria-hidden="true" style={{ width: 18, height: 18, borderRadius: "50%", flexShrink: 0,
                display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800,
                background: c.ok ? `${ok}22` : `${warn}22`, color: c.ok ? ok : warn }}>{c.ok ? "✓" : "!"}</span>
              <span>{framingText(c, isAr, optDist)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
