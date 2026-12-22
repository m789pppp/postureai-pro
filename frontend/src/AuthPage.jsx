/**
 * Posmoz AuthPage v4 — Clean rebuild
 * Individual vs Company fully separated
 * All Firestore fields consistent with role detection
 */
import { useState, useCallback, useEffect, useRef, lazy, Suspense } from "react";
import { doc, getDoc } from "firebase/firestore";
import { API_BASE_URL } from "./config/api.js";
import { LegalModal } from "./LegalCompliance.jsx";
import { ContactModal } from "./ContactModal.jsx";
import { TERMS_VERSION, MIN_AGE, meetsMinimumAge, ageFromDob, ageGroupFromDob, isMinorWithGuardianPath, guardianValid, makeGuardianGrant } from "./lib/consent.js";
// Enterprise SSO was sold on four marketing surfaces but SSOLoginPanel was
// never rendered anywhere in the app — only handleSSORedirect was imported,
// so no user could ever START an SSO sign-in. Wired in here behind a link.
const SSOLoginPanel = lazy(() =>
  import("./EnterpriseSSO.jsx").then(m => ({ default: m.SSOLoginPanel })));
import {
  signInGoogle, signInMicrosoft, signInEmail, signUpEmail, resetPassword,
  getUserProfile, createUserProfile, SUPPORT_EMAIL, setRememberMe,
  deleteAuthUser, db, getAuthToken,
} from "./firebase.js";

// ── Error messages ──────────────────────────────────────────────────
function getErr(err, isAr) {
  const msg  = typeof err === "string" ? err : (err?.message || "");
  const code = typeof err === "object" && err?.code
    ? String(err.code).replace(/^auth\//, "")
    : (msg.match(/\(auth\/([^)]+)\)/)?.[1] || "");
  const map = {
    "wrong-password":        {en:"Incorrect email or password",ar:"البريد أو كلمة المرور غير صحيحة"},
    "invalid-credential":    {en:"Incorrect email or password",ar:"البريد أو كلمة المرور غير صحيحة"},
    "user-not-found":        {en:"Incorrect email or password",ar:"البريد أو كلمة المرور غير صحيحة"},
    "email-already-in-use":  {en:"An account with this email already exists",ar:"البريد مسجّل بالفعل"},
    "weak-password":         {en:"Password must be at least 6 characters",ar:"كلمة المرور 6 أحرف على الأقل"},
    "too-many-requests":     {en:"Too many attempts. Try again in a few minutes.",ar:"محاولات كثيرة. انتظر بضع دقائق ثم حاول مرة أخرى."},
    "network-request-failed":{en:"Connection error. Check your internet.",ar:"خطأ في الاتصال. تحقق من الإنترنت."},
    "invalid-email":         {en:"Please enter a valid email address",ar:"أدخل بريداً إلكترونياً صحيحاً"},
    "popup-closed-by-user":  {en:"Sign-in was cancelled",ar:"تم إلغاء تسجيل الدخول"},
    "popup-blocked":         {en:"Popup blocked — allow popups for this site",ar:"المتصفح حجب النافذة المنبثقة، اسمح بالنوافذ المنبثقة لهذا الموقع"},
    "account-exists-with-different-credential": {en:"This email is linked to a different sign-in method",ar:"هذا البريد مرتبط بطريقة دخول مختلفة"},
  };
  console.error("[Auth]", { code: code||"(none)", message: msg });
  const e = map[code] || map[Object.keys(map).find(k=>code.includes(k))||""];
  if (e) return e[isAr?"ar":"en"];
  return (isAr?"حدث خطأ. حاول مرة أخرى.":"An error occurred. Please try again.") + (code?` (${code})`:"");
}

// ── Password helpers ────────────────────────────────────────────────
function pwScore(p) {
  if (!p) return 0;
  return [p.length>=8, /[A-Z]/.test(p), /[a-z]/.test(p), /[0-9]/.test(p), /[^A-Za-z0-9]/.test(p)].filter(Boolean).length;
}

// Microsoft sign-in is off until a Microsoft (Azure) app is registered and the
// microsoft.com provider is turned on in Firebase Auth: on 22 Dec 2026 Firebase
// answered "OPERATION_NOT_ALLOWED: The identity provider configuration is not
// found" for it, so the button could only ever fail. Company SSO is set up per
// organisation, and none is set up yet, so its link stays hidden too.
const MICROSOFT_SIGNIN_ENABLED = false;
const SSO_LOGIN_OPEN = false;

// ── Rate limiter ────────────────────────────────────────────────────
const _rl = {c:0,t:0};
function rateOk() {
  const now = Date.now();
  if (now - _rl.t > 60000) { _rl.c=0; _rl.t=now; }
  return ++_rl.c <= 8;
}

// ── Mesh background ─────────────────────────────────────────────────
function MeshBg({ dark }) {
  return (
    <div style={{position:"fixed",inset:0,overflow:"hidden",pointerEvents:"none",zIndex:0}}>
      <div style={{
        position:"absolute",inset:0,
        background: dark
          ? "radial-gradient(ellipse 80% 60% at 20% 10%,rgba(26,86,219,.12) 0%,transparent 60%),radial-gradient(ellipse 60% 50% at 80% 90%,rgba(8,145,178,.08) 0%,transparent 60%),#030b14"
          : "radial-gradient(ellipse 80% 60% at 20% 10%,rgba(219,234,254,.8) 0%,transparent 60%),radial-gradient(ellipse 60% 50% at 80% 90%,rgba(186,230,253,.6) 0%,transparent 60%),#f0f4ff",
      }}/>
    </div>
  );
}


