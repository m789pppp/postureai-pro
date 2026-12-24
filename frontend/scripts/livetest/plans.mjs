/**
 * Plans for drive.mjs. Poses use syntheticSubject.mjs names, in degrees and cm:
 * neckFlexDeg (+ chin down, − head back), headRollDeg, headYawDeg, forwardHeadCm,
 * trunkFlexDeg, lateralLeanDeg, shoulderElevCm, shoulderTiltDeg.
 */
export const UPRIGHT = {};

import { fitCheck } from "./fitcheck.mjs";

export const PLANS = {
  /** Look around: open the session page and print what is on screen at each stage. */
  async explore({ page, log, text, shot, clickText, waitText, scene, longFrames }) {
    await scene.set(UPRIGHT, 1);
    await shot("01-home");
    await clickText(/^Start session$/);
    await page.waitForTimeout(2000);
    const agree = page.getByRole("button", { name: /I agree/ }).first();
    if (await agree.isVisible().catch(() => false)) { await agree.click(); log("consent accepted"); }
    await page.waitForTimeout(3000);
    await shot("02-live");
    log((await text()).slice(0, 700));
    await clickText(/I don't have the card now/);
    for (let i = 0; i < 12; i++) { await page.waitForTimeout(1500); log("calib:", (await text()).slice(0, 260)); if (i === 2) await shot("03-calib-frame"); if (/all set|Start now/.test(await text())) break; }
    await shot("04-calib-done");
    log("long frames", JSON.stringify(await longFrames()));
    await clickText(/Start now/).catch(() => log("no Start now"));
    for (let i = 0; i < 10; i++) { await page.waitForTimeout(700); log("start:", (await text()).slice(0, 220)); if (i === 1) await shot("05-countdown"); }
    await shot("06-session");
    log("long frames", JSON.stringify(await longFrames()));
  },
};

/** Open the session page, calibrate without the card in `calibPose`, start the session. */
// laptop camera about at eye level, 60 cm away; NOISE=1 adds model-like noise (3 px, ±2°)
export const CAMERA = { heightCm: 12, distCm: 60, ...(process.env.NOISE ? { noisePx: 3, jitterDeg: 2 } : {}) };

export async function startCalibrated({ page, log, text, shot, clickText, scene }, calibPose = UPRIGHT, tag = "") {
  await scene.camera(CAMERA);
  await scene.set(calibPose, 1);
  await clickText(/^Start session$/);
  await page.waitForTimeout(2000);
  const agree = page.getByRole("button", { name: /I agree/ }).first();
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await page.waitForTimeout(2500);
  await closeGuide({ page });
  if (/I don't have the card now/.test(await text())) await clickText(/I don't have the card now/);
  let t = "";
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(1000); t = await text(); if (/You're all set|Start now/.test(t)) break; }
  await shot(`calib-done${tag}`);
  return t;
}
/** Close the first-time desk guide if it opened. */
export async function closeGuide({ page }) {
  const open = async () => /Step \d of 4|الخطوة \d من 4|This session is for prevention/.test(await page.evaluate(() => document.body.innerText));
  if (!await open()) return false;
  for (let i = 0; i < 6; i++) {
    const nx = page.getByRole("button", { name: /^(Next|Ready, start|التالي|جاهز، ابدأ)$/ }).first();
    if (await nx.isVisible().catch(() => false)) { await nx.click(); await page.waitForTimeout(350); } else break;
  }
  if (await open()) await page.keyboard.press("Escape");
  return true;
}

PLANS.full = async (api) => {
  const { page, log, text, shot, clickText, scene, check, hold, longFrames } = api;
  await scene.camera(CAMERA);
  const calibText = await startCalibrated(api, UPRIGHT);
  check("calibration finishes when sitting upright", /You're all set|Start now/.test(calibText), calibText.slice(60, 200));
  await clickText(/Start now/);
  await page.waitForTimeout(1500);
  await closeGuide(api);
  await page.waitForTimeout(4000);
  await shot("s1-start");
  const lf0 = await longFrames();
  log("long frames at start", JSON.stringify(lf0));
  const rows = {};
  rows.upright = await hold("upright", UPRIGHT, 14);
  for (const d of [15, 25, 35]) rows[`down${d}`] = await hold(`head down ${d}°`, { neckFlexDeg: d }, 10);
  rows.upright2 = await hold("upright again", UPRIGHT, 10);
  for (const d of [10, 20]) rows[`up${d}`] = await hold(`head back ${d}°`, { neckFlexDeg: -d }, 10);
  rows.upright3 = await hold("upright", UPRIGHT, 8);
  for (const d of [10, 20]) rows[`roll${d}`] = await hold(`head tilted ${d}°`, { headRollDeg: d }, 10);
  rows.upright4 = await hold("upright", UPRIGHT, 8);
  for (const c of [4, 8]) rows[`fwd${c}`] = await hold(`head forward ${c} cm`, { forwardHeadCm: c }, 10);
  rows.slouch = await hold("slouch 15°", { trunkFlexDeg: 15, neckFlexDeg: 10 }, 10);
  rows.shrug = await hold("shoulders up 3 cm", { shoulderElevCm: 3 }, 10);
  rows.upright5 = await hold("upright", UPRIGHT, 10);
  await shot("s2-late");
  log("long frames in session", JSON.stringify(await longFrames()));
  const last = (k, n = 3) => { const s = rows[k].map(r => r.score).filter(Number.isFinite).slice(-n); return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : NaN; };
  const base = last("upright");
  for (const [k, need] of [["down25", 15], ["down35", 25], ["up20", 15], ["roll20", 10], ["fwd8", 10], ["slouch", 15]]) {
    check(`${k}: score drops at least ${need} below upright`, base - last(k) >= need, `upright ${base}, ${k} ${last(k)}`);
  }
  check("score comes back when upright again", last("upright5") >= base - 8, `upright ${base}, after ${last("upright5")}`);
  api.rows = rows;
};

/** Screenshot the calibration's frame step at this window size (the person is too far, so it waits there). */
PLANS.calibview = async (api) => {
  const { page, shot, clickText, scene, text, log } = api;
  await scene.camera({ distCm: 120 });
  await scene.set(UPRIGHT, 1);
  await clickText(/^(Start session|ابدأ جلسة)$/);
  await page.waitForTimeout(2000);
  const agree = page.getByRole("button", { name: /I agree|أوافق/ }).first();
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await page.waitForTimeout(2500);
  await shot("cv-guide");
  await closeGuide({ page });
  await shot("cv-intro");
  await clickText(/I don't have the card now|مش معايا الكارت دلوقتي/);
  await page.waitForTimeout(3000);
  await shot("cv-frame");
  log((await text()).slice(0, 300));
  await scene.camera(CAMERA);
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(450); await shot(`cv-seq${i}`); }
  await shot("cv-prep");
  log((await text()).slice(0, 300));
  await page.waitForTimeout(2500);
  await shot("cv-capture");
  await page.waitForTimeout(700);
  await shot("cv-capture2");
};

/** Calibrating while looking down must be refused, then accepted once upright. */
PLANS.badcalib = async (api) => {
  const { page, log, text, shot, clickText, scene, check, hold } = api;
  await scene.camera(CAMERA);
  await scene.set({ neckFlexDeg: 30 }, 1);
  await clickText(/^Start session$/);
  await page.waitForTimeout(2000);
  const agree = page.getByRole("button", { name: /I agree/ }).first();
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await page.waitForTimeout(2500);
  await closeGuide({ page });
  await clickText(/I don't have the card now/);
  let seen = "";
  for (let i = 0; i < 16; i++) { await page.waitForTimeout(700); const t = await text(); if (/looking down|باصص لتحت/.test(t)) { seen = t; break; } if (/You're all set/.test(t)) { seen = t; break; } }
  await shot("bc-refused");
  check("calibration does not accept a head held 30° down", !/You're all set/.test(seen) && /looking down/.test(seen), seen.slice(60, 220));
  await scene.set(UPRIGHT, 1200);
  let done = "";
  for (let i = 0; i < 25; i++) { await page.waitForTimeout(800); done = await text(); if (/You're all set/.test(done)) break; }
  check("then accepts the upright posture", /You're all set/.test(done), done.slice(60, 220));
  await clickText(/Start now/);
  await page.waitForTimeout(1500);
  await closeGuide(api);
  const up = await hold("upright", UPRIGHT, 14);
  const down = await hold("head down 30°", { neckFlexDeg: 30 }, 10);
  const s = a => a.map(r => r.score).filter(Number.isFinite).slice(-3);
  const u = s(up), d = s(down);
  check("after that calibration, upright reads Excellent", u.length && Math.min(...u) >= 85, u.join(" "));
  check("and 30° down reaches Fair or lower within 10 s", d.length && Math.min(...d) <= 64, d.join(" "));
};

/** Where the time goes during a running session: script vs rendering, per long frame. */
PLANS.perf = async (api) => {
  const { page, log, clickText, scene, hold, longFrames } = api;
  await scene.camera(CAMERA);
  await startCalibrated(api, UPRIGHT);
  await clickText(/Start now/);
  await page.waitForTimeout(1500);
  await closeGuide(api);
  await page.waitForTimeout(12000);
  await longFrames();
  await hold("upright", UPRIGHT, 8);
  await hold("down 25", { neckFlexDeg: 25 }, 8);
  const lf = await longFrames();
  const js = lf.reduce((a, x) => a + x.js, 0), tot = lf.reduce((a, x) => a + x.d, 0);
  log(`long frames ${lf.length}, total ${tot} ms, of which script ${js} ms`);
  const tops = {}; for (const x of lf) for (const t of x.top) { const k = t.split("|").slice(0, 3).join("|"); tops[k] = (tops[k] || 0) + Number(t.split("|")[3]); }
  log(JSON.stringify(Object.entries(tops).sort((a, b) => b[1] - a[1]).slice(0, 12)));
};

/** Count costly paint effects on the running session page. */
PLANS.effects = async (api) => {
  const { page, log, clickText, scene } = api;
  await scene.camera(CAMERA);
  await startCalibrated(api, UPRIGHT);
  await clickText(/Start now/);
  await page.waitForTimeout(1500);
  await closeGuide(api);
  await page.waitForTimeout(12000);
  const r = await page.evaluate(() => {
    const all = [...document.querySelectorAll("*")].filter(e => e.offsetParent || e.tagName === "BODY");
    const out = { backdrop: [], anim: [], filter: [], shadowAnim: [] };
    for (const e of all) {
      const cs = getComputedStyle(e);
      const id = `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 30)} "${(e.innerText || "").replace(/\s+/g, " ").slice(0, 30)}"`;
      if (cs.backdropFilter && cs.backdropFilter !== "none") out.backdrop.push(id + " " + cs.backdropFilter);
      if (cs.animationName && cs.animationName !== "none" && cs.animationPlayState === "running") out.anim.push(id + " " + cs.animationName + " " + cs.animationDuration + " " + cs.animationIterationCount);
      if (cs.filter && cs.filter !== "none") out.filter.push(id + " " + cs.filter);
    }
    return out;
  });
  log(JSON.stringify(r, null, 1).slice(0, 4000));
};

/** Second session from another place: the changed-place card, its 5-second check, and the card going away. */
PLANS.flows = async (api) => {
  const { page, log, text, shot, clickText, scene, check, hold, read } = api;
  await scene.camera(CAMERA);
  await startCalibrated(api, UPRIGHT);
  await clickText(/Start now/);
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(400); if (i === 1) await shot("f-countdown"); }
  check("no guide opens over the countdown", !(await closeGuide(api)));
  await hold("upright", UPRIGHT, 12);
  await clickText(/Stop & Save/);
  await page.waitForTimeout(3000);
  await shot("f-summary");
  log("summary:", (await text()).slice(0, 400));
  // back to the dashboard, then a second session from 30 cm further away
  await scene.camera({ ...CAMERA, distCm: 72 });
  await clickText(/New Session/);
  await page.waitForTimeout(1500);
  await page.getByText("Laptop on the desk", { exact: true }).first().click().catch(() => log("no desk picker"));
  let t = "";
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(700); t = await text(); if (/Start session/.test(t) && /7\/7|All set/.test(t)) break; }
  await shot("f-setup2");
  log("setup2:", t.slice(0, 300));
  const start = page.getByRole("button", { name: /^Start session$/ }).last();
  await start.click();
  await page.waitForTimeout(1200);
  await shot("f-countdown2");
  log("countdown2:", (await text()).slice(0, 300));
  let changed = false;
  for (let i = 0; i < 30; i++) { await page.waitForTimeout(1000); const r = await read(); if (r.changedPlace) { changed = true; break; } }
  await shot("f-changed");
  check("a session 30 cm further away says the place changed", changed);
  await page.evaluate(() => { window.__PZ_DEBUG = 1; });
  await clickText(/5-second check/);
  let done = "";
  // 40 s: this sandbox's software renderer can drop to ~1 frame a second here
  for (let i = 0; i < 50; i++) { await page.waitForTimeout(800); done = await text(); if (i === 8 || i === 30) { await shot(`f-quick${i}`); log("calib dbg", JSON.stringify(await page.evaluate(() => window.__pzc))); } if (/You're all set|Start now/.test(done)) break; }
  check("the 5-second check finishes", /You're all set|Start now/.test(done), done.slice(0, 200));
  await page.getByRole("button", { name: /Start now/ }).first().click({ timeout: 2500 }).catch(() => {});   // it also continues by itself
  await page.waitForTimeout(4000);
  const r = await read();
  await shot("f-after-recal");
  check("after it, the changed-place card is gone", !r.changedPlace, "");
  check("and the 'recalibrate' line is gone", !r.recal, "");
  await page.waitForTimeout(14000);
  const r2 = await read();
  check("and it does not come back once the session goes on", !r2.changedPlace && !r2.recal, "");
};

/**
 * Every control under "Session settings" on the live page, one at a time, each
 * checked by what it does (pixels on the overlay, speech, tones, notifications,
 * a download), not only by the switch moving.
 */
PLANS.settings = async (api) => {
  const { page, log, text, shot, clickText, scene, check } = api;
  await scene.camera(CAMERA);
  await startCalibrated(api, UPRIGHT);
  await clickText(/Start now/);
  await page.waitForTimeout(1500);
  await closeGuide(api);
  await scene.set(UPRIGHT, 1);
  await page.waitForTimeout(12000);   // past the 8 s warm-up
  const rec = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__rec)));
  const clearRec = () => page.evaluate(() => { window.__rec.speak = []; window.__rec.tones = 0; window.__rec.notifs = []; });
  // drawn pixels on the 2-D overlay canvases (skeleton, angles, good line, face blur)
  const ink = () => page.evaluate(() => {
    let n = 0;
    for (const c of document.querySelectorAll("canvas")) {
      if (c.width < 300) continue;
      let x; try { x = c.getContext("2d", { willReadFrequently: true }); } catch { continue; }
      if (!x) continue;
      let d; try { d = x.getImageData(0, 0, c.width, c.height).data; } catch { continue; }
      for (let i = 3; i < d.length; i += 16) if (d[i] > 20) n++;
    }
    return n;
  });
  const sw = name => page.getByRole("switch", { name }).first();
  const isOn = async name => (await sw(name).getAttribute("aria-checked")) === "true";
  const flip = async name => { await sw(name).click(); await page.waitForTimeout(1200); };

  await clickText(/Session settings/);
  await page.waitForTimeout(600);
  await shot("set-open");
  log((await text()).slice(0, 400));

  // Skeleton
  const sk0 = await isOn("Skeleton"), inkSk0 = await ink();
  await flip("Skeleton"); const inkSk1 = await ink();
  check("Skeleton switch changes the drawing", sk0 !== await isOn("Skeleton") && Math.abs(inkSk1 - inkSk0) > 200, `on=${sk0} ink ${inkSk0} -> ${inkSk1}`);
  if (sk0 !== await isOn("Skeleton")) await flip("Skeleton");

  // Angles
  const an0 = await isOn("Angles"), inkA0 = await ink();
  await flip("Angles"); const inkA1 = await ink();
  check("Angles switch changes the drawing", an0 !== await isOn("Angles") && Math.abs(inkA1 - inkA0) > 50, `on=${an0} ink ${inkA0} -> ${inkA1}`);
  if (an0 !== await isOn("Angles")) await flip("Angles");

  // Good posture line
  const gl0 = await isOn("Good posture line"), inkG0 = await ink();
  await flip("Good posture line"); const inkG1 = await ink();
  check("Good posture line switch changes the drawing", gl0 !== await isOn("Good posture line") && Math.abs(inkG1 - inkG0) > 50, `on=${gl0} ink ${inkG0} -> ${inkG1}`);
  await shot("set-goodline");
  if (gl0 !== await isOn("Good posture line")) await flip("Good posture line");

  // Face blur
  const fb0 = await isOn("Face blur"), inkF0 = await ink();
  await flip("Face blur"); await page.waitForTimeout(800); const inkF1 = await ink();
  await shot("set-faceblur");
  check("Face blur switch covers the face", !fb0 && await isOn("Face blur") && inkF1 - inkF0 > 300, `ink ${inkF0} -> ${inkF1}`);
  check("no 'face blur can't cover' warning when the face is visible", !/Face blur can't cover/.test(await text()));
  await flip("Face blur");

  // Alert sensitivity: the line under it follows the choice
  const sens = {};
  for (const id of ["Strict", "Relaxed", "Balanced"]) {
    await page.getByRole("button", { name: new RegExp(`^${id}$`) }).first().click(); await page.waitForTimeout(400);
    sens[id] = (/(Alerts below \d+[^.]*\.|Only below \d+[^.]*\.)/.exec(await text()) || [""])[0];
  }
  check("sensitivity line differs for Strict, Balanced, Relaxed", new Set(Object.values(sens)).size === 3 && Object.values(sens).every(Boolean), JSON.stringify(sens));

  // Alert sound: a slouch held past the dwell makes a tone with sound on, none with it off
  await page.getByRole("button", { name: /^Strict$/ }).first().click();
  if (!await isOn("Alert sound")) await flip("Alert sound");
  await clearRec(); await scene.set({ neckFlexDeg: 30 }, 800); await page.waitForTimeout(22000);
  const r1 = await rec();
  await scene.set(UPRIGHT, 800); await page.waitForTimeout(8000);
  await flip("Alert sound");
  await clearRec(); await scene.set({ neckFlexDeg: 30 }, 800); await page.waitForTimeout(22000);
  const r2 = await rec();
  await scene.set(UPRIGHT, 800); await page.waitForTimeout(8000);
  check("Alert sound on: a held bad posture makes a tone", r1.tones > 0, `tones ${r1.tones}`);
  check("Alert sound off: no tone", r2.tones === 0, `tones ${r2.tones}`);
  await flip("Alert sound");
  await page.getByRole("button", { name: /^Balanced$/ }).first().click();

  // Voice coach: turning it on speaks
  await clearRec();
  const vc0 = await isOn("Voice coach");
  if (vc0) await flip("Voice coach");
  await flip("Voice coach");
  const rv = await rec();
  check("Voice coach on: it speaks", (await isOn("Voice coach")) && rv.speak.length > 0, JSON.stringify(rv.speak).slice(0, 120));
  // a new fault (head tilted), since the head-down cause is now in its per-cause back-off.
  // Balanced speaks 15 s after the score falls under 65, and the score takes a few seconds to
  // fall (4 s hold, then at most 8 points a second): about 27 s here, so wait 40.
  // Start from a recovered score (the head-down tests above leave it low for a while),
  // then hold the tilt until it is spoken, at most 50 s.
  for (let i = 0; i < 15; i++) { const r = await api.read(); if (r.score >= 85) break; await page.waitForTimeout(2000); }
  await clearRec(); await scene.set({ headRollDeg: 22 }, 800);
  for (let i = 0; i < 10; i++) { await page.waitForTimeout(5000); const r = await api.read(); const sp = (await rec()).speak; log(`  tilt +${(i + 1) * 5}s score ${r.score} now ${r.now} | spoken ${JSON.stringify(sp)}`); if (sp.length) break; }
  const rv2 = await rec();
  check("Voice coach: a held bad posture is spoken", rv2.speak.length > 0, JSON.stringify(rv2.speak).slice(0, 160));
  await scene.set(UPRIGHT, 800); await page.waitForTimeout(6000);
  await shot("set-voice");
  if (!vc0) await flip("Voice coach");

  // Desktop notifications: Test sends one
  await clearRec();
  const enable = page.getByRole("button", { name: /^Enable$/ }).first();
  if (await enable.isVisible().catch(() => false)) { await enable.click(); await page.waitForTimeout(600); }
  const testBtn = page.getByRole("button", { name: /^Test$/ }).first();
  if (await testBtn.isVisible().catch(() => false)) { await testBtn.click(); await page.waitForTimeout(800); }
  const rn = await rec();
  check("Desktop notifications: Test sends one", rn.notifs.length > 0, JSON.stringify(rn.notifs).slice(0, 160));

  // Focus mode switch moves
  const fm0 = await isOn("Focus Mode"); await flip("Focus Mode");
  check("Focus Mode switch moves", fm0 !== await isOn("Focus Mode"));
  await flip("Focus Mode");

  // Blur mode: page blurs on a bad posture and clears when upright
  if (!await isOn("Blur mode")) await flip("Blur mode");
  const blurNow = () => page.evaluate(() => [...document.querySelectorAll("body *")].some(e => /blur\(\d/.test(getComputedStyle(e).backdropFilter || "") || /blur\(\d/.test(getComputedStyle(e).filter || "")));
  await scene.set({ neckFlexDeg: 35 }, 800); await page.waitForTimeout(12000);
  const b1 = await blurNow(); await shot("set-blurmode");
  await scene.set(UPRIGHT, 800); await page.waitForTimeout(10000);
  const b2 = await blurNow();
  check("Blur mode: blurs on bad posture, clears when upright", b1 && !b2, `bad ${b1} upright ${b2}`);
  await flip("Blur mode");

  // Break reminder: picking Off keeps the control so it can be turned back on
  const sel = page.locator("select").filter({ has: page.locator("option", { hasText: /^Off$/ }) }).first();
  const hadSel = await sel.isVisible().catch(() => false);
  if (hadSel) { await sel.selectOption("0"); await page.waitForTimeout(500); }
  const stillThere = await sel.isVisible().catch(() => false);
  if (stillThere) await sel.selectOption("25");
  check("Break reminder: Off can be turned back on", hadSel && stillThere, `select ${hadSel} after off ${stillThere}`);

  // Alert rules opens its panel
  await clickText(/^Alert rules/);
  await page.waitForTimeout(800);
  const ar = await text();
  check("Alert rules opens", /rule/i.test(ar.slice(0, 4000)), ar.slice(0, 120));
  await shot("set-rules");
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  const closeRules = page.getByRole("button", { name: /^(Close|Cancel|Done|✕|×)$/ }).first();
  if (await closeRules.isVisible().catch(() => false)) await closeRules.click();
  await page.waitForTimeout(400);

  // Download PDF
  const dlBtn = page.getByRole("button", { name: /Download PDF/ }).first();
  if (await dlBtn.isVisible().catch(() => false)) {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }).catch(() => null), dlBtn.click()]);
    check("Download PDF gives a file", !!dl, dl ? dl.suggestedFilename() : "no download");
  } else check("Download PDF is offered", false, "button not visible");

  // locked chips: an Elite account sees none
  const tl = await text();
  check("no locked 'Voice coach ELITE' chip next to a working voice coach", !/Voice coach\s*ELITE/.test(tl));
  await shot("set-end");
};

/** List what the dashboard offers (run with --sessions 165). */
PLANS.dashmap = async ({ page, log, shot, longFrames }) => {
  await page.waitForTimeout(4000);
  await shot("d-home");
  log("long frames on load", JSON.stringify((await longFrames()).map(f => f.d)));
  log(JSON.stringify(await page.evaluate(() => {
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const name = e => (e.getAttribute("aria-label") || e.innerText || e.title || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const aside = [...document.querySelectorAll("aside button, aside a, nav button")].filter(vis).map(name);
    const main = [...document.querySelectorAll("main button, button")].filter(vis).map(name).filter(Boolean);
    return { aside, main: [...new Set(main)].slice(0, 80) };
  })));
};

/**
 * Every page and button of the dashboard with a 165-session history (--sessions 165):
 * it opens, nothing broken shows (NaN, undefined, Invalid Date, WhatsApp, "this week"
 * in AI analysis, an unsourced "safe loading range"), and no frame stalls the page.
 */
PLANS.dashboard = async (api) => {
  const { page, log, text, shot, check, longFrames } = api;
  await page.waitForTimeout(4000);
  const lf0 = await longFrames();
  check("dashboard loads without a frame over 1 s", !lf0.some(f => f.d > 1000), JSON.stringify(lf0.map(f => f.d)));
  const BAD = [[/\bNaN\b/, "NaN"], [/\bundefined\b/, "undefined"], [/Invalid Date/, "Invalid Date"], [/\[object Object\]/, "[object Object]"],
    [/WhatsApp/i, "WhatsApp"], [/Try Posmoz Free/, "Try Posmoz Free"], [/safe loading/i, "safe loading range"]];
  const scan = async (where) => {
    const t = await text();
    const hits = BAD.filter(([re]) => re.test(t)).map(([, n]) => n);
    const lf = await longFrames();
    const worst = Math.max(0, ...lf.map(f => f.d));
    check(`${where}: opens clean`, hits.length === 0 && worst < 1500, `${hits.join(",") || "no bad text"} · worst frame ${worst} ms`);
    return t;
  };
  const home = async () => {
    await page.keyboard.press("Escape").catch(() => {});
    const d = page.locator("aside").getByRole("button", { name: /^Dashboard$/ }).first();
    if (await d.isVisible().catch(() => false)) await d.click();
    else {
      const back = page.getByRole("button", { name: /^(Back|رجوع)$/ }).first();
      if (await back.isVisible().catch(() => false)) await back.click();
      await page.waitForTimeout(800);
      if (!await d.isVisible().catch(() => false)) { await page.goto(page.url().split("#")[0] + "#home"); await page.reload(); await page.waitForTimeout(3000); }
    }
    await page.waitForTimeout(1500); await longFrames();
  };
  const openAside = async (name, tag) => {
    await longFrames();
    await page.locator("aside").getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
    await page.waitForTimeout(2500);
    await shot(`d-${tag}`);
    return scan(name);
  };
  const dashBtn = async (name, tag) => {
    await longFrames();
    const b = page.locator("main, body").getByRole("button", { name: new RegExp(`^${name}$`) }).first();
    if (!await b.isVisible().catch(() => false)) { check(`${name}: button shown`, false); return ""; }
    await b.click(); await page.waitForTimeout(2500); await shot(`d-${tag}`);
    return scan(name);
  };

  // sidebar
  let t = await openAside("Sessions", "sessions");
  check("Sessions: total labelled as time measured", /Time measured/i.test(t), (/Time (measured|tracked)[^\n]{0,30}/.exec(t) || [""])[0]);
  const older = page.getByRole("button", { name: /Show older/ }).first();
  if (await older.isVisible().catch(() => false)) { await longFrames(); await older.click(); await page.waitForTimeout(1500); await scan("Sessions, older"); }
  await home();
  t = await openAside("Analytics", "analytics");
  check("Analytics: no 0 scores in 'What to change'", !/What to change[\s\S]{0,400}\b(Shoulder Balance|Spine)\s+0\b/.test(t));
  for (const tab of ["All", "90 days", "7 days"]) {
    const b = page.getByRole("button", { name: new RegExp(`^${tab}$`) }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(1000); await scan(`Analytics ${tab}`); }
  }
  await home();
  await openAside("Symptom Log", "symptom");
  for (const tab of ["History", "Link to posture"]) {
    const b = page.getByRole("tab", { name: new RegExp(`^${tab}$`) }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(1000); await shot(`d-symptom-${tab.replace(/ /g, "")}`); const tt = await scan(`Symptom Log ${tab}`);
      if (tab === "Link to posture") check("Symptom Log: Link to posture says what is needed", /day|يوم|need|log/i.test(tt.slice(tt.indexOf("Link to posture"), tt.indexOf("Link to posture") + 800))); }
  }
  await home();
  await openAside("AI Coach", "coach");
  await home();
  await openAside("Compare", "compare");
  await home();
  t = await openAside("AI analysis", "aianalysis");
  check("AI analysis: says last 7 days, not this week", !/\bthis week\b|\blast week\b/i.test(t), (/.{0,80}\b(this|last) week\b.{0,80}/i.exec(t) || [""])[0]);
  // tabs: scrolled down, a new tab starts at the top
  const tabs = await page.locator("[role=tab], button").filter({ hasText: /^(Executive|Trends|Fatigue|Patterns|Risk|Overview|Habits)$/ }).all();
  for (const b of tabs.slice(0, 5)) {
    await page.mouse.wheel(0, 1500); await page.waitForTimeout(300);
    await b.click(); await page.waitForTimeout(800);
    const top = await page.evaluate(() => { const els = [document.scrollingElement, ...document.querySelectorAll("*")].filter(e => e && e.scrollHeight > e.clientHeight + 40 && getComputedStyle(e).overflowY !== "visible"); return Math.max(0, ...els.map(e => e.scrollTop)); });
    const name = (await b.innerText()).trim();
    check(`AI analysis tab ${name}: opens at the top`, top < 40, `scrollTop ${top}`);
    await scan(`AI analysis ${name}`);
  }
  await home();
  t = await openAside("AI forecast", "aiforecast");
  for (const tab of ["Anomalies", "Risk", "Forecast", "Weekly Plan"]) {
    const b = page.getByRole("button", { name: new RegExp(`^${tab}$`) }).first();
    if (!await b.isVisible().catch(() => false)) { check(`AI forecast tab ${tab}: shown`, false); continue; }
    await longFrames(); await b.click(); await page.waitForTimeout(1500);
    await shot(`d-forecast-${tab.replace(/ /g, "")}`);
    const tt = await scan(`AI forecast ${tab}`);
    if (tab === "Weekly Plan") {
      const plan = tt.slice(tt.indexOf("Weekly Plan"));
      log("weekly plan:", plan.slice(0, 700).replace(/\s+/g, " "));
      check("Weekly Plan: no 100% pattern from a handful of sessions", !/100% of your/.test(plan));
      check("Weekly Plan: no WhatsApp reminder", !/WhatsApp/i.test(plan));
    }
  }
  await home();
  await openAside("Side check", "sidecheck");
  check("Side check: has the short guide", /In short|باختصار/.test(await text()));
  await home();
  await openAside("What's coming", "coming");
  await home();

  // dashboard buttons
  await dashBtn("Trend", "trend");
  { const days = [0, 1].map(k => new Date(Date.now() - k * 864e5).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
    const tt = await text(); const row = (/Week by week[\s\S]{0,120}?- ([A-Z][a-z]{2} \d{1,2})/.exec(tt) || [])[1];
    check("Trend: the newest week row reaches today", days.includes(row), `newest row ends ${row} · today ${days[0]}`); }
  await home();
  await dashBtn("Compare", "compare2"); await home();
  await dashBtn("Details", "details"); await home();
  await dashBtn("All sessions", "allsessions"); await home();
  await dashBtn("Set up your desk", "desk"); await home();
  await dashBtn("Go", "break"); await home();
  t = await dashBtn("Open", "weekly");
  check("Weekly report: opens its own page", /Weekly report/.test(t) && /Download PDF|PDF on Pro/.test(t));
  await home();
  await openAside("L Live Test", "settings");
  for (const tab of ["Appearance", "Subscription", "Notifications", "Security", "Privacy", "Linked"]) {
    const b = page.getByRole("button", { name: new RegExp(`^${tab}`) }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); await page.waitForTimeout(800); await scan(`Settings ${tab}`); }
  }
  await home();
  await shot("d-end");
};

/** The movement break from the dashboard, then Back: does the page come back responsive? */
PLANS.breakback = async ({ page, log, text, shot, longFrames, check }) => {
  await page.waitForTimeout(4000); await longFrames();
  await page.getByRole("button", { name: /^Go$/ }).first().click();
  await page.waitForTimeout(2500);
  log("break:", (await text()).slice(0, 150));
  await shot("bb-break");
  const back = page.getByRole("button", { name: /^Back$/ }).first();
  log("back visible", await back.isVisible().catch(() => false));
  const t0 = Date.now();
  await back.click({ timeout: 8000 }).catch(e => log("back click failed", String(e).slice(0, 120)));
  for (let i = 0; i < 10; i++) {
    const t1 = Date.now();
    const ok = await Promise.race([page.evaluate(() => document.body.innerText.slice(0, 80)).then(x => x), new Promise(r => setTimeout(() => r(null), 3000))]);
    log(`+${((Date.now() - t0) / 1000).toFixed(1)}s evaluate ${ok == null ? "TIMEOUT" : "ok " + (Date.now() - t1) + "ms"}: ${ok ?? ""}`.replace(/\s+/g, " "));
    if (ok != null && /Dashboard/.test(ok)) break;
    await page.waitForTimeout(1000);
  }
  log("long frames", JSON.stringify((await longFrames()).map(f => [f.d, f.js, f.top?.[0]])));
  await shot("bb-after");
  check("Back from the movement break returns to a working dashboard", /Hey|Your steps/.test(await text()));
};

/** The "Weekly report · Open" button on the dashboard: the report page, its PDF, and Back. */
PLANS.weekly = async ({ page, log, text, shot, longFrames, check, lang }) => {
  const ar = lang === "ar";
  // two Side check readings of the person's own neck, as SideCheck.jsx saves them
  await page.evaluate(() => localStorage.setItem("posmoz_sidecheck_trials_v1", JSON.stringify([
    { participantId: "me", posture: "sitting", capturedAt: new Date(Date.now() - 9 * 864e5).toISOString(), manual: { cva: 46.2 } },
    { participantId: "me", posture: "sitting", capturedAt: new Date(Date.now() - 864e5).toISOString(), manual: { cva: 51.4 } }])));
  await page.waitForTimeout(4000); await longFrames();
  await page.getByRole("button", { name: ar ? /^افتح$/ : /^Open$/ }).first().click({ timeout: 8000 });
  await page.waitForTimeout(2500);
  const body = await text();
  await shot("wk-open");
  check("Weekly report page opens with its own title", ar ? /تقرير الأسبوع/.test(body) : /Weekly report/.test(body));
  check("Only one Back button on the report", (await page.getByRole("button", { name: ar ? /^رجوع$/ : /^Back$/ }).count()) === 1);
  check("Neck angle from Side check is on the report", ar ? /زاوية الرقبة من Side check[\s\S]{0,200}51\.4°/.test(body) : /Neck angle from Side check[\s\S]{0,200}51\.4°/.test(body) && /\+5\.2°/.test(body));
  check("No week codes, emoji or This week wording", !/\d{4}-W\d{2}|This week|Last week|[\u{1F300}-\u{1FAFF}]/u.test(body), body.match(/\d{4}-W\d{2}|This week|Last week|[\u{1F300}-\u{1FAFF}]/u)?.[0] || "");
  await page.waitForTimeout(3000);
  const summary = await text();
  log("summary:", summary.slice(summary.search(ar ? /الملخص/ : /Summary\n/), summary.search(ar ? /الملخص/ : /Summary\n/) + 400).replace(/\s+/g, " "));
  check("Summary text is the weekly summary, not another topic", ar ? /أرقامك|الملخص/.test(summary) : /Your numbers|What stands out|Next steps/.test(summary));
  const dl = page.waitForEvent("download", { timeout: 30000 }).catch(() => null);
  await page.getByRole("button", { name: ar ? /حمّل PDF/ : /Download PDF/ }).click({ timeout: 8000 });
  const d = await dl; log("download:", d ? d.suggestedFilename() : "none");
  check("Download PDF gives a file", !!d && /\.pdf$/i.test(d.suggestedFilename()));
  await shot("wk-after-pdf");
  await page.getByRole("button", { name: ar ? /^رجوع$/ : /^Back$/ }).first().click({ timeout: 8000 });
  await page.waitForTimeout(1500);
  const lf = await longFrames();
  log("long frames", JSON.stringify(lf.map(f => [f.d, f.top?.[0]])));
  check("Back returns to the dashboard", ar ? /خطواتك/.test(await text()) : /Your steps/.test(await text()));
};


/** "No card? Use your phone": the QR step must show its button without being cut off. */
PLANS.phonestep = async ({ page, log, text, shot, clickText, scene, check, lang }) => {
  const ar = lang === "ar";
  await scene.camera(CAMERA); await scene.set(UPRIGHT, 1);
  await clickText(ar ? /^ابدأ جلسة$/ : /^Start session$/);
  await page.waitForTimeout(2000);
  const agree = page.getByRole("button", { name: /I agree|أوافق/ }).first();
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await page.waitForTimeout(2500);
  await closeGuide({ page });
  await shot("ph-intro");
  const reach = async (re, name) => {
    const b = page.getByRole("dialog", { name: /Smart Calibration|المعايرة/ }).getByRole("button", { name: re }).first();
    const vis = await b.isVisible().catch(() => false);
    const box = await b.boundingBox().catch(() => null);
    const vh = page.viewportSize().height;
    // can the person bring it on screen by scrolling whatever box holds it?
    const reachable = vis && await b.evaluate(el => { el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && (hit === el || el.contains(hit)); }).catch(() => false);
    log(`${name}: visible ${vis} box ${JSON.stringify(box)} viewport h ${vh} reachable ${reachable}`);
    return { vis, inView: !!box && box.y >= 0 && box.y + box.height <= vh, reachable };
  };
  const intro = await reach(ar ? /مفيش كارت؟ استخدم موبايلك/ : /No card\? Use your phone/, "phone link");
  check("Intro: the phone link can be reached", intro.reachable);
  await page.getByRole("button", { name: ar ? /مفيش كارت؟ استخدم موبايلك/ : /No card\? Use your phone/ }).first().click();
  await page.waitForTimeout(1200);
  await page.evaluate(() => { document.querySelectorAll("*").forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); scrollTo(0, 0); });
  await page.waitForTimeout(300);
  await shot("ph-qr");
  const start = await reach(ar ? /الكود ظاهر على موبايلي/ : /The code is on my phone/, "start button");
  await shot("ph-qr-scrolled");
  check("QR step: the start button is on screen without scrolling, or reachable by scrolling", start.inView || start.reachable, `inView ${start.inView} reachable ${start.reachable}`);
  check("QR step: the start button is on screen without scrolling", start.inView);
  const back = await reach(ar ? /^رجوع$/ : /^Back$/, "back");
  check("QR step: Back can be reached", back.reachable);
};

/** Every screen of the signed-in app at the current (phone) size: nothing cut off, nothing out of reach. */
PLANS.mobilesweep = async ({ page, log, text, shot, check, scene }) => {
  const fit = async (name) => {
    await page.waitForTimeout(900);
    const issues = await page.evaluate(fitCheck);
    await shot(`ms-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`);
    check(`${name}: fits the screen`, issues.length === 0, issues.join(" | "));
    return issues;
  };
  const btn = re => page.getByRole("button", { name: re }).first();
  const tap = async (re, wait = 1800) => { const b = btn(re); if (!await b.isVisible().catch(() => false)) { log("not shown:", String(re)); return false; } if (!await b.click({ timeout: 6000 }).then(() => true, () => false)) { log("could not press:", String(re)); return false; } await page.waitForTimeout(wait); return true; };
  const back = async () => {
    await page.keyboard.press("Escape").catch(() => {});
    const b = btn(/^(Back|رجوع)$/); if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    await page.waitForTimeout(900);
    const home = btn(/^Home$/);
    if (await home.isVisible().catch(() => false)) await home.click().catch(() => {});
    await page.waitForTimeout(900);
  };
  await page.waitForTimeout(4000);
  await fit("Dashboard");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await fit("Dashboard, bottom"); await page.evaluate(() => scrollTo(0, 0));
  for (const [re, name] of [[/^History$/, "History"], [/^Analytics$/, "Analytics"], [/^Trend$/, "Trend"], [/^Compare$/, "Compare"], [/^Details$/, "Details"], [/^All sessions$/, "All sessions"], [/^Set up your desk$/, "Desk guide"], [/^Open$/, "Weekly report"], [/^Go$/, "Movement break"], [/Neck angle from a side photo/, "Side check"]]) {
    if (await tap(re)) await fit(name);
    await back();
  }
  const sheetOpen = () => page.getByText(/^TOOLS$/i).first().isVisible().catch(() => false);
  if (await tap(/More/, 1200)) {
    await fit("More menu");
    // tap outside the sheet closes it
    await page.mouse.click(195, 120); await page.waitForTimeout(700);
    check("More menu: tapping outside closes it", !await sheetOpen());
    if (await sheetOpen()) await tap(/More/, 700);
    for (const [re, it] of [[/^AI Coach/, "AI Coach"], [/^AI analysis/, "AI analysis"], [/^AI forecast/, "AI forecast"], [/^Movement/, "Movement Break"], [/^Compare/, "Compare (More)"], [/^Symptom Log/, "Symptom Log"], [/^Settings/, "Settings"]]) {
      if (!await tap(/More/, 1000)) break;
      const b = page.getByRole("button", { name: re }).last();
      if (!await b.click({ timeout: 6000 }).then(() => true, () => false)) { log("could not press:", it); if (await sheetOpen()) await tap(/More/, 700); continue; }
      await page.waitForTimeout(2200);
      await fit(`More > ${it}`);
      if (it === "Settings") for (const tab of ["Appearance", "Subscription", "Notifications", "Security", "Privacy", "Linked"]) {
        const tb = page.getByRole("button", { name: new RegExp("^" + tab) }).first();
        if (await tb.isVisible().catch(() => false)) { await tb.click(); await fit(`Settings ${tab}`); }
      }
      await back();
      if (await sheetOpen()) await tap(/More/, 700);
    }
  }
  await scene.camera(CAMERA); await scene.set(UPRIGHT, 1);
  if (await tap(/^Start session$/, 2500)) {
    const agree = btn(/I agree/); if (await agree.isVisible().catch(() => false)) { await fit("Camera consent"); await agree.click(); await page.waitForTimeout(2500); }
    await fit("Session, first screen");
    await closeGuide({ page });
    await fit("Calibration intro");
    if (await tap(/No card\? Use your phone/, 1200)) { await fit("Calibration phone step"); }
  }
};

/** Look at the app on a phone: what the dashboard and its menu show. */
PLANS.mobilemap = async ({ page, log, shot }) => {
  await page.waitForTimeout(4000);
  await shot("mm-home");
  log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("button,a,[role=tab]")].filter(b => b.offsetParent).map(b => (b.getAttribute("aria-label") || b.innerText || "").trim().slice(0, 30)).filter(Boolean))));
};

/** A picture of every stage of calibration and a session, for a design review. */
PLANS.tour = async (api) => {
  const { page, log, text, shot, clickText, scene, hold, lang } = api;
  const ar = lang === "ar";
  await scene.camera(CAMERA);
  await scene.set(UPRIGHT, 1);
  await clickText(ar ? /^ابدأ جلسة$/ : /^Start session$/);
  await page.waitForTimeout(1200); await shot("t01-after-start");
  const agree = page.getByRole("button", { name: /I agree|أوافق/ }).first();
  if (await agree.isVisible().catch(() => false)) { await shot("t02-consent"); await agree.click(); }
  await page.waitForTimeout(2500); await shot("t03-guide");
  await closeGuide({ page });
  await page.waitForTimeout(500); await shot("t04-calib-intro");
  await clickText(ar ? /مش معايا الكارت دلوقتي/ : /I don't have the card now/);
  for (let i = 0; i < 14; i++) { await page.waitForTimeout(900); await shot(`t05-calib-${String(i).padStart(2, "0")}`); if (/You're all set|Start now|جاهز|ابدأ دلوقتي/.test(await text())) break; }
  await shot("t06-calib-done");
  log("done:", (await text()).slice(0, 400).replace(/\s+/g, " "));
  await clickText(ar ? /ابدأ دلوقتي|ابدأ الآن/ : /Start now/);
  await page.waitForTimeout(900); await shot("t07-countdown");
  await page.waitForTimeout(3500); await closeGuide(api); await shot("t08-session-start");
  await hold("upright", UPRIGHT, 12); await shot("t09-upright");
  await hold("down 30", { neckFlexDeg: 30 }, 30); await shot("t10-down30");
  await hold("upright", UPRIGHT, 8); await shot("t11-back");
  log("session:", (await text()).slice(0, 600).replace(/\s+/g, " "));
};

/** Debug: the done screen's tick. */
PLANS.donetick = async (api) => {
  const { page, log } = api;
  await startCalibrated(api, UPRIGHT);
  await page.waitForTimeout(1200);
  log(JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('svg path[d^="M11 23"]')].map(p => { const s = getComputedStyle(p), r = p.ownerSVGElement.getBoundingClientRect(); return { off: s.strokeDashoffset, arr: s.strokeDasharray, anim: s.animationName, w: s.strokeWidth, svg: [r.width, r.height], svgCss: getComputedStyle(p.ownerSVGElement).cssText?.slice(0, 50), vis: s.visibility, tr: getComputedStyle(p.ownerSVGElement).transform, box: [r.x, r.y] }; }))));
  const el = page.locator('svg:has(path[d^="M11 23"])').first();
  await el.screenshot({ path: "/tmp/tick.png", scale: "device" });
};

/** Head tipped back, from a little to all the way: does the score and the cue follow? */
PLANS.headup = async (api) => {
  const { page, log, text, shot, clickText, scene, hold } = api;
  await scene.camera(CAMERA);
  await startCalibrated(api, UPRIGHT);
  await clickText(/Start now/);
  await page.waitForTimeout(1500);
  await closeGuide(api);
  const s = a => a.map(r => r.score).filter(Number.isFinite);
  const up = await hold("upright", UPRIGHT, 14);
  log("upright", s(up).slice(-3).join(" "));
  for (const d of [10, 20, 30, 40, 50, 60]) {
    const r = await hold(`back ${d}`, { neckFlexDeg: -d }, 10);
    await shot(`hu-${d}`);
    const t = await text();
    log(`back ${d}°: scores ${s(r).slice(-3).join(" ")} | cue: ${(t.match(/(Bring your chin down[^\n]*|Lift your gaze[^\n]*|Monitor height[^\n]{0,80}|Head [^\n]{0,60})/) || [""])[0].slice(0, 90)}`);
    await hold("upright", UPRIGHT, 8);
  }
};

/** Heavy pose model: first session caches it in the background, the next load uses it. */
PLANS.heavy = async (api) => {
  const { page, log, clickText, scene, check, hold } = api;
  await page.evaluate(() => localStorage.setItem("posmoz_pose_model", "heavy"));
  await page.reload(); await page.waitForTimeout(6000);
  await scene.camera(CAMERA);
  const model = () => page.evaluate(() => window.__mpPose?.info?.model || null);
  log("first load model:", await model());
  await startCalibrated(api, UPRIGHT);
  await clickText(/Start now/); await page.waitForTimeout(1500); await closeGuide(api);
  await hold("upright", UPRIGHT, 25);                       // the background fetch starts 15 s after load
  const cached = await page.evaluate(async () => { const c = await caches.open("posmoz-models-v1"); return (await c.keys()).map(r => r.url); });
  log("cached:", JSON.stringify(cached));
  check("the heavy model is cached in the background", cached.some(u => /pose_landmarker_heavy/.test(u)));
  await page.reload(); await page.waitForTimeout(9000);
  const m2 = await model();
  log("second load model:", m2);
  check("the next load runs the heavy model", m2 === "heavy", String(m2));
};

/** 24 Dec: "to get the frame to take me I have to bring my face close". A wide laptop
 *  camera (about 80° across) and the person sitting back at 70-75 cm, no card: the frame
 *  step has to take them where they sit, not after they lean in. */
PLANS.fardesk = async (api) => {
  const { check, scene } = api;
  const [f, d] = (process.env.FAR || "760,72").split(",").map(Number);   // focal at 1280 px, distance cm
  const cam = { ...CAMERA, focalPx1280: f, distCm: d };
  const orig = scene.camera;
  scene.camera = async () => orig(cam);              // startCalibrated sets CAMERA first
  const t = await startCalibrated(api, UPRIGHT, `-${f}-${d}`);
  scene.camera = orig;
  check(`calibration takes a person at ${d} cm on a ${Math.round(2 * Math.atan(640 / f) * 180 / Math.PI)}° camera`, /You're all set|Start now/.test(t), t.slice(60, 220));
};
