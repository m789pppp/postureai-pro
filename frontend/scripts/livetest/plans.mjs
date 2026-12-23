/**
 * Plans for drive.mjs. Poses use syntheticSubject.mjs names, in degrees and cm:
 * neckFlexDeg (+ chin down, − head back), headRollDeg, headYawDeg, forwardHeadCm,
 * trunkFlexDeg, lateralLeanDeg, shoulderElevCm, shoulderTiltDeg.
 */
export const UPRIGHT = {};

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
  await clickText(/5-second check/);
  let done = "";
  // 40 s: this sandbox's software renderer can drop to ~1 frame a second here
  for (let i = 0; i < 50; i++) { await page.waitForTimeout(800); done = await text(); if (/You're all set|Start now/.test(done)) break; }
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
  // a new fault (head tilted), since the head-down cause is now in its per-cause back-off
  await clearRec(); await scene.set({ headRollDeg: 22 }, 800); await page.waitForTimeout(30000);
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
