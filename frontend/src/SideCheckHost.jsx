// Side check inside the app. The measurement itself is sidecheck/SideCheck.jsx,
// the same component the standalone /sidecheck.html page renders for assessors.
// Here it opens as a full-screen sheet over whatever page the person is on, so
// they never leave their session or dashboard to measure.
//
// openSideCheck() can be called from anywhere (session entry, live panel,
// dashboard) without threading a prop through every component in between.
import React, { lazy, Suspense, useEffect, useState } from "react";
import { ACCENT, FONT } from "./ui/PanelKit.jsx";

const SideCheck = lazy(() => import("./sidecheck/SideCheck.jsx"));
const EVT = "posmoz:sidecheck";

// Side check is in the Pro plan and up (lib/plans.js). The app tells this
// module who may open it; a person below Pro sees what it is and how to get
// it instead of the measurement. The demo and the standalone assessor page
// (/sidecheck.html, used for the Kinovea study) are not gated.
let access = { allowed: true, onUpgrade: null, isAr: false };
export function setSideCheckAccess(next) { access = { ...access, ...next }; }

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
  let dark = true;
  try { dark = localStorage.getItem("darkMode") !== "false"; } catch { /* default dark */ }
  if (!access.allowed) {
    const ar = access.isAr;
    return (
      <div role="dialog" aria-modal="true" aria-label="Side check" dir={ar ? "rtl" : "ltr"}
        style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(2,6,23,.72)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
        onClick={() => setOpen(false)}>
        <div onClick={e => e.stopPropagation()} style={{ background: dark ? "#05101f" : "#fff", color: dark ? "#f0f4f8" : "#0f172a", border: `1px solid ${dark ? "rgba(148,163,184,.14)" : "rgba(100,116,139,.15)"}`, borderRadius: 14, padding: "24px 22px", maxWidth: 420, width: "100%", boxShadow: "0 24px 60px rgba(0,0,0,.35)", fontFamily: FONT }}>
          <div style={{ fontSize: 19, fontWeight: 800 }}>{ar ? "Side check في خطة Pro" : "Side check is on the Pro plan"}</div>
          <p style={{ fontSize: 14.5, color: dark ? "#b6c2d4" : "#475569", lineHeight: 1.65, margin: "10px 0 18px" }}>
            {ar ? "Side check بيقيس زاوية الرقبة (CVA) من صورة جانبية، وهو أدق من قراءة الكاميرا الأمامية. متاح في Pro وElite."
                : "Side check measures your neck angle (CVA) from a side photo, more closely than the front camera can. It is on Pro and Elite."}
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" onClick={() => { setOpen(false); access.onUpgrade?.(); }}
              style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: "none", background: ACCENT, color: "#fff", fontWeight: 800, fontSize: 14.5, cursor: "pointer", fontFamily: "inherit" }}>
              {ar ? "شوف الخطط" : "See the plans"}
            </button>
            <button type="button" onClick={() => setOpen(false)}
              style={{ flex: 1, padding: "12px 0", borderRadius: 12, border: `1px solid ${dark ? "rgba(148,163,184,.25)" : "#cbd5e1"}`, background: "transparent", color: "inherit", fontWeight: 700, fontSize: 14.5, cursor: "pointer", fontFamily: "inherit" }}>
              {ar ? "رجوع" : "Back"}
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Side check"
      style={{ position: "fixed", inset: 0, zIndex: 10000, background: dark ? "#030b14" : "#f1f5f9", overflowY: "auto" }}>
      <Suspense fallback={<div style={{ color: dark ? "#7b8aa3" : "#5b6b80", padding: 24, fontSize: 15 }}>…</div>}>
        <SideCheck embedded onClose={() => setOpen(false)} />
      </Suspense>
    </div>
  );
}
