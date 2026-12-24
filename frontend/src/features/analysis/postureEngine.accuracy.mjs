/**
 * Posture engine — accuracy, precision and invariance measurement.
 *
 *   node src/features/analysis/postureEngine.accuracy.mjs
 *   node src/features/analysis/postureEngine.accuracy.mjs --verbose
 *
 * postureEngine.selftest.mjs checks invariants: that a score moves the right
 * way, that nothing returns NaN, that the weights sum to one. Those are real
 * tests and they caught real bugs. This file asks the different and harder
 * question — is the number CORRECT — by posing a synthetic subject at known
 * angles (syntheticSubject.mjs) and comparing what the engine reports.
 *
 * Three properties, which are genuinely different things:
 *
 *   ACCURACY   bias and error against the true value. "Says 8cm when it is 8cm."
 *   PRECISION  spread of repeated readings of the SAME pose under landmark
 *              noise. Users notice jitter immediately and bias never.
 *   INVARIANCE how far a reading drifts when something that should not matter
 *              changes — seating distance, body size, camera height. This is
 *              where posture systems usually fail and where this engine's worst
 *              bugs lived.
 *
 * A fourth section, RESPONSE, checks that each posture defect actually costs
 * points. A metric that is measured, displayed and weighted but moves the score
 * by two points is not doing its job, and that was true of the entire sagittal
 * plane — forward head, slouching, rounded shoulders — which is the actual
 * epidemiology of desk work.
 *
 * Scope, stated honestly: this measures the engine's geometry against a
 * rigid-body model with no MediaPipe estimation error and no soft tissue. It is
 * a necessary condition for accuracy, not a sufficient one, and it is not a
 * clinical validation. What it proves is that the arithmetic is right; whether
 * the thresholds are clinically meaningful is a separate question this cannot
 * answer.
 */

import { analyzeMP, resetProportions } from "./postureEngine.js";
import { renderSubject, jitter, mulberry32, DEFAULT_BODY } from "./syntheticSubject.mjs";

const VERBOSE = process.argv.includes("--verbose");
const W = 1280, H = 720;

let pass = 0, fail = 0;
const failures = [];
const check = (name, ok, detail) => {
  if (ok) { pass++; if (VERBOSE) console.log(`  ok    ${name}${detail ? " — " + detail : ""}`); }
  else { fail++; failures.push(`${name} — ${detail}`); console.log(`  FAIL  ${name} — ${detail}`); }
};
const fmt = n => (n === null || n === undefined || Number.isNaN(n)) ? "n/a" : (Math.round(n * 100) / 100).toFixed(2);

/**
 * buildAlerts() now requires a condition to hold for ALERT_DWELL_MS of real
 * elapsed time before it surfaces (postureEngine.js) — a real accuracy fix:
 * a real-camera run showed 88-100% false-positive "alerts" during correct,
 * still-sitting phases, fired off single noisy frames. This harness runs
 * settle/hold as a tight synchronous loop with no actual delay between
 * frames, so it needs a fake, monotonically-advancing clock to simulate a
 * realistic frame rate — analyzeMP.__testNowMs, read by analyzeMP in place
 * of Date.now() only when set. Scoped to read()/readRaw()/readNoisy() only,
 * and cleared afterward so it can't leak into the drift/fatigue tests
 * further down, which exercise real elapsed-time behaviour directly.
 */
let _fakeNowMs = null;
const _tick = (stepMs = 50) => { // ~20fps, matching this file's own analysis-rate comments
  _fakeNowMs += stepMs;
  analyzeMP.__testNowMs = _fakeNowMs;
};
const _startFakeClock = () => { _fakeNowMs = Date.now(); analyzeMP.__testNowMs = _fakeNowMs; };
const _stopFakeClock = () => { _fakeNowMs = null; analyzeMP.__testNowMs = null; };

/**
 * Settle at neutral, then adopt the test pose.
 *
 * Several metrics learn the user's own neutral from their first seconds
 * (shoulder elevation, trunk rotation, torso flexion, forward head) because
 * they are ratios of that person's skeleton and no population constant works.
 * Reading them from a single static pose measures the warm-up, not the metric —
 * they would learn the TEST pose as neutral and report zero. Every reading here
 * therefore establishes a real neutral first, which is also what a user does.
 */
function read(pose = {}, { body = {}, camera = {}, settle = 120, hold = 40, noisePx = 0, seed = 1 } = {}) {
  resetProportions();
  _startFakeClock();
  const rng = mulberry32(seed);
  const frame = (p) => {
    let lms = renderSubject(p, body, camera);
    if (noisePx > 0) lms = jitter(lms, noisePx, camera, rng);
    _tick();
    return analyzeMP(lms, W, H, "front");
  };
  let r = null;
  for (let i = 0; i < settle; i++) r = frame({});
  for (let i = 0; i < hold; i++) r = frame(pose);
  _stopFakeClock();
  return r;
}

/** Like read(), but lets a test corrupt the landmarks before the engine sees them. */
function readRaw(pose = {}, corrupt = (l) => l, { settle = 130, hold = 50 } = {}) {
  resetProportions();
  _startFakeClock();
  let r = null;
  const frame = (p) => { _tick(); r = analyzeMP(corrupt(renderSubject(p, {}, {})), W, H, "front"); };
  for (let i = 0; i < settle; i++) frame({});
  for (let i = 0; i < hold; i++) frame(pose);
  _stopFakeClock();
  return r;
}

/** Like read(), but with a chosen depth-noise multiplier. */
function readNoisy(pose = {}, zSigmaMult = 3, { settle = 130, hold = 50, seed = 5 } = {}) {
  resetProportions();
  _startFakeClock();
  const rng = mulberry32(seed);
  let r = null;
  const frame = (p) => {
    _tick();
    r = analyzeMP(jitter(renderSubject(p, {}, {}), 1.5, {}, rng, { zSigmaMult }), W, H, "front");
  };
  for (let i = 0; i < settle; i++) frame({});
  for (let i = 0; i < hold; i++) frame(pose);
  _stopFakeClock();
  return r;
}

/**
 * Four analyzers need the hip landmarks: torso flexion, trunk rotation, spine
 * lean, and shoulder protraction. At the 50-100cm the app asks users to sit at,
 * the hips sit a full frame-height below the bottom edge and MediaPipe cannot
 * see them — measured in this fixture, they do not enter frame until ~130cm.
 *
 * That splits every question about those metrics in two, and the two need
 * different cameras:
 *
 *   HIPS_IN_SHOT   does the maths work, given the landmarks it needs
 *   the default    does the metric work for someone sitting at a laptop
 *
 * Tests using HIPS_IN_SHOT answer the first. The framing group at the end of
 * this file answers the second, and the answer there is currently no — which
 * is a finding about the product, not a test to be made green.
 */
const HIPS_IN_SHOT = { camera: { distCm: 140 } };

const val = (r, k) => r?.metrics?.[k]?.value;
const metric = (r, k) => r?.metrics?.[k];
const THR_SHRUG_OK = 3;   // THR.SHOULDER_ELEV.ok in postureEngine.js
const stats = (xs) => {
  const c = xs.filter(Number.isFinite);
  if (!c.length) return { n: 0, mean: NaN, sd: NaN, min: NaN, max: NaN };
  const mean = c.reduce((a, b) => a + b, 0) / c.length;
  return { n: c.length, mean, sd: Math.sqrt(c.reduce((a, b) => a + (b - mean) ** 2, 0) / c.length),
           min: Math.min(...c), max: Math.max(...c) };
};

console.log("\n══ Posture engine — accuracy, precision, invariance ══\n");

// ═══════════════════════════════════════════════════════════════════
console.log("ACCURACY — reported vs known truth");

{
  // Forward head displacement. The headline measurement, because forward head
  // posture is the single most common desk complaint and the engine was until
  // recently almost blind to it: from a front camera the movement is along the
  // camera axis and barely changes any x or y. It is now recovered from the
  // apparent size of the head against the shoulders.
  const truths = [0, 3, 5, 8, 12];
  const errs = [];
  if (VERBOSE) console.log("\n  Forward head");
  for (const t of truths) {
    const got = val(read({ forwardHeadCm: t }), "fhp_index");
    const e = got - t;
    if (t > 0) errs.push(e);
    if (VERBOSE) console.log(`    true ${String(t).padStart(2)}cm  ->  read ${fmt(got)}cm   err ${fmt(e)}cm`);
  }
  const s = stats(errs);
  const rms = Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / errs.length);
  check("Forward head: bias within ±2.5cm", Math.abs(s.mean) <= 2.5, `bias ${fmt(s.mean)}cm, rms ${fmt(rms)}cm`);
  check("Forward head: RMS error within 2.5cm", rms <= 2.5, `rms ${fmt(rms)}cm`);
}

