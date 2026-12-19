/**
 * Posmoz — Symptom log.
 *
 * A daily check-in (what hurt today and how much, 1-5), the list of past
 * check-ins, and a plain comparison: the average posture score on days a
 * symptom was logged at 3 or more against the other days with sessions.
 * The comparison runs on the server (/api/analytics/symptom-correlation,
 * a mean difference over 90 days, at least 3 days per symptom); it is shown
 * as an observation about this person's own data, never as a cause or a
 * diagnosis.
 *
 * Built on ui/PanelKit.jsx like the other sidebar tools.
 */
import { useState, useEffect, useCallback } from "react";
import { SymptomAPI } from "./services/api.js";
import { PanelShell, Card, Segmented, Button, Note, Skeleton, themeOf, isLight, ACCENT, ACCENT_SOFT } from "./ui/PanelKit.jsx";

export const SYMPTOMS = [
  { type: "neck_pain",     en: "Neck pain",     ar: "ألم في الرقبة" },
  { type: "back_pain",     en: "Back pain",     ar: "ألم في الظهر" },
  { type: "shoulder_pain", en: "Shoulder pain", ar: "ألم في الكتف" },
  { type: "headache",      en: "Headache",      ar: "صداع" },
  { type: "eye_strain",    en: "Eye strain",    ar: "إجهاد في العين" },
  { type: "wrist_pain",    en: "Wrist pain",    ar: "ألم في المعصم" },
];

export const SEVERITY = [
  { n: 1, en: "Very mild", ar: "خفيف جدًا" },
  { n: 2, en: "Mild",      ar: "خفيف" },
  { n: 3, en: "Moderate",  ar: "متوسط" },
  { n: 4, en: "Strong",    ar: "قوي" },
  { n: 5, en: "Severe",    ar: "شديد" },
];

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

const fmtDay = (day, isAr) => {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long" });
};

// Arabic counted noun for days: 1 and 2 have their own forms, 3-10 plural,
// 11 and above singular.
const arDays = (n) => (n === 1 ? "يوم واحد" : n === 2 ? "يومين" : n >= 3 && n <= 10 ? `${n} أيام` : `${n} يوم`);

function SeverityPicker({ cs, value, onChange, isAr }) {
  return (
    <div role="radiogroup" aria-label={isAr ? "الشدة" : "Severity"} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {SEVERITY.map((s) => {
        const on = s.n === value;
        return (
          <button key={s.n} type="button" role="radio" aria-checked={on} className="pk-btn"
            onClick={(e) => { e.stopPropagation(); onChange(s.n); }}
            style={{ minHeight: 34, padding: "4px 10px", borderRadius: 8, fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, cursor: "pointer",
              border: `1px solid ${on ? ACCENT : cs.border}`, background: on ? ACCENT : cs.inp, color: on ? "#fff" : cs.text }}>
            <bdi>{s.n}</bdi> · {isAr ? s.ar : s.en}
          </button>
        );
      })}
    </div>
  );
}

function SeverityDots({ cs, n }) {
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", gap: 3 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} style={{ width: 7, height: 7, borderRadius: 2, background: i <= n ? ACCENT : cs.inpB || cs.border }} />
      ))}
    </span>
  );
}

