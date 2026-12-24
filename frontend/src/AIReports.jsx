/**
 * Posmoz — AI Reports Engine v1.0
 * Automated summaries · PDF executive reports
 * Manager insights · Department comparisons
 */
import { isScoredSession, scoreColor } from "./lib/sessionStats.js";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  cervicalLoadKg, neckFlexionDeg, sessionFatigue,
  weekWindows, lifetimeSessions, readingReliability,
} from "./lib/clinicalMetrics.js";
import { geminiAnalysis, localFallbackAnalysis } from "./gemini.js";
import { getCached, setCache, getCachedAsync, setFirestoreCache } from "./aiPreloader.js";
import { getLocalAIStatus, EVIDENCE_RULES } from "./localAI.js";
import { qualityFor } from "./lib/tierQuality.js";
import { canUse } from "./lib/plans.js";
import { exportPDFReport } from "./lib/pdfReports.js";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";
import { weekKey } from "./lib/exercisePlanLib.js";
import { PanelShell, Card, Tile, Segmented, Button, Note, themeOf, isLight } from "./ui/PanelKit.jsx";
import { aiThemeVars } from "./ui/aiTheme.js";
import { neckSummary, CVA_CUTOFF } from "./lib/neckAngle.js";
import { openSideCheck } from "./SideCheckHost.jsx";

// ── helpers ───────────────────────────────────────────────────────
const avg  = arr => arr.length ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : 0;
// Same colour bands as the dashboard (lib/sessionStats.js); this used 80/60.
const sc   = v => v == null ? "#6b82a6" : scoreColor(v);
const pct  = (a, b) => (a == null || b == null || !b) ? "—" : `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%`;
const fmt  = d => { try { return new Date(d?.toDate?.() || d).toLocaleDateString(); } catch { return "—"; } };
// Escapes any string before it's interpolated into the report HTML
// (profile names, AI-generated text, session fields are all untrusted).

async function callGemini(prompt, system, maxTokens = 1200) {
  try {
    return await geminiAnalysis(prompt, { systemPrompt: system, maxTokens });
  } catch (e) {
    if (getLocalAIStatus().ready) return await localFallbackAnalysis(prompt, { systemPrompt: system, maxTokens });
    throw e;
  }
}

