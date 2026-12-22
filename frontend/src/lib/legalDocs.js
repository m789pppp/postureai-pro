/**
 * Posmoz legal documents, in Arabic (Modern Standard, the site's language) and
 * English.
 *
 * Written for Egypt: Personal Data Protection Law No. 151 of 2020 and its
 * Executive Regulations (in force November 2025), Consumer Protection Law
 * No. 181 of 2018 (art. 40-41: 14-day withdrawal from a distance contract,
 * refund within 7 days) and Unified Tax Procedures Law No. 206 of 2020
 * (art. 38: records kept 5 years). The GDPR rights are offered too, because
 * some users are outside Egypt. Each claim below is checked against what the
 * code does; see docs/PRIVACY_RIGHTS.md for the right-by-right check.
 *
 * Posmoz is not a registered company (owner, 20 Dec 2026), so no company
 * number is given; add the registered name, number and address to "who we
 * are" once it exists. Change LEGAL_UPDATED when the substance changes, and
 * bump TERMS_VERSION / CAMERA_VERSION in lib/consent.js if users must agree
 * again.
 *
 * Format: each document has a title, a short summary, and sections of
 * [heading, body]. A body is a string or an array; an array item that starts
 * with "- " is shown as a list item, any other item as a paragraph.
 */
export const LEGAL_CONTACT = import.meta.env?.VITE_SUPPORT_EMAIL || "m789pppp@gmail.com";
export const LEGAL_UPDATED = "2026-12-22";

const E = LEGAL_CONTACT;