export function SymptomCorrelation({ cs: csIn, lang = "en", onClose }) {
  const cs = themeOf(csIn);
  const isAr = lang === "ar";
  const [tab, setTab] = useState("checkin");

  const [selected, setSelected] = useState({});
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

  const toggle = (type) => setSelected((p) => {
    const n = { ...p };
    if (n[type]) delete n[type]; else n[type] = 3;
    return n;
  });
  const chosen = Object.keys(selected).length;

  const submit = async () => {
    const symptoms = Object.entries(selected).map(([type, severity]) => ({ type, severity }));
    if (!symptoms.length) return;
    setSaving(true);
    try {
      // The server keys the day by UTC, the same clock as sessions, so the
      // two pair up (see SymptomAPI.log).
      await SymptomAPI.log({ symptoms });
      setSavedToday(symptoms);
      setSaveError("");
      setHistory(null);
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
      const d = await SymptomAPI.history(p);
      setHistory(Array.isArray(d) ? d : (d?.logs || d?.history || d?.data || []));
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

  return (
    <PanelShell cs={cs} isAr={isAr} onBack={onClose} width={680}
      title={isAr ? "سجل الأعراض" : "Symptom log"}
      subtitle={isAr ? "سجّل اللي بيوجعك كل يوم، ونقارنه بنتايج جلساتك" : "Log what hurts each day and compare it with your sessions"}>

      <Segmented cs={cs} value={tab} onChange={setTab} options={tabs} ariaLabel={isAr ? "الأقسام" : "Sections"} full />

      {tab === "checkin" && (
        savedToday ? (
          <Card cs={cs} title={isAr ? "اتسجل تسجيل النهارده" : "Today's check-in is saved"}
            sub={isAr ? "لو حسيت بحاجة تانية النهارده سجّل تاني، والتسجيل الجديد هياخد مكان القديم." : "If something changes today, log again and the new check-in replaces this one."}>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {savedToday.map((s) => (
                <div key={s.type} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5 }}>
                  <span style={{ flex: 1 }}>{symName(s.type, isAr)}</span>
                  <SeverityDots cs={cs} n={s.severity} />
                  <span style={{ color: cs.muted, minWidth: 70, textAlign: isAr ? "left" : "right" }}>{isAr ? SEVERITY[s.severity - 1].ar : SEVERITY[s.severity - 1].en}</span>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
              <Button cs={cs} onClick={() => setSavedToday(null)}>{isAr ? "عدّل التسجيل" : "Edit check-in"}</Button>
              <Button cs={cs} onClick={() => setTab("insights")}>{isAr ? "شوف الربط بالقعدة" : "See the link to posture"}</Button>
            </div>
          </Card>
        ) : (
          <>
            <Card cs={cs} title={isAr ? "حاسس بإيه النهارده؟" : "How do you feel today?"}
              sub={isAr ? "اختار اللي بيوجعك، وبعدين حدد قد إيه. لو مفيش حاجة سيبها فاضية." : "Pick what hurts, then how much. If nothing hurts, leave it empty."}>
              <div className="pk-stagger" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {SYMPTOMS.map((s) => {
                  const on = s.type in selected;
                  return (
                    <div key={s.type} style={{ border: `1px solid ${on ? ACCENT : cs.border}`, background: on ? ACCENT_SOFT : "transparent",
                      borderRadius: 12, transition: "border-color .15s ease, background .15s ease" }}>
                      <button type="button" className="pk-btn" aria-pressed={on} onClick={() => toggle(s.type)}
                        style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "10px 14px",
                          background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", color: cs.text, textAlign: "start" }}>
                        <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: 6, flexShrink: 0, display: "grid", placeItems: "center",
                          border: `1.5px solid ${on ? ACCENT : cs.muted}`, background: on ? ACCENT : "transparent" }}>
                          {on && <svg width="12" height="12" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                        </span>
                        <span style={{ fontSize: 14, fontWeight: 600 }}>{isAr ? s.ar : s.en}</span>
                      </button>
                      <div style={{ display: "grid", gridTemplateRows: on ? "1fr" : "0fr", transition: "grid-template-rows .2s ease" }}>
                        <div style={{ overflow: "hidden" }}>
                          <div style={{ padding: "0 14px 12px" }}>
                            {on && <SeverityPicker cs={cs} isAr={isAr} value={selected[s.type]} onChange={(n) => setSelected((p) => ({ ...p, [s.type]: n }))} />}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
            {saveError && <Note cs={cs} tone="error">{saveError}</Note>}
            <Button cs={cs} kind="primary" style={{ width: "100%", minHeight: 46 }} disabled={saving || !chosen} onClick={submit}>
              {saving ? (isAr ? "بيتحفظ…" : "Saving…") : chosen
                ? (isAr ? `احفظ تسجيل النهارده (${chosen})` : `Save today's check-in (${chosen})`)
                : (isAr ? "اختار عرض واحد على الأقل" : "Pick at least one symptom")}
            </Button>
            <div style={{ fontSize: 12.5, color: cs.muted, lineHeight: 1.6 }}>
              {isAr
                ? "لو الألم شديد، أو معاه تنميل أو ضعف في الدراع، أو مش بيروح بالراحة، اكشف عند دكتور أو أخصائي علاج طبيعي."
                : "If the pain is severe, comes with numbness or arm weakness, or does not ease with rest, see a doctor or physiotherapist."}
            </div>
          </>
        )
      )}

      {tab === "history" && (
        <>
          <Segmented cs={cs} value={period} onChange={setPeriod} ariaLabel={isAr ? "الفترة" : "Period"}
            options={[{ id: "7d", label: isAr ? "7 أيام" : "7 days" }, { id: "30d", label: isAr ? "30 يوم" : "30 days" }, { id: "90d", label: isAr ? "90 يوم" : "90 days" }]} />
          {loadingHistory ? <Skeleton cs={cs} heights={[72, 72, 72]} />
            : historyError ? <Note cs={cs} tone="error" action={<Button cs={cs} onClick={() => loadHistory(period)}>{isAr ? "جرّب تاني" : "Try again"}</Button>}>{historyError}</Note>
            : !history?.length ? <Note cs={cs}>{isAr ? "مفيش تسجيلات في الفترة دي." : "No check-ins in this period."}</Note>
            : (
              <div className="pk-stagger" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {history.map((log, i) => (
                  <Card key={log.date || i} cs={cs} pad="14px 16px">
                    <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 10 }}>{fmtDay(log.date, isAr)}</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                      {(log.symptoms || []).map((s, j) => (
                        <div key={j} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                          <span style={{ flex: 1 }}>{symName(s.type, isAr)}</span>
                          <SeverityDots cs={cs} n={s.severity} />
                          <bdi style={{ color: cs.muted, minWidth: 28, textAlign: isAr ? "left" : "right" }}>{s.severity}/5</bdi>
                        </div>
                      ))}
                    </div>
                    {log.notes && <div style={{ fontSize: 12.5, color: cs.muted, marginTop: 8 }}>{log.notes}</div>}
                  </Card>
                ))}
              </div>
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
              <Note cs={cs} action={<Button cs={cs} onClick={() => setTab("checkin")}>{isAr ? "سجّل النهارده" : "Log today"}</Button>}>
                {note && /least/i.test(note)
                  ? (isAr ? "سجّل أعراضك في 3 أيام مختلفة على الأقل، في أيام فيها جلسات، وهتظهر المقارنة هنا." : "Log symptoms on at least 3 different days that also have sessions, and the comparison appears here.")
                  : (isAr ? "لسه مفيش فرق واضح بين أيام الأعراض وباقي الأيام. كمّل تسجيل كام يوم كمان." : "No clear difference between symptom days and other days yet. Keep logging for a few more days.")}
              </Note>
            ) : (
              <div className="pk-stagger" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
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
