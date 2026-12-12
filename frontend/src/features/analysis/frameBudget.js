/**
 * frameBudget.js — keeps the live analysis from taking over the page.
 *
 * With inference on the main thread (the default: the worker is an experiment), every
 * analysed frame blocks the page for as long as pose + face inference take. The loop
 * asked for 20 analyses a second whatever that cost, so on a laptop where one analysis
 * costs 80–200 ms the page had no time left to paint or react: the skeleton, the score
 * and every button froze (camp 2026-11-15: 3–5 analyses/s against the 20/s target, and
 * the page stalling from the first seconds).
 *
 * This controller measures what an analysis actually costs on this device and spaces
 * analyses so they use at most `share` of the time. Posture changes over seconds, so
 * 4–6 readings a second lose nothing; a page that answers does.
 * Pure — unit-tested in frameBudget.test.mjs.
 *
 * @param {object} [o]
 * @param {number} [o.share=0.4]   largest share of wall time analysis may block the page
 * @param {number} [o.minMs=50]    the loop's own ceiling (20/s)
 * @param {number} [o.maxMs=300]   never slower than this (≈3/s), however slow the device
 * @param {number} [o.alpha=0.2]   EMA weight of a new cost sample
 * @param {number} [o.spikeMs=400] a sample above this is a one-off (tab switch, GC, first
 *                                 shader compile) and is counted at this value only
 */
export function createFrameBudget({ share = 0.4, minMs = 50, maxMs = 300, alpha = 0.2, spikeMs = 400 } = {}) {
  let cost = null;
  const clamp = v => Math.max(minMs, Math.min(maxMs, v));
  return {
    /** @param {number} ms  main-thread time the last analysis took */
    push(ms) {
      if (!Number.isFinite(ms) || ms < 0) return this.intervalMs;
      const s = Math.min(ms, spikeMs);
      cost = cost == null ? s : cost + alpha * (s - cost);
      return this.intervalMs;
    },
    /** Milliseconds to wait between analyses. */
    get intervalMs() { return cost == null ? minMs : Math.round(clamp(cost / share)); },
    get costMs() { return cost == null ? null : Math.round(cost); },
    reset() { cost = null; },
  };
}
