import test from "node:test";
import assert from "node:assert/strict";
import { createLineTracker } from "../site/js/engine/line-tracker.js";

test("the log of line N completes line N-1", () => {
  const t = createLineTracker();
  assert.deepEqual(t.onLog("[TIMING] request.line_1.wall_ms 788.88"), []);
  assert.deepEqual(t.onLog("[TIMING ts=20261212-212815] request.line_2.wall_ms 489.2"), [1]);
  assert.deepEqual(t.onLog("session.wall_ms 489.1"), []);
  assert.deepEqual(t.finish(), [2]);
  assert.equal(t.wallMs.get(1), 788.88);
});