function linkifyR(t) { return t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"']+)/g, (m, mdText, mdUrl, bareUrl) => { if (mdUrl) return '<a href="' + mdUrl + '" target="_blank" rel="noopener noreferrer" style="color:var(--ai-link);text-decoration:underline">' + mdText + '</a>'; let url = bareUrl, trail = ""; const tm = url.match(/([.,;:!?)]+)$/); if (tm) { trail = tm[1]; url = url.slice(0, -trail.length); } return '<a href="' + url + '" target="_blank" rel="noopener noreferrer" style="color:var(--ai-link);text-decoration:underline">' + url + '</a>' + trail; }); }
function inlineR(t) {  return linkifyR((t||"")    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"))    .replace(/\*\*(.+?)\*\*/g, '<strong style="color:var(--ai-text);font-weight:600">$1</strong>')    .replace(/\*(.+?)\*/g, '<em style="color:var(--ai-text2)">$1</em>')    .replace(/`(.+?)`/g, '<code style="background:rgba(99,179,237,.13);padding:1px 6px;border-radius:4px;font-size:.9em;font-family:monospace">$1</code>');}function MdText({ text }) {  if (!text) return null;  const lns = text.split("\n");  const out = [];  let i = 0;  let fh2 = true;  while (i < lns.length) {    const l = lns[i].trim();    if (l.startsWith("## ")) {      const mt = fh2 ? "4px" : "22px"; fh2=false;      out.push('<div style="margin:' + mt + ' 0 10px;display:flex;align-items:center;gap:10px"><div style="width:3px;height:18px;background:var(--ai-violet);border-radius:99px;flex-shrink:0"></div><span style="font-size:14px;font-weight:700;color:var(--ai-text);letter-spacing:-.02em">' + inlineR(l.slice(3)) + '</span></div>');    } else if (l.startsWith("### ")) {      out.push('<div style="font-size:10.5px;font-weight:700;color:var(--ai-link);margin:14px 0 6px">' + inlineR(l.slice(4)) + '</div>');    } else if (/^[0-9]+\.\s/.test(l)) {      const m = l.match(/^([0-9]+)\.\s(.+)$/);      const num = m?m[1]:"1"; const rest = m?m[2]:l;      out.push('<div style="display:flex;gap:10px;margin:7px 0;align-items:flex-start"><span style="background:rgba(59,130,246,.15);color:var(--ai-link);font-weight:700;font-size:11px;min-width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px">' + num + '</span><span style="color:var(--ai-text2);line-height:1.65;font-size:13px">' + inlineR(rest) + '</span></div>');    } else if (/^[-•*>]\s/.test(l)) {      out.push('<div style="display:flex;gap:10px;margin:5px 0;align-items:flex-start"><span style="color:var(--ai-violet);font-size:16px;line-height:1;flex-shrink:0;margin-top:1px">·</span><span style="color:var(--ai-text2);line-height:1.65;font-size:13px">' + inlineR(l.slice(2)) + '</span></div>');    } else if (l.startsWith("|")) {      const tbl=[l]; while(i+1<lns.length&&lns[i+1].trim().startsWith("|")){i++;tbl.push(lns[i].trim());}      const rows=tbl.filter(r=>!/^[\s|:-]+$/.test(r));      if(rows.length>=2){        const hdrs=rows[0].split("|").filter((_,j,a)=>j>0&&j<a.length-1).map(h=>h.trim());        const drows=rows.slice(1);        const ths=hdrs.map(h=>'<th style="padding:8px 12px;text-align:left;background:rgba(59,130,246,.1);color:var(--ai-link);font-weight:600;font-size:12px;border-bottom:1px solid rgba(59,130,246,.2)">'+inlineR(h)+'</th>').join('');        const tds=drows.map((row,ri)=>{const cells=row.split("|").filter((_,j,a)=>j>0&&j<a.length-1).map(c=>c.trim());return'<tr style="background:'+(ri%2===0?"rgba(255,255,255,.02)":"transparent")+'">'+cells.map(c=>'<td style="padding:7px 12px;border-bottom:1px solid rgba(255,255,255,.04);color:var(--ai-sub);font-size:12.5px">'+inlineR(c)+'</td>').join('')+'</tr>';}).join('');        out.push('<div style="margin:10px 0;border-radius:8px;overflow:hidden;border:1px solid rgba(59,130,246,.15)"><table style="width:100%;border-collapse:collapse"><thead><tr>'+ths+'</tr></thead><tbody>'+tds+'</tbody></table></div>');      }    } else if (/^(\u2695|\u26a0)/.test(l)) {      out.push('<div style="background:rgba(239,68,68,.07);border:0.5px solid rgba(239,68,68,.2);border-radius:8px;padding:10px 14px;margin:10px 0;font-size:12.5px;color:var(--ai-danger-text);line-height:1.6">'+inlineR(l)+'</div>');    } else if (l==="") {      out.push('<div style="height:4px"></div>');    } else {      out.push('<p style="margin:3px 0 5px;line-height:1.7;color:var(--ai-sub);font-size:13px">'+inlineR(l)+'</p>');    }    i++;  }  return <div style={{fontFamily:"'IBM Plex Sans Arabic','DM Sans',system-ui,sans-serif",padding:"2px 0"}} dangerouslySetInnerHTML={{__html:out.join("")}}/>;}
// ── PDF generator (pure HTML → print) ────────────────────────────
// pdfDetail: "standard" (Professional tier — last 5 sessions, no extra
// stats) or "full" (Elite tier — last 10 sessions + footer detail note).
// Callers must check qualityFor(tier).pdfDetail !== "none" before calling
// this — "none" tiers (standard/basic) are gated out in exportPDF().
// buildPDFHTML() lived here — 166 lines, no call site anywhere in the repo.
// exportPDF() below uses exportPDFReport() from lib/pdfReports.js instead.
// It was deleted rather than left in place: it computed its headline KPIs
// over ALL sessions while its header said "This Week's Sessions", and it
// still used the raw-tier string map that the comment block inside it
// claimed had been replaced by featureTier() — so it would have shipped a
// blank plan badge for b2b_enterprise. Two divergent PDF builders in one
// file, one of them unreachable, is a trap for whoever wires it up next.


// ── Department comparison chart ───────────────────────────────────
function DeptBar({ name, score, cs, max = 100 }) {
  const th = themeOf(cs);
  const w = Math.round((score / max) * 100);
  const c = sc(score);
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5, gap: 12 }}>
        <span style={{ fontSize: 13, color: th.text, flex: 1, minWidth: 0 }}>{name}</span>
        <span style={{ fontSize: 13.5, fontWeight: 800, color: c, flexShrink: 0 }}>{score}/100</span>
      </div>
      <div style={{ height: 8, borderRadius: 99, background: th.inp, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${w}%`, background: c, borderRadius: 99 }} />
      </div>
    </div>
  );
}

// ── Week by week ──────────────────────────────────────────────────
// One row per ISO week (weekKey, the same helper exercisePlanLib.js uses),
// labelled with its Monday and Sunday instead of a code like "2026-W51".
function WeekSummaryCard({ sessions, isAr, cs }) {
  const th = themeOf(cs);
  const weeks = {};
  sessions.forEach(s => {
    const d = s.created_at?.toDate?.() || new Date(s.created_at || 0);
    const wk = weekKey(d);
    if (!weeks[wk]) {
      const mon = new Date(d); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
      const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
      weeks[wk] = { mon, sun, scores: [], all: 0 };
    }
    weeks[wk].all++;
    if (isScoredSession(s)) weeks[wk].scores.push(s.avg_score);
  });
  const loc = isAr ? "ar-EG" : "en-GB";
  const day = d => d.toLocaleDateString(loc, { day: "numeric", month: "short" });
  // keys arrive newest first (sessions are newest first): the 6 most recent weeks, oldest at the top
  const rows = Object.values(weeks).slice(0, 6).reverse();
  return (
    <div>
      {rows.map((w, i) => {
        const a = w.scores.length ? avg(w.scores) : null;
        return (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderTop: i ? `1px solid ${th.border}` : "none" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: th.text }}>{isAr ? `من ${day(w.mon)} لـ ${day(w.sun)}` : `${day(w.mon)} to ${day(w.sun)}`}</div>
              <div style={{ fontSize: 12.5, color: th.muted, marginTop: 2 }}>{isAr ? `${w.all} جلسة` : `${w.all} sessions`}</div>
            </div>
            <div style={{ fontSize: 18, fontWeight: 800, color: a == null ? th.muted : sc(a) }}><bdi>{a == null ? "—" : `${a}/100`}</bdi></div>
          </div>
        );
      })}
    </div>
  );
}

function ReportSkeleton({ cs }) {
  const th = themeOf(cs);
  return (
    <div aria-hidden="true" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {[100, 90, 80, 70, 60].map((w, i) => (
        <div key={i} style={{ height: 13, borderRadius: 6, width: `${w}%`, background: th.inp, animation: `pk-fade .6s ease ${i * 0.08}s backwards` }} />
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
export function AIReports({ profile, sessions = [], allUsers = [], cs, lang = "en", effectiveTier, onClose, uid }) {
  useBodyScrollLock();
  const [tab, setTab]           = useState("summary");
  const [aiText, setAiText]     = useState({});  // keyed by tab, reset when the range changes
  const aiTextRef = useRef(aiText);
  aiTextRef.current = aiText;
  const [loading, setLoading]   = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfType, setPdfType]   = useState("ai"); // "session"|"clinical"|"comparison"|"longitudinal"|"ai"
  const [pdfError, setPdfError] = useState("");
  const [error, setError]       = useState("");
  const [exported, setExported] = useState(false);
  const [dateRange, setDateRange] = useState("week"); // "week" | "month" | "all"
  const isAr = lang === "ar";

  // ── Date range filter ─────────────────────────────────────────
  const _msAgo = (ms) => (ts) => {
    const d = ts?.toDate ? ts.toDate() : new Date(ts || 0);
    return Date.now() - d.getTime() < ms;
  };
  const filteredSessions = dateRange === "week"
    ? sessions.filter(s => _msAgo(7 * 86400000)(s.created_at))
    : dateRange === "month"
    ? sessions.filter(s => _msAgo(30 * 86400000)(s.created_at))
    : sessions;

  // Canonical tier gating — single source of truth is tierQuality.js.
  // standard/basic → pdfDetail "none" (no export); professional → "standard";
  // elite → "full". Keep in sync with backend/config/tier_quality.py.
  // effectiveTier accounts for trial (e.g. is_trial with trial_tier="elite") 
  const _tier = effectiveTier || profile?.tier || "standard";
  const pdfDetail = qualityFor(_tier).pdfDetail;
  const canExportPdf = pdfDetail !== "none";

  // Individual vs Company — same detection pattern used everywhere else.
  // Manager Insights and Department comparisons are company-only concepts —
  // an individual has no department or manager to compare against.
  const isCompany = profile?.user_type === "hr_admin"
    || profile?.user_type === "employee"
    || !!profile?.is_org_owner
    || !!profile?.company_id
    || profile?.acct_type === "company";

  // The score the report talks about is for the range picked above (week,
  // month, all). It used to use every session whatever the range, so the three
  // buttons produced the same report.
  const allScores  = filteredSessions.filter(isScoredSession).map(s => s.avg_score);
  const _periodL   = dateRange === "week" ? "last 7 days" : dateRange === "month" ? "last 30 days" : "all sessions";
  const avgScore   = avg(allScores);
  // avg([]) is 0, so a week with no sessions was passed to the clinical LLM as
  // a literal "Last week: 0/100" — a user who took a week off was described to
  // a senior-physiotherapist persona as having scored zero out of a hundred,
  // and that produced "Trend: -100%" in alarm red plus the report's decline and
  // overuse language. The UI tiles already rendered an honest em-dash; only the
  // prompt asserted the zero.
  const _wk        = weekWindows(sessions);
  // Counts come from the same windows as the averages, so the two can never
  // disagree about which sessions are in a week.
  const thisWeek   = { length: _wk.thisWeek.n };
  const lastWeek   = { length: _wk.lastWeek.n };
  const weekAvg    = _wk.thisWeek.avg;      // null when no sessions this week
  const lastWeekAvg = _wk.lastWeek.avg;     // null when none last week
  const trendPct   = pct(weekAvg, lastWeekAvg);
  const lifetime   = lifetimeSessions(profile, sessions);
  const reliability = readingReliability(sessions);
  const _fatigue   = sessionFatigue(sessions);
  // pct() returns a display-formatted STRING like "+20%"/"-15%"/"—" (used
  // correctly below at trendPct.startsWith("+") for the UI trend chips).
  // The clinical-narrative interpretation further down was comparing that
  // string against numbers (trendPct>5, trendPct<-5, …) — Number("+20%")
  // is NaN, so every one of those comparisons was always false, which
  // silently collapsed every trend interpretation to "Plateau" and meant
  // the "declining score = overuse/fatigue" safety flag could never fire.
  // Use a real number for those comparisons instead.
  // null, not 0, when either week is missing: "no comparison possible" rather
  // than "measured, unchanged". Every consumer below now checks for null.
  const trendPctNum = _wk.trendPct;

  const _name = profile?.name?.split(" ")[0] || (isAr ? "المستخدم" : "User");
  const _scoreL = avgScore>=85?"Excellent":avgScore>=70?"Good":avgScore>=55?"Fair":"Needs Attention";
  const _wkL    = weekAvg==null?"no sessions":weekAvg>=85?"Excellent":weekAvg>=70?"Good":weekAvg>=55?"Fair":"Needs Attention";

  // MEASURED cervical load, from the engine's own Hansraj (2014) implementation
  // against real forward-head displacement.
  //
  // What was here:
  //   cervAngle = avgScore<55 ? "35-50"    : ...
  //   cervLoad  = avgScore<55 ? "18-27 kg" : ...
  //   discLoad  = avgScore<55 ? "185-220%" : ...
  // Three hardcoded lookup tables keyed on the composite score, rendered into
  // the prompt as "Cervical loading (Hansraj 2014)" and "Disc pressure
  // (Nachemson)" — real citations wrapped around numbers that were not
  // measurements. Hansraj maps a MEASURED flexion angle to load; avgScore is a
  // weighted blend of thirteen metrics including elbow angle, monitor height
  // and screen distance, so a user with a perfect neck and a bad desk was
  // reported at "20-35° flexion, 12-18 kg". Nachemson's figures are per posture,
  // not a function of any score — and `discLoad` had no branch above 85, so a
  // user scoring 100/100 was still told their disc pressure was 140-150% of
  // standing. The report could never say it was normal.
  //
  // These reports become PDFs that go to doctors.
  const cervLoad  = cervicalLoadKg(sessions);
  const cervAngle = neckFlexionDeg(sessions);

  const system = `You are Posmoz Coach, an AI posture and ergonomics coach in Posmoz. You are not a doctor, physiotherapist or licensed clinician. If asked, say clearly that you are an AI.

USER: ${_name} | Tier: ${_tier}
Period: ${_periodL} (${filteredSessions.length} sessions)
Score for this period: ${avgScore}/100 (${_scoreL}) | This week: ${weekAvg==null?`no sessions (${thisWeek.length} recorded) — do NOT report this as 0/100`:`${weekAvg}/100`} | Last week: ${lastWeekAvg==null?"no sessions — do NOT report this as 0/100":`${lastWeekAvg}/100`}
Trend: ${trendPct} | Sessions: ${lifetime.count}${lifetime.exact?"":"+ (query truncated)"} total, ${thisWeek.length} this week, ${lastWeek.length} last week
${reliability!=null?`Reading reliability: ${reliability.pct}% of recent metric readings were reliable`:""}

CLINICAL INTERPRETATION FOR THIS REPORT:
${cervLoad==null
  ? "Cervical load: NOT MEASURED for this user. Do not estimate a flexion angle, quote a kilogram figure, cite Hansraj against this user, or name a spinal level — say the measurement is unavailable and why (head or shoulders out of frame)."
  : `Cervical loading, MEASURED (Hansraj 2014 applied to measured forward-head displacement): ~${cervLoad} kg above the 4.5 kg neutral${cervAngle!=null?` at ~${cervAngle}° flexion`:""}. Use this figure; do not re-derive one from the posture score.
${cervLoad>=15?"Sustained loading at this magnitude warrants clinical assessment.":cervLoad>=8?"Elevated loading — ergonomic correction indicated.":"Within a manageable loading range."}`}

Disc pressure: NOT MEASURED. This product observes posture from a webcam and does not measure intradiscal pressure — do not quote a disc-pressure percentage for this user.

${_fatigue
  ? `Within-session posture decline: ${_fatigue.declinePoints} pts from the first third of a session to the last, across ${_fatigue.from} sessions. This is the only fatigue signal available; there is no fatigue index and no burnout measurement.`
  : "Within-session decline: NOT MEASURED — do not describe fatigue as measured."}

Trend: ${trendPctNum==null?"no comparison possible (a 7-day period has no sessions). Do not describe a decline or an improvement":trendPctNum>5?"scores went up":trendPctNum>0?"a small rise":trendPctNum<-5?"scores went down. Suggest checking whether the desk or camera setup changed":trendPctNum<0?"a small drop":"about the same"}
Sessions in the last 7 days: ${thisWeek.length}. There is no evidence-based target number of sessions per week, so do not set one.

STANDARDS:
1. Every section must use ${_name}'s actual numbers — zero generic statements
2. Suggestions stay general: up to three simple movements, no sets, reps or weeks
3. Say what the numbers show, then one or two things to do. No timelines and no promised outcomes
4. ## for sections, **bold** key numbers, short bullets, no tables, no emoji
5. If pain is mentioned, suggest seeing a physiotherapist or doctor
6. Start immediately, no preamble. Say "last 7 days" and "the 7 days before", never "this week" or "last week"

${EVIDENCE_RULES}
${isAr?"LANGUAGE: Egyptian Arabic (عامية مصرية) — medical terms + simple explanation.":"LANGUAGE: Professional clinical English."}

[CTXDATA:${JSON.stringify({avg:avgScore??null, sessions:lifetime.count??null, sessionsExact:lifetime.exact, weekAvg:weekAvg??null, lastWeekAvg:lastWeekAvg??null, weekSessions:thisWeek.length??0, trendPct:trendPctNum??null, cervicalLoadKg:cervLoad??null, neckFlexionDeg:cervAngle??null, fatigueDecline:_fatigue?.declinePoints??null, reliabilityPct:reliability?.pct??null, lang:isAr?"ar":"en"})}]`;
  // ^ Without this marker, if the primary LLM path ever failed here, the
  // rule-based fallback in localAI.js (parseData()) would regex-match this
  // free-form prose and get every field wrong or default to 0 — same fix
  // already applied to AICoach.jsx, aiPreloader.js and AIInsights.jsx.

  const prompts = {
    summary: () => `Write a short weekly posture summary for ${_name}.

## Summary
[2 sentences: ${weekAvg==null||lastWeekAvg==null
  ? "one of the two 7-day periods has NO sessions, so there is no comparison. Say that plainly and describe the period that has data. Do not treat a missing period as a score of zero or as a decline."
  : `${weekAvg}/100 in the last 7 days against ${lastWeekAvg}/100 in the 7 days before (${trendPct}). Say what changed in plain words.`}]

## Last 7 days against the 7 days before
[Two or three bullets with the numbers: score, sessions (${thisWeek.length} against ${lastWeek.length}), and the neck reading if measured.]

## Next steps
[Up to 3 numbered steps, each one line, each backed by the evidence rules (screen height, changing position, 20-20-20). No timeframes.]`,

    manager: () => `Generate a manager insights report:
User: ${_name} | Tier: ${_tier}
Avg score: ${avgScore}/100 | This week: ${weekAvg==null?"no sessions":`${weekAvg}/100`} | Sessions/week: ${thisWeek.length} | Total: ${lifetime.exact ? lifetime.count : `${lifetime.count}+`}
Trend: ${trendPctNum==null?"no comparison possible — a week has no sessions":`${trendPct} week-over-week`}

## Employee Posture Health Assessment
## Risk Indicators (if any)
## Manager Recommendations
## Suggested Interventions`,

    department: () => `Generate a department health comparison report.
Available user data: ${allUsers.length} team members
Average team score: ${deptData.length ? `${avg(deptData.map(d => d.score))}/100 (across ${deptData.length} members who have recorded sessions${_myDept ? ` in ${_myDept}` : ""})` : "not available — no colleagues have recorded sessions"}
Top score on the team: ${deptData.length ? `${Math.max(...deptData.map(d => d.score))}/100` : "not available"}
NOTE: team figures are lifetime averages from each member's profile. This user's ${avgScore}/100 above is the mean of their most recent sessions, so the two are not exactly like-for-like — do not present a small gap between them as a meaningful ranking.
This user score: ${avgScore}/100

## Department Health Overview
## High-Risk Areas
## Department Recommendations
## Recognition & Improvement Plan`,
  };

  const loadReport = useCallback(async (key) => {
    if (aiTextRef.current[key]) return; // already loaded for this range
    if (!sessions.length && key !== "department") return;

    // Persistent cache (mirrors AIInsights.jsx/PredictiveAI.jsx's own
    // aiPreloader.js usage) — this component's own `aiText` state was the
    // ONLY cache here, which lives only as long as the panel stays
    // mounted. Closing and reopening AI Reports (every `onClose` here
    // unmounts it) reset `aiText` to {} and re-ran a fresh, several-
    // second LLM call for a report that had not changed at all — the
    // other two AI panels already solved this exact problem and this one
    // never got the fix. cacheTabKey is prefixed so these reports don't
    // collide with AIInsights'/PredictiveAI's own cache entries for the
    // same uid/lang/session-count.
    const cacheTabKey = `reports_${key}_${dateRange}`;
    const memCached = uid ? getCached(uid, cacheTabKey, lang, sessions.length) : null;
    if (memCached) { setAiText(prev => ({ ...prev, [key]: memCached })); return; }

    setLoading(true); setError("");

    if (uid) {
      try {
        const fsCached = await getCachedAsync(uid, cacheTabKey, lang, sessions.length);
        if (fsCached) {
          setAiText(prev => ({ ...prev, [key]: fsCached }));
          setLoading(false);
          return; // served from Firestore -- no AI call needed
        }
      } catch {}
    }

    try {
      const text = await callGemini(prompts[key]?.() || "", system, 1200);
      setAiText(prev => ({ ...prev, [key]: text }));
      if (text && uid) {
        setCache(uid, cacheTabKey, lang, text, sessions.length);
        try { await setFirestoreCache(uid, cacheTabKey, lang, text, sessions.length); } catch {}
      }
    } catch { setError(isAr ? "الملخص ما اتكتبش دلوقتي. جرّب تاني." : "The summary could not be written just now. Try again."); }
    finally { setLoading(false); }
  }, [sessions, avgScore, weekAvg, allUsers, lang, uid]);

  useEffect(() => { loadReport(tab); }, [tab]);
  // A new range is a new report: drop the old text and load this tab again.
  const firstRange = useRef(true);
  useEffect(() => {
    if (firstRange.current) { firstRange.current = false; return; }
    aiTextRef.current = {};
    setAiText({});
    loadReport(tab);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateRange]);

  // PDF type definitions — longitudinal gated to Elite only
  const PDF_TYPES = [
    { id: "ai",           en: "Summary report",     ar: "تقرير ملخص",          elite: false },
    { id: "session",      en: "Latest session",     ar: "آخر جلسة",            elite: false },
    { id: "clinical",     en: "For your therapist", ar: "للأخصائي بتاعك",      elite: false },
    { id: "comparison",   en: "Two sessions compared", ar: "مقارنة جلستين",    elite: false },
    { id: "longitudinal", en: "Progress over time", ar: "التقدم مع الوقت",     elite: false },
  ];

  const exportPDF = async (type = pdfType) => {
    if (!canExportPdf) {
      setPdfError(isAr
        ? "تصدير PDF متاح فقط لخطط Professional و Elite. قم بترقية خطتك."
        : "PDF export is only available on Professional and Elite plans. Please upgrade your plan.");
      return;
    }
    // The progress report is Pro and up (lib/plans.js).
    if (type === "longitudinal" && !canUse(_tier, "progress_pdf")) {
      setPdfError(isAr ? "تقرير التقدم متاح من خطة Pro." : "The progress report is on the Pro plan and up.");
      return;
    }
    setPdfError("");
    setPdfLoading(true);
    // Get or generate AI summary
    let summary = aiText["summary"];
    if (!summary) {
      try { summary = await callGemini(prompts.summary(), system, 800); }
      catch { summary = ""; }
    }
    try {
      await exportPDFReport({
        type,
        sessions: type === "longitudinal" ? sessions : filteredSessions,
        neck: neckSummary(),
        session: filteredSessions[0] || sessions[0],
        profile: { ...profile, tier: _tier },
        aiSummary: summary,
        lang,
      });
      setExported(true); setTimeout(() => setExported(false), 3000);
    } catch(e) {
      console.error("PDF export error:", e);
      setPdfError(isAr ? "الـ PDF ما اتعملش. جرّب تاني." : "The PDF could not be made. Try again.");
    } finally {
      setPdfLoading(false);
    }
  };

  const TABS = [
    { id: "summary",    en: "Summary",           ar: "الملخص" },
    // Manager Insights and Department comparison are company-only — an
    // individual has no manager or department to be compared against.
    ...(isCompany ? [
      { id: "manager",    en: "Manager",           ar: "المدير" },
      { id: "department", en: "Team",              ar: "الفريق" },
    ] : []),
  ];

  // With no company data, this used to invent three departments —
  // Engineering 74, Marketing 61, Operations 68 — and place the user's REAL
  // score beside them, unlabelled. A reader had no way to tell which of the
  // four numbers was theirs and which were fiction, and the comparison they
  // drew from it was meaningless. An empty state is honest; a populated fake
  // one is what ends up in a screenshot.
  //
  // id carries the Firestore users/{uid} doc id (see getAllUsers in
  // firebase.js) so "Your Rank" below can identify the current user by
  // identity instead of by score value, which broke on ties.
  // getAllUsers() is `orderBy("created_at","desc") limit(500)`, so
  // `allUsers.slice(0,6)` was THE SIX NEWEST SIGNUPS — labelled "Department",
  // badged "6 members", and its mean labelled "Team Avg". For a 40-person org
  // that was the average of whoever joined most recently.
  //
  // Two further problems came with it: `u.avg_score || 0` rendered a colleague
  // who signed up and never ran a session as "0/100 — Needs Improvement" in a
  // manager-visible ranking (and dragged the team average down), and "Your
  // Rank" searched those six for the current user, so any established user got
  // "—" essentially always.
  //
  // Now: the actual department when the profile carries one, members who have
  // actually recorded a session, and a disclosed count.
  const _deptOf = u => u.department || u.dept || null;
  const _myDept = profile?.department || profile?.dept || null;
  const _deptMembers = allUsers.filter(u =>
    Number.isFinite(u.avg_score) && (u.sessions_count ?? 1) > 0 &&
    (!_myDept || _deptOf(u) === _myDept)
  );
  const deptData = _deptMembers.length > 0
    ? _deptMembers.map(u => ({ id: u.id, name: u.name || u.email?.split("@")[0] || "User", score: u.avg_score }))
    : [];

  const th = themeOf(cs);
  const dark = !isLight(cs);
  // Side check's neck angle (kept on this device), shown here and put in the PDF.
  const neck = neckSummary();
  const trendColor = trendPct.startsWith("+") ? "#10b981" : trendPct === "—" ? th.muted : "#ef4444";
  const sessionsTxt = lifetime.exact ? lifetime.count : `${lifetime.count}+`;
  const rangeOpts = [
    { id: "week",  label: isAr ? "آخر 7 أيام" : "Last 7 days" },
    { id: "month", label: isAr ? "آخر 30 يوم" : "Last 30 days" },
    { id: "all",   label: isAr ? "كل الجلسات" : "All sessions" },
  ];
  const sel = { minHeight: 40, padding: "8px 10px", borderRadius: 10, border: `1px solid ${th.border}`, background: th.inp,
    color: th.text, fontFamily: "inherit", fontSize: 13, fontWeight: 600, colorScheme: dark ? "dark" : "light" };

  return (
    <PanelShell cs={cs} isAr={isAr} onBack={onClose} width={860}
      title={isAr ? "تقرير الأسبوع" : "Weekly report"}
      subtitle={isAr ? "أرقامك في الفترة اللي تختارها، وPDF بالزوايا والوقت" : "Your numbers for the period you pick, and a PDF with angles and time"}
      controls={canExportPdf ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <select aria-label={isAr ? "نوع التقرير" : "Report type"} value={pdfType} onChange={e => setPdfType(e.target.value)} style={sel}>
            {PDF_TYPES.map(pt => <option key={pt.id} value={pt.id}>{isAr ? pt.ar : pt.en}</option>)}
          </select>
          <Button cs={cs} kind="primary" onClick={() => exportPDF(pdfType)} disabled={pdfLoading || !sessions.length}>
            {pdfLoading ? (isAr ? "بيتعمل..." : "Making it...") : exported ? (isAr ? "اتحمّل" : "Downloaded") : (isAr ? "حمّل PDF" : "Download PDF")}
          </Button>
        </div>
      ) : (
        <Button cs={cs} disabled>{isAr ? "PDF من خطة Pro" : "PDF on Pro and up"}</Button>
      )}>

      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <Segmented cs={cs} value={dateRange} onChange={setDateRange} options={rangeOpts} ariaLabel={isAr ? "الفترة" : "Period"} />
        <span style={{ fontSize: 13, color: th.muted }}>
          {isAr ? `${filteredSessions.length} جلسة في الفترة دي` : `${filteredSessions.length} sessions in this period`}
        </span>
        {TABS.length > 1 && (
          <div style={{ marginInlineStart: "auto" }}>
            <Segmented cs={cs} value={tab} onChange={setTab} options={TABS.map(t => ({ id: t.id, label: isAr ? t.ar : t.en }))} ariaLabel={isAr ? "التقرير" : "Report"} />
          </div>
        )}
      </div>

      {pdfError && <Note cs={cs} tone="error">{pdfError}</Note>}

      {filteredSessions.length === 0 && tab !== "department" && (
        <Note cs={cs}>
          <div style={{ fontSize: 15, fontWeight: 700, color: th.text, marginBottom: 4 }}>{isAr ? "مفيش جلسات في الفترة دي" : "No sessions in this period"}</div>
          {sessions.length
            ? (isAr ? "اختار فترة أطول، أو اعمل جلسة جديدة." : "Pick a longer period, or run a new session.")
            : (isAr ? "التقرير بيتعمل من جلساتك. ابدأ أول جلسة." : "The report is built from your sessions. Start your first one.")}
        </Note>
      )}

      {tab === "summary" && filteredSessions.length > 0 && (<>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
          <Tile cs={cs} label={isAr ? "متوسط الفترة" : "Period average"} value={allScores.length ? `${avgScore}/100` : "—"} valueColor={allScores.length ? sc(avgScore) : th.muted} />
          <Tile cs={cs} label={isAr ? "آخر 7 أيام" : "Last 7 days"} value={weekAvg ? `${weekAvg}/100` : "—"} valueColor={weekAvg ? sc(weekAvg) : th.muted}
            note={isAr ? `${thisWeek.length} جلسة` : `${thisWeek.length} sessions`} />
          <Tile cs={cs} label={isAr ? "الـ 7 أيام اللي قبلها" : "The 7 days before"} value={lastWeekAvg ? `${lastWeekAvg}/100` : "—"} valueColor={lastWeekAvg ? sc(lastWeekAvg) : th.muted}
            note={isAr ? `${lastWeek.length} جلسة` : `${lastWeek.length} sessions`} />
          <Tile cs={cs} label={isAr ? "التغيير" : "Change"} value={"\u200E" + trendPct} valueColor={trendColor}
            note={isAr ? `من كل ${sessionsTxt} جلسة` : `${sessionsTxt} sessions in all`} />
        </div>

        <NeckCard cs={cs} isAr={isAr} neck={neck} />

        <Card cs={cs} title={isAr ? "أسبوع بأسبوع" : "Week by week"} sub={isAr ? "متوسط كل أسبوع (من الاتنين للأحد)" : "Average for each week, Monday to Sunday"}>
          <WeekSummaryCard sessions={filteredSessions} isAr={isAr} cs={cs} />
        </Card>

        <AIReportBlock cs={cs} loading={loading} data={aiText["summary"]} error={error} onRetry={() => { setAiText(p => ({ ...p, summary: "" })); loadReport("summary"); }} isAr={isAr}
          label={isAr ? "الملخص" : "Summary"} />
      </>)}

      {tab === "manager" && isCompany && filteredSessions.length > 0 && (<>
        <Card cs={cs} title={isAr ? "بطاقة الموظف" : "Employee card"}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", columnGap: 24 }}>
            {[
              { l: isAr ? "الاسم" : "Name",            v: profile?.name || "—" },
              { l: isAr ? "الخطة" : "Plan",             v: _tier },
              { l: isAr ? "كل الجلسات" : "All sessions", v: sessionsTxt },
              { l: isAr ? "آخر جلسة" : "Last session", v: sessions[0] ? fmt(sessions[0].created_at) : "—" },
              { l: isAr ? "متوسط الفترة" : "Period average", v: allScores.length ? `${avgScore}/100` : "—" },
              { l: isAr ? "التغيير" : "Change",          v: "\u200E" + trendPct },
            ].map((m, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderBottom: `1px solid ${th.border}` }}>
                <span style={{ fontSize: 13, color: th.muted }}>{m.l}</span>
                <span style={{ fontSize: 13.5, color: th.text, fontWeight: 700 }}><bdi>{m.v}</bdi></span>
              </div>
            ))}
          </div>
        </Card>
        <AIReportBlock cs={cs} loading={loading} data={aiText["manager"]} error={error} onRetry={() => { setAiText(p => ({ ...p, manager: "" })); loadReport("manager"); }} isAr={isAr} label={isAr ? "رؤى المدير" : "Manager insights"} />
      </>)}

      {tab === "department" && isCompany && deptData.length === 0 && (
        <Note cs={cs}>
          <div style={{ fontSize: 15, fontWeight: 700, color: th.text, marginBottom: 4 }}>{isAr ? "لسه مفيش بيانات فريق" : "No team data yet"}</div>
          {isAr ? "المقارنة هتظهر أول ما أعضاء الفريق يسجّلوا جلسات." : "Comparisons appear once your team members have recorded sessions."}
        </Note>
      )}

      {tab === "department" && isCompany && deptData.length > 0 && (<>
        <Card cs={cs} title={isAr ? "مقارنة الفريق" : "Team comparison"}
          sub={isAr ? (_myDept ? `${deptData.length} عضو في ${_myDept}` : `${deptData.length} عضو سجّلوا جلسات`) : (_myDept ? `${deptData.length} members in ${_myDept}` : `${deptData.length} members with sessions`)}>
          {[...deptData].sort((a, b) => b.score - a.score).map((d, i) => <DeptBar key={i} name={d.name} score={d.score} cs={cs} />)}
        </Card>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
          <Tile cs={cs} label={isAr ? "متوسط الفريق" : "Team average"} value={`${avg(deptData.map(d => d.score))}/100`} valueColor={sc(avg(deptData.map(d => d.score)))} />
          <Tile cs={cs} label={isAr ? "أعلى درجة" : "Top score"} value={`${Math.max(...deptData.map(d => d.score))}/100`} valueColor="#10b981" />
          {(() => {
            // Match by identity (uid): matching by score broke on ties.
            const ranked = [...deptData].sort((a, b) => b.score - a.score);
            const i = uid ? ranked.findIndex(d => d.id === uid) : -1;
            return <Tile cs={cs} label={isAr ? "ترتيبك" : "Your rank"} value={i >= 0 ? (isAr ? `${i + 1} من ${ranked.length}` : `${i + 1} of ${ranked.length}`) : "—"} />;
          })()}
        </div>
        <AIReportBlock cs={cs} loading={loading} data={aiText["department"]} error={error} onRetry={() => { setAiText(p => ({ ...p, department: "" })); loadReport("department"); }} isAr={isAr} label={isAr ? "تقرير الفريق" : "Team report"} />
      </>)}
    </PanelShell>
  );
}

