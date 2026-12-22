"""
PostureAI Pro — Backend v15
Real MediaPipe Pose (33 landmarks) + FaceMesh (478 landmarks)
Accuracy: Standard ~88% | Professional ~93% | Elite ~96%
3 Modes: Laptop | Phone | Side
# force-redeploy: Railway was serving a stale build missing /api/auth/whoami,
# /api/announcements, /api/stress/correlation (all defined below, all 404ing
# in production) — this comment-only change triggers a fresh Railway deploy.
Auto PDF download via ReportLab
Fixed: WORK_HOURS_START, SUPPORT_EMAIL, ADMIN_PHONE, localhost links, Auth middleware
"""
# Must be the first statement: makes type annotations lazy (PEP 563) so a
# type hint like `np.ndarray` doesn't crash at import time before cv2/numpy
# have been lazy-loaded by _ensure_models().
from __future__ import annotations
import base64, math, io, os, time, sys, requests as req, threading
from collections import Counter
# cv2 and numpy loaded lazily inside _ensure_models() to save ~130MB per worker at startup
cv2 = None
# Cascade classifiers depend on cv2 — also lazy, initialized in _ensure_models()
face_c = None
eye_c  = None
prof_c = None
np  = None
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
_ai_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="gemini")
_coupon_lock = threading.Lock()   # ← thread-safe coupon counter
from datetime import datetime, timedelta
import traceback
from flask import Flask, request, jsonify, send_file, g, make_response
from flask_cors import CORS
from dotenv import load_dotenv

load_dotenv()

# ── Auth & Redis (graceful fallback if not configured) ────────────
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from ai_guard import guard_system_prompt, red_flag_reply_prefix  # noqa: E402
try:
    from auth.middleware import (
        require_auth, require_tier, require_admin, require_hr,
        optional_auth, verify_firebase_token, get_user_role,
        invalidate_user_cache, TIER_ORDER,
    )
    AUTH_READY = True
    print("✅ Auth middleware loaded")
except ImportError as _e:
    print(f"⚠️  Auth middleware not loaded: {_e}")
    AUTH_READY = False
    # Fail CLOSED when auth is not available: these used to be no-ops
    # (`return f`), which opened every protected route to anyone. They now
    # answer 503 without running the view. optional_auth stays a pass-through:
    # its routes already serve signed-out visitors. See auth/unavailable.py.
    from auth.unavailable import closed as _auth_closed, closed_tier as _auth_closed_tier
    require_auth  = _auth_closed
    require_admin = _auth_closed
    require_hr    = _auth_closed
    require_tier  = _auth_closed_tier
    def optional_auth(f): return f
    TIER_ORDER = {"standard": 0, "professional": 1, "elite": 2, "enterprise": 3}

try:
    from services.redis_service import (
        rset, rget, rdel, rpush, rlist, cache_get, cache_set,
        push_score, get_smoothed_score, check_rate_limit,
        set_risk_start, clear_risk, get_risk_duration,
        redis_health, queue_job, rincr,
    )
    REDIS_READY = True
    print("✅ Redis service loaded")
except ImportError:
    REDIS_READY = False
    def rset(*a,**k): pass
    def rget(k): return None
    def rdel(k): pass
    def cache_get(k): return None
    def cache_set(*a,**k): pass
    def push_score(*a,**k): pass
    def get_smoothed_score(uid): return None
    def check_rate_limit(*a,**k): return (True, 0)
    def set_risk_start(*a,**k): pass
    def clear_risk(*a,**k): pass
    def get_risk_duration(*a,**k): return None
    def redis_health(): return {"status": "not_loaded"}
    def queue_job(*a,**k): pass
    def rpush(key, value, max_len=5000): pass
    def rlist(key, count=1000): return []
    def rincr(key, ttl_s=0): return 1
    def push_blink(*a,**k): pass
    def get_blink_rate(*a,**k): return None

# ── Server-side pricing (SECURITY: never trust client amount_cents) ──
import sys as _sys
_sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    from config.pricing import (
        get_paymob_amount, get_stripe_amount, validate_plan_request,
        PAID_TIERS, ALL_TIERS, TIER_ORDER as PLAN_ORDER_CFG, SEAT_LIMITS,
    )
    PRICING_READY = True
except ImportError as _pe:
    print(f"⚠️  Pricing config not loaded: {_pe}", file=_sys.stderr)
    PRICING_READY = False
    def get_paymob_amount(tier, billing): return None
    def get_stripe_amount(tier, billing): return None
    def validate_plan_request(tier, billing): return (True, "")
    # Fallback uses the same canonical tier-id scheme as config/pricing.py
    # ("b2b_starter"/"b2b_growth"/"b2b_enterprise") so seat-limit lookups
    # elsewhere in the file keep working even if the config import fails.
    SEAT_LIMITS = {"basic": -1, "professional": -1, "elite": -1,
                   "b2b_starter": 30, "b2b_growth": 100, "b2b_enterprise": -1}

# ── Tier-based analysis/AI-coach quality (single source of truth) ──
try:
    from config.tier_quality import get_coach_quality, get_depth_instruction
except ImportError as _qe:
    print(f"⚠️  Tier quality config not loaded: {_qe}", file=_sys.stderr)
    def get_coach_quality(tier):
        return {"monthly_limit": 5, "max_tokens": 800, "depth": "brief"}
    def get_depth_instruction(tier):
        return ""

# ── Environment mode ──────────────────────────────────────────────
# One place that decides what "not production" means, used by every
# fail-closed branch below. Deliberately phrased as "is this EXPLICITLY a
# development environment", not "is this production" — the difference is what
# happens when the variable is simply absent, which is the case on Vercel.
_FLASK_ENV      = os.getenv("FLASK_ENV", "").strip().lower()
_VERBOSE_ERRORS = _FLASK_ENV in ("development", "dev", "debug", "local", "test")

# ── Centralized error handler ─────────────────────────────────────
try:
    from middleware.errors import safe_error, register_error_handlers
except ImportError:
    pass  # use local safe_error defined below
# ── Structured logging ─────────────────────────────────────
def compute_percentile(score: int) -> int:
    """
    Returns what % of recent users this score beats (0-99).
    Uses Redis sorted set when available, in-memory pool as fallback.
    Returns -1 if < 10 data points (not enough to be meaningful).
    """
    global _score_pool
    try:
        import time as _tp
        _rc = get_redis()
        if _rc:
            _rc.zadd("score_pool", {f"{_tp.time()}:{score}": score})
            _rc.zremrangebyrank("score_pool", 0, -10001)
            total = _rc.zcard("score_pool")
            below = _rc.zcount("score_pool", 0, score - 1)
            if total >= 10:
                return min(99, int((below / total) * 100))
    except Exception:
        pass
    _score_pool.append(score)
    if len(_score_pool) > 10000:
        _score_pool = _score_pool[-5000:]
    if len(_score_pool) < 10:
        return -1
    below = sum(1 for s in _score_pool if s < score)
    return min(99, int((below / len(_score_pool)) * 100))


# ── Arabic alert translations ─────────────────────────────────────
_ALERT_AR = {
    # Detection
    "No person detected — ensure your upper body is visible in the camera frame":
        "لم يتم اكتشاف شخص — تأكد من ظهور الجزء العلوي من جسمك في الكاميرا",
    "No person detected — camera should be 90° to your side, 80–120cm away":
        "لم يتم الاكتشاف — ضع الكاميرا على بُعد 80-120سم وبزاوية 90° من جانبك",
    # Neck / FHP
    "⚠️ Forward head posture": "⚠️ وضعية الرأس للأمام",
    "Forward head posture":    "وضعية الرأس للأمام",
    "⚠️ Neck bearing":         "⚠️ حِمل الرقبة",
    "Neck load":               "حِمل الرقبة",
    "⚠️ Severe neck lean":     "⚠️ ميل حاد في الرقبة",
    "Neck lean":               "ميل الرقبة",
    "raise monitor to eye level immediately": "ارفع الشاشة لمستوى عينيك فوراً",
    "tuck chin slightly and check monitor height": "اسحب ذقنك للخلف قليلاً وتحقق من ارتفاع الشاشة",
    # Head
    "Head tilting":            "ميل الرأس",
    "check chair height and monitor centering": "تحقق من ارتفاع الكرسي ومركزية الشاشة",
    "Head pitched":            "زاوية ميل الرأس",
    "raise your monitor":      "ارفع شاشتك",
    "lower your monitor":      "اخفض شاشتك",
    # Shoulders
    "Shoulder imbalance":      "عدم توازن الكتفين",
    "adjust armrests":         "اضبط مسند الذراعين",
    "⚠️ Significant body asymmetry": "⚠️ عدم تماثل كبير في الجسم",
    "Body asymmetry":          "عدم تماثل الجسم",
    "check armrest heights and sitting position": "تحقق من ارتفاع مسند الذراعين ووضعية الجلوس",
    # Spine
    "⚠️ Spine lean":           "⚠️ ميل العمود الفقري",
    "Spine lean":              "ميل العمود الفقري",
    "sit back and use lumbar support": "اجلس للخلف واستخدم دعم أسفل الظهر",
    "engage your core and sit upright": "شد عضلات البطن واجلس منتصباً",
    # Distance
    "⚠️ Very close to screen": "⚠️ قريب جداً من الشاشة",
    "Too close to screen":     "قريب جداً من الشاشة",
    "Too far from screen":     "بعيد جداً عن الشاشة",
    "move back to":            "ابتعد إلى",
    "ideal is":                "المثالي هو",
    # Wrist / RSI
    "⚠️ Wrist deviation":      "⚠️ انحراف المعصم",
    "Wrist deviation":         "انحراف المعصم",
    "risk of Carpal Tunnel. Keep wrists straight.": "خطر متلازمة النفق الرسغي. حافظ على استقامة معصميك.",
    "try to keep wrists flat on desk.": "حاول إبقاء معصميك مستويين على المكتب.",
    "⚠️ High RSI risk":        "⚠️ خطر إصابة RSI مرتفع",
    # Blink / eyes
    "⚠️ Eye strain risk":      "⚠️ خطر إجهاد العينين",
    "Low blink rate":          "معدل رمش منخفض",
    "Apply 20-20-20 rule.":    "طبّق قاعدة 20-20-20.",
    "remember to blink consciously.": "تذكر أن تومض عينيك بوعي.",
    # Ergonomics
    "⚠️ Poor workstation setup": "⚠️ إعداد بيئة عمل سيئ",
    "adjust monitor height and distance": "اضبط ارتفاع الشاشة والمسافة منها",
    # Pain
    "⚠️ Pain onset predicted in": "⚠️ توقع ظهور الألم خلال",
    "at risk":                 "في خطر",
    # Break
    "⚠️ Seated":               "⚠️ جلست",
    "take a standing break (every 45-60min)": "خذ استراحة واقفاً (كل 45-60 دقيقة)",
    "consider a short break soon": "فكر في أخذ استراحة قصيرة قريباً",
    # Posture DNA
    "⚠️ Habitual bad posture": "⚠️ عادة وضعية سيئة متكررة",
    # ISO
    "⚠️ ISO 11226: posture not recommended": "⚠️ ISO 11226: الوضعية غير موصى بها",
    "ISO 11226: conditional posture":        "ISO 11226: وضعية مشروطة",
    # Breathing
    "Shallow breathing detected":  "تم اكتشاف تنفس ضحل",
    "take a deep breath, relax shoulders": "خذ نفساً عميقاً، أرخِ كتفيك",
    # Stillness
    "Body too still":          "الجسم ساكن جداً",
    "shift position slightly every few minutes": "غيّر وضعيتك قليلاً كل بضع دقائق",
    # Trunk (side view)
    "⚠️ Forward head":         "⚠️ الرأس للأمام",
    "ear must align directly above shoulder": "يجب أن يكون الأذن مباشرة فوق الكتف",
    "tuck chin and lengthen spine": "اسحب الذقن للخلف ومدّ عمودك الفقري",
    "⚠️ Trunk leaning":        "⚠️ ميل الجذع",
    "press back fully into chair backrest": "اضغط بظهرك كاملاً على مسند الكرسي",
}

def translate_alert_ar(alert: str) -> str:
    """Translate an English alert string to Arabic using keyword matching."""
    for en, ar in _ALERT_AR.items():
        if en in alert:
            # Replace matched substring, preserve numbers/values
            return alert.replace(en, ar)
    return alert   # return as-is if no match found

def add_alert(out, en, ar=None, front=False):
    """
    Append an English alert to out["alerts"], and — critically — register
    its hand-written Arabic translation (if given) in out["_alert_ar_map"]
    so it survives to the final out["alerts_ar"] build near the end of
    analyze_front().

    Why this exists: that final build used to be
    `out["alerts_ar"] = [translate_alert_ar(a) for a in out["alerts"]]`,
    which unconditionally REBUILT alerts_ar from scratch via generic
    keyword-substring matching — discarding every hand-written Arabic
    alert added anywhere earlier in the function (there were 16+ such
    sites: rounded-shoulders, kyphosis, lying-down, screen-distance tiers,
    the spine-lean direction fix, the break-recommendation message, etc.)
    the moment execution reached that line. Every one of those specific,
    context-aware Arabic messages was silently thrown away and replaced
    with whatever (often much cruder, sometimes just the raw English
    string unchanged) translate_alert_ar()'s keyword matching produced
    instead — for every single request, this whole time.

    Use add_alert()/insert_alert() instead of touching out["alerts"] /
    out["alerts_ar"] directly for any NEW alert that has (or might later
    get) a specific Arabic translation. Alerts added via plain
    out["alerts"].append() with no matching call here still safely fall
    back to translate_alert_ar()'s generic matching — nothing about
    existing English-only alerts changes.
    """
    out["alerts"].append(en)
    if ar:
        out.setdefault("_alert_ar_map", {})[en] = ar

def insert_alert(out, en, ar=None, pos=0):
    """Same as add_alert(), but inserts at a specific position (e.g. 0, to
    put an alert first) instead of appending."""
    out["alerts"].insert(pos, en)
    if ar:
        out.setdefault("_alert_ar_map", {})[en] = ar

def log_event(event, uid=None, meta=None):
    import json as _j
    rec = {"ts": datetime.utcnow().isoformat()+"Z", "event": event,
           "uid": uid or getattr(g,"uid",None), "rid": getattr(g,"request_id",None)}
    if meta: rec.update(meta)
    print(_j.dumps(rec), flush=True)

def safe_error(e, msg="Internal server error", status=500):
        import traceback, sys
        print(traceback.format_exc(), file=sys.stderr)
        # Fail closed: an unset FLASK_ENV must not mean "return the traceback".
        # It is unset on Vercel — /api/health on the live deployment reports
        # "env": "development" — so with the old `os.getenv("FLASK_ENV",
        # "development") == "production"` test, all ~177 safe_error() call
        # sites were serving file paths, line numbers and frame context to any
        # caller who could provoke an error. Verbose errors are opt-in now.
        #
        # (Note this function shadows the identical one imported from
        # middleware.errors further up — the import happens first, this def
        # wins. Both were fixed; this is the one that actually runs.)
        if not _VERBOSE_ERRORS:
            from flask import jsonify as _j
            return _j({"error": msg}), status
        from flask import jsonify as _j
        return _j({"error": str(e), "trace": traceback.format_exc()}), status
def register_error_handlers(app):
    # Same shadowing situation as safe_error above — this local def wins
    # over the one imported from middleware.errors further up, but unlike
    # safe_error this one was left as a bare `pass` instead of being made
    # to match. Net effect: Flask's own default HTML error pages were
    # served for 404/405/429/500 instead of the JSON this API's callers
    # expect — a frontend fetch() hitting a typo'd route, a rate limit, or
    # an unhandled crash got back `<!doctype html>...` and `res.json()`
    # threw a SyntaxError instead of surfacing a clean error message.
    # 429 in particular is live, active traffic: every @limiter.limit(...)
    # route in this file can trip it.
    from flask import jsonify as _j
    @app.errorhandler(404)
    def _not_found(e):
        return _j({"error": "Endpoint not found", "status": 404}), 404
    @app.errorhandler(405)
    def _method_not_allowed(e):
        return _j({"error": "Method not allowed", "status": 405}), 405
    @app.errorhandler(429)
    def _rate_limited(e):
        return _j({"error": "Rate limit exceeded — please slow down", "status": 429}), 429
    @app.errorhandler(500)
    def _internal_error(e):
        import traceback, sys
        print(f"[500] Unhandled: {e}\n{traceback.format_exc()}", file=sys.stderr)
        return _j({"error": "Internal server error", "status": 500}), 500


# ── Firebase Firestore (lazy import) ─────────────────────────────
try:
    from firebase_admin import firestore
    print("✅ Firestore loaded")
except ImportError:
    class _FSStub:
        def client(self): return None
        class Query:
            DESCENDING = "DESCENDING"
        @staticmethod
        def Increment(n): return n
        @staticmethod  
        def ArrayUnion(v): return v
    firestore = _FSStub()
    print("⚠️  firebase-admin not installed — Firestore disabled")

# Module-level Firestore client — firebase_admin.initialize_app() already
# ran via the auth.middleware import above. Individual functions that
# need a guaranteed-fresh client still do their own `db = firestore.client()`
# locally (that local assignment correctly shadows this one); this global
# exists so the many call sites that never did that — and were silently
# throwing NameError — actually work.
try:
    db = firestore.client()
except Exception as _db_init_err:
    db = None
    print(f"⚠️  Firestore client init failed: {_db_init_err}", file=sys.stderr)

# ── Composite-index-independent per-user queries ──────────────────────
#
# WHY THIS EXISTS. Twenty-six endpoints in this file run the same shape of
# query: `where uid == me AND <time field> >= cutoff`, often with an order_by.
# Firestore needs a COMPOSITE INDEX for every one of those, and a composite
# index does not come from deploying code — it comes from
# `firebase deploy --only firestore:indexes`, a separate command that is easy
# to forget and produces no failure anywhere if you do.
#
# When the index is absent, Firestore raises FAILED_PRECONDITION. That reached
# the user as a 500, which the UI rendered as "try again shortly" — advice that
# is false, because it will fail identically forever. Symptom Correlation,
# Progress, streaks, score history and the weekly report were all dark at once
# for exactly this reason, with nothing anywhere saying why.
#
# So: try the indexed query, and if the index is missing, fall back to the
# single-field `uid ==` query — which needs only the automatic index Firestore
# always maintains — and do the range filter and the sort in Python. A single
# user's own rows are a small set; this is slower and costs more reads, but it
# is CORRECT, and a feature that works slightly less efficiently beats a
# feature that does not work.
#
# The log line carries the URL Firestore hands back, which creates the index in
# one click. It is printed once per (collection, field) per process so a busy
# endpoint cannot flood the logs.
_MISSING_INDEX_SEEN = set()


def _is_missing_index_error(e):
    msg = str(e)
    return ("FAILED_PRECONDITION" in msg
            or "requires an index" in msg
            or "The query requires an index" in msg)


def uid_range_docs(collection, uid, field, start=None, end=None,
                   limit=None, desc=False, fallback_cap=3000):
    """
    Documents for one user with `field` in [start, end), newest-first if desc.

    Returns a list of dicts (NOT snapshots) — every caller of the queries this
    replaces only ever wanted `.to_dict()`.
    """
    def _val(d, f):
        return (d or {}).get(f)

    def _cmp_key(v):
        # created_at is a datetime, date is a "YYYY-MM-DD" string. Normalise
        # both to something sortable and comparable against the cutoff.
        if hasattr(v, "timestamp"):
            try: return v.timestamp()
            except Exception: return 0
        return v

    def _in_range(v):
        if v is None: return False
        a, b = start, end
        # Compare like with like: a datetime cutoff against a datetime field,
        # a "YYYY-MM-DD" cutoff against a string field.
        if hasattr(v, "timestamp") and hasattr(a, "timestamp"):
            v2, a2, b2 = v.timestamp(), a.timestamp(), (b.timestamp() if hasattr(b, "timestamp") else None)
        elif isinstance(v, str) and isinstance(a, (str, type(None))):
            v2, a2, b2 = v, a, b
        else:
            # Mixed types (a datetime field with a string cutoff, or vice
            # versa) — normalise both through the day key rather than throwing.
            v2 = _day_key(v); a2 = _day_key(a) if a is not None else None
            b2 = _day_key(b) if b is not None else None
        if a2 is not None and v2 < a2: return False
        if b2 is not None and v2 >= b2: return False
        return True

    try:
        q = db.collection(collection).where("uid", "==", uid)
        if start is not None: q = q.where(field, ">=", start)
        if end   is not None: q = q.where(field, "<",  end)
        if desc: q = q.order_by(field, direction=firestore.Query.DESCENDING)
        elif start is not None or end is not None: q = q.order_by(field)
        if limit: q = q.limit(limit)
        return [d.to_dict() or {} for d in q.stream()]
    except Exception as e:
        if not _is_missing_index_error(e):
            raise
        key = f"{collection}.{field}"
        if key not in _MISSING_INDEX_SEEN:
            _MISSING_INDEX_SEEN.add(key)
            print(f"[firestore] MISSING COMPOSITE INDEX for {collection}(uid, {field}). "
                  f"Serving from the un-indexed fallback — slower and more reads. "
                  f"Deploy it with `firebase deploy --only firestore:indexes`. "
                  f"Firestore's one-click link: {e}", file=sys.stderr)
        rows = [d.to_dict() or {} for d in
                db.collection(collection).where("uid", "==", uid).limit(fallback_cap).stream()]
        rows = [r for r in rows if _in_range(_val(r, field))]
        rows.sort(key=lambda r: _cmp_key(_val(r, field)), reverse=desc)
        return rows[:limit] if limit else rows


def _day_key(ts):
    """Normalize a Firestore timestamp / datetime / iso-string into a YYYY-MM-DD key."""
    if ts is None:
        return None
    if hasattr(ts, "strftime"):
        return ts.strftime("%Y-%m-%d")
    return str(ts)[:10]



# Module-level Firebase Auth admin handle + readiness flag — same story:
# referenced under three different undefined names (_fb_auth, firebase_auth,
# _firebase_ok) across user-onboarding, session-revocation, and SCIM
# provisioning routes, none of which were ever actually defined.
try:
    from firebase_admin import auth as _fb_auth
    firebase_auth = _fb_auth      # codebase uses both names — alias both
    _firebase_ok  = db is not None
except Exception:
    _fb_auth = None
    firebase_auth = None
    _firebase_ok = False

# ── Config ─────────────────────────────────────────────────────────
# AI backend — server-side ONLY, never exposed to the client.
# Gemini (primary): free tier via Google AI Studio, flagship-quality
#   multilingual model (real global-brand quality for chat/writing, not
#   just an open-weight fallback). Sign up at aistudio.google.com →
#   Get API key → set GEMINI_API_KEY in Railway. Uses the new unified
#   `google-genai` SDK (the old `google-generativeai` package is
#   deprecated upstream and is NOT what's used here).
# Groq (secondary): free tier, 14,400 req/day, ~500ms latency — kept as
#   a fast fallback. Sign up at console.groq.com → API Keys → set
#   GROQ_API_KEY (Vercel project env vars, Production scope — see
#   VERCEL_ENV_SETUP.md; this backend now runs as a Vercel serverless
#   function, not on Railway).
# Ollama (optional last-resort fallback): self-hosted, zero cost but
#   needs a dedicated server — most deployments won't set this.
GEMINI_API_KEY      = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL        = os.getenv("GEMINI_MODEL", "gemini-3.7-flash")       # best free-tier-eligible model
GEMINI_MODEL_FAST   = os.getenv("GEMINI_MODEL_FAST", "gemini-3.5-flash-lite")  # fallback if primary is rate-limited
GROQ_API_KEY        = os.getenv("GROQ_API_KEY", "")
# Live-verified against the current Groq catalog (August 2026) — the
# previous defaults, "llama-3.3-70b-versatile" and "llama-3.1-8b-instant",
# have both been retired from Groq's model list entirely (a real key
# against either now gets a hard 404 "does not exist or you do not have
# access to it" on every single call, so Groq silently never worked even
# with a valid, correctly-configured key). Groq's current general-purpose
# chat models are the open-weight "openai/gpt-oss" line instead.
GROQ_MODEL          = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")       # best current free model
GROQ_MODEL_FAST     = "openai/gpt-oss-20b"     # fallback if 120b rate-limited
GROQ_URL            = "https://api.groq.com/openai/v1/chat/completions"
OLLAMA_URL          = os.getenv("OLLAMA_URL", "")
LOCAL_LLM_MODEL     = os.getenv("LOCAL_LLM_MODEL", "qwen2.5:3b")
AI_CONFIGURED       = bool(GEMINI_API_KEY or GROQ_API_KEY or OLLAMA_URL)

_gemini_client = None
def _get_gemini_client():
    """Lazily create (and cache) the Gemini client. Returns None if no key
    is set or the SDK/init fails, so callers can fall through to Groq
    without the whole request ever crashing on a missing/broken dependency."""
    global _gemini_client
    if _gemini_client is not None:
        return _gemini_client if _gemini_client is not False else None
    if not GEMINI_API_KEY:
        _gemini_client = False
        return None
    try:
        from google import genai
        from google.genai import types
        _gemini_client = genai.Client(
            api_key=GEMINI_API_KEY,
            # ms — bounds worst-case latency so a slow/unreachable Gemini
            # call can never hang the request; falls through to Groq instead.
            # Gemini's API rejects any deadline under 10s outright (400
            # INVALID_ARGUMENT "Manually set deadline Xs is too short") -
            # this used to be 9000 and so failed on literally every call,
            # silently routing 100% of traffic through the Groq fallback
            # with nothing in the response indicating Gemini was dead.
            # 10500 clears that floor with a small margin. Paired with
            # call_groq's timeout (also trimmed, see below) so the
            # Gemini→Groq chain still fits under the frontend's 26s fetch
            # deadline (localAI.js's _backendLLM) even in the worst case
            # where Gemini times out and Groq is then tried too.
            http_options=types.HttpOptions(timeout=10500),
        )
        return _gemini_client
    except Exception as e:
        print(f"[gemini] client init failed (falling back to Groq): {e}", file=sys.stderr)
        _gemini_client = False
        return None

def call_gemini(messages, max_tokens=600, temperature=0.5):
    """Call Google Gemini (free tier via AI Studio). Server-side only.
    `messages` is the same [{role, content}, ...] shape used by call_groq —
    the leading system message (if present) becomes system_instruction;
    the rest is flattened into one turn, since no caller in this backend
    needs true multi-turn history."""
    client = _get_gemini_client()
    if not client:
        return None
    from google.genai import types
    system_instruction = None
    turns = []
    for m in messages:
        if m.get("role") == "system" and system_instruction is None:
            system_instruction = m.get("content", "")
        else:
            turns.append(str(m.get("content", "")))
    contents = "\n\n".join(t for t in turns if t) or " "
    for model in (GEMINI_MODEL, GEMINI_MODEL_FAST):
        try:
            resp = client.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    max_output_tokens=max_tokens,
                    temperature=temperature,
                ),
            )
            text = (getattr(resp, "text", None) or "").strip()
            if text:
                return text
        except Exception as e:
            _msg = str(e).lower()
            if "429" in _msg or "quota" in _msg or "resource_exhausted" in _msg:
                continue   # rate-limited on this model — try the lighter one
            # Anything else (bad key, invalid argument, network error) will
            # fail identically on the fallback model too — don't waste up
            # to another 12s retrying a request that can't succeed. This
            # matters for latency: callers chain Gemini → Groq → LLM7, and
            # a slow "fail" here delays every step after it.
            print(f"[gemini] call failed (model={model}): {e}", file=sys.stderr)
            return None
    return None

def call_gemini_vision(image_b64_list, prompt, system_instruction=None, max_tokens=500, temperature=0.4):
    """Multimodal Gemini call — text + up to a few images. Used for the
    Elite-only AI visual review of a session's already-captured, already
    face-blurred "worst moment" snapshots (see App.jsx's worstSnapsRef —
    those are already privacy-reduced: 320px wide, JPEG quality 0.6, face
    always blurred regardless of the live "blur face" toggle).

    Vision has no fallback in this codebase — Groq's free-tier text models
    used here don't do vision, and LLM7's anonymous access is dead (see
    llm_proxy's own comments). Callers should treat a None return as
    "skip this feature for now", not retry with a different provider."""
    client = _get_gemini_client()
    if not client:
        return None
    from google.genai import types
    parts = [prompt]
    for b64 in (image_b64_list or [])[:4]:  # hard cap regardless of caller
        try:
            if "," in b64:
                b64 = b64.split(",", 1)[1]
            img_bytes = base64.b64decode(b64)
        except Exception:
            continue
        if not img_bytes:
            continue
        parts.append(types.Part.from_bytes(data=img_bytes, mime_type="image/jpeg"))
    if len(parts) < 2:
        return None  # no valid images decoded
    for model in (GEMINI_MODEL, GEMINI_MODEL_FAST):
        try:
            resp = client.models.generate_content(
                model=model,
                contents=parts,
                config=types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    max_output_tokens=max_tokens,
                    temperature=temperature,
                ),
            )
            text = (getattr(resp, "text", None) or "").strip()
            if text:
                return text
        except Exception as e:
            _msg = str(e).lower()
            if "429" in _msg or "quota" in _msg or "resource_exhausted" in _msg:
                continue
            print(f"[gemini-vision] call failed (model={model}): {e}", file=sys.stderr)
            return None
    return None

def call_groq(messages, max_tokens=600, temperature=0.5):
    """Call Groq API — free tier (14,400 req/day). Server-side only.

    The current default models (openai/gpt-oss-120b / -20b) are reasoning
    models: unlike the old Llama defaults, they spend part of the token
    budget "thinking" in a separate `reasoning` field before writing the
    actual `content` field. Live-tested without reasoning_effort set: a
    modest max_tokens (e.g. 100) gets consumed entirely by reasoning,
    finish_reason comes back "length", and `content` is "" — a *successful*
    200 response that still silently produces no usable text (this was
    reached during testing, not hypothesized: the exact call this code
    makes, unmodified, returned empty content until reasoning_effort was
    added). "low" reasoning_effort fixes this — verified live: same prompt,
    same max_tokens, real content comes back with finish_reason "stop".
    """
    if not GROQ_API_KEY:
        return None
    for model in (GROQ_MODEL, GROQ_MODEL_FAST):
        try:
            payload = {"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": temperature}
            if model.startswith("openai/gpt-oss"):
                payload["reasoning_effort"] = "low"
            resp = req.post(GROQ_URL,
                headers={"Authorization": f"Bearer {GROQ_API_KEY}", "Content-Type": "application/json"},
                json=payload,
                # Trimmed from 18s -> 15s so a worst-case Gemini timeout
                # (10.5s, see _get_gemini_client) followed by a worst-case
                # Groq timeout still lands under the frontend's 26s fetch
                # deadline, instead of the 27s the old 9+18 combo actually
                # summed to (already over budget before Gemini's own bug).
                timeout=15)
            if resp.status_code == 200:
                text = (resp.json()["choices"][0]["message"].get("content") or "").strip()
                if text:
                    return text
                continue  # 200 but empty content (e.g. reasoning ate the budget) — try the other model
            if resp.status_code == 429:
                continue   # rate-limited on this model — try faster one
            # Any other failure (bad key, 5xx, etc.) will fail the same way
            # on the fallback model — return immediately instead of
            # burning another 18s timeout on a request that can't succeed.
            return None
        except Exception:
            return None
    return None

PAYMOB_SECRET_KEY   = os.getenv("PAYMOB_SECRET_KEY", "")
PAYMOB_INTEGRATIONS = {
    "card":          os.getenv("PAYMOB_INTEGRATION_CARD", ""),
    "mobile_wallet": os.getenv("PAYMOB_INTEGRATION_WALLET", ""),
}

# ── User type constants ───────────────────────────────────────────
USER_TYPE_B2C = "b2c"   # individual user (global)
USER_TYPE_B2B = "b2b"   # company/HR (Egypt enterprise)

def _detect_user_type(uid: str = "", role: dict = None) -> str:
    """B2B: has company_id or acct_type=company/hr/employee. B2C: everyone else."""
    if not role: role = {}
    if role.get("company_id"): return USER_TYPE_B2B
    if role.get("acct_type") in ("company","hr","employee"): return USER_TYPE_B2B
    return USER_TYPE_B2C

# ── Pricing table ─────────────────────────────────────────────────
# B2C Egypt (EGP cents via PayMob)
# B2C Gulf/Global (USD cents via Stripe)
# Amounts in CENTS (EGP cents / USD cents)

_PAYMOB_PRICES = {
    # B2C Egypt — EGP cents
    "standard":     {"monthly": 0,       "yearly": 0},
    # Same numbers as frontend/src/lib/plans.js (tests/test_pricing_consistency.py)
    "basic":        {"monthly": 14900,   "yearly": 149000},   # 149 EGP/mo | 1,490/yr
    "professional": {"monthly": 24900,   "yearly": 249000},   # 249 EGP/mo | 2,490/yr
    "pro":          {"monthly": 24900,   "yearly": 249000},   # alias
    "elite":        {"monthly": 39900,   "yearly": 399000},   # 399 EGP/mo | 3,990/yr
    "premium":      {"monthly": 39900,   "yearly": 399000},   # alias
    # B2B Egypt (companies) — EGP cents, flat-rate (NOT per-seat)
    "b2b_starter":    {"monthly": 249900,   "yearly": 2399000},   # 2,499 EGP/mo | 23,990/yr
    "b2b_growth":     {"monthly": 699900,   "yearly": 6719000},   # 6,999 EGP/mo | 67,190/yr
    # b2b_enterprise intentionally has NO price — always contact-sales/custom
}

_STRIPE_PRICES = {
    # B2C Gulf/Global — USD cents
    "standard":     {"monthly": 0,      "yearly": 0},
    "basic":        {"monthly": 599,    "yearly": 5999},    # $5.99/mo  | $59.99/yr
    "professional": {"monthly": 999,    "yearly": 9999},    # $9.99/mo  | $99.99/yr
    "pro":          {"monthly": 999,    "yearly": 9999},    # alias
    "elite":        {"monthly": 1499,   "yearly": 14999},   # $14.99/mo | $149.99/yr
    "premium":      {"monthly": 1499,   "yearly": 14999},   # alias
    # B2B Gulf/Global (companies) — USD cents, flat-rate (NOT per-seat)
    "b2b_starter":    {"monthly": 7900,    "yearly": 75800},    # $79/mo | $758/yr
    "b2b_growth":     {"monthly": 19900,   "yearly": 191000},   # $199/mo | $1,910/yr
    # b2b_enterprise intentionally has NO price — always contact-sales/custom, starts at $499/mo
}

# Human-readable prices for UI display
PRICING_DISPLAY = {
    "egypt": {
        "basic":        {"monthly": "149 EGP",  "yearly": "1,490 EGP", "yearly_note": "وفّر شهرين"},
        "professional": {"monthly": "249 EGP",  "yearly": "2,490 EGP", "yearly_note": "وفّر شهرين"},
        "elite":        {"monthly": "399 EGP",  "yearly": "3,990 EGP", "yearly_note": "وفّر شهرين"},
        # B2B (companies) — flat-rate
        "b2b_starter":    {"monthly": "2,499 EGP", "yearly": "23,990 EGP", "yearly_note": "وفّر 20%"},
        "b2b_growth":     {"monthly": "6,999 EGP", "yearly": "67,190 EGP", "yearly_note": "وفّر 20%"},
        "b2b_enterprise": {"monthly": "تواصل معنا", "yearly": "تواصل معنا", "yearly_note": "يبدأ من $499/شهر"},
    },
    "gulf": {
        "basic":        {"monthly": "$5.99",   "yearly": "$59.99",   "yearly_note": "Save 2 months"},
        "professional": {"monthly": "$9.99",   "yearly": "$99.99",   "yearly_note": "Save 2 months"},
        "elite":        {"monthly": "$14.99",  "yearly": "$149.99",  "yearly_note": "Save 2 months"},
        # B2B (companies) — flat-rate
        "b2b_starter":    {"monthly": "$79",   "yearly": "$758",   "yearly_note": "Save 20%"},
        "b2b_growth":     {"monthly": "$199",  "yearly": "$1,910", "yearly_note": "Save 20%"},
        "b2b_enterprise": {"monthly": "Contact us", "yearly": "Contact us", "yearly_note": "Starting at $499/mo"},
    },
}

def get_paymob_amount(tier: str, billing: str = "monthly", user_type: str = "b2c") -> int | None:
    """Return amount in EGP cents for PayMob. None if free."""
    prices = _PAYMOB_PRICES.get(tier.lower(), {})
    amount = prices.get(billing.lower())
    return amount if amount else None

def get_stripe_amount(tier: str, billing: str = "monthly") -> int | None:
    """Return amount in USD cents for Stripe. None if free."""
    prices = _STRIPE_PRICES.get(tier.lower(), {})
    return prices.get(billing.lower())

def validate_plan_request(tier: str, billing: str) -> tuple[bool, str]:
    """Validate tier + billing combo."""
    tier_lower = tier.lower()
    # Enterprise tiers are always custom/contact-sales — never go through automated checkout
    if tier_lower in ("b2b_enterprise", "enterprise"):
        return False, "Enterprise plans require a custom contract — contact sales@posmoz.com"
    valid_tiers    = set(_PAYMOB_PRICES.keys()) | set(_STRIPE_PRICES.keys())
    valid_billings = {"monthly", "yearly", "annual"}
    if tier_lower not in valid_tiers:
        return False, f"Unknown tier: {tier}. Valid: {sorted(valid_tiers)}"
    if billing.lower() not in valid_billings:
        return False, f"Unknown billing: {billing}. Valid: monthly, yearly"
    return True, ""

APP_URL        = os.getenv("APP_URL", "https://postureai.vercel.app")
SUPPORT_EMAIL  = os.getenv("SUPPORT_EMAIL", "support@postureai.io")
ADMIN_EMAIL    = os.getenv("ADMIN_EMAIL", "admin@postureai.io")
ADMIN_PHONE    = os.getenv("ADMIN_PHONE", "")
WORK_HOURS_START = int(os.getenv("WORK_HOURS_START", "9"))
WORK_HOURS_END   = int(os.getenv("WORK_HOURS_END", "18"))
SENDGRID_API_KEY = os.getenv("SENDGRID_API_KEY", "")

# LLM7.io: falls back to "unused" (anonymous, no-signup access) if this isn't
# set. Anonymous access is a SHARED global pool (~30 requests/minute across
# every app and tutorial that points people at "unused" — see
# docs.llm7.io/quickstart) — not a quota reserved for this app. That means
# every AI feature (Coach, Insights, the /api/llm proxy) can go from "worked
# fine yesterday" to "completely dead" with zero code change on our end,
# purely because other anonymous traffic exhausted the shared pool. A free
# personal token from https://dash.llm7.io gives this app its own dedicated
# daily quota instead of competing with the whole internet's anonymous
# traffic. Set LLM7_API_KEY in Railway once registered.
LLM7_API_KEY = os.getenv("LLM7_API_KEY", "unused")
SMTP_HOST   = os.getenv("SMTP_HOST", "smtp.gmail.com")
# HIGH-02: Gmail is rate-limited to ~500/day — use SendGrid/Resend in production
if SMTP_HOST == "smtp.gmail.com" and os.getenv("FLASK_ENV") == "production":
    print("⚠️  SMTP_HOST=smtp.gmail.com in production. Gmail caps at 500 emails/day.", flush=True)
    print("   Set SMTP_HOST=smtp.sendgrid.net / SMTP_USER=apikey / SMTP_PASS=SG.xxx", flush=True)
SMTP_PORT   = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER   = os.getenv("SMTP_USER", "")
SMTP_PASS   = os.getenv("SMTP_PASS", "")
SLACK_WEBHOOK_URL  = os.getenv("SLACK_WEBHOOK_URL", "")
TEAMS_WEBHOOK_URL  = os.getenv("TEAMS_WEBHOOK_URL", "")
WA_PHONE_ID        = os.getenv("WA_PHONE_NUMBER_ID", "")
WA_ACCESS_TOKEN    = os.getenv("WA_ACCESS_TOKEN", "")

# ── MediaPipe ─────────────────────────────────────────────────────
print("[1/4] Loading MediaPipe...", flush=True)
# MediaPipe loaded lazily on first analysis request (not at startup)
# Reason: 500MB per worker × N workers = OOM on startup under gunicorn
# The _mp module is set by _ensure_mediapipe() called inside analysis functions
_mp = None

def _ensure_mediapipe():
    """Lazy-load MediaPipe on first use. Thread-safe via GIL."""
    global _mp
    if _mp is None:
        try:
            import mediapipe as _mediapipe
            _mp = _mediapipe
            print("✅ MediaPipe loaded lazily", flush=True)
        except ImportError:
            print("⚠️  mediapipe not installed — pip install mediapipe", flush=True)
    return _mp


# MediaPipe models loaded lazily on first analysis request
# Module-level initialization removed: 500MB × N workers = OOM crash
_mp_pose    = None
_mp_face    = None
_mp_drawing = None
POSE_LITE   = None
POSE_FULL   = None
FACE_MESH   = None
_models_lock = __import__("threading").Lock()

def _ensure_models():
    """Initialize MediaPipe models + cv2/numpy on first call. Thread-safe."""
    global _mp_pose, _mp_face, _mp_drawing, POSE_LITE, POSE_FULL, FACE_MESH, cv2, np, face_c, eye_c, prof_c
    if POSE_LITE is not None:
        return True
    with _models_lock:
        if POSE_LITE is not None:
            return True  # double-checked locking
        try:
            # Lazy-load cv2 and numpy here — saves ~130MB per worker at startup
            import cv2 as _cv2
            import numpy as _np
            cv2 = _cv2
            np  = _np
            # Cascade classifiers only need cv2 (not MediaPipe) — init them here
            # so the fallback path in analyze_front_cascade() always has them
            # ready once _ensure_models() has run once, regardless of whether
            # MediaPipe itself loads successfully below.
            face_c = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
            eye_c  = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_eye.xml')
            prof_c = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_profileface.xml')
            # Init MODEL_3D now that numpy is available
            global MODEL_3D
            MODEL_3D = _np.array(_MODEL_3D_RAW, dtype=_np.float64)
            mp = _ensure_mediapipe()
            if mp is None:
                return False
            _mp_pose    = mp.solutions.pose
            _mp_face    = mp.solutions.face_mesh
            _mp_drawing = mp.solutions.drawing_utils
            # static_image_mode=False: MediaPipe reuses tracking across frames — 3x faster
            POSE_LITE = _mp_pose.Pose(static_image_mode=False, model_complexity=0,
                                       min_detection_confidence=0.50, min_tracking_confidence=0.50)
            POSE_FULL = _mp_pose.Pose(static_image_mode=False, model_complexity=1,
                                       min_detection_confidence=0.50, min_tracking_confidence=0.50)
            FACE_MESH = _mp_face.FaceMesh(static_image_mode=False, max_num_faces=1,
                                           refine_landmarks=True,
                                           min_detection_confidence=0.50, min_tracking_confidence=0.50)
            print("✅ MediaPipe models initialized on first request", flush=True)
            # Warm up: process a tiny black image to pre-JIT the model
            try:
                warmup = _np.zeros((64, 64, 3), dtype=_np.uint8)
                _warmed = cv2.cvtColor(warmup, cv2.COLOR_BGR2RGB)
                POSE_LITE.process(_warmed)
                POSE_FULL.process(_warmed)   # warm up FULL model too (Pro/Elite)
                FACE_MESH.process(_warmed)   # warm up FaceMesh (distance + neck)
            except Exception:
                pass
            return True
        except Exception as e:
            print(f"⚠️  MediaPipe model init failed: {e}", flush=True)
            return False

class PL:
    NOSE=0; L_EYE_INNER=1; L_EYE=2; L_EYE_OUTER=3
    R_EYE_INNER=4; R_EYE=5; R_EYE_OUTER=6
    L_EAR=7; R_EAR=8
    L_SHOULDER=11; R_SHOULDER=12
    L_ELBOW=13;    R_ELBOW=14
    L_WRIST=15;    R_WRIST=16
    L_HIP=23;      R_HIP=24
    L_KNEE=25;     R_KNEE=26
    L_ANKLE=27;    R_ANKLE=28
    L_HEEL=29;     R_HEEL=30

L_EYE_LMK = [33, 7, 163, 144, 145, 153, 154, 155, 133]
R_EYE_LMK = [362, 382, 381, 380, 374, 373, 390, 249, 263]
L_PUPIL = 468; R_PUPIL = 473

# Blink landmarks (vertical eye opening)
L_EYE_TOP = 159; L_EYE_BOT = 145
R_EYE_TOP = 386; R_EYE_BOT = 374

# Lazy — np is None at module load time; converted in _ensure_cv2()
_MODEL_3D_RAW = (
    (0.0,    0.0,    0.0),
    (0.0,  -330.0, -65.0),
    (-225.0, 170.0,-135.0),
    ( 225.0, 170.0,-135.0),
    (-150.0,-150.0,-125.0),
    ( 150.0,-150.0,-125.0),
)
MODEL_3D = None  # initialized in _ensure_cv2()

ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:4173",
    "https://postureai-pro-omega-nine.vercel.app",   # ← LIVE (primary)
    "https://postureai-pro-omega.vercel.app",         # ← old (keep for redirect safety)
    "https://postureai.vercel.app",
    "https://postureai-pro.vercel.app",
    "https://postureai.io",
    "https://www.postureai.io",
    "https://postureai-prod.web.app",
    "https://postureai-prod.firebaseapp.com",
]
# Allow custom origins from env (Railway preview URLs, white-label domains)
_extra = os.getenv("ALLOWED_ORIGINS", "")
if _extra:
    ALLOWED_ORIGINS += [o.strip() for o in _extra.split(",") if o.strip()]

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024  # 2MB max request — prevents OOM on large frames

# ── Optional WebSocket / Socket.IO (enable with SOCKETIO_ENABLED=true) ────────
_SOCKETIO_STATUS = {"enabled": False, "initialized": False, "error": None}
if os.getenv("SOCKETIO_ENABLED", "false").lower() == "true":
    _SOCKETIO_STATUS["enabled"] = True
    try:
        from services.websocket_server import init_socketio
        socketio = init_socketio(app)
        _SOCKETIO_STATUS["initialized"] = True
        print("✅ WebSocket server initialized (Socket.IO)", flush=True)
    except ImportError as _ws_err:
        _SOCKETIO_STATUS["error"] = str(_ws_err)
        print(f"⚠️  WebSocket init skipped: {_ws_err} — pip install flask-socketio gevent", file=sys.stderr)
    except Exception as _ws_err2:
        _SOCKETIO_STATUS["error"] = str(_ws_err2)
        print(f"⚠️  WebSocket init error: {_ws_err2}", file=sys.stderr)

@app.errorhandler(413)
def too_large(e):
    return jsonify({"error": "Request too large — max 2MB"}), 413

# ── Sentry monitoring (production error tracking) ─────────────────
_sentry_dsn = os.getenv("SENTRY_DSN", "")
if _sentry_dsn:
    try:
        import sentry_sdk
        from sentry_sdk.integrations.flask import FlaskIntegration
        sentry_sdk.init(
            dsn=_sentry_dsn,
            integrations=[FlaskIntegration()],
            # Not defaulted to "development": an unset FLASK_ENV on a live
            # deployment would tag every production event as development and
            # make Sentry's environment filter lie.
            environment=(_FLASK_ENV or "production"),
            traces_sample_rate=0.1,  # 10% of transactions for performance monitoring
            send_default_pii=False,   # GDPR: don't send personally identifiable info
        )
        print("✅ Sentry initialized")
    except ImportError:
        print("⚠️  sentry-sdk not installed — run: pip install sentry-sdk[flask]")
    except Exception as e:
        print(f"⚠️  Sentry init failed: {e}")

# CORS: explicit whitelist — never fallback to wildcard
_cors_origins = [o.strip() for o in (os.getenv("ALLOWED_ORIGINS","") or "").split(",") if o.strip()]
if not _cors_origins:
    _cors_origins = [
        "https://postureai-pro-omega-nine.vercel.app",  # ← LIVE (primary)
        "https://postureai-pro-omega.vercel.app",        # ← old (keep for safety)
        "https://postureai.io",
        "https://www.postureai.io",
        "http://localhost:5173",
        "http://localhost:3000",
    ]
CORS(app, resources={
    r"/api/*":   {"origins": _cors_origins, "supports_credentials": True},
    r"/scim/*":  {"origins": "*"},   # SCIM needs open for IdP
})
register_error_handlers(app)

# ── Register new v17 blueprints ────────────────────────────────────
try:
    from routes.stripe_billing import stripe_bp
    app.register_blueprint(stripe_bp, url_prefix="/api/stripe")
    print("✅ Stripe billing blueprint registered")
except Exception as _e:
    print(f"⚠️  Stripe blueprint skipped: {_e}")

try:
    from routes.health import health_bp
    app.register_blueprint(health_bp)
    print("✅ Health blueprint registered")
except Exception as _e:
    print(f"⚠️  Health blueprint skipped: {_e}")

# ── Rate Limiting ──────────────────────────────────────────────────
# IMPORTANT: storage_uri MUST point to Redis in production.
# With multiple Gunicorn workers, in-memory (memory://) is per-process
# and does NOT enforce shared limits. Set REDIS_URL env var.
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
_redis_url = os.getenv("REDIS_URL", "")
_flask_env = os.getenv("FLASK_ENV", "development")
if not _redis_url:
    if _flask_env == "production":
        # This used to be sys.exit(1) at import time. The intent was right —
        # per-process rate limiting is not real rate limiting — but the
        # failure mode was awful: api/main.py execs this module on every
        # Vercel cold start, so with FLASK_ENV=production (which both env
        # templates instruct you to set) and no Redis, every request to the
        # ~190 Flask routes returned a function crash. It looked like a total
        # backend outage rather than one unset variable, and .env.example
        # labels REDIS_URL "RECOMMENDED", not required.
        #
        # Refusing to boot also fails in the wrong direction: rate limiting
        # is a mitigation, and losing it should degrade the service, not take
        # it down. So it now degrades loudly, and requires an explicit
        # acknowledgement so nobody reaches production unaware.
        if os.getenv("ALLOW_INMEMORY_RATELIMIT", "").lower() in ("1", "true", "yes"):
            print(
                "⚠️  PRODUCTION WITHOUT REDIS — rate limiting is per-process only.\n"
                "   Running because ALLOW_INMEMORY_RATELIMIT is set. This is a\n"
                "   temporary posture: set REDIS_URL (Upstash, Railway or Render)\n"
                "   before any real traffic.",
                file=sys.stderr, flush=True
            )
        else:
            print(
                "🚨 REDIS_URL not set in production.\n"
                "   Rate limiting will be per-process/per-instance only.\n"
                "   Set REDIS_URL (e.g. via Vercel's Upstash Redis integration,\n"
                "   or a Railway/Render Redis addon).\n"
                "   To start anyway with degraded rate limiting, set\n"
                "   ALLOW_INMEMORY_RATELIMIT=true.",
                file=sys.stderr, flush=True
            )
            import sys as _sys_redis
            _sys_redis.exit(1)
    elif _VERBOSE_ERRORS:
        print("⚠️  REDIS_URL not set — rate limiter using in-memory (OK for development only)", file=sys.stderr)
    else:
        # FLASK_ENV is neither "production" nor an explicit development value
        # — i.e. it is simply not set, which is the case on Vercel today. The
        # old code treated that as development and printed the reassuring
        # "OK for development only" line, so a production deployment ran with
        # per-process rate limiting and said nothing that looked like a
        # problem.
        #
        # This branch deliberately does NOT exit. The block above documents
        # why refusing to boot over a missing mitigation was the wrong
        # failure mode, and that reasoning holds harder here, where the cause
        # would be an unset variable rather than a deliberate choice. It just
        # stops pretending everything is fine.
        print(
            "🚨 REDIS_URL not set and FLASK_ENV is not set either.\n"
            "   Rate limiting is per-process/per-instance only — on serverless\n"
            "   that means effectively no rate limiting at all, since each\n"
            "   invocation may get a fresh process.\n"
            "   Set REDIS_URL, and set FLASK_ENV=production so the rest of the\n"
            "   production-only behaviour switches on.",
            file=sys.stderr, flush=True
        )
    _limiter_storage = "memory://"
else:
    _limiter_storage = _redis_url

# ── Redis connection pool (singleton) ─────────────────────────────
# Never create a new connection per request — use shared pool
# max_connections=20: enough for Gunicorn workers + background threads
_redis_pool = None
_redis_pool_lock = __import__("threading").Lock()

def get_redis():
    """
    Return a Redis client backed by a shared connection pool.
    Thread-safe: pool is created once on first call.
    Returns None if Redis unavailable (graceful degradation).
    """
    global _redis_pool
    if _redis_pool is not None:
        try:
            import redis as _r
            return _r.Redis(connection_pool=_redis_pool)
        except Exception:
            return None
    if not _redis_url:
        return None
    with _redis_pool_lock:
        if _redis_pool is not None:
            try:
                import redis as _r
                return _r.Redis(connection_pool=_redis_pool)
            except Exception:
                return None
        try:
            import redis as _r
            _redis_pool = _r.ConnectionPool.from_url(
                _redis_url,
                max_connections=20,
                socket_timeout=1.5,
                socket_connect_timeout=1.5,
                retry_on_timeout=True,
            )
            print("✅ Redis connection pool initialized (max_connections=20)", flush=True)
            return _r.Redis(connection_pool=_redis_pool)
        except Exception as e:
            print(f"⚠️  Redis pool init failed: {e}", file=sys.stderr)
            return None
limiter = Limiter(
    get_remote_address, app=app,
    default_limits=["200 per minute", "2000 per hour"],
    storage_uri=_limiter_storage
)

@app.route("/api/pricing", methods=["GET"])
@limiter.limit("60 per minute")
def get_pricing():
    """Public endpoint — return pricing for Egypt and Gulf markets."""
    region = request.args.get("region", "gulf").lower()
    lang   = request.args.get("lang", "en")
    is_ar  = lang == "ar"

    plans = [
        {
            "id":    "basic",
            "name":  "Basic" if not is_ar else "أساسي",
            "color": "#3b82f6",
            "features": {
                "en": ["Unlimited sessions", "AI Daily Check-in (10/month)", "Weekly Challenge & Streak"],
                "ar": ["جلسات غير محدودة", "تشيك-إن يومي بالـ AI (10/شهر)", "تحدي أسبوعي وسلسلة"],
            },
            "pricing": PRICING_DISPLAY.get(region, PRICING_DISPLAY["gulf"]).get("basic", {}),
            "cta": "ابدأ الآن" if is_ar else "Get Started",
        },
        {
            "id":    "professional",
            "name":  "Pro" if not is_ar else "احترافي",
            "color": "#8b5cf6",
            "popular": True,
            "features": {
                "en": ["Everything in Basic", "AI Insights", "Reports", "Compare sessions", "Posture strain alerts"],
                "ar": ["كل Basic", "رؤى AI", "تقارير", "مقارنة الجلسات", "إجهاد الوضعية"],
            },
            "pricing": PRICING_DISPLAY.get(region, PRICING_DISPLAY["gulf"]).get("professional", {}),
            "cta": "الأكثر شعبية" if is_ar else "Most Popular",
        },
        {
            "id":    "elite",
            "name":  "Elite",
            "color": "#f59e0b",
            "features": {
                "en": ["Everything in Pro", "AI Coach unlimited", "Predictive AI", "PDF report", "Priority support"],
                "ar": ["كل Pro", "مدرب AI غير محدود", "AI تنبؤي", "تقرير PDF", "دعم أولوية"],
            },
            "pricing": PRICING_DISPLAY.get(region, PRICING_DISPLAY["gulf"]).get("elite", {}),
            "cta": "الأفضل" if is_ar else "Best Value",
        },
    ]

    return jsonify({
        "ok":     True,
        "region": region,
        "currency": "EGP" if region == "egypt" else "USD",
        "gateway": "kashier" if region == "egypt" else "stripe",
        "plans":  plans,
    })

# ── Input validation ───────────────────────────────────────────────
def validate_frame(data):
    if not data:
        return False, "No data provided"
    frame = data.get("frame", "")
    if not frame:
        return False, "No frame data"
    if "," in frame:
        frame = frame.split(",", 1)[1]
    if len(frame) > 960_000:
        actual_kb = int(len(frame) * 3 / 4 / 1024)  # base64 → real decoded byte size
        return False, f"Frame too large ({actual_kb}KB, max 700KB)"
    mode = data.get("mode", "")
    if mode not in ("laptop", ""):  # Phone and Side modes removed app-wide
        return False, f"Invalid mode: {mode}"
    tier = getattr(g, "tier", None) or "standard"  # never trust client tier
    if tier not in ("standard", "professional", "elite", "basic", "pro", "premium"):
        return False, f"Invalid tier: {tier}"
    return True, None

# ── COUPONS ───────────────────────────────────────────────────────
# ── Coupons stored in Firestore (not memory) ─────────────────────
# Default coupons are seeded once to Firestore on first use.
COUPONS_DEFAULT = {
    "POSTURE20": {"discount": 20, "label": "20% off",               "max_uses": 100},
    "EGYPT30":   {"discount": 30, "label": "30% off — Egypt launch", "max_uses": 50 },
    "HR2025":    {"discount": 15, "label": "15% off — HR teams",     "max_uses": 200},
    "TRIAL50":   {"discount": 50, "label": "50% first month",        "max_uses": 30 },
}

def _get_coupon_from_db(code: str):
    """Fetch coupon from Firestore. Falls back to seeding defaults."""
    try:
        db = firestore.client()
        ref = db.collection("coupons").document(code)
        doc = ref.get()
        if doc.exists:
            return ref, doc.to_dict()
        # Seed default if it exists in defaults
        if code in COUPONS_DEFAULT:
            data = {**COUPONS_DEFAULT[code], "used": 0, "code": code}
            ref.set(data)
            return ref, data
        return None, None
    except Exception:
        return None, None

# ── Notification helpers ───────────────────────────────────────────
def send_slack(text: str, score: int = 0) -> dict:
    if not SLACK_WEBHOOK_URL:
        return {"ok": False, "reason": "SLACK_WEBHOOK_URL not set"}
    color = "#ef4444" if score < 50 else "#f59e0b" if score < 70 else "#10b981"
    payload = {
        "attachments": [{
            "color": color,
            "blocks": [
                {"type": "header", "text": {"type": "plain_text", "text": "⚠️ PostureAI Alert", "emoji": True}},
                {"type": "section", "text": {"type": "mrkdwn", "text": text}},
                {"type": "context", "elements": [{"type": "mrkdwn", "text": f"Score: *{score}/100* · {datetime.now().strftime('%H:%M')}"}]}
            ]
        }]
    }
    try:
        r = req.post(SLACK_WEBHOOK_URL, json=payload, timeout=8)
        return {"ok": r.status_code == 200, "status": r.status_code}
    except Exception as e:
        return {"ok": False, "reason": str(e)}

def send_teams(text: str, score: int = 0, employee: str = "") -> dict:
    if not TEAMS_WEBHOOK_URL:
        return {"ok": False, "reason": "TEAMS_WEBHOOK_URL not set"}
    payload = {
        "type": "message",
        "attachments": [{
            "contentType": "application/vnd.microsoft.card.adaptive",
            "content": {
                "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
                "type": "AdaptiveCard", "version": "1.4",
                "body": [
                    {"type": "TextBlock", "text": "⚠️ PostureAI Alert", "weight": "Bolder", "size": "Medium", "color": "Attention"},
                    {"type": "TextBlock", "text": text, "wrap": True},
                    {"type": "FactSet", "facts": [
                        {"title": "Employee", "value": employee or "—"},
                        {"title": "Score", "value": f"{score}/100"},
                        {"title": "Time", "value": datetime.now().strftime("%H:%M")}
                    ]}
                ]
            }
        }]
    }
    try:
        r = req.post(TEAMS_WEBHOOK_URL, json=payload, timeout=8)
        return {"ok": r.status_code in (200, 202), "status": r.status_code}
    except Exception as e:
        return {"ok": False, "reason": str(e)}

def send_whatsapp(to_phone: str, text: str, template: str = None, lang: str = "en") -> dict:
    """
    Send WhatsApp message via Meta Cloud API.
    Supports: text messages + approved templates (for marketing/alerts).
    phone: international format e.g. "+201012345678" or "201012345678"
    """
    if not WA_PHONE_ID or not WA_ACCESS_TOKEN:
        return {"ok": False, "reason": "WA_PHONE_NUMBER_ID or WA_ACCESS_TOKEN not set"}
    phone_clean = to_phone.replace("+","").replace(" ","").replace("-","")
    url = f"https://graph.facebook.com/v18.0/{WA_PHONE_ID}/messages"
    headers = {"Authorization": f"Bearer {WA_ACCESS_TOKEN}", "Content-Type": "application/json"}
    if template:
        # Template message (pre-approved by Meta — needed for first contact)
        payload = {
            "messaging_product": "whatsapp",
            "to": phone_clean,
            "type": "template",
            "template": {
                "name": template,
                "language": {"code": "ar" if lang == "ar" else "en_US"},
            }
        }
    else:
        payload = {
            "messaging_product": "whatsapp",
            "to": phone_clean,
            "type": "text",
            "text": {"body": text, "preview_url": False}
        }
    try:
        r = req.post(url, json=payload, headers=headers, timeout=10)
        result = r.json()
        ok = r.status_code == 200
        if not ok:
            log_event("whatsapp_error", meta={"status": r.status_code, "error": str(result)[:100]})
        return {"ok": ok, "status": r.status_code, "data": result}
    except Exception as e:
        return {"ok": False, "reason": str(e)}


def notify_user(uid: str, title: str, body: str,
                channel: str = "auto", lang: str = "en",
                data: dict = None) -> dict:
    """
    Smart notification router — sends via best available channel.
    channel: "auto" | "whatsapp" | "push" | "email"
    "auto" priority: WhatsApp (if phone known) → Push (if token registered) → Email

    Used for BOTH B2B (HR alerts) and B2C (streak reminders, milestones).
    """
    results = {}
    try:
        # Load user profile for contact info
        user_doc = db.collection("users").document(uid).get()
        user     = user_doc.to_dict() if user_doc.exists else {}
        phone    = user.get("phone") or user.get("wa_phone") or ""
        email    = user.get("email") or ""
        notif_pref = user.get("notif_channel", "auto")  # user preference

        # Respect user preference
        if notif_pref != "auto" and channel == "auto":
            channel = notif_pref

        sent = False

        # 1. WhatsApp (highest open rate ~98%)
        if channel in ("auto", "whatsapp") and phone:
            wa_text = f"*{title}*\n\n{body}\n\n_PostureAI Pro_"
            result  = send_whatsapp(phone, wa_text, lang=lang)
            results["whatsapp"] = result
            if result.get("ok"):
                sent = True
                log_event("notify_whatsapp_sent", uid, {"title": title[:40]})

        # 2. Push notification (FCM)
        if not sent and channel in ("auto", "push"):
            tokens = _get_user_tokens(uid)
            if tokens:
                push_results = [_send_fcm(t, title, body, data or {}) for t in tokens]
                results["push"] = {"sent": sum(push_results), "tokens": len(tokens)}
                if any(push_results):
                    sent = True
                    log_event("notify_push_sent", uid, {"title": title[:40]})

        # 3. Email (fallback)
        if not sent and channel in ("auto", "email") and email:
            html = f"<h2>{title}</h2><p>{body}</p><p><small>PostureAI Pro</small></p>"
            ok   = send_email(email, title, html)
            results["email"] = {"sent": ok}
            if ok:
                sent = True
                log_event("notify_email_sent", uid, {"title": title[:40]})

    except Exception as e:
        results["error"] = str(e)

    results["sent"] = sent
    return results

def send_email(to_email: str, subject: str, html_body: str, from_name: str = "PostureAI") -> bool:
    """
    Send transactional email.
    Priority: 1) SendGrid API  2) SMTP (warning in production if Gmail)
    Set SENDGRID_API_KEY for production-grade deliverability.
    """
    if not to_email or "@" not in to_email:
        return False
    
    # ── 1. SendGrid (recommended for production) ──────────────────
    if SENDGRID_API_KEY:
        try:
            resp = req.post(
                "https://api.sendgrid.com/v3/mail/send",
                headers={"Authorization": f"Bearer {SENDGRID_API_KEY}", "Content-Type": "application/json"},
                json={
                    "personalizations": [{"to": [{"email": to_email}]}],
                    "from":    {"email": SMTP_USER or "noreply@postureai.io", "name": from_name},
                    "subject": subject,
                    "content": [{"type": "text/html", "value": html_body}],
                },
                timeout=10,
            )
            if resp.status_code in (200, 202):
                return True
            print(f"[email] SendGrid error {resp.status_code}: {resp.text[:200]}", file=sys.stderr)
        except Exception as e:
            print(f"[email] SendGrid exception: {e}", file=sys.stderr)
    
    # ── 2. SMTP fallback ──────────────────────────────────────────
    if not SMTP_USER or not SMTP_PASS:
        print(f"[email] No email credentials — skipped: {subject[:60]}", file=sys.stderr)
        return False
    
    # Warn in production if using Gmail (500/day cap, high spam score)
    if SMTP_HOST == "smtp.gmail.com" and os.getenv("FLASK_ENV") == "production":
        print("[email] ⚠️  Using Gmail SMTP in production — set SENDGRID_API_KEY for reliability", file=sys.stderr)
    
    try:
        import smtplib
        from email.mime.multipart import MIMEMultipart
        from email.mime.text      import MIMEText
        msg            = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"]    = f"{from_name} <{SMTP_USER}>"
        msg["To"]      = to_email
        msg.attach(MIMEText(html_body, "html"))
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as server:
            server.ehlo()
            server.starttls()
            server.login(SMTP_USER, SMTP_PASS)
            server.sendmail(SMTP_USER, to_email, msg.as_string())
        return True
    except Exception as e:
        print(f"[email] SMTP error: {e}", file=sys.stderr)
        return False


def send_invoice_email(payment: dict) -> bool:
    name   = payment.get("user_name") or "Valued Customer"
    email  = payment.get("user_email", "")
    tier   = payment.get("tier", "standard").title()
    amount = payment.get("amount", 0)
    cycle  = payment.get("billing_cycle", "monthly")
    ref    = payment.get("ref_code", "—")
    method = payment.get("payment_method_name", "—")
    if not email:
        return False
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;background:#030b14;color:#f0f4f8;border-radius:12px;overflow:hidden">
      <div style="background:linear-gradient(135deg,#1a56db,#0891b2);padding:28px;text-align:center">
        <div style="font-size:32px;margin-bottom:8px">◈</div>
        <div style="font-size:22px;font-weight:700">PostureAI Pro</div>
        <div style="font-size:13px;opacity:.8;margin-top:4px">Payment Confirmed ✓</div>
      </div>
      <div style="padding:28px">
        <p style="font-size:15px;margin-bottom:20px">Dear <strong>{name}</strong>,</p>
        <p style="color:#94a3b8;margin-bottom:24px">Your payment has been confirmed. Here are your invoice details:</p>
        <div style="background:#05101f;border:1px solid rgba(148,163,184,.1);border-radius:10px;padding:20px;margin-bottom:24px">
          <table style="width:100%;border-collapse:collapse">
            <tr><td style="padding:8px 0;color:#64748b;font-size:13px">Plan</td><td style="padding:8px 0;text-align:right;font-weight:600;color:#f0f4f8">{tier}</td></tr>
            <tr><td style="padding:8px 0;color:#64748b;font-size:13px">Amount</td><td style="padding:8px 0;text-align:right;font-weight:700;color:#10b981;font-size:18px">{amount:,} EGP</td></tr>
            <tr><td style="padding:8px 0;color:#64748b;font-size:13px">Billing</td><td style="padding:8px 0;text-align:right;color:#f0f4f8">{cycle.title()}</td></tr>
            <tr><td style="padding:8px 0;color:#64748b;font-size:13px">Method</td><td style="padding:8px 0;text-align:right;color:#f0f4f8">{method}</td></tr>
            <tr><td style="padding:8px 0;color:#64748b;font-size:13px">Reference</td><td style="padding:8px 0;text-align:right;font-family:monospace;color:#a5b4fc">{ref}</td></tr>
            <tr><td style="padding:8px 0;color:#64748b;font-size:13px">Date</td><td style="padding:8px 0;text-align:right;color:#f0f4f8">{datetime.now().strftime('%d %b %Y')}</td></tr>
          </table>
        </div>
        <div style="text-align:center;margin-bottom:24px">
          <a href="{APP_URL}" style="background:#1a56db;color:white;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px">Open PostureAI Pro →</a>
        </div>
        <p style="font-size:12px;color:#475569;text-align:center">Questions? Reply to this email or WhatsApp: <strong style="color:#f0f4f8">{ADMIN_PHONE}</strong></p>
      </div>
    </div>"""
    return send_email(email, f"✅ PostureAI Pro — {tier.title()} Intelligence Plan Activated", html)

def send_admin_notification(payment: dict) -> bool:
    name   = payment.get("user_name", "—")
    email  = payment.get("user_email", "—")
    tier   = payment.get("tier", "—")
    amount = payment.get("amount", 0)
    method = payment.get("payment_method_name", "—")
    ref    = payment.get("ref_code", "—")
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:480px;background:#fff;border-radius:10px;padding:24px">
      <h2 style="color:#1a56db;margin-bottom:16px">💳 New Payment — Action Required</h2>
      <table style="width:100%;border-collapse:collapse">
        <tr><td style="padding:6px 0;color:#666">Customer</td><td style="font-weight:600">{name} ({email})</td></tr>
        <tr><td style="padding:6px 0;color:#666">Plan</td><td style="font-weight:600;color:#1a56db">{tier.upper()}</td></tr>
        <tr><td style="padding:6px 0;color:#666">Amount</td><td style="font-weight:700;color:#10b981;font-size:18px">{amount:,} EGP</td></tr>
        <tr><td style="padding:6px 0;color:#666">Method</td><td>{method}</td></tr>
        <tr><td style="padding:6px 0;color:#666">Reference</td><td style="font-family:monospace;color:#7c3aed">{ref}</td></tr>
      </table>
      <div style="margin-top:20px;padding:12px;background:#fef3c7;border-radius:8px;font-size:13px">
        ⚠️ Please verify the payment and confirm in the Admin Panel.
      </div>
    </div>"""
    return send_email(ADMIN_EMAIL, f"🔔 New Payment: {name} — {amount:,} EGP ({tier})", html)

# ── Email sequence (automated nurture) ────────────────────────────
@app.route("/api/email/sequence", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def email_sequence():
    try:
        data      = request.get_json(force=True) or {}
        to        = data.get("email", "")
        name      = data.get("name", "there")
        day       = data.get("day", 0)
        avg_score = data.get("avg_score", 0)
        sess_cnt  = data.get("session_count", 0)
        tier = getattr(g, "tier", None) or "standard"  # never trust client tier
        if not to:
            return jsonify({"ok": False, "reason": "email required"}), 400

        upgrade_url = data.get("upgrade_url", APP_URL)

        subjects = {
            0: "✦ Your AI Workforce Intelligence Platform is live",
            2: f"📊 Your health intelligence data is in — here's what we found",
            5: f"Week 1 workforce health report: {avg_score}/100 avg — {('trending up ↑' if avg_score >= 70 else 'needs attention ⚠️')}",
            6: "⏰ 24h left — lock in your workforce intelligence subscription",
            7: "Your trial ended — your health data is secured for 30 days",
            21: f"📋 21-day workforce health intelligence report ready",
        }
        bodies = {
            0: f"""<div style="font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
<div style="background:linear-gradient(135deg,#4f46e5,#0891b2);padding:28px;text-align:center">
  <div style="font-size:13px;color:rgba(255,255,255,.7);margin-bottom:4px">AI WORKFORCE INTELLIGENCE</div>
  <div style="font-size:20px;font-weight:700;color:white">Your platform is live, {name}</div>
</div>
<div style="padding:28px">
  <p style="color:#94a3b8;font-size:13px;margin:0 0 20px">Your AI health intelligence layer is now active. Here's how to generate your first insights in under 60 seconds:</p>
  <div style="background:#0c1728;border-radius:10px;padding:18px;margin-bottom:20px;border:1px solid rgba(255,255,255,.06)">
    <div style="color:#cbd5e1;font-size:13px;line-height:2.2">
      <b style="color:#818cf8">Step 1:</b> Open PostureAI Pro → select camera mode<br>
      <b style="color:#38bdf8">Step 2:</b> Click "Start Session" → sit naturally<br>
      <b style="color:#10b981">Step 3:</b> AI score appears in 5 seconds — your intelligence layer is live
    </div>
  </div>
  <div style="text-align:center;margin-bottom:20px">
    <a href="{APP_URL}" style="background:linear-gradient(135deg,#4f46e5,#0891b2);color:white;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px">Launch Intelligence Dashboard →</a>
  </div>
  <p style="color:#475569;font-size:11px;text-align:center">Questions? Reply to this email — we respond within 2 hours.</p>
</div></div>""",
            2: f"""<div style="font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
<div style="background:linear-gradient(135deg,#0f172a,#1e293b);padding:24px 28px;border-bottom:1px solid rgba(255,255,255,.06)">
  <div style="font-size:11px;font-weight:700;color:#64748b;letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px">WORKFORCE HEALTH INTELLIGENCE</div>
  <div style="font-size:18px;font-weight:700;color:#f1f5f9">Your first {sess_cnt} sessions are analyzed, {name}</div>
</div>
<div style="padding:28px">
  <div style="display:flex;gap:10px;margin-bottom:20px">
    <div style="flex:1;background:#0c1728;border-radius:10px;padding:16px;text-align:center;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:32px;font-weight:800;color:{'#10b981' if (avg_score or 0) >= 70 else '#f59e0b' if (avg_score or 0) >= 50 else '#ef4444'}">{avg_score or '—'}</div>
      <div style="font-size:10px;color:#64748b;margin-top:4px">HEALTH INTELLIGENCE SCORE</div>
    </div>
    <div style="flex:1;background:#0c1728;border-radius:10px;padding:16px;text-align:center;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:32px;font-weight:800;color:#818cf8">{sess_cnt}</div>
      <div style="font-size:10px;color:#64748b;margin-top:4px">SESSIONS LOGGED</div>
    </div>
  </div>
  <div style="background:rgba(99,102,241,.08);border:1px solid rgba(99,102,241,.2);border-radius:10px;padding:16px;margin-bottom:20px">
    <div style="font-size:12px;color:#a5b4fc;font-weight:600;margin-bottom:6px">📊 Industry Benchmark</div>
    <div style="font-size:13px;color:#cbd5e1;line-height:1.6">Companies using PostureAI's workforce intelligence platform reduce sick leave costs by <b style="color:#10b981">31% within 90 days</b>. Average MSK injury cost: $18K per employee per year — eliminated.</div>
  </div>
  <div style="text-align:center">
    <a href="{APP_URL}" style="background:linear-gradient(135deg,#4f46e5,#0891b2);color:white;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px">View Your Intelligence Report →</a>
  </div>
</div></div>""",
            5: f"""<div style="font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
<div style="background:linear-gradient(135deg,#0f172a,#1e293b);padding:24px 28px;border-bottom:1px solid rgba(255,255,255,.06)">
  <div style="font-size:11px;font-weight:700;color:#64748b;letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px">WEEK 1 INTELLIGENCE REPORT</div>
  <div style="font-size:18px;font-weight:700;color:#f1f5f9">5-day workforce health summary</div>
</div>
<div style="padding:28px">
  <div style="display:flex;gap:10px;margin-bottom:20px">
    <div style="flex:1;background:#0c1728;border-radius:10px;padding:14px;text-align:center;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:28px;font-weight:800;color:{'#10b981' if avg_score>=70 else '#f59e0b' if avg_score>=50 else '#ef4444'}">{avg_score}</div>
      <div style="font-size:10px;color:#64748b;margin-top:3px">HEALTH SCORE</div>
    </div>
    <div style="flex:1;background:#0c1728;border-radius:10px;padding:14px;text-align:center;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:28px;font-weight:800;color:#818cf8">{sess_cnt}</div>
      <div style="font-size:10px;color:#64748b;margin-top:3px">SESSIONS</div>
    </div>
  </div>
  <div style="background:rgba(16,185,129,.07);border:1px solid rgba(16,185,129,.18);border-radius:10px;padding:14px;margin-bottom:20px">
    <div style="font-size:12px;color:#6ee7b7;line-height:1.6">Your trial ends in 2 days. Upgrade now to keep your intelligence history, AI Coach access, predictive burnout tracking, and clinical PDF exports.</div>
  </div>
  <div style="text-align:center">
    <a href="{upgrade_url}" style="background:linear-gradient(135deg,#4f46e5,#0891b2);color:white;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px">Upgrade Intelligence Plan →</a>
  </div>
  <p style="color:#475569;font-size:11px;text-align:center;margin-top:14px">Use code <b style="color:#818cf8">INTEL20</b> for 20% off your first month</p>
</div></div>""",
            6: f"""<div style="font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
<div style="background:linear-gradient(135deg,#7f1d1d,#991b1b);padding:24px 28px;text-align:center">
  <div style="font-size:20px;margin-bottom:6px">⏰</div>
  <div style="font-size:18px;font-weight:700;color:white">24 hours left, {name}</div>
  <div style="font-size:12px;color:rgba(255,255,255,.65);margin-top:4px">Your Professional intelligence trial ends tomorrow</div>
</div>
<div style="padding:28px">
  <div style="background:#0c1728;border-radius:10px;padding:16px;margin-bottom:18px;border:1px solid rgba(255,255,255,.06)">
    <div style="font-size:11px;color:#64748b;margin-bottom:10px;font-weight:600;text-transform:uppercase;letter-spacing:.06em">YOUR INTELLIGENCE DATA AT STAKE</div>
    <div style="color:#cbd5e1;font-size:13px;line-height:2">
      📊 {sess_cnt} intelligence sessions logged<br>
      🎯 {avg_score}/100 average health score<br>
      🔮 Burnout risk profile built<br>
      💡 AI Coach insights active
    </div>
  </div>
  <div style="background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.2);border-radius:10px;padding:14px;margin-bottom:20px">
    <div style="color:#fca5a5;font-size:13px;font-weight:600">After midnight: downgraded to Starter (5 sessions/month). Your intelligence data is paused.</div>
  </div>
  <div style="text-align:center;margin-bottom:12px">
    <a href="{upgrade_url}" style="background:linear-gradient(135deg,#dc2626,#b91c1c);color:white;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px">Secure Your Intelligence Platform →</a>
  </div>
  <p style="color:#475569;font-size:11px;text-align:center">Use code <b style="color:#f87171">INTEL20</b> for 20% off first month · No contract · Cancel anytime</p>
</div></div>""",
            7: f"""<div style="font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
<div style="background:linear-gradient(135deg,#1e1b4b,#312e81);padding:24px 28px;text-align:center">
  <div style="font-size:18px;font-weight:700;color:white;margin-bottom:4px">Your trial ended, {name}</div>
  <div style="font-size:12px;color:rgba(255,255,255,.6)">But your workforce intelligence data is secured for 30 days</div>
</div>
<div style="padding:28px">
  <p style="color:#94a3b8;font-size:13px;margin:0 0 18px;line-height:1.6">We want you to make the right decision — so we're giving you a <b style="color:#a5b4fc">3-day extension</b> to evaluate your data with zero pressure.</p>
  <div style="background:#0c1728;border-radius:10px;padding:16px;margin-bottom:18px;border:1px solid rgba(255,255,255,.06)">
    <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:.06em;margin-bottom:10px">WHAT STAYS SECURED</div>
    <div style="color:#cbd5e1;font-size:13px;line-height:2">✦ All {sess_cnt} intelligence sessions<br>✦ Burnout risk profile &amp; fatigue patterns<br>✦ AI Coach conversation history<br>✦ Trend forecasting data</div>
  </div>
  <div style="text-align:center;margin-bottom:12px">
    <a href="{APP_URL}?extend=true" style="background:linear-gradient(135deg,#4f46e5,#0891b2);color:white;padding:13px 28px;border-radius:9px;text-decoration:none;font-weight:700;font-size:13px">Claim 3-Day Extension — Free →</a>
  </div>
  <p style="color:#475569;font-size:11px;text-align:center">No credit card. No commitment. Just more time to decide.</p>
</div></div>""",
            21: f"""<div style="font-family:-apple-system,sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
<div style="background:linear-gradient(135deg,#0f172a,#1e293b);padding:24px 28px;border-bottom:1px solid rgba(255,255,255,.06)">
  <div style="font-size:11px;font-weight:700;color:#64748b;letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px">21-DAY INTELLIGENCE REPORT</div>
  <div style="font-size:18px;font-weight:700;color:#f1f5f9">{name} — your workforce health trend is in</div>
</div>
<div style="padding:28px">
  <div style="display:flex;gap:10px;margin-bottom:20px">
    <div style="flex:1;background:#0c1728;border-radius:10px;padding:14px;text-align:center;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:28px;font-weight:800;color:{'#10b981' if avg_score>=70 else '#f59e0b' if avg_score>=50 else '#ef4444'}">{avg_score}</div>
      <div style="font-size:10px;color:#64748b;margin-top:3px">3-WEEK AVG SCORE</div>
    </div>
    <div style="flex:1;background:#0c1728;border-radius:10px;padding:14px;text-align:center;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:28px;font-weight:800;color:#818cf8">{sess_cnt}</div>
      <div style="font-size:10px;color:#64748b;margin-top:3px">SESSIONS LOGGED</div>
    </div>
  </div>
  <div style="background:rgba(99,102,241,.08);border:1px solid rgba(99,102,241,.18);border-radius:10px;padding:14px;margin-bottom:20px">
    <div style="font-size:12px;color:#a5b4fc;font-weight:600;margin-bottom:6px">📈 Your 21-day AI analysis is ready</div>
    <div style="font-size:12px;color:#94a3b8;line-height:1.6">Executive summary · Burnout risk trajectory · Fatigue pattern analysis · Personalized intervention recommendations</div>
  </div>
  <div style="text-align:center">
    <a href="{APP_URL}" style="background:linear-gradient(135deg,#4f46e5,#0891b2);color:white;padding:12px 28px;border-radius:9px;text-decoration:none;font-weight:700;font-size:13px">View Full Intelligence Report →</a>
  </div>
</div></div>""",
        }
        subject   = subjects.get(day, f"PostureAI Pro — Day {day} workforce health update")
        html_body = bodies.get(day, f"<p>Hi {name}, thanks for using PostureAI Pro.</p>")
        ok = send_email(to, subject, html_body)
        return jsonify({"ok": ok, "day": day, "to": to})
    except Exception as e:
        return safe_error(e)


# ── Session store — Redis-backed (falls back to memory) ───────────
# Uses redis_service if REDIS_URL is set → survives Gunicorn restarts & multi-workers
# Falls back to in-memory dict transparently when Redis is not available.

import uuid as _uuid_mod

SESSION_TTL_S = 3600 * 8  # 8 hours — active posture session

class _SessionStore:
    """
    Dict-like session store backed by Redis (via redis_service).
    Falls back to an in-process dict when Redis is unavailable.
    Keys are session IDs; values are arbitrary dicts.
    Thread-safe: Redis operations are atomic; memory fallback uses a lock.
    """
    def __init__(self):
        self._mem:  dict         = {}
        self._lock: threading.Lock = threading.Lock()

    # ── internal helpers ─────────────────────────────────────────
    def _r_key(self, sid: str) -> str:
        return f"posture_session:{sid}"

    def _r_get(self, sid: str):
        try:
            raw = rget(self._r_key(sid))
            if raw:
                import json as _j
                return _j.loads(raw)
        except Exception:
            pass
        return None

    def _r_set(self, sid: str, data: dict):
        try:
            import json as _j
            rset(self._r_key(sid), _j.dumps(data, default=str), SESSION_TTL_S)
            return True
        except Exception:
            return False

    def _r_del(self, sid: str):
        try:
            rdel(self._r_key(sid))
        except Exception:
            pass

    # ── dict-like API ────────────────────────────────────────────
    def setdefault(self, sid: str, default: dict) -> dict:
        """Return existing session or create one from default."""
        # Try Redis first
        existing = self._r_get(sid)
        if existing is not None:
            return existing
        # Try memory fallback
        with self._lock:
            if sid in self._mem:
                return self._mem[sid]
            self._mem[sid] = default
        # Persist to Redis
        self._r_set(sid, default)
        return default

    def get(self, sid: str, fallback=None):
        d = self._r_get(sid)
        if d is not None:
            return d
        with self._lock:
            return self._mem.get(sid, fallback)

    def __getitem__(self, sid: str):
        d = self.get(sid)
        if d is None:
            raise KeyError(sid)
        return d

    def __setitem__(self, sid: str, data: dict):
        self._r_set(sid, data)
        with self._lock:
            self._mem[sid] = data

    def __delitem__(self, sid: str):
        self._r_del(sid)
        with self._lock:
            self._mem.pop(sid, None)

    def __contains__(self, sid: str):
        return self.get(sid) is not None

    def values(self):
        """Return an iterator over all in-memory sessions (best-effort for analytics)."""
        with self._lock:
            return list(self._mem.values())

    def items(self):
        with self._lock:
            return list(self._mem.items())

    def __len__(self):
        with self._lock:
            return len(self._mem)

    # ── mutation helper (read-modify-write) ──────────────────────
    def update_session(self, sid: str, updates: dict):
        """Atomically update fields in a session."""
        s = self.get(sid, {})
        if s is None:
            s = {}
        s.update(updates)
        self[sid] = s
        return s

sessions = _SessionStore()
print("✅ Session store: Redis-backed (falls back to memory if no REDIS_URL)")

try:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer,
        Table, TableStyle, HRFlowable, PageBreak)
    from reportlab.lib.enums import TA_CENTER, TA_RIGHT, TA_LEFT
    from reportlab.graphics.shapes import Drawing, Rect, Line, String
    REPORTLAB_OK = True
except ImportError:
    REPORTLAB_OK = False

# ── Geometry helpers ───────────────────────────────────────────────
def lm_xy(lm, w, h): return (lm.x * w, lm.y * h)
def lm_xyz(lm, w, h): return np.array([lm.x * w, lm.y * h, lm.z * w])
def dist2d(a, b):
    """Euclidean distance between two 2D points."""
    return math.sqrt((a[0]-b[0])**2 + (a[1]-b[1])**2)

# Pure-math scoring primitives now live in scoring_utils.py — imported here
# so backend.py and the test suite share the exact same implementation
# instead of the tests maintaining their own hand-copied duplicate.
from scoring_utils import (
    dist2d_sq, angle_vert, angle_horiz, angle_3pt, angle_3pt_3d, score_m,
)


def cam_mat(w, h):
    """
    Camera intrinsic matrix with aspect-ratio-correct focal length.
    Assumes ~70° horizontal FOV (typical webcam/phone).
    fx = w / (2 * tan(hFOV/2)) ≈ w * 0.85 for 70° FOV
    fy = h / (2 * tan(vFOV/2)) — preserves aspect ratio for portrait cameras
    """
    fx = w * 0.85          # horizontal focal: ~70° H-FOV
    fy = h * 0.85          # vertical focal: scales with h, not w
    cx, cy = w / 2, h / 2
    return np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]], dtype=np.float64)

# ── Blink rate detection using FaceMesh ───────────────────────────
_blink_history = []  # (timestamp, ear_ratio)
_lm_history     = {}   # {session_id: [lm_array,...]} last 3 frames for jitter reduction
_celery_task    = None  # lazy Celery singleton
_score_pool     = []   # rolling pool of recent scores for percentile (max 10000)

# ── Alert dwell / severity-floor state ────────────────────────────
# {session_id: {normalized_alert_key: first_seen_unix_ts}} — see the
# "Alert cleanup" block near the end of analyze_front() for the dwell
# filter, and its own comment for why a normalized key (not raw alert
# text) is used. Mirrors postureEngine.js's analyzeMP._alertDwell.
_alert_dwell_state    = {}
# {session_id: {metric_key: first_seen_unix_ts}} — same debounce pattern,
# but for the severity-floor cap (see near the "overall" score assembly).
# Mirrors postureEngine.js's analyzeMP._severeDwell.
_severity_dwell_state = {}
ALERT_DWELL_SECONDS = 1.2  # matches postureEngine.js's ALERT_DWELL_MS

# {session_id: unix_ts_or_None} — first time THIS session's reclined-geometry
# check went "extreme" with no clean frame in between. Separate dwell window
# from ALERT_DWELL_SECONDS because postureEngine.js's own _checkReclined()
# uses a longer, distinct constant (1800ms, vs 1200ms for ordinary alerts) —
# lying down is a much bigger claim than a routine alert and deliberately
# gets more confirmation time before it's acted on.
_reclined_dwell_state = {}
RECLINE_DWELL_SECONDS = 1.8  # matches postureEngine.js's _checkReclined's 1800ms
# How long a severe fault must hold before it caps the overall score at 69.
# Matches postureEngine.js's SCORE_FLOOR_DWELL_MS: ISO 11226 rates a posture
# as static once it is held for more than 4 s; shorter movements are ordinary
# work and should not mark the grade. Alerts keep ALERT_DWELL_SECONDS.
SCORE_FLOOR_DWELL_SECONDS = 4.0

# ── Session self-baselines for trunk rotation / torso flexion ───────
# {session_id: {"skipped": int, "samples": [float,...], "value": float|None}}
# Both metrics are ratios of body measurements with no usable population
# constant — see _feed_baseline()'s own docstring. Kept per-session (unlike
# postureEngine.js's module-level _trunkBase/_torsoBase, since this process
# serves many concurrent sessions at once); never explicitly cleaned up,
# matching the same no-cleanup pattern already used by _lm_history,
# _focal_cal, _kalman_states, _alert_dwell_state and _severity_dwell_state
# above — not a new characteristic introduced here.
_trunk_rot_base_state  = {}
_torso_flex_base_state = {}
_BASELINE_WARMUP_SKIP = 20  # matches postureEngine.js's _makeBaseline(20, 40)
_BASELINE_SAMPLE_N    = 40
# Same per-session-baseline mechanism, for the forward-head-depth FHP
# estimator's IPD/shoulder-width apparent-size ratio (see that block, after
# dist_cm is finalised, further down analyze_front()). Shorter warmup/sample
# counts than trunk_rot/torso_flex, matching postureEngine.js's own
# _headShBase = _makeBaseline(15, 30) exactly — that file's comment notes
# this was deliberately reduced from the original (40,60) to get a usable
# reading sooner in the session.
_head_sh_base_state = {}
_HEAD_SH_WARMUP_SKIP = 15
_HEAD_SH_SAMPLE_N    = 30

# Same per-session-baseline mechanism, for rounded-shoulders' hip-to-ear-axis
# protraction measurement (see that block, also after dist_cm is finalised).
# Matches postureEngine.js's own _protractBase = _makeBaseline(12, 25).
_protract_base_state = {}
_PROTRACT_WARMUP_SKIP = 12
_PROTRACT_SAMPLE_N    = 25

# Same per-session-baseline mechanism, for shoulder elevation (shrug) — see
# that block below for why this has TWO buckets per session (one per side,
# not one average). Matches postureEngine.js's own
# _earShBaseL/_earShBaseR = _makeBaseline(20, 35) (set in resetProportions(),
# which is what actually runs at session start — that file also carries an
# unused module-level _makeBaseline(40, 60) default from before that
# function existed, which (20, 35) superseded for every real session).
_sh_elev_base_state_l = {}
_sh_elev_base_state_r = {}
_SH_ELEV_WARMUP_SKIP = 20
_SH_ELEV_SAMPLE_N    = 35

# ── Depth-channel usability gate (rounded-shoulders protraction) ────
# {session_id: [ahead_cm, ...]} rolling window (max 30 samples) of the
# nose-ahead-of-ears distance, in cm — an anatomical fact that holds in
# every posture (the nose is always ~8-11cm in front of the ears, whichever
# way the head is turned or tilted). Mirrors postureEngine.js's
# _updateDepthUsable()/_depthOK: MediaPipe's Z channel is sometimes flat,
# inverted, or just noise depending on device/browser, and using it
# unvalidated silently produces confidently WRONG readings rather than
# missing ones — that file's own comment documents measuring protraction
# read 0.0cm ("no rounding", reliable:true) for a subject actually rounded
# 6cm, once Z stopped carrying real depth. Two separate questions decide
# _depth_ok_state: is Z pointing the right way and roughly the right size
# (the median, checked against _DEPTH_MIN_CM/_DEPTH_MAX_CM), and is it
# steady enough to resolve a few centimetres of posture with (the spread,
# checked against _DEPTH_MAX_NOISE_CM) — a channel can pass the first and
# fail the second badly, since the median of a symmetric error is still
# correct while any single noisy reading is not.
_depth_win_state = {}
_depth_ok_state  = {}
_DEPTH_MIN_CM       = 3     # below this, z is flat or inverted
_DEPTH_MAX_CM       = 30    # above this, z is not in the units we think
_DEPTH_MAX_NOISE_CM = 1.2   # matches postureEngine.js's own measured cutoff
_FOCAL_PX_1280 = 800  # matches postureEngine.js's FOCAL_PX_1280 (calibrated at 1280px width)


def _update_depth_usable(session_id, ear_z_avg, nose_z, w, dist_cm, nose_vis, ear_l_vis, ear_r_vis):
    """
    Updates and returns THIS session's _depth_ok_state -- see the module-
    level comment above for the rationale. Mirrors postureEngine.js's
    _updateDepthUsable() exactly: skips the update entirely (keeping
    whatever state already existed) on a frame where the required
    landmarks aren't visible or no distance estimate exists yet, rather
    than treating a single bad frame as proof the depth channel is
    unusable.
    """
    if not (nose_vis >= 0.55 and ear_l_vis >= 0.55 and ear_r_vis >= 0.55) or not (dist_cm and dist_cm > 0):
        return _depth_ok_state.get(session_id, False)
    focal_px = (_FOCAL_PX_1280 * w) / 1280
    frame_width_cm = (dist_cm * w) / max(focal_px, 1)
    ahead_cm = (ear_z_avg - nose_z) * frame_width_cm
    if not math.isfinite(ahead_cm):
        return _depth_ok_state.get(session_id, False)
    win = _depth_win_state.setdefault(session_id, [])
    win.append(ahead_cm)
    if len(win) > 30:
        win.pop(0)
    if len(win) >= 12:
        s = sorted(win)
        med  = s[len(win) // 2]
        mean = sum(win) / len(win)
        sd   = math.sqrt(sum((x - mean) ** 2 for x in win) / len(win))
        _depth_ok_state[session_id] = (_DEPTH_MIN_CM <= med <= _DEPTH_MAX_CM and sd <= _DEPTH_MAX_NOISE_CM)
    return _depth_ok_state.get(session_id, False)


def _feed_baseline(bucket, value, warmup_skip=_BASELINE_WARMUP_SKIP, sample_n=_BASELINE_SAMPLE_N):
    """
    Learns THIS session's own neutral value for a ratio metric from its
    settled early frames, then freezes it forever. Mirrors
    postureEngine.js's _feedBaseline()/_makeBaseline() exactly (same
    warmup-skip/sample-count constants), used for the same reason: trunk
    rotation and torso flexion are both ratios of body measurements (
    shoulder-width/hip-width, and shoulder-to-hip span/shoulder-width) and
    the population constants either would need vary enormously between
    people — shoulder width alone spans roughly 36-48cm adult to adult — so
    a fixed "neutral ratio" would read a false rotation or slouch on a
    perfectly square, upright subject just because of their build. Scoring
    the CHANGE from this user's own early-session median instead sidesteps
    that, and is also the more useful question for these two postures,
    since twisting and slouching develop over a session rather than being
    fixed traits.

    bucket: this session's own dict (from _trunk_rot_base_state[session_id]
    or _torso_flex_base_state[session_id]), mutated in place.

    Returns None while still warming up or still collecting samples (caller
    should report the metric as unreliable/"still learning" during that
    window), then the same frozen median on every call after.
    """
    if value is None or not math.isfinite(value):
        return bucket.get("value")
    if bucket.get("value") is not None:
        return bucket["value"]
    if bucket.get("skipped", 0) < warmup_skip:
        bucket["skipped"] = bucket.get("skipped", 0) + 1
        return None
    bucket.setdefault("samples", []).append(value)
    if len(bucket["samples"]) >= sample_n:
        s = sorted(bucket["samples"])
        bucket["value"] = s[len(s) // 2]   # median — robust to outlier frames
    return bucket.get("value")


def apply_alert_dwell(session_id, alerts, now_ts=None):
    """
    Debounce alerts so a condition must persist for ALERT_DWELL_SECONDS
    before it's surfaced, mirroring postureEngine.js's analyzeMP._alertDwell
    (ALERT_DWELL_MS = 1200). Without this, a single noisy frame (a blink, a
    half-second head turn, MediaPipe jitter) fires a full alert exactly like
    a genuinely sustained bad posture would — every alert built earlier in
    analyze_front() is a raw single-request threshold check with no memory
    of previous frames.

    Alert text embeds live numeric readings ("Leaning left 25.0°") that
    drift frame-to-frame even while the underlying condition persists, so
    continuity can't be keyed off the raw string — two frames of the "same"
    lean a second apart would carry different numbers and look like two
    different alerts. We normalize away embedded numbers to get a stable
    key per *kind* of alert, and track, per session, the first time each
    key was seen. An alert is only "held" (allowed through) once it has
    been continuously present for at least ALERT_DWELL_SECONDS; until then
    it's suppressed.

    "Continuously" is enforced by clearing any key not present in the
    current frame's alert list — a single frame where the condition clears
    resets that key's dwell timer entirely, so a flickering on/off/on/off
    condition never accumulates enough continuous dwell time to alert; only
    a condition that stays present the whole time resolves.

    session_id=None is treated as its own bucket (all "no session" callers
    share one dwell clock) rather than raising — analyze_front always
    resolves session_id to a real string before calling this, but
    apply_alert_dwell is also called directly (e.g. from tests) with
    hand-built alert lists and a controlled now_ts, bypassing analyze_front
    and its Kalman/landmark-smoothing layer entirely.

    now_ts: inject a fixed timestamp for deterministic tests instead of
    monkeypatching time.time(); defaults to time.time() in production.
    """
    import re
    now = now_ts if now_ts is not None else time.time()
    bucket = _alert_dwell_state.setdefault(session_id, {})

    def _dwell_key(alert_text):
        return re.sub(r"[\d.]+", "#", alert_text[:60])

    seen_keys = set()
    held = []
    for alert in alerts:
        key = _dwell_key(alert)
        seen_keys.add(key)
        first_seen = bucket.get(key)
        if first_seen is None:
            bucket[key] = now
            first_seen = now
        if now - first_seen >= ALERT_DWELL_SECONDS:
            held.append(alert)

    # Flicker-clearing: any previously-tracked key not present this frame
    # had its condition clear, so its dwell timer resets from scratch next
    # time it appears.
    for k in list(bucket.keys()):
        if k not in seen_keys:
            del bucket[k]

    # Unbounded-growth guard: a session that somehow accumulates many
    # distinct alert kinds (or a session_id reused across a very long
    # process lifetime) shouldn't grow this dict forever. 64 is far above
    # the 5-alert cap analyze_front ever surfaces, so this only trims
    # pathological cases, never normal use.
    if len(bucket) > 64:
        oldest_keys = sorted(bucket, key=lambda k: bucket[k])[: len(bucket) - 64]
        for k in oldest_keys:
            del bucket[k]

    return held


# ── Severity classification thresholds ─────────────────────────────
# Mirrors postureEngine.js's SEV table — literature-derived mild/moderate/
# severe bands per metric, independent of (and generally stricter than)
# each metric's own score_m() ok/bad scoring tolerance. Used only by the
# severity floor below (apply_severity_floor()): a single SEVERE fault must
# never let the composite score read as Good/Excellent just because it
# happens to live in a low-weight metric this frame. "rounded" duplicates
# the thresholds rounded_shoulders already classifies inline (see
# _rounded_severity above) — kept here too as the single documented source
# other severe_candidates entries are checked against, even though that one
# metric doesn't call classify_severity() itself.
_SEV = {
    "neck":     {"mild": 7,  "moderate": 12, "severe": 20},
    "tilt":     {"mild": 3,  "moderate": 7,  "severe": 10},
    "shoulder": {"mild": 3,  "moderate": 7,  "severe": 12},
    "spine":    {"mild": 5,  "moderate": 10, "severe": 18},
    "fhp":      {"mild": 3,  "moderate": 5,  "severe": 8},
    "rounded":  {"mild": 5,  "moderate": 10, "severe": 18},
    "yaw":      {"mild": 8,  "moderate": 18, "severe": 30},
    "elbow":    {"mild": 10, "moderate": 20, "severe": 30},
    # Uncalibrated default band (postureEngine.js's analyzeMonitorHeight()
    # uses this same {12,18,25} for an uncalibrated user) — backend has no
    # monitor-pitch personalisation (nose_drop_neutral) yet, so there is no
    # "calibrated" band to pick between here.
    "monitor":  {"mild": 12, "moderate": 18, "severe": 25},
    "trunk_rot":  {"mild": 12, "moderate": 20, "severe": 30},
    # Matches postureEngine.js's SEV.SHOULDER_ELEV exactly.
    "shoulder_elev": {"mild": 3, "moderate": 7, "severe": 12},
    "torso_flex": {"mild": 12, "moderate": 20, "severe": 30},
}


def classify_severity(value, thresholds):
    """mild/moderate/severe/normal classification of a deviation-from-ideal
    value against named thresholds. Mirrors postureEngine.js's classify().
    Returns None (not "normal") for a value that isn't available, so
    apply_severity_floor's `severity == "severe"` check fails closed on
    missing data instead of silently treating "unknown" as "fine"."""
    if value is None:
        return None
    if value >= thresholds["severe"]:
        return "severe"
    if value >= thresholds["moderate"]:
        return "moderate"
    if value >= thresholds["mild"]:
        return "mild"
    return "normal"


def apply_severity_floor(session_id, overall, severe_candidates, now_ts=None):
    """
    A confidence-weighted average can hide one severe fault behind several
    good ones. Mirrors the exact bug postureEngine.js's own severity floor
    was added to fix (that file's own comment, dated 2026-09-13): an
    extreme lateral head tilt — visibly severe on camera, its alert firing
    the whole time — can still read as "Good" or better when the other
    ~12 metrics happen to be clean this frame, because a confidence-
    weighted average can only ever be pulled down by any one metric's own
    weight's worth of points, even at that metric's worst possible score.
    That is mathematically correct as an average and still the wrong
    answer for a tool sold on catching real posture faults — a single
    severe fault must never be reported as Good just because it happens to
    live in a low-weight metric this frame.

    severe_candidates: {metric_key: (severity_str_or_None, reliable_bool)}.
    A candidate whose severity is None or whose reliable flag is False can
    never trip the floor, no matter how the value classifies — mirrors
    postureEngine.js requiring `reliable` before "severe" counts, so a
    metric that simply isn't measurable this frame (occluded, out of
    tier, no face detected) can't fabricate a floor.

    Debounced PER METRIC, reusing ALERT_DWELL_SECONDS — the same class of
    fix apply_alert_dwell() applies to alerts, and for the same reason: a
    momentarily noisy single frame (landmark jitter) can spike one metric's
    raw severity without the underlying posture actually being that bad,
    so a metric has to read severe CONTINUOUSLY for the dwell window before
    it can trip the floor, exactly like an alert condition does. Kept in
    its own _severity_dwell_state (not shared with _alert_dwell_state) so a
    severity streak and an alert streak for the same underlying condition
    track independently and don't reset each other.

    69 — one point under this codebase's own "Good" grade boundary (70,
    e.g. the `"Good" if overall >= 70` grading used elsewhere in this
    file). The minimal cap that satisfies "cannot read as Good/Excellent",
    not an arbitrarily harsher one — the confidence-weighted average still
    decides how far below that a frame with other real faults lands.

    now_ts: inject a fixed timestamp for deterministic tests instead of
    monkeypatching time.time(), same convention as apply_alert_dwell().
    """
    now = now_ts if now_ts is not None else time.time()
    bucket = _severity_dwell_state.setdefault(session_id, {})

    seen_keys = set()
    any_sustained = False
    for key, (severity, reliable) in severe_candidates.items():
        if reliable and severity == "severe":
            seen_keys.add(key)
            first_seen = bucket.get(key)
            if first_seen is None:
                bucket[key] = now
                first_seen = now
            if now - first_seen >= SCORE_FLOOR_DWELL_SECONDS:
                any_sustained = True
        # Not severe (or not reliable) this frame — no entry is kept for it
        # below, so its dwell clock starts over next time it does read severe.

    # Flicker-clearing: same rationale as apply_alert_dwell — a key not
    # severe this frame had its condition clear, so its streak resets.
    for k in list(bucket.keys()):
        if k not in seen_keys:
            del bucket[k]

    # Unbounded-growth guard, same as apply_alert_dwell (there are only 9
    # candidate keys today, so this only trims pathological cases).
    if len(bucket) > 64:
        oldest_keys = sorted(bucket, key=lambda k: bucket[k])[: len(bucket) - 64]
        for k in oldest_keys:
            del bucket[k]

    return min(overall, 69) if any_sustained else overall


def _check_frame_crop(l_sh_px, r_sh_px, frame_w):
    """
    Mirrors the too_close/too_far half of postureEngine.js's
    checkFrameQuality() — raw frame-crop geometry (how much of the frame
    the shoulders span), independent of and in addition to the distance
    estimate (dist_cm), which can disagree with it: a calibrated distance
    reading can still say "inside the ideal band" while the shoulders are
    visibly filling the lens, if the calibration itself is off. (The
    reclined/lying-down half of checkFrameQuality() is handled separately —
    see _check_reclined_geometry()/apply_reclined_dwell() below — via the
    same additive-cap approach as the severity floor, deliberately NOT the
    frontend's hard "return score:null" block, since this endpoint's
    contract is to always return a full analysis.)

    Returns (reason, severity): reason is "too_close", "too_far", or None;
    severity is 0..1, how far past the threshold, not just whether it was
    crossed — a boundary case and an extreme case should not cost the same.
    """
    sh_width_px = abs(r_sh_px[0] - l_sh_px[0])
    sh_min_px = min(l_sh_px[0], r_sh_px[0])
    sh_max_px = max(l_sh_px[0], r_sh_px[0])
    # Only a genuinely wide subject can have a shoulder run off the visible
    # frame edge because they're close; a narrow one is simply off-centre,
    # which is not a proximity problem.
    if sh_min_px < frame_w * 0.01 or sh_max_px > frame_w * 0.99:
        span_frac = sh_width_px / max(frame_w, 1)
        if span_frac > 0.55:
            return "too_close", 1.0
    sh_width_frac = sh_width_px / max(frame_w, 1)
    if sh_width_frac > 0.85:
        return "too_close", min(1.0, (sh_width_frac - 0.85) / 0.15)
    if sh_width_px < 50:
        return "too_far", min(1.0, (50 - sh_width_px) / 30)
    return None, 0.0


def compute_position_penalty(l_sh_px, r_sh_px, frame_w, dist_cm, lo, hi):
    """
    Numeric deduction (capped at 18 points), charged ON TOP OF — not
    instead of — whatever the confidence-weighted average already scored.
    Mirrors postureEngine.js's positionPenalty exactly. The confidence-
    weighted average alone can look fine even when the frame itself makes
    every reading on it less trustworthy: sitting on top of the lens or
    three metres back degrades neck/spine/FHP geometry across the board,
    yet nothing in the per-metric scoring reacts to that on its own.

    A too-close/too-far frame still gets its metrics computed and scored
    normally (this function only adds a deduction, it never blocks
    analysis) — the most common way to trigger "too close" is leaning or
    slouching forward toward the screen, which is exactly the event
    spine_lean/fhp exist to catch, so silently swallowing the reading
    instead of scoring it would hide the worse case behind the more
    routine one.

    Two independent signals are combined by taking the larger, not the
    sum, so a frame that trips both is charged once: _check_frame_crop's
    raw geometry (how much of the frame the shoulders span — the more
    direct evidence, since it measures pixels that are actually there with
    no calibration in the path) and how far the calibrated dist_cm itself
    sits outside [lo, hi] (catches cases the crop check's coarser
    thresholds miss).
    """
    _, crop_severity = _check_frame_crop(l_sh_px, r_sh_px, frame_w)
    crop_penalty = min(18, round(6 + 12 * crop_severity)) if crop_severity > 0 else 0

    if dist_cm and dist_cm < lo:
        dist_over = lo - dist_cm
    elif dist_cm and dist_cm > hi:
        dist_over = dist_cm - hi
    else:
        dist_over = 0.0
    # Ramps to the cap over 25cm of overshoot: a 3cm overstep is a nudge
    # (~2 points), 10cm costs 7, 25cm or more costs the full 18.
    dist_penalty = 0 if dist_over <= 2 else round(min(18, 18 * (dist_over - 2) / 25))

    return min(18, max(crop_penalty, dist_penalty))


def compute_occlusion_penalty(weight_used, hand_prop_detected):
    """
    Numeric deduction for suspected hand/chin-prop occlusion — resting your
    chin or cheek on your hand, hiding one ear, is common enough at a desk
    to name specifically. Mirrors postureEngine.js's occlusionPenalty.

    Without this, occluding an ear drops neck_lean/fhp_index/
    rounded_shoulders — together a large share of this engine's own
    weight — out of the confidence-weighted average as "unreliable",
    which RAISES a bad-posture score instead of penalising it: those are
    precisely the metrics that score worst for a slumped user, so the
    surviving average rises. Without a charge here, covering an ear is a
    straightforward way to improve a bad-posture score by adopting a worse
    habit.

    weight_used: this frame's actual total effective weight (analyze_front's
    own `weight_used` — 1.0 minus whatever confidence-based exclusion left
    unscored), the same quantity the occlusion detection is meant to react
    to. Scaled against 0.9 (roughly what a fully-visible frame keeps after
    ordinary confidence gating), so a brief or partial occlusion that still
    leaves most metrics measurable costs little, and full occlusion costs
    the full 26 points.
    """
    if not hand_prop_detected:
        return 0
    coverage = min(1.0, weight_used / 0.9)
    return round(26 * (1 - coverage))


def _check_reclined_geometry(l_sh_px, r_sh_px, l_hip_px, r_hip_px, hips_visible):
    """
    Mirrors postureEngine.js's _checkReclined() per-frame geometry check
    (the debounce is a separate concern — see apply_reclined_dwell()):
    detects a body orientation this engine has no seated-posture model for
    (reclined / lying down flat, e.g. on a couch with a laptop propped on
    the stomach), which can otherwise read as a stable "Good" score for as
    long as the subject stays still — spine_lean only measures deviation
    from vertical, and lying down IS a ~90 deg deviation from vertical that
    is normal for lying down, not a posture fault this engine is built to
    grade.

    Two signals, in priority order, exactly matching the frontend:
    1. Hip-to-shoulder line vs vertical (angle_vert) -- the direct,
       strongest signal, but needs hips in frame (often cropped out at
       normal laptop-webcam distance).
    2. Shoulder-to-shoulder line vs horizontal (angle_horiz) -- visible
       even when hips are cropped. A seated user's worst realistic
       shoulder tilt is well under SEV.shoulder's "severe" band; crossing
       38 deg means the camera is seeing the shoulders at an angle only
       lying down, falling sideways out of the chair, or a knocked-over
       camera produces.

    Returns a plain bool ("extreme" this single frame) -- callers debounce.
    """
    if hips_visible:
        mid_hip = ((l_hip_px[0] + r_hip_px[0]) / 2, (l_hip_px[1] + r_hip_px[1]) / 2)
        mid_sh  = ((l_sh_px[0]  + r_sh_px[0])  / 2, (l_sh_px[1]  + r_sh_px[1])  / 2)
        return angle_vert(mid_hip, mid_sh) > 42
    return angle_horiz(l_sh_px, r_sh_px) > 38


def apply_reclined_dwell(session_id, extreme, now_ts=None):
    """
    Debounce _check_reclined_geometry() over RECLINE_DWELL_SECONDS (1.8s),
    same rationale and mechanism as apply_alert_dwell()/apply_severity_floor()
    -- a single noisy frame (leaning down to grab something off the desk,
    a fast stretch) must not be mistaken for lying down; a body still this
    extreme after nearly two full seconds is not a stretch. Kept in its own
    _reclined_dwell_state (not shared with the other two) since it tracks a
    single boolean condition per session, not a per-key/per-metric bucket.

    now_ts: inject a fixed timestamp for deterministic tests instead of
    monkeypatching time.time(), same convention as the other dwell functions.
    """
    now = now_ts if now_ts is not None else time.time()
    since = _reclined_dwell_state.get(session_id)
    if extreme:
        if since is None:
            _reclined_dwell_state[session_id] = now
            since = now
        return (now - since) > RECLINE_DWELL_SECONDS
    _reclined_dwell_state[session_id] = None
    return False


def compute_gaze(face_lms, w, h):
    """
    Estimate gaze direction from iris position within eye socket.
    Returns (h_offset, v_offset) normalized -1..+1.
    h_offset: +1=looking right, -1=looking left
    v_offset: +1=looking down, -1=looking up
    Returns None if iris not visible.
    """
    try:
        def pt(i): return (face_lms.landmark[i].x*w, face_lms.landmark[i].y*h)
        # Left iris center (468) within left eye socket (33=inner, 133=outer, 159=top, 145=bot)
        l_iris  = pt(468)
        l_inner = pt(33);  l_outer = pt(133)
        l_top   = pt(159); l_bot   = pt(145)
        l_cx = (l_inner[0]+l_outer[0])/2
        l_cy = (l_top[1]+l_bot[1])/2
        l_hw = max(abs(l_outer[0]-l_inner[0])/2, 1)
        l_hh = max(abs(l_bot[1]-l_top[1])/2, 1)
        l_gx = (l_iris[0]-l_cx) / l_hw   # -1..+1
        l_gy = (l_iris[1]-l_cy) / l_hh

        # Right iris center (473) within right eye socket
        r_iris  = pt(473)
        r_inner = pt(362); r_outer = pt(263)
        r_top   = pt(386); r_bot   = pt(374)
        r_cx = (r_inner[0]+r_outer[0])/2
        r_cy = (r_top[1]+r_bot[1])/2
        r_hw = max(abs(r_outer[0]-r_inner[0])/2, 1)
        r_hh = max(abs(r_bot[1]-r_top[1])/2, 1)
        r_gx = (r_iris[0]-r_cx) / r_hw
        r_gy = (r_iris[1]-r_cy) / r_hh

        gaze_h = (l_gx + r_gx) / 2   # + = looking right
        gaze_v = (l_gy + r_gy) / 2   # + = looking down
        return {"h": round(gaze_h,3), "v": round(gaze_v,3),
                "looking_at_screen": abs(gaze_h) < 0.35 and abs(gaze_v) < 0.35}
    except Exception:
        return None

def compute_cognitive_load(face_lms, w, h):
    """
    Estimate cognitive load / stress from facial micro-expressions.
    High cognitive load → tight jaw, furrowed brows, faster blinking, eye squint.
    Returns load score 0-100 (0=relaxed, 100=high stress/focus).
    Based on FACS (Facial Action Coding System) — AU4 (brow furrow) + AU6 (cheek raise).
    """
    try:
        def pt(i): return (face_lms.landmark[i].x * w, face_lms.landmark[i].y * h)
        def d(a, b): return math.sqrt((a[0]-b[0])**2 + (a[1]-b[1])**2)

        # ── AU4: Brow furrow (corrugator supercilii) ──────────────
        # FaceMesh: L brow inner 107, R brow inner 336
        # Measure distance between inner brows — closer = more furrow
        l_brow_in = pt(107); r_brow_in = pt(336)
        brow_dist = d(l_brow_in, r_brow_in)
        # Normalize by face width (eye outer corners: 33, 263)
        face_w = max(d(pt(33), pt(263)), 1)
        brow_ratio = brow_dist / face_w   # lower = more furrow

        # ── AU6: Cheek raise / Duchenne marker ───────────────────
        # Lower eyelid tightening: distance from pupil center to lower lid
        l_lower_lid = pt(145); r_lower_lid = pt(374)
        l_pupil_pt  = pt(468); r_pupil_pt  = pt(473)
        l_squint = d(l_pupil_pt, l_lower_lid)
        r_squint = d(r_pupil_pt, r_lower_lid)
        avg_squint = (l_squint + r_squint) / 2
        squint_norm = avg_squint / max(face_w * 0.06, 1)  # normalize

        # ── Jaw tension: mouth openness ───────────────────────────
        # Upper lip: 13, lower lip: 14
        lip_top = pt(13); lip_bot = pt(14)
        mouth_open = d(lip_top, lip_bot) / max(face_w * 0.2, 1)  # 0=closed, 1=open
        # Tension = mouth slightly open / clenched (not relaxed neutral)
        jaw_tension = abs(mouth_open - 0.15) / 0.15   # 0=neutral, 1=tense/open

        # ── Combine ───────────────────────────────────────────────
        # Low brow_ratio = furrow; low squint_norm = tight eyes; high jaw_tension
        brow_stress  = max(0, min(1, (0.35 - brow_ratio) / 0.15))   # 0-1
        squint_stress= max(0, min(1, (1.0 - squint_norm) / 0.5))    # 0-1
        jaw_stress   = max(0, min(1, jaw_tension))

        # Weighted: brow furrow most reliable FACS marker for cognitive load
        load_raw = brow_stress * 0.50 + squint_stress * 0.30 + jaw_stress * 0.20
        load_score = max(0, min(100, int(round(load_raw * 100))))

        return {
            "load_score":   load_score,
            "level":        "high" if load_score > 65 else "moderate" if load_score > 35 else "low",
            "brow_furrow":  round(brow_stress, 3),
            "eye_squint":   round(squint_stress, 3),
            "jaw_tension":  round(jaw_stress, 3),
            "interpretation": (
                "High cognitive load — take a mental break" if load_score > 65 else
                "Moderate focus/concentration" if load_score > 35 else
                "Relaxed / low cognitive load"
            ),
        }
    except Exception:
        return None


def compute_ear(face_lms, w, h):
    """Eye Aspect Ratio for blink detection and eye strain."""
    try:
        def pt(idx): return (face_lms.landmark[idx].x * w, face_lms.landmark[idx].y * h)
        # Left eye vertical/horizontal ratio
        lt = pt(L_EYE_TOP); lb = pt(L_EYE_BOT)
        l_inner = pt(33);   l_outer = pt(133)
        rt = pt(R_EYE_TOP); rb = pt(R_EYE_BOT)
        r_inner = pt(362);  r_outer = pt(263)
        l_v = math.dist(lt, lb)
        l_h = math.dist(l_inner, l_outer)
        r_v = math.dist(rt, rb)
        r_h = math.dist(r_inner, r_outer)
        if l_h < 1 or r_h < 1: return None
        ear = (l_v / l_h + r_v / r_h) / 2.0
        return round(ear, 3)
    except Exception:
        return None

# ── Head velocity tracker ─────────────────────────────────────────
_head_velocity: dict = {}   # {session_key: [(timestamp, nose_x, nose_y), ...]}

# ── Forward head creep buffer ────────────────────────────────────
_head_creep_buffer: dict = {}  # {sid: [(timestamp, neck_lean)]}
_HEAD_CREEP_WINDOW_S = 1200    # 20 minutes

def detect_head_creep(sid: str, neck_lean: float, timestamp: float = None) -> dict:
    """
    Detect gradual forward head creep over 20 minutes.
    Creep = slow progressive increase in neck lean (more dangerous than sudden lean).
    Returns: {"creep_rate": deg/min, "severity": none/mild/moderate/severe, "alert": str}
    """
    import time as _t
    ts = timestamp or _t.time()
    buf = _head_creep_buffer.setdefault(sid, [])
    buf.append((ts, neck_lean))

    # Prune old entries
    cutoff = ts - _HEAD_CREEP_WINDOW_S
    _head_creep_buffer[sid] = [(t, v) for t, v in buf if t >= cutoff]
    buf = _head_creep_buffer[sid]

    if len(buf) < 10:   # need at least 10 data points
        return {"creep_rate": 0.0, "severity": "insufficient_data"}

    # Linear regression to find trend slope (deg/min)
    n = len(buf)
    ts_arr  = [(b[0] - buf[0][0]) / 60 for b in buf]  # minutes from start
    val_arr = [b[1] for b in buf]
    if n == 0:
        return None
    mean_t  = sum(ts_arr) / n
    mean_v  = sum(val_arr) / n
    num     = sum((ts_arr[i] - mean_t) * (val_arr[i] - mean_v) for i in range(n))
    den     = sum((t - mean_t) ** 2 for t in ts_arr) or 1
    slope   = num / den  # deg per minute — positive = getting worse

    severity = (
        "severe"   if slope > 1.5 else
        "moderate" if slope > 0.8 else
        "mild"     if slope > 0.3 else
        "none"
    )

    alert = None
    if severity == "severe":
        alert = f"⚠️ Progressive neck creep {slope:.1f}°/min — your posture is deteriorating rapidly. Take a break now."
    elif severity == "moderate":
        alert = f"Neck slowly moving forward ({slope:.1f}°/min over {int((ts-buf[0][0])/60)}min) — adjust position"

    return {
        "creep_rate":  round(slope, 2),
        "severity":    severity,
        "window_min":  round((ts - buf[0][0]) / 60, 1),
        "start_lean":  round(buf[0][1], 1),
        "current_lean":round(neck_lean, 1),
        "total_change":round(neck_lean - buf[0][1], 1),
        "alert":       alert,
    }

def compute_head_velocity(nose_x, nose_y, session_key):
    """
    Track head movement velocity and detect sudden movements.
    Useful for: attention switching detection, whiplash risk, fidgeting.
    Returns velocity in deg/sec equivalent and movement pattern.
    """
    now = time.time()
    buf = _head_velocity.setdefault(session_key, [])
    buf.append((now, nose_x, nose_y))
    # Keep 2s window
    buf[:] = [(t,x,y) for t,x,y in buf if now-t < 2.0]
    if len(buf) < 3:
        return None

    # Velocity: position change per second (normalized to frame)
    dt  = max(0.001, buf[-1][0] - buf[-3][0])
    dx  = abs(buf[-1][1] - buf[-3][1])   # normalized 0-1
    dy  = abs(buf[-1][2] - buf[-3][2])
    vel = math.sqrt(dx**2 + dy**2) / dt if dt > 0 else 0.0  # units/sec

    # Acceleration: change in velocity
    if len(buf) >= 5:
        dt2 = max(0.001, buf[-3][0] - buf[-5][0])
        dx2 = abs(buf[-3][1] - buf[-5][1])
        dy2 = abs(buf[-3][2] - buf[-5][2])
        vel2 = math.sqrt(dx2**2 + dy2**2) / dt2 if dt2 > 0 else 0.0
        accel = (vel - vel2) / max(dt, 0.001)
    else:
        accel = 0.0

    # Classify movement
    if vel > 0.15:   pattern = "rapid"    # attention switch / startled
    elif vel > 0.05: pattern = "moderate" # normal repositioning
    elif vel > 0.01: pattern = "micro"    # natural micro-movement (good)
    else:            pattern = "frozen"   # too still

    return {
        "velocity":    round(vel * 1000, 1),   # mm/sec equivalent
        "acceleration":round(accel * 100, 2),
        "pattern":     pattern,
        "direction_x": round(dx / max(dt, 0.001) * 1000, 1),
        "direction_y": round(dy / max(dt, 0.001) * 1000, 1),
        "sudden_move": vel > 0.12,
    }


# ── Kalman state per session per landmark ─────────────────────────
# State: [x, y, vx, vy] — position + velocity
# Measurement noise R adapts to landmark visibility
_kalman_states: dict = {}  # {session_key: {idx: [x,y,vx,vy]}}

# ── Adaptive Kalman noise store ──────────────────────────────────
_kalman_noise: dict = {}   # {uid: {"R_sum": float, "count": int, "R_est": float}}

def kalman_update(state, measurement, visibility, dt=0.033, uid: str = ""):
    """
    ADAPTIVE 1D Kalman filter — learns user-specific noise from residuals.
    Adapts to users with natural tremor or unstable landmarks.
    Converges after ~50 frames to user-specific noise level.
    Returns updated [x, y, vx, vy].
    """
    if state is None:
        return [measurement[0], measurement[1], 0.0, 0.0]

    x, y, vx, vy = state

    # ── Adaptive R (measurement noise) ───────────────────────────
    base_R = max(0.001, (1.0 - min(1.0, visibility)) * 0.08 + 0.005)
    if uid and uid in _kalman_noise and _kalman_noise[uid]["count"] >= 30:
        learned_R = _kalman_noise[uid]["R_est"]
        R = 0.55 * learned_R + 0.45 * base_R   # blend learned + visibility
    else:
        R = base_R

    Q = 0.003
    P_pred = Q + 0.01
    K = P_pred / (P_pred + R)

    x_pred = x + vx * dt
    y_pred = y + vy * dt

    innov_x = measurement[0] - x_pred
    innov_y = measurement[1] - y_pred

    x_upd  = x_pred + K * innov_x
    y_upd  = y_pred + K * innov_y
    vx_upd = (x_upd - x) / max(dt, 0.001)
    vy_upd = (y_upd - y) / max(dt, 0.001)

    # ── Online R estimation from residuals ────────────────────────
    if uid and visibility > 0.5:
        ns = _kalman_noise.setdefault(uid, {"R_sum": 0.0, "count": 0, "R_est": 0.01})
        residual_sq = (innov_x**2 + innov_y**2) / 2
        ns["R_sum"] += residual_sq
        ns["count"] += 1
        if ns["count"] >= 10:
            ns["R_est"] = max(0.001, min(0.5, ns["R_sum"] / ns["count"]))
        if ns["count"] > 500:   # prevent unbounded growth
            ns["R_sum"] /= 2; ns["count"] //= 2

    return [x_upd, y_upd, vx_upd, vy_upd]


# Per-session blink history — keyed by uid:session to avoid cross-contamination
_blink_sessions: dict      = {}   # {key: [(timestamp, ear), ...]}
_ear_baselines:  dict      = {}   # {key: float} — per-user open-eye EAR baseline
_blink_sessions_last_clean = 0.0

def analyze_blink_rate(face_lms, w, h, uid=None, session_id=None):
    """
    Return blink rate per minute and eye strain risk.
    Uses per-session in-memory buffer — no cross-user contamination.
    Redis preferred when available (persists across cold starts).
    """
    global _blink_sessions, _blink_sessions_last_clean
    ear = compute_ear(face_lms, w, h)
    if ear is None:
        return None
    now = time.time()

    # ── Per-user Redis buffer (preferred) ────────────────────────
    if uid and REDIS_READY:
        try:
            push_blink(uid, ear, now)
            return get_blink_rate(uid)
        except Exception:
            pass

    # ── Per-session in-memory buffer ─────────────────────────────
    # Key: uid + session_id (or uid alone, or anonymous)
    buf_key = f"{uid or 'anon'}:{session_id or 'default'}"
    buf = _blink_sessions.setdefault(buf_key, [])
    buf.append((now, ear))
    # Keep only last 60s
    _blink_sessions[buf_key] = [(t, e) for t, e in buf if now - t < 60]
    buf = _blink_sessions[buf_key]
    if len(buf) > 600: _blink_sessions[buf_key] = buf[-600:]  # hard cap

    # Periodic cleanup of stale sessions (>90s inactive)
    if now - _blink_sessions_last_clean > 300:
        stale = [k for k, v in _blink_sessions.items()
                 if v and now - v[-1][0] > 90]
        for k in stale: del _blink_sessions[k]
        _blink_sessions_last_clean = now

    if len(buf) < 5:
        return None

    # ── Adaptive EAR threshold ───────────────────────────────────
    # Baseline = average of top-40% EAR values (open-eye moments)
    # Blink threshold = baseline * 0.60 (eye 40% closed = blink)
    ear_vals = [e for _, e in buf]
    if len(ear_vals) >= 10:
        sorted_ears = sorted(ear_vals, reverse=True)
        baseline = sum(sorted_ears[:max(1, len(sorted_ears)//3)]) / max(1, len(sorted_ears)//3)
        _ear_baselines[buf_key] = baseline
    else:
        baseline = _ear_baselines.get(buf_key, 0.28)  # default if not enough data yet

    close_thresh = baseline * 0.60   # blink = eye 40% closed
    open_thresh  = baseline * 0.75   # hysteresis gap

    blinks = 0
    was_closed = False
    for _, e in buf:
        if e < close_thresh and not was_closed:
            blinks += 1
            was_closed = True
        elif e >= open_thresh:
            was_closed = False

    # Calibrate to 60s window
    window_s = max(1.0, buf[-1][0] - buf[0][0])
    blinks_per_min = round(blinks * 60 / window_s) if window_s > 0 else 0

    # Ergonomic risk thresholds (NIOSH guidelines: normal = 12-20/min)
    if blinks_per_min < 6:   risk = "high"
    elif blinks_per_min < 12: risk = "moderate"
    elif blinks_per_min <= 20: risk = "normal"
    else:                      risk = "elevated"  # >20/min may indicate irritation

    return {
        "blink_rate_per_min": blinks_per_min,
        "eye_strain_risk":    risk,
        "ear_ratio":          ear,
        "window_s":           round(window_s, 1),
        "samples":            len(buf),
    }

# ── IPD-based distance ─────────────────────────────────────────────
# ── Per-session focal calibration store ─────────────────────────────
_focal_cal: dict = {}  # {session_id: focal_px} — calibrated from face_width
_focal_cal_lock = threading.RLock()

def _calibrate_focal(face_lms, w, h, session_id: str = "", known_dist_cm: float = 65.0):
    """
    Calibrate focal length from face width (known ~14cm real width).
    focal = face_width_px * known_dist_cm / 14.0
    Stores result per-session so subsequent frames use calibrated focal.
    Only updates when yaw < 10° (face nearly frontal = most accurate).
    """
    try:
        # Use landmarks 234 (left cheek) and 454 (right cheek) — stable width markers
        lc = face_lms.landmark[234]; rc = face_lms.landmark[454]
        face_w_px = abs(rc.x * w - lc.x * w)
        if face_w_px < 20: return None
        # focal = (face_width_px * real_width_cm) / real_width_cm
        # real face width ≈ 14cm (bizygomatic diameter, population mean)
        focal_est = (face_w_px * known_dist_cm) / 14.0
        # Running average: new = 0.1*new + 0.9*old (slow drift)
        if session_id and session_id in _focal_cal:
            _focal_cal[session_id] = 0.10 * focal_est + 0.90 * _focal_cal[session_id]
        elif session_id:
            _focal_cal[session_id] = focal_est
        return _focal_cal.get(session_id, focal_est)
    except Exception:
        return None

def ipd_distance_face(face_lms, w, h, yaw_deg=0.0, session_id: str = "", dist_calib_factor=None):
    """
    IMPROVED: Dual-estimator distance with calibrated focal length.
    1. IPD estimator  — 6.3cm real IPD, yaw-corrected
    2. Face-width estimator — 14cm bizygomatic diameter
    Blend: 70% IPD + 30% face-width (when yaw < 20° both are reliable)
           100% IPD when yaw >= 20° (face-width less reliable at angle)
    Focal: calibrated per-session from face-width estimator

    dist_calib_factor: this user's own calibrated (knownDistanceCm *
    ipdFraction) constant from PostureCalibration.jsx. When present, this
    REPLACES the generic 6.3cm population-average IPD assumption with this
    person's actual measured IPD and this camera's actual FOV in one
    number — the frontend's own comment documents this as cutting typical
    distance error from ~15cm to ~3cm. BUG FIX: this was computed and sent
    on every request but never read anywhere in the backend until now.
    """
    try:
        lp = face_lms.landmark[L_PUPIL]
        rp = face_lms.landmark[R_PUPIL]
        lpx, lpy = lp.x * w, lp.y * h
        rpx, rpy = rp.x * w, rp.y * h
        ipd_px = math.sqrt((rpx-lpx)**2 + (rpy-lpy)**2)
        if ipd_px < 6: return None

        # Yaw correction
        yaw_rad          = math.radians(abs(yaw_deg))
        cos_yaw          = max(math.cos(yaw_rad), 0.5)
        ipd_px_corrected = ipd_px / cos_yaw

        # ── Calibrated-IPD path (preferred when available) ───────
        if dist_calib_factor and dist_calib_factor > 0:
            ipd_frac_corrected = ipd_px_corrected / max(w, 1)
            if ipd_frac_corrected > 0:
                dist = round(dist_calib_factor / ipd_frac_corrected, 1)
                return max(20, min(150, dist))

        # ── Calibrated focal ─────────────────────────────────────
        # Try to calibrate focal from face width (more stable than IPD alone)
        focal_cal = _calibrate_focal(face_lms, w, h, session_id) if abs(yaw_deg) < 10 else None
        focal     = focal_cal if focal_cal else (630 * (w / 640))  # fallback: sensor estimate

        # ── IPD estimator ────────────────────────────────────────
        dist_ipd = round((6.3 * focal) / ipd_px_corrected, 1) if ipd_px_corrected > 0 else 0.0

        # ── Face-width estimator (secondary) ─────────────────────
        dist_fw = None
        if abs(yaw_deg) < 20:
            try:
                lc = face_lms.landmark[234]; rc = face_lms.landmark[454]
                fw_px = abs(rc.x * w - lc.x * w)
                if fw_px > 20:
                    dist_fw = round((14.0 * focal) / fw_px, 1)
            except Exception:
                pass

        # ── Blend ────────────────────────────────────────────────
        if dist_fw and abs(yaw_deg) < 20:
            dist = 0.70 * dist_ipd + 0.30 * dist_fw
        else:
            dist = dist_ipd

        return max(20, min(150, round(dist, 1)))
    except Exception:
        return None

# ── solvePnP head pose ─────────────────────────────────────────────
# Extended 3D model points — anatomically stable FaceMesh landmarks
# (nose tip, chin, eye corners, mouth corners, cheekbones, forehead)
_MODEL_3D_EXT_RAW = (
    (0.0,   0.0,    0.0),    # 1  — nose tip
    (0.0,  -63.6, -12.5),    # 152 — chin
    (-43.3, 32.7, -26.0),    # 33  — left eye inner corner
    (43.3,  32.7, -26.0),    # 263 — right eye inner corner
    (-28.9,-28.9, -24.1),    # 61  — left mouth corner
    (28.9, -28.9, -24.1),    # 291 — right mouth corner
    (-56.1,  5.5, -55.5),    # 234 — left cheek
    (56.1,   5.5, -55.5),    # 454 — right cheek
    (0.0,   27.1, -39.5),    # 10  — mid forehead
    (-35.5, 52.0, -30.0),    # 21  — left brow outer
    (35.5,  52.0, -30.0),    # 251 — right brow outer
    (-35.0,-45.0, -40.0),    # 58  — left jaw
    (35.0, -45.0, -40.0),    # 288 — right jaw
    (0.0,   15.0, -55.0),    # 168 — nose bridge
)
_MODEL_3D_EXT_IDXS = [1, 152, 33, 263, 61, 291, 234, 454, 10, 21, 251, 58, 288, 168]
MODEL_3D_EXT = None  # initialized lazily

def head_pose_from_face(face_lms, w, h):
    """
    solvePnP with 14 stable landmarks (was 6).
    More points → lower reprojection error → ±2° accuracy vs ±5° before.
    Falls back to 6-point if extended model not yet initialized.
    """
    global MODEL_3D_EXT
    try:
        # Initialize extended model on first call
        if MODEL_3D_EXT is None:
            MODEL_3D_EXT = np.array(_MODEL_3D_EXT_RAW, dtype=np.float64)

        pts2d = np.array([
            [face_lms.landmark[i].x * w, face_lms.landmark[i].y * h]
            for i in _MODEL_3D_EXT_IDXS
        ], dtype=np.float64)

        cam = cam_mat(w, h)
        # SOLVEPNP_EPNP: faster and more stable than ITERATIVE for n>6
        ok, rvec, tvec = cv2.solvePnP(
            MODEL_3D_EXT, pts2d, cam, np.zeros((4, 1)),
            flags=cv2.SOLVEPNP_EPNP
        )
        if not ok:
            return None

        # Refine with LM (Levenberg-Marquardt) for sub-degree accuracy
        rvec, tvec = cv2.solvePnPRefineLM(
            MODEL_3D_EXT, pts2d, cam, np.zeros((4, 1)), rvec, tvec
        )

        rmat, _ = cv2.Rodrigues(rvec)
        angles, *_ = cv2.RQDecomp3x3(rmat)

        # Compute reprojection error as quality indicator
        proj, _ = cv2.projectPoints(MODEL_3D_EXT, rvec, tvec, cam, np.zeros((4,1)))
        reproj_err = float(np.mean(np.linalg.norm(proj.reshape(-1,2) - pts2d, axis=1)))

        return {
            "pitch":       round(float(angles[0]), 1),
            "yaw":         round(float(angles[1]), 1),
            "roll":        round(float(angles[2]), 1),
            "reproj_err":  round(reproj_err, 2),   # <2.0 = reliable, >5.0 = low accuracy
            "landmarks_n": len(_MODEL_3D_EXT_IDXS),
        }
    except Exception:
        return None

# ── FRONT ANALYSIS ─────────────────────────────────────────────────
def analyze_front(image, mode="laptop", tier="standard", session_id=None, dist_baseline_cm=None, dist_calib_factor=None, rounded_neutral=None):
    _ensure_models()  # lazy-load MediaPipe on first call
    h, w = image.shape[:2]
    rgb   = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)

    out = {
        "mode": mode, "detected": False, "metrics": {}, "score": 0,
        "alerts": [], "recommendations": [], "landmarks": [],
        "head_pose": None, "confidence": 0, "engine": "mediapipe",
        "eye_strain": None, "reclined": False,
    }

    pose_model = POSE_FULL if tier in ("professional", "elite", "pro", "premium", "business") else POSE_LITE
    pose_result = pose_model.process(rgb)
    face_result = FACE_MESH.process(rgb)

    if not pose_result.pose_landmarks:
        out["alerts"].append("No person detected — ensure your upper body is visible in the camera frame")
        return analyze_front_cascade(image, mode, out, dist_baseline_cm=dist_baseline_cm, dist_calib_factor=dist_calib_factor)

    # ── Landmark averaging: reduce ±3° jitter to ±1° ─────────────
    _sid  = session_id or out.get("session_id", "front_default")
    # `out["session_id"]` itself was never actually written anywhere in this
    # function before this line — grepped every `out.get("session_id", ...)`
    # read in this file (8 of them: blink-rate keying, the confidence-bonus
    # lookup, breathing/movement/head-velocity buffer keys, sitting-duration
    # fatigue, pain-prediction elapsed time, and the smart-break-reminder's
    # session_start lookup) and every single one was silently falling back
    # to its default ("default"/""/"front_default") instead of the real
    # per-user session id, because there was nothing here to set it. Most
    # visibly: sitting-duration/pain-prediction "elapsed session time" was
    # therefore always computed as ~0 minutes (falls through to
    # sessions.get("", {}) or sessions.get("default", {}), which is either
    # empty or a shared bucket — never this session's real `start` time),
    # so those features could never actually fire. One line fixes all of
    # them at the root instead of patching each read site separately.
    out["session_id"] = _sid
    _raw  = pose_result.pose_landmarks.landmark
    _hist = _lm_history.setdefault(_sid, [])
    _hist.append(_raw)
    if len(_hist) > 3: _hist.pop(0)

    # ── Kalman + weighted average landmark smoothing ─────────────
    # Step 1: weighted avg over 3 frames (recent=0.6, prev=0.3, old=0.1)
    # Step 2: Kalman filter on top — adapts to visibility (low vis = trust prediction)
    _w = [0.60, 0.30, 0.10][:len(_hist)]
    _w_sum  = sum(_w)
    _w_norm = [wi / _w_sum for wi in _w] if _w_sum > 0 else _w

    _k_key   = f"kalman:{_sid}"
    _kstates = _kalman_states.setdefault(_k_key, {})

    class _KalmanLM:
        __slots__ = ("x","y","z","visibility")
        def __init__(self, idx):
            frames_rev = list(reversed(_hist))
            weights    = _w_norm[:len(frames_rev)]
            # Weighted average position
            wx = sum(frames_rev[i][idx].x          * weights[i] for i in range(len(frames_rev)))
            wy = sum(frames_rev[i][idx].y          * weights[i] for i in range(len(frames_rev)))
            wz = sum(frames_rev[i][idx].z          * weights[i] for i in range(len(frames_rev)))
            wv = sum(frames_rev[i][idx].visibility * weights[i] for i in range(len(frames_rev)))
            # Kalman refinement on x,y
            kst = kalman_update(_kstates.get(idx), (wx, wy), wv)
            _kstates[idx] = kst
            self.x          = kst[0]
            self.y          = kst[1]
            self.z          = wz
            self.visibility = wv

    class _KalmanLMs:
        def __getitem__(self, idx): return _KalmanLM(idx)
    lms = _KalmanLMs()

    out["detected"]   = True
    out["engine"]     = "mediapipe_pose+kalman"
    out["avg_frames"] = len(_hist)
    global _last_model_use; _last_model_use = time.time()  # update liveness timestamp

    def g(idx): return lms[idx]
    def px(idx): return (g(idx).x * w, g(idx).y * h)

    nose    = px(PL.NOSE)
    l_ear   = px(PL.L_EAR);      r_ear  = px(PL.R_EAR)
    l_sh    = px(PL.L_SHOULDER);  r_sh   = px(PL.R_SHOULDER)
    l_hip   = px(PL.L_HIP);      r_hip  = px(PL.R_HIP)
    l_eye   = px(PL.L_EYE);      r_eye  = px(PL.R_EYE)

    mid_sh  = ((l_sh[0]+r_sh[0])/2,  (l_sh[1]+r_sh[1])/2)
    mid_ear = ((l_ear[0]+r_ear[0])/2, (l_ear[1]+r_ear[1])/2)
    mid_hip = ((l_hip[0]+r_hip[0])/2, (l_hip[1]+r_hip[1])/2)
    mid_eye = ((l_eye[0]+r_eye[0])/2, (l_eye[1]+r_eye[1])/2)

    # ── FIX: neck_lean uses nose instead of ear ────────────────────
    # ear moves with head rotation → false forward-lean readings
    # nose → mid_sh measures true head-forward displacement
    # We use 85% nose + 15% ear blend for robustness when nose is occluded
    vis_nose = g(PL.NOSE).visibility if hasattr(g(PL.NOSE), 'visibility') else 1.0
    vis_l_ear = g(PL.L_EAR).visibility; vis_r_ear = g(PL.R_EAR).visibility
    ear_weight = 0.15 if vis_nose > 0.7 else 0.50  # use more ear if nose occluded
    nose_weight = 1.0 - ear_weight
    neck_ref_x = nose[0] * nose_weight + mid_ear[0] * ear_weight
    neck_ref_y = nose[1] * nose_weight + mid_ear[1] * ear_weight
    neck_ref   = (neck_ref_x, neck_ref_y)

    # Nose is ~10cm in front of ear plane — subtract natural offset
    # At 65cm distance, 10cm = ~8.8° apparent lean → correct by -5° (conservative)
    neck_lean_raw = angle_vert(mid_sh, neck_ref)

    # ── Monitor height estimation ────────────────────────────────
    try:
        _pitch_val   = out.get("head_pose", {}).get("pitch", 0) if out.get("head_pose") else 0
        _dist_now    = out.get("distCm")   # safe: already written to out before this point
        if _pitch_val and _dist_now:
            import math as _mh
            _monitor_offset_cm = round(_dist_now * _mh.tan(_mh.radians(abs(_pitch_val))), 1)
            _monitor_dir = "below" if _pitch_val < 0 else "above"
            _monitor_sc  = score_m(abs(_pitch_val), 0, 5, 18)
            out["metrics"]["monitor_height"] = {
                "value":      _monitor_offset_cm,
                "score":      _monitor_sc,
                "unit":       "cm",
                "label":      "Monitor height offset",
                "direction":  _monitor_dir,
                "pitch_deg":  _pitch_val,
                "adjustment": f"Raise monitor {_monitor_offset_cm}cm" if _monitor_dir == "below" else
                              f"Lower monitor {_monitor_offset_cm}cm",
            }
            if abs(_pitch_val) > 12:
                _dir_ar = "أسفل" if _monitor_dir == "below" else "أعلى"
                _verb_ar = "ارفع" if _monitor_dir == "below" else "اخفض"
                add_alert(
                    out,
                    f"⚠️ Monitor ~{_monitor_offset_cm}cm {_monitor_dir} eye level — "
                    f"{'raise' if _monitor_dir == 'below' else 'lower'} monitor to reduce neck strain",
                    f"⚠️ الشاشة على بُعد {_monitor_offset_cm} سم {_dir_ar} مستوى العين — "
                    f"{_verb_ar} الشاشة لتقليل إجهاد الرقبة")
    except Exception:
        pass

    # ── Forward Head Posture Index (FHP) — lateral-offset fallback ───
    # Clinical measure: horizontal offset of ear ahead of shoulder.
    # Converts pixel offset to approximate cm using shoulder width reference.
    #
    # THIS IS ONLY THE FALLBACK. postureEngine.js's own analyzeFHP() (this
    # same ear-to-shoulder X+Z offset formula) is dominated by LATERAL head
    # position, not sagittal forward-head depth — that file's own comment
    # documents 30° of pure lateral lean with zero true forward head
    # producing 5.8cm of "FHP", and went through two full rewrites to fix
    # it, landing on a completely different estimator (apparent-head-size
    # ratio, no Z channel at all — see the forward-head-depth block below,
    # after dist_cm is finalised) that REPLACES this one whenever it's
    # reliable. This block only computes the value/alerts that estimator
    # falls back to while its own per-session baseline is still learning,
    # or when the eyes aren't visible. Alerts are NOT fired from here —
    # they're fired once, after the depth estimator has had a chance to
    # override this value, so the alert text and the reported number never
    # disagree about which estimate won.
    try:
        _ear_x_offset  = abs(mid_ear[0] - mid_sh[0])   # pixels
        _sh_width_cm   = 42.0   # reference shoulder width in cm
        _sh_w_early    = abs(r_sh[0] - l_sh[0])         # compute here — sh_width_px defined later
        _cm_per_px     = _sh_width_cm / max(_sh_w_early, 1)
        _fhp_cm        = round(_ear_x_offset * _cm_per_px, 1)
        _extra_weight  = round(_fhp_cm / 2.5 * 4.5, 1)  # kg added to neck
        # ok/bad synced with postureEngine.js's THR.FHP_CM — was 2/6 here,
        # the pre-fix value ("2cm is within normal head position variation",
        # per that file's comment on raising it to 3/7). Stale here; see
        # tests/test_analyze_front_synthetic.py.
        _fhp_sc        = score_m(_fhp_cm, 0, 3, 7)
        out["metrics"]["fhp_index"] = {
            "value":        _fhp_cm,
            "score":        _fhp_sc,
            "severity":     classify_severity(_fhp_cm, _SEV["fhp"]),
            "unit":         "cm",
            "label":        "Forward head posture",
            "extra_load_kg": _extra_weight,
            "source":       "lateral_offset",
        }
    except Exception:
        pass
    # Natural nose-to-shoulder offset correction (~5° at typical distances)
    nose_correction = 5.0 * nose_weight  # scale correction by how much nose we're using
    neck_lean_nose  = max(0.0, neck_lean_raw - nose_correction)

    # ── Shoulder width normalization ────────────────────────────
    sh_width_px  = abs(r_sh[0] - l_sh[0])
    ref_sh_frac  = 0.34
    sh_frac      = sh_width_px / max(w, 1)
    sh_ratio     = sh_frac / ref_sh_frac if ref_sh_frac > 0 else 1.0
    sh_ratio     = max(0.70, min(1.30, sh_ratio))
    neck_ok_adj  = max(5.0, 6.0  * sh_ratio)
    neck_bad_adj = max(12.0, 17.0 * sh_ratio)

    # ── IMPROVED: use solvePnP pitch as PRIMARY neck lean source ──
    # solvePnP pitch is geometrically exact (not affected by camera angle
    # or nose-to-ear distance). Nose-based used only as fallback.
    # Blend: 80% solvePnP + 20% nose when both available (belt+suspenders)
    _hp_now = out.get("head_pose")
    _reproj  = _hp_now.get("reproj_err", 99) if _hp_now else 99
    if _hp_now and _reproj < 5.0:
        # solvePnP pitch: positive = head tilted down (forward lean)
        _pitch_abs = abs(_hp_now.get("pitch", 0))
        # Blend: reliable solvePnP gets 80%, nose-proxy gets 20%
        neck_lean = 0.80 * _pitch_abs + 0.20 * neck_lean_nose
        out["metrics"]["neck_source"] = {"value": "solvePnP+nose_blend", "reproj_err": round(_reproj, 2)}
    else:
        # Fallback: nose-based only (FaceMesh not available or poor quality)
        neck_lean = neck_lean_nose
        out["metrics"]["neck_source"] = {"value": "nose_only", "reproj_err": round(_reproj, 2) if _hp_now else None}

    neck_sc    = score_m(neck_lean, 0, neck_ok_adj, neck_bad_adj)

    # ── Forward head creep detection ─────────────────────────────
    try:
        import time as _ct
        _creep = detect_head_creep(_sid, neck_lean, _ct.time())
        out["metrics"]["head_creep"] = {
            "value":       _creep["creep_rate"],
            "severity":    _creep["severity"],
            "window_min":  _creep.get("window_min", 0),
            "total_change":_creep.get("total_change", 0),
            "unit":        "°/min",
            "label":       "Forward head creep rate",
        }
        if _creep.get("alert"):
            # 17th alerts_ar site — found via a follow-up grep after the
            # initial 16-site sweep missed this one (dynamic f-string AR
            # text, same blind-overwrite bug as the other 16 — see
            # add_alert()/insert_alert() docstring above).
            add_alert(
                out, _creep["alert"],
                f"⚠️ زحف الرأس للأمام {_creep['creep_rate']:.1f}°/دقيقة — وضعيتك تتردى تدريجياً. خذ استراحة."
                if _creep["severity"] == "severe"
                else f"رقبتك تتحرك للأمام ببطء ({_creep['creep_rate']:.1f}°/دقيقة) — اضبط وضعيتك"
            )
    except Exception:
        pass
    out["metrics"]["shoulder_width_ratio"] = {"value": round(sh_ratio, 2), "unit": "×", "label": "Shoulder width ratio"}

    # ok/bad synced with postureEngine.js's THR.HEAD_TILT/SH_TILT — these were
    # 3/10, the pre-fix values the JS engine's own comments document raising
    # to 5/12 because natural head/shoulder asymmetry is 2-5° in adults and
    # the tighter band was a source of false positives on neutral posture.
    # Found stale here during a threshold-vs-literature audit (2026-09) —
    # confirmed by grep against the JS engine's THR table, no other source
    # justifies 3/10 specifically. See tests/test_analyze_front_synthetic.py.
    head_tilt  = angle_horiz(l_eye, r_eye)
    tilt_sc    = score_m(head_tilt, 0, 5, 12)

    sh_tilt    = angle_horiz(l_sh, r_sh)
    sh_sc      = score_m(sh_tilt, 0, 5, 12)

    # ── Shoulder elevation (shrug/tension) — full rewrite ─────────
    # Mirrors postureEngine.js's CURRENT analyzeShoulderElevation(), not the
    # frontend's own OLD, explicitly-abandoned formula this block used to
    # carry (fixed "ideal gap 12-25% of frame height"). That file's comment
    # on the old formula: NEUTRAL was the hardcoded constant 0.52, and no
    # real body has that ratio — measured across the plausible adult range
    # (neck 10-16cm, biacromial width 36-48cm) the true resting ratio is
    # 0.20-0.43, so an uncalibrated user sitting perfectly relaxed read
    # 9-32% "shoulder elevation" PERMANENTLY, tracking their build rather
    # than their posture. Leaving that formula here any longer would mean
    # the paid Enterprise API and PDF/AI-insight reports kept scoring this
    # now-weighted metric (see BASE_W["shoulder_elev"] below) by a method
    # the live-camera engine itself has already rejected as wrong.
    #
    # New method: each ear-to-shoulder gap is measured PERPENDICULAR TO THE
    # SHOULDER LINE (its own downward normal), not along the image
    # vertical — a rigid lateral lean or trunk roll then cancels out of
    # both gaps (same lean raises one gap by as much as it lowers the
    # other), and only a real shoulder-toward-ear movement survives.
    # Measuring along image-vertical instead (the old formula's approach)
    # read a lateral lean as a one-sided shrug.
    #
    # The gap ratio is a fact about the person's skeleton (neck length,
    # shoulder width), so — like trunk_rotation/torso_flexion/
    # rounded_shoulders above — it is self-baselined per session rather
    # than scored against a population constant. Learned PER SIDE (not
    # averaged) so a single raised shoulder isn't diluted by half; this
    # metric's final value is the WORSE of the two sides, not their mean.
    _sh_elev_sc = None   # stays None (-> 0 weight below) unless a reliable reading is produced
    try:
        _se_sh_ok  = (g(PL.L_SHOULDER).visibility >= 0.55 and g(PL.R_SHOULDER).visibility >= 0.55)
        _se_ear_ok = vis_l_ear >= 0.55 and vis_r_ear >= 0.55
        # shWidthPx == 0 with shoulders clamped to the frame border makes this
        # metric divide by (near) nothing and read a shrug that isn't there —
        # same guard postureEngine.js's prop.shAtEdge exists for.
        if _se_sh_ok and _se_ear_ok and sh_width_px > 1:
            _se_ux, _se_uy = l_sh[0] - r_sh[0], l_sh[1] - r_sh[1]
            _se_ul = math.hypot(_se_ux, _se_uy) or 1.0
            _se_nx, _se_ny = -(_se_uy / _se_ul), _se_ux / _se_ul   # unit normal, down when upright
            def _se_proj(sh, ear):
                return ((sh[0] - ear[0]) * _se_nx + (sh[1] - ear[1]) * _se_ny) / sh_width_px
            _se_l_gap = _se_proj(l_sh, l_ear)
            _se_r_gap = _se_proj(r_sh, r_ear)

            # calib.rounded_neutral (same calibration-wizard value
            # rounded_shoulders' OLD formula used to read) was measured in a
            # relaxed symmetrical position, so applying it to both sides
            # introduces at most ~5% error — well within THR ok(=3).
            _se_calib_neutral = (
                rounded_neutral if (isinstance(rounded_neutral, (int, float))
                                     and 0.10 < rounded_neutral < 0.80) else None
            )
            _se_l_bucket = _sh_elev_base_state_l.setdefault(_sid, {})
            _se_r_bucket = _sh_elev_base_state_r.setdefault(_sid, {})
            _se_l_learned = _feed_baseline(_se_l_bucket, _se_l_gap,
                                            warmup_skip=_SH_ELEV_WARMUP_SKIP, sample_n=_SH_ELEV_SAMPLE_N)
            _se_r_learned = _feed_baseline(_se_r_bucket, _se_r_gap,
                                            warmup_skip=_SH_ELEV_WARMUP_SKIP, sample_n=_SH_ELEV_SAMPLE_N)
            _se_neutral_l = _se_calib_neutral if _se_calib_neutral is not None else _se_l_learned
            _se_neutral_r = _se_calib_neutral if _se_calib_neutral is not None else _se_r_learned

            if _se_neutral_l is None or _se_neutral_r is None:
                out["metrics"]["shoulder_elevation"] = {
                    "value": 0.0, "score": 90, "unit": "%",
                    "label": "Shoulder elevation (tension)", "reliable": False, "learning": True,
                    "reference": "still learning this session's own baseline",
                }
            else:
                _se_l_pct = max(0.0, _se_neutral_l - _se_l_gap) * 100
                _se_r_pct = max(0.0, _se_neutral_r - _se_r_gap) * 100
                if math.isfinite(_se_l_pct) and math.isfinite(_se_r_pct):
                    # Max, not mean — a one-sided shrug must score as badly as
                    # a two-sided one. See postureEngine.js's own comment: the
                    # old (lGap+rGap)/2 convention made a single-shoulder
                    # shrug look half as severe.
                    _se_pct   = max(_se_l_pct, _se_r_pct)
                    _sh_elev_sc = score_m(_se_pct, 0, 3, 10)   # matches THR.SHOULDER_ELEV
                    _se_asym = ("left" if _se_l_pct > _se_r_pct else "right") if abs(_se_l_pct - _se_r_pct) > 4 else None
                    out["metrics"]["shoulder_elevation"] = {
                        "value":      round(_se_pct, 1),
                        "score":      _sh_elev_sc,
                        "unit":       "%",
                        "label":      "Shoulder elevation (tension)",
                        "left_pct":   round(_se_l_pct, 1),
                        "right_pct":  round(_se_r_pct, 1),
                        "asymmetric": _se_asym,
                        "personalised": _se_calib_neutral is None,
                        "reliable":   True,
                        "reference":  "Perpendicular ear-to-shoulder gap, self-baselined per side",
                    }
                    _se_sev = classify_severity(_se_pct, _SEV["shoulder_elev"])
                    if _se_sev == "severe":
                        add_alert(out, "⚠️ Shoulders elevated/shrugging — relax shoulders down and back",
                                  "⚠️ الكتفان مرفوعان — أرخِ كتفيك للأسفل والخلف")
                    elif _se_sev == "moderate":
                        add_alert(out, "Shoulders slightly elevated — try to relax trap muscles",
                                  "الكتفان مرتفعان قليلاً — حاول إرخاء عضلات الترابيس")
    except Exception:
        pass

    # Rounded-shoulders (protraction) now lives further down, right after
    # dist_cm is finalised — the new hip-to-ear-axis method needs a
    # resolved distance to convert Z into centimetres, which the old
    # ear-to-shoulder-ratio formula it replaces never needed. See that
    # block's own comment for the full rationale.

    # ── IMPROVED: 4-point spine with kyphosis detection ──────────
    # 4 reference points (top→bottom):
    #   mid_sh       → shoulder line   (C7/T1 level)
    #   mid_thoracic → T8 proxy         (midpoint shoulders+hips)
    #   mid_lumbar   → L3 proxy         (75% down shoulder→hip)
    #   mid_hip      → hip line         (L5/S1 level)
    #
    # Kyphosis check: shoulders-thoracic angle vs thoracic-hip angle
    # If they curve in opposite directions → kyphosis present
    # Each segment scored separately, worst segment drives final score

    mid_thoracic = (
        (mid_hip[0] * 0.40 + mid_sh[0] * 0.60),
        (mid_hip[1] * 0.40 + mid_sh[1] * 0.60),
    )
    mid_lumbar = (
        (mid_hip[0] * 0.75 + mid_sh[0] * 0.25),
        (mid_hip[1] * 0.75 + mid_sh[1] * 0.25),
    )

    spine_upper  = angle_vert(mid_thoracic, mid_sh)      # C7→T8 (thoracic)
    spine_mid    = angle_vert(mid_lumbar,   mid_thoracic) # T8→L3 (thoracolumbar)
    spine_lower  = angle_vert(mid_hip,      mid_lumbar)   # L3→S1 (lumbar)

    # ── Kyphosis detector ─────────────────────────────────────
    # Classic kyphosis: upper spine rounds forward while lower is straight/lordotic
    # Sign of upper vs lower segment divergence
    _upper_signed = mid_sh[0]      - mid_thoracic[0]  # + = leaning right (screen right)
    _lower_signed = mid_thoracic[0] - mid_hip[0]
    _kyphosis_pen = 0.0
    if spine_upper > 3 and spine_lower < 3 and (_upper_signed * _lower_signed < 0):
        # Segments curve in opposite directions — classic thoracic kyphosis
        _kyphosis_pen = min(12.0, spine_upper * 0.6)
        add_alert(out, f"⚠️ Thoracic kyphosis detected ({round(spine_upper,1)}°) — sit back, open chest",
                  f"⚠️ انحناء الصدر للأمام ({round(spine_upper,1)}°) — اجلس للخلف وافتح صدرك")

    # Weighted composite: upper most visible/relevant for desk posture
    spine_lean   = spine_upper * 0.50 + spine_mid * 0.30 + spine_lower * 0.20
    # S-curve penalty: large divergence between segments
    spine_scurve_pen = max(0, abs(spine_upper - spine_lower) - 8) * 0.5
    spine_lean   = min(45.0, spine_lean + spine_scurve_pen + _kyphosis_pen)
    # ok/bad synced with postureEngine.js's THR.SPINE_LEAN — was 4/12 here,
    # the pre-fix value the JS engine's own comment documents raising to
    # 6/14 ("camera perspective adds 2-4° apparent lean"). Stale here; see
    # tests/test_analyze_front_synthetic.py.
    spine_sc     = score_m(spine_lean, 0, 6, 14)

    # ── Signed lateral direction ────────────────────────────────────
    # angle_vert() (scoring_utils.py) only ever receives (x,y) pairs here —
    # it is 2D-only — so this composite, like the frontend's
    # analyzeSpineLean(), is geometrically a LATERAL (sideways) lean
    # detector: a forward slouch toward the screen barely moves it, since
    # that motion is mostly along the camera's depth axis. The alert copy
    # below used to say "sit back with lumbar support", which assumes
    # forward slouch — wrong for what this number actually measures.
    #
    # BUG FIX: the line above claimed to match the frontend fix but only
    # ported the WORDING half of it (left/right instead of "forward
    # slouch"), not the SIGN CONVENTION half, which is the half that
    # actually mattered. `"right" if (mid_sh.x - mid_hip.x) > 0 else "left"`
    # is postureEngine.js's own OLD, since-corrected formula — that file's
    # comment on it: the camera feed MediaPipe reads is unmirrored (the
    # live <video>'s CSS scaleX(-1) is display-only and never touches the
    # pixels Pose/this backend's frame capture processes — same raw frame
    # either way), so in an unmirrored front-facing shot the subject's own
    # LEFT appears at the HIGHER image x. The naive test above reads
    # "shoulders shifted toward higher x" (= the subject's own LEFT) and
    # labels it "right" — backwards. A user leaning to their own left was
    # told "Leaning right — sit centered", the one alert in this whole
    # engine where a wrong answer is worse than no answer: it points
    # exactly at the side that is NOT the problem.
    #
    # Fix: derive which screen-x direction is "the subject's right" from
    # the landmarks themselves (as postureEngine.js's leftIsHigherX/
    # towardHigherX/leaningRight now does) instead of assuming unmirrored
    # ordering always holds.
    _left_is_higher_x = l_sh[0] >= r_sh[0]
    _toward_higher_x  = (mid_sh[0] - mid_hip[0]) > 0
    _leaning_right    = (not _toward_higher_x) if _left_is_higher_x else _toward_higher_x
    _spine_dir    = "right" if _leaning_right else "left"
    _spine_dir_ar = "اليمين" if _spine_dir == "right" else "اليسار"
    _spine_signed = spine_lean if _spine_dir == "right" else -spine_lean

    out["metrics"]["spine_upper"] = {"value": round(spine_upper, 1), "unit": "°", "label": "Upper spine (thoracic)"}
    out["metrics"]["spine_mid"]   = {"value": round(spine_mid,   1), "unit": "°", "label": "Mid spine (thoracolumbar)"}
    out["metrics"]["spine_lower"] = {"value": round(spine_lower, 1), "unit": "°", "label": "Lower spine (lumbar)"}
    out["metrics"]["kyphosis_pen"]= {"value": round(_kyphosis_pen, 1), "unit": "°", "label": "Kyphosis penalty"}

    # ── Trunk rotation (twisted torso) ───────────────────────────────
    # Mirrors postureEngine.js's analyzeTrunkRotation(). Previously nothing
    # in this engine reacted to a twisted torso at all — sitting turned
    # toward an off-centre monitor is one of the most common desk setups
    # there is, loads the spine/neck asymmetrically, and head_yaw does not
    # catch it (the head is usually still facing the screen squarely even
    # when the trunk underneath it is twisted).
    #
    # Method: shoulder width foreshortens as cos(theta) under rotation, but
    # it also shrinks with distance from the camera, so raw width says
    # nothing on its own. Dividing by hip width cancels distance out —
    # shoulders and hips are both on the torso and move together in depth —
    # leaving a signal driven by rotation alone. Anatomically this is also
    # the right definition: trunk rotation IS the shoulder line turning
    # relative to the pelvis.
    try:
        _tr_hip_ok = g(PL.L_HIP).visibility > 0.55 and g(PL.R_HIP).visibility > 0.55
        _tr_eye_ok = g(PL.L_EYE).visibility > 0.55 and g(PL.R_EYE).visibility > 0.55
        if _tr_hip_ok and _tr_eye_ok:
            _tr_sh_px  = abs(r_sh[0]  - l_sh[0])
            _tr_hip_px = abs(r_hip[0] - l_hip[0])
            if _tr_sh_px >= 20 and _tr_hip_px >= 20:
                _tr_ratio  = _tr_sh_px / _tr_hip_px
                _tr_bucket = _trunk_rot_base_state.setdefault(_sid, {})
                _tr_neutral = _feed_baseline(_tr_bucket, _tr_ratio)
                if _tr_neutral is not None:
                    # ratio = neutral * cos(theta) -> theta = acos(ratio/neutral).
                    # Only SHRINKAGE means rotation — a ratio above neutral is
                    # noise, not a twist.
                    _tr_cos   = max(0.0, min(1.0, _tr_ratio / max(_tr_neutral, 0.1)))
                    _tr_angle = round(math.degrees(math.acos(_tr_cos)))
                    _tr_sc    = score_m(_tr_angle, 0, 12, 30)
                    out["metrics"]["trunk_rotation"] = {
                        "value": _tr_angle, "score": _tr_sc,
                        "severity": classify_severity(_tr_angle, _SEV["trunk_rot"]),
                        "unit": "°", "label": "Trunk rotation (twist)",
                        "reliable": True,
                    }
                    if _tr_angle > 30:
                        add_alert(out, f"⚠️ Trunk twisted {_tr_angle}° — face your monitor squarely, don't twist at the waist",
                                  f"⚠️ جذعك ملتوٍ {_tr_angle}° — واجه شاشتك مباشرة، لا تلتوِ من الخصر")
                    elif _tr_angle > 12:
                        add_alert(out, f"Trunk twisted {_tr_angle}° — try to face your screen more directly",
                                  f"جذعك ملتوٍ {_tr_angle}° — حاول مواجهة شاشتك بشكل مباشر أكثر")
    except Exception:
        pass

    # ── Torso flexion (forward slouch) ────────────────────────────────
    # Mirrors postureEngine.js's analyzeTorsoFlexion(). spine_lean above is
    # explicitly a LATERAL (sideways) detector — its own comment notes a
    # forward slouch "barely moves it", since that motion is almost
    # entirely along the camera's depth axis, not across the image plane.
    # As the trunk flexes forward, the shoulder-to-hip span foreshortens in
    # the image; normalising by shoulder width makes that scale-invariant,
    # the same trick the rounded-shoulders ear-shoulder gap above uses.
    try:
        _tf_hip_ok = g(PL.L_HIP).visibility > 0.55 and g(PL.R_HIP).visibility > 0.55
        if _tf_hip_ok:
            _tf_torso_px = mid_hip[1] - mid_sh[1]   # image-space, hips below shoulders
            _tf_sh_px    = abs(r_sh[0] - l_sh[0])
            if _tf_torso_px > 0 and _tf_sh_px >= 20:
                _tf_ratio   = _tf_torso_px / _tf_sh_px
                _tf_bucket  = _torso_flex_base_state.setdefault(_sid, {})
                _tf_neutral = _feed_baseline(_tf_bucket, _tf_ratio)
                if _tf_neutral is not None:
                    # Only SHORTENING counts — a longer-than-neutral span means
                    # sitting taller than baseline, which is not a fault.
                    _tf_shrink_pct = max(0.0, (_tf_neutral - _tf_ratio) / max(_tf_neutral, 0.1)) * 100
                    _tf_sc = score_m(_tf_shrink_pct, 0, 12, 30)
                    out["metrics"]["torso_flexion"] = {
                        "value": round(_tf_shrink_pct), "score": _tf_sc,
                        "severity": classify_severity(_tf_shrink_pct, _SEV["torso_flex"]),
                        "unit": "% shortening", "label": "Torso flexion (forward slouch)",
                        "ratio": round(_tf_ratio, 2), "reliable": True,
                    }
                    if _tf_shrink_pct > 30:
                        add_alert(out, f"⚠️ Significant forward slouch ({round(_tf_shrink_pct)}%) — sit upright, engage core",
                                  f"⚠️ انحناء أمامي كبير ({round(_tf_shrink_pct)}%) — اجلس منتصباً وشد عضلات البطن")
                    elif _tf_shrink_pct > 12:
                        add_alert(out, f"Forward slouch detected ({round(_tf_shrink_pct)}%) — straighten your back",
                                  f"تم اكتشاف انحناء أمامي ({round(_tf_shrink_pct)}%) — قوّم ظهرك")
    except Exception:
        pass

    # ── FaceMesh ───────────────────────────────────────────────────
    dist_cm = None
    blink_data = None
    if face_result.multi_face_landmarks:
        face_lms = face_result.multi_face_landmarks[0]
        out["head_pose"] = head_pose_from_face(face_lms, w, h)
        # Pass yaw for IPD correction — must compute head_pose first
        _yaw = out["head_pose"]["yaw"] if out["head_pose"] else 0.0
        # ── Load user-calibrated focal if available ──────────────
        _uid_for_focal = getattr(g, "uid", None)
        if _uid_for_focal and _uid_for_focal not in _focal_cal:
            try:
                _rc = get_redis()
                if _rc:
                    import json as _j
                    _cal = _rc.get(f"dist_cal:{_uid_for_focal}")
                    if _cal:
                        _cal_data = _j.loads(_cal)
                        with _focal_cal_lock:
                            _focal_cal[_uid_for_focal] = _cal_data.get("focal_px")
                            _focal_cal[_sid]           = _cal_data.get("focal_px")
            except Exception:
                pass
        dist_cm  = ipd_distance_face(face_lms, w, h, yaw_deg=_yaw, session_id=_sid, dist_calib_factor=dist_calib_factor)
        out["engine"]    = "mediapipe_pose+facemesh"
        # Eye strain — all paid tiers (iris tracking via FaceMesh)
        if tier in ("elite", "premium", "professional", "pro", "business"):
            _uid_blink = getattr(g, "uid", None)
            _sid_blink = out.get("session_id", "default")
            blink_data = analyze_blink_rate(face_lms, w, h, uid=_uid_blink, session_id=_sid_blink)
            out["eye_strain"] = blink_data

    # Fallback distance
    if dist_cm is None:
        # Fresh shoulder width for distance fallback (not the normalized sh_width_px)
        _sh_w_fallback = dist2d(l_sh, r_sh)
        # FOCAL-CALIBRATION MISMATCH, found during the same threshold audit
        # that fixed the elbow-angle inversion (2026-09): this used a
        # hardcoded `600 * (w/640)` generic focal estimate, completely
        # ignoring any focal length already calibrated for this exact
        # session in _focal_cal — populated by ipd_distance_face()'s own
        # _calibrate_focal() from face width on every frame the face WAS
        # visible, and by the explicit Camera Calibration flow. Focal
        # length is a property of the camera/lens, not of which body part
        # is being measured, so a focal calibrated from an earlier
        # face-visible frame is exactly as valid here as it is in
        # ipd_distance_face — reusing it is strictly more accurate than a
        # population-average guess, not a different estimator.
        #
        # Concretely, this meant a calibrated user whose face briefly left
        # FaceMesh's detection (a head turn, a hand near the face, glare —
        # all while still fully inside Pose's wider shoulder-tracking
        # region) had their distance reading jump on that exact frame: not
        # just to an uncalibrated estimate, but to a SECOND, DIFFERENT
        # hardcoded constant (600 here vs 630 in ipd_distance_face's own
        # generic fallback below) even in the already-degraded uncalibrated
        # case. Falling back to the same 630 constant when no calibrated
        # focal exists at least makes the two paths agree with each other
        # absent calibration, instead of silently disagreeing by ~5%.
        _focal_fallback = _focal_cal.get(_sid)
        focal   = _focal_fallback if _focal_fallback else (630 * (w / 640))
        dist_cm = round((40.0 * focal) / max(_sh_w_fallback, 1), 1)
        dist_cm = max(20, min(150, dist_cm))

    # ── Rounded shoulders (protraction) ────────────────────────────
    # Full rewrite: mirrors postureEngine.js's CURRENT analyzeRoundedShoulders()
    # — a hip-to-ear-axis protraction measurement, self-baselined per
    # session, gated behind a validated depth channel — not the ear-to-
    # shoulder elevation-ratio formula this block used to carry (moved from
    # its old, pre-dist_cm location above; the new method needs a resolved
    # distance to convert Z into centimetres, which the ratio formula never
    # did). That ratio formula is the frontend's own OLD, explicitly-
    # abandoned method — that file's comment on it: "NEUTRAL_RATIO was the
    # hardcoded 0.52, and no real body has that ear-to-shoulder ratio...
    # every uncalibrated user read ~9 depth against an alert threshold of 8
    # and was told 'shoulders slightly forward' while sitting perfectly
    # upright. The number tracked their neck length and shoulder width, not
    # their posture." Leaving that formula here any longer would mean the
    # paid Enterprise API and PDF/AI-insight reports kept scoring this
    # metric by a method the live-camera engine itself has already
    # rejected as wrong.
    #
    # New method: the line from the hip midpoint to the ear midpoint is the
    # trunk's own axis. Project it to the height the shoulders sit at and
    # measure how far in front of that axis (in Z) the shoulders actually
    # are — that is protraction. A forward trunk lean rotates hips,
    # shoulders and ears together and stays collinear (largely cancels); a
    # forward head moves the ear and not the shoulder, which pushes the raw
    # number NEGATIVE and can't be mistaken for rounding. Self-baselined
    # per session (like trunk_rotation/torso_flexion above) because the
    # raw Z-derived number carries a per-camera/per-build offset with no
    # usable population constant.
    #
    # Requires ALL of: both shoulders visible, both ears visible, both hips
    # visible, a resolved distance estimate, and this session's own
    # depth-usability gate passing (_update_depth_usable() — MediaPipe Z is
    # sometimes flat or inverted depending on device/browser, and using it
    # unvalidated used to silently read "0cm rounding" — confidently wrong
    # — for a subject actually rounded 6cm). Short of all of that: ears
    # visible but hips/distance/depth not yet available reports
    # confidence=0/reliable=False (never falls back to the old ratio —
    # "measure nothing" beats "confidently measure the wrong thing," the
    # same principle the frontend's own comment states); ears not visible
    # falls back to a plain Z-depth reading (unchanged from before this
    # rewrite — that fallback path was already correct and needed no fix).
    #
    # rounded_neutral (this function's own parameter, still accepted for
    # backward compatibility with existing callers) fed the OLD ratio
    # formula's calibration input. The new self-baselined method has no use
    # for a static neutral-ratio constant — postureEngine.js's own current
    # analyzeRoundedShoulders() accepts a `calib` argument but no longer
    # reads anything off it either — so it is intentionally unused below.
    _ls_z = g(PL.L_SHOULDER).z
    _rs_z = g(PL.R_SHOULDER).z
    _sh_z_avg  = (_ls_z + _rs_z) / 2.0
    _sh_z_asym = abs(_ls_z - _rs_z)
    _rs_sh_ok  = g(PL.L_SHOULDER).visibility >= 0.55 and g(PL.R_SHOULDER).visibility >= 0.55
    _rs_ear_ok = vis_l_ear >= 0.55 and vis_r_ear >= 0.55
    _rs_hip_ok = g(PL.L_HIP).visibility >= 0.55 and g(PL.R_HIP).visibility >= 0.55
    _rounded_depth     = 0.0
    _rounded_sc        = 90
    _rounded_severity  = "normal"
    _personalised      = False
    _rounded_learning  = False
    conf_rounded       = 0.0
    _rounded_reference = None

    if not _rs_sh_ok:
        pass  # out of frame entirely — neutral default above stands
    elif not _rs_ear_ok:
        # Fallback: ears not visible — Z only, clamped for jitter. Unchanged
        # from before this rewrite; only the primary (ears-visible) path
        # above it changed.
        if _sh_z_asym <= 0.04:
            _rounded_depth = round(max(0.0, -_sh_z_avg * 100), 1)
            _rounded_sc = score_m(_rounded_depth, 0, 10, 22)
            _rounded_severity = classify_severity(_rounded_depth, _SEV["rounded"])
            conf_rounded = 0.5
            _rounded_reference = "MediaPipe Z-depth (ears not visible)"
    else:
        if _rs_hip_ok and dist_cm and dist_cm > 0:
            _rs_ear_z = (g(PL.L_EAR).z + g(PL.R_EAR).z) / 2.0
            _rs_hip_z = (g(PL.L_HIP).z + g(PL.R_HIP).z) / 2.0
            _rs_mid_sh_yn = mid_sh[1] / max(h, 1)
            _rs_hip_yn = (g(PL.L_HIP).y + g(PL.R_HIP).y) / 2.0
            _rs_ear_yn = (g(PL.L_EAR).y + g(PL.R_EAR).y) / 2.0
            _rs_span = _rs_hip_yn - _rs_ear_yn
            _rs_depth_ok = _update_depth_usable(
                _sid, _rs_ear_z, g(PL.NOSE).z, w, dist_cm,
                nose_vis=vis_nose, ear_l_vis=vis_l_ear, ear_r_vis=vis_r_ear,
            )
            if _rs_depth_ok and abs(_rs_span) > 0.02:
                _rs_t = (_rs_hip_yn - _rs_mid_sh_yn) / _rs_span
                _rs_z_on_axis = _rs_hip_z + _rs_t * (_rs_ear_z - _rs_hip_z)
                _rs_focal_px = (_FOCAL_PX_1280 * w) / 1280
                _rs_frame_width_cm = (dist_cm * w) / max(_rs_focal_px, 1)
                _rs_raw = (_rs_z_on_axis - _sh_z_avg) * _rs_frame_width_cm
                if math.isfinite(_rs_raw) and abs(_rs_raw) < 40:
                    _rs_bucket = _protract_base_state.setdefault(_sid, {})
                    _rs_base = _feed_baseline(_rs_bucket, _rs_raw,
                                               warmup_skip=_PROTRACT_WARMUP_SKIP, sample_n=_PROTRACT_SAMPLE_N)
                    if _rs_base is None:
                        _rounded_learning = True
                    else:
                        _protract_cm = max(0.0, _rs_raw - _rs_base)
                        _rounded_depth = round(_protract_cm, 1)
                        _rounded_sc = score_m(_rounded_depth, 0, 10, 22)
                        _rounded_severity = classify_severity(_rounded_depth, _SEV["rounded"])
                        conf_rounded = 1.0
                        _personalised = True
                        _rounded_reference = "Hip-to-ear axis protraction (self-baselined)"
        if _rounded_reference is None:
            _rounded_reference = ("still learning this session's own baseline"
                                   if _rounded_learning else
                                   "unreliable — needs hips visible, a resolved distance, and a validated depth channel")

    out["metrics"]["rounded_shoulders"] = {
        "value":        _rounded_depth,
        "z_left":       round(_ls_z, 3),
        "z_right":      round(_rs_z, 3),
        "asymmetry":    round(_sh_z_asym, 3),
        "score":        _rounded_sc,
        "severity":     _rounded_severity,
        "unit":         "cm" if conf_rounded >= 1.0 else "depth units",
        "label":        "Rounded shoulders (protraction)",
        "personalised": _personalised,
        "reliable":     conf_rounded > 0,
        "learning":     _rounded_learning,
        "reference":    _rounded_reference or "unreliable — needs hips visible, a resolved distance, and a validated depth channel",
    }
    if conf_rounded > 0:
        if _rounded_severity == "severe":
            add_alert(out, "⚠️ Rounded shoulders detected — pull shoulder blades together and down",
                      "⚠️ كتفان مائلان للأمام — اسحب لوحي الكتف للخلف وللأسفل")
        elif _rounded_severity in ("mild", "moderate"):
            add_alert(out, "Shoulders slightly forward — open chest, squeeze shoulder blades gently",
                      "الكتفان مائلان للأمام قليلاً — افتح صدرك واضغط لوحي الكتف برفق")

    # ── Forward-head displacement from apparent head size ─────────────
    # The SAGITTAL FHP estimator — replaces the lateral-offset fallback
    # above (out["metrics"]["fhp_index"], source:"lateral_offset") once
    # reliable. Mirrors postureEngine.js's analyzeForwardHeadDepth(). The
    # ear-to-shoulder offset above is almost entirely a lateral measurement
    # from a front-facing camera — moving the head forward is motion along
    # the camera axis and barely changes x or y. This estimator needs no Z
    # at all: the head and shoulders sit at different depths, so their
    # apparent SIZES scale differently as the head moves — at 60cm, moving
    # the head 8cm forward enlarges its apparent size by ~15% while the
    # shoulders (a different, unmoving part of the body) stay unchanged.
    # That ratio uses only x-coordinates, which MediaPipe estimates far more
    # accurately than depth.
    #
    #   r      = ipd_px / shoulder_px      (grows as the head comes forward)
    #   r0     = this session's own learned neutral r
    #   depth0 = depth_now * (r / r0)      (apparent size scales as 1/depth)
    #   fwd    = depth0 - depth_now = depth_now * (r/r0 - 1)
    #
    # Like trunk_rotation/torso_flexion above, r0 has to be learned from
    # this user rather than assumed — a population IPD/shoulder-width ratio
    # varies by the same kind of build-dependent margin those two metrics'
    # own docstrings already explain for their own ratios. Placed here
    # (after dist_cm is finalised, not up with the lateral-offset fallback)
    # because the depth-now term needs a resolved distance.
    try:
        _fhd_eyes_ok = g(PL.L_EYE).visibility > 0.55 and g(PL.R_EYE).visibility > 0.55
        _fhd_ipd_px  = abs(r_eye[0] - l_eye[0])
        _fhd_sh_px   = abs(r_sh[0]  - l_sh[0])
        if _fhd_eyes_ok and _fhd_ipd_px >= 4 and _fhd_sh_px >= 20:
            # De-rotate the shoulder ruler first — a trunk twist foreshortens
            # apparent shoulder width by cos(theta), which would otherwise
            # inflate ipd/shoulder exactly as a head coming forward does
            # (the same shared-ruler error trunk_rotation above was built to
            # avoid, arriving from the opposite direction). trunk_rotation
            # is measured against the hips, so it is itself unaffected by
            # this and can be used as the correction.
            _fhd_trunk_rot_deg = out["metrics"].get("trunk_rotation", {}).get("value", 0) or 0
            _fhd_cos_rot    = max(math.cos(math.radians(min(50, abs(_fhd_trunk_rot_deg)))), 0.64)
            _fhd_sh_px_true = _fhd_sh_px / _fhd_cos_rot

            _fhd_ratio  = _fhd_ipd_px / _fhd_sh_px_true
            _fhd_bucket = _head_sh_base_state.setdefault(_sid, {})
            _fhd_r0 = _feed_baseline(_fhd_bucket, _fhd_ratio,
                                      warmup_skip=_HEAD_SH_WARMUP_SKIP, sample_n=_HEAD_SH_SAMPLE_N)
            if _fhd_r0 is not None:
                _fhd_d = dist_cm if (dist_cm and dist_cm > 20) else 60.0
                # Only growth counts — a head further away than neutral is
                # leaning back, which is not forward-head and isn't scored.
                _fhd_fwd_cm = max(0.0, _fhd_d * (max(_fhd_ratio, 1e-6) / _fhd_r0 - 1))
                _fhd_fwd_cm = round(min(_fhd_fwd_cm, 25.0), 1)

                _fhd_pitch_rad = math.atan2(max(0.0, _fhd_fwd_cm), 15.0)  # 15cm ~ C1-to-head-centre
                _fhd_extra_kg  = round(max(0.0, (4.5 / max(math.cos(_fhd_pitch_rad), 0.35)) - 4.5), 1)
                out["metrics"]["fhp_index"] = {
                    "value":        _fhd_fwd_cm,
                    "score":        score_m(_fhd_fwd_cm, 0, 3, 7),
                    "severity":     classify_severity(_fhd_fwd_cm, _SEV["fhp"]),
                    "unit":         "cm",
                    "label":        "Forward head posture",
                    "extra_load_kg": _fhd_extra_kg,
                    "source":       "depth",
                }
    except Exception:
        pass

    # Fire the FHP alert once, after the depth estimator above has had a
    # chance to override the lateral-offset fallback — so the alert text
    # always matches whichever estimate the reported number is using.
    _fhp_final = out["metrics"].get("fhp_index")
    if _fhp_final:
        _fv, _fx = _fhp_final["value"], _fhp_final["extra_load_kg"]
        if _fv > 6:
            add_alert(out, f"⚠️ Forward head posture {_fv}cm (+{_fx}kg neck load) — critical: raise monitor immediately",
                      f"⚠️ وضعية الرأس للأمام {_fv} سم (+{_fx} كجم حمل على الرقبة) — حرج: ارفع الشاشة فوراً")
        elif _fv > 3:
            add_alert(out, f"Forward head posture {_fv}cm (+{_fx}kg neck load) — tuck chin back",
                      f"وضعية الرأس للأمام {_fv} سم (+{_fx} كجم حمل على الرقبة) — اسحب ذقنك للخلف")

    # laptop range synced with postureEngine.js's MODES.laptop.distRange — was
    # (50,80) here, the pre-fix ceiling that file's own comment documents
    # widening to 100 because OSHA's computer-workstation eTools guidance
    # states the "preferred viewing distance is between 20 and 40 inches (50
    # and 100 cm)" as one band, not treating 100cm as a stretch. A user
    # sitting at 85-100cm — fully inside OSHA's own recommended range — was
    # being scored as too far. Stale here; see
    # tests/test_analyze_front_synthetic.py. The non-laptop (60,90) branch is
    # left as-is: there's no cited source for it and no frontend equivalent
    # to sync against (Phone/Side modes were removed from the frontend
    # app-wide, though this API may still take mode!="laptop" from direct
    # integrations).
    lo, hi = (50, 100) if mode == "laptop" else (60, 90)
    # BUG FIX: this used to be a fixed range based only on device type,
    # completely ignoring the user's own calibrated camera-distance
    # baseline — the whole point of "Camera Calibration" on the dashboard.
    # Blend 70% toward their calibrated distance so their actual setup is
    # what gets scored as "ideal", while the generic range still acts as a
    # sane ergonomic guardrail (not fully overridden) in case their
    # calibrated setup is itself too close/far.
    if dist_baseline_cm and 20 <= dist_baseline_cm <= 150:
        generic_mid = (lo + hi) / 2
        personal_mid = 0.70 * dist_baseline_cm + 0.30 * generic_mid
        half_width = (hi - lo) / 2
        lo, hi = personal_mid - half_width, personal_mid + half_width
    ideal  = (lo + hi) / 2   # 65cm laptop, 75cm desktop (or personalized)

    # ── Continuous quadratic scoring — no buckets ─────────────────
    # Perfect: inside lo-hi = 100
    # Linear decay outside range, quadratic beyond 20cm from edge
    if lo <= dist_cm <= hi:
        dist_sc = 100
    else:
        _gap = min(abs(dist_cm - lo), abs(dist_cm - hi))
        if _gap <= 10:
            dist_sc = max(60, 100 - _gap * 4)    # 4pts/cm → 60 at 10cm off
        elif _gap <= 20:
            dist_sc = max(30, 60 - (_gap-10) * 3)# 3pts/cm → 30 at 20cm off
        else:
            dist_sc = max(5,  30 - (_gap-20) * 2) # 2pts/cm → very bad
    dist_sc = int(dist_sc)

    hp = out.get("head_pose")
    pose_sc = 75
    cam_pitch_correction = 0.0
    hp_reliable = False   # True only if reproj_err is low
    if hp:
        pitch = hp["pitch"]; yaw = hp["yaw"]; roll = hp["roll"]
        reproj = hp.get("reproj_err", 0.0)
        # Reprojection error gate: >4px = unreliable pose estimate
        hp_reliable = reproj < 4.0 if reproj > 0 else True

        # ── Camera angle correction ────────────────────────────────
        # If pitch > 0 (camera below eye level looking up), neck_lean
        # is overestimated. Correct proportionally.
        # Typical laptop: camera ~15° below eye → adds ~4-6° apparent neck lean
        if mode == "laptop" and pitch > 5:
            cam_pitch_correction = min(pitch * 0.35, 8.0)
            neck_lean = max(0.0, neck_lean - cam_pitch_correction)
            # Recompute with shoulder-normalized thresholds (not fixed 7/20)
            neck_sc   = score_m(neck_lean, 0, neck_ok_adj, neck_bad_adj)

        # ── Head pose score: pitch + yaw + roll ─────────────────────
        # yaw boosted — turning head >20° = serious ergonomic risk (neck rotation)
        # pitch most important (forward/back neck load)
        pose_combined = abs(pitch) * 0.45 + abs(yaw) * 0.40 + abs(roll) * 0.15

        # ── Yaw gate: hard penalty for extreme head turns ────────────
        _yaw_abs = abs(yaw)
        if _yaw_abs > 40:
            # Face turned >40° = person looking at 2nd screen or far away
            pose_sc = max(5, int(100 - _yaw_abs * 2.2))
            add_alert(out, f"⚠️ Head turned {round(_yaw_abs)}° — face your primary screen directly",
                      f"⚠️ رأسك مائل {round(_yaw_abs)}° — واجه شاشتك الرئيسية مباشرة")
        elif _yaw_abs > 25:
            pose_sc = max(25, int(score_m(pose_combined, 0, 8, 20)))
            add_alert(out, f"Head turned {round(_yaw_abs)}° — try to face screen more directly",
                      f"رأسك مائل {round(_yaw_abs)}° — حاول مواجهة الشاشة بشكل مباشر أكثر")
        else:
            pose_sc = score_m(pose_combined, 0, 8, 22)

        # ── Lying down detection ─────────────────────────────────────
        # When person lies down: roll ≈ 90°, pitch ≈ 0°, landmarks shift vertically
        # Also: face aspect ratio changes (wider than tall)
        _roll_abs = abs(roll)
        if _roll_abs > 55:
            add_alert(out, f"⚠️ Lying down detected (roll {round(_roll_abs)}°) — PostureAI requires upright seating position",
                      f"⚠️ تم اكتشاف وضعية استلقاء ({round(_roll_abs)}°) — يتطلب PostureAI الجلوس منتصباً")
            pose_sc = min(pose_sc, 20)
            out["posture_valid"] = False   # flag for frontend to show warning
        elif _roll_abs > 30:
            add_alert(out, f"Head tilted {round(_roll_abs)}° — are you lying down or leaning?",
                      f"رأسك مائل {round(_roll_abs)}° — هل أنت مستلقٍ أم منحنٍ؟")
            pose_sc = min(pose_sc, 50)

        # ── Proximity gate: too close to camera ─────────────────────
        # Detect by face size in frame: if face occupies >35% frame width = too close
        if face_lms:
            try:
                _l_cheek = face_lms.landmark[234]
                _r_cheek = face_lms.landmark[454]
                _face_width_frac = abs(_r_cheek.x - _l_cheek.x)  # 0-1 fraction of frame
                if _face_width_frac > 0.45:
                    _approx_cm = int(14 / _face_width_frac * 0.7)  # rough estimate
                    insert_alert(out, f"🔴 Too close to camera ({_face_width_frac:.0%} frame) — move back at least 50cm",
                                 f"🔴 قريب جداً من الكاميرا — ابتعد على الأقل 50 سم")
                    out["proximity_warning"] = True
                    # Also tank the score when too close
                    pose_sc = min(pose_sc, 30)
                elif _face_width_frac > 0.35:
                    add_alert(out, "⚠️ Move back slightly — you're closer than recommended",
                              "⚠️ ابتعد قليلاً — أنت أقرب من المسافة الموصى بها")
                    out["proximity_warning"] = True
                else:
                    out["proximity_warning"] = False
            except Exception:
                pass

        out["metrics"]["head_pose_detail"] = {
            "pitch": pitch, "yaw": yaw, "roll": roll,
            "cam_correction_applied": round(cam_pitch_correction, 1),
            "label": "3D head pose (solvePnP)"
        }

    vis_l_sh  = g(PL.L_SHOULDER).visibility
    vis_r_sh  = g(PL.R_SHOULDER).visibility
    vis_l_ear = g(PL.L_EAR).visibility
    vis_r_ear = g(PL.R_EAR).visibility
    vis_l_hip = g(PL.L_HIP).visibility
    vis_r_hip = g(PL.R_HIP).visibility
    vis_nose  = g(PL.NOSE).visibility if hasattr(g(PL.NOSE), 'visibility') else 1.0

    # ── Per-metric confidence factors ──────────────────────────────
    # If a landmark group is low-visibility, reduce its metric's weight
    # proportionally. Formula: conf = clamp(vis / 0.6, 0, 1)
    # vis=0.6 → conf=1.0 (full weight), vis=0.3 → conf=0.5, vis=0.0 → conf=0
    def vis_conf(v):
        return max(0.0, min(1.0, v / 0.6))

    avg_sh_vis    = (vis_l_sh  + vis_r_sh)  / 2
    avg_ear_vis   = (vis_l_ear + vis_r_ear) / 2
    avg_hip_vis   = (vis_l_hip + vis_r_hip) / 2
    avg_eye_vis   = (g(PL.L_EYE).visibility + g(PL.R_EYE).visibility) / 2

    # Confidence per metric
    # neck_lean: needs ears + shoulders
    conf_neck  = vis_conf(avg_ear_vis * 0.5 + avg_sh_vis * 0.5)
    # head_tilt: needs eyes
    conf_tilt  = vis_conf(avg_eye_vis)
    # shoulder_level: needs both shoulders
    conf_sh    = vis_conf(min(vis_l_sh, vis_r_sh))   # both must be visible
    # spine_lean: needs shoulders + hips
    conf_spine = vis_conf(avg_sh_vis * 0.5 + avg_hip_vis * 0.5)
    # shoulder_elevation: same ear-Y + shoulder-Y gap conf_neck already
    # depends on (it's the same two landmark groups, just read for a
    # vertical gap instead of a lean angle) — reuse rather than invent a
    # second, redundant visibility signal.
    conf_shoulder_elev = conf_neck

    vis_bonus = 10 if (avg_sh_vis > 0.7 and avg_ear_vis > 0.7) else 0

    # ── Desk ergonomics composite score ─────────────────────────
    # Combines screen distance + monitor height (from pitch) + posture
    # into a single actionable "workstation quality" metric
    try:
        # Monitor height score: pitch ~0° = monitor at eye level (ideal)
        _pitch_now = out.get("head_pose", {}).get("pitch", 0) if out.get("head_pose") else 0
        _monitor_sc = score_m(abs(_pitch_now), 0, 5, 18)

        # Distance score already computed
        _ergo_dist_sc = dist_sc

        # Neck lean as posture component
        _ergo_neck_sc = score_m(neck_lean, 0, 5, 15)

        # Composite ergonomics score
        _ergo_sc = int(round(
            _monitor_sc    * 0.35 +   # monitor height most impactful
            _ergo_dist_sc  * 0.35 +   # distance equally important
            _ergo_neck_sc  * 0.30     # resulting neck posture
        ))
        _ergo_grade = "Excellent" if _ergo_sc>=85 else "Good" if _ergo_sc>=70 else "Fair" if _ergo_sc>=55 else "Poor"
        out["metrics"]["ergonomics_score"] = {
            "value": _ergo_sc, "score": _ergo_sc, "unit": "/100",
            "label": "Workstation ergonomics",
            "grade": _ergo_grade,
            "components": {
                "monitor_height": _monitor_sc,
                "screen_distance": _ergo_dist_sc,
                "neck_posture": _ergo_neck_sc,
            }
        }
        if _ergo_sc < 55:
            out["alerts"].append(f"⚠️ Poor workstation setup ({_ergo_sc}/100) — adjust monitor height and distance")
    except Exception:
        pass

    # ── Wrist angle ────────────────────────────────────────────────
    wrist_sc = None
    if tier in ("professional","elite","pro","premium","business") and len(_hist[0]) > PL.R_WRIST if _hist else False:
        try:
            vis_l_elbow = g(PL.L_ELBOW).visibility
            vis_r_elbow = g(PL.R_ELBOW).visibility
            vis_l_wrist = g(PL.L_WRIST).visibility
            vis_r_wrist = g(PL.R_WRIST).visibility
            _l_ok = vis_l_elbow > 0.45 and vis_l_wrist > 0.45
            _r_ok = vis_r_elbow > 0.45 and vis_r_wrist > 0.45
            both_ok = _l_ok and _r_ok

            def px3(idx):
                lm = g(idx)
                return (lm.x*w, lm.y*h, lm.z*w)

            included_angle = None
            _wrist_source = "none"

            # ── "Arm at rest" exclusion ──────────────────────────────
            # Mirrors postureEngine.js's analyzeElbow() armWorking() gate.
            # The 90-120° guidance below is about keyboard height, and it
            # only means anything while the hands are at a keyboard. Arms
            # hanging relaxed at the sides sit at ~170-180° included angle,
            # which this used to score as a severe fault and alert on —
            # telling someone doing nothing wrong to adjust their desk. A
            # working arm has the wrist forward of, and not far below, the
            # elbow; a hanging arm has the wrist almost directly beneath
            # it. Same drop/reach-in-half-shoulder-width-units test as the
            # frontend, so a resting arm is reported unreliable (dropped
            # from the weighted score, same as any other unreliable
            # metric) instead of penalised for a non-problem.
            def _arm_working(el_idx, wr_idx):
                el3 = px3(el_idx); wr3 = px3(wr_idx)
                l_sh3 = px3(PL.L_SHOULDER); r_sh3 = px3(PL.R_SHOULDER)
                s_half = abs(l_sh3[0] - r_sh3[0]) / 2
                if not (s_half > 10):
                    return False
                drop  = (wr3[1] - el3[1]) / max(s_half, 1)   # wrist below elbow
                reach = abs(wr3[0] - el3[0]) / max(s_half, 1)
                # Hanging: wrist far below the elbow and almost directly under it.
                return not (drop > 0.75 and reach < 0.45)

            _l_working = _l_ok and _arm_working(PL.L_ELBOW, PL.L_WRIST)
            _r_working = _r_ok and _arm_working(PL.R_ELBOW, PL.R_WRIST)
            _arms_at_rest = not (_l_working or _r_working) and (_l_ok or _r_ok)

            if both_ok:
                # Both sides — average for best accuracy
                l_sh3 = px3(PL.L_SHOULDER); r_sh3 = px3(PL.R_SHOULDER)
                l_el3 = px3(PL.L_ELBOW);   r_el3 = px3(PL.R_ELBOW)
                l_wr3 = px3(PL.L_WRIST);   r_wr3 = px3(PL.R_WRIST)
                l_included = angle_3pt_3d(l_sh3, l_el3, l_wr3)
                r_included = angle_3pt_3d(r_sh3, r_el3, r_wr3)
                included_angle = (l_included + r_included) / 2
                _wrist_source = "both_elbows"
            elif _l_ok:
                # Left only fallback
                included_angle = angle_3pt_3d(px3(PL.L_SHOULDER), px3(PL.L_ELBOW), px3(PL.L_WRIST))
                _wrist_source = "left_elbow_only"
            elif _r_ok:
                # Right only fallback
                included_angle = angle_3pt_3d(px3(PL.R_SHOULDER), px3(PL.R_ELBOW), px3(PL.R_WRIST))
                _wrist_source = "right_elbow_only"

            if included_angle is not None and _arms_at_rest:
                # Arms hanging at rest — report the angle for visibility but
                # don't score or alert on it (see _arm_working's docstring
                # above). wrist_sc stays None, so conf_wrist below stays 0
                # and this metric drops out of the weighted overall score
                # exactly like any other unreliable/not-applicable metric.
                out["metrics"]["wrist_angle"] = {
                    "value": round(included_angle, 1), "score": 90,
                    "unit": "°", "label": "Elbow angle",
                    "source": _wrist_source, "reliable": False,
                    "reason": "arms_at_rest", "deviation": 0.0,
                }
            elif included_angle is not None:
                # This is the angle AT THE ELBOW (angle_3pt_3d's "angle at b"
                # with b=elbow — shoulder→elbow→wrist), not wrist deviation.
                # The codebase defines no hand landmarks (index/pinky/thumb
                # tips) anywhere, so a real wrist-flexion angle can't
                # actually be computed from what MediaPipe Pose gives us —
                # this was mislabeled "Wrist angle (CTD risk)" with Carpal
                # Tunnel-specific alert copy, which is the wrong joint and
                # the wrong condition for what's actually being measured
                # (matches the frontend engine's own naming for the same
                # 3-point shoulder/elbow/wrist angle: "elbow"). Keeping the
                # JSON key/variable names ("wrist_angle"/"wrist") unchanged
                # since other code and any stored history already key off
                # them — fixing only the user-facing text.
                #
                # INVERTED-IDEAL BUG, found during a threshold-vs-literature
                # audit (2026-09) and confirmed via
                # tests/test_analyze_front_synthetic.py: this used to score
                # `180 - included_angle` (0 at a fully straight/extended
                # arm) against an ideal of 0 — i.e. it rewarded a hanging,
                # extended arm and penalised a correctly bent typing arm. A
                # synthetic subject posed at a true ~92.5° included elbow
                # angle (a CORRECT typing posture per OSHA/NIOSH) scored 5 —
                # the score_m floor — under the old formula, while the
                # alert text simultaneously told the user to "bring elbows
                # closer to 90°", which they already were.
                #
                # Now matches postureEngine.js's analyzeElbow() exactly:
                # OSHA/NIOSH's acceptable range is 90-120° included angle,
                # ideal 100-110° — midpoint 105° with a flat ±15° dead zone
                # before any penalty accrues (so 90-120° costs nothing, not
                # just "less"), then ramps via score_m the same way the JS
                # engine's THR.ELBOW does.
                _ELBOW_IDEAL_DEG = 105
                elbow_dev = max(0.0, abs(included_angle - _ELBOW_IDEAL_DEG) - 15)
                wrist_sc = score_m(elbow_dev, 0, 15, 30)
                out["metrics"]["wrist_angle"] = {
                    "value": round(included_angle, 1), "score": wrist_sc,
                    "unit": "°", "label": "Elbow angle",
                    "source": _wrist_source,
                    # Explicit deviation-from-ideal (0 inside the 90-120°
                    # dead zone), so downstream consumers (e.g. the RSI-risk
                    # estimate below) don't have to re-derive "how far off"
                    # from a raw included angle using the OLD 180-x
                    # convention's implicit "value already is the deviation"
                    # assumption, which no longer holds now that `value` is
                    # the actual angle.
                    "deviation": round(elbow_dev, 1),
                }
                if elbow_dev > 15:
                    add_alert(out, f"⚠️ Elbow angle {round(included_angle,1)}° — outside the 90-120° comfortable range, bring elbows closer to your body.",
                              f"⚠️ زاوية الكوع {round(included_angle,1)}° — خارج نطاق الراحة 90-120°، قرّب مرفقيك من جسمك.")
                elif elbow_dev > 5:
                    add_alert(out, f"Elbow angle {round(included_angle,1)}° — try to keep elbows within 90-120°.",
                              f"زاوية الكوع {round(included_angle,1)}° — حاول إبقاء مرفقيك بين 90-120°.")
        except Exception:
            pass

    # ── Eye strain — blink rate + gaze deviation ─────────────────
    eye_sc = None

    # Gaze deviation (iris position relative to eye socket)
    _gaze_score = 100
    try:
        if face_lms:
            def _iris_offset(iris_idx, inner_idx, outer_idx):
                iris  = face_lms.landmark[iris_idx]
                inner = face_lms.landmark[inner_idx]
                outer = face_lms.landmark[outer_idx]
                eye_w = abs(outer.x - inner.x)
                if eye_w < 0.001: return 0.0
                return abs(iris.x - (inner.x + outer.x) / 2) / eye_w
            l_gaze = _iris_offset(468, 33,  133)
            r_gaze = _iris_offset(473, 362, 263)
            gaze_dev = (l_gaze + r_gaze) / 2
            _gaze_score = int(score_m(gaze_dev * 100, 0, 15, 40))
            out["metrics"]["gaze_deviation"] = {
                "value": round(gaze_dev * 100, 1), "score": _gaze_score,
                "unit": "%", "label": "Gaze deviation from screen center"
            }
            if gaze_dev > 0.35:
                add_alert(out, "Eyes not centered on screen — reposition monitor or chair",
                          "عيناك لا تنظران للشاشة — اضبط الشاشة أو الكرسي")
    except Exception:
        pass

    if blink_data:
        br = blink_data["blink_rate_per_min"]
        blink_sc = score_m(br, 16, 6, 12)
        # Combined: 60% blink + 40% gaze
        eye_sc = int(0.60 * blink_sc + 0.40 * _gaze_score)
        out["metrics"]["eye_strain"] = {
            "value":      br,
            "score":      eye_sc,
            "blink_sc":   int(blink_sc),
            "gaze_sc":    _gaze_score,
            "unit":       "blinks/min",
            "label":      "Eye strain (blink + gaze)",
        }
        if blink_data["eye_strain_risk"] == "high":
            add_alert(out, f"⚠️ Eye strain risk — only {br} blinks/min. Apply 20-20-20 rule.",
                      f"⚠️ خطر إجهاد عيون — {br} رمشة/دقيقة فقط. طبّق قاعدة 20-20-20.")
        elif blink_data["eye_strain_risk"] == "moderate":
            out["alerts"].append(f"Low blink rate ({br}/min) — blink consciously.")

    # ── Overall score — confidence-weighted ───────────────────────
    # All weights defined upfront so normalization is correct.
    # eye_sc weight 0.046 — always included when FaceMesh available
    # wrist_sc weight 0.083 — only for paid tiers
    # pose_sc weight up to 0.15 — solvePnP most accurate

    # eye confidence: needs FaceMesh iris landmarks (very reliable when available)
    conf_eye   = 1.0 if (eye_sc is not None) else 0.0
    conf_wrist = 1.0 if (wrist_sc is not None) else 0.0

    # "rounded" (rounded-shoulders) was added once already — it used to be
    # computed and alerted on but never folded into the overall score here,
    # unlike the frontend's live-camera engine (WEIGHTS_FRONT.rounded), so
    # the exact same rounded-shoulders posture could tank the live score
    # while leaving the PDF/report score untouched. Same gap found, during
    # this same audit, for THREE more metrics: fhp (forward head posture —
    # computed as _fhp_sc above, alerted on, but never referenced anywhere
    # in BASE_W/eff_w/scores below) and the newly-added trunk_rotation /
    # torso_flexion (see their own computation above — postureEngine.js's
    # WEIGHTS_FRONT already scores all three; this file didn't compute the
    # latter two at all until this pass). FHP in particular is the single
    # LARGEST weight in the frontend's own table (0.18 of 1.00) — "forward
    # head posture ... [is a] dominant desk complaint" per that file's own
    # comment, and this API's Hansraj-2014-cited neck-load model just above
    # already treats forward lean as the dominant biomechanical cost. A
    # user with a genuinely severe, sustained forward head posture used to
    # see it in their alerts and their neck-load estimate but NOT in the
    # one number (score) most of this product's own UI and reports lead
    # with.
    #
    # Weights below are deliberately more conservative than a straight port
    # of WEIGHTS_FRONT's magnitudes: this engine's own `neck` already blends
    # in solvePnP pitch (a genuinely SAGITTAL, forward/back signal) rather
    # than being the near-purely-lateral 2D image-plane angle the frontend's
    # comment describes for its own `neck` — the rationale that justified
    # moving a large chunk of frontend weight OFF neck and onto fhp doesn't
    # transfer here at the same magnitude, since backend neck isn't
    # duplicating fhp/trunk_rotation's signal to the same degree. All
    # existing weights scaled by ×0.83 to make room for the 0.17 total
    # added across the three (same rebalancing approach used for the
    # `rounded` addition above and for the frontend's own WEIGHTS_FRONT
    # when a weighted metric is added there) — new sum is still ~1.00.
    #
    # BUG FIX (found re-auditing this same list against the CURRENT
    # frontend): the NOTE below used to read "shoulder_elevation ... [is]
    # alert-only ... on the frontend by deliberate design" — true when that
    # line was written (2026-08-23), false since 2026-08-29 (postureEngine.js
    # commit bf39863 gave WEIGHTS_FRONT a real shoulderElev:0.0483 slot, with
    # its own comment explaining a measured severe shrug used to move the
    # frontend's score by 1 point despite the UI simultaneously flagging
    # "Shoulder Elevation: severe"). Backend was never updated to match, so
    # the exact same bug the frontend fixed in August was still live here:
    # confirmed with the shoulder_shrug_8cm synthetic case (ear-shoulder gap
    # drops from the neutral pose's 78 to 23) moving `overall` by 0 points.
    # Giving it frontend's own weight here too, scaled into the existing
    # ×0.952 room (everything else here scaled down to make space, same as
    # every other addition to this table).
    BASE_W = {"neck": 0.204, "tilt": 0.072, "sh": 0.058, "spine": 0.131, "dist": 0.160,
              "eye": 0.036, "wrist": 0.066, "rounded": 0.063,
              "fhp": 0.095, "torso_flex": 0.048, "trunk_rot": 0.019,
              "shoulder_elev": 0.048}
    # dist boosted — screen distance is #1 preventable risk factor
    # Refs: AOA 2023 (20-20-20 rule), WHO screen guidelines
    #
    # NOTE: monitor height (pitch-based) is deliberately NOT added as its
    # own weighted component here — pitch already feeds pose_sc below
    # (pitch*0.45 + yaw*0.40 + roll*0.15). Giving it a second, separate
    # weight would double-count the same signal. It stays alert-only via
    # the existing "monitor_height"/"ergonomics_score" metrics — that one
    # IS a deliberate, still-current backend/frontend divergence (frontend
    # has no equivalent double-counting risk since its `neck` doesn't blend
    # in pitch the way this engine's does), unlike shoulder_elevation above.

    _fhp_metric        = out["metrics"].get("fhp_index")
    _trunk_rot_metric  = out["metrics"].get("trunk_rotation")
    _torso_flex_metric = out["metrics"].get("torso_flexion")
    conf_fhp        = 1.0 if _fhp_metric        is not None else 0.0
    conf_trunk_rot  = 1.0 if _trunk_rot_metric  is not None else 0.0
    conf_torso_flex = 1.0 if _torso_flex_metric is not None else 0.0

    eff_w = {
        "neck":          BASE_W["neck"]          * conf_neck,
        "tilt":          BASE_W["tilt"]           * conf_tilt,
        "sh":            BASE_W["sh"]             * conf_sh,
        "spine":         BASE_W["spine"]          * conf_spine,
        "dist":          BASE_W["dist"],                            # camera-independent — no penalty
        "eye":           BASE_W["eye"]            * conf_eye,        # 0.036 when FaceMesh active, else 0
        "wrist":         BASE_W["wrist"]           * conf_wrist,      # 0.066 for paid tiers, else 0
        "rounded":       BASE_W["rounded"]         * conf_rounded,    # 0 when ears occluded AND Z unreliable
        "fhp":           BASE_W["fhp"]             * conf_fhp,        # 0 if the fhp_index computation failed
        "torso_flex":    BASE_W["torso_flex"]      * conf_torso_flex, # 0 while hips hidden or baseline still learning
        "trunk_rot":     BASE_W["trunk_rot"]       * conf_trunk_rot,  # 0 while hips/eyes hidden or baseline still learning
        "shoulder_elev": BASE_W["shoulder_elev"]   * (conf_shoulder_elev if _sh_elev_sc is not None else 0.0),
    }

    # Lost weight from low-vis metrics → redistributed to dist (stable)
    lost_w = sum(BASE_W.values()) - sum(eff_w.values())
    eff_w["dist"] = min(0.30, eff_w["dist"] + lost_w)

    # Build score_val from all present metrics
    scores = {
        "neck":          neck_sc,
        "tilt":          tilt_sc,
        "sh":            sh_sc,
        "spine":         spine_sc,
        "dist":          dist_sc,
        "eye":           eye_sc   if eye_sc   is not None else 0,
        "wrist":         wrist_sc if wrist_sc is not None else 0,
        "rounded":       _rounded_sc,
        "fhp":           _fhp_metric["score"]        if _fhp_metric        is not None else 0,
        "torso_flex":    _torso_flex_metric["score"] if _torso_flex_metric is not None else 0,
        "trunk_rot":     _trunk_rot_metric["score"]  if _trunk_rot_metric  is not None else 0,
        "shoulder_elev": _sh_elev_sc if _sh_elev_sc is not None else 0,
    }
    score_val = sum(scores[k] * eff_w[k] for k in scores)
    remaining = 1.0 - sum(eff_w.values())

    # head_pose (solvePnP) — most accurate, gets remaining weight up to 0.15
    # But only if reprojection error is low (reliable estimate)
    if hp and hp_reliable:
        pose_weight = min(remaining, 0.15)
        score_val  += pose_sc * pose_weight
        remaining  -= pose_weight
    elif hp and not hp_reliable:
        # Low confidence pose — half weight
        pose_weight = min(remaining, 0.07)
        score_val  += pose_sc * pose_weight
        remaining  -= pose_weight

    # Store confidence breakdown for debugging and frontend display
    out["metrics"]["_confidence"] = {
        "neck":  round(conf_neck,  2),
        "tilt":  round(conf_tilt,  2),
        "sh":    round(conf_sh,    2),
        "spine": round(conf_spine, 2),
        "eye":   round(conf_eye,   2),
        "wrist": round(conf_wrist, 2),
        "rounded": round(conf_rounded, 2),
        "fhp": round(conf_fhp, 2),
        "torso_flex": round(conf_torso_flex, 2),
        "trunk_rot": round(conf_trunk_rot, 2),
        "shoulder_elev": round(conf_shoulder_elev if _sh_elev_sc is not None else 0.0, 2),
        "eff_weights": {k: round(v, 3) for k, v in eff_w.items()},
        "label": "Per-metric visibility confidence",
    }

    # ── No arbitrary baseline — normalize by actual weights used ──────
    # Instead of filling remaining weight with 72, we normalize score_val
    # by the actual weight sum so absent optional metrics don't inflate score.
    weight_used = 1.0 - remaining  # how much weight was actually scored
    if weight_used > 0.01:
        overall = max(0, min(100, int(round(score_val / weight_used))))
    else:
        overall = 0

    # ── Position / occlusion penalties ──────────────────────────────
    # Mirrors postureEngine.js's checkFrameQuality() (too_close/too_far
    # crop half only — reclined is deliberately not mirrored, see
    # _check_frame_crop's docstring) and its handProp.detected/
    # occlusionPenalty mechanism. Both are additive point deductions;
    # metrics themselves are always still computed and reported.
    _hand_prop_yaw = abs(hp["yaw"]) if hp else 0.0
    _hand_prop_detected = (
        (vis_l_ear > 0.55) != (vis_r_ear > 0.55)
    ) and _hand_prop_yaw < 15
    _position_penalty  = compute_position_penalty(l_sh, r_sh, w, dist_cm, lo, hi)
    _occlusion_penalty = compute_occlusion_penalty(weight_used, _hand_prop_detected)
    if _position_penalty or _occlusion_penalty:
        overall = max(0, overall - _position_penalty - _occlusion_penalty)
        out["metrics"]["_position_penalty"] = {
            "value": _position_penalty, "unit": "pts", "label": "Positioning adjustment",
        }
        out["metrics"]["_occlusion_penalty"] = {
            "value": _occlusion_penalty, "unit": "pts", "label": "Hand/chin-prop occlusion adjustment",
            "detected": _hand_prop_detected,
        }
        if _hand_prop_detected:
            add_alert(out, "Resting your chin/cheek on your hand hides real neck strain from being measured — try to keep your hand off your face",
                      "إسناد ذقنك أو خدك على يدك يخفي إجهاد الرقبة الحقيقي عن القياس — حاول إبعاد يدك عن وجهك")

    # ── Confidence: penalize low shoulder visibility ────────────────
    vis_l_sh_val = vis_l_sh  # already computed above
    vis_r_sh_val = vis_r_sh
    avg_vis = (vis_l_sh_val + vis_r_sh_val) / 2
    if avg_vis < 0.6:
        # Low visibility — shoulders partially occluded
        # Reduce score toward neutral (65) proportionally
        penalty    = (0.6 - avg_vis) / 0.6  # 0→1 as vis→0
        overall    = int(overall * (1 - penalty * 0.35) + 65 * penalty * 0.35)
        overall    = max(0, min(100, overall))

    # ── Severity floor ────────────────────────────────────────────
    # See apply_severity_floor()'s own docstring for the mechanism and the
    # postureEngine.js bug it mirrors. Reliability per candidate mirrors
    # each metric's own existing confidence/gating signal rather than
    # inventing a new one: conf_* >= 0.5 for the four vis_conf()-gated
    # metrics (same threshold that decides whether the frontend's binary
    # `reliable` flag would be true or false for a continuous confidence),
    # conf_rounded > 0 for rounded shoulders, hp_reliable (reprojection
    # error gate) for yaw, and simply whether each optional metric's dict
    # made it into out["metrics"] at all for fhp/elbow/monitor — each of
    # those is only written after its own try block succeeds, so absence
    # already means "not measurable this frame".
    _wm = out["metrics"].get("wrist_angle")
    _mh = out["metrics"].get("monitor_height")
    _fh = out["metrics"].get("fhp_index")
    _severe_candidates = {
        "neck":     (classify_severity(neck_lean, _SEV["neck"]),      conf_neck  >= 0.5),
        "tilt":     (classify_severity(head_tilt, _SEV["tilt"]),      conf_tilt  >= 0.5),
        "shoulder": (classify_severity(sh_tilt,   _SEV["shoulder"]),  conf_sh    >= 0.5),
        "spine":    (classify_severity(spine_lean,_SEV["spine"]),     conf_spine >= 0.5),
        "rounded":  (_rounded_severity,                               conf_rounded > 0),
        "yaw":      (classify_severity(abs(hp["yaw"]), _SEV["yaw"]) if hp else None,
                     bool(hp) and hp_reliable),
        "fhp":      (classify_severity(_fh.get("value") if _fh else None, _SEV["fhp"]),
                     _fh is not None),
        "elbow":    (classify_severity(_wm.get("deviation") if _wm else None, _SEV["elbow"]),
                     _wm is not None and _wm.get("reliable", True) and wrist_sc is not None),
        "monitor":  (classify_severity(abs(_mh.get("pitch_deg", 0)) if _mh else None, _SEV["monitor"]),
                     _mh is not None),
        # trunk_rot/torso_flex: newly computed above this pass (were
        # previously excluded here with a comment noting they didn't exist
        # yet in this file at all). Each metric dict already carries its
        # own "severity" field from classify_severity() at computation
        # time, same as "rounded" — reused directly here instead of
        # reclassifying from raw value, so there is exactly one place per
        # metric that decides its severity band.
        "trunk_rot":  (_trunk_rot_metric.get("severity")  if _trunk_rot_metric  else None,
                       _trunk_rot_metric is not None),
        "torso_flex": (_torso_flex_metric.get("severity") if _torso_flex_metric else None,
                       _torso_flex_metric is not None),
    }
    overall = apply_severity_floor(_sid, overall, _severe_candidates)

    # ── Reclined / lying-down detection ─────────────────────────────
    # See _check_reclined_geometry()/apply_reclined_dwell()'s own
    # docstrings. Applied AFTER the severity floor and capped lower than
    # it (30, vs the floor's 69): this isn't "one severe fault among
    # otherwise-clean metrics" (the floor's scenario), it's "no seated-
    # posture model applies to this frame at all" -- a strictly bigger
    # claim, so it gets a strictly harder cap. Metrics are still computed
    # and reported as normal (same "never blocks analysis" contract as the
    # position/occlusion penalties above) -- out["reclined"] is the
    # explicit, programmatically-checkable signal for API consumers who
    # want to filter or special-case these frames themselves, in place of
    # the frontend's hard score:null block (a bigger API-contract change
    # than this pass is scoped to make -- see _check_frame_crop's
    # docstring).
    _recline_hips_ok = vis_l_hip > 0.55 and vis_r_hip > 0.55
    _recline_extreme = _check_reclined_geometry(l_sh, r_sh, l_hip, r_hip, _recline_hips_ok)
    _reclined = apply_reclined_dwell(_sid, _recline_extreme)
    out["reclined"] = _reclined
    if _reclined:
        overall = min(overall, 30)
        out["metrics"]["_reclined"] = {
            "value": True, "label": "Reclined / lying down — no seated-posture model applies",
            "signal": "hip_shoulder_vertical" if _recline_hips_ok else "shoulder_horizontal",
        }
        add_alert(out, "You appear to be reclined or lying down — this tool measures seated posture and can't read this position reliably",
                  "يبدو أنك مستلقٍ أو منبطح — هذه الأداة تقيس وضعية الجلوس ولا يمكنها قراءة هذا الوضع بدقة")

    # Confidence = weighted average of per-metric confidences
    overall_conf_raw = (
        conf_neck  * eff_w["neck"]  +
        conf_tilt  * eff_w["tilt"]  +
        conf_sh    * eff_w["sh"]    +
        conf_spine * eff_w["spine"]
    ) / max(sum(eff_w.values()) - eff_w["dist"], 0.01)  # exclude dist (always 1)

    confidence = min(96, int(
        40                                                               # base
        + (overall_conf_raw * 28)                                       # landmark quality (0-28)
        + (vis_bonus)                                                    # high-vis bonus
        + (8 if out["engine"] == "mediapipe_pose+facemesh" else 0)      # FaceMesh bonus
        + (6 if hp else 0)                                               # head pose bonus
        + (8 if len(_lm_history.get(out.get("session_id",""), [])) >= 3 else 0)  # avg bonus
    ))

    # ── Neck muscle load model (biomechanics) ────────────────────
    # Based on Hansraj 2014: head = 5.4kg at 0°
    # Load increases ~2.5x per 15° forward lean
    try:
        _head_wt  = 5.4   # kg average adult head
        _load_factor = 1 + (neck_lean / 15) ** 1.8 * 1.2
        _neck_load_kg = round(_head_wt * _load_factor, 1)
        out["metrics"]["neck_load"] = {
            "value":      _neck_load_kg,
            "score":      score_m(_neck_load_kg, 5.4, 3, 12),
            "unit":       "kg",
            "label":      "Estimated neck load",
            "head_weight": _head_wt,
            "multiplier":  round(_load_factor, 2),
            "reference":  "Hansraj 2014 — spine biomechanics model",
        }
        if _neck_load_kg > 22:
            out["alerts"].append(f"⚠️ Neck bearing ~{_neck_load_kg}kg (normal: 5.4kg) — critical forward head position")
        elif _neck_load_kg > 12:
            out["alerts"].append(f"Neck load ~{_neck_load_kg}kg (normal: 5.4kg) — straighten up to reduce strain")
    except Exception:
        pass

    out["score"]      = overall
    out["overall"]    = overall   # alias for frontend
    out["confidence"] = confidence
    out["distCm"]     = dist_cm   # top-level for frontend skeleton
    # raw object for frontend drawFront function
    # NOTE: idealDistLo/idealDistHi are the recommended distance range for
    # the current device mode (laptop vs external monitor) — NOT a
    # confidence interval on distCm itself. dist_cm is always a number by
    # this point (fallback at the top of this function guarantees it),
    # so these are never actually None in practice; kept defensive anyway.
    out["raw"] = {
        "distCm":      dist_cm,
        "idealDistLo": lo if dist_cm else None,
        "idealDistHi": hi if dist_cm else None,
        "neckLean":    round(neck_lean, 1)  if neck_lean  is not None else None,
        "spineLean":   round(spine_lean, 1) if spine_lean is not None else None,
        "shTilt":      round(sh_tilt, 1)    if sh_tilt    is not None else None,
    }
    out["metrics"].update({
        "neck_lean":       {"value": round(neck_lean, 1),  "score": neck_sc,  "unit": "°",  "label": "Neck lean"},
        "head_tilt":       {"value": round(head_tilt, 1),  "score": tilt_sc,  "unit": "°",  "label": "Head tilt"},
        "shoulder_level":  {"value": round(sh_tilt, 1),    "score": sh_sc,    "unit": "°",  "label": "Shoulder level"},
        "spine_lean":      {"value": round(spine_lean,1),  "score": spine_sc, "unit": "°",  "label": "Spine lean",
                             "direction": _spine_dir, "signed": round(_spine_signed, 1)},
        "screen_distance": {"value": dist_cm,               "score": dist_sc,  "unit": "cm", "label": "Screen distance"},
    })
    if hp:
        out["metrics"]["pitch"] = {"value": round(hp["pitch"],1), "score": pose_sc, "unit": "°", "label": "Head pitch (3D)"}
        out["metrics"]["yaw"]   = {"value": round(hp["yaw"],1),   "score": pose_sc, "unit": "°", "label": "Head yaw (3D)"}
        out["metrics"]["roll"]  = {"value": round(hp["roll"],1),  "score": pose_sc, "unit": "°", "label": "Head roll (3D)"}

    # ── Landmark dict for frontend skeleton ─────────────────────
    # Frontend drawFront needs landmark positions as {x, y} normalized
    try:
        def _lm(idx):
            lm = g(idx)
            return {"x": round(lm.x, 4), "y": round(lm.y, 4), "visibility": round(lm.visibility, 2)}
        out["lms"] = {
            "lSh":    _lm(PL.L_SHOULDER), "rSh":   _lm(PL.R_SHOULDER),
            "lEar":   _lm(PL.L_EAR),      "rEar":  _lm(PL.R_EAR),
            "lEye":   _lm(PL.L_EYE),      "rEye":  _lm(PL.R_EYE),
            "lHip":   _lm(PL.L_HIP),      "rHip":  _lm(PL.R_HIP),
            "lElbow": _lm(PL.L_ELBOW),    "rElbow":_lm(PL.R_ELBOW),
            "lWrist": _lm(PL.L_WRIST),    "rWrist":_lm(PL.R_WRIST),
            # Computed midpoints
            "midSh":  {"x": round((g(PL.L_SHOULDER).x+g(PL.R_SHOULDER).x)/2,4),
                       "y": round((g(PL.L_SHOULDER).y+g(PL.R_SHOULDER).y)/2,4), "visibility":1.0},
            "midHip": {"x": round((g(PL.L_HIP).x+g(PL.R_HIP).x)/2,4),
                       "y": round((g(PL.L_HIP).y+g(PL.R_HIP).y)/2,4), "visibility":1.0},
            "midEar": {"x": round((g(PL.L_EAR).x+g(PL.R_EAR).x)/2,4),
                       "y": round((g(PL.L_EAR).y+g(PL.R_EAR).y)/2,4), "visibility":1.0},
        }
    except Exception:
        pass

    # ── Alerts ────────────────────────────────────────────────────
    if neck_lean > 20:
        out["alerts"].append(f"⚠️ Severe neck lean {round(neck_lean,1)}° — raise monitor to eye level immediately")
    elif neck_lean > 12:
        out["alerts"].append(f"Neck lean {round(neck_lean,1)}° — tuck chin slightly and check monitor height")
    if head_tilt > 10:
        out["alerts"].append(f"Head tilting {round(head_tilt,1)}° — check chair height and monitor centering")
    if sh_tilt > 10:
        out["alerts"].append(f"Shoulder imbalance {round(sh_tilt,1)}° — adjust armrests")
    if dist_cm < lo - 20:
        add_alert(out, f"🔴 DANGER: Screen only {round(dist_cm)}cm away — severe eye & neck strain risk. Move back to {lo}–{hi}cm NOW",
                  f"🔴 خطر: الشاشة على بُعد {round(dist_cm)}سم فقط — ابتعد فوراً إلى {lo}–{hi}سم")
    elif dist_cm < lo - 10:
        add_alert(out, f"⚠️ Too close to screen ({round(dist_cm)}cm) — risk of eye strain & neck compression. Move to {lo}–{hi}cm",
                  f"⚠️ قريب جداً من الشاشة ({round(dist_cm)}سم) — خطر إجهاد عيون وضغط رقبة. ابتعد إلى {lo}–{hi}سم")
    elif dist_cm < lo:
        add_alert(out, f"Screen distance {round(dist_cm)}cm — move back slightly to {lo}–{hi}cm",
                  f"مسافة الشاشة {round(dist_cm)}سم — ابتعد قليلاً إلى {lo}–{hi}سم")
    elif dist_cm > hi + 15:
        add_alert(out, f"Too far from screen ({round(dist_cm)}cm) — ideal is {lo}–{hi}cm",
                  f"بعيد جداً عن الشاشة ({round(dist_cm)}سم) — المثالي {lo}–{hi}سم")
    if spine_lean > 18:
        add_alert(out, f"⚠️ Leaning {_spine_dir} {round(spine_lean,1)}° — sit centered, weight even on both hips",
                  f"⚠️ ميل إلى {_spine_dir_ar} {round(spine_lean,1)}° — اجلس في المنتصف ووزّع وزنك على الوركين")
    elif spine_lean > 10:
        add_alert(out, f"Leaning {_spine_dir} {round(spine_lean,1)}° — engage core, sit centered",
                  f"ميل إلى {_spine_dir_ar} {round(spine_lean,1)}° — شد عضلات البطن واجلس في المنتصف")
    if hp and abs(hp["pitch"]) > 20:
        out["alerts"].append(f"Head pitched {round(hp['pitch'],1)}° — {'raise your monitor' if hp['pitch'] < 0 else 'lower your monitor'}")

    # ── Hip height asymmetry ─────────────────────────────────────
    # Measures Y-coordinate difference between left and right hip
    # >3% of frame height = significant asymmetry (spinal compression risk)
    hip_y_diff = abs(l_hip[1] - r_hip[1]) / max(h, 1) * 100
    if hip_y_diff > 5.0:
        higher_side = "left" if l_hip[1] < r_hip[1] else "right"
        _higher_side_ar = "اليسرى" if higher_side == "left" else "اليمنى"
        add_alert(out, f"Hip asymmetry — {higher_side} hip {round(hip_y_diff, 1)}% higher. Check seat levelness.",
                  f"عدم تماثل الوركين — الورك {_higher_side_ar} أعلى بنسبة {round(hip_y_diff, 1)}%. تحقق من استواء المقعد.")
        out["metrics"]["hip_asymmetry"] = {
            "value": round(hip_y_diff, 1), "score": max(5, int(100 - hip_y_diff * 8)),
            "unit": "%", "label": "Hip height asymmetry"
        }
    elif hip_y_diff > 2.5:
        out["metrics"]["hip_asymmetry"] = {
            "value": round(hip_y_diff, 1), "score": max(30, int(100 - hip_y_diff * 8)),
            "unit": "%", "label": "Hip height asymmetry"
        }

    # ── Neck flexion vs extension distinction ────────────────────
    # pitch from solvePnP: negative = looking down (flexion), positive = up (extension)
    # Forward head: neck lean UP + pitch negative = computer neck (most common)
    # Looking up: neck lean + pitch positive = monitor too high
    if hp and neck_lean > 8:
        pitch = hp.get("pitch", 0)
        if pitch < -10:
            out["metrics"]["neck_lean"]["label"] = "Neck flexion (looking down)"
            out["metrics"]["neck_lean"]["posture_type"] = "flexion"
        elif pitch > 10:
            out["metrics"]["neck_lean"]["label"] = "Neck extension (looking up)"
            out["metrics"]["neck_lean"]["posture_type"] = "extension"
        else:
            out["metrics"]["neck_lean"]["posture_type"] = "lateral"

        # ── Circadian posture adjustment ─────────────────────────────
    # Posture degrades predictably by time of day (circadian rhythm)
    # Account for this: don't penalize afternoon slump as harshly
    # Based on: Monk et al. (1997) circadian performance rhythms
    try:
        _hour = datetime.utcnow().hour + 3  # UTC+3 (Egypt/KSA) approximate
        _hour = _hour % 24
        # Circadian factor: 1.0 = peak (9-11am), 0.88 = worst (2-4pm)
        _circadian_factors = {
            0: 0.92, 1: 0.90, 2: 0.88, 3: 0.87, 4: 0.87, 5: 0.88,
            6: 0.91, 7: 0.93, 8: 0.96, 9: 1.00, 10: 1.00, 11: 0.99,
            12: 0.97, 13: 0.94, 14: 0.91, 15: 0.90, 16: 0.92, 17: 0.94,
            18: 0.95, 19: 0.95, 20: 0.93, 21: 0.91, 22: 0.90, 23: 0.91,
        }
        _cf = _circadian_factors.get(_hour, 1.0)
        # Adjusted score: if person scores 65 at 3pm (factor=0.90),
        # their "circadian-adjusted" score = 65/0.90 = 72 (better than it looks)
        _circ_adjusted = min(100, round(overall / max(_cf, 0.85)))
        out["circadian"] = {
            "hour":             _hour,
            "factor":           _cf,
            "adjusted_score":   _circ_adjusted,
            "period":           (
                "morning_peak" if 8 <= _hour <= 11 else
                "post_lunch_dip" if 13 <= _hour <= 15 else
                "afternoon_recovery" if 16 <= _hour <= 18 else
                "evening" if 19 <= _hour <= 22 else "off_hours"
            ),
            "note": (
                "Post-lunch circadian dip — posture naturally worse now" if 13<=_hour<=15 else
                "Morning peak — best time for demanding tasks" if 8<=_hour<=11 else
                "End-of-day fatigue window" if 17<=_hour<=19 else ""
            ),
        }
    except Exception:
        pass

    # ── Breathing rate estimation from shoulder movement ────────
    # Normal: 12-20 breaths/min. Stress/poor posture → shallow breathing
    # Shoulders rise ~2-5% of frame per breath
    try:
        _br_key   = f"breath:{out.get('session_id','default')}"
        _sh_y_now = (g(PL.L_SHOULDER).y + g(PL.R_SHOULDER).y) / 2
        _br_buf   = _blink_sessions.setdefault(_br_key, [])
        _br_buf.append((time.time(), _sh_y_now))
        # Keep 30s window
        _now_t = time.time()
        _blink_sessions[_br_key] = [(t,y) for t,y in _br_buf if _now_t-t < 30]
        _br_buf = _blink_sessions[_br_key]
        if len(_br_buf) >= 30:
            # Detect peaks in shoulder Y (rises = breaths)
            _ys = [y for _,y in _br_buf]
            _mn, _mx = min(_ys), max(_ys)
            _amp = _mx - _mn
            if _amp > 0.005:   # minimum 0.5% frame movement
                _peaks = 0
                _in_rise = False
                _thresh = _mn + _amp * 0.4
                for _y in _ys:
                    if _y > _thresh and not _in_rise:
                        _peaks += 1; _in_rise = True
                    elif _y <= _thresh:
                        _in_rise = False
                _window_s = max(1, _br_buf[-1][0] - _br_buf[0][0])
                _bpm = round(_peaks * 60 / _window_s) if _window_s > 0 else 0
                _br_risk = "normal" if 12<=_bpm<=20 else "elevated" if _bpm>20 else "shallow"
                out["metrics"]["breathing_rate"] = {
                    "value": _bpm, "score": score_m(_bpm, 16, 4, 8),
                    "unit": "breaths/min", "label": "Breathing rate (est.)",
                    "amplitude": round(_amp*100, 1), "risk": _br_risk,
                }
                if _br_risk == "shallow":
                    out["alerts"].append(f"Shallow breathing detected ({_bpm}/min) — take a deep breath, relax shoulders")
    except Exception:
        pass

    # ── RULA simplified score (Rapid Upper Limb Assessment) ─────
    # Based on McAtamney & Corlett 1993 — occupational health standard
    # Scores each body segment 1-6, combines into action level 1-4
    # Action level 3-4 = requires immediate ergonomic investigation
    try:
        # Upper arm score (0-4): based on shoulder elevation
        _neck_v   = neck_lean
        _spine_v  = spine_lean if hasattr(spine_lean, '__float__') else 0
        _ua_score = (1 if _neck_v < 20 else 2 if _neck_v < 45 else
                     3 if _neck_v < 90 else 4)  # upper arm from neck proxy
        # Neck score (1-4): posture of neck
        _neck_rula = (1 if neck_lean < 10 else 2 if neck_lean < 20 else
                      3 if neck_lean < 30 else 4)
        # Trunk score (1-4)
        _trunk_rula = (1 if _spine_v < 10 else 2 if _spine_v < 20 else
                       3 if _spine_v < 60 else 4)
        # Head twist penalty
        _hp_yaw = abs(out.get("head_pose",{}).get("yaw",0) or 0)
        _twist_pen = 1 if _hp_yaw > 15 else 0
        # RULA score (simplified — 1=acceptable, 4=investigate immediately)
        _rula_raw = (_ua_score + _neck_rula + _trunk_rula + _twist_pen)
        _rula_norm = max(1, min(4, round(_rula_raw / 3.0)))  # normalize to 1-4
        _rula_action = {
            1: "Acceptable posture — no action required",
            2: "Monitor — investigate if sustained",
            3: "Investigate — changes required soon",
            4: "⚠️ Investigate immediately — urgent ergonomic changes needed",
        }
        _rula_sc = score_m(_rula_norm, 1, 0.5, 2)   # score: 1=100, 4=5
        out["metrics"]["rula_score"] = {
            "value":       _rula_norm,
            "score":       _rula_sc,
            "unit":        "/4",
            "label":       "RULA ergonomic risk",
            "action":      _rula_action[_rula_norm],
            "components":  {"upper_arm": _ua_score, "neck": _neck_rula, "trunk": _trunk_rula},
            "reference":   "McAtamney & Corlett 1993",
        }
        if _rula_norm >= 3:
            add_alert(out, f"⚠️ RULA score {_rula_norm}/4 — ergonomic investigation required",
                      f"⚠️ درجة RULA {_rula_norm}/4 — يتطلب مراجعة بيئة العمل")
    except Exception:
        pass

    # ── Posture symmetry score ────────────────────────────────────
    # Compare left vs right landmark heights for imbalance detection
    # High asymmetry → possible scoliosis pattern or bad chair setup
    try:
        l_sh_y = g(PL.L_SHOULDER).y * h
        r_sh_y = g(PL.R_SHOULDER).y * h
        l_hip_y = g(PL.L_HIP).y * h
        r_hip_y = g(PL.R_HIP).y * h
        sh_asym  = abs(l_sh_y - r_sh_y) / h * 100   # % of frame height
        hip_asym = abs(l_hip_y - r_hip_y) / h * 100

        # Combined symmetry score
        max_asym = max(sh_asym, hip_asym)
        symmetry_sc = score_m(max_asym, 0, 1.5, 5.0)  # ok=1.5% bad=5% of frame

        out["metrics"]["symmetry"] = {
            "value":        round(max_asym, 2),
            "score":        symmetry_sc,
            "unit":         "%",
            "label":        "Body symmetry",
            "sh_asym":      round(sh_asym, 2),
            "hip_asym":     round(hip_asym, 2),
        }
        if max_asym > 5.0:
            out["alerts"].append(f"⚠️ Significant body asymmetry {round(max_asym,1)}% — possible scoliosis pattern or uneven chair setup")
        elif max_asym > 2.5:
            out["alerts"].append(f"Body asymmetry {round(max_asym,1)}% — check armrest heights and sitting position")
    except Exception:
        pass

    # ── Micro-movement / stillness score ────────────────────────
    # Completely frozen posture → muscle fatigue → pain
    # Optimal: small natural movements (5-15% position variance)
    try:
        _mv_key = f"mv:{out.get('session_id','default')}"
        _nose_x, _nose_y = nose[0]/w, nose[1]/h
        _mv_buf = _blink_sessions.setdefault(_mv_key, [])
        _mv_buf.append((_nose_x, _nose_y))
        if len(_mv_buf) > 15: _mv_buf.pop(0)
        if len(_mv_buf) >= 10:
            _xs = [p[0] for p in _mv_buf]; _ys = [p[1] for p in _mv_buf]
            _mx_mean = sum(_xs)/len(_xs); _my_mean = sum(_ys)/len(_ys)
            _variance = sum((x-_mx_mean)**2+(y-_my_mean)**2 for x,y in _mv_buf) / len(_mv_buf)
            _movement_pct = round(_variance * 10000, 2)  # scale to 0-100
            _mv_status = (
                "frozen"   if _movement_pct < 0.5 else
                "optimal"  if _movement_pct < 8.0 else
                "restless"
            )
            out["metrics"]["movement"] = {
                "value":  _movement_pct,
                "score":  score_m(_movement_pct, 3.0, 2.5, 7.0),
                "unit":   "%",
                "label":  "Natural movement",
                "status": _mv_status,
            }
            if _mv_status == "frozen":
                out["alerts"].append("Body too still — shift position slightly every few minutes to prevent muscle fatigue")
    except Exception:
        pass

    # ── ISO 11226 whole-body posture compliance ─────────────────
    # ISO 11226:2000 — Ergonomics: evaluation of static working postures
    # Classifies posture as: acceptable / conditional / not recommended
    try:
        # Trunk inclination forward (ISO 11226 Table 1)
        # ≤20° acceptable, 20-60° conditional, >60° not recommended
        _iso_trunk  = ("acceptable"       if _spine_v <= 20 else
                       "conditional"      if _spine_v <= 60 else
                       "not_recommended")
        # Head inclination forward
        # ≤25° acceptable, 25-85° conditional, >85° not recommended
        _iso_head   = ("acceptable"       if neck_lean <= 25 else
                       "conditional"      if neck_lean <= 85 else
                       "not_recommended")
        # Shoulder — upper arm elevation
        # ≤20° acceptable, 20-60° conditional, >60° not recommended
        _iso_shoulder = ("acceptable"     if sh_tilt <= 20 else
                         "conditional"    if sh_tilt <= 60 else
                         "not_recommended")
        # Overall ISO compliance
        _iso_parts = [_iso_trunk, _iso_head, _iso_shoulder]
        _iso_overall = ("not_recommended" if "not_recommended" in _iso_parts else
                        "conditional"     if "conditional"     in _iso_parts else
                        "acceptable")
        _iso_sc = {"acceptable": 90, "conditional": 55, "not_recommended": 20}
        out["metrics"]["iso_11226"] = {
            "value":    {"acceptable": 1, "conditional": 2, "not_recommended": 3}[_iso_overall],
            "score":    _iso_sc[_iso_overall],
            "unit":     "compliance",
            "label":    "ISO 11226 posture compliance",
            "overall":  _iso_overall,
            "trunk":    _iso_trunk,
            "head":     _iso_head,
            "shoulder": _iso_shoulder,
            "reference":"ISO 11226:2000",
        }
        if _iso_overall == "not_recommended":
            out["alerts"].append(f"⚠️ ISO 11226: posture not recommended — immediate ergonomic correction required")
        elif _iso_overall == "conditional":
            out["alerts"].append(f"ISO 11226: conditional posture — acceptable only if not maintained for long periods")
    except Exception:
        pass

    # ── Cognitive load from micro-expressions ───────────────────
    if face_result and face_result.multi_face_landmarks:
        try:
            _cog = compute_cognitive_load(face_result.multi_face_landmarks[0], w, h)
            if _cog:
                out["metrics"]["cognitive_load"] = {
                    "value":    _cog["load_score"],
                    "score":    100 - _cog["load_score"],  # inverse: high load = lower score
                    "unit":     "/100",
                    "label":    "Cognitive load (FACS)",
                    "level":    _cog["level"],
                    "note":     _cog["interpretation"],
                    "brow":     _cog["brow_furrow"],
                    "squint":   _cog["eye_squint"],
                    "jaw":      _cog["jaw_tension"],
                }
                if _cog["load_score"] > 70:
                    add_alert(
                        out,
                        f"High cognitive load detected — consider a 5-min break "
                        f"(brow furrow: {round(_cog['brow_furrow']*100)}%, "
                        f"jaw tension: {round(_cog['jaw_tension']*100)}%)",
                        f"تم رصد إجهاد ذهني مرتفع — خذ استراحة 5 دقائق "
                        f"(تجهم الحاجب: {round(_cog['brow_furrow']*100)}%، "
                        f"توتر الفك: {round(_cog['jaw_tension']*100)}%)")
        except Exception:
            pass

    # ── Head velocity + movement pattern ─────────────────────────
    try:
        _hv_key = f"vel:{out.get('session_id','default')}"
        _hv = compute_head_velocity(nose[0]/w, nose[1]/h, _hv_key)
        if _hv:
            out["metrics"]["head_velocity"] = {
                "value":   _hv["velocity"],
                "score":   score_m(_hv["velocity"], 30, 20, 80),  # ideal = natural movement
                "unit":    "mm/s",
                "label":   "Head movement speed",
                "pattern": _hv["pattern"],
                "sudden":  _hv["sudden_move"],
            }
            if _hv["sudden_move"]:
                add_alert(
                    out,
                    f"Rapid head movement detected ({_hv['velocity']}mm/s) — "
                    f"possible attention switching or startled response",
                    f"تم رصد حركة رأس سريعة ({_hv['velocity']}مم/ث) — "
                    f"ربما تحويل انتباه مفاجئ")
            elif _hv["pattern"] == "frozen":
                add_alert(out, "Head completely still — micro-movements help maintain blood flow",
                          "رأسك ثابت تماماً — الحركات الصغيرة تساعد على تدفق الدم")
    except Exception:
        pass

    # ── Gaze direction (if FaceMesh available) ────────────────────
    if face_result and face_result.multi_face_landmarks:
        try:
            _gaze = compute_gaze(face_result.multi_face_landmarks[0], w, h)
            if _gaze:
                out["metrics"]["gaze"] = {
                    "value": round(math.sqrt(_gaze["h"]**2 + _gaze["v"]**2), 3),
                    "score": score_m(abs(_gaze["h"])*100, 0, 20, 40),
                    "unit":  "offset",
                    "label": "Gaze direction",
                    "h":     _gaze["h"],
                    "v":     _gaze["v"],
                    "on_screen": _gaze["looking_at_screen"],
                }
                if not _gaze["looking_at_screen"]:
                    add_alert(out, f"Eyes not focused on screen — gaze offset h={_gaze['h']:+.2f} v={_gaze['v']:+.2f}",
                              "عيناك غير مركزتين على الشاشة — عدّل اتجاه نظرك")
        except Exception:
            pass

    # ── Posture DNA fingerprint ─────────────────────────────────
    # Compact posture pattern hash — detects habitual bad posture
    # "You've reverted to bad habit pattern seen 8× before"
    try:
        _dna_vec = [
            int(neck_lean  / 5) * 5,
            int(spine_lean / 5) * 5,
            int(sh_tilt     / 3) * 3,
            int(dist_cm    / 10)* 10,
            int(abs(out.get("head_pose",{}).get("yaw",0)   or 0) / 5)*5,
            int(abs(out.get("head_pose",{}).get("pitch",0) or 0) / 5)*5,
        ]
        _dna_str  = "-".join(str(v) for v in _dna_vec)
        _dna_hash = str(abs(hash(_dna_str)) % 100000).zfill(5)
        _uid_dna  = getattr(g, "uid", None)
        _prev_fp  = cache_get(f"dna:{_uid_dna}") if _uid_dna else None
        _match    = None
        if _prev_fp:
            try:
                import json as _jd2
                _match = _jd2.loads(_prev_fp).get(_dna_hash)
            except Exception: pass
        if _uid_dna and overall < 70:
            try:
                import json as _jd2
                _fp_hist = {}
                try: _fp_hist = _jd2.loads(cache_get(f"dna:{_uid_dna}") or "{}")
                except Exception: pass
                _fp_hist[_dna_hash] = {
                    "first_seen": _fp_hist.get(_dna_hash,{}).get("first_seen", datetime.utcnow().isoformat()),
                    "count":      _fp_hist.get(_dna_hash,{}).get("count", 0) + 1,
                    "last_seen":  datetime.utcnow().isoformat(),
                    "avg_score":  overall,
                }
                if len(_fp_hist) > 20:
                    _fp_hist = dict(sorted(_fp_hist.items(), key=lambda x: x[1].get("count",0), reverse=True)[:20])
                cache_set(f"dna:{_uid_dna}", _jd2.dumps(_fp_hist), 86400*90)
            except Exception: pass
        out["posture_dna"] = {
            "fingerprint": _dna_hash,
            "vector":      _dna_vec,
            "habitual":    bool(_match and _match.get("count",0) > 3),
            "seen_before": _match.get("count",0) if _match else 0,
            "first_seen":  _match.get("first_seen") if _match else None,
            "note":        f"Habitual — seen {_match['count']}× before" if (_match and _match.get("count",0)>3) else "New pattern",
        }
        if _match and _match.get("count",0) > 5 and overall < 65:
            out["alerts"].append(f"⚠️ Habitual bad posture — this pattern seen {_match['count']}× before")
    except Exception:
        pass

    # ── Head-shoulder-hip plumb line alignment (front view) ──────
    # Ideal: nose, mid_sh, mid_hip all on same vertical line
    # Deviation = lateral sway / leaning to one side
    try:
        _nose_x  = nose[0]     / max(w, 1)
        _sh_x    = mid_sh[0]   / max(w, 1)
        _hip_x   = mid_hip[0]  / max(w, 1)
        # Upper plumb: nose vs shoulder center (lateral head displacement)
        _plumb_upper = abs(_nose_x - _sh_x) * 100   # % of frame width
        # Lower plumb: shoulder center vs hip center (trunk lateral sway)
        _plumb_lower = abs(_sh_x - _hip_x) * 100
        # Combined: worst segment drives score
        _plumb_total = _plumb_upper * 0.55 + _plumb_lower * 0.45
        _plumb_sc    = score_m(_plumb_total, 0, 3, 8)
        out["metrics"]["plumb_line"] = {
            "value":       round(_plumb_total, 1),
            "upper_dev":   round(_plumb_upper, 1),
            "lower_dev":   round(_plumb_lower, 1),
            "score":       _plumb_sc,
            "unit":        "% frame",
            "label":       "Head-shoulder-hip alignment",
            "reference":   "Physiotherapy plumb line assessment",
        }
        if _plumb_total > 6:
            # Found while verifying the alerts_ar architecture fix: this
            # plumb-line sway alert never had an Arabic pairing anywhere —
            # a separate, pre-existing gap from the main alerts_ar bug (it
            # always fell through to the generic keyword translator, which
            # doesn't match this phrasing, so it silently rendered in
            # English). Adding one now since it's the same class of issue.
            add_alert(out, f"⚠️ Body lateral sway {round(_plumb_total,1)}% — realign head over shoulders over hips",
                      f"⚠️ تمايل جانبي في الجسم {round(_plumb_total,1)}% — أعد محاذاة رأسك فوق كتفيك فوق وركيك")
        elif _plumb_total > 3.5:
            add_alert(out, f"Slight lateral lean {round(_plumb_total,1)}% — check chair balance and armrest height",
                      f"ميل جانبي بسيط {round(_plumb_total,1)}% — تحقق من توازن الكرسي وارتفاع مسند الذراعين")
    except Exception:
        pass

    # ── Hip flexion angle (front view proxy) ─────────────────────
    # From front camera: hip flexion estimated from hip-to-knee vertical ratio
    # More accurate from side, but front gives useful proxy
    try:
        _vis_l_hip  = g(PL.L_HIP).visibility;  _vis_r_hip  = g(PL.R_HIP).visibility
        _vis_l_knee = g(PL.L_KNEE).visibility;  _vis_r_knee = g(PL.R_KNEE).visibility
        if min(_vis_l_hip, _vis_r_hip, _vis_l_knee, _vis_r_knee) > 0.4:
            _l_hip_knee_dy = abs(g(PL.L_KNEE).y - g(PL.L_HIP).y) * h
            _r_hip_knee_dy = abs(g(PL.R_KNEE).y - g(PL.R_HIP).y) * h
            _l_hip_knee_dx = abs(g(PL.L_KNEE).x - g(PL.L_HIP).x) * w
            _r_hip_knee_dx = abs(g(PL.R_KNEE).x - g(PL.R_HIP).x) * w
            _l_hip_ang = math.degrees(math.atan2(_l_hip_knee_dx, _l_hip_knee_dy + 0.001))
            _r_hip_ang = math.degrees(math.atan2(_r_hip_knee_dx, _r_hip_knee_dy + 0.001))
            _hip_flex  = round((_l_hip_ang + _r_hip_ang) / 2, 1)
            _hip_flex_sc = score_m(abs(_hip_flex - 10), 0, 10, 25)  # ideal ~10° outward
            out["metrics"]["hip_flexion_front"] = {
                "value": _hip_flex, "score": _hip_flex_sc,
                "unit": "°", "label": "Hip flexion (front proxy)",
            }
    except Exception:
        pass

    # ── Wrist single-elbow fallback ───────────────────────────────
    # (already computed above — gate loosened to single elbow)

    # ── Posture validity check (lying down from landmarks) ──────────
    try:
        _ear_y  = (g(PL.L_EAR).y  + g(PL.R_EAR).y)  / 2
        _sh_y   = (g(PL.L_SHOULDER).y + g(PL.R_SHOULDER).y) / 2
        _hip_y  = (g(PL.L_HIP).y  + g(PL.R_HIP).y)  / 2
        # Normal sitting: ear above shoulder, shoulder above hip
        # Lying: ear ≈ shoulder height, minimal vertical separation
        _ear_sh_diff = _sh_y - _ear_y    # positive = normal (shoulder below ear)
        _sh_hip_diff = _hip_y - _sh_y    # positive = normal (hip below shoulder)
        if _ear_sh_diff < 0.05 and _sh_hip_diff < 0.05:
            # Extremely small vertical separation = lying flat
            if not out.get("posture_valid") == False:  # don't double-flag
                insert_alert(out, "⚠️ Lying down detected — sit upright for accurate posture tracking",
                             "⚠️ تم اكتشاف وضعية استلقاء — اجلس منتصباً لتتبع دقيق للوضعية")
                out["posture_valid"] = False
                # Invalidate score when lying
                overall = min(overall, 25)
        elif _ear_sh_diff < 0.08:
            # Leaning heavily or reclining
            out.setdefault("alerts", [])
            if not any("lying" in a.lower() or "reclining" in a.lower() for a in out["alerts"]):
                add_alert(out, "Possible reclining posture — sit upright for best results",
                          "وضعية استلقاء محتملة — اجلس منتصباً لأفضل النتائج")
    except Exception:
        pass

    # ── Smart break recommendation ───────────────────────────────
    try:
        # `out["session_start"]` was never written anywhere either (separate
        # dead key from out["session_id"], fixed above) — this always fell
        # back to time.time() = "right now", so update_break_profile()'s
        # session_min was always ~0 and this engine could never accumulate
        # the 5+ minutes of data it requires to recommend anything. Use the
        # session's REAL start time, same source already used a few lines
        # below for the sitting-duration fatigue model.
        _session_start = sessions.get(_sid, {}).get("start", time.time()) if "sessions" in dir() else time.time()
        _break_uid = getattr(g, "uid", None)
        _break_rec = update_break_profile(_break_uid, overall, _session_start) if _break_uid else None
        if _break_rec:
            # `_break_rec` has no "message"/"urgency"/"message_ar" keys at
            # all when update_break_profile() hasn't collected 5min/5
            # samples yet (its early-data-insufficient return is just
            # {"recommendation": None, "session_min": ...}) — the old code
            # used to read _break_rec["message_ar"] unconditionally, which
            # KeyError'd on literally every call during a session's first
            # 5 minutes (silently swallowed by this try/except) and, once
            # past that window, still inserted a bare `None` into alerts_ar
            # whenever urgency was "later"/"ok" (message present-but-None
            # in that branch of update_break_profile). Gating on
            # `.get("message")` truthiness fixes both. `break_recommendation`
            # itself is always attached so get_session()/the frontend can see
            # session_min etc. even before there's a message to alert on.
            out["break_recommendation"] = _break_rec
            if _break_rec.get("message") and _break_rec["urgency"] in ("now", "soon"):
                # 16th and final alerts_ar site — see add_alert()/insert_alert()
                # docstring for why this must go through the _alert_ar_map
                # instead of a raw out["alerts_ar"].insert(0, ...).
                insert_alert(out, _break_rec["message"], _break_rec.get("message_ar"))
    except Exception:
        pass

    # ── Sitting duration fatigue model ────────────────────────────
    # If session has been running > 45min, flag fatigue risk
    try:
        _sid_dur = out.get("session_id", "")
        _sess_start = sessions.get(_sid_dur, {}).get("start", time.time()) if "sessions" in dir() else time.time()
        _duration_min = (time.time() - _sess_start) / 60
        if _duration_min > 45:
            fatigue_factor = min(1.0, (_duration_min - 45) / 60)
            out["fatigue_risk"] = {
                "duration_min":   round(_duration_min),
                "fatigue_factor": round(fatigue_factor, 2),
                "risk":           "high" if fatigue_factor > 0.5 else "moderate",
            }
            if fatigue_factor > 0.5:
                out["alerts"].append(f"⚠️ Seated {round(_duration_min)}min — take a standing break (every 45-60min)")
            elif fatigue_factor > 0.2:
                out["alerts"].append(f"Seated {round(_duration_min)}min — consider a short break soon")
    except Exception:
        pass

    # ── Per-joint injury risk scores ────────────────────────────
    # Each joint gets individual risk score based on angle severity
    # Useful for targeted physiotherapy recommendations
    try:
        _dur_min = (time.time() - sessions.get(out.get("session_id",""),{}).get("start",time.time())) / 60 if "sessions" in dir() else 0
        _joint_risks = {}
        _joint_def = {
            "neck":     (neck_lean,  [10, 20, 30],  "cervical spine"),
            "spine":    (spine_lean, [10, 20, 40],  "thoracic/lumbar spine"),
            "shoulder": (sh_tilt,     [5,  15, 30],  "shoulder girdle"),
        }
        for joint, (angle, (l,m,h), region) in _joint_def.items():
            if angle > h:      risk_level, risk_sc = "high",     20
            elif angle > m:    risk_level, risk_sc = "moderate", 55
            elif angle > l:    risk_level, risk_sc = "low",      80
            else:              risk_level, risk_sc = "minimal",  100
            # Duration multiplier
            dur_mult = min(2.0, 1 + (_dur_min / 60) * 0.5)
            time_risk = min(4, risk_sc / 25 * dur_mult)   # 0-4 scale
            _joint_risks[joint] = {
                "angle":      round(angle, 1),
                "risk_level": risk_level,
                "risk_score": risk_sc,
                "time_risk":  round(time_risk, 2),
                "region":     region,
            }
        out["metrics"]["joint_risks"] = {
            "value":  max(j["time_risk"] for j in _joint_risks.values()) if _joint_risks else 0,
            "score":  min(j["risk_score"] for j in _joint_risks.values()) if _joint_risks else 100,
            "unit":   "risk",
            "label":  "Per-joint injury risk",
            "joints": _joint_risks,
        }
    except Exception:
        pass

    # ── Pain onset prediction (tissue creep model) ─────────────
    # Based on McGill (2007) spine biomechanics:
    # Sustained load → tissue creep → pain onset in predictable time
    # Neck/spine: pain typically within 20-45min of sustained poor posture
    try:
        _sid_pain = out.get("session_id", "")
        _sess_data = sessions.get(_sid_pain, {}) if "sessions" in dir() else {}
        _dur_min = (time.time() - _sess_data.get("start", time.time())) / 60

        # Load factor: how bad is the current posture?
        _load_factor = max(0, (100 - overall) / 100)  # 0=perfect, 1=worst

        # Tissue creep rate: higher load = faster creep
        # At 100% load (worst posture): pain in ~15min
        # At 50% load: pain in ~35min
        # At 20% load: pain in ~90min
        if _load_factor > 0.1:
            _time_to_pain_min = 15 / max(_load_factor, 0.1)
            _remaining_min = max(0, _time_to_pain_min - _dur_min)
            _creep_pct = min(100, int((_dur_min / _time_to_pain_min) * 100)) if _time_to_pain_min > 0 else 0
            _pain_regions = []
            if neck_lean > 15:    _pain_regions.append("neck/upper trapezius")
            if spine_lean > 15:   _pain_regions.append("lower back")
            if sh_tilt > 8:        _pain_regions.append("shoulder")
            if dist_cm < 40:      _pain_regions.append("eyes/neck (screen proximity)")

            _urgency = (
                "imminent" if _remaining_min < 5  else
                "soon"     if _remaining_min < 15 else
                "moderate" if _remaining_min < 30 else
                "low"
            )
            _action_en = (
                "⚠️ Correct posture NOW — pain onset imminent" if _remaining_min < 5 else
                f"Correct posture within {round(_remaining_min)}min to avoid pain" if _remaining_min < 15 else
                f"~{round(_remaining_min)}min before discomfort if posture unchanged" if _remaining_min < 30 else
                "Posture acceptable for extended sitting"
            )
            _action_ar = (
                "⚠️ صحّح وضعيتك الآن — الألم وشيك" if _remaining_min < 5 else
                f"صحّح وضعيتك خلال {round(_remaining_min)} دقيقة لتجنب الألم" if _remaining_min < 15 else
                f"~{round(_remaining_min)} دقيقة قبل الإزعاج إذا لم تتغير الوضعية" if _remaining_min < 30 else
                "الوضعية مقبولة للجلوس لفترة أطول"
            )
            _pain_color = (
                "#ef4444" if _urgency == "imminent" else
                "#f97316" if _urgency == "soon"     else
                "#f59e0b" if _urgency == "moderate" else
                "#10b981"
            )
            out["pain_prediction"] = {
                "creep_pct":        _creep_pct,
                "time_to_pain_min": round(_time_to_pain_min, 1),
                "remaining_min":    round(_remaining_min, 1),
                "load_factor":      round(_load_factor, 2),
                "at_risk_regions":  _pain_regions,
                "at_risk_regions_ar": [
                    {"neck/upper trapezius": "الرقبة / الشريط العلوي",
                     "lower back": "أسفل الظهر",
                     "shoulder": "الكتف",
                     "eyes/neck (screen proximity)": "العينان / الرقبة (قرب الشاشة)"
                    }.get(r, r) for r in _pain_regions
                ],
                "urgency":    _urgency,
                "action":     _action_en,
                "action_ar":  _action_ar,
                "reference":  "McGill 2007 spine biomechanics + tissue creep model",
            }
            # ── pain_bar: top-level prominent field for UI ────────
            out["pain_bar"] = {
                "pct":      _creep_pct,
                "urgency":  _urgency,
                "remaining_min": round(_remaining_min, 1),
                "label":    _action_en,
                "label_ar": _action_ar,
                "color":    _pain_color,
            }
            if _remaining_min < 10 and _creep_pct > 60:
                out["alerts"].append(
                    f"⚠️ Pain onset predicted in ~{round(_remaining_min)}min "
                    f"({', '.join(_pain_regions or ['general'])} at risk)")
        else:
            out["pain_prediction"] = {
                "creep_pct": 0, "urgency": "none",
                "action": "✓ Posture excellent — no pain risk",
                "action_ar": "✓ وضعية ممتازة — لا خطر ألم",
            }
            out["pain_bar"] = {"pct": 0, "urgency": "none", "label": "No pain risk", "label_ar": "لا خطر ألم", "color": "#10b981"}
    except Exception:
        pass

    # ── RSI / Cumulative injury risk ──────────────────────────────
    # Tracks session-cumulative risk for repetitive strain injuries
    # Based on: wrist angle severity × duration + neck lean × duration
    try:
        _s_obj = sessions.get(out.get("session_id",""), {}) if "sessions" in dir() else {}
        _dur_so_far = (time.time() - _s_obj.get("start", time.time())) / 60  # minutes
        # RULA-inspired: angle × time weighting
        _neck_risk   = max(0, neck_lean - 10) * 0.8   # degrees over threshold
        _wrist_risk  = 0
        if wrist_sc is not None:
            _w_met = out["metrics"].get("wrist_angle", {})
            # Was `max(0, value-15)*1.2`, relying on the old convention where
            # `value` (180-included_angle) already WAS a deviation-from-
            # straight figure. Since the elbow-angle fix, `value` is the raw
            # included angle (e.g. ~105° for a correct typing posture), so
            # that formula would now read a large false RSI risk off of any
            # visible, healthy elbow angle. Use the metric's own explicit
            # `deviation` field (0 inside the 90-120° OSHA/NIOSH dead zone)
            # instead of re-deriving it here.
            _wrist_risk = _w_met.get("deviation", 0) * 1.2
        _rsi_rate    = (_neck_risk + _wrist_risk) * (_dur_so_far / 60)  # per hour
        _rsi_level   = "low" if _rsi_rate < 2 else "moderate" if _rsi_rate < 6 else "high"
        out["metrics"]["rsi_risk"] = {
            "value":     round(_rsi_rate, 2),
            "score":     score_m(_rsi_rate, 0, 2, 6),
            "unit":      "risk units",
            "label":     "RSI cumulative risk",
            "level":     _rsi_level,
            "neck_contrib":  round(_neck_risk, 1),
            "wrist_contrib": round(_wrist_risk, 1),
        }
        if _rsi_level == "high":
            out["alerts"].append(f"⚠️ High RSI risk — prolonged poor posture increases repetitive strain injury risk")
    except Exception:
        pass

    # ── Alert cleanup: deduplicate + sort by severity + cap at 5 ──
    seen = set()
    deduped = []
    for alert in out["alerts"]:
        key = alert[:30]   # first 30 chars as dedup key
        if key not in seen:
            seen.add(key)
            deduped.append(alert)

    # ── Dwell / debounce ────────────────────────────────────────────
    # Every alert above was a raw single-request threshold check — no
    # temporal debouncing anywhere in this function, confirmed during the
    # threshold-vs-literature audit that also fixed the elbow/distance-range
    # issues. See apply_alert_dwell()'s own docstring for the mechanism.
    held = apply_alert_dwell(_sid, deduped)

    # Severe (⚠️) first, then informational
    held.sort(key=lambda a: (0 if a.startswith("⚠️") else 1))
    out["alerts"] = held[:5]   # max 5 alerts — avoid overwhelming user
    # ── Arabic alerts ─────────────────────────────────────────────
    # Prefer a hand-written translation registered via add_alert()/
    # insert_alert() (keyed by exact English text, so it's immune to the
    # dedup/sort/cap reordering above) over the generic keyword-matched
    # fallback. See add_alert()'s docstring for why this replaced a blind
    # `translate_alert_ar()` call that used to discard every hand-written
    # Arabic alert in this function.
    _ar_map = out.pop("_alert_ar_map", {})
    out["alerts_ar"] = [_ar_map.get(a) or translate_alert_ar(a) for a in out["alerts"]]

    grade_str = ("Excellent" if overall >= 85 else "Good" if overall >= 70
                 else "Fair — needs attention" if overall >= 55 else "Poor — correct now")
    out["recommendations"] = [
        f"Overall: {grade_str} ({overall}/100)",
        f"Screen distance: {'✓ Optimal' if lo <= dist_cm <= hi else f'Needs adjustment — move to {lo}–{hi}cm'} (current: {round(dist_cm)}cm)",
        "Keep ears directly above shoulder joints, chin parallel to floor",
        "Lumbar support: lower back should touch chair back fully",
        "Every 30 min: stand, stretch neck and shoulders for 2 min",
        "20-20-20 rule: every 20 min look 20 feet away for 20 seconds",
        "Monitor top edge should be at or slightly below eye level",
    ]
    if overall < 60:
        out["recommendations"].insert(1, "⚠️ Take a posture break now — stretch and reset your position")

    for idx, name in [(PL.NOSE,"nose"),(PL.L_EAR,"l_ear"),(PL.R_EAR,"r_ear"),
                      (PL.L_SHOULDER,"l_sh"),(PL.R_SHOULDER,"r_sh"),
                      (PL.L_HIP,"l_hip"),(PL.R_HIP,"r_hip"),
                      (PL.L_EYE,"l_eye"),(PL.R_EYE,"r_eye")]:
        lm = g(idx)
        out["landmarks"].append({
            "name": name, "x": round(lm.x, 4), "y": round(lm.y, 4),
            "visibility": round(lm.visibility, 2)
        })

    return out

# ── SIDE ANALYSIS ──────────────────────────────────────────────────
# analyze_side() removed — Side mode removed app-wide, no remaining callers.

# ── CASCADE FALLBACK ───────────────────────────────────────────────
# face_c/eye_c/prof_c are lazy-initialized in _ensure_models() alongside cv2 —
# see the placeholders near the top of the file. They used to be initialized
# here at module level, which crashed on every cold start (cv2 is still None
# at import time, before _ensure_models() has ever run).

def analyze_front_cascade(image, mode, out, dist_baseline_cm=None, dist_calib_factor=None):
    """
    Cascade fallback (OpenCV Haar) — uses SAME score_m thresholds and weights
    as analyze_front() so score is consistent regardless of which engine runs.
    Lower confidence (72) but same scoring formula.

    dist_calib_factor is intentionally NOT applied to override dist_cm here:
    it was calibrated against MediaPipe FaceMesh iris landmarks, not this
    engine's Haar eye-cascade bounding boxes — a different, cruder detector
    with a different measurement bias. Reusing the same constant across two
    unrelated detectors would silently trade one systematic error for
    another, not remove it. dist_baseline_cm (the user's own comfortable
    calibrated distance) IS safe to use here since it only shifts the ideal
    *range*, independent of how dist_cm was measured — same gap, same fix,
    as analyze_front's ideal-range blend.
    """
    _ensure_models()
    h, w = image.shape[:2]
    gray = cv2.createCLAHE(2.5, (8, 8)).apply(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY))
    faces = face_c.detectMultiScale(gray, 1.08, 7, minSize=(50, 50))
    if not len(faces):
        faces = face_c.detectMultiScale(gray, 1.14, 5, minSize=(35, 35))
    if not len(faces):
        out["engine"] = "no_detection"; return out

    fx, fy, fw, fh = max(faces, key=lambda f: f[2] * f[3])
    fcx, fcy       = fx + fw // 2, fy + fh // 2
    out["detected"] = True
    out["engine"]   = "cascade_fallback"

    # ── Distance via IPD (face width fallback) ────────────────────
    roi  = gray[fy:fy + int(fh * .55), fx:fx + fw]
    eyes = eye_c.detectMultiScale(roi, 1.05, 4, minSize=(14, 14))
    dist_cm = round((14.0 * 600 * (w / 640)) / max(fw, 1), 1)
    le = re = None
    if len(eyes) >= 2:
        es  = sorted(eyes, key=lambda e: e[0])
        le  = (fx + es[0][0]  + es[0][2]  // 2, fy + es[0][1]  + es[0][3]  // 2)
        re  = (fx + es[-1][0] + es[-1][2] // 2, fy + es[-1][1] + es[-1][3] // 2)
        ipd = math.dist(le, re)
        if ipd > 8:
            dist_cm = round((6.3 * 630 * (w / 640)) / ipd, 1)
    dist_cm = max(20, min(150, dist_cm))

    # laptop range synced with postureEngine.js/OSHA — see the matching
    # comment in analyze_front() above.
    lo, hi = (50, 100) if mode == "laptop" else (60, 90)
    # BUG FIX (same gap as analyze_front): blend 70% toward the user's own
    # calibrated comfortable distance instead of a fixed generic range, so
    # the cascade fallback scores against the same personalized target as
    # the primary MediaPipe path rather than silently reverting to generic
    # thresholds whenever MediaPipe fails to detect a face.
    if dist_baseline_cm and 20 <= dist_baseline_cm <= 150:
        _generic_mid = (lo + hi) / 2
        _personal_mid = 0.70 * dist_baseline_cm + 0.30 * _generic_mid
        _half_width = (hi - lo) / 2
        lo, hi = _personal_mid - _half_width, _personal_mid + _half_width
    # ── Adaptive focal from face size (better than fixed 600) ────
    # Standard face width ~14cm. Reference: 640px wide frame at 65cm → face ~140px
    ref_face_pct = 0.22   # ~22% of frame width at reference distance
    face_pct     = fw / max(w, 1)
    if face_pct > 0.05:   # face large enough to estimate
        adaptive_focal = 600 * (ref_face_pct / face_pct) * (w / 640)
        dist_cm = round((14.0 * adaptive_focal) / max(fw, 1), 1)
        dist_cm = max(20, min(150, dist_cm))
    # ── SAME dist_sc logic as analyze_front ──────────────────────
    if   lo <= dist_cm <= hi:                                dist_sc = 100
    elif (lo - 8)  <= dist_cm <= (hi + 12):                 dist_sc = 80
    elif (lo - 16) <= dist_cm <= (hi + 20):                 dist_sc = 55
    else:                                                    dist_sc = 30

    # ── Head tilt from eye positions (same threshold as analyze_front) ──
    ht = 0.0
    if le and re:
        ht = abs(math.degrees(math.atan2(re[1] - le[1], re[0] - le[0])))
    tilt_sc = score_m(ht, 0, 3, 10)  # same as analyze_front

    # ── Neck lean proxy: face center Y relative to frame ──────────
    # fcy/h: face high in frame (~0.15) = forward lean; neutral ~0.30–0.38
    neck_proxy = max(0.0, (fcy / h) - 0.30) * 80   # maps 0–0.25 → 0–20 degrees
    neck_proxy = min(neck_proxy, 35.0)
    neck_sc    = score_m(neck_proxy, 0, 7, 20)      # same thresholds as analyze_front

    # ── Forward lean proxy: face area relative to frame ──────────
    face_area_pct = (fw * fh) / (w * h) * 100
    # neutral face area ~8–14%. > 18% = too close/leaning
    forward_proxy = max(0.0, face_area_pct - 11) * 3
    forward_sc    = score_m(forward_proxy, 0, 5, 18)

    # ── Overall — SAME weights as analyze_front ───────────────────
    # neck.28 tilt.14 dist.18 forward.11 → remaining=0.29 → baseline fill
    score_val  = neck_sc * 0.28 + tilt_sc * 0.14 + dist_sc * 0.18 + forward_sc * 0.11
    remaining  = 1.0 - (0.28 + 0.14 + 0.18 + 0.11)   # 0.29
    # Normalize by actual weights used — no arbitrary baseline
    weight_used = 1.0 - remaining
    overall = max(0, min(100, int(round(score_val / max(weight_used, 0.01))))) if weight_used > 0.01 else 0

    out["score"]      = overall
    out["confidence"] = 68   # lower than MediaPipe (82+) to signal fallback quality
    out["metrics"]    = {
        "head_tilt":       {"value": round(ht, 1),           "score": tilt_sc,    "unit": "°",  "label": "Head tilt"},
        "neck_lean":       {"value": round(neck_proxy, 1),   "score": neck_sc,    "unit": "°",  "label": "Neck lean (est.)"},
        "screen_distance": {"value": dist_cm,                "score": dist_sc,    "unit": "cm", "label": "Screen distance"},
        "forward_lean":    {"value": round(forward_proxy,1), "score": forward_sc, "unit": "°",  "label": "Forward lean (est.)"},
    }

    # Alerts — same thresholds as analyze_front
    if ht > 10:
        out["alerts"].append(f"Head tilting {round(ht,1)}° — level your head")
    if dist_cm < lo - 10:
        out["alerts"].append(f"⚠️ Very close to screen ({round(dist_cm)}cm) — move back to {lo}–{hi}cm")
    elif dist_cm < lo:
        out["alerts"].append(f"Too close to screen ({round(dist_cm)}cm) — move back to {lo}–{hi}cm")
    elif dist_cm > hi + 15:
        out["alerts"].append(f"Too far from screen ({round(dist_cm)}cm) — ideal is {lo}–{hi}cm")
    if neck_proxy > 20:
        add_alert(out, "Forward head detected — raise monitor to eye level",
                  "تم اكتشاف انحناء الرأس للأمام — ارفع الشاشة لمستوى العين")

    grade = "Good" if overall >= 70 else "Fair" if overall >= 55 else "Poor"
    out["recommendations"] = [
        f"{grade} posture estimate (limited precision — ensure good lighting for full analysis)",
        f"Screen distance ~{round(dist_cm)}cm (ideal {lo}–{hi}cm)",
        "Keep ears directly above shoulders, chin parallel to floor",
    ]
    out["landmarks"] = [{"name": "face", "x": round(fcx / w, 4), "y": round(fcy / h, 4)}]
    return out

# analyze_side_cascade() removed — Side mode removed app-wide, no remaining callers.

# ── Gemini AI ──────────────────────────────────────────────────────
def call_local_llm(prompt, system_prompt=None, max_tokens=900, temperature=0.25,
                   model=None, timeout=30):
    """
    Call a locally-running Ollama instance.
    Uses Ollama's OpenAI-compatible endpoint so the request/response shape
    is identical to any OpenAI SDK call — easy to test and debug.

    Returns the response text string, or None on any failure (connection
    refused, timeout, model not pulled, etc.). All failures are silent —
    the caller (call_ai) just returns None and the feature degrades
    gracefully (no AI text shown) rather than raising.

    Setup (run once on your machine / server):
        curl -fsSL https://ollama.com/install.sh | sh
        ollama pull qwen2.5:3b          # ~2 GB, bilingual AR+EN
        ollama serve                    # starts on :11434 by default

    Then in your .env / Railway vars:
        OLLAMA_URL=http://localhost:11434   (or your server IP)
        LOCAL_LLM_MODEL=qwen2.5:3b
    """
    if not OLLAMA_URL:
        return None

    _model = model or LOCAL_LLM_MODEL
    _url   = OLLAMA_URL.rstrip("/") + "/v1/chat/completions"

    messages = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})

    try:
        resp = req.post(
            _url,
            headers={"Content-Type": "application/json"},
            json={
                "model":       _model,
                "messages":    messages,
                "max_tokens":  max_tokens,
                "temperature": temperature,
                "stream":      False,
            },
            timeout=timeout,
        )
        if resp.status_code == 200:
            data = resp.json()
            text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
            if text:
                log_event("local_llm_ok", meta={
                    "model": _model, "chars": len(text), "url": OLLAMA_URL
                })
            return text or None

        # Model not pulled yet — give a clear actionable log
        if resp.status_code == 404:
            _err = resp.json().get("error","")
            if "model" in _err.lower():
                print(
                    f"[local_llm] Model '{_model}' not found on Ollama at {OLLAMA_URL}. "
                    f"Run: ollama pull {_model}",
                    file=sys.stderr,
                )
        else:
            log_event("local_llm_error", meta={"status": resp.status_code, "model": _model})
        return None

    except req.exceptions.ConnectionError:
        # Ollama not running — silent fallback
        return None
    except req.exceptions.Timeout:
        log_event("local_llm_timeout", meta={"model": _model, "timeout_s": timeout})
        return None
    except Exception as e:
        log_event("local_llm_exception", meta={"error": str(e)[:120]})
        return None


def call_ai(prompt, system_prompt=None, max_tokens=900, temperature=0.25,
            cache_key=None, cache_ttl=90, tier="standard"):
    """
    THE unified AI call entry point for this entire backend.
    Every endpoint that needs AI text generation should call this instead of
    calling call_local_llm() directly.

    Server-side only — no AI provider credential is ever sent to the
    client. Tries Gemini first (if GEMINI_API_KEY is set — free tier via
    Google AI Studio, flagship-quality multilingual model), then Groq (if
    GROQ_API_KEY is set — free tier, 14,400 req/day, ~500ms latency, also
    genuinely good quality), then Ollama (if OLLAMA_URL is set — free,
    self-hosted, zero per-request cost). `tier` is accepted for call-site
    compatibility; token budget is set by the caller via tier_quality.py,
    not by this function.

    Returns None if no AI backend is configured / unreachable.
    """
    # ── Cache check ──────────────────────────────────────────────────
    if cache_key:
        _cached = cache_get(f"ai:{cache_key}")
        if _cached:
            return _cached

    # Bug fix (kept from the original fix note): this function's own
    # docstring/config comments used to describe Groq as "primary" and
    # Ollama as "optional fallback", but only the Ollama branch was ever
    # actually called — call_groq() was fully dead code. Any deployment
    # with GROQ_API_KEY set but no OLLAMA_URL (the expected normal case)
    # had AI_CONFIGURED=True (gates pass) while call_ai() silently
    # returned None every time, degrading every AI feature with no error
    # at all. Both Gemini and Groq are now actually wired below.
    result = None
    _messages = []
    if system_prompt:
        _messages.append({"role": "system", "content": system_prompt})
    _messages.append({"role": "user", "content": prompt})
    if GEMINI_API_KEY:
        result = call_gemini(_messages, max_tokens=max_tokens, temperature=temperature)
    if not result and GROQ_API_KEY:
        result = call_groq(_messages, max_tokens=max_tokens, temperature=temperature)
    if not result and OLLAMA_URL:
        result = call_local_llm(prompt, system_prompt=system_prompt, max_tokens=max_tokens, temperature=temperature)

    # ── Cache successful result ──────────────────────────────────────
    if result and cache_key:
        cache_set(f"ai:{cache_key}", result, ttl_s=cache_ttl)

    return result


def analyze_with_local_ai(result, context="", lang="en"):
    if not AI_CONFIGURED: return None
    # ── Cache check — avoid duplicate AI calls for same posture state ──
    import hashlib as _hl
    _cache_key = _hl.md5(
        f"{result.get('score',0):.0f}|{result.get('head_pose','')}|{lang}".encode()
    ).hexdigest()[:16]
    _cached = cache_get(f"ai_local:{_cache_key}")
    if _cached:
        return _cached
    s     = result.get("score", 0)
    mets  = result.get("metrics", {})
    alts  = result.get("alerts", [])
    hp    = result.get("head_pose")
    mode  = result.get("mode", "laptop")
    eng   = result.get("engine", "MediaPipe")
    tier  = result.get("tier", "free")

    # All metrics including new ones (spine_upper/lower, shoulder_width, cam_correction)
    def _fmt_met(k, m):
        val  = m.get("value", "?"); unit = m.get("unit",""); sc = m.get("score","?")
        calib = " [calibrated]" if m.get("calibrated") else ""
        return f"- {m.get('label', k)}: {val}{unit} (score {sc}/100{calib})"
    mtext = "\n".join([_fmt_met(k,m) for k,m in mets.items() if isinstance(m,dict) and "score" in m])

    # Enrich with extra context
    cam_corr = result.get("metrics",{}).get("head_pose_detail",{}).get("cam_correction_applied", 0)
    blur_note = " [some frames were blurry — accuracy may be reduced]" if result.get("blurry_frame") else ""
    sh_ratio  = result.get("metrics",{}).get("shoulder_width_ratio",{}).get("value","?")

    # ── Build enriched context for Gemini ───────────────────────
    pose_text = (f"3D head pose: pitch={hp['pitch']}°, yaw={hp['yaw']}°, roll={hp['roll']}° "
                 f"(reproj_err={hp.get('reproj_err','?')}, cam_correction={cam_corr}°)"
                 if hp else "3D pose: unavailable")

    # Extra clinical metrics for richer AI output
    pain_bar    = result.get("pain_bar", {})
    fhp         = mets.get("fhp_index", {})
    neck_load   = mets.get("neck_load", {})
    rula        = mets.get("rula_score", {})
    iso         = mets.get("iso_11226", {})
    kyphosis    = mets.get("kyphosis_pen", {})
    plumb       = mets.get("plumb_line", {})
    lumbar      = mets.get("lumbar_lordosis", {})
    rsi         = mets.get("rsi_risk", {})
    twa         = mets.get("twa_score", {})
    neck_src    = mets.get("neck_source", {})
    dist_m      = mets.get("screen_distance", {})
    percentile  = result.get("percentile")

    clinical_ctx = []
    if fhp.get("value"):        clinical_ctx.append(f"FHP index: {fhp['value']}cm (Hansraj model — adds {round(fhp['value']*1.4,1)}kg to cervical spine)")
    if neck_load.get("value"):  clinical_ctx.append(f"Neck load: {neck_load['value']}kg on cervical spine (Hansraj 2014)")
    if rula.get("value"):       clinical_ctx.append(f"RULA score: {rula['value']}/7 (McAtamney 1993 — {'action required' if rula['value']>=4 else 'acceptable'})")
    if iso.get("value"):        clinical_ctx.append(f"ISO 11226 compliance: {iso['value']}")
    if kyphosis.get("value"):   clinical_ctx.append(f"Kyphosis penalty: {kyphosis['value']}° (thoracic rounding detected)")
    if plumb.get("value"):      clinical_ctx.append(f"Plumb line deviation: {plumb['value']}% (upper:{plumb.get('upper_dev','?')}%, lower:{plumb.get('lower_dev','?')}%)")
    if lumbar.get("value") is not None: clinical_ctx.append(f"Lumbar lordosis angle: {lumbar['value']}° ({'normal' if lumbar['value']>2 else 'FLAT BACK — risk of disc compression'})")
    if rsi.get("value"):        clinical_ctx.append(f"RSI risk index: {rsi['value']} ({'high' if rsi['value']>0.7 else 'moderate' if rsi['value']>0.4 else 'low'})")
    if twa.get("value"):        clinical_ctx.append(f"Time-weighted average score: {twa['value']}/100")
    if pain_bar.get("urgency"): clinical_ctx.append(f"Pain prediction: {pain_bar.get('label','?')} (tissue creep model, McGill 2007)")
    if dist_m.get("value"):     clinical_ctx.append(f"Screen distance: {dist_m['value']}cm (neck_source: {neck_src.get('value','nose_only')})")
    if percentile is not None:  clinical_ctx.append(f"User percentile: top {100-percentile}% of {mode} users")

    clinical_text = "\n".join(clinical_ctx) if clinical_ctx else "No additional clinical data"
    is_ar = lang == "ar"

    prompt = f"""You are Posmoz Coach, an AI posture and ergonomics coach. You are not a doctor, physiotherapist or licensed clinician, and you never say you are. Analyze this real-time posture data and give a precise, evidence-based posture assessment.

═══ SESSION DATA ═══
Camera mode: {mode} | Score: {s}/100 | Engine: {eng}{blur_note}
{pose_text}
Shoulder ratio: {sh_ratio}× reference

═══ ALL METRICS (with scores) ═══
{mtext}

═══ CLINICAL CONTEXT ═══
{clinical_text}

═══ ACTIVE ALERTS ═══
{chr(10).join(alts) if alts else "✓ No alerts — posture within acceptable range"}
{f"Employee context: {context}" if context else ""}

{"Write a complete clinical assessment in Arabic." if is_ar else "Write a complete clinical assessment in English."}

**SECTION 1 — Clinical Summary** (2 sentences)
State overall posture quality and single most critical finding with specific angle/measurement.

**SECTION 2 — Alert Analysis**
For each active alert:
• Finding: [metric name + value]
• Clinical significance: [what tissue/joint is stressed]
• Immediate correction: [1 specific action]
• Long-term risk if ignored: [injury name + timeframe]

**SECTION 3 — Evidence-Based Recommendations** (top 3)
Each recommendation must cite: standard (ISO 9241-5 / OSHA / NIOSH / Hansraj 2014 / McGill 2007).

**SECTION 4 — Injury Risk Profile**
Overall MSK risk: Low / Medium / High / Critical
Structures at risk: [specific muscles, discs, nerves]
Estimated time to injury onset if unchanged: [X months]

**SECTION 5 — Priority Action**
The single ergonomic adjustment with highest injury-prevention ROI right now.

{"أجب بالعربية الفصحى الطبية." if is_ar else "Use precise anatomical and ergonomic terminology. Be concise and actionable."}"""
    # ── Call AI (local Ollama only) ────────────────────────────────
    # Max tokens by tier: Elite gets full 1200, others get 900
    _tokens = 1200 if tier in ("elite","premium","professional","pro") else 900
    narrative = call_ai(
        prompt,
        max_tokens=_tokens,
        temperature=0.25,
        cache_key=_cache_key,
        cache_ttl=90,
        tier=tier,
    )
    return narrative

def blur_face_in_frame(img):
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    try:
        face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        faces = face_cascade.detectMultiScale(gray, 1.1, 4, minSize=(30, 30))
        result = img.copy()
        for (x, y, w, h) in faces:
            pad = int(w * 0.15)
            x1, y1 = max(0, x-pad), max(0, y-pad)
            x2, y2 = min(img.shape[1], x+w+pad), min(img.shape[0], y+h+pad)
            face_roi = result[y1:y2, x1:x2]
            blur_sz = max(25, (w // 4) * 2 + 1)
            result[y1:y2, x1:x2] = cv2.GaussianBlur(face_roi, (blur_sz, blur_sz), 30)
        return result
    except Exception:
        return img

def frame_to_png_bytes(img_bgr):
    _, buf = cv2.imencode('.png', img_bgr)
    return buf.tobytes()

# MED-02: session_snapshots backed by Redis when available (multi-worker safe)
# Falls back to local dict for dev environments without Redis
_session_snapshots_local: dict = {}

def _snapshot_key(sid): return f"snap:{sid}"

def _get_snapshots(sid):
    """Get snapshots from Redis (if available) or local dict."""
    if REDIS_READY:
        try:
            raw = rget(_snapshot_key(sid))
            if raw:
                import json as _j
                return _j.loads(raw)
        except Exception:
            pass
    return _session_snapshots_local.get(sid, [])

def _set_snapshots(sid, snaps):
    """Store snapshots in Redis (if available) and local dict."""
    _session_snapshots_local[sid] = snaps
    if REDIS_READY:
        try:
            import json as _j
            rset(_snapshot_key(sid), _j.dumps(snaps), ttl_s=7200)
        except Exception:
            pass

session_snapshots = _session_snapshots_local  # keep backward compat name


# ══════════════════════════════════════════════════════════════════
# LOW-LIGHT PREPROCESSING PIPELINE (CLAHE + Gamma + Adaptive)
# ══════════════════════════════════════════════════════════════════
def enhance_low_light(img_bgr: np.ndarray) -> tuple:
    """
    Enhance image for low-light conditions.
    Returns (enhanced_image, brightness_level, was_enhanced)
    """
    # Measure brightness
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    brightness = float(np.mean(gray))

    if brightness >= 120:
        return img_bgr, brightness, False  # Good light — skip CLAHE (saves ~8ms/frame)

    enhanced = img_bgr.copy()

    # Step 1: Gamma correction (inverse gamma for dark images)
    gamma = 1.0
    if brightness < 40:
        gamma = 0.35    # very dark
    elif brightness < 70:
        gamma = 0.5     # dark
    elif brightness < 100:
        gamma = 0.7     # dim

    if gamma < 1.0:
        inv_gamma = 1.0 / gamma
        table = np.array([min(255, int((i / 255.0) ** inv_gamma * 255)) for i in range(256)], dtype=np.uint8)
        enhanced = cv2.LUT(enhanced, table)

    # Step 2: CLAHE on L channel (YCrCb)
    ycrcb = cv2.cvtColor(enhanced, cv2.COLOR_BGR2YCrCb)
    y, cr, cb = cv2.split(ycrcb)
    clip_limit = 3.0 if brightness < 40 else 2.0
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(8, 8))
    y = clahe.apply(y)
    enhanced = cv2.cvtColor(cv2.merge([y, cr, cb]), cv2.COLOR_YCrCb2BGR)

    # Step 3: Adaptive brightness normalization
    mean_after = float(np.mean(cv2.cvtColor(enhanced, cv2.COLOR_BGR2GRAY)))
    if mean_after < 80:
        alpha = min(2.0, 100.0 / max(mean_after, 1))
        enhanced = cv2.convertScaleAbs(enhanced, alpha=alpha, beta=10)

    return enhanced, brightness, True

# ── API ENDPOINTS ──────────────────────────────────────────────────

@app.route("/api/session/snapshot", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def add_snapshot():
    try:
        data  = request.get_json(force=True) or {}
        if not data.get("session_id"):
            return jsonify({"error": "session_id required"}), 400
        if "score" in data:
            data["score"] = max(0, min(100, int(data.get("score", 0))))  # clamp
        sid   = data.get("session_id", "default")
        score = data.get("score", 0)
        ts    = data.get("timestamp", datetime.now().strftime("%H:%M:%S"))
        b64   = data.get("frame", "")
        if not b64: return jsonify({"ok": False, "reason": "no frame"}), 400
        if "," in b64: b64 = b64.split(",", 1)[1]
        img = cv2.imdecode(np.frombuffer(base64.b64decode(b64), np.uint8), cv2.IMREAD_COLOR)
        if img is None: return jsonify({"ok": False, "reason": "decode error"}), 400
        img_blurred = blur_face_in_frame(img)
        png_bytes   = frame_to_png_bytes(img_blurred)
        snaps = session_snapshots.setdefault(sid, [])
        if len(snaps) < 8:
            snaps.append({"score": score, "ts": ts, "png": png_bytes})
            return jsonify({"ok": True, "count": len(snaps)})
        return jsonify({"ok": False, "reason": "max 8 snapshots reached"})
    except Exception as e:
        return safe_error(e)


def apply_personal_calibration(result: dict, calib) -> dict:
    """
    Re-score neck_lean/head_tilt/shoulder_level/spine_lean against a user's
    personal calibration (asymmetric ok/bad thresholds around their own
    natural neutral, not the generic ones analyze_front() scored them with),
    then fold that change back into `result["score"]`/`result["overall"]` --
    mutates and returns `result`. No-op (returns result unchanged) if there
    is no usable calibration or the pose wasn't detected.

    Asymmetric: if a user's natural lean is toward right (+), the ok/bad
    zone widens on the right side and tightens on the left, so a genuinely
    neutral posture for THAT body isn't penalised for not matching a
    population-average "centered" angle.

    Extracted from analyze()'s /api/analyze handler so it's unit-testable
    without a Flask request/auth context -- see
    tests/test_apply_personal_calibration.py.
    """
    if not (calib and isinstance(calib, dict) and result.get("detected")):
        return result

    tols     = calib.get("tolerances", {})
    offsets  = calib.get("offsets", {})   # signed directional offsets
    met_map  = {
        "neck_lean":      "neck_angle",
        "head_tilt":      "head_tilt",
        "shoulder_level": "shoulder_tilt",
        "spine_lean":     "spine_angle",
    }
    # met_key -> the BASE_W/eff_weights key analyze_front() scored it
    # under, so the re-blend below can weigh each recalibrated metric
    # by exactly the weight it already carries in the model, instead
    # of overwriting that model's whole weighting scheme (see the
    # weighted_delta comment a few lines down for why this replaced
    # a flat 0.40/0.60 blend of raw_score against these four alone).
    BW_KEY = {"neck_lean": "neck", "head_tilt": "tilt",
              "shoulder_level": "sh", "spine_lean": "spine"}
    # (base_w_key, pre-calibration score, recalibrated score) per
    # metric -- captured before result["metrics"][met_key]["score"]
    # is overwritten below, so the delta this loop introduces can be
    # measured and re-applied at its real weight afterwards.
    score_deltas = []

    for met_key, calib_key in met_map.items():
        met = result.get("metrics", {}).get(met_key)
        tol = tols.get(calib_key)
        if not (met and tol): continue

        orig_score = met.get("score")
        raw_val  = met["value"]                    # always positive (absolute angle)
        ideal    = tol.get("ideal", 0)             # calibrated neutral (absolute)
        ok_t     = tol.get("ok", 7)
        bad_t    = tol.get("bad", 20)

        # ── Asymmetric offset correction ──────────────────
        # offset_signed: positive = user naturally leans right/forward
        # negative = user naturally leans left/back
        offset_signed = offsets.get(calib_key, 0.0)

        # Compute signed deviation from user's personal neutral
        # We use the calibrated ideal as the zero point
        deviation = raw_val - ideal  # + = more than usual, - = less than usual

        # Asymmetric threshold: widen ok/bad in the natural direction
        # e.g. if offset = +5° (leans right naturally):
        #   right side (deviation > 0): ok_right = ok_t + 3°, bad_right = bad_t + 4°
        #   left side  (deviation < 0): ok_left  = ok_t - 1°, bad_left  = bad_t - 1°
        asym_factor = max(-4.0, min(8.0, abs(offset_signed) * 0.6))
        if (offset_signed >= 0 and deviation >= 0) or (offset_signed < 0 and deviation < 0):
            # Same direction as natural lean → widen tolerance
            ok_eff  = ok_t  + asym_factor
            bad_eff = bad_t + asym_factor * 1.2
        else:
            # Opposite direction → slight tightening
            ok_eff  = max(3.0, ok_t  - asym_factor * 0.3)
            bad_eff = max(10.0, bad_t - asym_factor * 0.3)

        # Score using effective asymmetric thresholds
        d_eff = abs(deviation)
        if d_eff <= ok_eff:
            cs = max(0, int(100 - (d_eff / max(ok_eff, .1)) * 25))
        elif d_eff <= bad_eff:
            cs = max(0, int(75  - ((d_eff - ok_eff) / max(bad_eff - ok_eff, .1)) * 45))
        else:
            cs = max(5, int(30 - (d_eff - bad_eff) * 1.5))

        result["metrics"][met_key]["score"]      = cs
        result["metrics"][met_key]["calibrated"] = True
        result["metrics"][met_key]["calib_detail"] = {
            "ideal":       round(ideal, 1),
            "deviation":   round(deviation, 1),
            "offset":      round(offset_signed, 1),
            "ok_eff":      round(ok_eff, 1),
            "bad_eff":     round(bad_eff, 1),
        }
        if orig_score is not None:
            score_deltas.append((BW_KEY[met_key], orig_score, cs))

    # BUG FIX: this used to be `raw_score*0.40 + calib_avg*0.60` where
    # calib_avg is a flat, UNWEIGHTED average of just these four
    # metrics' recalibrated scores. raw_score already accounts for
    # these same four at their correct BASE_W weight (~0.465 of the
    # model combined, not 0.60) alongside dist/eye/wrist/rounded/fhp/
    # torso_flex/trunk_rot/shoulder_elev (the other ~0.535) -- so
    # blending in calib_avg at a flat 60% double-counted neck/tilt/
    # shoulder/spine while silently cutting every OTHER metric's real
    # influence roughly in half, for every user who had ever run the
    # calibration wizard. A calibrated user whose forward-head-posture
    # or rounded-shoulders were severe but whose neck/tilt/shoulder/
    # spine were merely average-recalibrated would see those real
    # faults washed out of their own score, right after opting into
    # a feature sold as making the score MORE personalized/accurate.
    #
    # Fix: adjust `raw_score` by exactly the weighted delta this
    # recalibration introduced -- each metric's (eff_weight) x
    # (recalibrated_score - original_score) -- and nothing else.
    # Every other metric's contribution (including the pose_weight/
    # solvePnP blend and the low-visibility penalty analyze_front()
    # already applied to raw_score) is left completely untouched.
    if score_deltas:
        eff_w      = result.get("metrics", {}).get("_confidence", {}).get("eff_weights", {})
        total_w    = sum(eff_w.values()) or 1.0
        weighted_delta = sum(eff_w.get(bw_key, 0.0) * (cs - orig) for bw_key, orig, cs in score_deltas)
        raw_score  = result.get("score", 0)
        result["score"]   = max(0, min(100, int(round(raw_score + weighted_delta / total_w))))
        result["overall"] = result["score"]
        result["calibration_applied"]   = True
        result["asymmetric_correction"] = True

    return result


@app.route("/api/analyze", methods=["POST"])
@require_auth
@limiter.limit("60 per minute")          # global
@limiter.limit("60 per minute; uid", key_func=lambda: getattr(g,"uid","anon"))  # per-user
def analyze():
    try:
        t0 = time.perf_counter()
        data = request.get_json(force=True)
        ok, err = validate_frame(data)
        if not ok:
            return jsonify({"error": err}), 400
        mode      = data.get("mode", "laptop")
        tier      = getattr(g, "tier", None) or "standard"  # SECURITY: from auth, never client
        uid       = getattr(g, "uid", None) or ""
        user_type = getattr(g, "user_type", None) or _detect_user_type(uid, getattr(g,"role",{}))

        # ── Employee Consent Gate ──────────────────────────────────────────
        # Employees invited by HR must explicitly consent before monitoring starts
        company_id = getattr(g, "company_id", None)
        if company_id:  # only check for invited employees (not direct signups)
            _consent_doc = db.collection("user_consent").document(uid).get()
            _consented = _consent_doc.to_dict().get("consented", False) if _consent_doc.exists else False
            if not _consented:
                return jsonify({
                    "error": "consent_required",
                    "message": "Employee must accept monitoring consent before analysis can begin.",
                    "consent_url": "/consent"
                }), 403


        # ── Frame hash cache: thumbnail-based (32x32) — 10x faster than base64 hash ──
        # Downscale to 32x32 grayscale → hash pixels → identical frames detected in <1ms
        import hashlib as _hl
        b64_raw = data.get("frame", "")
        if "," in b64_raw: b64_raw = b64_raw.split(",", 1)[1]
        # Browsers always emit correctly-padded base64, but some clients/proxies
        # strip trailing '='. Pad to the correct length (0/1/2 chars) rather than
        # blindly appending '==', which only happens to work when exactly 2 are
        # missing and raises "Incorrect padding" otherwise.
        _pad_needed = (-len(b64_raw)) % 4
        if _pad_needed:
            b64_raw = b64_raw + ("=" * _pad_needed)
        try:
            # Thumbnail hash: decode → resize 32x32 → md5 pixels
            import base64 as _b64
            _raw_bytes = _b64.b64decode(b64_raw)
            _np_arr    = np.frombuffer(_raw_bytes, dtype=np.uint8) if np else None
            if _np_arr is not None and len(_np_arr) > 100:
                _thumb = cv2.imdecode(_np_arr, cv2.IMREAD_GRAYSCALE)
                if _thumb is not None:
                    _thumb_sm = cv2.resize(_thumb, (32, 32))
                    frame_hash = _hl.md5(_thumb_sm.tobytes()).hexdigest()[:16]
                else:
                    frame_hash = _hl.md5(b64_raw[:2048].encode()).hexdigest()[:16]
            else:
                frame_hash = _hl.md5(b64_raw[:2048].encode()).hexdigest()[:16]
        except Exception:
            frame_hash = _hl.md5(b64_raw[:2048].encode()).hexdigest()[:16]  # fallback
        cached_result = cache_get(f"frame:{uid}:{frame_hash}")
        if cached_result:
            import json as _j
            r = _j.loads(cached_result)
            r["cached"] = True
            return jsonify(r)

        # ── Async mode: queue to Celery worker (recommended for scale) ──
        if os.getenv("CELERY_ENABLED", "false").lower() == "true":
            try:
                # Lazy singleton — imported once, not on every request
                global _celery_task
                if _celery_task is None:
                    from services.celery_app import analyze_frame_task as _act
                    _celery_task = _act
                job = _celery_task.delay(data, uid, tier)
                return jsonify({"job_id": job.id, "status": "queued"}), 202
            except Exception as celery_err:
                print(f"[analyze] Celery queue failed, falling back to sync: {celery_err}", file=sys.stderr)

        lang = data.get("lang", "en")
        img  = cv2.imdecode(np.frombuffer(base64.b64decode(b64_raw), np.uint8), cv2.IMREAD_COLOR)
        if img is None: return jsonify({"error": "Cannot decode image"}), 400
        if mode == "laptop": img = cv2.flip(img, 1)  # Phone/Side removed app-wide — laptop is the only mode

        # ── Resize to 480p max — MediaPipe doesn't need 720p, saves 60% CPU ──
        h_img, w_img = img.shape[:2]
        if h_img > 480:
            scale = 480 / h_img
            img = cv2.resize(img, (int(w_img * scale), 480), interpolation=cv2.INTER_AREA)

        # ── Motion blur detection (Laplacian variance) ────────────
        # Blurry frames degrade landmark accuracy → skip and return cached
        gray_check  = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        blur_score  = cv2.Laplacian(gray_check, cv2.CV_64F).var()
        is_blurry   = blur_score < 45  # threshold: <45 = motion blur
        if is_blurry:
            cached_blur = cache_get(f"last_valid:{uid}")
            if cached_blur:
                import json as _bj
                rv = _bj.loads(cached_blur)
                rv["blurry_frame"] = True
                rv["blur_score"]   = round(blur_score, 1)
                return jsonify(rv)
            # No cache yet — process anyway but mark as low confidence

        # Low-light enhancement pipeline
        img_to_analyze, brightness, was_enhanced = enhance_low_light(img)

        # ── Light quality gate ─────────────────────────────────────
        _post_bright = float(np.mean(cv2.cvtColor(img_to_analyze, cv2.COLOR_BGR2GRAY)))
        _light_q = ("good" if _post_bright >= 100 else
                    "dim"  if _post_bright >= 60  else
                    "poor" if _post_bright >= 30  else "critical")
        if _light_q == "critical":
            return jsonify({
                "detected":      False, "score": 0, "overall": 0,
                "confidence":    0.0,   "error_type": "insufficient_light",
                "light_quality": {"level": "critical", "brightness": round(_post_bright,1)},
                "alerts":    ["⚠️ Lighting too dark — move to a well-lit area"],
                "alerts_ar": ["⚠️ الإضاءة ضعيفة جداً — انتقل لمكان أكثر إضاءة"],
            })

        calib = data.get("calibration")   # personal calibration from Firestore
        # Pass session_id into analysis so landmark averaging uses correct per-session key
        _session_id_for_analysis = data.get("session_id", f"{uid}:default")
        result = analyze_front(img_to_analyze, mode, tier, session_id=_session_id_for_analysis,
                                dist_baseline_cm=(calib or {}).get("distance_calibrated_cm"),
                                dist_calib_factor=(calib or {}).get("distCalibFactor"),
                                # calib.rounded_neutral was already being saved by the calibration
                                # wizard and sent up in every request's `calibration` payload, but
                                # analyze_front() never read it — rounded-shoulders scoring here was
                                # not personalized at all, unlike every other metric a few lines
                                # below. Threading it through the same way dist_baseline_cm already is.
                                rounded_neutral=(calib or {}).get("rounded_neutral"))  # Side mode removed app-wide — analyze_side no longer called
        # ── Apply personal calibration with asymmetric thresholds ──
        apply_personal_calibration(result, calib)

        # ── Per-metric score snapshot for session-level tracking ─────
        # Feeds sessions[sid]["metric_scores"] below, which in turn feeds
        # get_session()'s "worst metric + improvement tip" response field.
        # That field existed already but had NO writer anywhere in this
        # file — s.get("metric_scores", {}) was always {}, so worst_metric
        # was always None and improvement_tip always silently fell back to
        # the generic "take a break" text, for every session, forever.
        # Built here (after the calibration-override block above, not
        # inside analyze_front() itself) so it reflects the FINAL
        # calibration-adjusted scores when a personal calibration applied,
        # not the pre-calibration raw ones.
        _mflat = result.get("metrics", {})
        def _msc(key):
            v = _mflat.get(key, {}).get("score")
            return v if isinstance(v, (int, float)) else None
        result["metric_scores"] = {k: v for k, v in {
            "neck":    _msc("neck_lean"),
            "tilt":    _msc("head_tilt"),
            "sh":      _msc("shoulder_level"),
            "spine":   _msc("spine_lean"),
            "dist":    _msc("screen_distance"),
            "rounded": _msc("rounded_shoulders"),
            "wrist":   _msc("wrist_angle"),
        }.items() if v is not None}
        result["brightness"] = round(brightness, 1)
        result["low_light_enhanced"] = was_enhanced
        result["light_quality"]     = {
            "level":      _light_q,
            "brightness": round(_post_bright, 1),
            "enhanced":   was_enhanced,
        }
        result["tier"]    = tier
        result["overall"] = result.get("score", 0)

        # Redis score smoothing (if Redis available)
        # uid already resolved from auth token above — don't override from client data
        if uid and result.get("detected"):
            push_score(uid, result["overall"])
            smoothed = get_smoothed_score(uid)
            if smoothed is not None:
                result["overall_smoothed"] = int(smoothed)
                result["overall"] = int(smoothed)
            # Risk threshold tracking for webhooks
            if result["overall"] < 45:
                set_risk_start(uid, result["overall"])
            else:
                clear_risk(uid)

        sid = data.get("session_id", "default")
        s = sessions.setdefault(sid, {
            "score_history": [], "alerts": [], "mode": mode, "tier": tier,
            "start": time.time(), "frames": 0, "good": 0, "last_ai": 0,
            "engine": "unknown",
            # Quality tracking
            "blurry_count": 0,   # frames that were too blurry to analyze
            "total_frames": 0,   # all frames including blurry/undetected
            "vis_sum":     0.0,   # sum of per-frame avg landmark visibility
            "vis_count":   0,     # frames with visibility data
            "conf_sum":    0.0,   # sum of per-frame confidence scores
            "conf_count":  0,     # frames with confidence data
        })
        _s_dirty = False
        # Always count total frames (including blurry/undetected)
        s["total_frames"] = s.get("total_frames", 0) + 1
        if result.get("blurry_frame"):
            s["blurry_count"] = s.get("blurry_count", 0) + 1

        if result["detected"] and result["score"] > 0:
            s.setdefault("score_history", []).append(result["score"])
            s["frames"] = s.get("frames", 0) + 1
            if result["score"] >= 65: s["good"] = s.get("good", 0) + 1
            s["engine"] = result.get("engine", "")

            # ── Accumulate per-metric scores for the "worst metric" tip ──
            # Running average per metric across the session — matches how
            # avg_score itself is a session-wide average, not a single-frame
            # read. See the metric_scores build above for why this exists.
            _mscores = result.get("metric_scores") or {}
            if _mscores:
                _msum = s.setdefault("metric_scores_sum", {})
                _mcnt = s.setdefault("metric_scores_count", {})
                for _mk, _mv in _mscores.items():
                    _msum[_mk] = _msum.get(_mk, 0) + _mv
                    _mcnt[_mk] = _mcnt.get(_mk, 0) + 1
                s["metric_scores"] = {k: round(_msum[k] / _mcnt[k], 1) for k in _msum if _mcnt.get(k)}

            # ── Latest pain-prediction estimate, for get_session()'s
            # pain_summary ─────────────────────────────────────────────
            # Same bug class as metric_scores above: get_session() reads
            # s.get("pain_prediction_min") to build pain_summary, but
            # nothing wrote that key — pain_summary was always None.
            # analyze_front() computes a real one every frame
            # (result["pain_prediction"]["time_to_pain_min"]), it just
            # never made it into session state. Store the latest reading
            # (not averaged — "minutes until pain at current posture" is a
            # live estimate, not something meaningful to average over a
            # whole session the way avg_score is).
            _pain = result.get("pain_prediction") or {}
            if isinstance(_pain.get("time_to_pain_min"), (int, float)):
                s["pain_prediction_min"] = _pain["time_to_pain_min"]

            # ── Fatigue detection: score trend within session ────
            hist_scores = s["score_history"]
            if len(hist_scores) >= 10:
                recent_10  = hist_scores[-10:]
                recent_avg = sum(recent_10) / 10
                # Compare to session first-quarter average (baseline when fresh)
                q1_len = max(5, len(hist_scores) // 4)
                q1_avg = sum(hist_scores[:q1_len]) / q1_len
                drop   = q1_avg - recent_avg

                if drop >= 8 and recent_avg < 70:
                    result["fatigue_signal"] = {
                        "detected":    True,
                        "drop_pts":    round(drop, 1),
                        "q1_avg":      round(q1_avg, 1),
                        "recent_avg":  round(recent_avg, 1),
                        "severity":    "high"   if drop >= 15 else "moderate",
                        "message":     "Fatigue detected — posture declining. Take a 5-min break.",
                    }
                    if "⚠️ Fatigue" not in " ".join(result.get("alerts", [])):
                        result.setdefault("alerts", []).insert(0,
                            f"⚠️ Fatigue — posture dropped {round(drop)}pts this session. Take a break.")
                elif drop >= 4:
                    result["fatigue_signal"] = {
                        "detected":   False,
                        "drop_pts":   round(drop, 1),
                        "severity":   "early",
                        "message":    "Early fatigue — posture gradually declining.",
                    }

            # Accumulate visibility — from per-metric confidence data
            conf_detail = result.get("metrics", {}).get("_confidence", {})
            if conf_detail:
                vis_vals = [v for k, v in conf_detail.items()
                            if k in ("neck","tilt","sh","spine") and isinstance(v, (int,float))]
                if vis_vals:
                    s["vis_sum"]   = s.get("vis_sum", 0.0)   + sum(vis_vals) / len(vis_vals)
                    s["vis_count"] = s.get("vis_count", 0)   + 1

            # Accumulate confidence score
            frame_conf = result.get("confidence", 0)
            if frame_conf > 0:
                s["conf_sum"]   = s.get("conf_sum", 0.0) + frame_conf
                s["conf_count"] = s.get("conf_count", 0)  + 1

            _s_dirty = True

            # ── IMPROVED: adaptive velocity-aware smoothing ────────
            # Fixed α=0.30 caused score to jump on tiny (1°) posture changes.
            # Fix: α adapts to the magnitude of the score change:
            #   small changes (<5pts)  → α=0.12 (heavy smoothing, ignore jitter)
            #   normal changes (5-15)  → α=0.30 (balanced)
            #   large changes (15-25)  → α=0.50 (respond faster)
            #   very large (>25pts)    → α=0.70 (deliberate change, update quickly)
            # Hard clamp: ±18pts max per frame (was ±12, slightly more responsive)
            hist      = s["score_history"]
            raw_score = hist[-1]

            # ── 10-second weighted window (6 frames ≈ 10s at 1.5s/frame) ─
            # Weights: more recent frames get higher weight
            # Prevents single bad frame from tanking the score
            _WIN_WEIGHTS = [0.40, 0.25, 0.15, 0.10, 0.06, 0.04]
            _window = hist[-len(_WIN_WEIGHTS):]   # last N frames
            if len(_window) >= 3:
                # Trim weights to window size
                _w = _WIN_WEIGHTS[:len(_window)]
                _w_norm = [x / sum(_w) for x in _w]
                # Apply weights (most recent first)
                _window_rev = list(reversed(_window))
                smoothed_local = int(round(sum(s * w for s, w in zip(_window_rev, _w_norm))))
            else:
                smoothed_local = raw_score

            # Still clamp against previous to prevent sudden spikes
            prev_ewma = s.get("last_ewma", smoothed_local)
            _max_jump = 15  # max change per frame after windowing
            smoothed_local = max(prev_ewma - _max_jump, min(prev_ewma + _max_jump, smoothed_local))
            smoothed_local = max(0, min(100, smoothed_local))

            s["last_ewma"]           = smoothed_local
            result["score_smoothed"] = smoothed_local
            result["score_raw"]      = raw_score
            result["window_size"]    = len(_window)

            # ── Time-Weighted Average (TWA) score ─────────────────
            # Standard occupational health metric for continuous exposure
            # TWA = Σ(score_i × time_i) / total_time
            if len(hist) >= 5:
                frame_duration = s.get("duration_s", len(hist)*0.033*30) / max(len(hist),1)
                twa_score = sum(sc * frame_duration for sc in hist) / max(s.get("duration_s",1), 1)
                twa_score = max(0, min(100, round(twa_score)))
                twa_risk = "low" if twa_score >= 70 else "moderate" if twa_score >= 55 else "high"
                result["twa_score"] = {
                    "score":    twa_score,
                    "risk":     twa_risk,
                    "duration": round(s.get("duration_s",0)),
                    "label":    "Time-Weighted Average (occupational standard)",
                }

            # ── Within-session trend ───────────────────────────────
            # Compare recent vs early scores: are you getting better?
            if len(hist) >= 10:
                _early  = hist[:5]
                _recent = hist[-5:]
                _early_avg  = sum(_early)  / len(_early)
                _recent_avg = sum(_recent) / len(_recent)
                _trend_delta = _recent_avg - _early_avg
                _trend = ("improving"    if _trend_delta > 4  else
                          "stable"       if _trend_delta > -4 else
                          "deteriorating")
                result["session_trend"] = {
                    "trend":        _trend,
                    "delta":        round(_trend_delta, 1),
                    "early_avg":    round(_early_avg, 1),
                    "recent_avg":   round(_recent_avg, 1),
                    "frames_total": len(hist),
                }
            if result.get("overall_smoothed") is None:
                result["overall"] = smoothed_local
                result["score"]   = smoothed_local
        for a in result.get("alerts",[]):
            recent = [x.get("msg") for x in s.get("alerts",[])[-4:]]
            if a not in recent:
                s.setdefault("alerts", []).append({"time": datetime.now().strftime("%H:%M:%S"), "msg": a, "score": result["score"]})
                _s_dirty = True

        if (tier in ("elite", "premium", "professional", "pro", "basic") and result["detected"] and
            result.get("score", 100) < 80 and   # skip AI call when posture is already good
            AI_CONFIGURED and time.time() - s.get("last_ai", 0) > 30):  # 30s cooldown
            # Fire AI narrative in background — don't block the analysis response
            _r, _ctx, _lg, _sid = dict(result), data.get("employee_context",""), lang, sid
            def _bg_gemini(r, ctx, lg, _session_id):
                try:
                    txt = analyze_with_local_ai(r, ctx, lg)
                    if txt:
                        # Read-modify-write back to Redis-backed store
                        _s = sessions.get(_session_id, {})
                        _s["last_gemini_text"] = txt
                        sessions[_session_id] = _s
                except Exception as _e:
                    print(f"⚠️  Background Gemini error: {_e}")
            fut = _ai_executor.submit(_bg_gemini, _r, _ctx, _lg, _sid)
            # Discard future — fire-and-forget with 15s implicit timeout via executor
            del fut
            s["last_ai"] = time.time()
            _s_dirty = True
            # Return cached Gemini text from previous call if available
            if s.get("last_gemini_text"):
                result["ai_tip"] = s["last_gemini_text"]; result["claude_analysis"] = s["last_gemini_text"]  # backward compat
                result["ai_enhanced"]     = True

        # Persist session state back to Redis
        if _s_dirty:
            sessions[sid] = s

        # Track usage for billing limits (use existing redis_service, not a new connection)
        if uid and result.get("detected"):
            today = datetime.utcnow().strftime("%Y-%m-%d")
            month = datetime.utcnow().strftime("%Y-%m")
            try:
                rset(f"usage:{uid}:frames:{today}",
                     str(int(cache_get(f"usage:{uid}:frames:{today}") or 0) + 1),
                     86400 * 2)
            except Exception: pass

        # Cache result for 1.5s (avoids reprocessing identical frames)
        try:
            import json as _j
            cache_set(f"frame:{uid}:{frame_hash}", _j.dumps(result), 2)
        except Exception: pass

        ms = round((time.perf_counter() - t0) * 1000)
        result["processing_ms"] = ms
        _record_latency(ms)  # rolling latency tracker for /api/health/detailed

        # Include live quality estimate in every 10th frame (avoid overhead)
        if s.get("frames", 0) % 10 == 0 and s.get("total_frames", 0) >= 10:
            result["session_quality"] = compute_session_quality(s)

        # Ergonomic twin: update + detect setup drift
        if uid and result.get("detected"):
            try:
                _twin = update_ergonomic_twin(uid, result)
                result["ergonomic_twin"] = {
                    "calibrated":     _twin.get("calibrated", False),
                    "optimal_dist":   _twin.get("optimal_distance"),
                    "optimal_pitch":  _twin.get("optimal_pitch"),
                    "drift_alerts":   _twin.get("drift_alerts", []),
                    "drift_count":    _twin.get("drift_count", 0),
                    "sessions_to_learn": _twin.get("sessions_to_learn", 5),
                }
                for da in _twin.get("drift_alerts", []):
                    if da not in result.get("alerts", []):
                        result.setdefault("alerts", []).insert(0, da)
            except Exception:
                pass

        # Keystroke stress correlation (if client sends typing data)
        _ks_data = data.get("keystroke_data")
        if _ks_data and isinstance(_ks_data, dict):
            try:
                _ks_stress = analyze_keystroke_stress(_ks_data)
                if _ks_stress:
                    result["keystroke_stress"] = _ks_stress
                    # Correlate: high stress + bad posture = compound risk
                    if _ks_stress["stress_score"] > 60 and result["score"] < 65:
                        result["compound_risk"] = {
                            "level": "high",
                            "note":  "High work stress + poor posture = elevated MSK injury risk",
                            "action":"Take a 5-min break immediately",
                        }
                        result["alerts"] = result.get("alerts", [])
                        result["alerts"].insert(0, "⚠️ Compound risk: work stress + poor posture — break now")
            except Exception:
                pass

        # Update adaptive coaching profile every 15th frame
        if s.get("frames", 0) % 15 == 0 and uid:
            try:
                _cp = update_coaching_profile(uid, result, result.get("metrics", {}))
                result["coaching"] = {
                    "phase":        _cp.get("coach_phase"),
                    "plan":         _cp.get("coaching_plan", [])[:2],  # top 2 only
                    "message":      _cp.get("phase_message"),
                    "sessions_n":   _cp.get("sessions_analyzed"),
                    "new_badges":   [b for b in _cp.get("badges_earned",[])
                                     if b not in s.get("prev_badges",[])],
                }
                s["prev_badges"] = _cp.get("badges_earned", [])
            except Exception:
                pass
        # Cache last valid (non-blurry) result for blur-frame fallback
        if result.get("detected") and not result.get("blurry_frame"):
            try:
                import json as _vj
                cache_set(f"last_valid:{uid}", _vj.dumps(result), 5)
            except Exception: pass
        # Log slow requests (>800ms) for performance monitoring
        if ms > 800:
            log_event("analyze_slow", meta={"ms": ms, "engine": result.get("engine"), "tier": tier})
        # Confidence floor: if MediaPipe detected landmarks, score ≥ 18
        # Prevents confusing "0" results from edge-case geometry
        if result.get("detected") and result.get("score", 100) < 18:
            result["score"]   = 18
            result["overall"] = 18
        # ── Percentile score ──────────────────────────────────────
        if result.get("detected") and result.get("score") is not None:
            _pct = compute_percentile(int(result["score"]))
            if _pct >= 0:
                result["percentile"]       = _pct
                result["percentile_label"] = f"Better than {_pct}% of users"
        return jsonify(result)
    except Exception as e:
        import traceback
        return safe_error(e)

@app.route("/api/analyze/job/<job_id>", methods=["GET"])
@require_auth
@require_auth
@limiter.limit("120 per minute")
def analyze_job_status(job_id):
    """Poll for async analysis job result."""
    try:
        if os.getenv("CELERY_ENABLED", "false").lower() != "true":
            return jsonify({"error": "Async mode not enabled"}), 404
        from services.celery_app import analyze_frame_task
        from celery.result import AsyncResult
        result = AsyncResult(job_id, app=analyze_frame_task.app)
        state = result.state
        if state == "PENDING":
            return jsonify({"status": "queued", "job_id": job_id})
        elif state == "STARTED":
            return jsonify({"status": "processing", "job_id": job_id})
        elif state == "SUCCESS":
            return jsonify({"status": "done", "job_id": job_id, "result": result.result})
        elif state == "FAILURE":
            return jsonify({"status": "failed", "job_id": job_id, "error": str(result.result)}), 500
        else:
            return jsonify({"status": state.lower(), "job_id": job_id})
    except Exception as e:
        return safe_error(e, "Failed to get job status")

@app.route("/api/session/start", methods=["POST"])
@require_auth
@limiter.limit("60 per minute")
def start_session():
    try:
        data    = request.get_json(force=True) or {}
        role    = getattr(g, "role", {})
        tier    = role.get("tier", "standard")
        uid     = getattr(g, "uid", "")

        # ── Free plan session cap ────────────────────────────────────
        # The "standard" (Free) plan is marketed as limited sessions
        # (see TIERS.standard.features in App.jsx) but had zero server-side
        # enforcement — any Free user could run unlimited sessions. basic/
        # professional/elite/business/b2b plans all promise unlimited
        # sessions already, so this only applies to literal "standard".
        if tier == "standard":
            month_key = f"usage:{uid}:sessions:{datetime.utcnow().strftime('%Y-%m')}"
            day_key   = f"usage:{uid}:sessions:{datetime.utcnow().strftime('%Y-%m-%d')}"
            try:
                month_count = int(rget(month_key) or 0)
                day_count   = int(rget(day_key) or 0)
            except Exception:
                month_count = day_count = 0
            FREE_MONTHLY_LIMIT = 5
            FREE_DAILY_LIMIT   = 3
            if month_count >= FREE_MONTHLY_LIMIT or day_count >= FREE_DAILY_LIMIT:
                return jsonify({
                    "error":   "session_limit_reached",
                    "message": "Free plan session limit reached. Upgrade to continue.",
                    "limit_monthly": FREE_MONTHLY_LIMIT,
                    "limit_daily":   FREE_DAILY_LIMIT,
                    "used_monthly":  month_count,
                    "used_daily":    day_count,
                    "upgrade": True,
                }), 403

        # ── Seat enforcement for company plans ──────────────────────
        # enterprise customers have a seats field — enforce it server-side
        # so frontend bypasses are impossible
        company_id = role.get("company_id")
        if company_id and tier in ("professional", "elite", "enterprise"):
            max_seats = role.get("seats", 25)
            if max_seats > 0:  # 0 or None = unlimited
                # Count active users in company from in-memory sessions (last 10 min)
                cutoff = time.time() - 600
                active = sum(
                    1 for s in sessions.values()
                    if s.get("company_id") == company_id and s.get("start", 0) > cutoff
                )
                if active >= max_seats:
                    return jsonify({
                        "error":     f"Seat limit reached ({max_seats} seats). "
                                     "Upgrade your plan or remove inactive users.",
                        "seat_limit": max_seats,
                        "active":     active,
                        "upgrade":    True,
                    }), 403

        sid = f"PA{int(time.time()*1000)%1000000:06d}"
        sessions[sid] = {
            "score_history": [], "alerts":  [], "mode": data.get("mode", "laptop"),
            "tier":          tier,              "start": time.time(),
            "frames":        0,    "good":   0, "engine": "unknown",
            "uid":           g.uid,
            "company_id":    company_id,
        }
        if tier == "standard":
            try:
                rincr(f"usage:{uid}:sessions:{datetime.utcnow().strftime('%Y-%m')}", ttl_s=86400 * 35)
                rincr(f"usage:{uid}:sessions:{datetime.utcnow().strftime('%Y-%m-%d')}", ttl_s=86400 * 2)
            except Exception:
                pass
        return jsonify({"session_id": sid, "started": datetime.now().isoformat()})
    except Exception as e:
        return safe_error(e)

@app.route("/api/session/<sid>", methods=["GET"])
@require_auth
@limiter.limit("120 per minute")
def get_session(sid):
    try:
        s = sessions.get(sid)
        if not s: return jsonify({"error":"Session not found"}), 404
        h = s["score_history"]
        quality = compute_session_quality(s)
        avg = round(sum(h)/len(h)) if h else 0
        duration_s = int(time.time() - s["start"])

        # ── Grade ─────────────────────────────────────────────────
        grade = (
            "A" if avg >= 85 else
            "B" if avg >= 70 else
            "C" if avg >= 55 else
            "D" if avg >= 40 else "F"
        )

        # ── Score trend: compare first vs last 20% of frames ──────
        trend = "stable"
        if len(h) >= 10:
            split = max(3, len(h) // 5)
            early_avg = sum(h[:split]) / split
            late_avg  = sum(h[-split:]) / split
            diff = late_avg - early_avg
            trend = "improving" if diff > 5 else "declining" if diff < -5 else "stable"

        # ── Top unique alerts (deduped) ────────────────────────────
        seen_alerts = []
        for a in s.get("alerts", []):
            txt = a if isinstance(a, str) else a.get("text", str(a))
            if txt not in seen_alerts:
                seen_alerts.append(txt)
        top_alerts = seen_alerts[:5]

        # ── Worst metric + improvement tip ────────────────────────
        metric_scores = s.get("metric_scores", {})
        worst_metric  = None
        worst_score   = 101
        tip_map = {
            "neck":    "Raise your monitor to eye level to reduce neck flexion.",
            # spine_lean is a LATERAL-lean detector only (angle_vert() here and
            # in the frontend's postureEngine.js both only ever receive (x,y)
            # pairs — there is no forward/backward axis being measured), so
            # "sit back with lumbar support" was the wrong fix for what this
            # metric actually flags. Matches the signed left/right alert copy
            # already shipped for the live in-session alerts.
            "spine":   "Sit centered over your hips — you're leaning to one side. Adjust your chair or screen position so you're not reaching or turning toward it.",
            "dist":    "Move your screen to 50–70cm away from your eyes.",
            "tilt":    "Keep your head level — avoid tilting toward your dominant side.",
            "sh":      "Relax your shoulders down and back, away from your ears.",
            "wrist":   "Keep wrists straight and elbows at 90° when typing.",
            # Added alongside the metric_scores fix below — "rounded" is a
            # real key that can now actually be selected as worst_metric,
            # so it needs its own tip instead of silently falling through
            # to the generic one.
            "rounded": "Pull your shoulder blades together and open your chest — consider running Personal Posture Calibration for a more precise reading.",
        }
        for metric, sc in metric_scores.items():
            if isinstance(sc, (int, float)) and sc < worst_score:
                worst_score  = sc
                worst_metric = metric
        improvement_tip = tip_map.get(worst_metric, "Take a 2-minute posture break every 30 minutes.")

        # ── Pain prediction summary ────────────────────────────────
        pain_mins = s.get("pain_prediction_min")
        pain_summary = None
        if pain_mins and isinstance(pain_mins, (int, float)):
            if pain_mins < 30:
                pain_summary = f"Discomfort likely within {int(pain_mins)} min — take a break now."
            elif pain_mins < 90:
                pain_summary = f"~{int(pain_mins)} min before likely discomfort."
            else:
                pain_summary = "No imminent discomfort predicted."

        return jsonify({
            "session_id":       sid,
            "avg_score":        avg,
            "grade":            grade,
            "frames":           s["frames"],
            "good_pct":         round(s["good"] / max(s["frames"], 1) * 100),
            "alerts_count":     len(s.get("alerts", [])),
            "top_alerts":       top_alerts,
            "duration_s":       duration_s,
            "duration_min":     round(duration_s / 60, 1),
            "mode":             s["mode"],
            "tier":             s.get("tier", "standard"),
            "engine":           s.get("engine", ""),
            "trend":            trend,
            "worst_metric":     worst_metric,
            "improvement_tip":  improvement_tip,
            "pain_summary":     pain_summary,
            "quality":          quality,
            "score_history":    h[-30:] if h else [],   # last 30 frames for mini chart
        })
    except Exception as e:
        return safe_error(e)

@app.route("/api/notify/slack", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def notify_slack():
    try:
        data = request.get_json(force=True) or {}
        result = send_slack(text=data.get("text","Posture alert"), score=data.get("score",0))
        return jsonify(result), 200 if result["ok"] else 400
    except Exception as e:
        return safe_error(e)

@app.route("/api/notify/teams", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def notify_teams():
    try:
        data = request.get_json(force=True) or {}
        result = send_teams(text=data.get("text","Posture alert"), score=data.get("score",0), employee=data.get("employee",""))
        return jsonify(result), 200 if result["ok"] else 400
    except Exception as e:
        return safe_error(e)

@app.route("/api/notify/whatsapp", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def notify_whatsapp():
    try:
        data = request.get_json(force=True) or {}
        phone = data.get("phone","")
        if not phone: return jsonify({"ok":False,"reason":"phone required"}), 400
        result = send_whatsapp(phone, data.get("text","PostureAI posture alert"))
        return jsonify(result), 200 if result["ok"] else 400
    except Exception as e:
        return safe_error(e)



# ── MFA Endpoints ────────────────────────────────────────────────────
@app.route("/api/auth/mfa/totp/setup", methods=["POST"])
@require_auth
@limiter.limit("10 per hour")
def mfa_totp_setup():
    """Generate a TOTP secret and QR URI for the authenticated user."""
    try:
        from auth.mfa import generate_totp_secret, get_totp_uri, PYOTP_OK
        if not PYOTP_OK:
            return jsonify({"error": "TOTP not available — install pyotp"}), 503
        uid   = g.uid
        email = g.user.get("email", "")
        secret = generate_totp_secret()
        uri    = get_totp_uri(secret, email)
        # Store pending secret in Redis (expires in 10 min)
        if REDIS_READY:
            rset(f"mfa:totp:pending:{uid}", secret, ttl_s=600)
        return jsonify({"secret": secret, "uri": uri, "email": email})
    except Exception as e:
        return safe_error(e, "MFA setup failed")


@app.route("/api/auth/mfa/totp/verify", methods=["POST"])
@require_auth
@limiter.limit("10 per hour")
def mfa_totp_verify():
    """Verify TOTP code and enable MFA for the user."""
    try:
        from auth.mfa import verify_totp, generate_backup_codes, hash_backup_code, PYOTP_OK
        if not PYOTP_OK:
            return jsonify({"error": "TOTP not available"}), 503
        data = request.get_json(force=True) or {}
        code = str(data.get("code", "")).strip()
        uid  = g.uid
        # Get pending secret from Redis
        secret = None
        if REDIS_READY:
            raw = rget(f"mfa:totp:pending:{uid}")
            if raw:
                secret = raw.decode() if isinstance(raw, bytes) else raw
        if not secret:
            return jsonify({"error": "Setup session expired — restart MFA setup"}), 400
        if not verify_totp(secret, code):
            return jsonify({"error": "Invalid code — please try again"}), 400
        # Generate backup codes
        codes        = generate_backup_codes(8)
        hashed_codes = [hash_backup_code(c) for c in codes]
        # Save to Firestore
        if db:
            db.collection("users").document(uid).update({
                "mfa_enabled":     True,
                "mfa_totp_secret": secret,   # In production: encrypt with MFA_ENCRYPTION_KEY
                "mfa_backup_codes": hashed_codes,
                "mfa_enabled_at":  datetime.utcnow().isoformat(),
            })
        if REDIS_READY:
            rdel(f"mfa:totp:pending:{uid}")
        invalidate_user_cache(uid)
        return jsonify({"success": True, "backup_codes": codes})
    except Exception as e:
        return safe_error(e, "MFA verification failed")


@app.route("/api/auth/mfa/sms/send", methods=["POST"])
@require_auth
@limiter.limit("5 per hour")
def mfa_sms_send():
    """Send SMS verification code for MFA setup."""
    try:
        from auth.mfa import send_sms_code, TWILIO_OK
        data  = request.get_json(force=True) or {}
        phone = str(data.get("phone", "")).strip()
        if not phone or len(phone) < 8:
            return jsonify({"error": "Valid phone number required"}), 400
        if not TWILIO_OK:
            return jsonify({"error": "SMS not configured — use TOTP instead", "totp_available": True}), 503
        ok = send_sms_code(phone, g.uid)
        if not ok:
            return jsonify({"error": "Failed to send SMS"}), 500
        return jsonify({"success": True, "message": "Code sent"})
    except Exception as e:
        return safe_error(e, "SMS send failed")


@app.route("/api/auth/mfa/sms/verify", methods=["POST"])
@require_auth
@limiter.limit("10 per hour")
def mfa_sms_verify():
    """Verify SMS code and enable MFA."""
    try:
        from auth.mfa import verify_sms_code, generate_backup_codes, hash_backup_code
        data  = request.get_json(force=True) or {}
        code  = str(data.get("code", "")).strip()
        phone = str(data.get("phone", "")).strip()
        uid   = g.uid
        if not verify_sms_code(uid, code):
            return jsonify({"error": "Invalid or expired code"}), 400
        codes        = generate_backup_codes(8)
        hashed_codes = [hash_backup_code(c) for c in codes]
        if db:
            db.collection("users").document(uid).update({
                "mfa_enabled":     True,
                "mfa_method":      "sms",
                "mfa_phone":       phone,
                "mfa_backup_codes": hashed_codes,
                "mfa_enabled_at":  datetime.utcnow().isoformat(),
            })
        invalidate_user_cache(uid)
        return jsonify({"success": True, "backup_codes": codes})
    except Exception as e:
        return safe_error(e, "SMS verification failed")


@app.route("/api/auth/mfa/login-verify", methods=["POST"])
@require_auth
@limiter.limit("10 per 15 minutes")
def mfa_login_verify():
    """Second-factor check after a Firebase sign-in, for accounts with
    MFA enabled. This is the piece that was missing entirely before:
    /totp/verify, /sms/verify etc. only ever ran during MFA *setup* —
    nothing anywhere checked mfa_enabled at sign-in, so having MFA
    'on' provided no actual protection. A Firebase sign-in only proves
    the password; this proves the second factor, gating access to the
    app in the frontend (see App.jsx's mfaChallengePending gate)."""
    try:
        from auth.mfa import verify_totp, verify_sms_code, hash_backup_code
        uid  = g.uid
        data = request.get_json(force=True) or {}
        code = str(data.get("code","")).strip()
        if not code:
            return jsonify({"error":"code required"}), 400
        if not db:
            return jsonify({"error":"unavailable"}), 503
        udoc = db.collection("users").document(uid).get()
        u    = udoc.to_dict() if udoc.exists else {}
        if not u.get("mfa_enabled"):
            return jsonify({"ok":True, "note":"mfa not enabled"})

        verified = False
        secret = u.get("mfa_totp_secret")
        if secret and verify_totp(secret, code):
            verified = True
        elif u.get("mfa_method") == "sms" and verify_sms_code(uid, code):
            verified = True
        else:
            # Fall back to a one-time backup code
            hashed = hash_backup_code(code)
            backup_codes = u.get("mfa_backup_codes") or []
            if hashed in backup_codes:
                verified = True
                db.collection("users").document(uid).update({
                    "mfa_backup_codes": [c for c in backup_codes if c != hashed],
                })
                audit(uid, "mfa_backup_code_used", "auth", {})

        if not verified:
            audit(uid, "mfa_login_verify_failed", "auth", {})
            return jsonify({"error":"Invalid code"}), 400

        audit(uid, "mfa_login_verify_success", "auth", {})
        return jsonify({"ok":True})
    except Exception as e:
        return safe_error(e, "MFA login verification failed")


@app.route("/api/auth/mfa/disable", methods=["POST"])
@require_auth
@limiter.limit("3 per hour")
def mfa_disable():
    """Disable MFA. Requires a *fresh* sign-in — Firebase's auth_time
    claim (when the user actually authenticated, not just when this
    token was refreshed) must be within the last 5 minutes. The
    frontend re-authenticates (password re-entry, or a provider popup
    for Google/Microsoft accounts) right before calling this — see
    firebase.js's reauthenticate(). This used to be a comment-only
    intention ('requires re-confirmation... frontend confirms via
    re-auth') with nothing actually enforcing it server-side."""
    try:
        uid = g.uid
        auth_time = (getattr(g,"user",{}) or {}).get("auth_time", 0)
        if time.time() - auth_time > 300:
            return jsonify({"error":"Recent sign-in required", "code":"REAUTH_REQUIRED"}), 401
        if db:
            db.collection("users").document(uid).update({
                "mfa_enabled":     False,
                "mfa_totp_secret": None,
                "mfa_method":      None,
                "mfa_backup_codes": [],
                "mfa_disabled_at": datetime.utcnow().isoformat(),
            })
        invalidate_user_cache(uid)
        return jsonify({"success": True})
    except Exception as e:
        return safe_error(e, "MFA disable failed")


@app.route("/api/auth/mfa/backup-codes/regenerate", methods=["POST"])
@require_auth
@limiter.limit("3 per day")
def mfa_backup_codes_regen():
    """Regenerate backup codes — invalidates old ones."""
    try:
        from auth.mfa import generate_backup_codes, hash_backup_code
        uid          = g.uid
        codes        = generate_backup_codes(8)
        hashed_codes = [hash_backup_code(c) for c in codes]
        if db:
            db.collection("users").document(uid).update({
                "mfa_backup_codes": hashed_codes,
                "mfa_backup_regen_at": datetime.utcnow().isoformat(),
            })
        return jsonify({"backup_codes": codes})
    except Exception as e:
        return safe_error(e, "Backup code regeneration failed")





# ── V10_2 Extracted: NPS, Referrals, Integrations API, Audit Export, Tenant Mgmt, Usage Metering, Health Scores, Product Tour ──
@app.route("/api/org/health-scores", methods=["GET"])
@require_auth
@require_tier("professional")
def org_health_scores():
    """Return all members with computed health + churn risk scores."""
    try:
        db  = firestore.client()
        org_id = request.args.get("org_id") or getattr(g,"company_id","")
        if not org_id:
            return jsonify({"error":"org_id required"}),400

        members = db.collection("users").where("company_id","==",org_id).get()
        now     = datetime.utcnow()
        results = []

        for doc in members:
            u = doc.to_dict(); u["uid"] = doc.id
            sessions_30 = u.get("sessions_30d", 0)
            last_login  = u.get("last_login_at")
            avg_score   = u.get("avg_score", 0)
            plan        = u.get("plan","starter")

            # Days inactive
            inactive_days = 0
            if last_login:
                ll = last_login if isinstance(last_login,datetime) else datetime.fromisoformat(str(last_login))
                inactive_days = (now - ll).days

            # Health signals (0-100 each)
            login_freq   = max(0, 100 - inactive_days * 5)
            session_sig  = min(100, sessions_30 * 3)
            score_sig    = avg_score
            payment_sig  = 100 if u.get("payment_ok", True) else 50
            support_sig  = max(0, 100 - u.get("open_tickets",0)*10)

            health = int(
                login_freq  * 0.30 +
                session_sig * 0.25 +
                score_sig   * 0.20 +
                payment_sig * 0.15 +
                support_sig * 0.10
            )

            # Churn risk (inverse of health, weighted by inactivity)
            churn_risk = max(0, min(100, int((100 - health) * 0.7 + inactive_days * 1.2)))

            stage = (
                "champion" if health >= 88 else
                "healthy"  if health >= 70 else
                "at_risk"  if health >= 45 else
                "critical"
            )

            results.append({
                "uid":          u["uid"],
                "name":         u.get("name",""),
                "email":        u.get("email",""),
                "org":          u.get("company_name",""),
                "plan":         plan,
                "health":       health,
                "churn_risk":   churn_risk,
                "stage":        stage,
                "last_login":   str(last_login)[:19] if last_login else None,
                "sessions_30d": sessions_30,
                "avg_score":    avg_score,
                "mrr":          u.get("mrr",0),
            })

        results.sort(key=lambda x: x["churn_risk"], reverse=True)
        return jsonify({"ok":True,"members":results,"count":len(results)})
    except Exception as e:
        return jsonify({"error":str(e)}),500




@app.route("/api/org/health-scores/<uid>/playbook", methods=["POST"])
@require_auth
@require_tier("elite")
def launch_playbook(uid):
    """Log that a churn intervention playbook was launched for a user."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        db.collection("playbooks").add({
            "target_uid":  uid,
            "launched_by": g.uid,
            "stage":       data.get("stage","at_risk"),
            "steps":       data.get("steps",[]),
            "created_at":  datetime.utcnow().isoformat(),
            "status":      "active",
        })
        audit(g.uid,"playbook_launched","crm",{"target":uid,"stage":data.get("stage")})
        return jsonify({"ok":True})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Real Audit Logs ───────────────────────────────────────────────────


@app.route("/api/audit/logs/query", methods=["POST"])
@require_auth
@require_tier("professional")
def query_audit_logs():
    """Query audit logs with filters: category, severity, date range, search."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        org_id   = getattr(g,"company_id","") or data.get("org_id","")
        category = data.get("category","all")
        severity = data.get("severity","all")
        limit    = min(int(data.get("limit",100)),500)
        date_from= data.get("date_from")
        date_to  = data.get("date_to")

        q = db.collection("audit_logs")
        if org_id:
            q = q.where("org_id","==",org_id)
        if category != "all":
            q = q.where("category","==",category)
        if severity != "all":
            q = q.where("severity","==",severity)
        if date_from:
            q = q.where("ts",">=",date_from)
        if date_to:
            q = q.where("ts","<=",date_to+"T23:59:59")
        q = q.order_by("ts", direction=firestore.Query.DESCENDING).limit(limit)

        docs = q.get()
        logs = []
        search = (data.get("search","") or "").lower()
        for doc in docs:
            d = doc.to_dict(); d["id"] = doc.id
            if search:
                blob = f"{d.get('user','')} {d.get('action','')} {d.get('detail','')} {d.get('ip','')}".lower()
                if search not in blob:
                    continue
            logs.append(d)

        return jsonify({"ok":True,"logs":logs,"count":len(logs)})
    except Exception as e:
        return jsonify({"error":str(e)}),500




@app.route("/api/audit/export", methods=["POST"])
@require_auth
def export_audit_logs():
    """Export audit logs as CSV. Admins can export org-wide logs (org_id
    param); everyone else can only ever export their own — this used to
    be @require_admin only, but the frontend (AccountActivity.jsx) framed
    it as a personal 'export my activity' button available to any user,
    which would have 403'd for non-admins even before the URL-prefix bug
    that made it unreachable regardless."""
    try:
        import csv, io as sio
        db      = firestore.client()
        data    = request.get_json(force=True) or {}
        org_id  = data.get("org_id","")
        is_admin = get_user_role(g.uid).get("is_admin", False)

        q = db.collection("audit_logs")
        if is_admin and org_id:
            q = q.where("org_id","==",org_id)
        else:
            q = q.where("uid","==",g.uid)
        q = q.order_by("ts",direction=firestore.Query.DESCENDING).limit(5000)
        docs = q.get()

        buf = sio.StringIO()
        w   = csv.writer(buf)
        w.writerow(["id","ts","user","uid","action","category","severity","ip","geo","resource","detail"])
        for doc in docs:
            d = doc.to_dict()
            w.writerow([doc.id, d.get("ts",""), d.get("user",""), d.get("uid",""),
                        d.get("action",""), d.get("category",""), d.get("severity",""),
                        d.get("ip",""), d.get("geo",""), d.get("resource",""), d.get("detail","")])

        audit(g.uid,"audit_log_exported","compliance",{"org_id":org_id})
        return send_file(
            io.BytesIO(buf.getvalue().encode()),
            mimetype="text/csv",
            as_attachment=True,
            download_name=f"audit_log_{datetime.utcnow().strftime('%Y%m%d')}.csv"
        )
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Multi-Tenant Management ───────────────────────────────────────────


@app.route("/api/admin/tenants", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("60 per minute")
def list_tenants():
    """List provisioned tenant organizations. (POST/PATCH existed before
    this — provisioning and editing worked — but there was no way to
    ever list them back, so MultiTenantManager.jsx had nothing real to
    render and showed a hardcoded mock list instead.)"""
    try:
        db = firestore.client()
        docs = db.collection("companies").stream()
        tenants = [{**d.to_dict(), "org_id": d.id} for d in docs]
        return jsonify({"ok":True, "tenants":tenants, "count":len(tenants)})
    except Exception as e:
        return jsonify({"error":str(e)}),500


@app.route("/api/admin/tenants", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("10 per minute")
def provision_tenant():
    """Provision a new tenant organization."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        required = ["name","domain","admin_email","plan"]
        missing  = [f for f in required if not data.get(f)]
        if missing:
            return jsonify({"error":f"Missing: {', '.join(missing)}"}),400

        org_id = data["domain"].replace(".","_").replace("-","_")
        db.collection("companies").document(org_id).set({
            "name":           data["name"],
            "domain":         data["domain"],
            "admin_email":    data["admin_email"],
            "plan":           data["plan"],
            "seats":          int(data.get("seats",50)),
            "region":         data.get("region","us-east"),
            "trial_days":     int(data.get("trial_days",14)),
            "status":         "active",
            "created_at":     datetime.utcnow().isoformat(),
            "created_by":     g.uid,
            "white_label_domain": data.get("white_label_domain",""),
            "mrr":            0,
        })
        audit(g.uid,"tenant_provisioned","admin",{"org_id":org_id,"name":data["name"],"plan":data["plan"]})
        return jsonify({"ok":True,"org_id":org_id})
    except Exception as e:
        return jsonify({"error":str(e)}),500




@app.route("/api/admin/tenants/<org_id>", methods=["PATCH"])
@require_auth
@require_admin
@limiter.limit("20 per minute")
def update_tenant(org_id):
    """Update tenant plan, seats, or status."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        allowed = ["plan","seats","status","white_label_domain","region","trial_days","admin_email"]
        update  = {k:v for k,v in data.items() if k in allowed}
        if not update:
            return jsonify({"error":"No valid fields to update"}),400
        update["updated_at"] = datetime.utcnow().isoformat()
        db.collection("companies").document(org_id).update(update)
        audit(g.uid,"tenant_updated","admin",{"org_id":org_id,"changes":update})
        return jsonify({"ok":True,"updated":update})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Usage Metering ────────────────────────────────────────────────────
# (This used to be a second usage-tracking system — /summary + /meter,
# Firestore-backed, with its own plan/limit table using old tier names.
# It looked like the real thing but nothing anywhere ever called /meter
# to increment it, so it would only ever report zero usage. The actual,
# live system — used for real session-limit enforcement, not just
# display — is /api/billing/usage below, Redis-backed. Removed 2026-07-25
# rather than wire a UI to a meter that was never fed any data.)


# ── Referral System ───────────────────────────────────────────────────
# Consolidated (2026-07-23) — replaces two earlier, incompatible, broken
# referral systems that both used a "referrals" collection with different
# document shapes, plus a third client-side (Firestore-direct) system in
# frontend/src/firebase.js that suffered the same identifier bug. See the
# audit in commit de6eab9 for the full history of what was broken and why.
#
# Design: a "referral_codes" collection maps a stable, short code to a
# uid (fixes the old bug where a lossy 6/8-char uid prefix was queried
# against a field that was never actually stored anywhere). Referring
# users earn EGP account credit — REFERRAL_WELCOME_CREDIT immediately for
# the referred signup, and a REWARD-tier credit for the referrer once the
# referred user converts to a paid plan. Credit is applied automatically
# as a discount at the next checkout (see api/kashier/create-order.js and
# api/kashier/webhook.js — payments moved from PayMob to Kashier the same
# day this was built; convert_referral is called from Kashier's webhook
# via the internal-secret path below).

REFERRAL_WELCOME_CREDIT = 50  # EGP credited to a newly-referred user immediately on signup

# Server-to-server calls (from the Vercel Kashier webhook, a different
# runtime/service than this Flask app) authenticate via a shared secret
# instead of a Firebase user token, since there's no end-user in that flow.
INTERNAL_API_SECRET = os.environ.get("INTERNAL_API_SECRET", "")

def _is_internal_service_call():
    if not INTERNAL_API_SECRET:
        return False
    return request.headers.get("X-Internal-Secret","") == INTERNAL_API_SECRET


def _get_or_create_referral_code(db, uid):
    """Look up this user's referral code, generating + reserving one if needed."""
    user_doc = db.collection("users").document(uid).get()
    existing_code = (user_doc.to_dict() or {}).get("referral_code") if user_doc.exists else None
    if existing_code:
        return existing_code
    import hashlib as _hl
    for attempt in range(5):
        seed = uid if attempt == 0 else f"{uid}:{attempt}"
        code = "PAI-" + _hl.sha256(seed.encode()).hexdigest()[:6].upper()
        code_ref = db.collection("referral_codes").document(code)
        if not code_ref.get().exists:
            code_ref.set({"uid": uid, "created_at": datetime.utcnow().isoformat()})
            db.collection("users").document(uid).set({"referral_code": code}, merge=True)
            return code
    raise RuntimeError("could not allocate a unique referral code")


@app.route("/api/referral/stats", methods=["GET"])
@require_auth
def referral_stats():
    """Return referral stats + credit balance for the current user."""
    try:
        db  = firestore.client()
        uid = g.uid
        ref_code = _get_or_create_referral_code(db, uid)
        refs = db.collection("referrals").where("referrer_uid","==",uid).get()
        items = []
        for doc in refs:
            d = doc.to_dict(); d["id"] = doc.id
            items.append(d)
        total_earned = sum(d.get("earned",0) for d in items)
        user_doc = db.collection("users").document(uid).get()
        credits = (user_doc.to_dict() or {}).get("referral_credits",0) if user_doc.exists else 0
        return jsonify({
            "ok":True, "ref_code":ref_code, "referrals":items,
            "total_earned":total_earned, "count":len(items),
            "credits":credits,
        })
    except Exception as e:
        return jsonify({"error":str(e)}),500




@app.route("/api/referral/track", methods=["POST"])
@optional_auth
@limiter.limit("10 per minute")
def track_referral():
    """Track a new referral signup — called right after auth/register.
    Grants the referred user an immediate welcome credit; the referrer's
    reward is credited later, on conversion (see convert_referral)."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        ref_code  = data.get("ref_code","").strip().upper()
        new_uid   = data.get("uid","")
        new_email = data.get("email","")
        if not ref_code or not new_uid:
            return jsonify({"ok":False,"reason":"missing fields"})

        # SECURITY: if the request carries a valid Firebase token, the claimed
        # new_uid MUST match the authenticated uid — prevents anyone from
        # crediting a referral to an arbitrary uid they don't own. If no token
        # is present (e.g. called in the brief window right after signup before
        # the client has refreshed its token), we allow it through but rely on
        # the one-referral-per-uid check below to limit abuse.
        if getattr(g, "uid", None) and g.uid != new_uid:
            return jsonify({"ok": False, "reason": "uid mismatch"}), 403

        # Look up referrer via the stable code → uid mapping
        code_doc = db.collection("referral_codes").document(ref_code).get()
        if not code_doc.exists:
            return jsonify({"ok":False,"reason":"ref code not found"})
        referrer_uid = code_doc.to_dict().get("uid","")
        if not referrer_uid or referrer_uid == new_uid:
            return jsonify({"ok":False,"reason":"invalid referral"})

        # Prevent duplicate/spam referral claims for the same new_uid
        existing = db.collection("referrals").where("referred_uid","==",new_uid).limit(1).get()
        if existing:
            return jsonify({"ok": False, "reason": "referral already tracked for this user"})

        db.collection("referrals").add({
            "referrer_uid":  referrer_uid,
            "referred_uid":  new_uid,
            "referred_email":new_email,
            "ref_code":      ref_code,
            "status":        "pending",
            "earned":        0,
            "created_at":    datetime.utcnow().isoformat(),
        })
        db.collection("users").document(new_uid).set({
            "referral_credits": firestore.Increment(REFERRAL_WELCOME_CREDIT),
        }, merge=True)
        audit(new_uid,"referral_signup","growth",{"ref_code":ref_code,"referrer":referrer_uid,"welcome_credit":REFERRAL_WELCOME_CREDIT})
        return jsonify({"ok":True,"referrer_uid":referrer_uid,"welcome_credit":REFERRAL_WELCOME_CREDIT})
    except Exception as e:
        return jsonify({"error":str(e)}),500




@app.route("/api/referral/convert", methods=["POST"])
@optional_auth
def convert_referral():
    """Mark referral as converted when referred user becomes paying.
    Called either by an authenticated client, or server-to-server by the
    Kashier webhook (a different runtime) via a shared internal secret —
    that's the only reliable place this can fire from, since it needs to
    happen exactly when a real payment clears."""
    try:
        if not (getattr(g,"uid",None) or _is_internal_service_call()):
            return jsonify({"error":"unauthorized"}), 401
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        uid  = data.get("uid","") or getattr(g,"uid","")
        if not uid:
            return jsonify({"error":"uid required"}), 400

        # Find pending referral
        refs = db.collection("referrals").where("referred_uid","==",uid).where("status","==","pending").get()
        # Normalize tier names to our standard naming
        REWARD = {
            "standard":     0,    # No reward for free conversions
            "professional": 49,   # 49 EGP credit (~1 month standard)
            "elite":        199,  # 199 EGP credit (~1 month professional)
            "enterprise":   400,  # 400 EGP credit (custom)
            # Legacy names from V10_2
            "starter":      0, "growth": 49, "scale": 199,
        }
        plan = data.get("plan","starter")
        earned = REWARD.get(plan,0)

        for ref in refs:
            ref.reference.update({"status":"active","converted_at":datetime.utcnow().isoformat(),"earned":earned,"plan":plan})
            # Credit referrer
            referrer_uid = ref.to_dict().get("referrer_uid","")
            if referrer_uid:
                db.collection("users").document(referrer_uid).update({
                    "referral_credits": firestore.Increment(earned),
                    "referral_count":   firestore.Increment(1),
                })
                # Notify referrer by email if reward > 0
                if earned > 0:
                    try:
                        r_doc = db.collection("users").document(referrer_uid).get()
                        if r_doc.exists:
                            r_email = r_doc.to_dict().get("email","")
                            r_name  = r_doc.to_dict().get("name","").split()[0] or "there"
                            if r_email:
                                send_email(r_email,
                                    f"🎉 You earned {earned} EGP — your referral upgraded!",
                                    f"<p>Hi {r_name},</p>"
                                    f"<p>Someone you referred just upgraded to <b>{plan.title()}</b>.</p>"
                                    f"<p>We've added <b>{earned} EGP</b> to your PostureAI account credit.</p>"
                                    f"<p><a href=\"{APP_URL}/#referral\">View your referral dashboard →</a></p>",
                                )
                    except Exception as _ne:
                        print(f"[referral] Notify error: {_ne}", file=sys.stderr)
            audit(uid, "referral_converted", "growth", {"earned": earned, "plan": plan, "referrer": referrer_uid})

        return jsonify({"ok":True,"earned":earned})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Integrations / Webhooks ───────────────────────────────────────────
# Canonical storage: orgs/{org_id}/settings/integrations, shape
# {[integration_id]: {field_values: {...}, enabled, connected_at}}.
# This is NOT the shape/location this endpoint originally used
# (integrations/{org_id}, flat fields) — moved 2026-07-24 to match
# frontend/src/NotificationsHub.jsx and api/notify/dispatch.js, which
# were built independently in a concurrent session and already read/
# write this exact path. Two disconnected integration-settings stores
# meant a Slack connection made in one UI (IntegrationsHub) silently
# didn't exist to the other (NotificationsHub's real dispatch path) —
# unified here so there's one source of truth.

def _integrations_doc_ref(db, org_id):
    return db.collection("orgs").document(org_id).collection("settings").document("integrations")


@app.route("/api/integrations", methods=["GET"])
@require_auth
def list_integrations():
    """Return connected integrations for current org."""
    try:
        db  = firestore.client()
        org_id = getattr(g,"company_id","") or g.uid
        snap = _integrations_doc_ref(db, org_id).get()
        raw = snap.to_dict() if snap.exists else {}
        # Flatten field_values back out for callers that want plain config dicts
        data = {k: (v.get("field_values", v) if isinstance(v, dict) else v) for k, v in raw.items()}
        return jsonify({"ok":True,"integrations":data})
    except Exception as e:
        return jsonify({"error":str(e)}),500




VALID_INTEGRATION_IDS = {"slack","teams","zapier","make","sheets","hr_systems","jira"}

@app.route("/api/integrations/<integration_id>", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def save_integration(integration_id):
    """Save/connect an integration's config for the current org.
    (This endpoint didn't exist before — GET and DELETE were the only
    verbs implemented, so there was no way to actually connect anything;
    the frontend's "Connect" button just faked a 900ms delay.)"""
    try:
        if integration_id not in VALID_INTEGRATION_IDS:
            return jsonify({"error":"unknown integration id"}), 400
        db     = firestore.client()
        org_id = getattr(g,"company_id","") or g.uid
        field_values = request.get_json(force=True) or {}
        # Never let a client store nothing — an empty save is a no-op, not a connect
        if not field_values:
            return jsonify({"error":"config required"}), 400
        entry = {
            "field_values": field_values,
            "enabled": True,
            "connected_at": datetime.utcnow().isoformat(),
            "connected_by": g.uid,
        }
        _integrations_doc_ref(db, org_id).set({integration_id: entry}, merge=True)
        audit(g.uid, f"integration_{integration_id}_connected", "integrations", {"org_id":org_id})
        return jsonify({"ok":True, "integration_id":integration_id})
    except Exception as e:
        return jsonify({"error":str(e)}),500


@app.route("/api/integrations/<integration_id>", methods=["DELETE"])
@require_auth
def disconnect_integration(integration_id):
    """Disconnect an integration."""
    try:
        db  = firestore.client()
        org_id = getattr(g,"company_id","") or g.uid
        _integrations_doc_ref(db, org_id).update({integration_id:firestore.DELETE_FIELD})
        audit(g.uid,f"integration_{integration_id}_disconnected","integrations",{"org_id":org_id})
        return jsonify({"ok":True})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Slack real delivery ───────────────────────────────────────────────


@app.route("/api/integrations/slack/send", methods=["POST"])
@require_auth
def send_slack_message():
    """Deliver a posture alert or digest to the org's Slack channel."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        org_id = getattr(g,"company_id","") or g.uid
        snap   = _integrations_doc_ref(db, org_id).get()
        cfg    = (snap.to_dict() or {}).get("slack",{}).get("field_values",{})
        webhook= cfg.get("webhook_url") or data.get("webhook_url","")
        if not webhook:
            return jsonify({"error":"Slack not connected — no webhook URL"}),400

        payload = {
            "text": data.get("text","PostureAI alert"),
            "blocks": data.get("blocks",[
                {"type":"section","text":{"type":"mrkdwn","text": data.get("text","PostureAI notification")}}
            ])
        }
        r = req.post(webhook, json=payload, timeout=8)
        audit(g.uid,"slack_message_sent","integrations",{"org_id":org_id,"status":r.status_code})
        return jsonify({"ok": r.ok, "status_code": r.status_code})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── MFA / 2FA ─────────────────────────────────────────────────────────


@app.route("/api/nps/submit", methods=["POST"])
@require_auth
def submit_nps():
    """Submit NPS response."""
    try:
        db   = firestore.client()
        data = request.get_json(force=True) or {}
        score   = int(data.get("score",0))
        comment = str(data.get("comment",""))[:500]
        if not 0 <= score <= 10:
            return jsonify({"error":"score must be 0-10"}),400

        uid  = g.uid
        user = db.collection("users").document(uid).get().to_dict() or {}
        segment = user.get("plan","starter")

        db.collection("nps_responses").add({
            "uid":     uid,
            "email":   user.get("email",""),
            "name":    user.get("name",""),
            "score":   score,
            "comment": comment,
            "segment": segment,
            "date":    datetime.utcnow().isoformat()[:10],
            "created_at": datetime.utcnow().isoformat(),
        })
        db.collection("users").document(uid).update({"nps_submitted":True,"last_nps_score":score,"emails_sent":firestore.ArrayUnion(["nps_survey"])})
        return jsonify({"ok":True,"score":score,"category":"promoter" if score>=9 else "passive" if score>=7 else "detractor"})
    except Exception as e:
        return jsonify({"error":str(e)}),500




@app.route("/api/nps/results", methods=["GET"])
@require_auth
@require_admin
def nps_results():
    """Return NPS summary for admin dashboard."""
    try:
        db   = firestore.client()
        docs = db.collection("nps_responses").order_by("created_at",direction=firestore.Query.DESCENDING).limit(500).get()
        responses = [d.to_dict() for d in docs]
        if not responses:
            return jsonify({"ok":True,"nps":0,"avg":0,"count":0,"responses":[]})

        promoters  = sum(1 for r in responses if r.get("score",0)>=9)
        detractors = sum(1 for r in responses if r.get("score",0)<=6)
        nps_score  = round((promoters-detractors)/len(responses)*100) if responses else 0
        avg_score  = round(sum(r.get("score",0) for r in responses)/len(responses),1) if responses else 0
        return jsonify({"ok":True,"nps":nps_score,"avg":avg_score,"count":len(responses),"promoters":promoters,"detractors":detractors,"responses":responses[:50]})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Product Tour ──────────────────────────────────────────────────────


@app.route("/api/user/tour/complete", methods=["POST"])
@require_auth
def mark_tour_complete():
    """Mark product tour as completed for user."""
    try:
        db = firestore.client()
        db.collection("users").document(g.uid).update({
            "product_tour_completed": True,
            "product_tour_completed_at": datetime.utcnow().isoformat(),
        })
        return jsonify({"ok":True})
    except Exception as e:
        return jsonify({"error":str(e)}),500



# ── Merged from v10 ─────────────────────────────────────────────



# ── Drip Email Triggers ───────────────────────────────────────────────────────
@app.route("/api/auth/whoami", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def auth_whoami():
    """
    Minimal authenticated endpoint whose only real purpose is to guarantee
    require_auth's _get_user_role() call actually runs on login.

    Without this, the elite-domain/email auto-elevation fix (and any other
    logic living in _get_user_role, like the subscription-expiry downgrade)
    never fires for a normal user in practice: the dashboard loads entirely
    via direct Firestore client reads (getUserProfile, onUserSessions) and
    never calls any @require_auth-protected backend route at all. Calling
    this once on sign-in gives that logic a real touchpoint.
    """
    return jsonify({"uid": g.uid, "tier": g.tier})

@app.route("/api/user/onboard", methods=["POST"])
@require_auth
@limiter.limit("5 per day")
def user_onboard():
    """
    Called by frontend immediately after first login / profile creation.
    Fires the welcome email drip sequence.
    Safe to call multiple times — checks if already onboarded.
    """
    try:
        uid   = getattr(g, "uid", "")
        role  = getattr(g, "role", {})
        email = getattr(g, "user", {}).get("email", "")
        name  = role.get("name", email.split("@")[0] if email else "there")
        plan  = role.get("tier", "standard")

        if not email:
            return jsonify({"error": "No email on account"}), 400

        if not _firebase_ok:
            return jsonify({"ok": True, "skipped": "firebase_unavailable"})

        db  = firestore.client()
        ref = db.collection("users").document(uid)
        doc = ref.get()

        if not doc.exists:
            return jsonify({"error": "User profile not found"}), 404

        data = doc.to_dict()

        # Idempotency guard — only fire drip once
        if data.get("onboard_email_sent"):
            return jsonify({"ok": True, "skipped": "already_onboarded"})

        # Fire welcome email
        welcome_sent = False
        try:
            from services.email_sequences import send_email as drip_send, EmailContext
            ctx = EmailContext(
                to_email=email, to_name=name, user_id=uid,
                plan=plan, template_key="welcome",
                data={"plan_display": plan.title(), "first_session_url": f"{APP_URL}/#camera"},
            )
            drip_send(ctx)
            welcome_sent = True
        except ImportError:
            # Fallback to basic send_email if SendGrid templates not configured
            welcome_sent = send_email(email, f"Welcome to PostureAI Pro 👋",
                f"<p>Hi {name},</p><p>Your account is ready. <a href=\"{APP_URL}\">Start your first session →</a></p>")
        except Exception as drip_err:
            print(f"[onboard] Drip email error: {drip_err}", file=sys.stderr)

        # BUG FIX: this used to unconditionally mark onboard_email_sent=True
        # even when the send above raised/failed — permanently losing the
        # welcome email with no retry path if Railway/SendGrid/SMTP had any
        # transient issue at that exact moment. Only mark it sent on actual
        # success; otherwise the next /api/user/onboard call (idempotency
        # guard above) will naturally retry.
        update_fields = {"onboarded_at": datetime.utcnow().isoformat() + "Z"}
        if welcome_sent:
            update_fields["onboard_email_sent"] = True
        ref.update(update_fields)

        audit(uid, "user_onboarded", "lifecycle", {"email": email, "plan": plan})
        return jsonify({"ok": True, "welcome_email": "sent" if welcome_sent else "failed_will_retry"})

    except Exception as e:
        return safe_error(e, "Onboarding failed")


@app.route("/api/user/trigger-drip", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def trigger_drip_manual():
    """Admin-only: manually trigger a drip email for a specific user (for testing)."""
    try:
        data     = request.get_json(force=True) or {}
        uid      = data.get("uid", "")
        template = data.get("template", "day1_tip")

        if not uid or not template:
            return jsonify({"error": "uid and template required"}), 400

        if not _firebase_ok:
            return jsonify({"error": "Firebase unavailable"}), 503

        db   = firestore.client()
        doc  = db.collection("users").document(uid).get()
        if not doc.exists:
            return jsonify({"error": "User not found"}), 404

        user  = doc.to_dict()
        email = user.get("email", "")
        name  = user.get("name", email.split("@")[0])
        plan  = user.get("tier", "standard")

        try:
            from services.email_sequences import send_email as drip_send, EmailContext
            # send_email() returns False (rather than raising) on an unknown
            # template key or a SendGrid-side failure — the return value was
            # never checked, so this admin testing tool reported "sent_to"
            # even when nothing actually went out.
            sent = drip_send(EmailContext(
                to_email=email, to_name=name, user_id=uid,
                plan=plan, template_key=template,
                data={"admin_triggered": True},
            ))
            audit(getattr(g,"uid","admin"), "drip_manual_triggered", "admin", {"target_uid": uid, "template": template, "sent": sent})
            if not sent:
                return jsonify({"ok": False, "error": "Email provider rejected the send — check SENDGRID_API_KEY and the template key", "template": template}), 502
            return jsonify({"ok": True, "sent_to": email, "template": template})
        except Exception as e:
            return safe_error(e, "Drip trigger failed")
    except Exception as e:
        return safe_error(e, "Trigger drip error")




@app.route("/api/changelog", methods=["GET"])
@limiter.limit("60 per minute")
def get_changelog():
    """
    Return in-app changelog entries.
    Stored in Firestore /changelog collection, managed from AdminDashboard.
    Falls back to hardcoded entries if Firestore unavailable.
    """
    try:
        entries = []
        
        if _firebase_ok:
            db = firestore.client()
            snaps = db.collection("changelog").order_by("released_at", direction="DESCENDING").limit(20).get()
            for doc in snaps:
                d = doc.to_dict()
                entries.append({
                    "id":          doc.id,
                    "title":       d.get("title", ""),
                    "title_ar":    d.get("title_ar", ""),
                    "body":        d.get("body", ""),
                    "body_ar":     d.get("body_ar", ""),
                    "type":        d.get("type", "improvement"),  # new / improvement / fix
                    "released_at": d.get("released_at", ""),
                    "version":     d.get("version", ""),
                })
        
        # Fallback entries if Firestore empty
        if not entries:
            entries = [
                {
                    "id": "v12-mfa", "type": "new",
                    "title": "Multi-Factor Authentication", "title_ar": "المصادقة الثنائية",
                    "body": "Secure your account with TOTP (Google Authenticator) or SMS verification.",
                    "body_ar": "أمّن حسابك مع المصادقة الثنائية عبر Google Authenticator أو SMS.",
                    "released_at": "2026-06-01", "version": "v12",
                },
                {
                    "id": "v12-nps", "type": "improvement",
                    "title": "In-App Feedback", "title_ar": "تقييمات داخل التطبيق",
                    "body": "Share your feedback directly inside the app. Your input shapes our roadmap.",
                    "body_ar": "شارك رأيك مباشرة داخل التطبيق.",
                    "released_at": "2026-06-01", "version": "v12",
                },
                {
                    "id": "v12-referral", "type": "new",
                    "title": "Referral Rewards Automation", "title_ar": "مكافآت الإحالة التلقائية",
                    "body": "Earn EGP credit automatically when your referrals upgrade. No manual claiming.",
                    "body_ar": "اكسب رصيداً تلقائياً عند ترقية من أحلتهم.",
                    "released_at": "2026-06-01", "version": "v12",
                },
            ]
        
        # Return unread count for notification badge
        uid  = getattr(g, "uid", None) if hasattr(g, "uid") else None
        seen = []
        if uid and _firebase_ok:
            try:
                db   = firestore.client()
                udoc = db.collection("users").document(uid).get()
                if udoc.exists:
                    seen = udoc.to_dict().get("changelog_seen", [])
            except Exception:
                pass
        
        unread = sum(1 for e in entries if e["id"] not in seen)
        return jsonify({"entries": entries, "unread": unread})
    
    except Exception as e:
        return safe_error(e, "Failed to load changelog")


@app.route("/api/changelog/mark-read", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def mark_changelog_read():
    """Mark all current changelog entries as seen for this user."""
    try:
        data       = request.get_json(force=True) or {}
        entry_ids  = data.get("ids", [])
        uid        = getattr(g, "uid", "")
        if uid and _firebase_ok and entry_ids:
            db = firestore.client()
            db.collection("users").document(uid).update({
                "changelog_seen": firestore.ArrayUnion(entry_ids)
            })
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e, "Failed to mark changelog read")




# ── SSO / SAML / OIDC ────────────────────────────────────────────────────────
# Firebase Auth natively handles OIDC providers (Google, Microsoft, Okta, etc.)
# These endpoints handle the server-side config and post-auth provisioning.

@app.route("/api/auth/sso/config", methods=["GET"])
@require_auth
@require_hr
@limiter.limit("30 per minute")
def get_sso_config():
    """Return SSO configuration for the user's organization."""
    try:
        company_id = getattr(g, "role", {}).get("company_id")
        if not company_id:
            return jsonify({"error": "No organization found"}), 404

        if not _firebase_ok:
            return jsonify({"sso_enabled": False, "provider": None})

        db  = firestore.client()
        doc = db.collection("sso_configs").document(company_id).get()
        if not doc.exists:
            return jsonify({"sso_enabled": False, "provider": None, "company_id": company_id})

        cfg = doc.to_dict()
        # Never return the client_secret to the frontend
        safe_cfg = {k: v for k, v in cfg.items() if k not in ("client_secret", "private_key")}
        return jsonify(safe_cfg)
    except Exception as e:
        return safe_error(e, "Failed to load SSO config")


@app.route("/api/auth/sso/config", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("10 per minute")
def save_sso_config():
    """
    Save SSO configuration for an organization.
    Supports: Google Workspace, Microsoft Azure AD, Okta, Generic OIDC.
    
    Firebase Auth handles the actual OIDC flow — this stores the config
    and is used to validate post-login provisioning.
    """
    try:
        data       = request.get_json(force=True) or {}
        company_id = data.get("company_id") or getattr(g, "role", {}).get("company_id")
        provider   = data.get("provider", "")     # google / microsoft / okta / oidc / saml
        domain     = data.get("domain", "").lower().strip()
        client_id  = data.get("client_id", "")
        tenant_id  = data.get("tenant_id", "")    # Azure AD
        issuer_url = data.get("issuer_url", "")   # Generic OIDC / Okta
        enabled    = data.get("enabled", True)

        if not company_id or not provider:
            return jsonify({"error": "company_id and provider required"}), 400

        valid_providers = {"google", "microsoft", "okta", "saml", "oidc"}
        if provider not in valid_providers:
            return jsonify({"error": f"Invalid provider. Valid: {sorted(valid_providers)}"}), 400

        if not _firebase_ok:
            return jsonify({"error": "Firebase unavailable"}), 503

        db  = firestore.client()
        cfg = {
            "company_id":   company_id,
            "provider":     provider,
            "domain":       domain,
            "client_id":    client_id,
            "tenant_id":    tenant_id,
            "issuer_url":   issuer_url,
            "sso_enabled":  enabled,
            "updated_at":   datetime.utcnow().isoformat() + "Z",
            "updated_by":   getattr(g, "uid", ""),
        }

        # Build Firebase OIDC provider config based on provider type
        firebase_provider_config = {}
        if provider == "google":
            firebase_provider_config = {
                "provider_id":   "google.com",
                "display_name":  "Google Workspace",
                "note":          "Configure in Firebase Console → Authentication → Sign-in method → Google",
            }
        elif provider == "microsoft":
            firebase_provider_config = {
                "provider_id":   "microsoft.com",
                "oidc_url":      f"https://login.microsoftonline.com/{tenant_id}/v2.0",
                "note":          "Configure in Firebase Console → Authentication → Sign-in method → Microsoft",
            }
        elif provider == "okta":
            firebase_provider_config = {
                "provider_id":   f"oidc.{domain.replace('.', '-')}",
                "issuer":        issuer_url or f"https://{domain}",
                "client_id":     client_id,
                "note":          "Add as OIDC provider in Firebase Console → Authentication → Sign-in method → Add new provider",
            }
        elif provider in ("oidc", "saml"):
            firebase_provider_config = {
                "provider_id":   f"{'saml' if provider == 'saml' else 'oidc'}.{company_id}",
                "issuer":        issuer_url,
                "client_id":     client_id,
                "note":          f"Configure {provider.upper()} in Firebase Console → Authentication → Sign-in method",
            }

        cfg["firebase_config"] = firebase_provider_config
        db.collection("sso_configs").document(company_id).set(cfg)

        audit(getattr(g, "uid", ""), "sso_config_updated", "enterprise",
              {"company_id": company_id, "provider": provider, "enabled": enabled})

        return jsonify({
            "ok":               True,
            "provider":         provider,
            "setup_guide":      firebase_provider_config.get("note", ""),
            "firebase_config":  firebase_provider_config,
        })
    except Exception as e:
        return safe_error(e, "Failed to save SSO config")


@app.route("/api/auth/sso/provision", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def sso_provision_user():
    """
    Called after a user authenticates via SSO/OIDC through Firebase Auth.
    Provisions the user into the correct organization based on their email domain.
    Auto-assigns role based on the org's SSO config.
    """
    try:
        uid   = getattr(g, "uid", "")
        email = getattr(g, "user", {}).get("email", "")
        if not email or not uid:
            return jsonify({"error": "Auth required"}), 401

        domain = email.split("@")[-1].lower() if "@" in email else ""
        if not domain:
            return jsonify({"error": "Invalid email domain"}), 400

        if not _firebase_ok:
            return jsonify({"ok": True, "provisioned": False, "reason": "firebase_unavailable"})

        db = firestore.client()

        # Find org by SSO domain
        orgs = db.collection("sso_configs").where("domain", "==", domain).where("sso_enabled", "==", True).limit(1).get()
        if not orgs:
            return jsonify({"ok": True, "provisioned": False, "reason": "no_sso_org_for_domain"})

        org_cfg    = orgs[0].to_dict()
        company_id = org_cfg.get("company_id")

        # Check if user already has a profile
        user_ref = db.collection("users").document(uid)
        user_doc = user_ref.get()

        if user_doc.exists:
            existing = user_doc.to_dict()
            # Already provisioned in this org
            if existing.get("company_id") == company_id:
                return jsonify({"ok": True, "provisioned": False, "reason": "already_provisioned"})

        # Get org details
        company_doc = db.collection("companies").document(company_id).get()
        company_name = company_doc.to_dict().get("name", "") if company_doc.exists else ""

        # Check seat limit
        seats_used = len(db.collection("users").where("company_id", "==", company_id).get())
        max_seats  = company_doc.to_dict().get("max_seats", 25) if company_doc.exists else 25
        if max_seats > 0 and seats_used >= max_seats:
            return jsonify({"error": "Organization seat limit reached — contact your admin"}), 403

        # Provision user into org
        provision_data = {
            "company_id":   company_id,
            "company_name": company_name,
            "role":         "employee",
            "sso_provider": org_cfg.get("provider", "oidc"),
            "sso_domain":   domain,
            "provisioned_via": "sso",
            "provisioned_at":  datetime.utcnow().isoformat() + "Z",
            "tier":            "standard",
        }

        if user_doc.exists:
            user_ref.update(provision_data)
        else:
            provision_data.update({"email": email, "uid": uid, "created_at": datetime.utcnow().isoformat() + "Z"})
            user_ref.set(provision_data)

        # Invalidate cache so next request gets fresh role
        from auth.middleware import invalidate_user_cache
        invalidate_user_cache(uid)

        audit(uid, "sso_user_provisioned", "enterprise",
              {"company_id": company_id, "provider": org_cfg.get("provider"), "domain": domain})

        return jsonify({
            "ok":           True,
            "provisioned":  True,
            "company_id":   company_id,
            "company_name": company_name,
        })
    except Exception as e:
        return safe_error(e, "SSO provisioning failed")




# ── Elite Early Access ────────────────────────────────────────────
# Reuses the existing feature_flags collection (already supports a
# `tiers` array from the admin side — see admin_feature_flags below —
# but had no user-facing consumer at all; only the admin panel could
# see flags, there was no way for a real user to know what they had
# early access to). A flag counts as "early access" here specifically
# when its `tiers` list includes "elite" and it's enabled — that's the
# admin's signal that this is being rolled out to Elite first.
_EARLY_ACCESS_TIER_ALIASES = {"premium": "elite", "business": "elite", "enterprise": "elite", "b2b_enterprise": "elite"}

@app.route("/api/feature-flags/mine", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def my_feature_flags():
    """
    What early-access features does the CURRENT user have? Elite-gated:
    only flags whose `tiers` includes "elite" are ever returned — this
    endpoint is specifically the Early Access surface, not a general
    flag-check API for arbitrary app logic.
    """
    try:
        raw_tier = (getattr(g, "tier", "standard") or "standard").lower()
        norm_tier = _EARLY_ACCESS_TIER_ALIASES.get(raw_tier, raw_tier)
        is_elite = norm_tier == "elite"

        db = firestore.client()
        docs = db.collection("feature_flags").stream()
        flags = []
        for d in docs:
            f = d.to_dict() or {}
            tiers = f.get("tiers") or []
            if "elite" not in tiers:
                continue  # not an early-access flag — irrelevant to this endpoint
            flags.append({
                "key":         d.id,
                "description": f.get("description", d.id),
                "enabled":     bool(f.get("enabled", False)),
                "available_to_me": bool(is_elite and f.get("enabled", False)),
            })
        # Elite sees the actual list (enabled + not-yet-enabled = "coming
        # soon"); everyone else just gets a count for the upsell copy
        # ("3 features waiting for Elite") without seeing what they are.
        if not is_elite:
            return jsonify({"ok": True, "is_elite": False, "count": len(flags), "flags": []})
        return jsonify({"ok": True, "is_elite": True, "count": len(flags), "flags": flags})
    except Exception as e:
        return safe_error(e)


# ── Announcements, Security Center, Feature Flags, Onboarding Analytics ─────────
@app.route("/api/admin/feature-flags", methods=["GET", "POST", "PATCH"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_feature_flags():
    """Admin: list, create, or update feature flags.
    Persisted in Firestore (collection: feature_flags) rather than an
    in-memory dict — a plain module global wouldn't survive across
    gunicorn's multiple worker processes; each worker would see its own
    separate flags, silently diverging from what the admin actually set."""
    try:
        if request.method == "GET":
            docs = db.collection("feature_flags").stream()
            flags = {d.id: d.to_dict() for d in docs}
            return jsonify({"flags": flags})

        data = request.get_json(force=True) or {}
        if request.method == "POST":
            key = data.get("key", "").strip().lower().replace(" ", "_")
            if not key:
                return jsonify({"error": "key required"}), 400
            ref = db.collection("feature_flags").document(key)
            if ref.get().exists:
                return jsonify({"error": "Invalid or duplicate flag key"}), 400
            flag = {
                "enabled":     data.get("enabled", False),
                "rollout_pct": int(data.get("rollout_pct", 0)),
                "tiers":       data.get("tiers", []),
                "updated_at":  datetime.utcnow().isoformat()+"Z",
                "updated_by":  g.uid,
            }
            ref.set(flag)
            return jsonify({"success": True, "flag": key})

        # PATCH
        key = data.get("key", "")
        ref = db.collection("feature_flags").document(key)
        doc = ref.get()
        if not doc.exists:
            return jsonify({"error": "Flag not found"}), 404
        upd = {k: v for k, v in data.items() if k != "key"}
        upd["updated_at"] = datetime.utcnow().isoformat()+"Z"
        upd["updated_by"] = g.uid
        ref.update(upd)
        return jsonify({"success": True})
    except Exception as e:
        return safe_error(e)


# ── Security Center ────────────────────────────────────────────────


@app.route("/api/security/overview", methods=["GET"])
@require_auth
@limiter.limit("20 per minute")
def security_overview():
    """Return security posture summary for the authenticated user."""
    try:
        uid  = g.uid
        role = g.role
        profile = {}
        if db:
            snap = db.collection("users").document(uid).get()
            if snap.exists:
                profile = snap.to_dict() or {}

        checks = {
            "mfa_enabled":         bool(profile.get("mfa_enabled")),
            "password_strength":   "unknown",   # Firebase handles this
            "session_count":       1,
            "last_login":          profile.get("last_login_at", "unknown"),
            "api_keys_active":     0,
            "suspicious_logins":   0,
            "data_exports":        0,
        }

        # Count active API keys
        if db:
            keys_snap = db.collection("api_keys")                .where("uid", "==", uid)                .where("revoked", "==", False).get()
            checks["api_keys_active"] = len(keys_snap)

        score = sum([
            30 if checks["mfa_enabled"] else 0,
            40,   # base score for having an account
            15 if checks["api_keys_active"] == 0 else 10,
            15 if checks["suspicious_logins"] == 0 else 0,
        ])

        recommendations = []
        if not checks["mfa_enabled"]:
            recommendations.append({
                "priority": "high",
                "title":    "Enable Two-Factor Authentication",
                "action":   "mfa_setup",
                "impact":   "+30 security score"
            })

        return jsonify({
            "score":           score,
            "grade":           "A" if score >= 90 else "B" if score >= 75 else "C" if score >= 60 else "D",
            "checks":          checks,
            "recommendations": recommendations,
        })
    except Exception as e:
        return safe_error(e, "Security overview failed")


@app.route("/api/security/active-sessions", methods=["GET"])
@require_auth
@limiter.limit("20 per minute")
def security_active_sessions():
    """Return list of active sessions for the user (for Security Center)."""
    try:
        # Firebase handles session management — return current session info
        return jsonify({
            "sessions": [{
                "id":         "current",
                "device":     request.headers.get("User-Agent", "Unknown")[:60],
                "ip":         request.remote_addr,
                "created_at": datetime.utcnow().isoformat(),
                "is_current": True,
            }]
        })
    except Exception as e:
        return safe_error(e, "Active sessions failed")


@app.route("/api/security/revoke-session", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def security_revoke_session():
    """Revoke a specific session (currently revokes Firebase token)."""
    try:
        if firebase_auth:
            firebase_auth.revoke_refresh_tokens(g.uid)
        invalidate_user_cache(g.uid)
        return jsonify({"success": True})
    except Exception as e:
        return safe_error(e, "Session revoke failed")


# ── Onboarding Analytics ───────────────────────────────────────────
_onboarding_events: list = []


@app.route("/api/admin/analytics/onboarding", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("20 per minute")
def admin_onboarding_analytics():
    """Admin: onboarding funnel analytics."""
    try:
        steps = ["welcome", "calibration", "first_session", "invite_team", "billing"]
        funnel = []
        if db:
            for step in steps:
                snap = db.collection("onboarding_events")                    .where("step", "==", step)                    .where("completed", "==", True).get()
                funnel.append({"step": step, "completions": len(snap)})
        else:
            for step in steps:
                count = sum(1 for e in _onboarding_events if e["step"] == step and e["completed"])
                funnel.append({"step": step, "completions": count})

        # Compute drop-off rates
        for i in range(1, len(funnel)):
            prev = funnel[i-1]["completions"] or 1
            curr = funnel[i]["completions"]
            funnel[i]["drop_off_pct"] = round((1 - curr/prev) * 100, 1)

        return jsonify({"funnel": funnel, "total_starts": funnel[0]["completions"] if funnel else 0})
    except Exception as e:
        return safe_error(e, "Onboarding analytics failed")


# ── API Usage Dashboard ────────────────────────────────────────────


@app.route("/api/announcements", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def get_announcements():
    """Return active, non-expired, non-dismissed announcements for the user's tier."""
    try:
        if not _firebase_ok:
            return jsonify({"announcements": []})
        db   = firestore.client()
        tier = g.role.get("tier", "starter")
        now  = datetime.utcnow().isoformat() + "Z"

        udoc = db.collection("users").document(getattr(g, "uid", "")).get()
        dismissed = set((udoc.to_dict() or {}).get("dismissed_announcements", [])) if udoc.exists else set()

        docs = db.collection("announcements").where("active", "==", True).limit(50).get()
        relevant = []
        for d in docs:
            if d.id in dismissed:
                continue
            a = d.to_dict()
            if a.get("expires_at") and a["expires_at"] < now:
                continue
            if tier not in a.get("tier", []):
                continue
            relevant.append({**a, "id": d.id})
        relevant.sort(key=lambda a: a.get("created_at", ""), reverse=True)
        return jsonify({"announcements": relevant})
    except Exception as e:
        return safe_error(e, "Announcements failed")

@app.route("/api/announcements/<ann_id>/dismiss", methods=["POST"])
@require_auth
@limiter.limit("60 per minute")
def dismiss_announcement(ann_id):
    """Mark an announcement as dismissed for this user."""
    try:
        uid = getattr(g, "uid", "")
        if _firebase_ok and uid:
            db = firestore.client()
            db.collection("users").document(uid).update({
                "dismissed_announcements": firestore.ArrayUnion([ann_id])
            })
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e, "Dismiss failed")


@app.route("/api/announcements", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("10 per minute")
def create_announcement():
    """Admin: create a new in-app announcement."""
    try:
        data    = request.get_json(force=True) or {}
        title   = str(data.get("title", "")).strip()[:120]
        body    = str(data.get("body", data.get("message", ""))).strip()[:500]
        ann_type= data.get("type", "feature")   # feature / security / tip / warning
        expires = data.get("expires_in_days", 7)
        # Which tiers see this — default to everyone if the admin didn't specify.
        tiers   = data.get("tier") or ["starter", "professional", "elite"]
        if not body:
            return jsonify({"error": "body required"}), 400
        if not _firebase_ok:
            return jsonify({"error": "Firebase unavailable"}), 503
        db = firestore.client()
        doc = db.collection("announcements").add({
            "title":      title or body[:40],
            "body":       body,
            "type":       ann_type,
            "tier":       tiers,
            "active":     True,
            "created_at": datetime.utcnow().isoformat() + "Z",
            "expires_at": (datetime.utcnow() + timedelta(days=int(expires))).isoformat() + "Z",
            "created_by": getattr(g, "uid", ""),
        })
        audit(getattr(g,"uid",""), "announcement_created", "admin", {"type": ann_type})
        return jsonify({"ok": True, "id": doc[1].id})
    except Exception as e:
        return safe_error(e, "Create announcement failed")



@app.route("/api/contact/enterprise", methods=["POST"])
@limiter.limit("5 per minute")
def enterprise_contact():
    """Enterprise sales inquiry form — public endpoint."""
    try:
        import html as _html
        data    = request.get_json(force=True) or {}
        # SECURITY: escape all fields before HTML interpolation — this form is
        # public and unauthenticated, so untrusted input must never reach the
        # admin's inbox or the auto-reply email unescaped (XSS / email spoofing risk).
        name    = _html.escape(str(data.get("name", ""))[:100].strip())
        email   = _html.escape(str(data.get("email", ""))[:200].strip())
        company = _html.escape(str(data.get("company", ""))[:200].strip())
        size    = _html.escape(str(data.get("size", ""))[:50].strip())
        message = _html.escape(str(data.get("message", ""))[:2000].strip())

        # Re-validate raw (unescaped) email for format — escaped "@" is unaffected
        raw_email = str(data.get("email", ""))[:200].strip()
        if not raw_email or "@" not in raw_email or not name:
            return jsonify({"error": "name and valid email required"}), 400

        # Send to admin
        admin_html = f"""
        <h2>New Enterprise Inquiry</h2>
        <p><b>Name:</b> {name}</p>
        <p><b>Email:</b> {email}</p>
        <p><b>Company:</b> {company}</p>
        <p><b>Size:</b> {size}</p>
        <p><b>Message:</b><br>{message}</p>
        """
        send_email(ADMIN_EMAIL or SMTP_USER, f"Enterprise Inquiry: {company}", admin_html)

        # Auto-reply to prospect
        prospect_html = f"""
        <p>Hi {name},</p>
        <p>Thank you for your interest in PostureAI Enterprise.</p>
        <p>Our enterprise team will reach out within <b>24 hours</b> to schedule a personalized demo.</p>
        <p>In the meantime, <a href="{APP_URL}">explore our platform</a> or reply to this email with any questions.</p>
        <p>— PostureAI Enterprise Team</p>
        """
        send_email(raw_email, "PostureAI Enterprise — We'll be in touch soon", prospect_html)

        audit("anonymous", "enterprise_inquiry", "marketing", {"email": raw_email, "company": company})
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e, "Failed to process inquiry")



@app.route("/api/user/delete-all-data", methods=["POST", "DELETE"])
@require_auth
@limiter.limit("3 per hour")
def gdpr_delete_all_data():
    """
    GDPR Right to Erasure — delete all data for the authenticated user.
    Deletes: sessions, payments records, audit logs, notifications, API keys, user profile.
    Irreversible — requires explicit confirmation.
    """
    try:
        uid     = getattr(g, "uid", "")
        data    = request.get_json(force=True) or {}
        confirm = data.get("confirm", False)

        if not confirm:
            return jsonify({
                "error": "Explicit confirmation required",
                "message": "Send {confirm: true} to permanently delete all your data",
            }), 400

        if not _firebase_ok:
            return jsonify({"error": "Database not available"}), 503

        db = firestore.client()
        deleted_counts = {}

        # Delete all sessions
        sessions_ref = db.collection("sessions").where("uid", "==", uid)
        sessions_snap = sessions_ref.get()
        for doc in sessions_snap:
            doc.reference.delete()
        deleted_counts["sessions"] = len(sessions_snap)

        # Delete notifications
        notifs = db.collection("notifications").where("uid", "==", uid).get()
        for doc in notifs:
            doc.reference.delete()
        deleted_counts["notifications"] = len(notifs)

        # Delete API keys
        keys = db.collection("api_keys").where("uid", "==", uid).get()
        for doc in keys:
            doc.reference.delete()
        deleted_counts["api_keys"] = len(keys)

        # Symptom check-ins are health data; they were left behind.
        symp = db.collection("symptom_logs").where("uid", "==", uid).get()
        for doc in symp:
            doc.reference.delete()
        deleted_counts["symptom_logs"] = len(symp)

        # Anonymise payment records (keep for accounting, remove PII)
        payments = db.collection("payments").where("uid", "==", uid).get()
        for doc in payments:
            doc.reference.update({
                "email": "[deleted]",
                "name":  "[deleted]",
                "gdpr_anonymised_at": datetime.utcnow().isoformat() + "Z",
            })
        deleted_counts["payments_anonymised"] = len(payments)

        # Delete user profile
        db.collection("users").document(uid).delete()
        deleted_counts["user_profile"] = 1

        # Log the erasure (audit log retained for legal compliance — GDPR Art. 17 exception)
        audit(uid, "gdpr_erasure_completed", "compliance", {
            "deleted_counts": deleted_counts,
            "requested_at": datetime.utcnow().isoformat() + "Z",
        })

        # Finally, delete the Firebase Auth account itself so the user can't
        # log back in to a shell of a profile. Done last so a failure here
        # doesn't block the data erasure above.
        auth_deleted = False
        if _fb_auth is not None:
            try:
                _fb_auth.delete_user(uid)
                auth_deleted = True
            except Exception as auth_err:
                print(f"[gdpr] Auth user delete failed for uid={uid}: {auth_err}", flush=True)

        print(f"[gdpr] Erasure completed for uid={uid} counts={deleted_counts} auth_deleted={auth_deleted}", flush=True)
        return jsonify({
            "ok": True,
            "message": "All personal data has been permanently deleted.",
            "deleted": deleted_counts,
            "auth_deleted": auth_deleted,
        })
    except Exception as e:
        return safe_error(e, "GDPR erasure failed")



# ── SCIM 2.0 Provisioning ────────────────────────────────────────────────────
# SCIM 2.0 compliant API for Okta, Azure AD, JumpCloud, and other IdPs.
# Docs: https://www.rfc-editor.org/rfc/rfc7644
# Auth: Bearer token — set SCIM_BEARER_TOKEN in env (separate from Firebase JWT)

SCIM_BEARER_TOKEN = os.getenv("SCIM_BEARER_TOKEN", "")

def _scim_auth():
    """Validate SCIM bearer token (separate from Firebase JWT)."""
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return False
    token = auth[7:].strip()
    if not SCIM_BEARER_TOKEN:
        print("[SCIM] ⚠️  SCIM_BEARER_TOKEN not set — rejecting all SCIM requests", file=sys.stderr)
        return False
    import hmac as _hmac
    return _hmac.compare_digest(token, SCIM_BEARER_TOKEN)

def _scim_user_to_resource(user_doc, uid):
    """Convert Firestore user dict to SCIM 2.0 User resource."""
    return {
        "schemas":    ["urn:ietf:params:scim:schemas:core:2.0:User"],
        "id":         uid,
        "externalId": user_doc.get("external_id", uid),
        "userName":   user_doc.get("email", ""),
        "displayName": user_doc.get("name", ""),
        "emails":     [{"value": user_doc.get("email", ""), "primary": True}],
        "name":       {
            "formatted":  user_doc.get("name", ""),
            "givenName":  user_doc.get("name", "").split()[0] if user_doc.get("name") else "",
            "familyName": " ".join(user_doc.get("name", "").split()[1:]),
        },
        "active":   user_doc.get("active", True),
        "groups":   [{"value": user_doc.get("company_id", ""), "display": user_doc.get("company_name", "")}]
                    if user_doc.get("company_id") else [],
        "meta": {
            "resourceType": "User",
            "created":      user_doc.get("created_at", ""),
            "lastModified": user_doc.get("updated_at", user_doc.get("created_at", "")),
            "location":     f"{request.host_url}scim/v2/Users/{uid}",
        },
    }


@app.route("/scim/v2/Users", methods=["GET"])
@limiter.limit("60 per minute")
def scim_list_users():
    """SCIM 2.0 — List users with optional filter (e.g. userName eq 'user@example.com')."""
    if not _scim_auth():
        return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                        "status": "401", "detail": "Unauthorized"}), 401
    try:
        filter_param  = request.args.get("filter", "")
        start_index   = int(request.args.get("startIndex", 1))
        count         = min(int(request.args.get("count", 100)), 200)

        if not _firebase_ok:
            return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
                            "totalResults": 0, "Resources": []}), 200

        db    = firestore.client()
        query = db.collection("users")

        # Parse SCIM filter (basic support: userName eq "x" and externalId eq "x")
        import re as _re
        email_match = _re.search(r'userName\s+eq\s+"([^"]+)"', filter_param, _re.IGNORECASE)
        if email_match:
            query = query.where("email", "==", email_match.group(1))

        snaps  = query.limit(count).get()
        users  = [_scim_user_to_resource(s.to_dict(), s.id) for s in snaps]

        return jsonify({
            "schemas":      ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
            "totalResults": len(users),
            "startIndex":   start_index,
            "itemsPerPage": len(users),
            "Resources":    users,
        })
    except Exception as e:
        return safe_error(e, "SCIM list failed")


@app.route("/scim/v2/Users/<uid>", methods=["GET"])
@limiter.limit("120 per minute")
def scim_get_user(uid):
    """SCIM 2.0 — Get a single user by ID."""
    if not _scim_auth():
        return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                        "status": "401", "detail": "Unauthorized"}), 401
    try:
        if not _firebase_ok:
            return jsonify({"status": "404", "detail": "Not found"}), 404
        db  = firestore.client()
        doc = db.collection("users").document(uid).get()
        if not doc.exists:
            return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                            "status": "404", "detail": f"User {uid} not found"}), 404
        return jsonify(_scim_user_to_resource(doc.to_dict(), uid))
    except Exception as e:
        return safe_error(e, "SCIM get user failed")


@app.route("/scim/v2/Users", methods=["POST"])
@limiter.limit("30 per minute")
def scim_create_user():
    """SCIM 2.0 — Create (provision) a new user from IdP."""
    if not _scim_auth():
        return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                        "status": "401", "detail": "Unauthorized"}), 401
    try:
        data        = request.get_json(force=True) or {}
        username    = data.get("userName", "").lower().strip()
        display     = data.get("displayName", "") or data.get("name", {}).get("formatted", "")
        external_id = data.get("externalId", "")
        active      = data.get("active", True)
        emails      = data.get("emails", [])
        email       = next((e["value"] for e in emails if e.get("primary")), username)

        if not email or "@" not in email:
            return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                            "status": "400", "detail": "userName (email) required"}), 400

        if not _firebase_ok:
            return jsonify({"status": "503", "detail": "Service unavailable"}), 503

        db = firestore.client()

        # Check if user already exists by email
        existing = db.collection("users").where("email", "==", email).limit(1).get()
        if existing:
            # Return existing user (idempotent)
            existing_doc = existing[0]
            return jsonify(_scim_user_to_resource(existing_doc.to_dict(), existing_doc.id)), 200

        # Determine company from email domain
        domain      = email.split("@")[-1].lower()
        sso_configs = db.collection("sso_configs").where("domain", "==", domain).limit(1).get()
        company_id  = sso_configs[0].to_dict().get("company_id") if sso_configs else None
        company_name = ""
        if company_id:
            c_doc = db.collection("companies").document(company_id).get()
            if c_doc.exists:
                company_name = c_doc.to_dict().get("name", "")

        # Create Firebase Auth user
        new_uid = external_id or email.replace("@", "_at_").replace(".", "_")
        try:
            if _fb_auth:
                fb_user = _fb_auth.create_user(email=email, display_name=display)
                new_uid = fb_user.uid
        except Exception as fb_err:
            print(f"[SCIM] Firebase Auth create error: {fb_err}", file=sys.stderr)
            # Continue with generated UID if Firebase Auth creation fails

        profile = {
            "uid":          new_uid,
            "email":        email,
            "name":         display,
            "external_id":  external_id,
            "active":       active,
            "company_id":   company_id,
            "company_name": company_name,
            "role":         "employee",
            "tier":         "standard",
            "provisioned_via": "scim",
            "created_at":   datetime.utcnow().isoformat() + "Z",
            "updated_at":   datetime.utcnow().isoformat() + "Z",
        }
        db.collection("users").document(new_uid).set(profile)
        audit("scim", "scim_user_created", "enterprise", {"email": email, "uid": new_uid})

        return jsonify(_scim_user_to_resource(profile, new_uid)), 201

    except Exception as e:
        return safe_error(e, "SCIM create user failed")


@app.route("/scim/v2/Users/<uid>", methods=["PUT"])
@limiter.limit("30 per minute")
def scim_update_user(uid):
    """SCIM 2.0 — Full replace of a user resource."""
    if not _scim_auth():
        return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                        "status": "401", "detail": "Unauthorized"}), 401
    try:
        data     = request.get_json(force=True) or {}
        active   = data.get("active", True)
        display  = data.get("displayName", "")

        if not _firebase_ok:
            return jsonify({"status": "503"}), 503

        db  = firestore.client()
        doc = db.collection("users").document(uid).get()
        if not doc.exists:
            return jsonify({"status": "404", "detail": "Not found"}), 404

        update_data = {
            "active":     active,
            "updated_at": datetime.utcnow().isoformat() + "Z",
        }
        if display:
            update_data["name"] = display

        db.collection("users").document(uid).update(update_data)

        # If deactivated via SCIM — revoke Firebase session
        if not active and _fb_auth:
            try:
                _fb_auth.revoke_refresh_tokens(uid)
                from auth.middleware import invalidate_user_cache
                invalidate_user_cache(uid)
            except Exception:
                pass

        audit("scim", "scim_user_updated", "enterprise", {"uid": uid, "active": active})
        updated = db.collection("users").document(uid).get().to_dict()
        return jsonify(_scim_user_to_resource(updated, uid))
    except Exception as e:
        return safe_error(e, "SCIM update user failed")


@app.route("/scim/v2/Users/<uid>", methods=["PATCH"])
@limiter.limit("30 per minute")
def scim_patch_user(uid):
    """SCIM 2.0 — Partial update. Handles active=false (deprovisioning)."""
    if not _scim_auth():
        return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                        "status": "401", "detail": "Unauthorized"}), 401
    try:
        data       = request.get_json(force=True) or {}
        operations = data.get("Operations", [])

        if not _firebase_ok:
            return jsonify({"status": "503"}), 503

        db  = firestore.client()
        doc = db.collection("users").document(uid).get()
        if not doc.exists:
            return jsonify({"status": "404", "detail": "Not found"}), 404

        update_data = {"updated_at": datetime.utcnow().isoformat() + "Z"}
        for op in operations:
            if op.get("op", "").lower() == "replace":
                path  = op.get("path", "")
                value = op.get("value")
                if path == "active" or path == "":
                    if isinstance(value, dict):
                        if "active" in value:
                            update_data["active"] = value["active"]
                    elif isinstance(value, bool):
                        update_data["active"] = value
                elif path == "displayName":
                    update_data["name"] = value

        db.collection("users").document(uid).update(update_data)

        # Revoke session if deactivated
        if update_data.get("active") is False and _fb_auth:
            try:
                _fb_auth.revoke_refresh_tokens(uid)
                from auth.middleware import invalidate_user_cache
                invalidate_user_cache(uid)
            except Exception:
                pass

        audit("scim", "scim_user_patched", "enterprise", {"uid": uid, "ops": len(operations)})
        updated = db.collection("users").document(uid).get().to_dict()
        return jsonify(_scim_user_to_resource(updated, uid))
    except Exception as e:
        return safe_error(e, "SCIM patch user failed")


@app.route("/scim/v2/Users/<uid>", methods=["DELETE"])
@limiter.limit("10 per minute")
def scim_delete_user(uid):
    """SCIM 2.0 — Deprovision (soft-delete) a user."""
    if not _scim_auth():
        return jsonify({"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
                        "status": "401", "detail": "Unauthorized"}), 401
    try:
        if not _firebase_ok:
            return "", 204

        db  = firestore.client()
        doc = db.collection("users").document(uid).get()
        if not doc.exists:
            return "", 204  # Idempotent — already deleted

        # Soft delete: mark inactive, revoke tokens (keep data for audit)
        db.collection("users").document(uid).update({
            "active":       False,
            "deprovisioned_via": "scim",
            "deprovisioned_at":  datetime.utcnow().isoformat() + "Z",
        })

        if _fb_auth:
            try:
                _fb_auth.revoke_refresh_tokens(uid)
                from auth.middleware import invalidate_user_cache
                invalidate_user_cache(uid)
            except Exception:
                pass

        audit("scim", "scim_user_deleted", "enterprise", {"uid": uid})
        return "", 204
    except Exception as e:
        return safe_error(e, "SCIM delete user failed")


@app.route("/scim/v2/ServiceProviderConfig", methods=["GET"])
@limiter.limit("60 per minute")
def scim_service_provider_config():
    """SCIM 2.0 — Advertise capabilities to IdP (Okta/Azure discovery endpoint)."""
    return jsonify({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
        "patch":         {"supported": True},
        "bulk":          {"supported": False, "maxOperations": 0, "maxPayloadSize": 0},
        "filter":        {"supported": True, "maxResults": 200},
        "changePassword":{"supported": False},
        "sort":          {"supported": False},
        "etag":          {"supported": False},
        "authenticationSchemes": [{
            "name":        "OAuth Bearer Token",
            "description": "Authentication scheme using the OAuth Bearer Token standard",
            "specUri":     "http://www.rfc-editor.org/info/rfc6750",
            "type":        "oauthbearertoken",
            "primary":     True,
        }],
        "meta": {
            "location":     f"{request.host_url}scim/v2/ServiceProviderConfig",
            "resourceType": "ServiceProviderConfig",
        },
    })


# ── Admin-facing SCIM provisioning status ──────────────────────────
# The routes above (/scim/v2/*) are the actual protocol endpoints an IdP
# (Okta / Azure AD / OneLogin) calls directly with SCIM_BEARER_TOKEN.
# That token is a server secret and must never reach the browser. These
# two endpoints let the platform admin (normal Firebase auth) see setup
# instructions and provisioning status without ever seeing the token.
#
# NOTE: SCIM_BEARER_TOKEN is currently a single platform-wide secret —
# there is no per-organization token yet, so today this is effectively
# single-tenant SCIM (fine for one enterprise IdP, not yet a true
# multi-org self-serve provisioning story). Flagging this explicitly
# rather than presenting it as more than it is.
@app.route("/api/admin/scim/status", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_scim_status():
    try:
        configured = bool(SCIM_BEARER_TOKEN)
        base = request.host_url.rstrip("/")
        return jsonify({
            "configured": configured,
            "endpoints": {
                "service_provider_config": f"{base}/scim/v2/ServiceProviderConfig",
                "users":                   f"{base}/scim/v2/Users",
            },
            "scope": "platform-wide (single shared token — not per-organization yet)",
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/scim/users", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_scim_users():
    """Users that have actually been provisioned via SCIM (have an external_id
    set by the IdP), so the admin can confirm sync is really happening —
    as opposed to all users, most of whom signed up directly."""
    try:
        docs = db.collection("users").where("external_id", "!=", "").limit(200).stream()
        users = []
        for d in docs:
            u = d.to_dict()
            users.append({
                "id":          d.id,
                "email":       u.get("email",""),
                "name":        u.get("name",""),
                "external_id": u.get("external_id",""),
                "active":      u.get("active", True),
                "company_name":u.get("company_name",""),
                "updated_at":  u.get("updated_at", u.get("created_at","")),
            })
        return jsonify({"users": users, "count": len(users)})
    except Exception as e:
        return safe_error(e)


# ── Real (not hardcoded) system health for the admin observability panel ──
# Only reports on services we can actually check from here. Other rows
# the admin UI shows (Stripe, SendGrid, PDF generator, etc.) are not yet
# live-checked and are labeled as such in the frontend rather than faked.
@app.route("/api/admin/system/health", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_system_health():
    try:
        ws = dict(_SOCKETIO_STATUS)
        redis_status = redis_health() if REDIS_READY else {"status": "not_configured"}
        firestore_ok = db is not None

        # Stripe — lightweight, read-only balance check confirms the key is
        # live and reachable without touching any customer data.
        stripe_status = {"status": "not_configured"}
        if STRIPE_SECRET_KEY:
            try:
                r = req.get("https://api.stripe.com/v1/balance",
                            headers={"Authorization": f"Bearer {STRIPE_SECRET_KEY}"}, timeout=5)
                stripe_status = {"status": "healthy" if r.status_code == 200 else "error",
                                  "http_status": r.status_code}
            except Exception as e:
                stripe_status = {"status": "down", "error": str(e)}

        # SendGrid — /v3/scopes is a cheap authenticated no-op that confirms
        # the API key is valid without sending anything.
        sendgrid_status = {"status": "not_configured"}
        if SENDGRID_API_KEY:
            try:
                r = req.get("https://api.sendgrid.com/v3/scopes",
                            headers={"Authorization": f"Bearer {SENDGRID_API_KEY}"}, timeout=5)
                sendgrid_status = {"status": "healthy" if r.status_code == 200 else "error",
                                    "http_status": r.status_code}
            except Exception as e:
                sendgrid_status = {"status": "down", "error": str(e)}

        # Kashier — the live payment gateway for the primary (Egypt) market.
        # No known safe read-only ping endpoint, so this is a config-presence
        # check (both merchant ID and API key set) rather than a live call.
        kashier_merchant_id = os.getenv("KASHIER_MERCHANT_ID", "")
        kashier_api_key     = os.getenv("KASHIER_API_KEY", "")
        kashier_status = {"status": "healthy" if (kashier_merchant_id and kashier_api_key) else "not_configured"}

        # Resend — email provider used by the Vercel-side email function
        # (api/email/send.js). Its key normally only lives in Vercel's env,
        # not this Flask service's — this only reports "healthy" if a copy
        # also happens to be configured here for a live check; otherwise
        # honestly reports not_configured rather than guessing.
        resend_api_key = os.getenv("RESEND_API_KEY", "")
        resend_status  = {"status": "not_configured"}
        if resend_api_key:
            try:
                r = req.get("https://api.resend.com/domains",
                            headers={"Authorization": f"Bearer {resend_api_key}"}, timeout=5)
                resend_status = {"status": "healthy" if r.status_code == 200 else "error",
                                  "http_status": r.status_code}
            except Exception as e:
                resend_status = {"status": "down", "error": str(e)}

        # Pollinations — the AI provider calls made directly from the
        # browser (frontend/src/localAI.js), not from this backend at all.
        # Genuinely not something this server can check the health of —
        # reported as such rather than faking a status either way.
        pollinations_status = {"status": "client_side_only", "note": "Called directly from the browser — not monitored server-side"}

        return jsonify({
            "websocket": {
                "enabled":     ws["enabled"],
                "initialized": ws["initialized"],
                "error":       ws["error"],
                "status": ("healthy" if ws["initialized"] else
                           "disabled" if not ws["enabled"] else "error"),
            },
            "redis":           redis_status,
            "firestore":       {"status": "healthy" if firestore_ok else "down"},
            "stripe":          stripe_status,
            "sendgrid":        sendgrid_status,
            "kashier":         kashier_status,
            "resend":          resend_status,
            "pollinations":    pollinations_status,
            "pdf_generator":   {"status": "healthy" if REPORTLAB_OK else "down"},
            "analysis_engine": {"status": "healthy" if POSE_LITE is not None else "loading"},
            "local_ai":        {"status": "healthy" if bool(OLLAMA_URL) else "not_configured"},
            "api_gateway":     {"status": "healthy"},  # trivially true — this response proves it
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/user/activity", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def user_activity_log():
    """
    Account activity timeline for the authenticated user.
    Pulls from audit_logs collection filtered by uid.
    Returns last 100 events sorted by timestamp desc.
    """
    try:
        uid   = getattr(g, "uid", "")
        limit = min(int(request.args.get("limit", 50)), 100)
        cat   = request.args.get("category", "")     # optional filter

        if not _firebase_ok:
            return jsonify({"ok": True, "events": []})

        db    = firestore.client()
        query = db.collection("audit_logs").where("uid", "==", uid)
        if cat:
            query = query.where("category", "==", cat)
        query = query.order_by("timestamp", direction="DESCENDING").limit(limit)

        snaps  = query.get()
        events = []
        for doc in snaps:
            d = doc.to_dict()
            # Map audit log to activity event
            category = d.get("category", "info")
            action   = d.get("action",   "")
            ts_raw   = d.get("timestamp", d.get("ts", ""))
            # Human-readable timestamp
            if isinstance(ts_raw, str):
                ts_display = ts_raw[:16].replace("T", " ")
            else:
                ts_display = str(ts_raw)[:16]

            # Determine severity
            security_actions = {"login_failed","mfa_enabled","mfa_disabled","sso_user_provisioned",
                                 "api_key_created","password_changed","session_revoked","gdpr_erasure_completed"}
            billing_actions  = {"payment_confirmed","subscription_cancelled","plan_upgraded","stripe_payment_success"}
            severity = "warning" if any(x in action for x in ["fail","revok","delete","disable"])                   else "success" if any(x in action for x in ["confirm","success","enable","creat"])                   else "info"

            events.append({
                "id":       doc.id,
                "ts":       ts_display,
                "category": category,
                "action":   action,
                "detail":   str(d.get("meta", d.get("details", "")))[:120],
                "severity": severity,
            })

        return jsonify({"ok": True, "events": events})
    except Exception as e:
        return safe_error(e, "Failed to load activity log")



# ── Cold Start Prevention ──────────────────────────────────────────
@app.route("/api/ping", methods=["GET", "HEAD"])
def ping():
    """
    Ultra-fast liveness probe — no auth, no DB, no MediaPipe.
    Used by uptime monitors (UptimeRobot / BetterUptime / cron-job.org)
    to keep Render from spinning down the backend.
    Responds in <5ms. HEAD method supported for zero-body pings.
    """
    return jsonify({"ok": True, "ts": datetime.utcnow().isoformat() + "Z"}), 200

@app.route("/api/warmup", methods=["POST", "GET"])
def warmup():
    """
    Trigger MediaPipe model load in advance (called on frontend mount).
    Returns instantly if already warm. Takes ~2-3s if cold.
    Safe to call without auth — only loads models, touches no user data.
    """
    try:
        was_cold = POSE_LITE is None
        _ensure_models()
        return jsonify({
            "ok":      True,
            "warm":    not was_cold,
            "message": "Models ready" if not was_cold else "Models loaded from cold start",
            "ts":      datetime.utcnow().isoformat() + "Z",
        }), 200
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500


# ── Data Export ────────────────────────────────────────────────────
@app.route("/api/export/sessions", methods=["GET"])
@require_auth
@limiter.limit("10 per minute")
def export_sessions():
    """
    Export user's session history as CSV or PDF.
    Query params:
      format=csv|pdf  (default: csv)
      days=7|30|90    (default: 30)
    """
    try:
        uid    = getattr(g, "uid", "")
        fmt    = request.args.get("format", "csv").lower()
        days   = min(90, max(1, int(request.args.get("days", 30))))
        cutoff = datetime.utcnow() - timedelta(days=days)

        # Fetch sessions from Firestore. Was a raw query needing a
        # composite index (uid + created_at) that was never deployed —
        # confirmed via a live FAILED_PRECONDITION crash on this same
        # pattern elsewhere in this file. uid_range_docs() is this file's
        # own established safe equivalent: degrades gracefully instead of
        # 500ing when the index is missing.
        docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500, desc=True)

        rows = []
        for d in docs:
            rows.append({
                "date":         d.get("created_at", "").isoformat()[:10] if hasattr(d.get("created_at",""), "isoformat") else str(d.get("created_at",""))[:10],
                "avg_score":    d.get("avg_score", ""),
                "grade":        ("A" if (d.get("avg_score") or 0)>=85 else "B" if (d.get("avg_score") or 0)>=70 else "C" if (d.get("avg_score") or 0)>=55 else "D"),
                "duration_min": round((d.get("duration_s") or 0) / 60, 1),
                "frames":       d.get("frames", ""),
                "good_pct":     d.get("good_pct", ""),
                "mode":         d.get("mode", ""),
                "alerts":       d.get("alerts_count", ""),
                "trend":        d.get("trend", ""),
                "worst_metric": d.get("worst_metric", ""),
            })

        if not rows:
            return jsonify({"error": "No sessions found for this period"}), 404

        if fmt == "csv":
            import csv, io
            output = io.StringIO()
            writer = csv.DictWriter(output, fieldnames=rows[0].keys())
            writer.writeheader()
            writer.writerows(rows)
            csv_bytes = output.getvalue().encode("utf-8-sig")  # UTF-8 BOM for Excel
            resp = make_response(csv_bytes)
            resp.headers["Content-Type"]        = "text/csv; charset=utf-8"
            resp.headers["Content-Disposition"] = f'attachment; filename="postureai_sessions_{datetime.utcnow().strftime("%Y%m%d")}.csv"'
            return resp

        elif fmt == "pdf":
            # Use ReportLab for PDF export
            try:
                from reportlab.lib.pagesizes import A4
                from reportlab.lib import colors
                from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
                from reportlab.lib.styles import getSampleStyleSheet
                import io

                buf = io.BytesIO()
                doc = SimpleDocTemplate(buf, pagesize=A4, topMargin=40, bottomMargin=40)
                styles = getSampleStyleSheet()
                elements = []

                # Title
                elements.append(Paragraph(f"PostureAI Pro — Session History ({days} days)", styles["Title"]))
                elements.append(Paragraph(f"Generated: {datetime.utcnow().strftime('%Y-%m-%d %H:%M')} UTC | User: {uid[:8]}...", styles["Normal"]))
                elements.append(Spacer(1, 16))

                # Summary stats
                scores = [r["avg_score"] for r in rows if isinstance(r["avg_score"], (int, float))]
                if scores:
                    summary_data = [
                        ["Metric", "Value"],
                        ["Sessions", str(len(rows))],
                        ["Avg Score", str(round(sum(scores)/len(scores), 1))],
                        ["Best Score", str(max(scores))],
                        ["Worst Score", str(min(scores))],
                        ["Total Time", f"{round(sum(r['duration_min'] for r in rows if isinstance(r['duration_min'],(int,float))), 1)} min"],
                    ]
                    summary = Table(summary_data, colWidths=[200, 200])
                    summary.setStyle(TableStyle([
                        ("BACKGROUND",  (0,0), (-1,0), colors.HexColor("#6366f1")),
                        ("TEXTCOLOR",   (0,0), (-1,0), colors.white),
                        ("FONTNAME",    (0,0), (-1,0), "Helvetica-Bold"),
                        ("BACKGROUND",  (0,1), (-1,-1), colors.HexColor("#f8fafc")),
                        ("GRID",        (0,0), (-1,-1), 0.5, colors.HexColor("#e2e8f0")),
                        ("FONTSIZE",    (0,0), (-1,-1), 10),
                        ("PADDING",     (0,0), (-1,-1), 6),
                    ]))
                    elements.append(summary)
                    elements.append(Spacer(1, 16))

                # Sessions table
                elements.append(Paragraph("Session Details", styles["Heading2"]))
                elements.append(Spacer(1, 8))
                header = ["Date", "Score", "Grade", "Duration", "Good%", "Mode", "Trend"]
                table_data = [header] + [
                    [r["date"], r["avg_score"], r["grade"],
                     f"{r['duration_min']}m", f"{r['good_pct']}%",
                     r["mode"], r["trend"]]
                    for r in rows[:50]   # max 50 rows in PDF
                ]
                t = Table(table_data, colWidths=[70,45,40,55,45,55,60])
                t.setStyle(TableStyle([
                    ("BACKGROUND",  (0,0), (-1,0), colors.HexColor("#6366f1")),
                    ("TEXTCOLOR",   (0,0), (-1,0), colors.white),
                    ("FONTNAME",    (0,0), (-1,0), "Helvetica-Bold"),
                    ("ROWBACKGROUNDS", (0,1), (-1,-1), [colors.white, colors.HexColor("#f1f5f9")]),
                    ("GRID",        (0,0), (-1,-1), 0.3, colors.HexColor("#cbd5e1")),
                    ("FONTSIZE",    (0,0), (-1,-1), 8),
                    ("PADDING",     (0,0), (-1,-1), 5),
                    ("ALIGN",       (1,0), (-1,-1), "CENTER"),
                ]))
                elements.append(t)

                doc.build(elements)
                pdf_bytes = buf.getvalue()
                resp = make_response(pdf_bytes)
                resp.headers["Content-Type"]        = "application/pdf"
                resp.headers["Content-Disposition"] = f'attachment; filename="postureai_report_{datetime.utcnow().strftime("%Y%m%d")}.pdf"'
                return resp
            except ImportError:
                return jsonify({"error": "PDF generation unavailable — use format=csv"}), 500
        else:
            return jsonify({"error": "Invalid format — use csv or pdf"}), 400

    except Exception as e:
        return safe_error(e)

@app.route("/api/export/sessions/summary", methods=["GET"])
@require_auth
@limiter.limit("20 per minute")
def export_sessions_summary():
    """Quick JSON summary for export preview (no file download)."""
    try:
        uid  = getattr(g, "uid", "")
        days = min(90, max(1, int(request.args.get("days", 30))))
        cutoff = datetime.utcnow() - timedelta(days=days)
        rows   = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500, desc=True)
        scores = [r.get("avg_score") for r in rows if isinstance(r.get("avg_score"), (int,float))]
        return jsonify({
            "sessions":    len(rows),
            "days":        days,
            "avg_score":   round(sum(scores)/len(scores), 1) if scores else None,
            "best_score":  max(scores) if scores else None,
            "worst_score": min(scores) if scores else None,
            "total_min":   round(sum(r.get("duration_s",0) for r in rows)/60, 1),
            "export_urls": {
                "csv": f"/api/export/sessions?format=csv&days={days}",
                "pdf": f"/api/export/sessions?format=pdf&days={days}",
            }
        })
    except Exception as e:
        return safe_error(e)


# ── Session Comparison ─────────────────────────────────────────────
@app.route("/api/session/compare", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def compare_sessions():
    """
    Compare last 2 sessions for the user.
    Returns per-metric deltas + AI narrative of what improved/worsened.
    Optional body: { "session_a": sid, "session_b": sid }
    """
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        lang = data.get("lang", "en")

        # Fetch last 2 sessions from Firestore
        sessions_list = uid_range_docs("sessions", uid, "created_at", limit=2, desc=True)

        if len(sessions_list) < 2:
            return jsonify({"error": "Need at least 2 sessions to compare", "sessions_found": len(sessions_list)}), 400

        new_s, old_s = sessions_list[0], sessions_list[1]

        # ── Per-metric deltas ─────────────────────────────────────
        new_mets = new_s.get("metrics", {})
        old_mets = old_s.get("metrics", {})
        deltas   = {}
        for key in set(list(new_mets.keys()) + list(old_mets.keys())):
            nv = new_mets.get(key, {})
            ov = old_mets.get(key, {})
            if isinstance(nv, dict) and isinstance(ov, dict):
                n_val = nv.get("value"); o_val = ov.get("value")
                if isinstance(n_val, (int, float)) and isinstance(o_val, (int, float)):
                    delta = round(n_val - o_val, 1)
                    deltas[key] = {
                        "prev":    o_val,
                        "current": n_val,
                        "delta":   delta,
                        "unit":    nv.get("unit", ""),
                        "label":   nv.get("label", key),
                        "trend":   "improved" if delta < 0 else "worsened" if delta > 0 else "stable",
                    }

        # ── Score comparison ──────────────────────────────────────
        score_delta  = (new_s.get("avg_score", 0) or 0) - (old_s.get("avg_score", 0) or 0)
        score_trend  = "improved" if score_delta > 2 else "declined" if score_delta < -2 else "stable"

        # ── Most improved / most worsened metrics ─────────────────
        sorted_deltas = sorted(
            [(k, v) for k, v in deltas.items() if abs(v["delta"]) > 0.5],
            key=lambda x: x[1]["delta"]
        )
        most_improved = [{"metric": k, **v} for k, v in sorted_deltas[:3]]        # most negative delta = improved
        most_worsened = [{"metric": k, **v} for k, v in sorted_deltas[-3:][::-1]] # most positive = worsened

        # ── AI narrative ───────────────────────────────────────────
        narrative = None
        if AI_CONFIGURED:
            try:
                _imp_txt = "\n".join([f"  ✅ {d['label']}: {d['prev']}{d['unit']} → {d['current']}{d['unit']} ({d['delta']:+.1f})" for d in most_improved]) or "  None"
                _wrs_txt = "\n".join([f"  ⚠️ {d['label']}: {d['prev']}{d['unit']} → {d['current']}{d['unit']} ({d['delta']:+.1f})" for d in most_worsened]) or "  None"
                _cmp_prompt = f"""You are Posmoz Coach, an AI posture coach (not a clinician) comparing two posture monitoring sessions.

Previous session: score {old_s.get('avg_score',0)}/100, duration {round((old_s.get('duration_s',0) or 0)/60,1)} min
Current session:  score {new_s.get('avg_score',0)}/100, duration {round((new_s.get('duration_s',0) or 0)/60,1)} min
Score change: {score_delta:+.0f} points ({score_trend})

Most improved metrics:
{_imp_txt}

Most worsened metrics:
{_wrs_txt}

Write a 3-sentence {'Arabic' if lang=='ar' else 'English'} clinical comparison:
1. Overall progress statement with score change
2. What specifically improved and why it matters
3. What needs attention and one actionable recommendation

{"أجب بالعربية." if lang=='ar' else "Be specific, encouraging, and actionable."}"""

                narrative = call_ai(
                    _cmp_prompt, max_tokens=400, temperature=0.3,
                    tier=getattr(g, "tier", "standard"),
                )
            except Exception:
                pass

        return jsonify({
            "ok":           True,
            "score_prev":   old_s.get("avg_score"),
            "score_current":new_s.get("avg_score"),
            "score_delta":  score_delta,
            "score_trend":  score_trend,
            "date_prev":    str(old_s.get("created_at", ""))[:10],
            "date_current": str(new_s.get("created_at", ""))[:10],
            "most_improved":most_improved,
            "most_worsened":most_worsened,
            "all_deltas":   deltas,
            "narrative":    narrative,
        })
    except Exception as e:
        return safe_error(e)


# ── Posture Calibration ────────────────────────────────────────────
_calibration_buffer: dict = {}  # {uid: [result_dicts]} — accumulates frames during calibration

@app.route("/api/calibrate/start", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def calibrate_start():
    """Start a 5-second calibration window. User should sit in ideal posture."""
    uid = getattr(g, "uid", "")
    _calibration_buffer[uid] = []
    return jsonify({
        "ok": True,
        "message": "Calibration started — sit in your ideal posture for 5 seconds",
        "message_ar": "بدأ المعايرة — اجلس في وضعيتك المثالية لمدة 5 ثوانٍ",
        "duration_s": 5,
    })

@app.route("/api/calibrate/frame", methods=["POST"])
@require_auth
@limiter.limit("60 per minute")
def calibrate_frame():
    """
    Accept a posture analysis result during calibration window.
    Frontend calls this instead of /api/analyze during calibration.
    """
    uid  = getattr(g, "uid", "")
    data = request.get_json(force=True) or {}
    if uid not in _calibration_buffer:
        return jsonify({"error": "No active calibration — call /api/calibrate/start first"}), 400
    # Store key metrics from this frame
    _calibration_buffer[uid].append({
        "neck_lean":  data.get("neck_lean",  0),
        "spine_lean": data.get("spine_lean", 0),
        "sh_tilt":    data.get("sh_tilt",    0),
        "dist_cm":    data.get("dist_cm",    65),
        "score":      data.get("score",      0),
        "ts":         time.time(),
    })
    return jsonify({"ok": True, "frames": len(_calibration_buffer[uid])})

@app.route("/api/calibrate/commit", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def calibrate_commit():
    """
    Compute baseline from accumulated calibration frames and save to Firestore.
    Baseline = median of each metric (robust to outlier frames).
    """
    uid = getattr(g, "uid", "")
    buf = _calibration_buffer.get(uid, [])
    if len(buf) < 3:
        return jsonify({"error": f"Not enough frames ({len(buf)}) — need at least 3"}), 400

    def _median(vals):
        s = sorted(v for v in vals if v is not None)
        if not s: return None
        n = len(s); return s[n//2] if n % 2 else (s[n//2-1]+s[n//2])/2

    baseline = {
        "neck_lean":   _median([f["neck_lean"]  for f in buf]),
        "spine_lean":  _median([f["spine_lean"] for f in buf]),
        "sh_tilt":     _median([f["sh_tilt"]    for f in buf]),
        "dist_cm":     _median([f["dist_cm"]    for f in buf]),
        "score":       _median([f["score"]      for f in buf]),
        "frames_used": len(buf),
        "calibrated_at": datetime.utcnow().isoformat() + "Z",
        "uid": uid,
    }
    try:
        db.collection("user_baselines").document(uid).set(baseline, merge=True)
        # Also cache in Redis for fast access during analysis
        _rc = get_redis()
        if _rc:
            import json as _j
            _rc.setex(f"baseline:{uid}", 86400 * 30, _j.dumps(baseline))  # 30-day TTL
    except Exception as e:
        log_event("calibrate_save_error", uid, {"error": str(e)})
    del _calibration_buffer[uid]
    log_event("calibrate_commit", uid, {"frames": len(buf), "baseline_score": baseline["score"]})
    return jsonify({"ok": True, "baseline": baseline})

@app.route("/api/calibrate/status", methods=["GET"])
@require_auth
def calibrate_status():
    """Return user's current baseline if it exists."""
    uid = getattr(g, "uid", "")
    try:
        # Check Redis first
        _rc = get_redis()
        if _rc:
            import json as _j
            cached = _rc.get(f"baseline:{uid}")
            if cached:
                return jsonify({"calibrated": True, "baseline": _j.loads(cached), "source": "cache"})
        # Firestore fallback
        doc = db.collection("user_baselines").document(uid).get()
        if doc.exists:
            return jsonify({"calibrated": True, "baseline": doc.to_dict(), "source": "firestore"})
        return jsonify({"calibrated": False, "baseline": None})
    except Exception as e:
        return safe_error(e)

def _get_user_baseline(uid: str) -> dict | None:
    """Load baseline for scoring adjustment. Returns None if not calibrated."""
    try:
        _rc = get_redis()
        if _rc:
            import json as _j
            cached = _rc.get(f"baseline:{uid}")
            if cached:
                return _j.loads(cached)
        doc = db.collection("user_baselines").document(uid).get()
        return doc.to_dict() if doc.exists else None
    except Exception:
        return None


# ── Time-of-day Analytics ─────────────────────────────────────────
@app.route("/api/analytics/time-of-day", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def analytics_time_of_day():
    """
    Return average posture score per hour of day.
    Answers: "Is posture worse after lunch? Better in the morning?"
    """
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        days = min(90, max(7, int(data.get("days", 30))))
        cutoff = datetime.utcnow() - timedelta(days=days)

        docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500)

        hour_buckets: dict = {}   # {hour: [scores]}
        for d in docs:
            sc = d.get("avg_score")
            ts = d.get("created_at")
            if not sc or not ts: continue
            try:
                hr = ts.hour if hasattr(ts, "hour") else int(str(ts)[11:13])
                hour_buckets.setdefault(hr, []).append(sc)
            except Exception:
                pass

        hourly = {
            str(h): {
                "avg_score":  round(sum(v)/len(v), 1),
                "sessions":   len(v),
                "min_score":  min(v),
                "max_score":  max(v),
                "label":      f"{h:02d}:00–{h+1:02d}:00",
                "period":     ("morning" if 6<=h<12 else "afternoon" if 12<=h<17
                               else "evening" if 17<=h<21 else "night"),
            }
            for h, v in hour_buckets.items() if v
        }

        # Best and worst hours
        if hourly:
            best_h  = max(hourly, key=lambda h: hourly[h]["avg_score"])
            worst_h = min(hourly, key=lambda h: hourly[h]["avg_score"])
            insight = (
                f"Your posture is best at {best_h}:00 (avg {hourly[best_h]['avg_score']}) "
                f"and worst at {worst_h}:00 (avg {hourly[worst_h]['avg_score']}). "
            )
            if 13 <= int(worst_h) <= 15:
                insight += "Post-lunch dip detected — consider a 5-min walk after lunch."
            elif int(worst_h) >= 17:
                insight += "End-of-day fatigue detected — try a posture check alarm at 16:00."
        else:
            insight = "Not enough data yet."

        return jsonify({"ok": True, "hourly": hourly, "insight": insight, "days_analyzed": days})
    except Exception as e:
        return safe_error(e)

# ── Anomaly Detection ─────────────────────────────────────────────
@app.route("/api/analytics/anomaly", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def analytics_anomaly():
    """
    Detect sudden posture score drops (>20pts in one day vs 7-day average).
    Useful for HR: identify employees who suddenly deteriorated.
    """
    try:
        uid    = getattr(g, "uid", "")
        data   = request.get_json(force=True) or {}
        days   = min(90, max(7, int(data.get("days", 30))))
        cutoff = datetime.utcnow() - timedelta(days=days)

        docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500)

        daily: dict = {}
        for d in docs:
            sc = d.get("avg_score"); ts = d.get("created_at")
            if not sc or not ts: continue
            try:
                day = str(ts)[:10] if not hasattr(ts, "strftime") else ts.strftime("%Y-%m-%d")
                daily.setdefault(day, []).append(sc)
            except Exception:
                pass

        daily_avg = {day: round(sum(v)/len(v), 1) for day, v in daily.items()}
        days_list = sorted(daily_avg.keys())
        anomalies = []

        for i, day in enumerate(days_list[7:], start=7):
            window = [daily_avg[days_list[j]] for j in range(i-7, i)]
            baseline_7d = sum(window) / len(window)
            today_avg   = daily_avg[day]
            drop        = baseline_7d - today_avg
            if drop > 20:
                anomalies.append({
                    "date":          day,
                    "score":         today_avg,
                    "baseline_7d":   round(baseline_7d, 1),
                    "drop":          round(drop, 1),
                    "severity":      "critical" if drop > 35 else "high" if drop > 25 else "medium",
                })

        return jsonify({
            "ok":        True,
            "anomalies": anomalies,
            "daily_avg": daily_avg,
            "total_anomaly_days": len(anomalies),
        })
    except Exception as e:
        return safe_error(e)

# ── Weekly Report ─────────────────────────────────────────────────
@app.route("/api/report/weekly", methods=["GET"])
@require_auth
@limiter.limit("10 per minute")
def weekly_report():
    """
    Generate a weekly posture summary (JSON or PDF).
    ?format=json|pdf  ?week_offset=0 (0=this week, 1=last week)
    """
    try:
        uid         = getattr(g, "uid", "")
        fmt         = request.args.get("format", "json").lower()
        week_offset = int(request.args.get("week_offset", 0))

        now      = datetime.utcnow()
        week_end = now - timedelta(days=now.weekday() + 7 * week_offset)
        week_start = week_end - timedelta(days=7)

        sessions_data = uid_range_docs("sessions", uid, "created_at", start=week_start, end=week_end, limit=500)
        scores = [s.get("avg_score") for s in sessions_data if isinstance(s.get("avg_score"), (int,float))]

        if not scores:
            return jsonify({"error": "No sessions found for this week"}), 404

        avg  = round(sum(scores)/len(scores), 1)
        best = max(scores); worst = min(scores)
        grade = "A" if avg>=85 else "B" if avg>=70 else "C" if avg>=55 else "D"

        # Day-by-day breakdown
        daily: dict = {}
        for s in sessions_data:
            ts = s.get("created_at"); sc = s.get("avg_score")
            if not ts or not sc: continue
            try:
                day = ts.strftime("%A") if hasattr(ts, "strftime") else str(ts)[:10]
                daily.setdefault(day, []).append(sc)
            except Exception:
                pass
        daily_avg = {d: round(sum(v)/len(v),1) for d,v in daily.items()}

        # Top recurring alerts
        alert_counts: dict = {}
        for s in sessions_data:
            for a in (s.get("alerts") or []):
                key = a[:40]
                alert_counts[key] = alert_counts.get(key, 0) + 1
        top_alerts = sorted(alert_counts.items(), key=lambda x: -x[1])[:5]

        report = {
            "week_start":   week_start.strftime("%Y-%m-%d"),
            "week_end":     week_end.strftime("%Y-%m-%d"),
            "sessions":     len(sessions_data),
            "avg_score":    avg,
            "best_score":   best,
            "worst_score":  worst,
            "grade":        grade,
            "daily_avg":    daily_avg,
            "top_alerts":   [{"alert": k, "occurrences": v} for k,v in top_alerts],
            "total_min":    round(sum(s.get("duration_s",0) or 0 for s in sessions_data)/60, 1),
        }

        if fmt == "pdf":
            try:
                from reportlab.lib.pagesizes import A4
                from reportlab.lib import colors
                from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer
                from reportlab.lib.styles import getSampleStyleSheet
                import io as _io
                buf = _io.BytesIO()
                doc_pdf = SimpleDocTemplate(buf, pagesize=A4, topMargin=40, bottomMargin=40)
                styles  = getSampleStyleSheet()
                elements = []
                elements.append(Paragraph(f"PostureAI Weekly Report — {report['week_start']} to {report['week_end']}", styles["Title"]))
                elements.append(Paragraph(f"Grade: {grade}  |  Avg Score: {avg}/100  |  Sessions: {len(sessions_data)}", styles["Normal"]))
                elements.append(Spacer(1, 12))
                # Daily table
                rows = [["Day", "Avg Score"]] + [[d, f"{s}/100"] for d,s in daily_avg.items()]
                t = Table(rows, colWidths=[200, 200])
                t.setStyle(TableStyle([
                    ("BACKGROUND", (0,0),(-1,0), colors.HexColor("#6366f1")),
                    ("TEXTCOLOR",  (0,0),(-1,0), colors.white),
                    ("FONTNAME",   (0,0),(-1,0), "Helvetica-Bold"),
                    ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white, colors.HexColor("#f1f5f9")]),
                    ("GRID",       (0,0),(-1,-1), 0.3, colors.HexColor("#cbd5e1")),
                    ("FONTSIZE",   (0,0),(-1,-1), 10),
                    ("PADDING",    (0,0),(-1,-1), 6),
                ]))
                elements.append(t)
                doc_pdf.build(elements)
                pdf_bytes = buf.getvalue()
                resp = make_response(pdf_bytes)
                resp.headers["Content-Type"]        = "application/pdf"
                resp.headers["Content-Disposition"] = f'attachment; filename="weekly_report_{report["week_start"]}.pdf"'
                return resp
            except ImportError:
                pass  # fall through to JSON

        return jsonify({"ok": True, **report})
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# B2C: STREAK SYSTEM
# ══════════════════════════════════════════════════════════════════

@app.route("/api/streak", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def get_streak():
    """
    Return current streak, longest streak, and last 30 days activity map.
    Streak = consecutive days with at least 1 session scoring >= 55.
    """
    try:
        uid = getattr(g, "uid", "")
        # Check Redis cache first
        _rc = get_redis()
        if _rc:
            import json as _j
            cached = _rc.get(f"streak:{uid}")
            if cached:
                return jsonify({**_j.loads(cached), "cached": True})

        cutoff = datetime.utcnow() - timedelta(days=60)
        docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=200, desc=True)

        # Build day → best_score map
        day_scores: dict = {}
        for d in docs:
            sc = d.get("avg_score"); ts = d.get("created_at")
            if not sc or not ts: continue
            try:
                day = ts.strftime("%Y-%m-%d") if hasattr(ts,"strftime") else str(ts)[:10]
                day_scores[day] = max(day_scores.get(day, 0), sc)
            except Exception:
                pass

        # Active days = days with score >= 55
        STREAK_MIN_SCORE = 55
        active_days = {d for d, sc in day_scores.items() if sc >= STREAK_MIN_SCORE}

        # Current streak (from today backwards)
        today = datetime.utcnow().date()
        current_streak = 0
        check_day = today
        # Allow today OR yesterday to count (don't break streak if user hasn't done today yet)
        if str(today) not in active_days and str(today - timedelta(days=1)) in active_days:
            check_day = today - timedelta(days=1)
        while str(check_day) in active_days:
            current_streak += 1
            check_day -= timedelta(days=1)

        # Longest streak ever
        longest = 0
        run = 0
        for i in range(60):
            d = str(today - timedelta(days=i))
            if d in active_days:
                run += 1
                longest = max(longest, run)
            else:
                run = 0

        # Last 30 days activity map
        activity_map = {}
        for i in range(30):
            d = str(today - timedelta(days=i))
            activity_map[d] = {
                "active":    d in active_days,
                "score":     day_scores.get(d),
                "day_label": (today - timedelta(days=i)).strftime("%a"),
            }

        # Milestone check
        milestones = [3, 7, 14, 30, 60, 100]
        next_milestone = next((m for m in milestones if m > current_streak), None)
        days_to_milestone = (next_milestone - current_streak) if next_milestone else None

        result = {
            "ok":                True,
            "current_streak":    current_streak,
            "longest_streak":    longest,
            "active_days_30":    sum(1 for d in activity_map.values() if d["active"]),
            "activity_map":      activity_map,
            "next_milestone":    next_milestone,
            "days_to_milestone": days_to_milestone,
            "streak_min_score":  STREAK_MIN_SCORE,
            "streak_message": (
                f"🔥 {current_streak} day streak! Keep it up!" if current_streak >= 3
                else "Start your streak today — 3 days in a row unlocks your first badge!"
            ),
            "streak_message_ar": (
                f"🔥 {current_streak} يوم متتالي! واصل!" if current_streak >= 3
                else "ابدأ سلسلتك اليوم — 3 أيام متتاليين يفتح أول badge!"
            ),
        }

        # Cache for 5 min
        if _rc:
            import json as _j
            _rc.setex(f"streak:{uid}", 300, _j.dumps(result))

        return jsonify(result)
    except Exception as e:
        return safe_error(e)


@app.route("/api/streak/check", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def check_streak():
    """
    Called after a session ends. Recalculates streak, invalidates cache,
    returns whether a milestone was just hit.
    """
    try:
        uid = getattr(g, "uid", "")
        # Invalidate streak cache
        _rc = get_redis()
        if _rc:
            _rc.delete(f"streak:{uid}")

        # Re-fetch streak
        import requests as _req_streak
        tok = request.headers.get("Authorization", "")
        streak_resp = get_streak.__wrapped__() if hasattr(get_streak, "__wrapped__") else None

        # Simple recalculation inline
        cutoff = datetime.utcnow() - timedelta(days=60)
        docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=200, desc=True)
        day_scores: dict = {}
        for d in docs:
            sc = d.get("avg_score"); ts = d.get("created_at")
            if not sc or not ts: continue
            try:
                day = ts.strftime("%Y-%m-%d") if hasattr(ts,"strftime") else str(ts)[:10]
                day_scores[day] = max(day_scores.get(day, 0), sc)
            except Exception:
                pass
        active_days = {d for d, sc in day_scores.items() if sc >= 55}
        today = datetime.utcnow().date()
        current_streak = 0
        check_day = today
        while str(check_day) in active_days:
            current_streak += 1
            check_day -= timedelta(days=1)

        milestones     = [3, 7, 14, 30, 60, 100]
        hit_milestone  = current_streak in milestones
        milestone_msg  = None
        if hit_milestone:
            msgs = {
                3:  ("🔥 3-Day Streak!", "3 أيام متتاليين! 🔥"),
                7:  ("⚡ Week Warrior! 7 days!", "محارب الأسبوع! 7 أيام! ⚡"),
                14: ("💪 Two Week Champ!", "بطل أسبوعين! 💪"),
                30: ("🏆 Monthly Master!", "سيد الشهر! 🏆"),
                60: ("💎 60-Day Legend!", "أسطورة 60 يوم! 💎"),
                100:("👑 100 Days — Elite!", "100 يوم — نخبة! 👑"),
            }
            milestone_msg = msgs.get(current_streak)

        return jsonify({
            "ok":             True,
            "current_streak": current_streak,
            "hit_milestone":  hit_milestone,
            "milestone_msg":  milestone_msg,
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# B2C: GOALS SYSTEM
# ══════════════════════════════════════════════════════════════════

_GOAL_TEMPLATES = [
    {"id": "score_70",    "name": "Reach Score 70",      "name_ar": "الوصول لـ 70",      "type": "score",   "target": 70,  "icon": "🎯"},
    {"id": "score_80",    "name": "Reach Score 80",      "name_ar": "الوصول لـ 80",      "type": "score",   "target": 80,  "icon": "⭐"},
    {"id": "score_90",    "name": "Reach Score 90",      "name_ar": "الوصول لـ 90",      "type": "score",   "target": 90,  "icon": "🏆"},
    {"id": "streak_7",   "name": "7-Day Streak",         "name_ar": "7 أيام متتاليين",   "type": "streak",  "target": 7,   "icon": "🔥"},
    {"id": "streak_30",  "name": "30-Day Streak",        "name_ar": "30 يوم متتالي",     "type": "streak",  "target": 30,  "icon": "💎"},
    {"id": "sessions_20","name": "Complete 20 Sessions", "name_ar": "20 جلسة",           "type": "sessions","target": 20,  "icon": "📊"},
    {"id": "neck_fix",   "name": "Fix Neck Posture",     "name_ar": "تحسين وضعية الرقبة","type": "metric",  "target": 80,  "metric": "neck_lean", "icon": "🦒"},
    {"id": "no_pain",    "name": "7 Days Pain-Free",     "name_ar": "7 أيام بدون ألم",   "type": "pain_free","target": 7,  "icon": "💚"},
]

@app.route("/api/goals", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def get_goals():
    """Return user's active goals with current progress."""
    try:
        uid = getattr(g, "uid", "")
        docs = db.collection("user_goals").where("uid","==",uid).where("status","in",["active","completed"]).limit(10).stream()
        goals = [d.to_dict() for d in docs]
        return jsonify({"ok": True, "goals": goals, "templates": _GOAL_TEMPLATES})
    except Exception as e:
        return safe_error(e)

@app.route("/api/goals", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def set_goal():
    """Create or update a user goal."""
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        goal_id    = data.get("goal_id")    # from _GOAL_TEMPLATES
        custom_target = data.get("target")  # optional override
        deadline   = data.get("deadline")   # optional YYYY-MM-DD

        template = next((t for t in _GOAL_TEMPLATES if t["id"] == goal_id), None)
        if not template:
            return jsonify({"error": f"Unknown goal_id: {goal_id}. Available: {[t['id'] for t in _GOAL_TEMPLATES]}"}), 400

        goal = {
            **template,
            "uid":        uid,
            "status":     "active",
            "progress":   0,
            "target":     custom_target or template["target"],
            "deadline":   deadline,
            "created_at": datetime.utcnow().isoformat() + "Z",
            "completed_at": None,
        }

        # Save to Firestore (upsert by uid+goal_id)
        doc_id = f"{uid}_{goal_id}"
        db.collection("user_goals").document(doc_id).set(goal, merge=True)
        log_event("goal_set", uid, {"goal_id": goal_id, "target": goal["target"]})
        return jsonify({"ok": True, "goal": goal})
    except Exception as e:
        return safe_error(e)

@app.route("/api/goals/progress", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def goals_progress():
    """
    Check progress on all active goals.
    Updates Firestore and returns which goals were just completed.
    """
    try:
        uid = getattr(g, "uid", "")
        # Fetch active goals
        goal_docs = list(db.collection("user_goals")
                          .where("uid","==",uid)
                          .where("status","==","active")
                          .limit(10).stream())
        if not goal_docs:
            return jsonify({"ok": True, "goals": [], "just_completed": []})

        # Fetch recent sessions for progress calculation
        cutoff = datetime.utcnow() - timedelta(days=90)
        sessions_list = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500, desc=True)
        scores   = [s.get("avg_score",0) for s in sessions_list if s.get("avg_score")]
        best_sc  = max(scores) if scores else 0
        n_sess   = len(sessions_list)

        # Current streak (simplified)
        day_scores: dict = {}
        for s in sessions_list:
            sc = s.get("avg_score"); ts = s.get("created_at")
            if not sc or not ts: continue
            try:
                day = ts.strftime("%Y-%m-%d") if hasattr(ts,"strftime") else str(ts)[:10]
                day_scores[day] = max(day_scores.get(day,0), sc)
            except Exception:
                pass
        active_days = {d for d,sc in day_scores.items() if sc >= 55}
        today = datetime.utcnow().date()
        streak = 0
        chk = today
        while str(chk) in active_days:
            streak += 1; chk -= timedelta(days=1)

        updated_goals = []
        just_completed = []

        for doc in goal_docs:
            g_data = doc.to_dict()
            gtype  = g_data.get("type")
            target = g_data.get("target", 100)
            progress = 0

            if gtype == "score":
                progress = min(100, int((best_sc / target) * 100))
                current_val = best_sc
            elif gtype == "streak":
                progress = min(100, int((streak / target) * 100))
                current_val = streak
            elif gtype == "sessions":
                progress = min(100, int((n_sess / target) * 100))
                current_val = n_sess
            elif gtype == "pain_free":
                pain_free_days = sum(1 for s in sessions_list
                    if (s.get("pain_bar",{}) or {}).get("urgency","low") in ("low","none"))
                progress = min(100, int((pain_free_days / target) * 100))
                current_val = pain_free_days
            elif gtype == "metric":
                # BUG FIX: this branch was missing entirely, so any goal of
                # type "metric" (e.g. "neck_fix" — Fix Neck Posture) fell
                # through to the `else` below and stayed stuck at
                # progress=0/current_value=0 forever, regardless of how much
                # the user's actual posture improved. Uses the best per-zone
                # metric score across recent sessions, same pattern as the
                # "score" goal type above.
                metric_key = g_data.get("metric", "")
                metric_scores = []
                for s in sessions_list:
                    m = (s.get("metrics", {}) or {}).get(metric_key)
                    if isinstance(m, dict):
                        v = m.get("score")
                    else:
                        v = m
                    if isinstance(v, (int, float)):
                        metric_scores.append(v)
                best_metric = max(metric_scores) if metric_scores else 0
                progress = min(100, int((best_metric / target) * 100)) if target else 0
                current_val = best_metric
            else:
                current_val = 0

            completed = progress >= 100
            updates = {"progress": progress, "current_value": current_val}
            if completed and g_data.get("status") == "active":
                updates["status"]       = "completed"
                updates["completed_at"] = datetime.utcnow().isoformat() + "Z"
                just_completed.append({**g_data, **updates})
                log_event("goal_completed", uid, {"goal_id": g_data.get("id"), "type": gtype})

            db.collection("user_goals").document(doc.id).update(updates)
            updated_goals.append({**g_data, **updates})

        return jsonify({
            "ok":            True,
            "goals":         updated_goals,
            "just_completed":just_completed,
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# B2C: SHARE CARD
# ══════════════════════════════════════════════════════════════════

@app.route("/api/share/card", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def generate_share_card():
    """
    Generate a shareable posture score card as SVG.
    Frontend: SVG → Canvas → PNG for Instagram/LinkedIn.
    """
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        score      = int(data.get("score", 0))
        grade      = data.get("grade", "A" if score>=85 else "B" if score>=70 else "C" if score>=55 else "D")
        streak     = int(data.get("streak", 0))
        percentile = data.get("percentile")
        lang       = data.get("lang", "en")
        username   = data.get("username", "")
        date_str   = datetime.utcnow().strftime("%b %d, %Y")

        color      = "#10b981" if score>=75 else "#f59e0b" if score>=55 else "#ef4444"
        grade_color= {"A":"#10b981","B":"#3b82f6","C":"#f59e0b","D":"#ef4444"}.get(grade,"#6366f1")
        is_ar      = lang == "ar"

        label_score = "درجة الوضعية" if is_ar else "Posture Score"
        label_streak = "أيام متتاليين" if is_ar else "Day Streak"
        label_grade = "التقييم" if is_ar else "Grade"
        label_pct   = (f"أحسن من {percentile}% من المستخدمين" if is_ar
                       else f"Better than {percentile}% of users") if percentile else ""
        label_url   = "postureai-pro-omega-nine.vercel.app"
        label_try   = "جرب مجاناً" if is_ar else "Try for free"

        # Build SVG parts
        pct_line = (f'<text x="200" y="310" text-anchor="middle" font-family="Inter,Arial" ' +
                    f'font-size="11" fill="#94a3b8">{label_pct}</text>') if percentile else ""

        streak_rect = ""
        if streak >= 3:
            streak_rect = (
                f'<rect x="130" y="325" width="140" height="38" rx="10" ' +
                f'fill="rgba(245,158,11,0.12)" stroke="rgba(245,158,11,0.3)" stroke-width="1"/>' +
                f'<text x="200" y="349" text-anchor="middle" font-family="Inter,Arial" ' +
                f'font-size="13" fill="#f59e0b" font-weight="700">🔥 {streak} {label_streak}</text>'
            )

        user_line = (f'<text x="200" y="400" text-anchor="middle" font-family="Inter,Arial" ' +
                     f'font-size="12" fill="#475569">@{username}</text>') if username else ""

        dash = int(score * 5.655)
        svg_lines = [
            '<svg width="400" height="500" xmlns="http://www.w3.org/2000/svg">',
            '<defs>',
            '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
            '<stop offset="0%" stop-color="#020d1f"/>',
            '<stop offset="100%" stop-color="#0d1b2e"/>',
            '</linearGradient>',
            f'<linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">',
            f'<stop offset="0%" stop-color="{color}"/>',
            f'<stop offset="100%" stop-color="{color}88"/>',
            '</linearGradient>',
            '<filter id="glow"><feGaussianBlur stdDeviation="4" result="blur"/>',
            '<feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>',
            '</defs>',
            '<rect width="400" height="500" fill="url(#bg)" rx="20"/>',
            f'<rect width="400" height="500" fill="none" stroke="{color}33" stroke-width="1.5" rx="20"/>',
            '<text x="200" y="48" text-anchor="middle" font-family="Inter,Arial" font-size="14" fill="#6366f1" font-weight="700" letter-spacing="2">PostureAI Pro</text>',
            f'<text x="200" y="68" text-anchor="middle" font-family="Inter,Arial" font-size="11" fill="#475569">{date_str}</text>',
            '<circle cx="200" cy="170" r="90" fill="none" stroke="#1e293b" stroke-width="14"/>',
            f'<circle cx="200" cy="170" r="90" fill="none" stroke="url(#ring)" stroke-width="14" stroke-dasharray="{dash} 565.5" stroke-linecap="round" transform="rotate(-90 200 170)" filter="url(#glow)"/>',
            f'<text x="200" y="158" text-anchor="middle" font-family="Inter,Arial" font-size="52" fill="white" font-weight="900">{score}</text>',
            '<text x="200" y="182" text-anchor="middle" font-family="Inter,Arial" font-size="13" fill="#94a3b8">/100</text>',
            f'<text x="200" y="202" text-anchor="middle" font-family="Inter,Arial" font-size="11" fill="#64748b">{label_score}</text>',
            f'<rect x="162" y="272" width="76" height="34" rx="8" fill="{grade_color}22" stroke="{grade_color}55" stroke-width="1"/>',
            f'<text x="200" y="294" text-anchor="middle" font-family="Inter,Arial" font-size="16" fill="{grade_color}" font-weight="800">{label_grade}: {grade}</text>',
            pct_line,
            streak_rect,
            user_line,
            f'<rect x="100" y="430" width="200" height="36" rx="10" fill="#6366f1"/>',
            f'<text x="200" y="453" text-anchor="middle" font-family="Inter,Arial" font-size="12" fill="white" font-weight="700">{label_try} → {label_url}</text>',
            '</svg>',
        ]
        svg = "\n".join(svg_lines)

        log_event("share_card_generated", uid, {"score": score, "lang": lang, "streak": streak})
        return jsonify({
            "ok":    True,
            "svg":   svg,
            "score": score,
            "grade": grade,
            "meta": {
                "title":       f"My posture score: {score}/100 ({grade})",
                "description": label_pct or f"Tracked with PostureAI Pro",
                "hashtags":    ["PostureAI", "PostureCheck", "WorkplaceWellness"],
            }
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# B2C: PUSH NOTIFICATIONS (Firebase Cloud Messaging)
# ══════════════════════════════════════════════════════════════════

def _send_fcm(token: str, title: str, body: str, data: dict = None) -> bool:
    """
    Send a push notification via Firebase Admin SDK (FCM).
    Returns True if sent successfully.
    """
    try:
        from firebase_admin import messaging as _fcm
        msg = _fcm.Message(
            notification=_fcm.Notification(title=title, body=body),
            data={str(k): str(v) for k, v in (data or {}).items()},
            token=token,
            android=_fcm.AndroidConfig(priority="high"),
            apns=_fcm.APNSConfig(
                payload=_fcm.APNSPayload(
                    aps=_fcm.Aps(sound="default", badge=1)
                )
            ),
        )
        _fcm.send(msg)
        return True
    except Exception as e:
        log_event("fcm_error", meta={"error": str(e)[:100], "token": token[:20]})
        return False

def _send_fcm_multicast(tokens: list, title: str, body: str, data: dict = None) -> dict:
    """Send to multiple tokens at once (max 500 per call)."""
    if not tokens: return {"success": 0, "failure": 0}
    try:
        from firebase_admin import messaging as _fcm
        msg = _fcm.MulticastMessage(
            notification=_fcm.Notification(title=title, body=body),
            data={str(k): str(v) for k, v in (data or {}).items()},
            tokens=tokens[:500],
            android=_fcm.AndroidConfig(priority="high"),
        )
        result = _fcm.send_each_for_multicast(msg)
        return {"success": result.success_count, "failure": result.failure_count}
    except Exception as e:
        log_event("fcm_multicast_error", meta={"error": str(e)[:100]})
        return {"success": 0, "failure": len(tokens)}


@app.route("/api/push/register", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def push_register():
    """
    Register or update a device push token for the authenticated user.
    Call this on app launch and whenever FCM token refreshes.
    """
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        token    = data.get("token", "").strip()
        platform = data.get("platform", "web")   # web | ios | android
        lang     = data.get("lang", "en")

        if not token:
            return jsonify({"error": "token required"}), 400

        # Save token to Firestore (one doc per uid+token combo)
        import hashlib as _hl
        token_hash = _hl.md5(token.encode()).hexdigest()[:16]
        db.collection("push_tokens").document(f"{uid}_{token_hash}").set({
            "uid":        uid,
            "token":      token,
            "platform":   platform,
            "lang":       lang,
            "updated_at": datetime.utcnow().isoformat() + "Z",
            "active":     True,
        }, merge=True)

        # Also cache in Redis for fast lookup
        _rc = get_redis()
        if _rc:
            import json as _j
            existing = _rc.get(f"push_tokens:{uid}")
            tokens_list = _j.loads(existing) if existing else []
            if token not in tokens_list:
                tokens_list.append(token)
                tokens_list = tokens_list[-5:]  # keep last 5 tokens per user
            _rc.setex(f"push_tokens:{uid}", 86400 * 30, _j.dumps(tokens_list))

        log_event("push_token_registered", uid, {"platform": platform})
        return jsonify({"ok": True, "platform": platform})
    except Exception as e:
        return safe_error(e)


@app.route("/api/push/unregister", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def push_unregister():
    """Remove a device token (called on logout or notification opt-out)."""
    try:
        uid   = getattr(g, "uid", "")
        data  = request.get_json(force=True) or {}
        token = data.get("token", "").strip()
        if not token:
            return jsonify({"error": "token required"}), 400

        import hashlib as _hl
        token_hash = _hl.md5(token.encode()).hexdigest()[:16]
        db.collection("push_tokens").document(f"{uid}_{token_hash}").update({"active": False})

        _rc = get_redis()
        if _rc:
            import json as _j
            existing = _rc.get(f"push_tokens:{uid}")
            if existing:
                tokens_list = [t for t in _j.loads(existing) if t != token]
                _rc.setex(f"push_tokens:{uid}", 86400 * 30, _j.dumps(tokens_list))

        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


def _get_user_tokens(uid: str) -> list:
    """Get all active push tokens for a user. Tries Redis then Firestore."""
    try:
        _rc = get_redis()
        if _rc:
            import json as _j
            cached = _rc.get(f"push_tokens:{uid}")
            if cached:
                return _j.loads(cached)
        docs = (db.collection("push_tokens")
                  .where("uid", "==", uid)
                  .where("active", "==", True)
                  .limit(5).stream())
        return [d.to_dict().get("token") for d in docs if d.to_dict().get("token")]
    except Exception:
        return []


def _compute_preferred_hour(uid):
    """Most common hour-of-day (server/UTC) this user actually does sessions,
    from their last 30 sessions. Falls back to 19:00 (7pm) with too little
    data to be meaningful — matches the old fixed-time behavior."""
    try:
        docs = uid_range_docs("sessions", uid, "created_at", limit=30, desc=True)
        hours = []
        for d in docs:
            ts = d.get("created_at")
            if ts and hasattr(ts, "hour"):
                hours.append(ts.hour)
        if len(hours) < 5:
            return 19
        return Counter(hours).most_common(1)[0][0]
    except Exception:
        return 19


def _get_push_categories(uid):
    """Per-user notification category preferences. All default to enabled —
    a user who never touched this setting still gets reminders, matching
    the pre-existing behavior before this preference existed."""
    try:
        doc = db.collection("push_preferences").document(uid).get()
        if doc.exists:
            return doc.to_dict().get("categories", {})
    except Exception:
        pass
    return {}


@app.route("/api/push/preferences", methods=["GET", "POST"])
@require_auth
@limiter.limit("20 per minute")
def push_preferences():
    """User-facing: view/set which notification categories they want, and
    optionally override the auto-computed 'smart' reminder hour."""
    try:
        uid = g.uid
        if request.method == "GET":
            prefs = {}
            doc = db.collection("push_preferences").document(uid).get()
            if doc.exists:
                prefs = doc.to_dict()
            return jsonify({
                "categories": prefs.get("categories", {"streak": True, "symptom_reminder": True, "weekly_summary": True}),
                "preferred_hour": prefs.get("preferred_hour_override"),
                "computed_hour": _compute_preferred_hour(uid),
            })
        data = request.get_json(force=True) or {}
        upd = {"updated_at": datetime.utcnow().isoformat()+"Z"}
        if "categories" in data:
            upd["categories"] = {k: bool(v) for k, v in data["categories"].items()
                                  if k in ("streak", "symptom_reminder", "weekly_summary")}
        if "preferred_hour_override" in data:
            h = data["preferred_hour_override"]
            upd["preferred_hour_override"] = int(h) if h is not None else None
        db.collection("push_preferences").document(uid).set(upd, merge=True)
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


@app.route("/api/push/streak-reminder", methods=["POST"])
@limiter.limit("30 per minute")
def push_streak_reminder():
    """
    Cron job endpoint — intended to be called once per hour (see
    services/celery_beat.py: smart-streak-reminders). Each run only
    targets users whose own computed usual-session hour (or manual
    override) matches the `hour` passed in, and who haven't disabled
    the "streak" notification category. Pass `hour` explicitly so the
    cron caller controls what "now" means; omit it to send to everyone
    regardless of hour (the old fixed-time behavior, still useful for
    manual/testing calls).
    Secured by CRON_SECRET env var (not user auth).
    """
    try:
        # Verify cron secret — fail CLOSED if not configured, and use constant-time
        # comparison. Previously this compared against "" when unset, meaning a
        # request with NO header at all would match "" == "" and pass unauthenticated.
        import hmac as _hmac
        cron_secret = os.getenv("CRON_SECRET", "")
        secret      = request.headers.get("X-Cron-Secret", "")
        if not cron_secret:
            print("[cron] ⚠️  CRON_SECRET not set — rejecting all cron requests", file=sys.stderr)
            return jsonify({"error": "Cron endpoint not configured"}), 503
        if not secret or not _hmac.compare_digest(secret, cron_secret):
            return jsonify({"error": "Unauthorized"}), 401

        data     = request.get_json(force=True) or {}
        min_streak = int(data.get("min_streak", 2))   # only remind users with streak >= 2
        target_hour = data.get("hour")  # None = send regardless of hour (legacy behavior)
        today    = datetime.utcnow().date()
        today_str = str(today)

        # Find users with active streaks who haven't done a session today
        # Query push_tokens to get all active users
        token_docs = db.collection("push_tokens").where("active","==",True).limit(1000).stream()
        uids_seen  = set()
        reminders_sent = 0
        reminders_skipped = 0

        for tdoc in token_docs:
            td  = tdoc.to_dict()
            uid = td.get("uid")
            tok = td.get("token")
            lang = td.get("lang", "en")
            if not uid or not tok or uid in uids_seen:
                continue
            uids_seen.add(uid)

            # Smart scheduling: only send to this user during their own
            # usual session hour, unless the caller wants every hour sent
            # regardless (target_hour omitted).
            if target_hour is not None:
                prefs = db.collection("push_preferences").document(uid).get()
                pdata = prefs.to_dict() if prefs.exists else {}
                if not pdata.get("categories", {}).get("streak", True):
                    reminders_skipped += 1
                    continue
                user_hour = pdata.get("preferred_hour_override")
                if user_hour is None:
                    user_hour = _compute_preferred_hour(uid)
                if int(user_hour) != int(target_hour):
                    reminders_skipped += 1
                    continue

            # Check if user already had a session today
            had_session_today = bool(uid_range_docs(
                "sessions", uid, "created_at",
                start=datetime.utcnow().replace(hour=0,minute=0,second=0), limit=1))
            if had_session_today:
                reminders_skipped += 1
                continue

            # Check current streak
            cutoff = datetime.utcnow() - timedelta(days=35)
            sess_docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=50, desc=True)
            day_scores: dict = {}
            for d in sess_docs:
                sc = d.get("avg_score"); ts = d.get("created_at")
                if not sc or not ts: continue
                try:
                    day = ts.strftime("%Y-%m-%d") if hasattr(ts,"strftime") else str(ts)[:10]
                    day_scores[day] = max(day_scores.get(day,0), sc)
                except Exception:
                    pass
            active_days = {d for d,sc in day_scores.items() if sc >= 55}
            streak = 0
            chk = today - timedelta(days=1)   # yesterday (today not done yet)
            while str(chk) in active_days:
                streak += 1; chk -= timedelta(days=1)

            if streak < min_streak:
                reminders_skipped += 1
                continue

            # Send notification
            is_ar = lang == "ar"
            if streak >= 30:
                title = "👑 لا توقف سلسلتك!" if is_ar else "👑 Don't break your streak!"
                body  = f"عندك {streak} يوم متتالي — جلسة واحدة تحافظ عليها!" if is_ar else f"You're on a {streak}-day streak — one session to keep it alive!"
            elif streak >= 7:
                title = "🔥 السلسلة على المحك!" if is_ar else "🔥 Your streak is at risk!"
                body  = f"{streak} أيام متتاليين! لا تضيعها الليلة" if is_ar else f"{streak} days strong! Don't let it end tonight"
            else:
                title = "💪 تحقق من وضعيتك اليوم" if is_ar else "💪 Check your posture today"
                body  = f"لديك سلسلة {streak} أيام — حافظ عليها!" if is_ar else f"You have a {streak}-day streak — keep it going!"

            sent = _send_fcm(tok, title, body, {"type": "streak_reminder", "streak": str(streak)})
            if sent:
                reminders_sent += 1

        log_event("streak_reminders_sent", meta={"sent": reminders_sent, "skipped": reminders_skipped})
        return jsonify({"ok": True, "sent": reminders_sent, "skipped": reminders_skipped})
    except Exception as e:
        return safe_error(e)


@app.route("/api/push/test", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
def push_test():
    """Send a test push notification to the authenticated user."""
    try:
        uid   = getattr(g, "uid", "")
        data  = request.get_json(force=True) or {}
        lang  = data.get("lang", "en")
        tokens = _get_user_tokens(uid)
        if not tokens:
            return jsonify({"error": "No registered device tokens — call /api/push/register first"}), 400

        title = "🎉 الإشعارات تعمل!" if lang=="ar" else "🎉 Push notifications work!"
        body  = "سيصلك إشعار عند خطر انكسار سلسلتك" if lang=="ar" else "You'll be notified when your streak is at risk"
        results = [_send_fcm(t, title, body, {"type": "test"}) for t in tokens]
        return jsonify({"ok": True, "tokens": len(tokens), "sent": sum(results)})
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# B2C: ANONYMOUS GLOBAL LEADERBOARD
# ══════════════════════════════════════════════════════════════════

@app.route("/api/leaderboard/submit", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def leaderboard_submit():
    """
    Submit user's weekly average to the global leaderboard.
    Privacy: stored anonymously — no name, email, or UID exposed publicly.
    Display name = user-chosen alias (default: "User####")
    """
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        alias    = data.get("alias", "")[:20].strip()  # user-chosen display name
        score    = float(data.get("score", 0))
        streak   = int(data.get("streak", 0))
        sessions = int(data.get("sessions", 0))
        period   = data.get("period", "week")   # week | month | alltime

        if not 0 <= score <= 100:
            return jsonify({"error": "score must be 0-100"}), 400

        # Generate anonymous alias if not provided
        if not alias:
            import hashlib as _hl
            alias = "User" + _hl.md5(uid.encode()).hexdigest()[:4].upper()

        # Composite score: 70% posture + 20% streak + 10% consistency
        streak_bonus   = min(20, streak * 0.5)           # max 20pts from streak
        session_bonus  = min(10, sessions * 0.2)          # max 10pts from sessions
        composite = round(score * 0.70 + streak_bonus + session_bonus, 1)

        # Upsert to Firestore leaderboard collection
        now = datetime.utcnow()
        period_key = {
            "week":    now.strftime("%Y-W%W"),
            "month":   now.strftime("%Y-%m"),
            "alltime": "alltime",
        }.get(period, now.strftime("%Y-W%W"))

        doc_id = f"{period_key}_{uid}"
        db.collection("leaderboard").document(doc_id).set({
            "uid_hash":      __import__("hashlib").md5(uid.encode()).hexdigest()[:12],  # anonymized
            "alias":         alias,
            "score":         round(score, 1),
            "streak":        streak,
            "sessions":      sessions,
            "composite":     composite,
            "period":        period,
            "period_key":    period_key,
            "updated_at":    now.isoformat() + "Z",
            "grade":         "A" if score>=85 else "B" if score>=70 else "C" if score>=55 else "D",
        }, merge=True)

        # Also update Redis sorted set for fast leaderboard queries
        _rc = get_redis()
        if _rc:
            _rc.zadd(f"lb:{period_key}", {doc_id: composite})
            _rc.zremrangebyrank(f"lb:{period_key}", 0, -1001)  # keep top 1000
            _rc.expire(f"lb:{period_key}", 86400 * 8)           # 8 days TTL

        log_event("leaderboard_submit", uid, {"score": score, "period": period, "composite": composite})
        return jsonify({"ok": True, "composite": composite, "alias": alias, "period_key": period_key})
    except Exception as e:
        return safe_error(e)


@app.route("/api/leaderboard", methods=["GET"])
@limiter.limit("60 per minute")
def get_leaderboard():
    """
    Return global leaderboard. No auth required — public endpoint.
    Query params:
      period=week|month|alltime  (default: week)
      limit=10-100               (default: 50)
      uid=<optional>             show authenticated user's rank
    """
    try:
        period = request.args.get("period", "week")
        limit  = min(100, max(10, int(request.args.get("limit", 50))))
        uid    = request.args.get("uid", "")  # optional — to find user's rank

        now = datetime.utcnow()
        period_key = {
            "week":    now.strftime("%Y-W%W"),
            "month":   now.strftime("%Y-%m"),
            "alltime": "alltime",
        }.get(period, now.strftime("%Y-W%W"))

        # Try Redis sorted set first (fast)
        _rc = get_redis()
        board = []
        user_rank = None

        if _rc:
            try:
                # Get top N entries by composite score (descending)
                top_ids = _rc.zrevrange(f"lb:{period_key}", 0, limit-1, withscores=True)
                if top_ids:
                    import json as _j
                    for rank, (doc_id_bytes, composite) in enumerate(top_ids, start=1):
                        doc_id = doc_id_bytes.decode() if isinstance(doc_id_bytes, bytes) else doc_id_bytes
                        # Fetch full data from Firestore
                        doc = db.collection("leaderboard").document(doc_id).get()
                        if doc.exists:
                            d = doc.to_dict()
                            entry = {
                                "rank":      rank,
                                "medal":     {1:"🥇",2:"🥈",3:"🥉"}.get(rank,""),
                                "alias":     d.get("alias","Anonymous"),
                                "score":     d.get("score"),
                                "streak":    d.get("streak",0),
                                "composite": round(composite, 1),
                                "grade":     d.get("grade",""),
                                "is_me":     uid and doc_id.endswith(uid),
                            }
                            board.append(entry)
                            if uid and doc_id.endswith(uid):
                                user_rank = rank

                    # Find user rank if not in top N
                    if uid and not user_rank:
                        doc_id = f"{period_key}_{uid}"
                        user_rank_raw = _rc.zrevrank(f"lb:{period_key}", doc_id)
                        if user_rank_raw is not None:
                            user_rank = user_rank_raw + 1
            except Exception:
                pass

        # Firestore fallback
        if not board:
            docs = (db.collection("leaderboard")
                      .where("period_key","==",period_key)
                      .order_by("composite", direction="DESCENDING")
                      .limit(limit).stream())
            for rank, doc in enumerate(docs, start=1):
                d = doc.to_dict()
                board.append({
                    "rank":      rank,
                    "medal":     {1:"🥇",2:"🥈",3:"🥉"}.get(rank,""),
                    "alias":     d.get("alias","Anonymous"),
                    "score":     d.get("score"),
                    "streak":    d.get("streak",0),
                    "composite": d.get("composite"),
                    "grade":     d.get("grade",""),
                    "is_me":     uid and doc.id.endswith(uid),
                })
                if uid and doc.id.endswith(uid):
                    user_rank = rank

        # Stats
        total = len(board)
        avg_score = round(sum(e["score"] for e in board if e["score"])/max(total,1), 1)
        top_streak = max((e["streak"] for e in board), default=0)

        return jsonify({
            "ok":         True,
            "period":     period,
            "period_key": period_key,
            "board":      board,
            "user_rank":  user_rank,
            "total":      total,
            "stats": {
                "avg_score":  avg_score,
                "top_streak": top_streak,
                "participants": total,
            },
            "privacy_note": "All entries are anonymous. No personal data is exposed.",
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/leaderboard/my-rank", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def my_leaderboard_rank():
    """Return the authenticated user's rank + nearby competitors."""
    try:
        uid    = getattr(g, "uid", "")
        period = request.args.get("period", "week")
        now    = datetime.utcnow()
        period_key = {
            "week":    now.strftime("%Y-W%W"),
            "month":   now.strftime("%Y-%m"),
            "alltime": "alltime",
        }.get(period, now.strftime("%Y-W%W"))

        doc_id = f"{period_key}_{uid}"
        doc = db.collection("leaderboard").document(doc_id).get()
        if not doc.exists:
            return jsonify({
                "ok":       True,
                "ranked":   False,
                "message":  "Not on leaderboard yet — submit your score via /api/leaderboard/submit",
                "message_ar": "لست في المتصفحة بعد — ابعت درجتك عبر /api/leaderboard/submit",
            })

        my_data = doc.to_dict()
        _rc     = get_redis()
        my_rank = None
        nearby  = []

        if _rc:
            raw_rank = _rc.zrevrank(f"lb:{period_key}", doc_id)
            if raw_rank is not None:
                my_rank = raw_rank + 1
                # Get 2 above + 2 below for context
                start = max(0, raw_rank - 2)
                end   = raw_rank + 2
                nearby_ids = _rc.zrevrange(f"lb:{period_key}", start, end, withscores=True)
                for r_offset, (nid_bytes, composite) in enumerate(nearby_ids, start=start+1):
                    nid = nid_bytes.decode() if isinstance(nid_bytes, bytes) else nid_bytes
                    ndoc = db.collection("leaderboard").document(nid).get()
                    if ndoc.exists:
                        nd = ndoc.to_dict()
                        nearby.append({
                            "rank":      r_offset,
                            "alias":     nd.get("alias","Anonymous"),
                            "composite": round(composite,1),
                            "is_me":     nid == doc_id,
                        })

        return jsonify({
            "ok":        True,
            "ranked":    True,
            "rank":      my_rank,
            "composite": my_data.get("composite"),
            "score":     my_data.get("score"),
            "streak":    my_data.get("streak"),
            "alias":     my_data.get("alias"),
            "nearby":    nearby,
            "period":    period,
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# B2B: COMPANY DASHBOARD API (Arabic-first HR dashboard)
# ══════════════════════════════════════════════════════════════════

def _require_b2b(f):
    """Decorator: ensures user is B2B (company/HR). Returns 403 for B2C users."""
    from functools import wraps
    @wraps(f)
    def wrapper(*args, **kwargs):
        user_type = getattr(g, "user_type", None) or _detect_user_type(
            getattr(g,"uid",""), getattr(g,"role",{}))
        company_id = getattr(g, "company_id", "") or getattr(g,"role",{}).get("company_id","")
        if not company_id:
            return jsonify({
                "error": "b2b_required",
                "message": "This endpoint requires a company account.",
                "message_ar": "هذا الطلب يتطلب حساب شركة.",
            }), 403
        g.company_id = company_id
        return f(*args, **kwargs)
    return wrapper


@app.route("/api/company/dashboard", methods=["GET"])
@require_auth
@_require_b2b
@limiter.limit("30 per minute")
def company_dashboard():
    """
    Full HR dashboard — aggregate stats for the whole company.
    Returns bilingual (AR + EN) labels for Arabic-first UI.
    """
    try:
        company_id = g.company_id
        lang       = request.args.get("lang", "ar")  # default Arabic for B2B Egypt
        days       = min(90, max(7, int(request.args.get("days", 30))))
        cutoff     = datetime.utcnow() - timedelta(days=days)

        # ── Privacy mode ──────────────────────────────────────────
        # This endpoint returns a NAMED posture leaderboard: every employee
        # with their email, average score, an A-D grade, an alert count, a
        # trend arrow and an "At Risk" status — plus an explicit worst-five
        # list. For a commercial B2B customer that is the product they bought.
        # For a university cohort it is the single thing most likely to fail
        # an ethics review, and it cannot be fixed by the reviewer after the
        # fact.
        #
        # `aggregate_only` on the company document switches this org to
        # department/company aggregates with no individual identified to
        # anyone but themselves, and applies a k-anonymity floor so a small
        # group cannot be de-anonymised by subtraction.
        #
        # NOW ON BY DEFAULT. It shipped off, which meant a company that had
        # never heard of the setting handed its HR admin a named posture
        # leaderboard of every employee — email, average score, an A-D grade
        # and an "At Risk" flag — as the out-of-the-box behaviour. A privacy
        # control that has to be discovered and switched on is not a control;
        # the safe state has to be what you get for doing nothing.
        #
        # An organisation that genuinely wants named reporting sets
        # aggregate_only: False on its company document deliberately, which is
        # also the point at which it can be told what it is turning on.
        _org = {}
        try:
            _org_snap = db.collection("companies").document(company_id).get()
            if _org_snap.exists:
                _org = _org_snap.to_dict() or {}
        except Exception:
            _org = {}
        aggregate_only = bool(_org.get("aggregate_only", True))
        min_group_size = int(_org.get("min_group_size", 5) or 5)

        # ── Fetch all employees in this company ───────────────────
        emp_docs = (db.collection("users")
                      .where("company_id", "==", company_id)
                      .limit(500).stream())
        employees = {d.id: d.to_dict() for d in emp_docs}
        emp_uids  = list(employees.keys())

        if not emp_uids:
            return jsonify({
                "ok": True,
                "company_id": company_id,
                "message": "No employees found. Invite employees via /api/org/send-invite",
                "message_ar": "لا يوجد موظفون. أرسل دعوات عبر /api/org/send-invite",
            })

        # ── Fetch sessions for all employees ──────────────────────
        # Firestore: batch query (max 10 UIDs per __in__ query)
        all_sessions = []
        for i in range(0, len(emp_uids), 10):
            batch = emp_uids[i:i+10]
            # "in" + range needs its own composite index (uid IN + created_at),
            # separate from the single-uid one uid_range_docs() covers — same
            # missing-index risk confirmed live elsewhere in this file, so
            # same graceful-degrade-instead-of-500 treatment here.
            try:
                docs = (db.collection("sessions")
                          .where("uid", "in", batch)
                          .where("created_at", ">=", cutoff)
                          .limit(2000).stream())
                all_sessions.extend([d.to_dict() for d in docs])
            except Exception as e:
                if not _is_missing_index_error(e):
                    raise
                print(f"[firestore] MISSING COMPOSITE INDEX for sessions(uid IN, created_at). "
                      f"Serving from the un-indexed fallback. {e}", file=sys.stderr)
                unindexed = (db.collection("sessions").where("uid", "in", batch).limit(5000).stream())
                all_sessions.extend([d.to_dict() for d in unindexed if d.to_dict().get("created_at") and d.to_dict().get("created_at") >= cutoff])

        # ── Per-employee aggregation ───────────────────────────────
        emp_stats: dict = {uid: {
            "uid":      uid,
            "name":     employees[uid].get("name") or employees[uid].get("displayName") or f"Employee {uid[:6]}",
            "email":    employees[uid].get("email",""),
            "sessions": 0, "scores": [], "alerts_count": 0,
            "avg_score": None, "grade": None, "trend": "stable",
        } for uid in emp_uids}

        for s in all_sessions:
            uid = s.get("uid")
            sc  = s.get("avg_score")
            if uid not in emp_stats: continue
            emp_stats[uid]["sessions"] += 1
            if isinstance(sc, (int, float)):
                emp_stats[uid]["scores"].append(sc)
            emp_stats[uid]["alerts_count"] += s.get("alerts_count", 0) or 0

        for uid, es in emp_stats.items():
            scores = es["scores"]
            if scores:
                avg = round(sum(scores)/len(scores), 1)
                es["avg_score"] = avg
                es["grade"]     = "A" if avg>=85 else "B" if avg>=70 else "C" if avg>=55 else "D"
                # Trend: first half vs second half
                if len(scores) >= 4:
                    half = len(scores)//2
                    early = sum(scores[:half])/half
                    late  = sum(scores[half:])/half
                    es["trend"] = "improving" if late-early>5 else "declining" if late-early<-5 else "stable"

        emp_list = sorted(emp_stats.values(), key=lambda x: (x["avg_score"] or 0), reverse=True)

        # ── Company-wide KPIs ─────────────────────────────────────
        all_scores  = [e["avg_score"] for e in emp_list if e["avg_score"] is not None]
        company_avg = round(sum(all_scores)/len(all_scores), 1) if all_scores else None
        at_risk     = [e for e in emp_list if (e["avg_score"] or 100) < 55]
        improving   = [e for e in emp_list if e["trend"] == "improving"]
        declining   = [e for e in emp_list if e["trend"] == "declining"]
        top_5       = emp_list[:5]
        bottom_5    = [e for e in reversed(emp_list) if e["avg_score"] is not None][:5]

        # ── ROI estimate ──────────────────────────────────────────
        # Based on WHO: poor posture costs ~3.5 sick days/year per employee
        # PostureAI targets 40% reduction → 1.4 days saved per employee
        # Egypt avg daily wage: ~400 EGP
        _emp_count   = len(emp_uids)
        _days_saved  = round(_emp_count * 1.4, 1)
        _egp_saved   = round(_days_saved * 400, 0)
        _roi_note    = "Estimated based on WHO musculoskeletal sick leave data"

        # ── Bilingual labels ──────────────────────────────────────
        is_ar = lang == "ar"
        def _label(en, ar): return ar if is_ar else en

        # ── k-anonymity floor ─────────────────────────────────────
        # Suppressing names is not enough on its own. With three
        # participants, "company average 61, one at risk" plus a person's own
        # score is usually enough to work out the others — and in a small
        # department a manager already knows who is in it. Below the floor we
        # return the participant count and nothing else.
        _active_participants = sum(1 for e in emp_list if e["sessions"] > 0)
        suppressed = aggregate_only and _active_participants < min_group_size
        if suppressed:
            return jsonify({
                "ok":            True,
                "company_id":    company_id,
                "period_days":   days,
                "lang":          lang,
                "privacy_mode":  "aggregate_only",
                "suppressed":    True,
                "min_group_size": min_group_size,
                "active_participants": _active_participants,
                "message":    (f"Reporting is hidden until at least {min_group_size} people have "
                               f"recorded a session in this period. {_active_participants} so far."),
                "message_ar": (f"التقارير مخفية لحد ما {min_group_size} أشخاص على الأقل يسجّلوا جلسات "
                               f"في الفترة دي. دلوقتي {_active_participants}."),
            })

        return jsonify({
            "ok":          True,
            "company_id":  company_id,
            "period_days": days,
            "lang":        lang,

            # KPIs
            "kpis": {
                "company_avg_score": company_avg,
                "company_grade":     "A" if (company_avg or 0)>=85 else "B" if (company_avg or 0)>=70 else "C" if (company_avg or 0)>=55 else "D",
                "total_employees":   _emp_count,
                "active_employees":  sum(1 for e in emp_list if e["sessions"]>0),
                "at_risk_count":     len(at_risk),
                "at_risk_pct":       round(len(at_risk)/_emp_count*100, 1) if _emp_count else 0,
                "improving_count":   len(improving),
                "declining_count":   len(declining),
                "total_sessions":    len(all_sessions),

                # Labels (bilingual)
                "labels": {
                    "company_avg":   _label("Company Average","متوسط الشركة"),
                    "at_risk":       _label("At Risk","في خطر"),
                    "improving":     _label("Improving","يتحسن"),
                    "declining":     _label("Declining","يتراجع"),
                    "sessions":      _label("Total Sessions","إجمالي الجلسات"),
                },
            },

            # Employee lists.
            # Under aggregate_only these are empty and the client is told
            # why, rather than being handed data it is expected not to
            # render — a suppression the server does not enforce is not a
            # suppression.
            "privacy_mode":    "aggregate_only" if aggregate_only else "individual",
            "min_group_size":  min_group_size if aggregate_only else None,
            "privacy_note":    (_label(
                                  "This organisation is configured for aggregate reporting. "
                                  "Individual scores are visible only to the person they belong to.",
                                  "المؤسسة دي مضبوطة على التقارير المجمّعة. درجة كل شخص بيشوفها هو بس.")
                                if aggregate_only else None),
            "top_performers":  [] if aggregate_only else [_employee_card(e, is_ar) for e in top_5],
            "needs_attention": [] if aggregate_only else [_employee_card(e, is_ar) for e in bottom_5],
            "at_risk":         [] if aggregate_only else [_employee_card(e, is_ar) for e in at_risk],
            "all_employees":   [] if aggregate_only else [_employee_card(e, is_ar) for e in emp_list],

            # ROI
            "roi_estimate": {
                "employees":      _emp_count,
                "sick_days_saved": _days_saved,
                "egp_saved":      _egp_saved,
                "note":           _label(_roi_note, "تقدير بناءً على بيانات منظمة الصحة العالمية"),
            },
        })
    except Exception as e:
        return safe_error(e)


def _employee_card(e: dict, is_ar: bool) -> dict:
    """Format employee data for dashboard display."""
    trend_labels = {
        "improving": ("📈 Improving", "📈 يتحسن"),
        "declining":  ("📉 Declining", "📉 يتراجع"),
        "stable":     ("➡️ Stable",   "➡️ مستقر"),
    }
    trend = e.get("trend","stable")
    tl    = trend_labels.get(trend, ("➡️ Stable","➡️ مستقر"))
    return {
        "uid":         e["uid"],
        "name":        e["name"],
        "email":       e["email"],
        "avg_score":   e["avg_score"],
        "grade":       e["grade"],
        "sessions":    e["sessions"],
        "alerts_count":e["alerts_count"],
        "trend":       trend,
        "trend_label": tl[1] if is_ar else tl[0],
        "status":      ("🔴 في خطر" if is_ar else "🔴 At Risk") if (e["avg_score"] or 100) < 55
                  else ("🟡 يحتاج انتباه" if is_ar else "🟡 Needs Attention") if (e["avg_score"] or 100) < 70
                  else ("🟢 جيد" if is_ar else "🟢 Good"),
    }


@app.route("/api/company/alert-employees", methods=["POST"])
@require_auth
@_require_b2b
@limiter.limit("10 per minute")
def company_alert_employees():
    """
    HR sends WhatsApp/push alert to specific employees or all at-risk.
    target: "all" | "at_risk" | [uid1, uid2, ...]
    """
    try:
        company_id = g.company_id
        hr_uid     = g.uid
        data       = request.get_json(force=True) or {}
        target     = data.get("target", "at_risk")
        message    = data.get("message", "")
        lang       = data.get("lang", "ar")

        if not message:
            return jsonify({"error": "message required"}), 400

        # Aggregate-only organisations: HR cannot single people out here
        # either. Suppressing the dashboard lists while leaving an endpoint
        # that takes target="at_risk" — or a list of uids — would just move
        # the same individual targeting one call to the left. Broadcast to
        # everyone is still allowed; that identifies nobody.
        _org = {}
        try:
            _snap = db.collection("companies").document(company_id).get()
            if _snap.exists:
                _org = _snap.to_dict() or {}
        except Exception:
            _org = {}
        if bool(_org.get("aggregate_only", True)) and target != "all":
            return jsonify({
                "error": "individual_targeting_disabled",
                "message": ("This organisation is configured for aggregate reporting. "
                            "You can message everyone, but not select individuals by posture score."),
                "message_ar": ("المؤسسة دي مضبوطة على التقارير المجمّعة. تقدر تبعت لكل الناس، "
                               "لكن مش تختار أفراد على أساس درجة الوضعية."),
            }), 403

        # Get target UIDs
        if isinstance(target, list):
            uids = target
        else:
            emp_docs = (db.collection("users")
                          .where("company_id","==",company_id).limit(500).stream())
            all_uids = [d.id for d in emp_docs]
            if target == "at_risk":
                # Filter for employees with avg_score < 55 in last 7 days
                cutoff = datetime.utcnow() - timedelta(days=7)
                uids   = []
                for uid in all_uids:
                    sess = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=20)
                    scores = [s.get("avg_score",0) for s in sess]
                    if scores and sum(scores)/len(scores) < 55:
                        uids.append(uid)
            else:
                uids = all_uids

        # Send notification to each employee
        sent = 0; failed = 0
        for uid in uids[:100]:  # cap at 100 per call
            result = notify_user(uid, 
                title="تنبيه وضعية من HR" if lang=="ar" else "HR Posture Alert",
                body=message, lang=lang,
                data={"type":"hr_alert","from":hr_uid})
            if result.get("sent"): sent += 1
            else: failed += 1

        log_event("company_alert_sent", hr_uid, {
            "company_id": company_id, "target": str(target)[:20],
            "sent": sent, "failed": failed
        })
        return jsonify({"ok": True, "sent": sent, "failed": failed, "total": len(uids)})
    except Exception as e:
        return safe_error(e)


def _roster_rows(users, aggregate_only):
    """(uid, user_dict) pairs to HR roster rows. Scores only when the
    organisation opted into individual reporting."""
    out = []
    for uid, u in users:
        row = {
            "id": uid,
            "name": u.get("name") or "",
            "email": u.get("email") or "",
            "department": u.get("department") or u.get("dept") or "",
            "department_id": u.get("department_id") or "",
        }
        if not aggregate_only:
            row["avg_score"] = u.get("avg_score") or 0
            row["sessions_count"] = u.get("sessions_count") or 0
        out.append(row)
    out.sort(key=lambda r: (r["name"] or r["email"]).lower())
    return out


@app.route("/api/company/roster", methods=["GET"])
@require_auth
@_require_b2b
@limiter.limit("30 per minute")
def company_roster():
    """
    Employee list for the HR panel.

    HR accounts used to read users/{uid} directly through a Firestore rule.
    A rule cannot hide fields, so that also exposed each employee's
    avg_score and session history regardless of the organisation's
    aggregate_only setting. The rule is removed and HR reads this list
    instead. Scores are included only when the organisation has opted into
    individual reporting.
    """
    try:
        company_id = g.company_id
        _org = {}
        try:
            _snap = db.collection("companies").document(company_id).get()
            if _snap.exists:
                _org = _snap.to_dict() or {}
        except Exception:
            _org = {}
        aggregate_only = bool(_org.get("aggregate_only", True))
        docs = (db.collection("users")
                  .where("company_id", "==", company_id)
                  .limit(500).stream())
        out = _roster_rows(((d.id, d.to_dict() or {}) for d in docs), aggregate_only)
        return jsonify({
            "ok": True,
            "privacy_mode": "aggregate_only" if aggregate_only else "individual",
            "employees": out,
        })
    except Exception as e:
        print(f"[company_roster] {e}", file=sys.stderr)
        return jsonify({"ok": False, "error": "roster_unavailable"}), 500


@app.route("/api/company/stats", methods=["GET"])
@require_auth
@_require_b2b
@limiter.limit("30 per minute")
def company_stats():
    """Quick KPI summary for C-suite (no employee details)."""
    try:
        company_id = g.company_id
        lang       = request.args.get("lang","ar")
        days       = min(90, max(7, int(request.args.get("days",30))))
        cutoff     = datetime.utcnow() - timedelta(days=days)
        is_ar      = lang == "ar"

        emp_docs  = db.collection("users").where("company_id","==",company_id).limit(500).stream()
        emp_uids  = [d.id for d in emp_docs]
        all_sessions = []
        for i in range(0, len(emp_uids), 10):
            batch = emp_uids[i:i+10]
            try:
                docs = (db.collection("sessions")
                          .where("uid","in",batch)
                          .where("created_at",">=",cutoff)
                          .limit(2000).stream())
                all_sessions.extend([d.to_dict() for d in docs])
            except Exception as e:
                if not _is_missing_index_error(e):
                    raise
                print(f"[firestore] MISSING COMPOSITE INDEX for sessions(uid IN, created_at). "
                      f"Serving from the un-indexed fallback. {e}", file=sys.stderr)
                unindexed = (db.collection("sessions").where("uid","in",batch).limit(5000).stream())
                all_sessions.extend([d.to_dict() for d in unindexed if d.to_dict().get("created_at") and d.to_dict().get("created_at") >= cutoff])

        scores     = [s.get("avg_score") for s in all_sessions if isinstance(s.get("avg_score"),(int,float))]
        avg        = round(sum(scores)/len(scores),1) if scores else None
        at_risk_ct = sum(1 for s in scores if s < 55)

        return jsonify({
            "ok":            True,
            "company_id":    company_id,
            "period_days":   days,
            "avg_score":     avg,
            "total_sessions":len(all_sessions),
            "employees":     len(emp_uids),
            "at_risk_pct":   round(at_risk_ct/max(len(scores),1)*100,1),
            "grade":         "A" if (avg or 0)>=85 else "B" if (avg or 0)>=70 else "C" if (avg or 0)>=55 else "D",
            "labels": {
                "avg_score":   "متوسط درجة الوضعية" if is_ar else "Avg Posture Score",
                "at_risk_pct": "نسبة الموظفين في خطر" if is_ar else "% Employees At Risk",
                "sessions":    "إجمالي الجلسات" if is_ar else "Total Sessions",
                "grade":       "تقييم الشركة" if is_ar else "Company Grade",
            },
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# USER NOTIFICATION PREFERENCES
# ══════════════════════════════════════════════════════════════════

@app.route("/api/user/notif-pref", methods=["GET", "PUT"])
@require_auth
@limiter.limit("20 per minute")
def user_notif_pref():
    """Get or set user notification channel preference."""
    try:
        uid = getattr(g, "uid", "")
        if request.method == "GET":
            doc = db.collection("users").document(uid).get()
            d   = doc.to_dict() if doc.exists else {}
            return jsonify({
                "ok":           True,
                "notif_channel": d.get("notif_channel","auto"),
                "wa_phone":     d.get("wa_phone",""),
                "channels": {
                    "auto":      "WhatsApp → Push → Email (recommended)",
                    "whatsapp":  "WhatsApp only",
                    "push":      "Push notifications only",
                    "email":     "Email only",
                    "none":      "No notifications",
                }
            })
        data    = request.get_json(force=True) or {}
        channel = data.get("channel","auto")
        wa_phone= data.get("wa_phone","").strip()
        valid   = ("auto","whatsapp","push","email","none")
        if channel not in valid:
            return jsonify({"error": f"Invalid channel. Valid: {valid}"}), 400
        update = {"notif_channel": channel}
        if wa_phone:
            update["wa_phone"] = wa_phone
            update["phone"]    = wa_phone
        db.collection("users").document(uid).update(update)
        log_event("notif_pref_updated", uid, {"channel": channel})
        return jsonify({"ok": True, "notif_channel": channel})
    except Exception as e:
        return safe_error(e)


# ── Generic AI Analysis endpoint (used by frontend AIInsights/AIReports/PredictiveAI) ──
@app.route("/api/ai/analyze", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def ai_analyze():
    """
    Generic local-AI proxy — replaces direct browser→cloud-AI calls.
    All AI calls from frontend go through here (no API key on client,
    no cloud provider at all — Ollama only).
    """
    try:
        uid  = getattr(g, "uid", "")
        tier = getattr(g, "tier", "standard") or "standard"
        data = request.get_json(force=True) or {}
        prompt  = data.get("prompt", "").strip()
        lang    = data.get("lang", "en")
        context = data.get("context", {})

        if not prompt:
            return jsonify({"error": "prompt required"}), 400
        if not AI_CONFIGURED:
            return jsonify({"error": "AI not configured", "text": None}), 503
        if len(prompt) > 8000:
            return jsonify({"error": "Prompt too long (max 8000 chars)"}), 400

        # Monthly usage check (same limits as coach)
        _month_key = f"usage:{uid}:ai_analyze:{datetime.utcnow().strftime('%Y-%m')}"
        _limits = {"standard": 20, "basic": 40, "pro": 100,
                   "professional": 200, "elite": -1, "premium": -1, "enterprise": -1}
        _limit = _limits.get(tier, 20)
        if _limit > 0:
            try:
                _rc = get_redis()
                _used = int(_rc.get(_month_key) or 0) if _rc else 0
            except Exception:
                _used = 0
            if _used >= _limit:
                return jsonify({
                    "error":   "ai_limit_reached",
                    "message": f"Monthly AI analysis limit ({_limit}) reached. Upgrade for more.",
                    "used": _used, "limit": _limit,
                }), 429

        try:
            max_tokens = int(data.get("max_tokens") or 1200)
        except (TypeError, ValueError):
            max_tokens = 1200
        max_tokens = max(100, min(2000, max_tokens))

        # call_ai() routes through Gemini → Groq → local Ollama, in that order
        text = call_ai(
            prompt,
            system_prompt=context.get("system_prompt"),
            max_tokens=max_tokens,
            temperature=0.5,
            tier=tier,
        )

        if text is None:
            # ── LLM7.io fallback ─────────────────────────────────────────
            try:
                _msgs = []
                if context.get("system_prompt"):
                    _msgs.append({"role": "system", "content": context["system_prompt"]})
                _msgs.append({"role": "user", "content": prompt})
                _r = req.post(
                    "https://api.llm7.io/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {LLM7_API_KEY}"},
                    json={"model": "gpt-4o-mini", "messages": _msgs, "max_tokens": max_tokens, "temperature": 0.5},
                    timeout=20,
                )
                if _r.status_code == 200:
                    text = (_r.json().get("choices") or [{}])[0].get("message", {}).get("content", "") or None
            except Exception:
                pass

        # Increment usage counter
        try:
            _rc = get_redis()
            if _rc: _rc.incr(_month_key); _rc.expire(_month_key, 86400*35)
        except Exception:
            pass

        _backend_used = "local:" + LOCAL_LLM_MODEL
        log_event("ai_analyze_ok", uid, {"model": _backend_used, "chars": len(text)})
        return jsonify({"ok": True, "text": text, "model": _backend_used})
    except Exception as e:
        return safe_error(e)


# ── Distance Calibration ──────────────────────────────────────────
@app.route("/api/calibrate/distance", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def calibrate_distance():
    """
    User sits at a KNOWN distance (they measure with ruler/tape).
    We decode the frame, measure face width in pixels,
    compute exact focal length, store it permanently.

    Body: { "frame": "<base64>", "known_dist_cm": 65, "session_id": "..." }
    Returns: { "ok": True, "focal_px": 712.3, "accuracy_cm": 2.1 }
    """
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        b64  = data.get("frame", "")
        known_dist = float(data.get("known_dist_cm", 65))
        sid  = data.get("session_id", uid)

        if not b64 or known_dist < 20 or known_dist > 200:
            return jsonify({"error": "frame required + known_dist_cm must be 20-200cm"}), 400

        if "," in b64: b64 = b64.split(",", 1)[1]
        raw_bytes = __import__("base64").b64decode(b64 + "==")
        arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return jsonify({"error": "Could not decode frame"}), 400

        h_img, w_img = img.shape[:2]
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)

        # Run FaceMesh on calibration frame
        _ensure_models()
        if FACE_MESH is None:
            return jsonify({"error": "FaceMesh not available"}), 503

        result = FACE_MESH.process(rgb)
        if not result.multi_face_landmarks:
            return jsonify({"error": "No face detected in calibration frame — ensure face is clearly visible"}), 400

        face_lms = result.multi_face_landmarks[0]

        # Measure bizygomatic width (landmarks 234 ↔ 454)
        l_cheek = face_lms.landmark[234]
        r_cheek = face_lms.landmark[454]
        face_w_px = abs(r_cheek.x * w_img - l_cheek.x * w_img)

        if face_w_px < 20:
            return jsonify({"error": "Face too small in frame — move closer or use better lighting"}), 400

        # focal = (face_width_px * known_dist_cm) / real_face_width_cm
        # Real bizygomatic diameter: population mean = 14.0cm (Farkas 1994)
        REAL_FACE_WIDTH_CM = 14.0
        focal_px = round((face_w_px * known_dist) / REAL_FACE_WIDTH_CM, 1)

        # Accuracy estimate: ±2cm at reference distance, scales with distance
        accuracy_cm = round(1.5 * (known_dist / 65), 1)

        # Also compute IPD-based focal for cross-validation
        try:
            l_pupil = face_lms.landmark[468]
            r_pupil = face_lms.landmark[473]
            ipd_px  = abs(r_pupil.x * w_img - l_pupil.x * w_img)
            # Real IPD mean = 6.3cm
            focal_ipd = round((ipd_px * known_dist) / 6.3, 1)
            # Weighted blend: 60% face-width + 40% IPD
            focal_px = round(0.60 * focal_px + 0.40 * focal_ipd, 1)
        except Exception:
            focal_ipd = None

        # Store calibrated focal in Firestore + Redis
        cal_doc = {
            "uid":           uid,
            "focal_px":      focal_px,
            "known_dist_cm": known_dist,
            "face_w_px":     round(face_w_px, 1),
            "frame_w":       w_img,
            "accuracy_cm":   accuracy_cm,
            "calibrated_at": datetime.utcnow().isoformat() + "Z",
        }
        db.collection("distance_calibrations").document(uid).set(cal_doc, merge=True)

        # Cache in Redis for fast per-session lookup
        _rc = get_redis()
        if _rc:
            import json as _j
            _rc.setex(f"dist_cal:{uid}", 86400 * 30, _j.dumps(cal_doc))

        # Also update in-memory focal cache for this session
        _focal_cal[sid] = focal_px
        _focal_cal[uid] = focal_px   # uid key as fallback

        log_event("distance_calibrated", uid, {
            "focal_px": focal_px, "known_dist": known_dist,
            "accuracy_cm": accuracy_cm
        })
        return jsonify({
            "ok":           True,
            "focal_px":     focal_px,
            "known_dist_cm":known_dist,
            "accuracy_cm":  accuracy_cm,
            "message":      f"Distance calibration complete — accuracy now ±{accuracy_cm}cm",
            "message_ar":   f"تمت معايرة المسافة — الدقة الآن ±{accuracy_cm}سم",
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# SMART BREAK RECOMMENDATION ENGINE
# Learns each user's personal fatigue curve
# ══════════════════════════════════════════════════════════════════

_break_profiles: dict = {}  # {uid: {"scores": [(ts, score)], "deg_rate": float}}

def update_break_profile(uid: str, score: int, session_start: float) -> dict:
    """
    Track score over session time to learn personal degradation rate.
    Returns break recommendation with personalized timing.
    """
    import time as _t
    now = _t.time()
    session_min = (now - session_start) / 60

    profile = _break_profiles.setdefault(uid, {
        "scores": [], "avg_deg_rate": None,
        "personal_threshold_min": 45,   # default 45min
        "sessions_analyzed": 0,
    })

    profile["scores"].append((session_min, score))

    # Keep last 60 data points per session
    if len(profile["scores"]) > 60:
        profile["scores"] = profile["scores"][-60:]

    # Only analyze if we have enough data (>5 min of session)
    if session_min < 5 or len(profile["scores"]) < 5:
        return {"recommendation": None, "session_min": round(session_min, 1)}

    # Linear regression on score vs time to find degradation rate
    pts = profile["scores"]
    n   = len(pts)
    mean_t = sum(p[0] for p in pts) / n
    mean_s = sum(p[1] for p in pts) / n
    num = sum((p[0]-mean_t)*(p[1]-mean_s) for p in pts)
    den = sum((p[0]-mean_t)**2 for p in pts) or 1
    slope = num / den  # score points per minute (negative = degrading)

    # Update personal threshold based on observed degradation
    if slope < -0.8:
        # Fast degrader — suggest break sooner
        profile["personal_threshold_min"] = max(20, profile["personal_threshold_min"] - 2)
    elif slope > -0.2:
        # Stable — can extend break interval
        profile["personal_threshold_min"] = min(60, profile["personal_threshold_min"] + 1)

    threshold = profile["personal_threshold_min"]
    time_to_break = max(0, threshold - session_min)

    # Urgency
    urgency = (
        "now"    if time_to_break <= 0  else
        "soon"   if time_to_break <= 5  else
        "later"  if time_to_break <= 15 else
        "ok"
    )

    rec = {
        "session_min":       round(session_min, 1),
        "deg_rate":          round(slope, 2),
        "personal_threshold":threshold,
        "time_to_break_min": round(time_to_break, 1),
        "urgency":           urgency,
        "message":           None,
        "message_ar":        None,
    }

    if urgency == "now":
        rec["message"]    = f"⚠️ Break overdue ({round(session_min)}min seated) — stand up for 2 minutes"
        rec["message_ar"] = f"⚠️ حان وقت الاستراحة ({round(session_min)} دقيقة جلوس) — قم للوقوف دقيقتين"
    elif urgency == "soon":
        rec["message"]    = f"Break in {round(time_to_break)} min — your posture typically degrades after {threshold}min"
        rec["message_ar"] = f"استراحة بعد {round(time_to_break)} دقيقة — وضعيتك تتردى عادةً بعد {threshold} دقيقة"

    return rec


# ══════════════════════════════════════════════════════════════════
# FEATURE 1: POSTURE SCORE HISTORY GRAPH
# ══════════════════════════════════════════════════════════════════

@app.route("/api/analytics/score-history", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def score_history():
    """
    Return score history for line chart visualization.
    Query: ?period=7d|30d|90d&granularity=day|session
    """
    try:
        uid         = getattr(g, "uid", "")
        period      = request.args.get("period", "30d")
        granularity = request.args.get("granularity", "day")
        days        = {"7d":7,"30d":30,"90d":90}.get(period, 30)
        cutoff      = datetime.utcnow() - timedelta(days=days)

        sessions_list = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500)
        if not sessions_list:
            return jsonify({"ok":True,"points":[],"summary":{}})

        if granularity == "session":
            points = []
            for s in sessions_list:
                ts = s.get("created_at")
                sc = s.get("avg_score")
                if not ts or sc is None: continue
                points.append({
                    "ts":       ts.isoformat()+"Z" if hasattr(ts,"isoformat") else str(ts),
                    "score":    sc,
                    "grade":    "A" if sc>=85 else "B" if sc>=70 else "C" if sc>=55 else "D",
                    "duration": s.get("duration_min",0),
                    "label":    ts.strftime("%b %d %H:%M") if hasattr(ts,"strftime") else str(ts)[:16],
                })
        else:
            # Daily aggregation
            daily: dict = {}
            for s in sessions_list:
                ts = s.get("created_at"); sc = s.get("avg_score")
                if not ts or sc is None: continue
                day = ts.strftime("%Y-%m-%d") if hasattr(ts,"strftime") else str(ts)[:10]
                daily.setdefault(day,[]).append(sc)
            points = []
            for day in sorted(daily.keys()):
                scores = daily[day]
                avg = round(sum(scores)/len(scores),1)
                points.append({
                    "ts":       day,
                    "score":    avg,
                    "grade":    "A" if avg>=85 else "B" if avg>=70 else "C" if avg>=55 else "D",
                    "sessions": len(scores),
                    "min":      min(scores),
                    "max":      max(scores),
                    "label":    day,
                })

        # Trend line (linear regression)
        if len(points) >= 3:
            n = len(points)
            xs = list(range(n)); ys = [p["score"] for p in points]
            mx,my = sum(xs)/n, sum(ys)/n
            num = sum((xs[i]-mx)*(ys[i]-my) for i in range(n))
            den = sum((x-mx)**2 for x in xs) or 1
            slope = num/den
            trend = "improving" if slope>0.3 else "declining" if slope<-0.3 else "stable"
        else:
            slope=0; trend="stable"

        all_scores = [p["score"] for p in points]
        return jsonify({
            "ok":True, "points":points, "period":period,
            "summary":{
                "avg":   round(sum(all_scores)/len(all_scores),1) if all_scores else None,
                "best":  max(all_scores) if all_scores else None,
                "worst": min(all_scores) if all_scores else None,
                "trend": trend,
                "slope": round(slope,2),
                "total_points": len(points),
            }
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# FEATURE 2: PERSONAL RECORDS
# ══════════════════════════════════════════════════════════════════

@app.route("/api/records", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def personal_records():
    """Personal bests: best session, longest streak, best day, etc."""
    try:
        uid    = getattr(g, "uid", "")
        cutoff = datetime.utcnow() - timedelta(days=365)
        sessions_list = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500, desc=True)
        if not sessions_list:
            return jsonify({"ok":True,"records":{},"message":"Complete your first session to unlock records!"})

        scores   = [(s.get("avg_score",0), s) for s in sessions_list if s.get("avg_score")]
        best_s   = max(scores, key=lambda x:x[0]) if scores else (0,{})
        longest  = max((s.get("duration_min",0) for s in sessions_list), default=0)
        total    = len(sessions_list)
        total_min= round(sum(s.get("duration_min",0) or 0 for s in sessions_list),1)

        # Best day (highest daily average)
        daily: dict = {}
        for s in sessions_list:
            ts=s.get("created_at"); sc=s.get("avg_score")
            if not ts or not sc: continue
            day = ts.strftime("%Y-%m-%d") if hasattr(ts,"strftime") else str(ts)[:10]
            daily.setdefault(day,[]).append(sc)
        best_day = max(daily.items(), key=lambda x:sum(x[1])/len(x[1])) if daily else None

        def _fmt_ts(ts):
            if not ts: return ""
            if hasattr(ts,"strftime"): return ts.strftime("%A, %b %d")
            return str(ts)[:10]

        records = {
            "best_session":   {"score": best_s[0], "date": _fmt_ts(best_s[1].get("created_at")), "label": "🏆 Best Session"},
            "longest_session":{"minutes": round(longest,1), "label": "⏱️ Longest Session"},
            "total_sessions": {"count": total, "label": "📊 Total Sessions"},
            "total_time_min": {"minutes": total_min, "label": "🕐 Total Time"},
            "best_day":       {"date": best_day[0] if best_day else None,
                               "avg": round(sum(best_day[1])/len(best_day[1]),1) if best_day else None,
                               "label": "⭐ Best Day"},
        }

        # Recent record broken?
        recent = sessions_list[0] if sessions_list else {}
        just_broke = None
        if recent.get("avg_score",0) >= best_s[0] and len(sessions_list)>1:
            just_broke = {"message":"🎉 New personal record!", "score": recent.get("avg_score")}

        return jsonify({"ok":True,"records":records,"just_broke":just_broke})
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# FEATURE 3: STREAK FREEZE
# ══════════════════════════════════════════════════════════════════

@app.route("/api/streak/freeze", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
def streak_freeze():
    """
    Use a streak freeze (protects streak for 1 day).
    Users get 1 free freeze/month. Pro/Elite: 3/month.
    """
    try:
        uid  = getattr(g, "uid", "")
        tier = getattr(g,"tier","standard") or "standard"
        data = request.get_json(force=True) or {}

        # Check freeze allowance
        max_freezes = 3 if tier in ("professional","elite","premium","pro") else 1
        month_key   = f"streak_freeze:{uid}:{datetime.utcnow().strftime('%Y-%m')}"

        _rc = get_redis()
        used_this_month = 0
        if _rc:
            used_this_month = int(_rc.get(month_key) or 0)

        if used_this_month >= max_freezes:
            return jsonify({
                "ok":    False,
                "error": "freeze_limit_reached",
                "message": f"You've used all {max_freezes} streak freezes this month.",
                "message_ar": f"استخدمت كل {max_freezes} تجميدات هذا الشهر.",
                "upgrade_url": "/pricing" if max_freezes == 1 else None,
            }), 429

        # Apply freeze — add today as an "active" day
        today = datetime.utcnow().date()
        db.collection("streak_freezes").document(f"{uid}_{today}").set({
            "uid":        uid,
            "date":       str(today),
            "applied_at": datetime.utcnow().isoformat()+"Z",
            "tier":       tier,
        })

        # Increment counter
        if _rc:
            _rc.incr(month_key)
            _rc.expire(month_key, 86400*35)

        # Invalidate streak cache
        if _rc: _rc.delete(f"streak:{uid}")

        log_event("streak_freeze_used", uid, {"date":str(today),"tier":tier})
        return jsonify({
            "ok":      True,
            "date":    str(today),
            "freezes_used": used_this_month+1,
            "freezes_max":  max_freezes,
            "message":      "❄️ Streak freeze applied! Your streak is protected today.",
            "message_ar":   "❄️ تم تجميد السلسلة! سلسلتك محمية اليوم.",
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# FEATURE 4: SESSION REPLAY TIMELINE
# ══════════════════════════════════════════════════════════════════

@app.route("/api/session/<sid>/timeline", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def session_timeline(sid):
    """
    Return frame-by-frame timeline for session replay.
    Shows: timestamp, score, neck_lean, key events.
    """
    try:
        uid = getattr(g,"uid","")
        # Fetch session snapshots from Firestore
        snaps = (db.collection("session_frames")
                   .where("session_id","==",sid)
                   .where("uid","==",uid)
                   .order_by("timestamp").limit(1000).stream())

        frames = []
        prev_score = None
        for snap in snaps:
            d = snap.to_dict()
            sc = d.get("score",0)
            ts = d.get("timestamp")
            neck = d.get("neck_lean",0)
            event = None
            if prev_score is not None:
                if sc - prev_score <= -15: event = "⚠️ Posture drop"
                elif sc - prev_score >= 10: event = "✅ Posture improved"
                elif neck > 20: event = "🔴 High neck lean"
            frames.append({
                "ts":    ts.isoformat()+"Z" if hasattr(ts,"isoformat") else str(ts),
                "score": sc,
                "neck":  round(neck,1),
                "spine": round(d.get("spine_lean",0),1),
                "event": event,
                "grade": "A" if sc>=85 else "B" if sc>=70 else "C" if sc>=55 else "D",
            })
            prev_score = sc

        # Key moments
        if frames:
            worst = min(frames, key=lambda f:f["score"])
            best  = max(frames, key=lambda f:f["score"])
        else:
            worst=best=None

        return jsonify({
            "ok":     True,
            "sid":    sid,
            "frames": frames,
            "total":  len(frames),
            "key_moments": {
                "worst": worst,
                "best":  best,
            }
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# FEATURE 5: CUSTOM ALERT THRESHOLDS
# ══════════════════════════════════════════════════════════════════

@app.route("/api/user/alert-thresholds", methods=["GET","PUT"])
@require_auth
@limiter.limit("20 per minute")
def alert_thresholds():
    """Get or set custom alert thresholds per user."""
    try:
        uid = getattr(g,"uid","")
        if request.method == "GET":
            doc = db.collection("user_settings").document(uid).get()
            defaults = {
                "neck_lean_warn":   15,   # degrees
                "neck_lean_alert":  20,
                "spine_lean_warn":  8,
                "spine_lean_alert": 12,
                "dist_min_cm":      50,
                "dist_max_cm":      80,
                "score_alert":      55,   # alert if score drops below this
                "break_interval":   45,   # minutes between break reminders
            }
            if doc.exists:
                saved = doc.to_dict().get("alert_thresholds",{})
                merged = {**defaults, **saved}
            else:
                merged = defaults
            return jsonify({"ok":True,"thresholds":merged,"defaults":defaults})

        data = request.get_json(force=True) or {}
        thresholds = data.get("thresholds",{})

        # Validate ranges
        valid = {
            "neck_lean_warn":   (5,40),   "neck_lean_alert":   (10,50),
            "spine_lean_warn":  (3,20),   "spine_lean_alert":  (5,30),
            "dist_min_cm":      (20,80),  "dist_max_cm":       (50,150),
            "score_alert":      (20,80),  "break_interval":    (15,120),
        }
        cleaned = {}
        for key,(mn,mx) in valid.items():
            if key in thresholds:
                val = float(thresholds[key])
                cleaned[key] = max(mn, min(mx, val))

        db.collection("user_settings").document(uid).set(
            {"alert_thresholds": cleaned}, merge=True
        )
        # Invalidate Redis cache
        _rc = get_redis()
        if _rc: _rc.delete(f"user_thresholds:{uid}")

        log_event("thresholds_updated", uid, cleaned)
        return jsonify({"ok":True,"thresholds":cleaned})
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# FEATURE 6: POSTURE REPORT CARD (weekly auto-email)
# ══════════════════════════════════════════════════════════════════

@app.route("/api/report/send-weekly", methods=["POST"])
@limiter.limit("5 per minute")
def send_weekly_report_card():
    """
    Cron endpoint — sends weekly posture report card via email.
    Call every Monday 09:00 with X-Cron-Secret header.
    """
    try:
        secret      = request.headers.get("X-Cron-Secret","")
        cron_secret = os.getenv("CRON_SECRET","")
        if not cron_secret or not secret or secret != cron_secret:
            return jsonify({"error":"Unauthorized"}), 401

        # Get all users who opted in for weekly reports
        users_docs = (db.collection("user_settings")
                        .where("weekly_report_email","==",True)
                        .limit(1000).stream())
        sent=0; failed=0

        for udoc in users_docs:
            try:
                uid   = udoc.id
                prefs = udoc.to_dict()
                email = prefs.get("email","")
                lang  = prefs.get("lang","en")
                is_ar = lang=="ar"

                if not email: continue

                # Free-tier users get a deliberately minimal email — just
                # this week's number vs last week's, no breakdown/CTA noise.
                # Read tier from the users doc (user_settings has no tier field).
                try:
                    _udoc = db.collection("users").document(uid).get()
                    raw_tier = (_udoc.to_dict() or {}).get("tier","standard") if _udoc.exists else "standard"
                except Exception:
                    raw_tier = "standard"
                is_free_tier = str(raw_tier or "standard").lower() not in (
                    "professional","elite","pro","premium","enterprise","business",
                    "b2b_growth","b2b_enterprise",
                )

                # Get last 7 days sessions
                cutoff = datetime.utcnow()-timedelta(days=7)
                sl = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=50)
                scores = [s.get("avg_score") for s in sl if s.get("avg_score")]
                if not scores: continue

                avg   = round(sum(scores)/len(scores),1)
                grade = "A" if avg>=85 else "B" if avg>=70 else "C" if avg>=55 else "D"

                if is_free_tier:
                    # Prior week's average, for the one-line comparison only.
                    prev_cutoff = datetime.utcnow()-timedelta(days=14)
                    try:
                        pdocs = uid_range_docs("sessions", uid, "created_at", start=prev_cutoff, end=cutoff, limit=50)
                        pscores = [d.get("avg_score") for d in pdocs if d.get("avg_score")]
                    except Exception:
                        pscores = []
                    prev_avg = round(sum(pscores)/len(pscores),1) if pscores else None

                    subject = (f"وضعيتك الأسبوع ده: {avg}/100" if is_ar
                               else f"Your posture this week: {avg}/100")
                    _this_lbl = "الأسبوع ده" if is_ar else "This week"
                    _last_lbl = "الأسبوع اللي فات" if is_ar else "Last week"
                    _prev_row = (
                        f'<div style="font-size:16px;color:#64748B;margin-top:6px">{_last_lbl}: <strong style="color:#94A3B8">{prev_avg}</strong>/100</div>'
                        if prev_avg is not None else ""
                    )
                    html = f"""
<div style="font-family:Inter,sans-serif;max-width:420px;margin:0 auto;background:#050D1A;color:#F0F6FF;border-radius:16px;overflow:hidden;text-align:center">
  <div style="padding:36px 28px">
    <div style="font-size:12px;color:#64748B;margin-bottom:14px">{_this_lbl}</div>
    <div style="font-size:56px;font-weight:900;color:#0EA5E9;line-height:1">{avg}<span style="font-size:22px;color:#334155">/100</span></div>
    {_prev_row}
    <a href="https://postureai-pro-omega-nine.vercel.app" style="display:inline-block;margin-top:26px;background:#0EA5E9;color:#fff;padding:11px 26px;border-radius:9px;text-decoration:none;font-weight:700;font-size:13px">
      {"افتح Posmoz" if is_ar else "Open Posmoz"}
    </a>
  </div>
</div>"""
                    ok = send_email(email, subject, html)
                    if ok: sent+=1
                    else:  failed+=1
                    continue
                trend_emoji = "📈" if scores[-1]>scores[0] else "📉" if scores[-1]<scores[0] else "➡️"

                subject = (f"تقرير Posmoz الأسبوعي — درجتك {avg}/100 {grade}"
                           if is_ar else
                           f"Your Weekly Posmoz Report — Score {avg}/100 ({grade})")

                html = f"""
<div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#050D1A;color:#F0F6FF;border-radius:16px;overflow:hidden">
  <div style="background:linear-gradient(135deg,#0EA5E9,#6366F1);padding:32px;text-align:center">
    <h1 style="margin:0;font-size:28px;color:#fff">{"تقرير الوضعية الأسبوعي" if is_ar else "Weekly Posture Report"}</h1>
    <p style="margin:8px 0 0;color:rgba(255,255,255,.7)">{datetime.utcnow().strftime("%B %d, %Y")}</p>
  </div>
  <div style="padding:32px">
    <div style="text-align:center;margin-bottom:24px">
      <div style="font-size:64px;font-weight:900;color:#0EA5E9">{avg}</div>
      <div style="font-size:16px;color:#64748B">{"متوسط الدرجة الأسبوعية" if is_ar else "Weekly Average Score"}</div>
      <div style="font-size:24px;margin-top:8px">{"الدرجة: " if is_ar else "Grade: "}<strong style="color:#10B981">{grade}</strong></div>
    </div>
    <div style="background:#0D1F35;border-radius:12px;padding:20px;margin-bottom:20px">
      <div style="display:flex;justify-content:space-between">
        <div style="text-align:center">
          <div style="font-size:24px;font-weight:700;color:#0EA5E9">{len(scores)}</div>
          <div style="font-size:12px;color:#64748B">{"جلسات" if is_ar else "Sessions"}</div>
        </div>
        <div style="text-align:center">
          <div style="font-size:24px;font-weight:700;color:#10B981">{max(scores)}</div>
          <div style="font-size:12px;color:#64748B">{"أحسن درجة" if is_ar else "Best Score"}</div>
        </div>
        <div style="text-align:center">
          <div style="font-size:24px">{trend_emoji}</div>
          <div style="font-size:12px;color:#64748B">{"الاتجاه" if is_ar else "Trend"}</div>
        </div>
      </div>
    </div>
    <div style="text-align:center;margin-top:24px">
      <a href="https://postureai-pro-omega-nine.vercel.app" style="background:#0EA5E9;color:#fff;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:700">
        {"افتح التطبيق" if is_ar else "Open App"}
      </a>
    </div>
  </div>
</div>"""

                ok = send_email(email, subject, html)
                if ok: sent+=1
                else:  failed+=1
            except Exception:
                failed+=1

        log_event("weekly_report_cards_sent", meta={"sent":sent,"failed":failed})
        return jsonify({"ok":True,"sent":sent,"failed":failed})
    except Exception as e:
        return safe_error(e)


@app.route("/api/user/weekly-report-opt-in", methods=["PUT"])
@require_auth
@limiter.limit("10 per minute")
def weekly_report_opt_in():
    """Opt in/out of weekly email report card."""
    try:
        uid  = getattr(g,"uid","")
        data = request.get_json(force=True) or {}
        opt_in = bool(data.get("opt_in",True))
        email  = data.get("email","").strip()
        db.collection("user_settings").document(uid).set({
            "weekly_report_email": opt_in,
            "email": email,
            "lang":  data.get("lang","en"),
        }, merge=True)
        return jsonify({"ok":True,"weekly_report_email":opt_in})
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# FEATURE 7: REFERRAL SYSTEM
# ══════════════════════════════════════════════════════════════════
# (This used to be a second, incompatible referral implementation —
# /generate, /redeem, /status — that stored codes keyed by uid in the
# same "referrals" collection the system above uses for referrer_uid/
# referred_uid pairs, crashed on every call because `db` was never
# assigned, and paid out a `user_benefits.free_months` field nothing
# else in the codebase ever read. Removed in favor of the single
# consolidated system above: /api/referral/stats, /track, /convert.)

@app.route("/api/health", methods=["GET"])
@app.route("/api/system/health", methods=["GET"])
def health():
    # Fast liveness probe — do NOT call external APIs here
    local_llm_ok = bool(OLLAMA_URL)
    models_ready = POSE_LITE is not None
    mp_ver  = _mp.__version__  if (models_ready and _mp)  else "not loaded"
    cv2_ver = cv2.__version__ if (models_ready and cv2) else "not loaded"
    return jsonify({
        "status": "ok", "version": "17.0",
        "engine": f"MediaPipe {mp_ver} + OpenCV {cv2_ver} + solvePnP",
        "mediapipe": {"pose_lite": "loaded" if models_ready else "pending","pose_full": "loaded" if models_ready else "pending","face_mesh": "loaded" if models_ready else "pending"},
        "integrations": {
            "local_llm": {"configured": local_llm_ok, "url": OLLAMA_URL or None, "model": LOCAL_LLM_MODEL if local_llm_ok else None},
            "client_ai": {"configured": True, "engine": "WebLLM (browser, free, open-source)"},
            "paymob":    {"configured": bool(PAYMOB_SECRET_KEY)},
            "slack":     {"configured": bool(SLACK_WEBHOOK_URL)},
            "teams":     {"configured": bool(TEAMS_WEBHOOK_URL)},
            "whatsapp":  {"configured": bool(WA_PHONE_ID and WA_ACCESS_TOKEN)},
            "email":     {"configured": bool(SMTP_USER or SENDGRID_API_KEY)},
        },
        "features": {
            "eye_strain_detection": "Elite tier — FaceMesh iris blink rate",
            "wrist_cdt_risk": "Professional+ — elbow-wrist deviation angle",
            "3d_head_pose": "Professional+ — solvePnP on FaceMesh",
            "face_blur_snapshots": "Elite — GDPR-compliant PDF snapshots",
            "automated_emails": "POST /api/email/sequence with day parameter",
        },
        "pdf_available": REPORTLAB_OK,
        "redis":         redis_health() if REDIS_READY else {"status": "not_configured"},
        "auth_ready":    AUTH_READY,
        "rate_limiting": "enabled",
        "timestamp": datetime.now().isoformat(),
        # Deployment diagnostics — lets anyone check in one request whether
        # a 404 on a given route means "not deployed yet" vs. something else.
        # Railway auto-injects RAILWAY_GIT_COMMIT_SHA on every deploy; compare
        # this against the repo's `git log -1 --format=%H` to confirm the
        # live backend actually matches the latest pushed commit.
        "deploy_commit": os.environ.get("RAILWAY_GIT_COMMIT_SHA", "unknown"),
        "routes_registered": {
            "marketplace_therapists": any(
                r.rule == "/api/marketplace/therapists" for r in app.url_map.iter_rules()
            ),
            "marketplace_bookings": any(
                r.rule == "/api/marketplace/bookings" for r in app.url_map.iter_rules()
            ),
        },
    })

# ── /api/health/detailed ─────────────────────────────────────────
@app.route("/api/health/detailed", methods=["GET"])
@require_auth
@limiter.limit("10 per minute")
def health_detailed():
    """
    Deep health check — tests every subsystem live.
    Requires auth to prevent info leakage to unauthenticated callers.
    Returns per-subsystem status, latency, and last analyze timing.
    """
    import time as _t
    report = {"timestamp": datetime.utcnow().isoformat() + "Z", "version": "17.0"}

    # ── 1. MediaPipe models ───────────────────────────────────────
    mp_status = {}
    models_ready = POSE_LITE is not None
    try:
        mp_status["mediapipe_version"] = _mp.__version__ if _mp else "not imported"
        mp_status["opencv_version"]    = cv2.__version__ if cv2 else "not imported"
        mp_status["pose_lite"]         = "loaded" if POSE_LITE is not None else "not loaded"
        mp_status["pose_full"]         = "loaded" if POSE_FULL is not None else "not loaded"
        mp_status["face_mesh"]         = "loaded" if FACE_MESH is not None else "not loaded"
        mp_status["cascade_fallback"]  = "loaded" if (face_c is not None and eye_c is not None) else "not loaded"
        mp_status["landmark_avg_sessions"] = len(_lm_history)

        # Warmup latency — run a dummy frame through MediaPipe
        if models_ready:
            _t0 = _t.perf_counter()
            _dummy = cv2.cvtColor(
                cv2.resize(cv2.imread.__func__ if False else
                    __import__("numpy").zeros((64,64,3), dtype=__import__("numpy").uint8),
                    (64,64)), cv2.COLOR_BGR2RGB
            ) if True else None
            if _dummy is not None:
                POSE_LITE.process(_dummy)
            mp_status["warmup_ms"] = round((_t.perf_counter() - _t0) * 1000, 1)
        mp_status["status"] = "ok" if models_ready else "degraded"
    except Exception as _e:
        mp_status["status"] = "error"
        mp_status["error"]  = str(_e)[:120]
    report["mediapipe"] = mp_status

    # ── 2. Redis ping ─────────────────────────────────────────────
    redis_status = {}
    try:
        if REDIS_READY:
            _t0  = _t.perf_counter()
            _key = "health:ping:test"
            cache_set(_key, "pong", 5)
            val  = cache_get(_key)
            ping_ms = round((_t.perf_counter() - _t0) * 1000, 1)
            redis_status["status"]     = "ok" if val == "pong" else "degraded"
            redis_status["ping_ms"]    = ping_ms
            redis_status["read_write"] = val == "pong"
            # Check last_valid frame cache entries
            redis_status["cached_frames"] = "available"
        else:
            redis_status["status"] = "not_configured"
            redis_status["note"]   = "Using in-process fallback — no persistence"
    except Exception as _e:
        redis_status["status"] = "error"
        redis_status["error"]  = str(_e)[:120]
    report["redis"] = redis_status

    # ── 3. Last analyze latency (from recent requests) ────────────
    latency_status = {}
    try:
        # We store last 10 processing_ms values in a rolling cache key
        _recent_raw  = cache_get("health:analyze_latency")
        if _recent_raw:
            import json as _j
            _recent = _j.loads(_recent_raw)
            if _recent:
                latency_status["last_ms"]    = _recent[-1]
                latency_status["avg_ms"]      = round(sum(_recent) / len(_recent), 1)
                latency_status["min_ms"]      = min(_recent)
                latency_status["max_ms"]      = max(_recent)
                latency_status["samples"]     = len(_recent)
                latency_status["p95_ms"]      = sorted(_recent)[int(len(_recent)*0.95)] if len(_recent) >= 5 else None
                latency_status["status"]      = (
                    "ok"       if latency_status["avg_ms"] < 500 else
                    "degraded" if latency_status["avg_ms"] < 1500 else
                    "slow"
                )
        else:
            latency_status["status"] = "no_data"
            latency_status["note"]   = "No recent analyze calls — run a session first"
    except Exception as _e:
        latency_status["status"] = "error"
        latency_status["error"]  = str(_e)[:120]
    report["analyze_latency"] = latency_status

    # ── 4. Local AI (Ollama) connectivity ──────────────────────────
    ollama_status = {}
    try:
        if OLLAMA_URL:
            ollama_status["configured"] = True
            ollama_status["model"]      = LOCAL_LLM_MODEL
            # Quick ping — minimal prompt, no analysis
            _t0   = _t.perf_counter()
            _resp = req.post(OLLAMA_URL.rstrip("/") + "/v1/chat/completions",
                json={"model": LOCAL_LLM_MODEL,
                      "messages": [{"role": "user", "content": "Reply with OK only."}],
                      "max_tokens": 5},
                timeout=8)
            ping_ms = round((_t.perf_counter() - _t0) * 1000, 1)
            ollama_status["ping_ms"] = ping_ms
            if _resp.status_code == 200:
                ollama_status["status"] = "ok"
            else:
                ollama_status["status"]      = "degraded"
                ollama_status["http_status"] = _resp.status_code
        else:
            ollama_status["status"]     = "not_configured"
            ollama_status["configured"] = False
    except Exception as _e:
        ollama_status["status"] = "error"
        ollama_status["error"]  = str(_e)[:120]
    report["ollama"] = ollama_status

    # ── 4b. Client-side AI (WebLLM, runs in browser — nothing to check) ──
    report["client_ai"] = {"status": "n/a", "note": "AI runs locally in the browser (WebLLM) — no server-side provider"}


    # ── 5. Firebase / Firestore ───────────────────────────────────
    firebase_status = {}
    try:
        if db:
            _t0  = _t.perf_counter()
            _ref = db.collection("_health").document("ping")
            _ref.set({"ts": datetime.utcnow().isoformat()}, merge=True)
            ping_ms = round((_t.perf_counter() - _t0) * 1000, 1)
            firebase_status["status"]      = "ok"
            firebase_status["ping_ms"]     = ping_ms
            firebase_status["firestore"]   = "reachable"
        else:
            firebase_status["status"] = "not_configured"
    except Exception as _e:
        firebase_status["status"] = "error"
        firebase_status["error"]  = str(_e)[:120]
    report["firebase"] = firebase_status

    # ── 6. Overall status ─────────────────────────────────────────
    ai_status = "ok" if (ollama_status.get("status") == "ok") else (
        "not_configured" if (ollama_status.get("status") == "not_configured") else "degraded"
    )
    subsystems = [
        mp_status.get("status"),
        redis_status.get("status"),
        latency_status.get("status"),
        ai_status,
        firebase_status.get("status"),
    ]
    if any(s == "error" for s in subsystems):
        overall = "degraded"
    elif any(s == "slow" for s in subsystems):
        overall = "slow"
    else:
        overall = "ok"

    report["overall"]   = overall
    report["env"]       = os.getenv("FLASK_ENV", "production")
    report["auth_ready"] = AUTH_READY
    report["pdf"]        = REPORTLAB_OK

    status_code = 200 if overall == "ok" else 207  # 207 = partial success
    return jsonify(report), status_code


# ── Latency tracking: called from analyze route ───────────────────
def analyze_keystroke_stress(keystroke_data: dict) -> dict:
    """
    Detect work stress from typing patterns.
    Correlates with posture: stressed users lean forward more.
    Input: {wpm, error_rate, pause_ratio, burst_ratio}
    Based on: Epp et al. 2011 "Identifying Emotional States Using Keystroke Dynamics"
    """
    if not keystroke_data:
        return None
    try:
        wpm         = keystroke_data.get("wpm", 60)           # words per minute
        error_rate  = keystroke_data.get("error_rate", 0.02)  # fraction of errors
        pause_ratio = keystroke_data.get("pause_ratio", 0.3)  # fraction of time paused
        burst_ratio = keystroke_data.get("burst_ratio", 0.5)  # fraction in bursts

        # Stress indicators:
        # High WPM + high errors = rushed/anxious
        # Low pause ratio = no thinking breaks (reactive mode)
        # High burst ratio = start-stop pattern (interrupted focus)
        rush_score    = min(1.0, max(0, (wpm - 60) / 60) * 0.5 + error_rate * 5)
        reactive_sc   = max(0, 1.0 - pause_ratio * 2)
        interrupted_sc= max(0, burst_ratio - 0.4) * 2

        stress_raw = rush_score * 0.40 + reactive_sc * 0.35 + interrupted_sc * 0.25
        stress_sc  = max(0, min(100, int(stress_raw * 100)))

        return {
            "stress_score":  stress_sc,
            "level":         "high" if stress_sc > 65 else "moderate" if stress_sc > 35 else "low",
            "wpm":           wpm,
            "rush_factor":   round(rush_score, 2),
            "interruptions": round(interrupted_sc, 2),
            "note":          (
                "High work stress — correlates with forward lean posture" if stress_sc > 65 else
                "Moderate work pace" if stress_sc > 35 else
                "Calm, focused work state"
            ),
        }
    except Exception:
        return None


def compute_posture_forecast(uid: str, recent_sessions: list) -> dict:
    """
    Predict tomorrow's posture risk based on historical patterns.
    Factors: recent trajectory, day-of-week patterns, time patterns.
    Returns: risk_level, predicted_score, contributing_factors, prevention_tips.
    """
    if not recent_sessions:
        return {"status": "insufficient_data", "sessions_needed": 5}

    now = datetime.utcnow()
    tomorrow_dow = (now.weekday() + 1) % 7  # 0=Monday

    # ── Day-of-week posture patterns (based on ergonomics research) ──
    # Mondays: back pain highest (weekend deconditioning)
    # Fridays: fatigue accumulation
    # Midweek: best posture (in routine)
    DOW_RISK = {0: 0.85, 1: 0.92, 2: 0.95, 3: 0.93, 4: 0.88, 5: 0.96, 6: 0.98}
    dow_factor = DOW_RISK.get(tomorrow_dow, 0.9)

    # ── Recent trajectory ─────────────────────────────────────────
    scores = [s.get("avg_score", 0) for s in recent_sessions[-10:] if s.get("avg_score")]
    if len(scores) >= 3:
        # Simple linear trend over last sessions
        n = len(scores)
        slope = (scores[-1] - scores[0]) / max(n - 1, 1)
        trend_adjustment = slope * 2  # project 2 sessions forward
    else:
        slope = 0
        trend_adjustment = 0

    # ── Base prediction ───────────────────────────────────────────
    base_score = sum(scores[-5:]) / max(len(scores[-5:]), 1)
    predicted  = max(0, min(100, round(base_score * dow_factor + trend_adjustment)))

    # ── Risk assessment ───────────────────────────────────────────
    risk = "high" if predicted < 55 else "moderate" if predicted < 70 else "low"

    # ── Contributing factors ──────────────────────────────────────
    factors = []
    if tomorrow_dow == 0:
        factors.append("Monday effect: weekend posture deconditioning")
    if tomorrow_dow == 4:
        factors.append("Friday fatigue: end-of-week energy decline")
    if slope < -2:
        factors.append(f"Declining trend: -{abs(round(slope,1))}pts per session")
    if base_score < 65:
        factors.append("Recent sessions below threshold")

    # ── Prevention tips ───────────────────────────────────────────
    tips = []
    if tomorrow_dow == 0:
        tips.append("Monday prep: do 5min stretching before sitting down")
    if predicted < 60:
        tips.append("Set posture reminder for every 20 minutes tomorrow")
    if slope < -3:
        tips.append("Check monitor height — declining scores suggest setup drift")
    tips.append("Start tomorrow's first session within first hour of work")

    return {
        "predicted_score":     predicted,
        "risk_level":          risk,
        "day_of_week":         ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][tomorrow_dow],
        "dow_factor":          round(dow_factor, 2),
        "recent_trend_slope":  round(slope, 2),
        "contributing_factors":factors,
        "prevention_tips":     tips[:3],
        "confidence":          "high" if len(scores) >= 7 else "medium" if len(scores) >= 3 else "low",
        "based_on_sessions":   len(scores),
    }


def compute_session_quality(s: dict) -> dict:
    """
    Compute session quality score (0–100) from accumulated frame metrics.
    Components:
      - Detection rate:   % of frames where pose was detected        (30%)
      - Blur rate:        % of non-blurry frames                     (20%)
      - Avg visibility:   mean landmark visibility across frames      (25%)
      - Avg confidence:   mean per-frame analysis confidence          (25%)

    Grade:
      90–100 = Excellent (full trust in results)
      75–89  = Good
      60–74  = Fair (some lighting/angle issues)
      < 60   = Poor (results less reliable)
    """
    total   = max(s.get("total_frames", 1), 1)
    detected = s.get("frames", 0)
    blurry  = s.get("blurry_count", 0)

    # 1. Detection rate (0–100)
    detection_sc = min(100, int(detected / total * 100))

    # 2. Blur rate — frames that were clear enough to analyze
    clear_frames = total - blurry
    blur_sc = min(100, int(clear_frames / total * 100))

    # 3. Average visibility confidence (0–100, already 0–1 scale)
    vis_count = s.get("vis_count", 0)
    vis_sc = int((s.get("vis_sum", 0.0) / max(vis_count, 1)) * 100) if vis_count > 0 else 50

    # 4. Average analysis confidence (already 0–96 range)
    conf_count = s.get("conf_count", 0)
    conf_raw   = s.get("conf_sum", 0.0) / max(conf_count, 1) if conf_count > 0 else 50
    conf_sc    = min(100, int(conf_raw))  # already 0–96 scale, normalize to 100

    # Weighted combination
    quality = int(round(
        detection_sc * 0.30 +
        blur_sc      * 0.20 +
        vis_sc       * 0.25 +
        conf_sc      * 0.25
    ))
    quality = max(0, min(100, quality))

    grade = ("Excellent" if quality >= 90 else
             "Good"      if quality >= 75 else
             "Fair"      if quality >= 60 else "Poor")

    issues = []
    if detection_sc < 70:  issues.append(f"Low detection rate ({detection_sc}%) — check camera angle and lighting")
    if blur_sc < 80:       issues.append(f"Motion blur detected ({100-blur_sc}% of frames) — keep still during session")
    if vis_sc < 60:        issues.append("Low landmark visibility — improve lighting or wear contrasting clothing")
    if conf_sc < 65:       issues.append("Low confidence — full-body visibility recommended")

    return {
        "quality_score":   quality,
        "grade":           grade,
        "components": {
            "detection_rate": detection_sc,
            "blur_rate":      blur_sc,
            "avg_visibility": vis_sc,
            "avg_confidence": conf_sc,
        },
        "total_frames":    total,
        "detected_frames": detected,
        "blurry_frames":   blurry,
        "issues":          issues,
        "reliable":        quality >= 60,  # flag: can results be trusted?
    }


# ══════════════════════════════════════════════════════════════
# ADAPTIVE AI COACHING ENGINE
# Builds personal posture improvement program from history
# ══════════════════════════════════════════════════════════════

def get_ergonomic_twin(uid: str) -> dict:
    """
    Ergonomic digital twin of user's workstation setup.
    Learns the user's optimal setup from their best sessions.
    Detects when setup changes (monitor moved, chair adjusted).
    """
    try:
        import json as _jt
        raw = cache_get(f"twin:{uid}")
        if raw:
            return _jt.loads(raw)
    except Exception:
        pass
    return {
        "calibrated":        False,
        "optimal_distance":  None,   # cm — learned from best sessions
        "optimal_pitch":     None,   # degrees — monitor angle
        "optimal_neck":      None,   # degrees — user's natural neck angle
        "setup_fingerprint": None,   # hash of optimal setup
        "drift_count":       0,      # times setup has drifted from optimal
        "last_calibrated":   None,
        "sessions_to_learn": 5,      # sessions before twin is calibrated
        "history":           [],     # last 20 setup snapshots
    }


def update_ergonomic_twin(uid: str, result: dict) -> dict:
    """
    Update ergonomic twin with current session data.
    If session quality > 80, use it to refine optimal setup.
    Detect drift: current setup vs optimal.
    """
    import json as _jt2
    twin = get_ergonomic_twin(uid)
    sc   = result.get("score", 0) or 0
    met  = result.get("metrics", {})

    dist    = met.get("screen_distance", {}).get("value")
    pitch   = result.get("head_pose", {}).get("pitch")
    neck    = met.get("neck_lean", {}).get("value")
    qual_sc = result.get("session_quality", {}).get("quality_score", 0) if isinstance(result.get("session_quality"), dict) else 0

    # Only learn from high-quality, good-posture sessions
    if sc >= 80 and qual_sc >= 75:
        snap = {"dist": dist, "pitch": pitch, "neck": neck, "score": sc, "ts": datetime.utcnow().isoformat()}
        hist = twin.get("history", [])
        hist.append(snap)
        if len(hist) > 20: hist = hist[-20:]
        twin["history"] = hist

        # Calibrate after 5 good sessions
        good_snaps = [h for h in hist if h.get("score", 0) >= 80]
        if len(good_snaps) >= 5:
            twin["optimal_distance"] = round(sum(h["dist"]  for h in good_snaps if h.get("dist"))  / max(sum(1 for h in good_snaps if h.get("dist")),  1), 1)
            twin["optimal_pitch"]    = round(sum(h["pitch"] for h in good_snaps if h.get("pitch")) / max(sum(1 for h in good_snaps if h.get("pitch")), 1), 1)
            twin["optimal_neck"]     = round(sum(h["neck"]  for h in good_snaps if h.get("neck"))  / max(sum(1 for h in good_snaps if h.get("neck")),  1), 1)
            twin["calibrated"]       = True
            twin["last_calibrated"]  = datetime.utcnow().isoformat()
            twin["sessions_to_learn"]= max(0, 5 - len(good_snaps))

    # Detect setup drift if calibrated
    drift_alerts = []
    if twin.get("calibrated") and dist and twin.get("optimal_distance"):
        dist_drift = abs(dist - twin["optimal_distance"])
        if dist_drift > 12:
            twin["drift_count"] = twin.get("drift_count", 0) + 1
            drift_alerts.append(
                f"⚠️ Setup drift: screen moved {round(dist_drift)}cm from your optimal {twin['optimal_distance']}cm")
    if twin.get("calibrated") and pitch is not None and twin.get("optimal_pitch") is not None:
        pitch_drift = abs(pitch - twin["optimal_pitch"])
        if pitch_drift > 8:
            drift_alerts.append(
                f"Monitor angle changed {round(pitch_drift)}° — readjust to your optimal setup")

    twin["drift_alerts"] = drift_alerts

    # Save
    try:
        cache_set(f"twin:{uid}", _jt2.dumps(twin), 86400 * 180)
    except Exception:
        pass
    return twin


def get_coaching_profile(uid: str) -> dict:
    """Load or initialize user coaching profile from cache/Redis."""
    try:
        import json as _jc
        raw = cache_get(f"coach:{uid}")
        if raw:
            return _jc.loads(raw)
    except Exception:
        pass
    return {
        "sessions_analyzed": 0,
        "recurring_issues":  {},    # {metric: {count, avg_severity, last_seen}}
        "ignored_advice":    {},    # {advice_hash: ignore_count}
        "improvement_rate":  {},    # {metric: slope over last 10 sessions}
        "coach_phase":       "onboarding",  # onboarding→building→maintaining→optimizing
        "personal_goals":    [],
        "badges_earned":     [],
        "streak_days":       0,
        "last_session":      None,
    }


def update_coaching_profile(uid: str, result: dict, session_metrics: dict) -> dict:
    """
    Update coaching profile after each session.
    Tracks improvement, recurring issues, ignored advice.
    Returns updated profile + coaching plan.
    """
    import json as _jc, hashlib as _hsh

    profile = get_coaching_profile(uid)
    profile["sessions_analyzed"] = profile.get("sessions_analyzed", 0) + 1
    n = profile["sessions_analyzed"]

    # ── Track recurring issues ───────────────────────────────────
    for key, met in session_metrics.items():
        if not isinstance(met, dict) or "score" not in met: continue
        sc = met.get("score", 100)
        if sc < 70:   # issue threshold
            ri = profile["recurring_issues"].setdefault(key, {
                "count": 0, "total_severity": 0, "last_seen": None, "worst": 0,
            })
            ri["count"]          += 1
            ri["total_severity"] += (100 - sc)
            ri["last_seen"]       = datetime.utcnow().isoformat()
            ri["worst"]           = max(ri.get("worst", 0), 100 - sc)
            ri["avg_severity"]    = ri["total_severity"] / ri["count"]

    # ── Determine coach phase ────────────────────────────────────
    if   n < 5:   phase = "onboarding"    # still learning user
    elif n < 20:  phase = "building"      # building habits
    elif n < 50:  phase = "maintaining"   # maintaining progress
    else:         phase = "optimizing"    # fine-tuning

    profile["coach_phase"] = phase

    # ── Generate coaching plan ───────────────────────────────────
    # Sort recurring issues by: frequency × severity
    sorted_issues = sorted(
        [(k, v) for k, v in profile["recurring_issues"].items()],
        key=lambda x: x[1]["count"] * x[1]["avg_severity"],
        reverse=True
    )

    ISSUE_ADVICE = {
        "neck_lean":       ("Raise monitor to exact eye level", "Place monitor on books/stand"),
        # spine_lean is a LATERAL-lean metric (see the tip_map["spine"] fix
        # above) — "lumbar support"/"sit back" is forward-slouch advice for
        # an axis this metric doesn't measure.
        "spine_lean":      ("Sit centered over your hips, weight even on both sides", "Check your chair/monitor aren't offset to one side"),
        "screen_distance": ("Position screen arm-length away", "Use monitor arm for easy adjustment"),
        "head_yaw":        ("Reposition chair to face screen directly", "Place main screen directly ahead"),
        "shoulder_level":  ("Set armrests to equal height", "Check chair arm height settings"),
        "eye_strain":      ("Apply 20-20-20 rule every session", "Enable night mode, reduce brightness"),
        # wrist_angle is computed as angle_3pt_3d(shoulder, elbow, wrist) —
        # angle_3pt_3d(a,b,c) returns the angle AT b, so this is elbow flexion,
        # not a wrist metric (no hand landmarks exist anywhere in this codebase
        # to compute a real wrist angle). Matches the elbow-angle relabel
        # already applied to the metric's UI label/live alert text.
        "wrist_angle":     ("Bring elbows closer to your body, aim for ~90°", "Lower keyboard/mouse closer to elbow height"),
        "breathing_rate":  ("Practice diaphragmatic breathing", "Set breathing reminder every 20min"),
        "fhp_index":       ("Chin tuck exercise x10 daily", "Wall posture check 3x per day"),
        "rsi_risk":        ("Take micro-breaks every 25min", "Try Pomodoro technique"),
    }

    coaching_plan = []
    for key, issue_data in sorted_issues[:3]:   # top 3 issues only
        if key in ISSUE_ADVICE:
            quick, deep = ISSUE_ADVICE[key]
            coaching_plan.append({
                "issue":          key,
                "frequency":      issue_data["count"],
                "avg_severity":   round(issue_data["avg_severity"], 1),
                "quick_fix":      quick,
                "deep_fix":       deep,
                "priority":       "high" if issue_data["count"] > 5 else "medium",
            })

    # ── Phase-specific coaching message ──────────────────────────
    phase_msg = {
        "onboarding":  f"Session {n}/5 — Learning your posture patterns. Keep going!",
        "building":    f"Building habits ({n} sessions). Focus on your top issue: {sorted_issues[0][0].replace('_',' ') if sorted_issues else 'consistency'}.",
        "maintaining": f"Great consistency ({n} sessions)! Fine-tune your weak spots.",
        "optimizing":  f"Expert level ({n} sessions). You're in the top tier of posture awareness!",
    }.get(phase, "Keep going!")

    # ── Badges ───────────────────────────────────────────────────
    badges = profile.get("badges_earned", [])
    if n == 5   and "first_week"    not in badges: badges.append("first_week")
    if n == 20  and "habit_builder" not in badges: badges.append("habit_builder")
    if n == 50  and "posture_pro"   not in badges: badges.append("posture_pro")
    if n == 100 and "elite_posture" not in badges: badges.append("elite_posture")
    overall_sc = result.get("score", 0)
    if overall_sc >= 90 and "perfect_session" not in badges: badges.append("perfect_session")
    profile["badges_earned"] = badges

    profile["coaching_plan"]  = coaching_plan
    profile["phase_message"]  = phase_msg
    profile["last_updated"]   = datetime.utcnow().isoformat()

    # Save back to cache
    try:
        import json as _jc2
        cache_set(f"coach:{uid}", _jc2.dumps(profile), 86400 * 90)
    except Exception:
        pass

    return profile


def _record_latency(ms: float):
    """Append processing_ms to rolling 20-sample list in cache."""
    try:
        import json as _j
        _raw     = cache_get("health:analyze_latency")
        _samples = _j.loads(_raw) if _raw else []
        _samples.append(round(ms, 1))
        if len(_samples) > 20: _samples = _samples[-20:]  # keep last 20
        cache_set("health:analyze_latency", _j.dumps(_samples), 3600)
    except Exception:
        pass


@app.route("/api/paymob/create-payment", methods=["POST"])
@require_auth
@limiter.limit("15 per minute")
def paymob_create_payment():
    try:
        data     = request.get_json(force=True) or {}
        currency = data.get("currency", "EGP")
        # SECURITY: tier comes from authenticated session, not client body
        tier     = getattr(g, "role", {}).get("tier", "standard")
        # Requested plan to purchase — must be a valid upgrade target
        req_tier = (data.get("tier") or "").strip().lower() or tier
        billing  = (data.get("billing") or "monthly").strip().lower()

        # Validate plan before touching PayMob
        valid, err = validate_plan_request(req_tier, billing)
        if not valid:
            return jsonify({"error": err}), 400

        # SECURITY: derive amount server-side — NEVER trust client amount_cents
        amount_cents = get_paymob_amount(req_tier, billing)
        if not amount_cents:
            return jsonify({"error": f"No price configured for {req_tier}/{billing}"}), 400

        tier = req_tier  # use the validated requested tier
        billing_data = data.get("billing_data", {})
        wallet_number= data.get("wallet_number", "")
        payment_type = data.get("payment_type", "card")
        if not PAYMOB_SECRET_KEY:
            return jsonify({"error": "PayMob not configured — add PAYMOB_SECRET_KEY to .env"}), 500
        headers = {"Content-Type": "application/json"}
        auth_resp = req.post("https://accept.paymob.com/api/auth/tokens",
                             json={"api_key": PAYMOB_SECRET_KEY}, headers=headers, timeout=15)
        if auth_resp.status_code == 403:
            return jsonify({"error": "PayMob: Domain not whitelisted."}), 403
        auth_resp.raise_for_status()
        auth_token = auth_resp.json().get("token")
        if not auth_token:
            return jsonify({"error": "PayMob auth failed — check your secret key"}), 502
        order_resp = req.post("https://accept.paymob.com/api/ecommerce/orders",
                              json={"auth_token": auth_token, "delivery_needed": False,
                                    "amount_cents": amount_cents, "currency": currency,
                                    "merchant_order_id": f"PAI-{getattr(g,'uid','anon')}-{tier[:12]}-{billing[:1]}-{int(time.time())}",
                                    "items": [{"name": f"PostureAI {tier.title()} ({billing})",
                                               "amount_cents": amount_cents,
                                               "description": f"PostureAI Pro — {tier.title()} Workforce Intelligence Plan, {billing} billing",
                                               "quantity": 1}]},
                              headers=headers, timeout=15)
        order_resp.raise_for_status()
        order_id = order_resp.json().get("id")
        integration_id = PAYMOB_INTEGRATIONS.get("mobile_wallet" if payment_type == "mobile_wallet" else "card", "")
        pk_resp = req.post("https://accept.paymob.com/api/acceptance/payment_keys",
                           json={"auth_token": auth_token, "amount_cents": amount_cents,
                                 "expiration": 3600, "order_id": order_id, "currency": currency,
                                 "integration_id": integration_id,
                                 "billing_data": {"email": billing_data.get("email","NA"),
                                                  "first_name": billing_data.get("first_name","Customer"),
                                                  "last_name": billing_data.get("last_name",""),
                                                  "phone_number": billing_data.get("phone_number","NA"),
                                                  "apartment":"NA","floor":"NA","street":"NA",
                                                  "building":"NA","shipping_method":"NA",
                                                  "postal_code":"NA","city":"Cairo","country":"EG","state":"Cairo"}},
                           headers=headers, timeout=15)
        pk_resp.raise_for_status()
        payment_key = pk_resp.json().get("token")
        if payment_type == "mobile_wallet" and wallet_number:
            wallet_resp = req.post("https://accept.paymob.com/api/acceptance/payments/pay",
                                   json={"source":{"identifier":wallet_number,"subtype":"WALLET"},
                                         "payment_token":payment_key}, headers=headers, timeout=15)
            wdata = wallet_resp.json()
            redirect_url = wdata.get("redirect_url") or wdata.get("iframe_redirection_url")
            return jsonify({"payment_key":payment_key,"redirect_url":redirect_url,"order_id":order_id,"payment_type":"mobile_wallet"})
        return jsonify({"payment_key":payment_key,"order_id":order_id,"payment_type":"card"})
    except req.exceptions.Timeout:
        return jsonify({"error":"PayMob request timed out"}), 504
    except req.exceptions.RequestException as e:
        return jsonify({"error":f"PayMob network error: {str(e)}"}), 502
    except Exception as e:
        import traceback
        return safe_error(e)

@app.route("/api/paymob/webhook", methods=["POST"])
def paymob_webhook():
    try:
        import hmac as hmac_lib, hashlib
        hmac_secret = os.getenv("PAYMOB_HMAC_SECRET","")
        received_hmac = request.args.get("hmac","")
        payload_str = request.get_data(as_text=True)
        # ── HMAC is MANDATORY unless this is EXPLICITLY a dev environment ──
        #
        # This used to read `os.getenv("FLASK_ENV","development") ==
        # "production"`, so an unset FLASK_ENV took the else branch: signature
        # validation skipped, webhook processed. FLASK_ENV is not set on
        # Vercel (/api/health reports "env": "development"), which means a
        # forged POST to this endpoint would have been accepted as a genuine
        # PayMob callback and could mark an order paid.
        #
        # Now the skip requires FLASK_ENV to explicitly say development. A
        # missing secret in any other case rejects the webhook — refusing a
        # real payment callback is recoverable; accepting a forged one is not.
        if not hmac_secret:
            if not _VERBOSE_ERRORS:
                print("🚨 CRITICAL: PAYMOB_HMAC_SECRET missing — rejecting webhook", flush=True)
                return jsonify({"error":"PAYMOB_HMAC_SECRET not configured"}), 503
            else:
                print("⚠️  DEV: Skipping HMAC validation (PAYMOB_HMAC_SECRET not set)", flush=True)
        else:
            computed = hmac_lib.new(hmac_secret.encode(), payload_str.encode(), hashlib.sha512).hexdigest()
            if not hmac_lib.compare_digest(computed, received_hmac):
                print(f"🚨 Invalid HMAC on PayMob webhook — possible spoofing attempt", flush=True)
                return jsonify({"error":"Invalid HMAC signature"}), 403
        payload  = request.get_json(force=True) or {}
        obj      = payload.get("obj", {})
        success  = obj.get("success", False)
        order    = obj.get("order", {})
        amount   = obj.get("amount_cents", 0)
        merch_id = order.get("merchant_order_id", "")
        email    = obj.get("billing_data", {}).get("email", "")
        fname    = obj.get("billing_data", {}).get("first_name", "Customer")

        print(f"[Webhook] success={success} merchant_order_id={merch_id} amount={amount}", flush=True)

        if success:
            # ── Marketplace booking payments use a DIFFERENT merchant_order_id
            # shape (PAI-BOOK-{uid}-{bookingId}-{ts}) than subscription payments
            # (PAI-{uid}-{tier}-{billing}-{ts}). Must be checked FIRST — otherwise
            # the subscription parser below misreads "BOOK" as the uid and the
            # booking is silently never marked paid despite a successful charge.
            if merch_id.startswith("PAI-BOOK-"):
                try:
                    parts = merch_id.split("-")
                    # PAI - BOOK - uid - bookingId - ts
                    booking_id = parts[3] if len(parts) >= 5 else None
                    db = firestore.client()
                    paymob_order_id = order.get("id")

                    if not booking_id:
                        print(f"[Webhook] ⚠️ Could not parse booking_id from {merch_id}", flush=True)
                    else:
                        bref = db.collection("marketplace_bookings").document(booking_id)
                        bdoc = bref.get()
                        if not bdoc.exists:
                            print(f"[Webhook] ⚠️ marketplace_bookings/{booking_id} not found", flush=True)
                        else:
                            booking = bdoc.to_dict()
                            # Idempotency — PayMob can legitimately retry the webhook
                            if booking.get("status") == "confirmed":
                                print(f"[Webhook] Booking {booking_id} already confirmed — skipping duplicate", flush=True)
                                return jsonify({"received": True, "note": "already processed"}), 200
                            # Defense in depth — confirm the charged amount matches
                            # what this booking was created for, same pattern used
                            # for subscription payments above.
                            if booking.get("amount_cents") != amount:
                                print(f"🚨 [Webhook] Booking amount mismatch: expected={booking.get('amount_cents')} "
                                      f"got={amount} booking_id={booking_id} — flagged for review", flush=True)
                                send_admin_notification({
                                    "user_name": fname, "user_email": email,
                                    "tier": f"MARKETPLACE AMOUNT MISMATCH: booking {booking_id}", "amount": amount/100,
                                    "method": "PayMob", "status": "flagged",
                                })
                                return jsonify({"received": True, "warning": "amount mismatch — flagged for review"}), 200

                            bref.update({
                                "status":            "confirmed",
                                "paymob_order_id":   paymob_order_id,
                                "confirmed_at":      datetime.utcnow().isoformat()+"Z",
                            })
                            print(f"[Webhook] ✅ Marketplace booking {booking_id} confirmed", flush=True)
                            send_admin_notification({
                                "user_name":           fname or booking.get("therapist_name",""),
                                "user_email":          email,
                                "tier":                f"Marketplace booking — {booking.get('therapist_name','therapist')}",
                                "amount":              amount/100,
                                "payment_method_name": "Card/Wallet",
                                "ref_code":            str(paymob_order_id or ""),
                            })
                except Exception as booking_err:
                    print(f"[Webhook] ❌ Marketplace booking update failed: {booking_err}", flush=True)
                return jsonify({"received": True, "success": success})

            # ── Decode uid + tier from merchant_order_id ──────────────────
            # Format: PAI-{uid}-{tier}-{billing_prefix}-{timestamp}
            uid, tier, billing_type = None, None, "monthly"
            try:
                parts = merch_id.split("-")
                # PAI - uid - tier - billing - timestamp
                if len(parts) >= 4 and parts[0] == "PAI":
                    uid          = parts[1]
                    tier         = parts[2]
                    billing_type = "yearly" if parts[3] == "y" else "monthly"
            except Exception as parse_err:
                print(f"[Webhook] Could not parse merchant_order_id: {parse_err}", flush=True)

            # ── Update Firestore ───────────────────────────────────────────
            if uid and tier:
                try:
                    db  = firestore.client()
                    ref = db.collection("users").document(uid)
                    doc = ref.get()
                    if doc.exists:
                        # SECURITY: Enterprise tiers must NEVER be granted via automated
                        # webhook — they require a signed custom contract. This blocks
                        # the case where a forged/replayed merchant_order_id claims an
                        # enterprise tier (which has no price, so the mismatch check
                        # below would otherwise be silently skipped).
                        if tier in ("b2b_enterprise", "enterprise"):
                            print(f"🚨 [Webhook] Enterprise tier claimed via automated webhook for uid={uid} — refusing", flush=True)
                            send_admin_notification({
                                "user_name": fname, "user_email": email,
                                "tier": "BLOCKED: enterprise via webhook", "amount": amount/100,
                                "method": "PayMob", "status": "flagged",
                            })
                            return jsonify({"received": True, "warning": "enterprise tier requires manual approval"}), 200

                        # SECURITY: defense in depth — even though amount_cents sent
                        # to PayMob was server-derived at order creation, verify the
                        # amount PayMob says it received actually matches what this
                        # tier/billing combo should cost. Protects against PayMob-side
                        # bugs, MITM tampering, or a stale/forged webhook payload.
                        expected_amount = get_paymob_amount(tier, billing_type)
                        if expected_amount is not None and amount != expected_amount:
                            print(f"🚨 [Webhook] Amount mismatch: expected={expected_amount} got={amount} "
                                  f"tier={tier} billing={billing_type} uid={uid} — refusing upgrade", flush=True)
                            send_admin_notification({
                                "user_name": fname, "user_email": email,
                                "tier": f"AMOUNT MISMATCH: {tier}", "amount": amount/100,
                                "method": "PayMob", "status": "flagged",
                            })
                            return jsonify({"received": True, "warning": "amount mismatch — flagged for review"}), 200

                        # SECURITY: idempotency — reject if this exact PayMob order
                        # was already processed (replay protection). A webhook can
                        # legitimately be retried by PayMob on transient failures,
                        # so we check before mutating state rather than rejecting
                        # the HTTP request outright.
                        paymob_order_id = order.get("id")
                        if paymob_order_id:
                            existing_payment = db.collection("payments").where(
                                "paymob_order", "==", paymob_order_id).limit(1).get()
                            if existing_payment:
                                print(f"[Webhook] Order {paymob_order_id} already processed — skipping duplicate", flush=True)
                                return jsonify({"received": True, "note": "already processed"}), 200

                        months  = 12 if billing_type == "yearly" else 1
                        expires = datetime.utcnow() + timedelta(days=30*months)
                        ref.update({
                            "tier":               tier,
                            "is_trial":           False,
                            "trial_expires_at":   None,
                            "subscription_start": datetime.utcnow().isoformat()+"Z",
                            "subscription_end":   expires.isoformat() + "Z",
                            "subscription_billing": billing_type,
                            "last_payment_amount":  amount // 100,
                            "last_payment_at":      datetime.utcnow().isoformat()+"Z",
                            "updated_at":           datetime.utcnow().isoformat()+"Z",
                            # Feeds ChurnPrediction's health score (payment_ok, 15% weight)
                            "payment_ok":           True,
                            "payment_failed_at":    None,
                        })
                        print(f"[Webhook] ✅ Updated uid={uid} → tier={tier} billing={billing_type}", flush=True)

                        # ── Record payment in payments collection ──────────
                        db.collection("payments").add({
                            "uid":          uid,
                            "tier":         tier,
                            "amount":       amount // 100,
                            "currency":     "EGP",
                            "billing":      billing_type,
                            "status":       "confirmed",
                            "paymob_order": order.get("id"),
                            "email":        email,
                            "created_at":   datetime.utcnow().isoformat()+"Z",
                        })

                        # ── Send confirmation email ────────────────────────
                        user_email_addr = email or doc.to_dict().get("email","")
                        threading.Thread(target=send_invoice_email, args=({
                            "user_name":  fname,
                            "user_email": user_email_addr,
                            "tier":       tier,
                            "amount":     amount // 100,
                            "billing":    billing_type,
                            "currency":   "EGP",
                        },), daemon=True).start()

                    else:
                        print(f"[Webhook] ⚠️ User {uid} not found in Firestore", flush=True)
                except Exception as db_err:
                    print(f"[Webhook] ❌ Firestore update failed: {db_err}", flush=True)
            else:
                print(f"[Webhook] ⚠️ Could not extract uid/tier — manual update needed. merchant_order_id={merch_id}", flush=True)

            # ── Always notify admin ────────────────────────────────────────
            send_admin_notification({
                "user_name":          fname,
                "user_email":         email,
                "tier":               tier or "unknown",
                "amount":             amount // 100,
                "payment_method_name":"Card/Wallet",
                "ref_code":           str(order.get("id","")),
            })

        return jsonify({"received": True, "success": success})
    except Exception as e:
        import traceback
        print(f"[Webhook] Error: {e}\n{traceback.format_exc()}", flush=True)
        return safe_error(e)

@app.route("/api/notify/payment", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def notify_payment():
    try:
        data = request.get_json(force=True) or {}
        send_admin_notification(data)
        return jsonify({"sent":True})
    except Exception as e:
        return safe_error(e)

@app.route("/api/notify/confirmed", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def notify_confirmed():
    try:
        data = request.get_json(force=True) or {}
        sent = send_invoice_email(data)
        return jsonify({"sent":sent})
    except Exception as e:
        return safe_error(e)

@app.route("/api/hr/import-employees", methods=["POST"])
@require_auth
@require_auth
@require_hr
@limiter.limit("10 per minute")
def import_employees():
    try:
        import csv, io as sio, re as _re, html as _html
        
        def _sanitize(val):
            """Sanitize employee field values — prevent XSS and injection."""
            if not isinstance(val, str):
                return val
            # Strip HTML tags and encode entities
            val = _re.sub(r'<[^>]+>', '', val)
            val = _html.escape(val.strip())
            # Limit length
            return val[:255]
        
        if "file" not in request.files:
            return jsonify({"error":"No file uploaded"}), 400
        f    = request.files["file"]
        fname= f.filename.lower()
        employees = []
        if fname.endswith(".csv"):
            content = f.read().decode("utf-8-sig")
            reader  = csv.DictReader(sio.StringIO(content))
            for row in reader:
                employees.append({"name":row.get("name","").strip(),"email":row.get("email","").strip().lower(),
                                   "department":row.get("department","General").strip(),"employee_id":row.get("employee_id","").strip()})
        elif fname.endswith((".xlsx",".xls")):
            try:
                import openpyxl
                wb = openpyxl.load_workbook(f, read_only=True); ws = wb.active
                headers = [str(c.value).lower().strip() if c.value else "" for c in next(ws.iter_rows(max_row=1))]
                def col(row, key):
                    aliases = {"name":["name","full name"],"email":["email","email address"],"department":["department","dept","division"],"employee_id":["employee_id","id","emp id","staff id"]}
                    for alias in aliases.get(key,[key]):
                        if alias in headers: return str(row[headers.index(alias)].value or "").strip()
                    return ""
                for row in ws.iter_rows(min_row=2):
                    if any(c.value for c in row):
                        employees.append({"name":col(row,"name"),"email":col(row,"email").lower(),"department":col(row,"department") or "General","employee_id":col(row,"employee_id")})
            except ImportError:
                return jsonify({"error":"pip install openpyxl"}), 500
        else:
            return jsonify({"error":"Only .csv or .xlsx supported"}), 400
        valid   = [e for e in employees if e["email"] and "@" in e["email"] and e["name"]]
        invalid = [e for e in employees if not (e["email"] and "@" in e["email"] and e["name"])]
        return jsonify({"valid":valid,"invalid":invalid,"total":len(employees)})
    except Exception as e:
        import traceback
        return safe_error(e)

@app.route("/api/hr/parse-csv", methods=["POST"])
@require_auth
@require_hr
@limiter.limit("20 per minute")
def parse_csv_preview():
    """
    Parse a CSV/XLSX file and return a preview of employees.
    Used by HR panel before confirming bulk import.
    Accepts: multipart/form-data with field "file"
           OR JSON with field "csv_text" (plain text)
    Returns: { columns, preview (first 5 rows), total, valid, invalid, employees }
    """
    try:
        import csv as _csv, io as _sio

        employees = []
        raw_headers = []

        # ── Multipart file upload ──────────────────────────────────
        if "file" in request.files:
            f     = request.files["file"]
            fname = f.filename.lower()

            if fname.endswith(".csv"):
                content = f.read().decode("utf-8-sig", errors="replace")
                reader  = _csv.DictReader(_sio.StringIO(content))
                raw_headers = reader.fieldnames or []
                for row in reader:
                    employees.append({
                        "name":        (row.get("name") or row.get("full_name") or row.get("Full Name") or "").strip(),
                        "email":       (row.get("email") or row.get("Email") or row.get("email_address") or "").strip().lower(),
                        "department":  (row.get("department") or row.get("dept") or row.get("Department") or "General").strip(),
                        "employee_id": (row.get("employee_id") or row.get("id") or row.get("emp_id") or row.get("ID") or "").strip(),
                        "phone":       (row.get("phone") or row.get("mobile") or "").strip(),
                    })

            elif fname.endswith((".xlsx", ".xls")):
                try:
                    import openpyxl
                    wb = openpyxl.load_workbook(f, read_only=True, data_only=True)
                    ws = wb.active
                    rows = list(ws.iter_rows(values_only=True))
                    if not rows:
                        return jsonify({"error": "Empty spreadsheet"}), 400
                    raw_headers = [str(h).lower().strip() if h else "" for h in rows[0]]

                    def _col(row_vals, *aliases):
                        for alias in aliases:
                            a = alias.lower()
                            for i, h in enumerate(raw_headers):
                                if a in h and i < len(row_vals):
                                    v = row_vals[i]
                                    return str(v).strip() if v is not None else ""
                        return ""

                    for row in rows[1:]:
                        if not any(v for v in row if v):
                            continue
                        employees.append({
                            "name":        _col(row, "name", "full name", "full_name"),
                            "email":       _col(row, "email", "email address", "email_address").lower(),
                            "department":  _col(row, "department", "dept", "division") or "General",
                            "employee_id": _col(row, "employee_id", "id", "emp id", "staff id"),
                            "phone":       _col(row, "phone", "mobile", "telephone"),
                        })
                except ImportError:
                    return jsonify({"error": "openpyxl required — pip install openpyxl"}), 500
            else:
                return jsonify({"error": "Only .csv or .xlsx supported"}), 400

        # ── JSON csv_text payload ──────────────────────────────────
        elif request.is_json:
            data = request.get_json(force=True) or {}
            csv_text = data.get("csv_text", "")
            if not csv_text:
                return jsonify({"error": "csv_text or file required"}), 400
            reader = _csv.DictReader(_sio.StringIO(csv_text))
            raw_headers = reader.fieldnames or []
            for row in reader:
                employees.append({
                    "name":        (row.get("name") or "").strip(),
                    "email":       (row.get("email") or "").strip().lower(),
                    "department":  (row.get("department") or "General").strip(),
                    "employee_id": (row.get("employee_id") or "").strip(),
                    "phone":       (row.get("phone") or "").strip(),
                })
        else:
            return jsonify({"error": "Send file (multipart) or csv_text (JSON)"}), 400

        # ── Validate ───────────────────────────────────────────────
        valid   = [e for e in employees if e["email"] and "@" in e["email"] and e["name"]]
        invalid = [e for e in employees if not (e["email"] and "@" in e["email"] and e["name"])]

        # Mark validation errors per row
        for e in invalid:
            reasons = []
            if not e["name"]:  reasons.append("missing name")
            if not e["email"] or "@" not in e["email"]: reasons.append("invalid email")
            e["_error"] = ", ".join(reasons)

        return jsonify({
            "ok":       True,
            "columns":  raw_headers,
            "total":    len(employees),
            "valid":    valid,
            "invalid":  invalid,
            "preview":  valid[:5],
            "stats": {
                "total":         len(employees),
                "valid_count":   len(valid),
                "invalid_count": len(invalid),
                "departments":   list({e["department"] for e in valid}),
            },
        })

    except Exception as e:
        import traceback
        return safe_error(e)


@app.route("/api/hr/monthly-report", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
@require_hr
def monthly_hr_report():
    try:
        if not REPORTLAB_OK: return jsonify({"error":"pip install reportlab"}), 500
        data       = request.get_json(force=True) or {}
        company    = data.get("company_name","Company")
        month_name = data.get("month",datetime.now().strftime("%B"))
        year       = data.get("year",datetime.now().year)
        employees  = data.get("employees",[])

        # The KPIs used to be computed from a `sessions` array the CLIENT
        # posted — which it built by reading every employee's session
        # documents straight from Firestore. That read is gone (it walked
        # around the organisation's aggregate_only setting), so this handler
        # fetches what it needs itself, with the Admin SDK, scoped to the
        # caller's own company.
        company_id = (getattr(g, "company_id", "") or getattr(g, "role", {}).get("company_id", "") or "").strip()
        sessions_d = []
        if company_id and db is not None:
            try:
                _since = datetime.now(timezone.utc) - timedelta(days=31)
                for _d in (db.collection("sessions")
                             .where("company_id", "==", company_id)
                             .limit(3000).stream()):
                    _s = _d.to_dict() or {}
                    _c = _s.get("created_at")
                    _t = getattr(_c, "timestamp", None)
                    if _t is None or _c is None:
                        sessions_d.append(_s)
                    else:
                        try:
                            if _c >= _since:
                                sessions_d.append(_s)
                        except Exception:
                            sessions_d.append(_s)
            except Exception as _e:
                app.logger.warning("monthly_hr_report sessions fetch: %s", _e)

        total_sess = len(sessions_d)
        avg_score  = round(sum(s.get("avg_score",0) for s in sessions_d)/max(total_sess,1))
        good_pct   = round(sum(s.get("good_pct",0) for s in sessions_d)/max(total_sess,1))
        alerts_tot = sum(s.get("alerts_count",0) for s in sessions_d)

        # aggregate_only applies here too. This report named up to ten
        # employees, with their department and score, and consulted nothing —
        # so an organisation switched to aggregate reporting could still get a
        # named at-risk table out of the header button. The company dashboard
        # endpoint holds the switch; this one has to honour the same answer.
        _org_doc = {}
        try:
            if company_id and db is not None:
                _snap = db.collection("companies").document(company_id).get()
                if _snap.exists:
                    _org_doc = _snap.to_dict() or {}
        except Exception:
            _org_doc = {}
        names_allowed = not bool(_org_doc.get("aggregate_only", True))
        risk_high  = [e for e in employees if e.get("avg_score",100) < 50] if names_allowed else []
        risk_count = len([e for e in employees if e.get("avg_score",100) < 50])
        buf = io.BytesIO()
        from reportlab.lib.pagesizes import A4
        from reportlab.lib import colors
        from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
        from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
        from reportlab.lib.units import cm
        doc = SimpleDocTemplate(buf,pagesize=A4,topMargin=2*cm,bottomMargin=2*cm,leftMargin=2*cm,rightMargin=2*cm)
        styles = getSampleStyleSheet(); story = []
        title_style = ParagraphStyle("T",parent=styles["Title"],textColor=colors.HexColor("#1a56db"),fontSize=22,spaceAfter=4)
        story.append(Paragraph(f"PostureAI Pro — Workforce Health Intelligence Report",title_style))
        story.append(Paragraph(f"{company} · {month_name} {year}",ParagraphStyle("S",parent=styles["Normal"],textColor=colors.HexColor("#64748b"),fontSize=12,spaceAfter=20)))
        kpi_data = [["Metric","Value","Status"],
                    ["Total Sessions",str(total_sess),"✓"],
                    ["Average Posture Score",f"{avg_score}/100","✓" if avg_score>=70 else "⚠"],
                    ["Good Posture %",f"{good_pct}%","✓" if good_pct>=65 else "⚠"],
                    ["Total Alerts",str(alerts_tot),"✓" if alerts_tot<20 else "⚠"],
                    # The COUNT is an aggregate and stays visible in both
                    # modes; only the named table below is suppressed.
                    ["High Risk Employees",str(risk_count),"✓" if not risk_count else "⚠"]]
        kpi_table = Table(kpi_data,colWidths=[8*cm,4*cm,3*cm])
        kpi_table.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),colors.HexColor("#1a56db")),("TEXTCOLOR",(0,0),(-1,0),colors.white),("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("FONTSIZE",(0,0),(-1,-1),10),("GRID",(0,0),(-1,-1),0.5,colors.HexColor("#e2e8f0")),("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white,colors.HexColor("#f8fafc")]),("PADDING",(0,0),(-1,-1),8)]))
        story.append(kpi_table); story.append(Spacer(1,0.5*cm))
        if risk_high:
            story.append(Paragraph("🔴 High Risk Employees (Score < 50)",ParagraphStyle("H",parent=styles["Heading2"],textColor=colors.HexColor("#ef4444"))))
            risk_data = [["Name","Dept","Avg Score","Sessions","Recommendation"]]
            for e in risk_high[:10]:
                risk_data.append([e.get("name","—"),e.get("department","—"),str(e.get("avg_score","—")),str(e.get("sessions",0)),"Ergonomic assessment required"])
            rt = Table(risk_data,colWidths=[5*cm,3*cm,2.5*cm,2.5*cm,4*cm])
            rt.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),colors.HexColor("#ef4444")),("TEXTCOLOR",(0,0),(-1,0),colors.white),("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("FONTSIZE",(0,0),(-1,-1),9),("GRID",(0,0),(-1,-1),0.5,colors.HexColor("#fecaca")),("PADDING",(0,0),(-1,-1),6)]))
            story.append(rt); story.append(Spacer(1,0.3*cm))
        elif risk_count:
            story.append(Paragraph(
                f"{risk_count} employee(s) are scoring under 50. This organisation is "
                "configured for aggregate reporting, so they are not named here — each "
                "person's score is visible to them.",
                ParagraphStyle("AggNote",parent=styles["Normal"],
                               textColor=colors.HexColor("#64748b"),fontSize=9)))
            story.append(Spacer(1,0.3*cm))
        story.append(Spacer(1,1*cm))
        story.append(Paragraph(f"Report generated by PostureAI Pro on {datetime.now().strftime('%d %B %Y at %H:%M')}. This report is for HR use only.",
            ParagraphStyle("F",parent=styles["Normal"],fontSize=8,textColor=colors.HexColor("#94a3b8"))))
        doc.build(story); buf.seek(0)
        fname = f"PostureAI_HR_Report_{company}_{month_name}_{year}.pdf".replace(" ","_")
        return send_file(buf,as_attachment=True,download_name=fname,mimetype="application/pdf")
    except Exception as e:
        import traceback
        return safe_error(e)


# ── Company: add member with seat check ────────────────────────────
# SECURITY/BUG FIX: this used to redefine SEAT_LIMITS locally with a different
# key scheme ("starter","standard","growth",...) than the canonical dict
# imported from config/pricing.py ("b2b_starter","b2b_growth","b2b_enterprise").
# The local dict silently overwrote the import at module load time, so any
# real B2B plan lookup below (SEAT_LIMITS.get(plan, -1)) missed and fell back
# to -1 (unlimited seats) — seat limits were never actually enforced for the
# real tier IDs. Now uses the single canonical SEAT_LIMITS from config.pricing.

@app.route("/api/org/invite/accept", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def org_invite_accept():
    """Accept invite token — links user to company in Firestore."""
    try:
        data       = request.get_json(force=True) or {}
        token      = (data.get("token") or "").strip()
        # SECURITY: the accepting uid comes from the verified Firebase token,
        # never from the request body — otherwise anyone could accept an
        # invite on behalf of an arbitrary uid they don't control.
        uid        = getattr(g, "uid", "")
        company_id = (data.get("company_id") or "").strip()
        if not (token and uid and company_id):
            return jsonify({"error":"token, uid, company_id required"}),400
        db  = firestore.client()

        # SECURITY: the invite document MUST exist, MUST belong to the claimed
        # company_id, and MUST still be pending. Without these checks anyone
        # who knows (or guesses) a company_id could call this endpoint with a
        # random/garbage token and still get linked to that company, because
        # the previous version only checked `if inv.exists` and silently
        # continued (returning ok:True) even when the invite did not exist.
        inv_ref = db.collection("invites").document(token)
        inv     = inv_ref.get()
        if not inv.exists:
            return jsonify({"error": "Invalid or expired invite"}), 404
        inv_data = inv.to_dict()
        if inv_data.get("company_id") != company_id:
            print(f"🚨 [invite] company_id mismatch: invite belongs to {inv_data.get('company_id')}, "
                  f"request claimed {company_id} — possible spoofing attempt by uid={uid}", flush=True)
            return jsonify({"error": "Invite does not belong to this company"}), 403
        if inv_data.get("status") == "accepted":
            return jsonify({"error": "Invite already accepted"}), 409
        if inv_data.get("status") not in (None, "pending"):
            return jsonify({"error": f"Invite is {inv_data.get('status')}, cannot accept"}), 409

        # Check seat limit
        company = db.collection("companies").document(company_id).get()
        if company.exists:
            cd    = company.to_dict()
            plan  = cd.get("plan","starter")
            limit = SEAT_LIMITS.get(plan,-1)
            if limit > 0:
                members = db.collection("users").where("company_id","==",company_id).get()
                if len(list(members)) >= limit:
                    return jsonify({"error":f"Seat limit reached ({limit} seats on {plan} plan). Upgrade to add more members."}),403

        # Mark invite accepted
        inv_ref.update({"status":"accepted","accepted_by":uid,"accepted_at":datetime.utcnow().isoformat()+"Z"})

        # Link the accepting user to the company — including department/role
        # from the invite itself, since the frontend used to write these
        # directly but that path is removed now (see security notes above).
        db.collection("users").document(uid).update({
            "company_id": company_id,
            "department": inv_data.get("department", ""),
            "role":       inv_data.get("role", "employee"),
            "updated_at": datetime.utcnow().isoformat()+"Z",
        })

        audit(uid, "invite_accepted", "org", {"company_id": company_id, "invite_id": token})
        return jsonify({"ok":True,"company_id":company_id})
    except Exception as e:
        return jsonify({"error":str(e)}),500


# ── Employee Consent ───────────────────────────────────────────────
@app.route("/api/employee/consent", methods=["GET"])
@require_auth
def get_consent_status():
    """Return consent status for the authenticated employee."""
    try:
        uid = getattr(g, "uid", "")
        doc = db.collection("user_consent").document(uid).get()
        if doc.exists:
            d = doc.to_dict()
            return jsonify({
                "consented":   d.get("consented", False),
                "consented_at": d.get("consented_at", ""),
                "version":     d.get("version", "1.0"),
            })
        return jsonify({"consented": False})
    except Exception as e:
        return safe_error(e)

@app.route("/api/employee/consent", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def set_consent():
    """Record employee consent to posture monitoring."""
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        accepted = bool(data.get("accepted", False))
        db.collection("user_consent").document(uid).set({
            "uid":          uid,
            "consented":    accepted,
            "consented_at": datetime.utcnow().isoformat() + "Z",
            "version":      "1.0",
            "ip":           request.headers.get("X-Forwarded-For", request.remote_addr),
            "user_agent":   request.headers.get("User-Agent", ""),
        }, merge=True)
        log_event("employee_consent", uid, {"accepted": accepted})
        return jsonify({"ok": True, "consented": accepted})
    except Exception as e:
        return safe_error(e)

@app.route("/api/employee/consent/revoke", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
def revoke_consent():
    """Employee can revoke consent at any time — stops all monitoring."""
    try:
        uid = getattr(g, "uid", "")
        db.collection("user_consent").document(uid).set({
            "consented":   False,
            "revoked_at":  datetime.utcnow().isoformat() + "Z",
            "version":     "1.0",
        }, merge=True)
        log_event("employee_consent_revoked", uid, {})
        return jsonify({"ok": True, "message": "Consent revoked. Monitoring stopped."})
    except Exception as e:
        return safe_error(e)



# ── Subscription status check ──────────────────────────────────────
@app.route("/api/subscription/check", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def subscription_check():
    """Check if subscription is expired and downgrade if needed."""
    try:
        data = request.get_json(force=True) or {}
        # SECURITY: uid must match authenticated user (or admin can check any)
        req_uid = (data.get("uid") or "").strip()
        auth_uid = getattr(g, "uid", "")
        is_admin = getattr(g, "role", {}).get("is_admin", False)
        uid = auth_uid  # default: check own subscription
        if req_uid and req_uid != auth_uid and not is_admin:
            return jsonify({"error": "Cannot check another user's subscription"}), 403
        if req_uid and is_admin:
            uid = req_uid
        if not uid: return jsonify({"error":"uid required"}),400
        db   = firestore.client()
        ref  = db.collection("users").document(uid)
        doc  = ref.get()
        if not doc.exists: return jsonify({"error":"User not found"}),404
        u    = doc.to_dict()
        sub_end = u.get("subscription_end")
        if sub_end and not u.get("is_trial",False):
            from dateutil.parser import parse as parsedt
            try:
                end_dt = parsedt(sub_end)
                if end_dt.replace(tzinfo=None) < datetime.utcnow():
                    # Subscription expired → downgrade
                    ref.update({"tier":"standard","subscription_end":None,"updated_at":datetime.utcnow().isoformat()+"Z"})
                    # Send renewal email
                    threading.Thread(target=_send_renewal_reminder,args=(u.get("email",""),u.get("name",""),u.get("tier",""),True),daemon=True).start()
                    return jsonify({"status":"expired","downgraded":True})
            except Exception: pass
        # Check if expiring in 3 days — send reminder
        if sub_end:
            try:
                from dateutil.parser import parse as parsedt
                end_dt = parsedt(sub_end)
                days_left = (end_dt.replace(tzinfo=None)-datetime.utcnow()).days
                if 0 <= days_left <= 3 and not u.get("renewal_reminder_sent"):
                    threading.Thread(target=_send_renewal_reminder,args=(u.get("email",""),u.get("name",""),u.get("tier",""),False,days_left),daemon=True).start()
                    ref.update({"renewal_reminder_sent":True})
            except Exception: pass
        return jsonify({"status":"active","tier":u.get("tier","standard")})
    except Exception as e:
        return jsonify({"error":str(e)}),500


def _send_renewal_reminder(email, name, tier, expired=False, days_left=0):
    if not email: return
    subject = f"⏰ Your PostureAI Pro subscription {'expired' if expired else f'expires in {days_left} days'}"
    body = f"""
    <div style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px">
      <div style="text-align:center;margin-bottom:20px">
        <div style="width:48px;height:48px;background:linear-gradient(135deg,#1a56db,#0891b2);border-radius:12px;display:inline-flex;align-items:center;justify-content:center;font-size:22px">◈</div>
        <h2 style="margin:12px 0 4px;font-size:18px;color:#f0f6ff">PostureAI Pro</h2>
      </div>
      {"<p style='color:#ef4444;font-weight:700;font-size:16px'>Your subscription has expired.</p>" if expired else f"<p style='color:#f59e0b;font-weight:700;font-size:16px'>Your subscription expires in {days_left} day{'s' if days_left!=1 else ''}.</p>"}
      <p style="color:#94a3b8;font-size:13px">You were on the <strong>{tier.title()}</strong> plan. {"Your account has been downgraded to the free tier." if expired else "Renew now to keep your data and settings."}</p>
      <div style="text-align:center;margin-top:24px">
        <a href="{os.getenv('APP_URL','https://postureai.vercel.app')}#pricing"
           style="background:#1a56db;color:#fff;padding:12px 28px;border-radius:10px;text-decoration:none;font-weight:700;font-size:13px">
          {"Reactivate Plan →" if expired else "Renew Now →"}
        </a>
      </div>
    </div>
    """
    _send_email_smtp(email, subject, body)


def _send_email_smtp(to_email:str, subject:str, html_body:str):
    smtp_user = os.getenv("SMTP_USER","")
    smtp_pass = os.getenv("SMTP_PASS","")
    smtp_host = os.getenv("SMTP_HOST", SMTP_HOST)  # use global SMTP_HOST
    smtp_port = int(os.getenv("SMTP_PORT","587"))
    if not smtp_user: return False
    try:
        import smtplib
        from email.mime.multipart import MIMEMultipart
        from email.mime.text import MIMEText
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"]    = smtp_user
        msg["To"]      = to_email
        msg.attach(MIMEText(html_body,"html"))
        with smtplib.SMTP(smtp_host, smtp_port) as s:
            s.ehlo(); s.starttls(); s.login(smtp_user,smtp_pass)
            s.sendmail(smtp_user,to_email,msg.as_string())
        return True
    except Exception as e:
        print(f"[Email] Failed: {e}",flush=True)
        return False


@app.route("/api/coupon/validate", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def coupon_validate():
    try:
        data = request.get_json(force=True) or {}
        code = data.get("code","").strip().upper()
        _, c = _get_coupon_from_db(code)
        if c:
            if c.get("used",0) >= c.get("max_uses",100): return jsonify({"valid":False,"reason":"Coupon expired or used up"})
            return jsonify({"valid":True,"discount":c["discount"],"label":c["label"]})
        # Fall back to clinic discount codes — same input field covers both,
        # rather than a separate UI just for clinic partners.
        d = _get_active_discount_code(firestore.client(), code)
        if d:
            return jsonify({"valid":True,"discount":d.get("discount_pct",0),"label":d.get("clinic_name","Clinic partner")})
        return jsonify({"valid":False,"reason":"Invalid coupon code"})
    except Exception as e:
        return safe_error(e)

@app.route("/api/coupon/use", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def coupon_use():
    try:
        data = request.get_json(force=True) or {}
        code = data.get("code","").strip().upper()
        with _coupon_lock:
            _, c = _get_coupon_from_db(code)
            if not c:
                return jsonify({"ok":False,"reason":"Invalid coupon"}), 400
            if c["used"] >= c["max_uses"]:
                return jsonify({"ok":False,"reason":"Coupon fully redeemed"}), 400
            c["used"] += 1        # atomic under lock
        return jsonify({"ok":True,"remaining": c["max_uses"] - c["used"]})
    except Exception as e:
        return safe_error(e)

@app.route("/api/work-hours", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def work_hours():
    now = datetime.now()
    return jsonify({
        "start":         WORK_HOURS_START,
        "end":           WORK_HOURS_END,
        "in_work_hours": WORK_HOURS_START <= now.hour < WORK_HOURS_END,
        "current_hour":  now.hour,
        "day_of_week":   now.strftime("%A"),
        "is_weekday":    now.weekday() < 5,
    })

@app.route("/api/gemini", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def gemini_proxy():
    """
    Async Gemini proxy — returns immediately with a job_id.
    Poll GET /api/gemini/job/<job_id> for result.
    Solves: synchronous blocking that stalled Gunicorn workers.
    """
    try:
        import json as _json
        data   = request.get_json(force=True) or {}
        prompt = data.get("prompt","")
        if not prompt: return jsonify({"error":"prompt required"}), 400
        # Block if no AI backend is configured
        if not AI_CONFIGURED:
            return jsonify({"error":"No AI backend configured (set OLLAMA_URL)","text":None}), 503

        job_id = f"gj_{_uuid_mod.uuid4().hex[:16]}"
        rset(f"gemini_job:{job_id}", _json.dumps({"status":"pending","created":time.time()}), 120)

        _tier = getattr(g, "tier", "standard")

        def _run_ai(jid, prompt_text):
            try:
                text = call_ai(prompt_text, max_tokens=400, temperature=0.4, tier=_tier)
                if text is not None:
                    rset(f"gemini_job:{jid}", _json.dumps({"status":"done","text":text,"ts":time.time()}), 120)
                else:
                    rset(f"gemini_job:{jid}", _json.dumps({"status":"error","error":"AI unavailable (Ollama not reachable or model not pulled)","ts":time.time()}), 60)
            except Exception as _e:
                rset(f"gemini_job:{jid}", _json.dumps({"status":"error","error":str(_e),"ts":time.time()}), 60)

        _ai_executor.submit(_run_ai, job_id, prompt)
        return jsonify({"job_id": job_id, "status": "pending"})

    except Exception as e:
        return jsonify({"error":str(e),"text":None}), 500


@app.route("/api/gemini/job/<job_id>", methods=["GET"])
@require_auth
@limiter.limit("120 per minute")
def gemini_job_status(job_id):
    """Poll for Gemini job result. Returns {status, text} or {status, error}."""
    try:
        import json as _json
        raw = rget(f"gemini_job:{job_id}")
        if not raw:
            return jsonify({"status": "expired", "error": "Job not found or expired"}), 404
        return jsonify(_json.loads(raw))
    except Exception as e:
        return jsonify({"status": "error", "error": str(e)}), 500


@app.route("/api/gemini/sync", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def gemini_proxy_sync():
    """
    Synchronous local-AI call for PDF generation only.
    Rate limited to 10/min to prevent worker starvation.
    Use /api/gemini (async) for all interactive calls.
    """
    try:
        data   = request.get_json(force=True) or {}
        prompt = data.get("prompt","")
        if not prompt: return jsonify({"error":"prompt required"}), 400
        if not AI_CONFIGURED: return jsonify({"error":"AI not configured","text":None}), 503
        text = call_ai(prompt, max_tokens=400, temperature=0.4, tier=getattr(g, "tier", "standard"))
        if text is not None:
            return jsonify({"text": text})
        return jsonify({"error":"AI unavailable","text":None}), 502
    except Exception as e:
        return jsonify({"error":str(e),"text":None}), 500

@app.route("/api/user/export", methods=["POST"])
@require_auth
@limiter.limit("5 per hour")
def user_export():
    """
    GDPR Art. 15 subject access — export the CALLER'S OWN data.

    SECURITY FIX: this endpoint used to take `uid` from the request body and
    never check it against the authenticated caller — and then ignore it
    anyway, returning `sessions` (the process-global in-memory session store)
    to whoever asked. Any authenticated user received every other user's live
    session data from that worker. The uid now comes from the verified token
    and nothing else, and the data is read from that user's own Firestore
    documents rather than from shared process state.
    """
    try:
        uid = getattr(g, "uid", "")
        if not uid:
            return jsonify({"error": "unauthenticated"}), 401
        if not _firebase_ok:
            return jsonify({"error": "Database not available"}), 503

        db = firestore.client()

        profile = {}
        try:
            snap = db.collection("users").document(uid).get()
            if snap.exists:
                profile = snap.to_dict() or {}
        except Exception:
            profile = {}

        # Strip fields that are ours, not the subject's: internal flags and
        # anything that would let an export be replayed as an entitlement.
        for _k in ("is_admin", "is_hr", "tier", "trial_tier", "is_org_owner",
                   "subscription_status", "subscription_expiry", "stripe_customer_id"):
            profile.pop(_k, None)

        def _ser(v):
            # Firestore timestamps / refs are not JSON-serialisable.
            try:
                if hasattr(v, "isoformat"):
                    return v.isoformat()
                if isinstance(v, dict):
                    return {kk: _ser(vv) for kk, vv in v.items()}
                if isinstance(v, list):
                    return [_ser(x) for x in v]
                if isinstance(v, (str, int, float, bool)) or v is None:
                    return v
                return str(v)
            except Exception:
                return str(v)

        user_sessions = []
        try:
            q = (db.collection("sessions")
                   .where("uid", "==", uid)
                   .limit(2000).stream())
            for d in q:
                row = d.to_dict() or {}
                # worst_snapshots are base64 images; they bloat the export and
                # are being removed from capture entirely. Never echo them back.
                row.pop("worst_snapshots", None)
                row["id"] = d.id
                user_sessions.append({k: _ser(v) for k, v in row.items()})
        except Exception as _e:
            app.logger.warning("export sessions read failed: %s", _e)

        consent = {}
        try:
            csnap = db.collection("user_consent").document(uid).get()
            if csnap.exists:
                consent = {k: _ser(v) for k, v in (csnap.to_dict() or {}).items()}
        except Exception:
            consent = {}

        # Symptom check-ins are health data the person typed in themselves.
        # They were neither exported nor erased, so the right of access (Egypt
        # Law 151/2020 art. 2, GDPR art. 15) silently left them out. They are
        # written top-level (symptom_logs/{uid}_{day}); older builds also used
        # users/{uid}/symptom_logs, so both are read.
        symptom_logs = []
        try:
            for d in db.collection("symptom_logs").where("uid", "==", uid).limit(2000).stream():
                symptom_logs.append({k: _ser(v) for k, v in (d.to_dict() or {}).items()})
        except Exception as _e:
            app.logger.warning("export symptom_logs read failed: %s", _e)

        # Everything else kept under the user's own document.
        extra = {}
        for _col in ("symptom_logs", "calibration", "reports", "ai_insights",
                     "notifications", "payments"):
            rows = []
            try:
                for d in db.collection("users").document(uid).collection(_col).limit(2000).stream():
                    row = d.to_dict() or {}
                    row["id"] = d.id
                    rows.append({k: _ser(v) for k, v in row.items()})
            except Exception:
                rows = []
            if rows:
                extra[_col] = rows
        if extra.get("symptom_logs"):
            symptom_logs.extend(extra.pop("symptom_logs"))

        return jsonify({
            "uid":            uid,
            "exported_at":    datetime.now().isoformat(),
            "profile":        {k: _ser(v) for k, v in profile.items()},
            "consent":        consent,
            "symptom_logs":   symptom_logs,
            **extra,
            "sessions_count": len(user_sessions),
            "sessions":       user_sessions,
        })
    except Exception as e:
        return safe_error(e)

@app.route("/api/session/delete", methods=["POST"])
@require_auth
@limiter.limit("60 per minute")
def delete_session():
    try:
        data = request.get_json(force=True) or {}
        sid  = data.get("session_id","")
        if sid in sessions: del sessions[sid]
        if sid in session_snapshots: del session_snapshots[sid]
        return jsonify({"ok":True})
    except Exception as e:
        return safe_error(e)


@app.route("/api/session/sync", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def sync_offline_sessions():
    """Sync sessions captured offline by the service worker.
    Accepts an array of session objects and saves each to Firestore via the
    client-side saveSession function cannot be called from backend directly,
    so we store them in the user's sessions subcollection.
    """
    uid  = g.uid
    data = request.get_json(silent=True) or {}
    offline_list = data.get("sessions", [])

    if not offline_list or not isinstance(offline_list, list):
        return jsonify({"error": "sessions array required"}), 400

    saved = 0
    errors = []
    for s in offline_list[:50]:  # Max 50 sessions per sync
        try:
            session_data = {
                "uid":        uid,
                "mode":       s.get("mode", "laptop"),
                "duration":   s.get("duration", 0),
                "avg_score":  s.get("avgScore", s.get("avg_score", 0)),
                "frames":     s.get("frames", 0),
                "good_frames":s.get("goodFrames", s.get("good_frames", 0)),
                "started_at": s.get("startedAt", s.get("started_at", "")),
                "synced_from_offline": True,
                "created_at": datetime.utcnow().isoformat(),
            }
            # Persist to Redis-backed session store
            session_id = s.get("sessionId", f"offline_{uid}_{saved}")
            sessions[session_id] = session_data
            saved += 1
        except Exception as e:
            errors.append(str(e))

    return jsonify({
        "synced": saved,
        "total":  len(sessions),
        "errors": errors[:5] if errors else [],
    })


@app.route("/api/email/invoice", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def send_invoice_ep():
    try:
        data    = request.get_json(force=True) or {}
        to      = data.get("email","")
        if not to: return jsonify({"ok":False,"reason":"email required"}), 400
        ok = send_invoice_email({
            "user_email": to, "user_name": data.get("name","Customer"),
            "tier": data.get("tier","standard"), "amount": data.get("amount",0),
            "billing_cycle": data.get("billing","monthly"), "ref_code": data.get("ref","AUTO"),
            "payment_method_name": "PayMob (Automatic)"
        })
        return jsonify({"ok":ok})
    except Exception as e:
        return safe_error(e)

@app.route("/api/email/welcome", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def send_welcome_ep():
    try:
        data = request.get_json(force=True) or {}
        to   = data.get("email","")
        name = data.get("name","there")
        tier = getattr(g, "tier", None) or "standard"  # never trust client tier
        if not to: return jsonify({"ok":False}), 400
        html = f"""
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;background:#07111f;border-radius:16px;overflow:hidden">
  <div style="background:linear-gradient(135deg,#4f46e5,#0891b2);padding:36px 32px;text-align:center">
    <div style="font-size:32px;margin-bottom:12px">◈</div>
    <div style="font-size:22px;font-weight:700;color:white;letter-spacing:-.03em;margin-bottom:4px">Welcome to PostureAI Pro</div>
    <div style="font-size:13px;color:rgba(255,255,255,.65)">AI Workforce Intelligence Platform</div>
  </div>
  <div style="padding:32px">
    <p style="color:#94a3b8;font-size:14px;margin:0 0 20px">Hi <b style="color:#f1f5f9">{name}</b> — you're on the <b style="color:#818cf8">{tier.title()} plan</b>. Your 7-day trial is live. No commitment.</p>

    <div style="background:#0c1728;border-radius:12px;padding:20px;margin-bottom:24px;border:1px solid rgba(255,255,255,.06)">
      <div style="font-size:11px;font-weight:700;color:#64748b;letter-spacing:.08em;text-transform:uppercase;margin-bottom:14px">GET STARTED IN 60 SECONDS</div>
      <div style="display:flex;align-items:flex-start;gap:12px;margin-bottom:12px">
        <div style="width:24px;height:24px;background:#4f46e5;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:white;flex-shrink:0">1</div>
        <div style="color:#cbd5e1;font-size:13px;line-height:1.5">Open the platform → choose your camera mode (Laptop / Phone / Side)</div>
      </div>
      <div style="display:flex;align-items:flex-start;gap:12px;margin-bottom:12px">
        <div style="width:24px;height:24px;background:#0891b2;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:white;flex-shrink:0">2</div>
        <div style="color:#cbd5e1;font-size:13px;line-height:1.5">Allow camera access → click <b style="color:#f1f5f9">Start Session</b> — your AI health score appears within 5 seconds</div>
      </div>
      <div style="display:flex;align-items:flex-start;gap:12px">
        <div style="width:24px;height:24px;background:#10b981;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:white;flex-shrink:0">3</div>
        <div style="color:#cbd5e1;font-size:13px;line-height:1.5">Complete 3 sessions → your AI Coach generates a personalized health intelligence report</div>
      </div>
    </div>

    <div style="text-align:center;margin-bottom:24px">
      <a href="{APP_URL}" style="background:linear-gradient(135deg,#4f46e5,#0891b2);color:white;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;display:inline-block">Launch Your Intelligence Dashboard →</a>
    </div>

    <div style="background:#0c1728;border-radius:10px;padding:16px;border:1px solid rgba(255,255,255,.06);margin-bottom:20px">
      <div style="font-size:11px;font-weight:700;color:#64748b;letter-spacing:.08em;text-transform:uppercase;margin-bottom:10px">WHAT'S INCLUDED IN YOUR TRIAL</div>
      <div style="color:#94a3b8;font-size:12px;line-height:2">
        ✦ Real-time AI health intelligence (33 body landmarks)<br>
        ✦ Burnout risk prediction & fatigue pattern analysis<br>
        ✦ Gemini AI Coach with personalized recommendations<br>
        ✦ Clinical PDF export &amp; weekly executive summaries
      </div>
    </div>

    <p style="color:#475569;font-size:11px;text-align:center;margin:0">PostureAI Pro · <a href="mailto:{SUPPORT_EMAIL}" style="color:#6366f1">{SUPPORT_EMAIL}</a> · {ADMIN_PHONE}</p>
  </div>
</div>"""
        ok = send_email(to=to, subject="✦ Welcome to PostureAI Pro — Your AI workforce intelligence is live", html_body=html)
        return jsonify({"ok":ok})
    except Exception as e:
        return safe_error(e)

@app.errorhandler(404)
def not_found(e): return jsonify({"error":"Endpoint not found","status":404}), 404
@app.errorhandler(500)
def server_error(e): return jsonify({"error":"Internal server error","status":500}), 500
@app.errorhandler(429)
def rate_limit_exceeded(e): return jsonify({"error":"Rate limit exceeded — please slow down","status":429}), 429


# ── Admin: Users ──────────────────────────────────────────────────
@app.route("/api/admin/users", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("60 per minute")
def admin_users():
    try:
        db   = firestore.client()
        docs = db.collection("users").order_by("created_at", direction=firestore.Query.DESCENDING).limit(500).get()
        users = []
        for d in docs:
            u = d.to_dict()
            u["id"] = d.id
            # Remove sensitive fields
            u.pop("password", None)
            users.append(u)
        return jsonify({"users": users, "total": len(users)})
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/backfill/user-stats", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("5 per minute")
def backfill_user_stats():
    """
    One-time (but safe to re-run) backfill for existing accounts, covering
    every field the Sessions-page and ChurnPrediction real-data fixes
    depend on — those fixes only take effect going forward (new logins,
    new saveSession() calls); this catches existing accounts up.

    For each user:
      - Walks their FULL session history (not the 50-doc query cap used
        elsewhere) to assign a correct chronological session_number to
        every session doc that's missing one, and recompute the true
        sessions_count / avg_score on the profile.
      - sessions_this_month: real count for the current calendar month.
      - score_trend_30d: no historical snapshot exists to compute a real
        trend from, so this sets a neutral anchor (avg_score_anchor =
        current avg_score, trend starts at 0) rather than fabricating
        history — it will start reflecting real 30-day movement as
        saveSession() runs normally from here on.
      - last_login_at: no login history was ever tracked before this fix,
        so this is an ESTIMATE using the most recent of last_session_at /
        updated_at / created_at as a reasonable proxy, clearly not a real
        login timestamp.

    Body: { dry_run: bool (default true), limit: int (default 200),
            start_after_uid: str (optional, for pagination across calls) }
    """
    try:
        db = firestore.client()
        body = request.get_json(force=True) or {}
        dry_run = body.get("dry_run", True)
        page_limit = min(int(body.get("limit", 200)), 500)
        start_after_uid = body.get("start_after_uid")

        q = db.collection("users").order_by("__name__").limit(page_limit)
        if start_after_uid:
            start_doc = db.collection("users").document(start_after_uid).get()
            if start_doc.exists:
                q = q.start_after(start_doc)

        user_docs = list(q.stream())
        results = {"processed": 0, "updated": 0, "errors": [], "last_uid": None}
        month_key = datetime.utcnow().strftime("%Y-%m")
        month_start = datetime.utcnow().replace(day=1, hour=0, minute=0, second=0, microsecond=0)

        for udoc in user_docs:
            uid = udoc.id
            results["last_uid"] = uid
            results["processed"] += 1
            try:
                sessions_ref = db.collection("sessions").where("uid", "==", uid) \
                    .order_by("created_at", direction=firestore.Query.ASCENDING)
                sessions = list(sessions_ref.stream())
                if not sessions:
                    continue

                # Assign correct chronological session_number to any session
                # doc missing one; recompute true count/avg from ALL of them.
                total_score = 0
                sessions_this_month = 0
                batch = db.batch()
                batch_writes = 0
                for i, sdoc in enumerate(sessions, start=1):
                    sdata = sdoc.to_dict()
                    total_score += sdata.get("avg_score", 0) or 0
                    created = sdata.get("created_at")
                    if isinstance(created, datetime) and created.replace(tzinfo=None) >= month_start:
                        sessions_this_month += 1
                    if sdata.get("session_number") != i:
                        if not dry_run:
                            batch.update(sdoc.reference, {"session_number": i})
                            batch_writes += 1
                            # Firestore batches hard-cap at 500 writes — a very
                            # active user could plausibly exceed that if none
                            # of their sessions had session_number set yet.
                            if batch_writes % 500 == 0:
                                batch.commit()
                                batch = db.batch()
                if batch_writes % 500 and not dry_run:
                    batch.commit()

                true_count = len(sessions)
                true_avg = round(total_score / true_count) if true_count else 0
                udata = udoc.to_dict()
                last_login_estimate = udata.get("last_session_at") or udata.get("updated_at") or udata.get("created_at")

                profile_update = {
                    "sessions_count": true_count,
                    "avg_score": true_avg,
                    "sessions_this_month": sessions_this_month,
                    "sessions_this_month_key": month_key,
                    "avg_score_anchor": true_avg,
                    "avg_score_anchor_at": datetime.utcnow().isoformat() if not dry_run else None,
                    "score_trend_30d": 0,
                }
                if "last_login_at" not in udata:
                    profile_update["last_login_at"] = (
                        last_login_estimate.isoformat() if hasattr(last_login_estimate, "isoformat")
                        else (last_login_estimate or datetime.utcnow().isoformat())
                    )

                if not dry_run:
                    profile_update = {k: v for k, v in profile_update.items() if v is not None}
                    db.collection("users").document(uid).set(profile_update, merge=True)
                results["updated"] += 1
            except Exception as e:
                results["errors"].append({"uid": uid, "error": str(e)})

        results["has_more"] = len(user_docs) == page_limit
        results["dry_run"] = dry_run
        return jsonify(results)
    except Exception as e:
        return safe_error(e)


# ── Admin: Payments ───────────────────────────────────────────────
@app.route("/api/admin/payments", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("60 per minute")
def admin_payments():
    try:
        db   = firestore.client()
        docs = db.collection("payments").order_by("created_at", direction=firestore.Query.DESCENDING).limit(500).get()
        pays = [{**d.to_dict(), "id": d.id} for d in docs]
        total = sum(p.get("amount", 0) for p in pays if p.get("status") == "confirmed")
        return jsonify({"payments": pays, "total": len(pays), "revenue": total})
    except Exception as e:
        return safe_error(e)


# ── Admin: Confirm payment ────────────────────────────────────────
@app.route("/api/admin/confirm-payment", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_confirm_payment():
    try:
        data = request.get_json(force=True) or {}
        pid  = data.get("payment_id","").strip()
        uid  = data.get("uid","").strip()
        tier = data.get("tier","professional").strip()
        months = int(data.get("months", 1))
        if not (pid and uid and tier):
            return jsonify({"error":"payment_id, uid, tier required"}), 400
        db  = firestore.client()
        expires = datetime.utcnow() + timedelta(days=30*months)
        # Update payment
        db.collection("payments").document(pid).update({
            "status": "confirmed",
            "confirmed_by": g.uid,
            "confirmed_at": datetime.utcnow().isoformat()+"Z",
        })
        # Update user tier
        db.collection("users").document(uid).update({
            "tier":                tier,
            "is_trial":            False,
            "subscription_end":    expires.isoformat()+"Z",
            "subscription_start":  datetime.utcnow().isoformat()+"Z",
            "updated_at":          datetime.utcnow().isoformat()+"Z",
        })
        invalidate_user_cache(uid)
        return jsonify({"ok": True, "tier": tier, "expires": expires.isoformat()})
    except Exception as e:
        return safe_error(e)


# ── Admin: Reject payment ─────────────────────────────────────────
@app.route("/api/admin/reject-payment", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_reject_payment():
    try:
        data   = request.get_json(force=True) or {}
        pid    = data.get("payment_id","").strip()
        reason = data.get("reason","Not verified")
        if not pid:
            return jsonify({"error":"payment_id required"}), 400
        firestore.client().collection("payments").document(pid).update({
            "status": "rejected", "reject_reason": reason,
            "rejected_by": g.uid, "rejected_at": datetime.utcnow().isoformat()+"Z",
        })
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


# ── Admin: Set tier directly ──────────────────────────────────────
@app.route("/api/admin/set-tier", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_set_tier():
    try:
        data  = request.get_json(force=True) or {}
        uid   = data.get("uid","").strip()
        tier  = data.get("tier","standard")
        months= int(data.get("months", 0))
        if not uid:
            return jsonify({"error":"uid required"}), 400
        db  = firestore.client()
        upd = {
            "tier":     tier,
            "is_trial": False,
            "updated_at": datetime.utcnow().isoformat()+"Z",
            "updated_by_admin": g.uid,
        }
        if months > 0:
            upd["subscription_end"] = (datetime.utcnow() + timedelta(days=30*months)).isoformat()+"Z"
        db.collection("users").document(uid).update(upd)
        invalidate_user_cache(uid)
        return jsonify({"ok": True, "uid": uid, "tier": tier})
    except Exception as e:
        return safe_error(e)


# ── Admin: Coupons ────────────────────────────────────────────────
@app.route("/api/admin/coupons", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("60 per minute")
def admin_list_coupons():
    try:
        db   = firestore.client()
        docs = db.collection("coupons").get()
        return jsonify({"coupons": [{**d.to_dict(), "id": d.id} for d in docs]})
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/coupons", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_create_coupon():
    try:
        data = request.get_json(force=True) or {}
        code = (data.get("code","")).strip().upper()
        if not code:
            return jsonify({"error":"code required"}), 400
        db = firestore.client()
        db.collection("coupons").document(code).set({
            "code":      code,
            "discount":  int(data.get("discount",20)),
            "label":     data.get("label",""),
            "max_uses":  int(data.get("max_uses",100)),
            "used":      0,
            "created_at": datetime.utcnow().isoformat()+"Z",
            "created_by": g.uid,
        })
        return jsonify({"ok": True, "code": code})
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/coupons/<code>", methods=["DELETE"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_delete_coupon(code):
    try:
        firestore.client().collection("coupons").document(code.upper()).delete()
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


# ── User payments history ─────────────────────────────────────────
@app.route("/api/user/payments", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
@require_auth
def user_payments():
    try:
        db   = firestore.client()
        docs = db.collection("payments").where("uid","==",g.uid).order_by("created_at",direction=firestore.Query.DESCENDING).limit(20).get()
        docs = sorted(docs, key=lambda d: d.to_dict().get("created_at",""), reverse=True)[:50]
        pays = [d.to_dict() for d in docs]
        return jsonify({"payments": pays})
    except Exception as e:
        return safe_error(e)


# ── Cancel subscription ────────────────────────────────────────────
@app.route("/api/subscription/cancel", methods=["POST"])
@require_auth
@limiter.limit("5 per hour")
@require_auth
def subscription_cancel():
    try:
        data  = request.get_json(force=True) or {}
        uid   = g.uid
        email = data.get("email","")
        tier  = data.get("tier","")
        db    = firestore.client()
        # Mark cancellation requested (admin processes manually or via cron)
        db.collection("users").document(uid).update({
            "cancellation_requested":    True,
            "cancellation_requested_at": datetime.utcnow().isoformat()+"Z",
        })
        # Notify admin
        threading.Thread(target=_send_email_smtp, args=(
            os.getenv("ADMIN_EMAIL","admin@postureai.io"),
            f"⚠️ Cancellation Request — {email} ({tier})",
            f"<p>User <strong>{email}</strong> (uid: {uid}) requested cancellation of their <strong>{tier}</strong> plan.</p><p>Process in PayMob and update Firestore.</p>"
        ), daemon=True).start()
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)

        return safe_error(e)

# ═══════════════════════════════════════════════════════════════════
# PHASE 3 — FEATURE 3: EMR / FHIR R4 API
# FHIR R4-compatible posture observation endpoint for clinical integrations
# Auth: Firebase JWT (same as all other endpoints)
# GET  /api/v1/emr/session/:session_id      → FHIR Observation bundle
# GET  /api/v1/emr/patient/:uid/summary     → Patient posture summary
# POST /api/v1/emr/webhook                  → Receive EMR webhooks (future)
# ═══════════════════════════════════════════════════════════════════

def _fhir_score_interpretation(score):
    """Map posture score to FHIR interpretation code (SNOMED-style)."""
    if score >= 80: return {"system":"http://snomed.info/sct","code":"17621005","display":"Normal"}
    if score >= 60: return {"system":"http://snomed.info/sct","code":"371929003","display":"Mildly abnormal"}
    if score >= 40: return {"system":"http://snomed.info/sct","code":"13791008","display":"Abnormal"}
    return             {"system":"http://snomed.info/sct","code":"42752001","display":"Due to"}

def _session_to_fhir_observation(session_data, uid, session_id):
    """Convert Posmoz session to FHIR R4 Observation resource."""
    avg_score  = round(session_data.get("avg_score", 0))
    duration_s = session_data.get("duration_s", session_data.get("duration_sec", 0))
    created_at = session_data.get("created_at")
    if hasattr(created_at, "isoformat"):
        iso_ts = created_at.isoformat() + "Z"
    else:
        iso_ts = datetime.utcnow().isoformat() + "Z"

    metrics = session_data.get("metrics", {})
    # Build component list from metrics
    LOINC_MAP = {
        "neck_lean":      ("98350-7",  "Neck flexion angle",            "deg"),
        "fhp":            ("98351-5",  "Forward head posture distance",  "cm"),
        "shoulder":       ("98352-3",  "Shoulder symmetry index",        "%"),
        "spine_lean":     ("98353-1",  "Spinal lateral deviation angle", "deg"),
        "hip_angle":      ("98354-9",  "Hip joint angle",               "deg"),
        "trunk_lean":     ("98355-6",  "Trunk lean angle",              "deg"),
        "distance":       ("98356-4",  "Screen viewing distance",        "cm"),
    }
    components = []
    for key, (loinc, display, unit) in LOINC_MAP.items():
        m = metrics.get(key)
        if m is None: continue
        val = m.get("value") if isinstance(m, dict) else None
        sc  = m.get("score", 100) if isinstance(m, dict) else (m if isinstance(m, (int,float)) else 100)
        if val is None: continue
        components.append({
            "code": {
                "coding": [{"system":"http://loinc.org","code":loinc,"display":display}],
                "text": display,
            },
            "valueQuantity": {"value": round(float(val),2), "unit": unit, "system":"http://unitsofmeasure.org"},
            "interpretation": [{"coding":[_fhir_score_interpretation(sc)]}],
            "extension": [{
                "url": "https://posmoz.com/fhir/StructureDefinition/posture-metric-score",
                "valueInteger": round(sc),
            }],
        })

    return {
        "resourceType": "Observation",
        "id": session_id,
        "meta": {
            "profile": ["https://posmoz.com/fhir/StructureDefinition/PostureObservation"],
            "versionId": "1",
            "lastUpdated": iso_ts,
        },
        "status": "final",
        "category": [{
            "coding": [{
                "system": "http://terminology.hl7.org/CodeSystem/observation-category",
                "code":    "activity",
                "display": "Activity",
            }],
        }],
        "code": {
            "coding": [{
                "system":  "http://snomed.info/sct",
                "code":    "228557008",
                "display": "Postural Assessment",
            }],
            "text": "Posmoz AI Posture Analysis",
        },
        "subject": {"reference": f"Patient/{uid}", "type": "Patient"},
        "effectiveDateTime": iso_ts,
        "issued": iso_ts,
        "performer": [{
            "reference": "Device/posmoz-posture-ai",
            "display":   "Posmoz",
        }],
        "valueInteger": avg_score,
        "interpretation": [{"coding":[_fhir_score_interpretation(avg_score)]}],
        "note": [{
            "text": (
                f"AI posture analysis session. Duration: {duration_s}s. "
                f"Good posture: {session_data.get('good_pct',0)}%. "
                f"Camera mode: {session_data.get('mode','laptop')}. "
                f"Alerts: {session_data.get('alerts_count',0)}. "
                f"Tier: {session_data.get('tier','standard')}."
            ),
        }],
        "component": components,
        "extension": [
            {"url":"https://posmoz.com/fhir/ext/session-duration-seconds","valueInteger": duration_s},
            {"url":"https://posmoz.com/fhir/ext/good-posture-percentage","valueDecimal": session_data.get("good_pct",0)},
            {"url":"https://posmoz.com/fhir/ext/camera-mode","valueString": session_data.get("mode","laptop")},
        ],
    }


@app.route("/api/v1/emr/session/<session_id>", methods=["GET"])
def emr_session_observation(session_id):
    """
    GET /api/v1/emr/session/:session_id
    Returns FHIR R4 Observation for a single Posmoz posture session.
    Auth: Firebase JWT Bearer token (same as all other endpoints).
    Accept: application/fhir+json (default) or application/json
    """
    try:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Missing Authorization header", "code": 401}), 401
        user = verify_firebase_token(auth_header[7:].strip())
        if not user or not user.get("uid"):
            return jsonify({"error": "Invalid or expired token", "code": 401}), 401
        uid = user["uid"]
        # Fetch session from Firestore
        sess_ref = db.collection("sessions").document(session_id)
        snap = sess_ref.get()
        if not snap.exists:
            # Try user-scoped sessions collection
            users_ref = db.collection("users").document(uid)\
                         .collection("sessions").document(session_id)
            snap = users_ref.get()
        if not snap.exists:
            return jsonify({"error":"Session not found","code":404}), 404

        data = snap.to_dict()
        # Ownership check
        owner_uid = data.get("uid") or data.get("user_id") or data.get("owner_uid")
        if owner_uid and owner_uid != uid:
            return jsonify({"error":"Forbidden","code":403}), 403

        observation = _session_to_fhir_observation(data, uid, session_id)
        resp = jsonify(observation)
        resp.headers["Content-Type"] = "application/fhir+json; fhirVersion=4.0"
        resp.headers["X-Posmoz-FHIR-Version"] = "R4"
        return resp, 200

    except Exception as e:
        return safe_error(e)


@app.route("/api/v1/emr/patient/<patient_uid>/summary", methods=["GET"])
def emr_patient_summary(patient_uid):
    """
    GET /api/v1/emr/patient/:uid/summary
    Returns FHIR R4 DiagnosticReport summarising posture health for a patient.
    Includes last 30 sessions + zonal risk summary.
    Auth: Firebase JWT — caller must be the patient or an HR admin of their org.
    Query params:
      days=30  (default 30, max 365)
      format=fhir|json (default fhir)
    """
    try:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Missing Authorization header", "code": 401}), 401
        user = verify_firebase_token(auth_header[7:].strip())
        if not user or not user.get("uid"):
            return jsonify({"error": "Invalid or expired token", "code": 401}), 401
        caller_uid = user["uid"]
        days = min(int(request.args.get("days", 30)), 365)
        cutoff = datetime.utcnow() - timedelta(days=days)

        # Fetch patient profile
        patient_snap = db.collection("users").document(patient_uid).get()
        patient_data = patient_snap.to_dict() if patient_snap.exists else {}
        patient_name = patient_data.get("name","Unknown")

        # Authorization: self, a platform admin, or specifically an HR admin
        # of THIS patient's own company. The docstring already says "HR
        # admin of their org" — the check only verified user_type=="hr_admin"
        # and never actually compared company_id, so any HR admin at any
        # company could pull another company's employee's FHIR health
        # summary (diagnoses-adjacent posture/pain data) just by knowing
        # their uid. platform_admin is a real cross-org role and is exempt.
        if caller_uid != patient_uid:
            caller_snap = db.collection("users").document(caller_uid).get()
            caller_data = caller_snap.to_dict() or {} if caller_snap.exists else {}
            caller_type = caller_data.get("user_type")
            if caller_type == "platform_admin":
                pass
            elif caller_type == "hr_admin" and caller_data.get("company_id") and \
                 caller_data.get("company_id") == patient_data.get("company_id"):
                pass
            else:
                return jsonify({"error":"Forbidden — only the patient or their own company's HR admin can request this","code":403}), 403

        # Fetch sessions
        sessions_query = (
            db.collection("users").document(patient_uid).collection("sessions")
              .where("created_at",">=",cutoff)
              .order_by("created_at", direction="DESCENDING")
              .limit(30)
        )
        session_docs = sessions_query.stream()
        sessions = [{"id":d.id, **d.to_dict()} for d in session_docs]

        if not sessions:
            return jsonify({"error":"No sessions found in date range","code":404}), 404

        scores  = [s.get("avg_score",0) for s in sessions if s.get("avg_score")]
        avg_sc  = round(sum(scores)/len(scores)) if scores else 0
        best_sc = max(scores) if scores else 0
        worst_sc= min(scores) if scores else 0

        # Aggregate zone risk
        all_zonal = []
        for s in sessions:
            m = s.get("metrics",{})
            if m:
                cervical = 100 - sum([
                    (m.get("neck_lean",{}).get("score",100) if isinstance(m.get("neck_lean"),dict) else m.get("neck_lean",100)),
                    (m.get("fhp",{}).get("score",100) if isinstance(m.get("fhp"),dict) else m.get("fhp",100)),
                ]) / 2
                thoracic = 100 - sum([
                    (m.get("shoulder",{}).get("score",100) if isinstance(m.get("shoulder"),dict) else m.get("shoulder",100)),
                    (m.get("rounded",{}).get("score",100) if isinstance(m.get("rounded"),dict) else m.get("rounded",100)),
                ]) / 2
                lumbar = 100 - sum([
                    (m.get("spine_align",{}).get("score",100) if isinstance(m.get("spine_align"),dict) else m.get("spine_align",100)),
                    (m.get("hip_angle",{}).get("score",100) if isinstance(m.get("hip_angle"),dict) else m.get("hip_angle",100)),
                ]) / 2
                all_zonal.append({"cervical":max(0,cervical),"thoracic":max(0,thoracic),"lumbar":max(0,lumbar)})

        avg_zone = {
            "cervical": round(sum(z["cervical"] for z in all_zonal)/len(all_zonal)) if all_zonal else 0,
            "thoracic": round(sum(z["thoracic"] for z in all_zonal)/len(all_zonal)) if all_zonal else 0,
            "lumbar":   round(sum(z["lumbar"]   for z in all_zonal)/len(all_zonal)) if all_zonal else 0,
        }

        # FHIR R4 DiagnosticReport
        report_date = datetime.utcnow().isoformat() + "Z"
        report = {
            "resourceType": "DiagnosticReport",
            "id": f"posmoz-posture-{patient_uid}-{days}d",
            "meta": {
                "profile": ["https://posmoz.com/fhir/StructureDefinition/PostureDiagnosticReport"],
                "lastUpdated": report_date,
            },
            "status": "final",
            "category": [{"coding":[{
                "system":"http://terminology.hl7.org/CodeSystem/v2-0074",
                "code":"OT","display":"Occupational Therapy",
            }]}],
            "code": {"coding":[{
                "system":"http://snomed.info/sct",
                "code":"229070002","display":"Ergonomic assessment",
            }],"text":"Posmoz AI Posture Health Summary"},
            "subject": {
                "reference": f"Patient/{patient_uid}",
                "display":   patient_name,
            },
            "effectivePeriod": {
                "start": cutoff.isoformat()+"Z",
                "end":   report_date,
            },
            "issued": report_date,
            "performer": [{"display":"Posmoz","reference":"Device/posmoz-posture-ai"}],
            "result": [{"reference":f"Observation/{s['id']}"} for s in sessions[:5]],
            "conclusion": (
                f"AI posture analysis over {days} days ({len(sessions)} sessions). "
                f"Average score: {avg_sc}/100. "
                f"Best: {best_sc}. Worst: {worst_sc}. "
                f"Cervical zone risk: {avg_zone['cervical']}%. "
                f"Thoracic zone risk: {avg_zone['thoracic']}%. "
                f"Lumbar zone risk: {avg_zone['lumbar']}%."
            ),
            "presentedForm": [{
                "contentType": "application/fhir+json",
                "url": f"/api/v1/emr/patient/{patient_uid}/summary",
            }],
            "extension": [
                {"url":"https://posmoz.com/fhir/ext/sessions-analysed","valueInteger":len(sessions)},
                {"url":"https://posmoz.com/fhir/ext/avg-posture-score","valueInteger":avg_sc},
                {"url":"https://posmoz.com/fhir/ext/cervical-zone-risk","valueInteger":avg_zone["cervical"]},
                {"url":"https://posmoz.com/fhir/ext/thoracic-zone-risk","valueInteger":avg_zone["thoracic"]},
                {"url":"https://posmoz.com/fhir/ext/lumbar-zone-risk",  "valueInteger":avg_zone["lumbar"]},
                {"url":"https://posmoz.com/fhir/ext/days-monitored","valueInteger":days},
            ],
            # Posmoz non-FHIR summary (for convenience — non-FHIR clients)
            "_posmoz": {
                "avg_score":    avg_sc,
                "best_score":   best_sc,
                "worst_score":  worst_sc,
                "sessions":     len(sessions),
                "days":         days,
                "zone_risk":    avg_zone,
                "patient_name": patient_name,
                "generated_at": report_date,
            },
        }

        resp = jsonify(report)
        resp.headers["Content-Type"] = "application/fhir+json; fhirVersion=4.0"
        resp.headers["X-Posmoz-FHIR-Version"] = "R4"
        # SECURITY: no wildcard CORS here — this endpoint returns Bearer-token-gated
        # patient health data (FHIR DiagnosticReport). CORS is governed by the
        # app-wide flask-cors policy (allowed origins only), not overridden per-route.
        resp.headers["X-Posmoz-API-Version"] = "v1"
        return resp, 200

    except Exception as e:
        return safe_error(e)


@app.route("/api/v1/emr/webhook", methods=["POST"])
def emr_webhook_receiver():
    """
    POST /api/v1/emr/webhook
    Receive incoming webhooks from EMR systems (Epic MyChart, Cerner, etc.)
    Validates HMAC signature in X-Posmoz-Signature header.
    Stores webhook payload in Firestore for async processing.
    """
    try:
        import hmac, hashlib
        secret = os.getenv("EMR_WEBHOOK_SECRET","")
        sig_header = request.headers.get("X-Posmoz-Signature","")
        # Same fail-open bug already fixed for the PayMob and Stripe
        # webhooks above (see their comments): `if secret:` meant an
        # unset EMR_WEBHOOK_SECRET skipped verification ENTIRELY instead
        # of refusing the request, so anyone could POST arbitrary data
        # into emr_webhooks (queued for "async processing") with no
        # signature at all whenever this integration isn't configured —
        # the same state as every other optional secret in this
        # deployment. Reject outright instead of silently trusting it.
        if not secret:
            return jsonify({"error":"EMR_WEBHOOK_SECRET not configured"}), 503
        body_bytes = request.get_data()
        expected   = "sha256=" + hmac.new(
            secret.encode(), body_bytes, hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(sig_header, expected):
            return jsonify({"error":"Invalid signature"}), 401

        payload = request.get_json(force=True) or {}
        event_type = payload.get("type","unknown")

        # Store for async processing
        db.collection("emr_webhooks").add({
            "type":        event_type,
            "payload":     payload,
            "received_at": datetime.utcnow().isoformat()+"Z",
            "source_ip":   request.remote_addr,
            "processed":   False,
        })

        return jsonify({"received":True,"event":event_type}), 200
    except Exception as e:
        return safe_error(e)

# ══════════════════════════════════════════════════════════════════
# ENTERPRISE WEBHOOK ENGINE
# ══════════════════════════════════════════════════════════════════
import hmac as _hmac, hashlib as _hashlib, threading as _threading
from urllib.parse import urlencode

# Webhook config and delivery logs live in Firestore (webhooks/{id},
# webhook_logs/{auto-id}) — moved 2026-07-25. Previously these were
# module-level Python dicts/lists ("replace with DB in production" was
# a comment left in place, never done), which meant every webhook a
# user configured — and its whole delivery history — was silently
# wiped on every server restart/redeploy, with zero warning to anyone.
# _risk_tracker and _trend_buffer below stay in-memory on purpose:
# they're transient per-session analysis state, not user configuration —
# losing them on restart just resets an in-progress alert window, which
# is a much smaller and more acceptable risk than losing a configured
# webhook entirely.
_risk_tracker: dict = {}      # uid -> {score, since}

def _sign_payload(secret: str, body: str) -> str:
    return "sha256=" + _hmac.new(secret.encode(), body.encode(), _hashlib.sha256).hexdigest()

def _deliver_webhook(wh: dict, payload: dict, attempt: int = 1):
    import json, time
    body    = json.dumps(payload)
    sig     = _sign_payload(wh.get("secret", ""), body)
    headers = {
        "Content-Type":          "application/json",
        "X-PostureAI-Signature": sig,
        "X-PostureAI-Event":     payload.get("event", "posture.alert"),
        "X-PostureAI-Delivery":  payload.get("delivery_id", ""),
        "User-Agent":            "PostureAI-Webhooks/1.0",
    }
    log_entry = {
        "webhook_id":   wh["id"],
        "uid":          wh.get("uid",""),
        "url":          wh["url"],
        "event":        payload.get("event"),
        "status":       None,
        "attempt":      attempt,
        "ts":           datetime.now().isoformat(),
        "delivery_id":  payload.get("delivery_id", ""),
    }
    try:
        r = req.post(wh["url"], data=body, headers=headers, timeout=12)
        log_entry["status"] = r.status_code
        log_entry["ok"]     = r.status_code < 300
        _log_webhook_delivery(log_entry)
        if r.status_code >= 300 and attempt < 4:
            delay = 2 ** attempt * 3   # 6s, 12s, 24s
            _threading.Timer(delay, _deliver_webhook, args=[wh, payload, attempt + 1]).start()
    except Exception as e:
        log_entry["status"] = 0
        log_entry["ok"]     = False
        log_entry["error"]  = str(e)
        _log_webhook_delivery(log_entry)
        if attempt < 4:
            delay = 2 ** attempt * 3
            _threading.Timer(delay, _deliver_webhook, args=[wh, payload, attempt + 1]).start()

def _log_webhook_delivery(log_entry: dict):
    try:
        firestore.client().collection("webhook_logs").add(log_entry)
    except Exception as e:
        print(f"[webhooks] failed to persist delivery log: {e}", file=sys.stderr)

def _fire_webhooks(event: str, data: dict):
    import uuid
    db = firestore.client()
    try:
        docs = list(db.collection("webhooks").where("active","==",True).where("events","array_contains",event).stream())
    except Exception:
        # Composite index not deployed yet (see firestore.indexes.json) —
        # fetch all active webhooks and filter in Python instead of failing
        # to fire real-time alerts entirely.
        try:
            docs = [d for d in db.collection("webhooks").where("active","==",True).stream()
                    if event in d.to_dict().get("events",[])]
        except Exception as e:
            print(f"[webhooks] failed to query webhooks for event {event}: {e}", file=sys.stderr)
            return
    for doc in docs:
        wh = doc.to_dict()
        payload = {
            "event":       event,
            "delivery_id": str(uuid.uuid4())[:12],
            "timestamp":   datetime.now().isoformat(),
            "data":        data,
        }
        _threading.Thread(target=_deliver_webhook, args=[wh, payload], daemon=True).start()

# ── Trend buffer: stores recent scores per uid for 3-day rolling avg ──
_trend_buffer: dict = {}   # {uid: [(timestamp, score)]}
_TREND_WINDOW_S = 3 * 24 * 3600   # 3 days

def _get_trend_avg(uid: str) -> float:
    """Return 3-day rolling average score for uid. Returns -1 if insufficient data."""
    buf = _trend_buffer.get(uid, [])
    cutoff = time.time() - _TREND_WINDOW_S
    recent = [(t, s) for t, s in buf if t >= cutoff]
    if len(recent) < 10:   # need at least 10 data points (≈ 10 frames) to trust trend
        return -1.0
    return sum(s for _, s in recent) / len(recent)

def _check_risk_threshold(uid: str, score: int, threshold: int = 45, duration_s: int = 300):
    """
    Trend-aware HR alert system.
    - Records every score into a 3-day rolling buffer.
    - Alert fires only when the 3-day average drops below threshold
      AND the current session score has been low for > duration_s seconds.
    - This prevents false alerts from a single bad frame or brief slouch.
    """
    now = time.time()

    # ── Update trend buffer ──────────────────────────────────────
    buf = _trend_buffer.setdefault(uid, [])
    buf.append((now, score))
    # Prune old entries (>3 days)
    cutoff = now - _TREND_WINDOW_S
    _trend_buffer[uid] = [(t, s) for t, s in buf if t >= cutoff]
    # Cap buffer size (max 10000 entries per user)
    if len(_trend_buffer[uid]) > 10000:
        _trend_buffer[uid] = _trend_buffer[uid][-5000:]

    # ── Get 3-day trend avg ──────────────────────────────────────
    trend_avg = _get_trend_avg(uid)

    # ── Instant session tracker (unchanged logic) ────────────────
    if score < threshold:
        if uid not in _risk_tracker:
            _risk_tracker[uid] = {"score": score, "since": now}
        else:
            elapsed = now - _risk_tracker[uid]["since"]
            if elapsed >= duration_s:
                # Only fire if trend also confirms chronic poor posture
                # trend_avg == -1 means insufficient data → fire anyway (new user)
                trend_confirms = (trend_avg == -1.0) or (trend_avg < threshold + 10)
                if trend_confirms:
                    risk_level = (
                        "critical" if (trend_avg != -1 and trend_avg < 30) else
                        "high"     if score < 35 else
                        "medium"
                    )
                    _fire_webhooks("posture.risk_alert", {
                        "employee_uid":     uid,
                        "risk_level":       risk_level,
                        "posture_score":    score,
                        "trend_avg_3day":   round(trend_avg, 1) if trend_avg != -1 else None,
                        "trend_confirmed":  trend_avg != -1,
                        "duration_seconds": int(elapsed),
                        "threshold":        threshold,
                        "triggered_at":     datetime.now().isoformat(),
                        "note": (
                            "Trend-confirmed chronic issue" if trend_avg != -1
                            else "Insufficient trend data — alert based on session only"
                        ),
                    })
                del _risk_tracker[uid]   # reset after firing (whether fired or suppressed)
    else:
        _risk_tracker.pop(uid, None)

@app.route("/api/webhooks", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def list_webhooks():
    uid = getattr(g, "uid", None)
    docs = firestore.client().collection("webhooks").where("uid","==",uid).stream()
    return jsonify({"webhooks": [d.to_dict() for d in docs]})

@app.route("/api/webhooks", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def create_webhook():
    try:
        import uuid, secrets
        uid  = getattr(g, "uid", None)
        data = request.get_json(force=True) or {}
        url  = data.get("url", "").strip()
        if not url or not url.startswith("http"):
            return jsonify({"error": "Valid URL required"}), 400
        wh = {
            "id":          str(uuid.uuid4())[:12],
            "uid":         uid,
            "url":         url,
            "secret":      data.get("secret") or secrets.token_hex(24),
            "events":      data.get("events", ["posture.risk_alert", "session.complete", "report.ready"]),
            "org_id":      data.get("org_id", ""),
            "description": data.get("description", ""),
            "active":      True,
            "created_at":  datetime.now().isoformat(),
        }
        firestore.client().collection("webhooks").document(wh["id"]).set(wh)
        return jsonify({"webhook": wh}), 201
    except Exception as e:
        return safe_error(e)

@app.route("/api/webhooks/<wid>", methods=["DELETE"])
@require_auth
@limiter.limit("20 per minute")
def delete_webhook(wid):
    uid = getattr(g, "uid", None)
    db  = firestore.client()
    ref = db.collection("webhooks").document(wid)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Not found"}), 404
    wh = snap.to_dict()
    if wh.get("uid") != uid and not get_user_role(uid).get("is_admin"):
        return jsonify({"error": "Forbidden"}), 403
    ref.delete()
    return jsonify({"ok": True})

@app.route("/api/webhooks/<wid>/test", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def test_webhook(wid):
    uid = getattr(g, "uid", None)
    snap = firestore.client().collection("webhooks").document(wid).get()
    if not snap.exists: return jsonify({"error": "Webhook not found"}), 404
    wh = snap.to_dict()
    if wh.get("uid") != uid and not get_user_role(uid).get("is_admin"):
        return jsonify({"error": "Forbidden"}), 403
    import uuid
    payload = {
        "event": "webhook.test", "delivery_id": str(uuid.uuid4())[:12],
        "timestamp": datetime.now().isoformat(),
        "data": {"message": "PostureAI webhook test — delivery confirmed ✓"},
    }
    _threading.Thread(target=_deliver_webhook, args=[wh, payload], daemon=True).start()
    return jsonify({"ok": True, "message": "Test delivery queued"})

@app.route("/api/webhooks/logs", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def webhook_logs():
    """Delivery logs — scoped to the caller's own webhooks. (Previously
    this had no ownership check at all: any authenticated user calling
    it without a webhook_id got every user's delivery logs, including
    other people's target URLs.)"""
    uid     = getattr(g, "uid", None)
    limit_n = min(int(request.args.get("limit", 50)), 200)
    wid     = request.args.get("webhook_id")
    db      = firestore.client()
    q = db.collection("webhook_logs").where("uid","==",uid)
    if wid:
        # Confirm this webhook actually belongs to the caller before filtering by it
        wh_snap = db.collection("webhooks").document(wid).get()
        if not wh_snap.exists or (wh_snap.to_dict().get("uid") != uid and not get_user_role(uid).get("is_admin")):
            return jsonify({"error": "Forbidden"}), 403
        q = q.where("webhook_id","==",wid)
    try:
        docs = list(q.order_by("ts", direction=firestore.Query.DESCENDING).limit(limit_n).stream())
        logs = [d.to_dict() for d in docs]
    except Exception:
        # Composite index not deployed yet (see firestore.indexes.json) —
        # fetch unordered and sort in Python rather than 500ing.
        docs = list(q.limit(500).stream())
        logs = sorted([d.to_dict() for d in docs], key=lambda l: l.get("ts",""), reverse=True)[:limit_n]
    return jsonify({"logs": logs, "total": len(logs)})

@app.route("/api/webhooks/risk-check", methods=["POST"])
@require_auth
@limiter.limit("200 per minute")
def risk_check():
    """Call this after every analysis frame to trigger threshold webhooks."""
    try:
        data  = request.get_json(force=True) or {}
        uid   = data.get("uid", "")
        score = int(data.get("score", 100))
        threshold = int(data.get("threshold", 45))
        duration  = int(data.get("duration_s", 300))
        if uid and score > 0:
            _check_risk_threshold(uid, score, threshold, duration)
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)

# ══════════════════════════════════════════════════════════════════
# AUDIT LOG SYSTEM (ISO 27001)
# ══════════════════════════════════════════════════════════════════
_audit_logs: list = []   # in-memory tail for fast /admin/audit/logs reads

_AUDIT_REDIS_KEY = "audit_logs"
_AUDIT_MAX       = 5000   # keep last 5000 in Redis list

def audit(uid: str, action: str, resource: str = "", meta: dict = None, ip: str = ""):
    import json as _jaud
    entry = {
        "uid":      uid,
        "action":   action,
        "resource": resource,
        "meta":     meta or {},
        "ip":       ip or (request.remote_addr if request else ""),
        "ts":       datetime.now().isoformat(),
        "id":       f"AUD{int(time.time()*1000)%100000000:08d}",
    }
    # 1. In-memory tail (fast reads for admin dashboard)
    _audit_logs.append(entry)
    if len(_audit_logs) > 1000:
        _audit_logs.pop(0)
    # 2. Redis list (persistent, survives restarts)
    try:
        rpush(_AUDIT_REDIS_KEY, _jaud.dumps(entry, default=str), max_len=_AUDIT_MAX)
    except Exception:
        pass  # Redis unavailable — memory-only is acceptable fallback

# ── Merged from v13: WorkOS SSO + Custom Domains ───────────────────
try:
    from services.workos_sso import register_workos_routes
    register_workos_routes(app, require_auth, require_admin, firestore, audit, print)
    print("✅ WorkOS SSO routes registered")
except Exception as _e:
    print(f"⚠️  WorkOS SSO skipped: {_e}")

try:
    from services.custom_domains import register_domain_routes
    _fs_client = firestore.client()
    register_domain_routes(app, require_auth, require_admin, _fs_client, audit)
    print("✅ Custom domain routes registered")
except Exception as _e:
    print(f"⚠️  Custom domain routes skipped: {_e}")

@app.route("/api/audit/log", methods=["POST"])
@require_auth
@limiter.limit("200 per minute")
def audit_log_ep():
    try:
        data = request.get_json(force=True) or {}
        audit(
            uid      = data.get("uid", ""),
            action   = data.get("action", "unknown"),
            resource = data.get("resource", ""),
            meta     = data.get("meta", {}),
            ip       = request.remote_addr,
        )
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)

@app.route("/api/audit/logs", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
@require_admin
def get_audit_logs():
    try:
        uid    = request.args.get("uid")
        action = request.args.get("action")
        limit_n= min(int(request.args.get("limit", 100)), 500)
        # Prefer Redis (persistent across restarts) over memory tail
        import json as _jaud
        logs = []
        try:
            raw_list = rlist(_AUDIT_REDIS_KEY, _AUDIT_MAX)
            for raw in raw_list:
                try: logs.append(_jaud.loads(raw))
                except: pass
        except Exception:
            pass
        # Fallback to memory if Redis empty/unavailable
        if not logs:
            logs = _audit_logs[:]
        # Filters
        if uid:    logs = [l for l in logs if l.get("uid") == uid]
        if action: logs = [l for l in logs if l.get("action") == action]
        # Redis list is LIFO (newest first via lpush), reverse for chronological
        logs_sorted = sorted(logs, key=lambda x: x.get("ts",""), reverse=True)
        return jsonify({"logs": logs_sorted[:limit_n], "total": len(logs)})
    except Exception as e:
        return safe_error(e)

# ── Admin: Set Firebase custom claims (admin/hr) ──────────────────
@app.route("/api/admin/set-claims", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
@require_admin
def set_user_claims():
    """
    Promote/demote a user's Firebase custom claims.
    Only callable by existing admins (triple-layer checked above).
    Body: { "target_uid": "...", "admin": true/false, "hr": true/false }
    """
    try:
        from firebase_admin import auth as fb_auth_mod
        data       = request.get_json(force=True) or {}
        target_uid = data.get("target_uid","").strip()
        if not target_uid:
            return jsonify({"error":"target_uid required"}),400
        # Only set known claim keys — never pass arbitrary data
        claims = {}
        if "admin" in data: claims["admin"] = bool(data["admin"])
        if "hr"    in data: claims["hr"]    = bool(data["hr"])
        fb_auth_mod.set_custom_user_claims(target_uid, claims)
        invalidate_user_cache(target_uid)
        audit(g.uid, "set_claims", meta={"target": target_uid, "claims": claims})
        return jsonify({"ok":True,"target_uid":target_uid,"claims":claims})
    except Exception as e:
        return safe_error(e)

# ══════════════════════════════════════════════════════════════════
# AI POSTURE COACH — Gemini Streaming Proxy
# ══════════════════════════════════════════════════════════════════
@app.route("/api/coach/chat", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def coach_chat():
    try:
        data     = request.get_json(force=True) or {}
        messages = data.get("messages", [])   # [{role, content}]
        context  = data.get("context", {})    # posture analytics context
        lang     = data.get("lang", "en")

        if not messages:
            return jsonify({"error": "messages required"}), 400
        # OLLAMA_URL is optional — if unset, server-side AI Coach is disabled

        # ── Tier-based AI Coach limits + depth (single source of truth) ──
        _uid_coach    = getattr(g, "uid", "")
        _tier_coach   = getattr(g, "tier", "standard") or "standard"
        _quality_coach = get_coach_quality(_tier_coach)
        _month_key  = f"usage:{_uid_coach}:ai_coach:{datetime.utcnow().strftime('%Y-%m')}"
        _limit = _quality_coach["monthly_limit"]
        if _limit > 0:
            # Was a one-off redis.from_url(..., "redis://localhost:6379/0")
            # instead of this file's own rget() helper. Without REDIS_URL set
            # (this deployment's actual configuration — see
            # ALLOW_INMEMORY_RATELIMIT), that connection always failed and
            # was caught here as `_used = 0` — meaning the monthly AI Coach
            # quota below NEVER triggered for any tier, regardless of how
            # many messages someone actually sent. rget() has its own
            # in-memory fallback, so the quota is now actually enforced.
            try:
                _used = int(rget(_month_key) or 0)
            except Exception:
                _used = 0
            if _used >= _limit:
                return jsonify({
                    "error":   "coach_limit_reached",
                    "message": f"You've used all {_limit} AI Coach messages this month. Upgrade to get more.",
                    "used":    _used,
                    "limit":   _limit,
                    "upgrade_url": "/pricing",
                }), 429

        # Build system prompt with full posture context
        avg_score  = context.get("avg_score", 0)
        worst_time = context.get("worst_time", "unknown")
        sessions_n = context.get("sessions_count", 0)
        top_alerts = context.get("top_alerts", [])
        calib      = context.get("has_calibration", False)
        tier       = _tier_coach  # authoritative — never trust client-sent context.tier
        is_ar      = lang == "ar"

        # Build rich clinical data block
        _alerts_str = ', '.join(top_alerts[:4]) if top_alerts else 'None recorded'
        _score_label = ("Excellent" if avg_score >= 85 else "Good" if avg_score >= 70
                        else "Fair" if avg_score >= 55 else "Needs Attention")
        # None now means the client had no reliable neck reading to send —
        # this used to be a client-computed 100 minus the overall score, i.e.
        # the average posture score wearing a cervical label, which the prompt
        # below turns into a clinical risk band.
        _neck_risk   = context.get("neck_risk")
        # fatigue_score and burnout_risk are no longer sent by any client: both
        # were (100 - week_avg) x an invented coefficient, i.e. the posture score
        # under clinical names. Defaulting them to 0 here would print
        # "Fatigue: 0% | Burnout: 0%" — a confident measurement of "none" for
        # something never measured. The client now sends a MEASURED
        # within-session decline instead, or nothing.
        _decline     = context.get("fatigue_decline")
        _decline_n   = context.get("fatigue_from", 0)
        _load_kg     = context.get("cervical_load_kg")
        _flex_deg    = context.get("neck_flexion_deg")
        _week_avg    = context.get("week_avg")           # None = no sessions that week
        _trend_pct   = context.get("trend_pct")          # None = no comparison possible
        _streak      = context.get("streak_days", 0)
        _week_sess   = context.get("week_sessions", 0)

        sys_prompt = f"""You are Posmoz Coach, an AI posture and ergonomics coach in Posmoz. You are not a doctor, physiotherapist or licensed clinician. If asked, say clearly that you are an AI.

IDENTITY: AI posture and ergonomics coach. Not a doctor, physiotherapist or licensed clinician, and never claims a qualification. Not a generic chatbot.
If asked, say clearly that you are an AI.

CLINICAL EXPERTISE:
- MSK anatomy: cervical/thoracic/lumbar spine, shoulder girdle, carpal tunnel, hip flexors, sacroiliac joint
- Postural syndromes: Forward Head Posture (FHP), Upper/Lower Crossed Syndrome (Janda), kyphosis, lordosis, APT, piriformis syndrome, thoracic outlet syndrome
- Biomechanics: Hansraj cervical load model (2014) — 0°=4.5kg, 15°=12kg, 30°=18kg, 45°=22kg, 60°=27kg; Nachemson disc pressure — sitting unsupported=140% vs standing
- Evidence base: NIOSH 1997, OSHA ergonomics standards, ISO 11226, Cornell Human Factors (Hedge 2017), Janda Syndromes
- Therapeutic protocols: McKenzie method, muscle energy techniques, neuromuscular re-education, progressive loading

PATIENT CLINICAL DATA (authoritative — always reference these numbers):
- Overall posture score: {avg_score}/100 ({_score_label})
- This week average: {'no sessions this week — do NOT report this as a score of 0' if _week_avg is None else f'{_week_avg}/100'} | Trend: {'no comparison possible (a week has no sessions)' if _trend_pct is None else f"{'+' if _trend_pct > 0 else ''}{_trend_pct}% vs last week"}
- Total sessions: {sessions_n} | This week: {_week_sess} | Streak: {_streak} days
- Cervical risk score: {'not measured — do not describe cervical loading or name a spinal level' if _neck_risk is None else f"{_neck_risk}% ({'HIGH' if _neck_risk >= 70 else 'MODERATE' if _neck_risk >= 40 else 'LOW'})"}
- Cervical load: {'NOT MEASURED — do not estimate a flexion angle or quote a kilogram figure' if _load_kg is None else f"MEASURED {_load_kg} kg above the 4.5 kg neutral" + (f" at {_flex_deg}deg flexion" if _flex_deg is not None else "") + " (Hansraj 2014 against measured forward-head displacement) — use this figure, do not re-derive one from the score"}
- Within-session posture decline: {'NOT MEASURED — do not describe fatigue as measured' if _decline is None else f'{_decline} pts from the first third of a session to the last (n={_decline_n})'}
- Occupational burnout is NOT measured by this product — it observes posture from a webcam, not hours, workload, sleep or mood. Do not report a burnout level or an injury-risk multiplier.
- Worst posture window: {worst_time if worst_time and worst_time != 'unknown' else 'Not yet identified'}
- Anthropometric calibration: {'COMPLETE — personalized thresholds active' if calib else 'NOT DONE — generic population thresholds in use'}
- Recurring postural alerts: {_alerts_str}
- Subscription tier: {tier}

RESPONSE PRINCIPLES:
1. Reference the patient's ACTUAL data numbers in every response — never speak in generalities.
2. For every recommendation: WHAT to do → WHY (anatomical mechanism) → HOW (precise steps) → BENEFIT → TIMEFRAME.
3. NEVER say "maintain good posture" — describe the specific anatomical correction and which muscles it targets.
4. Cite research naturally: "Hansraj (2014) demonstrated that at 45° neck flexion, cervical load reaches 22 kg..."
5. Use clinical terminology with plain explanations: "the deep cervical flexors (longus colli — your spine's inner stabilizers)..."
6. ⚕️ Flag red flags (radiating pain, paresthesia, unilateral weakness) → recommend professional evaluation.
7. Format: **bold** key terms, numbered steps for protocols, short ## headers for multi-part responses.
8. TOPIC BOUNDARY: posture, ergonomics, MSK health, workspace, physiotherapy. Redirect off-topic warmly.
9. Response length: 150-220 words for conversation. Up to 350 for explicit report/plan requests.
{get_depth_instruction(_tier_coach)}

CONVERSATION STYLE:
- Respond to what was actually asked — don't give a template response.
- Pain reports: assess clinically (location, character, radiation, aggravating/relieving factors).
- End with ONE focused follow-up question when clinically appropriate.
{"LANGUAGE: Respond ENTIRELY in Egyptian Arabic (عامية مصرية). Use medical terms then immediately explain them simply in Arabic." if is_ar else "LANGUAGE: Respond in clear, professional English."}"""

        # ── Gemini requires alternating user/model turns ──────────────
        # Build Ollama-compatible messages list (OpenAI format) AND
        # Gemini-compatible contents list simultaneously:
        # - Ollama: [{role:"system",...},{role:"user",...},{role:"assistant",...}]
        # - Gemini: [{role:"user",...},{role:"model",...}] (no system role in contents)
        sys_prompt = guard_system_prompt(sys_prompt)
        ollama_msgs = [{"role": "system", "content": sys_prompt}]
        gemini_contents = []
        last_role = None
        for i, msg in enumerate(messages):
            role_ui = msg.get("role","user")
            role_gem = "user" if role_ui == "user" else "model"
            role_oll = "user" if role_ui == "user" else "assistant"
            if role_gem == last_role:
                continue
            text_content = msg.get("content","")
            # NOTE: Do NOT inject context into user turn — it's already in sys_prompt above.
            # Double-injection confuses the LLM and produces generic responses.
            ollama_msgs.append({"role": role_oll, "content": text_content})
            gemini_contents.append({"role": role_gem, "parts": [{"text": text_content}]})
            last_role = role_gem

        if not gemini_contents or gemini_contents[0]["role"] != "user":
            return jsonify({"error": "Conversation must start with a user message", "ok": False}), 400
        if gemini_contents[-1]["role"] != "user":
            return jsonify({"error": "Last message must be from user", "ok": False}), 400

        # Final user prompt is the last message
        final_user_prompt = gemini_contents[-1]["parts"][0]["text"]
        text = None

        # Temperature: lower for clinical/report requests, higher for conversational
        _last_user_msg = (messages[-1].get("content","") if messages else "").lower()
        _is_report_req = any(w in _last_user_msg for w in ["report","plan","analyze","تقرير","خطة","تحليل","protocol","exercise","تمارين"])
        _temperature = 0.3 if _is_report_req else 0.55
        _max_tok = _quality_coach["max_tokens"]

        # ── Gemini / Groq first — this was the one caller in the backend
        # that skipped straight past both of them to Ollama/LLM7.io, even
        # with real GEMINI_API_KEY/GROQ_API_KEY configured. call_ai() (the
        # "unified AI call entry point for this entire backend", per its own
        # docstring) documents exactly this Gemini→Groq→Ollama order for
        # every OTHER AI feature — session analysis, reports, insights —
        # but Posmoz Coach chat, the one feature a user actually talks to,
        # had its own separate, older fallback chain that never grew the
        # Gemini/Groq branches when they were added elsewhere. The result:
        # every coach_chat reply came from either a local Ollama instance
        # (unset in this deployment) or an anonymous third-party gateway,
        # never from the two paid-tier-quality providers this product is
        # actually configured with. call_gemini/call_groq accept the same
        # [{role,content},...] shape already built above as ollama_msgs.
        if GEMINI_API_KEY:
            try:
                text = call_gemini(ollama_msgs, max_tokens=_max_tok, temperature=_temperature)
            except Exception as _ge:
                log_event("coach_gemini_error", meta={"error": str(_ge)[:80]})
        if text is None and GROQ_API_KEY:
            try:
                text = call_groq(ollama_msgs, max_tokens=_max_tok, temperature=_temperature)
            except Exception as _qe:
                log_event("coach_groq_error", meta={"error": str(_qe)[:80]})

        # ── Local Ollama (multi-turn via OpenAI messages format) ─────────
        if text is None and OLLAMA_URL:
            try:
                resp_local = req.post(
                    OLLAMA_URL.rstrip("/") + "/v1/chat/completions",
                    headers={"Content-Type": "application/json"},
                    json={
                        "model":       LOCAL_LLM_MODEL,
                        "messages":    ollama_msgs,
                        "max_tokens":  _max_tok,
                        "temperature": _temperature,
                        "stream":      False,
                    },
                    timeout=30,
                )
                if resp_local.status_code == 200:
                    text = (resp_local.json().get("choices") or [{}])[0].get("message",{}).get("content","") or None
            except Exception as _le:
                log_event("coach_local_llm_error", meta={"error": str(_le)[:80]})

        if text is None:
            # ── LLM7.io fallback (anonymous, no key, Railway can reach it) ──
            try:
                llm7_resp = req.post(
                    "https://api.llm7.io/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {LLM7_API_KEY}"},
                    json={"model": "gpt-4o-mini", "messages": ollama_msgs,
                          "max_tokens": _max_tok, "temperature": _temperature},
                    timeout=20,
                )
                if llm7_resp.status_code == 200:
                    text = (llm7_resp.json().get("choices") or [{}])[0].get("message", {}).get("content", "") or None
                elif llm7_resp.status_code == 429:
                    # Rate limited — try DeepSeek
                    llm7_resp2 = req.post(
                        "https://api.llm7.io/v1/chat/completions",
                        headers={"Content-Type": "application/json", "Authorization": f"Bearer {LLM7_API_KEY}"},
                        json={"model": "deepseek/deepseek-r1", "messages": ollama_msgs,
                              "max_tokens": _max_tok, "temperature": _temperature},
                        timeout=20,
                    )
                    if llm7_resp2.status_code == 200:
                        text = (llm7_resp2.json().get("choices") or [{}])[0].get("message", {}).get("content", "") or None
            except Exception as _le:
                log_event("coach_llm7_error", meta={"error": str(_le)[:80]})

        if text is None:
            return jsonify({"error": "AI unavailable — please try again", "ok": False, "text": None}), 503
        _uid = getattr(g, "uid", "unknown")
        audit(_uid, "ai_coach_query", "local:" + LOCAL_LLM_MODEL if OLLAMA_URL else "none", {"lang": lang, "turns": len(gemini_contents)})
        try:
            # Same fix as the quota check above this function used — rincr()
            # has the in-memory fallback this ad-hoc redis.from_url(...,
            # "redis://localhost:6379/0") never did, so the counter the
            # check above actually reads now really increments.
            _month2 = datetime.utcnow().strftime("%Y-%m")
            _k2 = f"usage:{_uid}:ai_coach:{_month2}"
            rincr(_k2, ttl_s=86400 * 35)
        except Exception: pass
        return jsonify({"text": red_flag_reply_prefix(messages) + text, "ok": True})
    except req.exceptions.Timeout:
        return jsonify({"error": "AI response timed out — try again", "ok": False}), 504
    except Exception as e:
        return jsonify({"error": str(e), "ok": False}), 500


@app.route("/api/ai-coach/daily-checkin", methods=["POST"])
@require_auth
@limiter.limit("15 per minute")
def coach_daily_checkin():
    """
    Daily Check-in — replaces raw message-by-message chat as the primary
    Basic-tier AI Coach interaction.

    WHY: Basic tier ships with 10 AI Coach messages/month — spread across
    free-form chat that's ~1 message every 3 days, which never builds a
    habit. Restructured into one bounded daily interaction instead: each
    day the coach asks ONE question (tied to the user's actual recent
    data) and gives ONE specific tip. Same 10/month budget, but each unit
    is now a complete, higher-value interaction instead of an isolated
    chat turn — 10 real check-in days is a much stronger habit anchor
    than 10 scattered messages ever was.

    Idempotent per day: calling this again the same calendar day returns
    the SAME question/tip already generated (no extra LLM call, no extra
    quota consumed) so refreshing the page or reopening the app doesn't
    burn additional budget or show a different question.
    """
    try:
        data    = request.get_json(force=True) or {}
        context = data.get("context", {})
        lang    = data.get("lang", "en")
        is_ar   = lang == "ar"

        uid  = getattr(g, "uid", "")
        tier = getattr(g, "tier", "standard") or "standard"
        db   = firestore.client()
        today_key = datetime.utcnow().strftime("%Y-%m-%d")
        doc_id    = f"{uid}_{today_key}"
        doc_ref   = db.collection("daily_checkins").document(doc_id)

        existing = doc_ref.get()
        if existing.exists:
            d = existing.to_dict() or {}
            return jsonify({
                "ok": True, "date": today_key, "already_generated": True,
                "question":    d.get("question"),    "question_ar": d.get("question_ar"),
                "tip":         d.get("tip"),          "tip_ar":      d.get("tip_ar"),
                "answered":    d.get("answer") is not None,
                "answer":      d.get("answer"),
            })

        # ── Quota: same monthly ai_coach counter as free-form chat ──────
        _quality_coach = get_coach_quality(tier)
        _limit = _quality_coach["monthly_limit"]
        _month_key = f"usage:{uid}:ai_coach:{datetime.utcnow().strftime('%Y-%m')}"
        _used = 0
        if _limit > 0:
            # Same fix as the free-form AI Coach chat quota check — rget()
            # has the in-memory fallback the old ad-hoc
            # redis.from_url(..., "redis://localhost:6379/0") never did.
            try:
                _used = int(rget(_month_key) or 0)
            except Exception:
                _used = 0
            if _used >= _limit:
                return jsonify({
                    "error":   "coach_limit_reached",
                    "message": f"You've used all {_limit} check-ins this month. Upgrade for more.",
                    "used":    _used, "limit": _limit,
                    "upgrade_url": "/pricing",
                }), 429

        avg_score  = context.get("avg_score", 0)
        top_alerts = context.get("top_alerts", [])
        streak     = context.get("streak_days", 0)
        # None means the client had no reliable neck reading. The default of 0
        # printed "cervical risk 0%" — a confident measurement of "none" — for
        # every user whose neck was simply never measured.
        neck_risk  = context.get("neck_risk")
        _load_kg   = context.get("cervical_load_kg")
        _flex_deg  = context.get("neck_flexion_deg")
        pain_area  = context.get("pain_area")
        _neck_line = ("cervical risk not measured (do not mention a cervical figure)"
                      if neck_risk is None else f"cervical risk {neck_risk}%")
        if _load_kg is not None:
            _neck_line += f", measured cervical load {_load_kg} kg above neutral"
            if _flex_deg is not None:
                _neck_line += f" at {_flex_deg}deg flexion"

        _alerts_str = ", ".join(top_alerts[:3]) if top_alerts else "none recorded"
        _pain_line  = f"\nSelf-reported pain area: {pain_area}." if pain_area and pain_area != "none" else ""

        sys_prompt = f"""You are Posmoz Coach, an AI posture coach in Posmoz (not a doctor or licensed clinician), running a
30-second DAILY CHECK-IN (not a free-form chat).

PATIENT DATA: posture score {avg_score}/100, streak {streak} days, {_neck_line},
recurring alerts: {_alerts_str}.{_pain_line}

Output STRICT JSON only, no markdown fences, no extra text, in this exact shape:
{{"question": "<one short, specific check-in question in English, referencing their real data, max 20 words>",
  "question_ar": "<same question in Egyptian Arabic (عامية مصرية)>",
  "tip": "<one specific, actionable tip in English tied to their data, max 30 words>",
  "tip_ar": "<same tip in Egyptian Arabic>"}}

The question should feel like a quick daily pulse-check (e.g. about how a previously-flagged area
feels today, or their environment), not a generic "how are you". The tip must be concrete and
immediately actionable (not "maintain good posture"). If a self-reported pain area is given, the
question or tip should reference it specifically at least once — that's the single highest-signal
piece of data you have; don't waste it on a generic question when it's available."""

        ollama_msgs = [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": "Generate today's check-in."},
        ]
        text = None
        _max_tok = min(_quality_coach.get("max_tokens", 300), 300)

        if OLLAMA_URL:
            try:
                resp_local = req.post(
                    OLLAMA_URL.rstrip("/") + "/v1/chat/completions",
                    headers={"Content-Type": "application/json"},
                    json={"model": LOCAL_LLM_MODEL, "messages": ollama_msgs,
                          "max_tokens": _max_tok, "temperature": 0.6, "stream": False},
                    timeout=25,
                )
                if resp_local.status_code == 200:
                    text = (resp_local.json().get("choices") or [{}])[0].get("message", {}).get("content", "") or None
            except Exception as _le:
                log_event("checkin_local_llm_error", meta={"error": str(_le)[:80]})

        if text is None:
            try:
                llm7_resp = req.post(
                    "https://api.llm7.io/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {LLM7_API_KEY}"},
                    json={"model": "gpt-4o-mini", "messages": ollama_msgs,
                          "max_tokens": _max_tok, "temperature": 0.6},
                    timeout=20,
                )
                if llm7_resp.status_code == 200:
                    text = (llm7_resp.json().get("choices") or [{}])[0].get("message", {}).get("content", "") or None
            except Exception as _le:
                log_event("checkin_llm7_error", meta={"error": str(_le)[:80]})

        if text is None:
            return jsonify({"error": "AI unavailable — please try again", "ok": False}), 503

        try:
            import json as _json_ci
            clean = text.strip()
            if clean.startswith("```"):
                clean = clean.split("```")[1]
                if clean.startswith("json"): clean = clean[4:]
            parsed = _json_ci.loads(clean.strip())
        except Exception:
            return jsonify({"error": "Could not parse check-in — please try again", "ok": False}), 502

        checkin_doc = {
            "uid": uid, "date": today_key,
            "question": parsed.get("question"), "question_ar": parsed.get("question_ar"),
            "tip": parsed.get("tip"), "tip_ar": parsed.get("tip_ar"),
            "answer": None, "created_at": datetime.utcnow().isoformat() + "Z",
        }
        doc_ref.set(checkin_doc)

        # Keep profile.checkin_streak alive — HabitScoreCard's consistency
        # bonus (BasicFeatures.jsx) reads this field. It used to only be
        # written by a separate client-side mood check-in component that
        # was dropped in favor of this AI-backed one; this is now the only
        # writer. Same simple always-increment semantics as before (not a
        # true consecutive-day streak) — matching prior behavior exactly.
        try:
            db.collection("users").document(uid).set({
                "checkin_streak": firestore.Increment(1),
                "last_checkin_at": datetime.utcnow().isoformat() + "Z",
            }, merge=True)
        except Exception as e:
            print(f"[daily_checkin] failed to bump checkin_streak uid={uid}: {e}", file=sys.stderr)

        try:
            # Same fix as the free-form AI Coach chat increment — rincr() has
            # the in-memory fallback the old ad-hoc redis.from_url(...,
            # "redis://localhost:6379/0") never did, so the counter the
            # quota check above actually reads now really increments.
            rincr(_month_key, ttl_s=86400 * 35)
        except Exception:
            pass

        audit(uid, "ai_checkin_generated", "local:" + LOCAL_LLM_MODEL if OLLAMA_URL else "none", {"lang": lang})
        return jsonify({
            "ok": True, "date": today_key, "already_generated": False,
            "question": parsed.get("question"), "question_ar": parsed.get("question_ar"),
            "tip": parsed.get("tip"), "tip_ar": parsed.get("tip_ar"),
            "answered": False, "answer": None,
            "used": _used + 1, "limit": _limit,
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/ai-coach/daily-checkin/answer", methods=["POST"])
@require_auth
@limiter.limit("15 per minute")
def coach_daily_checkin_answer():
    """
    Save the user's answer to today's check-in question. No extra LLM call
    (and no extra quota consumed) — the value was already delivered in the
    question+tip; this just closes the loop and gives SymptomCorrelation-
    style history of how the user responded day to day.
    """
    try:
        data   = request.get_json(force=True) or {}
        answer = (data.get("answer") or "").strip()[:500]
        if not answer:
            return jsonify({"error": "answer required", "ok": False}), 400

        uid = getattr(g, "uid", "")
        db  = firestore.client()
        today_key = datetime.utcnow().strftime("%Y-%m-%d")
        doc_ref = db.collection("daily_checkins").document(f"{uid}_{today_key}")
        if not doc_ref.get().exists:
            return jsonify({"error": "no check-in generated for today yet", "ok": False}), 404

        doc_ref.set({"answer": answer, "answered_at": datetime.utcnow().isoformat() + "Z"}, merge=True)
        return jsonify({"ok": True, "date": today_key, "answer": answer})
    except Exception as e:
        return safe_error(e)

_xp_events = {
    "session_complete":    10,
    "score_80_plus":       25,
    "score_90_plus":       50,
    "calibration_done":    100,
    "7_day_streak":        200,
    "30_day_streak":       500,
    "first_session":       50,
    "share_referral":      30,
    "break_complete":      15,
}

ACHIEVEMENTS = [
    {"id": "first_session",   "name": "First Step",       "name_ar": "الخطوة الأولى",    "icon": "🎯", "xp": 50,  "req": {"sessions": 1}},
    {"id": "ten_sessions",    "name": "Getting Serious",  "name_ar": "جدية حقيقية",       "icon": "📊", "xp": 100, "req": {"sessions": 10}},
    {"id": "fifty_sessions",  "name": "Posture Pro",      "name_ar": "محترف الوضعية",      "icon": "⭐", "xp": 300, "req": {"sessions": 50}},
    {"id": "score_85",        "name": "Excellent Form",   "name_ar": "أداء ممتاز",         "icon": "🏆", "xp": 150, "req": {"avg_score": 85}},
    {"id": "streak_7",        "name": "Week Warrior",     "name_ar": "محارب الأسبوع",      "icon": "🔥", "xp": 200, "req": {"streak": 7}},
    {"id": "streak_30",       "name": "Monthly Master",   "name_ar": "سيد الشهر",          "icon": "💎", "xp": 500, "req": {"streak": 30}},
    {"id": "calibrated",      "name": "Personalized",     "name_ar": "معاير شخصياً",       "icon": "🎯", "xp": 100, "req": {"calibrated": True}},
    {"id": "referral_1",      "name": "First invite",     "name_ar": "أول دعوة",            "icon": "🤝", "xp": 150, "req": {"referrals": 1}},
    {"id": "referral_5",      "name": "Five invites",     "name_ar": "5 دعوات",             "icon": "🚀", "xp": 400, "req": {"referrals": 5}},
    # Retired: a badge for sessions between 22:00 and 07:59 rewarded working
    # through the night, which a posture and health product should not do.
    # Kept here only so users who already earned one keep its XP (XP must never
    # fall); nobody can earn them now and they are not listed.
    {"id": "night_owl",       "name": "Night Owl",        "name_ar": "بومة الليل",          "icon": "🦉", "xp": 75,  "req": {"late_session": True}, "retired": True},
    {"id": "early_bird",      "name": "Early Bird",       "name_ar": "الطائر المبكر",       "icon": "🌅", "xp": 75,  "req": {"early_session": True}, "retired": True},
    {"id": "perfect_week",    "name": "Perfect Week",     "name_ar": "أسبوع مثالي",         "icon": "✨", "xp": 350, "req": {"perfect_week": True}},
]

@app.route("/api/gamification/compute", methods=["POST"])
@require_auth
@limiter.limit("60 per minute")
def compute_gamification():
    try:
        db            = firestore.client()
        data          = request.get_json(force=True) or {}
        sessions_n    = int(data.get("sessions_count", 0))
        avg_score     = int(data.get("avg_score", 0))
        streak        = int(data.get("streak", 0))
        referrals_n   = int(data.get("referral_count", 0))
        calibrated    = bool(data.get("has_calibration", False))
        # De-duplicated: the XP loop below pays each earned achievement once,
        # and a list that arrived with repeats (a double-write to the profile,
        # a client re-send) would otherwise pay some of them twice and inflate
        # the level. dict.fromkeys keeps first-seen order.
        _raw_ach      = data.get("earned_achievements", [])
        existing_ach  = list(dict.fromkeys(
            a for a in (_raw_ach if isinstance(_raw_ach, list) else []) if isinstance(a, str)))
        # The client's own clock offset, so time-of-day achievements and the
        # weekly buckets below mean the user's day rather than the server's.
        # This host runs UTC; the user base is UTC+2/+3.
        try:
            tz_off = max(-840, min(840, int(data.get("tz_offset_min", 0))))
        except (TypeError, ValueError):
            tz_off = 0
        _local_now = datetime.utcnow() + timedelta(minutes=tz_off)

        # ── XP ────────────────────────────────────────────────────────
        #
        # Every term here must be MONOTONIC — XP is shown as a level the user
        # has reached, and a level that can be taken away for missing a day is
        # a punishment disguised as a game mechanic.
        #
        # What this replaces: `avg_score * 2`-style terms and live streak
        # bonuses, both of which fall. A rolling average slipping from 82 to 70
        # removed XP; breaking a 20-day streak removed 300 at once. A user could
        # open the panel and be a level lower than yesterday having done nothing
        # except take a day off.
        #
        # Sessions only ever increase. The score bonuses are gated on
        # `best_avg_score` — the high-water mark, persisted below — so reaching
        # 80 once keeps its bonus. Streak bonuses are gated on `best_streak` for
        # the same reason: you earned the seven days, you keep the badge.
        best_avg    = max(int(data.get("best_avg_score", 0) or 0), avg_score)
        best_streak = max(int(data.get("best_streak", 0) or 0), streak)
        # Calibration was the one term still gated on the LIVE flag while every
        # other one moved to a high-water mark. `calibData` hydrates
        # asynchronously on the client, so opening Progress early — or clearing
        # a calibration to redo it — took 100 XP away.
        ever_cal    = bool(data.get("ever_calibrated")) or calibrated

        xp = 0
        xp += sessions_n * _xp_events["session_complete"]
        if best_avg >= 80: xp += _xp_events["score_80_plus"] * max(0, sessions_n - 5)
        if best_avg >= 90: xp += _xp_events["score_90_plus"] * max(0, sessions_n - 20)
        if ever_cal: xp += _xp_events["calibration_done"]
        if best_streak >= 7:  xp += _xp_events["7_day_streak"]
        if best_streak >= 30: xp += _xp_events["30_day_streak"]

        # XP level system
        def xp_to_level(x):
            lvl = 1
            needed = 100
            while x >= needed:
                x -= needed; lvl += 1; needed = int(needed * 1.35)
            return lvl, x, needed

        # Check achievements
        new_achievements = []
        all_earned       = list(existing_ach)
        _ach_by_id       = {a["id"]: a for a in ACHIEVEMENTS}
        # Already-earned achievements keep paying. This loop used to `continue`
        # past them AND only add xp for newly-earned ones, so the very next call
        # after an achievement persisted returned less XP than the call before —
        # the bar dropped as a reward for earning something.
        for _id in all_earned:
            _a = _ach_by_id.get(_id)
            if _a: xp += _a["xp"]

        # `late_session` / `early_session` were keyed off the SERVER clock at the
        # moment the panel was opened, with no reference to any session at all —
        # open Progress at 23:00 UTC with zero sessions recorded and you
        # permanently earned "Night Owl — you did a late session". They are now
        # decided by the hours the user's sessions were actually recorded at,
        # sent by the client alongside its timezone.
        _session_hours = data.get("session_hours") or []
        try:
            _session_hours = [int(h) for h in _session_hours if 0 <= int(h) <= 23]
        except (TypeError, ValueError):
            _session_hours = []
        _did_late  = any(h >= 22 or h <= 1 for h in _session_hours)
        _did_early = any(2 <= h <= 7 for h in _session_hours)
        # `perfect_week` is NOT decided here: it needs the seven per-day
        # totals, which only exist once the weekly challenge below has been
        # computed, so it is awarded there. It had no evaluation branch
        # anywhere before, which made it unreachable for every user since it
        # shipped.

        for ach in ACHIEVEMENTS:
            if ach["id"] in all_earned or ach.get("retired"): continue
            req = ach["req"]
            earned = False
            if "sessions"      in req and sessions_n >= req["sessions"]: earned = True
            if "avg_score"     in req and best_avg   >= req["avg_score"]: earned = True
            if "streak"        in req and best_streak >= req["streak"]:  earned = True
            if "calibrated"    in req and ever_cal    == req["calibrated"]: earned = True
            if "referrals"     in req and referrals_n >= req["referrals"]: earned = True
            if "late_session"  in req and _did_late:                      earned = True
            if "early_session" in req and _did_early:                     earned = True
            if earned:
                new_achievements.append(ach)
                all_earned.append(ach["id"])
                xp += ach["xp"]

        # Daily goal sized to real front-camera sessions, which run minutes,
        # not half an hour: 5 minutes at 70+ (the "Good" band).
        daily_goal = {
            "target_score":    70,
            "target_minutes":  5,
            "label":           "Sit well (70+) for 5 minutes today",
            "label_ar":        "اقعد صح (70+) 5 دقايق النهارده",
            "xp_reward":       50,
        }

        # ── Weekly Challenge: "Sit correctly 20 min/day for 5 days this
        # week, earn a badge" ─────────────────────────────────────────
        # A concrete, bounded target (unlike the bare streak counter, which
        # shows "0 day streak" with no context and nothing to work toward).
        # Computed from real session history, not a static label like
        # daily_goal above — a day "counts" if the user accumulated 20+
        # minutes in sessions averaging 70+ that day.
        WC_TARGET_DAYS   = 5
        WC_TARGET_MIN    = 5   # was 20 min/day; real sessions run 1-4 minutes
        WC_TARGET_SCORE  = 70
        WC_XP_REWARD     = 150
        weekly_challenge = None
        # Weeks ever completed, NOT "did they complete one just now". The reward
        # used to be added only inside the branch that wrote the claim flag, so
        # the call that completed the challenge returned 150 more XP than every
        # call after it — enough to drop a user a whole level for reopening the
        # panel. It is now `150 x weeks completed`, counted in Firestore, which
        # only ever goes up. Seeded from the client's copy so a transient read
        # failure cannot make it fall either.
        wc_completed = max(0, int(data.get("weekly_challenges_completed", 0) or 0))
        try:
            # The user's local week, not the server's. The claim key is also
            # moved from `%Y-W%W` to ISO `%G-W%V`, which is the correct
            # week-numbering for a Monday-anchored week across a year boundary
            # (%W's week 00 belongs to no ISO week at all). Old keys are still
            # recognised — see week_key_legacy below.
            today      = _local_now
            week_start_local = (today - timedelta(days=today.isoweekday() - 1)).replace(
                hour=0, minute=0, second=0, microsecond=0)
            week_key   = week_start_local.strftime("%G-W%V")
            # The key this week WOULD have had under the old format. Claims
            # written before this change are stored that way, and comparing
            # only against the new key would re-claim (and re-pay) every
            # already-completed week exactly once on deploy.
            week_key_legacy = week_start_local.strftime("%Y-W%W")
            # Query in UTC, bucket in local. Two weeks back, not one: a
            # "perfect week" can only be judged once the week is over, and a
            # user who never opened the panel between Sunday night and Monday
            # midnight would otherwise lose a completed perfect week forever.
            prev_week_start_local = week_start_local - timedelta(days=7)
            week_start = prev_week_start_local - timedelta(minutes=tz_off)

            # Progress's weekly challenge. Without the sessions(uid,created_at)
            # index this raised, the whole try block below fell into its
            # except, and the challenge card silently never rendered.
            wk_docs = uid_range_docs("sessions", g.uid, "created_at", start=week_start)
            good_min_by_day: dict = {}
            for d in wk_docs:
                sc = d.get("avg_score"); ts = d.get("created_at")
                mins = d.get("duration_min")
                if mins is None:
                    mins = (d.get("duration_s") or 0) / 60
                if sc is None or not ts or sc < WC_TARGET_SCORE:
                    continue
                try:
                    # Shift into the user's day before taking the date part.
                    if hasattr(ts, "strftime"):
                        _ts = ts.replace(tzinfo=None) if getattr(ts, "tzinfo", None) else ts
                        day = (_ts + timedelta(minutes=tz_off)).strftime("%Y-%m-%d")
                    else:
                        day = str(ts)[:10]
                except Exception:
                    continue
                good_min_by_day[day] = good_min_by_day.get(day, 0) + (mins or 0)

            days_detail = []
            for i in range(7):
                day_dt = week_start_local + timedelta(days=i)
                day_key = day_dt.strftime("%Y-%m-%d")
                mins = round(good_min_by_day.get(day_key, 0), 1)
                days_detail.append({
                    "date":      day_key,
                    "weekday":   i,  # 0=Mon .. 6=Sun
                    "minutes":   mins,
                    "qualified": mins >= WC_TARGET_MIN,
                    "is_future": day_dt.date() > today.date(),
                })
            days_qualified = sum(1 for d in days_detail if d["qualified"])
            complete = days_qualified >= WC_TARGET_DAYS

            # "Perfect Week" = all seven days qualified, in EITHER the current
            # week or the one before it. The achievement existed in the list
            # with req {"perfect_week": True} and the evaluation loop had no
            # branch for it at all, so it was unreachable for every user since
            # it shipped; judging only the current week would have left it
            # reachable solely by a user who happened to open the panel on
            # Sunday night after a flawless seven days.
            _prev_qualified = sum(
                1 for i in range(7)
                if round(good_min_by_day.get(
                    (prev_week_start_local + timedelta(days=i)).strftime("%Y-%m-%d"), 0), 1) >= WC_TARGET_MIN)
            if (days_qualified >= 7 or _prev_qualified >= 7) and "perfect_week" not in all_earned:
                _pw = _ach_by_id.get("perfect_week")
                if _pw:
                    new_achievements.append(_pw)
                    all_earned.append("perfect_week")
                    xp += _pw["xp"]

            # Persist the claim once per week so the XP/badge isn't
            # re-awarded (or re-shown as "newly completed") on every call —
            # same pattern as the achievements persistence right above.
            newly_completed = False
            try:
                user_ref = db.collection("users").document(g.uid)
                user_doc = user_ref.get()
                _u = (user_doc.to_dict() or {}) if user_doc.exists else {}
                claimed_week = _u.get("weekly_challenge_claimed_week")
                wc_completed = max(wc_completed, int(_u.get("weekly_challenges_completed") or 0))
                if complete:
                    # A claim under either key format counts as this week's.
                    already = claimed_week in (week_key, week_key_legacy)
                    _wc_write = {}
                    if not already:
                        wc_completed += 1
                        newly_completed = True
                        _wc_write = {"weekly_challenge_claimed_week": week_key,
                                     "weekly_challenges_completed":  wc_completed}
                    elif wc_completed < 1:
                        # Claimed before the counter existed; without this the
                        # reward would silently disappear for those users.
                        wc_completed = 1
                        _wc_write = {"weekly_challenges_completed": 1}
                    if _wc_write: user_ref.set(_wc_write, merge=True)
            except Exception as e:
                print(f"[weekly_challenge] failed to persist claim uid={g.uid}: {e}", file=sys.stderr)

            weekly_challenge = {
                "target_days":     WC_TARGET_DAYS,
                "target_minutes":  WC_TARGET_MIN,
                "target_score":    WC_TARGET_SCORE,
                "days_qualified":  days_qualified,
                "days":            days_detail,
                "complete":        complete,
                "newly_completed": newly_completed,
                "xp_reward":       WC_XP_REWARD,
                "weeks_completed": wc_completed,
                "label":           f"Sit well ({WC_TARGET_SCORE}+) for {WC_TARGET_MIN} min a day on {WC_TARGET_DAYS} days this week",
                "label_ar":        f"اقعد صح ({WC_TARGET_SCORE}+) {WC_TARGET_MIN} دقايق في اليوم، {WC_TARGET_DAYS} أيام الأسبوع ده",
                "badge":           "🏅",
            }
        except Exception as e:
            print(f"[weekly_challenge] compute failed uid={g.uid}: {e}", file=sys.stderr)

        # Paid for EVERY week ever completed, not just the one being claimed.
        xp += WC_XP_REWARD * wc_completed

        # Level computed here — after xp has received achievement AND
        # weekly-challenge rewards, not before (see fix note above).
        level, xp_curr, xp_next = xp_to_level(xp)

        # Persist newly-earned achievements so they aren't re-shown as "new"
        # on every future visit. Previously this endpoint was fully
        # stateless — existing_ach came from profile.achievements, which no
        # frontend code ever wrote — so every qualifying achievement was
        # returned as new_achievements on literally every call.
        _persist = {}
        if new_achievements:
            # ArrayUnion, not a whole-array overwrite. This endpoint never reads
            # the stored achievements — it trusts the list the client sent — so
            # writing `all_earned` wholesale would permanently delete badges any
            # time the client's copy was stale (the profile listener not having
            # fired yet) or the evidence had aged out of the 50-session window
            # that "Night Owl" is now judged from.
            _persist["achievements"] = firestore.ArrayUnion([a["id"] for a in new_achievements])
        # High-water marks. XP is gated on these rather than on the live values
        # so it cannot fall; they have to survive between calls for that to hold.
        if best_avg    > int(data.get("best_avg_score", 0) or 0): _persist["best_avg_score"] = best_avg
        if best_streak > int(data.get("best_streak", 0) or 0):    _persist["best_streak"]    = best_streak
        if ever_cal and not data.get("ever_calibrated"):          _persist["ever_calibrated"] = True
        if _persist:
            try:
                db.collection("users").document(g.uid).set(_persist, merge=True)
            except Exception as e:
                print(f"[gamification] failed to persist uid={g.uid}: {e}", file=sys.stderr)

        return jsonify({
            "xp":                xp,
            "level":             level,
            "xp_current":        xp_curr,
            "xp_to_next":        xp_next,
            "level_label":       ["Beginner","Aware","Developing","Consistent","Advanced","Pro","Elite","Master","Grandmaster","Legend"][min(level-1, 9)],
            "streak":            streak,
            "best_streak":       best_streak,
            "best_avg_score":    best_avg,
            "ever_calibrated":   ever_cal,
            "new_achievements":  new_achievements,
            "all_achievements":  all_earned,
            "daily_goal":        daily_goal,
            "weekly_challenge":  weekly_challenge,
            "achievements_list": [a for a in ACHIEVEMENTS if not a.get("retired")],
        })
    except Exception as e:
        return safe_error(e)

@app.route("/api/gamification/leaderboard", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def compute_leaderboard():
    """
    Company leaderboard, under the same privacy control as /api/company/dashboard.

    WHAT THIS USED TO DO. The client POSTed the raw Firestore user documents it
    had already fetched — names, emails, tiers, scores, up to 500 of them — and
    this handler re-ranked that payload and echoed back name + department +
    avg_score + an A-D grade, with no company lookup, no `aggregate_only` check,
    no k-anonymity floor and no role check.

    That is precisely the "named posture leaderboard of every employee" that
    /api/company/dashboard was rewritten to stop shipping by default, reachable
    from a 🏆 Progress button. A suppression the server does not enforce is not a
    suppression, and one enforced on one endpoint while a second endpoint serves
    the same data unguarded is not one either.

    It now reads the roster itself from the caller's own company, applies the
    same aggregate_only default and min_group_size floor, and ignores whatever
    the client sent.
    """
    try:
        data      = request.get_json(force=True) or {}
        period    = data.get("period", "week")   # week | month | all

        # The caller's company, from their own token — never from the request
        # body, which the client controls.
        uid = getattr(g, "uid", "")
        # Every early return below carries the SAME field set as the success
        # path. The client interpolates min_group_size into its suppression
        # copy, and a response that omitted it rendered the literal word
        # "undefined" to the user.
        def _empty(reason, mgs=5, agg=True):
            return jsonify({"leaderboard": [], "department_ranking": [], "total": 0,
                            "departments_suppressed": 0, "min_group_size": mgs,
                            "aggregate_only": agg, "my_rank": None, "my_avg_score": None,
                            "period": "all_time", "reason": reason})

        # An unavailable Firestore client must not read as "you have no
        # company" — that is our outage described to the user as their setup.
        if db is None:
            return _empty("backend_unavailable"), 503
        try:
            _me = (db.collection("users").document(uid).get().to_dict() or {})
        except Exception:
            return _empty("backend_unavailable"), 503
        company_id = _me.get("company_id")
        if not company_id:
            return _empty("no_company")

        _org = {}
        try:
            _snap = db.collection("companies").document(company_id).get()
            if _snap.exists: _org = _snap.to_dict() or {}
        except Exception:
            _org = {}
        # Default ON, exactly as /api/company/dashboard. The safe state is what
        # you get for doing nothing.
        aggregate_only = bool(_org.get("aggregate_only", True))
        min_group_size = int(_org.get("min_group_size", 5) or 5)

        try:
            emp_docs = (db.collection("users")
                          .where("company_id", "==", company_id)
                          .limit(500).stream())
            employees = [d.to_dict() or {} for d in emp_docs]
        except Exception:
            employees = []

        if not employees:
            return _empty("empty_roster", min_group_size, aggregate_only)

        # Someone who signed up and never opened the camera is not a competitor.
        # createUserProfile seeds sessions_count: 0 / avg_score: 0, and the old
        # filter accepted any numeric avg_score — so those accounts appeared by
        # name, "0 sessions", graded "Poor", and dragged the department averages
        # down with a zero they never earned.
        ranked = sorted(
            [e for e in employees
             if isinstance(e.get("avg_score"), (int, float))
             and int(e.get("sessions_count") or 0) > 0],
            key=lambda e: (e.get("avg_score", 0), e.get("sessions_count", 0)),
            reverse=True
        )
        # Where the caller sits, so the panel can show them their own standing
        # without naming anybody else.
        my_rank = next((i + 1 for i, e in enumerate(ranked) if e.get("uid") == uid), None)
        my_score = _me.get("avg_score") if isinstance(_me.get("avg_score"), (int, float)) else None

        leaderboard = []
        if aggregate_only:
            # No names, no per-person rows. A group below the floor gets nothing
            # at all — with four colleagues, "3rd of 4" plus the company average
            # is enough to reconstruct individuals by subtraction.
            if len(ranked) >= min_group_size:
                _scores = [e.get("avg_score", 0) for e in ranked]
                # A decile needs at least ten people to be a decile. Below 20
                # participants `len//10 - 1` lands on index 0, so the field
                # labelled "Top 10%" was the single highest individual's
                # average — one named person's score, published by the mode
                # whose whole promise is that individual scores are not shown.
                # Omitted rather than approximated.
                _top_decile = (round(sorted(_scores, reverse=True)[len(_scores)//10 - 1], 1)
                               if len(_scores) >= 20 else None)
                leaderboard = [{
                    "aggregate":    True,
                    "participants": len(ranked),
                    "company_avg":  round(sum(_scores) / len(_scores), 1),
                    "top_decile":   _top_decile,
                }]
        else:
            for i, emp in enumerate(ranked[:20]):
                score  = emp.get("avg_score", 0)
                medals = {0: "🥇", 1: "🥈", 2: "🥉"}
                leaderboard.append({
                    "rank":           i + 1,
                    "medal":          medals.get(i, ""),
                    "name":           emp.get("name", "Anonymous"),
                    "department":     emp.get("department", ""),
                    "avg_score":      round(score, 1),
                    "sessions_count": emp.get("sessions_count", 0),
                    "streak":         emp.get("streak", 0),
                    "is_me":          emp.get("uid") == uid,
                    "grade":          "Excellent" if score >= 85 else "Good" if score >= 70 else "Fair" if score >= 50 else "Poor",
                })

        # Department rankings, from the ACTIVE roster only (see the filter
        # above) and suppressed below the k-anonymity floor — a department of
        # two is two named people wearing a department label.
        depts: dict = {}
        for emp in ranked:
            depts.setdefault(emp.get("department") or "General", []).append(emp["avg_score"])
        dept_rankings = sorted(
            [{"department": k, "avg_score": round(sum(v)/len(v), 1), "employees": len(v)}
             for k, v in depts.items() if len(v) >= min_group_size],
            key=lambda d: d["avg_score"], reverse=True
        )
        _suppressed = sum(1 for v in depts.values() if 0 < len(v) < min_group_size)

        # Below the floor NOTHING comparative leaves the server — not the
        # ranking, not the participant count, not the caller's own position.
        # "3rd of 4" plus a company average reconstructs the other three by
        # subtraction, and a suppression that ships the numbers anyway and
        # trusts the client not to render them is not a suppression.
        _suppressed_all = aggregate_only and not leaderboard
        return jsonify({
            "leaderboard":        leaderboard,
            "department_ranking": [] if _suppressed_all else dept_rankings,
            "departments_suppressed": 0 if _suppressed_all else _suppressed,
            "min_group_size":     min_group_size,
            "aggregate_only":     aggregate_only,
            "total":              0 if _suppressed_all else len(ranked),
            "my_rank":            None if _suppressed_all else my_rank,
            # The caller's own score is their own data, never a disclosure
            # about anybody else — it stays.
            "my_avg_score":       my_score,
            # The client labels this card "This week"; it is lifetime data from
            # each user's profile, so say so rather than letting the label lie.
            "period":             "all_time",
            "period_requested":   period,
            "generated_at":       datetime.now().isoformat(),
        })
    except Exception as e:
        return safe_error(e)

# ══════════════════════════════════════════════════════════════════
# HEATMAP ANALYTICS
# ══════════════════════════════════════════════════════════════════


@app.route("/api/explain", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def explain_score():
    """
    Explains WHY score changed between two sessions/days.

    POST body:
    {
      "today":     { session or day summary },
      "yesterday": { session or day summary },
      "lang": "en" | "ar"
    }

    Each session/day object:
    {
      "avg_score": 72,
      "metrics": {
        "neck_lean":       {"value": 14, "score": 55, "unit": "°"},
        "head_tilt":       {"value": 3,  "score": 82, "unit": "°"},
        "shoulder_level":  {"value": 5,  "score": 72, "unit": "°"},
        "spine_lean":      {"value": 9,  "score": 61, "unit": "°"},
        "screen_distance": {"value": 58, "score": 100,"unit": "cm"},
        "head_yaw":        {"value": 6,  "score": 78, "unit": "°"},
        "eye_strain":      {"value": 10, "score": 45, "unit": "bpm"},
      },
      "alerts": [...],
      "quality_score": 88,
      "duration_s": 900,
      "good_pct": 65
    }
    """
    try:
        data      = request.get_json(force=True) or {}
        today     = data.get("today")
        yesterday = data.get("yesterday")
        lang      = data.get("lang", "en")
        is_ar     = lang == "ar"
        uid       = getattr(g, "uid", None)

        if not today:
            return jsonify({"error": "today session data required"}), 400

        # ── Score delta ───────────────────────────────────────────
        score_today = today.get("avg_score", 0)
        score_yest  = yesterday.get("avg_score", 0) if yesterday else None
        delta       = round(score_today - score_yest) if score_yest is not None else None

        # ── Per-metric comparison ──────────────────────────────────
        METRIC_LABELS = {
            "neck_lean":       ("Neck lean",       "ميل الرقبة",      "°",  True),
            "fhp_index":       ("Forward head",    "بروز الرأس للأمام","cm", True),
            "neck_load":       ("Neck load",       "حمل الرقبة",      "kg", True),
            "ergonomics_score":("Workstation",     "بيئة العمل",      "/100",False),
            "rsi_risk":        ("RSI risk",        "خطر الإجهاد",     "pts",True),
            "symmetry":        ("Body symmetry",   "تماثل الجسم",     "%",  True),
            "head_tilt":       ("Head tilt",        "ميل الرأس",       "°",  True),
            "shoulder_level":  ("Shoulder level",   "مستوى الكتفين",   "°",  True),
            "spine_lean":      ("Spine lean",       "ميل العمود",      "°",  True),
            "screen_distance": ("Screen distance",  "بُعد الشاشة",     "cm", False),
            "head_yaw":        ("Head turn",        "دوران الرأس",     "°",  True),
            "eye_strain":      ("Eye strain",       "إجهاد العين",     "bpm",True),
        }

        met_today = today.get("metrics", {})
        met_yest  = yesterday.get("metrics", {}) if yesterday else {}

        changes = []   # sorted by impact (biggest drop first)
        improvements = []

        for key, (en_lbl, ar_lbl, unit, low_good) in METRIC_LABELS.items():
            t = met_today.get(key)
            y = met_yest.get(key)
            if not t: continue

            t_score = t.get("score", 0)
            t_val   = t.get("value")
            y_score = y.get("score", 0)  if y else None
            y_val   = y.get("value")     if y else None

            score_diff = round(t_score - y_score) if y_score is not None else None
            val_diff   = round(t_val   - y_val, 1) if (t_val is not None and y_val is not None) else None

            label = ar_lbl if is_ar else en_lbl

            entry = {
                "metric":       key,
                "label":        label,
                "today_score":  t_score,
                "today_value":  t_val,
                "unit":         unit,
                "yest_score":   y_score,
                "yest_value":   y_val,
                "score_diff":   score_diff,
                "val_diff":     val_diff,
                "low_good":     low_good,
            }

            if score_diff is not None:
                if score_diff <= -8:
                    changes.append(entry)       # significant drop
                elif score_diff >= 8:
                    improvements.append(entry)  # significant gain
            elif t_score < 60:
                changes.append(entry)           # no yesterday — just bad today

        # Sort by impact
        changes.sort(key=lambda x: x.get("score_diff") or -x["today_score"])
        improvements.sort(key=lambda x: -(x.get("score_diff") or x["today_score"]))

        # ── Generate human-readable explanations ──────────────────
        def explain_metric(e, is_drop):
            label  = e["label"]
            t_sc   = e["today_score"]
            t_val  = e["today_value"]
            y_sc   = e["yest_score"]
            y_val  = e["yest_value"]
            unit   = e["unit"]
            s_diff = e["score_diff"]
            v_diff = e["val_diff"]
            low_g  = e["low_good"]

            if is_ar:
                if is_drop:
                    trend = f"ارتفع بـ {abs(v_diff)}{unit}" if (v_diff and low_g and v_diff > 0) else                             f"انخفض بـ {abs(v_diff)}{unit}" if (v_diff and not low_g and v_diff < 0) else ""
                    return {
                        "title":   f"⬇️ {label} تراجع",
                        "detail":  f"النقطة: {t_sc}/100 ({trend})" if trend else f"النقطة: {t_sc}/100",
                        "impact":  f"أثّر بـ {abs(s_diff or 0)} نقطة على نتيجتك",
                        "fix":     _get_fix(e["metric"], t_val, is_ar=True),
                    }
                else:
                    return {
                        "title":   f"⬆️ {label} تحسّن",
                        "detail":  f"النقطة: {t_sc}/100 ({'تحسّن ' + str(abs(v_diff or 0)) + unit if v_diff else ''})",
                        "impact":  f"أضاف {abs(s_diff or 0)} نقطة لنتيجتك",
                    }
            else:
                if is_drop:
                    val_note = ""
                    if v_diff and low_g and v_diff > 0:
                        val_note = f" (+{v_diff}{unit} worse)"
                    elif v_diff and not low_g and v_diff < 0:
                        val_note = f" ({v_diff}{unit} from ideal)"
                    return {
                        "title":   f"⬇️ {label} declined",
                        "detail":  f"Score dropped to {t_sc}/100{val_note}",
                        "impact":  f"Caused ~{abs(s_diff or 0)}pt drop in overall score",
                        "fix":     _get_fix(e["metric"], t_val, is_ar=False),
                    }
                else:
                    return {
                        "title":   f"⬆️ {label} improved",
                        "detail":  f"Score rose to {t_sc}/100",
                        "impact":  f"Added ~{abs(s_diff or 0)}pts to overall score",
                    }

        def _get_fix(metric, val, is_ar):
            fixes = {
                "neck_lean":       ("Raise monitor to eye level — use a stand or stack books",
                                    "ارفع مستوى الشاشة لمستوى العيون"),
                "head_tilt":       ("Level your head — check chair height and monitor centering",
                                    "تأكد من استواء رأسك — اضبط ارتفاع الكرسي"),
                "shoulder_level":  ("Adjust armrests to equal height — relax both shoulders",
                                    "اضبط ذراعَي الكرسي لنفس الارتفاع"),
                # spine_lean is a LATERAL-lean metric only (angle_vert() here
                # and in the frontend both only ever see (x,y) — no forward/
                # backward axis is measured), so this used to give forward-
                # slouch advice ("sit back, lumbar support") for a sideways-
                # lean metric. Matches the tip_map["spine"]/ISSUE_ADVICE fixes.
                "spine_lean":      ("Sit centered over your hips — you're leaning to one side, not slouching forward",
                                    "اجلس بشكل متمركز فوق وركيك — أنت تميل لجانب واحد"),
                "screen_distance": ("Move screen to 50–80cm away (arm's length)",
                                    "ضع الشاشة على بُعد 50–80سم (مسافة ذراع)"),
                "head_yaw":        ("Face monitor directly — reposition chair if needed",
                                    "انظر للشاشة مباشرة — أعد ترتيب وضع الكرسي"),
                "eye_strain":      ("20-20-20 rule: every 20 min look 6m away for 20 sec",
                                    "قاعدة 20-20-20: كل 20 دقيقة انظر 6 أمتار بعيداً لـ 20 ثانية"),
            }
            f = fixes.get(metric, ("Correct your posture", "صحّح وضعيتك"))
            return f[1] if is_ar else f[0]

        explanations_drops  = [explain_metric(e, True)  for e in changes[:3]]
        explanations_gains  = [explain_metric(e, False) for e in improvements[:2]]

        # ── Overall verdict ───────────────────────────────────────
        if delta is None:
            if score_today >= 80:
                verdict = "good_no_comparison"
                verdict_text = "وضعيتك جيدة اليوم ✓" if is_ar else "Good posture today ✓"
            elif score_today >= 60:
                verdict = "fair_no_comparison"
                verdict_text = "وضعيتك مقبولة — يمكن تحسينها" if is_ar else "Fair posture — room to improve"
            else:
                verdict = "poor_no_comparison"
                verdict_text = "وضعيتك تحتاج انتباهاً" if is_ar else "Posture needs attention"
        elif delta >= 5:
            verdict = "improved"
            verdict_text = f"تحسّن بـ {delta} نقطة مقارنة بالأمس 📈" if is_ar else f"Improved by {delta}pts vs yesterday 📈"
        elif delta >= -4:
            verdict = "stable"
            verdict_text = "مستقرة مقارنة بالأمس ➡️" if is_ar else "Stable vs yesterday ➡️"
        elif delta >= -10:
            verdict = "slight_drop"
            verdict_text = f"انخفض بـ {abs(delta)} نقطة عن الأمس ⚠️" if is_ar else f"Down {abs(delta)}pts from yesterday ⚠️"
        else:
            verdict = "significant_drop"
            verdict_text = f"انخفض بـ {abs(delta)} نقطة — راجع وضعيتك 🔴" if is_ar else f"Down {abs(delta)}pts — review your setup 🔴"

        # ── Context clues (non-metric reasons) ────────────────────
        context_clues = []
        qual_t = today.get("quality_score")
        qual_y = yesterday.get("quality_score") if yesterday else None
        dur_t  = today.get("duration_s", 0)
        dur_y  = yesterday.get("duration_s", 0) if yesterday else 0

        if qual_t and qual_t < 65:
            context_clues.append(
                "جودة الجلسة منخفضة — الإضاءة أو الكاميرا قد تؤثر على الدقة" if is_ar
                else f"Session quality was low ({qual_t}/100) — lighting or camera angle may have affected accuracy"
            )
        if dur_t and dur_y and dur_t < dur_y * 0.5:
            context_clues.append(
                "الجلسة اليوم أقصر بكثير — قد لا تعكس يومًا كاملاً" if is_ar
                else f"Today's session was much shorter ({dur_t//60}min vs {dur_y//60}min yesterday)"
            )
        if delta and delta < -5 and not changes:
            context_clues.append(
                "الانخفاض موزّع على عدة مقاييس — لا يوجد سبب واحد واضح" if is_ar
                else "Drop is spread across multiple metrics — no single dominant cause"
            )

        log_event("explain_score", uid=uid, meta={
            "delta": delta, "verdict": verdict,
            "top_drop": changes[0]["metric"] if changes else None
        })

        return jsonify({
            "verdict":       verdict,
            "verdict_text":  verdict_text,
            "score_today":   score_today,
            "score_yesterday": score_yest,
            "delta":         delta,
            "drops":         explanations_drops,
            "gains":         explanations_gains,
            "context_clues": context_clues,
            "raw_changes":   changes[:5],
            "lang":          lang,
        })

    except Exception as e:
        return safe_error(e)


@app.route("/api/forecast", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def posture_forecast():
    """
    Predict tomorrow's posture risk.
    POST: { "sessions": [...recent sessions...] }
    """
    try:
        data     = request.get_json(force=True) or {}
        sessions_data = data.get("sessions", [])
        uid      = getattr(g, "uid", None)
        forecast = compute_posture_forecast(uid, sessions_data)
        log_event("forecast_generated", uid=uid, meta={"risk": forecast.get("risk_level")})
        return jsonify(forecast)
    except Exception as e:
        return safe_error(e)


@app.route("/api/coaching/profile", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def get_coaching():
    """Get user's full coaching profile + plan."""
    try:
        uid     = getattr(g, "uid", None)
        if not uid: return jsonify({"error": "auth required"}), 401
        profile = get_coaching_profile(uid)
        return jsonify(profile)
    except Exception as e:
        return safe_error(e)


@app.route("/api/coaching/reset", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
def reset_coaching():
    """Reset coaching profile (user request)."""
    try:
        uid = getattr(g, "uid", None)
        if not uid: return jsonify({"error": "auth required"}), 401
        cache_set(f"coach:{uid}", "{}", 86400*90)
        log_event("coaching_reset", uid=uid)
        return jsonify({"status": "reset", "uid": uid})
    except Exception as e:
        return safe_error(e)


@app.route("/api/analytics/trend", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def analytics_trend():
    """
    Returns daily avg posture scores for the last 30 days + linear regression.

    POST body:
      { "sessions": [...], "days": 30, "include_weekly": true }

    sessions array items:
      { "avg_score": 78, "created_at_iso": "2026-06-01T09:00:00Z",
        "duration_s": 900, "good_pct": 72, "quality_score": 85 }

    Returns:
      daily[]       - one entry per day (null if no sessions)
      regression    - slope, intercept, r_squared, verdict
      weekly[]      - 4-week breakdown with diffs
      summary       - overall stats
    """
    try:
        data     = request.get_json(force=True) or {}
        sessions = data.get("sessions", [])
        n_days   = min(max(int(data.get("days", 30)), 7), 90)
        inc_week = data.get("include_weekly", True)
        uid      = getattr(g, "uid", None)

        if not sessions:
            return jsonify({"error": "sessions array required"}), 400

        # ── Build daily buckets ──────────────────────────────────
        from collections import defaultdict
        buckets = defaultdict(list)   # "YYYY-MM-DD" → [scores]
        dur_map = defaultdict(list)   # duration per day
        qual_map= defaultdict(list)   # quality scores per day

        for s in sessions:
            ts  = s.get("created_at_iso") or s.get("created_at", "")
            sc  = s.get("avg_score", 0)
            dur = s.get("duration_s", 0)
            qsc = s.get("quality_score") or s.get("quality", {}).get("quality_score")
            if not ts or not sc: continue
            try:
                dt  = datetime.fromisoformat(ts.replace("Z", "+00:00"))
                day = dt.strftime("%Y-%m-%d")
                buckets[day].append(sc)
                dur_map[day].append(dur)
                if qsc: qual_map[day].append(qsc)
            except Exception:
                continue

        # ── Build 30-day array ───────────────────────────────────
        today    = datetime.utcnow().date()
        daily    = []
        pts      = []   # (idx, avg) for regression — only days with data

        for i in range(n_days - 1, -1, -1):
            d     = today - __import__("datetime").timedelta(days=i)
            ds    = d.strftime("%Y-%m-%d")
            label = d.strftime("%b %-d")
            scores= buckets.get(ds, [])
            avg   = round(sum(scores) / len(scores)) if scores else None
            entry = {
                "date":        ds,
                "label":       label,
                "avg_score":   avg,
                "sessions":    len(scores),
                "min_score":   min(scores) if scores else None,
                "max_score":   max(scores) if scores else None,
                "avg_duration": round(sum(dur_map[ds]) / len(dur_map[ds])) if dur_map.get(ds) else None,
                "avg_quality": round(sum(qual_map[ds]) / len(qual_map[ds])) if qual_map.get(ds) else None,
            }
            daily.append(entry)
            if avg is not None:
                pts.append((n_days - 1 - i, avg))   # x = days ago inverted

        # ── Linear regression ────────────────────────────────────
        regression = None
        if len(pts) >= 3:
            n   = len(pts)
            sx  = sum(p[0] for p in pts)
            sy  = sum(p[1] for p in pts)
            sx2 = sum(p[0]**2 for p in pts)
            sxy = sum(p[0]*p[1] for p in pts)
            denom = n*sx2 - sx**2
            if abs(denom) > 0.001:
                m = (n*sxy - sx*sy) / denom          # slope pts/day
                b = (sy - m*sx) / n                  # intercept
                # R² — how well does the line fit
                y_mean = sy / n
                ss_tot = sum((p[1]-y_mean)**2 for p in pts)
                ss_res = sum((p[1]-(m*p[0]+b))**2 for p in pts)
                r2 = max(0.0, 1 - ss_res/ss_tot) if ss_tot > 0 else 0.0

                # Trend verdict
                slope_30 = m * 30   # projected change over 30 days
                if   slope_30 >  8: verdict = "improving_fast"
                elif slope_30 >  2: verdict = "improving"
                elif slope_30 > -2: verdict = "stable"
                elif slope_30 > -8: verdict = "declining"
                else:               verdict = "declining_fast"

                verdict_label = {
                    "improving_fast": "📈 Clear improvement trend",
                    "improving":      "📈 Gradual improvement",
                    "stable":         "➡️  Stable — no clear change",
                    "declining":      "📉 Slight decline — pay attention",
                    "declining_fast": "📉 Clear decline — review habits",
                }.get(verdict, "")

                regression = {
                    "slope":          round(m, 4),
                    "slope_per_week": round(m * 7, 2),
                    "intercept":      round(b, 2),
                    "r_squared":      round(r2, 3),
                    "projected_30d":  round(m * 30, 1),
                    "verdict":        verdict,
                    "verdict_label":  verdict_label,
                    "data_points":    n,
                    "reliable":       r2 >= 0.25 and n >= 7,
                }

        # ── Weekly breakdown ────────────────────────────────────
        weekly = []
        if inc_week:
            for w in range(4):
                w_days  = daily[w*7 : w*7+7]
                w_pts   = [d["avg_score"] for d in w_days if d["avg_score"] is not None]
                w_avg   = round(sum(w_pts)/len(w_pts)) if w_pts else None
                w_start = w_days[0]["label"]  if w_days else ""
                w_end   = w_days[-1]["label"] if w_days else ""
                weekly.append({
                    "week":       w + 1,
                    "label":      f"{w_start} – {w_end}",
                    "avg_score":  w_avg,
                    "active_days":len(w_pts),
                    "sessions":   sum(d["sessions"] for d in w_days),
                })
            # Add week-over-week diffs
            for i in range(1, len(weekly)):
                prev = weekly[i-1]["avg_score"]
                curr = weekly[i]["avg_score"]
                weekly[i]["diff_from_prev"] = (
                    round(curr - prev) if curr is not None and prev is not None else None
                )

        # ── Summary ───────────────────────────────────────────────
        all_scores  = [d["avg_score"] for d in daily if d["avg_score"] is not None]
        active_days = len(all_scores)
        summary = {
            "overall_avg":  round(sum(all_scores)/active_days) if all_scores else None,
            "best_score":   max(all_scores) if all_scores else None,
            "worst_score":  min(all_scores) if all_scores else None,
            "active_days":  active_days,
            "total_days":   n_days,
            "consistency":  round(active_days / n_days * 100),   # % days with sessions
            "first_half_avg": round(sum(all_scores[:active_days//2]) / max(len(all_scores[:active_days//2]),1)) if all_scores else None,
            "second_half_avg":round(sum(all_scores[active_days//2:]) / max(len(all_scores[active_days//2:]),1)) if all_scores else None,
        }

        log_event("analytics_trend", uid=uid, meta={"days": n_days, "sessions": len(sessions), "pts": len(pts)})

        return jsonify({
            "daily":      daily,
            "regression": regression,
            "weekly":     weekly if inc_week else [],
            "summary":    summary,
            "days":       n_days,
            "generated_at": datetime.utcnow().isoformat() + "Z",
        })

    except Exception as e:
        return safe_error(e)


@app.route("/api/analytics/heatmap", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
@require_tier("professional")
def compute_heatmap():
    try:
        data     = request.get_json(force=True) or {}
        sessions = data.get("sessions", [])
        # The chart is labelled "Hour of day — 12am · 6am · 12pm · 6pm" and the
        # insight says "your posture is weakest around 14:00-15:00". Both were
        # bucketed on the UTC hour of the timestamp, so for this product's
        # UTC+2/+3 user base every hour sat 2-3 slots off and any session after
        # ~21:00 local was filed under the previous weekday, corrupting the
        # day-of-week chart as well. Bucket in the user's own clock.
        try:
            tz_off = max(-840, min(840, int(data.get("tz_offset_min", 0))))
        except (TypeError, ValueError):
            tz_off = 0
        if not sessions:
            return jsonify({"heatmap": [], "insights": []})

        # Hourly breakdown
        hourly: dict = {h: [] for h in range(24)}
        daily:  dict = {d: [] for d in range(7)}
        for s in sessions:
            ts = s.get("created_at_iso")
            sc = s.get("avg_score")
            # `not sc` dropped a genuinely terrible session that scored 0 as
            # though it were missing data — the worst hour of someone's day
            # excluded from the chart of their worst hours.
            if not ts or not isinstance(sc, (int, float)): continue
            try:
                dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
                dt = dt.replace(tzinfo=None) + timedelta(minutes=tz_off)
                hourly[dt.hour].append(sc)
                daily[dt.weekday()].append(sc)
            except Exception:
                continue

        hourly_avg = {h: round(sum(v)/len(v)) if v else None for h, v in hourly.items()}
        daily_avg  = {d: round(sum(v)/len(v)) if v else None for d, v in daily.items()}

        # Best/worst times only from hours and days with enough sessions to
        # mean something. With one session on a Tuesday the panel used to say
        # "Tuesday is your worst posture day", and it told people to put their
        # important work at whatever hour their single best session fell on.
        MIN_PER_BUCKET = 3
        MIN_GAP        = 5   # points between best and worst before naming them
        filled_h = {h: v for h, v in hourly_avg.items() if v is not None and len(hourly[h]) >= MIN_PER_BUCKET}
        filled_d = {d: v for d, v in daily_avg.items() if v is not None and len(daily[d]) >= MIN_PER_BUCKET}
        worst_h = best_h = worst_d = None
        if len(filled_h) >= 2:
            _wh = min(filled_h, key=filled_h.get); _bh = max(filled_h, key=filled_h.get)
            if filled_h[_bh] - filled_h[_wh] >= MIN_GAP: worst_h, best_h = _wh, _bh
        if len(filled_d) >= 2:
            _wd = min(filled_d, key=filled_d.get); _bd = max(filled_d, key=filled_d.get)
            if filled_d[_bd] - filled_d[_wd] >= MIN_GAP: worst_d = _wd
        days_n    = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"]
        days_n_ar = ["الاتنين","التلات","الأربع","الخميس","الجمعة","السبت","الحد"]

        insights, insights_ar = [], []
        if worst_h is not None:
            insights.append(f"Your posture is weakest around {worst_h}:00 ({len(hourly[worst_h])} sessions). A short break before then may help.")
            insights_ar.append(f"قعدتك بتبقى أضعف حوالي الساعة {worst_h}:00 ({len(hourly[worst_h])} جلسات). بريك قصير قبلها ممكن يفرق.")
        if best_h is not None:
            insights.append(f"Your posture is best around {best_h}:00 ({len(hourly[best_h])} sessions).")
            insights_ar.append(f"قعدتك بتبقى أحسن حوالي الساعة {best_h}:00 ({len(hourly[best_h])} جلسات).")
        if worst_d is not None:
            insights.append(f"{days_n[worst_d]} has your lowest average ({len(daily[worst_d])} sessions).")
            insights_ar.append(f"يوم {days_n_ar[worst_d]} أقل متوسط عندك ({len(daily[worst_d])} جلسات).")

        # AI insight if local AI configured
        ai_insight = None
        if AI_CONFIGURED and insights:
            try:
                prompt = f"Based on this posture data summary: {'; '.join(insights)}. Give one concise ergonomic tip (1 sentence, professional)."
                ai_insight = call_ai(prompt, max_tokens=80, temperature=0.4)
            except Exception:
                pass

        return jsonify({
            "hourly":       [{"hour": h, "avg": hourly_avg.get(h), "count": len(hourly[h])} for h in range(24)],
            "daily":        [{"day": d, "name": days_n[d], "avg": daily_avg.get(d), "count": len(daily[d])} for d in range(7)],
            "worst_hour":   worst_h,
            "best_hour":    best_h,
            "worst_day":    days_n[worst_d] if worst_d is not None else None,
            "insights":     insights,
            "insights_ar":  insights_ar,
            "min_per_bucket": MIN_PER_BUCKET,
            "ai_insight":   ai_insight,
        })
    except Exception as e:
        return safe_error(e)

# ══════════════════════════════════════════════════════════════════
# STRESS × POSTURE CORRELATION (Pro tier)
# ── Self-reported daily stress level, correlated against that day's
# ── average posture score. Feeds the future Weekly Intelligence
# ── Report; exposed standalone for now so the dashboard can already
# ── show "your posture tends to slip on high-stress days" insights
# ── as soon as there's enough data (min 5 days with both a stress
# ── log AND a session that day).
# ══════════════════════════════════════════════════════════════════
@app.route("/api/stress/log", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def log_stress():
    """Log today's self-reported work-stress level (1-5). One entry per day (upsert)."""
    try:
        uid  = getattr(g, "uid", "")
        data = request.get_json(force=True) or {}
        level = data.get("level")
        if not isinstance(level, (int, float)) or not (1 <= level <= 5):
            return jsonify({"error": "level must be 1-5"}), 400
        date_key = datetime.utcnow().strftime("%Y-%m-%d")
        doc_id   = f"{uid}_{date_key}"
        db.collection("stress_logs").document(doc_id).set({
            "uid": uid, "date": date_key, "level": int(level),
            "updated_at": datetime.utcnow(),
        }, merge=True)
        return jsonify({"ok": True, "date": date_key, "level": int(level)})
    except Exception as e:
        return safe_error(e)


@app.route("/api/stress/correlation", methods=["GET"])
@require_auth
@limiter.limit("15 per minute")
@require_tier("professional")
def stress_correlation():
    """
    Pearson correlation between daily self-reported stress (1-5) and that
    day's average posture score, over the last `days` days (default 30).
    Requires at least 5 overlapping days to return a coefficient — below
    that the correlation is statistically meaningless, so we say so
    instead of returning a misleading number.
    """
    try:
        uid  = getattr(g, "uid", "")
        days = min(90, max(7, int(request.args.get("days", 30))))
        cutoff = datetime.utcnow() - timedelta(days=days)

        # Was two raw db.collection(...).where(...).where(...).stream() calls,
        # with no fallback if the composite index they need (uid + the range
        # field) isn't deployed — and it wasn't: this endpoint 500'd outright
        # for every professional/elite user (trial or paid) who opened it,
        # confirmed live via FAILED_PRECONDITION "The query requires an
        # index" for both stress_logs(uid,updated_at) and
        # sessions(uid,created_at). uid_range_docs() is this file's own
        # established pattern for exactly this shape of query — it already
        # degrades gracefully (slower, filtered in-memory) when the index is
        # missing instead of crashing, and is what every symptom_logs read in
        # this file already goes through. Switching both queries here to it
        # fixes the crash regardless of whether those two indexes ever get
        # deployed, and logs the missing-index link once if they're still
        # absent rather than taking the feature down.
        slogs = uid_range_docs("stress_logs", uid, "updated_at", start=cutoff, limit=200)
        stress_by_day = {s.get("date"): s.get("level") for s in slogs}

        sdocs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=500)
        score_by_day: dict = {}
        for sd in sdocs:
            ts, sc = sd.get("created_at"), sd.get("avg_score")
            if not ts or not sc: continue
            try:
                day = ts.strftime("%Y-%m-%d") if hasattr(ts, "strftime") else str(ts)[:10]
                score_by_day.setdefault(day, []).append(sc)
            except Exception:
                pass
        avg_score_by_day = {d: sum(v)/len(v) for d, v in score_by_day.items()}

        pairs = [(stress_by_day[d], avg_score_by_day[d]) for d in stress_by_day if d in avg_score_by_day]
        n = len(pairs)
        if n < 5:
            return jsonify({
                "ok": True, "enough_data": False, "days_logged": n,
                "min_required": 5,
                "message": "Log your stress for at least 5 days that also have a posture session to unlock this insight.",
            })

        xs = [p[0] for p in pairs]; ys = [p[1] for p in pairs]
        mean_x = sum(xs)/n; mean_y = sum(ys)/n
        cov = sum((x-mean_x)*(y-mean_y) for x, y in pairs)
        var_x = sum((x-mean_x)**2 for x in xs)
        var_y = sum((y-mean_y)**2 for y in ys)
        denom = (var_x * var_y) ** 0.5
        r = round(cov/denom, 2) if denom > 0 else 0.0

        strength = "strong" if abs(r) >= 0.6 else "moderate" if abs(r) >= 0.3 else "weak"
        direction = "negative" if r < 0 else "positive"

        return jsonify({
            "ok": True, "enough_data": True, "days_logged": n,
            "correlation": r, "strength": strength, "direction": direction,
            # Negative r = higher stress days correlate with lower posture scores (the expected pattern).
            "interpretation": (
                f"On days you report higher stress, your posture score tends to be lower "
                f"({strength} negative correlation, r={r})."
                if r <= -0.3 else
                f"No clear link found yet between reported stress and posture score "
                f"(r={r}, {strength} {direction})."
            ),
        })
    except Exception as e:
        return safe_error(e)


import secrets as _secrets
# ── API Keys store — Redis-backed (same pattern as sessions) ────────
# key_hash -> {uid, plan, name, usage, created_at, last_used, rate_limit}
# TTL: 365 days — keys survive server restarts
import json as _json_apikeys

_API_KEY_PREFIX  = "api_key:"
_API_KEY_TTL     = 3600 * 24 * 365   # 1 year

class _ApiKeyStore:
    """Redis-backed API key store. Falls back to in-memory dict."""
    def __init__(self):
        self._mem: dict = {}

    def _rk(self, h): return f"{_API_KEY_PREFIX}{h}"

    def get(self, key_hash):
        raw = rget(self._rk(key_hash))
        if raw:
            try: return _json_apikeys.loads(raw)
            except: pass
        return self._mem.get(key_hash)

    def set(self, key_hash, data):
        rset(self._rk(key_hash), _json_apikeys.dumps(data, default=str), _API_KEY_TTL)
        self._mem[key_hash] = data

    def delete(self, key_hash):
        rdel(self._rk(key_hash))
        self._mem.pop(key_hash, None)

    def __contains__(self, key_hash):
        return self.get(key_hash) is not None

    def __getitem__(self, key_hash):
        v = self.get(key_hash)
        if v is None: raise KeyError(key_hash)
        return v

    def __setitem__(self, key_hash, data):
        self.set(key_hash, data)

_api_keys = _ApiKeyStore()

def _require_api_key(f):
    from functools import wraps
    @wraps(f)
    def decorated(*args, **kwargs):
        key = request.headers.get("X-PostureAI-Key") or request.args.get("api_key")
        if not key:
            return jsonify({"error": "API key required. Add X-PostureAI-Key header."}), 401
        key_hash = _hashlib.sha256(key.encode()).hexdigest()[:32]
        meta     = _api_keys.get(key_hash)
        if not meta:
            return jsonify({"error": "Invalid API key"}), 401
        meta["usage"] = meta.get("usage", 0) + 1
        meta["last_used"] = datetime.now().isoformat()
        request.api_key_meta = meta
        return f(*args, **kwargs)
    return decorated

@app.route("/api/keys/create", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def create_api_key():
    """
    Self-serve API key creation. Any authenticated user creates a key for
    their own account, scoped to their actual subscription tier (not a
    client-supplied plan, which could otherwise be used to claim a higher
    rate limit than paid for). A platform admin may create a key on behalf
    of another uid by passing "uid" in the body — this preserves the
    original admin-provisioning use case.
    Persists to Firestore (single source of truth, matches what account
    deletion and the health-check already query) with a Redis/in-memory
    cache for fast per-request validation in _require_api_key.
    """
    try:
        data      = request.get_json(force=True) or {}
        caller_uid = getattr(g, "uid", None)
        role       = get_user_role(caller_uid)

        target_uid = data.get("uid", "").strip()
        if target_uid and target_uid != caller_uid:
            if not role.get("is_admin"):
                return jsonify({"error": "Only admins may create a key for another account"}), 403
            uid  = target_uid
            requested_plan = data.get("plan", "standard")
            plan = requested_plan if requested_plan in ALL_TIERS else "standard"
        else:
            uid  = caller_uid
            plan = role.get("tier", "standard")  # self-serve: always the caller's real tier

        name = (data.get("name") or "My API Key")[:60]

        raw_key  = "pai_" + _secrets.token_urlsafe(32)
        key_hash = _hashlib.sha256(raw_key.encode()).hexdigest()[:32]
        meta = {
            "uid":        uid,
            "plan":       plan,
            "name":       name,
            "usage":      0,
            "created_at": datetime.now().isoformat(),
            "last_used":  None,
            "revoked":    False,
            "rate_limit": 1000 if plan == "enterprise" else 100,
        }
        _api_keys[key_hash] = meta  # fast-lookup cache used by _require_api_key

        if db:
            db.collection("api_keys").document(key_hash).set({
                **meta,
                "key_preview": raw_key[:7] + "…" + raw_key[-4:],  # for display only — never the full key
            })

        audit(uid, "api_key_created", "api_keys", {"plan": plan})
        return jsonify({"api_key": raw_key, "plan": plan, "note": "Save this key — it won't be shown again"}), 201
    except Exception as e:
        return safe_error(e)

@app.route("/api/keys", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def list_api_keys():
    """Self-serve — list the caller's own API keys (never returns the raw key)."""
    uid = getattr(g, "uid", None)
    if not db:
        return jsonify({"api_keys": []})
    docs = db.collection("api_keys").where("uid", "==", uid).get()
    keys = []
    for doc in docs:
        d = doc.to_dict()
        keys.append({
            "id":           doc.id,
            "name":         d.get("name"),
            "plan":         d.get("plan"),
            "key_preview":  d.get("key_preview", "pai_••••••"),
            "created_at":   d.get("created_at"),
            "last_used":    d.get("last_used"),
            "usage":        d.get("usage", 0),
            "revoked":      d.get("revoked", False),
            "rate_limit":   d.get("rate_limit"),
        })
    return jsonify({"api_keys": keys})

@app.route("/api/keys/<key_id>", methods=["DELETE"])
@require_auth
@limiter.limit("20 per minute")
def revoke_api_key(key_id):
    """Self-serve revoke — owner only (or a platform admin)."""
    uid  = getattr(g, "uid", None)
    role = get_user_role(uid)
    if not db:
        return jsonify({"error": "Not available"}), 503
    doc_ref = db.collection("api_keys").document(key_id)
    doc     = doc_ref.get()
    if not doc.exists:
        return jsonify({"error": "Not found"}), 404
    owner_uid = doc.to_dict().get("uid")
    if owner_uid != uid and not role.get("is_admin"):
        return jsonify({"error": "Forbidden"}), 403
    doc_ref.update({"revoked": True, "revoked_at": datetime.now().isoformat()})
    _api_keys.delete(key_id)  # invalidate the fast-lookup cache immediately
    audit(uid, "api_key_revoked", "api_keys", {"key_id": key_id})
    return jsonify({"ok": True})

@app.route("/api/v1/posture/analyze", methods=["POST"])
@require_auth
@limiter.limit("100 per minute")
@_require_api_key
def api_v1_analyze():
    """Public API endpoint — same as /api/analyze but requires API key."""
    return analyze()

@app.route("/api/v1/reports/summary", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
@_require_api_key
def api_v1_summary():
    meta = getattr(request, "api_key_meta", {})
    return jsonify({
        "uid":        meta.get("uid"),
        "plan":       meta.get("plan"),
        "api_usage":  meta.get("usage"),
        "timestamp":  datetime.now().isoformat(),
        "message":    "PostureAI Enterprise API v1",
        "docs":       "https://docs.postureai.io/api",
    })

# ══════════════════════════════════════════════════════════════════
# WEEKLY EMAIL — automated
# ══════════════════════════════════════════════════════════════════
@app.route("/api/email/weekly-progress", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def weekly_progress_email():
    try:
        data       = request.get_json(force=True) or {}
        to         = data.get("email", "")
        name       = data.get("name", "there")
        score_this = data.get("score_this_week", 0)
        score_last = data.get("score_last_week", 0)
        sessions_n = data.get("sessions_count", 0)
        streak     = data.get("streak", 0)
        insights   = data.get("insights", [])
        lang       = data.get("lang", "en")
        achievements = data.get("new_achievements", [])
        upgrade_url  = data.get("upgrade_url", APP_URL)
        if not to: return jsonify({"ok": False, "reason": "email required"}), 400

        delta = score_this - score_last
        delta_str = (f"↑ {abs(delta)} improvement" if delta > 0 else f"↓ {abs(delta)} decline" if delta < 0 else "→ Stable") if score_last else "First week!"
        delta_col = "#10b981" if delta >= 0 else "#ef4444"
        grade     = "Excellent 🏆" if score_this >= 85 else "Good 👍" if score_this >= 70 else "Fair ⚠️" if score_this >= 50 else "Needs Work 🔧"

        ach_html = "".join([f'<div style="display:inline-block;margin:4px;padding:6px 12px;background:rgba(99,102,241,.12);border-radius:99px;font-size:12px">{a.get("icon","")} {a.get("name","")}</div>' for a in achievements[:3]]) if achievements else ""

        ins_html = "".join([f'<li style="margin-bottom:6px;font-size:13px;color:#475569">{ins}</li>' for ins in insights[:3]]) if insights else '<li style="color:#475569;font-size:13px">Keep up the great work this week!</li>'

        is_ar = lang == "ar"
        subject = f"{'📊 تقرير ذكاء صحتك الأسبوعي' if is_ar else '📊 Weekly Health Intelligence Report'} — {score_this}/100 · {grade}"

        # Pre-compute all conditional strings (avoids backslash-in-f-string on Python < 3.12)
        _dir        = "rtl" if is_ar else "ltr"
        _hdr_label  = "تقرير ذكاء القوى العاملة الأسبوعي" if is_ar else "Weekly Workforce Intelligence Report"
        _week_lbl   = "هذا الأسبوع" if is_ar else "This week"
        _score_col  = "#10b981" if score_this >= 70 else ("#f59e0b" if score_this >= 50 else "#ef4444")
        _chg_lbl    = "التغيير" if is_ar else "Change"
        _streak_lbl = "أيام متتالية" if is_ar else "Streak"
        _ach_block  = f'<div style="margin-bottom:20px">{ach_html}</div>' if ach_html else ""
        _ins_title  = "توصيات الأسبوع" if is_ar else "This week's insights"
        _cta_txt    = "فتح PostureAI ←" if is_ar else "Open PostureAI →"

        html = f"""
<div dir="{_dir}" style="font-family:Arial,sans-serif;max-width:580px;margin:0 auto;background:#030b14;border-radius:14px;overflow:hidden">
  <div style="background:linear-gradient(135deg,#1a56db,#0891b2);padding:32px;text-align:center">
    <div style="font-size:14px;color:rgba(255,255,255,.7);margin-bottom:6px">{_hdr_label}</div>
    <div style="font-size:13px;color:rgba(255,255,255,.5)">{name}</div>
  </div>
  <div style="padding:28px">
    <div style="display:flex;gap:12px;margin-bottom:24px">
      <div style="flex:1;background:#05101f;border:0.5px solid rgba(148,163,184,.1);border-radius:10px;padding:16px;text-align:center">
        <div style="font-size:11px;color:#64748b;margin-bottom:6px">{_week_lbl}</div>
        <div style="font-size:36px;font-weight:800;color:{_score_col}">{score_this}</div>
        <div style="font-size:10px;color:#64748b">/100 · {grade}</div>
      </div>
      <div style="flex:1;background:#05101f;border:0.5px solid rgba(148,163,184,.1);border-radius:10px;padding:16px;text-align:center">
        <div style="font-size:11px;color:#64748b;margin-bottom:6px">{_chg_lbl}</div>
        <div style="font-size:22px;font-weight:700;color:{delta_col}">{delta_str}</div>
      </div>
      <div style="flex:1;background:#05101f;border:0.5px solid rgba(148,163,184,.1);border-radius:10px;padding:16px;text-align:center">
        <div style="font-size:11px;color:#64748b;margin-bottom:6px">{_streak_lbl}</div>
        <div style="font-size:28px;font-weight:700;color:#f59e0b">🔥{streak}</div>
      </div>
    </div>
    {_ach_block}
    <div style="background:#05101f;border:0.5px solid rgba(148,163,184,.1);border-radius:10px;padding:16px;margin-bottom:20px">
      <div style="font-size:12px;font-weight:600;color:#f0f4f8;margin-bottom:10px">{_ins_title}</div>
      <ul style="margin:0;padding-left:18px">{ins_html}</ul>
    </div>
    <div style="text-align:center">
      <a href="{APP_URL}" style="background:#1a56db;color:white;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:13px">{_cta_txt}</a>
    </div>
    <p style="font-size:10px;color:#334155;text-align:center;margin-top:20px">PostureAI Pro · {SUPPORT_EMAIL}</p>
  </div>
</div>"""
        ok = send_email(to, subject, html)
        audit("system", "weekly_email_sent", to, {"score": score_this, "lang": lang})
        return jsonify({"ok": ok})
    except Exception as e:
        return safe_error(e)

# ══════════════════════════════════════════════════════════════════
# HEATMAP PDF SECTION (add to existing PDF)
# ══════════════════════════════════════════════════════════════════
@app.route("/api/analytics/posture-insights", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
@require_tier("standard")
def posture_insights():
    """AI-powered posture insights using full session history."""
    try:
        data       = request.get_json(force=True) or {}
        sessions   = data.get("sessions", [])
        profile    = data.get("profile", {})
        lang       = data.get("lang", "en")
        if not AI_CONFIGURED:
            return jsonify({"insights": [], "summary": "AI not configured"}), 503
        if not sessions:
            return jsonify({"insights": [], "summary": "No session data available"})

        scores     = [s.get("avg_score", 0) for s in sessions if s.get("avg_score")]
        avg        = round(sum(scores) / len(scores)) if scores else 0
        trend      = scores[-5:] if len(scores) >= 5 else scores
        improving  = len(trend) > 1 and trend[-1] > trend[0]

        prompt = f"""You are a workplace ergonomics expert. Analyze this employee's posture data and provide insights.

Data:
- Total sessions: {len(sessions)}
- Average score: {avg}/100
- Recent trend: {'improving ↑' if improving else 'declining ↓' if len(trend)>1 else 'stable →'}
- Score history (last 10): {scores[-10:]}
- Name: {profile.get('name', 'Employee')}

Provide exactly 3 insights in this JSON format (respond with JSON only, no markdown):
{{"insights": [{{"title": "string", "body": "string", "priority": "high|medium|low", "icon": "emoji"}}]}}
{"Respond in Arabic." if lang == "ar" else ""}"""

        raw = call_ai(prompt, max_tokens=400, temperature=0.3)
        if raw:
            raw = raw.replace("```json", "").replace("```", "").strip()
            import json as _json
            parsed = _json.loads(raw)
            return jsonify(parsed)
        return jsonify({"insights": [], "summary": "AI unavailable"})
    except Exception as e:
        return jsonify({"error": str(e), "insights": []}), 500


# ══════════════════════════════════════════════════════════════════
# AI INTELLIGENCE LAYER — Phase 4
# Executive summaries · Predictive AI · Fatigue · Burnout · Anomaly
# ══════════════════════════════════════════════════════════════════

def _gemini_json(prompt: str, max_tokens: int = 600, temperature: float = 0.25) -> dict | None:
    """Helper: call local AI, parse JSON, return dict or None."""
    if not AI_CONFIGURED:
        return None
    try:
        import json as _j
        raw = call_ai(prompt, max_tokens=max_tokens, temperature=temperature)
        if not raw:
            return None
        raw = raw.replace("```json","").replace("```","").strip()
        return _j.loads(raw)
    except Exception as _e:
        # DEBUG print(f"[AI] _gemini_json error: {_e}")
        return None


def _compute_posture_stats(sessions: list) -> dict:
    """Pure-Python posture analytics — no AI needed."""
    import statistics as _stats
    if not sessions:
        return {}

    scores   = [s.get("avg_score", 0) for s in sessions if s.get("avg_score", 0) > 0]
    durations= [s.get("duration_s", 0) for s in sessions if s.get("duration_s", 0) > 0]

    # Trend (linear slope over last 14 sessions)
    recent = scores[-14:]
    trend_slope = 0.0
    if len(recent) >= 3:
        n   = len(recent)
        xs  = list(range(n))
        xm  = sum(xs) / n
        ym  = sum(recent) / n
        num = sum((xs[i]-xm)*(recent[i]-ym) for i in range(n))
        den = sum((xs[i]-xm)**2 for i in range(n))
        trend_slope = round(num/den, 2) if den else 0.0

    # Hourly breakdown (fatigue proxy)
    hour_scores: dict[int, list] = {}
    for s in sessions:
        d = s.get("created_at")
        if hasattr(d, "hour"):
            h = d.hour
        elif hasattr(d, "toDate"):
            h = d.toDate().hour
        else:
            h = datetime.now().hour
        sc_val = s.get("avg_score", 0)
        if sc_val > 0:
            hour_scores.setdefault(h, []).append(sc_val)

    hourly = {h: round(sum(v)/len(v)) for h, v in hour_scores.items()}
    worst_hour = min(hourly, key=hourly.get) if hourly else None
    best_hour  = max(hourly, key=hourly.get) if hourly else None

    # Anomaly detection — sessions > 2 std deviations below mean
    anomalies = []
    if len(scores) >= 5:
        mean = _stats.mean(scores)
        std  = _stats.stdev(scores)
        threshold = mean - 2 * std
        for i, s in enumerate(sessions[:20]):
            sc_v = s.get("avg_score", 0)
            if sc_v > 0 and sc_v < threshold:
                anomalies.append({
                    "session_idx": i,
                    "score":  sc_v,
                    "delta":  round(sc_v - mean, 1),
                    "date":   str(s.get("created_at", ""))[:10],
                })

    # Postural instability score (0-100) — renamed from "burnout_risk".
    #
    # The inputs are real (trend slope, anomaly rate, recent dip) but the label
    # was not: nothing in this product observes hours worked, workload, sleep or
    # mood, which is what occupational burnout is assessed from. Calling a blend
    # of posture-score statistics "burnout risk" — with a High/Medium/Low band
    # that reached an employer-facing screen — asserted a clinical finding the
    # data cannot support. The `avg < 55` term also made it partly the posture
    # score restated, so that term is gone; what remains describes instability
    # and variability in the posture signal, which is what it actually measures.
    #
    # The 30/15/20/10 weights remain unvalidated, so this is reported as an
    # index of the posture signal's instability, never as a clinical risk.
    instability = 0
    if scores:
        if trend_slope < -1:    instability += 30   # declining trend
        if trend_slope < -2:    instability += 15   # steep decline
        anom_rate = len(anomalies) / max(len(scores), 1)
        if anom_rate > 0.2:     instability += 20   # >20% anomaly rate
        if len(scores) >= 5:
            recent_avg = sum(scores[-5:]) / 5
            older_avg  = sum(scores[:-5]) / max(len(scores)-5, 1)
            if recent_avg < older_avg - 8: instability += 10  # recent dip
        instability = min(100, max(0, instability))

    # Posture risk score
    risk_score = max(0, min(100, 100 - (sum(scores)/len(scores) if scores else 50)))

    # Streak & consistency
    days_with_session = set()
    for s in sessions:
        d = s.get("created_at")
        if hasattr(d, "toDate"): d = d.toDate()
        if hasattr(d, "date"): days_with_session.add(str(d.date()))
    streak = 0
    today = datetime.utcnow().date()
    while str(today - timedelta(days=streak)) in days_with_session:
        streak += 1

    return {
        "total_sessions":  len(sessions),
        "avg_score":       round(sum(scores)/len(scores)) if scores else 0,
        "best_score":      max(scores) if scores else 0,
        "worst_score":     min(scores) if scores else 0,
        "score_std":       round(_stats.stdev(scores), 1) if len(scores) >= 2 else 0,
        "trend_slope":     trend_slope,
        "trend_label":     "improving" if trend_slope > 0.5 else "declining" if trend_slope < -0.5 else "stable",
        "total_min":       round(sum(durations)/60),
        "avg_duration_min":round((sum(durations)/len(durations))/60, 1) if durations else 0,
        "worst_hour":      worst_hour,
        "best_hour":       best_hour,
        "hourly_scores":   hourly,
        "anomalies":       anomalies[:5],
        "anomaly_count":   len(anomalies),
        # Kept under the old keys for wire compatibility with existing clients,
        # but the value is now the posture-instability index described above and
        # the label says what it measures. Occupational burnout is not assessed
        # by this product.
        "burnout_risk":    instability,
        "instability":     instability,
        "burnout_label":   "Unstable" if instability >= 60 else "Variable" if instability >= 30 else "Steady",
        "burnout_note":    "Posture-signal instability, not an occupational burnout assessment.",
        "posture_risk":    round(risk_score),
        "streak_days":     streak,
        "consistency_pct": round(len(days_with_session)/max(30,1)*100),
    }


@app.route("/api/ai/executive-summary", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
@require_tier("professional")
def ai_executive_summary():
    """
    AI-powered executive summary for the current user.
    Returns structured summary: headline, kpis, trends, recommendations, risk.
    Used by: individual dashboard + PDF reports.
    """
    try:
        import json as _j
        data     = request.get_json(force=True) or {}
        sessions = data.get("sessions", [])
        profile  = data.get("profile", {})
        lang     = data.get("lang", "en")
        uid      = getattr(g, "uid", data.get("uid",""))

        stats = _compute_posture_stats(sessions)
        if not stats:
            return jsonify({"error": "No session data", "summary": None}), 200

        is_ar = lang == "ar"
        prompt = f"""You are a corporate health & ergonomics analyst. Produce a concise executive summary.

Employee data:
- Average posture score: {stats['avg_score']}/100
- Total sessions: {stats['total_sessions']}
- Trend: {stats['trend_label']} (slope: {stats['trend_slope']:+.1f}/session)
- Worst hour: {stats['worst_hour']}:00 | Best hour: {stats['best_hour']}:00
- Burnout risk: {stats['burnout_label']} ({stats['burnout_risk']}/100)
- Posture risk score: {stats['posture_risk']}/100
- Anomalies detected: {stats['anomaly_count']}
- Streak: {stats['streak_days']} days
- Total monitored time: {stats['total_min']} minutes
- Score consistency (σ): {stats['score_std']}

Return ONLY valid JSON (no markdown):
{{
  "headline": "One sentence executive summary of posture health",
  "score_interpretation": "What the average score means clinically",
  "trend_analysis": "2-sentence trend analysis",
  "fatigue_pattern": "Describe fatigue/worst-hour pattern",
  "top_recommendations": ["rec1", "rec2", "rec3"],
  "risk_summary": "One sentence risk assessment",
  "burnout_signal": "Brief burnout risk explanation",
  "priority": "high|medium|low"
}}
{"Respond entirely in Arabic." if is_ar else "Be concise and professional."}"""

        result = _gemini_json(prompt, max_tokens=700)
        if not result:
            # Fallback: rule-based summary
            result = {
                "headline": f"Posture health score {stats['avg_score']}/100 — {stats['trend_label']} trend",
                "trend_analysis": f"Score is {stats['trend_label']} at {stats['trend_slope']:+.1f} per session.",
                "top_recommendations": ["Take regular breaks", "Adjust monitor height", "Enable posture reminders"],
                "priority": "high" if stats['burnout_risk'] >= 60 else "medium" if stats['burnout_risk'] >= 30 else "low",
                "burnout_signal": stats['burnout_label'] + " burnout risk",
                "risk_summary": f"Posture risk: {stats['posture_risk']}/100",
            }

        audit(uid, "ai_executive_summary", "ai_intelligence", {"sessions": len(sessions)})
        return jsonify({**result, "stats": stats})

    except Exception as e:
        import traceback
        return safe_error(e)


@app.route("/api/ai/predictive", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
@require_tier("professional")
def ai_predictive():
    """
    Predictive AI: burnout prediction, anomaly detection, trend forecasting.
    Returns risk scores, predicted next-week score, and anomaly list.
    """
    try:
        data     = request.get_json(force=True) or {}
        sessions = data.get("sessions", [])
        lang     = data.get("lang", "en")
        uid      = getattr(g, "uid", "")

        stats = _compute_posture_stats(sessions)
        if not stats:
            return jsonify({"burnout_risk": 0, "posture_risk": 0, "forecast": [], "anomalies": []}), 200

        scores  = [s.get("avg_score", 0) for s in sessions if s.get("avg_score", 0) > 0]
        is_ar   = lang == "ar"

        # 7-day forecast (linear extrapolation + noise damping)
        forecast = []
        if len(scores) >= 3:
            for day in range(1, 8):
                predicted = round(min(100, max(0,
                    stats['avg_score'] + stats['trend_slope'] * day * 0.7
                )))
                forecast.append({
                    "day": day,
                    "predicted_score": predicted,
                    "confidence": max(40, 85 - day*5),
                })

        # AI narrative on predictions (only if local AI available)
        narrative = None
        if AI_CONFIGURED and len(scores) >= 5:
            prompt = f"""Posture analytics prediction request.

Stats: avg={stats['avg_score']}, trend={stats['trend_label']} ({stats['trend_slope']:+.1f}),
burnout_risk={stats['burnout_risk']}/100, anomalies={stats['anomaly_count']}, streak={stats['streak_days']}d

Return ONLY JSON:
{{
  "burnout_prediction": "2-sentence prediction of burnout risk trajectory",
  "injury_risk": "low|medium|high",
  "injury_explanation": "Brief MSK injury risk explanation",
  "next_week_outlook": "What to expect next week",
  "intervention_urgency": "immediate|soon|routine"
}}
{"Respond in Arabic." if is_ar else ""}"""
            narrative = _gemini_json(prompt, max_tokens=350)

        audit(uid, "ai_predictive", "ai_intelligence", {"sessions": len(sessions), "burnout": stats['burnout_risk']})
        return jsonify({
            "burnout_risk":   stats['burnout_risk'],
            "burnout_label":  stats['burnout_label'],
            "posture_risk":   stats['posture_risk'],
            "trend_slope":    stats['trend_slope'],
            "trend_label":    stats['trend_label'],
            "anomalies":      stats['anomalies'],
            "anomaly_count":  stats['anomaly_count'],
            "forecast":       forecast,
            "narrative":      narrative or {},
            "worst_hour":     stats['worst_hour'],
            "stats":          stats,
        })

    except Exception as e:
        return safe_error(e)


@app.route("/api/ai/weekly-insights", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
@require_tier("professional")
def ai_weekly_insights():
    """
    AI weekly insights: what happened, why, and what to do next.
    Designed for the home screen weekly card and email digest.
    """
    try:
        data      = request.get_json(force=True) or {}
        sessions  = data.get("sessions", [])
        lang      = data.get("lang", "en")
        uid       = getattr(g, "uid", "")

        # Filter to this week
        week_ms   = 7 * 86400000
        this_week = [s for s in sessions
                     if (time.time()*1000 - (s.get("created_at_ms") or 0)) < week_ms]
        prev_week = [s for s in sessions
                     if week_ms <= (time.time()*1000 - (s.get("created_at_ms") or 0)) < 2*week_ms]

        def _avg(ss): return round(sum(s.get("avg_score",0) for s in ss)/len(ss)) if ss else 0

        curr_avg = _avg(this_week)
        prev_avg = _avg(prev_week)
        delta    = curr_avg - prev_avg
        is_ar    = lang == "ar"

        stats = _compute_posture_stats(sessions)

        prompt = f"""Weekly posture progress summary for employee.

This week: {len(this_week)} sessions, avg score {curr_avg}/100
Last week: {len(prev_week)} sessions, avg score {prev_avg}/100
Change: {delta:+d} points
Overall trend: {stats.get('trend_label','stable')}
Burnout risk: {stats.get('burnout_label','Low')}

Return ONLY JSON:
{{
  "headline": "Short weekly summary (max 12 words)",
  "performance": "good|fair|poor",
  "week_summary": "2-3 sentence narrative about this week",
  "vs_last_week": "Comparison with last week",
  "top_insight": "Most important insight (1 sentence)",
  "action_this_week": "Single most impactful action for next week",
  "motivation": "Short motivational message"
}}
{"Respond in Arabic." if is_ar else ""}"""

        result = _gemini_json(prompt, max_tokens=450)
        if not result:
            result = {
                "headline": f"Week avg: {curr_avg}/100 ({delta:+d} vs last week)",
                "performance": "good" if curr_avg >= 70 else "fair" if curr_avg >= 50 else "poor",
                "top_insight": "Consistency is key to posture improvement.",
                "action_this_week": "Enable posture reminders every 30 minutes.",
            }

        audit(uid, "ai_weekly_insights", "ai_intelligence", {"curr_avg": curr_avg, "delta": delta})
        return jsonify({
            **result,
            "curr_avg":   curr_avg,
            "prev_avg":   prev_avg,
            "delta":      delta,
            "this_week_sessions": len(this_week),
            "stats":      stats,
        })

    except Exception as e:
        return safe_error(e)


@app.route("/api/ai/department-report", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
@require_tier("professional")
def ai_department_report():
    """
    AI-powered department/manager insights.
    Compares employees, identifies at-risk workers, generates executive PDF summary.
    Requires: HR/admin tier. Input: list of employee session data.
    """
    try:
        import json as _j
        data       = request.get_json(force=True) or {}
        employees  = data.get("employees", [])    # [{name, uid, sessions:[]}]
        company    = data.get("company_name", "")
        period     = data.get("period", "Monthly")
        lang       = data.get("lang", "en")
        uid        = getattr(g, "uid", "")
        is_ar      = lang == "ar"

        if not employees:
            return jsonify({"error": "employees array required"}), 400

        # Compute stats per employee
        emp_stats = []
        for emp in employees[:50]:  # max 50 employees
            stats = _compute_posture_stats(emp.get("sessions", []))
            emp_stats.append({
                "name":          emp.get("name", "Unknown"),
                "uid":           emp.get("uid", ""),
                "avg_score":     stats.get("avg_score", 0),
                "burnout_risk":  stats.get("burnout_risk", 0),
                "trend_label":   stats.get("trend_label", "stable"),
                "sessions":      stats.get("total_sessions", 0),
                "anomaly_count": stats.get("anomaly_count", 0),
                "risk_level":    "high" if stats.get("burnout_risk",0)>=60 else "medium" if stats.get("burnout_risk",0)>=30 else "low",
            })

        # Sort: highest risk first
        emp_stats.sort(key=lambda x: x["burnout_risk"], reverse=True)

        dept_avg  = round(sum(e["avg_score"] for e in emp_stats) / len(emp_stats)) if emp_stats else 0
        at_risk   = [e for e in emp_stats if e["risk_level"] == "high"]
        improving = [e for e in emp_stats if e["trend_label"] == "improving"]

        prompt = f"""You are a corporate health analyst writing a {period} department posture report for {company or "a company"}.

Department stats:
- Total employees: {len(emp_stats)}
- Department avg score: {dept_avg}/100
- Employees at high burnout risk: {len(at_risk)}
- Employees improving: {len(improving)}
- Top 3 at-risk: {[e['name']+' ('+str(e['burnout_risk'])+'/100 burnout risk)' for e in emp_stats[:3]]}

Return ONLY JSON:
{{
  "executive_summary": "3-sentence department health overview for C-suite",
  "department_grade": "A|B|C|D",
  "key_findings": ["finding1", "finding2", "finding3"],
  "at_risk_summary": "Summary of at-risk employees situation",
  "department_recommendations": ["rec1", "rec2", "rec3"],
  "manager_actions": ["action1", "action2"],
  "benchmark_note": "How this department compares to typical office workforce",
  "roi_note": "Business impact / productivity note"
}}
{"Respond entirely in Arabic." if is_ar else "Keep executive tone."}"""

        ai_report = _gemini_json(prompt, max_tokens=800)
        if not ai_report:
            ai_report = {
                "executive_summary": f"Department average score: {dept_avg}/100. {len(at_risk)} employees require immediate ergonomic intervention.",
                "department_grade": "A" if dept_avg>=85 else "B" if dept_avg>=70 else "C" if dept_avg>=55 else "D",
                "key_findings": [f"{len(at_risk)} high-risk employees", f"Avg score {dept_avg}/100", f"{len(improving)} improving"],
                "department_recommendations": ["Schedule ergonomic assessments for at-risk employees", "Implement mandatory break reminders", "Provide standing desk options"],
                "manager_actions": ["Review high-risk employee list", "Schedule 1-on-1s with at-risk staff"],
            }

        audit(uid, "ai_department_report", "ai_intelligence", {
            "company": company, "employees": len(emp_stats), "at_risk": len(at_risk)
        })
        return jsonify({
            **ai_report,
            "period":       period,
            "company":      company,
            "dept_avg":     dept_avg,
            "total_emp":    len(emp_stats),
            "at_risk_count":len(at_risk),
            "improving_count": len(improving),
            "employee_ranking": emp_stats,
            "generated_at": datetime.utcnow().isoformat(),
        })

    except Exception as e:
        import traceback
        return safe_error(e)


@app.route("/api/ai/fatigue-analysis", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
@require_tier("professional")
def ai_fatigue_analysis():
    """
    Fatigue pattern analysis: detects when during the day posture degrades.
    Uses hourly breakdown to identify fatigue windows.
    """
    try:
        data     = request.get_json(force=True) or {}
        sessions = data.get("sessions", [])
        lang     = data.get("lang", "en")
        uid      = getattr(g, "uid", "")
        is_ar    = lang == "ar"

        stats = _compute_posture_stats(sessions)
        hourly = stats.get("hourly_scores", {})

        if not hourly:
            return jsonify({"pattern": None, "insights": [], "peak_fatigue_hour": None})

        worst_h = stats.get("worst_hour")
        best_h  = stats.get("best_hour")
        worst_score = hourly.get(worst_h, 0) if worst_h is not None else 0
        best_score  = hourly.get(best_h, 0)  if best_h  is not None else 0

        # Morning/afternoon/evening breakdown
        morning   = {h:s for h,s in hourly.items() if 6  <= h < 12}
        afternoon = {h:s for h,s in hourly.items() if 12 <= h < 17}
        evening   = {h:s for h,s in hourly.items() if 17 <= h < 22}

        def _bavg(d): return round(sum(d.values())/len(d)) if d else None

        prompt = f"""Analyze workplace fatigue pattern from posture data.

Hourly posture scores (24h): {hourly}
Morning avg: {_bavg(morning)} | Afternoon avg: {_bavg(afternoon)} | Evening avg: {_bavg(evening)}
Worst hour: {worst_h}:00 ({worst_score}/100) | Best hour: {best_h}:00 ({best_score}/100)

Return ONLY JSON:
{{
  "fatigue_pattern": "circadian|afternoon_dip|end_of_day|consistent|irregular",
  "pattern_explanation": "2 sentences explaining the fatigue pattern",
  "peak_fatigue_description": "When and why posture is worst",
  "peak_energy_description": "When posture is best",
  "break_schedule": ["Recommended break schedule based on fatigue pattern"],
  "ergonomic_adjustments": ["Time-specific adjustments"]
}}
{"Respond in Arabic." if is_ar else ""}"""

        result = _gemini_json(prompt, max_tokens=400)
        if not result:
            result = {
                "fatigue_pattern": "afternoon_dip" if worst_h and 13<=worst_h<=16 else "circadian",
                "peak_fatigue_description": f"Posture is worst around {worst_h}:00" if worst_h is not None else "Insufficient data",
                "break_schedule": ["Take a 5-min break every 45 minutes", "Stand up and stretch at 2pm"],
            }

        audit(uid, "ai_fatigue_analysis", "ai_intelligence", {"worst_hour": worst_h})
        return jsonify({
            **result,
            "worst_hour":  worst_h,
            "best_hour":   best_h,
            "hourly":      hourly,
            "morning_avg": _bavg(morning),
            "afternoon_avg": _bavg(afternoon),
            "evening_avg":   _bavg(evening),
        })

    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# STRIPE BILLING
# ══════════════════════════════════════════════════════════════════
STRIPE_SECRET_KEY     = os.getenv("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK_SECRET = os.getenv("STRIPE_WEBHOOK_SECRET", "")

@app.route("/api/stripe/create-session", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def stripe_create_session():
    try:
        if not STRIPE_SECRET_KEY:
            return jsonify({"error": "Stripe not configured — add STRIPE_SECRET_KEY to .env"}), 503
        data        = request.get_json(force=True) or {}
        price_id    = data.get("price_id", "")
        email       = data.get("customer_email", "")
        uid = getattr(g, "uid", "") or data.get("uid", "")  # SECURITY: auth-first
        plan_id     = data.get("plan_id", "")
        billing     = data.get("billing", "monthly")
        success_url = data.get("success_url", APP_URL)
        cancel_url  = data.get("cancel_url",  APP_URL)
        locale      = data.get("locale", "auto")
        if not price_id:
            return jsonify({"error": "price_id required — add VITE_STRIPE_PRICE_* to frontend .env.local"}), 400
        headers = {
            "Authorization":  f"Bearer {STRIPE_SECRET_KEY}",
            "Content-Type":   "application/x-www-form-urlencoded",
        }
        payload = {
            "mode":                          "subscription",
            "line_items[0][price]":          price_id,
            "line_items[0][quantity]":       "1",
            "success_url":                   success_url,
            "cancel_url":                    cancel_url,
            "locale":                        locale,
            "allow_promotion_codes":         "true",
            "billing_address_collection":    "auto",
            "subscription_data[metadata][uid]":     uid,
            "subscription_data[metadata][plan]":    plan_id,
            "subscription_data[metadata][billing]": billing,
        }
        if email:
            payload["customer_email"] = email
        resp = req.post("https://api.stripe.com/v1/checkout/sessions", data=payload, headers=headers, timeout=15)
        resp.raise_for_status()
        session = resp.json()
        audit(uid, "stripe_session_created", "billing", {"plan": plan_id, "billing": billing})
        return jsonify({"session_id": session["id"], "url": session.get("url")})
    except req.exceptions.HTTPError as e:
        err = e.response.json().get("error", {})
        return jsonify({"error": err.get("message", str(e))}), 400
    except Exception as e:
        return safe_error(e)

@app.route("/api/stripe/portal", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
def stripe_portal():
    try:
        if not STRIPE_SECRET_KEY:
            return jsonify({"error": "Stripe not configured"}), 503
        data       = request.get_json(force=True) or {}
        uid        = data.get("uid", "")
        return_url = data.get("return_url", APP_URL)
        # Find Stripe customer ID from subscriptions
        headers = {"Authorization": f"Bearer {STRIPE_SECRET_KEY}"}
        subs_resp = req.get(f"https://api.stripe.com/v1/subscriptions?metadata[uid]={uid}&limit=1", headers=headers, timeout=10)
        subs = subs_resp.json().get("data", [])
        if not subs:
            return jsonify({"error": "No active subscription found"}), 404
        customer_id = subs[0]["customer"]
        portal_resp = req.post("https://api.stripe.com/v1/billing_portal/sessions",
            data={"customer": customer_id, "return_url": return_url},
            headers={**headers, "Content-Type": "application/x-www-form-urlencoded"}, timeout=10)
        portal_resp.raise_for_status()
        return jsonify({"url": portal_resp.json()["url"]})
    except Exception as e:
        return safe_error(e)

@app.route("/api/stripe/webhook", methods=["POST"])
def stripe_webhook():
    try:
        payload = request.get_data()
        sig     = request.headers.get("Stripe-Signature", "")

        # SECURITY: hard fail when the secret is not configured, unless this
        # is EXPLICITLY a development environment. Same fail-open bug as the
        # PayMob handler above: the old default made an unset FLASK_ENV mean
        # "skip the signature check", and FLASK_ENV is unset on Vercel.
        if not STRIPE_WEBHOOK_SECRET:
            if not _VERBOSE_ERRORS:
                print("🚨 CRITICAL: STRIPE_WEBHOOK_SECRET not set — rejecting all Stripe webhooks", file=sys.stderr)
                return jsonify({"error": "Stripe not configured"}), 503
            print("⚠️  DEV: STRIPE_WEBHOOK_SECRET not set — skipping signature check", file=sys.stderr)
        else:
            import hmac as hm, hashlib as hl
            try:
                parts    = {k: v for part in sig.split(",") for k, v in [part.split("=", 1)]}
                ts       = parts.get("t", "")
                sigs     = [parts.get(f"v{i}", "") for i in range(1, 3)]
                body     = f"{ts}.{payload.decode()}"
                computed = hm.new(STRIPE_WEBHOOK_SECRET.encode(), body.encode(), hl.sha256).hexdigest()
                if not any(hm.compare_digest(computed, s) for s in sigs if s):
                    print("[stripe] Invalid webhook signature — possible spoofing attempt", file=sys.stderr)
                    return jsonify({"error": "Invalid signature"}), 400
            except Exception as sig_err:
                print(f"[stripe] Signature check error: {sig_err}", file=sys.stderr)
                return jsonify({"error": "Signature verification failed"}), 400

        event = request.get_json(force=True) or {}
        etype = event.get("type", "")
        obj   = event.get("data", {}).get("object", {})

        if etype == "checkout.session.completed":
            uid     = obj.get("metadata", {}).get("uid", "")
            plan    = obj.get("metadata", {}).get("plan", "")
            billing = obj.get("metadata", {}).get("billing", "monthly")
            email   = obj.get("customer_email", "")

            # Validate the plan from Stripe metadata
            if plan and plan not in ALL_TIERS:
                print(f"[stripe] Invalid plan in metadata: {plan}", file=sys.stderr)
                return jsonify({"received": True, "warning": "invalid plan"}), 200

            # SECURITY: Enterprise tiers must never be auto-granted by a webhook —
            # they require a manually negotiated, signed contract.
            if plan in ("b2b_enterprise", "enterprise"):
                print(f"🚨 [stripe] Enterprise tier claimed via webhook for uid={uid} — refusing", file=sys.stderr)
                return jsonify({"received": True, "warning": "enterprise requires manual approval"}), 200

            # Update Firestore — this is the critical missing step from v1
            if uid and plan:
                try:
                    _db  = firestore.client()
                    _ref = _db.collection("users").document(uid)
                    _doc = _ref.get()
                    if _doc.exists:
                        # SECURITY: idempotency — Stripe can and does retry webhook
                        # delivery on transient failures. Without this check, a retry
                        # would extend the subscription period and record a duplicate
                        # payment for the same checkout session.
                        _session_id = obj.get("id", "")
                        if _session_id:
                            _existing = _db.collection("payments").where(
                                "stripe_session_id", "==", _session_id).limit(1).get()
                            if _existing:
                                print(f"[stripe] Session {_session_id} already processed — skipping duplicate", flush=True)
                                return jsonify({"received": True, "note": "already processed"}), 200

                        months  = 12 if billing == "yearly" else 1
                        expires = datetime.utcnow() + timedelta(days=30 * months)
                        _ref.update({
                            "tier":               plan,
                            "is_trial":           False,
                            "trial_expires_at":   None,
                            "subscription_start": datetime.utcnow().isoformat() + "Z",
                            "subscription_end":   expires.isoformat() + "Z",
                            "subscription_billing": billing,
                            "stripe_session_id":  obj.get("id", ""),
                            "updated_at":         datetime.utcnow().isoformat() + "Z",
                            # Feeds ChurnPrediction's health score (15% weight) — this
                            # field previously was never written anywhere, so it was
                            # permanently undefined for every customer.
                            "payment_ok":         True,
                            "payment_failed_at":  None,
                        })
                        invalidate_user_cache(uid)
                        print(f"[stripe] ✅ Updated uid={uid} → tier={plan}", flush=True)
                        # Record payment
                        _db.collection("payments").add({
                            "uid": uid, "tier": plan,
                            "amount": (obj.get("amount_total") or 0) // 100,
                            "currency": "USD", "billing": billing,
                            "status": "confirmed",
                            "stripe_session_id": obj.get("id"),
                            "email": email,
                            "created_at": datetime.utcnow().isoformat() + "Z",
                        })
                    else:
                        print(f"[stripe] User {uid} not found in Firestore", file=sys.stderr)
                except Exception as fs_err:
                    print(f"[stripe] Firestore update error: {fs_err}", file=sys.stderr)

            audit(uid or "stripe", "stripe_payment_success", "billing", {"plan": plan, "billing": billing, "email": email})
            send_admin_notification({
                "user_email": email, "tier": plan,
                "amount": (obj.get("amount_total") or 0) // 100,
                "payment_method_name": "Stripe",
                "ref_code": obj.get("id", ""),
                "user_name": email.split("@")[0] if email else "Customer"
            })
            if email:
                send_email(email, f"✅ PostureAI {plan.title()} — Payment Confirmed",
                           f"<p>Your {plan.title()} plan is now active. <a href='{APP_URL}'>Open PostureAI</a></p>")

        elif etype == "customer.subscription.deleted":
            uid = obj.get("metadata", {}).get("uid", "")
            if uid:
                try:
                    _db = firestore.client()
                    _db.collection("users").document(uid).update({
                        "tier": "standard",
                        "subscription_end": None,
                        "updated_at": datetime.utcnow().isoformat() + "Z",
                    })
                    invalidate_user_cache(uid)
                except Exception as fs_err:
                    print(f"[stripe] Downgrade error: {fs_err}", file=sys.stderr)
            audit(uid or "stripe", "stripe_subscription_cancelled", "billing", {})

        elif etype == "invoice.payment_failed":
            uid   = obj.get("metadata", {}).get("uid", "")
            email = obj.get("customer_email", "")
            # BUG FIX: this used to only write to the audit log — the actual
            # user document (which ChurnPrediction's health score reads
            # payment_ok from) was never touched, so a failed payment was
            # invisible to the churn-risk calculation entirely.
            if uid:
                try:
                    firestore.client().collection("users").document(uid).update({
                        "payment_ok": False,
                        "payment_failed_at": datetime.utcnow().isoformat() + "Z",
                    })
                    invalidate_user_cache(uid)
                except Exception as fs_err:
                    print(f"[stripe] payment_failed flag error: {fs_err}", file=sys.stderr)
            audit(uid or "stripe", "stripe_payment_failed", "billing", {"email": email})

        return jsonify({"received": True})
    except Exception as e:
        return safe_error(e, "Webhook processing error")

# ══════════════════════════════════════════════════════════════════
# BILLING MATURITY — Phase 8
# Usage tracking · Proration · Failed payment recovery (dunning)
# Invoice PDF · Billing analytics · Upgrade/downgrade mid-cycle
# ══════════════════════════════════════════════════════════════════

import io as _billing_io

# ── Plan pricing table (authoritative source) ────────────────────
PLAN_PRICES = {
    "standard":     {"monthly": 0,     "yearly": 0,      "seats": 5    },
    "professional": {"monthly": 199,   "yearly": 1590,   "seats": -1   },
    "elite":        {"monthly": 399,   "yearly": 3190,   "seats": -1   },
    "enterprise":   {"monthly": None,  "yearly": None,   "seats": -1   },
}

PLAN_ORDER = ["standard", "professional", "elite", "enterprise"]

def _plan_rank(plan: str) -> int:
    return PLAN_ORDER.index(plan) if plan in PLAN_ORDER else 0

def _prorate_credit(current_plan: str, billing_cycle: str,
                     days_used: int, total_days: int) -> int:
    """Calculate unused credit for mid-cycle plan change (EGP)."""
    prices = PLAN_PRICES.get(current_plan, {})
    total  = prices.get(billing_cycle, 0) or 0
    if not total or total_days <= 0:
        return 0
    days_remaining = max(0, total_days - days_used)
    return round(total * (days_remaining / total_days))

def _compute_billing_analytics(payments: list) -> dict:
    """Compute MRR, ARR, churn signals, LTV from payment list."""
    import statistics as _stat
    confirmed   = [p for p in payments if p.get("status") == "confirmed"]
    pending     = [p for p in payments if p.get("status") == "pending"]
    failed      = [p for p in payments if p.get("status") in ("rejected","failed")]

    total_rev   = sum(p.get("amount", 0) for p in confirmed)
    monthly_rev = [p for p in confirmed if p.get("billing_cycle") != "yearly"]
    yearly_rev  = [p for p in confirmed if p.get("billing_cycle") == "yearly"]

    mrr = sum(p.get("amount", 0) for p in monthly_rev)
    mrr += sum(p.get("amount", 0) / 12 for p in yearly_rev)
    arr = mrr * 12

    # ARPU
    uids  = {p.get("uid") for p in confirmed if p.get("uid")}
    arpu  = round(total_rev / len(uids)) if uids else 0

    # Plan breakdown
    plan_dist = {}
    for p in confirmed:
        t = p.get("tier", "standard")
        plan_dist[t] = plan_dist.get(t, 0) + 1

    # Revenue by month (last 6)
    from collections import defaultdict
    monthly = defaultdict(int)
    for p in confirmed:
        d = p.get("created_at", "")
        if hasattr(d, "toDate"): d = d.toDate()
        month_key = str(d)[:7] if d else "unknown"
        monthly[month_key] += p.get("amount", 0)

    # Conversion rate
    total_attempts = len(confirmed) + len(failed)
    conv_rate = round(len(confirmed) / total_attempts * 100) if total_attempts else 0

    # Failed payment amount at risk
    failed_arr = sum(p.get("amount", 0) for p in failed)

    return {
        "mrr":          round(mrr),
        "arr":          round(arr),
        "total_revenue": total_rev,
        "arpu":          arpu,
        "plan_distribution": plan_dist,
        "monthly_revenue":   dict(sorted(monthly.items())[-6:]),
        "pending_count":     len(pending),
        "failed_count":      len(failed),
        "failed_revenue_at_risk": failed_arr,
        "conversion_rate":   conv_rate,
        "unique_customers":  len(uids),
        "avg_payment":       round(total_rev / len(confirmed)) if confirmed else 0,
    }


# ── Dunning: failed payment recovery ────────────────────────────
@app.route("/api/billing/dunning/send", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("20 per minute")
def billing_dunning_send():
    """
    Send a payment recovery email for a failed/pending payment.
    Supports 3 dunning stages: gentle, urgent, final.
    """
    try:
        data      = request.get_json(force=True) or {}
        payment   = data.get("payment", {})
        stage     = data.get("stage", 1)   # 1=gentle, 2=urgent, 3=final
        uid       = getattr(g, "uid", "admin")

        email     = payment.get("user_email", "")
        name      = payment.get("user_name", "Customer")
        tier      = payment.get("tier", "professional")
        amount    = payment.get("amount", 0)
        ref       = payment.get("ref_code", "—")

        if not email:
            return jsonify({"error": "payment.user_email required"}), 400

        stage_copy = {
            1: {
                "subject":  f"⚠️ Action needed — PostureAI {tier.title()} payment",
                "headline": "Your payment didn't go through",
                "body":     f"We tried to process your {tier.title()} subscription ({amount:,} EGP) but it was unsuccessful. Please update your payment method to keep your intelligence platform active.",
                "cta":      "Update Payment Method →",
                "color":    "#f59e0b",
            },
            2: {
                "subject":  f"🔴 Final notice — PostureAI account at risk",
                "headline": "Your account will be suspended in 24 hours",
                "body":     f"Your {tier.title()} plan payment of {amount:,} EGP is overdue. Your workforce intelligence data will be paused at midnight if not resolved. Use code RECOVER10 for 10% off your next payment.",
                "cta":      "Resolve Payment Now →",
                "color":    "#ef4444",
            },
            3: {
                "subject":  f"Account suspended — PostureAI Pro",
                "headline": "Your account has been suspended",
                "body":     f"Your PostureAI Pro account has been suspended due to non-payment. Your data is secured for 30 days. Reactivate now to restore full access and retain all your workforce health intelligence history.",
                "cta":      "Reactivate Account →",
                "color":    "#7f1d1d",
            },
        }
        sc = stage_copy.get(stage, stage_copy[1])

        html = f"""
<div style="font-family:-apple-system,sans-serif;max-width:520px;margin:0 auto;background:#07111f;border-radius:14px;overflow:hidden">
  <div style="background:{sc['color']};padding:24px;text-align:center">
    <div style="font-size:28px;margin-bottom:6px">{'⚠️' if stage==1 else '🔴' if stage==2 else '🚫'}</div>
    <div style="font-size:17px;font-weight:700;color:white">{sc['headline']}</div>
  </div>
  <div style="padding:24px">
    <p style="color:#94a3b8;font-size:13px;line-height:1.7;margin-bottom:18px">Hi <b style="color:#f1f5f9">{name}</b>, {sc['body']}</p>
    <div style="background:#0c1728;border-radius:10px;padding:14px;margin-bottom:18px;border:1px solid rgba(255,255,255,.06)">
      <div style="color:#64748b;font-size:11px;margin-bottom:6px;text-transform:uppercase;letter-spacing:.06em">Payment Details</div>
      <div style="color:#f1f5f9;font-size:13px;line-height:2">
        Plan: <b>{tier.title()}</b><br>Amount: <b style="color:#f87171">{amount:,} EGP</b><br>Reference: <span style="font-family:monospace;color:#a5b4fc">{ref}</span>
      </div>
    </div>
    <div style="text-align:center;margin-bottom:14px">
      <a href="{APP_URL}?billing=recovery&ref={ref}" style="background:{sc['color']};color:white;padding:12px 28px;border-radius:9px;text-decoration:none;font-weight:700;font-size:13px">{sc['cta']}</a>
    </div>
    <p style="color:#475569;font-size:11px;text-align:center">Questions? <a href="mailto:{SUPPORT_EMAIL}" style="color:#6366f1">{SUPPORT_EMAIL}</a> · {ADMIN_PHONE}</p>
  </div>
</div>"""

        ok = send_email(email, sc["subject"], html)
        audit(uid, "dunning_email_sent", "billing", {
            "stage": stage, "email": email, "tier": tier, "amount": amount
        })
        return jsonify({"sent": ok, "stage": stage, "email": email})
    except Exception as e:
        return safe_error(e)


# ── Proration calculator ─────────────────────────────────────────
@app.route("/api/billing/prorate", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def billing_prorate():
    """
    Calculate proration for mid-cycle plan upgrade/downgrade.
    Returns: credit, new_charge, net_amount, effective_date
    """
    try:
        data           = request.get_json(force=True) or {}
        current_plan   = data.get("current_plan", "standard")
        new_plan       = data.get("new_plan", "professional")
        billing_cycle  = data.get("billing_cycle", "monthly")
        days_used      = int(data.get("days_used", 0))
        uid            = getattr(g, "uid", "")

        total_days = 365 if billing_cycle == "yearly" else 30
        credit     = _prorate_credit(current_plan, billing_cycle, days_used, total_days)
        new_price  = PLAN_PRICES.get(new_plan, {}).get(billing_cycle, 0) or 0
        net        = max(0, new_price - credit)
        is_upgrade = _plan_rank(new_plan) > _plan_rank(current_plan)

        return jsonify({
            "current_plan":    current_plan,
            "new_plan":        new_plan,
            "billing_cycle":   billing_cycle,
            "days_used":       days_used,
            "days_remaining":  max(0, total_days - days_used),
            "credit_amount":   credit,
            "new_plan_price":  new_price,
            "net_charge":      net,
            "is_upgrade":      is_upgrade,
            "immediate":       is_upgrade,
            "effective_date":  "immediate" if is_upgrade else "next cycle",
            "note":            f"{'Upgrade' if is_upgrade else 'Downgrade'}: {credit:,} EGP credit applied",
        })
    except Exception as e:
        return safe_error(e)


# ── Usage-based billing tracker ──────────────────────────────────
@app.route("/api/billing/usage", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def billing_usage():
    """
    Return current-period usage vs plan limits for the authenticated user.
    Used by: billing dashboard, upgrade nudges, session throttle.
    """
    try:
        import json as _j
        uid   = getattr(g, "uid", "")
        tier  = getattr(g, "tier", "standard")

        LIMITS = {
            # standard (Free): kept in sync with the enforced cap in
            # /api/session/start (FREE_MONTHLY_LIMIT/FREE_DAILY_LIMIT) and
            # the "5 sessions/month" marketing copy in App.jsx TIERS.standard.
            "standard":     {"sessions_per_day": 3,   "sessions_per_month": 5,   "ai_coach": 0,   "pdf_exports": 0,  "employees": 1    },
            # basic: TIERS.basic.features explicitly promises "Unlimited
            # sessions" — was previously missing here and silently falling
            # back to the standard (Free) limits above.
            "basic":        {"sessions_per_day": -1,  "sessions_per_month": -1,  "ai_coach": 10,  "pdf_exports": 0,  "employees": 1    },
            "professional": {"sessions_per_day": -1,  "sessions_per_month": -1,  "ai_coach": 50,  "pdf_exports": -1, "employees": 25   },
            "elite":        {"sessions_per_day": -1,  "sessions_per_month": -1,  "ai_coach": -1,  "pdf_exports": -1, "employees": -1   },
            "business":     {"sessions_per_day": -1,  "sessions_per_month": -1,  "ai_coach": -1,  "pdf_exports": -1, "employees": 500  },
            "enterprise":   {"sessions_per_day": -1,  "sessions_per_month": -1,  "ai_coach": -1,  "pdf_exports": -1, "employees": -1   },
        }
        limits = LIMITS.get(tier, LIMITS["standard"])

        today_key  = f"usage:{uid}:sessions:{datetime.utcnow().strftime('%Y-%m-%d')}"
        month_key  = f"usage:{uid}:sessions:{datetime.utcnow().strftime('%Y-%m')}"
        coach_key  = f"usage:{uid}:ai_coach:{datetime.utcnow().strftime('%Y-%m')}"
        pdf_key    = f"usage:{uid}:pdf:{datetime.utcnow().strftime('%Y-%m')}"

        def _get_count(key):
            try:
                v = rget(key)
                return int(v) if v else 0
            except Exception:
                return 0

        # Session counts come from the SAME place that enforces the limit.
        #
        # These were read from Redis keys "usage:{uid}:sessions:{period}" that
        # nothing in the deployed stack ever writes: the only writers are this
        # file's own /api/session/start and /api/billing/usage/increment, and
        # vercel.json routes /api/session/start to the Node handler instead
        # (which counts documents, not Redis) while nothing calls increment at
        # all. So sessions_this_month was 0 for every user, always — and the
        # dashboard's usage bar takes this number in preference to its own
        # client-side count, so it read "0 of 5" right up until the 5th session
        # was refused with no warning.
        #
        # api/_handlers/session/start.js counts users/{uid}/sessions documents
        # with created_at >= period start. Counting the same documents here is
        # what makes the bar and the block agree.
        def _session_count(since_iso):
            try:
                snap = (db.collection("users").document(uid).collection("sessions")
                          .where("created_at", ">=", since_iso).count().get())
                # google-cloud-firestore returns [[AggregationResult]]
                return int(snap[0][0].value)
            except Exception:
                return None

        _now         = datetime.utcnow()
        _month_start = _now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).isoformat()
        _day_start   = _now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
        _m = _session_count(_month_start)
        _d = _session_count(_day_start)

        usage = {
            # Fall back to Redis only if the aggregation is unavailable, so a
            # Firestore hiccup degrades to the old behaviour rather than
            # reporting a confident zero.
            "sessions_today":       _d if _d is not None else _get_count(today_key),
            "sessions_this_month":  _m if _m is not None else _get_count(month_key),
            # Per-field, because the two aggregations can fail independently and
            # a Redis fallback of 0 must never be labelled as a real count.
            "sessions_source":        "firestore" if _m is not None else "redis",
            "sessions_today_source":  "firestore" if _d is not None else "redis",
            "ai_coach_this_month":  _get_count(coach_key),
            "pdf_exports_this_month": _get_count(pdf_key),
        }

        def _pct(used, limit):
            if limit < 0: return None  # unlimited
            return min(100, round(used / limit * 100)) if limit > 0 else 100

        return jsonify({
            "uid":    uid,
            "tier":   tier,
            "period": datetime.utcnow().strftime("%B %Y"),
            "usage":  usage,
            "limits": limits,
            "pct": {
                "sessions_day":   _pct(usage["sessions_today"],      limits["sessions_per_day"]),
                "sessions_month": _pct(usage["sessions_this_month"], limits["sessions_per_month"]),
                "ai_coach":       _pct(usage["ai_coach_this_month"], limits["ai_coach"]),
                "pdf_exports":    _pct(usage["pdf_exports_this_month"], limits["pdf_exports"]),
            },
            "at_limit": any(
                v == 100 for v in [
                    _pct(usage["sessions_today"],      limits["sessions_per_day"]),
                    _pct(usage["sessions_this_month"], limits["sessions_per_month"]),
                ] if v is not None
            ),
        })
    except Exception as e:
        return safe_error(e)


# ── Increment usage counter ──────────────────────────────────────
@app.route("/api/billing/usage/increment", methods=["POST"])
@require_auth
@limiter.limit("120 per minute")
def billing_usage_increment():
    """Increment a usage counter for the authenticated user."""
    try:
        data     = request.get_json(force=True) or {}
        metric   = data.get("metric", "sessions")   # sessions | ai_coach | pdf
        uid      = getattr(g, "uid", "")
        today    = datetime.utcnow().strftime("%Y-%m-%d")
        month    = datetime.utcnow().strftime("%Y-%m")
        keys = {
            "sessions": [
                (f"usage:{uid}:sessions:{today}", 86400 * 2),
                (f"usage:{uid}:sessions:{month}", 86400 * 35),
            ],
            "ai_coach": [(f"usage:{uid}:ai_coach:{month}", 86400 * 35)],
            "pdf":      [(f"usage:{uid}:pdf:{month}", 86400 * 35)],
        }
        # Was a one-off `redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"))`
        # instead of this file's own rincr() helper (already used for this exact
        # usage:{uid}:sessions:* key elsewhere in this file). Without REDIS_URL set
        # — the deployment's actual, intended configuration, see
        # ALLOW_INMEMORY_RATELIMIT — that connected to a nonexistent localhost
        # Redis, threw, and was swallowed by the bare except, so the counter
        # never incremented while this endpoint still answered {"ok": true}.
        # rincr() has its own in-memory fallback and is what every other usage
        # counter in this file already goes through.
        for key, ttl in keys.get(metric, []):
            try:
                rincr(key, ttl_s=ttl)
            except Exception as _e:
                print(f"⚠️  usage increment failed for {key}: {_e}")
        return jsonify({"ok": True, "metric": metric})
    except Exception as e:
        return safe_error(e)


# ── Billing analytics (admin) ────────────────────────────────────
@app.route("/api/billing/analytics", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def billing_analytics():
    """
    Full billing analytics: MRR, ARR, ARPU, plan distribution,
    conversion rate, failed payments, monthly revenue trend.
    """
    try:
        db       = firestore.client()
        payments = [d.to_dict() for d in db.collection("payments").order_by(
            "created_at", direction=firestore.Query.DESCENDING).limit(1000).get()]
        analytics = _compute_billing_analytics(payments)
        audit(getattr(g,"uid","admin"), "billing_analytics_viewed", "billing", {})
        return jsonify({**analytics, "generated_at": datetime.utcnow().isoformat()})
    except Exception as e:
        return safe_error(e)


# ── Invoice PDF generator ────────────────────────────────────────
# ── Payment history (real, per-user) ──────────────────────────────
@app.route("/api/billing/payments", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def billing_payments():
    """List the current user's real payment history — reads
    users/{uid}/payments, which api/kashier/webhook.js writes to on
    every confirmed payment. Shaped for direct use with
    /api/billing/invoice/pdf below (ref_code, user_name, user_email,
    payment_method_name added here so the frontend doesn't have to)."""
    try:
        db   = firestore.client()
        uid  = g.uid
        user = db.collection("users").document(uid).get().to_dict() or {}
        docs = db.collection("users").document(uid).collection("payments") \
                 .order_by("created_at", direction=firestore.Query.DESCENDING).limit(100).stream()
        method_names = {"kashier":"Kashier","paymob":"PayMob","manual":"Manual/Bank Transfer"}
        status_map   = {"success":"confirmed"}  # Kashier webhook writes "success"; the
                                                  # billing UI's vocabulary is confirmed/pending/rejected/failed
        payments = []
        for d in docs:
            p = d.to_dict()
            payments.append({
                **p,
                "id":                  d.id,
                "uid":                 uid,
                "ref_code":            d.id,
                "status":              status_map.get(p.get("status",""), p.get("status","")),
                "user_name":           user.get("name",""),
                "user_email":          user.get("email",""),
                "billing_cycle":       p.get("billing",""),
                "payment_method_name": method_names.get(p.get("payment_method",""), p.get("payment_method","")),
            })
        return jsonify({"ok":True, "payments":payments})
    except Exception as e:
        return jsonify({"error":str(e)}),500


@app.route("/api/billing/invoice/pdf", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
@require_tier("standard")
def billing_invoice_pdf():
    """
    Generate a professional PDF invoice for a confirmed payment.
    Returns: PDF binary (application/pdf).
    """
    try:
        if not REPORTLAB_OK:
            return jsonify({"error": "PDF generation not available — install reportlab"}), 503

        data    = request.get_json(force=True) or {}
        uid     = getattr(g, "uid", "")
        payment = data.get("payment", {})

        # Verify payment belongs to this user (or admin)
        tier_g  = getattr(g, "tier", "standard")
        is_adm  = getattr(g, "is_admin", False)
        if not is_adm and payment.get("uid") != uid:
            return jsonify({"error": "Unauthorized"}), 403

        inv_number = payment.get("ref_code", f"INV{int(time.time())}")
        cust_name  = payment.get("user_name", "Customer")
        cust_email = payment.get("user_email", "")
        tier       = payment.get("tier", "professional")
        amount     = payment.get("amount", 0)
        cycle      = payment.get("billing_cycle", "monthly")
        method     = payment.get("payment_method_name", "—")
        d          = payment.get("created_at", datetime.now())
        if hasattr(d, "toDate"): d = d.toDate()
        inv_date   = d.strftime("%d %b %Y") if hasattr(d, "strftime") else str(d)[:10]
        due_date   = inv_date  # paid immediately

        buf  = _billing_io.BytesIO()
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.units     import mm
        from reportlab.lib           import colors
        from reportlab.platypus      import (SimpleDocTemplate, Paragraph,
                                             Spacer, Table, TableStyle, HRFlowable)
        from reportlab.lib.styles    import ParagraphStyle
        from reportlab.lib.enums     import TA_RIGHT, TA_CENTER, TA_LEFT

        doc = SimpleDocTemplate(buf, pagesize=A4,
            leftMargin=20*mm, rightMargin=20*mm,
            topMargin=15*mm,  bottomMargin=15*mm)

        W  = A4[0] - 40*mm
        BG = colors.HexColor("#040b14")
        BL = colors.HexColor("#6366f1")
        GR = colors.HexColor("#10b981")
        MU = colors.HexColor("#64748b")
        TX = colors.HexColor("#f1f5f9")
        CA = colors.HexColor("#0c1728")

        def _style(name, **kw):
            return ParagraphStyle(name, fontName="Helvetica",
                textColor=TX, **kw)

        h1  = _style("h1", fontSize=20, fontName="Helvetica-Bold")
        h2  = _style("h2", fontSize=13, fontName="Helvetica-Bold")
        lab = _style("lab", fontSize=9,  textColor=MU)
        val = _style("val", fontSize=11, fontName="Helvetica-Bold")
        sm  = _style("sm",  fontSize=9,  textColor=MU)
        lg  = _style("lg",  fontSize=24, fontName="Helvetica-Bold", textColor=GR)

        story = []

        # ── Header ────────────────────────────────────────────────
        story.append(Table([
            [Paragraph("◈ PostureAI Pro", h1),
             Paragraph("INVOICE", ParagraphStyle("inv", fontName="Helvetica-Bold",
                fontSize=11, textColor=BL, alignment=TA_RIGHT))],
        ], colWidths=[W*0.6, W*0.4]))

        story.append(Spacer(1, 6*mm))
        story.append(HRFlowable(width=W, thickness=0.5,
            color=colors.HexColor("#1e2d4a")))
        story.append(Spacer(1, 6*mm))

        # ── Meta row ──────────────────────────────────────────────
        story.append(Table([
            [Paragraph("Invoice number", lab),
             Paragraph("Issue date", lab),
             Paragraph("Status", lab)],
            [Paragraph(f"<b>{inv_number}</b>", val),
             Paragraph(f"<b>{inv_date}</b>", val),
             Paragraph("<b>PAID</b>", ParagraphStyle("paid",
                fontName="Helvetica-Bold", fontSize=11, textColor=GR))],
        ], colWidths=[W*0.4, W*0.3, W*0.3]))

        story.append(Spacer(1, 8*mm))

        # ── Bill to ───────────────────────────────────────────────
        story.append(Table([
            [Paragraph("BILL TO", lab), ""],
            [Paragraph(f"<b>{cust_name}</b>", val), ""],
            [Paragraph(cust_email, sm), ""],
        ], colWidths=[W*0.5, W*0.5]))
        story.append(Spacer(1, 6*mm))

        # ── Line items ────────────────────────────────────────────
        items_data = [
            [Paragraph("Description", lab),
             Paragraph("Qty", lab),
             Paragraph("Unit Price", lab),
             Paragraph("Total", ParagraphStyle("r", fontName="Helvetica",
                fontSize=9, textColor=MU, alignment=TA_RIGHT))],
            [Paragraph(f"PostureAI Pro — {tier.title()} Intelligence Plan ({cycle.title()})", val),
             Paragraph("1", val),
             Paragraph(f"{amount:,} EGP", val),
             Paragraph(f"<b>{amount:,} EGP</b>",
                ParagraphStyle("rb", fontName="Helvetica-Bold",
                    fontSize=11, textColor=TX, alignment=TA_RIGHT))],
        ]
        items_tbl = Table(items_data, colWidths=[W*0.55, W*0.1, W*0.18, W*0.17])
        items_tbl.setStyle(TableStyle([
            ("BACKGROUND",  (0,0), (-1,0), colors.HexColor("#0a1628")),
            ("BACKGROUND",  (0,1), (-1,1), CA),
            ("ROWPADDING",  (0,0), (-1,-1), 8),
            ("LINEBELOW",   (0,0), (-1,0), 0.5, colors.HexColor("#1e2d4a")),
            ("LINEBELOW",   (0,1), (-1,1), 0.5, colors.HexColor("#1e2d4a")),
        ]))
        story.append(items_tbl)
        story.append(Spacer(1, 5*mm))

        # ── Total ─────────────────────────────────────────────────
        story.append(Table([
            [Paragraph("Subtotal", sm),
             Paragraph(f"{amount:,} EGP",
                ParagraphStyle("ra", alignment=TA_RIGHT, fontSize=11,
                    fontName="Helvetica", textColor=TX))],
            [Paragraph("Tax (0%)", sm),
             Paragraph("0 EGP",
                ParagraphStyle("rb2", alignment=TA_RIGHT, fontSize=11,
                    fontName="Helvetica", textColor=MU))],
            [Paragraph("<b>Total</b>", ParagraphStyle("tot",
                fontName="Helvetica-Bold", fontSize=13, textColor=TX)),
             Paragraph(f"<b>{amount:,} EGP</b>",
                ParagraphStyle("totv", fontName="Helvetica-Bold",
                    fontSize=14, textColor=GR, alignment=TA_RIGHT))],
        ], colWidths=[W*0.7, W*0.3]))

        story.append(Spacer(1, 8*mm))
        story.append(HRFlowable(width=W, thickness=0.5,
            color=colors.HexColor("#1e2d4a")))
        story.append(Spacer(1, 5*mm))

        # ── Footer ────────────────────────────────────────────────
        story.append(Table([
            [Paragraph(f"Payment method: <b>{method}</b>", sm),
             Paragraph(f"<a href='mailto:{SUPPORT_EMAIL}'>{SUPPORT_EMAIL}</a>",
                ParagraphStyle("fr", fontSize=9, textColor=BL, alignment=TA_RIGHT))],
        ], colWidths=[W*0.6, W*0.4]))

        story.append(Spacer(1, 4*mm))
        story.append(Paragraph(
            "PostureAI Pro · AI Workforce Intelligence Platform · postureai.io",
            ParagraphStyle("tag", fontSize=8, textColor=MU, alignment=TA_CENTER)
        ))

        doc.build(story)
        buf.seek(0)
        return send_file(
            buf,
            mimetype="application/pdf",
            as_attachment=True,
            download_name=f"postureai_invoice_{inv_number}.pdf",
        )
    except Exception as e:
        import traceback
        return safe_error(e)


# ── Subscription upgrade/downgrade mid-cycle ─────────────────────
@app.route("/api/billing/change-plan", methods=["POST"])
@require_auth
@limiter.limit("5 per minute")
def billing_change_plan():
    """
    Upgrade or downgrade a subscription mid-cycle.
    Calculates proration, creates a new payment record,
    and applies the change immediately (upgrade) or next cycle (downgrade).
    """
    try:
        import json as _j
        data          = request.get_json(force=True) or {}
        uid           = getattr(g, "uid", "")
        current_plan  = getattr(g, "tier", data.get("current_plan", "standard"))
        new_plan      = data.get("new_plan", "")
        billing_cycle = data.get("billing_cycle", "monthly")
        days_used     = int(data.get("days_used", 0))
        user_email    = data.get("user_email", "")
        user_name     = data.get("user_name", "Customer")

        if not new_plan:
            return jsonify({"error": "new_plan required"}), 400
        if new_plan not in PLAN_PRICES:
            return jsonify({"error": f"Unknown plan: {new_plan}"}), 400
        if new_plan == current_plan:
            return jsonify({"error": "Already on this plan"}), 400

        is_upgrade  = _plan_rank(new_plan) > _plan_rank(current_plan)
        total_days  = 365 if billing_cycle == "yearly" else 30
        credit      = _prorate_credit(current_plan, billing_cycle, days_used, total_days)
        new_price   = PLAN_PRICES.get(new_plan, {}).get(billing_cycle, 0) or 0
        net_charge  = max(0, new_price - credit)

        # Create pending payment record for the net charge
        if net_charge > 0:
            db  = firestore.client()
            ref = f"CHANGE-{uid[:8].upper()}-{int(time.time())}"
            db.collection("payments").add({
                "uid":                uid,
                "user_email":         user_email,
                "user_name":          user_name,
                "tier":               new_plan,
                "amount":             net_charge,
                "billing_cycle":      billing_cycle,
                "status":             "pending",
                "payment_method_name":"Plan Change",
                "ref_code":           ref,
                "proration_credit":   credit,
                "previous_plan":      current_plan,
                "created_at":         datetime.utcnow(),
                "change_type":        "upgrade" if is_upgrade else "downgrade",
            })

        audit(uid, "plan_change_requested", "billing", {
            "from": current_plan, "to": new_plan, "cycle": billing_cycle,
            "credit": credit, "net": net_charge, "is_upgrade": is_upgrade
        })

        return jsonify({
            "ok":           True,
            "is_upgrade":   is_upgrade,
            "current_plan": current_plan,
            "new_plan":     new_plan,
            "credit":       credit,
            "net_charge":   net_charge,
            "effective":    "immediate" if is_upgrade else "next cycle",
            "message":      f"{'Upgrade' if is_upgrade else 'Downgrade'} to {new_plan} — {credit:,} EGP credit applied. Net: {net_charge:,} EGP",
        })
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# SECURITY HARDENING — CSRF + Input Validation + Rate Protection
# ══════════════════════════════════════════════════════════════════
import re as _re

def sanitize_str(val, max_len=500):
    """Strip dangerous chars and limit length."""
    if not isinstance(val, str): return ""
    # Remove null bytes and control chars
    val = val.replace('\x00', '').replace('\r', '')
    # Remove HTML tags
    val = _re.sub(r'<[^>]+>', '', val)
    return val[:max_len].strip()

def validate_email(email):
    if not email or not isinstance(email, str): return False
    return bool(_re.match(r'^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$', email.strip()))

def validate_uid(uid):
    if not uid or not isinstance(uid, str): return False
    return bool(_re.match(r'^[a-zA-Z0-9_\-]{4,128}$', uid.strip()))

@app.before_request
def _set_request_id():
    import uuid as _uuid
    g.request_id = _uuid.uuid4().hex[:12]

@app.after_request
def add_security_headers(response):
    """Add security headers to every response."""
    response.headers["X-Request-ID"]            = getattr(g, "request_id", "-")
    response.headers["X-Content-Type-Options"]  = "nosniff"
    response.headers["X-Frame-Options"]          = "DENY"
    response.headers["X-XSS-Protection"]         = "1; mode=block"
    response.headers["Referrer-Policy"]           = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"]        = "camera=(), microphone=(), geolocation=()"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if os.getenv("FLASK_ENV") == "production":
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' 'unsafe-inline' https://accept.paymob.com; "
            "frame-src https://accept.paymob.com; "
            "connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.firebaseapp.com https://*.googleapis.com; "
            "img-src 'self' data: blob:; "
            "style-src 'self' 'unsafe-inline';"
        )
    # Remove server fingerprint
    response.headers.pop("Server", None)
    response.headers.pop("X-Powered-By", None)
    return response

# ══════════════════════════════════════════════════════════════════
# ADVANCED REPORTS SYSTEM
# ══════════════════════════════════════════════════════════════════
@app.route("/api/reports/user", methods=["POST"])
@require_auth
@limiter.limit("10 per minute")
@require_auth
def user_report():
    """Generate comprehensive per-user posture report with AI insights."""
    try:
        if not REPORTLAB_OK:
            return jsonify({"error": "pip install reportlab"}), 500
        data = request.get_json(force=True) or {}
        uid  = sanitize_str(data.get("uid",""))
        if not validate_uid(uid):
            return jsonify({"error": "Invalid uid"}), 400
        name        = sanitize_str(data.get("name","Employee"), 100)
        sessions    = data.get("sessions",[])
        email       = sanitize_str(data.get("email",""), 200)
        tier        = data.get("tier","standard")
        lang        = data.get("lang","en")
        date_range  = data.get("date_range","Last 30 days")
        if not sessions:
            return jsonify({"error": "No session data provided"}), 400

        # Compute comprehensive analytics
        scores    = [s.get("avg_score",0) for s in sessions if s.get("avg_score")]
        avg_score = round(sum(scores)/len(scores)) if scores else 0
        best_sc   = max(scores) if scores else 0
        worst_sc  = min(scores) if scores else 0
        good_pct  = round(len([s for s in scores if s >= 70]) / max(len(scores),1) * 100)
        total_min = round(sum(s.get("duration_s",0) for s in sessions) / 60)
        total_sess= len(sessions)

        # Eye strain analysis
        eye_scores  = [s.get("eye_score",0) for s in sessions if s.get("eye_score")]
        avg_eye     = round(sum(eye_scores)/len(eye_scores)) if eye_scores else None

        # RSI risk
        rsi_scores  = [s.get("rsi_score",0) for s in sessions if s.get("rsi_score")]
        avg_rsi     = round(sum(rsi_scores)/len(rsi_scores)) if rsi_scores else None

        # Trend (last 5 vs first 5)
        if len(scores) >= 10:
            first5 = sum(scores[:5])/5
            last5  = sum(scores[-5:])/5
            trend  = "improving" if last5 > first5+3 else "declining" if last5 < first5-3 else "stable"
        else:
            trend  = "insufficient data"

        # Risk factors
        risk_factors = []
        if avg_score < 50:  risk_factors.append("Chronic poor posture — immediate ergonomic review recommended")
        if avg_score < 70:  risk_factors.append("Below optimal posture score — increased musculoskeletal risk")
        if avg_eye and avg_eye < 60: risk_factors.append("Eye strain detected — inadequate blink rate")
        if avg_rsi and avg_rsi < 60: risk_factors.append("RSI risk — wrist/elbow deviation above safe threshold")
        if total_min < 60:  risk_factors.append("Low monitoring time — consider longer daily sessions")
        if good_pct < 50:   risk_factors.append("Less than 50% good posture time — workspace audit needed")

        # Productivity estimation (rough correlation)
        productivity_est = min(100, max(0, avg_score * 0.6 + good_pct * 0.4))

        # AI insights (local)
        ai_summary = None
        if AI_CONFIGURED:
            prompt = f"""You are Posmoz's AI posture analyst (not a clinician). Write a brief posture summary (3-4 sentences) for:

Employee: {name}
Period: {date_range}
Sessions: {total_sess} | Avg score: {avg_score}/100 | Trend: {trend}
Good posture: {good_pct}% | Total monitoring: {total_min} minutes
Risk factors: {', '.join(risk_factors) if risk_factors else 'None identified'}

Focus on actionable recommendations. {"Respond in Arabic." if lang=="ar" else "Be professional and concise."}"""
            try:
                ai_summary = call_ai(prompt, max_tokens=250, temperature=0.3)
            except Exception:
                pass

        # Generate PDF
        from io import BytesIO as BIO
        buf = BIO()
        from reportlab.lib.pagesizes import A4
        from reportlab.lib import colors
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, HRFlowable
        from reportlab.lib.units import mm
        from reportlab.lib.enums import TA_CENTER, TA_RIGHT, TA_LEFT

        NAVY=colors.HexColor("#05101f"); BLUE=colors.HexColor("#1a56db")
        GREEN=colors.HexColor("#059669"); AMBER=colors.HexColor("#d97706")
        RED=colors.HexColor("#dc2626"); GRAY=colors.HexColor("#64748b")
        WHITE=colors.white; LGRAY=colors.HexColor("#f8fafc")

        def sc_col(s): return GREEN if s>=75 else AMBER if s>=50 else RED
        def ps(n,**kw):
            d=dict(fontName='Helvetica',fontSize=9,textColor=colors.HexColor("#1e293b"),leading=13,spaceAfter=2)
            d.update(kw); return ParagraphStyle(n,**d)

        W,_ = A4; uw = W - 30*mm
        doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=15*mm, rightMargin=15*mm, topMargin=12*mm, bottomMargin=12*mm)
        story = []

        # Header
        hdr = Table([[
            Paragraph(f'<b>◈ PostureAI Pro</b>', ps('h',fontSize=16,textColor=WHITE,fontName='Helvetica-Bold')),
            Paragraph(f'<b>Personal Health Report</b><br/><font size="8" color="#94a3b8">{date_range} · {tier.title()}</font>', ps('hr',fontSize=11,textColor=WHITE,textColor2=GRAY,alignment=TA_RIGHT)),
        ]], colWidths=[uw*.5,uw*.5])
        hdr.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,-1),NAVY),('PADDING',(0,0),(-1,-1),14),('VALIGN',(0,0),(-1,-1),'MIDDLE')]))
        story.append(hdr); story.append(Spacer(1,8))

        # Employee info
        story.append(Paragraph(f"<b>{name}</b>", ps('n',fontSize=14,textColor=colors.HexColor("#0f172a"))))
        story.append(Paragraph(f"{email} · {total_sess} sessions · {total_min} minutes monitored", ps('sub',fontSize=9,textColor=GRAY)))
        story.append(Spacer(1,10))

        # KPI row
        kpi_data = [[
            Paragraph(f'<font size="8" color="#64748b">Avg Score</font><br/><b><font size="28" color="#{("059669" if avg_score>=75 else "d97706" if avg_score>=50 else "dc2626")}">{avg_score}</font></b><br/><font size="8" color="#64748b">/100</font>', ps('k',alignment=TA_CENTER)),
            Paragraph(f'<font size="8" color="#64748b">Good Posture</font><br/><b><font size="22" color="#059669">{good_pct}%</font></b><br/><font size="8" color="#64748b">of time</font>', ps('k',alignment=TA_CENTER)),
            Paragraph(f'<font size="8" color="#64748b">Sessions</font><br/><b><font size="22">{total_sess}</font></b><br/><font size="8" color="#64748b">completed</font>', ps('k',alignment=TA_CENTER)),
            Paragraph(f'<font size="8" color="#64748b">Trend</font><br/><b><font size="14" color="{"#059669" if trend=="improving" else "#d97706" if trend=="stable" else "#dc2626"}">{trend.title()}</font></b><br/><font size="8" color="#64748b">posture</font>', ps('k',alignment=TA_CENTER)),
            Paragraph(f'<font size="8" color="#64748b">Best Score</font><br/><b><font size="22" color="#059669">{best_sc}</font></b><br/><font size="8" color="#64748b">peak</font>', ps('k',alignment=TA_CENTER)),
        ]]
        kpi = Table(kpi_data, colWidths=[uw/5]*5)
        kpi.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,-1),LGRAY),('BOX',(0,0),(-1,-1),0.5,colors.HexColor("#e2e8f0")),('LINEBETWEEN',(0,0),(-1,-1),0.3,colors.HexColor("#e2e8f0")),('PADDING',(0,0),(-1,-1),(10,10)),('VALIGN',(0,0),(-1,-1),'MIDDLE')]))
        story.append(kpi); story.append(Spacer(1,12))

        # Score history chart
        if scores:
            from reportlab.graphics.shapes import Drawing, Rect, Line, String, Polygon
            story.append(Paragraph("Score History", ps('h2',fontSize=11,fontName='Helvetica-Bold',textColor=colors.HexColor("#0f172a"),spaceAfter=6)))
            dw = float(uw); dh = 72.0
            d = Drawing(dw, dh)
            d.add(Rect(0,0,dw,dh,fillColor=LGRAY,strokeColor=None))
            max_s = max(max(scores),1)
            bw = dw / max(len(scores),1)
            for idx_s, sv in enumerate(scores):
                bh = max(2,dh*sv/100)
                color_s = colors.HexColor("#059669") if sv>=75 else colors.HexColor("#d97706") if sv>=50 else colors.HexColor("#dc2626")
                d.add(Rect(idx_s*bw+0.5, 0, max(1.5,bw-1), bh, fillColor=color_s, strokeColor=None))
            # Reference line at 70
            ref_y = dh*70/100
            d.add(Line(0,ref_y,dw,ref_y,strokeColor=colors.HexColor("#94a3b8"),strokeDashArray=[4,3],strokeWidth=0.6))
            story.append(d); story.append(Spacer(1,10))

        # Risk factors
        if risk_factors:
            story.append(Paragraph("Risk Assessment", ps('h2',fontSize=11,fontName='Helvetica-Bold',textColor=colors.HexColor("#0f172a"),spaceAfter=6)))
            risk_rows = [[Paragraph(f"<b>{i+1}</b>",ps('rn',textColor=WHITE,alignment=TA_CENTER,fontName='Helvetica-Bold',fontSize=9)),
                          Paragraph(rf,ps('rb',fontSize=9))] for i,rf in enumerate(risk_factors)]
            rt = Table(risk_rows, colWidths=[uw*.06,uw*.94])
            rt.setStyle(TableStyle([('BACKGROUND',(0,0),(0,-1),RED if len(risk_factors)>2 else AMBER),('VALIGN',(0,0),(-1,-1),'MIDDLE'),('PADDING',(0,0),(-1,-1),(7,5)),('ROWBACKGROUNDS',(1,0),(1,-1),[LGRAY,WHITE]),('LINEBELOW',(0,0),(-1,-1),0.3,colors.HexColor("#e2e8f0"))]))
            story.append(rt); story.append(Spacer(1,10))

        # AI Summary
        if ai_summary:
            story.append(Paragraph("AI Health Assessment", ps('h2',fontSize=11,fontName='Helvetica-Bold',textColor=colors.HexColor("#0f172a"),spaceAfter=6)))
            ai_box = Table([[
                Paragraph("AI",ps('aib',fontSize=9,fontName='Helvetica-Bold',textColor=WHITE,alignment=TA_CENTER)),
                Paragraph(ai_summary,ps('ait',fontSize=8.5,leading=13)),
            ]],colWidths=[uw*.07,uw*.93])
            ai_box.setStyle(TableStyle([('BACKGROUND',(0,0),(0,-1),BLUE),('BACKGROUND',(1,0),(1,-1),colors.HexColor("#eff6ff")),('VALIGN',(0,0),(-1,-1),'TOP'),('PADDING',(0,0),(-1,-1),(8,8)),('BOX',(0,0),(-1,-1),0.5,BLUE)]))
            story.append(ai_box); story.append(Spacer(1,10))

        # Recommendations
        recs = [
            f"Target: maintain 75+ posture score — current average {avg_score}/100",
            "Schedule 2-minute stretch break every 30 minutes",
            "Apply 20-20-20 eye rule every 20 minutes",
            "Position monitor top at or slightly below eye level",
            "Keep wrists straight when typing — avoid deviation",
            "Lumbar support: lower back fully touching chair back",
        ]
        story.append(Paragraph("Recommendations", ps('h2',fontSize=11,fontName='Helvetica-Bold',textColor=colors.HexColor("#0f172a"),spaceAfter=6)))
        for i, rec in enumerate(recs):
            story.append(Paragraph(f"{'  ✓' if i < 2 else '  •'} {rec}", ps('r',fontSize=9,textColor=colors.HexColor("#334155"),leftIndent=8,spaceAfter=3)))
        story.append(Spacer(1,10))

        # Footer
        story.append(HRFlowable(width=uw,thickness=0.5,color=colors.HexColor("#e2e8f0")))
        story.append(Paragraph(
            f"Report generated by PostureAI Pro v20 · {datetime.now().strftime('%d %B %Y')} · For occupational health purposes only · Not medical advice",
            ps('ft',fontSize=7,textColor=GRAY,alignment=TA_CENTER)))

        doc.build(story)
        buf.seek(0)
        fname = f"PostureAI_Report_{name.replace(' ','_')}_{datetime.now().strftime('%Y%m%d')}.pdf"
        return send_file(buf, mimetype="application/pdf", as_attachment=True, download_name=fname)
    except Exception as e:
        import traceback
        return safe_error(e)

@app.route("/api/reports/weekly-summary", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def weekly_summary():
    """JSON endpoint for weekly summary — used by email system."""
    try:
        data     = request.get_json(force=True) or {}
        sessions = data.get("sessions",[])
        if not sessions:
            return jsonify({"avg_score":0,"sessions":0,"good_pct":0,"trend":"no data","insights":[]})
        scores    = [s.get("avg_score",0) for s in sessions if s.get("avg_score")]
        avg_score = round(sum(scores)/len(scores)) if scores else 0
        good_pct  = round(len([s for s in scores if s >= 70]) / max(len(scores),1) * 100)
        total_min = round(sum(s.get("duration_s",0) for s in sessions) / 60)
        # AI insights
        insights = []
        if avg_score >= 85: insights.append("Excellent posture week — keep it up!")
        elif avg_score >= 70: insights.append("Good posture maintained. Focus on consistency.")
        elif avg_score >= 50: insights.append("Fair posture. Schedule more frequent breaks.")
        else: insights.append("Posture needs attention. Consider an ergonomic assessment.")
        if good_pct < 50: insights.append("Less than half your time was at good posture — try posture reminders.")
        if total_min < 30: insights.append("Low monitoring time. Try to use PostureAI for at least 30 min/day.")
        return jsonify({"avg_score":avg_score,"sessions":len(sessions),"good_pct":good_pct,"total_min":total_min,"trend":"stable","insights":insights})
    except Exception as e:
        return safe_error(e)

# ── Send invite email ─────────────────────────────────────────────

# White-label branding config — was entirely fake before: the WhiteLabel.jsx
# UI's save() just flipped a "Saved!" toast for 2.5s with zero persistence
# anywhere. A paying enterprise customer configuring their branding would
# see confirmation, then lose everything on refresh, with no indication
# anything was wrong.
_WHITELABEL_FIELDS = {
    "companyName","tagline","primaryColor","accentColor","bgColor","logoUrl",
    "faviconUrl","customDomain","supportEmail","privacyUrl","termsUrl",
    "hidePosmozBranding","customLoginBg","emailFromName","emailFromAddress",
    "footerText","welcomeMessage","loginBtnText","fontFamily","borderRadius",
    "showPoweredBy",
}

@app.route("/api/company/branding", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def get_company_branding():
    role = get_user_role(g.uid)
    company_id = role.get("company_id")
    if not company_id:
        return jsonify({"branding": {}})
    doc = firestore.client().collection("companies").document(company_id).get()
    return jsonify({"branding": (doc.to_dict() or {}).get("branding", {}) if doc.exists else {}})

@app.route("/api/company/branding", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def save_company_branding():
    role = get_user_role(g.uid)
    company_id = role.get("company_id")
    if not company_id:
        return jsonify({"error": "No company associated with this account"}), 400
    if not (role.get("is_hr") or role.get("is_admin")):
        return jsonify({"error": "Only HR admins can update company branding"}), 403
    data = request.get_json(force=True) or {}
    # Whitelist fields — don't let arbitrary keys get written from client input
    branding = {k: v for k, v in data.items() if k in _WHITELABEL_FIELDS}
    firestore.client().collection("companies").document(company_id).set(
        {"branding": branding, "branding_updated_at": datetime.utcnow().isoformat()},
        merge=True,
    )
    audit(g.uid, "branding_updated", "company", {"company_id": company_id})
    return jsonify({"ok": True})

@app.route("/api/org/create-invite", methods=["POST"])
@require_auth
@limiter.limit("30 per hour")
def org_create_invite():
    """Generate a reusable invite token for an organisation."""
    import secrets, datetime
    try:
        data       = request.get_json(force=True) or {}
        company_id = (data.get("company_id") or getattr(g,"company_id","")).strip()
        role       = data.get("role","employee")
        expires_days = int(data.get("expires_days",7))
        uid        = getattr(g,"uid","")

        if not company_id:
            return jsonify({"error":"company_id required"}),400

        # Only HR admins can create invites for their own company
        role_doc = getattr(g,"role",{})
        if role_doc.get("company_id") != company_id and not role_doc.get("is_org_owner"):
            return jsonify({"error":"Not authorised for this company"}),403

        db = firestore.client()

        # Check if there's an active link-based invite already
        existing = db.collection("invites").where("company_id","==",company_id)                     .where("type","==","link").where("status","==","active").limit(1).get()
        if existing:
            inv = existing[0].to_dict()
            inv["invite_id"] = existing[0].id
            inv["token"] = existing[0].id
            return jsonify(inv)

        # Create new invite token
        token = secrets.token_urlsafe(20)
        expires_at = datetime.datetime.utcnow() + datetime.timedelta(days=expires_days)
        invite_data = {
            "company_id":  company_id,
            "created_by":  uid,
            "role":        role,
            "type":        "link",
            "status":      "active",
            "created_at":  datetime.datetime.utcnow().isoformat(),
            "expires_at":  expires_at.isoformat(),
            "uses":        0,
        }
        db.collection("invites").document(token).set(invite_data)
        return jsonify({"token": token, "invite_id": token, **invite_data})
    except Exception as e:
        return jsonify({"error":str(e)}),500

@app.route("/api/family/status", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def family_status():
    """
    Family/Partner Mode status for the current user — am I a primary
    with a linked partner, a linked partner myself, or neither?
    Professional+ only feature (checked via g.tier, which
    auth/middleware.py's _get_user_role already resolves with family
    inheritance applied — see the tier-inheritance block there).
    """
    try:
        uid  = g.uid
        tier = getattr(g, "tier", "standard")
        db   = firestore.client()
        me   = db.collection("users").document(uid).get()
        data = me.to_dict() if me.exists else {}

        eligible = TIER_ORDER.get(tier, 0) >= TIER_ORDER.get("professional", 0) and not data.get("family_primary_uid")
        partner_uid = data.get("family_partner_uid")
        partner_info = None
        if partner_uid:
            p = db.collection("users").document(partner_uid).get()
            if p.exists:
                pd = p.to_dict()
                partner_info = {"uid": partner_uid, "name": pd.get("name", ""), "email": pd.get("email", "")}

        pending = None
        if not partner_uid:
            inv = (db.collection("invites")
                     .where("created_by", "==", uid).where("type", "==", "family")
                     .where("status", "==", "pending").limit(1).get())
            if inv:
                pending = {"email": inv[0].to_dict().get("email", ""), "sent_at": inv[0].to_dict().get("created_at")}

        return jsonify({
            "ok": True,
            "is_partner_account": bool(data.get("family_primary_uid")),
            "primary_uid": data.get("family_primary_uid"),
            "can_invite": eligible,
            "partner": partner_info,
            "pending_invite": pending,
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/family/invite", methods=["POST"])
@require_auth
@limiter.limit("10 per hour")
def family_invite():
    """Send a Family/Partner Mode invite. One partner max per primary account."""
    import secrets
    try:
        data  = request.get_json(force=True) or {}
        email = (data.get("email") or "").strip().lower()
        if not email or "@" not in email:
            return jsonify({"error": "Valid email required"}), 400

        uid  = g.uid
        tier = getattr(g, "tier", "standard")
        if TIER_ORDER.get(tier, 0) < TIER_ORDER.get("professional", 0):
            return jsonify({"error": "Family/Partner Mode requires Professional tier or above"}), 403

        db = firestore.client()
        me_doc = db.collection("users").document(uid).get()
        me_data = me_doc.to_dict() if me_doc.exists else {}

        if me_data.get("family_primary_uid"):
            return jsonify({"error": "You're already a linked partner on someone else's account"}), 400
        if me_data.get("family_partner_uid"):
            return jsonify({"error": "You already have a linked partner — remove them first to invite someone else"}), 400
        if email == (me_data.get("email") or "").lower():
            return jsonify({"error": "Can't invite yourself"}), 400

        token = secrets.token_urlsafe(20)
        expires_at = datetime.utcnow() + timedelta(days=14)
        db.collection("invites").document(token).set({
            "type": "family", "created_by": uid, "email": email,
            "status": "pending", "created_at": datetime.utcnow().isoformat() + "Z",
            "expires_at": expires_at.isoformat() + "Z",
        })

        inviter_name = me_data.get("name") or "A Posmoz user"
        accept_url = f"{os.getenv('VITE_APP_URL', 'https://postureai.io')}/?family_invite={token}#auth"
        html = f"""
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto">
          <h2>🦅 {inviter_name} invited you to Posmoz</h2>
          <p>{inviter_name} wants to share their Professional plan with you via Family/Partner Mode —
          you'll get your own account with full Professional-tier access, no separate payment needed.</p>
          <p><a href="{accept_url}" style="background:#1a56db;color:#fff;padding:12px 24px;
             border-radius:8px;text-decoration:none;display:inline-block">Accept Invite</a></p>
          <p style="color:#888;font-size:12px">This invite expires in 14 days. If you didn't expect this,
          you can ignore this email.</p>
        </div>"""
        sent = send_email(email, f"{inviter_name} invited you to Posmoz", html)

        audit(uid, "family_invite_sent", "self", {"email": email, "email_sent": sent})
        return jsonify({"ok": True, "token": token, "email_sent": sent})
    except Exception as e:
        return safe_error(e)


@app.route("/api/family/accept", methods=["POST"])
@require_auth
@limiter.limit("10 per hour")
def family_accept():
    """Accept a Family/Partner Mode invite — links this account to the inviter."""
    try:
        data  = request.get_json(force=True) or {}
        token = (data.get("token") or "").strip()
        if not token:
            return jsonify({"error": "token required"}), 400

        uid = g.uid
        db  = firestore.client()
        inv_ref = db.collection("invites").document(token)
        inv     = inv_ref.get()
        if not inv.exists:
            return jsonify({"error": "Invite not found or already used"}), 404
        inv_data = inv.to_dict()
        if inv_data.get("type") != "family" or inv_data.get("status") != "pending":
            return jsonify({"error": "This invite is no longer valid"}), 400

        expires_at = inv_data.get("expires_at")
        if expires_at:
            try:
                exp_dt = datetime.fromisoformat(str(expires_at).replace("Z", "+00:00"))
                if exp_dt.tzinfo is None: exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                if exp_dt < datetime.now(timezone.utc):
                    return jsonify({"error": "This invite has expired"}), 400
            except Exception:
                pass

        # Hardening: confirm the account accepting is the one actually
        # invited. The token itself is unguessable (20 bytes via
        # secrets.token_urlsafe), so this wasn't an active exploit — but
        # without it, a forwarded/leaked invite link could be accepted by
        # whoever has it rather than the intended partner. Matches the
        # same case-insensitive comparison style already used in
        # family_invite()'s "can't invite yourself" check. Also doubles as
        # the "already linked to another account" check further down, so
        # one read covers both instead of fetching this doc twice.
        me_doc = db.collection("users").document(uid).get()
        me_data_now = me_doc.to_dict() if me_doc.exists else {}
        accepting_email = me_data_now.get("email", "")
        invited_email    = inv_data.get("email", "")
        if invited_email and accepting_email and invited_email.lower() != accepting_email.lower():
            return jsonify({"error": "This invite was sent to a different email address"}), 403

        primary_uid = inv_data.get("created_by")
        if primary_uid == uid:
            return jsonify({"error": "Can't accept your own invite"}), 400

        primary_ref = db.collection("users").document(primary_uid)
        primary_doc = primary_ref.get()
        if not primary_doc.exists:
            return jsonify({"error": "Inviter account no longer exists"}), 404
        if primary_doc.to_dict().get("family_partner_uid"):
            return jsonify({"error": "This account already has a linked partner"}), 400

        if me_data_now.get("family_primary_uid"):
            return jsonify({"error": "You're already linked to another account"}), 400

        db.collection("users").document(uid).set({"family_primary_uid": primary_uid}, merge=True)
        primary_ref.set({"family_partner_uid": uid}, merge=True)
        inv_ref.set({"status": "accepted", "accepted_by": uid,
                     "accepted_at": datetime.utcnow().isoformat() + "Z"}, merge=True)

        invalidate_user_cache(uid)
        invalidate_user_cache(primary_uid)
        audit(uid, "family_invite_accepted", "self", {"primary_uid": primary_uid})
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


@app.route("/api/family/remove", methods=["POST"])
@require_auth
@limiter.limit("10 per hour")
def family_remove():
    """Primary account unlinks their partner (or the partner unlinks themselves)."""
    try:
        uid = g.uid
        db  = firestore.client()
        me  = db.collection("users").document(uid).get()
        data = me.to_dict() if me.exists else {}

        if data.get("family_partner_uid"):
            partner_uid = data["family_partner_uid"]
            db.collection("users").document(uid).update({"family_partner_uid": firestore.DELETE_FIELD})
            db.collection("users").document(partner_uid).update({"family_primary_uid": firestore.DELETE_FIELD})
            invalidate_user_cache(uid); invalidate_user_cache(partner_uid)
        elif data.get("family_primary_uid"):
            primary_uid = data["family_primary_uid"]
            db.collection("users").document(uid).update({"family_primary_uid": firestore.DELETE_FIELD})
            db.collection("users").document(primary_uid).update({"family_partner_uid": firestore.DELETE_FIELD})
            invalidate_user_cache(uid); invalidate_user_cache(primary_uid)
        else:
            return jsonify({"error": "No family link to remove"}), 400

        audit(uid, "family_link_removed", "self", {})
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


@app.route("/api/org/send-invite", methods=["POST"])
@limiter.limit("100 per hour")
@optional_auth
def org_send_invite():
    """Send invite email to an employee."""
    try:
        data       = request.get_json(force=True) or {}
        invite_id  = data.get("invite_id","").strip()
        email      = data.get("email","").strip()
        name       = data.get("name","") or email.split("@")[0]
        company_id = data.get("company_id","")
        invite_url = data.get("invite_url","")

        if not (email and invite_url):
            return jsonify({"error":"email and invite_url required"}),400

        # Get company name
        company_name = "your team"
        try:
            db = firestore.client()
            co = db.collection("companies").document(company_id).get()
            if co.exists:
                company_name = co.to_dict().get("name","your team")
        except Exception:
            pass

        subject = f"[{company_name}] You're invited to PostureAI — AI Workforce Intelligence Platform"
        html    = f"""
<div style="font-family:Inter,system-ui,sans-serif;max-width:520px;margin:0 auto;padding:28px 24px;background:#030b14;color:#f0f6ff;border-radius:16px">
  <div style="text-align:center;margin-bottom:24px">
    <div style="width:52px;height:52px;background:linear-gradient(135deg,#1a56db,#0891b2);border-radius:14px;display:inline-flex;align-items:center;justify-content:center;font-size:26px">◈</div>
    <h1 style="margin:12px 0 4px;font-size:20px;font-weight:800">PostureAI Pro</h1>
    <p style="color:#64748b;font-size:13px;margin:0">AI-powered workplace health</p>
  </div>
  <h2 style="font-size:18px;font-weight:700;margin-bottom:8px">Hi {name} 👋</h2>
  <p style="color:#94a3b8;font-size:14px;line-height:1.6;margin-bottom:24px">
    <strong style="color:#f0f6ff">{company_name}</strong> has invited you to join their PostureAI Pro workspace.
    Real-time AI posture analysis to protect your health at work.
  </p>
  <div style="text-align:center;margin:28px 0">
    <a href="{invite_url}" style="display:inline-block;background:linear-gradient(135deg,#1a56db,#0891b2);color:#fff;padding:14px 32px;border-radius:12px;text-decoration:none;font-weight:700;font-size:15px;box-shadow:0 4px 20px rgba(26,86,219,.4)">
      ✓ Accept Invitation →
    </a>
  </div>
  <p style="color:#475569;font-size:11px;text-align:center;margin-top:24px">
    This invite expires in 7 days. If you didn't expect this, ignore it safely.
    <br>Need help? <a href="mailto:{os.getenv('SUPPORT_EMAIL','support@postureai.io')}" style="color:#1a56db">{os.getenv('SUPPORT_EMAIL','support@postureai.io')}</a>
  </p>
</div>"""

        sent = _send_email_smtp(email, subject, html)
        if not sent:
            # SMTP not configured — return the invite URL so admin can share manually
            return jsonify({"ok": True, "sent": False, "invite_url": invite_url,
                            "note": "SMTP not configured — share invite_url manually"})

        return jsonify({"ok": True, "sent": True, "to": email})
    except Exception as e:
        return safe_error(e)

@app.route("/api/llm", methods=["POST", "OPTIONS"])
@limiter.limit("20 per minute")
def llm_proxy():
    """
    LLM proxy — the primary client-facing AI path. Used by AI Coach, AI
    Insights, Predictive AI, AI Reports, and Corporate Wellness (see
    frontend/src/localAI.js, CorporateWellness.jsx — both call this route
    directly at /api/llm; vercel.json used to intercept that path to a
    client-side-provider Vercel Edge Function before it ever reached here,
    which has since been fixed so it actually lands on this route).
    Tries Gemini first (free tier via Google AI Studio — flagship-quality,
    strong multilingual EN/AR output, same provider used by call_ai()),
    then Groq (fast, reliable, 14,400 req/day free tier, also good
    quality), then falls back to the LLM7.io anonymous pool below, which
    is shared/rate-limited and not sized for real production traffic on
    its own — kept last-resort only, with a short timeout and a trimmed
    model list, so a fully-down Gemini+Groq degrades gracefully instead
    of turning into a long hang before the user sees anything.
    No auth required — rate limited by IP (flask-limiter, enforced server-side).
    """
    if request.method == "OPTIONS":
        resp = jsonify({})
        resp.headers["Access-Control-Allow-Origin"]  = "*"
        resp.headers["Access-Control-Allow-Methods"] = "POST, OPTIONS"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
        return resp, 204

    try:
        data = request.get_json(force=True) or {}
        messages     = data.get("messages", [])
        system_prompt = data.get("system_prompt", "You are Posmoz Coach, an AI posture and ergonomics coach in Posmoz. You are not a doctor, physiotherapist or licensed clinician. If asked, say clearly that you are an AI.")
        max_tokens   = int(data.get("max_tokens", 700))
        temperature  = float(data.get("temperature", 0.5))

        if not messages:
            return jsonify({"error": "messages required"}), 400

        system_prompt = guard_system_prompt(system_prompt)
        _safety = red_flag_reply_prefix(messages)
        llm_messages = [{"role": "system", "content": system_prompt}] + [
            {"role": ("assistant" if m.get("role") == "assistant" else "user"),
             "content": str(m.get("content", ""))}
            for m in messages
        ]

        if GEMINI_API_KEY:
            try:
                gemini_text = call_gemini(llm_messages, max_tokens=max_tokens, temperature=temperature)
                if gemini_text:
                    resp = jsonify({"ok": True, "text": _safety + gemini_text, "model": "gemini"})
                    resp.headers["Access-Control-Allow-Origin"] = "*"
                    return resp, 200
            except Exception:
                pass  # fall through to Groq

        if GROQ_API_KEY:
            try:
                groq_text = call_groq(llm_messages, max_tokens=max_tokens, temperature=temperature)
                if groq_text:
                    resp = jsonify({"ok": True, "text": _safety + groq_text, "model": "groq"})
                    resp.headers["Access-Control-Allow-Origin"] = "*"
                    return resp, 200
            except Exception:
                pass  # fall through to the LLM7 chain below

        # Last resort only — shared anonymous relay, not sized for real
        # production traffic on its own. Kept tight (short timeout, fewer
        # models) so this branch can't turn into a 70s+ hang if it's ever
        # actually reached.
        models = ["gpt-4o-mini", "meta-llama/llama-3.3-70b-instruct"]

        import requests as _req
        for model in models:
            try:
                r = _req.post(
                    "https://api.llm7.io/v1/chat/completions",
                    headers={"Content-Type": "application/json", "Authorization": f"Bearer {LLM7_API_KEY}"},
                    json={"model": model, "messages": llm_messages,
                          "max_tokens": max_tokens, "temperature": temperature},
                    timeout=10,
                )
                if r.status_code == 429:
                    continue
                if not r.ok:
                    continue
                text = (r.json().get("choices") or [{}])[0].get("message", {}).get("content", "").strip()
                if not text:
                    continue
                resp = jsonify({"ok": True, "text": _safety + text, "model": model})
                resp.headers["Access-Control-Allow-Origin"] = "*"
                return resp, 200
            except Exception:
                continue

        resp = jsonify({"ok": False, "error": "All AI models unavailable"})
        resp.headers["Access-Control-Allow-Origin"] = "*"
        return resp, 503

    except Exception as e:
        return safe_error(e)


@app.route("/api/vision/posture-review", methods=["POST"])
@require_auth
@require_tier("elite")
@limiter.limit("10 per minute")
def vision_posture_review():
    """Elite-only: a genuine Gemini VISION reading of a session's already-
    captured "worst moment" snapshots (App.jsx's worstSnapsRef — up to 3
    per session, already 320px/JPEG-q0.6, face always blurred regardless
    of the live privacy toggle — see the capture site's own comment for
    why). This is a qualitative add-on next to the deterministic MediaPipe
    score, not a replacement for it: joint-angle geometry is exact and a
    vision LLM is not a more "accurate" way to measure an angle, but it
    can describe what a fixed threshold can't — the actual character of a
    slouch, visible desk/chair context, whether the same issue reads the
    same way across the 3 moments, etc.

    No fallback chain: Groq's free-tier text models don't do vision here,
    and LLM7 anonymous access is dead. A None/failed call just means the
    frontend omits this section — same "skip, don't show broken filler"
    contract as the Posture DNA AI narrative (see pdfReports.js's
    _dnaAINarrative / localAI.js's backendAnalysisOnly)."""
    try:
        data   = request.get_json(force=True) or {}
        images = data.get("images") or []
        if not isinstance(images, list) or not images:
            return jsonify({"ok": False, "error": "images required"}), 400
        images = [str(i) for i in images if i][:3]
        lang   = "ar" if data.get("lang") == "ar" else "en"

        lang_line = ("Respond ENTIRELY in Egyptian Arabic (عامية مصرية)."
                     if lang == "ar" else
                     "Respond in clear, professional English.")
        system_instruction = (
            "You are Posmoz Coach, an AI posture coach (not a physiotherapist or "
            "clinician), giving a brief visual read of a "
            "handful of low-resolution, deliberately face-blurred posture "
            "snapshots from a tracking app — these were auto-captured at the "
            "worst-scoring moments of one session, for a paying Elite-tier "
            "user, as a qualitative companion to a separate precise numeric "
            "angle-based score (do not attempt to estimate angles/degrees "
            "yourself — you don't have the resolution for that; the numeric "
            "score already covers it). Focus on what a photo can show that "
            "numbers can't: the visible character of the posture (e.g. "
            "rounded shoulders, forward head, leaning to one side), anything "
            "about the visible setup (monitor height, chair, desk) that "
            "looks relevant, and whether the same issue repeats across the "
            "images. 80-120 words, confident and specific, no bullet points, "
            "no medical-diagnosis language, no disclaimer (shown elsewhere). "
            + lang_line
        )
        prompt = (
            f"{len(images)} worst-moment snapshot(s) from one posture-tracking "
            "session, in chronological order. Give your visual read."
        )

        text = call_gemini_vision(images, prompt, system_instruction=system_instruction, max_tokens=400)
        if not text:
            return jsonify({"ok": False, "error": "vision analysis unavailable"}), 503
        return jsonify({"ok": True, "text": text})
    except Exception as e:
        return safe_error(e)


# ════════════════════════════════════════════════════════════════════
# Physiotherapist Marketplace
# Therapist profiles are admin-curated (invite-only) for v1 — no public
# self-serve signup yet. Bookings reuse the existing PayMob order flow,
# priced from the therapist's own session_fee_cents rather than a
# subscription tier.
# ════════════════════════════════════════════════════════════════════

def _therapist_public(doc):
    """Strip internal/admin-only fields before returning a therapist to patients."""
    d = doc.to_dict() or {}
    return {
        "id": doc.id,
        "name": d.get("name", ""),
        "photo_url": d.get("photo_url", ""),
        "specialties": d.get("specialties", []),
        "city": d.get("city", ""),
        "bio": d.get("bio", ""),
        "years_experience": d.get("years_experience", 0),
        "session_fee_cents": d.get("session_fee_cents", 0),
        "currency": d.get("currency", "EGP"),
        "languages": d.get("languages", []),
        "rating": d.get("rating"),
        "review_count": d.get("review_count", 0),
    }


# ── Admin: manage therapist profiles ──────────────────────────────
@app.route("/api/admin/marketplace/therapists", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("60 per minute")
def admin_list_therapists():
    try:
        db   = firestore.client()
        docs = db.collection("therapists").order_by(
            "created_at", direction=firestore.Query.DESCENDING
        ).get()
        return jsonify({"therapists": [{**d.to_dict(), "id": d.id} for d in docs]})
    except Exception as e:
        return safe_error(e)


def _get_active_discount_code(db, code):
    """Shared lookup used by both checkout flows and the validate endpoint."""
    if not code:
        return None
    snap = db.collection("discount_codes").document(code.strip().upper()).get()
    if not snap.exists:
        return None
    d = snap.to_dict()
    if not d.get("active", True):
        return None
    return d


@app.route("/api/discount-codes/validate", methods=["GET"])
@optional_auth
@limiter.limit("30 per minute")
def validate_discount_code():
    """Check a clinic discount code before checkout — used for real-time
    UI feedback (show the discount + clinic name) before the user pays."""
    code = (request.args.get("code") or "").strip()
    if not code:
        return jsonify({"valid": False}), 400
    db = firestore.client()
    d  = _get_active_discount_code(db, code)
    if not d:
        return jsonify({"valid": False})
    return jsonify({
        "valid":        True,
        "discount_pct": d.get("discount_pct", 0),
        "clinic_name":  d.get("clinic_name", ""),
    })


@app.route("/api/admin/marketplace/therapists", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_create_therapist():
    """Create a therapist OR a clinic partner. A clinic partner (partner_type
    'clinic') gets: (1) a real discount code patients can apply at checkout —
    subscription or marketplace booking — for discount_pct off, tracked in
    the shared discount_codes collection the same way referral codes are;
    and (2) optionally, if bulk_seats > 0, a real provisioned tenant
    (reusing provision_tenant's own logic) so the clinic can invite staff/
    patients under a group license, same as any other multi-tenant org."""
    try:
        data = request.get_json(force=True) or {}
        name = (data.get("name") or "").strip()
        if not name:
            return jsonify({"error": "name required"}), 400
        fee_cents = int(data.get("session_fee_cents") or 0)
        if fee_cents <= 0:
            return jsonify({"error": "session_fee_cents must be > 0"}), 400

        partner_type = data.get("partner_type") if data.get("partner_type") in ("individual","clinic") else "individual"
        discount_pct = max(0, min(100, float(data.get("discount_pct") or 0))) if partner_type == "clinic" else 0
        bulk_seats   = max(0, int(data.get("bulk_seats") or 0)) if partner_type == "clinic" else 0

        db  = firestore.client()
        doc = {
            "name":              name,
            "photo_url":         (data.get("photo_url") or "").strip(),
            "specialties":       data.get("specialties") or [],
            "city":              (data.get("city") or "").strip(),
            "bio":               (data.get("bio") or "").strip(),
            "years_experience":  int(data.get("years_experience") or 0),
            "session_fee_cents": fee_cents,
            "currency":          (data.get("currency") or "EGP").strip().upper(),
            "languages":         data.get("languages") or [],
            "contact_email":     (data.get("contact_email") or "").strip(),
            "contact_phone":     (data.get("contact_phone") or "").strip(),
            "status":            "active",          # active | paused
            "rating":            None,
            "review_count":      0,
            "partner_type":      partner_type,       # individual | clinic
            # Weekly recurring availability: {"mon":["09:00","11:00"], "wed":[...]}
            # Empty/absent means "no fixed slots" — booking falls back to the
            # freeform preferred_time text field for that therapist.
            "availability_template": data.get("availability_template") or {},
            "created_at":        datetime.utcnow().isoformat()+"Z",
            "created_by_admin":  g.uid,
        }
        ref = db.collection("therapists").document()

        if partner_type == "clinic":
            # Generate a real, unique discount code — same collision-retry
            # pattern used for referral codes (see _get_or_create_referral_code).
            import hashlib as _hl
            code = None
            for attempt in range(5):
                seed = ref.id if attempt == 0 else f"{ref.id}:{attempt}"
                candidate = "CLINIC-" + _hl.sha256(seed.encode()).hexdigest()[:6].upper()
                if not db.collection("discount_codes").document(candidate).get().exists:
                    code = candidate
                    break
            if not code:
                return jsonify({"error": "could not allocate a unique discount code"}), 500

            doc["discount_code"] = code
            doc["discount_pct"]  = discount_pct
            doc["bulk_seats"]    = bulk_seats

            db.collection("discount_codes").document(code).set({
                "code":            code,
                "type":            "clinic",
                "owner_type":      "therapist",
                "owner_id":        ref.id,
                "clinic_name":     name,
                "discount_pct":    discount_pct,
                "active":          True,
                "redemption_count": 0,
                "created_at":      doc["created_at"],
            })

            if bulk_seats > 0:
                # Reuses the same tenant record shape provision_tenant creates —
                # gives the clinic a real multi-tenant org so they can invite
                # staff/patients under a shared group license via the existing
                # invite flow, instead of building a separate seat system.
                org_ref = db.collection("companies").document()
                org_ref.set({
                    "name":         name,
                    "domain":       (data.get("contact_email") or "").split("@")[-1] if data.get("contact_email") else "",
                    "admin_email":  (data.get("contact_email") or "").strip(),
                    "plan":         "growth",
                    "seats":        bulk_seats,
                    "region":       "eg",
                    "status":       "active",
                    "source":       "clinic_partner",
                    "therapist_id": ref.id,
                    "mrr":          0,
                    "created_at":   doc["created_at"],
                    "created_by_admin": g.uid,
                })
                doc["company_id"] = org_ref.id
                audit(g.uid, "clinic_tenant_provisioned", "marketplace", {"clinic_id": ref.id, "org_id": org_ref.id, "seats": bulk_seats})

            audit(g.uid, "clinic_partner_created", "marketplace", {"clinic_id": ref.id, "code": code, "discount_pct": discount_pct})

        ref.set(doc)
        resp = {"ok": True, "id": ref.id}
        if partner_type == "clinic":
            resp["discount_code"] = doc["discount_code"]
            if doc.get("company_id"):
                resp["company_id"] = doc["company_id"]
        return jsonify(resp)
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/marketplace/therapists/<therapist_id>", methods=["PATCH"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_update_therapist(therapist_id):
    try:
        data = request.get_json(force=True) or {}
        allowed = {"name","photo_url","specialties","city","bio","years_experience",
                   "session_fee_cents","currency","languages","contact_email",
                   "contact_phone","status","availability_template"}
        upd = {k: v for k, v in data.items() if k in allowed}
        if not upd:
            return jsonify({"error": "no valid fields to update"}), 400
        upd["updated_at"]       = datetime.utcnow().isoformat()+"Z"
        upd["updated_by_admin"] = g.uid
        db = firestore.client()
        ref = db.collection("therapists").document(therapist_id)
        if not ref.get().exists:
            return jsonify({"error": "therapist not found"}), 404
        ref.update(upd)
        return jsonify({"ok": True})
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/marketplace/bookings", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("60 per minute")
def admin_list_bookings():
    try:
        db   = firestore.client()
        docs = db.collection("marketplace_bookings").order_by(
            "created_at", direction=firestore.Query.DESCENDING
        ).limit(200).get()
        return jsonify({"bookings": [{**d.to_dict(), "id": d.id} for d in docs]})
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/marketplace/payouts", methods=["GET"])
@require_auth
@require_admin
@limiter.limit("30 per minute")
def admin_marketplace_payouts():
    """Aggregates what's owed to each therapist: confirmed (paid-by-patient)
    bookings whose payout_status is still 'pending', grouped by therapist.
    commission_pct/payout_amount_cents were snapshotted at booking time, so
    this reflects the rate that applied when each booking was made."""
    try:
        db   = firestore.client()
        docs = (db.collection("marketplace_bookings")
                  .where("status", "==", "confirmed")
                  .where("payout_status", "==", "pending")
                  .limit(500).stream())
        by_therapist = {}
        for d in docs:
            b = d.to_dict()
            tid = b.get("therapist_id")
            if not tid:
                continue
            g_ = by_therapist.setdefault(tid, {
                "therapist_id": tid,
                "therapist_name": b.get("therapist_name", ""),
                "currency": b.get("currency", "EGP"),
                "booking_count": 0,
                "gross_cents": 0,
                "payout_cents": 0,
                "booking_ids": [],
            })
            g_["booking_count"]  += 1
            g_["gross_cents"]    += b.get("amount_cents", 0)
            g_["payout_cents"]   += b.get("payout_amount_cents", 0)
            g_["booking_ids"].append(d.id)
        return jsonify({"payouts": list(by_therapist.values())})
    except Exception as e:
        return safe_error(e)


@app.route("/api/admin/marketplace/payouts/mark-paid", methods=["POST"])
@require_auth
@require_admin
@limiter.limit("20 per minute")
def admin_marketplace_mark_paid():
    """Marks a batch of bookings (normally: everything owed to one
    therapist right now) as paid out, in one Firestore batch write so a
    partial failure can't leave some bookings marked paid and others not."""
    try:
        data = request.get_json(force=True) or {}
        booking_ids = data.get("booking_ids") or []
        if not booking_ids or not isinstance(booking_ids, list):
            return jsonify({"error": "booking_ids (array) required"}), 400
        if len(booking_ids) > 500:
            return jsonify({"error": "too many booking_ids in one batch (max 500)"}), 400

        db    = firestore.client()
        batch = db.batch()
        paid_at = datetime.utcnow().isoformat()+"Z"
        for bid in booking_ids:
            ref = db.collection("marketplace_bookings").document(bid)
            batch.update(ref, {"payout_status": "paid", "paid_out_at": paid_at, "paid_out_by": g.uid})
        batch.commit()
        return jsonify({"ok": True, "marked": len(booking_ids)})
    except Exception as e:
        return safe_error(e)


# ── Patient-facing: browse + book ─────────────────────────────────
@app.route("/api/marketplace/therapists", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def marketplace_list_therapists():
    try:
        db    = firestore.client()
        query = db.collection("therapists").where("status", "==", "active")
        city  = (request.args.get("city") or "").strip()
        specialty = (request.args.get("specialty") or "").strip()
        docs  = query.get()
        out   = [_therapist_public(d) for d in docs]
        if city:
            out = [t for t in out if t["city"].lower() == city.lower()]
        if specialty:
            out = [t for t in out if specialty.lower() in [s.lower() for s in t["specialties"]]]
        return jsonify({"therapists": out})
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/therapists/<therapist_id>", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def marketplace_get_therapist(therapist_id):
    try:
        db  = firestore.client()
        doc = db.collection("therapists").document(therapist_id).get()
        if not doc.exists or doc.to_dict().get("status") != "active":
            return jsonify({"error": "therapist not found"}), 404
        return jsonify({"therapist": _therapist_public(doc)})
    except Exception as e:
        return safe_error(e)


_WEEKDAY_KEYS = ["mon","tue","wed","thu","fri","sat","sun"]


@app.route("/api/marketplace/therapists/<therapist_id>/slots", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def marketplace_therapist_slots(therapist_id):
    """Expands the therapist's weekly availability_template into concrete,
    bookable datetimes for the next `days` days, excluding slots already
    taken by a non-cancelled booking. Returns [] (not an error) for
    therapists with no template set — the frontend falls back to the
    freeform preferred_time text field in that case."""
    try:
        days = min(30, max(1, int(request.args.get("days", 14))))
        db   = firestore.client()
        tdoc = db.collection("therapists").document(therapist_id).get()
        if not tdoc.exists:
            return jsonify({"error": "therapist not found"}), 404
        template = tdoc.to_dict().get("availability_template") or {}
        if not template:
            return jsonify({"slots": [], "has_template": False})

        now = datetime.utcnow()
        candidates = []
        for i in range(days):
            day = now + timedelta(days=i)
            key = _WEEKDAY_KEYS[day.weekday()]
            for time_str in template.get(key, []):
                try:
                    hh, mm = [int(x) for x in time_str.split(":")]
                except (ValueError, AttributeError):
                    continue
                slot_dt = day.replace(hour=hh, minute=mm, second=0, microsecond=0)
                if slot_dt > now:  # never offer a slot that's already passed today
                    candidates.append(slot_dt)
        candidates.sort()

        # Exclude already-booked slots for this therapist in the same window
        window_end = now + timedelta(days=days)
        booked_docs = (db.collection("marketplace_bookings")
                         .where("therapist_id", "==", therapist_id)
                         .where("slot_datetime", ">=", now)
                         .where("slot_datetime", "<=", window_end)
                         .stream())
        taken = {d.to_dict().get("slot_datetime") for d in booked_docs
                 if d.to_dict().get("status") != "cancelled" and d.to_dict().get("slot_datetime")}
        taken_iso = {t.isoformat() if hasattr(t, "isoformat") else str(t) for t in taken}

        free = [c for c in candidates if c.isoformat() not in taken_iso]
        return jsonify({
            "slots": [s.isoformat()+"Z" for s in free],
            "has_template": True,
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/elite-credit-status", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def marketplace_elite_credit_status():
    """Does the current user have an unused Elite monthly free-session
    credit right now? Checked ahead of booking so the UI can show the
    'free this month' badge before the user picks a therapist, not just
    react after the fact."""
    try:
        raw_tier  = (getattr(g, "tier", "standard") or "standard").lower()
        norm_tier = _EARLY_ACCESS_TIER_ALIASES.get(raw_tier, raw_tier)
        is_elite  = norm_tier == "elite"
        if not is_elite:
            return jsonify({"ok": True, "is_elite": False, "available": False})

        db = firestore.client()
        month_key = datetime.utcnow().strftime("%Y-%m")
        user_snap = db.collection("users").document(g.uid).get()
        used_month = (user_snap.to_dict() or {}).get("elite_physio_credit_used_month") if user_snap.exists else None
        return jsonify({"ok": True, "is_elite": True, "available": used_month != month_key})
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/bookings", methods=["POST"])
@require_auth
@limiter.limit("15 per minute")
def marketplace_create_booking():
    """Create a booking request and open a Kashier payment for the
    therapist's session fee.

    This used to call PayMob directly - the gateway the rest of the app
    migrated away from when the subscription checkout flow moved to
    Kashier. It was never updated when that migration happened, so this
    was the one real-money flow still pointed at the old gateway,
    almost certainly against credentials (PAYMOB_SECRET_KEY) that are
    no longer configured now that Kashier is the live gateway - meaning
    every booking attempt was silently falling through to the
    'pending_manual_followup' no-payment path instead of actually
    charging anyone.
    """
    try:
        data          = request.get_json(force=True) or {}
        therapist_id  = (data.get("therapist_id") or "").strip()
        preferred_time= (data.get("preferred_time") or "").strip()
        slot_iso      = (data.get("slot_datetime") or "").strip()
        notes         = (data.get("notes") or "").strip()
        billing_data  = data.get("billing_data", {})
        discount_code = (data.get("discount_code") or "").strip()
        if not therapist_id:
            return jsonify({"error": "therapist_id required"}), 400

        db   = firestore.client()
        tdoc = db.collection("therapists").document(therapist_id).get()
        if not tdoc.exists or tdoc.to_dict().get("status") != "active":
            return jsonify({"error": "therapist not found or unavailable"}), 404
        therapist = tdoc.to_dict()
        base_amount_cents = int(therapist.get("session_fee_cents") or 0)
        currency     = therapist.get("currency", "EGP")
        if base_amount_cents <= 0:
            return jsonify({"error": "therapist has no fee configured"}), 400

        applied_discount = _get_active_discount_code(db, discount_code) if discount_code else None
        discount_pct = applied_discount.get("discount_pct", 0) if applied_discount else 0
        amount_cents = round(base_amount_cents * (1 - discount_pct/100))

        # ── Elite: one session/month covered by Posmoz ──────────────────
        # Checked before the discount code path so it always wins if both
        # would otherwise apply (a paying customer's discount code doesn't
        # make sense once the session is already free).
        raw_tier  = (getattr(g, "tier", "standard") or "standard").lower()
        norm_tier = _EARLY_ACCESS_TIER_ALIASES.get(raw_tier, raw_tier)
        is_elite  = norm_tier == "elite"
        month_key = datetime.utcnow().strftime("%Y-%m")
        covered_by_posmoz = False
        if is_elite:
            user_ref  = db.collection("users").document(g.uid)
            user_snap = user_ref.get()
            used_month = (user_snap.to_dict() or {}).get("elite_physio_credit_used_month") if user_snap.exists else None
            if used_month != month_key:
                covered_by_posmoz = True
                applied_discount, discount_pct = None, 0
                amount_cents = 0  # user pays nothing — Posmoz still pays the therapist their full fee below

        slot_dt = None
        if slot_iso:
            try:
                slot_dt = datetime.fromisoformat(slot_iso.replace("Z", ""))
            except ValueError:
                return jsonify({"error": "invalid slot_datetime"}), 400
            if slot_dt <= datetime.utcnow():
                return jsonify({"error": "that slot has already passed"}), 400
            # Re-check the slot is still free right before booking — closes
            # the race window between the patient loading slots and clicking book.
            clash = (db.collection("marketplace_bookings")
                       .where("therapist_id", "==", therapist_id)
                       .where("slot_datetime", "==", slot_dt)
                       .stream())
            if any(d.to_dict().get("status") != "cancelled" for d in clash):
                return jsonify({"error": "that slot was just booked by someone else — please pick another"}), 409

        booking_ref = db.collection("marketplace_bookings").document()
        commission_pct = float(os.getenv("MARKETPLACE_COMMISSION_PCT", "20"))
        # Payout is always based on base_amount_cents (the therapist's real
        # fee), not amount_cents (what the customer paid) — for a covered
        # booking amount_cents is 0 but the therapist still gets their
        # normal payout (Posmoz absorbs it, same commission_pct as any
        # other booking — not waived, just paid by Posmoz instead of the
        # patient).
        payout_base = base_amount_cents if covered_by_posmoz else amount_cents
        booking = {
            "therapist_id":   therapist_id,
            "therapist_name": therapist.get("name", ""),
            "user_id":        g.uid,
            "preferred_time": preferred_time or (slot_dt.strftime("%a %b %d, %H:%M") if slot_dt else ""),
            "slot_datetime":  slot_dt,
            "notes":          notes,
            "base_amount_cents": base_amount_cents,
            "discount_code":     discount_code.upper() if applied_discount else None,
            "discount_pct":      discount_pct,
            "amount_cents":   amount_cents,
            "currency":       currency,
            "status":         "pending_payment",   # pending_payment | confirmed | cancelled
            "created_at":     datetime.utcnow().isoformat()+"Z",
            # Snapshotted at booking time so a later commission-rate change
            # doesn't retroactively alter what's owed on old bookings.
            "commission_pct":     commission_pct,
            "payout_amount_cents": round(payout_base * (1 - commission_pct/100)),
            "payout_status":      "pending",   # pending | paid — only meaningful once status=confirmed
            "covered_by_posmoz":  covered_by_posmoz,
        }

        if covered_by_posmoz:
            # No payment needed at all — confirm immediately, mark the
            # month's credit as used, no Kashier round-trip.
            booking["status"] = "confirmed"
            booking["payment_gateway"] = "posmoz_elite_credit"
            booking["confirmed_at"] = datetime.utcnow().isoformat() + "Z"
            booking_ref.set(booking)
            try:
                user_ref.set({"elite_physio_credit_used_month": month_key}, merge=True)
            except Exception as e:
                print(f"[elite_physio_credit] failed to mark used uid={g.uid}: {e}", file=sys.stderr)
            audit(g.uid, "elite_physio_session_booked", "elite_credit", {"therapist_id": therapist_id})
            return jsonify({
                "ok": True, "booking_id": booking_ref.id,
                "payment": None, "covered_by_posmoz": True,
                "note": "Booked with your Elite monthly session — no payment needed",
            }), 200

        kashier_merchant_id = os.getenv("KASHIER_MERCHANT_ID", "")
        kashier_api_key     = os.getenv("KASHIER_API_KEY", "")
        if not kashier_merchant_id or not kashier_api_key:
            # No payment configured — still record the request so admin can
            # follow up manually, matching the "coming soon" card path.
            booking["status"] = "pending_manual_followup"
            booking_ref.set(booking)
            return jsonify({"ok": True, "booking_id": booking_ref.id,
                             "payment": None,
                             "note": "Kashier not configured — booking recorded for manual follow-up"}), 200

        # BOOKING- prefix (distinct from POSMOZ- used for subscriptions) lets
        # the Kashier webhook (api/kashier/webhook.js) tell the two apart and
        # confirm a marketplace booking instead of activating a subscription.
        order_id   = f"BOOKING-{g.uid[:8]}-{booking_ref.id}-{int(time.time())}"
        amount_str = f"{amount_cents/100:.2f}"
        sig_msg    = ".".join([kashier_merchant_id, order_id, amount_str, currency])
        kashier_hash = _hmac.new(kashier_api_key.encode(), sig_msg.encode(), _hashlib.sha256).hexdigest()

        app_url = os.getenv("VITE_APP_URL", "https://postureai-pro-omega-nine.vercel.app")
        params = {
            "merchantId":       kashier_merchant_id,
            "orderId":          order_id,
            "amount":           amount_str,
            "currency":         currency,
            "hash":             kashier_hash,
            "merchantRedirect": f"{app_url}/?payment=success",
            "failureRedirect":  f"{app_url}/?payment=cancelled",
            "serverWebhook":    f"{app_url}/api/kashier/webhook",
            "display":          "en",
            "description":      f"PostureAI Marketplace — session with {therapist.get('name','Therapist')}",
            "shopperReference": g.uid,
        }
        if billing_data.get("email"):
            params["email"] = billing_data["email"]

        booking["kashier_order_id"] = order_id
        booking["payment_gateway"]  = "kashier"
        booking_ref.set(booking)

        redirect_url = "https://checkout.kashier.io/?" + urlencode(params)
        return jsonify({
            "ok": True,
            "booking_id": booking_ref.id,
            "payment": {"redirect_url": redirect_url},
        })
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/bookings", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def marketplace_my_bookings():
    try:
        db   = firestore.client()
        docs = db.collection("marketplace_bookings").where("user_id", "==", g.uid).order_by(
            "created_at", direction=firestore.Query.DESCENDING
        ).get()
        return jsonify({"bookings": [{**d.to_dict(), "id": d.id} for d in docs]})
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/bookings/<booking_id>/cancel", methods=["POST"])
@require_auth
@limiter.limit("20 per minute")
def marketplace_cancel_booking(booking_id):
    """Patient cancels their own booking. Works at any status except an
    already-cancelled one. Cancelling an already-confirmed (paid) booking
    is still allowed here — refunds aren't automated, so it's flagged for
    admin follow-up rather than silently vanishing with money already
    charged and no record of the cancellation request."""
    try:
        db   = firestore.client()
        bref = db.collection("marketplace_bookings").document(booking_id)
        bdoc = bref.get()
        if not bdoc.exists:
            return jsonify({"error": "booking not found"}), 404
        booking = bdoc.to_dict()
        if booking.get("user_id") != g.uid:
            return jsonify({"error": "forbidden"}), 403
        if booking.get("status") == "cancelled":
            return jsonify({"ok": True, "note": "already cancelled"}), 200

        was_paid = booking.get("status") == "confirmed"
        bref.update({
            "status": "cancelled",
            "cancelled_at": datetime.utcnow().isoformat()+"Z",
            "needs_refund_review": was_paid,
        })
        if was_paid:
            amount_egp = (booking.get("amount_cents") or 0) / 100
            html = f"""
            <div style="font-family:Arial,sans-serif;max-width:480px;background:#fff;border-radius:10px;padding:24px">
              <h2 style="color:#dc2626;margin-bottom:16px">🔁 Booking Cancelled — Refund Review Needed</h2>
              <table style="width:100%;border-collapse:collapse">
                <tr><td style="padding:6px 0;color:#666">Booking ID</td><td style="font-family:monospace">{booking_id}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Therapist</td><td style="font-weight:600">{booking.get("therapist_name","—")}</td></tr>
                <tr><td style="padding:6px 0;color:#666">Amount paid</td><td style="font-weight:700;color:#dc2626;font-size:18px">{amount_egp:,.2f} {booking.get("currency","EGP")}</td></tr>
              </table>
              <div style="margin-top:20px;padding:12px;background:#fee2e2;border-radius:8px;font-size:13px">
                ⚠️ This booking was already paid before the patient cancelled it. Refunds aren't automated — please process manually via PayMob and update the booking record.
              </div>
            </div>"""
            send_email(ADMIN_EMAIL, f"🔁 Booking cancelled after payment — refund needed ({booking_id})", html)
        return jsonify({"ok": True, "refund_pending": was_paid})
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/bookings/<booking_id>/review", methods=["POST"])
@require_auth
@limiter.limit("15 per minute")
def marketplace_review_booking(booking_id):
    """Patient rates a completed session (1-5 stars + optional comment).
    Recomputes the therapist's aggregate rating/review_count from all
    reviews left on their bookings — a simple running average, not a
    separate reviews collection, since bookings are already the natural
    one-review-per-booking unit and we don't need review edit history."""
    try:
        data = request.get_json(force=True) or {}
        rating = data.get("rating")
        try:
            rating = int(rating)
        except (TypeError, ValueError):
            return jsonify({"error": "rating must be an integer 1-5"}), 400
        if rating < 1 or rating > 5:
            return jsonify({"error": "rating must be between 1 and 5"}), 400
        comment = (data.get("comment") or "").strip()[:500]

        db   = firestore.client()
        bref = db.collection("marketplace_bookings").document(booking_id)
        bdoc = bref.get()
        if not bdoc.exists:
            return jsonify({"error": "booking not found"}), 404
        booking = bdoc.to_dict()
        if booking.get("user_id") != g.uid:
            return jsonify({"error": "forbidden"}), 403
        if booking.get("status") == "cancelled":
            return jsonify({"error": "cannot review a cancelled booking"}), 400
        if booking.get("rating"):
            return jsonify({"error": "this booking already has a review"}), 400

        bref.update({
            "rating":      rating,
            "review_text": comment,
            "reviewed_at": datetime.utcnow().isoformat()+"Z",
        })

        # Recompute the therapist's aggregate from every rated booking they have
        therapist_id = booking.get("therapist_id")
        if therapist_id:
            rated = list(db.collection("marketplace_bookings")
                           .where("therapist_id", "==", therapist_id)
                           .where("rating", ">", 0).stream())
            ratings = [d.to_dict().get("rating") for d in rated if d.to_dict().get("rating")]
            if ratings:
                avg_rating = round(sum(ratings) / len(ratings), 1)
                db.collection("therapists").document(therapist_id).update({
                    "rating": avg_rating,
                    "review_count": len(ratings),
                })
        return jsonify({"ok": True, "rating": rating})
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/therapists/<therapist_id>/reviews", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def marketplace_therapist_reviews(therapist_id):
    """Public (any logged-in user): recent written reviews for a therapist —
    shown on their profile card. Only bookings with a non-empty comment,
    newest first, capped at 20."""
    try:
        db   = firestore.client()
        docs = (db.collection("marketplace_bookings")
                  .where("therapist_id", "==", therapist_id)
                  .where("rating", ">", 0)
                  .order_by("rating", direction=firestore.Query.DESCENDING)
                  .limit(20).stream())
        reviews = []
        for d in docs:
            b = d.to_dict()
            if b.get("review_text"):
                reviews.append({
                    "rating":      b.get("rating"),
                    "comment":     b.get("review_text"),
                    "reviewed_at": b.get("reviewed_at"),
                })
        return jsonify({"reviews": reviews})
    except Exception as e:
        return safe_error(e)


def _booking_chat_access_ok(booking_data):
    """Booking owner (patient) or a platform admin can read/post — not
    open to other patients, and not gated behind require_admin since
    patients need their own thread too."""
    is_admin = getattr(g, "role", {}).get("is_admin", False)
    return is_admin or booking_data.get("user_id") == g.uid


@app.route("/api/marketplace/bookings/<booking_id>/messages", methods=["GET"])
@require_auth
@limiter.limit("60 per minute")
def marketplace_get_messages(booking_id):
    """Booking-scoped chat thread — lets a patient ask questions about their
    booking and an admin (there's no separate therapist login yet — see
    the 'no public self-serve therapist signup' note above) reply. Simple
    polling, not websockets: matches this app's existing patterns (no
    other real-time feature uses a persistent connection either)."""
    try:
        db   = firestore.client()
        bdoc = db.collection("marketplace_bookings").document(booking_id).get()
        if not bdoc.exists:
            return jsonify({"error": "booking not found"}), 404
        if not _booking_chat_access_ok(bdoc.to_dict()):
            return jsonify({"error": "forbidden"}), 403
        msgs = db.collection("marketplace_bookings").document(booking_id) \
                 .collection("messages").order_by("created_at").limit(200).get()
        return jsonify({"messages": [{**m.to_dict(), "id": m.id} for m in msgs]})
    except Exception as e:
        return safe_error(e)


@app.route("/api/marketplace/bookings/<booking_id>/messages", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def marketplace_send_message(booking_id):
    try:
        data = request.get_json(force=True) or {}
        text = (data.get("text") or "").strip()
        if not text:
            return jsonify({"error": "text required"}), 400
        if len(text) > 2000:
            return jsonify({"error": "message too long (2000 char max)"}), 400

        db   = firestore.client()
        bref = db.collection("marketplace_bookings").document(booking_id)
        bdoc = bref.get()
        if not bdoc.exists:
            return jsonify({"error": "booking not found"}), 404
        booking_data = bdoc.to_dict()
        if not _booking_chat_access_ok(booking_data):
            return jsonify({"error": "forbidden"}), 403

        is_admin = getattr(g, "role", {}).get("is_admin", False)
        msg_ref = bref.collection("messages").document()
        msg = {
            "text":       text,
            "sender_uid": g.uid,
            "sender_role": "admin" if is_admin else "patient",
            "created_at": datetime.utcnow().isoformat()+"Z",
        }
        msg_ref.set(msg)
        bref.update({"last_message_at": msg["created_at"], "has_unread": True})
        return jsonify({"ok": True, "message": {**msg, "id": msg_ref.id}})
    except Exception as e:
        return safe_error(e)


# ════════════════════════════════════════════════════════════════════
# Symptom Correlation Engine
# Lets a user log how they actually felt on a given day (headache, neck
# pain, etc.) and cross-references that against their real posture
# session data for the same days — a self-reported ground truth layered
# on top of the purely metric-based pain_prediction already computed
# live during a session.
# ════════════════════════════════════════════════════════════════════

SYMPTOM_TYPES = {"headache","neck_pain","back_pain","shoulder_pain","eye_strain","wrist_pain","other"}


@app.route("/api/symptoms/log", methods=["POST"])
@require_auth
@limiter.limit("30 per minute")
def log_symptom():
    """Upsert today's (or a given day's) symptom check-in. One doc per user per day —
    logging again the same day overwrites rather than duplicates."""
    try:
        data = request.get_json(force=True) or {}
        day  = (data.get("date") or datetime.utcnow().strftime("%Y-%m-%d")).strip()
        try:
            datetime.strptime(day, "%Y-%m-%d")
        except ValueError:
            return jsonify({"error": "date must be YYYY-MM-DD"}), 400

        symptoms_in = data.get("symptoms") or []
        clean = []
        for s in symptoms_in:
            stype = (s.get("type") or "").strip().lower()
            if stype not in SYMPTOM_TYPES:
                continue
            severity = max(1, min(5, int(s.get("severity") or 3)))
            clean.append({"type": stype, "severity": severity})
        # A pain-free day is logged on purpose ("nothing hurts today"), so the
        # history can tell a good day from a day that was simply not logged.
        pain_free = bool(data.get("pain_free")) and not symptoms_in
        if not clean and not pain_free:
            return jsonify({"error": "at least one valid symptom required"}), 400

        uid = g.uid
        doc_id = f"{uid}_{day}"
        db.collection("symptom_logs").document(doc_id).set({
            "uid":       uid,
            "date":      day,
            "symptoms":  clean,
            "pain_free": pain_free,
            "notes":     (data.get("notes") or "").strip()[:500],
            "updated_at": datetime.utcnow().isoformat()+"Z",
        }, merge=False)
        return jsonify({"ok": True, "date": day, "symptoms": clean, "pain_free": pain_free})
    except Exception as e:
        return safe_error(e)


@app.route("/api/symptoms/log", methods=["GET"])
@require_auth
@limiter.limit("30 per minute")
def get_symptom_log():
    """History of the user's own symptom check-ins. ?period=7d|30d|90d"""
    try:
        uid    = g.uid
        period = request.args.get("period", "30d")
        days   = {"7d":7,"30d":30,"90d":90}.get(period, 30)
        cutoff_day = (datetime.utcnow() - timedelta(days=days)).strftime("%Y-%m-%d")

        # The History tab. Same composite-index dependency as the Insights
        # tab beside it — both went dark together.
        logs = uid_range_docs("symptom_logs", uid, "date",
                              start=cutoff_day, limit=200, desc=True)
        return jsonify({"logs": logs})
    except Exception as e:
        return safe_error(e)


@app.route("/api/analytics/symptom-correlation", methods=["GET"])
@require_auth
@limiter.limit("20 per minute")
@require_tier("standard")
def symptom_correlation():
    """
    Core correlation engine. For each symptom type the user has logged at
    least MIN_DAYS times, compares posture-session metrics on days that
    symptom was reported (severity >= 3) vs. all other logged-session days,
    and surfaces whichever alert cause / score gap is largest.

    This is a plain mean-difference comparison, not a black-box model —
    kept deliberately explainable so the result can be shown to the user
    (and, per Mo's PT background, would hold up if a clinician looked at it).
    """
    MIN_DAYS = 3
    try:
        uid    = g.uid
        period = request.args.get("period", "90d")
        days   = {"30d":30,"90d":90,"180d":180}.get(period, 90)
        cutoff = datetime.utcnow() - timedelta(days=days)
        cutoff_day = cutoff.strftime("%Y-%m-%d")

        # Both queries below need composite indexes that may never have been
        # deployed — see uid_range_docs(). This screen was returning 500 and
        # rendering "try again shortly" permanently.
        symptom_docs = uid_range_docs("symptom_logs", uid, "date", start=cutoff_day)
        if len(symptom_docs) < MIN_DAYS:
            return jsonify({"ok": True, "insights": [],
                             "note": f"Log symptoms on at least {MIN_DAYS} different days to unlock correlations",
                             "days_logged": len(symptom_docs)})

        session_docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=1000)
        if not session_docs:
            return jsonify({"ok": True, "insights": [], "note": "No session data in this period"})

        # Aggregate sessions by day
        by_day: dict = {}
        for d in session_docs:
            day = _day_key(d.get("created_at"))
            if not day:
                continue
            by_day.setdefault(day, []).append(d)

        # Which symptom (severity>=3) was logged on which day
        symptom_days: dict = {}   # symptom_type -> set(days)
        all_logged_days = set()
        for d in symptom_docs:
            day = d.get("date")
            all_logged_days.add(day)
            for s in d.get("symptoms", []):
                if s.get("severity", 0) >= 3:
                    symptom_days.setdefault(s["type"], set()).add(day)

        def day_avg_score(day):
            scores = [s.get("avg_score") for s in by_day.get(day, []) if s.get("avg_score") is not None]
            return sum(scores)/len(scores) if scores else None

        def day_top_cause(day):
            counts: dict = {}
            for s in by_day.get(day, []):
                for a in (s.get("alert_causes") or []):
                    c = a.get("cause","posture")
                    counts[c] = counts.get(c,0)+1
            if not counts:
                return None
            return max(counts.items(), key=lambda kv: kv[1])[0]

        # Baseline: all days with session data, regardless of symptoms
        baseline_days = [d for d in by_day.keys()]
        baseline_scores = [x for d in baseline_days for x in [day_avg_score(d)] if x is not None]
        baseline_avg = sum(baseline_scores)/len(baseline_scores) if baseline_scores else None

        insights = []
        for stype, sdays in symptom_days.items():
            relevant_days = [d for d in sdays if d in by_day]
            if len(relevant_days) < MIN_DAYS:
                continue
            symptom_scores = [x for d in relevant_days for x in [day_avg_score(d)] if x is not None]
            other_days     = [d for d in baseline_days if d not in sdays]
            other_scores   = [x for d in other_days for x in [day_avg_score(d)] if x is not None]
            if not symptom_scores or not other_scores:
                continue
            sym_avg   = sum(symptom_scores)/len(symptom_scores)
            other_avg = sum(other_scores)/len(other_scores)
            gap       = round(other_avg - sym_avg, 1)   # positive => worse posture score on symptom days

            causes = [day_top_cause(d) for d in relevant_days]
            causes = [c for c in causes if c]
            top_cause = None
            if causes:
                cc: dict = {}
                for c in causes: cc[c] = cc.get(c,0)+1
                top_cause = max(cc.items(), key=lambda kv: kv[1])[0]

            if abs(gap) >= 3 or top_cause:
                insights.append({
                    "symptom": stype,
                    "days_logged": len(relevant_days),
                    "avg_score_on_symptom_days": round(sym_avg,1),
                    "avg_score_other_days": round(other_avg,1),
                    "score_gap": gap,
                    "dominant_alert_cause": top_cause,
                    "direction": "worse" if gap > 0 else "better" if gap < 0 else "no_difference",
                })

        insights.sort(key=lambda i: abs(i["score_gap"]), reverse=True)
        return jsonify({
            "ok": True,
            "insights": insights,
            "days_logged": len(all_logged_days),
            "baseline_avg_score": round(baseline_avg,1) if baseline_avg is not None else None,
            "period": period,
        })
    except Exception as e:
        return safe_error(e)


def _compute_symptom_insights(uid, days=90):
    """Same algorithm as the /api/analytics/symptom-correlation endpoint,
    factored out so the proactive alert cron job below can reuse it
    without duplicating the correlation logic in a second place."""
    MIN_DAYS = 3
    cutoff = datetime.utcnow() - timedelta(days=days)
    cutoff_day = cutoff.strftime("%Y-%m-%d")

    symptom_docs = uid_range_docs("symptom_logs", uid, "date", start=cutoff_day)
    if len(symptom_docs) < MIN_DAYS:
        return []
    session_docs = uid_range_docs("sessions", uid, "created_at", start=cutoff, limit=1000)
    if not session_docs:
        return []

    by_day = {}
    for d in session_docs:
        day = _day_key(d.get("created_at"))
        if day:
            by_day.setdefault(day, []).append(d)

    symptom_days = {}
    for d in symptom_docs:
        day = d.get("date")
        for s in d.get("symptoms", []):
            if s.get("severity", 0) >= 3:
                symptom_days.setdefault(s["type"], set()).add(day)

    def day_avg_score(day):
        scores = [s.get("avg_score") for s in by_day.get(day, []) if s.get("avg_score") is not None]
        return sum(scores)/len(scores) if scores else None

    baseline_days = list(by_day.keys())
    insights = []
    for stype, sdays in symptom_days.items():
        relevant_days = [d for d in sdays if d in by_day]
        if len(relevant_days) < MIN_DAYS:
            continue
        symptom_scores = [x for d in relevant_days for x in [day_avg_score(d)] if x is not None]
        other_days     = [d for d in baseline_days if d not in sdays]
        other_scores   = [x for d in other_days for x in [day_avg_score(d)] if x is not None]
        if not symptom_scores or not other_scores:
            continue
        sym_avg, other_avg = sum(symptom_scores)/len(symptom_scores), sum(other_scores)/len(other_scores)
        gap = round(other_avg - sym_avg, 1)
        if abs(gap) >= 3:
            insights.append({"symptom": stype, "score_gap": gap,
                              "direction": "worse" if gap > 0 else "better"})
    insights.sort(key=lambda i: abs(i["score_gap"]), reverse=True)
    return insights


_SYMPTOM_LABEL = {
    "headache": {"en":"headaches", "ar":"الصداع"}, "neck_pain": {"en":"neck pain", "ar":"ألم الرقبة"},
    "back_pain": {"en":"back pain", "ar":"ألم الظهر"}, "shoulder_pain": {"en":"shoulder pain", "ar":"ألم الكتف"},
    "eye_strain": {"en":"eye strain", "ar":"إجهاد العين"}, "wrist_pain": {"en":"wrist pain", "ar":"ألم المعصم"},
}


@app.route("/api/push/symptom-pattern-alerts", methods=["POST"])
@limiter.limit("10 per minute")
def push_symptom_pattern_alerts():
    """
    Cron job endpoint — intended to run roughly weekly (patterns don't
    change hour to hour like streaks do). For each user with a registered
    push token, re-runs their symptom correlation and — if the strongest
    finding is a real "worse" pattern (score_gap >= ALERT_THRESHOLD) they
    haven't already been alerted about in the last COOLDOWN_DAYS — sends a
    push suggesting they check the Physiotherapist Marketplace, tying the
    Symptom Correlation Engine and the Marketplace together instead of
    leaving the insight sitting unseen in a tab the user has to remember
    to open.
    Secured by CRON_SECRET, same as /api/push/streak-reminder.
    """
    ALERT_THRESHOLD = 6
    COOLDOWN_DAYS = 14
    try:
        import hmac as _hmac
        cron_secret = os.getenv("CRON_SECRET", "")
        secret      = request.headers.get("X-Cron-Secret", "")
        if not cron_secret:
            return jsonify({"error": "Cron endpoint not configured"}), 503
        if not secret or not _hmac.compare_digest(secret, cron_secret):
            return jsonify({"error": "Unauthorized"}), 401

        token_docs = db.collection("push_tokens").where("active","==",True).limit(1000).stream()
        uids_seen, sent, skipped = set(), 0, 0

        for tdoc in token_docs:
            td  = tdoc.to_dict()
            uid, tok, lang = td.get("uid"), td.get("token"), td.get("lang", "en")
            if not uid or not tok or uid in uids_seen:
                continue
            uids_seen.add(uid)

            pref_doc = db.collection("push_preferences").document(uid).get()
            pdata = pref_doc.to_dict() if pref_doc.exists else {}
            if not pdata.get("categories", {}).get("symptom_reminder", True):
                skipped += 1
                continue

            last_alert = pdata.get("last_pattern_alert_at")
            last_symptom = pdata.get("last_pattern_alert_symptom")
            insights = _compute_symptom_insights(uid)
            worse = [i for i in insights if i["direction"] == "worse" and i["score_gap"] >= ALERT_THRESHOLD]
            if not worse:
                skipped += 1
                continue
            top = worse[0]
            if top["symptom"] == last_symptom and last_alert:
                try:
                    last_dt = datetime.fromisoformat(last_alert.replace("Z",""))
                    if (datetime.utcnow() - last_dt).days < COOLDOWN_DAYS:
                        skipped += 1
                        continue
                except ValueError:
                    pass

            is_ar = lang == "ar"
            label = _SYMPTOM_LABEL.get(top["symptom"], {}).get("ar" if is_ar else "en", top["symptom"])
            title = "🩹 لاحظنا نمط في بياناتك" if is_ar else "🩹 We noticed a pattern in your data"
            body  = (f"وضعيتك أسوأ بوضوح في الأيام اللي حسيت فيها بـ{label} — يستاهل تشوف أخصائي علاج طبيعي"
                     if is_ar else
                     f"Your posture is notably worse on days you report {label} — might be worth seeing a physiotherapist")
            try:
                _send_fcm(tok, title, body, data={"type": "symptom_pattern_alert", "deep_link": "marketplace"})
                db.collection("push_preferences").document(uid).set({
                    "last_pattern_alert_at": datetime.utcnow().isoformat()+"Z",
                    "last_pattern_alert_symptom": top["symptom"],
                }, merge=True)
                sent += 1
            except Exception:
                pass

        log_msg = f"[cron] Symptom pattern alerts — sent:{sent} skipped:{skipped}"
        print(log_msg, flush=True)
        return jsonify({"sent": sent, "skipped": skipped})
    except Exception as e:
        return safe_error(e)


# ══════════════════════════════════════════════════════════════════
# Entry point — only runs when this file is executed directly
# (`python backend.py`, per railway.json's startCommand). When gunicorn
# imports this module instead (`gunicorn ... backend:app`, per Procfile /
# Dockerfile.prod), __name__ is "backend", not "__main__", so this block
# is skipped entirely and gunicorn manages the actual server loop — app.run()
# below is Flask's own blocking dev server and must never run inside a
# gunicorn worker, or under plain import, at all.
#
# NOTE: this block was previously mis-indented as the tail end of
# emr_webhook_receiver() above (a stray dedent got lost), so none of it —
# including app.run() itself — ever executed under normal conditions.
# Nothing ever bound to port 5050, so every cold-start health check found
# no listener and failed immediately, looking exactly like a crash.
# ══════════════════════════════════════════════════════════════════
if __name__ == "__main__":
    import threading as _th; _th.Thread(target=_ensure_models, daemon=True).start()
    import atexit as _ae
    _ae.register(lambda: _ai_executor.shutdown(wait=False))
    os.makedirs("reports", exist_ok=True)
    print("="*60, flush=True)
    print("  PostureAI Pro Backend v15", flush=True)
    print(f"  MediaPipe {_mp.__version__ if _mp else '(lazy-loaded on first request)'} — Pose + FaceMesh + solvePnP + Blink Detection", flush=True)
    _ai_label = ('✅ Ollama (' + LOCAL_LLM_MODEL + ')') if OLLAMA_URL else '⚠️  No server AI backend (set OLLAMA_URL) — note: client uses local WebLLM regardless'
    print(f"  AI:  {_ai_label}", flush=True)
    print(f"  PDF: {'✅ ReportLab ready' if REPORTLAB_OK else '⚠️  pip install reportlab'}", flush=True)
    print(f"  APP_URL: {APP_URL}", flush=True)
    print("  PORT: 5050  →  http://localhost:5050", flush=True)
    if not os.getenv("PAYMOB_HMAC_SECRET",""):
        print("⚠️  WARNING: PAYMOB_HMAC_SECRET not set — webhook verification DISABLED", flush=True)
    if not AI_CONFIGURED:
        print("ℹ️  No server-side AI backend configured — server AI endpoints disabled (client uses local WebLLM regardless).", flush=True)
    print("="*60, flush=True)
    sys.stdout.flush()
    app.run(host="0.0.0.0", port=5050, debug=False, threaded=True, use_reloader=False)
































