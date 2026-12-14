/**
 * lightGate.js — is the room too dark to measure posture? (pure, unit-tested)
 *
 * In a dark room the webcam raises its gain, the picture turns grainy, and the
 * pose model still returns landmarks with fair "visibility" even when they sit
 * in the wrong place. The live page used to show a warning but kept scoring, so
 * people in the dark got a score and posture alerts built on noise.
 *
 * The thresholds match the lighting check the calibration already uses
 * (calibrationCore.framingChecks: mean luma must be above 55 of 255), with a
 * hysteresis band so the state does not flicker at the edge:
 *   - becomes "low" when mean luma drops below 55
 *   - clears only once it is back above 70
 */
export const LOW_LIGHT_ON = 55;
export const LOW_LIGHT_OFF = 70;

/** Mean luma (0..255, Rec. 601) of RGBA pixel data. NaN when empty. */
export function meanLuma(data) {
  const n = data ? Math.floor(data.length / 4) : 0;
  if (!n) return NaN;
  let sum = 0;
  for (let i = 0; i < n * 4; i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  return sum / n;
}

/**
 * Next low-light state from the previous one and a new luma reading.
 * An unreadable frame (NaN) keeps the previous state.
 */
export function nextLowLight(wasLow, luma) {
  if (!Number.isFinite(luma)) return !!wasLow;
  return wasLow ? luma < LOW_LIGHT_OFF : luma < LOW_LIGHT_ON;
}
