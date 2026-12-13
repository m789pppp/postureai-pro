# Corvus Posture AI — implementation status

Last updated 2026-12-13. Branch `feat/live-engine-completion` (on top of PR #33, merged to
`main` and live in production on 2026-12-13).

This file tracks the "Complete real-time live posture monitoring engine overhaul" master
prompt (thread message of 2026-12-12) against what the code actually does. A line is
**COMPLETED AND VERIFIED** only when the code is wired into the live page and a test that
was run exercises it. Nothing here has been tested with a real camera or a real person,
so "verified" means verified by unit, integration and synthetic-subject tests, not by use.

## How to resume

1. Read this file, then `docs/LIVE_PIPELINE.md` for the frame-by-frame map.
2. Start from the first item under "Remaining work".
3. After each change run, from `frontend/`: `npm run test:posture test:measure test:precision
   test:validation test:clinical test:findings test:opensim test:claims`, `npm run build`,
   `npm run lint`, and `npm run test:guard` from the repo root.

## Original requirements (summary of the 18 sections)

1. Audit the codebase and map the system. 2. Modular pipeline: camera → pose → quality →
coordinates → calibration → temporal filtering → features → monitoring → deviation →
stability → confidence-aware score → feedback → dashboard → session analytics.
3. Real-time video processing (mode, timestamps, async, no stale frames, lifecycle).
4. Continuous posture monitoring of head/neck, shoulders, trunk, pelvis, sitting and
standing, with a measurement capability system. 5. Anatomical coordinate system and
direction detection, signed angles, validated on synthetic poses. 6. Camera and subject
calibration with a 7-state machine, reset, quality validation. 7. Temporal analysis
(filtering, duration, brief/temporary/sustained, recovery, camera vs subject movement).
8. Deterministic, explainable, confidence-aware scoring by region, insufficient data
instead of guesses. 9. Feedback engine (prioritised, cooldowns, non-alarming).
10. Live page UX. 11. Live monitoring state machine (12 states). 12. Performance.
13. Model evaluation. 14. Scientific validity, no clinical claims. 15. Privacy.
16. Tests (unit, integration, edge cases, lint, type check, build). 17. Phases.
18. Final report.

## Checklist

### COMPLETED AND VERIFIED

| Requirement | Where | Verified by |
|---|---|---|
| Technical map of the system and root causes | `docs/LIVE_PIPELINE.md` | review of code paths cited there |
| VIDEO mode, monotonic `performance.now()` timestamps, pending results from the worker handled | `visionClient.js`, `App.jsx` runLoop | `visionClient.test.mjs` |
| No freeze at start: both models loaded and warmed before the session | `visionClient.js` `warmUp`, `createMainThreadFace` | `liveEnhancer.head.test.mjs`, `visionClient.test.mjs` |
| UI stays responsive: analysis spaced from its measured cost | `frameBudget.js` | `frameBudget.test.mjs` |
| Skeleton: smooth, hidden points skipped, removed when stale (>1 s) | `overlayMotion.js`, `App.jsx` `paintOverlay` | `overlayMotion.test.mjs` |
| Signed directions: head up/down, roll, turn left/right, trunk side lean, shoulder level | `measurementContract.js`, `postureEngine.js` | `measurementContract.test.mjs`, `postureEngine.accuracy.mjs` (128 checks) |
| Head-turn alert names the correct side (English and Arabic) | `postureEngine.js`, `App.jsx` `msgArFor` | `postureEngine.accuracy.mjs` left/right checks |
| Card (AprilTag) head-pitch gain applied to readings and score | `liveEnhancer.js` | `liveEnhancer.head.test.mjs` |
| Neck bands 15/20/25° (RULA, ISO 11226 / EN 1005-4) | `postureEngine.js`, `scoreV2.js` | `postureEngine.accuracy.mjs`, `scoreV2.test.mjs` |
| Calibration state machine (7 states) shown on the live page; "Personalised" only when the calibration fits | `calibrationState.js`, `SmartCalibration.jsx` `onStepChange`, `App.jsx` | `calibrationState.test.mjs` |
| Calibration reset (two taps, clears baseline and setup signature on this device) | `App.jsx`, `cameraDrift.js` `clearReferenceSignature` | build; logic is three state setters |
| Temporal deviation analysis: brief / temporary / sustained / recovered / lost, from frame timestamps; unreliable frames and camera movement pause the clock | `deviationTracker.js`, wired in `App.jsx` runLoop | `deviationTracker.test.mjs`, `liveChain.test.mjs` |
| Feedback: "returning toward your baseline" after a lasting deviation; "held for over a minute" per cause, with cooldowns, never on top of a fresh correction | `App.jsx` runLoop | `deviationTracker.test.mjs` (events), build |
| Region scores with insufficient data instead of numbers; measurable vs not measurable from this view; pelvis as indicator only | `regionScores.js`, live page "By region" panel | `regionScores.test.mjs`, `liveChain.test.mjs` |
| Live monitoring state (12 states) drives the status pill; an unreliable frame never shows as an alert | `monitoringState.js`, `App.jsx` | `monitoringState.test.mjs`, `liveChain.test.mjs` |
| Session analytics: seconds each deviation lasted, saved with the session | `App.jsx` `devSummaryForSave` → `deviation_summary` | build; Firestore rule for `/sessions` allows owner writes |
| No clinical claims in user text | `claims.test.mjs` | `npm run test:claims` |
| Camera frames never leave the device | `ALLOW_FRAME_UPLOAD = false` | `claims.test.mjs` guard |
| Deploys work again (`mediapipe==0.10.21`) | `backend/requirements.txt`, `api/requirements.txt` | Vercel preview and production READY |

