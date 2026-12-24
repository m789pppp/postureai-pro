#!/usr/bin/env node
/**
 * drive.mjs — runs the real live page with the scripted person (scene build) and reports
 * what a user would see, second by second.
 *
 *   npx vite build --config scripts/livetest/vite.config.scene.js
 *   node scripts/livetest/drive.mjs [--plan name] [--shots dir] [--chromium path]
 *
 * Plans are in plans.mjs. Each one is a list of steps (click a button by its text, move the
 * person, wait, check a reading); the run prints a timeline and a pass/fail line per check.
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLANS } from "./plans.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (k, d = null) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PLAN = arg("plan", "full"), SHOTS = arg("shots"), CHROMIUM = arg("chromium", process.env.PERF_CHROMIUM || null);
const PORT = 5199;
process.env.PLAYWRIGHT_DISABLE_FORCED_CHROMIUM_PROXIED_LOOPBACK ??= "1";

const server = spawn("npx", ["vite", "preview", "--outDir", "dist-scene", "--port", String(PORT), "--strictPort"], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], detached: true });
await new Promise((ok, bad) => { server.stdout.on("data", d => String(d).includes(String(PORT)) && ok()); server.on("exit", () => bad(new Error("vite preview exited"))); });
const stopServer = () => { try { process.kill(-server.pid); } catch { server.kill(); } };

const browser = await chromium.launch({ executablePath: CHROMIUM || undefined, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: Number(arg("w", 1440)), height: Number(arg("h", 860)) }, permissions: ["camera"], serviceWorkers: "block", acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(String(e.stack || e.message).slice(0, 400)));
page.on("console", m => { if (m.type() === "error" && !/\/api\/|localhost:5050|Failed to load resource/.test(m.text())) errors.push("console: " + m.text().slice(0, 300)); });
await page.addInitScript(([lang, recOn, histN]) => {
  try {
    localStorage.setItem("cookie_consent", "all"); localStorage.setItem("posmoz_was_logged", "1");
    if (lang) localStorage.setItem("lang", lang);
    if (histN) localStorage.setItem("__lt_sessions", String(histN)); else localStorage.removeItem("__lt_sessions");
    localStorage.removeItem("posmoz_exp");
  } catch { /* ignore */ }
  // what the settings plan listens for: speech, tones, desktop notifications
  window.__rec = { speak: [], tones: 0, notifs: [] };
  if (recOn) try {
    const sp = window.speechSynthesis;
    if (sp) { const orig = sp.speak.bind(sp); sp.speak = u => { window.__rec.speak.push(u?.text || ""); try { orig(u); } catch { /* headless */ } }; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { const o = AC.prototype.createOscillator; AC.prototype.createOscillator = function () { window.__rec.tones++; return o.call(this); }; }
    function N(title, opts) { window.__rec.notifs.push(title + " | " + (opts?.body || "")); this.close = () => {}; }
    N.permission = "granted"; N.requestPermission = async () => "granted";
    window.Notification = N;
  } catch { /* ignore */ }
  // camera: the scene, painted 30 times a second
  navigator.mediaDevices.getUserMedia = async () => {
    const W = 1280, H = 720, c = Object.assign(document.createElement("canvas"), { width: W, height: H }), x = c.getContext("2d");
    const draw = () => { if (window.__scene) window.__scene.paint(x, W, H); else { x.fillStyle = "#999"; x.fillRect(0, 0, W, H); } };
    draw(); setInterval(draw, 1000 / 30);
    const st = c.captureStream(30);
    // a real camera keeps one device id per site; a canvas track gets a new one each time
    for (const tr of st.getVideoTracks()) { const g = tr.getSettings.bind(tr); tr.getSettings = () => ({ ...g(), deviceId: "scene", width: W, height: H }); }
    return st;
  };
  navigator.mediaDevices.enumerateDevices = async () => [{ kind: "videoinput", deviceId: "scene", label: "Scene camera", groupId: "g" }];
  // long frames, as the laptop measurements were taken
  window.__lf = [];
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.duration > 150) window.__lf.push({ t: Math.round(e.startTime), d: Math.round(e.duration), js: Math.round((e.scripts || []).reduce((a, x) => a + x.duration, 0)), render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0), top: [...(e.scripts || [])].sort((a, b) => b.duration - a.duration).slice(0, 2).map(x => `${x.invoker}|${x.sourceFunctionName}|${(x.sourceURL || "").split("/").pop()}|${Math.round(x.duration)}`) }); }).observe({ type: "long-animation-frame", buffered: true }); } catch { /* ignore */ }
}, [arg("lang"), PLAN === "settings", Number(arg("sessions", 0))]);

