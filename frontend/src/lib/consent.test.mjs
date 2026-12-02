// Run: node --test src/lib/consent.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ageGroupFromDob, isMinorWithGuardianPath, guardianValid, makeGuardianGrant, meetsMinimumAge, GUARDIAN_VERSION } from "./consent.js";

const yearsAgo = (y, d = 10) => { const t = new Date(); t.setFullYear(t.getFullYear() - y); t.setDate(t.getDate() - d); return t.toISOString().slice(0, 10); };

test("age groups", () => {
  assert.equal(ageGroupFromDob(yearsAgo(9)), "child");
  assert.equal(ageGroupFromDob(yearsAgo(15)), "teen");
  assert.equal(ageGroupFromDob(yearsAgo(25)), "adult");
  assert.equal(ageGroupFromDob("nonsense"), null);
});

test("minor path only when switched on, and not for toddlers or adults", () => {
  assert.equal(isMinorWithGuardianPath(yearsAgo(10), false), false, "off by default");
  assert.equal(isMinorWithGuardianPath(yearsAgo(10), true), true);
  assert.equal(isMinorWithGuardianPath(yearsAgo(4), true), false);
  assert.equal(isMinorWithGuardianPath(yearsAgo(30), true), false);
  assert.equal(meetsMinimumAge(yearsAgo(17)), false, "18+ rule unchanged");
});

test("guardian consent must be complete and from someone else", () => {
  const g = { name: "Mona Ali", email: "mona@example.com", relation: "parent", agreed: true };
  assert.ok(guardianValid(g, "kid@example.com"));
  assert.ok(!guardianValid({ ...g, agreed: false }));
  assert.ok(!guardianValid({ ...g, relation: "friend" }));
  assert.ok(!guardianValid(g, "MONA@example.com"), "the child cannot be their own guardian");
  const grant = makeGuardianGrant(g);
  assert.equal(grant.version, GUARDIAN_VERSION);
  assert.equal(grant.guardian_email, "mona@example.com");
  assert.ok(grant.granted && grant.granted_at && grant.statement);
});
