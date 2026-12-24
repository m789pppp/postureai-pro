/**
 * The person's own Side check results (neck angle, CVA, from a side photo), for the
 * weekly report and the progress PDFs. Side check keeps them on this device only
 * (sidecheck/SideCheck.jsx). In the app a person measures themselves, saved under the
 * participant "me"; study measurements of other people are left out.
 * The 50° line is the cut-off studies use for forward head posture (Diab and
 * Moustafa 2012, doi 10.1177/0269215511419536); it is a measurement, not a diagnosis.
 */
export const SIDE_LS_KEY = "posmoz_sidecheck_trials_v1";
export const CVA_CUTOFF = 50;

export function myNeckAngles(raw) {
  let trials = raw;
  if (!trials) { try { trials = JSON.parse(localStorage.getItem(SIDE_LS_KEY) || "[]"); } catch { trials = []; } }
  return (Array.isArray(trials) ? trials : [])
    .filter(t => t && t.participantId === "me" && Number.isFinite(t.manual?.cva) && Date.parse(t.capturedAt))
    .map(t => ({ at: new Date(t.capturedAt), cva: t.manual.cva, posture: t.posture || "" }))
    .sort((a, b) => b.at - a.at);
}

/** Latest reading, the one before it in the same posture, and the change between them. */
export function neckSummary(raw) {
  const list = myNeckAngles(raw);
  if (!list.length) return null;
  const latest = list[0];
  const prev = list.slice(1).find(x => x.posture === latest.posture) || null;
  const change = prev ? Math.round((latest.cva - prev.cva) * 10) / 10 : null;
  return { latest, prev, change, count: list.length, forward: latest.cva <= CVA_CUTOFF };
}
