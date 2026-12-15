// main.jsx clears old service workers once per SW version. If CACHE_VER in
// public/sw.js changes and SW_CLEAR_VERSION in main.jsx does not, old phones
// keep a stale worker; this test keeps the two in step.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const here = new URL(".", import.meta.url);
const sw = readFileSync(new URL("../public/sw.js", here), "utf8");
const main = readFileSync(new URL("./main.jsx", here), "utf8");
const cacheVer = sw.match(/const CACHE_VER\s*=\s*"([^"]+)"/)?.[1];
const clearVer = main.match(/const SW_CLEAR_VERSION\s*=\s*"([^"]+)"/)?.[1];
assert.ok(cacheVer, "CACHE_VER not found in sw.js");
assert.equal(clearVer, cacheVer, "SW_CLEAR_VERSION in main.jsx must equal CACHE_VER in sw.js");
// the reload on controllerchange must stay rate-limited
assert.match(main, /posmoz_sw_reload_at/, "controllerchange reload lost its once-a-minute guard");
assert.doesNotMatch(main, /if \(hadController\) window\.location\.reload\(\);/, "unguarded reload is back");
console.log("swVersion: ok");
