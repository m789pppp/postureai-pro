/**
 * experiments.js — switches for changes that are not yet proven on real people.
 *
 * Anything behind a switch is OFF for every user (except DEFAULT_ON below) unless they turn it on themselves, by
 * adding ?exp=name1,name2 to the address once (it is remembered on that device) or
 * ?exp=off to clear it. This exists because scoring changes that passed every synthetic
 * test still made real sessions worse, and they had gone straight to everyone.
 *
 *   diag     show an on-screen readout of the pipeline and any script errors, with a Copy
 *            button, for reporting a problem. Changes nothing about the analysis.
 *   worker   run pose and face inference in a Web Worker instead of on the main thread.
 *   adaptive lower the analysis rate while the person is still.
 *   head3d   score looking down / up from the face model's 3-D head pose, with a neutral
 *            learned in the first seconds; cap the score at 84 while a moderate fault lasts;
 *            show head flexion in the HUD relative to that learned neutral.
 *   sevlabel the live HUD's Low/Med/High rows use the engine's severity (normal/mild →
 *            Low, moderate → Med, severe → High) instead of score bands, so a "High" row
 *            and an "Excellent" score can no longer appear together.
 *   edge     a shoulder pinned to the bottom of the frame (face close to the camera) makes
 *            shoulder shrug and shoulder level unmeasured instead of reading a false shrug.
 *   fhpguard a forward-head reading past 15 cm (physically implausible seated) is reported
 *            unmeasured instead of as a Critical alert.
 *   trunklean with the hips out of frame, a sideways lean of the whole trunk (eye line and
 *            shoulder line tilted together) is reported once, as spine lean, instead of as
 *            head tilt + neck lean + shoulder level.
 *   modcap   the score is capped at 84 ("Good", not "Excellent") while a moderate fault
 *            lasts. head3d already does this; modcap tries it on its own.
 *   tiltguard a head tilt no longer reads as a one-sided shoulder shrug.
 *   slump    experimental learned layer (slumpModel.js, trained on the OpenSim fixture only)
 *            that names a slumped-back or leaning-in posture against the user's first seconds.
 *   scorev2  the live score comes from score v2 (scoreV2.js: head flexion + forward head as
 *            one angle, ISO 11226 zones and holding time); distance no longer lowers it; a
 *            movement break is suggested after 5 min in the same non-neutral head posture.
 *   headcard head flexion is divided by the gain the card-on-face check measured between
 *            MediaPipe's pitch and the card's real angle (only when that check had r ≥ 0.9).
 *   camp     shorthand for all of the camp switches above plus diag (see PRESETS).
 */
const KEY = "posmoz_exp";

/**
 * Switches that are now ON for everyone (2026-12-12). Each one can only take a wrong
 * reading away or make a label agree with the engine; none adds a new alert:
 *   sevlabel  rows and headline follow the engine's severity (no "High" row with "Excellent")
 *   edge      a shoulder pinned to the bottom border is unmeasured, not a false shrug
 *   fhpguard  a forward head past 15 cm is unmeasured, not a Critical alert
 *   tiltguard a head tilt no longer reads as a one-sided shrug
 * A device can still turn one off with ?exp=no-<name>, or all of them with ?exp=none
 * (the engine exactly as before). ?exp=off clears the device's own switches only.
 */
export const DEFAULT_ON = Object.freeze(["sevlabel", "edge", "fhpguard", "tiltguard"]);

/** Pure: which experiments a query string and a stored value turn on. */
export function parseExperiments(search, stored, defaults = DEFAULT_ON) {
  const q = new URLSearchParams(search || "").get("exp");
  const raw = q != null ? q : (stored || "");
  const word = raw.trim().toLowerCase();
  if (word === "none") return [];
  const names = word === "off" ? [] : raw.split(",").map(s => s.trim().toLowerCase()).filter(s => /^[a-z0-9_-]{1,24}$/.test(s));
  if (names.includes("none")) return [...new Set(names.filter(n => n !== "none").flatMap(n => PRESETS[n] || [n]))].filter(n => !n.startsWith("no-"));
  const off = new Set(names.filter(n => n.startsWith("no-")).map(n => n.slice(3)));
  const on = [...defaults, ...names.filter(n => !n.startsWith("no-")).flatMap(n => PRESETS[n] || [n])];
  return [...new Set(on)].filter(n => !off.has(n));
}

/**
 * Shorthands. `camp` turns on every fix from the 2026-11-15 camp session
 * (docs/CAMP_FINDINGS.md) plus the diag panel, so a tester types one word.
 */
export const PRESETS = Object.freeze({
  camp: ["diag", "sevlabel", "edge", "fhpguard", "trunklean", "modcap", "head3d", "tiltguard", "slump"],
});

let memo = null;
function active() {
  if (memo) return memo;
  let stored = "";
  try { stored = localStorage.getItem(KEY) || ""; } catch { /* private mode */ }
  const search = typeof location !== "undefined" ? location.search : "";
  memo = parseExperiments(search, stored);
  // Store what the address asked for, not the result: the defaults are code, and a device
  // must follow them when they change rather than keep the list it was given once.
  try { const q = new URLSearchParams(search).get("exp"); if (q != null) localStorage.setItem(KEY, q); } catch { /* ignore */ }
  return memo;
}

export function experimentEnabled(name) { return active().includes(name); }
export function activeExperiments() { return active().slice(); }
