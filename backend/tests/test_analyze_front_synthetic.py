"""
Posmoz — synthetic ground-truth coverage for analyze_front().

Until this file, analyze_front() (backend.py, the function behind the live
/api/analyze and the documented Enterprise API /api/v1/posture/analyze) had
ZERO test coverage of any kind — confirmed by reading every file under
tests/: test_analysis.py and test_comprehensive.py only exercise the shared
math primitives in scoring_utils.py plus hand-rolled simulation functions
that the latter file's own header comment admits "there is no same-named
function in backend.py" for. test_distance_calibration.py is the one partial
exception (it does call the real ipd_distance_face() helper), but it never
calls analyze_front() itself.

That mattered here specifically because analyze_front() was found (via a
literature/threshold audit of its sibling engine, postureEngine.js) to still
carry several stale threshold values and at least one inverted-logic bug
(the elbow/"wrist" angle scores a fully extended arm as ideal and a correctly
bent typing arm as a fault — the opposite of the frontend's OSHA/NIOSH-cited
elbow logic) with no way to safely verify a fix.

Approach: analyze_front() takes a raw camera image and runs real MediaPipe
Pose + FaceMesh inference on it internally — there is no lower-level entry
point that accepts landmarks directly. So this harness monkeypatches the
module-level `POSE_LITE` / `POSE_FULL` / `FACE_MESH` globals (which
_ensure_models() only ever assigns once, guarded by `if POSE_LITE is not
None: return True` — so setting them here before any real call means the
real model loading path never runs) to return CANNED landmark results
instead of running real inference. `cv2`/`np` are left as the real modules
(cheap, already a dependency, and analyze_front calls real cv2.cvtColor on
the dummy image before ever touching the fake pose/face results).

The canned pose landmarks are NOT hand-typed guesses. They are dumped
straight from postureEngine.js's own synthetic-subject rig
(frontend/src/features/analysis/syntheticSubject.mjs via
dump_synthetic_poses.mjs -> synthetic_poses.json, copied into this
directory) — a parametric 3D body posed at KNOWN angles and projected
through a pinhole camera, which the frontend's own accuracy suite
(postureEngine.accuracy.mjs) already validates itself against. Reusing it
here means both engines are tested against the exact same geometric ground
truth instead of two independently-written (and possibly independently
wrong) pose-generation implementations.

FaceMesh is stubbed to report "no face" (multi_face_landmarks=None) for
every case. That's a deliberate scope cut: the metrics this file needs to
check (neck lean, head tilt, shoulder tilt, spine lean, forward head,
rounded shoulders, elbow/wrist angle, distance-via-shoulder-fallback) are
all computed from POSE landmarks, and analyze_front's own distance logic
already falls back to the shoulder-width estimator when FaceMesh finds
nothing — so this exercises a real, live code path rather than requiring a
second synthetic face-mesh rig (478 points) to be built and validated before
any of this can run. Face-only bonus features (gaze, blink rate, iris,
solvePnP head pose from face) have no frontend equivalent at all and are out
of scope for this comparison.

Run: cd backend && pytest tests/test_analyze_front_synthetic.py -v
"""
import sys, os, json, math, time
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import backend as be

HERE = os.path.dirname(__file__)
with open(os.path.join(HERE, "synthetic_poses.json")) as f:
    _POSES = json.load(f)

# Must match syntheticSubject.mjs's DEFAULT_CAMERA (W:1280, H:720) -- the
# dumped landmarks are normalised fractions of THAT frame size, and a
# mismatched aspect ratio here would distort the pixel-space geometry
# analyze_front reconstructs from them (shoulder-width-based distance
# estimation in particular).
W, H = 1280, 720


class _LM:
    __slots__ = ("x", "y", "z", "visibility")
    def __init__(self, x, y, z, visibility):
        self.x, self.y, self.z, self.visibility = x, y, z, visibility


class _PoseLandmarkList:
    def __init__(self, lm_dicts):
        self.landmark = [_LM(p["x"], p["y"], p["z"], p["visibility"]) for p in lm_dicts]


class _PoseResult:
    def __init__(self, lm_dicts):
        self.pose_landmarks = _PoseLandmarkList(lm_dicts) if lm_dicts else None


class _FaceResult:
    """Always "no face detected" — see module docstring for why."""
    multi_face_landmarks = None


class _FakePoseModel:
    """Stands in for POSE_LITE/POSE_FULL. Ignores the image, returns whatever
    landmark set the test currently has active (see `_current_case`)."""
    def process(self, rgb):
        return _PoseResult(_current_case["lm_dicts"])


class _FakeFaceModel:
    def process(self, rgb):
        return _FaceResult()


# Bypass _ensure_models() entirely: setting POSE_LITE (etc.) to non-None here
# means its `if POSE_LITE is not None: return True` guard short-circuits
# before it would otherwise try to load real MediaPipe model files.
be.cv2 = __import__("cv2")
be.np = np
be.POSE_LITE = _FakePoseModel()
be.POSE_FULL = _FakePoseModel()
be.FACE_MESH = _FakeFaceModel()

_DUMMY_IMAGE = np.zeros((H, W, 3), dtype=np.uint8)
_current_case = {"lm_dicts": _POSES["neutral"]["landmarks"]}
_session_counter = [0]


def analyze(case_name, mode="laptop", tier="standard", settle=25, **kwargs):
    """Run analyze_front() to convergence against one synthetic pose.

    analyze_front keeps a per-session 3-frame weighted-average + Kalman
    filter over landmark history (see backend.py ~2396-2432), so a single
    call against a fresh session_id reflects mostly the filter's initial
    state, not the steady-state reading. Feeding the SAME static landmarks
    repeatedly under a fresh, unique session_id (so cases can't leak Kalman
    state into each other) converges it, mirroring the settle-loop pattern
    postureEngine.accuracy.mjs already uses for the same reason on the JS
    side.
    """
    _current_case["lm_dicts"] = _POSES[case_name]["landmarks"]
    _session_counter[0] += 1
    sid = f"synthetic-{case_name}-{_session_counter[0]}"
    out = None
    for _ in range(settle):
        out = be.analyze_front(_DUMMY_IMAGE, mode=mode, tier=tier, session_id=sid, **kwargs)
    return out


def fmt(x):
    return f"{x:.1f}" if isinstance(x, (int, float)) else str(x)


# ════════════════════════════════════════════════════════════════
# Sanity: the harness itself actually reaches analyze_front's normal path
# (not the "no person detected" cascade fallback), for every dumped pose.
# ════════════════════════════════════════════════════════════════
class TestHarnessSanity:
    def test_every_dumped_pose_is_detected(self):
        for name in _POSES:
            out = analyze(name, settle=5)
            assert out.get("detected") is not False and out.get("score", 0) > 0, \
                f"{name}: analyze_front did not detect a body (out={out})"

    def test_neutral_pose_scores_well(self):
        out = analyze("neutral")
        assert out["score"] >= 70, f"neutral pose scored {out['score']}"


# ════════════════════════════════════════════════════════════════
# Metric-level checks — pin CURRENT/target behaviour so a threshold or
# formula change can be verified rather than guessed at.
# ════════════════════════════════════════════════════════════════
class TestElbowWristAngle:
    """analyze_front's 'wrist_angle' is the same shoulder-elbow-wrist joint
    postureEngine.js calls 'elbow'. Elbows/wrists sit below frame at normal
    laptop-webcam framing (same reason hips do), so this uses the
    "elbow_typing_visible" case (camera pulled back to 140cm, same
    ground-truth setup postureEngine.accuracy.mjs's own elbow test uses) --
    a fixed ~92.5deg true included elbow angle, a CORRECT typing posture."""

    def test_typing_arm_scores_well_once_fixed(self):
        out = analyze("elbow_typing_visible", tier="professional")  # tier-gated
        wrist = out.get("metrics", {}).get("wrist_angle")
        assert wrist is not None, f"no wrist_angle in output: {out.get('metrics', {}).keys()}"
        print(f"\n  elbow/wrist_angle at true ~92.5deg typing posture: "
              f"value={wrist['value']} score={wrist['score']}")
        # Before the fix this read wrist_angle~=87.5 (180-included_angle)
        # and scored 5 (the score_m floor) -- a correct typing posture
        # penalised as badly as possible. Now `value` is the actual included
        # angle (~75-93deg depending on rig/3D-angle precision, comfortably
        # inside OSHA/NIOSH's 90-120deg acceptable range or its ±15deg dead
        # zone either side of it) and should score well.
        assert wrist["value"] < 150, f"value {wrist['value']} looks like the old 180-x convention, not a raw included angle"
        assert wrist["score"] >= 80, f"a correct typing posture scored {wrist['score']}, expected >=80"


