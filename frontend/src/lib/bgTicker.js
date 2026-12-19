/**
 * bgTicker — keeps the session loop running while the tab is hidden.
 *
 * The live loop is driven by requestAnimationFrame, and browsers stop calling
 * it for a hidden page: switch to another window (Chrome on Windows and macOS
 * also counts a fully covered window as hidden) and analysis stopped, so no
 * notification, beep or spoken cue could ever fire while the person was
 * actually working. That is the case the alerts exist for.
 *
 * While hidden, the next tick comes from a timer inside a small worker.
 * Timers on the page itself are throttled in a hidden tab (to once a second,
 * and after five minutes to once a minute in Chrome); a dedicated worker's
 * timers are not, and the message it posts back runs the callback on the page.
 * Visible again, it goes back to requestAnimationFrame.
 *
 * nextFrame() returns a positive id for an animation frame and a negative one
 * for a worker tick; cancelFrame() takes either.
 */
const HIDDEN_TICK_MS = 500;

let worker = null, seq = 0;
const pending = new Map();

function getWorker() {
  if (worker !== null) return worker;
  try {
    const src = "onmessage=e=>{const{id,ms}=e.data;setTimeout(()=>postMessage(id),ms)}";
    const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = e => {
      const cb = pending.get(e.data);
      if (!cb) return;
      pending.delete(e.data);
      try { cb(performance.now()); } catch (err) { setTimeout(() => { throw err; }); }
    };
  } catch { worker = false; }      // no workers here: fall back to a plain timer
  return worker;
}

const isHidden = () => typeof document !== "undefined" && document.hidden;

export function nextFrame(cb) {
  if (!isHidden() || typeof window === "undefined") return requestAnimationFrame(cb);
  const id = ++seq;
  const w = getWorker();
  if (w) { pending.set(id, cb); w.postMessage({ id, ms: HIDDEN_TICK_MS }); }
  else { pending.set(id, setTimeout(() => { pending.delete(id); cb(performance.now()); }, HIDDEN_TICK_MS)); }
  return -id;
}

export function cancelFrame(id) {
  if (!id) return;
  if (id > 0) { cancelAnimationFrame(id); return; }
  const v = pending.get(-id);
  if (typeof v === "number") clearTimeout(v);
  pending.delete(-id);
}
