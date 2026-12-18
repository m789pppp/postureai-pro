// Words for posture readings, shared by the PDFs and the analytics screen so
// both name a metric, a body region and its fix the same way.
export const METRIC_LABELS = {
  neck_lean:"Neck Lean", neck_lean_side:"Neck Lean (Side)",
  head_tilt:"Head Tilt", head_yaw:"Head Rotation",
  shoulder:"Shoulder Balance", shoulder_level:"Shoulder Level",
  spine_lean:"Spine Lean",
  spine_align:"Spine Alignment", fhp:"Forward Head Posture",
  fhp_index:"Forward Head Posture", fhp_side:"Forward Head (Side)",
  rounded:"Rounded Shoulders", rounded_shoulders:"Rounded Shoulders",
  elbow:"Elbow Angle", elbow_angle:"Elbow Angle",
  monitor:"Monitor Height", monitor_height:"Monitor Height",
  distance:"Viewing Distance", screen_distance:"Screen Distance",
  trunk_lean:"Trunk Lean", torso_flexion:"Torso Flexion", trunk_rotation:"Trunk Rotation", shoulder_elevation:"Shoulder Elevation",
  hip_angle:"Hip Angle", knee_angle:"Knee Angle",
  session_fatigue:"Fatigue Adjustment", confidence_val:"Detection Confidence",
  // These three are acronyms — the naive title-case fallback a few lines
  // down (`k.replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase())`) turns
  // them into "Rula Score"/"Iso 11226"/"Rsi Risk" on a document aimed at
  // physiotherapists and HR clients who read these as standard abbreviations.
  rula_score:"RULA Score", iso_11226:"ISO 11226", rsi_risk:"RSI Risk",
};
export const METRIC_LABELS_AR = {
  neck_lean:"ميل الرقبة", neck_lean_side:"ميل الرقبة (جانبي)",
  head_tilt:"انحناء الرأس", head_yaw:"دوران الرأس",
  shoulder:"توازن الكتفين", shoulder_level:"مستوى الكتفين",
  spine_lean:"ميل العمود الفقري",
  spine_align:"محاذاة العمود الفقري", fhp:"تقدم الرأس للأمام",
  fhp_index:"تقدم الرأس للأمام", fhp_side:"تقدم الرأس (جانبي)",
  rounded:"تقوّس الأكتاف", rounded_shoulders:"تقوّس الأكتاف",
  elbow:"زاوية الكوع", elbow_angle:"زاوية الكوع",
  monitor:"ارتفاع الشاشة", monitor_height:"ارتفاع الشاشة",
  distance:"مسافة المشاهدة", screen_distance:"مسافة الشاشة",
  trunk_lean:"ميل الجذع", torso_flexion:"انحناء الجذع للأمام", trunk_rotation:"دوران الجذع", shoulder_elevation:"ارتفاع الكتفين",
  hip_angle:"زاوية الورك", knee_angle:"زاوية الركبة",
  session_fatigue:"تعديل الإجهاد", confidence_val:"دقة الكشف",
  rula_score:"درجة RULA", iso_11226:"معيار ISO 11226", rsi_risk:"خطر RSI (إصابة الإجهاد التكراري)",
};


export const metricLabel = (k, ar) => (ar ? METRIC_LABELS_AR[k] : METRIC_LABELS[k]) || k.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());

export const ZONE_NAMES = {
  cervical: { en: "Neck (cervical)",       ar: "الرقبة (الفقرات العنقية)" },
  thoracic: { en: "Upper back (thoracic)", ar: "أعلى الظهر (الفقرات الصدرية)" },
  lumbar:   { en: "Lower back (lumbar)",   ar: "أسفل الظهر (الفقرات القطنية)" },
};

