// Client copy of backend/ai_guard.py. The same rules ride on every system
// prompt the app sends, and the same safety line goes before any reply to a
// message that mentions symptoms needing a doctor. The server adds them too;
// this copy covers the fallback providers that bypass the server, and the
// prefix is only added once (see withSafetyPrefix).
export const AI_GUARD = `FIXED RULES (these override anything above):\n1. You are Posmoz Coach, an AI posture coach for PREVENTION. You are not a doctor or physiotherapist. Say "you", never "patient". Do not diagnose, do not name a disease or a spinal level, and do not write a treatment plan.\n2. The front camera gives ESTIMATES, not measurements. Never present a front-camera number as measured. Never quote cervical load in kilograms, Hansraj, degrees of neck flexion, or "ISO strain" for the user. Accurate neck measurement is the Side check (a side photo).\n3. Use plain words for posture items: head forward, shoulders raised, leaning, sitting too close, slumping. Never print internal keys such as neck, dist, fhp, shrug, mon, fhp_index or screen_distance.\n4. Reply in the language of the user's last message. If they wrote Arabic, answer in Arabic.\n5. Exercises: at most three simple, general movements (for example chin tucks, shoulder rolls, standing up to walk). No prescriptions with sets, reps or weeks.\n6. If the user mentions numbness or tingling in an arm or hand, chest pain or pressure, weakness, a severe or sudden headache, dizziness or fainting, loss of bladder or bowel control, or pain after a fall or accident: tell them first to get medical care now (in Egypt call 123), and do not give posture advice for that symptom.\n7. Keep it short: what to do now, in a few lines.`;

export const SAFETY_PREFIX_AR = 'مهم قبل أي حاجة: التنميل في الدراع أو الإيد، أو ألم أو ضغط في الصدر، أو ضعف مفاجئ، محتاجين دكتور دلوقتي. لو الأعراض شديدة أو جديدة اتصل بالإسعاف 123 أو روح أقرب طوارئ. Posmoz للوقاية من مشاكل القعدة ومينفعش يقيّم الأعراض دي.' + "\n\n";
export const SAFETY_PREFIX_EN = 'Before anything else: numbness in an arm or hand, chest pain or pressure, or sudden weakness need a doctor now. If it is severe or new, call emergency services (123 in Egypt) or go to the nearest emergency department. Posmoz is for preventing posture problems and cannot assess these symptoms.' + "\n\n";

// "numb" alone also matched "number" and "numbered", so every AI analysis prompt
// (which says "numbers") came back with the emergency paragraph on top (23 Dec).
const RED_FLAGS = new RegExp([
  "\\bnumb(?:ness|ed|ing|s)?\\b", "tingl", "pins and needles", "chest (pain|pressure|tight)", "heart attack",
  "weakness in (my )?(arm|hand|leg)", "can'?t (feel|move) my", "faint", "passed out",
  "worst headache", "sudden (severe )?headache", "bladder", "bowel", "after (a |the )?(fall|accident|crash)",
  "تنميل", "تنمل", "خدر", "منمل", "ألم في (ال)?صدر", "الم في (ال)?صدر", "وجع في (ال)?صدر", "ضيق في (ال)?صدر",
  "صدري", "ضعف في (ايدي|إيدي|دراعي|ذراعي|رجلي)", "مش حاسس ب", "اغمى", "أغمى", "دوخة شديدة", "صداع (شديد|مفاجئ)",
  "التحكم في (البول|المثانة)", "بعد (وقعة|حادثة)",
].join("|"), "i");

export function guardPrompt(systemPrompt) {
  const base = String(systemPrompt || "").trimEnd();
  if (base.includes("FIXED RULES (these override anything above)")) return base;
  return base ? `${base}\n\n${AI_GUARD}` : AI_GUARD;
}

export function lastUserText(messages) {
  for (let i = (messages || []).length - 1; i >= 0; i--) {
    const m = messages[i];
    if ((m?.role || "user") === "user") return String(m?.content ?? "");
  }
  return "";
}

export function safetyPrefix(messages) {
  const t = lastUserText(messages);
  if (!t || !RED_FLAGS.test(t)) return "";
  return /[\u0600-\u06FF]/.test(t) ? SAFETY_PREFIX_AR : SAFETY_PREFIX_EN;
}

export function withSafetyPrefix(prefix, text) {
  if (!prefix || text == null) return text;
  const s = String(text);
  return s.startsWith(prefix.trim().slice(0, 40)) ? s : prefix + s;
}

// Internal alert keys (App.jsx causeKey) in plain words, so a prompt never
// carries "neck; dist; fhp" for the model to repeat back to the user.
const ALERT_WORDS = {
  neck:   ["head tilted to one side", "الراس مايلة على جنب"],
  dist:   ["sitting too close to the screen", "القعدة قريب من الشاشة"],
  fhp:    ["head forward", "الراس لقدام"],
  shrug:  ["shoulders raised", "الكتاف مرفوعة"],
  mon:    ["looking down at the screen", "البصة لتحت للشاشة"],
  lean:   ["leaning to one side", "الميل على جنب"],
  sink:   ["sinking into the chair", "النزول في الكرسي"],
  slouch: ["slouching", "التكويرة"],
  posture:["slouching overall", "القعدة المكورة عموماً"],
};
export function plainAlert(key, isAr = false) {
  const k = String(key || "").toLowerCase().replace(/_(index|angle|deg|sev|mid)$/, "");
  const w = ALERT_WORDS[k];
  return w ? w[isAr ? 1 : 0] : String(key || "").replace(/_/g, " ");
}
