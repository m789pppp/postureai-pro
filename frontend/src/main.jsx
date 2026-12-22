import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./ErrorBoundary.jsx";
import "./index.css";

// ── Stale-deployment recovery ──────────────────────────────────────
// Vite fires this event whenever a dynamic import() (PDF export, a
// lazy-loaded standalone page, etc.) fails to fetch its chunk because
// the tab was left open across a newer deployment — the old hashed
// filename the running page still references no longer exists on the
// server. A single forced reload fetches the current index.html with
// correct references and fully resolves it, instead of surfacing a
// raw "Failed to fetch dynamically imported module" error to the user.
// Guarded with a timestamp (not just a one-shot flag) so a *genuinely*
// broken/offline case can't reload-loop forever, while still allowing
// recovery from more than one stale chunk per session if needed.
window.addEventListener("vite:preloadError", (e) => {
  e.preventDefault();
  const key = "posmoz_chunk_reload_at";
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last > 60000) {
    sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
  }
});

// ── Apply dark class immediately to prevent flash ─────────────────
try {
  const dark = localStorage.getItem("darkMode");
  const isDark = dark !== null ? dark === "true" : true;
  document.body.classList.add(isDark ? "dark" : "light");
} catch {}

// ── Sentry: init before render ────────────────────────────────────
// Was importing initSentry() from Observability.jsx — a second, weaker,
// CDN-loaded Sentry client (no integrations, no session replay, no
// auth-header redaction) that nobody had wired up on purpose. The
// properly-configured version (npm package, replay masking, strips
// Authorization headers) lives in sentry.js and was already imported by
// App.jsx for identifyUser/captureError — but its initSentry() was never
// actually called, so it silently did nothing. Fixed to use the real one.
import { initSentry } from "./sentry.js";
import SideCheckHost from "./SideCheckHost.jsx";
import { activeExperiments } from "./features/analysis/experiments.js";

// Read ?exp= on the very first page load. experiments.js saves the switches to
// localStorage only the first time it is asked, and nothing on the landing page
// asks, so by the time the app code ran the URL was /auth#live and the switch
// was lost (CAMP_FINDINGS F1). Asking here keeps "open the site once with
// ?exp=a,b" working from any page.
activeExperiments();

// ── Global error safety net ──────────────────────────────────────
// Catches unhandled promise rejections (e.g. Firestore permission errors,
// network drops during session saves) that would otherwise silently fail.
// We log to console in dev and will send to Sentry in production if configured.
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  const msg = reason?.message || String(reason) || "unknown";
  // Ignore Firebase offline/network errors that are expected behaviour
  if (
    msg.includes("offline") ||
    msg.includes("Failed to fetch") ||
    msg.includes("NetworkError") ||
    msg.includes("AbortError") ||
    msg.includes("cancelled")
  ) return;
  console.error("[Posmoz] Unhandled rejection:", msg, reason);
  // Optional: send to Sentry / PostHog
  try { window.posthog?.capture("js_unhandled_rejection", { message: msg }); } catch {}
});

window.addEventListener("error", (event) => {
  const msg = event?.message || "unknown";
  if (msg.includes("ResizeObserver") || msg.includes("Script error")) return;
  console.error("[Posmoz] Global error:", msg);
});

try { initSentry(); } catch {}

