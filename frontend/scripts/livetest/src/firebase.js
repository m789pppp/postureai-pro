/**
 * scripts/livetest/src/firebase.js — stands in for src/firebase.js in the live-session smoke test
 * (scripts/livetest). It signs in a fixed fake user and returns empty data, so the real
 * App.jsx session loop can run in a browser with no account and no network.
 * Never part of a production build: only vite.config.livetest.js aliases it in.
 * GENERATED stubs below cover every export of src/firebase.js; the test fails at build
 * time if firebase.js gains an export this file lacks.
 */
import { initializeApp } from "firebase/app";
// Some feature modules call getFirestore() / getAuth() directly when they load. They need a
// default app to exist; this one points at nothing and is never used for a request here.
initializeApp({ apiKey: "livetest", projectId: "livetest", appId: "1:0:web:livetest" });

const USER = { uid: "livetest-user", email: "livetest@example.invalid", displayName: "Live Test", emailVerified: true,
  providerData: [{ providerId: "password" }], metadata: {}, getIdToken: async () => "livetest-token", reload: async () => {} };
const PROFILE = { uid: USER.uid, email: USER.email, name: "Live Test", company: "", setup_complete: true, tier: "elite",
  is_trial: false, onboarding_complete: true, onboarding_done: ["individual"], lang: "en", role: "user", approved: true, created_at: Date.now() };

export const SUPPORT_EMAIL = "support@example.invalid", ADMIN_PHONE = "", AUTO_APPROVE_DOMAIN = "", KASHIER_MERCHANT_ID = "";
export const auth = { currentUser: USER };
export const db = {};
export const serverTimestamp = () => new Date();
export const SESSION_FETCH_CAP = 2000;
export const onAuthStateChanged = cb => { const t = setTimeout(() => cb(USER), 0); return () => clearTimeout(t); };
export const getUserProfile = async () => ({ ...PROFILE });
export const COMPANY_DOMAINS = [];
export const isCompanyDomain = () => false, isHREmail = () => false, isAutoApproveEmail = () => false;
export const getAuthToken = async () => "livetest-token";
export const onUserProfile = (_uid, cb) => { setTimeout(() => cb?.({ ...PROFILE }), 0); return () => {}; };
// History for the dashboard plan only (drive.mjs --sessions N sets __lt_sessions): N generated
// sessions over the last ~90 days, newest first, shaped like Firestore's (Timestamp-like dates,
// a few under a minute and a few with no score). Other plans keep an empty history.
const _histN = (() => { try { return Number(localStorage.getItem("__lt_sessions")) || 0; } catch { return 0; } })();
const _ts = ms => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0, toDate: () => new Date(ms), toMillis: () => ms });
const _mm = (v, sc, reliable = true) => ({ value: v, score: sc, reliable });
const HISTORY = Array.from({ length: _histN }, (_, i) => {
  const at = Date.now() - i * 0.55 * 864e5 - (i * 3700e3) % 864e5 / 4;
  const short = i % 9 === 4, empty = i % 23 === 7;
  const avg = empty ? 0 : 45 + (i * 13) % 50;
  const hist = Array.from({ length: 60 }, (_, k) => Math.max(20, Math.min(100, avg - 10 + ((i * 7 + k * 3) % 21))));
  return {
    id: `lt${i}`, session_id: `lt${i}`, user_id: USER.uid, uid: USER.uid,
    created_at: _ts(at), started_at: _ts(at - 600e3),
    duration_s: short ? 35 : 300 + (i * 97) % 2400, duration_sec: short ? 35 : 300 + (i * 97) % 2400,
    avg_score: avg, good_pct: empty ? 0 : 30 + (i * 11) % 65, alerts_count: (i * 5) % 30,
    setup_type: ["laptop_desk", "external_monitor", null][i % 3], camera_view: "front", mode: "individual",
    score_history: hist, score_curve: hist.slice(0, 30), score_curve_span_s: 900,
    alert_causes: Array.from({ length: 6 }, (_, k) => ({ cause: ["neck_lean", "shoulder_level", "head_tilt"][k % 3], hour: String((9 + k) % 24), severity: k % 4 ? "mild" : "moderate" })),
    metrics: {
      neck_lean: _mm(10 + i % 15, 60 + i % 30), head_tilt: _mm(2 + i % 6, 70 + i % 20), head_yaw: _mm(4 + i % 5, 75), shoulder_level: _mm(1 + i % 5, 72),
      shoulder_elevation: _mm(2 + i % 4, 70), monitor_height: _mm(5 + i % 9, 66), spine_lean: _mm(0, 0, false), screen_distance: _mm(50 + i % 20, 70),
    },
  };
});
export const onUserSessions = (_uid, cb) => { setTimeout(() => cb?.(HISTORY.slice()), 0); return () => {}; };
export const listenToPayment = () => () => {};
export const getUserSessions = async () => HISTORY.slice();
export const getCalibration = async () => null;
export const checkAndDowngradeTrial = async () => null;
export const getGoogleRedirectResult = async () => null;

// firestore re-exports: inert
const noop = () => ({});
export const doc = noop, collection = noop, query = noop, where = noop, orderBy = noop, limit = noop, increment = noop;
export const getDoc = async () => ({ exists: () => false, data: () => null });
export const getDocs = async () => ({ docs: [], empty: true, forEach() {} });
export const setDoc = async () => {}, updateDoc = async () => {}, deleteDoc = async () => {}, addDoc = async () => ({ id: "livetest" });
export const onSnapshot = () => () => {};
export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: async () => {} });

// ── generated: every other export resolves to null ──
export const signInGoogle = async () => null;
export const signInMicrosoft = async () => null;
export const signInEmail = async () => null;
export const signUpEmail = async () => null;
export const deleteAuthUser = async () => null;
export const logOut = async () => null;
export const resetPassword = async () => null;
export const sendVerificationEmail = async () => null;
export const verifyResetCode = async () => null;
export const confirmReset = async () => null;
export const applyAction = async () => null;
export const changePassword = async () => null;
export const getReauthMethod = async () => null;
export const reauthenticate = async () => null;
export const setRememberMe = async () => null;
export const createUserProfile = async () => null;
export const trackReferral = async () => null;
export const getReferralStats = async () => null;
export const checkAndSendNurtureEmails = async () => null;
export const saveCalibration = async () => null;
export const updateUserProfile = async () => null;
export const completeOnboardingStep = async () => null;
export const updateUserTier = async () => null;
export const saveSession = async () => null;
export const deleteSession = async () => null;
export const getDepartments = async () => null;
export const createDepartment = async () => null;
export const deleteDepartment = async () => null;
export const getDepartmentEmployees = async () => null;
export const recordPayment = async () => null;
export const confirmPayment = async () => null;
export const rejectPayment = async () => null;
export const getAllPayments = async () => null;
export const getPaymentHistory = async () => null;
export const getAllUsers = async () => null;
export const createCompany = async () => null;
export const getCompany = async () => null;
export const updateCompany = async () => null;
export const bulkInviteEmployees = async () => null;
export const notifyPaymentPending = async () => null;
export const notifyPaymentConfirmed = async () => null;
export const sendWeeklyProgressEmails = async () => null;
export const seedDemoUser = async () => null;
export const createShareableReport = async () => null;
export const getSharedReport = async () => null;