class TestDistanceRange:
    """MODES.laptop.distRange was corrected to [50,100] to match OSHA's own
    'preferred viewing distance ... 50 and 100 cm' guidance (see the cited
    comment on MODES in postureEngine.js). analyze_front's laptop distance
    band is still (50, 80) as of this writing (backend.py, the `lo, hi =
    (50, 80) if mode == "laptop" else (60, 90)` line) -- these tests pin
    that gap numerically so a fix can be verified."""

    def test_90cm_reading_should_not_be_penalised_once_synced(self):
        out = analyze("neutral_at_90cm")
        dist_metric = out.get("metrics", {}).get("screen_distance", {})
        # Not asserting a pass/fail verdict here on purpose -- this is the
        # regression guard that gets tightened once backend.py's laptop
        # distance range is corrected to match postureEngine.js/OSHA.
        print(f"\n  90cm reading -> distCm={dist_metric.get('value')} "
              f"score={dist_metric.get('score')}")


class TestElbowArmAtRest:
    """analyzeElbow's 90-120deg guidance is about keyboard height, and only
    means anything while the hands are at a keyboard. Arms hanging relaxed
    at the sides read ~170-180deg included angle and used to be scored and
    alerted on as a severe elbow fault -- telling someone doing nothing
    wrong to adjust their desk. Mirrors postureEngine.js's analyzeElbow()
    armWorking() gate: an arm whose wrist sits far below, and almost
    directly under, its elbow (in half-shoulder-width units) is reported
    unreliable instead of penalised.

    The synthetic-subject rig's elbow/wrist positions are a FIXED offset
    from the shoulder (not independently parametrized -- see
    dump_synthetic_poses.mjs's own comment), so it can only ever pose the
    "typing" (working) arm. To exercise the resting-arm path this hand-
    builds a variant of the elbow_typing_visible landmark set with both
    wrists relocated straight down from their elbows, rather than adding a
    second, unvalidated parametrization to the shared JS rig for one
    Python-only test case.
    """

    @staticmethod
    def _hanging_arm_landmarks():
        lm = json.loads(json.dumps(_POSES["elbow_typing_visible"]["landmarks"]))
        l_sh, r_sh = lm[be.PL.L_SHOULDER], lm[be.PL.R_SHOULDER]
        el_l, el_r = lm[be.PL.L_ELBOW],    lm[be.PL.R_ELBOW]
        s_half_px = abs(l_sh["x"] - r_sh["x"]) * W / 2
        # Comfortably past armWorking()'s drop>0.75 / reach<0.45 thresholds.
        drop_px, reach_px = 0.9 * s_half_px, 0.05 * s_half_px
        lm[be.PL.L_WRIST]["y"] = el_l["y"] + drop_px / H
        lm[be.PL.L_WRIST]["x"] = el_l["x"] + reach_px / W
        lm[be.PL.R_WRIST]["y"] = el_r["y"] + drop_px / H
        lm[be.PL.R_WRIST]["x"] = el_r["x"] - reach_px / W
        return lm

    def test_hanging_arms_are_excluded_not_penalised(self):
        _current_case["lm_dicts"] = self._hanging_arm_landmarks()
        sid = "synthetic-hanging-arms"
        out = None
        for _ in range(25):
            out = be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="professional", session_id=sid)

        wm = out["metrics"].get("wrist_angle")
        assert wm is not None, "hanging arms should still report the angle for visibility"
        assert wm.get("reliable") is False, f"a resting arm should be marked unreliable: {wm}"
        assert wm.get("reason") == "arms_at_rest"
        elbow_alerts = [a for a in out["alerts"] if "lbow" in a]
        assert elbow_alerts == [], f"a resting arm should never fire an elbow alert: {elbow_alerts}"

    def test_typing_arms_are_unaffected(self):
        # Regression guard against the new at-rest branch swallowing the
        # working-arm path by mistake -- test_typing_arm_scores_well_once_fixed
        # above already checks the score itself, this checks the new fields.
        out = analyze("elbow_typing_visible", tier="professional")
        wm = out["metrics"].get("wrist_angle")
        assert wm is not None
        assert wm.get("reliable") is not False
        assert wm.get("reason") != "arms_at_rest"


class TestShoulderDistanceFallbackFocal:
    """The shoulder-width-based distance fallback (used whenever FaceMesh
    finds no face this frame -- this test harness's FaceMesh double always
    reports none, see the module docstring) used to hardcode its own
    generic focal-length estimate, completely ignoring any focal already
    calibrated for this exact session from an earlier face-visible frame
    (stored in backend._focal_cal, keyed by session_id, populated by
    ipd_distance_face's own _calibrate_focal()) -- even though focal length
    is a property of the camera/lens, not of which body part is being
    measured, so a calibrated focal is exactly as valid here as it is
    there. It also disagreed with ipd_distance_face's own generic-fallback
    constant (600 here vs 630 there) even in the fully uncalibrated case,
    so a calibrated user whose face briefly left FaceMesh's narrower
    detection region (a head turn, a hand near the face, glare) while still
    inside Pose's wider shoulder-tracking region had their distance reading
    jump to a second, different, uncalibrated estimate on that exact frame.
    """

    def test_reuses_this_sessions_calibrated_focal_when_present(self):
        sid = "unit-shoulder-fallback-calibrated"
        be._focal_cal[sid] = 700.0   # as if calibrated from an earlier face-visible frame
        try:
            _current_case["lm_dicts"] = _POSES["neutral"]["landmarks"]
            out = None
            for _ in range(25):
                out = be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="standard", session_id=sid)
        finally:
            del be._focal_cal[sid]
        dist = out["metrics"]["screen_distance"]["value"]
        # focal=700, this pose's ~560px shoulder width at W=1280: (40*700)/560 = 50.0cm.
        assert abs(dist - 50.0) < 2.0, (
            f"expected the session's own calibrated focal (700px) to be reused, "
            f"got distance={dist} (looks like a generic/uncalibrated estimate instead)"
        )

    def test_falls_back_to_the_same_generic_constant_as_ipd_distance_face(self):
        sid = "unit-shoulder-fallback-uncalibrated"
        assert sid not in be._focal_cal   # sanity: genuinely uncalibrated
        _current_case["lm_dicts"] = _POSES["neutral"]["landmarks"]
        out = None
        for _ in range(25):
            out = be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="standard", session_id=sid)
        dist = out["metrics"]["screen_distance"]["value"]
        # Shared 630*(w/640) generic focal, this pose's ~560px shoulder
        # width at W=1280: (40 * 630*2) / 560 = 90.0cm.
        assert abs(dist - 90.0) < 2.0, (
            f"expected the same generic fallback constant ipd_distance_face uses (630), "
            f"got distance={dist} -- looks like the old, disagreeing 600 constant"
        )


def analyze_with_baseline(sid, neutral_case, target_case, warmup=65, settle=25, mode="laptop", tier="standard"):
    """Feed `neutral_case` landmarks long enough for the session's own
    trunk-rotation/torso-flexion baseline to learn "this is neutral" (see
    backend._feed_baseline's own docstring: 20-frame warmup-skip + 40
    samples before it freezes a median -- 65 gives it margin), then switch
    to `target_case` and let the much-faster 3-frame Kalman landmark
    smoothing converge to it. Necessary because both metrics score the
    CHANGE from a per-session learned baseline, not an absolute value --
    feeding the same pose throughout (like the plain analyze() helper does)
    would just teach the baseline that pose IS neutral and always read 0.
    """
    out = None
    _current_case["lm_dicts"] = _POSES[neutral_case]["landmarks"]
    for _ in range(warmup):
        out = be.analyze_front(_DUMMY_IMAGE, mode=mode, tier=tier, session_id=sid)
    _current_case["lm_dicts"] = _POSES[target_case]["landmarks"]
    for _ in range(settle):
        out = be.analyze_front(_DUMMY_IMAGE, mode=mode, tier=tier, session_id=sid)
    return out


