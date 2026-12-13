/**
 * deviationTracker.js — posture deviations over time, from real frame timestamps
 * (pure, unit-tested).
 *
 * The engine classifies each analysed frame (severity per metric, with its own dwell and
 * debounce). This module answers the time questions on top of it, per metric:
 *   - is this a brief movement, a temporary deviation or a sustained one?
 *   - has the person returned to their baseline (recovery)?
 *   - how long, in total, did each deviation last this session?
 * Frames where the metric is unreliable, or where the camera itself moved, do not count
 * as posture: they pause the clock instead of extending or ending an episode. A gap of
 * unreliable tracking longer than `gapMs` closes the episode as "lost", not as recovered.
 *
 * Default durations are provisional screening heuristics, not clinical limits: posture
 * standards (ISO 11226, EN 1005-4) judge holding time in minutes, so "sustained" starts
 * at one minute and every threshold is configurable.
 */

export const TRACKED_METRICS = Object.freeze([
  "monitor_height", "neck_lean", "head_tilt", "head_yaw", "fhp_index",
  "shoulder_level", "shoulder_elevation", "rounded_shoulders",
  "spine_lean", "torso_flexion", "trunk_rotation",
]);

export const DEFAULT_TIMING = Object.freeze({
  briefMs: 3000,        // shorter than this: a movement, not a posture
  sustainedMs: 60000,   // at least this long: sustained
  recoverMs: 3000,      // back to normal for this long: recovered
  gapMs: 3000,          // unreliable for longer than this: episode closed as lost
});

const SEV_RANK = { normal: 0, mild: 1, moderate: 2, severe: 3 };

export function phaseOf(durationMs, t = DEFAULT_TIMING) {
  return durationMs < t.briefMs ? "brief" : durationMs < t.sustainedMs ? "temporary" : "sustained";
}

export function createDeviationTracker(timing = {}, keys = TRACKED_METRICS) {
  const t = { ...DEFAULT_TIMING, ...timing };
  const st = Object.fromEntries(keys.map(k => [k, {
    episode: null,        // { start, lastBad, durationMs, peak }
    lastT: null,          // last frame time this metric was reliable
    paused: false,        // previous frame was unusable
    normalSince: null,
    totals: { reliableMs: 0, deviatedMs: 0, sustainedMs: 0, episodes: 0, sustainedEpisodes: 0 },
  }]));

  function close(k, s, endedBy, events) {
    const ep = s.episode;
    if (!ep) return;
    const phase = phaseOf(ep.durationMs, t);
    if (phase !== "brief") {
      s.totals.episodes++;
      if (phase === "sustained") s.totals.sustainedEpisodes++;
      events.push({ type: endedBy, key: k, durationMs: ep.durationMs, phase, peak: ep.peak });
    }
    s.episode = null;
  }

  return {
    /**
     * @param {number} tMs  frame timestamp (ms, monotonic)
     * @param {object} metrics  engine result .metrics
     * @param {{cameraMoved?:boolean}} [ctx]
     * @returns {{active:Array, events:Array}}
     */
    update(tMs, metrics, ctx = {}) {
      const events = [];
      for (const k of keys) {
        const s = st[k], m = metrics?.[k];
        const usable = !ctx.cameraMoved && m && m.reliable !== false && m.learning !== true && typeof m.severity === "string";
        if (!usable) {
          if (s.episode && s.lastT != null && tMs - s.lastT > t.gapMs) close(k, s, "lost", events);
          s.paused = true;
          continue;
        }
        // time across an unreliable stretch is not counted: the clock resumes from here
        const dt = s.lastT == null || s.paused ? 0 : Math.min(tMs - s.lastT, t.gapMs);
        s.paused = false;
        s.lastT = tMs;
        s.totals.reliableMs += dt;
        const bad = (SEV_RANK[m.severity] ?? 0) > 0;
        if (bad) {
          s.normalSince = null;
          if (!s.episode) s.episode = { start: tMs, lastBad: tMs, durationMs: 0, peak: m.severity, announced: false };
          else {
            s.episode.durationMs += dt;
            s.totals.deviatedMs += dt;
            if (s.episode.durationMs >= t.sustainedMs) s.totals.sustainedMs += dt;
          }
          s.episode.lastBad = tMs;
          if ((SEV_RANK[m.severity] ?? 0) > (SEV_RANK[s.episode.peak] ?? 0)) s.episode.peak = m.severity;
          if (!s.episode.announced && s.episode.durationMs >= t.sustainedMs) {
            s.episode.announced = true;
            events.push({ type: "sustained", key: k, durationMs: s.episode.durationMs, peak: s.episode.peak });
          }
        } else if (s.episode) {
          if (s.normalSince == null) s.normalSince = tMs;
          if (tMs - s.normalSince >= t.recoverMs) close(k, s, "recovered", events);
        }
      }
      return { active: this.active(), events };
    },
    /** Current deviations, longest first. */
    active() {
      return keys.filter(k => st[k].episode).map(k => {
        const ep = st[k].episode;
        return { key: k, durationMs: ep.durationMs, phase: phaseOf(ep.durationMs, t), severity: ep.peak };
      }).sort((a, b) => b.durationMs - a.durationMs);
    },
    /** Session totals per metric (ms), for the summary and the research recording. */
    summary() {
      return Object.fromEntries(keys.map(k => [k, { ...st[k].totals }]));
    },
    reset() {
      for (const k of keys) Object.assign(st[k], { episode: null, lastT: null, paused: false, normalSince: null,
        totals: { reliableMs: 0, deviatedMs: 0, sustainedMs: 0, episodes: 0, sustainedEpisodes: 0 } });
    },
  };
}