{
  // Lateral lean — the one plane a front camera sees directly, so this should
  // be the most accurate metric in the engine and is the control for the rest.
  const truths = [0, 5, 10, 15, 20, 25];
  const errs = [];
  if (VERBOSE) console.log("\n  Lateral lean");
  for (const t of truths) {
    const got = val(read({ lateralLeanDeg: t }, HIPS_IN_SHOT), "spine_lean");
    errs.push(got - t);
    if (VERBOSE) console.log(`    true ${String(t).padStart(2)}°  ->  read ${fmt(got)}°   err ${fmt(got - t)}°`);
  }
  const rms = Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / errs.length);
  check("Lateral lean: RMS error within 2°", rms <= 2, `rms ${fmt(rms)}°`);
}

{
  // Trunk rotation. Measured against the hip line, so it is invariant to
  // everything the head does — it used to use the eye separation as its ruler
  // and consequently reported a 33° twist for a pure forward lean.
  const truths = [0, 10, 20, 30, 40];
  const errs = [];
  if (VERBOSE) console.log("\n  Trunk rotation");
  for (const t of truths) {
    const got = val(read({ trunkRotDeg: t }, HIPS_IN_SHOT), "trunk_rotation");
    errs.push(got - t);
    if (VERBOSE) console.log(`    true ${String(t).padStart(2)}°  ->  read ${fmt(got)}°   err ${fmt(got - t)}°`);
  }
  const rms = Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / errs.length);
  check("Trunk rotation: RMS error within 5°", rms <= 5, `rms ${fmt(rms)}°`);
}

{
  // Head yaw. This used to be the weakest metric in the engine and the
  // assertions here said so — a "bounded over-read" of up to 1.6x, asserted
  // as a gain rather than an accuracy, because that was what it honestly was.
  //
  // The old estimator inferred the angle from how far the nose sat off the eye
  // midline, scaled by a population constant for the nose's lever arm. That
  // constant could not be learned per user: at neutral the nose offset is zero
  // whatever the constant is, so there was no signal. It also assumed an
  // orthographic projection, so it over-read more the closer the user sat.
  //
  // It now reads the eye pair's DEPTH difference instead. Turning the head
  // moves one outer eye corner toward the camera and the other away, so
  // tan(theta) = dz/dx straight from the landmarks — no nose, no anatomical
  // constant, and the eye span cancels. Asserted as accuracy now, because it
  // is accuracy.
  const truths = [10, 20, 30, 40];
  const errs = [];
  if (VERBOSE) console.log("\n  Head yaw");
  for (const t of truths) {
    const got = val(read({ headYawDeg: t }), "head_yaw");
    errs.push(Math.abs(got - t));
    if (VERBOSE) console.log(`    true ${String(t).padStart(2)}°  ->  read ${fmt(got)}°   err ${fmt(Math.abs(got - t))}°`);
  }
  const e = stats(errs);
  check("Head yaw: within 3° of truth", e.max <= 3, `worst ${fmt(e.max)}°`);
  check("Head yaw: no systematic over-read", e.mean <= 2, `mean ${fmt(e.mean)}°`);

  // The old method's error grew as the user sat closer, because the nose is
  // nearer the camera than the eye corners and is magnified: a true 30° read
  // 41° at 45cm and 36° at 100cm. Depth-difference has no such term, and the
  // residual perspective is divided out using the eye span this frame gives
  // us and the previous frame's distance.
  if (VERBOSE) console.log("\n  Head yaw across distances (was 41° at 45cm vs 36° at 100cm, for 30°)");
  const across = [];
  for (const d of [45, 60, 80, 100]) {
    const got = val(read({ headYawDeg: 30 }, { camera: { distCm: d } }), "head_yaw");
    across.push(got);
    if (VERBOSE) console.log(`    ${String(d).padStart(3)}cm  ->  ${fmt(got)}°`);
  }
  const spread = Math.max(...across) - Math.min(...across);
  check("Head yaw: same angle reads the same at any distance", spread <= 3, `spread ${fmt(spread)}° across 45-100cm`);
}

{
  // "Screen distance" is EYE to screen, which is what a user cares about and
  // what the engine reports — it measures the inter-pupillary distance. The
  // camera parameter here is set relative to the shoulder PLANE, and the eyes
  // sit DEFAULT_BODY.eyeAheadCm in front of it, so the truth to compare
  // against is that much less.
  //
  // Worth spelling out because the first version of this check did not, saw a
  // clean -6cm offset at every distance, and briefly looked like a systematic
  // engine bias. It was the harness measuring from the wrong landmark.
  const EYE_AHEAD = DEFAULT_BODY.eyeAheadCm;
  const dists = [45, 50, 60, 70, 80, 90];
  const pct = [];
  if (VERBOSE) console.log("\n  Screen distance (eye to camera)");
  for (const d of dists) {
    const truth = d - EYE_AHEAD;
    const got = val(read({}, { camera: { distCm: d } }), "screen_distance");
    pct.push(Math.abs(100 * (got - truth) / truth));
    if (VERBOSE) console.log(`    true ${String(truth).padStart(2)}cm  ->  read ${fmt(got)}cm   err ${fmt(100 * (got - truth) / truth)}%`);
  }
  check("Distance: worst error within 6%", Math.max(...pct) <= 6, `worst ${fmt(Math.max(...pct))}%`);
}

// ═══════════════════════════════════════════════════════════════════
{
  // Rounded shoulders. This metric reported `reliable: false` for every user
  // who had not run the calibration wizard — which is almost all of them — so
  // it contributed nothing and fired no alert. The reason was honest: its
  // ear-to-shoulder ratio mostly measured neck length, and its neutral
  // constant of 0.52 is a value no real body has (0.20-0.43 across the
  // plausible adult range), so an uncalibrated user was told their shoulders
  // were forward while sitting upright.
  //
  // It now measures protraction directly: how far in front of the hip-to-ear
  // axis the shoulders sit, in centimetres, self-baselined against the user's
  // own neutral. A forward head moves the ear and not the shoulder, so it
  // pushes the reading the other way instead of masquerading as rounding.
  const got = [3, 6, 9].map(cm => val(read({ roundShoulderCm: cm }, HIPS_IN_SHOT), "rounded_shoulders"));
  if (VERBOSE) {
    console.log("\n  Rounded shoulders (protraction)");
    [3, 6, 9].forEach((cm, i) => console.log(`    true ${cm}cm  ->  read ${fmt(got[i])}cm`));
  }
  check("Rounded shoulders: responds without calibration",
        got.every(Number.isFinite) && got[2] > 0, `9cm reads ${fmt(got[2])}`);
  check("Rounded shoulders: monotonic in the true displacement",
        got[0] < got[1] && got[1] < got[2], `${got.map(x => fmt(x)).join(" < ")}`);

  // The two failure modes that made the old metric useless: reading high on a
  // neutral subject, and confusing a forward head for rounded shoulders.
  const neutral = val(read({}, HIPS_IN_SHOT), "rounded_shoulders");
  check("Rounded shoulders: reads ~0 on a neutral subject", neutral <= 1, `${fmt(neutral)}cm`);
  const fwdHead = val(read({ forwardHeadCm: 6 }, HIPS_IN_SHOT), "rounded_shoulders");
  check("Rounded shoulders: a forward head is not read as rounding", fwdHead <= 1, `${fmt(fwdHead)}cm`);

  // A rigid trunk lean keeps hips, shoulders and ears collinear, so it should
  // largely cancel rather than register as protraction.
  const lean = val(read({ trunkFlexDeg: 20 }, HIPS_IN_SHOT), "rounded_shoulders");
  check("Rounded shoulders: a trunk lean barely leaks in", lean <= 2.5, `${fmt(lean)}cm at 20°`);

  // Anatomy must cancel: the baseline is what makes this body-independent.
  const perBody = [
    { neckLenCm: 15, torsoLenCm: 56 },
    { neckLenCm: 9,  torsoLenCm: 48 },
    { shoulderWidthCm: 48, hipWidthCm: 36 },
  ].map(body => val(read({ roundShoulderCm: 6 }, { body, ...HIPS_IN_SHOT }), "rounded_shoulders"));
  const spread = Math.max(...perBody) - Math.min(...perBody);
  if (VERBOSE) console.log(`    same 6cm across long neck / short neck / broad frame: ${perBody.map(x => fmt(x)).join(", ")}`);
  check("Rounded shoulders: same displacement reads the same on any build",
        spread <= 1, `spread ${fmt(spread)}cm`);
}

{
  // Elbow angle, in 3D. The synthetic subject is posed at a true 92.5° — a
  // correct typing arm — and the engine used to read 164° from it, because a
  // typing forearm points at the camera and all but vanishes in the image
  // plane. 164° is scored as "Elbows too low — raise keyboard", so the engine
  // told a correctly seated person to rebuild their desk.
  //
  // It never surfaced because a second bug kept the metric permanently
  // unreliable and therefore unweighted (see the caching note in analyzeMP).
  // Fixing that one exposed this one — the selftest's headline assertions
  // started failing with "got elbow" for poses that are nothing to do with
  // arms.
  const elbow = val(read({ lateralLeanDeg: 12 }, HIPS_IN_SHOT), "elbow_angle");
  if (VERBOSE) console.log(`\n  Elbow angle: read ${fmt(elbow)}° (true 92.5°, was 164° in 2D)`);
  check("Elbow: a typing arm is not read as straight", elbow < 140, `${fmt(elbow)}°`);
  check("Elbow: a typing arm scores as acceptable",
        val(read({ lateralLeanDeg: 12 }, HIPS_IN_SHOT), "elbow_angle") > 80, `${fmt(elbow)}°`);
  // Honest limit: 3D recovery still reads ~28° high against the fixture's
  // known 92.5°, so this asserts the alert outcome rather than an accuracy
  // figure. It is inside the 90-120° band the guidance is written about, and
  // no longer fires, which is what matters to a user. The residual is the next
  // thing to check against a real camera.
}

