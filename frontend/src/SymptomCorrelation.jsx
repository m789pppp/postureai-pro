/**
 * Posmoz — Symptom log.
 *
 * A daily check-in (what hurt today and how much, 1-5, or "nothing hurts
 * today"), a strip of the last 14 days, the history as a day grid per symptom
 * and as a list, and a plain comparison: the average posture score on days a
 * symptom was logged at 3 or more against the other days with sessions.
 * The comparison runs on the server (/api/analytics/symptom-correlation,
 * a mean difference over 90 days, at least 3 days per symptom); it is shown
 * as an observation about this person's own data, never as a cause or a
 * diagnosis.
 *
 * Day keys are UTC, the same clock as sessions (see SymptomAPI.log).
 * Built on ui/PanelKit.jsx like the other sidebar tools.
 */
import { useState, useEffect, useCallback, useMemo } from "react";
import { Brain, Eye, Hand, Bone, PersonStanding, Smile, Check } from "lucide-react";
import { SymptomAPI } from "./services/api.js";
import { PanelShell, Card, Segmented, Button, Note, Skeleton, themeOf, isLight, ACCENT, ACCENT_SOFT } from "./ui/PanelKit.jsx";

export const SYMPTOMS = [
  { type: "neck_pain",     en: "Neck pain",     ar: "ألم في الرقبة",  Icon: PersonStanding },
  { type: "back_pain",     en: "Back pain",     ar: "ألم في الظهر",   Icon: Bone },
  { type: "shoulder_pain", en: "Shoulder pain", ar: "ألم في الكتف",   Icon: PersonStanding },
  { type: "headache",      en: "Headache",      ar: "صداع",           Icon: Brain },
  { type: "eye_strain",    en: "Eye strain",    ar: "إجهاد في العين", Icon: Eye },
  { type: "wrist_pain",    en: "Wrist pain",    ar: "ألم في المعصم",  Icon: Hand },
];

export const SEVERITY = [
  { n: 1, en: "Very mild", ar: "خفيف جدًا" },
  { n: 2, en: "Mild",      ar: "خفيف" },
  { n: 3, en: "Moderate",  ar: "متوسط" },
  { n: 4, en: "Strong",    ar: "قوي" },
  { n: 5, en: "Severe",    ar: "شديد" },
];

// One colour per level, the same in light and dark: green for barely there,
// red for severe. Used on the picker, the day strip and the history grid.
const SEV_COLOR = ["#84cc16", "#eab308", "#f59e0b", "#f97316", "#ef4444"];
const PAIN_FREE_COLOR = "#10b981";

const CAUSE_LABEL = {
  neck:    { en: "neck lean",       ar: "ميل الرقبة" },
  yaw:     { en: "head turned",     ar: "لف الراس" },
  dist:    { en: "screen distance", ar: "المسافة من الشاشة" },
  posture: { en: "general posture", ar: "القعدة عمومًا" },
};

const symName = (type, isAr) => {
  const d = SYMPTOMS.find((s) => s.type === type);
  return d ? (isAr ? d.ar : d.en) : type;
};

const fmtDay = (day, isAr, opts = { weekday: "long", day: "numeric", month: "long" }) => {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { timeZone: "UTC", ...opts });
};

/** The last n UTC days as YYYY-MM-DD, oldest first. */
const lastDays = (n) => {
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
};

// Arabic counted noun for days: 1 and 2 have their own forms, 3-10 plural,
// 11 and above singular.
const arDays = (n) => (n === 1 ? "يوم واحد" : n === 2 ? "يومين" : n >= 3 && n <= 10 ? `${n} أيام` : `${n} يوم`);

const normLogs = (d) => (Array.isArray(d) ? d : (d?.logs || d?.history || d?.data || []));

