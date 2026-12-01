/**
 * exerciseMedia.js — the break-routine images and the credit each one requires.
 *
 * These are real illustrations sourced from Wikimedia Commons under licences
 * that permit commercial use, downloaded into the repo rather than hotlinked:
 * a remote URL rots, needs the network at exactly the moment someone has walked
 * away from their desk, and hands a third party a log of when our users take
 * breaks. All seven files together are about 156 KB.
 *
 * THE CREDIT LINE IS A LICENCE TERM.
 *
 * The six exercise illustrations are CC BY-SA 4.0, which requires attribution,
 * a link to the licence, and a note that the file was changed, wherever the
 * image is shown. `CREDIT` below is rendered under the image in BreakPage —
 * removing it is a licence breach, not a design tidy-up. The posture reference
 * is CC0 and carries no such obligation; it is credited anyway because it costs
 * one line and it tells the next person where it came from.
 *
 * See public/exercises/CREDITS.md for the full record and the share-alike
 * consequences before adding or compositing anything here.
 */

/** Shown under every CC BY-SA image. */
export const CREDIT = {
  author: "BruceBlaus",
  authorUrl: "https://commons.wikimedia.org/wiki/User:BruceBlaus",
  licence: "CC BY-SA 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  changed: true,   // resized and converted to WebP
};

/** The sitting reference. CC0 — free of the obligations above. */
export const POSTURE_REFERENCE = {
  src: "/exercises/sitting-posture-reference.webp",
  width: 505, height: 760,
  alt: {
    en: "Ergonomic workstation reference: seated at a computer with the screen at eye level, elbows and knees at 90 degrees, lower back supported and feet flat on the floor",
    ar: "مرجع الجلسة الصحيحة على المكتب: الشاشة في مستوى العين، الكوع والركبة بزاوية ٩٠°، دعم لأسفل الظهر، والقدمان مستويتان على الأرض",
  },
  credit: { author: "Yamavu / Berkeley Lab", licence: "CC0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/" },
};

/**
 * The rules the reference diagram is showing, in words.
 *
 * The diagram's own labels are baked into the image in English, so an Arabic
 * user gets an English picture. This list is the same information in their own
 * language, sitting beside it — which is also what a screen-reader user gets,
 * since text in an image reaches neither of them.
 */
export function postureChecklist(isAr) {
  return isAr
    ? [
        "الشاشة: حافتها العليا في مستوى عينيك، على بُعد ذراع تقريباً",
        "الأذن فوق الكتف مباشرة — مش قدّامه",
        "المرفقان قريبان من الجسم بزاوية ٩٠° والرسغان مستقيمان",
        "أسفل الظهر مدعوم، والقدمان مستويتان على الأرض بركبتين ٩٠°",
      ]
    : [
        "Screen top edge at eye level, about an arm's length away",
        "Ear stacked over the shoulder — not in front of it",
        "Elbows near the body at 90°, wrists straight",
        "Lower back supported, feet flat, knees at 90°",
      ];
}

/**
 * The break routine.
 *
 * Chosen partly around what exists under a free licence — see CREDITS.md. Every
 * entry that can be illustrated is, from one illustrator, so the screen reads as
 * one thing; the eye break has no image because it needs none, and a drawn
 * stand-in beside photographic illustrations would look like a mistake.
 *
 * `reps` is its own field rather than the tail of the description sentence: it
 * is the one number the person has to follow while they are already moving.
 */