{
  // Monitor height / gaze pitch — previously ZERO coverage of analyzeMonitorHeight
  // existed anywhere in this suite. Two things worth pinning down now that it's
  // being looked at, from the threshold-vs-literature audit (see the long
  // comment on NEUTRAL_NOSE_DROP_FRAC in postureEngine.js):
  //
  //  1. Monotonicity — the proxy should at least move in the right direction
  //     as true downward gaze increases, even though it's known to be
  //     compressed relative to the true angle (see point 2).
  //  2. The OSHA finding, quantified and pinned so it can't silently drift:
  //     OSHA's monitor guidance (osha.gov/etools/computer-workstations/
  //     components/monitors) calls for the screen center 15-20° BELOW eye
  //     level, but the uncalibrated neutral here assumes 0°/eye-level is
  //     ideal. neckFlexDeg (head forward about the ear-line pivot) is the
  //     closest available ground-truth stand-in for downward gaze on the
  //     synthetic rig.
  const pts = [0, 10, 15, 20, 25, 30].map(deg => {
    const r = read({ neckFlexDeg: deg });
    return { deg, pitchDeg: r?.bodyModules?.monitor?.pitchDeg, score: r?.metrics?.monitor_height?.score ?? null };
  });
  if (VERBOSE) {
    console.log("\n  Monitor/gaze pitch vs true neck flexion (uncalibrated neutral)");
    pts.forEach(p => console.log(`    true ${String(p.deg).padStart(2)}°  ->  pitchProxy ${fmt(p.pitchDeg)}°  score ${p.score}`));
  }
  check("Monitor pitch proxy moves the right way as true downward gaze increases",
        pts.every((p, i) => i === 0 || p.pitchDeg >= pts[i - 1].pitchDeg - 0.5),
        pts.map(p => fmt(p.pitchDeg)).join(" -> "));
  // Pinning the actual finding: OSHA's recommended 15-20deg range currently
  // costs a real, non-trivial chunk of this one metric's score for an
  // uncalibrated user who set their monitor up exactly per that guidance.
  // This is not asserting it's fine — it's a regression guard so the exact
  // size of the known gap is visible if it changes (grows silently worse, or
  // gets fixed and this assertion should be tightened/removed).
  const oshaRangeScores = pts.filter(p => p.deg >= 15 && p.deg <= 20).map(p => p.score);
  check("OSHA-compliant downward gaze (15-20°) costs points on this metric today (known gap, not a target)",
        oshaRangeScores.every(s => s < 95 && s > 70),
        `scores ${oshaRangeScores.join(", ")}`);
}

console.log("\nRESPONSE — each defect must actually cost points");

{
  const neutral = read({})?.score;
  if (VERBOSE) console.log(`\n  neutral score ${neutral}`);
  const cases = [
    ["Neck flexion 25°",      { neckFlexDeg: 25 },      4],
    ["Forward head 8cm",      { forwardHeadCm: 8 },     5],
    ["Trunk flexion 20°",     { trunkFlexDeg: 20 },     8],
    // Protraction now measures properly (see the accuracy group above), but it
    // needs the hips, and at the default camera here — the 50-100cm the app
    // asks users to sit at — the hips are below the bottom edge. So this
    // costs exactly zero points for a real laptop user, and the assertion
    // says so rather than being quietly moved to a camera where it passes.
    // The framing group asserts the same fact directly.
    ["Rounded shoulders 6cm", { roundShoulderCm: 6 },   0],
    ["Lateral lean 15°",      { lateralLeanDeg: 15 },  10],
    ["Trunk rotation 30°",    { trunkRotDeg: 30 },      8],
    ["Shoulder shrug 4cm",    { shoulderElevCm: 4 },    2],
  ];
  for (const [label, pose, minDrop] of cases) {
    // Deliberately the DEFAULT camera for every case here: this section is
    // about what a defect actually costs a user sitting where the app tells
    // them to sit, which for the hip-dependent metrics is nothing at all.
    const s = read(pose)?.score;
    const drop = neutral - s;
    if (VERBOSE) console.log(`    ${label.padEnd(24)} ${neutral} -> ${s}  (−${fmt(drop)})`);
    check(`${label} costs >= ${minDrop} points`, drop >= minDrop, `dropped ${fmt(drop)}`);
  }

  check("Neutral posture scores >= 85", neutral >= 85, `score ${neutral}`);

  const bad = read({ neckFlexDeg: 25, trunkFlexDeg: 15, roundShoulderCm: 5, forwardHeadCm: 6 })?.score;
  check("Compound bad posture drops >= 25 points", (neutral - bad) >= 25, `${neutral} -> ${bad}`);
}

// ═══════════════════════════════════════════════════════════════════
console.log("\nALERTS — the right instruction, and only the right one");

{
  // alerts[0] is what App.jsx shows the user AND what it stores as the
  // session's alert cause, so its correctness matters twice.
  // Poses involving the hips (lean, twist, slouch, rounding) are read with a
  // camera that can see them — otherwise this would be testing the framing
  // limitation rather than the alert logic, which the framing group covers.
  const needsHips = (pose) => ["lateralLeanDeg","trunkRotDeg","trunkFlexDeg","roundShoulderCm"]
    .some(k => pose[k]);
  // The distance alert is filtered out for hip poses, and the reason is the
  // uncomfortable part: there is no camera distance that satisfies both
  // conditions. The hips need ~130cm to enter frame; the app tells users to
  // sit at 50-100cm. Those ranges do not overlap, so a fixture posed far
  // enough back to exercise these analyzers is, correctly, told it is too far
  // away. Dropping that one alert keeps these tests about the alert logic.
  // The fact that the ranges do not overlap is the product finding, and it is
  // asserted directly in the framing group rather than left implied here.
  const TOO_FAR = /Too far|Very close|ideal 50/i;
  const alertsFor = (pose) => {
    const hips = needsHips(pose);
    return (read(pose, hips ? HIPS_IN_SHOT : {})?.alerts || [])
      .filter(Boolean)
      .filter(a => !(hips && TOO_FAR.test(a)));
  };

  const quiet = alertsFor({});
  if (VERBOSE && quiet.length) quiet.forEach(a => console.log(`    (neutral) ${a}`));
  check("Correct posture fires NO alerts", quiet.length === 0,
        `${quiet.length}: ${quiet.join(" | ") || "-"}`);

  const cases = [
    ["Lateral lean",   { lateralLeanDeg: 18 }, /Leaning (right|left)/],
    ["Forward head",   { forwardHeadCm: 8 },   /Forward head/],
    ["Trunk rotation", { trunkRotDeg: 35 },    /twisted/i],
    ["Slouch",         { trunkFlexDeg: 20 },   /Slouch|slump/i],
    ["Head turned",    { headYawDeg: 35 },     /Head turned/],
  ];
  for (const [label, pose, wanted] of cases) {
    const a = alertsFor(pose);
    if (VERBOSE) { console.log(`    ${label}:`); a.forEach(x => console.log(`      ${x}`)); }
    check(`${label}: the right instruction is present`, a.some(x => wanted.test(x)),
          a.join(" | ") || "no alerts");
    // One fault should not produce a wall of corrections. A lateral lean used
    // to fire eight, led by "tuck chin slightly".
    check(`${label}: at most 3 alerts`, a.length <= 3, `${a.length} alerts`);
  }

  // Lateral lean must not be headlined by a neck/chin/armrest instruction —
  // those describe the same event with the wrong correction.
  const lean = alertsFor({ lateralLeanDeg: 18 });
  check("Lateral lean is not headlined by chin/armrest advice",
        !/tuck chin|armrest|chair height/i.test(lean[0] || ""), `headline: ${lean[0]}`);

  // The LIVE headline — alerts.detailed[0] — is what App.jsx now shows on
  // screen, speaks aloud and pushes as a desktop notification. Before it was
  // wired to this list the live loop ran its own hardcoded neck/yaw/distance
  // chain that knew nothing about forward head, slouching, twist or shrug.
  const headlineKey = (pose) => {
    // Same reasoning as alertsFor above.
    const hips = needsHips(pose);
    const det = (read(pose, hips ? HIPS_IN_SHOT : {})?.alerts?.detailed || [])
      .filter(x => !(hips && TOO_FAR.test(x?.text || "")));
    const d = det[0];
    return d ? String(d.key).replace(/_(sev|mid|cl|c|f|hi|lo|calib_tip)$/, "") : null;
  };
  const headlines = [
    ["upright",      {},                     null],
    ["forward head", { forwardHeadCm: 8 },   "fhp"],
    ["lateral lean", { lateralLeanDeg: 18 }, "spine"],
    ["trunk twist",  { trunkRotDeg: 35 },    "twist"],
    ["shoulder shrug",{ shoulderElevCm: 4 }, "shrug"],
  ];
  for (const [label, pose, want] of headlines) {
    const got = headlineKey(pose);
    if (VERBOSE) console.log(`    live headline, ${label}: ${got ?? "(none)"}`);
    check(`Live headline for ${label} is ${want ?? "nothing"}`, got === want, `got ${got ?? "(none)"}`);
  }

  // Per-side shoulder elevation must not read a rigid lean as a shrug.
  // Scoring each side against its own baseline made this possible for the
  // first time: a lateral lean rotates the shoulder-ear frame, so measured
  // along the image vertical one side's gap closes and the other opens, and
  // the larger of the two wins. These pin down that a lean is a lean, a shrug
  // is a shrug, and a one-sided shrug is still caught at full severity.
  const shrugOf = (pose) => {
    const m = read(pose)?.metrics?.shoulder_elevation;
    return { pct: m?.value ?? 0, side: read(pose)?.bodyModules?.shoulderElev?.asymmetric ?? null };
  };
  const leanShrug  = shrugOf({ lateralLeanDeg: 18 });
  const bothShrug  = shrugOf({ shoulderElevCm: 4 });
  if (VERBOSE) console.log(`\n  shrug reading: 18° lean → ${fmt(leanShrug.pct)}%, real 4cm shrug → ${fmt(bothShrug.pct)}%`);
  check("An 18° lateral lean is not read as a shrug",
        leanShrug.pct < THR_SHRUG_OK, `${fmt(leanShrug.pct)}% (ok threshold ${THR_SHRUG_OK}%)`);
  check("A lateral lean is not blamed on one shoulder",
        leanShrug.side === null, `side: ${leanShrug.side}`);
  check("A real shrug still registers",
        bothShrug.pct > THR_SHRUG_OK, `${fmt(bothShrug.pct)}%`);

  // Severity levels of one metric are mutually exclusive.
  const slouch = alertsFor({ trunkFlexDeg: 20 });
  const both = slouch.some(x => /Slouching forward/.test(x)) && slouch.some(x => /starting to slump/.test(x));
  check("Slump alert does not fire at two severities at once", !both, slouch.join(" | "));
}

