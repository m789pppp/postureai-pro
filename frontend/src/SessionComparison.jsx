/**
 * Posmoz — Compare sessions.
 *
 * The newest session beside the one or two before it, on the same desk setup
 * (front camera readings only compare within one setup). Only scored sessions
 * count (a minute or longer with a real score), a reading the camera could not
 * see (reliable === false) shows as a dash, and the change is judged on the
 * metric's own 0-100 score, so "better" always means the same thing whatever
 * the unit. Colours are the app's score bands, always with a word beside them.
 *
 * Built on ui/PanelKit.jsx like the other sidebar tools.
 */
import { useMemo } from "react";
import { tierAtLeast } from "./lib/tierQuality.js";
import { isScoredSession, scoreColor, scoreLabel } from "./lib/sessionStats.js";
import { sessionTimeMs } from "./lib/analyticsSummary.js";
import { setupLabel } from "./lib/postureText.js";
import { PanelShell, Card, Button, Note, themeOf, isLight } from "./ui/PanelKit.jsx";

export const COMPARE_METRICS = [
  { key: "neck_lean",       en: "Neck lean",       ar: "ميل الرقبة",       unit: "°" },
  { key: "head_tilt",       en: "Head tilt",       ar: "ميل الراس",        unit: "°" },
  { key: "head_yaw",        en: "Head turn",       ar: "لف الراس",         unit: "°" },
  { key: "shoulder_level",  en: "Shoulder level",  ar: "مستوى الكتفين",    unit: "°" },
  { key: "spine_lean",      en: "Spine lean",      ar: "ميل الضهر",        unit: "°" },
  { key: "screen_distance", en: "Screen distance", ar: "المسافة من الشاشة", unit: "cm" },
];

const reading = (s, key) => {
  const m = s?.metrics?.[key];
  if (!m || m.reliable === false) return null;
  const value = Number(m.value), score = Number(m.score);
  return { value: Number.isFinite(value) ? value : null, score: Number.isFinite(score) ? score : null };
};

/** Newest scored sessions on the newest one's setup, newest first (max 3). */
export function pickComparable(sessions = []) {
  const scored = sessions.filter(isScoredSession).slice().sort((a, b) => sessionTimeMs(b) - sessionTimeMs(a));
  const setup = scored[0]?.setup_type || null;
  return { setup, list: (setup ? scored.filter((s) => s.setup_type === setup) : scored).slice(0, 3) };
}

// Arabic counted noun for points: 1 and 2 have their own forms, 3-10 plural.
const arPts = (n) => (n === 1 ? "نقطة واحدة" : n === 2 ? "نقطتين" : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);

const fmtDur = (sec, isAr) => {
  const m = Math.round((Number(sec) || 0) / 60);
  return isAr ? `${m} د` : `${m} min`;
};

function Change({ cs, now, before, isAr }) {
  if (now == null || before == null) return null;
  const d = Math.round(now - before);
  if (Math.abs(d) < 2) return <span style={{ fontSize: 12, color: cs.muted }}>{isAr ? "زي ما هي" : "Same"}</span>;
  const up = d > 0;
  const c = up ? (isLight(cs) ? "#047857" : "#34d399") : (isLight(cs) ? "#b91c1c" : "#f87171");
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 700, color: c, whiteSpace: "nowrap" }}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: up ? "none" : "rotate(180deg)" }}><path d="M5 1l4 6H1z" fill="currentColor" /></svg>
      {up ? (isAr ? `أحسن ${Math.abs(d)}` : `${Math.abs(d)} better`) : (isAr ? `أوحش ${Math.abs(d)}` : `${Math.abs(d)} worse`)}
    </span>
  );
}