export const BREAK_ROUTINE = [
  {
    id: "neck_glide", icon: "⬅️", img: "/exercises/neck-glide.webp",
    en: "Chin Tuck", ar: "سحب الذقن",
    dens: "Draw your chin straight back over your shoulders — make a double chin. Don't tip your head down.",
    dar: "ارجع بذقنك لورا فوق كتفيك — اعمل دقن مزدوجة. متنزلش راسك لتحت.",
    reps: "10× — hold 3s", repsAr: "١٠ مرات — اثبت ٣ ثوانٍ", dur: 30,
    // This one is first on purpose: forward head is the fault the engine
    // measures most often, and the chin tuck is its direct counter.
    targets: ["fhp", "neck", "mon_low"],
  },
  {
    id: "thoracic_ext", icon: "🪑", img: null,   // no licensed illustration yet
    en: "Upper-Back Extension", ar: "فرد أعلى الضهر",
    dens: "Sit to the back of the chair, hands behind your head, elbows wide. Gently arch your upper back over the backrest and look slightly up. Keep your lower back still.",
    dar: "اقعد لآخر الكرسي، إيديك ورا راسك والكوعين مفتوحين. افرد أعلى ضهرك على ضهر الكرسي بالراحة وبص لفوق شوية. خلي أسفل ضهرك ثابت.",
    why: "Opens the upper back that rounds forward at the screen.", whyAr: "بيفتح أعلى الضهر اللي بيتقوّس لقدام قدام الشاشة.",
    reps: "8× — hold 3s", repsAr: "٨ مرات — اثبت ٣ ثوانٍ", dur: 30,
    targets: ["slouch", "spine", "fhp", "round"],
  },
  {
    id: "pec_stretch", icon: "🚪", img: null,   // no licensed illustration yet
    en: "Chest Stretch", ar: "فرد الصدر",
    dens: "Stand in a doorway, forearms on the frame at shoulder height. Step one foot forward until you feel a stretch across the chest. No doorway: clasp your hands behind your back and lift them slightly.",
    dar: "اقف في باب وحط ساعديك على الحلق في مستوى كتفك. اتقدم برجل واحدة لحد ما تحس بشد في صدرك. مفيش باب؟ شبّك إيديك ورا ضهرك وارفعهم شوية.",
    why: "A tight chest pulls the shoulders forward.", whyAr: "الصدر المشدود بيشد الكتف لقدام.",
    reps: "Hold 30s, breathe", repsAr: "اثبت ٣٠ ثانية واتنفس", dur: 30,
    targets: ["round", "sh", "shrug"],
  },
  {
    id: "back_extension", icon: "🧍", img: null,   // no illustration needed
    en: "Standing Back Extension", ar: "فرد الضهر واقف",
    dens: "Stand, hands on your lower back, feet hip-width apart. Gently lean back a little, then return. Small and slow — skip it if your back hurts.",
    dar: "اقف وإيديك على أسفل ضهرك والرجلين بعرض الحوض. ميّل لورا شوية بالراحة وارجع. حركة صغيرة وبطيئة — سيبه لو ضهرك بيوجعك.",
    why: "Reverses the long forward bend of sitting.", whyAr: "عكس الانحناء الطويل لقدام وانت قاعد.",
    reps: "5× slowly", repsAr: "٥ مرات بالراحة", dur: 20,
    targets: ["slouch", "spine", "posture"],
  },
  {
    id: "neck_bends", icon: "↔️", img: "/exercises/neck-bends.webp",
    en: "Side Neck Stretch", ar: "شد الرقبة الجانبي",
    dens: "Tilt one ear toward that shoulder. Let the opposite shoulder stay down.",
    dar: "ميّل ودنك ناحية كتفك. سيب الكتف التاني نازل.",
    reps: "20s each side", repsAr: "٢٠ ثانية لكل جهة", dur: 40,
    targets: ["tilt", "neck", "sh"],
  },
  {
    id: "shoulder_shrugs", icon: "⬆️", img: "/exercises/shoulder-shrugs.webp",
    en: "Shoulder Shrugs", ar: "رفع الأكتاف",
    dens: "Lift both shoulders toward your ears, then let them drop and settle back.",
    dar: "ارفع كتفيك ناحية ودانك، وبعدين سيبهم ينزلوا ويرجعوا لورا.",
    // 10 reps with a 3s hold is ~45s of work, not 30.
    reps: "10× — hold 3s at the top", repsAr: "١٠ مرات — اثبت ٣ ثوانٍ فوق", dur: 45,
    // Shrug-and-drop releases elevated shoulders. It does nothing for rounded
    // shoulders, so "round" moved to the shoulder-blade squeeze below.
    targets: ["shrug", "sh"],
  },
  {
    id: "scap_squeeze", icon: "🔙", img: null,   // no licensed illustration yet
    en: "Shoulder Blade Squeeze", ar: "ضم لوحي الكتف",
    dens: "Sit tall and draw your shoulder blades back and down, as if holding a pencil between them. Keep your lower back still.",
    dar: "اقعد مفرود وارجع بلوحي كتفك لورا ولتحت كأنك ماسك قلم بينهم. خلي أسفل ضهرك ثابت.",
    reps: "10× — hold 3s", repsAr: "١٠ مرات — اثبت ٣ ثوانٍ", dur: 40,
    targets: ["round", "slouch", "spine"],
  },
  {
    id: "wrist_extensor", icon: "✋", img: "/exercises/wrist-extensor.webp",
    en: "Wrist Stretch", ar: "شد الرسغ",
    why: "For hands that spend the day on the mouse and keyboard.", whyAr: "للإيد اللي شغالة طول اليوم على الماوس والكيبورد.",
    dens: "Straighten one arm, palm down, and let the wrist bend down. With the other hand, gently press the back of the hand toward you until you feel the stretch on top of the forearm.",
    dar: "مُدّ دراعك وكفّك لتحت، وسيب رسغك ينزل لتحت. بإيدك التانية اضغط على ضهر الكف ناحيتك بلطف لحد ما تحس بالشد فوق الساعد.",
    reps: "15s each hand", repsAr: "١٥ ثانية لكل يد", dur: 30,
    targets: ["elbow"],
  },
  {
    id: "finger_extensions", icon: "🖐️", img: "/exercises/finger-extensions.webp",
    en: "Finger Spread", ar: "فرد الأصابع",
    why: "Opens the hand after hours of typing and clicking.", whyAr: "بتفتح الإيد بعد ساعات كتابة وضغط على الماوس.",
    dens: "Spread your fingers wide against light resistance — a rubber band works, or press against your other hand.",
    dar: "افرد صوابعك بالعافية شوية — بأستيك أو بالضغط على إيدك التانية.",
    reps: "10× each hand", repsAr: "١٠ مرات لكل يد", dur: 20,
    targets: ["elbow"],
  },
  {
    id: "chair_squat", icon: "🧍", img: "/exercises/chair-squat.webp",
    en: "Stand & Sit", ar: "قوم واقعد",
    dens: "Stand up from the chair without using your hands, then sit back down slowly.",
    dar: "قوم من الكرسي من غير ما تستعين بإيديك، وبعدين اقعد بالراحة.",
    reps: "8× slowly", repsAr: "٨ مرات بالراحة", dur: 30,
    targets: ["slouch", "spine", "posture"],
  },
  {
    id: "eyes_202020", icon: "👁️", img: null,   // needs no illustration
    en: "Eyes: 20-20-20", ar: "العينان: 20-20-20",
    dens: "Look at something about 6 metres away and let your eyes relax. Blink normally.",
    dar: "بصّ لحاجة بعيدة حوالي ٦ أمتار وسيب عينيك ترتاح. طرّف عادي.",
    reps: "20 seconds", repsAr: "٢٠ ثانية", dur: 20,
    targets: ["dist"],
  },
];

