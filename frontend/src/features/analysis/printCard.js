/**
 * printCard.js — opens the printable Posmoz calibration card.
 * Any print size works (the calibration is scale-free), so there is nothing to
 * measure: print, cut, and show it to the camera.
 */
import { tagSvg, CARD_TAG_ID } from "./cardDetector.js";

export function openPrintableCard(lang = "en") {
  const ar = lang === "ar";
  const svg = tagSvg(CARD_TAG_ID).replace("<svg ", '<svg width="70mm" height="70mm" shape-rendering="crispEdges" ');
  const html = `<!doctype html><html lang="${ar ? "ar" : "en"}" dir="${ar ? "rtl" : "ltr"}"><head><meta charset="utf-8">
<title>${ar ? "كارت Posmoz" : "Posmoz card"}</title>
<style>
  @page { size: A4; margin: 15mm; }
  body { font-family: system-ui, "IBM Plex Sans Arabic", sans-serif; color: #0f172a; margin: 0; }
  .card { width: 90mm; margin: 10mm auto 0; padding: 8mm 10mm; border: 0.3mm dashed #94a3b8; border-radius: 4mm; text-align: center; }
  .brand { font-weight: 800; font-size: 13pt; margin-bottom: 4mm; }
  .hint { font-size: 9pt; color: #475569; margin-top: 4mm; line-height: 1.5; }
  ol { max-width: 150mm; margin: 12mm auto 0; font-size: 11pt; line-height: 1.8; }
  button { display: block; margin: 10mm auto; padding: 3mm 8mm; font-size: 11pt; }
  @media print { button { display: none; } }
</style></head><body>
<div class="card">
  <div class="brand">Posmoz</div>
  ${svg}
  <div class="hint">${ar ? "قصّ على الخط المتقطع. أي مقاس طباعة ينفع." : "Cut along the dashed line. Any print size works."}</div>
</div>
<ol>
  ${ar
    ? "<li>اطبع الصفحة وقصّ الكارت. لو تقدر الصقه على كرتونة عشان يفضل مفرود.</li><li>في المعايرة امسك الكارت قدام الكاميرا وميّله في كذا اتجاه لحد ما العداد يكمل.</li><li>بعدها حطه نايم على الترابيزة قدام اللابتوب لو الكاميرا شايفاه، أو اضغط تخطي.</li>"
    : "<li>Print this page and cut out the card. Gluing it to cardboard keeps it flat.</li><li>During calibration hold the card up to the camera and tilt it different ways until the counter completes.</li><li>Then lay it flat on the desk in front of the laptop if the camera can see it, or press Skip.</li>"}
</ol>
<button onclick="window.print()">${ar ? "اطبع" : "Print"}</button>
</body></html>`;
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}