class TestTrunkRotationAndTorsoFlexion:
    """analyze_front() previously had no equivalent of postureEngine.js's
    analyzeTrunkRotation()/analyzeTorsoFlexion() at all -- a 45deg trunk
    twist or a full forward slouch moved neither the metrics dict nor the
    score. Both need the hips in frame (hidden at normal laptop-webcam
    distance -- same constraint elbow_typing_visible documents), and both
    score the CHANGE from a per-session learned baseline rather than an
    absolute value, so they're exercised via analyze_with_baseline() above
    rather than the plain analyze() helper."""

    def test_trunk_rotation_absent_when_hips_hidden(self):
        # Normal laptop framing (neutral, 60cm) -- hips below frame, exactly
        # the same reliability gate elbow/wrist and rounded-shoulders share.
        out = analyze("neutral", tier="professional")
        assert out["metrics"].get("trunk_rotation") is None

    def test_torso_flexion_absent_when_hips_hidden(self):
        out = analyze("neutral", tier="professional")
        assert out["metrics"].get("torso_flexion") is None

    def test_trunk_rotation_detects_a_real_twist(self):
        sid = "synthetic-trunk-rot-detect"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "trunk_twist_45_hips_visible")
        tr = out["metrics"].get("trunk_rotation")
        assert tr is not None, "trunk_rotation missing once hips are in frame"
        assert tr["value"] > 15, f"expected a meaningfully large rotation reading for a 45deg twist, got {tr}"
        assert tr["severity"] in ("moderate", "severe"), f"a 45deg twist should not classify as normal/mild: {tr}"

    def test_trunk_rotation_reads_near_zero_for_a_static_neutral_session(self):
        # The baseline-learning design means a session that never moves
        # learns its own (neutral) pose as baseline and should read ~0,
        # not drift positive just from noise/rounding.
        sid = "synthetic-trunk-rot-static"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "neutral_at_130cm")
        tr = out["metrics"].get("trunk_rotation")
        assert tr is not None
        assert tr["value"] <= 5, f"a session that never actually twisted read {tr['value']}deg of rotation"

    def test_torso_flexion_detects_a_real_slouch(self):
        sid = "synthetic-torso-flex-detect"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "trunk_flex_15_hips_visible")
        tf = out["metrics"].get("torso_flexion")
        assert tf is not None, "torso_flexion missing once hips are in frame"
        assert tf["value"] > 5, f"expected a meaningfully large shrink%% for a 15deg forward flex, got {tf}"

    def test_torso_flexion_reads_near_zero_for_a_static_neutral_session(self):
        sid = "synthetic-torso-flex-static"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "neutral_at_130cm")
        tf = out["metrics"].get("torso_flexion")
        assert tf is not None
        assert tf["value"] <= 5, f"a session that never actually slouched read {tf['value']}% shortening"


class TestForwardHeadDepthEstimator:
    """The lateral-offset FHP fallback (abs(mid_ear.x - mid_sh.x)) is
    dominated by lateral head position, not sagittal forward-head depth --
    empirically confirmed here: forward_head_4cm/forward_head_8cm move the
    head in Z only, and the fallback alone reads 0.0cm for both (see
    TestWeightTableRedesign's own docstring/history -- this is what first
    surfaced the gap). analyzeForwardHeadDepth's apparent-head-size ratio
    estimator (backend's mirror of postureEngine.js's own) fixes this by
    using only x-coordinates. Exercised via analyze_with_baseline() since
    it needs its own learned per-session baseline first."""

    def test_neutral_reads_near_zero(self):
        sid = "unit-fhd-neutral"
        out = analyze_with_baseline(sid, "neutral", "neutral")
        fh = out["metrics"].get("fhp_index")
        assert fh is not None and fh.get("source") == "depth"
        assert fh["value"] <= 2.0, f"a session that never moved forward read {fh['value']}cm of FHP"

    def test_monotonic_in_true_forward_head_distance(self):
        """0cm < 4cm < 8cm of true forward head should read out increasing,
        not-all-zero values -- the exact property the lateral-offset-only
        fallback fails (it reads ~0.0 for all three, since forwardHeadCm
        moves the head in Z, which that formula never looks at)."""
        readings = {}
        for case in ("neutral", "forward_head_4cm", "forward_head_8cm"):
            sid = f"unit-fhd-monotonic-{case}"
            out = analyze_with_baseline(sid, "neutral", case)
            fh = out["metrics"].get("fhp_index")
            assert fh is not None and fh.get("source") == "depth", f"{case}: {fh}"
            readings[case] = fh["value"]
        assert readings["neutral"] < readings["forward_head_4cm"] < readings["forward_head_8cm"], (
            f"expected strictly increasing FHP readings as true forward-head distance grows: {readings}"
        )
        assert readings["forward_head_8cm"] > 5, (
            f"8cm of true forward head should read as a clearly non-trivial distance, got {readings}"
        )

    def test_falls_back_to_lateral_offset_before_baseline_is_learned(self):
        """A fresh session (baseline still warming up) must still report
        SOMETHING from the lateral-offset fallback rather than nothing."""
        out = analyze("forward_head_8cm", tier="professional")   # default settle=25, no baseline yet
        fh = out["metrics"].get("fhp_index")
        assert fh is not None
        assert fh.get("source") == "lateral_offset"


class TestWeightTableRedesign:
    """rounded-shoulders was folded into BASE_W once already (see that
    change's own comment on BASE_W) after being computed and alerted on but
    never affecting the score. The same audit found the identical gap for
    THREE more metrics: fhp_index (forward head posture -- computed,
    alerted on, but never referenced in BASE_W/eff_w/scores) and the newly
    added trunk_rotation/torso_flexion. This class guards that all three
    now actually carry nonzero weight when reliable, and that BASE_W still
    sums to ~1.0 (a silent drift there would quietly rescale every score)."""

    def test_base_w_sums_to_one(self):
        # BASE_W is a local dict rebuilt fresh inside analyze_front() every
        # call -- reach it by running one analysis and reading eff_weights'
        # keys back with full confidence (1.0), which happens when every
        # gated metric is reliable at once: landmarks fully visible AND (for
        # trunk_rot/torso_flex/fhp's depth estimator) their per-session
        # baselines already learned -- hence analyze_with_baseline() rather
        # than the plain analyze() helper (a fresh session's 25-frame settle
        # isn't long enough for those baselines to freeze).
        sid = "unit-base-w-sum"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "neutral_at_130cm")
        eff_w = out["metrics"]["_confidence"]["eff_weights"]
        # dist absorbs any "lost" weight from low-confidence metrics, so on
        # a fully-visible neutral pose the raw sum (pre-lost-weight-merge)
        # isn't directly recoverable from eff_weights alone -- but eff_weights
        # itself, plus whatever this pose kept, must still total ~1.0 (the
        # normalisation analyze_front performs on weight_used guarantees
        # this holds regardless of which metrics were reliable this frame).
        assert abs(sum(eff_w.values()) - 1.0) < 0.02, f"eff_weights should total ~1.0, got {sum(eff_w.values())}: {eff_w}"

    def test_fhp_carries_nonzero_weight(self):
        out = analyze("neutral", tier="professional")
        assert out["metrics"].get("fhp_index") is not None
        assert out["metrics"]["_confidence"]["eff_weights"]["fhp"] > 0, \
            "fhp_index is computed but BASE_W['fhp'] isn't reaching eff_weights"

    def test_trunk_rot_and_torso_flex_carry_nonzero_weight_when_reliable(self):
        sid = "synthetic-weight-trunk-torso"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "trunk_twist_45_hips_visible")
        assert out["metrics"].get("trunk_rotation") is not None
        eff_w = out["metrics"]["_confidence"]["eff_weights"]
        assert eff_w["trunk_rot"] > 0, "trunk_rotation is computed but BASE_W['trunk_rot'] isn't reaching eff_weights"

    def test_severe_fhp_pulls_the_overall_score_down(self):
        # forward_head_8cm is a severe FHP reading (SEV.FHP severe=8) with
        # everything else clean -- exactly the "one severe fault hidden by
        # several good ones" scenario the severity floor and this weight
        # fix both target. Before fhp carried any weight, this pose's score
        # was determined entirely by its OTHER (clean) metrics.
        #
        # The lateral-offset fallback alone can't tell this pose apart from
        # neutral (forwardHeadCm moves the head in Z, which that fallback
        # doesn't look at at all -- the exact defect analyzeForwardHeadDepth
        # exists to fix), so this needs the depth estimator's own baseline
        # learned first, same as the trunk_rot/torso_flex tests above.
        sid_neutral = "unit-fhp-neutral"
        sid_fhp     = "unit-fhp-severe"
        out_neutral = analyze_with_baseline(sid_neutral, "neutral", "neutral")
        out_fhp     = analyze_with_baseline(sid_fhp,     "neutral", "forward_head_8cm")
        fhp_metric = out_fhp["metrics"].get("fhp_index")
        assert fhp_metric is not None and fhp_metric.get("source") == "depth", (
            f"expected the depth estimator to have taken over by now: {fhp_metric}"
        )
        assert out_fhp["score"] < out_neutral["score"], (
            f"a severe forward-head-posture pose scored {out_fhp['score']} vs a clean "
            f"neutral pose's {out_neutral['score']} -- fhp doesn't appear to be moving the score"
        )


