/**
 * TrendChart — 30-day posture trend with linear regression line
 * Shows: daily avg scores, 7-day rolling avg, regression line + verdict
 */
import { isScoredSession } from "./lib/sessionStats.js";
import React, { useMemo } from "react";
import { PanelShell, Card, Tile, Note, Button, ACCENT, isLight } from "./ui/PanelKit.jsx";
import { scoreColor } from "./lib/sessionStats.js";
import { tierAtLeast } from "./lib/tierQuality.js";

// ── Linear regression ─────────────────────────────────────────────
function linReg(pts) {
  const n = pts.length;
  if (n < 2) return null;
  const sx = pts.reduce((a, p) => a + p.x, 0);
  const sy = pts.reduce((a, p) => a + p.y, 0);
  const sx2 = pts.reduce((a, p) => a + p.x ** 2, 0);
  const sxy = pts.reduce((a, p) => a + p.x * p.y, 0);
  const denom = n * sx2 - sx ** 2;
  if (Math.abs(denom) < 0.0001) return null;
  const m = (n * sxy - sx * sy) / denom;
  const b = (sy - m * sx) / n;
  return { m, b, predict: x => m * x + b };
}

// ── Rolling average ───────────────────────────────────────────────
function rolling(arr, w) {
  return arr.map((_, i) => {
    const slice = arr.slice(Math.max(0, i - w + 1), i + 1).filter(v => v !== null);
    return slice.length ? slice.reduce((a, v) => a + v, 0) / slice.length : null;
  });
}

// One colour scale for scores across the app (lib/sessionStats).
const sc = (s) => scoreColor(s);

