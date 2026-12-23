import { SymptomAPI } from "./services/api.js";
import { isScoredSession } from "./lib/sessionStats.js";
import { plainAlert } from "./lib/aiGuard.js";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { geminiChat, friendlyError } from "./gemini.js";
import { localChatStream, abortCurrentStream, EVIDENCE_RULES } from "./localAI.js";
import { qualityFor } from "./lib/tierQuality.js";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";
import {
  metricScore, cervicalLoadKg, neckFlexionDeg, sessionFatigue,
  weekWindows, lifetimeSessions, readingReliability,
} from "./lib/clinicalMetrics.js";
import { PAIN_AREAS } from "./FreeTierGrowth.jsx";
import { BackButton } from "./ui/BackButton.jsx";
import { ACCENT, isLight as _isLight, FONT } from "./ui/PanelKit.jsx";

// ── Tokens ────────────────────────────────────────────────────────
// T is built per-render inside FreeChatCoach using the cs prop.
// This module-level object is the DARK fallback used only when cs is unavailable.
const T_DARK = {
  bg:      "#0d1a2e",
  surf:    "#111827",
  card:    "#0f1c2e",
  border:  "rgba(56,139,253,.12)",
  borderH: "rgba(56,139,253,.3)",
  text:    "#e6edf3",
  muted:   "#8b949e",
  subtle:  "#6e7681",
  blue:    "#388bfd",
  cyan:    "#39d353",
  teal:    "#06b6d4",
  green:   "#3fb950",
  red:     "#f85149",
  amber:   "#d29922",
  userBg:  "linear-gradient(135deg,#1158c7,#0e7490)",
  aiBg:    "rgba(15,28,46,.95)",
  spring:  "cubic-bezier(.16,1,.3,1)",
};
function mkT(cs) {
  const light = !!cs && _isLight(cs);
  return {
    ...T_DARK,
    bg:     cs?.bg    || "#030b14",
    surf:   cs?.card  || T_DARK.surf,
    card:   cs?.card  || T_DARK.card,
    border: cs?.border|| T_DARK.border,
    borderH:cs?.border|| T_DARK.borderH,
    text:   cs?.text  || T_DARK.text,
    muted:  cs?.muted || T_DARK.muted,
    subtle: cs?.muted || T_DARK.subtle,
    inp:    cs?.inp   || "rgba(148,163,184,.08)",
    blue:   ACCENT,
    teal:   light ? "#1a56db" : "#60a5fa",
    green:  light ? "#047857" : "#34d399",
    userBg: ACCENT,
    userText: "#ffffff",
    aiBg:   cs?.card  || T_DARK.aiBg,
    light,
  };
}
// Bubble, MdText and the small parts read these tokens; FreeChatCoach sets
// them from the app theme on every render so light mode is light everywhere.
let T = T_DARK;

// ── Markdown renderer ─────────────────────────────────────────────
// Table support: previously any line starting with "|" (a markdown
// table row — common in the clinical/comparison content the Gemini/Groq
// backend now actually returns, now that it's reachable at all — see
// backend.py's Groq fallback fix) fell straight into the generic
// "else" branch below and rendered as one raw line of literal pipe
// characters per row, no columns/borders — every AI table in this chat
// came out as unreadable "| Metric | Value |" text. AIInsights.jsx's
// MdText already handles this correctly (collect consecutive "|" lines,
// drop the "---" separator row, render a real <table>); mirrored that
// same approach here rather than inventing a second implementation.
function renderMd(raw) {
  if (!raw) return "";
  let t = raw.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  const lines = t.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^## (.+)$/.test(l))
      out.push(`<div style="font-size:13px;font-weight:700;color:#79c0ff;margin:14px 0 5px;letter-spacing:-.01em;border-bottom:0.5px solid rgba(56,139,253,.15);padding-bottom:5px">${l.replace(/^## /,"")}</div>`);
    else if (/^### (.+)$/.test(l))
      out.push(`<div style="font-size:12px;font-weight:700;color:#58a6ff;margin:10px 0 3px">${l.replace(/^### /,"")}</div>`);
    else if (/^\d+\. (.+)$/.test(l)) {
      const [,num,rest] = l.match(/^(\d+)\. (.+)$/);
      out.push(`<div style="display:flex;gap:9px;margin:4px 0;align-items:baseline"><span style="color:#388bfd;font-weight:700;font-size:11px;min-width:14px;flex-shrink:0;font-variant-numeric:tabular-nums">${num}.</span><span style="font-size:13px">${inl(rest)}</span></div>`);
    }
    else if (/^[-•▸] (.+)$/.test(l)) {
      out.push(`<div style="display:flex;gap:8px;margin:3px 0;align-items:baseline"><span style="color:#39d353;font-size:9px;flex-shrink:0;margin-top:4px">●</span><span style="font-size:13px">${inl(l.replace(/^[-•▸] /,""))}</span></div>`);
    }
    else if (l.trim().startsWith("|")) {
      // Table — collect every consecutive "|" line, then render as <table>.
      const tableLines = [l.trim()];
      while (i + 1 < lines.length && lines[i+1].trim().startsWith("|")) {
        i++; tableLines.push(lines[i].trim());
      }
      // Drop markdown's "|---|---|" separator row.
      const rows = tableLines.filter(r => !/^[|\s-]+$/.test(r));
      if (rows.length >= 2) {
        const cellsOf = r => r.split("|").filter((_,j,a)=>j>0&&j<a.length-1).map(c=>c.trim());
        const headers = cellsOf(rows[0]);
        const body    = rows.slice(1);
        out.push(`<div style="overflow-x:auto;margin:10px 0"><table style="width:100%;border-collapse:collapse;font-size:12.5px">`
          + `<thead><tr>${headers.map(h=>`<th style="padding:7px 11px;text-align:left;background:rgba(56,139,253,.1);color:#79c0ff;font-weight:600;border-bottom:1px solid rgba(56,139,253,.2)">${inl(h)}</th>`).join("")}</tr></thead>`
          + `<tbody>${body.map((r,ri)=>`<tr style="background:${ri%2===0?"rgba(255,255,255,.02)":"transparent"}">${cellsOf(r).map(c=>`<td style="padding:6px 11px;border-bottom:1px solid rgba(255,255,255,.05)">${inl(c)}</td>`).join("")}</tr>`).join("")}</tbody>`
          + `</table></div>`);
      } else {
        // Not a real table (e.g. a single "|" line) — fall back to plain text.
        out.push(`<span style="font-size:13px">${inl(l)}</span><br/>`);
      }
    }
    else if (l.startsWith("⚕️") || l.startsWith("⚠️"))
      out.push(`<div style="background:rgba(248,81,73,.07);border:0.5px solid rgba(248,81,73,.2);border-radius:8px;padding:8px 11px;margin:9px 0;font-size:12.5px;line-height:1.6">${inl(l)}</div>`);
    else if (l.trim() === "")
      out.push(`<div style="height:6px"></div>`);
    else
      out.push(`<span style="font-size:13px">${inl(l)}</span><br/>`);
  }
  return out.join("");
}