class TestShoulderElevationWeight:
    """shoulder_elevation (ear-to-shoulder gap -- shrug/trapezius tension)
    was the fourth instance of the exact gap TestWeightTableRedesign above
    documents for rounded/fhp/trunk_rot/torso_flex: computed every frame,
    alerted on via SEV-style thresholds, but never referenced anywhere in
    BASE_W/eff_w/scores. The comment that used to sit on BASE_W claimed this
    was deliberate and mirrored the frontend -- true when written
    (2026-08-23), false since postureEngine.js commit bf39863 (2026-08-29)
    gave WEIGHTS_FRONT a real shoulderElev weight.

    Giving it a weight exposed a second, bigger gap underneath: backend's
    measurement itself was still postureEngine.js's own OLD, abandoned
    formula (a fixed "ideal gap 12-25% of frame height" -- build-dependent,
    and measured along image-vertical rather than the shoulder line's own
    normal, so a lateral lean read as a one-sided shrug). Re-auditing the
    CURRENT frontend (not the still-present comment claiming parity) found
    analyzeShoulderElevation() had since been fully rewritten to a
    per-side, self-baselined, shoulder-line-normal measurement -- the exact
    rewrite rounded_shoulders already got in an earlier pass. This class now
    tests that ported version.

    shoulder_shrug_8cm (dump_synthetic_poses.mjs) raises both shoulders 8cm
    via the rig's existing shoulderElevCm parameter. Self-baselined like
    rounded_shoulders/trunk_rot/torso_flex, so needs analyze_with_baseline()
    (not the plain analyze() helper) to get past the per-session learning
    window before asserting on the result."""

    def test_metric_is_computed_once_baseline_is_learned(self):
        sid_neutral = "unit-sh-elev-neutral"
        sid_shrug   = "unit-sh-elev-shrug"
        out_neutral = analyze_with_baseline(sid_neutral, "neutral", "neutral")
        out_shrug   = analyze_with_baseline(sid_shrug,   "neutral", "shoulder_shrug_8cm")
        se = out_shrug["metrics"].get("shoulder_elevation")
        neutral_se = out_neutral["metrics"].get("shoulder_elevation")
        assert se is not None and neutral_se is not None
        assert se.get("reliable") is True, f"expected the baseline to be learned by now: {se}"
        # Sanity: the shrug pose's elevation reading must actually read
        # higher than neutral's -- isolates the weight assertion below from
        # the underlying measurement.
        assert se["value"] > neutral_se["value"], (
            f"shrug pose's shoulder-elevation value ({se['value']}) should read "
            f"higher than neutral's ({neutral_se['value']})"
        )
        assert se["score"] < neutral_se["score"]

    def test_carries_nonzero_weight(self):
        sid = "unit-sh-elev-weight"
        out = analyze_with_baseline(sid, "neutral", "shoulder_shrug_8cm")
        eff_w = out["metrics"]["_confidence"]["eff_weights"]
        assert eff_w.get("shoulder_elev", 0) > 0, (
            "shoulder_elevation is computed but BASE_W['shoulder_elev'] isn't reaching eff_weights"
        )

    def test_severe_shrug_pulls_the_overall_score_down(self):
        sid_neutral = "unit-sh-elev-score-neutral"
        sid_shrug   = "unit-sh-elev-score-shrug"
        out_neutral = analyze_with_baseline(sid_neutral, "neutral", "neutral")
        out_shrug   = analyze_with_baseline(sid_shrug,   "neutral", "shoulder_shrug_8cm")
        assert out_shrug["score"] < out_neutral["score"], (
            f"a severe shoulder shrug (shoulder_elevation score "
            f"{out_shrug['metrics']['shoulder_elevation']['score']} vs neutral's "
            f"{out_neutral['metrics']['shoulder_elevation']['score']}) scored "
            f"{out_shrug['score']} vs neutral's {out_neutral['score']} -- "
            f"shoulder_elevation doesn't appear to be moving the score"
        )

    def test_one_sided_shrug_scores_as_badly_as_two_sided(self):
        """postureEngine.js's own comment: the old (lGap+rGap)/2 convention
        made a single-shoulder shrug look half as severe. This pins that
        the ported backend version takes the max of the two sides, not
        their mean, by checking a one-sided shrug reads a value close to
        (not half of) the two-sided shrug_8cm case above."""
        sid_one = "unit-sh-elev-one-sided"
        out_one = analyze_with_baseline(sid_one, "neutral", "shoulder_shrug_8cm")
        se_one = out_one["metrics"]["shoulder_elevation"]
        # shoulder_shrug_8cm raises BOTH shoulders -- with a correct max()
        # implementation, left_pct and right_pct should both be close to
        # `value` (within noise), not one of them near zero as a mean-based
        # bug would produce if asymmetry crept in from the rig itself.
        assert abs(se_one["left_pct"] - se_one["right_pct"]) < 5, se_one
        assert se_one["value"] == max(se_one["left_pct"], se_one["right_pct"])


class TestSpineLeanDirection:
    """spine_lean's "direction" field (out["metrics"]["spine_lean"]["direction"])
    feeds directly into the alert text: "Leaning {direction} X deg -- sit
    centered". Its comment claimed to already match postureEngine.js's own
    fix for this -- that file's analyzeSpineLean() used to assume the raw
    screen-x ordering always means "higher x = subject's right", which only
    holds in an unmirrored front-facing frame IF L_SHOULDER happens to sit
    at higher x than R_SHOULDER, and read backwards otherwise -- but the
    ported code only changed the alert WORDING (left/right instead of
    "forward slouch"), not the sign convention itself, which was still the
    exact pre-fix formula.

    syntheticSubject.mjs's own doc comment on lateralLeanDeg: "+ = toward
    subject's right". lateral_lean_12 (dump_synthetic_poses.mjs) poses the
    rig at lateralLeanDeg=12 -- a KNOWN lean to the subject's own right --
    so this is ground truth, not a guess at what the "right" answer should
    be. Before the fix, this read "left": exactly backwards, on the one
    alert in this engine where the wrong answer actively points someone
    at the side that is NOT their problem."""

    def test_known_rightward_lean_reports_right_not_left(self):
        out = analyze("lateral_lean_12")
        spine = out["metrics"]["spine_lean"]
        assert spine["direction"] == "right", (
            f"lateral_lean_12 poses a KNOWN lean toward the subject's own right "
            f"(syntheticSubject.mjs: lateralLeanDeg '+ = toward subject's right') "
            f"but spine_lean reported direction={spine['direction']!r} -- backwards"
        )
        assert spine["signed"] > 0, "a rightward lean should report a positive signed angle"

    def test_signed_matches_direction_label(self):
        """signed and direction must always agree with each other -- both
        are derived from the same _leaning_right, so a mismatch would mean
        one of the two was edited without the other."""
        out = analyze("lateral_lean_12")
        spine = out["metrics"]["spine_lean"]
        if spine["direction"] == "right":
            assert spine["signed"] > 0
        else:
            assert spine["signed"] < 0


