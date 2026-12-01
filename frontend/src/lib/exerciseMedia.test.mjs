// Run: node --test src/lib/exerciseMedia.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { KIDS_ROUTINE, kidsRoutineFor, kidsTips, kidsPostureChecklist, routineFor, BREAK_ROUTINE } from "./exerciseMedia.js";

test("kids' routine: short, moving, bilingual, eye break last", () => {
  const r = kidsRoutineFor([]);
  assert.equal(r.length, KIDS_ROUTINE.length);
  assert.equal(new Set(r.map(e => e.id)).size, r.length, "unique ids");
  assert.equal(r.at(-1).id, "kid_eyes");
  const total = r.reduce((s, e) => s + e.dur, 0);
  assert.ok(total <= 180, `whole break within 3 minutes (${total}s)`);
  for (const e of r) {
    assert.ok(e.en && e.ar && e.dens && e.dar && e.reps && e.repsAr, e.id);
    assert.ok(e.dur <= 25, `${e.id}: no long holds for children`);
  }
  assert.ok(r.some(e => e.id === "kid_march"), "one whole-body movement");
});

test("kids' routine starts with the movement for what the session measured", () => {
  assert.equal(kidsRoutineFor(["fhp_sev", "neck"])[0].id, "kid_turtle");
  assert.equal(kidsRoutineFor(["round", "round"])[0].id, "kid_butterfly");
  assert.equal(kidsRoutineFor(["elbow"])[0].id, "kid_hands");
});

test("kids' text makes no medical claim", () => {
  const all = JSON.stringify([KIDS_ROUTINE, kidsTips(["fhp", "dist"], true), kidsTips(["fhp", "dist"]), kidsPostureChecklist(true), kidsPostureChecklist(false)]);
  assert.doesNotMatch(all, /diagnos|treat|cure|clinically|prevent|تشخيص|علاج|يعالج|يمنع/i);
  assert.ok(kidsTips([], true).length >= 1, "always the move-and-play-outside advice");
});

test("adult routine is unchanged", () => {
  const r = routineFor([]);
  assert.equal(r.at(-1).id, "eyes_202020");
  assert.ok(r.every(e => BREAK_ROUTINE.includes(e)));
});