const T0 = Date.now();
const ts = () => ((Date.now() - T0) / 1000).toFixed(1).padStart(6);
const log = (...a) => console.log(ts(), ...a);
const text = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
/** What the person reads: score, grade, Now chip, findings titles, distance, banners. */
const read = () => page.evaluate(() => {
  const t = document.body.innerText.replace(/\s+/g, " ");
  const g = /(\d{1,3}) \/100 (Excellent|Good|Fair|Poor|Needs work|Critical)?/.exec(t);
  const now = /Now: (Good|Watch it|Adjust now|Fix your posture)/.exec(t);
  const timer = /(\d+):(\d{2}) Session Time/.exec(t);
  const findings = [...document.querySelectorAll("*")].filter(e => e.children.length === 0 && /^(Mild|Moderate|Needs attention|Severe)$/.test(e.textContent.trim()))
    .map(e => { const card = e.closest("div[style*='border']")?.parentElement || e.parentElement; return (card?.innerText || "").split("\n")[0].slice(0, 40) + ":" + e.textContent.trim(); }).slice(0, 6);
  const dist = /≈?~?(\d{2,3}) ?cm/.exec(t);
  return { score: g ? +g[1] : null, grade: g?.[2] || null, now: now?.[1] || null, secs: timer ? +timer[1] * 60 + +timer[2] : null,
    findings, dist: dist ? +dist[1] : null, changedPlace: /Looks like you changed place/.test(t), recal: /setup changed, recalibrate/.test(t),
    head: t.slice(0, 160) };
});
const shot = async name => { if (SHOTS) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
const clickText = async (re, { timeout = 8000 } = {}) => {
  const b = page.getByRole("button", { name: re }).first();
  await b.waitFor({ state: "visible", timeout });
  await b.click();
};
const waitText = async (re, timeout = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { if (re.test(await text())) return true; await page.waitForTimeout(250); } return false; };
const scene = {
  set: (pose, ms = 800) => page.evaluate(([p, m]) => window.__scene.set(p, m), [pose, ms]),
  present: v => page.evaluate(v => window.__scene.present(v), v),
  camera: c => page.evaluate(c => window.__scene.camera(c), c),
};

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); log(ok ? "  ok  " : "  FAIL", name, detail ? "— " + detail : ""); };
/** Hold a pose and sample what the page says; returns the samples. */
const hold = async (label, pose, seconds, { ramp = 800, every = 1000 } = {}) => {
  if (pose) await scene.set(pose, ramp);
  const out = [];
  for (let i = 0; i < seconds * 1000 / every; i++) { await page.waitForTimeout(every); out.push(await read()); }
  const sc = out.map(o => o.score).filter(Number.isFinite);
  log(`[${label}] score ${sc.join(" ")} | now ${out.at(-1)?.now} | grade ${out.at(-1)?.grade} | ${out.at(-1)?.findings.join(", ")}`);
  return out;
};
const longFrames = () => page.evaluate(() => { const r = window.__lf.slice(); window.__lf = []; return r; });

const api = { page, log, text, read, shot, clickText, waitText, scene, check, hold, longFrames, lang: arg("lang") || "en" };
try {
  await page.goto(`http://localhost:${PORT}/#home`);
  await page.waitForTimeout(5000);
  await PLANS[PLAN](api);
} catch (e) {
  check("plan ran to the end", false, String(e.message || e).slice(0, 300));
  await shot("zz-error");
  log(await text().then(t => t.slice(0, 900)));
}
if (errors.length) check("no script errors", false, errors.slice(0, 5).join(" | "));
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed} passed · ${failed} failed`);
if (SHOTS) await writeFile(join(SHOTS, "results.json"), JSON.stringify(results, null, 1));
await browser.close(); stopServer(); process.exit(failed ? 1 : 0);