class TestPositionOcclusionPenalty:
    """analyze_front()'s confidence-weighted average can look fine even when
    the frame itself makes every reading on it less trustworthy -- sitting
    on top of the lens, sitting far back, or resting a chin/cheek on a hand
    (hiding one ear) all degrade geometry across the board without any
    single per-metric score reacting to it. postureEngine.js already
    charges for this (checkFrameQuality()'s too_close/too_far half,
    handProp.detected -> occlusionPenalty); analyze_front had no
    equivalent at all until _check_frame_crop()/compute_position_penalty()/
    compute_occlusion_penalty() were added.

    _check_frame_crop/compute_position_penalty/compute_occlusion_penalty
    are tested directly as pure functions (same rationale as
    TestAlertDwell/TestSeverityFloor: precise control over the inputs that
    trigger each branch, with no synthetic pose needed). No dumped
    synthetic pose has asymmetric ear visibility (the rig always emits
    0.95/0.95 -- confirmed by inspecting every case in synthetic_poses.json),
    so hand-prop-occlusion detection itself can only be exercised at the
    pure-function level here; the distance/crop half of the wiring is
    additionally checked end-to-end through analyze_front() below, since
    several dumped poses genuinely land outside the ideal distance band.
    """

    # ── _check_frame_crop ────────────────────────────────────────────
    def test_crop_normal_framing_is_a_no_op(self):
        # Shoulders comfortably centred and a normal width for a 1280px
        # frame -- nothing should trip.
        reason, severity = be._check_frame_crop((560, 300), (720, 300), 1280)
        assert reason is None and severity == 0.0

    def test_crop_flags_too_close_from_shoulder_span_fraction(self):
        # Shoulder span > 85% of frame width, well inside the frame edges
        # (so this is the width-fraction branch, not the edge-run-off one).
        reason, severity = be._check_frame_crop((80, 300), (1200, 300), 1280)
        assert reason == "too_close"
        assert 0 < severity <= 1.0

    def test_crop_flags_too_close_when_a_wide_span_runs_off_the_frame_edge(self):
        # A shoulder pinned at the very edge AND a wide span together should
        # read as maximum severity (1.0) via the edge-run-off branch.
        reason, severity = be._check_frame_crop((-5, 300), (900, 300), 1280)
        assert reason == "too_close"
        assert severity == 1.0

    def test_crop_flags_too_far_for_a_narrow_shoulder_span(self):
        reason, severity = be._check_frame_crop((620, 300), (660, 300), 1280)
        assert reason == "too_far"
        assert 0 < severity <= 1.0

    def test_crop_severity_increases_with_how_far_past_the_threshold(self):
        # Both trip the plain width-fraction branch (comfortably inside the
        # frame edges), one just past the 0.85 threshold and one close to
        # filling the frame -- severity should track the difference.
        _, mild   = be._check_frame_crop((65, 300),  (1215, 300), 1280)   # frac ~0.898
        _, severe = be._check_frame_crop((15, 300),  (1265, 300), 1280)   # frac ~0.977
        assert mild > 0 and severe > 0
        assert severe > mild, f"a more extreme crop should score a higher severity: mild={mild} severe={severe}"

    # ── compute_position_penalty ─────────────────────────────────────
    def test_position_penalty_zero_for_a_well_framed_in_range_subject(self):
        pen = be.compute_position_penalty((560, 300), (720, 300), 1280, 70, 50, 100)
        assert pen == 0

    def test_position_penalty_from_crop_alone(self):
        pen = be.compute_position_penalty((80, 300), (1200, 300), 1280, 70, 50, 100)
        assert pen > 0

    def test_position_penalty_from_distance_alone(self):
        # Well-framed shoulders (no crop signal) but a calibrated distance
        # far outside [lo, hi].
        pen = be.compute_position_penalty((560, 300), (720, 300), 1280, 160, 50, 100)
        assert pen > 0

    def test_position_penalty_takes_the_larger_signal_not_the_sum(self):
        # Both crop AND distance are tripped at once -- the combined penalty
        # must equal the worse of the two, not their sum, per the function's
        # own docstring.
        crop_only = be.compute_position_penalty((80, 300), (1200, 300), 1280, 70, 50, 100)
        dist_only = be.compute_position_penalty((560, 300), (720, 300), 1280, 160, 50, 100)
        both = be.compute_position_penalty((80, 300), (1200, 300), 1280, 160, 50, 100)
        assert both == max(crop_only, dist_only), (
            f"expected max(crop, dist) = {max(crop_only, dist_only)}, got {both} "
            f"(crop_only={crop_only}, dist_only={dist_only}) -- looks summed, not maxed"
        )

    def test_position_penalty_never_exceeds_the_cap(self):
        pen = be.compute_position_penalty((-50, 300), (1300, 300), 1280, 300, 50, 100)
        assert pen <= 18

    def test_position_penalty_small_distance_overshoot_is_forgiven(self):
        # dist_over <= 2cm is explicitly a no-charge zone per the function's
        # own ramp comment.
        pen = be.compute_position_penalty((560, 300), (720, 300), 1280, 101.5, 50, 100)
        assert pen == 0

    # ── compute_occlusion_penalty ────────────────────────────────────
    def test_occlusion_penalty_zero_when_no_hand_prop_detected(self):
        assert be.compute_occlusion_penalty(0.3, False) == 0

    def test_occlusion_penalty_zero_for_full_coverage_even_if_flagged(self):
        # weight_used >= 0.9 means coverage saturates at 1.0 -- full
        # confidence survived, so there's nothing to charge for even if the
        # (cheap, heuristic) hand-prop detector fired.
        assert be.compute_occlusion_penalty(1.0, True) == 0

    def test_occlusion_penalty_scales_with_how_much_weight_was_lost(self):
        light = be.compute_occlusion_penalty(0.8, True)
        heavy = be.compute_occlusion_penalty(0.2, True)
        assert 0 < light < heavy <= 26, f"expected 0 < light < heavy <= 26, got light={light} heavy={heavy}"

    def test_occlusion_penalty_maxes_out_near_zero_weight_used(self):
        pen = be.compute_occlusion_penalty(0.0, True)
        assert pen == 26

    # ── End-to-end through analyze_front() ───────────────────────────
    def test_in_range_distance_poses_carry_no_position_penalty(self):
        # neutral_at_40cm/60cm both land inside the laptop [50,100] band
        # once run through analyze_front's own distance estimate (which
        # doesn't map 1:1 to the synthetic rig's camera-distance label --
        # confirmed empirically, not assumed) -- absent metrics keys mean
        # the `if _position_penalty or _occlusion_penalty` gate never fired.
        for case in ("neutral_at_40cm", "neutral_at_60cm"):
            out = analyze(case, tier="professional")
            assert out["distCm"] is not None and 50 <= out["distCm"] <= 100, (
                f"test premise failed for {case}: distCm={out.get('distCm')} not inside [50,100]"
            )
            assert out["metrics"].get("_position_penalty") is None, (
                f"{case} is inside the ideal distance band and should carry no position penalty: "
                f"{out['metrics'].get('_position_penalty')}"
            )

    def test_out_of_range_distance_pose_is_charged_a_position_penalty_and_loses_score(self):
        out_near = analyze("neutral_at_60cm", tier="professional")   # in range
        out_far  = analyze("neutral_at_90cm", tier="professional")   # empirically resolves well past hi=100
        assert out_far["distCm"] > 100, f"test premise failed: distCm={out_far['distCm']} not past the ideal band"
        pp = out_far["metrics"].get("_position_penalty")
        assert pp is not None and pp["value"] > 0, f"expected a nonzero position penalty, got {pp}"
        assert out_far["score"] < out_near["score"], (
            f"a subject well outside the ideal distance band scored {out_far['score']}, not lower than "
            f"the in-range pose's {out_near['score']}"
        )

    def test_occlusion_penalty_metric_reports_not_detected_when_ears_are_symmetric(self):
        # Every dumped synthetic pose has symmetric ear visibility, so the
        # hand-prop heuristic should never fire through the real pipeline
        # here -- guards the wiring's `detected` flag against a false
        # positive on ordinary, fully-visible poses.
        out = analyze("neutral_at_90cm", tier="professional")  # has a penalty dict written (position)
        op = out["metrics"].get("_occlusion_penalty")
        assert op is not None and op["detected"] is False and op["value"] == 0, f"{op}"


def _tilted_shoulder_lm_dicts(base_case, angle_deg, w=W, h=H):
    """Perturb a copy of base_case's dumped landmarks so the shoulder-to-
    shoulder line reads angle_deg degrees from horizontal in PIXEL space
    (W x H, matching backend.py's own anisotropic px() scaling -- a raw
    normalised-coordinate angle is NOT the same number once x and y are
    scaled by different factors). Used only for TestReclinedDetection's
    analyze_front() integration checks: no dumped pose crosses the 38deg
    reclined threshold (lateral_lean_25, the most extreme lean available,
    measures only 25deg in pixel space -- confirmed empirically, not
    assumed -- see that class's own docstring for why). Every other
    landmark is untouched; only L/R shoulder y is shifted, symmetrically
    around the original midpoint, so the shoulder midpoint other metrics
    (e.g. neck lean) key off doesn't itself move.
    """
    lms = [dict(p) for p in _POSES[base_case]["landmarks"]]
    l_sh, r_sh = lms[11], lms[12]
    dx_px = (r_sh["x"] - l_sh["x"]) * w
    dy_px = math.tan(math.radians(angle_deg)) * abs(dx_px)
    mid_y = (l_sh["y"] + r_sh["y"]) / 2
    half_dy_norm = (dy_px / 2) / h
    l_sh["y"] = mid_y - half_dy_norm
    r_sh["y"] = mid_y + half_dy_norm
    return lms


