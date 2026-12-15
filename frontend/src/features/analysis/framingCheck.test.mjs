import assert from "node:assert/strict";
import { framingChecks, allFramingOk, framingText, FRAMING_IDS } from "./framingCheck.js";

const pt = (x, y, visibility = 0.95) => ({ x, y, visibility });
function body({ dx = 0, dy = 0, crop = false } = {}) {
  const lms = Array.from({ length: 33 }, () => pt(0.5, 0.9, 0.2));
  lms[0] = pt(0.5 + dx, 0.32 + dy);              // nose
  lms[2] = pt(0.47 + dx, 0.28 + dy); lms[5] = pt(0.53 + dx, 0.28 + dy); // eyes
  lms[11] = pt(crop ? 0.995 : 0.68 + dx, 0.62 + dy); lms[12] = pt(0.32 + dx, 0.62 + dy); // shoulders
  return lms;
}
let n = 0; const t = (name, fn) => { fn(); n++; };
const byId = cs => Object.fromEntries(cs.map(c => [c.id, c]));

t("well framed person passes every check", () => {
  const cs = framingChecks({ analysis: { lms: body(), distCm: 65 } });
  assert.deepEqual(cs.map(c => c.id), FRAMING_IDS);
  assert.ok(allFramingOk(cs));
});
t("nobody in view fails person and everything that needs a body", () => {
  const c = byId(framingChecks({ analysis: null }));
  assert.equal(c.person.ok, false); assert.equal(c.shoulders.ok, false); assert.equal(c.centred.ok, false);
  assert.equal(c.distance.ok, false);
});
t("off-centre person fails centred only", () => {
  const c = byId(framingChecks({ analysis: { lms: body({ dx: 0.25 }), distCm: 65 } }));
  assert.equal(c.centred.ok, false); assert.equal(c.person.ok, true);
});
t("cropped shoulder fails shoulders", () => {
  assert.equal(byId(framingChecks({ analysis: { lms: body({ crop: true }), distCm: 65 } })).shoulders.ok, false);
  assert.equal(byId(framingChecks({ analysis: { lms: body(), qualityReason: "body_cropped", distCm: 65 } })).shoulders.ok, false);
});
t("eyes low in the picture asks to raise the screen", () => {
  const c = byId(framingChecks({ analysis: { lms: body({ dy: 0.3 }), distCm: 65 } }));
  assert.equal(c.head_height.ok, false); assert.equal(c.head_height.hint, "low");
});
t("distance outside the band, or the engine's too_close, fails distance", () => {
  assert.equal(byId(framingChecks({ analysis: { lms: body(), distCm: 35 } })).distance.hint, "close");
  assert.equal(byId(framingChecks({ analysis: { lms: body(), distCm: 130 } })).distance.hint, "far");
  assert.equal(byId(framingChecks({ analysis: { lms: body(), distCm: 70, qualityReason: "too_close" } })).distance.hint, "close");
  assert.equal(byId(framingChecks({ analysis: { lms: body(), distCm: 70 } })).distance.ok, true);
  assert.equal(byId(framingChecks({ analysis: { lms: body(), distCm: 85 } })).distance.hint, "far");
});
t("low light fails light", () => {
  assert.equal(byId(framingChecks({ analysis: { lms: body(), distCm: 65 }, lowLight: true })).light.ok, false);
});
t("every check has words in both languages, met and not met", () => {
  for (const c of [...framingChecks({ analysis: { lms: body(), distCm: 65 } }), ...framingChecks({ analysis: null, lowLight: true })]) {
    assert.ok(framingText(c, true).length > 3); assert.ok(framingText(c, false).length > 3);
  }
});
console.log(`framingCheck: ${n} passed`);