// Links: matches either markdown [text](url) or a bare http(s) URL in one
// pass (alternation), so a URL already captured as the markdown form never
// gets re-matched by the bare-URL branch. Previously there was no link
// handling at all — a URL just passed through as plain text, unclickable.
function linkify(t) {
  return t.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"']+)/g,
    (m, mdText, mdUrl, bareUrl) => {
      if (mdUrl) return `<a href="${mdUrl}" target="_blank" rel="noopener noreferrer" style="color:#58a6ff;text-decoration:underline">${mdText}</a>`;
      // Trailing punctuation (., , ; : ! ? or a closing paren) after a bare
      // URL is almost always sentence punctuation, not part of the link —
      // strip it from the href/label and put it back after the tag.
      let url = bareUrl, trail = "";
      const tm = url.match(/([.,;:!?)]+)$/);
      if (tm) { trail = tm[1]; url = url.slice(0, -trail.length); }
      return `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#58a6ff;text-decoration:underline">${url}</a>${trail}`;
    }
  );
}

function inl(t) {
  return linkify(t)
    .replace(/\*\*(.+?)\*\*/g,"<strong style='color:inherit;font-weight:700'>$1</strong>")
    .replace(/\*(.+?)\*/g,"<em>$1</em>")
    .replace(/`(.+?)`/g,"<code style='background:rgba(56,139,253,.12);padding:1px 5px;border-radius:4px;font-size:.88em;font-family:\"SF Mono\",monospace;color:inherit'>$1</code>");
}

function MdText({ text }) {
  return (
    <div style={{ lineHeight:1.75,fontFamily:FONT,fontSize:14,color:T.text }}
      dangerouslySetInnerHTML={{ __html: renderMd(text) }}/>
  );
}

// ── Typing dots ───────────────────────────────────────────────────
function TypingDots() {
  return (
    <div style={{ display:"flex",gap:5,alignItems:"center",padding:"10px 14px" }}>
      {[0,1,2].map(i=>(
        <div key={i} style={{ width:6,height:6,borderRadius:"50%",background:T.teal,
          animation:`cDot 1.3s ease-in-out ${i*.15}s infinite` }}/>
      ))}
      <style>{`@keyframes cDot{0%,60%,100%{transform:translateY(0);opacity:.25}30%{transform:translateY(-5px);opacity:1}}`}</style>
    </div>
  );
}

// ── Copy button ───────────────────────────────────────────────────
function CopyBtn({ text }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text).catch(()=>{});
    setCopied(true);
    setTimeout(()=>setCopied(false),2000);
  };
  return (
    <button onClick={copy} title="Copy" style={{
      background:"none",border:"none",cursor:"pointer",padding:"2px 6px",
      fontSize:11,color:copied?T.green:T.subtle,transition:"color .15s",
      borderRadius:4,
    }}>{copied?"✓":"⎘"}</button>
  );
}