/**
 * Reorder the routine so whatever the session actually flagged comes first.
 *
 * The routine used to be a fixed array in a fixed order: someone whose whole
 * session was rounded shoulders got the same seven exercises, starting with the
 * same one, as someone whose problem was their wrists. `causes` are the engine's
 * alert cause keys from the session that just ended.
 *
 * Nothing is removed — a break is worth doing in full — but the exercise that
 * addresses the measured fault is the one on screen when the timer starts.
 */
export const CORE_IDS = ["neck_glide", "thoracic_ext", "pec_stretch", "back_extension", "wrist_extensor", "eyes_202020"];
const MAX_EXTRA = 2;

export function routineFor(causes = []) {
  const norm = causes.map(c => String(c).replace(/_(sev|mid|cl|c|f|hi|lo|low)$/, ""));
  const hits = ex => ex.targets.reduce((n, t) => n + norm.filter(c => c === t).length, 0);
  const core = BREAK_ROUTINE.filter(e => CORE_IDS.includes(e.id));
  // Up to two extra exercises for what the session actually flagged; with nothing
  // flagged, the two that cover the most common desk faults.
  const extras = BREAK_ROUTINE.filter(e => !CORE_IDS.includes(e.id) && hits(e) > 0)
    .sort((a, b) => hits(b) - hits(a)).slice(0, MAX_EXTRA);
  const fill = extras.length ? extras : BREAK_ROUTINE.filter(e => ["scap_squeeze", "chair_squat"].includes(e.id));
  // The exercise for the top measured fault goes first; the eye break always closes.
  const list = [...core.filter(e => e.id !== "eyes_202020"), ...fill];
  list.sort((a, b) => hits(b) - hits(a));
  return [...list, ...core.filter(e => e.id === "eyes_202020")];
}

