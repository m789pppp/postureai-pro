/** Public pages (landing, pricing, FAQ, section pages, sign-in, Side check, phone code) on phone and laptop sizes,
 *  against `npx vite preview` of the main build:  node scripts/livetest/pubsweep.mjs http://localhost:4173 /tmp/out */
// Public pages on phone sizes against `vite preview` of the main build.
import { chromium } from "playwright";
import { fitCheck } from "./fitcheck.mjs";
const BASE = process.argv[2], OUT = process.argv[3];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/tmp/chromium", args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
let fails = 0, oks = 0;
for (const [w, h] of [[375, 667], [390, 844], [1536, 674]]) for (const lang of ["en", "ar"]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.addInitScript(l => { try { localStorage.setItem("posmoz_lang", l); localStorage.setItem("lang", l); localStorage.setItem("posmoz_cookie_choice", "essential"); } catch {} }, lang);
  for (const path of ["/", "/pricing", "/faq", "/features", "/how-it-works", "/where-we-are", "/#auth", "/sidecheck.html", "/tag.html" + (lang === "en" ? "?lang=en" : "")]) {
    try {
      await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(path === "/" ? 6000 : 3500);
      const res = await page.evaluate(fitCheck);
      await page.screenshot({ path: `${OUT}/${w}-${lang}${path.replace(/[^a-z0-9]+/gi, "_")}.png` });
      if (res.length) { fails++; console.log(`FAIL ${w}x${h} ${lang} ${path}: ${res.join(" | ")}`); } else { oks++; }
      if (path === "/#auth") {
        const su = page.getByRole("button", { name: /^(Sign up|Create account|إنشاء حساب|حساب جديد)$/ }).first();
        if (await su.isVisible().catch(() => false)) { await su.click(); await page.waitForTimeout(1500); const r2 = await page.evaluate(fitCheck); await page.screenshot({ path: `${OUT}/${w}-${lang}_signup.png` }); if (r2.length) { fails++; console.log(`FAIL ${w}x${h} ${lang} sign-up: ${r2.join(" | ")}`); } else oks++; }
      }
    } catch (e) { fails++; console.log(`ERR ${w} ${lang} ${path}: ${String(e).slice(0, 120)}`); }
  }
  await ctx.close();
}
console.log(`${oks} ok · ${fails} with problems`);
await browser.close();
