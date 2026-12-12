/**
 * sessionRecorder.js — research mode recording for validation and replay.
 *
 * Records the measurement VALUES of each frame (5 Hz), the score v2 zone and live
 * score — numbers only, never images or landmarks of the face. On by `?validate=1`
 * or localStorage posmoz_research=1; off by default. The file is downloaded by the
 * person running the session; nothing is uploaded.
 *
 * Replay: node validation/replayScore.mjs <recording.json> recomputes score v2 from
 * the recorded measurements, so a change to the scorer can be compared on real data.
 */
export function researchModeOn() {
  try {
    return new URLSearchParams(window.location.search).get("validate") === "1"
      || localStorage.getItem("posmoz_research") === "1" || localStorage.getItem("posmoz_validate") === "1";
  } catch { return false; }
}

export function createSessionRecorder({ hz = 5, maxFrames = 5 * 60 * 90 } = {}) {
  const frames = [];
  let lastT = -Infinity;
  const startedAt = new Date().toISOString();
  return {
    /** @param refs  { key: "gravity"|"neutral"|"camera" } for measurements whose reference decides how they are scored */
    push(tMs, values, v2, refs = null) {
      if (tMs - lastT < 1000 / hz || frames.length >= maxFrames) return;
      lastT = tMs;
      frames.push({ t: Math.round(tMs), m: values, ...(refs ? { r: refs } : {}), zone: v2?.zone ?? null, live: v2?.liveScore ?? null });
    },
    get size() { return frames.length; },
    toJSON(meta = {}) {
      return { kind: "posmoz-recording", version: 1, startedAt, endedAt: new Date().toISOString(), ...meta, frames };
    },
    download(meta = {}) {
      if (!frames.length) return false;
      const blob = new Blob([JSON.stringify(this.toJSON(meta))], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `Posmoz recording ${startedAt.slice(0, 16).replace("T", " ").replace(":", "-")}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      return true;
    },
  };
}