// ── Message bubble ────────────────────────────────────────────────
function Bubble({ msg, isAr, index, onReact, onRegenerate }) {
  const isUser = msg.role === "user";
  const [hovered, setHovered] = useState(false);

  return (
    <div
      onMouseEnter={()=>setHovered(true)}
      onMouseLeave={()=>setHovered(false)}
      style={{ display:"flex",gap:10,alignItems:"flex-start",
        flexDirection: isUser?(isAr?"row":"row-reverse"):"row",
        animation:`msgIn .26s ${T.spring} backwards`,
        animationDelay:`${Math.min(index*.04,.2)}s`,
        position:"relative",
      }}>
      <style>{`@keyframes msgIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}`}</style>

      {/* Coach mark (the person's own messages need none) */}
      {!isUser && (
        <div aria-hidden="true" style={{
          width:28,height:28,borderRadius:9,flexShrink:0,marginTop:2,
          display:"flex",alignItems:"center",justifyContent:"center",
          background:T.light?"rgba(26,86,219,.1)":"rgba(96,165,250,.12)",
          border:`1px solid ${T.light?"rgba(26,86,219,.25)":"rgba(96,165,250,.25)"}`,
        }}>
          <svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 3c.8 3.8 3.2 6.2 7 7-3.8.8-6.2 3.2-7 7-.8-3.8-3.2-6.2-7-7 3.8-.8 6.2-3.2 7-7z" fill={T.teal}/></svg>
        </div>
      )}

      {/* Bubble + actions. Pixel cap added alongside the percentage one —
          the panel got wider (see the modal's own maxWidth), and 77% of
          that read as unnaturally long lines of chat text. */}
      <div style={{ maxWidth:"min(77%,560px)",display:"flex",flexDirection:"column",gap:4,
        alignItems: isUser?(isAr?"flex-start":"flex-end"):"flex-start" }}>
        <div style={{
          background: isUser ? T.userBg : T.aiBg,
          border: isUser?"none":`1px solid ${T.border}`,
          borderRadius: isUser
            ? (isAr?"16px 4px 16px 16px":"4px 16px 16px 16px")
            : (isAr?"4px 16px 16px 16px":"16px 4px 16px 16px"),
          padding:"10px 14px",color:isUser?T.userText:T.text,
          boxShadow:"none",
        }}>
          {/* Shimmer while waiting */}
          {msg.streaming && !msg.content && (
            <div style={{ display:"flex",flexDirection:"column",gap:7,minWidth:160 }}>
              {[65,85,45].map((w,i)=>(
                <div key={i} style={{
                  height:11,width:`${w}%`,borderRadius:5,
                  background:`linear-gradient(90deg,${T.inp} 0%,${T.border} 50%,${T.inp} 100%)`,
                  backgroundSize:"200% 100%",
                  animation:`shimmer 1.5s ease ${i*.15}s infinite`,
                }}/>
              ))}
              <style>{`@keyframes shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}`}</style>
            </div>
          )}
          {isUser
            ? <div style={{ fontSize:14,lineHeight:1.6,whiteSpace:"pre-wrap" }}>{msg.content}</div>
            : msg.content && <MdText text={msg.content}/>
          }
          {/* Streaming cursor */}
          {msg.streaming && msg.content && (
            <span style={{ display:"inline-block",width:2,height:"1em",background:T.teal,
              marginLeft:2,verticalAlign:"text-bottom",animation:"blink .6s step-end infinite" }}/>
          )}
          <style>{`@keyframes blink{0%,100%{opacity:1}50%{opacity:0}}`}</style>
          {/* Timestamp */}
          <div style={{ fontSize:9,marginTop:5,opacity:.38,
            textAlign:isAr?"left":"right",
            color:isUser?"rgba(255,255,255,.6)":T.subtle }}>
            {new Date(msg.ts).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}
          </div>
        </div>

        {/* Action bar — shows on hover for AI messages */}
        {!isUser && !msg.streaming && msg.content && (
          <div style={{
            display:"flex",gap:2,alignItems:"center",
            opacity:hovered?1:0,transition:"opacity .15s",
            padding:"1px 2px",
          }}>
            <CopyBtn text={msg.content}/>
            <button onClick={()=>onReact?.(msg.ts,"👍")} title="Helpful" style={{
              background:"none",border:"none",cursor:"pointer",padding:"2px 5px",
              fontSize:11,color:msg.react==="👍"?T.green:T.subtle,
              transition:"color .15s",borderRadius:4,
            }}>👍</button>
            <button onClick={()=>onReact?.(msg.ts,"👎")} title="Not helpful" style={{
              background:"none",border:"none",cursor:"pointer",padding:"2px 5px",
              fontSize:11,color:msg.react==="👎"?T.red:T.subtle,
              transition:"color .15s",borderRadius:4,
            }}>👎</button>
            <button onClick={()=>onRegenerate?.()} title="Regenerate" style={{
              background:"none",border:"none",cursor:"pointer",padding:"2px 5px",
              fontSize:11,color:T.subtle,transition:"color .15s",borderRadius:4,
            }}>↺</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Quick suggestions ─────────────────────────────────────────────
const SUGGESTIONS = {
  en: [
    { label:"Why does my neck hurt?",       icon:"🦴" },
    { label:"5-min stretch routine",         icon:"🧘" },
    { label:"What's my biggest issue?",      icon:"🎯" },
    { label:"Best monitor height for me?",   icon:"🖥️" },
    { label:"How to improve my score?",      icon:"📈" },
    { label:"When is my posture worst?",     icon:"⏰" },
  ],
  ar: [
    { label:"ليه بتألمني رقبتي؟",    icon:"🦴" },
    { label:"روتين إطالة ٥ دقايق",    icon:"🧘" },
    { label:"إيه أكبر مشكلة عندي؟",   icon:"🎯" },
    { label:"إزاي أحسّن درجتي؟",      icon:"📈" },
  ],
};

// ── System prompt builder ─────────────────────────────────────────
function buildSystemPrompt(ctx, isAr) {
  const sc = ctx.avg_score>=85?"Excellent":ctx.avg_score>=70?"Good":ctx.avg_score>=55?"Fair":"Needs Attention";
  // null when no recent session recorded a reliable neck reading. It used to
  // be 100 - avg_score, so the coach was handed a "cervical risk" that was the
  // overall score in disguise and wrote clinical-sounding advice about it.
  const nr = ctx.neck_risk;
  const nrTxt = nr == null ? (isAr ? "مش متقاس" : "not measured") : `${nr}%`;
  // Fatigue is now a MEASURED within-session decline (points lost from the
  // first third of a session to the last), or null. It used to be
  // (100 - week_avg) * 0.6 + (sessions.length < 5 ? 30 : 10): the weekly
  // posture average inverted, plus a step that dropped it 20 points the moment
  // a fifth session was recorded, and which could never read below 10 — so a
  // flawless week still reported fatigue, and a week with no sessions reported
  // 70-90% "HIGH".
  const fd = ctx.fatigue_decline;              // points of decline, or null
  const faTxt = fd == null ? (isAr ? "مش متقاس" : "not measured")
              : (isAr ? `${fd} نقطة خلال الجلسة` : `${fd} pts within-session`);

  // Burnout is gone. It was fatigue * 0.8 + (week_sessions > 5 ? 15 : 0),
  // i.e. 0.48 x (100 - week_avg) — the posture score a third time under a
  // third name — plus a term that RAISED a user's burnout risk for using the
  // app more. Nothing in this product measures workload, hours, sleep or mood,
  // so there is no honest version of this number to compute.

  const tr = ctx.trend_pct;                    // null when a week is missing
  const trTxt = tr == null ? (isAr ? "مافيش مقارنة" : "no comparison") : `${tr>0?"+":""}${tr}%`;
  // `ctx.week_avg || ctx.avg_score` silently swapped a zero-session week for
  // the LIFETIME average, so the row could read "this week 68/100, -100% trend"
  // — value and trend from different sources, contradicting each other.
  const wa = ctx.week_avg;
  const waTxt = wa == null ? (isAr ? "مافيش جلسات الأسبوع ده" : "no sessions this week") : `${wa}/100`;
  const load = ctx.cervical_load_kg;           // measured, from fhp_index
  const flex = ctx.neck_flexion_deg;           // measured, from fhp_index
  const sessTxt = ctx.sessions_exact ? `${ctx.sessions_count}` : `${ctx.sessions_count}+`;
  const al = (ctx.top_alerts||[]).slice(0,5).join("; ")||"None recorded";
  const nm = ctx.user_name||"User";
  // The stored value is an id ("lower_back"). Interpolating it raw put an
  // English identifier into the Arabic prompt, which forbids English output.
  const _paDef = PAIN_AREAS.find(a => a.id === ctx.pain_area);
  const pa = ctx.pain_area && ctx.pain_area !== "none"
    ? (isAr ? (_paDef?.ar || ctx.pain_area) : (_paDef?.en || ctx.pain_area))
    : null;

  if (isAr) return `تعليمات إلزامية: يجب أن تردّ باللغة العربية فقط في كل الأحوال. ممنوع منعاً باتاً الرد بالإنجليزية أو أي لغة أخرى بغض النظر عن لغة المستخدم.

أنت Posmoz Coach، مدرب ذكاء اصطناعي للوضعية وبيئة العمل داخل Posmoz. أنت لست طبيبًا ولا أخصائي علاج طبيعي، ولو حد سألك وضّح إنك ذكاء اصطناعي.

## بيانات ${nm}:
- درجة الوضعية: **${ctx.avg_score}/100** (${sc}) — متوسط كل الجلسات | آخر ${ctx.recent_n||0} جلسة: ${ctx.recent_avg??"—"}/100
- هذا الأسبوع: ${waTxt} (${trTxt})
- خطر الرقبة: **${nrTxt}** — ${nr==null?"ما تتكلمش عن الرقبة كأنك قستها":nr>=70?"مرتفع":nr>=40?"متوسط":"منخفض"}
- الإجهاد داخل الجلسة: ${faTxt}${fd==null?" — ما تتكلمش عن الإرهاق كأنك قسته":""}
- حمل الرقبة (تقدير بنموذج Hansraj 2014 من زاوية الراس المقاسة): ${load==null?"مش متقاس":`${load} كجم فوق الوضع المحايد`} | زاوية الانحناء المقاسة: ${flex==null?"مش متقاسة":`${flex}°`}
- الجلسات: ${sessTxt} إجمالي | ${ctx.week_sessions} هذا الأسبوع | سلسلة ${ctx.streak_days||0} يوم
- المعايرة: ${ctx.has_calibration?"دقة شخصية ":"عامة — عتبات عامة مش مظبوطة على جسم المستخدم"}${ctx.reliability_pct!=null?` | ${ctx.reliability_pct}% من القراءات كانت موثوقة`:""}
- تنبيهات متكررة: ${al}${pa?`
- **المستخدم قال بنفسه إن الألم في: ${pa}** — ده أهم مُدخل عندك، لازم ترجع له في ردك.`:""}

## القاعدة السريرية:
**هانسراج 2014 — حمل الرقبة:** 0°=4.5كجم، 15°=12كجم، 30°=18كجم، 45°=22كجم، 60°=27كجم
${load==null
  ? "حمل الرقبة لهذا المستخدم مش متقاس — ممنوع تقدّر زاوية أو تقول رقم بالكيلو."
  : `التقدير لـ${nm}: ${load} كجم زيادة${flex!=null?` عند ${flex}° انحناء`:""} — استخدم الرقم ده بالظبط.`}

## بروتوكول الرد:
- **ألم:** قيّم (مكان، طبيعة، انتشار، محسّنات/مسيئات) → اشرح البنية التشريحية
- **حركات بسيطة:** لحد 3 حركات عامة، من غير عدات أو أسابيع
- **أرقام:** اشرح الرقم معناه إيه وحدوده (تقدير من الكاميرا، مش قياس طبي)
- علامات الخطر: ألم متشع / تنميل / ضعف أحادي → "راجع فيزيوثيرابيست"
- ابدأ مباشرة — بدون "سؤال ممتاز" أو "بالطبع"
- 150-220 كلمة محادثة | حتى 400 للخطط الكاملة
اللغة: عامية مصرية. مصطلحات طبية مع شرح.

${EVIDENCE_RULES}
## RECENT SESSIONS (newest first: date, score, minutes, main alert)
${(ctx.recent_sessions||[]).length?(ctx.recent_sessions.map(r=>`- ${r.date}: ${r.score}/100, ${r.min} min${r.top?`, ${r.top}`:""}`).join("\n")):"none"}
## SYMPTOM LOG (user's own check-ins, 1-5)
${(ctx.symptoms||[]).length?(ctx.symptoms.map(l=>`- ${l.date}: ${l.items}`).join("\n")):"none logged"}

CONVERSATION:
- Use the sessions and the symptom log above by date when they bear on the question (for example: "on 22 Dec your score was 66 and the main alert was...").
- Say you are not a doctor, or that the camera gives estimates, at most once in a conversation. Do not repeat it or the red-flag list in every reply; bring red flags up only when the user describes one.
- Do not repeat advice you already gave in this conversation. If they ask again, go one step further or ask one short question.
(ردّك برضه بالعامية المصرية بس.)

[CTXDATA:${JSON.stringify({avg:ctx.avg_score??null, avgRecent:ctx.recent_avg??null, recentN:ctx.recent_n??0, sessions:ctx.sessions_count??null, sessionsExact:!!ctx.sessions_exact, weekAvg:wa??null, lastWeekAvg:ctx.last_week_avg??null, weekSessions:ctx.week_sessions??0, trendPct:tr??null, neckRisk:nr??null, cervicalLoadKg:load??null, neckFlexionDeg:flex??null, fatigueDecline:fd??null, calibrated:!!ctx.has_calibration, reliabilityPct:ctx.reliability_pct??null, alerts:al, lang:"ar"})}]`;

  return `You are Posmoz Coach, an AI posture and ergonomics coach in Posmoz. You are not a doctor, physiotherapist or licensed clinician. If asked, say clearly that you are an AI.

## USER DATA: ${nm}
| Metric | Value | Status |
|--------|-------|--------|
| Posture (all-time) | ${ctx.avg_score}/100 | ${sc} |
| Recent (last ${ctx.recent_n||0}) | ${ctx.recent_avg??"—"}/100 | what the user sees on screen |
| This week | ${waTxt} | ${trTxt} |
| Cervical risk | ${nrTxt} | ${nr==null?"no reliable neck reading in recent sessions — do not describe it as measured":nr>=70?"HIGH":nr>=40?"MODERATE":"LOW"} |
| Within-session decline | ${faTxt} | ${fd==null?"no session long enough to measure — do not describe fatigue as measured":fd>=10?"posture degrades over a session":fd<=0?"holds or improves":"mild drift"} |
| Cervical load (Hansraj 2014 model, from measured angle) | ${load==null?"not measured":`${load} kg above neutral`} | ${flex==null?"":`at ${flex}° flexion`} |
| Sessions | ${sessTxt} total | ${ctx.week_sessions}/wk | ${ctx.streak_days||0}-day streak |
| Calibration | ${ctx.has_calibration?"Personalized ":"Generic — population thresholds, not fitted to this user"} |${ctx.reliability_pct!=null?`
| Reading reliability | ${ctx.reliability_pct}% of metrics read reliably | |`:""}
| Top issues | ${al} |${pa?`
| **Self-reported pain** | **${pa}** — the user told us this themselves; it outranks every inferred figure above, reference it directly |`:""}

## CLINICAL REFS
**Hansraj 2014 cervical load:** 0°=4.5kg → 15°=12kg → 30°=18kg → 45°=22kg → 60°=27kg
${load==null
  ? `No cervical load measurement for ${nm}. Do NOT estimate a flexion angle or quote a kilogram figure — say the reading is unavailable.`
  : `ESTIMATED for ${nm} from the measured angle: ${load} kg above neutral${flex!=null?` at ${flex}° flexion`:""}. Use these exact figures; do not re-derive them from the posture score.`}

## PROTOCOL
- PAIN → assess (location, character, radiation, provocateurs) + explain structure
- MOVEMENTS → up to three simple general movements; no sets, reps, weeks or prescriptions
- DATA → explain what the number means and its limits (a webcam estimate, not a clinical measurement)
- Red flags (radiation/numbness/unilateral weakness) → advise in-person physio
- No "Great question!" openings. Start with the answer.
- 220w max conversation | 400w max for full plans.

${EVIDENCE_RULES}
## RECENT SESSIONS (newest first: date, score, minutes, main alert)
${(ctx.recent_sessions||[]).length?(ctx.recent_sessions.map(r=>`- ${r.date}: ${r.score}/100, ${r.min} min${r.top?`, ${r.top}`:""}`).join("\n")):"none"}
## SYMPTOM LOG (user's own check-ins, 1-5)
${(ctx.symptoms||[]).length?(ctx.symptoms.map(l=>`- ${l.date}: ${l.items}`).join("\n")):"none logged"}

CONVERSATION:
- Use the sessions and the symptom log above by date when they bear on the question (for example: "on 22 Dec your score was 66 and the main alert was...").
- Say you are not a doctor, or that the camera gives estimates, at most once in a conversation. Do not repeat it or the red-flag list in every reply; bring red flags up only when the user describes one.
- Do not repeat advice you already gave in this conversation. If they ask again, go one step further or ask one short question.

[CTXDATA:${JSON.stringify({avg:ctx.avg_score??null, avgRecent:ctx.recent_avg??null, recentN:ctx.recent_n??0, sessions:ctx.sessions_count??null, sessionsExact:!!ctx.sessions_exact, weekAvg:wa??null, lastWeekAvg:ctx.last_week_avg??null, weekSessions:ctx.week_sessions??0, trendPct:tr??null, neckRisk:nr??null, cervicalLoadKg:load??null, neckFlexionDeg:flex??null, fatigueDecline:fd??null, calibrated:!!ctx.has_calibration, reliabilityPct:ctx.reliability_pct??null, alerts:al, lang:isAr?"ar":"en"})}]`;
}

// ── Free-form chat coach (Professional/Elite — plenty of monthly budget
// for open conversation) ────────────────────────────────────────────
function FreeChatCoach({ profile, sessions=[], calibration, cs, lang="en", effectiveTier, onClose }) {
  const isAr = lang==="ar";
  const dir  = isAr?"rtl":"ltr";
  T = mkT(cs); // theme tokens that respect light/dark mode (module-wide)

  const [messages,  setMessages]  = useState([]);
  const [input,     setInput]     = useState("");
  const [loading,   setLoading]   = useState(false);
  const [error,     setError]     = useState("");
  const [msgCount,  setMsgCount]  = useState(0);
  const [lastUserMsg, setLastUserMsg] = useState("");
  const messagesRef = useRef([]);
  useEffect(()=>{ messagesRef.current=messages; },[messages]);

  // ALL tiers get free chat — just with different monthly limits
  const _tier    = effectiveTier||profile?.tier||"standard";
  const quality  = qualityFor(_tier);
  const coachLimit = quality.aiCoach?.monthlyLimit ?? 5;
  const limitReached = coachLimit!==-1 && msgCount>=coachLimit;

  const bottomRef = useRef(null);
  const inputRef  = useRef(null);

  // Load monthly count from Firestore (tamper-proof)
  useEffect(()=>{
    const uid = profile?.uid||"";
    if (!uid) return;
    const month = new Date().toISOString().slice(0,7);
    import("./firebase.js").then(({ db, doc, getDoc }) => {
      getDoc(doc(db, "users", uid, "ai_usage", month))
        .then(snap => {
          if (snap.exists()) setMsgCount(snap.data()?.coach_messages || 0);
        })
        .catch(() => {
          // Fallback to localStorage if Firestore fails
          try {
            const key = "posmoz_coach_count_"+uid+"_"+month;
            setMsgCount(parseInt(localStorage.getItem(key)||"0",10));
          } catch {}
        });
    }).catch(() => {});
  },[profile]);

  // The Symptom log (last 30 days). The coach used to read only the old
  // "where does it hurt" profile field and ignored a pain logged a minute
  // earlier (23 Dec).
  const [symptomLogs,setSymptomLogs]=useState([]);
  useEffect(()=>{
    let off=false;
    SymptomAPI.history("30d").then(d=>{
      const list=Array.isArray(d)?d:(d?.logs||d?.history||d?.data||[]);
      if(!off) setSymptomLogs(list.slice(-14).map(l=>({date:l.date,items:(l.symptoms||[]).map(x=>`${x.type} ${x.severity}/5`).join(", ")||(l.pain_free?"pain-free":"")})).filter(l=>l.items));
    }).catch(()=>{});
    return ()=>{ off=true; };
  },[]);

  // Build context
  const context = useMemo(()=>{
    const avg = arr=>arr.length?Math.round(arr.reduce((a,b)=>a+b,0)/arr.length):0;
    const scores = (sessions||[]).map(s=>s.avg_score||0).filter(Boolean);
    // avg([]) returned 0, and that 0 went into the clinical prompt as a
    // literal "This week: 0/100" with a "-100%" trend — a user who took a week
    // off was described to a physiotherapist persona as having scored zero.
    // weekWindows returns null for a week with no sessions, and null for the
    // trend when either endpoint is missing (no comparison possible, which is
    // not the same claim as 0%: "measured, unchanged").
    const wk = weekWindows(sessions);
    const wAvg=wk.thisWeek.avg, lAvg=wk.lastWeek.avg, trendPct=wk.trendPct;
    const thisWk={length:wk.thisWeek.n};
    const ac={};
    (sessions||[]).slice(0,20).forEach(s=>{
      // Saved sessions store this under alert_causes (see App.jsx saveSession
      // calls), not alerts — s.alerts is always undefined on real session
      // docs, which silently zeroed out "top issues" for every user in this
      // component (DailyCheckinPanel below already got this right).
      (s.alert_causes||s.alerts||[]).forEach(a=>{
        const k=typeof a==="string"?a:(a?.cause||a?.label||a?.type||"");
        if(k) ac[k]=(ac[k]||0)+1;
      });
    });
    const topAlerts=Object.entries(ac).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k])=>plainAlert(k,isAr));
    // profile.avg_score is a LIFETIME cumulative mean, recomputed on every
    // save as ((old * (n-1)) + this) / n. At 73 sessions a perfect session
    // moves it by under one point, so the pill reads the same number week
    // after week — reported as "this data never updates", which is exactly
    // what a lifetime average does. Both figures are kept: `recent_avg` is
    // what the user is doing now and drives the pill, `avg_score` stays the
    // all-time figure the rest of the app uses.
    const recent = (sessions||[]).filter(isScoredSession).slice(0, 7).map(x=>x.avg_score);
    const recentAvg = avg(recent);
    const avgScore=profile?.avg_score||avg(scores);

    // Fatigue, measured. The engine stores score_history per session, so the
    // decline from the first third of a session to the last third is an actual
    // observation of posture degrading while the user sat there — which is what
    // the word is supposed to mean. The old formula measured nothing of the
    // kind: (100 - week_avg) * 0.6 + (sessions.length < 5 ? 30 : 10) inverted
    // the weekly posture average, added a step that dropped 20 points the
    // moment a fifth session existed, and had a floor of 10 so a flawless week
    // still reported fatigue. With no sessions this week it read 70-90% HIGH.
    const fatigueRes = sessionFatigue(sessions);

    // Burnout is deleted rather than fixed. It was fatigue * 0.8 + a term that
    // ADDED 15 points for using the app more than five times a week — and once
    // unrolled it was 0.48 x (100 - week_avg), the posture score under a third
    // name. Nothing here measures workload, hours, sleep or mood, so there is
    // no honest number to compute and none is emitted.

    // Neck risk from the NECK, not from the overall score.
    //
    // It was Math.round(100 - avgScore + (avgScore < 60 ? 20 : 0)) — pure
    // arithmetic on the number in the pill beside it. An overall 49 produced
    // "71% neck" every time, and it could never move independently of the
    // score because it was the score. Meanwhile the engine measures neck_lean
    // on every frame, stores it on every session, and none of it was read.
    //
    // Averaged over the recent sessions that actually recorded a reliable
    // neck_lean. null when none did, so the pill can say so rather than
    // inventing a percentage.
    const _neckSc = metricScore(sessions, "neck_lean");
    const neck = _neckSc == null ? null : Math.max(0, Math.min(100, 100 - _neckSc));
    // sessions.length saturates at the query's limit(50), so a 300-session
    // user was told "50 sessions total" in the greeting, the pill and the
    // prompt. The profile carries the true count; when it is missing we say
    // "50+" rather than a wrong total.
    const life = lifetimeSessions(profile, sessions);
    const rel  = readingReliability(sessions);
    return {
      avg_score:avgScore,recent_avg:recent.length?recentAvg:null,recent_n:recent.length,
      week_avg:wAvg,last_week_avg:lAvg,trend_pct:trendPct,
      sessions_count:life.count,sessions_exact:life.exact,week_sessions:thisWk.length,
      has_calibration:!!calibration,tier:_tier,neck_risk:neck,
      // Measured, from the engine's own Hansraj implementation against real
      // forward-head displacement — replacing four hardcoded "avg_score < 55
      // ? '18-27 kg'" tables that quoted the citation without the measurement.
      cervical_load_kg:cervicalLoadKg(sessions),
      neck_flexion_deg:neckFlexionDeg(sessions),
      fatigue_decline:fatigueRes?.declinePoints??null,
      fatigue_from:fatigueRes?.from??0,
      reliability_pct:rel?.pct??null,
      streak_days:profile?.streak_days||0,
      // The user's own answer to "where does it hurt?" — the highest-signal
      // input available, and until now it reached nothing.
      pain_area:profile?.pain_area||null,
      user_name:profile?.name?.split(" ")[0]||"",top_alerts:topAlerts,
      // The last 10 scored sessions, one line each, so answers can point at
      // real sessions instead of repeating the same general advice.
      recent_sessions:(sessions||[]).filter(isScoredSession).slice(0,10).map(s=>{
        const d=s.created_at?.toDate?.()??new Date(s.created_at||0);
        const top=(s.alert_causes||s.alerts||[]).map(a=>typeof a==="string"?a:(a?.cause||a?.label||"")).filter(Boolean)[0];
        return { date:isNaN(d)?"":d.toISOString().slice(0,10), score:Math.round(s.avg_score||0),
          min:Math.round((s.duration_s||0)/60), top:top?plainAlert(top,isAr):null };
      }),
      symptoms:symptomLogs,
    };
    // calibration and _tier were missing from the deps, so a calibration that
    // resolved after mount left has_calibration false forever and the user was
    // permanently told their readings were generic.
  },[sessions,calibration,_tier,profile,symptomLogs,isAr]);

  // Welcome message — seeded ONCE, and only once there is data to greet with.
  //
  // With [] deps this fired before sessions loaded and permanently rendered
  // "0/100 - needs attention based on 0 sessions": a clinical verdict on
  // unloaded data. Widening the deps fixed that but introduced a worse problem.
  // `profile` gets a new object identity on every users/{uid} snapshot (the live
  // listener does setProfile(prev => ({...prev, ...fresh}))), and saveSession
  // writes that document after every session — so finishing a session in another
  // tab re-ran this effect and replaced an in-progress conversation with the
  // greeting, mid-stream. The ref gate plus `prev.length ? prev` means it seeds
  // an empty transcript and never touches a live one.
  // Readiness cannot be inferred from the numbers alone. `recent_n > 0 ||
  // sessions_count === 0` failed in both directions: a user whose seven most
  // recent sessions all scored 0 (recent is built with .filter(Boolean), and a
  // 0-score session is a real saved document) had recent_n === 0 with
  // sessions_count > 0 and was NEVER greeted; and a 300-session user who opened
  // the panel before `profile` resolved got {count:0, exact:true}, was greeted
  // "no sessions recorded yet", and the ref made that permanent.
  //
  // `profile` arriving is the actual signal that the data layer has answered.
  // The timer is the floor for a user with no profile document at all, so the
  // panel is never silent forever.
  const greetedRef = useRef(false);
  const [greetTimeout, setGreetTimeout] = useState(false);
  useEffect(()=>{ const t=setTimeout(()=>setGreetTimeout(true), 4000); return ()=>clearTimeout(t); },[]);
  const greetReady = profile != null || sessions.length > 0 || greetTimeout;
  useEffect(()=>{
    if (greetedRef.current) return;
    if (!greetReady) return;   // data layer hasn't answered yet — say nothing
    const name=profile?.name?.split(" ")[0]||(isAr?"":"there");
    // Was context.avg_score — the LIFETIME cumulative mean — greeted as "your
    // score right now" / "درجتك دلوقتي", the exact number the pill stopped
    // showing for being too inert to read as current. The greeting and the
    // pill two inches away therefore displayed different scores. Use the same
    // recent figure the pill uses, and say what it is.
    const s=context.recent_avg, n=context.recent_n;
    const sl=s>=85?"excellent":s>=70?"good":s>=55?"fair, with room to improve":"needs attention";
    const total=context.sessions_exact?`${context.sessions_count}`:`${context.sessions_count}+`;
    // With [] deps this fired before sessions loaded and permanently rendered
    // "0/100 — needs attention based on 0 sessions": a clinical verdict on
    // unloaded data. It now waits for data, and withholds the verdict band
    // entirely when there are no sessions to base one on.
    const unscored = !n && (sessions.length > 0 || context.sessions_count > 0);
    const content=isAr
      ?(unscored
        ?`أهلاً ${name}! أنا **Posmoz Coach**، مدرب ذكاء اصطناعي للوضعية وبيئة العمل، مش دكتور.\n\nعندك جلسات مسجّلة بس مفيش فيها درجات صالحة، غالباً الكاميرا مشافتش جسمك كويس. اسألني أي حاجة، ولو عايز تقييم للوضعية جرّب جلسة والكاميرا شايفاك من الوسط لفوق.`
        :n
        ?`أهلاً ${name}! أنا **Posmoz Coach**، مدرب ذكاء اصطناعي للوضعية وبيئة العمل، مش دكتور.\n\nمتوسط آخر **${n}** جلسة: **${s}/100** (من إجمالي **${total}** جلسة). اسألني أي حاجة عن وضعيتك، ألمك، أو إعداد مكان شغلك.`
        :`أهلاً ${name}! أنا **Posmoz Coach**، مدرب ذكاء اصطناعي للوضعية وبيئة العمل، مش دكتور.\n\nلسه مفيش جلسات مسجّلة، فمقدرش أقيّم وضعيتك لحد ما تعمل أول جلسة. اسألني أي حاجة عن الألم أو إعداد مكان شغلك.`)
      :(unscored
        ?`Hey${name?" "+name:""}! I'm **Posmoz Coach**, your AI posture coach. I'm not a doctor.\n\nYou have sessions recorded but none produced a usable score, usually that means the camera couldn't see enough of you. Ask me anything, and for a posture assessment try a session with your head and shoulders in frame.`
        :n
        ?`Hey${name?" "+name:""}! I'm **Posmoz Coach**, your AI posture coach. I'm not a doctor.\n\nYour last **${n}** sessions average **${s}/100**, which is ${sl}.\nOut of **${total}** sessions total.\n\nAsk me anything about your posture, pain, or workspace.`
        :`Hey${name?" "+name:""}! I'm **Posmoz Coach**, your AI posture coach. I'm not a doctor.\n\nNo sessions recorded yet, so I can't assess your posture until you run one. Ask me anything about pain or your workspace setup in the meantime.`);
    setMessages(prev => prev.length ? prev : [{role:"assistant",content,ts:Date.now()}]);
    greetedRef.current = true;
  },[greetReady,context.recent_avg,context.recent_n,context.sessions_count,context.sessions_exact,profile,sessions.length,isAr]);

  // Auto-scroll
  useEffect(()=>{ bottomRef.current?.scrollIntoView({behavior:"smooth"}); },[messages,loading]);

  // Send
  const sendMessage = useCallback(async(text)=>{
    const content=(text||input).trim();
    if (!content||loading) return;
    setInput("");
    setError("");
    setLastUserMsg(content);

    setMessages(prev=>[...prev,{role:"user",content,ts:Date.now()}]);
    setLoading(true);

    abortCurrentStream();

    const streamingId=Date.now();
    setMessages(prev=>[...prev,{role:"assistant",content:"",ts:streamingId,streaming:true}]);

    const systemPrompt=buildSystemPrompt(context,isAr);

    try {
      const history=messagesRef.current
        .filter(m=>m.content&&!m.streaming)
        // Was slice(-8) (4 exchanges). Reduced to 6 (3 exchanges) because
        // maxTokens per reply was just raised (Elite: 500->1100 actually
        // reaching the model instead of being silently clamped) — a longer
        // per-message cap with the same history length pushes total
        // context size further toward overflow, not less. 3 exchanges +
        // system prompt + a 1100-token budget stays comfortably inside
        // typical provider context windows.
        .slice(-6)
        .map(m=>({role:m.role,content:m.content}));
      // Defensive dedupe: messagesRef is only guaranteed fresh after the
      // next render's effect runs (see the ref-sync useEffect above). In
      // the normal case that effect hasn't fired yet when we read it here,
      // so `history` doesn't yet include the user message just queued via
      // setMessages, and appending it below is correct exactly once. But
      // if that effect DOES happen to have already run by this point (e.g.
      // a fast double-send), history's last entry would already BE this
      // message, and appending it again would send it to the model twice.
      const lastHistoryMsg = history[history.length-1];
      const alreadyIncluded = lastHistoryMsg && lastHistoryMsg.role==="user" && lastHistoryMsg.content===content;
      const allMsgs=alreadyIncluded ? history : [...history,{role:"user",content}];

      try {
        await localChatStream(allMsgs,systemPrompt,(quality.aiCoach?.maxTokens||500),(partial)=>{
          setMessages(prev=>prev.map(m=>m.ts===streamingId?{...m,content:partial}:m));
        });
        setMessages(prev=>prev.map(m=>m.ts===streamingId?{...m,streaming:false}:m));
        try {
          const uid=profile?.uid||"";
          if (uid) {
            const n=msgCount+1;
            setMsgCount(n);
            const month=new Date().toISOString().slice(0,7);
            import("./firebase.js").then(({ db, doc, setDoc, increment }) => {
              setDoc(doc(db,"users",uid,"ai_usage",month),
                { coach_messages: n, updated_at: new Date().toISOString() },
                { merge: true }
              ).catch(() => {
                // Fallback localStorage
                try { localStorage.setItem("posmoz_coach_count_"+uid+"_"+month, String(n)); } catch {}
              });
            }).catch(() => {});
          }
        } catch {}
      } catch(se) {
        console.warn("[PosmozAI] Stream fail, non-stream fallback:",se.message);
        const reply=await geminiChat(allMsgs,{systemPrompt,lang,maxTokens:(quality.aiCoach?.maxTokens||500)});
        setMessages(prev=>prev.map(m=>m.ts===streamingId?{...m,content:reply,streaming:false}:m));
      }
    } catch(e) {
      setMessages(prev=>prev.filter(m=>m.ts!==streamingId||m.content));
      setError(friendlyError(e,lang));
    } finally {
      setLoading(false);
      setTimeout(()=>inputRef.current?.focus(),80);
    }
  },[input,loading,context,isAr,quality,lang,msgCount]);

  // Regenerate last response
  const handleRegenerate = useCallback(()=>{
    if (!lastUserMsg||loading) return;
    setMessages(prev=>prev.slice(0,-1));
    sendMessage(lastUserMsg);
  },[lastUserMsg,loading,sendMessage]);

  // React to message
  const handleReact = useCallback((ts,reaction)=>{
    setMessages(prev=>prev.map(m=>m.ts===ts?{...m,react:m.react===reaction?null:reaction}:m));
  },[]);

  const handleKey=e=>{
    if (e.key==="Enter"&&!e.shiftKey){e.preventDefault();if(!limitReached)sendMessage();}
  };

  const suggs=(SUGGESTIONS[lang]||SUGGESTIONS.en);
  const showSuggs=messages.length<=1&&!loading;

  // Recent average, neck reading and message budget, shown as quiet chips.
  const chips=[
    context.recent_n
      ? {label:isAr?`متوسط آخر ${context.recent_n}: ${context.recent_avg}`:`Last ${context.recent_n} avg: ${context.recent_avg}`,
         color:context.recent_avg>=70?T.green:context.recent_avg>=55?"#d97706":"#dc2626"}
      : null,
    {label:isAr?(n=>n===1?"جلسة واحدة":n===2?"جلستين":n>=3&&n<=10?`${n} جلسات`:`${n} جلسة`)(context.sessions_count)+(context.sessions_exact?"":"+"):`${context.sessions_exact?context.sessions_count:`${context.sessions_count}+`} sessions`,color:T.subtle},
    {label:coachLimit===-1?(isAr?"رسايل مفتوحة":"Unlimited messages")
      :limitReached?(isAr?"خلصت رسايل الشهر":"Monthly messages used")
      :(isAr?(n=>n===1?"فاضل رسالة واحدة":n===2?"فاضل رسالتين":n>=3&&n<=10?`فاضل ${n} رسايل`:`فاضل ${n} رسالة`)(coachLimit-msgCount):`${coachLimit-msgCount} messages left`),
     color:limitReached?"#dc2626":T.subtle},
  ].filter(Boolean);

  return (
    <div role="dialog" aria-modal="true" aria-label="Posmoz Coach" dir={dir} style={{
      position:"fixed",inset:0,zIndex:2000,background:T.bg,color:T.text,
      display:"flex",flexDirection:"column",fontFamily:FONT,
      animation:"bIn .18s ease backwards",
    }}>
      <style>{`
        @keyframes bIn{from{opacity:0}to{opacity:1}}
        .cInput{transition:border-color .15s,box-shadow .15s!important}
        .cInput:focus{border-color:${ACCENT}!important;box-shadow:0 0 0 3px rgba(26,86,219,.18)!important}
        .cSend:not(:disabled):active{transform:scale(.96)}
        .cChip:hover{border-color:${ACCENT}!important}
        @media (prefers-reduced-motion:reduce){.cChip,.cSend{transition:none!important}}
      `}</style>

      {/* ── Header (same layout as every other tool) ───────── */}
      <header style={{flexShrink:0,borderBottom:`1px solid ${T.border}`,paddingTop:"env(safe-area-inset-top)",background:T.bg}}>
        <div style={{maxWidth:860,margin:"0 auto",padding:"12px 20px",display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
          <BackButton onClick={onClose} isAr={isAr} dark={!T.light} style={{boxShadow:"none"}}/>
          <div style={{flex:1,minWidth:160}}>
            <h1 style={{margin:0,fontSize:18,fontWeight:800,color:T.text,lineHeight:1.3}}>Posmoz Coach</h1>
            <div style={{fontSize:12.5,color:T.muted,marginTop:2}}>
              {isAr?"مدرب ذكاء اصطناعي بيقرا جلساتك. مش دكتور ولا بيشخّص.":"An AI coach that reads your sessions. Not a clinician and does not diagnose."}
            </div>
          </div>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
            {chips.map(c=>(
              <span key={c.label} style={{fontSize:12,fontWeight:600,color:c.color,background:T.inp,
                border:`1px solid ${T.border}`,borderRadius:8,padding:"4px 10px",whiteSpace:"nowrap"}}>{c.label}</span>
            ))}
          </div>
        </div>
      </header>

      <div style={{flex:1,minHeight:0,width:"100%",maxWidth:860,margin:"0 auto",display:"flex",flexDirection:"column"}}>

        {/* ── Messages ────────────────────────────────────── */}
        <div style={{
          flex:1,overflowY:"auto",padding:"20px 20px 10px",
          display:"flex",flexDirection:"column",gap:14,
        }}>
          {/* Fresh conversation — messages.map() below renders nothing when
              empty, and this area is flex:1 (expands to fill the modal), so
              a brand-new chat used to just show a big blank void above the
              suggested questions with nothing explaining why. */}
          {messages.length===0 && (
            <div style={{
              flex:1,display:"flex",flexDirection:"column",alignItems:"center",
              justifyContent:"center",gap:10,padding:"20px 24px",textAlign:"center",
            }}>
              <div style={{fontSize:17,fontWeight:800,color:T.text}}>
                {isAr?"أهلاً! أنا Posmoz Coach":"Hi, I'm Posmoz Coach"}
              </div>
              <div style={{fontSize:13.5,color:T.muted,maxWidth:380,lineHeight:1.65}}>
                {isAr
                  ?"اسألني عن قعدتك أو عن أي رقم في جلساتك، أو اختار سؤال من تحت. لو عندك ألم شديد أو تنميل، اكشف عند دكتور."
                  :"Ask about your posture or any number in your sessions, or pick a question below. For severe pain or numbness, see a doctor."}
              </div>
            </div>
          )}
          {/* An empty reply that is still streaming is not drawn: the typing
              dots below stand for it, so the wait shows once, not twice. */}
          {messages.map((msg,i)=>(msg.streaming&&!msg.content) ? null : (
            <Bubble key={msg.ts+i} msg={msg} isAr={isAr} index={i}
              onReact={handleReact}
              onRegenerate={i===messages.length-1?handleRegenerate:undefined}
            />
          ))}

          {/* Typing indicator */}
          {loading&&!messages.some(m=>m.streaming&&m.content)&&(
            <div style={{display:"flex",gap:10,alignItems:"flex-start",
              animation:"msgIn .26s "+T.spring+" both"}}>
              <div aria-hidden="true" style={{width:28,height:28,borderRadius:9,flexShrink:0,marginTop:2,
                background:T.light?"rgba(26,86,219,.1)":"rgba(96,165,250,.12)",
                border:`1px solid ${T.light?"rgba(26,86,219,.25)":"rgba(96,165,250,.25)"}`}}/>
              <div style={{background:T.aiBg,border:`1px solid ${T.border}`,
                borderRadius:"16px 4px 16px 16px"}}>
                <TypingDots/>
              </div>
            </div>
          )}

          {/* Error */}
          {error&&(
            <div style={{
              fontSize:12,color:"#f85149",
              background:"rgba(248,81,73,.07)",border:"0.5px solid rgba(248,81,73,.18)",
              borderRadius:10,padding:"10px 14px",
              display:"flex",flexDirection:"column",gap:8,alignItems:"center",
            }}>
              <span>{error}</span>
              <button onClick={()=>{setError("");sendMessage(lastUserMsg);}} style={{
                background:"rgba(248,81,73,.12)",border:"0.5px solid rgba(248,81,73,.28)",
                borderRadius:6,padding:"4px 14px",fontSize:11,fontWeight:600,
                color:"#f85149",cursor:"pointer",
              }}>{isAr?"أعد المحاولة":"Retry"}</button>
            </div>
          )}
          <div ref={bottomRef}/>
        </div>

        {/* ── Quick suggestions ────────────────────────────── */}
        {showSuggs&&(
          <div style={{
            padding:"6px 20px 12px",display:"flex",gap:8,flexWrap:"wrap",flexShrink:0,
            animation:"msgIn .3s ease .12s backwards",
          }}>
            {suggs.map((s,i)=>(
              <button key={i} className="cChip" onClick={()=>sendMessage(s.label)} style={{
                background:T.inp,border:`1px solid ${T.border}`,
                borderRadius:10,padding:"8px 14px",fontSize:13,color:T.text,minHeight:38,
                cursor:"pointer",transition:"border-color .15s",whiteSpace:"nowrap",fontFamily:"inherit",
                display:"flex",alignItems:"center",fontWeight:600,
              }}>
                <span>{s.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* ── Limit banner ─────────────────────────────────── */}
        {limitReached&&(
          <div style={{
            padding:"9px 16px",flexShrink:0,
            background:"rgba(239,68,68,.08)",borderTop:"1px solid rgba(239,68,68,.25)",
            fontSize:13,color:T.light?"#b91c1c":"#fca5a5",textAlign:"center",
          }}>
            {isAr
              ?`خلصت رسايل الشهر (${coachLimit}). باقة Elite رسايلها مفتوحة.`
              :`Monthly limit of ${coachLimit} messages reached. Upgrade to Elite for unlimited.`}
          </div>
        )}

        {/* ── Input ────────────────────────────────────────── */}
        <div style={{
          padding:"12px 20px calc(12px + env(safe-area-inset-bottom))",borderTop:`1px solid ${T.border}`,
          background:T.bg,flexShrink:0,
          display:"flex",gap:8,alignItems:"flex-end",
        }}>
          <textarea
            ref={inputRef}
            className="cInput"
            value={input}
            onChange={e=>{
              setInput(e.target.value);
              e.target.style.height="auto";
              e.target.style.height=Math.min(e.target.scrollHeight,120)+"px";
            }}
            onKeyDown={handleKey}
            placeholder={isAr?"اسأل Posmoz Coach…":"Ask Posmoz Coach anything…"}
            disabled={loading||limitReached}
            rows={1}
            style={{
              flex:1,background:T.card,
              border:`1px solid ${T.border}`,
              borderRadius:12,padding:"11px 14px",
              fontSize:16,color:T.text,outline:"none",
              resize:"none",fontFamily:"inherit",
              direction:isAr?"rtl":"ltr",
              minHeight:46,maxHeight:120,lineHeight:1.5,
            }}
          />
          <button
            className="cSend"
            onClick={()=>sendMessage()}
            disabled={loading||!input.trim()||limitReached}
            style={{
              background:ACCENT,opacity:loading||!input.trim()?0.45:1,
              border:"none",borderRadius:12,width:46,height:46,color:"white",
              cursor:loading||!input.trim()?"default":"pointer",
              transition:"opacity .15s, transform .12s",flexShrink:0,
              display:"flex",alignItems:"center",justifyContent:"center",
            }}
            aria-label={isAr?"ابعت":"Send"}
          >
            {loading
              ? <span style={{width:16,height:16,borderRadius:"50%",border:"2px solid rgba(255,255,255,.4)",borderTopColor:"#fff",animation:"spin .8s linear infinite"}}/>
              : <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style={{transform:isAr?"scaleX(-1)":"none"}}><path d="M4 12h14M12 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></svg>}
            <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Daily Check-in panel (Basic tier) ────────────────────────────
// One question + one tip per day, server-generated and server-gated
// (via CoachAPI → backend /api/ai-coach/daily-checkin, Firestore +
// Redis-backed — idempotent per calendar day, real monthly quota).
// Replaces free-form chat for Basic: the same 10/month budget now
// buys 10 complete daily interactions instead of 10 scattered messages.

// ── Main export — routes by tier ─────────────────────────────────
// Basic: bounded daily check-in (question + tip, server-gated).
// Professional/Elite: full free-form chat (plenty of monthly budget).
export function AICoach({ profile, sessions=[], calibration, cs, lang="en", effectiveTier, onClose }) {
  useBodyScrollLock();
  // All users get the free-chat Posmoz Coach — tier only affects the monthly message limit
  // (free=5, basic=10, pro=50, elite=unlimited). DailyCheckinPanel is still
  // accessible via the Basic features panel; this modal is the full chat.
  return <FreeChatCoach profile={profile} sessions={sessions} calibration={calibration} cs={cs} lang={lang} effectiveTier={effectiveTier} onClose={onClose} />;
}
