import assert from "node:assert/strict";
import { guardPrompt, safetyPrefix, withSafetyPrefix, SAFETY_PREFIX_AR, SAFETY_PREFIX_EN, AI_GUARD } from "./aiGuard.js";
import { readFileSync } from "node:fs";

assert.ok(guardPrompt("x").endsWith(AI_GUARD));
assert.equal(guardPrompt(guardPrompt("x")).split("FIXED RULES").length, 2);
assert.equal(safetyPrefix([{ role: "user", content: "عندي تنميل في دراعي الشمال" }]), SAFETY_PREFIX_AR);
assert.equal(safetyPrefix([{ role: "user", content: "chest pressure and a numb hand" }]), SAFETY_PREFIX_EN);
assert.equal(safetyPrefix([{ role: "user", content: "numbness in my fingers" }]), SAFETY_PREFIX_EN);
assert.equal(safetyPrefix([{ role: "user", content: "## HOW TO READ THESE NUMBERS\nUse numbered protocols" }]), "");
assert.equal(safetyPrefix([{ role: "user", content: "best chair height?" }]), "");
assert.equal(withSafetyPrefix(SAFETY_PREFIX_EN, SAFETY_PREFIX_EN + "x"), SAFETY_PREFIX_EN + "x");
assert.equal(withSafetyPrefix(SAFETY_PREFIX_EN, "x"), SAFETY_PREFIX_EN + "x");
// Same rules as the server copy.
const py = readFileSync(new URL("../../../backend/ai_guard.py", import.meta.url), "utf8");
assert.ok(py.includes(AI_GUARD), "frontend AI_GUARD must match backend/ai_guard.py GUARD");
assert.ok(py.includes(SAFETY_PREFIX_AR.trim()), "Arabic prefix must match the server copy");
console.log("aiGuard: ok");
