/**
 * POST /api/habits/whatsapp-cron
 * Called by Vercel Cron every hour — sends WhatsApp reminders to users
 * whose reminder_time matches the current hour (Cairo local time; Egypt is
 * UTC+2 in winter and UTC+3 in summer, see api/_lib/cairoClock.js).
 *
 * Add to vercel.json:
 * "crons": [{ "path": "/api/habits/whatsapp-cron", "schedule": "0 * * * *" }]
 */
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { cairoClock } from "../../_lib/cairoClock.js";

function getAdmin() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId:   process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey:  (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
      }),
    });
  }
  return getFirestore();
}

export default async function handler(req, res) {
  // Was completely unauthenticated, and required POST — but Vercel Cron
  // always calls its target via GET (see api/_handlers/misc/symptom-alerts.js's
  // header comment for the same point), so even if this HAD been added to
  // vercel.json's crons array, the real cron hit would have 405'd every
  // time. Meanwhile the missing auth meant anyone who found this URL could
  // POST to it directly and trigger real, Twilio-billed WhatsApp sends to
  // every matching user on demand. Gated the same way
  // symptom-alerts.js is, and no longer POST-only.
  const vercelCronHeader = req.headers["x-vercel-cron"];
  if (!vercelCronHeader && process.env.NODE_ENV === "production") {
    return res.status(401).json({ error: "Not a Vercel Cron request" });
  }

  const TWILIO_SID   = process.env.TWILIO_ACCOUNT_SID;
  const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
  const WA_FROM      = process.env.TWILIO_WHATSAPP_FROM || "whatsapp:+14155238886";

  if (!TWILIO_SID || !TWILIO_TOKEN) return res.status(503).json({ error: "Twilio not configured" });

  const db = getAdmin();

  // Current hour/weekday in Cairo. Was a fixed UTC+3, which sent every
  // reminder an hour late during Egypt's winter time (UTC+2).
  const now = cairoClock();
  const cairoHour = now.hhmm;          // "09:00"
  const cairoHourNum = now.hour;
  const cairoWeekday = now.weekday;    // 0=Sun..6=Sat, matches computeWeeklyForecast in PredictiveAI.jsx

  const results = [];

  async function sendWhatsApp(to, body) {
    const dest = to.startsWith("whatsapp:") ? to : `whatsapp:${to}`;
    const r = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Authorization": "Basic " + Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString("base64"),
        },
        body: new URLSearchParams({ To: dest, From: WA_FROM, Body: body }).toString(),
      }
    );
    return r.ok;
  }

  // ── Daily session reminder ────────────────────────────────────
  const snap = await db.collection("users")
    .where("whatsapp_reminder_enabled", "==", true)
    .where("reminder_time", "==", cairoHour)
    .limit(100)
    .get();

  for (const doc of snap.docs) {
    const u = doc.data();
    if (!u.whatsapp_phone) continue;
    const lang = u.lang || "en";
    const name = u.name || "User";
    const body = lang === "ar"
      ? `صباح الخير ${name}!\n\nوقت جلسة الوضعية اليومية بتاعتك مع Posmoz 💪\n\nافتح التطبيق وابدأ جلستك دلوقتي.`
      : `Good morning ${name}!\n\nTime for your daily posture session with Posmoz 💪\n\nOpen the app and start your session now.`;
    try {
      results.push({ uid: doc.id, type: "daily", ok: await sendWhatsApp(u.whatsapp_phone, body) });
    } catch (e) {
      results.push({ uid: doc.id, type: "daily", ok: false, error: e.message });
    }
  }

  // ── Predictive AI weekly stretch reminder (Elite) ──────────────
  // Set by the Weekly Plan tab in PredictiveAI.jsx (frontend/src/
  // PredictiveAI.jsx computeWeeklyForecast + saveStretchReminder) — fires
  // once, the day before the predicted risk window, at a fixed 2pm slot.
  const wfSnap = await db.collection("users")
    .where("predictive_stretch_reminder.enabled", "==", true)
    .limit(200)
    .get();

  for (const doc of wfSnap.docs) {
    const u = doc.data();
    const pr = u.predictive_stretch_reminder;
    if (!pr || !u.whatsapp_phone) continue;
    if (pr.weekday !== cairoWeekday || pr.hour !== cairoHourNum) continue;

    const lang = u.lang || "en";
    const name = u.name || "User";
    const region = lang === "ar" ? (pr.region_ar || "وضعيتك") : (pr.region_en || "your posture");
    const body = lang === "ar"
      ? `تذكير وقائي من Posmoz\n\nنمطك الأخير بيوضح إجهاد في الوضعية حوالين ${region}. خد كام دقيقة تتحرك وتعدّل قعدتك.\n\nافتح التطبيق لتمارين مقترحة.`
      : `Preventive reminder from Posmoz\n\nYour recent pattern shows posture strain around the ${region}. Take a few minutes to move and reset your posture.\n\nOpen the app for suggested stretches.`;
    try {
      results.push({ uid: doc.id, type: "predictive", ok: await sendWhatsApp(u.whatsapp_phone, body) });
    } catch (e) {
      results.push({ uid: doc.id, type: "predictive", ok: false, error: e.message });
    }
  }

  return res.status(200).json({ sent: results.length, results });
}
