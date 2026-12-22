/**
 * OnboardingAnalytics.jsx — Posmoz ULTIMATE FINAL
 * Funnel visualization: step-by-step drop-off, time-to-complete, cohort analysis
 */
import { useState, useEffect } from "react";
const API = import.meta.env.VITE_API_URL || "/api";

const OA_TOKENS = { bg:"#030711",card:"#0c1832",border:"rgba(99,102,241,.14)",text:"#e8eeff",
  sub:"#94a3b8",primary:"#6366f1",green:"#10b981",amber:"#f59e0b",red:"#ef4444",muted:"#475569" };

const STEP_LABELS = {
  welcome:       "Welcome Screen",
  calibration:   "Posture Calibration",
  first_session: "First Session",
  invite_team:   "Invite Team",
  billing:       "Plan Selection",
};

function FunnelBar({ step, completions, prev, max }) {
  const pct    = max > 0 ? completions / max * 100 : 0;
  const dropOff = prev > 0 ? Math.round((1 - completions/prev)*100) : 0;
  const color   = dropOff > 50 ? OA_TOKENS.red : dropOff > 25 ? OA_TOKENS.amber : OA_TOKENS.green;
  return (
    <div style={{ marginBottom:16 }}>
      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:6 }}>
        <span style={{ fontSize:13, fontWeight:600, color:OA_TOKENS.text }}>{STEP_LABELS[step]}</span>
        <div style={{ display:"flex", gap:12 }}>
          <span style={{ fontSize:13, color:OA_TOKENS.sub }}>{completions.toLocaleString()}</span>
          {prev > 0 && <span style={{ fontSize:12, color, fontWeight:600 }}>↓{dropOff}%</span>}
        </div>
      </div>
      <div style={{ height:32, background:`${OA_TOKENS.primary}15`, borderRadius:8, overflow:"hidden" }}>
        <div style={{
          height:"100%", width:`${pct}%`, borderRadius:8,
          background:`linear-gradient(90deg, ${OA_TOKENS.primary}, #06b6d4)`,
          transition:"width .8s cubic-bezier(.16,1,.3,1)",
          display:"flex", alignItems:"center", paddingLeft:12,
        }}>
          {pct > 15 && <span style={{ fontSize:12, color:"#fff", fontWeight:700 }}>{pct.toFixed(1)}%</span>}
        </div>
      </div>
    </div>
  );
}

export default function OnboardingAnalytics({ token }) {
  const [funnel, setFunnel]   = useState([]);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod]   = useState("30d");

  useEffect(() => {
    setLoading(true);
    fetch(`${API}/admin/analytics/onboarding?period=${period}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (data?.funnel) setFunnel(data.funnel);
      else setFunnel([]);
      setLoading(false);
    })
    .catch(() => setLoading(false));
  }, [period, token]);

  const max = funnel[0]?.completions || 1;
  const overallConversion = funnel.length ? Math.round(funnel[funnel.length-1]?.completions / max * 100) : 0;

  return (
    // Same missing-position:fixed bug as BillingDashboard.jsx — mounted via
    // {showOnboardingAnalytics && <OnboardingAnalytics/>} inside the
    // existing app tree, not as its own route.
    <div style={{ position:"fixed", inset:0, zIndex:1000, overflowY:"auto",
      background:OA_TOKENS.bg, minHeight:"100dvh", padding:"32px 24px",
      color:OA_TOKENS.text, fontFamily:"'Sora',sans-serif" }}>
      <div style={{ maxWidth:900, margin:"0 auto" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:28 }}>
        <div>
          <h1 style={{ fontSize:26, fontWeight:800, margin:"0 0 4px", letterSpacing:"-.03em" }}>
            Onboarding Analytics
          </h1>
          <p style={{ color:OA_TOKENS.sub, margin:0, fontSize:14 }}>Track where users drop off during setup</p>
        </div>
        <div style={{ display:"flex", gap:6 }}>
          {["7d","30d","90d"].map(p => (
            <button key={p} onClick={() => setPeriod(p)} style={{
              padding:"7px 14px", borderRadius:7, border:`1px solid ${OA_TOKENS.border}`,
              background: period===p ? OA_TOKENS.primary : "transparent",
              color: period===p ? "#fff" : OA_TOKENS.sub,
              fontSize:12, fontWeight:600, cursor:"pointer",
            }}>{p}</button>
          ))}
        </div>
      </div>

      {/* KPI row */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:16, marginBottom:24 }}>
        {[
          { label:"Total Starts", val: (funnel[0]?.completions || 0).toLocaleString(), color:OA_TOKENS.primary },
          { label:"Completed Onboarding", val: funnel[funnel.length-1]?.completions.toLocaleString() || 0, color:OA_TOKENS.green },
          { label:"Overall Conversion", val: `${overallConversion}%`, color:overallConversion>20?OA_TOKENS.green:OA_TOKENS.amber },
          { label:"Funnel steps", val: funnel.length || "—", color:OA_TOKENS.sub },
        ].map(k => (
          <div key={k.label} style={{ background:OA_TOKENS.card, borderRadius:14, padding:"18px 20px",
            border:`1px solid ${OA_TOKENS.border}` }}>
            <div style={{ fontSize:24, fontWeight:800, color:k.color, marginBottom:4 }}>{k.val}</div>
            <div style={{ fontSize:12, color:OA_TOKENS.muted }}>{k.label}</div>
          </div>
        ))}
      </div>

      {/* Funnel */}
      <div style={{ background:OA_TOKENS.card, borderRadius:18, padding:"28px 24px",
        border:`1px solid ${OA_TOKENS.border}`, marginBottom:20 }}>
        <h3 style={{ margin:"0 0 20px", fontSize:16, fontWeight:700 }}>Activation Funnel</h3>
        {loading ? (
          <div style={{ textAlign:"center", padding:"32px 0", color:OA_TOKENS.sub }}>Loading funnel data…</div>
        ) : funnel.length === 0 ? (
          <div style={{ textAlign:"center", padding:"32px 0", color:OA_TOKENS.sub }}>No onboarding data for this period yet.</div>
        ) : (
          funnel.map((f, i) => (
            <FunnelBar key={f.step} step={f.step} completions={f.completions}
              prev={funnel[i-1]?.completions || 0} max={max} />
          ))
        )}
      </div>

      {/* Insights */}
      <div style={{ background:OA_TOKENS.card, borderRadius:18, padding:"24px",
        border:`1px solid ${OA_TOKENS.border}` }}>
        <h3 style={{ margin:"0 0 16px", fontSize:16, fontWeight:700 }}>Biggest drop-off</h3>
        {(() => {
          // Worked out from the funnel above, nothing else.
          let worst = null;
          for (let i = 1; i < funnel.length; i++) {
            const prev = funnel[i-1].completions || 0;
            if (!prev) continue;
            const drop = 1 - (funnel[i].completions || 0) / prev;
            if (!worst || drop > worst.drop) worst = { step: funnel[i].step, from: funnel[i-1].step, drop };
          }
          if (!worst) return <div style={{ fontSize:13, color:OA_TOKENS.sub }}>Not enough data yet.</div>;
          return (
            <div style={{ fontSize:13, color:OA_TOKENS.text, lineHeight:1.5 }}>
              {Math.round(worst.drop * 100)}% of people who reached "{worst.from.replace(/_/g," ")}" did not reach "{worst.step.replace(/_/g," ")}".
            </div>
          );
        })()}
      </div>
      </div>
    </div>
  );
}