### PARTIALLY IMPLEMENTED

| Requirement | What exists | What is missing |
|---|---|---|
| "No reliable scoring before calibration" | Uncalibrated scores are labelled "Estimate" and the calibration chip asks for calibration | Scoring is not blocked: free users without the card would get nothing. Decided to label rather than block |
| Live monitoring state transitions | One deterministic state derived from the page's flags | Not an event-driven machine that rejects invalid transitions; duplicate camera/model guards are the existing ones, not re-tested |
| Scoring rebuild (§8) | Engine score with confidence weights, severity caps, hysteresis; region breakdown; ISO 11226 score v2 | Score v2 still behind `?exp=scorev2`; region scores explain the overall score but do not replace it |
| Camera positioning guidance | Wizard framing checks, live distance chip, quality badges | Not re-checked on a device in this round |
| Performance (§12) | Frame budget, warm-up, worker option, OffscreenCanvas not used | No measurement on real hardware in this round |
| Pelvis (§4) | Hip-line indicator when both hips are visible | No pelvic tilt (needs a side view); no score or alert by design |
| Live page UX (§10) | Status pill, calibration chip, region panel, held-deviation lines | No visual check on phone sizes; dashboard pages outside the live page untouched |
| Integration tests (§16) | `liveChain.test.mjs` (engine → tracker → regions → state); Playwright smoke in CI | No browser test with a fake camera stream |

### NOT IMPLEMENTED

| Requirement | Reason |
|---|---|
| Standing-posture mode | The app supports one desk (laptop) mode; side and standing modes were removed earlier. Adding it needs new thresholds and a validation plan |
| Kalman filter | Not justified: landmark EMA with jitter rejection plus 1-Euro on head angles already damp noise; no measured jitter problem left that a Kalman filter would fix |
| Type checking | The frontend is JavaScript; `npm run typecheck` is a no-op (`tsc ... || true`, no tsconfig) |
| Calibration synced across devices | `firestore.rules` has no rule for `/calibrations/{uid}`, so `saveCalibration` has always been refused and calibration lives in this browser's storage only. Opening it means storing iris size and head-pose baselines in the cloud: a data-protection decision for the owner |

## Files changed in this round

New: `frontend/src/features/analysis/calibrationState.js`, `deviationTracker.js`,
`regionScores.js` and their tests, `liveChain.test.mjs`, this file.
Changed: `frontend/src/App.jsx`, `frontend/src/SmartCalibration.jsx`,
`frontend/src/features/analysis/cameraDrift.js`, `frontend/package.json`.

## Test results (this round, run in the cloud container)

`test:posture` pass, `test:measure` pass, `test:precision` 131 pass / 0 fail,
`test:validation` pass, `test:clinical` pass, `test:findings` pass, `test:opensim` pass,
`test:claims` pass, `test:guard` pass, `npm run build` pass, `npm run lint` 0 errors
(56 warnings, all pre-existing).

## Remaining work

1. Try the live page with a real camera: status pill states, calibration chip, region
   panel, recovery message, skeleton removal when leaving the frame.
2. Decide on cross-device calibration storage (owner decision, see above).
3. Record the 5-person bench before turning score v2 on for everyone.
4. Standing mode, if wanted, as its own feature with its own thresholds.
