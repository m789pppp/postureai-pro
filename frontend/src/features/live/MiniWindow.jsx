// MiniWindow.jsx — a small always-on-top window with the live skeleton and score.
//
// Uses the Document Picture-in-Picture API (Chrome and Edge 116+). The window
// stays above Word, Zoom or any other app, so the person sees their posture
// while they work without keeping the Posmoz tab in view. Browsers without the
// API get no button: pipSupported() is checked before anything is shown.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function pipSupported() {
  return typeof window !== "undefined" && "documentPictureInPicture" in window && window.isSecureContext !== false;
}

const BASE_CSS = `
  html,body{margin:0;height:100%;background:#070b18;color:#fff;
    font-family:"IBM Plex Sans","IBM Plex Sans Arabic",system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden}
  *{box-sizing:border-box}
`;

/** Opens and closes the floating window; `win` is null while it is closed. */
export function useMiniWindow() {
  const [win, setWin] = useState(null);
  const open = useCallback(async () => {
    if (!pipSupported()) return null;
    try {
      const existing = window.documentPictureInPicture.window;
      if (existing) { setWin(existing); return existing; }
      const w = await window.documentPictureInPicture.requestWindow({ width: 260, height: 300 });
      const st = w.document.createElement("style");
      st.textContent = BASE_CSS;
      w.document.head.appendChild(st);
      w.document.title = "Posmoz";
      w.addEventListener("pagehide", () => setWin(null), { once: true });
      setWin(w);
      return w;
    } catch {
      return null;
    }
  }, []);
  const close = useCallback(() => {
    try { win?.close(); } catch {}
    setWin(null);
  }, [win]);
  useEffect(() => () => { try { window.documentPictureInPicture?.window?.close(); } catch {} }, []);
  return { win, open, close };
}

const tone = (score, gate) =>
  score == null ? { c: "#94a3b8", en: "Looking for you", ar: "بدوّر عليك" }
  : score >= Math.max(gate + 15, 80) ? { c: "#22c55e", en: "Good posture", ar: "قعدتك كويسة" }
  : score >= gate ? { c: "#f59e0b", en: "Watch your posture", ar: "خد بالك من قعدتك" }
  : { c: "#ef4444", en: "Sit up", ar: "اتعدل" };

/**
 * The window's content. `canvasRef` receives the small canvas the session loop
 * paints the skeleton on, so the figure keeps moving while the tab is hidden.
 */
export function MiniWindowView({ win, score, gate, message, isAr, canvasRef, onClose }) {
  const t = tone(score, gate);
  const localRef = useRef(null);
  useEffect(() => {
    if (canvasRef) canvasRef.current = localRef.current;
    return () => { if (canvasRef) canvasRef.current = null; };
  }, [canvasRef, win]);
  if (!win) return null;
  return createPortal(
    <div dir={isAr ? "rtl" : "ltr"} style={{ display: "flex", flexDirection: "column", height: "100%", padding: 10, gap: 8 }}>
      <div style={{ position: "relative", flex: 1, borderRadius: 12, overflow: "hidden",
        background: "#0b1430", border: `2px solid ${t.c}`, transition: "border-color .3s" }}>
        <canvas ref={localRef} width={240} height={180}
          style={{ width: "100%", height: "100%", display: "block", transform: "scaleX(-1)" }} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ fontSize: 30, fontWeight: 800, color: t.c, minWidth: 54, textAlign: "center" }}>
          {score == null ? "–" : Math.round(score)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: t.c }}>{isAr ? t.ar : t.en}</div>
          <div style={{ fontSize: 11, color: "#cbd5e1", lineHeight: 1.35, overflow: "hidden", display: "-webkit-box",
            WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
            {message || (isAr ? "Posmoz شغال" : "Posmoz is watching")}
          </div>
        </div>
        <button onClick={onClose} aria-label={isAr ? "اقفل" : "Close"}
          style={{ background: "transparent", border: "1px solid #334155", color: "#94a3b8", borderRadius: 8,
            width: 26, height: 26, cursor: "pointer", fontSize: 13 }}>×</button>
      </div>
    </div>,
    win.document.body,
  );
}