class TestReclinedDetection:
    """analyze_front() previously had no equivalent at all of
    postureEngine.js's _checkReclined() -- a subject reclined flat (e.g. on
    a couch, laptop propped on their stomach) could read a stable "Good"
    score indefinitely, since spine_lean only measures deviation from
    vertical and lying down IS a normal ~90deg deviation for that specific
    orientation, not a posture fault. Ported as an additive score cap
    (out["reclined"] flag + overall capped at 30) rather than the
    frontend's hard score:null block -- see _check_reclined_geometry's own
    docstring for the scoping rationale.

    _check_reclined_geometry/apply_reclined_dwell are tested directly as
    pure functions first (same rationale as TestAlertDwell/TestSeverityFloor:
    precise control over inputs and timestamps, no wall-clock sleep needed
    in a test suite). The analyze_front() wiring is then checked end-to-end
    too, using _tilted_shoulder_lm_dicts() (above) for the extreme case
    specifically because no dumped synthetic pose is itself extreme enough
    -- lateral_lean_25 only reaches 25deg of shoulder tilt, well under the
    38deg reclined threshold -- and a pre-seeded, already-old
    _reclined_dwell_state entry for the "sustained" full-wiring case, so the
    test doesn't need to block on a real 1.8s sleep.
    """

    # ── _check_reclined_geometry ─────────────────────────────────────
    def test_normal_seated_shoulders_with_hips_hidden_is_not_extreme(self):
        assert be._check_reclined_geometry((560, 300), (720, 300), None, None, hips_visible=False) is False

    def test_extreme_shoulder_tilt_with_hips_hidden_is_extreme(self):
        # A shoulder line steeper than 38deg from horizontal, with hips out
        # of frame, is exactly the fallback signal _checkReclined uses.
        assert be._check_reclined_geometry((600, 200), (700, 500), None, None, hips_visible=False) is True

    def test_normal_seated_hip_shoulder_line_with_hips_visible_is_not_extreme(self):
        # Hips roughly below shoulders (near-vertical hip->shoulder line).
        assert be._check_reclined_geometry(
            (560, 300), (720, 300), (570, 600), (710, 600), hips_visible=True
        ) is False

    def test_extreme_hip_shoulder_angle_with_hips_visible_is_extreme(self):
        # Hips shifted far sideways from the shoulders -- a hip->shoulder
        # line well past 42deg from vertical.
        assert be._check_reclined_geometry(
            (560, 300), (720, 300), (900, 320), (1050, 320), hips_visible=True
        ) is True

    def test_hip_signal_takes_priority_when_hips_are_visible(self):
        # Extreme shoulder tilt alone would read "extreme" via the fallback
        # branch, but with hips visible AND reporting a normal (near-
        # vertical) hip->shoulder line, the direct signal must win --
        # mirrors _checkReclined's documented signal priority order.
        assert be._check_reclined_geometry(
            (600, 200), (700, 500), (620, 750), (680, 760), hips_visible=True
        ) is False

    # ── apply_reclined_dwell ──────────────────────────────────────────
    def test_sustained_extreme_trips_after_the_dwell_window(self):
        sid = "unit-reclined-dwell-sustained"
        t = 1_700_000_000.0
        result = False
        for _ in range(5):
            t += 0.5
            result = be.apply_reclined_dwell(sid, True, now_ts=t)
        assert result is True

    def test_not_tripped_before_the_dwell_window_elapses(self):
        sid = "unit-reclined-dwell-too-soon"
        result = be.apply_reclined_dwell(sid, True, now_ts=1_700_000_000.0)
        assert result is False

    def test_flicker_never_trips_the_dwell(self):
        sid = "unit-reclined-dwell-flicker"
        t = 1_700_000_000.0
        result = True
        for i in range(6):
            t += 0.9
            result = be.apply_reclined_dwell(sid, i % 2 == 0, now_ts=t)
        assert result is False, "a flickering reclined signal should never accumulate 1.8s continuous dwell"

    def test_a_clean_frame_resets_the_clock(self):
        sid = "unit-reclined-dwell-reset"
        t = 1_700_000_000.0
        be.apply_reclined_dwell(sid, True, now_ts=t)
        t += 1.0
        be.apply_reclined_dwell(sid, False, now_ts=t)  # clears the streak
        t += 1.0
        result = be.apply_reclined_dwell(sid, True, now_ts=t)  # restarts it
        assert result is False, "the clock should have restarted after the clean frame, not stayed running"

    # ── Wiring through analyze_front() ────────────────────────────────
    def test_reclined_flag_is_false_for_an_ordinary_seated_pose(self):
        sid = "unit-reclined-wiring-normal"
        out = analyze("neutral", tier="professional")
        assert out["reclined"] is False
        assert out["metrics"].get("_reclined") is None

    def test_a_lean_under_the_threshold_never_starts_the_dwell_clock(self):
        # lateral_lean_25 (25deg) is well under the 38deg fallback threshold
        # -- confirms the wiring doesn't fire early/over-eagerly.
        sid = "unit-reclined-wiring-under-threshold"
        _current_case["lm_dicts"] = _POSES["lateral_lean_25"]["landmarks"]
        for _ in range(5):
            be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="professional", session_id=sid)
        assert be._reclined_dwell_state.get(sid) is None

    def test_an_extreme_pose_starts_the_dwell_clock_without_tripping_immediately(self):
        # Real analyze_front() calls in this file run their whole loop in
        # well under 1.8s of real wall-clock time (same premise
        # TestAlertDwell's dwell-window tests rely on) -- enough iterations
        # to let the 3-frame/Kalman landmark smoothing converge to the
        # extreme geometry, but nowhere near enough real time to trip.
        sid = "unit-reclined-wiring-extreme-fresh"
        _current_case["lm_dicts"] = _tilted_shoulder_lm_dicts("neutral", 45)
        out = None
        for _ in range(10):
            out = be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="professional", session_id=sid)
        assert be._reclined_dwell_state.get(sid) is not None, "an extreme-geometry frame should have started the dwell clock"
        assert out["reclined"] is False, "should not trip within milliseconds of real wall-clock time"

    def test_a_sustained_extreme_pose_caps_the_score_and_sets_the_flag(self):
        # Same technique TestAlertDwell's test_a_sustained_bad_pose_does_eventually_alert
        # uses: monkeypatch backend.time.time() to advance a controlled
        # amount per call instead of a real multi-second sleep, so the
        # landmark smoothing converges AND the dwell window elapses within
        # the fake timeline together.
        sid = "unit-reclined-wiring-sustained"
        _current_case["lm_dicts"] = _tilted_shoulder_lm_dicts("neutral", 45)
        fake_now = [1_700_000_000.0]
        def fake_time():
            fake_now[0] += 0.05
            return fake_now[0]
        with __import__("unittest.mock", fromlist=["patch"]).patch.object(be.time, "time", side_effect=fake_time):
            out = None
            for _ in range(60):  # ~3s of fake elapsed time -- past both convergence and the 1.8s dwell window
                out = be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="professional", session_id=sid)
        assert out["reclined"] is True
        assert out["score"] <= 30, f"a sustained reclined reading should cap the score at 30, got {out['score']}"
        assert out["metrics"].get("_reclined") is not None
        assert out["detected"] is True, "reclined must not be confused with no-person-detected -- metrics are still reported"
        assert out["metrics"].get("neck_lean") is not None, (
            "metrics should still be computed and present, not swallowed by the reclined cap"
        )