export const LEGAL_DOCS = {
  privacy: {
    ar: {
      title: "سياسة الخصوصية",
      summary: "الفيديو يُحلَّل على جهازك ولا يُرفع ولا يُحفظ. نحفظ أرقامًا فقط، مثل درجة الوضعية والقياسات. لا نبيع بياناتك ولا نستخدمها في الإعلانات. يمكنك تنزيل بياناتك أو حذف حسابك في أي وقت من الإعدادات.",
      sections: [
        ["من نحن", [
          "Posmoz خدمة لتحسين وضعية الجسم أثناء العمل والمذاكرة باستخدام كاميرا اللابتوب، تُدار من القاهرة، مصر. في هذه السياسة تعني كلمة «نحن» Posmoz، وتعني «أنت» كل من يستخدم الموقع أو التطبيق.",
          `Posmoz هو المسؤول عن بياناتك الشخصية (المتحكم في البيانات). لأي سؤال أو طلب يخص بياناتك راسلنا على ${E}.`,
          "إذا استخدمت Posmoz عن طريق جهة عملك أو جامعتك، فالجهة هي المتحكم في بياناتك داخل حسابها، ونحن نعالجها نيابة عنها وفق اتفاقية معالجة البيانات.",
        ]],
        ["القوانين التي نلتزم بها", [
          "نلتزم بقانون حماية البيانات الشخصية المصري رقم 151 لسنة 2020 ولائحته التنفيذية.",
          "لمن يستخدم Posmoz من خارج مصر، نمنحه أيضًا الحقوق التي تنص عليها اللائحة الأوروبية العامة لحماية البيانات (GDPR).",
        ]],
        ["البيانات التي نجمعها", [
          "بيانات تعطيها لنا بنفسك:",
          "- عند التسجيل: الاسم، والبريد الإلكتروني، وتاريخ الميلاد للتحقق من أن عمرك 18 سنة أو أكثر، والمهنة إن اخترتها، وصورة الحساب إن رفعتها.",
          "- في سجل الأعراض: ما تكتبه عن ألم الرقبة أو الظهر وشدته ووقته.",
          "- مع Posmoz Coach: الرسائل التي ترسلها.",
          "- عند الدفع: الباقة، والمبلغ، وتاريخ الدفع، ورقم مرجع التحويل. لا نجمع أرقام البطاقات البنكية ولا كلمات مرور حساباتك البنكية.",
          "- عند التواصل معنا: ما ترسله لنا على البريد أو واتساب.",
          "بيانات تنتج من استخدامك للخدمة:",
          "- نتائج الجلسات: درجة الوضعية من 0 إلى 100، وقياسات الزوايا والمسافة، ومدة الجلسة ووقتها، وعدد التنبيهات.",
          "- بيانات المعايرة: المسافة المرجعية بين جهازك ووجهك.",
          "- بيانات تقنية: نوع الجهاز والمتصفح ونظام التشغيل، وسجلات الأخطاء، وإعداداتك مثل اللغة والمظهر.",
        ]],
        ["الكاميرا والفيديو", [
          "تحليل الكاميرا يتم على جهازك داخل المتصفح. لا نرفع صورًا أو فيديو، ولا نحفظ أي صورة لك، لا على جهازك ولا على خوادمنا. ما يُحفظ أرقام فقط: الدرجة والقياسات.",
          "استثناء واحد: إذا لم يعمل التحليل على جهازك (متصفح غير مدعوم أو شبكة تمنع تحميله)، نسألك أولًا هل تريد التحليل على الخادم. إذا وافقت تُرسل الصور للتحليل في الذاكرة ثم تُحذف فورًا دون حفظ، ولك أن ترفض.",
          "صورة Side check، وهي الصورة الجانبية لقياس زاوية الرقبة، تبقى على جهازك أيضًا، ويُحفظ الرقم الناتج فقط.",
        ]],
        ["البيانات الحساسة", [
          "نتائج الوضعية وسجل الأعراض بيانات تتعلق بالصحة، ويعدّها القانون بيانات حساسة. لذلك لا نعالجها إلا بعد موافقتك الصريحة التي نطلبها قبل أول جلسة، ويمكنك سحب هذه الموافقة في أي وقت من الإعدادات.",
          "Posmoz ليس جهازًا طبيًا ولا يشخّص أي حالة، والقياسات تقريبية.",
        ]],
        ["لماذا نستخدم بياناتك وعلى أي أساس", [
          "- تقديم الخدمة: الجلسات والتنبيهات والتقارير وردود Posmoz Coach. الأساس: تنفيذ الاتفاق بيننا، وموافقتك الصريحة للبيانات الصحية.",
          "- إدارة حسابك واشتراكك ومدفوعاتك وإصدار الإيصالات. الأساس: تنفيذ الاتفاق بيننا.",
          "- الرد على رسائلك وطلباتك. الأساس: تنفيذ الاتفاق، ومصلحتنا المشروعة في خدمتك.",
          "- حماية الخدمة من الاستخدام الضار ومعالجة الأخطاء. الأساس: مصلحتنا المشروعة في أمان الخدمة.",
          "- تحسين الخدمة بأرقام مجمّعة لا تحدد هويتك، وإحصاءات الاستخدام إذا وافقت عليها. الأساس: موافقتك.",
          "- الرسائل التسويقية إذا وافقت عليها. الأساس: موافقتك.",
          "- الاحتفاظ بسجلات الدفع. الأساس: التزام قانوني.",
          "لا نتخذ بشأنك أي قرار آلي له أثر قانوني أو أثر مماثل عليك.",
        ]],
        ["مع من نشارك البيانات", [
          "لا نبيع بياناتك أبدًا، ولا نشاركها مع معلنين. نشاركها فقط مع مزودي الخدمات الذين يشغّلون Posmoz نيابة عنا، وبالقدر اللازم فقط:",
          "- Google Firebase: تسجيل الدخول وتخزين الحساب والجلسات.",
          "- Vercel: استضافة الموقع وتشغيل الخادم.",
          "- Google Gemini وGroq: كتابة ردود Posmoz Coach والتقارير. تصلهما الأرقام ورسائلك فقط، وليس الفيديو.",
          "- Resend: إرسال رسائل البريد الإلكتروني.",
          "- Sentry: سجلات الأخطاء التقنية.",
          "- PostHog: إحصاءات الاستخدام، فقط إذا وافقت على ملفات الإحصاءات.",
          "- WhatsApp (شركة Meta): إذا اخترت التواصل أو الدفع عبر واتساب، فالمحادثة تخضع أيضًا لسياسة خصوصية واتساب.",
          "وقد نكشف بيانات إذا ألزمنا بذلك القانون أو حكم قضائي أو جهة رسمية مختصة. وإذا استخدمت Posmoz عن طريق جهة عملك، تطّلع جهتك على ما يسمح به حساب الشركة فقط، ولا تطّلع أبدًا على أي فيديو.",
        ]],
        ["نقل البيانات خارج مصر", "خوادم مزودي الخدمات السابقين موجودة خارج مصر، وأغلبها في الولايات المتحدة. لذلك تُخزَّن بياناتك وتعالَج خارج مصر، ولا يتم ذلك إلا بموافقتك الصريحة التي نطلبها قبل أول جلسة، ومع مزودين يشفّرون البيانات ويلتزمون بحمايتها."],
        ["مدة الاحتفاظ", [
          "- بيانات الحساب والجلسات وسجل الأعراض: ما دام حسابك موجودًا. عند حذف الحساب تُحذف فورًا ونهائيًا.",
          "- الجلسة الواحدة: يمكنك حذفها في أي وقت من «جلساتي».",
          "- سجلات الدفع: خمس سنوات، كما يلزم قانون الإجراءات الضريبية الموحد رقم 206 لسنة 2020، ثم تُحذف.",
          "- سجلات الأخطاء التقنية: يحتفظ بها مزود الخدمة مدة محدودة ثم تُحذف تلقائيًا.",
          "- رسائلك معنا على البريد أو واتساب: ما دام ذلك لازمًا للرد على طلبك أو لإثبات ما اتفقنا عليه.",
        ]],
        ["حقوقك", [
          "من حقك:",
          "- أن تعرف ما لدينا من بياناتك وتحصل على نسخة منها.",
          "- أن تسحب موافقتك في أي وقت، دون أن يؤثر ذلك على ما تم قبل السحب.",
          "- أن تصحح بياناتك أو تحدّثها.",
          "- أن تحذف بياناتك أو حسابك كله.",
          "- أن تقصر المعالجة على غرض محدد أو تعترض عليها.",
          "- أن تنقل بياناتك، إذ نعطيك نسخة بصيغة JSON يمكن قراءتها آليًا.",
          "- أن نخطرك إذا حدث اختراق لبياناتك.",
          `أغلب هذه الحقوق تنفذها بنفسك من الإعدادات، في قسم «الخصوصية وبياناتك»: تنزيل بياناتي، وحذف الحساب، ومفاتيح الموافقات. لأي طلب آخر راسلنا على ${E} من البريد المسجل في حسابك، وسنرد خلال 6 أيام عمل دون أي رسوم. قد نطلب ما يثبت أن الحساب حسابك قبل تنفيذ الطلب.`,
        ]],
        ["ملفات تعريف الارتباط (الكوكيز)", [
          "- ملفات ضرورية: لتسجيل الدخول، وحفظ اللغة والمظهر، وعمل الموقع. لا يعمل الموقع بدونها، ولا تحتاج موافقة.",
          "- ملفات الإحصاءات (PostHog): لمعرفة الصفحات والمزايا الأكثر استخدامًا. تعمل فقط إذا وافقت عليها.",
          "لا نستخدم ملفات إعلانية ولا ملفات تتبعك على مواقع أخرى. يمكنك تغيير اختيارك في أي وقت من الإعدادات، في قسم «الخصوصية وبياناتك».",
        ]],
        ["الرسائل التسويقية", "لا نرسل رسائل تسويقية إلا إذا وافقت عليها. كل رسالة فيها طريقة سهلة لإلغاء الاشتراك، ويمكنك إيقافها من الإعدادات. رسائل الخدمة الضرورية، مثل تأكيد الدفع أو تغيير الشروط، تصلك في كل الأحوال."],
        ["الأمان", [
          "البيانات مشفرة أثناء النقل (TLS 1.2 أو أحدث) وأثناء التخزين لدى Google Firebase، والوصول إليها محدود بقواعد أمان تسمح لكل مستخدم بقراءة بياناته فقط.",
          "إذا حدث اختراق لبياناتك نبلغ مركز حماية البيانات الشخصية خلال 72 ساعة من علمنا به، ونبلغك خلال 3 أيام عمل بما حدث وما فعلناه وما يمكنك فعله.",
          "لا يوجد نظام آمن تمامًا، لذلك نرجو أن تستخدم كلمة مرور قوية ولا تشاركها.",
        ]],
        ["السن", "Posmoz مخصص لمن عمرهم 18 سنة أو أكثر. إذا علمنا أن شخصًا أصغر من ذلك أنشأ حسابًا، نحذف الحساب وبياناته."],
        ["الشكاوى", `إذا كانت لديك شكوى، راسلنا أولًا على ${E} وسنحاول حلها. ومن حقك أيضًا أن تتقدم بشكوى إلى مركز حماية البيانات الشخصية في مصر، أو إلى هيئة حماية البيانات في بلدك إذا كنت تقيم في الاتحاد الأوروبي.`],
        ["التعديلات", "إذا غيّرنا هذه السياسة تغييرًا مهمًا نبلغك داخل التطبيق أو على بريدك قبل سريانه، ونطلب موافقتك من جديد إذا لزم الأمر. تاريخ آخر تحديث مكتوب أعلى الصفحة."],
        ["التواصل", `لأي سؤال عن هذه السياسة أو عن بياناتك: ${E}.`],
      ],
    },
    en: {
      title: "Privacy Policy",
      summary: "Video is analysed on your device and is never uploaded or stored. We keep numbers only, such as your posture score and measurements. We never sell your data or use it for advertising. You can download your data or delete your account at any time in Settings.",
      sections: [
        ["Who we are", [
          `Posmoz is a posture coaching service for work and study that uses your laptop camera, run from Cairo, Egypt. In this policy "we" means Posmoz and "you" means anyone who uses the website or app.`,
          `Posmoz is the controller of your personal data. For any question or request about your data, email ${E}.`,
          "If you use Posmoz through your employer or university, that organisation is the controller for your data inside its account, and we process it on its behalf under the Data Processing Agreement.",
        ]],
        ["The laws we follow", [
          "We follow Egypt's Personal Data Protection Law No. 151 of 2020 and its Executive Regulations.",
          "Users outside Egypt also get the rights set out in the EU General Data Protection Regulation (GDPR).",
        ]],
        ["What we collect", [
          "Data you give us:",
          "- At sign-up: name, email, date of birth (to check you are 18 or over), your profession if you choose one, and a profile photo if you upload one.",
          "- In the symptom log: what you note about neck or back pain, how strong it is and when.",
          "- With Posmoz Coach: the messages you send.",
          "- When you pay: the plan, amount, payment date and transfer reference. We never collect card numbers or your banking passwords.",
          "- When you contact us: what you send us by email or WhatsApp.",
          "Data created as you use the service:",
          "- Session results: a 0-100 posture score, angle and distance measurements, session length and time, and the number of alerts.",
          "- Calibration data: the reference distance between your device and your face.",
          "- Technical data: device type, browser and operating system, error logs, and settings such as language and theme.",
        ]],
        ["The camera and video", [
          "Camera analysis runs on your device, in your browser. We do not upload images or video and we keep no picture of you, on your device or on our servers. Only numbers are saved: the score and the measurements.",
          "One exception: if on-device analysis cannot run (an unsupported browser, or a network that blocks it), we first ask whether you want server analysis. If you agree, frames are analysed in memory and discarded at once, never stored. You can decline.",
          "The Side check photo, the side photo used to measure your neck angle, also stays on your device; only the resulting number is saved.",
        ]],
        ["Sensitive data", [
          "Posture results and the symptom log relate to health, and the law treats them as sensitive. We process them only with the explicit consent we ask for before your first session, and you can withdraw it at any time in Settings.",
          "Posmoz is not a medical device and does not diagnose any condition. Measurements are approximate.",
        ]],
        ["Why we use your data, and on what basis", [
          "- To provide the service: sessions, alerts, reports and Posmoz Coach replies. Basis: our agreement with you, and your explicit consent for health data.",
          "- To manage your account, subscription and payments, and to issue receipts. Basis: our agreement with you.",
          "- To answer your messages and requests. Basis: our agreement, and our legitimate interest in serving you.",
          "- To protect the service from misuse and fix errors. Basis: our legitimate interest in a secure service.",
          "- To improve the service with aggregated numbers that do not identify you, and usage statistics if you accept them. Basis: your consent.",
          "- To send marketing messages if you agree. Basis: your consent.",
          "- To keep payment records. Basis: a legal obligation.",
          "We make no automated decision about you that has a legal or similarly significant effect on you.",
        ]],
        ["Who we share it with", [
          "We never sell your data and never share it with advertisers. We share it only with the providers that run Posmoz on our behalf, and only as much as they need:",
          "- Google Firebase: sign-in, account and session storage.",
          "- Vercel: website hosting and the server.",
          "- Google Gemini and Groq: Posmoz Coach replies and reports. They receive your numbers and your messages, never video.",
          "- Resend: sending email.",
          "- Sentry: technical error logs.",
          "- PostHog: usage statistics, only if you accept statistics cookies.",
          "- WhatsApp (Meta): if you choose to contact us or pay over WhatsApp, that chat is also covered by WhatsApp's privacy policy.",
          "We may disclose data if the law, a court order or a competent authority requires it. If you use Posmoz through your employer, your employer sees only what a company account allows, and never any video.",
        ]],
        ["Transfers outside Egypt", "These providers' servers are outside Egypt, mostly in the United States, so your data is stored and processed outside Egypt. This happens only with the explicit consent we ask for before your first session, and with providers that encrypt the data and are bound to protect it."],
        ["How long we keep data", [
          "- Account, sessions and symptom log: while your account exists. When you delete your account they are deleted immediately and permanently.",
          "- A single session: you can delete it at any time in My sessions.",
          "- Payment records: five years, as Egypt's Unified Tax Procedures Law No. 206 of 2020 requires, then deleted.",
          "- Technical error logs: kept by the provider for a limited time, then deleted automatically.",
          "- Your messages with us by email or WhatsApp: as long as we need them to answer your request or to show what we agreed.",
        ]],
        ["Your rights", [
          "You have the right to:",
          "- Know what data we hold about you and get a copy.",
          "- Withdraw your consent at any time, without affecting what was done before.",
          "- Correct or update your data.",
          "- Have your data or your whole account deleted.",
          "- Limit processing to a specific purpose, or object to it.",
          "- Take your data with you: we give you a machine-readable JSON copy.",
          "- Be told if your data is breached.",
          `You can use most of these yourself in Settings, under "Privacy & your data": Download my data, Delete account and the consent switches. For anything else email ${E} from the address on your account; we reply within 6 working days, free of charge. We may ask you to confirm the account is yours first.`,
        ]],
        ["Cookies", [
          "- Necessary cookies: for sign-in, remembering your language and theme, and running the site. The site does not work without them, so they need no consent.",
          "- Statistics cookies (PostHog): to see which pages and features are used most. They run only if you accept them.",
          "We use no advertising cookies and nothing that tracks you on other sites. You can change your choice at any time in Settings, under \"Privacy & your data\".",
        ]],
        ["Marketing messages", "We send marketing messages only if you agree. Every message has an easy way to unsubscribe, and you can turn them off in Settings. Service messages, such as a payment confirmation or a change to our terms, reach you either way."],
        ["Security", [
          "Data is encrypted in transit (TLS 1.2 or newer) and at rest by Google Firebase, and security rules let each user read only their own data.",
          "If your data is breached we notify Egypt's Personal Data Protection Center within 72 hours of learning of it, and tell you within 3 working days what happened, what we did and what you can do.",
          "No system is completely secure, so please use a strong password and do not share it.",
        ]],
        ["Age", "Posmoz is for people aged 18 or over. If we learn that someone younger has created an account, we delete the account and its data."],
        ["Complaints", `If you have a complaint, please email us first at ${E} and we will try to resolve it. You may also complain to Egypt's Personal Data Protection Center, or to the data protection authority in your country if you live in the European Union.`],
        ["Changes", "If we change this policy in an important way, we tell you in the app or by email before it takes effect and ask for your consent again where needed. The date of the last update is shown at the top."],
        ["Contact", `For any question about this policy or your data: ${E}.`],
      ],
    },
  },

  tos: {
    ar: {
      title: "شروط الاستخدام",
      summary: "Posmoz أداة توعية لتحسين الوضعية وليست جهازًا طبيًا. تبدأ بـ 5 جلسات مجانية ثم تختار باقة. يمكنك الإلغاء في أي وقت، ولك حق الاسترداد خلال 14 يومًا من الدفع حسب سياسة الاسترداد.",
      sections: [
        ["الموافقة على الشروط", [
          "هذه الشروط اتفاق بينك وبين Posmoz بشأن استخدام الموقع والتطبيق والخدمات المرتبطة بهما. بإنشاء حساب أو باستخدام الخدمة فأنت توافق على هذه الشروط وعلى سياسة الخصوصية وسياسة الاسترداد. إذا لم توافق عليها فلا تستخدم الخدمة.",
          "إذا استخدمت Posmoz نيابة عن شركة أو مؤسسة، فأنت تؤكد أن لك صلاحية قبول هذه الشروط باسمها.",
        ]],
        ["ما هي الخدمة", [
          "Posmoz خدمة تتابع وضعية جلوسك من كاميرا اللابتوب أثناء العمل أو المذاكرة، وتنبهك عند الانحناء، وتعطيك تقارير ونصائح وتمارين بسيطة.",
          "Posmoz ليس جهازًا طبيًا، ولا يقدم تشخيصًا أو علاجًا، ولا يغني عن استشارة الطبيب أو أخصائي العلاج الطبيعي. القياسات تقريبية وتتأثر بالإضاءة وزاوية الكاميرا ومكانها. ردود Posmoz Coach مكتوبة بالذكاء الاصطناعي وقد تخطئ.",
          "إذا كان لديك ألم مستمر أو شديد، أو تنميل، أو ضعف في الذراعين أو الساقين، أو إصابة حديثة، فاستشر طبيبًا قبل أداء أي تمرين.",
        ]],
        ["الأهلية", "يجب أن يكون عمرك 18 سنة أو أكثر، وأن تكون قادرًا قانونًا على قبول هذه الشروط."],
        ["حسابك", [
          "- قدّم بيانات صحيحة وحدّثها إذا تغيرت.",
          "- أنت مسؤول عن سرية كلمة المرور وعن أي نشاط يتم من حسابك.",
          "- الحساب شخصي ولا يجوز مشاركته أو بيعه، ما عدا الحساب الإضافي للشريك المتاح في باقتي Pro وElite.",
          `- إذا اشتبهت أن أحدًا دخل حسابك، غيّر كلمة المرور فورًا وراسلنا على ${E}.`,
        ]],
        ["الاستخدام المسموح", [
          "يجب ألا تستخدم الخدمة في أي مما يلي:",
          "- مخالفة القانون أو التعدي على حقوق الآخرين أو خصوصيتهم.",
          "- تصوير أو قياس شخص آخر دون علمه وموافقته.",
          "- محاولة اختراق الخدمة أو تعطيلها أو تجاوز حدود الباقات أو قواعد الأمان.",
          "- تفكيك النماذج أو الكود أو نسخهما، أو جمع البيانات من الخدمة آليًا دون إذن مكتوب.",
          "- إعادة بيع الخدمة أو تقديمها لغيرك باسمك دون اتفاق مكتوب معنا.",
        ]],
        ["الجلسات المجانية والباقات", [
          "يحصل كل حساب جديد على 5 جلسات مجانية بكل مميزات باقة Pro، دون بطاقة ودون مدة محددة. بعد الجلسة الخامسة تحتاج باقة مدفوعة لتكمل.",
          "الباقات المتاحة ومميزاتها وأسعارها معروضة في صفحة الأسعار. السعر المعروض قبل الدفع هو السعر النهائي للمدة المختارة، ولا توجد رسوم إضافية حسب الاستخدام.",
          "حدود بعض المميزات، مثل عدد رسائل Posmoz Coach في الشهر، مكتوبة في كل باقة.",
        ]],
        ["الدفع والتفعيل والتجديد", [
          "حاليًا يتم الدفع وتفعيل الاشتراك عن طريق واتساب، بتحويل بنكي أو فودافون كاش أو InstaPay. يُفعَّل الاشتراك عادة خلال 30 دقيقة من تأكيد الدفع، ويظهر الإيصال في صفحة «الفواتير والاستخدام».",
          "الاشتراك الشهري مدته شهر من تاريخ التفعيل، والسنوي مدته سنة بسعر 10 أشهر.",
          "ما دام الدفع يدويًا عبر واتساب فلا يتجدد الاشتراك تلقائيًا. تاريخ انتهاء باقتك مكتوب في الإعدادات، في قسم «الاشتراك». إذا لم تجدد تتوقف مميزات الباقة المدفوعة في نهاية المدة، وتبقى بياناتك وسجلك محفوظين.",
          "قد نغيّر الأسعار في المستقبل، ولا يسري أي تغيير على مدة دفعت ثمنها بالفعل. نبلغك بأي زيادة قبل التجديد التالي.",
        ]],
        ["تغيير الباقة والإلغاء", [
          "يمكنك تغيير باقتك بمراسلتنا على واتساب. الانتقال لباقة أرخص يبدأ بعد انتهاء المدة المدفوعة.",
          "يمكنك الإلغاء في أي وقت. الإلغاء يوقف التجديد، وتبقى مميزات باقتك حتى نهاية المدة المدفوعة. الاسترداد حسب سياسة الاسترداد.",
        ]],
        ["باقات الشركات والجامعات", "تخضع باقات الشركات والجامعات لاتفاق مكتوب معنا ولاتفاقية معالجة البيانات، وتسري هذه الشروط على كل مستخدم داخلها. موافقة كل موظف أو طالب على استخدام الكاميرا اختيارية، ولا يجوز للجهة إلزامه بها."],
        ["توفر الخدمة وتغييرها", [
          "نبذل جهدًا معقولًا لتكون الخدمة متاحة، لكننا لا نضمن عملها دون انقطاع أو أخطاء. قد نوقفها مؤقتًا للصيانة، ونحاول الإعلان عن ذلك مسبقًا.",
          "تحليل الوضعية يعمل على جهازك ويستمر أثناء أي عطل في خوادمنا، ويتأثر فقط حفظ الجلسات والتقارير.",
          "قد نطوّر المميزات أو نغيّرها. إذا ألغينا ميزة أساسية في باقتك أثناء مدة مدفوعة، يحق لك استرداد الجزء المتبقي من المدة.",
        ]],
        ["الملكية الفكرية", [
          "كل حقوق الخدمة، من الكود والنماذج والتصميم واسم Posmoz والمحتوى، مملوكة لـ Posmoz. نمنحك حق استخدام شخصي وغير حصري وغير قابل للنقل حسب باقتك وطوال مدة اشتراكك.",
          "بياناتك ونتائج جلساتك تظل ملكك، وتمنحنا فقط الحق في معالجتها لتقديم الخدمة لك كما في سياسة الخصوصية.",
          "إذا أرسلت لنا اقتراحًا أو ملاحظة، يجوز لنا استخدامها لتحسين الخدمة دون التزام تجاهك.",
        ]],
        ["حدود المسؤولية", [
          "نقدم الخدمة كما هي، في حدود ما يسمح به القانون، ولا نضمن أن تحقق نتيجة صحية معينة.",
          "في حدود ما يسمح به القانون المصري، لا تتحمل Posmoz مسؤولية الأضرار غير المباشرة أو فوات الربح أو فقد البيانات بسبب خارج عن سيطرتها، ولا يتجاوز إجمالي مسؤوليتها عن أي مطالبة ما دفعته لنا خلال الأشهر الثلاثة السابقة لها.",
          "لا ينتقص شيء في هذه الشروط من أي حق يمنحه لك قانون حماية المستهلك رقم 181 لسنة 2018 أو أي قانون لا يجوز الاتفاق على مخالفته، ولا يعفينا من المسؤولية عن الغش أو الخطأ الجسيم.",
        ]],
        ["إيقاف الحساب وإنهاؤه", [
          "يمكنك حذف حسابك في أي وقت من الإعدادات، وتُحذف بياناتك كما في سياسة الخصوصية.",
          "يجوز لنا إيقاف أي حساب يخالف هذه الشروط مخالفة جسيمة، بعد إخطار صاحبه وإعطائه فرصة للرد، إلا إذا كانت المخالفة تهدد أمان الخدمة أو المستخدمين. وإذا أوقفنا حسابًا دون مخالفة من صاحبه، نرد له الجزء المتبقي من المدة المدفوعة.",
        ]],
        ["القانون وحل الخلافات", "تخضع هذه الشروط للقانون المصري. نحاول أولًا حل أي خلاف وديًا خلال 30 يومًا من مراسلتنا بشأنه، وإذا لم يُحل تختص محاكم القاهرة بنظره، دون إخلال بحقك في اللجوء إلى جهاز حماية المستهلك."],
        ["التعديلات", "نبلغك بأي تعديل مهم في هذه الشروط داخل التطبيق أو على بريدك قبل سريانه بـ 30 يومًا. إذا لم توافق على التعديل يمكنك إلغاء اشتراكك واسترداد الجزء المتبقي من المدة المدفوعة. استمرارك في الاستخدام بعد سريانه يعني موافقتك."],
        ["أحكام عامة", [
          "- إذا أصبح أي بند في هذه الشروط غير صحيح قانونًا، تبقى باقي البنود سارية.",
          "- عدم تمسكنا ببند في وقت ما لا يعني تنازلنا عنه.",
          "- إذا اختلف النص العربي عن الإنجليزي، يُعمل بالنص العربي.",
        ]],
        ["التواصل", `لأي سؤال عن هذه الشروط راسلنا على ${E}.`],
      ],
    },
    en: {
      title: "Terms of Service",
      summary: "Posmoz is a posture awareness tool, not a medical device. You start with 5 free sessions, then choose a plan. You can cancel at any time, and you can get a refund within 14 days of paying under the Refund Policy.",
      sections: [
        ["Agreeing to these terms", [
          "These terms are an agreement between you and Posmoz about using the website, the app and the related services. By creating an account or using the service you accept these terms, the Privacy Policy and the Refund Policy. If you do not accept them, do not use the service.",
          "If you use Posmoz on behalf of a company or organisation, you confirm that you have authority to accept these terms for it.",
        ]],
        ["The service", [
          "Posmoz follows how you sit through your laptop camera while you work or study, alerts you when you slouch, and gives you reports, tips and simple exercises.",
          "Posmoz is not a medical device, does not diagnose or treat, and does not replace a doctor or physiotherapist. Measurements are approximate and depend on lighting, camera angle and position. Posmoz Coach replies are written by AI and can be wrong.",
          "If you have pain that is constant or severe, numbness, weakness in your arms or legs, or a recent injury, see a doctor before doing any exercise.",
        ]],
        ["Eligibility", "You must be 18 or older and legally able to accept these terms."],
        ["Your account", [
          "- Give accurate details and keep them up to date.",
          "- You are responsible for keeping your password secret and for all activity on your account.",
          "- Your account is personal and may not be shared or sold, except the extra partner account included in Pro and Elite.",
          `- If you think someone has used your account, change your password at once and email ${E}.`,
        ]],
        ["Acceptable use", [
          "You must not use the service to:",
          "- Break the law or infringe other people's rights or privacy.",
          "- Film or measure another person without their knowledge and consent.",
          "- Try to break into or disrupt the service, or get around plan limits or security rules.",
          "- Reverse-engineer or copy our models or code, or scrape the service without written permission.",
          "- Resell the service or offer it to others under your name without a written agreement with us.",
        ]],
        ["Free sessions and plans", [
          "Every new account gets 5 free sessions with every Pro feature, with no card and no time limit. After the fifth session you need a paid plan to continue.",
          "The plans, what they include and their prices are on the pricing page. The price shown before you pay is the final price for the period you choose, with no usage charges.",
          "Limits on some features, such as Posmoz Coach messages a month, are stated for each plan.",
        ]],
        ["Payment, activation and renewal", [
          "For now, payment and activation happen over WhatsApp, by bank transfer, Vodafone Cash or InstaPay. A subscription is usually active within 30 minutes of confirmed payment, and the receipt appears under Invoices and usage.",
          "A monthly plan runs for one month from activation; a yearly plan runs for one year at the price of 10 months.",
          "While payment is manual over WhatsApp, plans do not renew automatically. Your plan's end date is shown in Settings, under Subscription. If you do not renew, the paid features stop at the end of the period, and your data and history stay saved.",
          "We may change prices in future. A change never applies to a period you have already paid for, and we tell you about any increase before your next renewal.",
        ]],
        ["Changing plan and cancelling", [
          "You can change your plan by messaging us on WhatsApp. A move to a cheaper plan starts when the period you paid for ends.",
          "You can cancel at any time. Cancelling stops renewal, and you keep your plan's features until the end of the paid period. Refunds follow the Refund Policy.",
        ]],
        ["Company and university plans", "Company and university plans are covered by a written agreement with us and by the Data Processing Agreement, and these terms apply to every user in them. Each employee's or student's camera consent is optional, and the organisation may not require it."],
        ["Availability and changes to the service", [
          "We make reasonable efforts to keep the service available but do not guarantee it will run without interruption or errors. We may pause it for maintenance and try to announce this in advance.",
          "Posture analysis runs on your device and keeps working during a server outage; only saving sessions and reports is affected.",
          "We may improve or change features. If we remove a core feature of your plan during a paid period, you may get a refund for the rest of that period.",
        ]],
        ["Intellectual property", [
          "All rights in the service, including the code, models, design, the Posmoz name and the content, belong to Posmoz. We give you a personal, non-exclusive, non-transferable right to use it under your plan for as long as your subscription lasts.",
          "Your data and session results stay yours. You give us only the right to process them to provide the service to you, as set out in the Privacy Policy.",
          "If you send us a suggestion or feedback, we may use it to improve the service with no obligation to you.",
        ]],
        ["Liability", [
          "We provide the service as it is, to the extent the law allows, and we do not promise any particular health result.",
          "To the extent Egyptian law allows, Posmoz is not liable for indirect damage, lost profit, or data loss caused by events outside its control, and its total liability for any claim does not exceed what you paid us in the 3 months before the claim.",
          "Nothing in these terms limits any right you have under Consumer Protection Law No. 181 of 2018 or any other law that cannot be contracted out of, and nothing excuses us from liability for fraud or gross negligence.",
        ]],
        ["Suspension and ending your account", [
          "You can delete your account at any time in Settings, and your data is deleted as set out in the Privacy Policy.",
          "We may suspend an account that seriously breaks these terms, after notifying its owner and giving them a chance to respond, unless the breach threatens the security of the service or its users. If we close an account whose owner did nothing wrong, we refund the rest of the paid period.",
        ]],
        ["Law and disputes", "These terms are governed by Egyptian law. We first try to settle any dispute amicably within 30 days of you writing to us about it; if it is not settled, the courts of Cairo have jurisdiction, without affecting your right to go to Egypt's Consumer Protection Agency."],
        ["Changes to these terms", "We tell you about any important change to these terms in the app or by email 30 days before it takes effect. If you do not accept the change, you can cancel and get a refund for the rest of your paid period. Continuing to use the service after it takes effect means you accept it."],
        ["General", [
          "- If any part of these terms is found invalid, the rest stays in force.",
          "- If we do not enforce a term at some point, we have not given it up.",
          "- If the Arabic and English texts differ, the Arabic text applies.",
        ]],
        ["Contact", `For any question about these terms, email ${E}.`],
      ],
    },
  },

  refund: {
    ar: {
      title: "سياسة الاسترداد",
      summary: "لك أن تلغي خلال 14 يومًا من أي دفعة وتسترد المبلغ كاملًا، ونرده خلال 7 أيام بنفس طريقة الدفع. بعد 14 يومًا يوقف الإلغاء التجديد فقط، إلا في الحالات المذكورة هنا.",
      sections: [
        ["حقك في الإلغاء خلال 14 يومًا", [
          "طبقًا للمادة 40 من قانون حماية المستهلك المصري رقم 181 لسنة 2018، لك أن تعدل عن الاشتراك خلال 14 يومًا من تاريخ الدفع دون أن تذكر سببًا، ونرد لك المبلغ كاملًا.",
          "يسري هذا على الاشتراك الأول وعلى كل تجديد، شهريًا كان أو سنويًا.",
        ]],
        ["بعد مرور 14 يومًا", [
          "الإلغاء بعد 14 يومًا يوقف التجديد القادم، وتبقى مميزات باقتك حتى نهاية المدة المدفوعة دون استرداد عن باقيها، إلا في هذه الحالات:",
          "- عطل من جهتنا منعك من استخدام ما دفعت ثمنه ولم نصلحه خلال 7 أيام من إبلاغنا: نرد الجزء المتبقي من المدة.",
          "- دفع بالخطأ، مثل الدفع مرتين أو بمبلغ خاطئ أو بعد الإلغاء: نرد المبلغ الزائد كاملًا.",
          "- ألغينا ميزة أساسية في باقتك، أو أوقفنا حسابك دون مخالفة منك، أو لم توافق على تعديل مهم في الشروط: نرد الجزء المتبقي من المدة.",
          "- أي حالة أخرى يمنحك فيها القانون حق الاسترداد.",
        ]],
        ["الاشتراك السنوي", "الاشتراك السنوي بسعر 10 أشهر. إذا استحق لك رد جزء منه بعد 14 يومًا حسب الحالات السابقة، نحسب الأشهر المستخدمة بالسعر الشهري ونرد الباقي."],
        ["طريقة طلب الاسترداد", [
          `راسلنا على ${E} أو على واتساب، واذكر:`,
          "- البريد المسجل في حسابك.",
          "- تاريخ الدفع ورقم مرجع التحويل.",
          "- رقم المحفظة أو الحساب الذي دفعت منه.",
          "نرد على طلبك خلال 3 أيام عمل.",
        ]],
        ["تنفيذ الاسترداد", [
          "نرد المبلغ بنفس طريقة الدفع خلال 7 أيام من قبول الطلب، إلا إذا اتفقنا معك على طريقة أخرى. لا نخصم أي رسوم من جهتنا، لكن قد يخصم البنك أو المحفظة رسوم التحويل المعتادة لديه.",
          "بعد الاسترداد ينتهي الاشتراك المدفوع، وتبقى بياناتك وسجلك محفوظين في حسابك.",
        ]],
        ["باقات الشركات والجامعات", "يسري على الاسترداد ما في الاتفاق المكتوب مع الجهة. وإذا لم يذكر الاتفاق شيئًا، تسري هذه السياسة."],
        ["التواصل", `لأي سؤال عن الاسترداد: ${E}.`],
      ],
    },
    en: {
      title: "Refund Policy",
      summary: "You can cancel within 14 days of any payment and get your money back in full, refunded within 7 days by the same payment method. After 14 days, cancelling only stops renewal, except in the cases listed here.",
      sections: [
        ["Your 14-day right to cancel", [
          "Under Article 40 of Egypt's Consumer Protection Law No. 181 of 2018, you can withdraw from a subscription within 14 days of paying, without giving a reason, and we refund you in full.",
          "This applies to the first payment and to every renewal, monthly or yearly.",
        ]],
        ["After 14 days", [
          "Cancelling after 14 days stops the next renewal, and you keep your plan's features until the end of the paid period with no refund for the rest of it, except in these cases:",
          "- A fault on our side stopped you from using what you paid for and we did not fix it within 7 days of you telling us: we refund the rest of the period.",
          "- A payment made by mistake, such as paying twice, the wrong amount, or after cancelling: we refund the extra amount in full.",
          "- We removed a core feature of your plan, closed your account when you did nothing wrong, or you did not accept an important change to the terms: we refund the rest of the period.",
          "- Any other case where the law gives you a right to a refund.",
        ]],
        ["Yearly plans", "A yearly plan costs the price of 10 months. If you are owed part of it back after 14 days under the cases above, we charge the months used at the monthly price and refund the rest."],
        ["How to ask for a refund", [
          `Email ${E} or message us on WhatsApp with:`,
          "- The email on your account.",
          "- The payment date and transfer reference.",
          "- The wallet number or account you paid from.",
          "We answer your request within 3 working days.",
        ]],
        ["How the refund is paid", [
          "We refund by the same payment method within 7 days of accepting the request, unless we agree another way with you. We deduct no fee of our own, though your bank or wallet may charge its usual transfer fee.",
          "After a refund the paid plan ends, and your data and history stay saved in your account.",
        ]],
        ["Company and university plans", "Refunds follow the written agreement with the organisation. Where it says nothing, this policy applies."],
        ["Contact", `For any question about refunds: ${E}.`],
      ],
    },
  },

  dpa: {
    ar: {
      title: "اتفاقية معالجة البيانات (للشركات والجامعات)",
      summary: "عندما تستخدم شركة أو جامعة Posmoz لموظفيها أو طلابها، تكون هي المتحكم في البيانات ونكون نحن المعالج. نعالج البيانات فقط لتقديم الخدمة وبتعليماتها، ولا تطّلع الجهة أبدًا على أي فيديو.",
      sections: [
        ["الأطراف والنطاق", [
          "هذه الاتفاقية بين Posmoz بصفته معالجًا للبيانات، والجهة (شركة أو جامعة أو مؤسسة) التي تشترك في Posmoz لموظفيها أو طلابها بصفتها متحكمًا في البيانات.",
          "هي جزء من شروط الاستخدام ومن الاتفاق المكتوب مع الجهة، وتسري طوال مدة الاشتراك وحتى حذف البيانات أو تسليمها.",
        ]],
        ["موضوع المعالجة والغرض منها", "يعالج Posmoz بيانات المستخدمين التابعين للجهة نيابة عنها، فقط لتقديم الخدمة: الجلسات والتنبيهات والتقارير ولوحة الجهة. لا نستخدم هذه البيانات لأي غرض آخر، ولا نبيعها، ولا نستخدمها في الإعلانات."],
        ["أنواع البيانات والأشخاص", [
          "- الأشخاص: موظفو الجهة أو طلابها الذين تدعوهم لاستخدام Posmoz.",
          "- البيانات: الاسم، والبريد الإلكتروني، والقسم، ونتائج جلسات الوضعية، وبيانات الاستخدام.",
          "- نتائج الوضعية بيانات حساسة لتعلقها بالصحة، وتُعالج بموافقة كل مستخدم الصريحة.",
          "- لا يُرفع أي فيديو أو صورة، فالتحليل يتم على جهاز المستخدم.",
        ]],
        ["ما تطّلع عليه الجهة", "تطّلع الجهة فقط على ما تعرضه لوحة حساب الشركة، ولا تطّلع أبدًا على أي فيديو أو صورة. ما يكتبه المستخدم في سجل الأعراض ورسائله مع Posmoz Coach تخصه وحده ولا تظهر للجهة."],
        ["التزامات الجهة", [
          "- أن يكون لديها سند قانوني لتقديم بيانات مستخدميها إلينا.",
          "- أن تبلغ المستخدمين بالمعالجة وبما تطّلع عليه.",
          "- أن تكون موافقة كل مستخدم على الكاميرا اختيارية، ولا يترتب على رفضها أي أثر سلبي عليه في العمل أو الدراسة.",
          "- ألا تستخدم نتائج Posmoz في تقييم الأداء أو قرارات التوظيف أو التأديب.",
        ]],
        ["التزامات Posmoz", [
          "- المعالجة فقط بتعليمات الجهة المكتوبة، وإبلاغها إذا رأينا أن تعليمة تخالف القانون.",
          "- أن يلتزم كل من يصل إلى البيانات لدينا بالسرية.",
          "- تطبيق إجراءات أمان مناسبة، منها التشفير أثناء النقل والتخزين، وتقييد الوصول.",
          "- مساعدة الجهة في الرد على طلبات المستخدمين خلال 6 أيام عمل.",
          "- إعطاء الجهة المعلومات اللازمة لإثبات التزامنا بهذه الاتفاقية عند طلبها كتابة.",
        ]],
        ["المعالجون الفرعيون", [
          "يستعين Posmoz بالمعالجين الفرعيين التاليين: Google Firebase، وVercel، وGoogle Gemini وGroq، وResend، وSentry، وPostHog.",
          "نبلغ الجهة قبل إضافة أي معالج فرعي أو تغييره بـ 30 يومًا، ويحق لها الاعتراض. ونلزم كل معالج فرعي بحماية البيانات بقدر لا يقل عما في هذه الاتفاقية.",
        ]],
        ["النقل خارج مصر", "تُخزن البيانات وتُعالج خارج مصر لدى المعالجين الفرعيين، وأغلبها في الولايات المتحدة، بموافقة كل مستخدم الصريحة، وفي إطار القانون رقم 151 لسنة 2020."],
        ["اختراق البيانات", "نبلغ الجهة ومركز حماية البيانات الشخصية خلال 72 ساعة من علمنا بأي اختراق يخص بياناتها، ونذكر ما حدث والبيانات المتأثرة وما فعلناه، ونتعاون معها في إبلاغ المستخدمين خلال 3 أيام عمل."],
        ["انتهاء التعاقد", "عند انتهاء التعاقد نحذف بيانات الجهة أو نسلمها لها بصيغة مقروءة خلال 30 يومًا حسب اختيارها، ما لم يلزمنا القانون بالاحتفاظ بشيء منها. ويحتفظ كل مستخدم بحقه في نقل حسابه الشخصي إلى اشتراك فردي إذا أراد."],
        ["القانون", "تخضع هذه الاتفاقية للقانون المصري، وتختص محاكم القاهرة بأي نزاع بشأنها."],
        ["التواصل", `لأي سؤال عن هذه الاتفاقية: ${E}.`],
      ],
    },
    en: {
      title: "Data Processing Agreement (companies and universities)",
      summary: "When a company or university uses Posmoz for its staff or students, it is the controller and we are the processor. We process the data only to provide the service and on its instructions, and the organisation never sees any video.",
      sections: [
        ["Parties and scope", [
          "This agreement is between Posmoz as processor and the organisation (company, university or institution) that subscribes to Posmoz for its staff or students as controller.",
          "It forms part of the Terms of Service and of the written agreement with the organisation, and it applies for the whole subscription and until the data is deleted or returned.",
        ]],
        ["Subject and purpose", "Posmoz processes the data of the organisation's users on its behalf only to provide the service: sessions, alerts, reports and the organisation's dashboard. We use this data for no other purpose, never sell it and never use it for advertising."],
        ["Data and data subjects", [
          "- Data subjects: the organisation's staff or students whom it invites to use Posmoz.",
          "- Data: name, email, department, posture session results and usage data.",
          "- Posture results are sensitive (health-related) and are processed with each user's explicit consent.",
          "- No video or image is uploaded; analysis runs on the user's device.",
        ]],
        ["What the organisation sees", "The organisation sees only what the company dashboard shows, and never any video or image. What a user writes in the symptom log and their messages with Posmoz Coach belong to them alone and are not shown to the organisation."],
        ["The organisation's duties", [
          "- Have a legal basis to provide its users' data to us.",
          "- Tell users about the processing and about what it can see.",
          "- Keep each user's camera consent optional, with no negative effect on their work or studies if they refuse.",
          "- Not use Posmoz results for performance reviews, hiring or disciplinary decisions.",
        ]],
        ["Posmoz's duties", [
          "- Process only on the organisation's written instructions, and tell it if we think an instruction breaks the law.",
          "- Make sure everyone with access to the data at Posmoz is bound by confidentiality.",
          "- Apply suitable security measures, including encryption in transit and at rest and restricted access.",
          "- Help the organisation answer users' requests within 6 working days.",
          "- Give the organisation the information it needs to check our compliance with this agreement, on written request.",
        ]],
        ["Sub-processors", [
          "Posmoz uses these sub-processors: Google Firebase, Vercel, Google Gemini and Groq, Resend, Sentry and PostHog.",
          "We give the organisation 30 days' notice before adding or changing a sub-processor, and it may object. We require each sub-processor to protect the data at least as well as this agreement does.",
        ]],
        ["Transfers outside Egypt", "Data is stored and processed outside Egypt by these sub-processors, mostly in the United States, with each user's explicit consent, under Law No. 151 of 2020."],
        ["Data breaches", "We notify the organisation and the Personal Data Protection Center within 72 hours of learning of a breach affecting its data, stating what happened, which data is affected and what we did, and we help it tell users within 3 working days."],
        ["End of the contract", "When the contract ends we delete the organisation's data or return it in a readable format within 30 days, as it chooses, unless the law requires us to keep some of it. Each user keeps the right to move their personal account to an individual plan."],
        ["Law", "This agreement is governed by Egyptian law, and the courts of Cairo have jurisdiction over any dispute about it."],
        ["Contact", `For any question about this agreement: ${E}.`],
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