// ═══════════════════════════════════════════════════════════════════
console.log("\nPRECISION — repeated readings of one pose under landmark noise");

{
  // 1.5px sigma at 720p is a fair stand-in for MediaPipe's frame-to-frame
  // jitter on a static subject.
  const pose = { neckFlexDeg: 12, forwardHeadCm: 4 };
  const scores = [], fhps = [];
  for (let i = 0; i < 20; i++) {
    const r = read(pose, { noisePx: 1.5, seed: 1000 + i });
    scores.push(r?.score); fhps.push(val(r, "fhp_index"));
  }
  const ss = stats(scores), fs = stats(fhps);
  if (VERBOSE) {
    console.log(`    score  mean ${fmt(ss.mean)}  sd ${fmt(ss.sd)}  range ${fmt(ss.min)}–${fmt(ss.max)}`);
    console.log(`    fhp    mean ${fmt(fs.mean)}  sd ${fmt(fs.sd)}  range ${fmt(fs.min)}–${fmt(fs.max)}`);
  }
  check("Score SD under 1.5px noise <= 3 points", ss.sd <= 3, `sd ${fmt(ss.sd)}`);
  check("Score range under noise <= 12 points", (ss.max - ss.min) <= 12, `range ${fmt(ss.max - ss.min)}`);
  check("Forward head SD under noise <= 2cm", fs.sd <= 2, `sd ${fmt(fs.sd)}cm`);
}

{
  // Head yaw now reads MediaPipe's z, and z is the channel this harness was
  // silently flattering: jitter() perturbed x and y and left z exactly as the
  // projection produced it, so anything depending on depth looked perfect here
  // and would have been shaky in front of a camera. z is now noised too, at a
  // deliberately pessimistic 3x the x/y sigma, because MediaPipe REGRESSES
  // depth from a single view rather than measuring it.
  //
  // The estimator answers that with a 12-frame rolling median and a fallback
  // to the old nose-offset method when the two disagree by more than 25°,
  // which is what a device with unusable z looks like.
  const yaws = [];
  for (let i = 0; i < 20; i++) {
    yaws.push(val(read({ headYawDeg: 25 }, { noisePx: 1.5, seed: 2000 + i }), "head_yaw"));
  }
  const y = stats(yaws);
  if (VERBOSE) {
    console.log(`    yaw    mean ${fmt(y.mean)}°  sd ${fmt(y.sd)}°  range ${fmt(y.min)}–${fmt(y.max)}°  (true 25°)`);
  }
  check("Head yaw stays accurate under z noise", Math.abs(y.mean - 25) <= 3, `mean ${fmt(y.mean)}° vs 25°`);
  check("Head yaw SD under noise <= 3°", y.sd <= 3, `sd ${fmt(y.sd)}°`);
  check("Head yaw never inverts sign under noise", y.min > 0, `min ${fmt(y.min)}°`);

  // Direction words: the synthetic subject's anatomical left is at +x, as in the raw
  // camera frame. A turn to their LEFT must be called "left" (it used to say "right").
  const turnAlert = pose => {
    const r = read(pose, { hold: 200 });
    return (r?.alerts || []).map(a => String(a?.text ?? a?.message ?? a)).find(t => t.startsWith("Head turned")) || null;
  };
  const tl = turnAlert({ headYawDeg: 30 }), tr = turnAlert({ headYawDeg: -30 });
  check("A head turned to the subject's left is called left", !!tl && / left\b/.test(tl), String(tl));
  check("A head turned to the subject's right is called right", !!tr && / right\b/.test(tr), String(tr));
}

{
  const a = read({ neckFlexDeg: 14 })?.score;
  const b = read({ neckFlexDeg: 14 })?.score;
  check("Deterministic without noise", a === b, `${a} / ${b}`);
}

// ═══════════════════════════════════════════════════════════════════
{
  // Degrading safely is a separate property from being accurate, and the only
  // one that matters on a device this was never tested on.
  //
  // Two metrics now read MediaPipe's z, which is regressed rather than
  // measured and varies by device. Before this gate existed, a camera with a
  // poor depth channel produced CONFIDENT WRONG numbers: at 12x the x/y noise
  // head yaw read 37 deg for a true 30 and still said reliable, and shoulder
  // protraction read 8.3cm for a true 6cm. With z dead — a flat column of
  // zeros, which some builds produce — protraction read 0.0cm, "no rounding",
  // reliable, for a subject rounded 6cm. Silently telling someone their
  // posture is fine is the worst available failure.
  const killZ = (lms) => lms.map(l => ({ ...l, z: 0 }));
  const deadZ = readRaw({ roundShoulderCm: 6 }, killZ);
  const rs = deadZ?.metrics?.rounded_shoulders;
  if (VERBOSE) console.log(`\n  Depth channel dead: rounded reads ${fmt(rs?.value)} reliable=${rs?.reliable}`);
  check("Dead depth channel: protraction reports unreliable rather than zero",
        rs && rs.reliable === false, `reliable=${rs?.reliable}, value ${fmt(rs?.value)}`);

  const noisyZ = (lms, rng) => lms;  // noise applied via noisePx below
  const heavy = readNoisy({ roundShoulderCm: 6 }, 12, HIPS_IN_SHOT);
  const rs2 = heavy?.metrics?.rounded_shoulders;
  if (VERBOSE) console.log(`  Depth 12x noisy:    rounded reads ${fmt(rs2?.value)} reliable=${rs2?.reliable}`);
  check("Noisy depth channel: protraction reports unreliable rather than wrong",
        rs2 && rs2.reliable === false, `reliable=${rs2?.reliable}, value ${fmt(rs2?.value)}`);
}