// ── PWA: Service Worker ───────────────────────────────────────────
// Clear old SW + caches once per SW version, not on every load.
// It used to unregister every service worker and delete every cache on
// EVERY page load. Unregistering does not release the page it controls, so
// navigator.serviceWorker.controller was still set below (hadController =
// true); the fresh registration then claimed the page, fired
// controllerchange, and the page reloaded itself, which repeated on the next
// load. On phones this showed up as the site refreshing over and over and
// never opening. It also threw away the ~28MB MediaPipe cache each time.
const SW_CLEAR_KEY = "posmoz_sw_cleared";
const SW_CLEAR_VERSION = "posmoz-v10";   // keep in step with CACHE_VER in public/sw.js
const assetsClearedPromise = (async function clearOldAssets() {
  try {
    if (localStorage.getItem(SW_CLEAR_KEY) === SW_CLEAR_VERSION) return;
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map(r => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map(k => caches.delete(k)));
    localStorage.setItem(SW_CLEAR_KEY, SW_CLEAR_VERSION);
  } catch {}
})();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    // clearOldAssets() above is async and unregisters the previous SW —
    // deleting its caches (the ~28MB MediaPipe cache among them) can take
    // a real amount of time, especially on a phone's slower storage. The
    // "load" event doesn't wait for it, so hadController below could
    // still read the OLD, not-yet-unregistered SW as the controller,
    // making this look like an "already controlled" tab even on a visit
    // that should have had none. Every one of those reads then forced a
    // real window.location.reload() once the actually-new SW took over a
    // few moments later — on mobile, where that race is most likely to
    // lose, this is what showed up as "the page shakes and reloads
    // itself" mid-use. Awaiting the clear first closes the race: by the
    // time hadController is captured, the old registration is
    // genuinely gone.
    await assetsClearedPromise;
    // Track whether this tab already had a controlling SW before this
    // registration — only a change AFTER that point is a genuine update
    // (an already-open tab getting taken over by a newer deploy). The
    // very first claim (uncontrolled -> controlled, which happens on
    // every load here since clearOldAssets() above just unregistered
    // everything) is not an update and must not trigger a reload.
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("/sw.js")
      .then(reg => {
        // Check for updates immediately on load
        reg.update().catch(() => {});
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "installed") {
              // New SW ready — force activate immediately (skip waiting)
              worker.postMessage({ type: "SKIP_WAITING" });
              window.dispatchEvent(new CustomEvent("sw-update-available"));
            }
          });
        });
      })
      .catch(() => {});
    // Reload ONLY when a new SW takes over a tab that was already
    // controlled — was previously unconditional, which combined with
    // clearOldAssets() unregistering on every load meant essentially
    // every page load force-reloaded itself once, right in the middle
    // of whatever was rendering.
    // At most one automatic reload a minute, so a service worker that keeps
    // changing can never put the page in a reload loop.
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) {
        const key = "posmoz_sw_reload_at";
        const last = Number(sessionStorage.getItem(key) || 0);
        if (Date.now() - last > 60000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      }
      hadController = true;
    });
  });
}

// ── Desktop notification permission (on first user interaction) ───
if ("Notification" in window && Notification.permission === "default") {
  document.addEventListener("click", () => {
    Notification.requestPermission().catch(() => {});
  }, { once: true });
}

// ── Render ────────────────────────────────────────────────────────
// Route /report/:token → SharedReportPage (public, no login)
// All other paths → normal App
const path = window.location.pathname;

// ── Preload hints for faster navigation ──────────────────────────

// Prefetch firebase-auth on all pages (always needed after login)
// Use requestIdleCallback to not block initial render
if ('requestIdleCallback' in window) {
  requestIdleCallback(() => {
    // Preconnect to Firebase
    ['https://firestore.googleapis.com',
     'https://identitytoolkit.googleapis.com',
     'https://securetoken.googleapis.com'].forEach(url => {
      const l = document.createElement('link');
      l.rel = 'preconnect';
      l.href = url;
      document.head.appendChild(l);
    });
  }, { timeout: 2000 });
}

