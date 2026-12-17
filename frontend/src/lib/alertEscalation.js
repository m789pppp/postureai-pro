/**
 * alertEscalation.js — louder channels only for a fault that quieter
 * reminders did not fix.
 *
 * Ladder, per cause, counted only while the fault stays unresolved:
 *   stage 1  first reminder   -> on-screen banner (plus the existing beep rules)
 *   stage 2  second reminder  -> always audible (a beep even for a mild fault)
 *   stage 3+ third reminder   -> desktop notification AND voice, together
 *
 * Why three, and why capped:
 *   Ancker et al. 2017 (BMC Med Inform Decis Mak 17:36, 112 clinicians,
 *   3.5 years of EHR data): acceptance of a reminder fell by 30% for each
 *   additional reminder in the same encounter, and by 10% for every 5-point
 *   rise in the share of repeated reminders. Repeats are what wear people out,
 *   so the loud channels are kept for a fault that two quiet reminders already
 *   failed to fix, and are not repeated faster than LOUD_GAP_MS.
 *   No study sets the exact number 3; it is a design choice built on that
 *   finding, and is a single constant here so it can be tuned from data.
 *
 * "Unresolved" ends when posture stays good for RESET_GOOD_MS without a break.
 * That resets every cause, so a fixed fault starts again at stage 1.
 */

export const ESCALATION = Object.freeze({
  AUDIBLE_AT: 2,
  LOUD_AT: 3,
  RESET_GOOD_MS: 60 * 1000,
  LOUD_GAP_MS: 10 * 60 * 1000,
});

export function createEscalation(cfg = {}) {
  const C = { ...ESCALATION, ...cfg };
  let counts = {};          // cause -> reminders while unresolved
  let lastLoud = -Infinity; // one loud cap shared by all causes
  let goodSince = null;

  return {
    /** A frame or tick with bad posture: the good streak is broken. */
    markBad() { goodSince = null; },

    /** A frame or tick with good posture. Returns true when it reset. */
    markGood(now) {
      if (goodSince == null) { goodSince = now; return false; }
      if (now - goodSince >= C.RESET_GOOD_MS && Object.keys(counts).length) {
        counts = {};
        return true;
      }
      return false;
    },

    /**
     * Called once for each reminder that actually fires for `cause`.
     * @returns {{stage:number, audible:boolean, loud:boolean}}
     */
    onReminder(cause, now) {
      const key = cause || "posture";
      const stage = (counts[key] || 0) + 1;
      counts[key] = stage;
      goodSince = null;
      let loud = false;
      if (stage >= C.LOUD_AT && now - lastLoud >= C.LOUD_GAP_MS) {
        loud = true;
        lastLoud = now;
      }
      return { stage, audible: stage >= C.AUDIBLE_AT, loud };
    },

    reset() { counts = {}; lastLoud = -Infinity; goodSince = null; },
  };
}

/** The text a loud (stage 3+) reminder carries, so it reads as a repeat. */
export function loudText(msg, isAr) {
  const m = String(msg || "").trim();
  return isAr ? `تنبيه متكرر: ${m}` : `Repeated alert: ${m}`;
}