{
  // FRAMING. The finding a real camera produced, asserted directly so it
  // cannot quietly stop being true — in either direction.
  //
  // Four analyzers need the hip landmarks. A laptop webcam at the distance
  // this app asks for cannot see them, and the two ranges do not overlap:
  // hips enter frame at roughly 130cm, the app asks for 50-100cm. Whatever is
  // eventually done about that — a wider-angle assumption, a sagittal method
  // that does not need hips, or telling the user plainly — these assertions
  // are what changes when it is.
  const hipY = (d) => renderSubject({}, {}, { distCm: d })[23];
  check("Hips are out of frame at the distance the app asks for",
        hipY(60).visibility < 0.55 && hipY(80).visibility < 0.55,
        `vis ${fmt(hipY(60).visibility)} at 60cm, ${fmt(hipY(80).visibility)} at 80cm`);
  check("Hips only become visible far outside that range",
        hipY(130).visibility >= 0.55, `vis ${fmt(hipY(130).visibility)} at 130cm`);

  // What that costs, metric by metric, for someone sitting where they are told.
  const laptop = read({ forwardHeadCm: 8, trunkFlexDeg: 20, roundShoulderCm: 6 });
  const counted = (k) => laptop?.metrics?.[k]?.reliable === true;
  if (VERBOSE) {
    console.log("\n  At 60cm, holding forward head 8cm + trunk lean 20° + rounding 6cm:");
    for (const [k, v] of Object.entries(laptop?.metrics || {}))
      if (v && typeof v === "object" && "reliable" in v)
        console.log(`    ${k.padEnd(20)} ${String(v.value).padStart(6)} ${v.reliable ? "counted" : "NOT COUNTED"}`);
  }
  check("Forward head still works at laptop framing", counted("fhp_index"),
        `${fmt(val(laptop, "fhp_index"))}cm`);
  check("Head yaw, tilt and shoulder level still work at laptop framing",
        counted("head_yaw") && counted("head_tilt") && counted("shoulder_level"), "");
  check("The hip-dependent metrics are excluded, not guessed",
        !counted("torso_flexion") && !counted("trunk_rotation") && !counted("rounded_shoulders"),
        "torso/twist/rounding all report unreliable");

  // And the thing that must never regress: no number is invented in their place.
  check("Forward slouch never renders as undefined",
        laptop?.metrics?.torso_flexion?.value === 0,
        `value ${laptop?.metrics?.torso_flexion?.value}`);

  // A landmark the tracker clamped to the frame border is not a measurement.
  //
  // MediaPipe keeps reporting a confident position for a joint that has left
  // the frame, pinned to the edge — this rig marks it invisible instead, which
  // is why the defect below never showed up here until the clamping was
  // simulated. As a user leans in, the true shoulder separation keeps growing
  // while the reported one saturates, so anything dividing by it drifts.
  // Shoulder elevation drifted furthest and told a user who had never shrugged
  // to drop his shoulders, for five straight frames of a real session.
  {
    const clamp = l => l.map(p => p ? ({
      ...p,
      x: Math.min(0.995, Math.max(0.005, p.x)),
      y: Math.min(0.995, Math.max(0.005, p.y)),
      visibility: Math.max(p.visibility ?? 0, 0.92),
    }) : p);
    const leanIn = (base, then) => {
      resetProportions();
      let r = null;
      for (let i = 0; i < 130; i++) r = analyzeMP(clamp(renderSubject({}, {}, { distCm: base })), W, H, "front");
      for (let i = 0; i < 50;  i++) r = analyzeMP(clamp(renderSubject({}, {}, { distCm: then })), W, H, "front");
      return r?.metrics?.shoulder_elevation;
    };
    const near = leanIn(57, 30), clipped = leanIn(57, 18);
    check("Leaning in with the shoulders still in frame reads no shrug",
          near?.reliable === true && near.value < 3, `${fmt(near?.value)}%`);
    check("Once a shoulder is clamped to the frame edge, the shrug is refused",
          clipped?.reliable === false,
          clipped?.reliable === false ? "reported unreliable"
            : `reported ${fmt(clipped?.value)}% as a real reading`);
  }

  // Shoulders below the frame (camp 2026-11-15). With the face close, the
  // shoulders leave the shot DOWNWARDS and the tracker pins them to the bottom
  // border: the ear-to-shoulder gap shrinks and reads as a shrug. Behind the
  // `edge` switch (ext.edgeGuard) that is refused, and shoulder level too.
  {
    const down = (l, dy) => l.map(p => p ? ({
      ...p, x: Math.min(0.995, Math.max(0.005, p.x)),
      y: Math.min(0.995, Math.max(0.005, p.y + dy)),
      visibility: Math.max(p.visibility ?? 0, 0.92),
    }) : p);
    const run = (dy, ext) => {
      resetProportions();
      let r = null;
      for (let i = 0; i < 130; i++) r = analyzeMP(down(renderSubject({}, {}, { distCm: 45 }), 0), W, H, "front", null, null, null, null, ext);
      for (let i = 0; i < 60;  i++) r = analyzeMP(down(renderSubject({}, {}, { distCm: 45 }), dy), W, H, "front", null, null, null, null, ext);
      return r?.metrics;
    };
    const inShot = run(0.45, { edgeGuard: true }), clipped = run(0.62, { edgeGuard: true }), shipped = run(0.62, null);
    check("edge: shoulders low but still in shot are measured as before",
          inShot?.shoulder_elevation?.reliable === true && inShot?.shoulder_level?.reliable === true);
    check("edge: shoulders pinned to the bottom border are not read as a shrug",
          clipped?.shoulder_elevation?.reliable === false,
          `shipped engine reads ${fmt(shipped?.shoulder_elevation?.value)}% (${shipped?.shoulder_elevation?.severity})`);
    check("edge: and shoulder level is reported unmeasured with them",
          clipped?.shoulder_level?.reliable === false);
  }

  // Implausible forward head (camp R1: "31.1cm, ~64° pitch" sitting upright,
  // five seconds into a session). Before the depth baseline exists FHP comes
  // from the ear-to-shoulder fallback, which has no upper bound. Behind the
  // `fhpguard` switch (ext.fhpGuard) anything past 15 cm is unmeasured.
  {
    const early = (fh, ext) => { resetProportions(); let r = null;
      for (let i = 0; i < 10; i++) r = analyzeMP(renderSubject({ forwardHeadCm: fh }, {}, { distCm: 60 }), W, H, "front", null, null, null, null, ext);
      return r?.metrics?.fhp_index; };
    const shippedWild = early(30, null), guardedWild = early(30, { fhpGuard: true }), guardedReal = early(12, { fhpGuard: true });
    check("fhpguard: a forward-head reading past 15 cm is reported unmeasured",
          guardedWild?.reliable === false, `shipped engine reads ${fmt(shippedWild?.value)} cm`);
    check("fhpguard: a large but possible forward head (12 cm) is still measured",
          guardedReal?.reliable === true && guardedReal.value > 5, `${fmt(guardedReal?.value)} cm`);
  }

  // Trunk side lean with the hips out of frame (camp R6). The shipped engine
  // spreads it over head tilt + neck lean + shoulder level and never names it.
  // Behind the `trunklean` switch (ext.trunkLean) it is one spine-lean finding.
  {
    const noHips = l => l.map((p, i) => p && i >= 23 ? { ...p, visibility: 0.1 } : p);
    const run = (pose, ext) => { resetProportions(); let r = null;
      for (let i = 0; i < 130; i++) r = analyzeMP(noHips(renderSubject({}, {}, { distCm: 60 })), W, H, "front", null, null, null, null, ext);
      for (let i = 0; i < 60;  i++) r = analyzeMP(noHips(renderSubject(pose, {}, { distCm: 60 })), W, H, "front", null, null, null, null, ext);
      return r?.metrics; };
    const shipped = run({ lateralLeanDeg: 10 }, null);
    const lean = run({ lateralLeanDeg: 10 }, { trunkLean: true });
    const leanL = run({ lateralLeanDeg: -10 }, { trunkLean: true });
    const shTilt = run({ shoulderTiltDeg: 10 }, { trunkLean: true });
    check("trunklean: a 10° trunk lean is named as spine lean",
          lean?.spine_lean?.reliable === true && Math.abs((lean.spine_lean.value ?? 0) - 10) <= 2,
          `shipped engine: spine ${shipped?.spine_lean?.reliable ? "measured" : "unmeasured"}, head tilt ${shipped?.head_tilt?.severity}, shoulder ${shipped?.shoulder_level?.severity}`);
    check("trunklean: and is not also reported as head tilt, neck lean or shoulder level",
          lean?.head_tilt?.severity === "normal" && lean?.neck_lean?.severity === "normal" && lean?.shoulder_level?.severity === "normal");
    check("trunklean: the side is kept (left lean = negative)",
          (lean?.spine_lean?.signed ?? 0) > 0 && (leanL?.spine_lean?.signed ?? 0) < 0);
    { resetProportions(); _startFakeClock(); let r = null; const ext = { trunkLean: true, moderateCap: true };
      for (let i = 0; i < 130; i++) { _tick(); r = analyzeMP(noHips(renderSubject({}, {}, { distCm: 60 })), W, H, "front", null, null, null, null, ext); }
      for (let i = 0; i < 100; i++) { _tick(); r = analyzeMP(noHips(renderSubject({ lateralLeanDeg: 10 }, {}, { distCm: 60 })), W, H, "front", null, null, null, null, ext); }
      _stopFakeClock();
      check("modcap: a held moderate trunk lean cannot score as Excellent", (r?.score ?? 100) <= 84, `score ${r?.score}`); }
    check("trunklean: one raised shoulder with a level head is still a shoulder finding",
          shTilt?.shoulder_level?.severity !== "normal" && shTilt?.spine_lean?.reliable !== true);
  }

  // The engine has to HAND that fact to the UI, not merely act on it
  // internally. Everything above was already true before coverageDetail
  // existed — and the page still displayed a single unqualified score,
  // because nothing downstream had any way to know what had been dropped.
  const cov = laptop?.coverageDetail;
  check("The engine reports which metrics it could not measure",
        !!cov && Array.isArray(cov.missing) && cov.missing.length > 0,
        cov ? `missing: ${cov.missing.join(", ")}` : "coverageDetail absent");
  check("It reports the hips as out of frame at laptop distance",
        cov?.hipsInFrame === false, `hipsInFrame=${cov?.hipsInFrame}`);
  check("The counts add up and are not the full set",
        cov?.measured > 0 && cov?.measured < cov?.total,
        `${cov?.measured} of ${cov?.total}`);
  // The number the banner shows. If this ever reads ~100 at laptop framing,
  // the UI has gone back to claiming a complete reading.
  check("Less than 80% of the weight table survives laptop framing",
        cov?.weightPct > 0 && cov?.weightPct < 80, `${cov?.weightPct}%`);

  // The converse, so a broken reliability flag cannot make every session look
  // partial: with the hips genuinely in shot, nothing should be reported
  // missing on account of framing.
  const wide = read({ forwardHeadCm: 8, trunkFlexDeg: 20, roundShoulderCm: 6 }, HIPS_IN_SHOT);
  const wcov = wide?.coverageDetail;
  const wideMissing = new Set(wcov?.missing || []);
  check("With the hips in shot, nothing is reported missing on their account",
        wcov?.hipsInFrame === true
          && !wideMissing.has("spine_lean") && !wideMissing.has("rounded_shoulders")
          && !wideMissing.has("torso_flexion") && !wideMissing.has("trunk_rotation"),
        `hipsInFrame=${wcov?.hipsInFrame} · missing: ${(wcov?.missing||[]).join(", ")||"none"}`);
  // Coverage has to actually MOVE with framing, or the banner is decoration.
  // Elbow stays out of shot at 140cm, so this is not 100 — it is "much more
  // of the body than the laptop case", which is the claim being made.
  check("Backing off the camera recovers most of the weight table",
        wcov?.weightPct - cov?.weightPct >= 20,
        `${cov?.weightPct}% at 60cm → ${wcov?.weightPct}% at 140cm`);
}