/** Desk set-up advice for faults a stretch does not fix. */
export function ergonomicTips(causes = [], isAr = false) {
  const norm = new Set(causes.map(c => String(c).replace(/_(sev|mid|cl|c|f|hi|lo|low)$/, "")));
  const tips = [];
  if (norm.has("elbow")) tips.push(isAr
    ? "كوعك كان مفرود أو مرفوع: قرّب الكيبورد والماوس لجسمك وخلي الكوع قريب من ٩٠°."
    : "Your elbows were reaching: bring the keyboard and mouse closer so your elbows rest near 90°.");
  if (norm.has("mon_low")) tips.push(isAr
    ? "الشاشة واطية: ارفعها بحيث حافتها العليا تبقى في مستوى عينك."
    : "The screen sits low: raise it so its top edge is at eye level.");
  if (norm.has("dist")) tips.push(isAr
    ? "كنت قريب من الشاشة: خلي بينك وبينها حوالي طول دراعك."
    : "You were close to the screen: keep it about an arm's length away.");
  return tips;
}

/**
 * The kids' break (about 6–12 years old: school, homework, tablet).
 *
 * Different from the adult routine on purpose, not a renamed copy:
 *  - children move, they do not hold: short dynamic movements with counts, no 30 s holds
 *    (school "active break" programmes use 3–5 minute bursts of simple movement);
 *  - one gross-motor burst (marching or star jumps) because the point of a classroom
 *    break is to get up and move, not only to stretch;
 *  - no wrist stretch pressed with the other hand and no back bend: open-close the hands
 *    instead, and reach up tall;
 *  - names a child can follow and remember (turtle, tree, butterfly), and a rule that
 *    nothing should hurt;
 *  - the eye break ends it, with the advice to play outside every day (time outdoors is
 *    the habit linked with less short-sightedness in children). Advice only, no claim.
 * Nothing here is a treatment: it is a movement break. `targets` use the engine's cause keys.
 */
export const KIDS_ROUTINE = [
  {
    id: "kid_turtle", icon: "🐢", img: null,
    en: "Turtle Head", ar: "السلحفاة",
    dens: "Be a turtle: slide your head back into your shell (chin back, not down), then slowly come out again.",
    dar: "اعمل زي السلحفاة: دخّل راسك جوه القوقعة (ذقنك لورا مش لتحت)، وبعدين اطلع بالراحة.",
    why: "Brings the head back over the body after looking down at the book or the screen.", whyAr: "بيرجّع الراس فوق الجسم بعد ما كانت باصة لتحت على الكتاب أو الشاشة.",
    reps: "6× — count to 2 inside", repsAr: "٦ مرات — عدّ لـ ٢ وانت جوه", dur: 25,
    targets: ["fhp", "neck", "mon_low"],
  },
  {
    id: "kid_tree", icon: "🌳", img: null,
    en: "Tall Tree", ar: "الشجرة الطويلة",
    dens: "Stand up, reach both arms up to the sky and grow as tall as you can on your toes. Then come down slowly.",
    dar: "قوم واقف، ارفع إيديك الاتنين للسما وطوّل نفسك على أطراف صوابعك أطول ما تقدر. وبعدين انزل بالراحة.",
    why: "Stretches the whole body after sitting bent over.", whyAr: "بيفرد الجسم كله بعد القعدة وانت محني.",
    reps: "5× slowly", repsAr: "٥ مرات بالراحة", dur: 25,
    targets: ["slouch", "spine", "posture"],
  },
  {
    id: "kid_butterfly", icon: "🦋", img: null,
    en: "Butterfly Wings", ar: "جناحات الفراشة",
    dens: "Hands on your shoulders, elbows out like wings. Squeeze the wings back together behind you, then let them go.",
    dar: "حط إيديك على كتافك والكوعين لبره زي الجناحات. ضم الجناحات لورا ورا ضهرك، وبعدين سيبهم.",
    why: "Opens the chest and pulls round shoulders back.", whyAr: "بيفتح الصدر ويرجّع الكتف اللي بيتلم لقدام.",
    reps: "8×", repsAr: "٨ مرات", dur: 25,
    targets: ["round", "sh", "slouch"],
  },
  {
    id: "kid_rolls", icon: "🔄", img: null,
    en: "Shoulder Circles", ar: "دواير الكتف",
    dens: "Draw big slow circles with your shoulders: up, back and down.",
    dar: "ارسم دواير كبيرة بكتافك بالراحة: لفوق، ولورا، ولتحت.",
    reps: "8× backwards", repsAr: "٨ مرات لورا", dur: 20,
    targets: ["shrug", "sh", "tilt"],
  },
  {
    id: "kid_march", icon: "⭐", img: null,
    en: "Star Jumps or March", ar: "نطة النجمة أو المشي في المكان",
    dens: "Star jumps, or march on the spot lifting your knees high if there is no room or it must be quiet.",
    dar: "نط نطة النجمة، أو امشي في مكانك وارفع ركبك لفوق لو المكان ضيق أو لازم يبقى فيه هدوء.",
    why: "Moving the whole body is the real break after sitting still.", whyAr: "حركة الجسم كله هي الراحة الحقيقية بعد القعدة.",
    reps: "20 seconds", repsAr: "٢٠ ثانية", dur: 20,
    targets: ["posture", "slouch"],
  },
  {
    id: "kid_hands", icon: "✊", img: null,
    en: "Squeeze and Spread", ar: "اقفل وافتح إيدك",
    dens: "Make a tight fist, then spread your fingers wide like a star. Both hands together.",
    dar: "اقفل إيدك جامد، وبعدين افرد صوابعك على الآخر زي النجمة. الإيدين مع بعض.",
    why: "For hands tired from writing, the tablet or the game controller.", whyAr: "للإيد اللي تعبت من الكتابة أو التابلت أو الدراع.",
    reps: "10×", repsAr: "١٠ مرات", dur: 20,
    targets: ["elbow"],
  },
  {
    id: "kid_eyes", icon: "👀", img: null,
    en: "Far Away Eyes", ar: "عيون بعيدة",
    dens: "Look out of the window at the farthest thing you can see and name it. Blink slowly a few times.",
    dar: "بص من الشباك على أبعد حاجة تشوفها وقول اسمها. رمّش بالراحة كذا مرة.",
    why: "Rests eyes that were looking close for a long time.", whyAr: "بيريّح العين اللي كانت باصة على حاجة قريبة مدة طويلة.",
    reps: "20 seconds", repsAr: "٢٠ ثانية", dur: 20,
    targets: ["dist"],
  },
];