function SeverityScale({ cs, value, onChange, isAr }) {
  return (
    <div>
      <div role="radiogroup" aria-label={isAr ? "الشدة من 1 إلى 5" : "Severity from 1 to 5"}
        style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 4 }}>
        {SEVERITY.map((s) => {
          const on = s.n === value;
          const filled = s.n <= value;
          return (
            <button key={s.n} type="button" role="radio" aria-checked={on} aria-label={`${s.n} ${isAr ? s.ar : s.en}`} className="pk-btn"
              onClick={(e) => { e.stopPropagation(); onChange(s.n); }}
              style={{ height: 34, borderRadius: 8, cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 700,
                border: `1px solid ${on ? SEV_COLOR[s.n - 1] : cs.border}`,
                background: filled ? SEV_COLOR[s.n - 1] : cs.inp, color: filled ? "#fff" : cs.muted,
                opacity: filled && !on ? 0.55 : 1 }}>
              <bdi>{s.n}</bdi>
            </button>
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: cs.muted, marginTop: 6 }}>
        <span>{isAr ? "خفيف جدًا" : "Very mild"}</span>
        <span style={{ fontWeight: 700, color: SEV_COLOR[value - 1] }}>{isAr ? SEVERITY[value - 1].ar : SEVERITY[value - 1].en}</span>
        <span>{isAr ? "شديد" : "Severe"}</span>
      </div>
    </div>
  );
}

function SeverityDots({ cs, n }) {
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", gap: 3 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} style={{ width: 8, height: 8, borderRadius: 2, background: i <= n ? SEV_COLOR[n - 1] : cs.inpB || cs.border }} />
      ))}
    </span>
  );
}

/** Colour of one day: the worst severity logged, green for a pain-free day, empty if not logged. */
function dayColor(log, cs, type) {
  if (!log) return null;
  const list = type ? (log.symptoms || []).filter((s) => s.type === type) : (log.symptoms || []);
  if (!list.length) return (!type && log.pain_free) ? PAIN_FREE_COLOR : (type ? null : cs.border);
  const max = Math.max(...list.map((s) => Number(s.severity) || 0));
  return SEV_COLOR[Math.max(1, Math.min(5, max)) - 1];
}

function DayCell({ cs, color, title, size = 22, today }) {
  return (
    <span title={title} aria-label={title}
      style={{ width: size, height: size, borderRadius: 6, flexShrink: 0, display: "inline-block",
        background: color || "transparent", border: `1px ${color ? "solid" : "dashed"} ${color || cs.border}`,
        boxShadow: today ? `0 0 0 2px ${cs.bg}, 0 0 0 3.5px ${ACCENT}` : "none" }} />
  );
}

function Legend({ cs, isAr }) {
  const item = (c, label, dashed) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 12, height: 12, borderRadius: 3, background: dashed ? "transparent" : c, border: `1px ${dashed ? "dashed" : "solid"} ${c}` }} />
      {label}
    </span>
  );
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, color: cs.muted }}>
      {item(PAIN_FREE_COLOR, isAr ? "مفيش ألم" : "No pain")}
      {item(SEV_COLOR[0], isAr ? "خفيف" : "Mild")}
      {item(SEV_COLOR[2], isAr ? "متوسط" : "Moderate")}
      {item(SEV_COLOR[4], isAr ? "شديد" : "Severe")}
      {item(cs.border, isAr ? "ماتسجلش" : "Not logged", true)}
    </div>
  );
}