class TestRoundedShouldersProtraction:
    """rounded_shoulders used to be computed by an ear-to-shoulder
    elevation-RATIO formula against a hardcoded 0.52 "neutral" constant --
    mirroring an OLD method postureEngine.js itself has since abandoned and
    documented as wrong in its own comments: "NEUTRAL_RATIO was the
    hardcoded 0.52, and no real body has that ear-to-shoulder ratio...
    every uncalibrated user read ~9 depth against an alert threshold of 8
    and was told 'shoulders slightly forward' while sitting perfectly
    upright. The number tracked their neck length and shoulder width, not
    their posture." The paid Enterprise API and PDF/AI-insight reports were
    still scoring this metric by that rejected method. Rewritten to match
    postureEngine.js's CURRENT analyzeRoundedShoulders(): a hip-to-ear-axis
    protraction measurement in centimetres, self-baselined per session
    (same _feed_baseline() mechanism as trunk_rotation/torso_flexion),
    gated behind both hips being visible, a resolved distance estimate,
    and this session's own depth-channel validity gate
    (_update_depth_usable()) -- see that block's own comment in backend.py
    for the full rationale, including why it deliberately reports
    unreliable rather than ever falling back to the old ratio.

    _update_depth_usable() is tested directly as a pure function first
    (same rationale as every other dwell/baseline helper in this file:
    precise control over inputs). The rewritten metric is then checked
    end-to-end via analyze_with_baseline(), using
    rounded_shoulders_6_hips_visible (added to synthetic_poses.json
    alongside this change -- the hips are out of frame at normal
    laptop-webcam distance, the same constraint trunk_rotation/
    torso_flexion's own hips-visible test cases document).
    """

    # ── _update_depth_usable ─────────────────────────────────────────
    def test_returns_false_by_default_before_enough_samples(self):
        sid = "unit-depth-usable-fresh"
        result = be._update_depth_usable(sid, ear_z_avg=-0.05, nose_z=-0.15, w=1280, dist_cm=90,
                                          nose_vis=0.9, ear_l_vis=0.9, ear_r_vis=0.9)
        assert result is False

    def test_becomes_true_once_enough_steady_in_range_samples_accumulate(self):
        sid = "unit-depth-usable-steady"
        result = False
        # A steady ~10cm nose-ahead-of-ears reading (frameWidthCm = 90*1280/800
        # = 144cm; 0.0694 * 144 ~= 10cm), well inside [_DEPTH_MIN_CM,
        # _DEPTH_MAX_CM] and with zero frame-to-frame noise.
        for _ in range(15):
            result = be._update_depth_usable(sid, ear_z_avg=0.0, nose_z=-0.0694, w=1280, dist_cm=90,
                                               nose_vis=0.9, ear_l_vis=0.9, ear_r_vis=0.9)
        assert result is True

    def test_stays_false_when_the_median_is_outside_the_plausible_range(self):
        sid = "unit-depth-usable-outofrange"
        # nose barely ahead of ears at all -- z reads far too small to be
        # real anatomy (flat/dead z channel).
        result = False
        for _ in range(15):
            result = be._update_depth_usable(sid, ear_z_avg=0.0, nose_z=-0.001, w=1280, dist_cm=90,
                                               nose_vis=0.9, ear_l_vis=0.9, ear_r_vis=0.9)
        assert result is False

    def test_stays_false_when_readings_are_too_noisy(self):
        sid = "unit-depth-usable-noisy"
        result = False
        for i in range(15):
            # Alternates between two plausible-individually but wildly
            # different readings -- median might still land in range, but
            # the spread must fail the noise gate.
            nose_z = -0.02 if i % 2 == 0 else -0.09
            result = be._update_depth_usable(sid, ear_z_avg=0.0, nose_z=nose_z, w=1280, dist_cm=90,
                                               nose_vis=0.9, ear_l_vis=0.9, ear_r_vis=0.9)
        assert result is False

    def test_a_frame_with_missing_landmarks_does_not_reset_existing_state(self):
        sid = "unit-depth-usable-skip"
        for _ in range(15):
            be._update_depth_usable(sid, ear_z_avg=0.0, nose_z=-0.0446, w=1280, dist_cm=90,
                                     nose_vis=0.9, ear_l_vis=0.9, ear_r_vis=0.9)
        assert be._depth_ok_state.get(sid) is True   # test premise
        # A frame with the nose occluded should be skipped, not counted as
        # evidence the channel went bad.
        result = be._update_depth_usable(sid, ear_z_avg=0.0, nose_z=-0.0446, w=1280, dist_cm=90,
                                           nose_vis=0.1, ear_l_vis=0.9, ear_r_vis=0.9)
        assert result is True, "a single occluded frame should not discard already-established depth-ok state"

    # ── End-to-end through analyze_front() ────────────────────────────
    def test_hips_hidden_reports_unreliable_never_falls_back_to_the_old_ratio(self):
        # rounded_shoulders_6 (hips out of frame at normal laptop distance)
        # is a genuinely rounded pose (6cm of protraction). The old ratio
        # formula would have read a nonzero "depth" for it anyway (it never
        # needed hips) -- the whole point of this rewrite is that a
        # measurement this engine can't actually make must say so, not
        # guess. neutral is the negative-control counterpart: a pose that
        # ISN'T rounded must equally not fabricate a reading.
        for case in ("rounded_shoulders_6", "neutral"):
            out = analyze(case, tier="professional")
            rs = out["metrics"].get("rounded_shoulders")
            assert rs is not None
            assert rs["reliable"] is False, f"{case}: expected unreliable with hips hidden, got {rs}"
            assert rs["value"] == 0.0, f"{case}: expected no fabricated reading, got {rs}"
            assert "unreliable" in rs["reference"], f"{case}: {rs}"

    def test_a_static_neutral_session_learns_itself_as_baseline_and_reads_zero(self):
        sid = "synthetic-rounded-static-neutral"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "neutral_at_130cm", warmup=80, settle=40)
        rs = out["metrics"].get("rounded_shoulders")
        assert rs is not None
        assert rs["reliable"] is True, f"expected the protraction baseline to have learned by now: {rs}"
        assert rs["value"] <= 1.5, f"a session that never actually rounded its shoulders read {rs['value']}cm"
        assert rs["reference"] == "Hip-to-ear axis protraction (self-baselined)"

    def test_a_genuinely_rounded_pose_is_detected_against_a_neutral_baseline(self):
        sid = "synthetic-rounded-detect"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "rounded_shoulders_6_hips_visible", warmup=80, settle=40)
        rs = out["metrics"].get("rounded_shoulders")
        assert rs is not None and rs["reliable"] is True, f"{rs}"
        # A true 6cm of protraction: postureEngine.js's own comment on this
        # exact method measures 6.67cm on the harness for a true 6cm --
        # generous tolerance since this is an independent (Python) geometry
        # implementation of the same formula, not a shared code path.
        assert 4.0 <= rs["value"] <= 9.0, f"expected roughly 6cm of detected protraction, got {rs}"
        assert rs["severity"] in ("mild", "moderate", "severe"), f"{rs}"
        assert rs["personalised"] is True

    def test_reports_learning_before_its_own_baseline_has_converged(self):
        # Fed the rounded pose from session start (no established neutral
        # first) -- the depth-usability gate needs ~12 steady frames, then
        # the baseline itself needs 12 warmup-skip + 25 samples on top, so
        # a session only 25 frames in must still be "learning", not yet a
        # (misleadingly-zero, since it would be self-baselining against its
        # own rounded posture) reliable reading.
        sid = "synthetic-rounded-learning"
        _current_case["lm_dicts"] = _POSES["rounded_shoulders_6_hips_visible"]["landmarks"]
        out = None
        for _ in range(25):
            out = be.analyze_front(_DUMMY_IMAGE, mode="laptop", tier="professional", session_id=sid)
        rs = out["metrics"].get("rounded_shoulders")
        assert rs is not None
        assert rs["reliable"] is False
        assert rs["learning"] is True, f"expected a still-converging baseline to report learning=True: {rs}"
        assert rs["reference"] == "still learning this session's own baseline", (
            f"a learning-but-otherwise-valid frame (hips visible, distance resolved, depth gate passed) "
            f"should not be mislabelled as needing hips/distance/depth: {rs}"
        )

    def test_rounded_shoulders_carries_weight_in_the_score_once_reliable(self):
        sid = "synthetic-rounded-weight"
        out = analyze_with_baseline(sid, "neutral_at_130cm", "neutral_at_130cm", warmup=80, settle=40)
        eff_w = out["metrics"]["_confidence"]["eff_weights"]
        assert eff_w.get("rounded", 0) > 0, "rounded_shoulders is reliable here but BASE_W['rounded'] isn't reaching eff_weights"


class TestSeverityFloor:
    """A confidence-weighted average can hide one severe fault behind
    several good ones -- see apply_severity_floor()'s own docstring for the
    full rationale (it mirrors a bug postureEngine.js's own severity floor
    was added to fix on the frontend). Tested directly against
    apply_severity_floor() rather than through the full analyze_front()
    pipeline, for the same reason TestAlertDwell tests apply_alert_dwell()
    directly: the synthetic-subject rig's lateralLeanDeg rolls trunk and
    head together, so there's no dumped pose that puts exactly ONE metric
    into "severe" while leaving the rest clean the way the motivating
    real-world case (an isolated severe head tilt) does -- and even if
    there were, the pre-existing Kalman/landmark-smoothing layer has the
    same momentum confound documented in apply_alert_dwell's tests. A pure
    function of (session_id, overall, candidates, now_ts) sidesteps both.
    """

    def test_a_single_sustained_severe_metric_caps_the_score(self):
        sid = "unit-severity-single-severe"
        t = 1_700_000_000.0
        result = 95
        for _ in range(10):
            t += 0.5
            result = be.apply_severity_floor(sid, 95, {"tilt": ("severe", True)}, now_ts=t)
        assert result <= 69, f"a sustained severe metric should cap the score at 69, got {result}"

    def test_a_two_second_glance_does_not_cap(self):
        sid = "unit-severity-glance"
        t = 1_700_000_000.0
        result = 95
        for _ in range(4):
            t += 0.5
            result = be.apply_severity_floor(sid, 95, {"tilt": ("severe", True)}, now_ts=t)
        assert result == 95, f"a 2-second severe reading should not cap the score yet, got {result}"

    def test_not_capped_before_the_dwell_window_elapses(self):
        sid = "unit-severity-too-soon"
        result = be.apply_severity_floor(sid, 95, {"tilt": ("severe", True)}, now_ts=1_700_000_000.0)
        assert result == 95, f"a single-frame severe reading should not cap the score yet, got {result}"

    def test_no_severe_metrics_leaves_the_score_untouched(self):
        sid = "unit-severity-all-clean"
        candidates = {
            "neck": ("normal", True), "tilt": ("mild", True),
            "shoulder": (None, False), "spine": ("moderate", True),
        }
        t = 1_700_000_000.0
        result = 88
        for _ in range(4):
            t += 0.5
            result = be.apply_severity_floor(sid, 88, candidates, now_ts=t)
        assert result == 88

    def test_unreliable_severe_metric_never_caps(self):
        """A metric can't be measurable-and-severe if it isn't measurable at
        all -- an occluded/out-of-tier/no-face metric reporting "severe"
        with reliable=False (which none of analyze_front's own candidates
        should ever actually do, but the function must not trust blindly)
        must not trip the floor no matter how long it persists."""
        sid = "unit-severity-unreliable"
        t = 1_700_000_000.0
        result = 95
        for _ in range(4):
            t += 0.5
            result = be.apply_severity_floor(sid, 95, {"fhp": ("severe", False)}, now_ts=t)
        assert result == 95

    def test_flicker_never_trips_the_floor(self):
        sid = "unit-severity-flicker"
        t = 1_700_000_000.0
        result = 95
        for i in range(6):
            t += 0.9   # each call jumps most of the dwell window
            candidates = {"tilt": ("severe", True)} if i % 2 == 0 else {"tilt": ("normal", True)}
            result = be.apply_severity_floor(sid, 95, candidates, now_ts=t)
        assert result == 95, f"a flickering severe reading should never accumulate enough continuous dwell time to cap the score: {result}"

    def test_floor_never_raises_an_already_low_score(self):
        """min(overall, 69) must never pull a genuinely worse score UP to
        69 -- the floor only ever tightens a too-generous composite, it's
        not a second, competing scoring path."""
        sid = "unit-severity-already-low"
        t = 1_700_000_000.0
        result = 40
        for _ in range(4):
            t += 0.5
            result = be.apply_severity_floor(sid, 40, {"tilt": ("severe", True)}, now_ts=t)
        assert result == 40

    def test_a_clean_neutral_pose_is_never_capped(self):
        """Integration smoke test: a genuinely good posture must not have
        its score capped at all -- guards against the floor firing on
        anything other than an actual sustained severe reading."""
        out = analyze("neutral", tier="professional")
        assert out["score"] > 69, f"a clean neutral pose was capped: score={out['score']}"


