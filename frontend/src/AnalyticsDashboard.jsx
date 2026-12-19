/**
 * Posmoz — Personal analytics (opened from "Details" on the dashboard).
 *
 * One scrolling page, no tabs: the summary first, then the score over time,
 * where the strain is and what to change, when you sit best, and the session
 * list. Every number comes from lib/analyticsSummary.js, which follows the
 * same rules as the dashboard and the PDFs (scored sessions only, nothing
 * defaulted to 0 or 100). Colours follow the app's score bands, always with
 * a word beside them, and the page follows the app's light or dark theme.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { getUserSessions } from "./firebase.js";
import { summarize, sessionTimeMs } from "./lib/analyticsSummary.js";
import { scoreColor, scoreLabel } from "./lib/sessionStats.js";
import { metricLabel, ZONE_NAMES, FIX, BREAK_TIP, setupLabel } from "./lib/postureText.js";
import { isScoredSession } from "./lib/clinicalMetrics.js";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";
import { BackButton } from "./ui/BackButton.jsx";

const FALLBACK = { bg: "#030b14", card: "#05101f", border: "rgba(148,163,184,.14)", text: "#f0f4f8", muted: "#8b9ab3", inp: "rgba(148,163,184,.08)", blue: "#1a56db" };
const LOC = (ar) => (ar ? "ar-EG-u-nu-latn" : "en-GB");
const fmtDate = (ms, ar, o = { day: "numeric", month: "short" }) => new Date(ms).toLocaleDateString(LOC(ar), o);
const fmtMins = (sec, ar) => {
  const m = Math.round((sec || 0) / 60);
  if (m < 1) return ar ? "أقل من دقيقة" : "under 1 min";
  if (m < 60) return ar ? `${m} د` : `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return ar ? (r ? `${h} س ${r} د` : `${h} س`) : (r ? `${h} h ${r} min` : `${h} h`);
};
const sign = (v) => (v > 0 ? `+${v}` : `${v}`);
// Arabic counted noun: 1 and 2 have their own forms, 3-10 take the plural,
// 11 and above take the singular with tanween.
const arN = (n, [one, two, few, many]) => (n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`);
const AR_DAY = ["يوم واحد", "يومين", "أيام", "يومًا"];
const AR_SESSION = ["جلسة واحدة", "جلستين", "جلسات", "جلسة"];
const AR_POINT = ["نقطة واحدة", "نقطتين", "نقاط", "نقطة"];

const RANGE_LABEL = {
  "7d": { en: "7 days", ar: "7 أيام" },
  "30d": { en: "30 days", ar: "30 يومًا" },
  "90d": { en: "90 days", ar: "90 يومًا" },
  all: { en: "All", ar: "الكل" },
};
const PREV_LABEL = {
  "7d": { en: "the 7 days before", ar: "الأيام السبعة السابقة" },
  "30d": { en: "the 30 days before", ar: "الثلاثين يومًا السابقة" },
  "90d": { en: "the 90 days before", ar: "التسعين يومًا السابقة" },
};
const DAYPART_LABEL = {
  morning: { en: "Morning", ar: "الصباح", sub: "5-12" },
  afternoon: { en: "Afternoon", ar: "الظهر", sub: "12-17" },
  evening: { en: "Evening", ar: "المساء", sub: "17-22" },
  night: { en: "Night", ar: "الليل", sub: "22-5" },
};
const WEEKDAYS = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
};

// Width of an element in CSS pixels, so charts draw at real size and their
// text never scales with the viewport.
function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const set = () => setW(Math.round(el.getBoundingClientRect().width));
    set();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ── Building blocks ────────────────────────────────────────────────
function Card({ cs, title, sub, children }) {
  return (
    <section style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 14, padding: "18px 20px", minWidth: 0 }}>
      {title && (
        <div style={{ marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: cs.text }}>{title}</h2>
          {sub && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 3, lineHeight: 1.5 }}>{sub}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

function Tile({ cs, label, value, valueColor, note }) {
  return (
    <div style={{ background: cs.card, border: `1px solid ${cs.border}`, borderRadius: 12, padding: "14px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 12.5, color: cs.muted, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color: valueColor || cs.text, lineHeight: 1.15, marginTop: 6 }}><bdi>{value}</bdi></div>
      {note && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 4, lineHeight: 1.45 }}>{note}</div>}
    </div>
  );
}

function BandChip({ score, isAr }) {
  if (score == null) return <span>{isAr ? "غير مقاس" : "Not measured"}</span>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, whiteSpace: "nowrap" }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: scoreColor(score) }} />
      {scoreLabel(score, isAr)}
    </span>
  );
}

// Horizontal 0-100 bar with gaps at the 55 and 70 marks.
function ScoreBar({ cs, score }) {
  return (
    <div style={{ position: "relative", height: 8, borderRadius: 4, background: cs.inp, overflow: "hidden" }}>
      {score != null && <div style={{ position: "absolute", insetInlineStart: 0, top: 0, bottom: 0, width: `${Math.max(2, score)}%`, background: scoreColor(score), borderRadius: 4 }} />}
      {[55, 70].map((m) => <div key={m} aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, insetInlineStart: `${m}%`, width: 2, background: cs.card }} />)}
    </div>
  );
}

// ── Score over time ────────────────────────────────────────────────
function ScoreChart({ cs, series, isAr }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const H = 220, padS = 32, padE = 12, padT = 10, padB = 26;
  const n = series.length;
  const iw = Math.max(1, w - padS - padE), ih = H - padT - padB;
  const left = isAr ? padE : padS;
  const t0 = n ? series[0].t : 0, t1 = n ? series[n - 1].t : 1;
  const span = Math.max(1, t1 - t0);
  // Placed by time so gaps between sessions show; within one hour, evenly.
  const pos = series.map((p, i) => (span < 36e5 ? (n === 1 ? 0.5 : i / (n - 1)) : (p.t - t0) / span));
  const X = (i) => left + (isAr ? 1 - pos[i] : pos[i]) * iw;
  const y = (v) => padT + ih - (v / 100) * ih;
  const line = series.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${y(p.rolling).toFixed(1)}`).join(" ");
  const axisX = isAr ? left + iw + 6 : left - 6;

  const pick = (el, clientX) => {
    if (!n) return;
    const px = clientX - el.getBoundingClientRect().left;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.abs(X(i) - px); if (d < bd) { bd = d; best = i; } }
    setHover(best);
  };
  const hp = hover != null ? series[hover] : null;

  return (
    <div ref={ref} style={{ position: "relative", width: "100%" }}>
      {w > 0 && (
        <svg width={w} height={H} role="img" style={{ display: "block", touchAction: "pan-y" }}
          aria-label={isAr ? `النتيجة في ${arN(n, AR_SESSION)}` : `Score across ${n} sessions`}
          onMouseMove={(e) => pick(e.currentTarget, e.clientX)} onMouseLeave={() => setHover(null)}
          onTouchStart={(e) => e.touches[0] && pick(e.currentTarget, e.touches[0].clientX)}>
          {[0, 55, 70, 100].map((v) => (
            <g key={v}>
              <line x1={left} x2={left + iw} y1={y(v)} y2={y(v)} stroke={cs.border} strokeWidth="1" strokeDasharray={v === 55 || v === 70 ? "4 4" : undefined} />
              <text x={axisX} y={y(v) + 4} fontSize="11" fill={cs.muted} textAnchor={isAr ? "start" : "end"}>{v}</text>
            </g>
          ))}
          {n > 1 && <path d={line} fill="none" stroke={cs.blue || "#1a56db"} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
          {hp && <line x1={X(hover)} x2={X(hover)} y1={padT} y2={padT + ih} stroke={cs.muted} strokeWidth="1" opacity=".5" />}
          {series.map((p, i) => (
            <circle key={p.id ?? i} cx={X(i)} cy={y(p.score)} r={hover === i ? 5.5 : 4} fill={scoreColor(p.score)} stroke={cs.card} strokeWidth="2" />
          ))}
          {n > 0 && <text x={X(0)} y={H - 6} fontSize="11" fill={cs.muted} textAnchor={isAr ? "end" : "start"}>{fmtDate(t0, isAr)}</text>}
          {n > 1 && <text x={X(n - 1)} y={H - 6} fontSize="11" fill={cs.muted} textAnchor={isAr ? "start" : "end"}>{fmtDate(t1, isAr)}</text>}
        </svg>
      )}
      {hp && (
        <div role="status" style={{ position: "absolute", top: 4, [X(hover) > w / 2 ? "left" : "right"]: 8, background: cs.card, border: `1px solid ${cs.border}`,
          borderRadius: 8, padding: "8px 10px", fontSize: 12.5, color: cs.text, pointerEvents: "none", boxShadow: "0 4px 16px rgba(0,0,0,.18)" }}>
          <div style={{ color: cs.muted }}>{fmtDate(hp.t, isAr, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
          <div style={{ fontWeight: 700, marginTop: 2 }}>{isAr ? "النتيجة" : "Score"} <bdi>{hp.score}</bdi> · <BandChip score={hp.score} isAr={isAr} /></div>
          {n > 1 && <div style={{ color: cs.muted, marginTop: 2 }}>{isAr ? "متوسط آخر 5" : "Average of last 5"} <bdi>{hp.rolling}</bdi></div>}
        </div>
      )}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 8, fontSize: 12.5, color: cs.muted }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: "50%", background: cs.muted }} />{isAr ? "جلسة، ولونها حسب نتيجتها" : "A session, coloured by its score"}
        </span>
        {n > 1 && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span aria-hidden="true" style={{ width: 16, height: 2, background: cs.blue || "#1a56db" }} />{isAr ? "متوسط آخر 5 جلسات" : "Average of the last 5 sessions"}
          </span>
        )}
        <span>{isAr ? "الخطان المتقطعان عند 55 و70" : "Dashed lines at 55 and 70"}</span>
      </div>
    </div>
  );
}

// Small column chart for weekday and time of day.
function Columns({ cs, items, isAr }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${items.length},minmax(0,1fr))`, gap: 6, alignItems: "end" }}>
      {items.map((it) => (
        <div key={it.label} title={it.n ? `${it.label}: ${it.avg} (${isAr ? arN(it.n, AR_SESSION) : `${it.n} ${it.n > 1 ? "sessions" : "session"}`})` : it.label}
          style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: it.avg != null ? cs.text : cs.muted }}><bdi>{it.avg ?? "-"}</bdi></div>
          <div style={{ width: "100%", maxWidth: 44, height: 80, display: "flex", alignItems: "flex-end", background: cs.inp, borderRadius: 4 }}>
            {it.avg != null && <div style={{ width: "100%", height: `${Math.max(4, it.avg)}%`, background: scoreColor(it.avg), borderRadius: 4 }} />}
          </div>
          <div style={{ fontSize: 11.5, color: cs.muted, textAlign: "center", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{it.label}</div>
          {it.sub && <div style={{ fontSize: 10.5, color: cs.muted }} dir="ltr">{it.sub}</div>}
        </div>
      ))}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────
export function AnalyticsDashboard({ uid, profile, cs: csIn, lang = "en", onBack, sessions: propSessions }) {
  useBodyScrollLock();
  const cs = { ...FALLBACK, ...(csIn || {}) };
  const isAr = lang === "ar";
  const L = (o) => (isAr ? o.ar : o.en);
  const [sessions, setSessions] = useState(propSessions || []);
  const [loading, setLoading] = useState(!propSessions);
  const [range, setRange] = useState("30d");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (propSessions) { setSessions(propSessions); setLoading(false); return; }
    if (!uid) { setLoading(false); return; }
    setLoading(true);
    getUserSessions(uid).then((s) => setSessions(s || [])).catch(() => setSessions([])).finally(() => setLoading(false));
  }, [uid, propSessions]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onBack?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const S = useMemo(() => summarize(sessions, range), [sessions, range]);
  const hasAny = sessions.length > 0;

  const work = S.readings.filter((r) => r.score < 70).slice(0, 4);
  const twoCol = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(300px,1fr))", gap: 16 };
  const rows = showAll ? S.sessions : S.sessions.slice(0, 10);
  const withData = (arr) => arr.filter((x) => x.n > 0).length;
  const btn = { minHeight: 36, padding: "6px 14px", background: cs.inp, color: cs.text, border: `1px solid ${cs.border}`,
    borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" };

  return (
    <div role="dialog" aria-modal="true" aria-label={isAr ? "تحليلاتك" : "Your analytics"}
      style={{ position: "fixed", inset: 0, zIndex: 2000, overflowY: "auto", background: cs.bg, color: cs.text,
        fontFamily: "'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif", direction: isAr ? "rtl" : "ltr" }}>

      <header style={{ position: "sticky", top: 0, zIndex: 5, background: cs.bg, borderBottom: `1px solid ${cs.border}` }}>
        <div style={{ maxWidth: 1040, margin: "0 auto", padding: "12px 20px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <BackButton onClick={onBack} isAr={isAr} dark={!/^#(f|e)/i.test(String(cs.bg))} style={{ boxShadow: "none" }} />
          <div style={{ flex: 1, minWidth: 160 }}>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: cs.text }}>{isAr ? "تحليلاتك" : "Your analytics"}</h1>
            {profile?.name && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 2 }}>{profile.name}</div>}
          </div>
          <div role="radiogroup" aria-label={isAr ? "الفترة" : "Period"} style={{ display: "inline-flex", background: cs.inp, border: `1px solid ${cs.border}`, borderRadius: 9, padding: 3 }}>
            {Object.keys(RANGE_LABEL).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={range === r} onClick={() => setRange(r)}
                style={{ minHeight: 32, padding: "4px 12px", border: "none", borderRadius: 7, cursor: "pointer", fontFamily: "inherit",
                  fontSize: 13, fontWeight: 600, background: range === r ? cs.card : "transparent", color: range === r ? cs.text : cs.muted,
                  boxShadow: range === r ? "0 1px 3px rgba(0,0,0,.15)" : "none" }}>
                {L(RANGE_LABEL[r])}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main style={{ maxWidth: 1040, margin: "0 auto", padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
        {loading ? (
          [120, 260, 200].map((h, i) => <div key={i} style={{ height: h, borderRadius: 14, background: cs.card, border: `1px solid ${cs.border}` }} />)
        ) : !hasAny ? (
          <Card cs={cs} title={isAr ? "لا توجد جلسات بعد" : "No sessions yet"}>
            <div style={{ fontSize: 13.5, color: cs.muted }}>{isAr ? "ستظهر تحليلاتك هنا بعد أول جلسة." : "Your analytics appear here after your first session."}</div>
          </Card>
        ) : S.scoredCount === 0 ? (
          <Card cs={cs} title={isAr ? "لا توجد جلسات في هذه الفترة" : "No sessions in this period"}>
            <div style={{ fontSize: 13.5, color: cs.muted, lineHeight: 1.6 }}>
              {S.shortCount > 0
                ? (isAr ? `توجد ${arN(S.shortCount, AR_SESSION)} أقصر من دقيقة، ولا تدخل في المتوسطات. اختر فترة أطول من الأعلى.` : `There ${S.shortCount === 1 ? "is 1 session" : `are ${S.shortCount} sessions`} under a minute, which do not count toward averages. Pick a longer period above.`)
                : (isAr ? "اختر فترة أطول من الأعلى." : "Pick a longer period above.")}
            </div>
          </Card>
        ) : (
          <>
            {/* 1. Summary */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 12 }}>
              <Tile cs={cs} label={isAr ? "متوسط النتيجة" : "Average score"} value={S.avg} valueColor={scoreColor(S.avg)}
                note={S.delta != null
                  ? (isAr ? <>{scoreLabel(S.avg, true)}، <bdi>{sign(S.delta)}</bdi> مقارنة بـ{L(PREV_LABEL[range])}</> : <>{scoreLabel(S.avg)}, <bdi>{sign(S.delta)}</bdi> vs {L(PREV_LABEL[range])}</>)
                  : scoreLabel(S.avg, isAr)} />
              <Tile cs={cs} label={isAr ? "الجلسات" : "Sessions"} value={S.scoredCount}
                note={isAr ? <>في {arN(S.activeDays, AR_DAY)}{S.shortCount ? <>، و{arN(S.shortCount, AR_SESSION)} أقل من دقيقة</> : null}</>
                  : <>on <bdi>{S.activeDays}</bdi> {S.activeDays === 1 ? "day" : "days"}{S.shortCount ? <>, plus <bdi>{S.shortCount}</bdi> under a minute</> : null}</>} />
              <Tile cs={cs} label={isAr ? "وقت الجلوس الجيد" : "Time in good posture"} value={S.goodPct != null ? `${S.goodPct}%` : "-"}
                note={isAr ? "متوسط نسبة الجلسة داخل النطاق المريح" : "Average share of a session in a comfortable range"} />
              <Tile cs={cs} label={isAr ? "الوقت المقاس" : "Time measured"} value={fmtMins(S.totalSec, isAr)}
                note={isAr ? <>أفضل جلسة <bdi>{S.best}</bdi></> : <>Best session <bdi>{S.best}</bdi></>} />
            </div>

            {/* 2. Score over time */}
            <Card cs={cs} title={isAr ? "النتيجة عبر الجلسات" : "Score across sessions"}
              sub={isAr ? "مرّر على أي نقطة أو المسها لرؤية الجلسة." : "Hover or tap a dot to see that session."}>
              <ScoreChart cs={cs} series={S.series} isAr={isAr} />
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${cs.border}` }}>
                <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", gap: 2 }}>
                  {S.bands.good > 0 && <div style={{ flex: S.bands.good, background: scoreColor(75) }} />}
                  {S.bands.fair > 0 && <div style={{ flex: S.bands.fair, background: scoreColor(60) }} />}
                  {S.bands.low > 0 && <div style={{ flex: S.bands.low, background: scoreColor(30) }} />}
                </div>
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 8, fontSize: 12.5, color: cs.muted }}>
                  {[[S.bands.good, scoreColor(75), isAr ? "70 أو أكثر" : "70 or more"], [S.bands.fair, scoreColor(60), isAr ? "من 55 إلى 69" : "55 to 69"], [S.bands.low, scoreColor(30), isAr ? "أقل من 55" : "Below 55"]].map(([v, c, l]) => (
                    <span key={l} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 2, background: c }} />{l}: <b style={{ color: cs.text }}><bdi>{v}</bdi></b>
                    </span>
                  ))}
                </div>
              </div>
            </Card>

            {/* 3. Where, and what to change */}
            <div style={twoCol}>
              <Card cs={cs} title={isAr ? "حسب منطقة الجسم" : "By body region"} sub={isAr ? "متوسط الجلسات التي قيست فيها المنطقة" : "Average over the sessions that measured each region"}>
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {Object.keys(ZONE_NAMES).map((z) => {
                    const v = S.zones[z];
                    return (
                      <div key={z}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13.5, marginBottom: 6 }}>
                          <span style={{ color: cs.text, fontWeight: 600 }}>{L(ZONE_NAMES[z])}</span>
                          <span style={{ color: cs.muted, fontSize: 12.5 }}>{v ? <><b style={{ color: cs.text, fontSize: 13.5 }}><bdi>{v.score}</bdi></b> · <BandChip score={v.score} isAr={isAr} /></> : (isAr ? "غير مقاس" : "Not measured")}</span>
                        </div>
                        <ScoreBar cs={cs} score={v?.score ?? null} />
                      </div>
                    );
                  })}
                </div>
              </Card>

              <Card cs={cs} title={isAr ? "ما يستحق التعديل" : "What to change"} sub={isAr ? "أضعف القراءات في هذه الفترة" : "Your weakest readings in this period"}>
                {work.length ? (
                  <ol style={{ margin: 0, paddingInlineStart: 20, display: "flex", flexDirection: "column", gap: 12 }}>
                    {work.map((r) => (
                      <li key={r.k} style={{ fontSize: 13.5, color: cs.text, lineHeight: 1.55 }}>
                        <b>{metricLabel(r.k, isAr)}</b> <span style={{ color: cs.muted }}>· <bdi>{r.score}</bdi></span>
                        {FIX[r.k] && <div style={{ color: cs.muted, fontSize: 13 }}>{L(FIX[r.k])}</div>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div style={{ fontSize: 13.5, color: cs.muted, lineHeight: 1.6 }}>
                    {S.readings.length ? (isAr ? "كل القراءات متوسطها 70 أو أكثر في هذه الفترة." : "Every reading averaged 70 or more in this period.") : (isAr ? "لا توجد قراءات مفصلة في هذه الفترة." : "No detailed readings in this period.")}
                  </div>
                )}
                <div style={{ fontSize: 13, color: cs.muted, marginTop: 12, paddingTop: 10, borderTop: `1px solid ${cs.border}`, lineHeight: 1.55 }}>{L(BREAK_TIP)}</div>
              </Card>
            </div>

            {/* 4. Time out of range, and within a session */}
            {(S.outOfRange.length > 0 || S.fatigue) && (
              <div style={twoCol}>
                {S.outOfRange.length > 0 && (
                  <Card cs={cs} title={isAr ? "الوقت خارج النطاق المريح" : "Time outside the comfortable range"} sub={isAr ? "مجموع الدقائق، ونسبتها من وقت الجلسات" : "Total minutes, and their share of session time"}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      {S.outOfRange.slice(0, 5).map((o) => (
                        <div key={o.k}>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13.5, marginBottom: 6 }}>
                            <span style={{ color: cs.text, fontWeight: 600 }}>{metricLabel(o.k, isAr)}</span>
                            <span style={{ color: cs.muted }}><bdi>{fmtMins(o.sec, isAr)}</bdi>{o.share != null && <> · <bdi>{Math.round(o.share * 100)}%</bdi></>}</span>
                          </div>
                          <div style={{ height: 8, borderRadius: 4, background: cs.inp, overflow: "hidden" }}>
                            <div style={{ height: "100%", width: `${Math.max(2, Math.round((o.share || 0) * 100))}%`, background: cs.muted, borderRadius: 4 }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
                {S.fatigue && (
                  <Card cs={cs} title={isAr ? "خلال الجلسة الواحدة" : "Within a session"} sub={isAr ? `من ${arN(S.fatigue.from, AR_SESSION)} لها منحنى نتيجة كامل` : `From ${S.fatigue.from} session${S.fatigue.from > 1 ? "s" : ""} with a full score curve`}>
                    <div style={{ fontSize: 30, fontWeight: 800, color: cs.text }}><bdi>{sign(-S.fatigue.declinePoints)}</bdi></div>
                    <div style={{ fontSize: 13.5, color: cs.muted, lineHeight: 1.6, marginTop: 4 }}>
                      {S.fatigue.declinePoints >= 5
                        ? (isAr ? `تنخفض نتيجتك في المتوسط ${arN(Math.round(S.fatigue.declinePoints), AR_POINT)} بين أول ثلث وآخر ثلث من الجلسة. استراحة قصيرة في منتصف الجلسة تساعد على الحفاظ على الوضعية.` : `On average your score drops ${S.fatigue.declinePoints} points from the first third to the last third of a session. A short break halfway through helps you hold your posture.`)
                        : S.fatigue.declinePoints <= -5
                          ? (isAr ? `تتحسن نتيجتك في المتوسط ${arN(Math.round(-S.fatigue.declinePoints), AR_POINT)} مع تقدم الجلسة.` : `On average your score improves ${-S.fatigue.declinePoints} points as a session goes on.`)
                          : (isAr ? "تبقى نتيجتك ثابتة تقريبًا من بداية الجلسة إلى نهايتها." : "Your score stays about the same from the start of a session to the end.")}
                    </div>
                  </Card>
                )}
              </div>
            )}

            {/* 5. When */}
            {(withData(S.daypart) >= 2 || withData(S.weekday) >= 2) && (
              <div style={twoCol}>
                {withData(S.daypart) >= 2 && (
                  <Card cs={cs} title={isAr ? "حسب وقت اليوم" : "By time of day"} sub={isAr ? "متوسط النتيجة حسب وقت بداية الجلسة" : "Average score by when the session started"}>
                    <Columns cs={cs} isAr={isAr} items={S.daypart.map((d) => ({ label: L(DAYPART_LABEL[d.key]), sub: DAYPART_LABEL[d.key].sub, avg: d.avg, n: d.n }))} />
                  </Card>
                )}
                {withData(S.weekday) >= 2 && (
                  <Card cs={cs} title={isAr ? "حسب يوم الأسبوع" : "By day of the week"} sub={isAr ? "متوسط النتيجة لكل يوم" : "Average score for each day"}>
                    <Columns cs={cs} isAr={isAr} items={S.weekday.map((d, i) => ({ label: (isAr ? WEEKDAYS.ar : WEEKDAYS.en)[i], avg: d.avg, n: d.n }))} />
                  </Card>
                )}
              </div>
            )}

            {/* 6. Setups */}
            {S.setups.length > 1 && (
              <Card cs={cs} title={isAr ? "حسب إعداد المكتب" : "By desk setup"} sub={isAr ? "قارن الجلسات على نفس الإعداد فقط، فتغيير الإعداد يغيّر النتيجة." : "Compare sessions on the same setup only; changing the setup changes the score."}>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {S.setups.map((st) => (
                    <div key={st.key} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 10, alignItems: "center", fontSize: 13.5 }}>
                      <span style={{ color: cs.text }}>{st.key === "_none" ? (isAr ? "غير مسجل" : "Not recorded") : setupLabel(st.key, isAr)} <span style={{ color: cs.muted }}>· {isAr ? arN(st.n, AR_SESSION) : <><bdi>{st.n}</bdi> {st.n > 1 ? "sessions" : "session"}</>}</span></span>
                      <span><b><bdi>{st.avg}</bdi></b> <span style={{ color: cs.muted, fontSize: 12.5 }}>· <BandChip score={st.avg} isAr={isAr} /></span></span>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {/* 7. Sessions */}
            <Card cs={cs} title={isAr ? "الجلسات" : "Sessions"} sub={isAr ? "الأحدث أولًا" : "Newest first"}>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5, minWidth: 520 }}>
                  <thead>
                    <tr>
                      {[isAr ? "التاريخ" : "Date", isAr ? "النتيجة" : "Score", isAr ? "الجلوس الجيد" : "Good posture", isAr ? "المدة" : "Duration", isAr ? "الإعداد" : "Setup"].map((h) => (
                        <th key={h} scope="col" style={{ color: cs.muted, fontWeight: 600, fontSize: 12.5, padding: "8px 6px", textAlign: "start", borderBottom: `1px solid ${cs.border}` }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((s, i) => {
                      const scored = isScoredSession(s);
                      const v = scored ? Math.round(s.avg_score) : null;
                      const t = sessionTimeMs(s);
                      return (
                        <tr key={s.id || s.session_id || i} style={{ borderBottom: `1px solid ${cs.border}` }}>
                          <td style={{ padding: "9px 6px", color: cs.text, whiteSpace: "nowrap" }}>{t ? fmtDate(t, isAr, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "-"}</td>
                          <td style={{ padding: "9px 6px", whiteSpace: "nowrap" }}>{scored ? <><b><bdi>{v}</bdi></b> <span style={{ color: cs.muted, fontSize: 12.5 }}>· <BandChip score={v} isAr={isAr} /></span></> : <span style={{ color: cs.muted }}>{isAr ? "قصيرة، بلا نتيجة" : "Short, not scored"}</span>}</td>
                          <td style={{ padding: "9px 6px", color: cs.text }}>{scored && Number.isFinite(Number(s.good_pct)) ? <bdi>{Math.round(s.good_pct)}%</bdi> : "-"}</td>
                          <td style={{ padding: "9px 6px", color: cs.text, whiteSpace: "nowrap" }}>{fmtMins(Number(s.duration_s ?? s.duration_sec ?? s.duration ?? 0), isAr)}</td>
                          <td style={{ padding: "9px 6px", color: cs.muted }}>{setupLabel(s.setup_type, isAr)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {S.sessions.length > 10 && (
                <button type="button" onClick={() => setShowAll((v) => !v)} style={{ ...btn, marginTop: 12 }}>
                  {showAll ? (isAr ? "عرض أقل" : "Show fewer") : (isAr ? `عرض الكل (${S.sessions.length})` : `Show all (${S.sessions.length})`)}
                </button>
              )}
            </Card>

            {/* 8. About */}
            <div style={{ fontSize: 12.5, color: cs.muted, lineHeight: 1.65, padding: "4px 4px 20px" }}>
              {isAr
                ? "عن هذه الأرقام: جلسات الكاميرا الأمامية تقدير للوقاية وليست قياسًا سريريًا. قياس زاوية الرقبة يتم من صورة جانبية. الجلسات الأقصر من دقيقة تظهر في القائمة ولا تدخل في المتوسطات."
                : "About these numbers: front-camera sessions are an estimate for prevention, not a clinical measurement. Neck angle is measured from a side photo. Sessions under a minute are listed but do not count toward averages."}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default AnalyticsDashboard;
