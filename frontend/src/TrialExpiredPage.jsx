/**
 * TrialExpiredPage — shown when the free sessions are used (or an older 7-day trial ends) and the user hasn't paid
 * Blocks access to app until user subscribes
 */
import { useState } from "react";
import { PLAN_PRICES, planHighlights } from "./lib/plans.js";
import { isEgyptVisitor } from "./lib/currency.js";
import { ONLINE_PAYMENT_LIVE, whatsappRequestLink, activationPromise, SALES_WHATSAPP_DISPLAY } from "./lib/salesWhatsapp.js";

export default function TrialExpiredPage({ profile, darkMode, lang, onUpgrade, onLogout, cs }) {
  const isAr = lang === "ar";
  const [hov, setHov] = useState("");

  const dark = darkMode;
  const t = {
    bg:     dark ? "#030b14" : "#f0f4ff",
    card:   dark ? "rgba(15,23,42,.9)" : "#ffffff",
    border: dark ? "rgba(255,255,255,.08)" : "rgba(0,0,0,.07)",
    text:   dark ? "#f0f6ff" : "#0c1528",
    muted:  dark ? "rgba(255,255,255,.4)" : "#64748b",
    acc:    "#1a56db",
    btn:    "linear-gradient(135deg,#1a56db,#0891b2)",
  };

  // Prices here were shifted down one tier from the canonical ones in
  // backend/config/pricing.py / App.jsx TIERS / Billing.jsx PLANS (id
  // "professional" showed Basic's 199 EGP/$9.99, "elite" showed Pro's
  // 399 EGP/$19.99 — Elite's real price never appeared on this page at
  // all). onUpgrade(plan.id) passes the id straight through to checkout,
  // so a user who saw "$9.99" here and clicked would actually be charged
  // $19.99 — corrected to match the real per-tier prices everywhere else.
  const pickPlan = (plan) => {
    if (!ONLINE_PAYMENT_LIVE) {
      window.open(whatsappRequestLink({
        kind: "renew", planName: plan.name,
        detail: `${plan.price}${plan.period || ""}`, isAr,
      }), "_blank", "noopener,noreferrer");
      return;
    }
    onUpgrade(plan.id);
  };

  // Prices and lists from lib/plans.js, so this page can never show another price.
  // Pounds for someone in Egypt whatever the language, dollars elsewhere.
  const egp = isEgyptVisitor({ isAr, profile });
  const plans = ["professional", "elite"].map(id => {
    const pr = PLAN_PRICES[id];
    return {
      id, name: id === "professional" ? "Pro" : "Elite", color: id === "professional" ? "#2563eb" : "#10b981",
      badge: id === "professional" ? (isAr ? "ننصح بها" : "Recommended") : undefined,
      price: egp ? (isAr ? `${pr.egp_monthly} جنيه` : `${pr.egp_monthly} EGP`) : `$${pr.usd_monthly}`, period: isAr ? "/شهر" : "/mo",
      features: [isAr ? (id === "professional" ? "كل مزايا Basic" : "كل مزايا Pro") : (id === "professional" ? "Everything in Basic" : "Everything in Pro"),
        ...planHighlights(id, isAr).slice(0, 4)].map(f => `✓ ${f}`),
    };
  });

  return (
    <div style={{
      minHeight:"100dvh", background:t.bg,
      display:"flex", flexDirection:"column",
      alignItems:"center", justifyContent:"center",
      fontFamily:"'Inter','IBM Plex Sans Arabic',system-ui,sans-serif",
      direction:isAr?"rtl":"ltr", padding:"24px 16px",
      position:"relative", overflow:"hidden",
    }}>
      {/* Background glow */}
      <div style={{position:"fixed",inset:0,pointerEvents:"none",
        background:dark
          ?"radial-gradient(ellipse 70% 50% at 50% 0%, rgba(26,86,219,.1) 0%, transparent 60%)"
          :"radial-gradient(ellipse 70% 50% at 50% 0%, rgba(219,234,254,.8) 0%, transparent 60%)"
      }}/>

      <div style={{maxWidth:680,width:"100%",position:"relative",zIndex:1}}>
        {/* Header */}
        <div style={{textAlign:"center",marginBottom:32}}>
          <div style={{
            width:64,height:64,borderRadius:18,margin:"0 auto 16px",
            background:"linear-gradient(135deg,#1a56db,#0891b2)",
            display:"flex",alignItems:"center",justifyContent:"center",
            fontSize:28,boxShadow:"0 12px 40px rgba(26,86,219,.35)",
          }}><img src="/posmoz-mark-128.png" alt="Posmoz" style={{width:"100%",height:"100%",objectFit:"contain",padding:"12%",boxSizing:"border-box",background:"#0b1430",borderRadius:"inherit",display:"block"}}/></div>

          <div style={{
            display:"inline-flex",alignItems:"center",gap:8,
            background:"rgba(245,158,11,.1)",border:"1px solid rgba(245,158,11,.25)",
            borderRadius:99,padding:"6px 16px",marginBottom:16,
          }}>
            <span style={{fontSize:16}}>⏰</span>
            <span style={{fontSize:13,fontWeight:600,color:"#f59e0b"}}>
              {isAr?"خلصت التجربة المجانية":"Your free trial is over"}
            </span>
          </div>

          <h1 style={{fontSize:28,fontWeight:800,color:t.text,marginBottom:10,letterSpacing:"-.02em"}}>
            {isAr?"استمر في استخدام Posmoz":"Continue Using Posmoz"}
          </h1>
          <p style={{fontSize:15,color:t.muted,lineHeight:1.6,maxWidth:480,margin:"0 auto"}}>
            {isAr
              ?`أهلاً ${profile?.name?.split(" ")[0]||""}! جربت Posmoz بكل مميزات Pro. اختار باقة عشان تكمّل جلساتك وتحتفظ بتاريخك.`
              :`Hi ${profile?.name?.split(" ")[0]||"there"}! You've tried Posmoz with every Pro feature. Choose a plan to keep your sessions going.`}
          </p>
        </div>

        {/* Stats reminder */}
        <div style={{
          display:"flex",justifyContent:"center",gap:24,marginBottom:28,flexWrap:"wrap",
        }}>
          {[
            {n: profile?.sessions_count||0, l: isAr?"جلسة مكتملة":"sessions completed"},
            {n: profile?.avg_score ? Math.round(profile.avg_score)+"/100" : "—", l: isAr?"متوسط الوضعية":"avg posture score"},
          ].map((s,i)=>(
            <div key={i} style={{textAlign:"center",
              background:dark?"rgba(255,255,255,.04)":"rgba(26,86,219,.04)",
              border:`1px solid ${dark?"rgba(255,255,255,.07)":"rgba(26,86,219,.1)"}`,
              borderRadius:12,padding:"12px 24px",
            }}>
              <div style={{fontSize:22,fontWeight:800,color:t.text}}>{s.n}</div>
              <div style={{fontSize:12,color:t.muted,marginTop:2}}>{s.l}</div>
            </div>
          ))}
        </div>

        {/* Plans */}
        <div style={{display:"flex",gap:16,marginBottom:20,flexWrap:"wrap",justifyContent:"center"}}>
          {plans.map(plan=>(
            <div key={plan.id} style={{
              flex:"1 1 280px",maxWidth:320,
              background:t.card,border:`1.5px solid ${hov===plan.id?plan.color:t.border}`,
              borderRadius:16,padding:"24px 22px",position:"relative",
              transition:"all .2s",
              transform:hov===plan.id?"translateY(-3px)":"none",
              boxShadow:hov===plan.id?`0 12px 40px rgba(26,86,219,.15)`:"none",
              cursor:"pointer",
            }}
            onMouseEnter={()=>setHov(plan.id)}
            onMouseLeave={()=>setHov("")}
            onClick={()=>pickPlan(plan)}>
              {plan.badge&&(
                <div style={{
                  position:"absolute",top:-10,left:"50%",transform:"translateX(-50%)",
                  background:plan.color,color:"#fff",
                  fontSize:10,fontWeight:700,padding:"2px 12px",borderRadius:99,
                  whiteSpace:"nowrap",letterSpacing:".04em",
                }}>{plan.badge}</div>
              )}
              <div style={{marginBottom:14}}>
                <div style={{fontSize:16,fontWeight:700,color:t.text,marginBottom:4}}>{plan.name}</div>
                <div style={{display:"flex",alignItems:"baseline",gap:3}}>
                  <span style={{fontSize:28,fontWeight:800,color:plan.color}}>{plan.price}</span>
                  <span style={{fontSize:13,color:t.muted}}>{plan.period}</span>
                </div>
              </div>
              <div style={{display:"flex",flexDirection:"column",gap:7,marginBottom:18}}>
                {plan.features.map((f,i)=>(
                  <div key={i} style={{fontSize:13,color:dark?"rgba(255,255,255,.7)":"#374151"}}>
                    {f}
                  </div>
                ))}
              </div>
              <button onClick={e=>{e.stopPropagation();pickPlan(plan);}} style={{
                width:"100%",padding:"12px 0",
                background:hov===plan.id?`linear-gradient(135deg,${plan.color},${plan.color}cc)`:
                  dark?"rgba(255,255,255,.06)":"rgba(26,86,219,.08)",
                border:`1.5px solid ${hov===plan.id?plan.color:dark?"rgba(255,255,255,.1)":"rgba(26,86,219,.15)"}`,
                borderRadius:10,fontSize:14,fontWeight:700,
                color:hov===plan.id?"#fff":(dark?"rgba(255,255,255,.8)":t.acc),
                cursor:"pointer",transition:"all .2s",fontFamily:"inherit",
              }}>
                {ONLINE_PAYMENT_LIVE
                  ? (isAr?"اشترك الآن →":"Subscribe Now →")
                  : (isAr?"فعّل على واتساب →":"Activate on WhatsApp →")}
              </button>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div style={{textAlign:"center",display:"flex",flexDirection:"column",gap:10,alignItems:"center"}}>
          <div style={{fontSize:12.5,color:t.muted}}>
            {ONLINE_PAYMENT_LIVE
              ? (isAr?"✓ إلغاء في أي وقت  ·  ✓ دفع آمن  ·  ✓ دعم فني كامل"
                     :"✓ Cancel anytime  ·  ✓ Secure payment  ·  ✓ Full support")
              : `${SALES_WHATSAPP_DISPLAY} · ${activationPromise(isAr)}`}
          </div>
          <button onClick={onLogout} style={{
            background:"none",border:"none",
            fontSize:12.5,color:t.muted,cursor:"pointer",
            fontFamily:"inherit",transition:"color .15s",textDecoration:"underline",
            textUnderlineOffset:3,
          }}
          onMouseEnter={e=>e.currentTarget.style.color=t.text}
          onMouseLeave={e=>e.currentTarget.style.color=t.muted}>
            {isAr?"تسجيل الخروج":"Sign out"}
          </button>
        </div>
      </div>

      <style>{`
        @keyframes fadeIn { from{opacity:0;transform:translateY(16px)} to{opacity:1;transform:none} }
        * { box-sizing: border-box; margin:0; padding:0 }
      `}</style>
    </div>
  );
}