export default function SessionComparison({ sessions = [], cs: csIn, lang, onClose, effectiveTier, onUpgrade }) {
  const cs = themeOf(csIn);
  const isAr = lang === "ar";
  const { setup, list } = useMemo(() => pickComparable(sessions), [sessions]);
  const allowed = tierAtLeast(effectiveTier, "professional");

  const names = list.map((s, i) => ({
    tag: i === 0 ? (isAr ? "الأخيرة" : "Latest") : i === 1 ? (isAr ? "اللي قبلها" : "Before") : (isAr ? "الأقدم" : "Earlier"),
    date: new Date(sessionTimeMs(s)).toLocaleDateString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
  }));

  const rows = COMPARE_METRICS.map((m) => ({ m, vals: list.map((s) => reading(s, m.key)) }))
    .filter((r) => r.vals.some((v) => v && v.score != null));

  // Biggest move between the latest and the one before, by metric score.
  const moves = rows.map((r) => {
    const a = r.vals[0]?.score, b = r.vals[1]?.score;
    return a == null || b == null ? null : { m: r.m, d: Math.round(a - b) };
  }).filter((x) => x && Math.abs(x.d) >= 2);
  const best = moves.filter((x) => x.d > 0).sort((a, b) => b.d - a.d)[0];
  const worst = moves.filter((x) => x.d < 0).sort((a, b) => a.d - b.d)[0];

  const cols = `minmax(0,1fr) repeat(${Math.max(1, list.length)}, minmax(72px, 1fr))`;

  return (
    <PanelShell cs={cs} isAr={isAr} onBack={onClose} width={760}
      title={isAr ? "مقارنة الجلسات" : "Compare sessions"}
      subtitle={setup && setupLabel(setup, false) !== "Not recorded"
        ? (isAr ? `آخر جلساتك على نفس التجهيز: ${setupLabel(setup, true)}` : `Your latest sessions on the same setup: ${setupLabel(setup, false)}`)
        : (isAr ? "المقارنة تصح بس لو الجلسات في نفس المكان ونفس التجهيز" : "This only holds if the sessions were in the same place and setup")}>

      {!allowed ? (
        <Card cs={cs} title={isAr ? "المقارنة في باقة Pro" : "Comparison is in the Pro plan"}
          sub={isAr ? "قارن آخر 3 جلسات جنب بعض، وشوف كل قراءة اتحسنت ولا لأ." : "See your last 3 sessions side by side and which readings got better."}>
          <Button cs={cs} kind="primary" onClick={() => { onClose?.(); onUpgrade?.(); }}>{isAr ? "شوف الباقات" : "See plans"}</Button>
        </Card>
      ) : list.length < 2 ? (
        <Note cs={cs}>
          {isAr ? "محتاج جلستين على الأقل، كل واحدة دقيقة أو أكتر وعلى نفس التجهيز، علشان المقارنة تظهر." : "You need at least two sessions of a minute or longer on the same setup for the comparison to appear."}
        </Note>
      ) : (
        <>
          <div className="pk-stagger" style={{ display: "grid", gridTemplateColumns: `repeat(${list.length}, minmax(0,1fr))`, gap: 10 }}>
            {list.map((s, i) => {
              const sc = Math.round(Number(s.avg_score));
              return (
                <div key={i} style={{ background: cs.card, border: `1px solid ${i === 0 ? scoreColor(sc) : cs.border}`, borderRadius: 14, padding: "14px 14px 12px", minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: cs.text }}>{names[i].tag}</div>
                  <div style={{ fontSize: 12, color: cs.muted, marginTop: 2 }}><bdi>{names[i].date}</bdi></div>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 10, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 28, fontWeight: 800, color: scoreColor(sc), lineHeight: 1 }}><bdi>{sc}</bdi></span>
                    <span style={{ fontSize: 12.5, color: cs.muted }}>{scoreLabel(sc, isAr)}</span>
                  </div>
                  <div style={{ marginTop: 6, minHeight: 18 }}>
                    {list[i + 1] && <Change cs={cs} isAr={isAr} now={Number(s.avg_score)} before={Number(list[i + 1].avg_score)} />}
                  </div>
                  <div style={{ borderTop: `1px solid ${cs.border}`, marginTop: 10, paddingTop: 8, display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: cs.muted }}>
                    <span>{isAr ? "المدة" : "Length"}: <bdi style={{ color: cs.text }}>{fmtDur(s.duration_s ?? s.duration_sec ?? s.duration, isAr)}</bdi></span>
                    {Number.isFinite(Number(s.good_pct)) && <span>{isAr ? "قعدة كويسة" : "Good posture"}: <bdi style={{ color: cs.text }}>{Math.round(Number(s.good_pct))}%</bdi></span>}
                    {Number.isFinite(Number(s.alerts_count)) && <span>{isAr ? "التنبيهات" : "Alerts"}: <bdi style={{ color: cs.text }}>{Number(s.alerts_count)}</bdi></span>}
                  </div>
                </div>
              );
            })}
          </div>

          {(best || worst) && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 }}>
              {best && (
                <Card cs={cs} pad="14px 16px" title={isAr ? "أكتر حاجة اتحسنت" : "Improved the most"}
                  sub={isAr ? `${best.m.ar}: نتيجتها زادت ${arPts(best.d)} عن الجلسة اللي قبلها` : `${best.m.en}: its score rose ${best.d} points from the session before`} />
              )}
              {worst && (
                <Card cs={cs} pad="14px 16px" title={isAr ? "محتاجة انتباه" : "Needs attention"}
                  sub={isAr ? `${worst.m.ar}: نتيجتها قلت ${arPts(Math.abs(worst.d))} عن الجلسة اللي قبلها` : `${worst.m.en}: its score fell ${Math.abs(worst.d)} points from the session before`} />
              )}
            </div>
          )}

          <Card cs={cs} title={isAr ? "كل قراءة" : "Each reading"}
            sub={isAr ? "الرقم هو القياس، واللون هو تقييمه. الشرطة معناها إن الكاميرا ماشافتش الجزء ده في الجلسة دي." : "The number is the measurement and the colour is its rating. A dash means the camera could not see that part in that session."}>
            <div role="table" style={{ display: "flex", flexDirection: "column" }}>
              <div role="row" style={{ display: "grid", gridTemplateColumns: cols, gap: 8, padding: "0 0 8px", borderBottom: `1px solid ${cs.border}`, fontSize: 12, color: cs.muted, fontWeight: 600 }}>
                <span role="columnheader">{isAr ? "القراءة" : "Reading"}</span>
                {names.map((n, i) => <span key={i} role="columnheader" style={{ textAlign: "center" }}>{n.tag}</span>)}
              </div>
              {rows.length === 0 && <div style={{ fontSize: 13, color: cs.muted, padding: "12px 0" }}>{isAr ? "مفيش قراءات تتقارن في الجلسات دي." : "No readings to compare in these sessions."}</div>}
              {rows.map(({ m, vals }) => (
                <div key={m.key} role="row" style={{ display: "grid", gridTemplateColumns: cols, gap: 8, alignItems: "center", padding: "11px 0", borderBottom: `1px solid ${cs.border}` }}>
                  <span role="cell" style={{ fontSize: 13.5, fontWeight: 600, color: cs.text, minWidth: 0 }}>{isAr ? m.ar : m.en}</span>
                  {vals.map((v, i) => (
                    <div key={i} role="cell" style={{ textAlign: "center", minWidth: 0 }}>
                      {v && v.value != null ? (
                        <>
                          <div style={{ fontSize: 16, fontWeight: 800, color: v.score != null ? scoreColor(v.score) : cs.text }}>
                            <bdi>{Math.round(v.value)}{m.unit === "°" ? "°" : ` ${m.unit}`}</bdi>
                          </div>
                          <div style={{ marginTop: 2, minHeight: 16 }}>
                            {i === 0 && vals[1]?.score != null && v.score != null && <Change cs={cs} isAr={isAr} now={v.score} before={vals[1].score} />}
                          </div>
                        </>
                      ) : <span style={{ color: cs.muted }}>—</span>}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </PanelShell>
  );
}