export function SymptomCorrelation({ cs: csIn, lang = "en", onClose }) {
  const cs = themeOf(csIn);
  const isAr = lang === "ar";
  const [tab, setTab] = useState("checkin");
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.innerWidth >= 980);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= 980);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  const [selected, setSelected] = useState({});
  const [painFree, setPainFree] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedToday, setSavedToday] = useState(null);
  const [saveError, setSaveError] = useState("");

  const [insights, setInsights] = useState(null);
  const [note, setNote] = useState("");
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState("");

  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [period, setPeriod] = useState("30d");

  // The last 30 days feed the 14-day strip beside today's check-in, and tell
  // us whether today is already logged.
  const [recent, setRecent] = useState(null);
  const loadRecent = useCallback(async () => {
    try { setRecent(normLogs(await SymptomAPI.history("30d"))); } catch { setRecent([]); }
  }, []);
  useEffect(() => { loadRecent(); }, [loadRecent]);

  // Days per symptom at 3 or more (what the comparison needs), last 30 days.
  const progress = useMemo(() => {
    const days = {};
    (recent || []).forEach((l) => (l.symptoms || []).forEach((sym) => {
      if ((Number(sym.severity) || 0) >= 3) (days[sym.type] ||= new Set()).add(l.date);
    }));
    return Object.entries(days).map(([type, set]) => ({ type, days: set.size })).sort((a, b) => b.days - a.days);
  }, [recent]);

  const todayKey = lastDays(1)[0];
  const byDay = useMemo(() => Object.fromEntries((recent || []).map((l) => [l.date, l])), [recent]);
  const todayLog = byDay[todayKey];

  const toggle = (type) => {
    setPainFree(false);
    setSelected((p) => {
      const n = { ...p };
      if (n[type]) delete n[type]; else n[type] = 3;
      return n;
    });
  };
  const chosen = Object.keys(selected).length;

  const startEdit = (log) => {
    const sel = {};
    (log?.symptoms || []).forEach((s) => { sel[s.type] = s.severity; });
    setSelected(sel);
    setPainFree(!!log?.pain_free);
    setNotes(log?.notes || "");
    setSavedToday(null);
    setEditing(true);
  };

  const submit = async () => {
    const symptoms = painFree ? [] : Object.entries(selected).map(([type, severity]) => ({ type, severity }));
    if (!symptoms.length && !painFree) return;
    setSaving(true);
    try {
      await SymptomAPI.log({ symptoms, pain_free: painFree, notes: notes.trim() });
      setSavedToday({ date: todayKey, symptoms, pain_free: painFree, notes: notes.trim() });
      setEditing(false);
      setSaveError("");
      setHistory(null);
      loadRecent();
    } catch (e) {
      console.warn("[SymptomLog] save failed:", e?.message || e);
      setSaveError(isAr ? "ماتحفظش التسجيل. اتأكد من النت وجرّب تاني." : "The check-in was not saved. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const loadInsights = useCallback(async () => {
    setLoadingInsights(true);
    try {
      const d = await SymptomAPI.correlation("90d");
      const list = Array.isArray(d) ? d : (d?.insights || []);
      setInsights(list);
      setNote(d?.note || "");
      setInsightsError("");
    } catch (e) {
      console.warn("[SymptomLog] insights failed:", e?.message || e);
      setInsights([]);
      setInsightsError(/network|fetch|timeout|abort/i.test(e?.message || "")
        ? (isAr ? "مش قادرين نوصل للسيرفر. اتأكد من النت وجرّب تاني." : "Can't reach the server. Check your connection and try again.")
        : (isAr ? "حصلت مشكلة عندنا في تحميل المقارنة، مش عندك." : "Something went wrong on our side loading this, not on yours."));
    } finally {
      setLoadingInsights(false);
    }
  }, [isAr]);

  const loadHistory = useCallback(async (p) => {
    setLoadingHistory(true);
    try {
      setHistory(normLogs(await SymptomAPI.history(p)));
      setHistoryError("");
    } catch {
      setHistory([]);
      setHistoryError(isAr ? "مش قادرين نحمّل السجل دلوقتي." : "Couldn't load your history right now.");
    } finally {
      setLoadingHistory(false);
    }
  }, [isAr]);

  useEffect(() => { if (tab === "insights") loadInsights(); }, [tab, loadInsights]);
  useEffect(() => { if (tab === "history") loadHistory(period); }, [tab, period, loadHistory]);

  const tabs = [
    { id: "checkin", label: isAr ? "تسجيل النهارده" : "Today" },
    { id: "history", label: isAr ? "السجل" : "History" },
    { id: "insights", label: isAr ? "الربط بالقعدة" : "Link to posture" },
  ];

  const shown = savedToday || (!editing && todayLog ? todayLog : null);

  // ── Last 14 days, beside the check-in ─────────────────────────────
  const days14 = lastDays(14);
  const logged14 = days14.filter((d) => byDay[d]).length;
  const counts = {};
  (recent || []).forEach((l) => (l.symptoms || []).forEach((s) => { counts[s.type] = (counts[s.type] || 0) + 1; }));
  const topType = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];

  const recentCard = (
    <Card cs={cs} title={isAr ? "آخر 14 يوم" : "Last 14 days"}
      sub={isAr ? "كل مربع يوم، ولونه أشد ألم اتسجل فيه." : "Each square is a day, coloured by the strongest pain logged."}>
      {recent == null ? <Skeleton cs={cs} heights={[30, 60]} /> : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6, justifyItems: "center" }}>
            {days14.map((d) => (
              <div key={d} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <DayCell cs={cs} color={dayColor(byDay[d], cs)} today={d === todayKey} size={26}
                  title={`${fmtDay(d, isAr)}: ${byDay[d] ? (byDay[d].pain_free ? (isAr ? "مفيش ألم" : "no pain") : (byDay[d].symptoms || []).map((s) => `${symName(s.type, isAr)} ${s.severity}/5`).join("، ")) : (isAr ? "ماتسجلش" : "not logged")}`} />
                <span style={{ fontSize: 10.5, color: cs.muted }}><bdi>{fmtDay(d, isAr, { day: "numeric" })}</bdi></span>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 14 }}><Legend cs={cs} isAr={isAr} /></div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 16 }}>
            <div style={{ background: cs.inp, borderRadius: 10, padding: "10px 12px" }}>
              <div style={{ fontSize: 12, color: cs.muted }}>{isAr ? "أيام اتسجلت" : "Days logged"}</div>
              <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}><bdi>{logged14}/14</bdi></div>
            </div>
            <div style={{ background: cs.inp, borderRadius: 10, padding: "10px 12px", minWidth: 0 }}>
              <div style={{ fontSize: 12, color: cs.muted }}>{isAr ? "الأكتر تكرارًا (30 يوم)" : "Most often (30 days)"}</div>
              <div style={{ fontSize: 14.5, fontWeight: 800, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {topType ? symName(topType[0], isAr) : "—"}
              </div>
            </div>
          </div>
        </>
      )}
    </Card>
  );

  // ── Today's check-in ──────────────────────────────────────────────
  const checkinBody = shown ? (
    <Card cs={cs} title={isAr ? "تسجيل النهارده محفوظ" : "Today's check-in is saved"}
      sub={isAr ? "لو حسيت بحاجة تانية النهارده عدّل التسجيل، والجديد هياخد مكان القديم." : "If something changes today, edit it and the new check-in replaces this one."}>
      {shown.pain_free || !(shown.symptoms || []).length ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, fontWeight: 600, color: PAIN_FREE_COLOR }}>
          <Smile size={20} strokeWidth={1.8} /> {isAr ? "مفيش ألم النهارده" : "No pain today"}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {shown.symptoms.map((s) => (
            <div key={s.type} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14 }}>
              <span style={{ flex: 1 }}>{symName(s.type, isAr)}</span>
              <SeverityDots cs={cs} n={s.severity} />
              <span style={{ color: SEV_COLOR[s.severity - 1], fontWeight: 700, minWidth: 78, textAlign: "end" }}>{isAr ? SEVERITY[s.severity - 1].ar : SEVERITY[s.severity - 1].en}</span>
            </div>
          ))}
        </div>
      )}
      {shown.notes && <div style={{ fontSize: 13, color: cs.muted, marginTop: 12, lineHeight: 1.6 }}>{shown.notes}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
        <Button cs={cs} onClick={() => startEdit(shown)}>{isAr ? "عدّل التسجيل" : "Edit check-in"}</Button>
        <Button cs={cs} onClick={() => setTab("insights")}>{isAr ? "شوف الربط بالقعدة" : "See the link to posture"}</Button>
      </div>
    </Card>
  ) : (
    <>
      <Card cs={cs} title={isAr ? "حاسس بإيه النهارده؟" : "How do you feel today?"}
        sub={isAr ? "اختار اللي بيوجعك وحدد قد إيه، أو سجّل إن مفيش حاجة بتوجعك. الأيام الكويسة مهمة للمقارنة برضه." : "Pick what hurts and how much, or log that nothing hurts. Good days matter for the comparison too."}>
        <div className="pk-stagger" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 8 }}>
          {SYMPTOMS.map((s) => {
            const on = s.type in selected;
            const sev = selected[s.type];
            return (
              <div key={s.type} style={{ border: `1px solid ${on ? SEV_COLOR[sev - 1] : cs.border}`, background: on ? ACCENT_SOFT : "transparent",
                borderRadius: 12, transition: "border-color .15s ease, background .15s ease", alignSelf: "start" }}>
                <button type="button" className="pk-btn" aria-pressed={on} onClick={() => toggle(s.type)}
                  style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, minHeight: 50, padding: "10px 14px",
                    background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", color: cs.text, textAlign: "start" }}>
                  <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 8, flexShrink: 0, display: "grid", placeItems: "center",
                    background: on ? SEV_COLOR[sev - 1] : cs.inp, color: on ? "#fff" : cs.muted }}>
                    {on ? <Check size={16} strokeWidth={2.6} /> : <s.Icon size={16} strokeWidth={1.8} />}
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 600, flex: 1 }}>{isAr ? s.ar : s.en}</span>
                </button>
                {on && (
                  <div style={{ padding: "0 14px 12px" }}>
                    <SeverityScale cs={cs} isAr={isAr} value={sev} onChange={(n) => setSelected((p) => ({ ...p, [s.type]: n }))} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button type="button" className="pk-btn" aria-pressed={painFree}
          onClick={() => { setPainFree((v) => !v); setSelected({}); }}
          style={{ marginTop: 10, width: "100%", display: "flex", alignItems: "center", gap: 10, minHeight: 48, padding: "10px 14px",
            borderRadius: 12, cursor: "pointer", fontFamily: "inherit", textAlign: "start",
            border: `1px solid ${painFree ? PAIN_FREE_COLOR : cs.border}`, background: painFree ? "rgba(16,185,129,.12)" : "transparent", color: cs.text }}>
          <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 8, display: "grid", placeItems: "center",
            background: painFree ? PAIN_FREE_COLOR : cs.inp, color: painFree ? "#fff" : cs.muted }}>
            {painFree ? <Check size={16} strokeWidth={2.6} /> : <Smile size={16} strokeWidth={1.8} />}
          </span>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{isAr ? "مفيش حاجة بتوجعني النهارده" : "Nothing hurts today"}</span>
        </button>

        <label style={{ display: "block", marginTop: 14 }}>
          <span style={{ fontSize: 12.5, color: cs.muted, fontWeight: 600 }}>{isAr ? "ملاحظة (اختياري)" : "Note (optional)"}</span>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 500))} rows={2}
            placeholder={isAr ? "مثلًا: قعدت 6 ساعات من غير بريك" : "For example: sat 6 hours without a break"}
            style={{ marginTop: 6, width: "100%", boxSizing: "border-box", resize: "vertical", padding: "10px 12px", borderRadius: 10,
              border: `1px solid ${cs.border}`, background: cs.inp, color: cs.text, fontFamily: "inherit", fontSize: 13.5, outline: "none" }} />
        </label>
      </Card>
      {saveError && <Note cs={cs} tone="error">{saveError}</Note>}
      <Button cs={cs} kind="primary" style={{ width: "100%", minHeight: 46 }} disabled={saving || (!chosen && !painFree)} onClick={submit}>
        {saving ? (isAr ? "بيتحفظ…" : "Saving…")
          : painFree ? (isAr ? "احفظ: مفيش ألم النهارده" : "Save: no pain today")
          : chosen ? (isAr ? `احفظ تسجيل النهارده (${chosen})` : `Save today's check-in (${chosen})`)
          : (isAr ? "اختار عرض أو «مفيش حاجة بتوجعني»" : "Pick a symptom or \"Nothing hurts today\"")}
      </Button>
      <div style={{ fontSize: 12.5, color: cs.muted, lineHeight: 1.6 }}>
        {isAr
          ? "لو الألم شديد، أو معاه تنميل أو ضعف في الدراع، أو مش بيروح بالراحة، اكشف عند دكتور أو أخصائي علاج طبيعي."
          : "If the pain is severe, comes with numbness or arm weakness, or does not ease with rest, see a doctor or physiotherapist."}
      </div>
    </>
  );

  // ── History: a day grid per symptom, then the list ───────────────
  const periodDays = { "7d": 7, "30d": 30, "90d": 90 }[period];
  const gridDays = lastDays(periodDays);
  const histByDay = Object.fromEntries((history || []).map((l) => [l.date, l]));
  const histTypes = SYMPTOMS.filter((s) => (history || []).some((l) => (l.symptoms || []).some((x) => x.type === s.type)));
  const cell = periodDays === 90 ? 10 : periodDays === 30 ? 16 : 26;

  return (
    <PanelShell cs={cs} isAr={isAr} onBack={onClose} width={1080}
      title={isAr ? "سجل الأعراض" : "Symptom log"}
      subtitle={isAr ? "سجّل اللي بيوجعك كل يوم، ونقارنه بنتايج جلساتك" : "Log what hurts each day and compare it with your sessions"}>

      <div style={{ maxWidth: 520, width: "100%" }}>
        <Segmented cs={cs} value={tab} onChange={setTab} options={tabs} ariaLabel={isAr ? "الأقسام" : "Sections"} full />
      </div>

      {tab === "checkin" && (
        <div style={{ display: "grid", gridTemplateColumns: wide ? "minmax(0,1.55fr) minmax(0,1fr)" : "minmax(0,1fr)", gap: 16, alignItems: "start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>{checkinBody}</div>
          {recentCard}
        </div>
      )}

      {tab === "history" && (
        <>
          <div style={{ maxWidth: 360, width: "100%" }}>
            <Segmented cs={cs} value={period} onChange={setPeriod} ariaLabel={isAr ? "الفترة" : "Period"}
              options={[{ id: "7d", label: isAr ? "7 أيام" : "7 days" }, { id: "30d", label: isAr ? "30 يوم" : "30 days" }, { id: "90d", label: isAr ? "90 يوم" : "90 days" }]} />
          </div>
          {loadingHistory ? <Skeleton cs={cs} heights={[140, 72, 72]} />
            : historyError ? <Note cs={cs} tone="error" action={<Button cs={cs} onClick={() => loadHistory(period)}>{isAr ? "جرّب تاني" : "Try again"}</Button>}>{historyError}</Note>
            : !history?.length ? <Note cs={cs} action={<Button cs={cs} onClick={() => setTab("checkin")}>{isAr ? "سجّل النهارده" : "Log today"}</Button>}>{isAr ? "مفيش تسجيلات في الفترة دي." : "No check-ins in this period."}</Note>
            : (
              <>
                <Card cs={cs} title={isAr ? "كل عرض يوم بيوم" : "Each symptom, day by day"}
                  sub={isAr ? "الصف الأول كل الأيام، وبعده صف لكل عرض. الأقدم في البداية." : "The first row is every day, then one row per symptom. Oldest first."}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, overflowX: "auto" }}>
                    {[{ type: null, label: isAr ? "كل الأيام" : "All days" }, ...histTypes.map((s) => ({ type: s.type, label: isAr ? s.ar : s.en }))].map((row) => (
                      <div key={row.type || "all"} style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <span style={{ width: 120, flexShrink: 0, fontSize: 13, fontWeight: row.type ? 500 : 700 }}>{row.label}</span>
                        <div style={{ display: "flex", gap: periodDays === 90 ? 2 : 4, flexWrap: "nowrap" }}>
                          {gridDays.map((d) => {
                            const log = histByDay[d];
                            const s = row.type ? (log?.symptoms || []).find((x) => x.type === row.type) : null;
                            const title = `${fmtDay(d, isAr)}: ${row.type ? (s ? `${s.severity}/5` : (isAr ? "مفيش" : "none")) : (log ? (log.pain_free ? (isAr ? "مفيش ألم" : "no pain") : (log.symptoms || []).map((x) => `${symName(x.type, isAr)} ${x.severity}/5`).join("، ")) : (isAr ? "ماتسجلش" : "not logged"))}`;
                            return <DayCell key={d} cs={cs} size={cell} title={title} today={d === todayKey}
                              color={row.type ? (s ? SEV_COLOR[s.severity - 1] : (log ? cs.inp : null)) : dayColor(log, cs)} />;
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ marginTop: 14 }}><Legend cs={cs} isAr={isAr} /></div>
                </Card>

                <div className="pk-stagger" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 10 }}>
                  {history.map((log, i) => (
                    <Card key={log.date || i} cs={cs} pad="14px 16px">
                      <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 10 }}>{fmtDay(log.date, isAr)}</div>
                      {log.pain_free || !(log.symptoms || []).length ? (
                        <div style={{ fontSize: 13, color: PAIN_FREE_COLOR, fontWeight: 600 }}>{isAr ? "مفيش ألم" : "No pain"}</div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                          {(log.symptoms || []).map((s, j) => (
                            <div key={j} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                              <span style={{ flex: 1 }}>{symName(s.type, isAr)}</span>
                              <SeverityDots cs={cs} n={s.severity} />
                              <bdi style={{ color: cs.muted, minWidth: 28, textAlign: "end" }}>{s.severity}/5</bdi>
                            </div>
                          ))}
                        </div>
                      )}
                      {log.notes && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 8, lineHeight: 1.55 }}>{log.notes}</div>}
                    </Card>
                  ))}
                </div>
              </>
            )}
        </>
      )}

      {tab === "insights" && (
        <>
          <Card cs={cs} title={isAr ? "إزاي بنحسبها" : "How this is worked out"}
            sub={isAr
              ? "بنقارن متوسط نتيجة قعدتك في الأيام اللي سجّلت فيها العرض بدرجة 3 أو أكتر، بمتوسطها في باقي أيام الجلسات، على آخر 90 يوم. محتاجين 3 أيام على الأقل لكل عرض. دي ملاحظة على بياناتك، مش تشخيص ولا سبب أكيد."
              : "We compare your average posture score on days you logged a symptom at 3 or more with your other session days, over the last 90 days. Each symptom needs at least 3 days. This is an observation about your own data, not a diagnosis or a proven cause."} />
          {loadingInsights ? <Skeleton cs={cs} heights={[110, 110]} />
            : insightsError ? <Note cs={cs} tone="error" action={<Button cs={cs} onClick={loadInsights}>{isAr ? "جرّب تاني" : "Try again"}</Button>}>{insightsError}</Note>
            : !insights?.length ? (
              <>
                <Note cs={cs} action={<Button cs={cs} onClick={() => setTab("checkin")}>{isAr ? "سجّل النهارده" : "Log today"}</Button>}>
                  {note && /least/i.test(note)
                    ? (isAr ? "كل عرض محتاج 3 أيام بدرجة 3 أو أكتر، في أيام فيها جلسات، علشان المقارنة تظهر هنا." : "Each symptom needs 3 days at 3 or more, on days that also have a session, before the comparison shows here.")
                    : (isAr ? "لسه مفيش فرق واضح بين أيام الأعراض وباقي الأيام. كمّل تسجيل كام يوم كمان." : "No clear difference between symptom days and other days yet. Keep logging for a few more days.")}
                </Note>
                {/* Where each symptom stands, so the tab is never just the
                    explanation with nothing under it (23 Dec). */}
                {progress.length > 0 && (
                  <Card cs={cs} title={isAr ? "وصلت لفين" : "Where you are"}>
                    <div style={{ display: "grid", gap: 10 }}>
                      {progress.map((p) => (
                        <div key={p.type}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, color: cs.text, marginBottom: 5 }}>
                            <span>{symName(p.type, isAr)}</span>
                            <span style={{ color: cs.muted }}>{isAr ? `${Math.min(p.days, 3)} من 3 أيام` : `${Math.min(p.days, 3)} of 3 days`}</span>
                          </div>
                          <div style={{ height: 6, borderRadius: 99, background: cs.inp, overflow: "hidden" }}>
                            <div style={{ width: `${Math.min(100, Math.round(p.days / 3 * 100))}%`, height: "100%", background: "#1a56db" }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </>
            ) : (
              <div className="pk-stagger" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 12 }}>
                {insights.map((ins, i) => {
                  const worse = ins.direction === "worse";
                  const better = ins.direction === "better";
                  const gap = Math.abs(Number(ins.score_gap) || 0);
                  const cause = ins.dominant_alert_cause ? (CAUSE_LABEL[ins.dominant_alert_cause]?.[isAr ? "ar" : "en"] || null) : null;
                  const name = symName(ins.symptom, isAr);
                  const tone = worse ? (isLight(cs) ? "#b45309" : "#fbbf24") : cs.muted;
                  return (
                    <Card key={i} cs={cs} title={name}
                      action={<span style={{ fontSize: 12.5, color: cs.muted, whiteSpace: "nowrap" }}>{isAr ? arDays(ins.days_logged) : `${ins.days_logged} days`}</span>}>
                      <div style={{ fontSize: 14, lineHeight: 1.7, color: cs.text }}>
                        {worse
                          ? (isAr ? `في الأيام اللي سجّلت فيها ${name}، نتيجة قعدتك كانت أقل بـ ${gap} نقطة في المتوسط${cause ? `، وأكتر تنبيه اتكرر كان ${cause}` : ""}.`
                                  : `On days you logged ${name.toLowerCase()}, your posture score was ${gap} points lower on average${cause ? `, and the most frequent alert was ${cause}` : ""}.`)
                          : better
                          ? (isAr ? `في الأيام اللي سجّلت فيها ${name}، نتيجة قعدتك كانت أعلى بـ ${gap} نقطة. يعني في بياناتك العرض ده مكانش مرتبط بقعدة أوحش.`
                                  : `On days you logged ${name.toLowerCase()}, your posture score was ${gap} points higher. In your data this symptom did not come with worse posture.`)
                          : (isAr ? "مفيش فرق يُذكر في نتيجة القعدة بين الأيام دي وباقي الأيام." : "No real difference in posture score between these days and the rest.")}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 14 }}>
                        {[
                          { l: isAr ? "أيام العرض" : "Symptom days", v: ins.avg_score_on_symptom_days, c: tone },
                          { l: isAr ? "باقي الأيام" : "Other days", v: ins.avg_score_other_days, c: cs.text },
                        ].map((x) => (
                          <div key={x.l} style={{ background: cs.inp, borderRadius: 10, padding: "10px 12px" }}>
                            <div style={{ fontSize: 12, color: cs.muted }}>{x.l}</div>
                            <div style={{ fontSize: 20, fontWeight: 800, color: x.c, marginTop: 2 }}><bdi>{x.v ?? "—"}</bdi></div>
                          </div>
                        ))}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
        </>
      )}
    </PanelShell>
  );
}

export default SymptomCorrelation;
