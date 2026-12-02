/**
 * deviceTilt.js — camera pitch from the phone's own motion sensor.
 *
 * On a phone or tablet the front camera looks straight out of the screen (device +z).
 * With the W3C DeviceOrientation angles (beta about x, gamma about y), the vertical
 * component of device +z is cos(beta)·cos(gamma), whatever the screen orientation, so
 *     camera elevation = asin(cos β · cos γ)
 *     camera_pitch_deg = −elevation           (contract: + = camera looking down)
 * Upright phone → 0°; leaning back (screen tilted up) → negative; flat on the table → −90°.
 * This replaces the "card flat on the desk" step on devices that have the sensor.
 * Laptops have none (the event never fires, or fires with nulls): the desk step stays.
 */
const DEG = 180 / Math.PI;

export function cameraPitchFromOrientation(beta, gamma) {
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
  const up = Math.cos(beta / DEG) * Math.cos(gamma / DEG);
  return -Math.asin(Math.max(-1, Math.min(1, up))) * DEG;
}

const PLAUSIBLE = [-60, 60];   // a propped-up phone; outside this it is lying flat or in the hand
const NEED = 20, MAX_SD = 1.5;

/** Pure: a steady reading from recent samples, or null. */
export function steadyPitch(samples) {
  if (samples.length < NEED) return null;
  const xs = samples.slice(-NEED);
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length);
  if (sd > MAX_SD || m < PLAUSIBLE[0] || m > PLAUSIBLE[1]) return null;
  return Math.round(m * 10) / 10;
}

export const isHandheld = () => {
  try {
    return navigator.maxTouchPoints > 0 && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
      || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent || ""));   // iPadOS reports as Mac
  } catch { return false; }
};

/**
 * Must be called from a click (iOS asks for permission). Resolves to a reader with
 * .pitch (steady value or null) and .stop(), or null when there is no sensor.
 */
export async function startTiltReader() {
  if (typeof window === "undefined" || !("DeviceOrientationEvent" in window) || !isHandheld()) return null;
  try {
    const ask = window.DeviceOrientationEvent.requestPermission;
    if (typeof ask === "function" && (await ask.call(window.DeviceOrientationEvent)) !== "granted") return null;
  } catch { return null; }
  const samples = [];
  const on = e => {
    const p = cameraPitchFromOrientation(e.beta, e.gamma);
    if (p == null) return;
    samples.push(p);
    if (samples.length > 120) samples.shift();
  };
  window.addEventListener("deviceorientation", on);
  return {
    get pitch() { return steadyPitch(samples); },
    stop() { window.removeEventListener("deviceorientation", on); },
  };
}