// ── Brand panel (wide screens) ─────────────────────────────────────
// The side of the sign-in page that says what Posmoz does, with a small
// animation of a person sitting up straight while the score rises.
function BrandPanel({ isAr, dark }) {
  const fg = dark ? "#f0f6ff" : "#0c1528";
  const sub = dark ? "#94a3b8" : "#475569";
  const card = dark ? "rgba(15,23,42,.6)" : "rgba(255,255,255,.75)";
  const bd = dark ? "rgba(255,255,255,.08)" : "rgba(15,23,42,.08)";
  const points = isAr
    ? ["الفيديو يبقى على جهازك ولا يُرفع", "تنبيه عند الانحناء، حتى وأنت في نافذة أخرى", "5 جلسات مجانية دون بطاقة"]
    : ["The video stays on your device", "An alert when you slouch, even from another window", "5 free sessions, no card needed"];
  return (
    <div className="pz-auth-brand" style={{ color: fg, padding: "8px 0", direction: isAr ? "rtl" : "ltr" }}>
      <style>{`
        @keyframes pzSitUp { 0%,18%{transform:rotate(16deg)} 42%,82%{transform:rotate(0deg)} 100%{transform:rotate(16deg)} }
        @keyframes pzHead  { 0%,18%{transform:translate(9px,5px)} 42%,82%{transform:translate(0,0)} 100%{transform:translate(9px,5px)} }
        @keyframes pzBad   { 0%,20%{opacity:1} 27%,93%{opacity:0} 100%{opacity:1} }
        @keyframes pzGood  { 0%,33%{opacity:0} 40%,80%{opacity:1} 87%,100%{opacity:0} }
        @keyframes pzFloat { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
      `}</style>
      <h2 style={{ fontSize: "clamp(28px,3vw,38px)", fontWeight: 800, letterSpacing: "-.03em", lineHeight: 1.15, margin: 0, animation: "pzRise .6s cubic-bezier(.16,1,.3,1) both" }}>
        {isAr ? "اجلس بشكل صحيح أثناء عملك" : "Sit better while you work"}
      </h2>
      <p style={{ fontSize: 15.5, color: sub, lineHeight: 1.7, margin: "12px 0 28px", maxWidth: 460, animation: "pzRise .6s cubic-bezier(.16,1,.3,1) .08s both" }}>
        {isAr ? "يتابع Posmoz طريقة جلوسك من كاميرا اللابتوب، وينبّهك قبل أن يصبح الانحناء عادة." : "Posmoz follows how you sit through your laptop camera and nudges you before slouching becomes a habit."}
      </p>

      <div style={{ position: "relative", maxWidth: 460, height: 230, borderRadius: 20, background: card, border: `1px solid ${bd}`,
        boxShadow: dark ? "0 30px 80px rgba(0,0,0,.45)" : "0 30px 80px rgba(26,86,219,.12)", overflow: "hidden",
        animation: "pzRise .7s cubic-bezier(.16,1,.3,1) .15s both" }}>
        <svg viewBox="0 0 460 230" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id="pzDesk" x1="0" x2="1"><stop offset="0" stopColor="#1a56db" stopOpacity=".25"/><stop offset="1" stopColor="#0891b2" stopOpacity=".25"/></linearGradient>
          </defs>
          {/* desk and laptop */}
          <rect x="250" y="150" width="170" height="8" rx="4" fill="url(#pzDesk)"/>
          <rect x="300" y="96" width="78" height="52" rx="6" fill="none" stroke={dark ? "#3b82f6" : "#1a56db"} strokeWidth="3" opacity=".7"/>
          <circle cx="339" cy="104" r="2.5" fill="#10b981"/>
          {/* chair */}
          <path d="M150 200 L150 150 L205 150" fill="none" stroke={sub} strokeWidth="5" strokeLinecap="round" opacity=".45"/>
          <path d="M160 150 L158 96" fill="none" stroke={sub} strokeWidth="5" strokeLinecap="round" opacity=".3"/>
          {/* legs */}
          <path d="M175 146 L232 146 L232 196" fill="none" stroke={fg} strokeWidth="9" strokeLinecap="round" opacity=".85"/>
          {/* upper body, pivoting at the hip */}
          <g style={{ transformOrigin: "175px 146px", animation: "pzSitUp 6s ease-in-out infinite" }}>
            <path d="M175 146 L178 86" fill="none" stroke={fg} strokeWidth="10" strokeLinecap="round"/>
            <path d="M178 96 L232 120 L292 122" fill="none" stroke={fg} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" opacity=".85"/>
            <g style={{ animation: "pzHead 6s ease-in-out infinite" }}>
              <circle cx="181" cy="66" r="15" fill={fg}/>
            </g>
          </g>
        </svg>
        {/* score chip */}
        <div style={{ position: "absolute", top: 16, [isAr ? "left" : "right"]: 16, animation: "pzFloat 4s ease-in-out infinite" }}>
          <div style={{ position: "relative", padding: "8px 12px", borderRadius: 12, background: dark ? "#0b1526" : "#fff", border: `1px solid ${bd}`, minWidth: 128 }}>
            <div style={{ fontSize: 11, color: sub }}>{isAr ? "درجة الوضعية" : "Posture score"}</div>
            <div style={{ position: "relative", height: 26 }}>
              <span style={{ position: "absolute", inset: 0, fontSize: 20, fontWeight: 800, color: "#f59e0b", animation: "pzBad 6s ease-in-out infinite" }}>
                64 <span style={{ fontSize: 11.5, fontWeight: 600 }}>{isAr ? "اعتدل" : "sit up"}</span>
              </span>
              <span style={{ position: "absolute", inset: 0, fontSize: 20, fontWeight: 800, color: "#10b981", animation: "pzGood 6s ease-in-out infinite" }}>
                92 <span style={{ fontSize: 11.5, fontWeight: 600 }}>{isAr ? "جيدة" : "good"}</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      <ul style={{ listStyle: "none", padding: 0, margin: "26px 0 0", display: "flex", flexDirection: "column", gap: 12 }}>
        {points.map((p, i) => (
          <li key={i} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14.5, color: sub, animation: `pzRise .6s cubic-bezier(.16,1,.3,1) ${0.25 + i * 0.08}s both` }}>
            <span style={{ width: 22, height: 22, borderRadius: 7, flexShrink: 0, display: "grid", placeItems: "center", background: "rgba(16,185,129,.14)" }}>
              <svg width="12" height="12" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#10b981" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </span>
            {p}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Social button ───────────────────────────────────────────────────
function SocialBtn({ icon, label, onClick, loading, disabled, dark, t }) {
  const [hov, setHov] = useState(false);
  return (
    <button type="button" onClick={onClick} disabled={disabled||loading}
      onMouseEnter={()=>setHov(true)} onMouseLeave={()=>setHov(false)}
      style={{
        flex:1,display:"flex",alignItems:"center",justifyContent:"center",gap:8,
        padding:"11px 12px",fontFamily:"inherit",
        background:hov?(dark?"rgba(255,255,255,.07)":"rgba(26,86,219,.05)"):(dark?"rgba(255,255,255,.04)":"#ffffff"),
        border:`1.5px solid ${hov?(dark?"rgba(255,255,255,.15)":"rgba(26,86,219,.25)"):(dark?"rgba(255,255,255,.08)":"rgba(0,0,0,.1)")}`,
        borderRadius:10,fontSize:13.5,fontWeight:500,
        color:dark?"rgba(255,255,255,.8)":"#374151",
        cursor:(disabled||loading)?"not-allowed":"pointer",
        transition:"all .2s",opacity:(disabled&&!loading)?.5:1,
      }}>
      {loading
        ? <div style={{width:16,height:16,border:"2px solid rgba(100,100,100,.2)",borderTopColor:dark?"#fff":"#1a56db",borderRadius:"50%",animation:"spin 1s linear infinite"}}/>
        : icon}
      <span>{label}</span>
    </button>
  );
}

// ── Password strength ───────────────────────────────────────────────
function PwStrength({ pass, dark, isAr }) {
  const score = pwScore(pass);
  const colors = ["","#ef4444","#f97316","#eab308","#22c55e","#16a34a"];
  const labels = {en:["","Weak","Fair","Good","Strong","Excellent"],ar:["","ضعيفة","مقبولة","جيدة","قوية","ممتازة"]};
  if (!pass) return null;
  const col = colors[Math.min(score,5)];
  return (
    <div style={{marginBottom:8,padding:"8px 12px",
      background:dark?"rgba(255,255,255,.03)":"rgba(0,0,0,.02)",
      border:`1px solid ${dark?"rgba(255,255,255,.07)":"rgba(0,0,0,.06)"}`,borderRadius:10}}>
      <div style={{display:"flex",justifyContent:"space-between",marginBottom:7}}>
        <span style={{fontSize:11,color:dark?"rgba(255,255,255,.4)":"#94a3b8"}}>{isAr?"قوة كلمة المرور":"Password strength"}</span>
        <span style={{fontSize:11.5,fontWeight:700,color:col}}>{labels[isAr?"ar":"en"][Math.min(score,5)]}</span>
      </div>
      <div style={{display:"flex",gap:3}}>
        {[1,2,3,4,5].map(i=>(
          <div key={i} style={{flex:1,height:4,borderRadius:99,
            background:i<=score?col:(dark?"rgba(255,255,255,.08)":"rgba(0,0,0,.08)"),
            transition:`background .25s ease ${i*.04}s`}}/>
        ))}
      </div>
    </div>
  );
}

// ── Alert box ───────────────────────────────────────────────────────
function AlertBox({ msg, dark }) {
  return (
    <div role="alert" style={{
      background:dark?"rgba(239,68,68,.08)":"rgba(239,68,68,.05)",
      border:"1px solid rgba(239,68,68,.2)",borderRadius:9,
      padding:"11px 14px",marginBottom:14,fontSize:13,
      color:dark?"#f87171":"#dc2626",display:"flex",gap:8,alignItems:"flex-start",
      animation:"slideDown .2s ease",
    }}>
      <span style={{flexShrink:0}}>⚠️</span><span>{msg}</span>
    </div>
  );
}

// ── Eye button ──────────────────────────────────────────────────────
function EyeBtn({ show, toggle, dark }) {
  return (
    <button type="button" onClick={toggle} tabIndex={-1}
      style={{background:"none",border:"none",color:dark?"rgba(255,255,255,.35)":"#94a3b8",
        cursor:"pointer",fontSize:15,padding:"2px",lineHeight:1,display:"flex"}}>
      {show
        ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
        : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
      }
    </button>
  );
}

// ── Styled select ────────────────────────────────────────────────────
function Select({ label, value, onChange, options, required, error, dark, t, placeholder }) {
  return (
    <div style={{marginBottom:fieldErrMb(error)}}>
      <label style={{display:"block",marginBottom:6,fontSize:11.5,fontWeight:600,
        color:t.textSub,letterSpacing:".06em",textTransform:"uppercase"}}>
        {label}{required&&<span style={{color:"#ef4444",marginLeft:3}}>*</span>}
      </label>
      <select value={value} onChange={e=>onChange(e.target.value)}
        style={{width:"100%",padding:"13px 14px",background:t.card,
          border:`1.5px solid ${error?"rgba(239,68,68,.5)":t.border}`,
          borderRadius:10,fontSize:14,color:value?t.text:t.textSub,
          outline:"none",fontFamily:"inherit",cursor:"pointer",appearance:"none",
          backgroundImage:`url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`,
          backgroundRepeat:"no-repeat",backgroundPosition:"calc(100% - 12px) center",
          boxSizing:"border-box"}}>
        <option value="">{placeholder}</option>
        {options.map(([v,l])=><option key={v} value={v}>{l}</option>)}
      </select>
      {error&&<div style={{fontSize:11.5,color:"#f87171",marginTop:4}}>{error}</div>}
    </div>
  );
}
const fieldErrMb = e => e ? 4 : 11;

// ── FloatInput ──────────────────────────────────────────────────────
function FloatInput({ id, label, type="text", value, onChange, autoComplete,
  required, disabled, error, valid, rightEl, dark, isRtl, t }) {
  const [focused, setFocused] = useState(false);
  const active = focused || !!value;
  const borderColor = error?"rgba(239,68,68,.5)":valid?"rgba(34,197,94,.5)":focused?"#3b82f6":t.border;
  return (
    <div style={{position:"relative",marginBottom:error?4:14}}>
      <label htmlFor={id} style={{
        position:"absolute",[isRtl?"right":"left"]:14,
        top:active?7:"50%",transform:active?"none":"translateY(-50%)",
        fontSize:active?10.5:14,fontWeight:active?600:400,
        color:error?"#f87171":valid?"#4ade80":focused?"#3b82f6":t.muted,
        transition:"all .18s cubic-bezier(.4,0,.2,1)",
        pointerEvents:"none",zIndex:1,
        letterSpacing:active?".04em":0,textTransform:active?"uppercase":"none",
      }}>{label}</label>
      <input id={id} type={type} value={value} required={required} disabled={disabled}
        autoComplete={autoComplete}
        onChange={e=>onChange(e.target.value)}
        onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
        dir={isRtl?"rtl":"ltr"}
        style={{
          width:"100%",paddingTop:22,paddingBottom:9,
          paddingLeft:isRtl?(rightEl?44:14):14,
          paddingRight:isRtl?14:(rightEl?44:14),
          background:focused?(dark?"rgba(26,86,219,.07)":"rgba(59,130,246,.03)"):t.card,
          border:`1.5px solid ${borderColor}`,
          borderRadius:10,fontSize:14.5,color:t.text,
          outline:"none",transition:"all .2s",
          boxSizing:"border-box",fontFamily:"inherit",
          boxShadow:focused?`0 0 0 3px ${dark?"rgba(59,130,246,.12)":"rgba(26,86,219,.08)"}`:undefined,
        }}/>
      {rightEl&&<div style={{position:"absolute",[isRtl?"left":"right"]:12,top:"50%",transform:"translateY(-50%)"}}>{rightEl}</div>}
      {valid&&!error&&<div style={{position:"absolute",[isRtl?"left":"right"]:rightEl?44:12,top:"50%",transform:"translateY(-50%)",color:"#4ade80",fontSize:14,fontWeight:700}}>✓</div>}
      {error&&<div style={{fontSize:11.5,color:dark?"#f87171":"#ef4444",marginTop:4,paddingLeft:isRtl?0:4}}>{error}</div>}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ══════════════════════════════════════════════════════════════════════
// Self-serve company signup is closed until the server endpoint that creates
// an organisation exists. Today every HR-admin signup is rejected by
// firestore.rules (a client may not claim is_hr) and the new account is
// deleted again, so offering the option only produced an error. Employees
// joining with an invite code still sign up, from the invite link or the
// "I have an invite code" link under the social buttons. Set to true once
// organisations can be created server-side.
const COMPANY_SIGNUP_OPEN = false;
const DEFAULT_COMPANY_ROLE = COMPANY_SIGNUP_OPEN ? "hr_admin" : "employee";

export default function AuthPage({ darkMode, setDarkMode, lang, setLang, onAuth, initialView, planLabel }) {
  const isAr = lang === "ar";
  const dark = darkMode;

  // ── State ──────────────────────────────────────────────────────────
  const [view,        setView]       = useState(initialView||"login");
  const [acctType,    setAcctType]   = useState("individual"); // "individual" | "company"
  const [email,       setEmail]      = useState("");
  const [pass,        setPass]       = useState("");
  // One full-name field. The signup form used to ask for first name, last
  // name, a repeated password, country and profession on top of email and
  // password: ten fields before anyone saw the product. Country was stored and
  // never read anywhere; profession defaults to "other" and can be set in
  // Settings; a repeated password is covered by the show-password button.
  const [fname,       setFname]      = useState("");
  // Company fields
  const [companyName, setCompanyName]= useState("");
  const [teamSize,    setTeamSize]   = useState("");
  const [companyRole, setCompanyRole]= useState(DEFAULT_COMPANY_ROLE); // "hr_admin"|"employee"
  const [inviteCode,  setInviteCode] = useState(""); // for employee joining via invite
  // UI
  const [agreeTerms,  setAgreeTerms] = useState(false);
  // Age attestation. There was no age gate at all — no date of birth, no
  // attestation, no minimum-age clause — while the product does
  // biometric-adjacent processing of a webcam feed. First-year students can
  // be 17, so for a university pilot this is a real case, not a formality.
  const [dob,         setDob]        = useState("");
  // Guardian consent for a child or teenager (off until MINOR_SIGNUP_ENABLED, see consent.js).
  const [guardian,    setGuardian]   = useState({ name: "", email: "", relation: "parent", agreed: false });
  const [legalOpen, setLegalOpen] = useState(null); // "tos" | "privacy" | null
  const [contactOpen, setContactOpen] = useState(false);
  // Unticked by default. A pre-ticked marketing box is not consent: under
  // GDPR it is explicitly invalid (CJEU C-673/17, Planet49 — a pre-checked
  // box does not amount to a freely given, unambiguous indication of
  // agreement), and it is one of the first things a university ethics
  // committee looks for. The product consent the user must actively give is
  // the Terms/Privacy checkbox below; this one is optional marketing and has
  // to be opted into.
  const [newsletter,  setNewsletter] = useState(false);
  const [showP,       setShowP]      = useState(false);
  const [remember,    setRemember]   = useState(true);
  const [loading,     setLoading]    = useState(false);
  const [social,      setSocial]     = useState("");
  const [err,         setErr]        = useState("");
  const [ok,          setOk]         = useState("");
  const [sent,        setSent]       = useState(false);
  const [touched,     setTouched]    = useState({});
  const [mounted,     setMounted]    = useState(false);
  const [shake,       setShake]      = useState(false);
  const [ssoOpen,     setSsoOpen]    = useState(false);
  const errRef = useRef(null);

  const isCompany = acctType === "company";
  const busy = loading || !!social;

  useEffect(()=>{const t=setTimeout(()=>setMounted(true),60);return()=>clearTimeout(t);},[]);
  // Reset on account type change
  useEffect(()=>{
    setErr(""); setTouched({});
    setCompanyName(""); setTeamSize("");
    setCompanyRole(DEFAULT_COMPANY_ROLE);
  },[acctType]);

  const doShake = ()=>{ setShake(true); setTimeout(()=>setShake(false),600); };
  const go = v => { setView(v); setErr(""); setOk(""); setSent(false); setTouched({}); try { window.scrollTo({top:0,behavior:"smooth"}); } catch {} };
  const touch = k => setTouched(p=>({...p,[k]:true}));

  // ── Validation ─────────────────────────────────────────────────────
  const emailValid   = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const passValid    = pass.length >= 6;
  const fnameValid   = fname.trim().length >= 1;
  const termsValid   = agreeTerms;
  const minorPath    = isMinorWithGuardianPath(dob);
  const guardianOk   = minorPath && guardianValid(guardian, email);
  const dobValid     = meetsMinimumAge(dob) || guardianOk;
  // Company specific
  const companyValid   = isCompany && companyRole === "hr_admin" ? companyName.trim().length >= 2 : true;
  const inviteValid    = isCompany && companyRole === "employee" ? inviteCode.trim().length >= 4 : true;
  // Team size is asked of the HR admin only; an employee joining with an
  // invite code never sees the field, so requiring it blocked their signup.
  const teamSizeValid  = isCompany && companyRole === "hr_admin" ? teamSize.length > 0 : true;

  const fieldErr = {
    email:       touched.email       && !emailValid    ? (isAr?"أدخل بريداً صحيحاً":"Enter a valid email") : "",
    pass:        touched.pass        && !passValid     ? (isAr?"6 أحرف على الأقل":"At least 6 characters") : "",
    fname:       touched.fname       && !fnameValid    ? (isAr?"اكتب اسمك":"Enter your name") : "",
    terms:       touched.terms       && !termsValid    ? (isAr?"يجب الموافقة على الشروط":"You must agree to the terms") : "",
    dob:         touched.dob         && !dobValid      ? (
                   !dob ? (isAr?"أدخل تاريخ ميلادك":"Enter your date of birth")
                   : ageFromDob(dob)===null ? (isAr?"تاريخ غير صحيح":"That date isn't valid")
                   : minorPath ? (isAr?"يجب أن يكمل ولي الأمر بياناته ويوافق أدناه":"A parent or guardian must complete their details and agree below")
                   : (isAr?`يجب أن يكون عمرك ${MIN_AGE} سنة أو أكثر`:`You must be ${MIN_AGE} or older`)
                 ) : "",
    companyName: touched.companyName && !companyValid  ? (isAr?"اسم الشركة مطلوب":"Company name required") : "",
    inviteCode:  touched.inviteCode  && !inviteValid   ? (isAr?"كود الدعوة مطلوب":"Invite code required") : "",
    teamSize:    touched.teamSize    && !teamSizeValid ? (isAr?"اختر حجم الفريق":"Select team size") : "",
  };

  // ── Build Firestore profile ─────────────────────────────────────────
  // Single source of truth — used by both email and social signup
  const buildProfile = (user, displayName) => {
    const name = (displayName || fname).trim().replace(/\s+/g, " ");
    const base = {
      email:          user.email || email.trim(),
      name,
      first_name:     name.split(" ")[0] || "",
      last_name:      name.split(" ").slice(1).join(" ") || "",
      newsletter,
      setup_complete: false,
      // The terms checkbox used to be validated and then thrown away — it
      // never reached this object, so nothing anywhere recorded that a user
      // had accepted anything. A data-protection officer asking "show me
      // this participant's consent record" had no answer. Stored with the
      // policy version so a later policy change can re-ask rather than
      // silently inheriting an agreement to different words.
      terms_accepted:         true,
      terms_accepted_at:      new Date().toISOString(),
      terms_version:          TERMS_VERSION,
      // Age attestation — see MIN_AGE in lib/consent.js. Stored as the date
      // the user gave, not a derived boolean, so the record stays meaningful
      // as they age and can be audited.
      date_of_birth:          dob || "",
      age_attested_at:        new Date().toISOString(),
      age_group:              ageGroupFromDob(dob) || "adult",
      ...(minorPath && guardianOk ? { guardian_consent: makeGuardianGrant(guardian) } : {}),
    };
    if (isCompany) {
      return {
        ...base,
        acct_type:    "company",
        account_type: "company",
        user_type:    companyRole,
        is_org_owner: companyRole === "hr_admin",
        is_hr:        companyRole === "hr_admin",
        company:      companyRole === "hr_admin" ? companyName.trim() : "",
        team_size:    companyRole === "hr_admin" ? teamSize : "",
        invite_code:  companyRole === "employee" ? inviteCode.trim() : "",
        // Employee: validate invite code exists
        ...(companyRole === "employee" && inviteCode.trim() ? {
          invite_validated: true
        } : {}),
      };
    } else {
      return {
        ...base,
        acct_type:    "individual",
        account_type: "individual",
        user_type:    "individual",
        is_org_owner: false,
        is_hr:        false,
        company:      "",
        team_size:    "",
      };
    }
  };

  // ── Social auth ─────────────────────────────────────────────────────
  const withSocial = async (key, fn) => {
    if (!rateOk()) { setErr(isAr?"محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى":"Too many attempts. Wait a minute and try again."); return; }
    setErr(""); setSocial(key);
    try {
      const r = await fn();
      if (!r) return;
      try {
        const existing = await getUserProfile(r.user.uid);
        if (!existing) {
          await createUserProfile(r.user.uid, buildProfile(r.user, r.user.displayName), window.__referral_code||null);
        }
      } catch(profileErr) {
        console.warn("[Auth] social profile error (non-fatal):", profileErr?.message);
      }
      onAuth(r.user, false);
    } catch(e) { setErr(getErr(e,isAr)); doShake(); }
    finally { setSocial(""); }
  };

  // ── Email submit ────────────────────────────────────────────────────
  const handleSubmit = useCallback(async e => {
    e.preventDefault();
    if (view==="login") {
      setTouched({email:true,pass:true});
      if (!emailValid||!passValid) { doShake(); return; }
    } else {
      const allTouched = {email:true,pass:true,fname:true,terms:true,dob:true,
        ...(isCompany?{companyName:true,teamSize:true}:{})};
      setTouched(allTouched);
      const valid = emailValid&&passValid&&fnameValid&&termsValid&&dobValid
        &&companyValid&&inviteValid&&teamSizeValid;
      if (!valid) { doShake(); return; }
    }
    if (!rateOk()) { setErr(isAr?"محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى":"Too many attempts. Wait a minute and try again."); return; }
    setErr(""); setLoading(true);
    try {
      if (view==="login") {
        await setRememberMe(remember).catch(()=>{});
        const c = await signInEmail(email.trim().toLowerCase(), pass);
        onAuth(c.user, false);
      } else {
        const c = await signUpEmail(email.trim().toLowerCase(), pass);
        try {
          await createUserProfile(c.user.uid, buildProfile(c.user));
        } catch(profileErr) {
          console.error("[Auth] profile creation failed:", profileErr?.message);
          try { await deleteAuthUser(); } catch {}
          // KNOWN: HR-admin signup cannot succeed. buildProfile() sets
          // is_hr:true, and firestore.rules rejects any create carrying
          // is_hr — deliberately, since org membership must be assigned
          // server-side and not claimed by the client. So this path runs
          // every time, deletes the account it just made, and previously
          // surfaced a raw Firebase permission error. Setting an org up
          // needs an Admin SDK endpoint that does not exist yet.
          //
          // Until it does, say so plainly instead of looking broken: the
          // person is not doing anything wrong and retrying will not help.
          if (isCompany && companyRole === "hr_admin") {
            setErr(isAr
              ? "إنشاء حساب شركة غير متاح حاليًا لأننا نعمل عليه. سجّل حسابًا فرديًا الآن، أو تواصل معنا لنُعدّ مؤسستك يدويًا."
              : "Company account setup isn't available yet — we're building it. Sign up as an individual for now, or contact us and we'll set your organisation up manually.");
            setLoading(false);
            doShake();
            return;
          }
          throw profileErr;
        }
        // Employee joining via a typed invite code — this previously just
        // stored the typed string on the profile with no effect (confirmed
        // by grepping the whole codebase: nothing ever read invite_code back
        // out to link a company_id). Actually redeem it now, the same way
        // InviteAccept.jsx does for the ?invite=TOKEN link flow: look up the
        // invite doc to get its company_id, then call the same secured
        // backend endpoint. A failure here is non-fatal to the signup itself
        // (the account still exists) but the user needs to know they aren't
        // actually linked to their company yet.
        if (isCompany && companyRole === "employee" && inviteCode.trim()) {
          try {
            const inviteSnap = await getDoc(doc(db, "invites", inviteCode.trim()));
            if (!inviteSnap.exists()) {
              throw new Error(isAr ? "كود الدعوة غير صحيح أو منتهي الصلاحية" : "Invite code is invalid or expired");
            }
            const inviteData = inviteSnap.data();
            const tok = await getAuthToken();
            const resp = await fetch(`${API_BASE_URL}/org/invite/accept`, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
              body: JSON.stringify({ token: inviteCode.trim(), company_id: inviteData.company_id }),
            });
            const result = await resp.json().catch(() => ({}));
            if (!resp.ok || !result.ok) throw new Error(result.error || (isAr ? "تعذر قبول الدعوة" : "Couldn't accept the invite"));
          } catch (inviteErr) {
            console.warn("[Auth] invite redemption failed:", inviteErr?.message);
            setErr((isAr
              ? "تم إنشاء حسابك، لكن كود الدعوة لم يعمل: "
              : "Your account was created, but the invite code didn't work: ") + inviteErr.message);
            onAuth(c.user, true);
            return;
          }
        }
        onAuth(c.user, true);
      }
    } catch(e) {
      const code = String(e?.code||"");
      const wrong = view==="login" && /invalid-credential|wrong-password|user-not-found/.test(code);
      setErr(getErr(e,isAr) + (wrong
        ? (isAr ? ". إذا أنشأت حسابك عبر Google فاستخدم زر Google، أو اضغط «نسيت كلمة المرور»." : ". If you signed up with Google, use the Google button, or tap Forgot password.")
        : ""));
      doShake();
      setPass(""); setShowP(false);
    } finally { setLoading(false); }
  },[view,email,pass,fname,emailValid,passValid,fnameValid,
     termsValid,dobValid,dob,companyValid,teamSizeValid,isCompany,isAr,onAuth,remember,
     companyName,teamSize,companyRole,newsletter,acctType,inviteCode,inviteValid,
     minorPath,guardianOk,guardian]);

  // ── Pre-fill invite code from URL ────────────────────────────────
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("invite") || params.get("code") || params.get("token");
    if (code) {
      setInviteCode(code);
      setAcctType("company");
      setCompanyRole("employee");
      setView("signup");
    }
  }, []);

  // ── Forgot password ─────────────────────────────────────────────────
  const handleForgot = useCallback(async e => {
    e.preventDefault();
    setTouched({email:true});
    if (!emailValid) { doShake(); return; }
    if (!rateOk()) { setErr(isAr?"محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى":"Too many attempts. Wait a minute and try again."); return; }
    setErr(""); setLoading(true);
    try {
      await resetPassword(email.trim());
      setSent(true);
      setOk(isAr?`تم إرسال رابط إعادة التعيين إلى ${email}`:`Reset link sent to ${email}`);
    } catch {
      setSent(true);
      setOk(isAr?"إذا كان البريد مسجّلاً ستتلقى رابط الإعادة قريباً":"If this email is registered, you'll receive a reset link shortly.");
    } finally { setLoading(false); }
  },[email,emailValid,isAr]);

  // ── Color tokens ────────────────────────────────────────────────────
  const t = dark ? {
    bg:"#030b14", card:"rgba(15,23,42,.85)", border:"rgba(255,255,255,.07)",
    text:"#f0f6ff", textSub:"#94a3b8", muted:"rgba(255,255,255,.3)",
    faint:"rgba(255,255,255,.04)", divider:"rgba(255,255,255,.06)",
    pillBg:"rgba(255,255,255,.05)", pillBd:"rgba(255,255,255,.08)",
    acc:"#3b82f6", accBtn:"linear-gradient(135deg,#1d4ed8 0%,#0891b2 100%)",
    shadow:"0 24px 80px rgba(0,0,0,.7),0 0 0 1px rgba(59,130,246,.08),inset 0 1px 0 rgba(255,255,255,.05)",
    tabAct:"linear-gradient(135deg,#1d4ed8,#0891b2)",tabActS:"0 3px 14px rgba(29,78,216,.4)",
  } : {
    bg:"#f0f4ff", card:"rgba(255,255,255,.95)", border:"rgba(0,0,0,.07)",
    text:"#0c1528", textSub:"#64748b", muted:"#94a3b8",
    faint:"rgba(0,0,0,.03)", divider:"rgba(0,0,0,.06)",
    pillBg:"rgba(0,0,0,.04)", pillBd:"rgba(0,0,0,.07)",
    acc:"#1a56db", accBtn:"linear-gradient(135deg,#1a56db 0%,#0891b2 100%)",
    shadow:"0 20px 60px rgba(26,86,219,.12),0 4px 20px rgba(0,0,0,.07),0 0 0 1px rgba(0,0,0,.05)",
    tabAct:"linear-gradient(135deg,#1a56db,#0891b2)",tabActS:"0 3px 14px rgba(26,86,219,.3)",
  };

  const TEAM_SIZES = [
    ["1-10","1–10"],["11-50","11–50"],["51-200","51–200"],
    ["201-500","201–500"],["500+","500+"],
  ];

  // ── Google icon ─────────────────────────────────────────────────────
  const GoogleIcon = (
    <svg width="17" height="17" viewBox="0 0 24 24">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
    </svg>
  );
  const MSIcon = (
    <svg width="17" height="17" viewBox="0 0 24 24">
      <rect x="1" y="1" width="10" height="10" fill="#f25022"/>
      <rect x="13" y="1" width="10" height="10" fill="#7fba00"/>
      <rect x="1" y="13" width="10" height="10" fill="#00a4ef"/>
      <rect x="13" y="13" width="10" height="10" fill="#ffb900"/>
    </svg>
  );

  // ── Render ──────────────────────────────────────────────────────────
  return (
    <div style={{
      minHeight:"100dvh", background:t.bg,
      display:"flex", alignItems:"flex-start", justifyContent:"center",
      fontFamily:"'Inter','IBM Plex Sans Arabic',system-ui,-apple-system,sans-serif",
      direction:isAr?"rtl":"ltr",
      padding:"clamp(24px,5vw,72px) 16px clamp(24px,4vw,40px)",
      position:"relative", overflowY:"auto",
    }}>
      <MeshBg dark={dark}/>

      {/* Back to the home page: the sign-in and sign-up screens had no way
          back to the site, so a visitor who opened them from the pricing or
          FAQ page had to use the browser's own back button. */}
      <a href="/" style={{position:"fixed",top:16,[isAr?"right":"left"]:16,zIndex:10,
        display:"inline-flex",alignItems:"center",gap:6,textDecoration:"none",
        background:t.pillBg,border:`1px solid ${t.pillBd}`,borderRadius:8,padding:"5px 11px",
        fontSize:12,fontWeight:500,color:t.textSub,backdropFilter:"blur(8px)"}}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{transform:isAr?"scaleX(-1)":"none"}}><path d="M15 18l-6-6 6-6"/></svg>
        {isAr ? "الصفحة الرئيسية" : "Home"}
      </a>

      {/* Top controls */}
      <div style={{position:"fixed",top:16,[isAr?"left":"right"]:16,display:"flex",gap:6,zIndex:10}}>
        <button onClick={()=>setLang(isAr?"en":"ar")} style={{
          background:t.pillBg,border:`1px solid ${t.pillBd}`,
          borderRadius:8,padding:"5px 11px",fontSize:12,fontWeight:500,
          color:t.textSub,cursor:"pointer",fontFamily:"inherit",backdropFilter:"blur(8px)",
        }}>{isAr?"English":"عربي"}</button>
      </div>

      <div className="pz-auth-wrap" style={{gridTemplateColumns:`minmax(0,1fr) minmax(0,${view==="signup"?500:440}px)`}}>
      <BrandPanel isAr={isAr} dark={dark}/>
      {/* Card */}
      <div className="pz-auth-card" style={{
        "data-auth-card":"",
        width:"100%",maxWidth:view==="signup"?500:420,
        position:"relative",zIndex:1,
        background:t.card,border:`1px solid ${t.border}`,borderRadius:20,
        padding:view==="signup"?"28px 28px":"36px 32px",backdropFilter:"blur(24px)",
        opacity:mounted?1:0,
        transform:`translateY(${mounted?0:20}px)${shake?" translateX(-4px)":""}`,
        transition:`opacity .4s,transform .4s${shake?", box-shadow .05s":""}`,
        boxShadow:shake?`0 0 0 2px rgba(239,68,68,.4),${t.shadow}`:t.shadow,
      }}>

        {/* Logo */}
        <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:10,marginBottom:view==="signup"?14:22}}>
          <div style={{
            width:38,height:38,borderRadius:10,flexShrink:0,
            background:"linear-gradient(135deg,#1a56db 0%,#0891b2 100%)",
            display:"flex",alignItems:"center",justifyContent:"center",
            fontSize:19,color:"#fff",boxShadow:"0 6px 20px rgba(26,86,219,.35)",
          }}><img src="/posmoz-mark-128.png" alt="Posmoz" style={{width:"100%",height:"100%",objectFit:"contain",padding:"12%",boxSizing:"border-box",background:"#0b1430",borderRadius:"inherit",display:"block"}}/></div>
          <div style={{lineHeight:1.1}}>
            <div style={{fontSize:17,fontWeight:800,color:t.text,letterSpacing:"-.025em"}}>Posmoz</div>
            <div style={{fontSize:10.5,color:t.muted,marginTop:2,letterSpacing:".05em",textTransform:"uppercase"}}>
              {isAr?"متابعة الوضعية بالذكاء الاصطناعي":"AI Posture Coaching"}
            </div>
          </div>
        </div>

        {/* ── FORGOT ─────────────────────────────────────────────── */}
        {view==="forgot" && (
          <>
            <button onClick={()=>go("login")} style={{
              background:"none",border:"none",color:t.textSub,cursor:"pointer",
              fontSize:13,display:"flex",alignItems:"center",gap:5,
              marginBottom:16,padding:0,fontFamily:"inherit",
            }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
              {isAr?"رجوع":"Back to sign in"}
            </button>
            {sent ? (
              <div style={{textAlign:"center",padding:"24px 0"}}>
                <div style={{width:56,height:56,borderRadius:"50%",margin:"0 auto 16px",
                  background:"rgba(34,197,94,.1)",border:"2px solid rgba(34,197,94,.3)",
                  display:"flex",alignItems:"center",justifyContent:"center"}}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                </div>
                <div style={{fontSize:18,fontWeight:700,color:t.text,marginBottom:8}}>{isAr?"تحقق من بريدك":"Check your email"}</div>
                <div style={{fontSize:13.5,color:t.textSub,lineHeight:1.6}}>{ok}</div>
              </div>
            ) : (
              <>
                <div style={{fontSize:19,fontWeight:700,color:t.text,marginBottom:6}}>{isAr?"نسيت كلمة المرور؟":"Forgot password?"}</div>
                <div style={{fontSize:13.5,color:t.textSub,marginBottom:22,lineHeight:1.6}}>
                  {isAr?"أدخل بريدك وسنرسل رابط إعادة التعيين":"Enter your email and we'll send a reset link."}
                </div>
                <form onSubmit={handleForgot} noValidate>
                  <FloatInput id="f-email" label={isAr?"البريد الإلكتروني":"Email address"}
                    type="email" value={email} onChange={v=>{setEmail(v);touch("email");}}
                    autoComplete="email" required dark={dark} isRtl={isAr} t={t}
                    error={fieldErr.email} valid={emailValid&&touched.email}/>
                  {err&&<AlertBox msg={err} dark={dark}/>}
                  <button type="submit" disabled={busy} style={{
                    width:"100%",padding:"13px 0",background:t.accBtn,
                    border:"none",borderRadius:10,fontSize:14.5,fontWeight:700,
                    color:"#fff",cursor:busy?"wait":"pointer",fontFamily:"inherit",
                    boxShadow:"0 6px 24px rgba(26,86,219,.28)",
                  }}>
                    {loading?<div style={{width:17,height:17,border:"2.5px solid rgba(255,255,255,.3)",borderTopColor:"#fff",borderRadius:"50%",animation:"spin 1s linear infinite",margin:"0 auto"}}/>:(isAr?"إرسال رابط إعادة التعيين":"Send reset link")}
                  </button>
                </form>
              </>
            )}
          </>
        )}

        {/* ── LOGIN / SIGNUP ──────────────────────────────────────── */}
        {view!=="forgot" && (
          <>
            {/* Tab Sign In / Sign Up */}
            <div style={{display:"flex",background:t.faint,border:`1px solid ${t.border}`,borderRadius:11,padding:4,marginBottom:view==="signup"?14:22,gap:4}}>
              {[["login",isAr?"تسجيل الدخول":"Sign In"],["signup",isAr?"إنشاء حساب":"Sign Up"]].map(([v,l])=>(
                <button key={v} onClick={()=>go(v)} style={{
                  flex:1,padding:"9px 0",fontSize:13.5,fontWeight:600,
                  color:view===v?"#fff":t.textSub,
                  background:view===v?t.tabAct:"transparent",
                  border:"none",borderRadius:8,cursor:"pointer",
                  transition:"all .25s",fontFamily:"inherit",
                  boxShadow:view===v?t.tabActS:"none",
                }}>{l}</button>
              ))}
            </div>

            {/* Title */}
            <div style={{textAlign:"center",marginBottom:view==="signup"?10:18}}>
              <h1 style={{fontSize:20,fontWeight:800,color:t.text,letterSpacing:"-.02em",margin:"0 0 8px"}}>
                {view==="signup"?(isAr?"ابدأ تجربتك المجانية":"Start your free trial"):(isAr?"أهلاً بعودتك":"Welcome back")}
              </h1>
              {view==="signup"
                ? <div style={{display:"inline-flex",alignItems:"center",gap:6,
                    background:"rgba(16,217,160,.08)",border:"1px solid rgba(16,217,160,.18)",
                    borderRadius:99,padding:"5px 14px"}}>
                    <span style={{width:5,height:5,borderRadius:"50%",background:"#10d9a0",flexShrink:0}}/>
                    <span style={{fontSize:11.5,color:"#10d9a0",fontWeight:600}}>
                      {isAr?"5 جلسات مجانية · بدون بطاقة بنكية":"5 free sessions · No credit card"}
                    </span>
                  </div>
                : <p style={{fontSize:13,color:t.textSub,margin:0}}>
                    {isAr?"سجّل دخول للمتابعة من حيث توقفت":"Sign in to continue where you left off"}
                  </p>
              }
            </div>

            {/* ── ACCOUNT TYPE TOGGLE (signup only) ── */}
            {view==="signup" && COMPANY_SIGNUP_OPEN && (
              <div style={{display:"flex",background:t.faint,border:`1px solid ${t.border}`,
                borderRadius:10,padding:3,marginBottom:12,gap:3}}>
                {[
                  {id:"individual",en:"Personal use",ar:"استخدام شخصي",color:"rgba(59,130,246,.4)",colorBg:"rgba(59,130,246,.14)",textColor:"#60a5fa"},
                  {id:"company",en:"Company / team",ar:"شركة / فريق",color:"rgba(16,185,129,.4)",colorBg:"rgba(16,185,129,.14)",textColor:"#34d399"},
                ].map(m=>(
                  <button key={m.id} type="button" onClick={()=>setAcctType(m.id)}
                    style={{
                      flex:1,padding:"8px 4px",border:"none",borderRadius:8,
                      fontSize:12.5,fontWeight:700,cursor:"pointer",fontFamily:"inherit",
                      background:acctType===m.id?m.colorBg:"transparent",
                      color:acctType===m.id?m.textColor:t.muted,
                      boxShadow:acctType===m.id?`inset 0 0 0 1.5px ${m.color}`:"none",
                      transition:"all .2s",
                    }}>
                    {isAr?m.ar:m.en}
                  </button>
                ))}
              </div>
            )}

            {/* While company signup is closed, the only company path is an
                employee joining with an invite code. Invite links switch to it
                on their own; this link is for someone who has only the code. */}
            {view==="signup" && !COMPANY_SIGNUP_OPEN && (
              <div style={{textAlign:"center",marginBottom:12,fontSize:12,color:t.textSub}}>
                {isCompany && <span>{isAr?"ستنضم إلى فريق شركتك بكود دعوة. ":"Joining your company's team with an invite code. "}</span>}
                <button type="button" onClick={()=>setAcctType(isCompany?"individual":"company")}
                  style={{background:"none",border:"none",padding:"2px 4px",cursor:"pointer",
                    font:"inherit",fontSize:12,color:t.acc,textDecoration:"underline"}}>
                  {isCompany
                    ? (isAr?"تسجيل حساب شخصي":"Sign up for personal use")
                    : (isAr?"لدي كود دعوة من شركتي":"I have an invite code from my company")}
                </button>
              </div>
            )}

            {/* The "1 Account -- 2 Details" progress indicator that used to
                sit here was decorative: there was no step state anywhere in
                this component, both circles were hard-coded to the active
                colour, and every field renders on one screen. It told the
                visitor there were two stages and that they were somehow on
                both. A single-screen form does not need a progress bar, and
                an invented one is worse than none. */}

            {/* The plan chosen on the pricing page. Its buttons link to
                /auth?mode=signup&plan=professional&billing=yearly, and App
                does honour that after signup (it routes to pricing with the
                plan pre-selected) — but the form said nothing about it, so
                the visitor had no reason to believe their choice survived
                the click. */}
            {view==="signup" && planLabel && (
              <div style={{
                display:"flex",alignItems:"center",justifyContent:"center",gap:8,
                marginBottom:12,padding:"9px 12px",borderRadius:9,
                background:"rgba(26,86,219,.06)",
                border:`1px solid rgba(26,86,219,.18)`,
                fontSize:12,color:t.textSub,textAlign:"center",
              }}>
                <span>{isAr?"الباقة المختارة:":"Selected plan:"}</span>
                <strong style={{color:t.text,fontWeight:700}}>{planLabel}</strong>
              </div>
            )}

            {/* Social buttons */}
            <div style={{display:"flex",gap:8,marginBottom:view==="signup"?10:14}}>
              <SocialBtn icon={GoogleIcon} label={MICROSOFT_SIGNIN_ENABLED ? "Google" : (isAr?"المتابعة بحساب Google":"Continue with Google")}
                onClick={()=>withSocial("google",signInGoogle)}
                loading={social==="google"} disabled={busy} dark={dark} t={t}/>
              {MICROSOFT_SIGNIN_ENABLED && <SocialBtn icon={MSIcon} label={isAr?"مايكروسوفت":"Microsoft"}
                onClick={()=>withSocial("microsoft",signInMicrosoft)}
                loading={social==="microsoft"} disabled={busy} dark={dark} t={t}/>}
            </div>

            {/* Enterprise SSO entry — login only. Signup goes through the
                normal flow; SSO provisions the account on first sign-in. */}
            {view==="login" && SSO_LOGIN_OPEN && (
              <div style={{marginBottom:10,textAlign:"center"}}>
                <button type="button" onClick={()=>{setErr("");setSsoOpen(v=>!v);}}
                  aria-expanded={ssoOpen}
                  style={{background:"none",border:"none",padding:"2px 4px",cursor:"pointer",
                    font:"inherit",fontSize:11.5,color:t.muted,textDecoration:"underline"}}>
                  {isAr?"تسجيل الدخول بحساب شركتك (SSO)":"Sign in with your company account (SSO)"}
                </button>
              </div>
            )}
            {SSO_LOGIN_OPEN && ssoOpen && view==="login" && (
              <div style={{marginBottom:14,display:"flex",justifyContent:"center"}}>
                <Suspense fallback={
                  <div style={{fontSize:11.5,color:t.muted,padding:"14px 0"}}>
                    {isAr?"جاري التحميل…":"Loading…"}
                  </div>}>
                  {/* Pass the page's own theme through — the panel otherwise
                      falls back to its hardcoded dark palette and renders as
                      a dark card inside the light-mode auth screen. */}
                  <SSOLoginPanel lang={lang}
                    cs={{ card:t.card, border:t.border, text:t.text, muted:t.textSub }}
                    onSuccess={()=>setSsoOpen(false)}
                    onError={(m)=>setErr(m)}/>
                </Suspense>
              </div>
            )}

            {/* Divider */}
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:view==="signup"?12:16}}>
              <div style={{flex:1,height:1,background:t.divider}}/>
              <span style={{fontSize:11.5,color:t.muted,whiteSpace:"nowrap"}}>{isAr?"أو بالبريد الإلكتروني":"or with email"}</span>
              <div style={{flex:1,height:1,background:t.divider}}/>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} noValidate>

              {/* Name row — signup only */}
              {view==="signup" && (
                <FloatInput id="fname" label={isAr?"الاسم":"Full name"}
                  value={fname} onChange={v=>{setFname(v);touch("fname");}}
                  autoComplete="name" required dark={dark} isRtl={isAr} t={t}
                  error={fieldErr.fname} valid={fnameValid&&touched.fname}/>
              )}

              {/* Email */}
              <FloatInput id="email"
                label={isAr?"البريد الإلكتروني":(isCompany&&view==="signup"?"Work email":"Email address")}
                type="email" value={email} onChange={v=>{setEmail(v);touch("email");}}
                autoComplete="email" required dark={dark} isRtl={isAr} t={t}
                error={fieldErr.email} valid={emailValid&&touched.email}/>

              {/* Password */}
              <FloatInput id="pass" label={isAr?"كلمة المرور":"Password"}
                type={showP?"text":"password"} value={pass}
                onChange={v=>{setPass(v);touch("pass");}}
                autoComplete={view==="login"?"current-password":"new-password"}
                required dark={dark} isRtl={isAr} t={t}
                error={fieldErr.pass} valid={passValid&&touched.pass}
                rightEl={<EyeBtn show={showP} toggle={()=>setShowP(v=>!v)} dark={dark}/>}/>

              {/* Signup-only fields */}
              {view==="signup" && (<>
                <PwStrength pass={pass} dark={dark} isAr={isAr}/>

                {/* ══ COMPANY FIELDS ═════════════════════════════════ */}
                {isCompany && (<>

                  {/* Role selector — HR or Employee */}
                  {COMPANY_SIGNUP_OPEN && <div style={{marginBottom:12}}>
                    <div style={{fontSize:11.5,fontWeight:600,color:t.textSub,
                      letterSpacing:".06em",textTransform:"uppercase",marginBottom:8}}>
                      {isAr?"أنا...":"I am..."}
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
                      {[
                        {id:"hr_admin", icon:"👔",
                          en:"Setting up my company", ar:"أنشئ حساب الشركة",
                          sub:isAr?"HR Admin — أنشئ مساحة العمل وادعُ الفريق":"HR Admin — create workspace & invite team",
                          // Self-serve org creation is blocked server-side by
                          // design (firestore.rules rejects a client-claimed
                          // is_hr — org membership must be assigned
                          // server-side) and the Admin SDK endpoint that
                          // would do it safely doesn't exist yet. The form
                          // still lets someone fill it in and only explains
                          // this after they submit and it's deleted/rolled
                          // back — flagging it here up front instead of
                          // letting them discover it at the end.
                          comingSoon:true},
                        {id:"employee", icon:"🧑‍💻",
                          en:"Joining my team", ar:"أنضم لفريقي",
                          sub:isAr?"لدي كود دعوة من HR":"I have an invite code from HR"},
                      ].map(r=>(
                        <button key={r.id} type="button" onClick={()=>{setCompanyRole(r.id);}}
                          style={{
                            position:"relative",
                            padding:"14px 12px",borderRadius:12,cursor:"pointer",textAlign:isAr?"right":"left",
                            background:companyRole===r.id?"rgba(26,86,219,.1)":t.faint,
                            border:`1.5px solid ${companyRole===r.id?"rgba(26,86,219,.5)":t.border}`,
                            transition:"all .18s",fontFamily:"inherit",
                            boxShadow:companyRole===r.id?"0 0 0 3px rgba(26,86,219,.08)":"none",
                          }}>
                          {r.comingSoon&&(
                            <div style={{position:"absolute",top:8,insetInlineEnd:8,fontSize:9,fontWeight:800,
                              padding:"2px 7px",borderRadius:99,background:"rgba(217,119,6,.15)",
                              border:"1px solid rgba(217,119,6,.35)",color:"#d97706",letterSpacing:".03em"}}>
                              {isAr?"قريباً":"COMING SOON"}
                            </div>
                          )}
                          <div style={{fontSize:20,marginBottom:6}}>{r.icon}</div>
                          <div style={{fontSize:13.5,fontWeight:700,color:companyRole===r.id?"#60a5fa":t.text,marginBottom:4,lineHeight:1.3}}>
                            {isAr?r.ar:r.en}
                          </div>
                          <div style={{fontSize:11.5,color:t.textSub,lineHeight:1.4}}>{r.sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>}

                  {/* HR Admin fields */}
                  {companyRole==="hr_admin" && (<>
                    <FloatInput id="companyName" label={isAr?"اسم الشركة":"Company name"}
                      value={companyName} onChange={v=>{setCompanyName(v);touch("companyName");}}
                      autoComplete="organization" required dark={dark} isRtl={isAr} t={t}
                      error={fieldErr.companyName} valid={companyValid&&touched.companyName}/>
                    <Select
                      label={isAr?"حجم الفريق":"Team size"}
                      value={teamSize} onChange={v=>{setTeamSize(v);touch("teamSize");}}
                      options={TEAM_SIZES} required error={fieldErr.teamSize}
                      dark={dark} t={t}
                      placeholder={isAr?"اختر حجم الفريق":"Select team size"}/>
                    {/* Info banner */}
                    <div style={{
                      display:"flex",alignItems:"flex-start",gap:10,
                      padding:"11px 13px",borderRadius:10,marginBottom:4,
                      background:"rgba(16,217,160,.06)",border:"1px solid rgba(16,217,160,.2)",
                    }}>
                      <span style={{fontSize:15,flexShrink:0}}>💡</span>
                      <p style={{fontSize:12,color:"#6ee7b7",lineHeight:1.6,margin:0}}>
                        {isAr
                          ? "بعد التسجيل ستجد رابط الدعوة في لوحة HR لترسله إلى فريقك."
                          : "After signup you'll get an invite link in your HR dashboard to share with your team."}
                      </p>
                    </div>
                  </>)}

                  {/* Employee invite code field */}
                  {companyRole==="employee" && (<>
                    <FloatInput id="inviteCode" label={isAr?"كود الدعوة":"Invite code"}
                      value={inviteCode} onChange={v=>{setInviteCode(v.trim());touch("inviteCode");}}
                      autoComplete="off" required dark={dark} isRtl={isAr} t={t}
                      error={fieldErr.inviteCode} valid={inviteValid&&touched.inviteCode}/>
                    {/* Info banner */}
                    <div style={{
                      display:"flex",alignItems:"flex-start",gap:10,
                      padding:"11px 13px",borderRadius:10,marginBottom:4,
                      background:"rgba(79,124,249,.06)",border:"1px solid rgba(79,124,249,.2)",
                    }}>
                      <span style={{fontSize:15,flexShrink:0}}>📨</span>
                      <p style={{fontSize:12,color:"#93c5fd",lineHeight:1.6,margin:0}}>
                        {isAr
                          ? "ستجد الكود في البريد الذي أرسله إليك مسؤول HR أو مسؤول الشركة."
                          : "Find your invite code in the email sent by your HR admin or company manager."}
                      </p>
                    </div>
                  </>)}

                </>)}

                {/* Date of birth — age attestation.
                    Placed immediately before the Terms because it is part of
                    the same "can this person lawfully agree to this" block,
                    and a reviewer reads them together. */}
                <div style={{marginBottom:10}}>
                  <label htmlFor="dob" style={{
                    display:"block",fontSize:11.5,color:t.textSub,fontWeight:600,
                    marginBottom:5,textAlign:isAr?"right":"left"}}>
                    {isAr?"تاريخ الميلاد":"Date of birth"}
                  </label>
                  <input id="dob" type="date" value={dob}
                    onChange={e=>{setDob(e.target.value);touch("dob");}}
                    onBlur={()=>touch("dob")}
                    max={new Date().toISOString().slice(0,10)}
                    autoComplete="bday"
                    aria-invalid={fieldErr.dob?"true":"false"}
                    aria-describedby={fieldErr.dob?"dob-err":"dob-hint"}
                    style={{
                      width:"100%",boxSizing:"border-box",padding:"11px 13px",
                      borderRadius:10,fontSize:14,fontFamily:"inherit",
                      background:dark?"rgba(255,255,255,.03)":"rgba(0,0,0,.02)",
                      color:t.text,
                      border:`1.5px solid ${fieldErr.dob?"rgba(239,68,68,.5)":t.border}`,
                      outline:"none",colorScheme:dark?"dark":"light",
                      direction:"ltr",textAlign:isAr?"right":"left"}}/>
                  {fieldErr.dob
                    ? <div id="dob-err" style={{fontSize:11,color:"#ef4444",marginTop:4,textAlign:isAr?"right":"left"}}>{fieldErr.dob}</div>
                    : <div id="dob-hint" style={{fontSize:11,color:t.muted,marginTop:4,textAlign:isAr?"right":"left"}}>
                        {minorPath
                          ? (isAr?"أقل من 18 سنة: نحتاج إلى موافقة ولي الأمر.":"Under 18: a parent or guardian's consent is needed.")
                          : (isAr?`Posmoz متاح لمن عمرهم ${MIN_AGE} سنة أو أكثر.`:`Posmoz is for people aged ${MIN_AGE} and over.`)}
                      </div>}
                </div>

                {/* Guardian consent (child or teenager). Filled in by the parent or legal
                    guardian, with their own email, and recorded with version and time. */}
                {minorPath && (
                  <div style={{marginBottom:12,padding:"12px 13px",borderRadius:10,
                    border:`1.5px solid ${guardianOk?"rgba(26,86,219,.3)":t.border}`,background:"rgba(26,86,219,.03)"}}>
                    <div style={{fontSize:12.5,fontWeight:700,color:t.text,marginBottom:8,textAlign:isAr?"right":"left"}}>
                      {isAr?"موافقة ولي الأمر":"Parent or guardian consent"}
                    </div>
                    <FloatInput id="gName" label={isAr?"اسم ولي الأمر":"Guardian's full name"}
                      value={guardian.name} onChange={v=>setGuardian(g=>({...g,name:v}))}
                      autoComplete="off" required dark={dark} isRtl={isAr} t={t}/>
                    <FloatInput id="gEmail" type="email" label={isAr?"البريد الإلكتروني لولي الأمر":"Guardian's email"}
                      value={guardian.email} onChange={v=>setGuardian(g=>({...g,email:v}))}
                      autoComplete="off" required dark={dark} isRtl={isAr} t={t}/>
                    <div style={{display:"flex",gap:8,marginBottom:8}}>
                      {[["parent",isAr?"الأب أو الأم":"Parent"],["legal_guardian",isAr?"ولي أمر قانوني":"Legal guardian"]].map(([k,l])=>(
                        <button key={k} type="button" onClick={()=>setGuardian(g=>({...g,relation:k}))}
                          aria-pressed={guardian.relation===k}
                          style={{flex:1,padding:"8px 10px",borderRadius:8,fontSize:12,fontFamily:"inherit",cursor:"pointer",
                            background:guardian.relation===k?"rgba(26,86,219,.1)":"transparent",color:t.text,
                            border:`1.5px solid ${guardian.relation===k?"rgba(26,86,219,.45)":t.border}`}}>{l}</button>
                      ))}
                    </div>
                    <label style={{display:"flex",alignItems:"flex-start",gap:9,cursor:"pointer",fontSize:11.5,color:t.textSub,lineHeight:1.6,textAlign:isAr?"right":"left"}}>
                      <input type="checkbox" checked={guardian.agreed} onChange={e=>setGuardian(g=>({...g,agreed:e.target.checked}))} style={{marginTop:3}}/>
                      <span>{isAr
                        ? "أنا ولي أمر هذا الطفل، وأوافق على معالجة صور الكاميرا على الجهاز لتحسين وضعية جلوسه، كما هو موضح في سياسة الخصوصية."
                        : "I am this child's parent or legal guardian and I agree to their camera images being processed on the device for posture coaching, as described in the Privacy Policy."}</span>
                    </label>
                  </div>
                )}

                {/* Terms */}
                <div style={{marginBottom:8}}>
                  <label style={{display:"flex",alignItems:"flex-start",gap:11,cursor:"pointer",
                    padding:"9px 11px",borderRadius:10,
                    background:fieldErr.terms?"rgba(239,68,68,.05)":agreeTerms?"rgba(26,86,219,.04)":"transparent",
                    border:`1.5px solid ${fieldErr.terms?"rgba(239,68,68,.45)":agreeTerms?"rgba(26,86,219,.3)":t.border}`,
                    transition:"all .2s"}}>
                    {/* Was a plain <div onClick>, not a real control — invisible
                        to screen readers and unreachable by keyboard, so a
                        keyboard-only user had no way to accept Terms and
                        finish signup. */}
                    <div onClick={()=>{setAgreeTerms(v=>!v);touch("terms");}}
                      role="checkbox" aria-checked={agreeTerms} tabIndex={0}
                      aria-label={isAr?"أوافق على شروط الاستخدام وسياسة الخصوصية":"I agree to the Terms of Service and Privacy Policy"}
                      onKeyDown={e=>{ if(e.key===" "||e.key==="Enter"){ e.preventDefault(); setAgreeTerms(v=>!v); touch("terms"); } }}
                      style={{
                      width:20,height:20,borderRadius:5,flexShrink:0,marginTop:1,
                      background:agreeTerms?t.accBtn:"transparent",
                      border:`2px solid ${fieldErr.terms?"rgba(239,68,68,.6)":agreeTerms?t.acc:t.border}`,
                      display:"flex",alignItems:"center",justifyContent:"center",
                      transition:"all .15s",cursor:"pointer",
                    }}>
                      {agreeTerms&&<svg width="11" height="11" viewBox="0 0 12 12" fill="none"><polyline points="2 6 5 9 10 3" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                    </div>
                    <span style={{fontSize:13,color:t.textSub,lineHeight:1.55}}>
                      {isAr?"أوافق على":"I agree to the"}{" "}
                      <button type="button" onClick={(e)=>{e.stopPropagation();setLegalOpen("tos");}} style={{background:"none",border:"none",padding:0,color:t.acc,textDecoration:"underline",fontWeight:600,fontSize:"inherit",fontFamily:"inherit",cursor:"pointer"}}>{isAr?"شروط الاستخدام":"Terms of Service"}</button>
                      {" "}{isAr?"و":"and"}{" "}
                      <button type="button" onClick={(e)=>{e.stopPropagation();setLegalOpen("privacy");}} style={{background:"none",border:"none",padding:0,color:t.acc,textDecoration:"underline",fontWeight:600,fontSize:"inherit",fontFamily:"inherit",cursor:"pointer"}}>{isAr?"سياسة الخصوصية":"Privacy Policy"}</button>
                      <span style={{color:"#ef4444",marginLeft:2}}>*</span>
                    </span>
                  </label>
                  {fieldErr.terms&&<div style={{fontSize:11.5,color:"#ef4444",marginTop:5,display:"flex",alignItems:"center",gap:4}}><span>⚠</span>{fieldErr.terms}</div>}
                </div>

                {/* Newsletter */}
                <label style={{display:"flex",alignItems:"center",gap:10,cursor:"pointer",marginBottom:4,
                  padding:"8px 11px",borderRadius:9,
                  background:newsletter?"rgba(26,86,219,.05)":"transparent",
                  border:`1px solid ${newsletter?"rgba(26,86,219,.2)":t.border}`,
                  transition:"all .2s"}}>
                  <div onClick={()=>setNewsletter(v=>!v)}
                    role="checkbox" aria-checked={newsletter} tabIndex={0}
                    aria-label={isAr?"أريد تلقي نصائح وتحديثات Posmoz":"Send me Posmoz tips and updates"}
                    onKeyDown={e=>{ if(e.key===" "||e.key==="Enter"){ e.preventDefault(); setNewsletter(v=>!v); } }}
                    style={{
                    width:18,height:18,borderRadius:4,flexShrink:0,
                    background:newsletter?"rgba(26,86,219,.9)":"transparent",
                    border:`1.5px solid ${newsletter?t.acc:t.border}`,
                    display:"flex",alignItems:"center",justifyContent:"center",
                    transition:"all .15s",cursor:"pointer",
                  }}>
                    {newsletter&&<svg width="10" height="10" viewBox="0 0 12 12" fill="none"><polyline points="2 6 5 9 10 3" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                  </div>
                  <span style={{fontSize:12.5,color:t.textSub,lineHeight:1.4}}>
                    {isAr?"أريد تلقي نصائح وتحديثات Posmoz":"Send me Posmoz tips and updates"}
                  </span>
                </label>
              </>)}

              {/* Remember me — login only */}
              {view==="login" && (
                <label style={{display:"flex",alignItems:"center",gap:8,marginBottom:12,cursor:"pointer"}}>
                  <input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}
                    style={{width:16,height:16,accentColor:t.acc,cursor:"pointer",flexShrink:0}}/>
                  <span style={{fontSize:13,color:t.textSub}}>{isAr?"تذكرني على هذا الجهاز":"Remember me on this device"}</span>
                </label>
              )}

              {/* Forgot link — login only */}
              {view==="login" && (
                <div style={{textAlign:isAr?"left":"right",marginBottom:14,marginTop:-6}}>
                  <button type="button" onClick={()=>go("forgot")} style={{
                    background:"none",border:"none",fontSize:12.5,
                    color:t.acc,cursor:"pointer",padding:0,fontFamily:"inherit",
                  }}>{isAr?"نسيت كلمة المرور؟":"Forgot password?"}</button>
                </div>
              )}

              {err&&<div ref={errRef}><AlertBox msg={err} dark={dark}/></div>}

              {/* Submit */}
              <button type="submit" disabled={busy} style={{
                width:"100%",padding:"12px 0",marginBottom:10,
                background:busy?"rgba(26,86,219,.4)":t.accBtn,
                border:"none",borderRadius:10,fontSize:14.5,fontWeight:700,
                color:"#fff",cursor:busy?"wait":"pointer",
                boxShadow:busy?"none":"0 6px 24px rgba(26,86,219,.28)",
                transition:"all .25s",display:"flex",alignItems:"center",
                justifyContent:"center",gap:8,fontFamily:"inherit",
              }}>
                {loading
                  ? <div style={{width:17,height:17,border:"2.5px solid rgba(255,255,255,.3)",borderTopColor:"#fff",borderRadius:"50%",animation:"spin 1s linear infinite"}}/>
                  : view==="login"
                    ? (isAr?"تسجيل الدخول →":"Sign In →")
                    : (isAr?"إنشاء الحساب →":"Create Account →")}
              </button>
            </form>
          </>
        )}

        {/* Footer */}
        <div style={{textAlign:"center",marginTop:16,fontSize:12,color:t.muted}}>
          {isAr?"للدعم:":"Need help?"}{" "}
          <button type="button" onClick={()=>setContactOpen(true)} style={{background:"none",border:"none",padding:0,color:t.acc,textDecoration:"none",fontWeight:500,fontSize:"inherit",fontFamily:"inherit",cursor:"pointer"}}>{isAr?"تواصل معنا":"Contact us"}</button>
        </div>
      </div>

      </div>

      {legalOpen && <LegalModal doc={legalOpen} onClose={()=>setLegalOpen(null)} />}
      {contactOpen && <ContactModal isAr={isAr} supportEmail={SUPPORT_EMAIL} onClose={()=>setContactOpen(false)} />}

      <style>{`
        @keyframes spin      { to { transform:rotate(360deg) } }
        @keyframes slideDown { from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none} }
        @keyframes popIn     { from{opacity:0;transform:scale(.6)}to{opacity:1;transform:scale(1)} }
        @keyframes pzRise    { from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none} }
        .pz-auth-wrap{position:relative;z-index:1;width:100%;max-width:1120px;margin:auto;display:grid;gap:56px;align-items:center}
        .pz-auth-card{justify-self:center;width:100%}
        .pz-auth-card > *{animation:pzRise .55s cubic-bezier(.16,1,.3,1) both}
        .pz-auth-card > *:nth-child(2){animation-delay:.05s}
        .pz-auth-card > *:nth-child(3){animation-delay:.1s}
        .pz-auth-card > *:nth-child(4){animation-delay:.15s}
        .pz-auth-card > *:nth-child(5){animation-delay:.2s}
        .pz-auth-card > *:nth-child(6){animation-delay:.25s}
        .pz-auth-card > *:nth-child(n+7){animation-delay:.3s}
        .pz-auth-card button[type=submit]:not(:disabled):hover{transform:translateY(-1px);filter:brightness(1.06)}
        .pz-auth-card button[type=submit]:not(:disabled):active{transform:translateY(0) scale(.99)}
        @media (max-width:960px){ .pz-auth-wrap{grid-template-columns:minmax(0,1fr)!important;max-width:520px;padding-top:36px} .pz-auth-brand{display:none!important} }
        @media (prefers-reduced-motion:reduce){ .pz-auth-card > *, .pz-auth-brand *{animation:none!important} }
        input::placeholder   { color:${dark?"rgba(255,255,255,.18)":"rgba(0,0,0,.22)"}!important }
        input:-webkit-autofill {
          -webkit-box-shadow:0 0 0 100px ${dark?"#0d1829":"#f0f4ff"} inset!important;
          -webkit-text-fill-color:${dark?"#f0f6ff":"#0c1528"}!important;
        }
        *{box-sizing:border-box;margin:0;padding:0}
        button:focus-visible,input:focus-visible{outline:2px solid ${t.acc};outline-offset:2px}
        h1,h2,p{margin:0}
      `}</style>
    </div>
  );
}