{
  // POSITIONING. Sitting a foot from the screen used to cost about five points
  // and was reported as "Excellent" while the distance chip beside it was red,
  // because the chip follows the measured distance and the penalty followed a
  // separate frame-crop check. These assert that one instruction and one
  // number now move together.
  const at = (d) => {
    resetProportions();
    let r = null;
    for (let i = 0; i < 170; i++) r = analyzeMP(renderSubject({}, {}, { distCm: d }), W, H, "front");
    return r;
  };
  // "far" has to sit genuinely outside the ideal band. It used to be 105cm rig
  // (~99cm read), which charged a penalty when the ideal band topped out at
  // 80cm — but that band was widened to [50,100] to match OSHA's own
  // "preferred viewing distance ... 50 and 100 cm" guidance (see
  // MODES.laptop.distRange), and 99cm now reads as squarely INSIDE it. Moved
  // out to 140cm rig (~134cm read) so this still tests an actual too-far
  // reading rather than accidentally re-testing the boundary it used to sit on.
  const ideal = at(65), close = at(40), veryClose = at(33), far = at(140);
  if (VERBOSE) {
    console.log("\n  Seating distance (rig cm = lens to mid-shoulder; the engine reads the EYE plane, ~6cm nearer)");
    for (const [n, r] of [["65", ideal], ["40", close], ["33", veryClose], ["140", far]])
      console.log(`    ${n.padStart(3)}cm rig → reads ${r.distCm}cm  score ${r.score}  penalty ${r.positionPenalty}`);
  }
  check("Sitting at the recommended distance costs nothing",
        ideal.positionPenalty === 0 && ideal.score >= 95,
        `reads ${ideal.distCm}cm · score ${ideal.score}`);
  check("Sitting too close is charged, not just coloured",
        close.positionPenalty >= 6, `penalty ${close.positionPenalty} at a reading of ${close.distCm}cm`);
  check("Closer costs more than close",
        veryClose.positionPenalty > close.positionPenalty,
        `${close.positionPenalty} at ${close.distCm}cm → ${veryClose.positionPenalty} at ${veryClose.distCm}cm`);
  check("A foot from the screen can no longer read as excellent",
        veryClose.score < 85, `score ${veryClose.score}`);
  check("Too far is charged the same way",
        far.positionPenalty >= 6, `penalty ${far.positionPenalty} at a reading of ${far.distCm}cm`);
  // The reported figure is positionPenaltyTotal — the ergonomic charge (capped
  // at 18) PLUS what capping the distance metric itself cost the weighted mean,
  // because the UI labels the score drop with this number and it has to be the
  // whole drop. So the bound here is on the total, not on the 18.
  const extreme = at(25);
  check("Even sitting on the lens is a slope, not a cliff",
        extreme.positionPenalty <= 26 && extreme.score > 40,
        `total ${extreme.positionPenalty}, score ${extreme.score} at a reading of ${extreme.distCm}cm`);

  // OSHA's computer-workstation guidance puts the preferred viewing distance
  // at 50-100cm end to end (osha.gov/etools/computer-workstations/components/
  // monitors), not just tolerating 100cm as a stretch. A user sitting at the
  // far, still-compliant end of that band must not be charged for it. This is
  // the regression guard for the 80cm ceiling this app used to enforce
  // instead, which failed exactly this case.
  const oshaFar = at(100);
  check("The far end of OSHA's preferred range (100cm) costs nothing",
        oshaFar.positionPenalty === 0 && oshaFar.score >= 95,
        `reads ${oshaFar.distCm}cm · penalty ${oshaFar.positionPenalty} · score ${oshaFar.score}`);
}

console.log("\nINVARIANCE — same posture, irrelevant variable changed");

{
  // Seating distance. The most valuable property here: a user leaning in and
  // out over the day must not see their score drift. This is the regression
  // guard for a bug that swung the neck score 32 points on seating distance
  // alone.
  const pose = { forwardHeadCm: 5 };
  const rows = [45, 55, 65, 75, 85].map(d => {
    const r = read(pose, { camera: { distCm: d } });
    return { d, score: r?.score, fhp: val(r, "fhp_index") };
  });
  if (VERBOSE) rows.forEach(r => console.log(`    ${String(r.d).padStart(2)}cm  score ${fmt(r.score)}  fhp ${fmt(r.fhp)}cm`));
  const fs = stats(rows.map(r => r.fhp)), ss = stats(rows.map(r => r.score));
  check("Forward head stable across 45–85cm (spread <= 4cm)", (fs.max - fs.min) <= 4, `spread ${fmt(fs.max - fs.min)}cm`);
  check("Score stable across 45–85cm (spread <= 15 pts)", (ss.max - ss.min) <= 15, `spread ${fmt(ss.max - ss.min)}`);
}

{
  // Body size. A metric that works only for a 42cm-shouldered adult is not a
  // metric. This is what caught the hardcoded 0.52 ear-to-shoulder constant,
  // which reported 9–32% shoulder elevation on relaxed subjects purely as a
  // function of their build.
  const pose = { forwardHeadCm: 5 };
  const bodies = [
    { label: "small",  shoulderWidthCm: 36, torsoLenCm: 46, neckLenCm: 10.5, hipWidthCm: 28 },
    { label: "medium", shoulderWidthCm: 42, torsoLenCm: 52, neckLenCm: 12.0, hipWidthCm: 32 },
    { label: "large",  shoulderWidthCm: 48, torsoLenCm: 58, neckLenCm: 13.5, hipWidthCm: 36 },
  ];
  const rows = bodies.map(b => {
    const r = read(pose, { body: b });
    return { label: b.label, score: r?.score, fhp: val(r, "fhp_index"), elev: val(r, "shoulder_elevation") };
  });
  if (VERBOSE) rows.forEach(r => console.log(`    ${r.label.padEnd(7)} score ${fmt(r.score)}  fhp ${fmt(r.fhp)}cm  shoulderElev ${fmt(r.elev)}`));
  const ss = stats(rows.map(r => r.score));
  const es = stats(rows.map(r => r.elev));
  check("Score stable across body sizes (spread <= 15 pts)", (ss.max - ss.min) <= 15, `spread ${fmt(ss.max - ss.min)}`);
  check("Shoulder elevation reads ~0 for all builds at rest", es.max <= 3, `worst ${fmt(es.max)}`);
}

{
  const pose = { forwardHeadCm: 5 };
  const rows = [-15, -7, 0, 7, 15].map(h => read(pose, { camera: { heightCm: h } })?.score);
  if (VERBOSE) console.log(`    camera height −15..+15cm: ${rows.map(fmt).join(", ")}`);
  const ss = stats(rows);
  check("Score stable across ±15cm camera height (spread <= 20 pts)", (ss.max - ss.min) <= 20, `spread ${fmt(ss.max - ss.min)}`);
}

