"""Rules every Posmoz AI reply follows, applied on the server.

The prompts are written in several places on the client (AICoach.jsx,
AIInsights.jsx, AIReports.jsx, PredictiveAI.jsx, aiPreloader.js, localAI.js)
and in this backend. They drifted: some cast the model as a clinician talking
about a "PATIENT", quoted a cervical load in kilograms as "MEASURED" from the
front camera, asked for exercise prescriptions with sets and reps, and let a
question in Arabic come back in English. A user who wrote that their left arm
was numb with chest symptoms got posture advice.

So the server adds the same block to every system prompt it forwards
(`guard_system_prompt`), and checks the user's last message for symptoms that
need a doctor before anything else (`red_flag_reply_prefix`). The prefix is
added to the reply by the server, so it does not depend on the model obeying.
"""
import re

GUARD = """
FIXED RULES (these override anything above):
1. You are Posmoz Coach, an AI posture coach for PREVENTION. You are not a doctor or physiotherapist. Say "you", never "patient". Do not diagnose, do not name a disease or a spinal level, and do not write a treatment plan.
2. The front camera gives ESTIMATES, not measurements. Never present a front-camera number as measured. Never quote cervical load in kilograms, Hansraj, degrees of neck flexion, or "ISO strain" for the user. Accurate neck measurement is the Side check (a side photo).
3. Use plain words for posture items: head forward, shoulders raised, leaning, sitting too close, slumping. Never print internal keys such as neck, dist, fhp, shrug, mon, fhp_index or screen_distance.
4. Reply in the language of the user's last message. If they wrote Arabic, answer in Arabic.
5. Exercises: at most three simple, general movements (for example chin tucks, shoulder rolls, standing up to walk). No prescriptions with sets, reps or weeks.
6. If the user mentions numbness or tingling in an arm or hand, chest pain or pressure, weakness, a severe or sudden headache, dizziness or fainting, loss of bladder or bowel control, or pain after a fall or accident: tell them first to get medical care now (in Egypt call 123), and do not give posture advice for that symptom.
7. Keep it short: what to do now, in a few lines.
""".strip()


def guard_system_prompt(system_prompt):
    base = (system_prompt or "").rstrip()
    if "FIXED RULES (these override anything above)" in base:
        return base
    return f"{base}\n\n{GUARD}" if base else GUARD


# Symptoms that need a doctor, in English and Arabic (Egyptian and MSA forms).
# r"numb" alone also matched "number(s)"/"numbered" in generated analysis prompts.
_RED_FLAGS = [
    r"\bnumb(?:ness|ed|ing|s)?\b", r"tingl", r"pins and needles", r"chest (pain|pressure|tight)", r"heart attack",
    r"weakness in (my )?(arm|hand|leg)", r"can'?t (feel|move) my", r"faint", r"passed out",
    r"worst headache", r"sudden (severe )?headache", r"bladder", r"bowel", r"after (a |the )?(fall|accident|crash)",
    r"تنميل", r"تنمل", r"خدر", r"منمل", r"ألم في (ال)?صدر", r"الم في (ال)?صدر", r"وجع في (ال)?صدر", r"ضيق في (ال)?صدر",
    r"صدري", r"ضعف في (ايدي|إيدي|دراعي|ذراعي|رجلي)", r"مش حاسس ب", r"اغمى", r"أغمى", r"دوخة شديدة", r"صداع (شديد|مفاجئ)",
    r"التحكم في (البول|المثانة)", r"بعد (وقعة|حادثة)",
]
_RED_RE = re.compile("|".join(_RED_FLAGS), re.IGNORECASE)

_AR_RE = re.compile(r"[؀-ۿ]")

PREFIX_AR = "مهم قبل أي حاجة: التنميل في الدراع أو الإيد، أو ألم أو ضغط في الصدر، أو ضعف مفاجئ، محتاجين دكتور دلوقتي. لو الأعراض شديدة أو جديدة اتصل بالإسعاف 123 أو روح أقرب طوارئ. Posmoz للوقاية من مشاكل القعدة ومينفعش يقيّم الأعراض دي.\n\n"
PREFIX_EN = "Before anything else: numbness in an arm or hand, chest pain or pressure, or sudden weakness need a doctor now. If it is severe or new, call emergency services (123 in Egypt) or go to the nearest emergency department. Posmoz is for preventing posture problems and cannot assess these symptoms.\n\n"


def last_user_text(messages):
    for m in reversed(messages or []):
        if (m.get("role") or "user") == "user":
            return str(m.get("content", ""))
    return ""


def red_flag_reply_prefix(messages):
    """Fixed safety line to put before the reply, or "" when none applies."""
    text = last_user_text(messages)
    if not text or not _RED_RE.search(text):
        return ""
    return PREFIX_AR if _AR_RE.search(text) else PREFIX_EN
