import assert from "node:assert/strict";
import { cairoClock } from "./cairoClock.js";

// Winter: Egypt is UTC+2. 2026-12-13 07:00 UTC is 09:00 in Cairo, a Sunday.
assert.deepEqual(cairoClock(new Date("2026-12-13T07:00:00Z")), { hhmm: "09:00", hour: 9, weekday: 0 });

// Late evening UTC crosses midnight in Cairo: 2026-12-13 23:00 UTC is Monday 01:00.
assert.deepEqual(cairoClock(new Date("2026-12-13T23:00:00Z")), { hhmm: "01:00", hour: 1, weekday: 1 });

// Summer: Egypt is UTC+3 (daylight saving). 2026-07-15 06:00 UTC is 09:00 in Cairo, a Wednesday.
assert.deepEqual(cairoClock(new Date("2026-07-15T06:00:00Z")), { hhmm: "09:00", hour: 9, weekday: 3 });

console.log("cairoClock: 3 tests passed");
