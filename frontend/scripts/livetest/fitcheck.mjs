/**
 * Runs in the page: finds what a person on a small screen cannot see or reach.
 *  - wide: the page scrolls sideways
 *  - clippedTop: a scroll box whose content starts above its top edge (centred content that
 *    grew taller than the box: the top cannot be scrolled to, 24 Dec QR step)
 *  - offX: a button or link sticking out of the screen sideways (not inside a sideways scroller)
 *  - stuck: a button below or above the screen that no scrolling can bring on screen
 *    (inside a fixed layer that does not scroll, or a box with overflow hidden)
 * Returns short descriptions; an empty list means everything fits.
 */
export const fitCheck = () => {
  const W = innerWidth, H = innerHeight, out = [];
  const label = el => ((el.getAttribute("aria-label") || el.innerText || el.value || el.tagName).trim().replace(/\s+/g, " ").slice(0, 40));
  const cs = el => getComputedStyle(el);
  const scrollsY = el => { const o = cs(el).overflowY; return (o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight + 2; };
  const scrollsX = el => { const o = cs(el).overflowX; return (o === "auto" || o === "scroll") && el.scrollWidth > el.clientWidth + 2; };
  const se = document.scrollingElement;
  // A panel or dialog open over the page: only what is in it counts (the page under it is
  // locked and hidden). The layer is the fixed box under the centre of the screen that
  // covers most of it.
  let scope = document.body;
  for (let e = document.elementFromPoint(W / 2, H / 2); e && e !== document.body; e = e.parentElement) {
    const s = cs(e), r = e.getBoundingClientRect();
    if (s.position === "fixed" && r.width * r.height > 0.8 * W * H) scope = e;
  }
  if (se.scrollWidth > W + 2) out.push(`wide: page is ${se.scrollWidth}px on a ${W}px screen`);
  for (const el of scope.querySelectorAll("*")) {
    if (!el.offsetParent && cs(el).position !== "fixed") continue;
    if (!scrollsY(el) || el.scrollTop > 0) continue;
    const top = el.getBoundingClientRect().top + parseFloat(cs(el).paddingTop || 0);
    for (const c of el.children) {
      if (/absolute|fixed|sticky/.test(cs(c).position)) continue;
      const r = c.getBoundingClientRect();
      if (r.height > 0 && r.top < top - 3) { out.push(`clippedTop: "${label(c)}" starts ${Math.round(top - r.top)}px above its scroll box`); break; }
    }
  }
  const docScrolls = se.scrollHeight > H + 2 && cs(document.body).overflowY !== "hidden" && cs(document.documentElement).overflowY !== "hidden";
  for (const el of scope.querySelectorAll("button, a[href], input, select, textarea, [role=tab], [role=switch], summary")) {
    if (!el.offsetParent && cs(el).position !== "fixed") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || cs(el).visibility === "hidden" || +cs(el).opacity === 0) continue;
    let p = el.parentElement, inX = false, inY = false, inFixed = false, clipped = false;
    while (p && p !== document.body) {
      if (p === scope && scope !== document.body) { if (scrollsY(p)) inY = true; if (scrollsX(p)) inX = true; break; }
      if (scrollsX(p)) inX = true;
      if (scrollsY(p)) inY = true;
      const s = cs(p);
      if (s.position === "fixed") inFixed = true;
      if (s.display === "none") clipped = true;
      p = p.parentElement;
    }
    if (clipped) continue;
    if (!inX && (r.right > W + 2 || r.left < -2)) out.push(`offX: "${label(el)}" at x ${Math.round(r.left)}..${Math.round(r.right)}`);
    const below = r.top >= H - 2, above = r.bottom <= 2;
    if ((below || above) && !inY && (inFixed || scope !== document.body || !docScrolls)) out.push(`stuck: "${label(el)}" at y ${Math.round(r.top)} (screen ${H})`);
  }
  return [...new Set(out)].slice(0, 25);
};
