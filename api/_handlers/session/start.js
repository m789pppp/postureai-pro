/**
 * POST /api/session/start
 * Replaces Railway /session/start — creates session record in Firestore
 * Body: { mode, uid? }
 * Auth: Firebase ID token in Authorization header
 */
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { randomBytes } from "crypto";

/**
 * Elite whitelist — MUST stay in sync with _ELITE_DOMAINS / _ELITE_EMAILS in
 * frontend/src/firebase.js and backend/auth/middleware.py.
 *
 * BUG: the client elevates whitelisted accounts to Elite in
 * _applyEliteElevation(), but that is presentation only — firestore.rules
 * deliberately forbids the client from writing `tier`, so the STORED tier
 * stays "standard" forever. This handler read the stored tier, so every
 * whitelisted university account was shown as Elite while being metered as
 * free: locked out after 3 sessions on day one and 5 in the month, with an
 * upgrade prompt that cannot work. Mirroring the list here is what makes the
 * server agree with the interface.
 */
const ELITE_EMAILS = [
  "m789pppp@gmail.com",
];
const ELITE_DOMAINS = [
  "coventry.ac.uk", "coventry-university.ac.uk",
  "city.ac.uk", "tkh.edu.eg",
];
function shouldElevateToElite(email) {
  if (!email) return false;
  const em = String(email).trim().toLowerCase();
  if (ELITE_EMAILS.includes(em)) return true;
  const domain = em.includes("@") ? em.split("@").pop() : "";
  return ELITE_DOMAINS.some(d => domain === d || domain.endsWith("." + d));
}

function getAdmin() {
  if (!getApps().length) {
    initializeApp({ credential: cert({
      projectId:   process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey:  (process.env.FIREBASE_PRIVATE_KEY||"").replace(/\\n/g,"\n"),
    })});
  }
  return { db: getFirestore(), auth: getAuth() };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin","*");
  res.setHeader("Access-Control-Allow-Methods","POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Content-Type,Authorization");
  if (req.method==="OPTIONS") return res.status(200).end();
  if (req.method!=="POST") return res.status(405).json({error:"POST only"});

  const token = (req.headers.authorization||"").replace("Bearer ","");

  // Return local session immediately if Firebase not configured
  if (!process.env.FIREBASE_PROJECT_ID || !process.env.FIREBASE_PRIVATE_KEY) {
    return res.status(200).json({ session_id: "local_" + randomBytes(4).toString("hex"), tier: "standard", source: "local" });
  }

  let db, auth;
  try { ({ db, auth } = getAdmin()); } catch(e) {
    return res.status(200).json({ session_id: "local_" + randomBytes(4).toString("hex"), tier: "standard", source: "local_firebase_error" });
  }
  let uid = req.body?.uid;
  let tier = "standard";
  let db_available = false;

  // Try to get UID from token
  if (token) {
    try {
      const { db: _db, auth: _auth } = getAdmin();
      const decoded = await _auth.verifyIdToken(token);
      uid = decoded.uid;
      // Get user tier from Firestore
      const userSnap = await _db.collection("users").doc(uid).get();
      const userData = userSnap.data() || {};
      tier = userData.tier || "standard";

      // Whitelisted accounts (university pilots, founder) are Elite
      // regardless of what is stored — see the note on ELITE_DOMAINS above.
      // Only a verified address counts. decoded.email is signed by Firebase,
      // but an email/password sign-up is unverified until the link is
      // clicked, so anyone could claim name@coventry.ac.uk. userData.email is
      // written by the client and was never safe to trust here.
      const claimedEmail = decoded.email_verified ? (decoded.email || "") : "";
      if (shouldElevateToElite(claimedEmail)) tier = "elite";

      // An active trial grants the trial tier. Previously neither is_trial
      // nor trial_tier was consulted here, so a user inside their 7-day
      // trial was still metered as free.
      // Accounts made from 21 Dec 2026 have no trial_expires_at: their trial is
      // FREE_SESSIONS (5) saved sessions (frontend/src/lib/plans.js).
      else if (userData.is_trial && userData.trial_tier
        && (userData.trial_expires_at || (Number(userData.sessions_count) || 0) < 5)) tier = userData.trial_tier;

      db_available = true;
    } catch(e) {
      // Firebase unavailable (missing env vars) — continue with local session
      console.warn("[session/start] Firebase unavailable:", e.message?.slice(0,80));
    }
  }

  if (!uid || !db_available) {
    // Anonymous/demo/firebase-down — just return a local ID immediately
    return res.status(200).json({ session_id: "local_" + randomBytes(4).toString("hex"), tier });
  }

  // Everything above this point falls back to a local session on any
  // Firebase/Firestore failure (init, token verify, profile read) — this
  // block didn't: an unhandled rejection from the limit-check queries or
  // the session-doc write (Firestore quota, a transient outage) crashed
  // the function instead of degrading the same way, inconsistent with
  // every other failure path in this handler and surfacing to the
  // frontend as a bare 500 instead of a usable session.
  try {
    // Check session limits for free tier — skip if Firebase unavailable
    if (["free","standard"].includes(tier)) {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const dayStart   = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

      const [monthSnap, daySnap] = await Promise.all([
        db.collection("users").doc(uid).collection("sessions")
          .where("created_at",">=",monthStart).count().get(),
        db.collection("users").doc(uid).collection("sessions")
          .where("created_at",">=",dayStart).count().get(),
      ]);

      const monthCount = monthSnap.data().count;
      const dayCount   = daySnap.data().count;

      if (monthCount >= 5) {
        return res.status(403).json({
          error:"session_limit_reached",
          upgrade: true,
          used_monthly: monthCount, limit_monthly: 5,
          used_daily: dayCount, limit_daily: 3,
          message:"Free plan: 5 sessions/month. Upgrade to continue.",
        });
      }
      if (dayCount >= 3) {
        return res.status(403).json({
          error:"session_limit_reached",
          upgrade: true,
          used_monthly: monthCount, limit_monthly: 5,
          used_daily: dayCount, limit_daily: 3,
          message:"Free plan: 3 sessions/day. Try again tomorrow.",
        });
      }
    }

    const session_id = "sess_" + randomBytes(6).toString("hex");
    const mode = req.body?.mode || "laptop";

    // Create session doc
    await db.collection("users").doc(uid).collection("sessions").doc(session_id).set({
      session_id, uid, mode, tier, status:"active",
      created_at: new Date().toISOString(),
      server_ts: FieldValue.serverTimestamp(),
    });

    return res.status(200).json({ session_id, tier, mode });
  } catch (e) {
    console.warn("[session/start] limit check / session doc failed, falling back to local:", e.message?.slice(0,120));
    return res.status(200).json({ session_id: "local_" + randomBytes(4).toString("hex"), tier, mode: req.body?.mode || "laptop", source: "local_fallback" });
  }
}