/** Kids' routine: the movement for the measured fault first, the eye break last. */
export function kidsRoutineFor(causes = []) {
  const norm = causes.map(c => String(c).replace(/_(sev|mid|cl|c|f|hi|lo|low)$/, ""));
  const hits = ex => ex.targets.reduce((n, t) => n + norm.filter(c => c === t).length, 0);
  const body = KIDS_ROUTINE.filter(e => e.id !== "kid_eyes").sort((a, b) => hits(b) - hits(a));
  return [...body, ...KIDS_ROUTINE.filter(e => e.id === "kid_eyes")];
}

/** How a child should sit back down, in their words. */
export function kidsPostureChecklist(isAr) {
  return isAr
    ? [
        "ضهرك لازق في ضهر الكرسي",
        "رجليك على الأرض، ولو مش واصلة حط تحتها صندوق أو كتب",
        "الكتاب أو التابلت قدامك على الترابيزة، مش على رجلك",
        "بعيد عن الشاشة قد دراعك",
      ]
    : [
        "Back against the back of the chair",
        "Feet flat on the floor, or on a box or books if they don't reach",
        "Book or tablet in front of you on the table, not on your lap",
        "About an arm's length from the screen",
      ];
}

/** Advice for the grown-up next to the child, from what the session measured. */
export function kidsTips(causes = [], isAr = false) {
  const norm = new Set(causes.map(c => String(c).replace(/_(sev|mid|cl|c|f|hi|lo|low)$/, "")));
  const tips = [];
  if (norm.has("mon_low") || norm.has("fhp") || norm.has("neck")) tips.push(isAr
    ? "الراس كانت نازلة كتير: حطوا التابلت أو الكتاب على حامل أو على كتب عشان يبقى أعلى."
    : "The head was down a lot: put the tablet or book on a stand or a pile of books so it sits higher.");
  if (norm.has("dist")) tips.push(isAr
    ? "كان قريب من الشاشة: خلّوا بينه وبينها قد دراعه."
    : "They were close to the screen: keep it about an arm's length away.");
  tips.push(isAr
    ? "قوموا اتحركوا كل نص ساعة، والعبوا برا كل يوم."
    : "Get up and move every half hour, and play outside every day.");
  return tips;
}
