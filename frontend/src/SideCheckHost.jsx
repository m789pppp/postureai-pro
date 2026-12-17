// Side check inside the app. The measurement itself is sidecheck/SideCheck.jsx,
// the same component the standalone /sidecheck.html page renders for assessors.
// Here it opens as a full-screen sheet over whatever page the person is on, so
// they never leave their session or dashboard to measure.
//
// openSideCheck() can be called from anywhere (session entry, live panel,
// dashboard) without threading a prop through every component in between.
import React, { lazy, Suspense, useEffect, useState } from "react";

const SideCheck = lazy(() => import("./sidecheck/SideCheck.jsx"));
const EVT = "posmoz:sidecheck";

export function openSideCheck() {
  try { window.dispatchEvent(new CustomEvent(EVT)); } catch { /* no window */ }
}

export default function SideCheckHost() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(EVT, onOpen);
    return () => window.removeEventListener(EVT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey, true); document.body.style.overflow = prev; };
  }, [open]);

  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Side check"
      style={{ position: "fixed", inset: 0, zIndex: 10000, background: "#0b1220", overflowY: "auto" }}>
      <Suspense fallback={<div style={{ color: "#94a3b8", padding: 24, fontSize: 15 }}>…</div>}>
        <SideCheck embedded onClose={() => setOpen(false)} />
      </Suspense>
    </div>
  );
}
