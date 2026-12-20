/**
 * Posmoz — In-App Help Center
 * FAQ + quick start guides, bilingual AR/EN
 * No external deps — pure React with search
 */
import { SUPPORT_EMAIL } from "./config/contact.js";
import React, { useState, useMemo } from "react";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";

const FAQ = [
  {
    category: "camera",      category_ar: "الكاميرا",
    q_en: "Why is my camera not working?",
    q_ar: "لماذا لا تعمل كاميرتي؟",
    a_en: "Click 'Allow' when your browser asks for camera permission. If you already denied it, click the camera icon in your browser's address bar and select 'Allow'. Make sure no other app is using your camera at the same time.",
    a_ar: "انقر على 'السماح' عندما يطلب منك المتصفح إذن الكاميرا. إذا رفضت سابقاً، انقر على أيقونة الكاميرا في شريط العنوان واختر 'السماح'. تأكد من أن تطبيقاً آخر لا يستخدم الكاميرا.",
  },
  {
    category: "score",       category_ar: "النتيجة",
    q_en: "How is my posture score calculated?",
    q_ar: "كيف تُحسب نتيجة وضعيتي؟",
    a_en: "Posmoz tracks 33 body landmarks with MediaPipe Pose and derives 13 posture metrics from them. The score is a weighted average of those metrics — the heaviest are forward head position (18%), neck lean (14%), spine lean (9%), screen distance (8%) and shoulder level (7%), with trunk flexion, rotation, shoulder elevation, head tilt and others making up the rest. A metric the camera cannot measure reliably is dropped from the average rather than guessed, so the score always reflects what was actually visible. 100 = ideal, 0 = very poor.",
    a_ar: "Posmoz بيتتبع 33 نقطة في الجسم عن طريق MediaPipe Pose، وبيستخرج منها 13 مقياس للوضعية. الدرجة متوسط مرجّح للمقاييس دي — أتقلها وزناً: الرأس الأمامي (18٪)، ميل الرقبة (14٪)، ميل العمود الفقري (9٪)، مسافة الشاشة (8٪)، ومستوى الكتفين (7٪)، والباقي موزّع على انحناء الجذع ودورانه وارتفاع الكتفين وميل الرأس وغيرهم. أي مقياس الكاميرا مش قادرة تقيسه بثقة بيتشال من المتوسط بدل ما يتخمّن، فالدرجة دايماً بتعبّر عن اللي اتشاف فعلاً. 100 = مثالي، 0 = ضعيف جداً.",
  },
  {
    category: "billing",     category_ar: "الفواتير",
    q_en: "Can I switch from monthly to annual billing?",
    q_ar: "هل يمكنني التحويل من الفوترة الشهرية إلى السنوية؟",
    a_en: "Yes. Message us on WhatsApp from the Pricing page with the annual plan you want. A year costs the same as 10 months, so two months are free: 1,490, 2,490 and 3,990 EGP in Egypt, or $59.99, $99.99 and $149.99 elsewhere, for Basic, Pro and Elite. We tell you the price before anything changes.",
    a_ar: "أيوه. ابعتلنا على واتساب من صفحة الأسعار بالخطة السنوية اللي عايزها. السنة بسعر 10 شهور، يعني شهرين مجاناً: 1,490 و2,490 و3,990 جنيه في مصر، أو 59.99 و99.99 و149.99 دولار برة مصر، لـ Basic وPro وElite. بنقولك السعر قبل أي تغيير.",
  },
  {
    category: "billing",     category_ar: "الفواتير",
    q_en: "How do I cancel my subscription?",
    q_ar: "كيف ألغي اشتراكي؟",
    a_en: "Go to Settings → Billing → Cancel Subscription. Your access continues until the end of your current billing period. You can re-subscribe at any time.",
    a_ar: "اذهب إلى الإعدادات ← الفواتير ← إلغاء الاشتراك. يستمر وصولك حتى نهاية دورة الفوترة الحالية.",
  },
  {
    category: "privacy",     category_ar: "الخصوصية",
    q_en: "Does Posmoz record or store my video?",
    q_ar: "هل يسجل Posmoz أو يحفظ الفيديو الخاص بي؟",
    a_en: "No. Posmoz processes your camera feed locally in your browser. We only send anonymized posture scores and measurements to our servers — never video or images.",
    a_ar: "لا. يعالج Posmoz صورة الكاميرا محلياً في متصفحك. نرسل فقط نتائج وضعية الجسم المجهولة — وليس الفيديو أو الصور أبداً.",
  },
  {
    category: "enterprise",  category_ar: "المؤسسات",
    q_en: "How do I add my team members?",
    q_ar: "كيف أضيف أعضاء فريقي؟",
    a_en: "HR admins can add team members in two ways: 1) Send individual email invitations from the HR Panel, 2) Bulk import via CSV upload (up to 500 employees at once).",
    a_ar: "يمكن لمسؤولي HR إضافة أعضاء الفريق بطريقتين: 1) إرسال دعوات بريد إلكتروني فردية من لوحة HR، 2) استيراد مجمع عبر CSV (حتى 500 موظف دفعة واحدة).",
  },
  {
    category: "enterprise",  category_ar: "المؤسسات",
    q_en: "Does Posmoz support Single Sign-On (SSO)?",
    q_ar: "هل يدعم Posmoz تسجيل الدخول الموحد SSO؟",
    a_en: "Google and Microsoft sign-in work out of the box on every plan. SAML 2.0 single sign-on (Azure AD, Okta, Google Workspace, or any SAML 2.0 IdP) is available on Enterprise and is provisioned with our team during onboarding — it is not a self-serve switch, because the identity provider has to be registered on our side first. Once provisioned, your admin manages it under Enterprise → Security → SAML SSO, and users sign in via the \"Sign in with your company account\" link on the login screen.",
    a_ar: "الدخول بجوجل ومايكروسوفت شغال على طول في كل الباقات. أما SAML 2.0 (Azure AD أو Okta أو Google Workspace أو أي مزود SAML) فمتاح في باقة Enterprise ويتم إعداده مع فريقنا أثناء التهيئة — مش زر بتضغط عليه بنفسك، لأن مزود الهوية لازم يتسجل عندنا الأول. بعد الإعداد، الأدمن بيديره من Enterprise ← الأمان ← SAML SSO، والمستخدمين بيدخلوا من رابط \"تسجيل الدخول بحساب شركتك\" في صفحة الدخول.",
  },
  {
    category: "ai",          category_ar: "الذكاء الاصطناعي",
    q_en: "What is the AI Coach?",
    q_ar: "ما هو مدرب الذكاء الاصطناعي؟",
    a_en: "The AI Coach is a Posmoz AI-powered conversational assistant that analyzes your posture data and provides personalized recommendations, exercise tips, and ergonomic advice. On every plan: 10 messages a month on Basic, 30 on Pro, no monthly limit on Elite.",
    a_ar: "مدرب الذكاء الاصطناعي هو مساعد محادثة مدعوم بالذكاء الاصطناعي يحلل بيانات وضعيتك ويقدم توصيات شخصية ونصائح تمارين وإرشادات إرغونومية. متاح في كل الباقات: 10 رسائل شهريًا في Basic و30 في Pro وبلا حد شهري في Elite.",
  },
];

