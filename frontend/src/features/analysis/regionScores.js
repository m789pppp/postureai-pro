/**
 * regionScores.js — the live result grouped by body region, with what the current
 * camera view can and cannot measure (pure, unit-tested).
 *
 * One overall number hides which part of the body is the problem and which parts were
 * not measured at all. This splits the engine's per-metric scores into head and neck,
 * shoulders, trunk and pelvis, plus tracking confidence. A region with no reliable metric
 * this frame reports `insufficient_data`, never a score. Nothing here changes the
 * engine's overall score; it explains it.
 *
 * The pelvis is shown as an indicator only: from a front-facing desk camera the hips
 * are usually below the frame, and even when they are visible a 2-D hip line is a rough
 * proxy for pelvic obliquity. No score and no alert are attached to it.
 */

export const REGIONS = Object.freeze({
  head_neck: ["monitor_height", "neck_lean", "head_tilt", "head_yaw", "fhp_index"],
  shoulders: ["shoulder_level", "shoulder_elevation", "rounded_shoulders"],
  trunk: ["spine_lean", "torso_flexion", "trunk_rotation"],
  pelvis: [],
});

const VIS_MIN = 0.6;
const L_HIP = 23, R_HIP = 24;

/**
 * Hip-line angle from the raw (unmirrored) camera frame.
 * + = the subject's RIGHT hip lower (same sign convention as shoulder level).
 * @returns {{signedDeg:number, reliable:true}|{signedDeg:null, reliable:false}}
 */
export function pelvisLevel(lms, W = 1, H = 1) {
  // either MediaPipe's 33-point array or the live page's named refs ({lHip, rHip})
  const l = Array.isArray(lms) ? lms[L_HIP] : lms?.lHip, r = Array.isArray(lms) ? lms[R_HIP] : lms?.rHip;
  if (!l || !r || (l.visibility ?? 0) < VIS_MIN || (r.visibility ?? 0) < VIS_MIN) return { signedDeg: null, reliable: false };
  // raw frame: the subject's left hip is at the higher image x
  const dx = (l.x - r.x) * W, dy = (r.y - l.y) * H;   // dy > 0 when the right hip is lower
  if (dx <= 0) return { signedDeg: null, reliable: false }; // turned away or crossed: not a frontal view
  return { signedDeg: Math.round((Math.atan2(dy, dx) * 180 / Math.PI) * 10) / 10, reliable: true };
}

const isUsable = m => m && m.reliable !== false && m.learning !== true && Number.isFinite(m.score);
const SEV_RANK = { normal: 0, mild: 1, moderate: 2, severe: 3 };

/**
 * @param {object|null} result  engine result (metrics, lms)
 * @returns {{regions:Object, confidence:number|null, measurable:string[], notMeasurable:string[]}}
 */
export function regionScores(result, W = 1, H = 1) {
  const metrics = result?.metrics || {};
  const regions = {};
  const measurable = [], notMeasurable = [];
  for (const [region, keys] of Object.entries(REGIONS)) {
    const used = keys.filter(k => isUsable(metrics[k]));
    keys.forEach(k => (used.includes(k) ? measurable : notMeasurable).push(k));
    if (region === "pelvis") {
      const p = pelvisLevel(result?.lms, W, H);
      regions.pelvis = p.reliable
        ? { status: "indicator", score: null, signedDeg: p.signedDeg, metrics: [] }
        : { status: "insufficient_data", score: null, signedDeg: null, metrics: [] };
      (p.reliable ? measurable : notMeasurable).push("pelvis_level");
      continue;
    }
    if (!used.length) { regions[region] = { status: "insufficient_data", score: null, metrics: [], worst: null }; continue; }
    // the worst metric drives the region, as a single bad joint is what the person feels and
    // what the alert names; the mean would let two good metrics hide one bad one
    const worst = used.reduce((a, k) => ((SEV_RANK[metrics[k].severity] ?? 0) > (SEV_RANK[metrics[a].severity] ?? 0)
      || ((SEV_RANK[metrics[k].severity] ?? 0) === (SEV_RANK[metrics[a].severity] ?? 0) && metrics[k].score < metrics[a].score) ? k : a), used[0]);
    regions[region] = {
      status: "measured",
      score: Math.round(Math.min(...used.map(k => metrics[k].score))),
      severity: metrics[worst].severity || "normal",
      worst,
      metrics: used,
    };
  }
  const c = metrics.confidence_val?.value;
  return { regions, confidence: Number.isFinite(c) ? Math.round(c) : null, measurable, notMeasurable };
}
