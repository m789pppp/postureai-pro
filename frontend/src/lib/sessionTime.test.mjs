import test from "node:test";
import assert from "node:assert/strict";
import { sessionTimeMs } from "./clinicalMetrics.js";

const ms = Date.parse("2026-12-22T21:00:00Z");
test("every stored form of created_at gives the same time", () => {
  assert.equal(sessionTimeMs({ created_at: { toDate: () => new Date(ms) } }), ms);
  assert.equal(sessionTimeMs({ created_at: { seconds: ms / 1000 } }), ms);
  assert.equal(sessionTimeMs({ created_at: { _seconds: ms / 1000 } }), ms);
  assert.equal(sessionTimeMs({ created_at: "2026-12-22T21:00:00Z" }), ms);
  assert.equal(sessionTimeMs({ created_at: new Date(ms) }), ms);
  assert.equal(sessionTimeMs({ created_at: ms }), ms);
  assert.equal(sessionTimeMs({ created_at_ms: ms }), ms);
  assert.equal(sessionTimeMs({ created_at: "not a date" }), 0);
  assert.equal(sessionTimeMs({}), 0);
});
