/**
 * printCard.js — opens the printable Posmoz card (A4: back + front side by side, to cut,
 * fold and glue). The front is the brand side; the back carries the calibration tag.
 * Print at actual size (100 %): the card is then exactly a bank card (85.6 × 54 mm) and the
 * tag's black border 40 mm, which the card-on-face step needs for the person's own iris size.
 * (The focal length alone is scale-free; a wrong print size is caught by the iris range check.)
 * Same design as the print-shop file handed to clients.
 */
import { tagSvg, CARD_TAG_ID } from "./cardDetector.js";

// QR code for https://posmoz.com (static, generated once).
const QR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25" shape-rendering="crispEdges"><path fill="#ffffff" d="M0 0h25v25H0z"/><path stroke="#0b1b33" d="M0 0.5h7m1 0h1m2 0h2m1 0h1m3 0h7M0 1.5h1m5 0h1m1 0h3m1 0h2m2 0h1m1 0h1m5 0h1M0 2.5h1m1 0h3m1 0h1m1 0h2m3 0h2m3 0h1m1 0h3m1 0h1M0 3.5h1m1 0h3m1 0h1m2 0h3m2 0h3m1 0h1m1 0h3m1 0h1M0 4.5h1m1 0h3m1 0h1m1 0h1m2 0h1m1 0h2m1 0h1m1 0h1m1 0h3m1 0h1M0 5.5h1m5 0h1m2 0h1m3 0h2m3 0h1m5 0h1M0 6.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M9 7.5h1m1 0h2m1 0h2M0 8.5h1m2 0h7m3 0h5m2 0h1m1 0h3M0 9.5h3m4 0h1m3 0h2m1 0h2m3 0h5M6 10.5h2m1 0h1m1 0h1m2 0h2m4 0h2m2 0h1M0 11.5h2m3 0h1m1 0h1m3 0h2m1 0h2m5 0h4M0 12.5h1m5 0h4m3 0h2m1 0h1m1 0h1m5 0h1M0 13.5h2m2 0h2m1 0h2m1 0h1m1 0h1m2 0h1m1 0h1m2 0h1m2 0h1M0 14.5h3m2 0h3m6 0h3m1 0h1m1 0h5M0 15.5h1m2 0h1m3 0h4m1 0h6m1 0h1m1 0h2m1 0h1M0 16.5h1m1 0h1m1 0h3m3 0h3m3 0h5m1 0h2M8 17.5h1m2 0h1m3 0h2m3 0h1m1 0h2M0 18.5h7m1 0h2m2 0h3m1 0h1m1 0h1m1 0h1m3 0h1M0 19.5h1m5 0h1m1 0h2m1 0h1m1 0h1m1 0h2m3 0h1M0 20.5h1m1 0h3m1 0h1m1 0h2m1 0h1m1 0h1m1 0h6m3 0h1M0 21.5h1m1 0h3m1 0h1m1 0h1m1 0h1m1 0h2m1 0h1m1 0h2m4 0h2M0 22.5h1m1 0h3m1 0h1m3 0h2m1 0h1m2 0h2m2 0h5M0 23.5h1m5 0h1m2 0h5m5 0h2m1 0h3M0 24.5h7m1 0h1m1 0h4m2 0h1m1 0h1m2 0h1m2 0h1"/></svg>`;
const NAVY = "#0b1b33", BLUE = "#2f6bff", TEAL = "#19c3a6";
const W = 85.6, H = 54;
const ico = {
  ruler: '<svg viewBox="0 0 24 24" width="2.6mm" height="2.6mm" fill="none" stroke="#19c3a6" stroke-width="2" stroke-linecap="round"><path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/></svg>',
  heart: '<svg viewBox="0 0 24 24" width="2.6mm" height="2.6mm" fill="none" stroke="#19c3a6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2-5 4 10 2-5h6"/></svg>',
  lock:  '<svg viewBox="0 0 24 24" width="2.6mm" height="2.6mm" fill="none" stroke="#19c3a6" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
};
const tag = mm => tagSvg(CARD_TAG_ID).replace("<svg ", `<svg width="${mm}mm" height="${mm}mm" shape-rendering="crispEdges" `);
const qr = QR_SVG.replace("<svg ", '<svg width="10.5mm" height="10.5mm" shape-rendering="crispEdges" ');
const front = b => `
<div class="card front" style="width:${W+2*b}mm;height:${H+2*b}mm">
  <div class="fin" style="padding:${b+5.5}mm ${b+6}mm ${b+5}mm">
    <div class="top">
      <div class="mark"><span class="dot"></span>Posmoz</div>
    </div>
    <div class="ar head">مدرّبك الذكي لوضعية الجسم<br>في الشغل والمذاكرة</div>
    <div class="en sub">AI posture coaching for work and study</div>
    <div class="pills ar">
      <span>${ico.ruler}قياس بالسم والدرجة</span>
      <span>${ico.heart}على أسس العلاج الطبيعي</span>
      <span>${ico.lock}التحليل على جهازك</span>
    </div>
    <div class="bottom"><span class="en url">posmoz.com</span><div class="qr">${qr}</div></div>
  </div>
</div>`;
const back = b => `
<div class="card back" style="width:${W+2*b}mm;height:${H+2*b}mm">
  <div class="tagzone" style="left:${b}mm;top:${b}mm;width:52mm;height:${H}mm">${tag(50)}</div>
  <div class="side" style="left:${b+52}mm;top:0;width:${W-52+b}mm;height:${H+2*b}mm">
    <div class="sin" style="padding:${b+5.5}mm ${b+5}mm ${b+5}mm 4mm">
      <div class="ar st">كارت المعايرة</div>
      <div class="ar sd">الكاميرا بتقيس عدستها ومسافتك ومقاس عينك بالمربع ده، فكل رقم يطلع بالسم والدرجة.</div>
      <ol class="ar steps">
        <li><b>1</b>دوس «عاير بالكارت»</li>
        <li><b>2</b>حطه على جبهتك</li>
        <li><b>3</b>هز راسك بالراحة</li>
      </ol>
      <div class="en tiny">Keep flat · matte finish</div>
    </div>
  </div>
</div>`;
const css = `*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Plex,Inter,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.en{font-family:Inter,Plex,sans-serif}.ar{direction:rtl}
.card{position:relative;overflow:hidden}
.front{background:${NAVY};color:#fff}
.front:before{content:"";position:absolute;inset:0;background:
 radial-gradient(70% 90% at 100% 0%,rgba(47,107,255,.55),transparent 65%),
 radial-gradient(60% 70% at 0% 100%,rgba(25,195,166,.28),transparent 60%)}
.front:after{content:"";position:absolute;right:-18mm;bottom:-26mm;width:62mm;height:62mm;border-radius:50%;border:.35mm solid rgba(255,255,255,.08);box-shadow:0 0 0 7mm rgba(255,255,255,.025)}
.fin{position:relative;z-index:1;height:100%;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:baseline;direction:ltr}
.mark{font-family:Inter;font-weight:800;font-size:14pt;display:flex;align-items:center;gap:1.8mm}
.dot{width:2.8mm;height:2.8mm;border-radius:50%;background:linear-gradient(135deg,${BLUE},${TEAL});box-shadow:0 0 3mm rgba(47,107,255,.7)}
.head{font-weight:700;font-size:9.6pt;line-height:1.45;margin-top:3.2mm;text-align:right}
.sub{font-size:6.3pt;color:#9fb3d1;margin-top:1mm;text-align:right;font-weight:600}
.pills{display:flex;gap:1.2mm;margin-top:2.8mm;flex-wrap:nowrap;justify-content:flex-start}
.pills span{display:inline-flex;align-items:center;gap:.8mm;font-size:4.9pt;color:#dbe4f3;background:rgba(255,255,255,.07);border:.25mm solid rgba(255,255,255,.12);border-radius:5mm;padding:.6mm 1.5mm;white-space:nowrap}
.bottom{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;direction:ltr}
.url{font-weight:600;font-size:8pt;letter-spacing:.02em}
.qr{background:#fff;padding:1mm;border-radius:1.2mm;line-height:0}
.back{background:#fff}
.tagzone{position:absolute;display:flex;align-items:center;justify-content:center;background:#fff}
.side{position:absolute;background:${NAVY};color:#fff}
.side:before{content:"";position:absolute;inset:0;background:radial-gradient(110% 80% at 100% 0%,rgba(47,107,255,.4),transparent 60%)}
.sin{position:relative;height:100%;display:flex;flex-direction:column;text-align:right}
.st{font-weight:700;font-size:8.6pt}
.sd{font-size:5.4pt;line-height:1.55;color:#c9d5e8;margin-top:1.4mm}
.steps{list-style:none;margin-top:2.6mm;display:grid;gap:1.5mm}
.steps li{display:flex;align-items:center;gap:1.4mm;font-size:5.9pt;white-space:nowrap;color:#e3ebf7}
.steps b{flex:0 0 3.6mm;height:3.6mm;border-radius:50%;background:${BLUE};font-family:Inter;font-size:5.6pt;display:flex;align-items:center;justify-content:center}
.tiny{margin-top:auto;font-size:5pt;color:#8ea3c4;text-align:right}
`;