{
  // ── Plane separation: forward head is a SAGITTAL finding ──────────
  //
  // FHP was computed as the MAGNITUDE of the ear-to-shoulder offset,
  // sqrt(deltaX² + deltaZ²) — the frontal and sagittal axes combined into one
  // number. Two consequences, both visible here against known ground truth:
  //
  //  · A pure sideways lean, with the head exactly ZERO centimetres forward,
  //    was reported as forward head posture: 30° of lean produced 5.8cm of
  //    "FHP", a score of 43, a 21° neck angle and 0.3kg of "extra neck load"
  //    — a Hansraj sagittal-flexion figure derived from a frontal-plane
  //    displacement. The user was told to tuck their chin; the real finding
  //    was a lateral lean, which neck_lean measures from the same two points.
  //    One displacement, counted twice, with the wrong correction attached.
  //
  //  · The magnitude made it non-monotonic. A neutral head sits ~2cm BEHIND
  //    the shoulder line, so |offset| bottomed out at +2cm of real forward
  //    translation: a head already 2cm forward scored a perfect 100, and 0cm
  //    and 4cm of forward head scored identically.
  console.log("\n  Plane separation — lateral lean must not read as forward head");
  const leanRows = [0, 10, 20, 30].map(d => {
    const r = read({ lateralLeanDeg: d });
    return { d, fhp: val(r, "fhp_index"), neck: val(r, "neck_lean"), load: metric(r, "fhp_index")?.extra_load_kg };
  });
  if (VERBOSE) leanRows.forEach(r => console.log(`    lean ${String(r.d).padStart(2)}°  fhp ${fmt(r.fhp)}cm  neck_lean ${fmt(r.neck)}°  load ${fmt(r.load)}kg`));
  check("Pure lateral lean reports no forward head at any angle",
    leanRows.every(r => (r.fhp ?? 0) <= 0.5),
    `worst ${fmt(Math.max(...leanRows.map(r => r.fhp ?? 0)))}cm at ${leanRows.find(r => (r.fhp ?? 0) === Math.max(...leanRows.map(x => x.fhp ?? 0)))?.d}°`);
  check("...and no fabricated cervical load from a frontal-plane lean",
    leanRows.every(r => (r.load ?? 0) === 0),
    `worst ${fmt(Math.max(...leanRows.map(r => r.load ?? 0)))}kg`);
  check("The lean is still detected — by the metric whose job it is",
    (leanRows[leanRows.length - 1].neck ?? 0) >= 15,
    `neck_lean ${fmt(leanRows[leanRows.length - 1].neck)}° at 30°`);

  console.log("\n  Forward head rises monotonically with actual forward head");
  const fwdRows = [0, 2, 4, 6, 8, 10, 12].map(cm => ({ cm, fhp: val(read({ forwardHeadCm: cm }), "fhp_index") }));
  if (VERBOSE) fwdRows.forEach(r => console.log(`    fwd ${String(r.cm).padStart(2)}cm  fhp ${fmt(r.fhp)}cm`));
  const nonMonotonic = fwdRows.slice(1).filter((r, i) => (r.fhp ?? 0) < (fwdRows[i].fhp ?? 0) - 0.05);
  check("More forward head never reports less forward head",
    nonMonotonic.length === 0,
    nonMonotonic.map(r => `${r.cm}cm dropped to ${fmt(r.fhp)}`).join(", "));
  check("A clearly forward head is clearly reported",
    (fwdRows.find(r => r.cm === 10)?.fhp ?? 0) >= 4,
    `10cm forward read as ${fmt(fwdRows.find(r => r.cm === 10)?.fhp)}cm`);
  // The exact regression: 0cm and 4cm used to be indistinguishable, and 2cm
  // scored better than both.
  check("Zero and four centimetres of forward head are distinguishable",
    Math.abs((fwdRows[0].fhp ?? 0) - (fwdRows[2].fhp ?? 0)) >= 1,
    `0cm=${fmt(fwdRows[0].fhp)} vs 4cm=${fmt(fwdRows[2].fhp)}`);
}

// ═══════════════════════════════════════════════════════════════════
console.log("\nHEAD PITCH — looking down / up, read from the 3-D face pose");

