/**
 * Posmoz legal documents, in Arabic (Modern Standard, the site's language) and
 * English.
 *
 * Written for Egypt: Personal Data Protection Law No. 151 of 2020 and its
 * Executive Regulations (in force November 2025), and Consumer Protection Law
 * No. 181 of 2018. The GDPR rights are offered too, because some users are
 * outside Egypt. Each claim below is checked against what the code does; see
 * docs/PRIVACY_RIGHTS.md for the right-by-right check.
 *
 * Posmoz is not a registered company (owner, 20 Dec 2026), so no company
 * number is given. Change LEGAL_UPDATED when the substance changes, and bump
 * TERMS_VERSION / CAMERA_VERSION in lib/consent.js if users must agree again.
 */
export const LEGAL_CONTACT = import.meta.env?.VITE_SUPPORT_EMAIL || "m789pppp@gmail.com";
export const LEGAL_UPDATED = "2026-12-21";

const E = LEGAL_CONTACT;

export const LEGAL_DOCS = {
  privacy: {
    ar: {
      title: "سياسة الخصوصية",
      sections: [
        ["من نحن", `Posmoz خدمة لتحسين وضعية الجسم أثناء العمل والمذاكرة، تُدار من مصر. Posmoz هو المسؤول عن بياناتك (المتحكم في البيانات). لأي طلب يخص بياناتك راسلنا على ${E}.`],
        ["القانون الذي نلتزم به", "نلتزم بقانون حماية البيانات الشخصية المصري رقم 151 لسنة 2020 ولائحته التنفيذية. ولمن يستخدم Posmoz من خارج مصر، نعطيه أيضاً الحقوق التي تنص عليها اللائحة الأوروبية العامة لحماية البيانات (GDPR)."],
        ["البيانات التي نجمعها", "عند التسجيل: الاسم، والبريد الإلكتروني، وتاريخ الميلاد للتحقق من السن، والمهنة إن اخترتها، وصورة الحساب إن رفعتها. أثناء الاستخدام: نتائج الجلسات (درجة الوضعية من 0 إلى 100، وقياسات الزوايا، ومدة الجلسة ووقتها)، وبيانات المعايرة، وما تسجله بنفسك في سجل الأعراض، والرسائل التي ترسلها إلى مدرب Posmoz. عند الدفع: رقم مرجع التحويل فقط، ولا نجمع أرقام البطاقات. ونجمع بيانات تقنية بسيطة مثل نوع الجهاز والمتصفح وسجلات الأخطاء."],
        ["الكاميرا", "تحليل الكاميرا يتم على جهازك داخل المتصفح. لا نرفع صوراً أو فيديو، ولا نحفظ أي صورة لك، لا على جهازك ولا على خوادمنا. الذي يُحفظ أرقام فقط: الدرجة والقياسات. استثناء واحد: إذا لم يعمل التحليل على جهازك (متصفح غير مدعوم أو شبكة تمنع تحميله)، نسألك أولاً إن كنت تريد التحليل على الخادم. لو وافقت تُرسل الصور للتحليل في الذاكرة ثم تُحذف فوراً دون حفظ، ولك أن ترفض."],
        ["البيانات الحساسة", "نتائج الوضعية وسجل الأعراض بيانات تتعلق بالصحة، ويعدّها القانون بيانات حساسة. لذلك لا نعالجها إلا بعد موافقتك الصريحة قبل أول جلسة، ويمكنك سحب هذه الموافقة في أي وقت من الإعدادات. Posmoz ليس جهازاً طبياً ولا يشخّص أي حالة."],
        ["لماذا نستخدم بياناتك", "لتقديم الخدمة (الجلسات والتقارير والتنبيهات التي تطلبها)، ولإدارة اشتراكك، وللرد على رسائلك، ولتحسين الخدمة بأرقام مجمّعة لا تحدد هويتك. أساس المعالجة: موافقتك، وتنفيذ الاتفاق بيننا عند الاشتراك، والالتزامات القانونية."],
        ["مع من نشارك البيانات", "لا نبيع بياناتك أبداً. نشاركها فقط مع الخدمات التي تشغّل Posmoz: Google Firebase (الحسابات والجلسات)، وVercel (الاستضافة)، وGoogle Gemini وGroq (كتابة ردود المدرب والتقارير، وتصلهما الأرقام ورسائلك فقط وليس الفيديو)، ومزود البريد الإلكتروني، وSentry (سجلات الأخطاء)، وPostHog (إحصاءات الاستخدام، فقط إذا وافقت على ملفات الإحصاءات). وإذا كنت تستخدم Posmoz عن طريق جهة عملك، تطّلع جهتك على ما يسمح به حساب الشركة."],
        ["نقل البيانات خارج مصر", "خوادم الخدمات السابقة موجودة خارج مصر، وأغلبها في الولايات المتحدة. لذلك تُخزَّن بياناتك وتعالَج خارج مصر، ولا يتم ذلك إلا بموافقتك الصريحة التي نطلبها قبل أول جلسة."],
        ["مدة الاحتفاظ", "نحتفظ ببيانات الجلسات ما دام حسابك موجوداً. عند حذف الحساب تُحذف بياناتك فوراً ونهائياً. سجلات الدفع نحتفظ بها المدة التي يلزمنا بها القانون المصري، ثم تُحذف."],
        ["حقوقك", `من حقك: (1) أن تعرف ما لدينا من بياناتك وتحصل على نسخة منها، (2) أن تسحب موافقتك في أي وقت، (3) أن تصحح بياناتك أو تحدّثها، (4) أن تحذف بياناتك، (5) أن تقصر المعالجة على غرض محدد أو تعترض عليها، (6) أن نخطرك إذا حدث اختراق لبياناتك. أغلب هذه الحقوق تنفذها بنفسك من الإعدادات، في قسم «الخصوصية وبياناتك». ولأي طلب آخر راسلنا على ${E}، وسنرد خلال 6 أيام عمل، دون أي رسوم.`],
        ["ملفات تعريف الارتباط (الكوكيز)", "نستخدم ملفات ضرورية لتسجيل الدخول وعمل الموقع، وملفات إحصاءات فقط إذا وافقت عليها. لا نستخدم كوكيز إعلانية. يمكنك تغيير اختيارك في أي وقت من الإعدادات، في قسم «الخصوصية وبياناتك»."],
        ["الرسائل التسويقية", "لا نرسل رسائل تسويقية إلا إذا وافقت عليها. كل رسالة فيها طريقة سهلة لإلغاء الاشتراك، ويمكنك إيقافها من الإعدادات."],
        ["الأمان", "البيانات مشفرة أثناء النقل (TLS 1.2 أو أحدث) وأثناء التخزين لدى Google Firebase، والوصول إليها محدود. إذا حدث اختراق لبياناتك نبلغ مركز حماية البيانات الشخصية خلال 72 ساعة، ونبلغك خلال 3 أيام عمل."],
        ["السن", "Posmoz مخصص لمن عمرهم 18 سنة أو أكثر."],
        ["الشكاوى", `إذا كانت لديك شكوى، راسلنا أولاً على ${E}. ومن حقك أيضاً أن تتقدم بشكوى إلى مركز حماية البيانات الشخصية في مصر.`],
        ["التعديلات", "إذا غيّرنا هذه السياسة تغييراً مهماً نبلغك داخل التطبيق قبل سريانه، ونطلب موافقتك من جديد إذا لزم الأمر."],
      ],
    },
    en: {
      title: "Privacy Policy",
      sections: [
        ["Who we are", `Posmoz is a posture coaching service for work and study, run from Egypt. Posmoz is the controller of your personal data. For any request about your data, email ${E}.`],
        ["The law we follow", "We follow Egypt's Personal Data Protection Law No. 151 of 2020 and its Executive Regulations. Users outside Egypt also get the rights set out in the EU General Data Protection Regulation (GDPR)."],
        ["What we collect", "At sign-up: name, email, date of birth (to check your age), your profession if you choose one, and a profile photo if you upload one. While you use Posmoz: session results (a 0-100 posture score, angle measurements, session length and time), calibration data, what you enter in the symptom log, and the messages you send to Posmoz Coach. For payment: the transfer reference only; we never collect card numbers. We also collect basic technical data such as device type, browser and error logs."],
        ["The camera", "Camera analysis runs on your device, in your browser. We do not upload images or video and we keep no picture of you, on your device or on our servers. Only numbers are saved: the score and the measurements. One exception: if on-device analysis cannot run (an unsupported browser, or a network that blocks it), we first ask whether you want server analysis. If you agree, frames are analysed in memory and discarded at once, never stored. You can decline."],
        ["Sensitive data", "Posture results and the symptom log relate to health, and the law treats them as sensitive. We process them only after your explicit consent before your first session, and you can withdraw it at any time in Settings. Posmoz is not a medical device and does not diagnose any condition."],
        ["Why we use your data", "To provide the service (the sessions, reports and alerts you ask for), to manage your subscription, to answer your messages, and to improve the service with aggregated numbers that do not identify you. Legal basis: your consent, the agreement between us when you subscribe, and legal obligations."],
        ["Who we share it with", "We never sell your data. We share it only with the services that run Posmoz: Google Firebase (accounts and sessions), Vercel (hosting), Google Gemini and Groq (Coach replies and reports; they receive your numbers and your messages, never video), our email provider, Sentry (error logs) and PostHog (usage statistics, only if you accept statistics cookies). If you use Posmoz through your employer, your employer sees what a company account allows."],
        ["Transfers outside Egypt", "These providers' servers are outside Egypt, mostly in the United States, so your data is stored and processed outside Egypt. This happens only with the explicit consent we ask for before your first session."],
        ["How long we keep data", "Session data is kept while your account exists. When you delete your account, your data is deleted immediately and permanently. Payment records are kept for as long as Egyptian law requires, then deleted."],
        ["Your rights", `You have the right to: (1) know what data we hold about you and get a copy, (2) withdraw your consent at any time, (3) correct or update your data, (4) have your data deleted, (5) limit processing to a specific purpose or object to it, (6) be told if your data is breached. You can use most of these yourself in Settings, under "Privacy & your data". For anything else email ${E}; we reply within 6 working days, free of charge.`],
        ["Cookies", "We use cookies that sign-in and the site need, and statistics cookies only if you accept them. We use no advertising cookies. You can change your choice at any time in Settings, under \"Privacy & your data\"."],
        ["Marketing messages", "We send marketing messages only if you agree. Every message has an easy way to unsubscribe, and you can turn them off in Settings."],
        ["Security", "Data is encrypted in transit (TLS 1.2 or newer) and at rest by Google Firebase, and access is restricted. If your data is breached we notify Egypt's Personal Data Protection Center within 72 hours and tell you within 3 working days."],
        ["Age", "Posmoz is for people aged 18 or over."],
        ["Complaints", `If you have a complaint, please email us first at ${E}. You may also complain to Egypt's Personal Data Protection Center.`],
        ["Changes", "If we change this policy in an important way, we tell you in the app before it takes effect and ask for your consent again where needed."],
      ],
    },
  },

  tos: {
    ar: {
      title: "شروط الاستخدام",
      sections: [
        ["الموافقة", "باستخدامك Posmoz فأنت توافق على هذه الشروط وعلى سياسة الخصوصية. إذا لم توافق عليها فلا تستخدم الخدمة."],
        ["ما هي الخدمة", "Posmoz أداة توعية لتحسين وضعية الجسم باستخدام الكاميرا، مع تقارير ونصائح. Posmoz ليس جهازاً طبياً، ولا يقدم تشخيصاً أو علاجاً، ولا يغني عن استشارة الطبيب أو أخصائي العلاج الطبيعي. القياسات تقريبية."],
        ["السن", "يجب أن يكون عمرك 18 سنة أو أكثر لتستخدم Posmoz."],
        ["حسابك", "أنت مسؤول عن الحفاظ على سرية بيانات الدخول، وعن أي نشاط يتم من حسابك. لا تشارك حسابك مع غيرك."],
        ["الاستخدام المسموح", "لا يجوز استخدام الخدمة في مخالفة القانون، أو التعدي على حقوق الملكية الفكرية، أو نشر برامج ضارة، أو محاولة تفكيك النماذج أو الكود، أو جمع البيانات آلياً دون إذن."],
        ["الاشتراك والدفع", "تبدأ بـ 5 جلسات مجانية بكل مميزات Pro دون مدة محددة، وبعدها تختار باقة. السعر الذي تراه قبل الدفع هو السعر النهائي، ولا توجد رسوم إضافية حسب الاستخدام. حالياً يتم تفعيل الاشتراك عن طريق واتساب، والدفع بتحويل بنكي أو فودافون كاش أو إنستاباي. الاسترداد حسب سياسة الاسترداد."],
        ["توفر الخدمة", "نبذل جهداً معقولاً لتكون الخدمة متاحة، لكننا لا نضمن عملها دون انقطاع. تحليل الوضعية يعمل على جهازك ويستمر أثناء أي عطل في خوادمنا، ويتأثر فقط حفظ الجلسات والتقارير."],
        ["الملكية الفكرية", "كل حقوق الخدمة والكود والنماذج مملوكة لـ Posmoz. نمنحك حق استخدام شخصي غير حصري حسب باقتك. بياناتك تظل ملكك."],
        ["حدود المسؤولية", "في حدود ما يسمح به القانون المصري، لا تتحمل Posmoz مسؤولية الأضرار غير المباشرة، ولا يتجاوز إجمالي مسؤوليتها ما دفعته خلال الأشهر الثلاثة السابقة للمطالبة. لا ينتقص ذلك من أي حق يمنحه لك قانون حماية المستهلك رقم 181 لسنة 2018."],
        ["إيقاف الحساب", "يمكنك حذف حسابك في أي وقت من الإعدادات. ويجوز لنا إيقاف أي حساب يخالف هذه الشروط بعد إخطار صاحبه."],
        ["القانون والاختصاص", "تخضع هذه الشروط للقانون المصري، وتختص محاكم القاهرة بنظر أي نزاع بشأنها."],
        ["التعديلات", "نبلغك بأي تعديل مهم في هذه الشروط قبل سريانه بـ 30 يوماً. استمرارك في الاستخدام بعد ذلك يعني موافقتك."],
        ["التواصل", `لأي سؤال راسلنا على ${E}.`],
      ],
    },
    en: {
      title: "Terms of Service",
      sections: [
        ["Agreement", "By using Posmoz you agree to these Terms and to the Privacy Policy. If you do not agree, do not use the service."],
        ["The service", "Posmoz is a posture awareness tool that uses your camera, with reports and tips. Posmoz is not a medical device, does not diagnose or treat, and does not replace a doctor or physiotherapist. Measurements are approximate."],
        ["Age", "You must be 18 or older to use Posmoz."],
        ["Your account", "You are responsible for keeping your sign-in details secret and for activity on your account. Do not share your account."],
        ["Acceptable use", "You may not use the service to break the law, infringe intellectual property, spread malware, reverse-engineer our models or code, or scrape data without permission."],
        ["Subscription and payment", "You start with 5 free sessions with every Pro feature and no time limit, then choose a plan. The price shown before you pay is final, with no usage charges. A subscription is currently activated over WhatsApp and paid by bank transfer, Vodafone Cash or InstaPay. Refunds follow the Refund Policy."],
        ["Availability", "We make reasonable efforts to keep the service available but do not guarantee it will run without interruption. Posture analysis runs on your device and keeps working during a server outage; only saving sessions and reports is affected."],
        ["Intellectual property", "All rights in the service, code and models belong to Posmoz. We grant you a personal, non-exclusive right to use it under your plan. Your data stays yours."],
        ["Liability", "To the extent Egyptian law allows, Posmoz is not liable for indirect damages, and its total liability does not exceed what you paid in the 3 months before the claim. This does not limit any right you have under Consumer Protection Law No. 181 of 2018."],
        ["Ending your account", "You can delete your account at any time in Settings. We may suspend an account that breaks these Terms after notifying its owner."],
        ["Law and courts", "These Terms are governed by Egyptian law, and the courts of Cairo have jurisdiction over any dispute."],
        ["Changes", "We tell you about any important change to these Terms 30 days before it takes effect. Continuing to use the service after that means you accept it."],
        ["Contact", `For any question email ${E}.`],
      ],
    },
  },

  refund: {
    ar: {
      title: "سياسة الاسترداد",
      sections: [
        ["القاعدة العامة", "مدفوعات الاشتراك نهائية، إلا في الحالات المذكورة هنا. ولذلك نعطيك 5 جلسات مجانية قبل أن تدفع."],
        ["متى نرد المبلغ", "نرد المبلغ إذا: (أ) منعك عطل من جهتنا من استخدام ما دفعت ثمنه ولم نصلحه في وقت معقول، أو (ب) دفعت بالخطأ، مثل الدفع مرتين أو بمبلغ خاطئ أو بعد إلغاء الاشتراك، أو (ج) منحك قانون حماية المستهلك المصري رقم 181 لسنة 2018 حقاً في الاسترداد."],
        ["ما لا يشمله الاسترداد", "تغيير الرأي، أو قلة الاستخدام، أو عدم الرضا عن دقة النتائج، أو الإلغاء في منتصف المدة. الإلغاء يوقف التجديد القادم ولا يرد المدة الحالية."],
        ["طريقة الطلب", `راسلنا على ${E} أو على واتساب خلال 14 يوماً من الدفع، واذكر بريد حسابك ورقم مرجع التحويل وسبب الطلب. نرد خلال 3 أيام عمل.`],
        ["تنفيذ الاسترداد", "نرد المبلغ بنفس طريقة الدفع خلال 5 إلى 10 أيام عمل."],
      ],
    },
    en: {
      title: "Refund Policy",
      sections: [
        ["General rule", "Subscription payments are final except in the cases below. That is why you get 5 free sessions before you pay."],
        ["When we refund", "We refund if: (a) a fault on our side stopped you from using what you paid for and we did not fix it in reasonable time, (b) you paid by mistake, such as paying twice, the wrong amount, or after cancelling, or (c) Egypt's Consumer Protection Law No. 181 of 2018 gives you a right to a refund."],
        ["What is not refunded", "A change of mind, little use, dissatisfaction with the accuracy of results, or cancelling partway through a period. Cancelling stops the next renewal and does not refund the current period."],
        ["How to ask", `Email ${E} or message us on WhatsApp within 14 days of paying, with your account email, the transfer reference and the reason. We reply within 3 working days.`],
        ["How it is paid", "We refund by the same payment method within 5 to 10 working days."],
      ],
    },
  },

  dpa: {
    ar: {
      title: "اتفاقية معالجة البيانات (للشركات)",
      sections: [
        ["الأطراف", "هذه الاتفاقية بين Posmoz بصفته معالجاً للبيانات، والجهة التي تستخدم Posmoz لموظفيها بصفتها متحكماً في البيانات، وهي مكملة لشروط الاستخدام."],
        ["موضوع المعالجة", "يعالج Posmoz بيانات الموظفين نيابة عن الجهة فقط لتقديم الخدمة."],
        ["أنواع البيانات", "أسماء الموظفين وبريدهم الإلكتروني، ونتائج جلسات الوضعية، وبيانات الاستخدام. نتائج الوضعية بيانات حساسة لتعلقها بالصحة، وتُعالج بموافقة كل موظف الصريحة."],
        ["التزامات الجهة", "تضمن الجهة أن لديها سنداً قانونياً لتقديم بيانات موظفيها، وأنها أبلغتهم بالمعالجة، وأن موافقة كل موظف على الكاميرا اختيارية ولا يترتب على رفضها أي ضرر."],
        ["التزامات Posmoz", "المعالجة فقط بتعليمات الجهة المكتوبة، والحفاظ على السرية، وتطبيق إجراءات الأمان، ومساعدة الجهة في الرد على طلبات الموظفين خلال 6 أيام عمل."],
        ["المعالجون الفرعيون", "Google Firebase، وVercel، وGoogle Gemini وGroq، ومزود البريد الإلكتروني، وSentry، وPostHog. نبلغ الجهة قبل أي تغيير بـ 30 يوماً."],
        ["النقل خارج مصر", "تُخزن البيانات وتعالج خارج مصر لدى المعالجين الفرعيين، بموافقة الموظف الصريحة، وفي إطار القانون رقم 151 لسنة 2020."],
        ["الاختراق", "نبلغ الجهة ومركز حماية البيانات الشخصية خلال 72 ساعة من علمنا بأي اختراق."],
        ["الحذف", "عند انتهاء التعاقد نحذف البيانات أو نسلمها للجهة خلال 30 يوماً، ما لم يلزمنا القانون بغير ذلك."],
      ],
    },
    en: {
      title: "Data Processing Agreement (companies)",
      sections: [
        ["Parties", "This agreement is between Posmoz as processor and the organisation that uses Posmoz for its staff as controller. It supplements the Terms of Service."],
        ["Subject", "Posmoz processes staff data on the organisation's behalf only to provide the service."],
        ["Data", "Staff names and emails, posture session results and usage data. Posture results are sensitive (health-related) and are processed with each employee's explicit consent."],
        ["Organisation's duties", "The organisation confirms it has a legal basis to provide staff data, has told staff about the processing, and that each employee's camera consent is optional with no penalty for refusing."],
        ["Posmoz's duties", "Process only on the organisation's written instructions, keep data confidential, apply security measures, and help answer staff requests within 6 working days."],
        ["Sub-processors", "Google Firebase, Vercel, Google Gemini and Groq, our email provider, Sentry and PostHog. We give 30 days' notice of any change."],
        ["Transfers outside Egypt", "Data is stored and processed outside Egypt by these sub-processors, with each employee's explicit consent, under Law No. 151 of 2020."],
        ["Breach", "We notify the organisation and the Personal Data Protection Center within 72 hours of learning of a breach."],
        ["Deletion", "When the contract ends we delete or return the data within 30 days unless the law requires otherwise."],
      ],
    },
  },
};

/** Document in the reader's language (falls back to English). */
export function legalDoc(key, isAr) {
  const d = LEGAL_DOCS[key];
  if (!d) return null;
  return isAr ? d.ar : d.en;
}