// Certificate verify page
if (path.startsWith("/verify/")) {
  import("./CertificatePage.jsx").then(({ CertVerifyPage }) => {
    createRoot(document.getElementById("root")).render(
      <StrictMode><CertVerifyPage /></StrictMode>
    );
  });
} else {
// /product, /solutions and /how-it-works were separate English-only pages that
// repeated the home page's sections with older wording, so the two said
// different things. They now open the matching section of the home page,
// which is bilingual and kept current. Old links and bookmarks still work.
// Since 22 Dec 2026 Features, How it works and Where we are are pages again (the
// owner's ask): the same bilingual sections as the home page, each on its own page.
const SECTION_REDIRECTS = {
  "/product":      "/features",
  "/solutions":    "/where-we-are",
};
const SECTION_PAGES = { "/features": "features", "/how-it-works": "how", "/where-we-are": "where" };
if (SECTION_REDIRECTS[path]) {
  window.location.replace(SECTION_REDIRECTS[path]);
}
const STANDALONE_ROUTES = {
  "/pricing":     () => import("./PricingPageLP.jsx"),
  "/faq":         () => import("./FAQPage.jsx"),
};

// Known app paths that should load App.jsx normally
const APP_PATHS = new Set(["/", "/auth", "/app", "/dashboard", "/billing", "/invite"]);
// Unknown path = 404
const isKnownPath = path === "/" ||
  path.startsWith("/report/") ||
  Object.keys(STANDALONE_ROUTES).includes(path) ||
  Boolean(SECTION_PAGES[path]) ||
  Boolean(SECTION_REDIRECTS[path]) ||
  APP_PATHS.has(path) ||
  path === "" ||
  // Auth path variants
  path.startsWith("/auth");


const standaloneLoader = STANDALONE_ROUTES[path];

// "/" was always routed to the full App.jsx below, which statically
// imports ~40 feature modules at module scope (HRPanel, AICoach,
// NotificationsHub, Billing, EnterpriseAdminTools, postureEngine,
// SecurityCenter, HelpCenter, ...) — none of which a first-time,
// logged-out marketing visitor needs. Every anonymous hit on "/" was
// downloading almost the entire authenticated-app bundle just to render
// the landing page, which is the actual cause of the "heavy/laggy"
// landing page: dozens of extra chunks (hr, ai-coach, ai-engine,
// notifications, onboarding, billing, enterprise, pdf-engine, demo,
// firebase-messaging, firebase-firestore, posture-engine, jspdf, ...)
// fetched and parsed before a single pixel of marketing copy painted.
// LandingPageV7 is already fully standalone (no required props, and its
// own navTo() already falls back to a real page navigation when it
// isn't mounted inside the SPA), exactly like the other marketing pages
// below. App.jsx itself already uses this same flag to decide whether a
// visitor is "returning" (skip straight to the login form) — reusing it
// here means a returning/likely-logged-in user still gets the full App
// as before, while the common case (new or logged-out visitor) gets only
// the landing + framer-motion chunks instead of the whole app.
const isReturningVisitor = (() => {
  try { return localStorage.getItem("posmoz_was_logged") === "1"; } catch { return false; }
})();
// A hash that names an app page ("/#demo", "/#auth") needs the App: the
// standalone landing cannot show it, and "/#demo" used to be answered with the
// landing page, which left the demo with no way in. Hashes that are sections of
// the landing page itself still get the light standalone build.
const LANDING_HASHES = new Set(["", "landing", "features", "casestudies", "how", "faq", "pricing", "schools"]);
const rootHash = (window.location.hash || "").replace(/^#\/?/, "");
// Links from Firebase emails (?mode=resetPassword&oobCode=...) and family
// invites are handled inside the App; the standalone landing ignored them, so a
// password-reset link opened the home page instead of the reset form.
const hasAppQuery = /[?&](oobCode|family_invite)=/.test(window.location.search);
const isRootLanding = path === "/" && !isReturningVisitor && !hasAppQuery && LANDING_HASHES.has(rootHash);

// If a top-level entry chunk resolves but its default export is missing
// (stale CDN chunk after a new deploy — same class of bug as the
// vite:preloadError case above, just caught one step later since the
// fetch itself succeeded), force one guarded reload instead of calling
// createRoot().render(<undefined/>), which is what threw the minified
// React error #306 in production.
// An arrow const rather than a function declaration: this sits inside an
// `else` block, where a hoisted declaration is a portability wart. Every
// call site is below this line and inside an async .then(), so nothing
// depended on the hoisting.
const reloadOnceForStaleChunk = () => {
  const key = "posmoz_stale_entry_reload";
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, "1");
    window.location.reload();
    return true;
  }
  return false;
};

if (!isKnownPath) {
  // Unknown path → render 404
  import("./ErrorPage.jsx").then(({ NotFound }) => {
    const lang = (() => { try { return localStorage.getItem("lang") || "en"; } catch { return "en"; } })();
    const root = document.getElementById("root");
    if (!root) return;
    createRoot(root).render(
      <StrictMode>
        <NotFound lang={lang} onHome={() => { window.location.href = "/"; }} />
      </StrictMode>
    );
  });
} else if (path.startsWith("/report/")) {
  import("./SharedReportPage.jsx").then(({ default: SharedReportPage }) => {
    if (!SharedReportPage) { if (reloadOnceForStaleChunk()) return; }
    createRoot(document.getElementById("root")).render(
      <StrictMode><ErrorBoundary><SharedReportPage /></ErrorBoundary></StrictMode>
    );
  });
} else if (standaloneLoader) {
  standaloneLoader().then(({ default: Page }) => {
    if (!Page) { if (reloadOnceForStaleChunk()) return; }
    createRoot(document.getElementById("root")).render(
      <StrictMode><ErrorBoundary><Page /></ErrorBoundary></StrictMode>
    );
  });
} else if (SECTION_PAGES[path]) {
  import("./LandingPageV7.jsx").then(({ default: Page }) => {
    if (!Page) { if (reloadOnceForStaleChunk()) return; }
    createRoot(document.getElementById("root")).render(
      <StrictMode><ErrorBoundary><Page section={SECTION_PAGES[path]} /></ErrorBoundary></StrictMode>
    );
  });
} else if (isRootLanding) {
  import("./LandingPageV7.jsx").then(({ default: Page }) => {
    if (!Page) { if (reloadOnceForStaleChunk()) return; }
    createRoot(document.getElementById("root")).render(
      <StrictMode><ErrorBoundary><Page /></ErrorBoundary></StrictMode>
    );
  });
} else {
  import("./App.jsx").then(({ default: App }) => {
    if (!App) { if (reloadOnceForStaleChunk()) return; }
    createRoot(document.getElementById("root")).render(
      <StrictMode>
        <ErrorBoundary>
          <Suspense fallback={
            <div style={{ position:"fixed", inset:0, display:"flex", alignItems:"center",
              justifyContent:"center", background:"#030b14", color:"#64748b", fontSize:14 }}>
              Loading…
            </div>
          }>
            <App />
            <SideCheckHost />
          </Suspense>
        </ErrorBoundary>
      </StrictMode>
    );
  });
}
}