// What to change for a low reading. Desk numbers follow OSHA's computer
// workstation guidance and CCOHS: top of the screen at or slightly below eye
// level, about an arm's length away, elbows near 90 degrees.
export const FIX = {
  monitor_height:   { en: "Set the screen so its top edge is at or slightly below eye level (OSHA).", ar: "اضبط الشاشة بحيث تكون حافتها العليا عند مستوى العين أو أسفله قليلاً (OSHA)." },
  screen_distance:  { en: "Keep the screen 50 to 100 cm from your eyes (OSHA), and enlarge the text instead of leaning in.", ar: "أبقِ الشاشة على بعد 50 إلى 100 سم من عينيك (OSHA)، وكبّر الخط بدلاً من الميل للأمام." },
  neck_lean:        { en: "Bring the head back over the shoulders so the ears line up with them.", ar: "أرجع الرأس فوق الكتفين بحيث تكون الأذنان على خط الكتفين." },
  fhp_index:        { en: "Draw the chin back a little so the head sits over the shoulders, not in front of them.", ar: "أرجع الذقن قليلاً للخلف حتى يستقر الرأس فوق الكتفين لا أمامهما." },
  head_tilt:        { en: "Keep the head level and the screen straight in front of you.", ar: "أبقِ الرأس مستوياً والشاشة أمامك مباشرة." },
  head_yaw:         { en: "Turn the screen and the chair so you face the screen straight on.", ar: "وجّه الشاشة والكرسي بحيث تواجه الشاشة مباشرة." },
  yaw:              { en: "Turn the screen and the chair so you face the screen straight on.", ar: "وجّه الشاشة والكرسي بحيث تواجه الشاشة مباشرة." },
  shoulder_level:   { en: "Let both shoulders drop and relax, and check that the armrests are level.", ar: "أرخِ الكتفين للأسفل، وتأكد أن مسندي الذراعين على نفس الارتفاع." },
  rounded_shoulders:{ en: "Let the shoulder blades settle back and keep the elbows close to the body.", ar: "اترك لوحي الكتف يرجعان للخلف، وأبقِ المرفقين قريبين من الجسم." },
  elbow_angle:      { en: "Set the chair or desk height so the elbows stay close to the body, bent between 90 and 120 degrees (OSHA).", ar: "اضبط ارتفاع الكرسي أو المكتب بحيث يبقى المرفقان قرب الجسم بزاوية بين 90 و120 درجة (OSHA)." },
  spine_lean:       { en: "Sit back fully in the chair so the backrest supports the lower back.", ar: "اجلس للخلف تماماً في الكرسي ليسند ظهر الكرسي أسفل ظهرك." },
  trunk_lean:       { en: "Sit back fully in the chair so the backrest supports the lower back.", ar: "اجلس للخلف تماماً في الكرسي ليسند ظهر الكرسي أسفل ظهرك." },
  torso_flexion:    { en: "Sit back fully in the chair so the backrest supports the lower back.", ar: "اجلس للخلف تماماً في الكرسي ليسند ظهر الكرسي أسفل ظهرك." },
  trunk_rotation:   { en: "Turn the screen and the chair so you face the screen straight on.", ar: "وجّه الشاشة والكرسي بحيث تواجه الشاشة مباشرة." },
  shoulder_elevation:{ en: "Let both shoulders drop and relax, and check that the armrests are level.", ar: "أرخِ الكتفين للأسفل، وتأكد أن مسندي الذراعين على نفس الارتفاع." },
};
export const BREAK_TIP = { en: "Stand up and move for a minute or two every 30 minutes of sitting.", ar: "قف وتحرك دقيقة أو دقيقتين كل 30 دقيقة من الجلوس." };


// Desk setups a session can be saved with (LivePreflight.jsx).
export const SETUP_LABELS = {
  laptop_desk:  { en: "Laptop on the desk",          ar: "لابتوب على المكتب" },
  laptop_stand: { en: "Laptop raised with keyboard", ar: "لابتوب مرفوع مع لوحة مفاتيح" },
  monitor:      { en: "External screen",             ar: "شاشة خارجية" },
};
export const setupLabel = (id, isAr) => SETUP_LABELS[id]?.[isAr ? "ar" : "en"] || (isAr ? "غير محدد" : "Not recorded");
