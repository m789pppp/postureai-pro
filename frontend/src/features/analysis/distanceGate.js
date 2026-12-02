/**
 * distanceGate.js — rejects one-frame spikes in the iris distance before smoothing.
 *
 * The iris diameter in pixels collapses for a frame or two in a blink, a glasses
 * reflection or a hand passing the face, and the distance then jumps 20–40 %. A head
 * cannot move that far in one frame (12 cm in 33 ms is 3.6 m/s), so a reading that far
 * from the current value is held back; if it repeats for PERSIST frames it is real
 * (the person really moved, or the face was re-acquired) and is accepted.
 *
 * Why not fuse the shoulders in: shoulder width is how the forward-head model knows
 * where the shoulders are (neckModel.js). Using it to "correct" the head distance would
 * cancel the very difference that model measures.
 */
export function createDistanceGate({ maxJump = 0.15, persist = 3 } = {}) {
  let cur = NaN, pending = 0;
  return {
    /** @returns {number|null} the reading to use, or null to keep the previous one */
    push(d) {
      if (!Number.isFinite(d) || d <= 0) return null;
      if (!Number.isFinite(cur) || Math.abs(d - cur) / cur <= maxJump) { cur = d; pending = 0; return d; }
      if (++pending >= persist) { cur = d; pending = 0; return d; }
      return null;
    },
    reset() { cur = NaN; pending = 0; },
  };
}