export function HelpCenter({ cs, lang, onClose }) {
  useBodyScrollLock();
  const [search, setSearch] = useState("");
  const [open, setOpen]     = useState(null);
  const isAr = lang === "ar";

  const categories = [...new Set(FAQ.map(f => isAr ? f.category_ar : f.category))];
  const [activeCat, setActiveCat] = useState("all");

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return FAQ.filter(f => {
      const matchQ = !q || (isAr ? f.q_ar : f.q_en).toLowerCase().includes(q) ||
                           (isAr ? f.a_ar : f.a_en).toLowerCase().includes(q);
      const matchC = activeCat === "all" || (isAr ? f.category_ar : f.category) === activeCat;
      return matchQ && matchC;
    });
  }, [search, activeCat, isAr]);

  const overlay = { position:"fixed",inset:0,background:"rgba(0,0,0,.65)",zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",padding:16 };
  const box = { background:"#0b1120",border:"1px solid rgba(148,163,184,.1)",borderRadius:20,padding:"28px 24px",maxWidth:700,width:"100%",maxHeight:"85dvh",overflowY:"auto",direction:isAr?"rtl":"ltr" };

  return (
    <div style={overlay} onClick={onClose}>
      <div style={box} onClick={e=>e.stopPropagation()}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
          <h2 style={{margin:0,color:"#eef2ff",fontSize:20,fontWeight:700}}>
            {isAr ? "مركز المساعدة" : "Help Center"}
          </h2>
          <button onClick={onClose} style={{background:"rgba(255,255,255,.06)",border:"none",borderRadius:8,color:"#94a3b8",cursor:"pointer",padding:"6px 12px",fontSize:13}}>
            {isAr ? "إغلاق" : "Close"}
          </button>
        </div>

        {/* Search */}
        <input
          value={search} onChange={e=>setSearch(e.target.value)}
          placeholder={isAr ? "ابحث في الأسئلة..." : "Search help articles..."}
          style={{width:"100%",padding:"11px 14px",borderRadius:10,border:"1px solid rgba(148,163,184,.15)",background:"rgba(255,255,255,.04)",color:"#eef2ff",fontSize:14,outline:"none",marginBottom:16,boxSizing:"border-box",direction:isAr?"rtl":"ltr"}}
        />

        {/* Category pills */}
        <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:20}}>
          {["all", ...categories].map(cat => (
            <button key={cat} onClick={()=>setActiveCat(cat)} style={{padding:"5px 14px",borderRadius:20,border:`1px solid ${activeCat===cat?"#6366f1":"rgba(148,163,184,.15)"}`,background:activeCat===cat?"rgba(99,102,241,.15)":"transparent",color:activeCat===cat?"#a5b4fc":"#64748b",cursor:"pointer",fontSize:12,fontWeight:500,textTransform:"capitalize"}}>
              {cat === "all" ? (isAr ? "الكل" : "All") : cat}
            </button>
          ))}
        </div>

        {/* FAQ items */}
        {filtered.length === 0 && (
          <p style={{color:"#475569",textAlign:"center",padding:24}}>
            {isAr ? "لا توجد نتائج" : "No results found"} — <a href={`mailto:${SUPPORT_EMAIL}`} style={{color:"#6366f1"}}>Contact support</a>
          </p>
        )}

        {filtered.map((f, i) => (
          <div key={i} style={{borderBottom:"1px solid rgba(148,163,184,.08)",marginBottom:4}}>
            <button
              onClick={()=>setOpen(open===i ? null : i)}
              style={{width:"100%",textAlign:isAr?"right":"left",background:"none",border:"none",padding:"14px 4px",cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center",gap:12}}
            >
              <span style={{fontSize:14,fontWeight:500,color:"#e2e8f0"}}>{isAr ? f.q_ar : f.q_en}</span>
              <span style={{color:"#6366f1",fontSize:16,flexShrink:0}}>{open===i ? "−" : "+"}</span>
            </button>
            {open===i && (
              <p style={{margin:"0 0 14px 4px",fontSize:13,color:"#94a3b8",lineHeight:1.7}}>
                {isAr ? f.a_ar : f.a_en}
              </p>
            )}
          </div>
        ))}

        {/* Contact support CTA */}
        <div style={{marginTop:24,padding:"16px 20px",background:"rgba(99,102,241,.08)",borderRadius:12,border:"1px solid rgba(99,102,241,.15)",textAlign:"center"}}>
          <p style={{margin:"0 0 10px",color:"#94a3b8",fontSize:13}}>
            {isAr ? "لم تجد إجابتك؟" : "Didn't find what you need?"}
          </p>
          <a href={`mailto:${SUPPORT_EMAIL}`}
             style={{padding:"9px 20px",borderRadius:8,background:"#6366f1",color:"#fff",textDecoration:"none",fontSize:13,fontWeight:600}}>
            {isAr ? "تواصل مع الدعم ←" : "Contact Support →"}
          </a>
        </div>
      </div>
    </div>
  );
}
