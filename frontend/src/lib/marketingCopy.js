/**
 * Arabic for the standalone marketing pages.
 *
 * These five pages — Pricing, Product, Solutions, How it works, FAQ — were
 * written in English only, and every one of them still rendered the shared
 * header's "عربي" button. Pressing it translated the two nav buttons and
 * nothing else, on a product whose landing page is fully bilingual and whose
 * market is Egypt. The toggle was a promise the pages could not keep.
 *
 * Keyed on the English string rather than on invented ids, for one reason: a
 * page's copy can then be wrapped in place, at the point it is rendered,
 * without restructuring its data tables into { en, ar } pairs. A missing key
 * falls through to the English, so a new line of copy degrades to untranslated
 * rather than to a blank or a raw key on the page.
 *
 * Register matches LandingPageV7: Egyptian Arabic, not Modern Standard. The
 * landing page says "قلّل إجازات الأمراض", not "قم بتقليل". These pages sit one
 * click away from it and should not read as though a different company wrote
 * them.
 *
 * Plan names stay Basic / Pro / Elite in Arabic too, as on the landing
 * page, the pricing page and lib/plans.js — one name per plan everywhere.
 */

export const AR = {
  // ── Plan names and blurbs ───────────────────────────────────────────
  "Free": "مجاني",
  "Basic": "Basic",
  "Pro": "Pro",
  "Elite": "Elite",
  "Starter": "ستارتر",
  "Growth": "جروث",
  "Enterprise": "إنتربرايز",
  "Team": "فرق",
  "Business": "شركات",

  "Try Posmoz with no commitment.": "جرّب Posmoz من غير أي التزام.",
  "For individuals building better posture habits.": "للأفراد الذين يبنون عادات وضعية أفضل.",
  "For individuals serious about posture health.": "للأفراد الجادّين في الاهتمام بصحة وضعيتهم.",
  "For power users and health professionals.": "للمستخدمين المحترفين وأخصائيي الصحة.",
  "Flat-rate, for teams up to 30 employees.": "سعر ثابت، لفرق حتى 30 موظف.",
  "Flat-rate, for teams up to 100 employees.": "سعر ثابت، لفرق حتى 100 موظف.",
  "For unlimited-headcount organisations. Starting at $499/mo.":
    "للمؤسسات بعدد موظفين غير محدود. يبدأ من 499$ شهريًا.",

  // ── Feature rows ────────────────────────────────────────────────────
  "Sessions / month": "الجلسات / الشهر",
  "Posture Score": "درجة الوضعية",
  "Demo Session": "جلسة تجريبية",
  "Pain Self-Report": "تسجيل الألم ذاتيًا",
  "First Session Badge": "شارة أول جلسة",
  "Weekly Email Report": "تقرير أسبوعي بالإيميل",
  "AI Coach": "مدرب AI",
  "AI Coach messages": "رسائل مدرب AI",
  "WhatsApp Reminders": "تذكيرات واتساب",
  "Unlimited": "غير محدود",
  "Daily Check-in": "تسجيل يومي",
  "Weekly Challenge": "تحدي أسبوعي",
  "Posture Strain Card": "بطاقة إجهاد الوضعية",
  "Streak Freeze": "تجميد السلسلة",
  "Posture Habit Score": "درجة عادات الوضعية",
  "Sessions Countdown": "عدّاد الجلسات",
  "Everything in Basic": "كل مزايا Basic",
  "Everything in Pro": "كل مزايا Pro",
  "Everything in Starter": "كل مزايا ستارتر",
  "Everything in Growth": "كل مزايا جروث",
  "Weekly Intelligence Report": "تقرير أسبوعي تحليلي",
  "Shareable PDF Report": "تقرير PDF قابل للمشاركة",
  "Body Heatmap": "خريطة حرارية للجسم",
  "Focus Mode Integration": "تكامل مع وضع التركيز",
  "Custom Alert Rules": "قواعد تنبيه مخصّصة",
  "Family / Partner Mode (+1)": "وضع العائلة / الشريك (+1)",
  "Predictive AI (detailed)": "ذكاء تنبؤي (تفصيلي)",
  "Voice Coach (Arabic)": "مدرب صوتي (بالعربي)",
  "Monthly Physiotherapist": "جلسة علاج طبيعي شهريًا",
  "Posture DNA Report (quarterly)": "تقرير Posture DNA (كل 3 شهور)",
  "Priority WhatsApp Support": "دعم واتساب بأولوية",
  "Elite Early Access": "وصول مبكر لمزايا Elite",
  "Employees": "الموظفون",
  "Up to 30": "حتى 30",
  "Up to 100": "حتى 100",
  "HR analytics dashboard": "لوحة تحليلات الموارد البشرية",
  "Advanced HR analytics": "تحليلات HR متقدّمة",
  "Executive HR reports": "تقارير HR للإدارة",
  "Weekly auto-reports": "تقارير أسبوعية تلقائية",
  "Slack / Teams alerts": "تنبيهات Slack / Teams",
  "CSV import": "استيراد CSV",
  "SSO / SAML 2.0": "تسجيل دخول موحّد SSO / SAML 2.0",
  "HR system connectors": "موصّلات أنظمة HR",
  "FaceMesh 478-landmark detection": "تتبّع 478 نقطة بـ FaceMesh",
  "Priority support": "دعم بأولوية",
  "Posmoz AI clinical narrative": "تحليل سردي إكلينيكي من Posmoz AI",
  "SAML SSO (Azure AD / Okta) — provisioned with our team":
    "SAML SSO (Azure AD / Okta) — بإعداد من فريقنا",
  "White-label branding": "علامة تجارية خاصة بك",
  "API + Webhooks access": "وصول API و Webhooks",
  "Dedicated success manager": "مدير حساب مخصّص",
  "Custom SLA guarantee": "اتفاقية مستوى خدمة مخصّصة",

  // ── Buttons ─────────────────────────────────────────────────────────
  "Get started free": "ابدأ مجانًا",
  "Start 7-day trial": "ابدأ تجربة 7 أيام",
  "Start free trial": "ابدأ التجربة المجانية",
  "Contact sales": "تواصل مع المبيعات",
  "Contact us for pricing": "تواصل معنا لمعرفة السعر",

  // ── Section headings and labels ─────────────────────────────────────
  "Pricing": "الأسعار",
  "Simple, transparent": "أسعار واضحة",
  "pricing": "وبسيطة",
  "Compare all features": "قارن كل المزايا",
  "Feature": "الميزة",
  "Pricing FAQ": "أسئلة شائعة عن الأسعار",
  "Start for free today": "ابدأ مجانًا اليوم",
  // Was "Join teams across Egypt and MENA ...": no team uses Posmoz yet.
  "Posture coaching from the laptop camera, with the video kept on your device.":
    "متابعة الوضعية من كاميرا اللابتوب، والفيديو لا يغادر جهازك.",
  "Core": "الأساسيات",
  "Basic Habits": "العادات الأساسية",
  "Pro Intelligence": "تحليلات Pro",
  "Elite Exclusive": "حصري لـ Elite",
  "Custom": "حسب الطلب",
  "Save": "وفّر",
  "No credit card needed": "دون بطاقة ائتمان",
  "Monthly": "شهري",
  "Yearly": "سنوي",
  "Individual": "فردي",
  "For Teams": "للفرق",
  "Most Popular": "الأكثر طلبًا",
  "Start free. Scale when you're ready.": "ابدأ مجانًا، وطوّر باقتك عندما تكون مستعدًا.",
  "No hidden fees, no lock-in.": "لا رسوم خفية ولا التزام طويل.",
  "Prices shown in Egyptian Pounds.": "الأسعار بالجنيه المصري.",
  "7-day free trial": "تجربة مجانية 7 أيام",
  "No credit card": "دون بطاقة ائتمان",
  "Cancel anytime": "إلغاء في أي وقت",
  "Free plan forever": "خطة مجانية للأبد",
  "See all FAQ": "عرض كل الأسئلة",

  // ── Pricing FAQ ─────────────────────────────────────────────────────
  "Can I switch plans anytime?": "هل يمكنني تغيير الباقة في أي وقت؟",
  "What payment methods?": "ما طرق الدفع المتاحة؟",
  "What happens after the trial?": "ماذا يحدث بعد التجربة؟",
  "Discounts for NGOs or universities?": "هل توجد خصومات للجمعيات أو الجامعات؟",
  "Is the company plan per active user?": "هل تُحسب باقة الشركات لكل مستخدم نشط؟",
  "Can I get a custom quote?": "هل يمكنني طلب عرض سعر مخصّص؟",

  // ── Pricing page, Dec 2026 redesign ─────────────────────────────────
  "Plans and prices": "الباقات والأسعار",
  "Start free. Paid plans are activated on WhatsApp within 30 minutes of your message.":
    "ابدأ مجانًا. الباقات المدفوعة تُفعَّل عبر واتساب خلال 30 دقيقة من رسالتك.",
  "/ month": "/ شهر",
  "/ year": "/ سنة",
  "10 / month": "10 / شهر",
  "30 / month": "30 / شهر",
  "Billed monthly": "يُدفع شهريًا",
  "Or pay now on WhatsApp": "أو ادفع الآن عبر واتساب",
  "7-day free trial on paid plans": "تجربة مجانية 7 أيام للباقات المدفوعة",
  "5 free sessions to start": "5 جلسات مجانية للبداية",
  "5 free sessions": "5 جلسات مجانية",
  "Payment is on WhatsApp for now": "الدفع حاليًا عبر واتساب",
  "Book a demo": "احجز عرضًا تجريبيًا",
  "Yes. Send us the new plan on WhatsApp and we change it on your account. A move to a cheaper plan starts when the period you paid for ends.":
    "نعم. أرسل لنا الباقة الجديدة على واتساب ونغيّرها في حسابك. الانتقال إلى باقة أرخص يبدأ بعد انتهاء المدة التي دفعتها.",

  // ── Pricing FAQ answers ─────────────────────────────────────────────
  "Yes. Upgrades are instant and pro-rated. Downgrades take effect at end of billing period. No penalties.":
    "نعم. الترقية فورية وتُحسب بالتناسب، والتخفيض يسري في نهاية دورة الفوترة. لا توجد أي غرامات.",
  "We take payment and activate subscriptions over WhatsApp. Send us the plan you want and it is active within 30 minutes.":
    "يتم الدفع والتفعيل عبر واتساب. أرسل لنا الباقة التي تريدها وسنفعّلها خلال 30 دقيقة.",
  "You choose a paid plan or move to Free automatically. All your data and history is preserved either way.":
    "إما أن تختار باقة مدفوعة، أو تنتقل إلى الباقة المجانية تلقائيًا. بياناتك وسجلك محفوظان في الحالتين.",
  "Yes — 50% off for verified educational institutions and NGOs. Contact us with your organisation details.":
    "نعم، خصم 50% للمؤسسات التعليمية والجمعيات الموثّقة. تواصل معنا ببيانات مؤسستك.",
  "No — company plans are flat-rate: one fixed monthly price covers your whole team up to that plan's employee cap (30 for Starter, 100 for Growth), regardless of how many are actively using it.":
    "لا، باقات الشركات بسعر ثابت: سعر شهري واحد يغطي الفريق كله حتى الحد الأقصى للباقة (30 لستارتر، 100 لجروث)، مهما كان عدد من يستخدمونها فعليًا.",
  "Yes. For teams over 200 employees we offer volume discounts. Book a call and we'll build a package for you.":
    "نعم. للفرق التي تتجاوز 200 موظف لدينا خصومات على الحجم. احجز مكالمة وسنصمّم لك باقة تناسبك.",

  // ── Payment, kept in step with lib/salesWhatsapp.js ─────────────────
  "Payment and activation are on WhatsApp — send us the plan you want to start a paid plan":
    "الدفع والتفعيل عبر واتساب. أرسل لنا الباقة التي تريدها لتبدأ باقة مدفوعة",
  "Activate on WhatsApp": "فعّل عبر واتساب",
  "Activated within 30 minutes of your message.": "التفعيل خلال 30 دقيقة من إرسال الرسالة.",
};

/**
 * Translate one string. Falls through to the English when there is no entry,
 * which is the correct failure for marketing copy: an untranslated line still
 * reads, a missing key does not.
 *
 * In development it says which strings it could not find, so a page that has
 * drifted ahead of this file is noticeable while working on it rather than
 * after it ships.
 */
const missing = new Set();
export function tr(text, isAr) {
  if (!isAr || typeof text !== "string") return text;
  const hit = AR[text];
  if (hit) return hit;
  if (import.meta.env?.DEV && text.trim() && !missing.has(text)) {
    missing.add(text);
    console.warn("[copy] no Arabic for:", JSON.stringify(text));
  }
  return text;
}