export default function TrendChart({ sessions = [], cs, lang, onClose, effectiveTier, onUpgrade }) {
  const isAr = lang === "ar";
  const W = 640, H = 240, PAD = { t: 18, r: 16, b: 34, l: 36 };
  const CW = W - PAD.l - PAD.r;
  const CH = H - PAD.t - PAD.b;
  const fmt = (d) => d.toLocaleDateString(isAr ? "ar-EG" : "en-US", { month: "short", day: "numeric" });

  const data = useMemo(() => {
    const scored = sessions.filter(isScoredSession);
    const days = [];
    const now = new Date();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i);
      const ds = d.toDateString();
      const day = scored.filter(s => (s.created_at?.toDate?.() ?? new Date(s.created_at || 0)).toDateString() === ds);
      const avg = day.length ? Math.round(day.reduce((a, s) => a + (s.avg_score || 0), 0) / day.length) : null;
      days.push({ idx: 29 - i, date: d, avg, count: day.length });
    }
    const roll7 = rolling(days.map(d => d.avg), 7);
    const regPts = days.filter(d => d.avg !== null).map(d => ({ x: d.idx, y: d.avg }));
    const reg = linReg(regPts);
    let verdict = null, verdictTone = "flat";
    if (reg && regPts.length >= 5) {
      const s30 = reg.m * 30;
      if (s30 > 8)       { verdict = isAr ? "وضعيتك بتتحسن بوضوح" : "Clearly improving"; verdictTone = "up"; }
      else if (s30 > 2)  { verdict = isAr ? "تحسن بسيط" : "Improving slowly"; verdictTone = "up"; }
      else if (s30 > -2) { verdict = isAr ? "ثابتة، من غير تغيير واضح" : "Steady, no clear change"; }
      else if (s30 > -8) { verdict = isAr ? "نزول بسيط" : "Slipping a little"; verdictTone = "down"; }
      else               { verdict = isAr ? "نزول واضح" : "Clearly slipping"; verdictTone = "down"; }
    }
    const filled = days.filter(d => d.avg !== null);
    const avgOf = (arr) => arr.length ? Math.round(arr.reduce((a, d) => a + d.avg, 0) / arr.length) : null;
    // Weeks counted back from today, so the current week is always the first
    // row. The old rows were days 1-7, 8-14, ... and never showed the last
    // two days, today included (23 Dec).
    const weeks = [0, 1, 2, 3].map(w => {
      const slice = days.slice(Math.max(0, 30 - (w + 1) * 7), 30 - w * 7);
      const f = slice.filter(d => d.avg !== null);
      return { w, start: slice[0].date, end: slice[slice.length - 1].date, avg: avgOf(f), n: f.length };
    });
    weeks.forEach((wk, i) => { const prev = weeks[i + 1]; wk.diff = prev && prev.avg != null && wk.avg != null ? wk.avg - prev.avg : null; });
    return { days, roll7, reg, regPts, verdict, verdictTone, filled,
      overallAvg: avgOf(filled), best: filled.length ? Math.max(...filled.map(d => d.avg)) : null,
      worst: filled.length ? Math.min(...filled.map(d => d.avg)) : null, weeks };
  }, [sessions, isAr]);

  const title = isAr ? "مسار الـ 30 يوم" : "30-day trend";
  const subtitle = isAr ? "متوسط كل يوم، ومتوسط 7 أيام، وخط الاتجاه" : "Each day's average, the 7-day average and the trend line";

  if (!tierAtLeast(effectiveTier, "professional")) {
    return (
      <PanelShell cs={cs} isAr={isAr} title={title} subtitle={subtitle} onBack={onClose}>
        <Note cs={cs} action={<Button cs={cs} kind="primary" onClick={() => { onClose?.(); onUpgrade?.(); }}>{isAr ? "شوف الباقات" : "See plans"}</Button>}>
          {isAr ? "مسار الـ 30 يوم في باقة Pro." : "The 30-day trend is part of Pro."}
        </Note>
      </PanelShell>
    );
  }
  if (!data.filled.length) {
    return (
      <PanelShell cs={cs} isAr={isAr} title={title} subtitle={subtitle} onBack={onClose}>
        <Note cs={cs}>{isAr ? "مفيش جلسات في آخر 30 يوم لسه. بعد كام جلسة هيظهر المسار هنا." : "No sessions in the last 30 days yet. After a few sessions the trend shows here."}</Note>
      </PanelShell>
    );
  }

  const light = isLight(cs);
  const grid = light ? "rgba(15,23,42,.08)" : "rgba(255,255,255,.07)";
  const axis = light ? "rgba(15,23,42,.5)" : "rgba(255,255,255,.45)";
  const toneColor = data.verdictTone === "up" ? "#10b981" : data.verdictTone === "down" ? "#ef4444" : axis;
  const xPos = idx => PAD.l + (idx / 29) * CW;
  const yPos = v => PAD.t + CH - ((Math.min(100, Math.max(0, v)) / 100) * CH);
  const dayDots = data.filled;
  let regLine = null;
  if (data.reg && data.regPts.length >= 5) {
    const x0 = data.regPts[0].x, x1 = data.regPts[data.regPts.length - 1].x;
    regLine = { x1: xPos(x0), y1: yPos(data.reg.predict(x0)), x2: xPos(x1), y2: yPos(data.reg.predict(x1)) };
  }
  const roll7Points = data.days.map((d, i) => data.roll7[i] !== null ? `${xPos(d.idx)},${yPos(data.roll7[i])}` : null).filter(Boolean).join(" ");
  const legend = [
    { k: "d", label: isAr ? "يوم" : "Day", el: <span style={{ width: 8, height: 8, borderRadius: "50%", background: ACCENT, display: "inline-block" }} /> },
    { k: "r", label: isAr ? "متوسط 7 أيام" : "7-day average", el: <span style={{ width: 16, borderTop: `2px dashed ${ACCENT}`, display: "inline-block" }} /> },
    ...(regLine ? [{ k: "t", label: isAr ? "خط الاتجاه" : "Trend line", el: <span style={{ width: 16, borderTop: `2px solid ${toneColor}`, display: "inline-block" }} /> }] : []),
  ];

  return (
    <PanelShell cs={cs} isAr={isAr} title={title} subtitle={subtitle} onBack={onClose}>
      {data.verdict && (
        <Card cs={cs} pad="14px 18px">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: toneColor, flex: 1 }}>{data.verdict}</div>
            <div style={{ fontSize: 12.5, color: cs.muted }}>
              {isAr ? `حوالي ${(data.reg.m * 7 > 0 ? "+" : "") + (data.reg.m * 7).toFixed(1)} نقطة في الأسبوع` : `About ${(data.reg.m * 7 > 0 ? "+" : "") + (data.reg.m * 7).toFixed(1)} points a week`}
            </div>
          </div>
        </Card>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        <Tile cs={cs} label={isAr ? "متوسط الشهر" : "Month average"} value={data.overallAvg ?? "—"} valueColor={sc(data.overallAvg)} />
        <Tile cs={cs} label={isAr ? "أحسن يوم" : "Best day"} value={data.best ?? "—"} valueColor={sc(data.best)} />
        <Tile cs={cs} label={isAr ? "أضعف يوم" : "Weakest day"} value={data.worst ?? "—"} valueColor={sc(data.worst)} />
        <Tile cs={cs} label={isAr ? "أيام فيها جلسات" : "Days with sessions"} value={`${data.filled.length}/30`} />
      </div>

      <Card cs={cs} title={isAr ? "كل يوم" : "Day by day"}
        action={<div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12, color: cs.muted }}>
          {legend.map(l => <span key={l.k} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{l.el}{l.label}</span>)}
        </div>}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ display: "block", width: "100%", height: "auto" }} role="img"
          aria-label={isAr ? "رسم متوسط كل يوم في آخر 30 يوم" : "Chart of each day's average over the last 30 days"}>
          {[0, 25, 50, 75, 100].map(v => (
            <g key={v}>
              <line x1={PAD.l} y1={yPos(v)} x2={PAD.l + CW} y2={yPos(v)} stroke={grid} strokeWidth={1} />
              <text x={PAD.l - 8} y={yPos(v) + 4} textAnchor="end" fill={axis} fontSize={11}>{v}</text>
            </g>
          ))}
          {roll7Points && <polyline points={roll7Points} fill="none" stroke={ACCENT} strokeOpacity={0.7} strokeWidth={2} strokeDasharray="6,4" strokeLinecap="round" />}
          {regLine && <line {...regLine} stroke={toneColor} strokeWidth={2.5} strokeLinecap="round" />}
          {dayDots.length > 1 && <polyline points={dayDots.map(d => `${xPos(d.idx)},${yPos(d.avg)}`).join(" ")} fill="none" stroke={axis} strokeOpacity={0.35} strokeWidth={1.5} />}
          {dayDots.map((d, i) => (
            <g key={d.idx}>
              <circle cx={xPos(d.idx)} cy={yPos(d.avg)} r={5} fill={sc(d.avg)} stroke={cs.card} strokeWidth={2}>
                <title>{`${fmt(d.date)}: ${d.avg} (${d.count} ${isAr ? "جلسة" : d.count === 1 ? "session" : "sessions"})`}</title>
              </circle>
              {i === dayDots.length - 1 && <text x={xPos(d.idx)} y={yPos(d.avg) - 10} textAnchor="middle" fill={sc(d.avg)} fontSize={12} fontWeight={700}>{d.avg}</text>}
            </g>
          ))}
          {data.days.filter((_, i) => i % 7 === 2 || i === 29).map(d => (
            <text key={d.idx} x={xPos(d.idx)} y={H - 8} textAnchor="middle" fill={axis} fontSize={11}>{fmt(d.date)}</text>
          ))}
        </svg>
      </Card>

      <Card cs={cs} title={isAr ? "كل أسبوع" : "Week by week"} sub={isAr ? "أحدث أسبوع الأول. الفرق مقارنة بالأسبوع اللي قبله." : "Newest week first. The change is against the week before."}>
        <div style={{ display: "grid", gap: 8 }}>
          {data.weeks.map(wk => (
            <div key={wk.w} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", background: cs.inp, borderRadius: 10 }}>
              <div style={{ fontSize: 12.5, color: cs.muted, width: 120, flexShrink: 0 }}><bdi>{fmt(wk.start)} - {fmt(wk.end)}</bdi></div>
              <div style={{ flex: 1, height: 6, background: grid, borderRadius: 99, overflow: "hidden" }}>
                {wk.avg != null && <div style={{ width: `${wk.avg}%`, height: "100%", background: sc(wk.avg), borderRadius: 99 }} />}
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: wk.avg != null ? sc(wk.avg) : cs.muted, width: 34, textAlign: "end" }}>{wk.avg ?? "—"}</div>
              <div style={{ fontSize: 12, fontWeight: 700, width: 38, textAlign: "end", color: wk.diff == null ? cs.muted : wk.diff >= 0 ? "#10b981" : "#ef4444" }}>
                {wk.diff == null ? "" : `${wk.diff >= 0 ? "+" : ""}${wk.diff}`}
              </div>
              <div style={{ fontSize: 12, color: cs.muted, width: 52, textAlign: "end" }}>{isAr ? `${wk.n} يوم` : `${wk.n} ${wk.n === 1 ? "day" : "days"}`}</div>
            </div>
          ))}
        </div>
      </Card>
    </PanelShell>
  );
}