{
  // The landmark proxy reads a true 30° as about 9.5° (see the monitor block
  // above), so looking down or up barely moved the score. With the face
  // model's head pose supplied through `ext.head`, the engine must report the
  // true angle from the user's neutral, score it, and raise the right alert.
  // The rig's neckFlexDeg is the true angle; `cameraTilt` is added to the
  // absolute reading to stand in for a laptop lid that is not vertical.
  const readPitch = (deg, { cameraTilt = 0, neutralDeg = null, settle = 120, hold = 40, noise = 0, seed = 5 } = {}) => {
    resetProportions();
    _startFakeClock();
    const rng = mulberry32(seed);
    const n = () => (noise ? (rng() - 0.5) * 2 * noise : 0);
    let r = null;
    const frame = d => { _tick(); r = analyzeMP(renderSubject({ neckFlexDeg: Math.max(0, d) }), W, H, "front", null, null, null, null,
      { head: { pitchDeg: d + cameraTilt + n(), neutralDeg } }); };
    for (let i = 0; i < settle; i++) frame(0);
    for (let i = 0; i < hold; i++) frame(deg);
    _stopFakeClock();
    return r;
  };
  const mon = r => r?.bodyModules?.monitor;
  const has = (r, key) => (r?.alertKeys || r?.alerts || []).some(a => (a?.key ?? a?.id ?? a) === key || String(a?.text ?? a?.message ?? a).includes(key === "mon_low" ? "Looking down" : "Looking up"));

  const rows = [0, 10, 20, 30, 40].map(d => ({ d, m: mon(readPitch(d)) }));
  if (VERBOSE) rows.forEach(x => console.log(`    true ${String(x.d).padStart(2)}°  ->  ${fmt(x.m?.pitchDeg)}°  score ${x.m?.score}  ${x.m?.severity}  (${x.m?.method})`));
  check("3-D head pitch is used when supplied", rows.every(x => x.m?.method === "face_3d"), rows.map(x => x.m?.method).join(","));
  check("A true 30° reads as 30° (the proxy read ~9.5°)", Math.abs((rows[3].m?.pitchDeg ?? 0) - 30) <= 1, `${fmt(rows[3].m?.pitchDeg)}°`);
  check("Every tested angle reads within 1° of the truth", rows.every(x => Math.abs((x.m?.pitchDeg ?? 99) - x.d) <= 1),
    rows.map(x => `${x.d}→${fmt(x.m?.pitchDeg)}`).join(" "));
  check("The first 10° of looking down cost nothing", rows[1].m?.score === 100 && rows[1].m?.severity === "normal", `score ${rows[1].m?.score}`);
  check("Score falls steadily from 10° to 40°", rows[2].m?.score < rows[1].m?.score && rows[3].m?.score < rows[2].m?.score && rows[4].m?.score < rows[3].m?.score,
    rows.map(x => x.m?.score).join(" > "));
  // RULA 10/20 and ISO 11226's 25° limit for neck flexion (see HEAD_PITCH_3D)
  const sevRows = [12, 15, 20, 25].map(d => mon(readPitch(d))?.severity);
  check("Severity: normal below 15°, mild at 15°, moderate at 20° (RULA 3), severe at 25° (ISO 11226 limit)",
    sevRows.join(",") === "normal,mild,moderate,severe", sevRows.join(","));
  check("A head held 30° down (past the ISO limit) is severe", rows[3].m?.severity === "severe", rows[3].m?.severity);

  const r30 = readPitch(30), r10 = readPitch(10);
  check("Looking down 30° raises the looking-down alert", has(r30, "mon_low") && !has(r30, "mon_hi"), JSON.stringify((r30?.alerts || []).slice(0, 3)).slice(0, 160));
  check("Looking down 10° raises no gaze alert", !has(r10, "mon_low") && !has(r10, "mon_hi"));

  const up = mon(readPitch(-15)), down15 = mon(readPitch(15));
  check("Looking up reads negative and says 'above'", up?.pitchDeg <= -14 && up?.direction === "above", `${fmt(up?.pitchDeg)}° ${up?.direction}`);
  check("Looking up 15° costs more than looking down 15°", up?.score < down15?.score, `up ${up?.score} vs down ${down15?.score}`);
  const rUp = readPitch(-15);
  check("Looking up 15° raises the looking-up alert", has(rUp, "mon_hi") && !has(rUp, "mon_low"));

  // Looking up must move the overall score, not only the 6%-weight head-pitch row:
  // ISO 11226 accepts no neck extension without head support. Neutral measured at
  // the session entry is passed as neutralDeg, as App.jsx now does.
  // Held 5 s: the cap waits for SCORE_FLOOR_DWELL_MS (4 s, ISO 11226's static posture).
  const ov = d => readPitch(d, { neutralDeg: 0, settle: 30, hold: 100 })?.score;
  const lvl = ov(0), up10 = ov(-10), up15 = ov(-15);
  check("Looking up 10° held (moderate) keeps the overall under Excellent", up10 <= 84, `level ${lvl}, up 10° ${up10}`);
  check("Looking up 15° held (severe) keeps the overall under Good", up15 <= 69, `up 15° ${up15}`);
  check("A level head is not capped", lvl >= 85, `level ${lvl}`);

  // camera tilt: the same posture through a lid leaning 12° back must read the same
  const flat = mon(readPitch(25)), tilted = mon(readPitch(25, { cameraTilt: 12 }));
  check("A tilted camera does not change the reading (neutral is learned)", Math.abs((flat?.pitchDeg ?? 0) - (tilted?.pitchDeg ?? 99)) <= 0.5,
    `${fmt(flat?.pitchDeg)}° vs ${fmt(tilted?.pitchDeg)}°`);
  const cal = mon(readPitch(25, { cameraTilt: 12, neutralDeg: 12, settle: 5 }));
  check("A calibrated neutral is used at once, without the learning period", cal?.method === "face_3d" && Math.abs((cal?.pitchDeg ?? 0) - 25) <= 0.5, `${fmt(cal?.pitchDeg)}°`);

  // noise on the face model's angle must not flicker the reading
  const noisy = [];
  for (let i = 0; i < 12; i++) noisy.push(mon(readPitch(25, { noise: 1.5, seed: 40 + i }))?.pitchDeg);
  const ns = stats(noisy);
  check("±1.5° of noise on the head pose keeps the reading within 2.5° of the truth", ns.min >= 22.5 && ns.max <= 27.5, `${fmt(ns.min)}–${fmt(ns.max)}°`);

  // A sustained moderate fault must not read as Excellent. Head rotation only,
  // landmarks neutral, so nothing else in the composite moves.
  const isolated = (deg, frames = 40, cap = true) => {
    resetProportions(); _startFakeClock(); let r = null;
    const f = d => { _tick(); r = analyzeMP(renderSubject({}), W, H, "front", null, null, null, null, { head: { pitchDeg: d, neutralDeg: null }, moderateCap: cap }); };
    for (let i = 0; i < 120; i++) f(0);
    for (let i = 0; i < frames; i++) f(deg);
    _stopFakeClock();
    return r;
  };
  const mod = isolated(22, 100), mild = isolated(17, 100), norm = isolated(8, 100), sev = isolated(30, 100);
  if (VERBOSE) console.log(`    head only: 8° → ${norm?.score}, 17° → ${mild?.score}, 22° → ${mod?.score}, 30° → ${sev?.score}`);
  check("A head held 22° down (moderate) cannot read as Excellent", mod?.score <= 84 && mod?.score >= 70, `score ${mod?.score}`);
  check("A head held 30° down (severe, past the ISO limit) is capped under Good", sev?.score <= 64, `score ${sev?.score}`);
  // A glance is not a posture. The cap waits for a 4-second hold (ISO 11226 static
  // posture), so looking down at a phone for 2 seconds leaves the grade alone.
  const glance = isolated(30, 40), justOver = isolated(30, 70);
  check("Looking 30° down for 2 s does not cap the overall score", glance?.score >= 85, `score ${glance?.score}`);
  check("The cap waits until the hold passes 4 s", justOver?.score >= 85 && sev?.score <= 69, `3.5 s ${justOver?.score}, 5 s ${sev?.score}`);
  // Graded caps (23 Dec): held mild head pitch reads Good (≤84), moderate ≤79, severe ≤64.
  check("A normal head pitch (8°) is not capped", norm?.score >= 85, `8° → ${norm?.score}`);
  check("A mild head pitch (17°) held reads Good, not Excellent", mild?.score <= 84 && mild?.score >= 70, `17° → ${mild?.score}`);
  check("A moderate head pitch (22°) held is at most 79", mod?.score <= 79, `22° → ${mod?.score}`);
  check("Each step down costs more: 8° > 17° > 22° > 30°", norm?.score > mild?.score && mild?.score > mod?.score && mod?.score > sev?.score,
    `${norm?.score} > ${mild?.score} > ${mod?.score} > ${sev?.score}`);
  check("A brief moderate reading (under the dwell time) is not capped", isolated(22, 6)?.score >= 85, `score ${isolated(22, 6)?.score}`);

  // Face lost at a steep angle: the reading is held while the landmarks still say "down".
  {
    resetProportions(); _startFakeClock(); let r = null;
    const f = (d, face) => { _tick(); r = analyzeMP(renderSubject({ neckFlexDeg: Math.max(0, d) }), W, H, "front", null, null, null, null, face ? { head: { pitchDeg: d, neutralDeg: null } } : null); };
    for (let i = 0; i < 120; i++) f(0, true);
    for (let i = 0; i < 40; i++) f(45, true);
    for (let i = 0; i < 40; i++) f(45, false);                 // 2 s without the face, head still down
    const heldM = mon(r), heldAlert = has(r, "mon_low");
    for (let i = 0; i < 80; i++) f(45, false);                 // 6 s: still held, the landmarks clearly agree
    const longHeld = mon(r);
    for (let i = 0; i < 320; i++) f(45, false);                // 22 s in total: the confirmed hold has expired
    const expired = mon(r);
    for (let i = 0; i < 40; i++) f(45, true);
    for (let i = 0; i < 10; i++) f(0, false);                  // head back up, face still missing
    const released = mon(r);
    _stopFakeClock();
    check("Face lost while looking 45° down: the reading and alert are held", heldM?.method === "face_3d_held" && heldM?.severity === "severe" && heldAlert,
      `${heldM?.method} ${heldM?.severity} alert=${heldAlert}`);
    check("While the landmarks still agree the hold lasts past 5 s", longHeld?.method === "face_3d_held", String(longHeld?.method));
    check("The hold expires after 20 s", expired?.method !== "face_3d_held", String(expired?.method));
    check("The hold is released as soon as the landmarks show the head level again", released?.method !== "face_3d_held", String(released?.method));
  }

  // Head tipped far back: the pose model loses the eyes as well as the face model losing
  // the face. The last 3-D reading is held for the short hold instead of a level head.
  {
    resetProportions(); _startFakeClock(); let r = null;
    const noEyes = lms => lms.map((p, i) => ([1, 2, 3, 4, 5, 6].includes(i) ? { ...p, visibility: 0.05 } : p));
    const f = (d, face, eyes = true) => { _tick(); const l = renderSubject({ neckFlexDeg: d }); r = analyzeMP(eyes ? l : noEyes(l), W, H, "front", null, null, null, null, face ? { head: { pitchDeg: d, neutralDeg: null } } : null); };
    for (let i = 0; i < 120; i++) f(0, true);
    for (let i = 0; i < 40; i++) f(-40, true);
    for (let i = 0; i < 40; i++) f(-40, false, false);          // 2 s: face and eyes both lost
    const held = mon(r);
    _stopFakeClock();
    check("Head tipped 40° back with face and eyes lost: still read as tipped back", held?.method === "face_3d_held" && held?.direction === "above" && held?.severity !== "normal",
      `${held?.method} ${held?.direction} ${held?.severity}`);
  }

  // The neutral must be learned by time. A count of analyzer calls took 8-20 s on the
  // real pipeline (one call in three frames, fewer frames when the person is still).
  {
    const engagedAfter = stepMs => {
      resetProportions(); _startFakeClock(); let r = null, at = null;
      for (let i = 1; i <= 200 && at === null; i++) {
        _tick(stepMs);
        r = analyzeMP(renderSubject({}), W, H, "front", null, null, null, null, { head: { pitchDeg: 7, neutralDeg: null } });
        if (mon(r)?.method === "face_3d") at = i * stepMs;
      }
      _stopFakeClock();
      return at;
    };
    const fast = engagedAfter(50), slow = engagedAfter(150);
    check("The 3-D head pitch takes over within 3.5 s at 20 analyses/s", fast !== null && fast <= 3500, `${fast} ms`);
    check("…and within 3.5 s at the slow rate (one analysis per 150 ms)", slow !== null && slow <= 3500, `${slow} ms`);
  }

  // no face model: behaviour is exactly the old one
  const without = mon(read({ neckFlexDeg: 30 }));
  check("Without a face reading the landmark proxy is still used", without?.method !== "face_3d" && without?.reliable !== undefined, String(without?.method));
  const stale = (() => { resetProportions(); _startFakeClock(); let r; for (let i = 0; i < 60; i++) { _tick(); r = analyzeMP(renderSubject({}), W, H, "front", null, null, null, null, { head: null }); } _stopFakeClock(); return mon(r); })();
  check("A missing head reading (face lost) falls back without error", stale?.method !== "face_3d");
}

// ═══════════════════════════════════════════════════════════════════
console.log("\n" + "─".repeat(64));
console.log(`${pass} passed · ${fail} failed`);
if (fail) { console.log("\nFailures:"); failures.forEach(f => console.log("  · " + f)); }
console.log("─".repeat(64) + "\n");
process.exit(fail ? 1 : 0);
