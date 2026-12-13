# Live posture pipeline — technical map

Written 2026-12-12 with the `fix/core-detection` changes (PR #33). It describes what the
code does today, file by file, and where each problem found in the audit came from. It is
not a validation document: nothing here is evidence of clinical accuracy.

## 1. One frame, end to end

```
camera (getUserMedia, App.jsx startCamera)
  │  raw, unmirrored frames; the <video> is mirrored with CSS only
  ▼
runLoop (App.jsx, requestAnimationFrame)
  │  throttle: analysisRate.js (posture changes over seconds)
  │          + frameBudget.js (keeps main-thread inference under ~40 % of the thread)
  ▼
visionClient.js ── MediaPipe tasks-vision 0.10.14, pose_landmarker_full, VIDEO mode,
  │                monotonic timestamps; main thread by default, worker = experiment
  │                warmUp(): one inference on load so the first live frame doesn't stall
  ▼
liveEnhancer.js ── FaceLandmarker (shared task, created and warmed at load):
  │                iris distance (distanceGate.js), 3-D head pitch / roll / yaw,
  │                card-checked pitch gain, camera drift (cameraDrift.js), scene check
  │                (setupCheck.js), optional RTMW-x refinement (rtmwPolicy.js, WebGPU only),
  │                stable posture state (postureState.js: hysteresis + dwell)
  ▼
postureEngine.js analyzeMP ── frame-quality gate (no_body, body_cropped, too_close,
  │                too_far, reclined) → per-metric analyzers, each with angle, score,
  │                severity, confidence and a debounced `reliable` flag → weighted
  │                score with severity caps → alerts sorted by score cost
  ▼
liveMeasurements.js / measurementContract.js ── one set of signed numbers in one frame
  │                and sign convention, for display, saving and research recording
  ▼
scoreV2.js (behind `scorev2`) ── ISO 11226-style exposure zones
  ▼
deviationTracker.js ── per metric, from frame timestamps: brief / temporary / sustained /
  │                recovered / lost; unreliable frames and camera movement pause the clock
  ▼
regionScores.js ── head & neck, shoulders, trunk, pelvis (indicator); insufficient data
  │                instead of a number; what this camera view can and cannot measure
  ▼
UI ── analysis state (throttled), overlay (drawFront + overlayMotion.js easing),
      calibration chip (calibrationState.js), region panel,
      status pill (monitoringState.js), metric rows (reliable / learning / no view),
      alerts (dwell + severity cooldown + per-cause backoff + one channel per event),
      sessionRecorder.js (research mode)
```

Calibration feeds the same loop through one `calib` object:

| Source | File | What it sets |
|---|---|---|
| Printed AprilTag card, in the hand | cardDetector.js, cardCalibration.js, cardSession.js | camera focal length (Zhang planar), camera pitch from the flat card |
| Card held on the face | faceCard.js | personal iris size in mm, head-pitch gain check (`head_check.pitch`) |
| Neutral sitting capture | calibrationCore.js | neutral head pose, neutral shoulder/neck geometry |
| Later sessions | setupCheck.js, cameraDrift.js | `camera_mismatch` when the place or the screen angle changed |

## 2. Coordinate conventions

All landmarks arrive in the **raw camera frame**: the subject's left side is at the
higher image x. The mirror is display-only. Every signed number on the contract follows
`measurementContract.js`:

| Quantity | + means |
|---|---|
| head flexion | chin down |
| head roll | head tilted toward the subject's right shoulder |
| head yaw (contract) | face turned toward the subject's right |
| spine lean (engine `signed`) | trunk leaning to the subject's right |
| shoulder level (engine `signed`) | right shoulder lower |

MediaPipe's face-geometry yaw has the opposite sign to the contract; it is converted in
one place, `faceAnglesToContract()`. The engine's own 2-D yaw estimate (`estimateHeadYaw`)
is + toward the subject's **left**, and its alert text and export now say so. Each
direction has a synthetic-pose test (`postureEngine.accuracy.mjs`,
`measurementContract.test.mjs`).

## 3. Problems found and their causes

| Symptom (as reported) | Cause in the code | Fix |
|---|---|---|
| The app freezes as soon as a session starts | The FaceLandmarker loaded lazily on the first live frame, and both models compiled their GPU shaders on their first inference, on the main thread | Face model created at load; one warm-up inference per model (visionClient.js) |
| The model "hangs" on weak laptops | Main-thread inference at a fixed rate saturated the thread | frameBudget.js stretches the interval from the measured cost |
| Skeleton jumps and draws lines to hidden hips | Overlay drawn only on analysed frames; `visibility` dropped when landmarks were copied | overlayMotion.js eases between analyses; visibility kept |
| An old skeleton stays on screen | Nothing cleared the overlay when analyses stopped | Skeleton removed after 1 s without a fresh analysis |
| "Live" shown while nobody is measured | The status pill read only the camera status | monitoringState.js: one state from all page flags |
| Head readings wrong / calibration not used | 3-D head pitch was opt-in; the card's pitch check was measured but never applied | 3-D pitch on for calibrated users; card gain applied when the check is strong (|r| ≥ 0.9, gain 0.5–2) |
| Neck "yellow" too late | Head-pitch bands at 30/40° | Bands at 15/20/25° after RULA neck scores and ISO 11226 / EN 1005-4 (flexion > 25° not recommended) |
| "Turned right" when the user turned left | Yaw sign read the wrong way in the alert text; face-model yaw exported in MediaPipe's sign | Fixed in engine text, Arabic text, export and contract |
| Every deploy would fail | `mediapipe==0.10.14` removed from PyPI | Pinned 0.10.21 in backend and api requirements |

## 4. What was checked and left as it is

* **Pose model.** MediaPipe pose_landmarker_full stays the primary model (the repository
  rule and the validation data depend on it). RTMW-x loads only with WebGPU and a fast
  connection, and the bench replay showed no measured gain, so its policy is unchanged.
* **Forward head from the iris.** Iris-based distance is about ±2 cm, against 3 / 7 cm
  thresholds, so it stays out of the score.
* **Feedback engine.** Alerts already require a dwell, use a severity-aware cooldown,
  back off per cause, take the cause the score is paying most for, and send each event
  through one channel (notification, voice or beep). Frames without a score never alert.
* **Privacy.** All inference runs in the browser; no frame is sent anywhere.

## 5. Known limits

* Nothing here has been compared against a reference measurement on real users in this
  round; the synthetic-pose and replay tests check signs, bands and plumbing only.
* The new bands and the card gain need a check on Mohamed's laptop before merging.
* The worker path, adaptive rate and RTMW remain experiments.