/** The latest Side check neck angle, the change since the one before, and the 50° line. */
function NeckCard({ cs, isAr, neck }) {
  const th = themeOf(cs);
  const loc = isAr ? "ar-EG" : "en-GB";
  const day = d => d.toLocaleDateString(loc, { day: "numeric", month: "short" });
  const title = isAr ? "زاوية الرقبة من Side check" : "Neck angle from Side check";
  if (!neck) {
    return (
      <Card cs={cs} title={title} sub={isAr ? "قياس لوحده من صورة جانبية، مش جزء من سكور الجلسة." : "A separate measurement from a side photo, not part of the session score."}
        action={<Button cs={cs} onClick={openSideCheck}>{isAr ? "قيس" : "Measure"}</Button>}>
        <div style={{ fontSize: 13.5, color: th.muted, lineHeight: 1.6 }}>{isAr ? "لسه ما قستش زاوية رقبتك على الجهاز ده. بتاخد دقيقتين." : "You haven't measured your neck angle on this device yet. It takes about 2 minutes."}</div>
      </Card>
    );
  }
  const { latest, prev, change, forward } = neck;
  const chColor = change == null ? th.muted : change > 0.5 ? "#10b981" : change < -0.5 ? "#ef4444" : th.muted;
  return (
    <Card cs={cs} title={title} sub={isAr ? "من صورة جانبية على الجهاز ده. مش جزء من سكور الجلسة." : "From a side photo on this device. Not part of the session score."}
      action={<Button cs={cs} onClick={openSideCheck}>{isAr ? "قيس تاني" : "Measure again"}</Button>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12 }}>
        <Tile cs={cs} label={isAr ? `آخر قياس · ${day(latest.at)}` : `Latest · ${day(latest.at)}`} value={`\u200E${latest.cva}°`} valueColor={forward ? "#f59e0b" : "#10b981"} />
        <Tile cs={cs} label={isAr ? "اللي قبله" : "The one before"} value={prev ? `\u200E${prev.cva}°` : "—"} note={prev ? day(prev.at) : (isAr ? "مفيش قياس تاني بنفس الوضع" : "No other reading in the same posture")} />
        <Tile cs={cs} label={isAr ? "التغيير" : "Change"} value={change == null ? "—" : `\u200E${change > 0 ? "+" : ""}${change}°`} valueColor={chColor}
          note={change == null ? "" : change > 0.5 ? (isAr ? "الراس رجعت فوق الكتف أكتر" : "Head more over the shoulders") : change < -0.5 ? (isAr ? "الراس لقدام أكتر" : "Head further forward") : (isAr ? "زي ما هي تقريبًا" : "About the same")} />
      </div>
      <div style={{ fontSize: 12.5, color: th.muted, lineHeight: 1.6, marginTop: 10 }}>
        {forward
          ? (isAr ? `${CVA_CUTOFF}° أو أقل: ده الحد اللي الدراسات بتعتبره ميل للراس لقدام (Diab and Moustafa 2012). ده قياس، مش تشخيص.` : `${CVA_CUTOFF}° or less: the cut-off studies use for forward head posture (Diab and Moustafa 2012). A measurement, not a diagnosis.`)
          : (isAr ? `فوق ${CVA_CUTOFF}°: فوق الحد اللي الدراسات بتعتبره ميل للراس لقدام (Diab and Moustafa 2012).` : `Over ${CVA_CUTOFF}°: above the cut-off studies use for forward head posture (Diab and Moustafa 2012).`)}
      </div>
    </Card>
  );
}

function AIReportBlock({ cs, loading, data, error, onRetry, isAr, label }) {
  const th = themeOf(cs);
  return (
    <Card cs={cs} title={label}
      sub={isAr ? "مكتوب من أرقامك. ده مش تشخيص." : "Written from your numbers. This is not a diagnosis."}
      action={loading ? <span style={{ fontSize: 12.5, color: th.muted }}>{isAr ? "بيتكتب..." : "Writing..."}</span> : null}>
      <div style={aiThemeVars(!isLight(cs))}>
        {loading && <ReportSkeleton cs={cs} />}
        {!loading && data && <MdText text={data} />}
        {!loading && error && (
          <Note cs={cs} tone="error" action={<Button cs={cs} onClick={onRetry}>{isAr ? "جرّب تاني" : "Try again"}</Button>}>{error}</Note>
        )}
        {!loading && !data && !error && <ReportSkeleton cs={cs} />}
      </div>
    </Card>
  );
}
