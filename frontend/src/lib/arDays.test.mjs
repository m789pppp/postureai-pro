import { arDays } from "./arDays.js";
const cases = [[1, "يوم واحد"], [2, "يومين"], [3, "3 أيام"], [10, "10 أيام"], [11, "11 يوم"], [30, "30 يوم"], [0, "0 يوم"]];
let fail = 0;
for (const [n, want] of cases) { const got = arDays(n); if (got !== want) { fail++; console.log(`FAIL ${n}: ${got} != ${want}`); } }
console.log(fail ? `${fail} failed` : `arDays: ${cases.length} passed`);
if (fail) process.exit(1);