export function openPrintableCard(lang = "en") {
  const ar = lang === "ar";
  const note = ar
    ? "<h3>طباعة في البيت</h3>اطبع الصفحة بالمقاس الحقيقي (Actual size أو 100%)، مش «Fit to page». قصّ حوالين الكارتين مع بعض على الخط المتقطع الخارجي، واطويهم على الخط اللي في النص، والزقهم ضهر لضهر، ويُفضّل على كرتونة رفيعة عشان الكارت يفضل مفرود. استخدم ورق مطفي مش لامع عشان النور ميعكسش على المربع الأسود. بعد ما تخلص حط عليه أي كارت بنك: لازم يبقوا نفس المقاس بالظبط."
    : "<h3>Printing at home</h3>Print this page at actual size (100 %), not \"Fit to page\". Cut around both halves together along the outer dashed line, fold on the middle line and glue them back to back, ideally on thin card so it stays flat. Use matte paper, not glossy, so light does not glare on the black square. When done, lay any bank card on it: they must be exactly the same size.";
  const html = `<!doctype html><html lang="${ar ? "ar" : "en"}"><head><meta charset="utf-8"><title>Posmoz card</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&family=Inter:wght@400;600;800&display=swap">
<style>${css.replace(/font-family:Plex/g, 'font-family:"IBM Plex Sans Arabic"')}
@page{size:A4;margin:0}.sheet{width:210mm;padding-top:24mm}.pair{display:flex;justify-content:center}.pair .card{outline:.2mm dashed #9aa7b8}.fold{border-left:.3mm dashed #4b5b70}
.note{direction:${ar ? "rtl" : "ltr"};width:171.2mm;margin:9mm auto 0;font-size:9.5pt;line-height:1.9;color:#334155;font-family:"IBM Plex Sans Arabic",Inter,sans-serif}.note h3{font-size:11pt;color:#0f172a;margin-bottom:1.5mm}
button{display:block;margin:10mm auto;padding:3mm 8mm;font-size:11pt}@media print{button{display:none}}
</style></head><body><div class="sheet"><div class="pair">${back(0)}<div class="fold"></div>${front(0)}</div>
<div class="note">${note}</div><button onclick="window.print()">${ar ? "اطبع" : "Print"}</button></div></body></html>`;
  // A blob page, not document.write into about:blank: the tab then has its own address,
  // survives a reload and does not read as an empty "about:blank" tab (23 Dec).
  try {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const w = window.open(url, "_blank");
    if (w) return true;
  } catch { /* fall back below */ }
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}
