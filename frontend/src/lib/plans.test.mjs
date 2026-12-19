// Plan gates and lists (lib/plans.js).
import assert from "node:assert/strict";
import { canUse, PLAN_PRICES, PLANS, planHighlights, FEATURES } from "./plans.js";

assert.equal(canUse("standard", "session_pdf"), false, "free has no session PDF");
assert.equal(canUse("basic", "session_pdf"), true, "Basic has the session PDF");
assert.equal(canUse("basic", "side_check"), false, "Side check starts at Pro");
assert.equal(canUse("professional", "side_check"), true);
assert.equal(canUse("professional", "physio_pdf"), true, "physio report starts at Pro");
assert.equal(canUse("professional", "dna_report"), false, "DNA is Elite");
assert.equal(canUse("elite", "dna_report"), true);
assert.equal(canUse("b2b_growth", "progress_pdf"), true, "B2B Growth maps to Pro");
for (const p of PLANS) {
  assert.ok(planHighlights(p.id, false).length >= 3, `${p.id} lists what it adds`);
  assert.equal(planHighlights(p.id, true).length, planHighlights(p.id, false).length, `${p.id} Arabic list matches`);
  const pr = PLAN_PRICES[p.id];
  assert.equal(pr.egp_yearly, pr.egp_monthly * 10, `${p.id} year is 10 months`);
}
assert.ok(FEATURES.every(f => f.en && f.ar), "every feature has both languages");
assert.ok(PLAN_PRICES.basic.egp_monthly < PLAN_PRICES.professional.egp_monthly && PLAN_PRICES.professional.egp_monthly < PLAN_PRICES.elite.egp_monthly);
console.log("plans: ok");