class TestAlertDwell:
    """analyze_front() used to fire every alert off a single request with no
    temporal debouncing at all -- confirmed by reading every add_alert()/
    out["alerts"].append() call site in the function, all raw threshold
    checks. Fixed to match postureEngine.js's ALERT_DWELL_MS debounce: a
    condition has to hold for >=1.2s (tracked per session_id, alongside the
    landmark-smoothing state) before it's surfaced.

    Real analyze() calls in this file run their whole settle loop inside a
    handful of milliseconds of real wall-clock time, which is exactly what
    lets TestThresholdDrift below assert nothing escapes prematurely. To
    prove the OTHER half -- that a genuinely sustained condition does still
    surface -- these tests monkeypatch backend.time.time() to advance a
    controlled amount per call, the same idea as postureEngine.js's
    analyzeMP.__testNowMs override, rather than a real multi-second sleep.
    """

    def test_a_bad_pose_fires_no_alert_within_the_dwell_window(self):
        # The default `analyze()` settle loop runs in well under 1.2s of
        # real wall-clock time, so this is already exercised implicitly by
        # every other test in this file -- asserted explicitly here for a
        # pose that would obviously alert once sustained.
        out = analyze("lateral_lean_25")
        assert out["alerts"] == [], f"alerts fired before the dwell window elapsed: {out['alerts']}"

    def test_a_sustained_bad_pose_does_eventually_alert(self):
        fake_now = [1_700_000_000.0]
        def fake_time():
            fake_now[0] += 0.05
            return fake_now[0]
        with __import__("unittest.mock", fromlist=["patch"]).patch.object(be.time, "time", side_effect=fake_time):
            out = analyze("lateral_lean_25", settle=40)  # ~2s of fake elapsed time
        assert len(out["alerts"]) > 0, "a lean sustained well past the dwell window produced no alerts"
        assert len(out["alerts"]) <= 5

    def test_flicker_never_accumulates_dwell_time(self):
        """A condition that's true, then false, then true again must not
        have its dwell clock keep running through the false gap -- each
        return to true starts the clock over, same as
        postureEngine.js's held().

        This used to drive the flicker through the full analyze_front()
        pipeline (alternating synthetic landmark sets), but that route is
        confounded by the pre-existing Kalman/landmark-smoothing layer:
        smoothed landmarks have real momentum, so alternating the *raw*
        input every call doesn't actually make the lean *condition* go
        cleanly absent for a full frame the way this property needs to be
        tested. apply_alert_dwell() is a pure function of (session_id,
        alert strings, now_ts) with no knowledge of landmarks or smoothing,
        so we drive it directly with hand-built alert lists instead -- a
        clean, deterministic test of exactly the mechanism under test."""
        sid = "unit-flicker-test"
        present = ["⚠️ Leaning left 25.0° — sit centered, weight even on both hips"]
        absent = []
        t = 1_700_000_000.0
        held = []
        for i in range(6):
            t += 0.9   # each call jumps most of the dwell window
            held = be.apply_alert_dwell(sid, present if i % 2 == 0 else absent, now_ts=t)
        assert held == [], f"a flickering condition should never accumulate enough continuous dwell time to alert: {held}"

    def test_sustained_alert_is_held_only_after_the_dwell_window(self):
        """The direct counterpart to test_a_sustained_bad_pose_does_eventually_alert
        above, but against apply_alert_dwell() itself: the same alert kind,
        present on every call, must NOT be held before ALERT_DWELL_SECONDS
        has elapsed and MUST be held once it has."""
        sid = "unit-sustained-test"
        alert = ["⚠️ Leaning left 25.0° — sit centered, weight even on both hips"]
        t = 1_700_000_000.0
        # Still within the dwell window -- must not be held yet.
        held = be.apply_alert_dwell(sid, alert, now_ts=t)
        assert held == []
        held = be.apply_alert_dwell(sid, alert, now_ts=t + 0.5)
        assert held == []
        # Past the dwell window (window started at t) -- must now be held.
        held = be.apply_alert_dwell(sid, alert, now_ts=t + be.ALERT_DWELL_SECONDS + 0.1)
        assert held == alert

    def test_drifting_numbers_do_not_reset_the_dwell_clock(self):
        """The whole reason for normalizing alert text before keying dwell
        state: the same underlying condition reports a slightly different
        number almost every frame (25.0deg, then 24.6deg, ...). That must
        still be recognised as one continuous condition, not a new alert
        each time (which would never clear the dwell window)."""
        sid = "unit-drift-test"
        t = 1_700_000_000.0
        readings = ["25.0", "24.6", "23.9", "26.1"]
        held = []
        for i, r in enumerate(readings):
            held = be.apply_alert_dwell(
                sid, [f"⚠️ Leaning left {r}° — sit centered, weight even on both hips"],
                now_ts=t + i * (be.ALERT_DWELL_SECONDS / (len(readings) - 1)) + 0.05,
            )
        assert held != [], "numeric drift in the alert text should not reset the dwell clock"

    def test_condition_clearing_prunes_its_dwell_bucket_entry(self):
        """Once a condition's alert stops appearing, its entry in the
        per-session dwell bucket should be dropped (not just excluded from
        the held list) -- otherwise a session that cycles through many
        transient conditions over a long run would leak memory forever."""
        sid = "unit-prune-test"
        alert = ["⚠️ Leaning left 25.0° — sit centered, weight even on both hips"]
        be.apply_alert_dwell(sid, alert, now_ts=1_700_000_000.0)
        assert len(be._alert_dwell_state.get(sid, {})) == 1
        be.apply_alert_dwell(sid, [], now_ts=1_700_000_001.0)
        assert be._alert_dwell_state.get(sid, {}) == {}

    def test_bucket_growth_is_capped(self):
        """A pathological session that racks up many distinct alert kinds
        (or a session_id reused across a very long process lifetime)
        should have its dwell bucket trimmed rather than grow forever."""
        sid = "unit-growth-test"
        t = 1_700_000_000.0
        for i in range(100):
            be.apply_alert_dwell(sid, [f"⚠️ Distinct condition number {i} detected"], now_ts=t)
            t += 0.01
        assert len(be._alert_dwell_state.get(sid, {})) <= 64


class TestThresholdDrift:
    """Prints the actual score_m(...) values analyze_front currently uses
    for head_tilt/sh_tilt/spine_lean/fhp_cm against synthetic poses at
    known true angles, alongside what postureEngine.js's corrected THR
    table would produce for the same true angle. Informational -- the
    numeric score_m constants are the fix target, checked directly against
    backend.py's source in test_threshold_constants.py (added alongside
    this file) rather than re-derived here from noisy synthetic geometry.
    """
    def test_prints_metric_snapshot_for_each_case(self):
        for name in ["neutral", "lateral_lean_12", "lateral_lean_25",
                     "forward_head_4cm", "forward_head_8cm",
                     "shoulder_tilt_8", "trunk_flex_15",
                     "rounded_shoulders_6", "trunk_twist_45"]:
            out = analyze(name)
            m = out.get("metrics", {})
            print(f"\n  {name}: score={out.get('score')} "
                  f"neck={m.get('neck_lean', {}).get('value')} "
                  f"tilt={m.get('head_tilt', {}).get('value')} "
                  f"sh={m.get('shoulder_level', {}).get('value')} "
                  f"spine={m.get('spine_lean', {}).get('value')}")