// ── PostHog Product Analytics ─────────────────────────────────────
// Install: npm install posthog-js
// Set VITE_POSTHOG_KEY in .env.local
// GATED ON COOKIE CONSENT: previously this ran unconditionally on every
// page load regardless of what the user chose in the cookie banner
// (LegalCompliance.jsx) — the banner stored a choice nobody read. Now it
// only starts after the user has actually opted into analytics, and starts
// immediately (no reload needed) if they accept later via the banner.
const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY;
let _posthogStarted = false;
if (POSTHOG_KEY && typeof window !== "undefined") {
  const initPostHog = () => {
    if (_posthogStarted) return;
    _posthogStarted = true;
    import("posthog-js").then(({ default: posthog }) => {
      posthog.init(POSTHOG_KEY, {
        api_host:          import.meta.env.VITE_POSTHOG_HOST || "https://app.posthog.com",
        capture_pageview:  true,
        capture_pageleave: true,
        autocapture:       false,   // manual capture for GDPR
        persistence:       "localStorage",
        session_recording: { maskAllInputs: true, maskTextSelector: "input, .sensitive" },
        loaded: (ph) => { if (import.meta.env.DEV) ph.opt_out_capturing(); },
      });
      window._posthog = posthog;
    }).catch(() => {});
  };
  const startIfConsented = () => {
    import("./LegalCompliance.jsx").then(({ hasAnalyticsConsent }) => {
      // Withdrawn later from Settings: stop sending at once, not on next load.
      if (!hasAnalyticsConsent()) { try { window._posthog?.opt_out_capturing(); } catch {} return; }
      if (_posthogStarted) { try { window._posthog?.opt_in_capturing(); } catch {} return; }
      if ("requestIdleCallback" in window) {
        requestIdleCallback(initPostHog, { timeout: 3000 });
      } else {
        setTimeout(initPostHog, 2000);
      }
    }).catch(() => {});
  };
  startIfConsented();
  window.addEventListener("posmoz-consent-updated", startIfConsented);
}

// Usage helper — call from any component:
// window._posthog?.capture("session_started", { mode: "laptop", plan: "pro" });
// window._posthog?.identify(uid, { email, plan });

// ── Crisp In-App Chat Support ──────────────────────────────────────
// Crisp is GDPR-compliant, supports Arabic RTL, and has a generous free tier
// Set VITE_CRISP_WEBSITE_ID in .env.local to activate
const CRISP_ID = import.meta.env.VITE_CRISP_WEBSITE_ID;
if (CRISP_ID && typeof window !== "undefined") {
  window.$crisp = [];
  window.CRISP_WEBSITE_ID = CRISP_ID;
  const d = document;
  const s = d.createElement("script");
  s.src = "https://client.crisp.chat/l.js";
  s.async = true;
  d.getElementsByTagName("head")[0].appendChild(s);

  // Helper to identify user when logged in (call from App.jsx after auth)
  window._crispIdentify = (user) => {
    if (!window.$crisp || !user) return;
    window.$crisp.push(["set", "user:email",    [user.email]]);
    window.$crisp.push(["set", "user:nickname",  [user.name || user.email]]);
    window.$crisp.push(["set", "session:data",  [[
      ["plan",      user.plan || "starter"],
      ["org",       user.orgName || ""],
      ["avg_score", user.avgScore || 0],
      ["streak",    user.streak || 0],
    ]]]);
  };
}

// ── Cookie consent banner ─────────────────────────────────────────
// The banner existed and analytics above waits for its answer, but nothing ever
// rendered it, so the question was never asked. It gets its own root so every
// entry point (landing, app, standalone pages, shared reports) shows it once.
// Not inside an iframe: the embed widget runs on other people's sites.
if (typeof window !== "undefined" && window.self === window.top) {
  import("./LegalCompliance.jsx").then(({ CookieConsent }) => {
    if (!CookieConsent || document.getElementById("cookie-consent-root")) return;
    const el = document.createElement("div");
    el.id = "cookie-consent-root";
    document.body.appendChild(el);
    createRoot(el).render(<CookieConsent />);
  }).catch(() => {});
}
