import test from "node:test";
import assert from "node:assert/strict";
import { planRuns } from "../site/js/engine/run-plan.js";

const chunk = "x".repeat(160); // 10 seconds of audio at 16 characters per second
test("a fast model fills runs of 20 chunks", () =>
  assert.deepEqual(planRuns(Array(45).fill(chunk), { speed: 32 }).map((r) => r.length), [20, 20, 5]));
test("a slow model gets runs inside the 30 second budget", () => {
  const runs = planRuns(Array(45).fill(chunk), { speed: 1.6 }); // 6.25 s of work for each chunk
  assert.equal(runs[0].length, 4);
  assert.equal(runs.length, 12);
});
test("one chunk above the budget is a run of one", () =>
  assert.deepEqual(planRuns(["x".repeat(300)], { speed: 0.1 }).map((r) => r.length), [1]));
test("the order is kept", () => {
  const chunks = Array.from({ length: 30 }, (_, i) => "c" + i + "x".repeat(i * 5));
  assert.deepEqual(planRuns(chunks, { speed: 4 }).flat(), chunks);
});
test("no chunks, no runs", () => assert.deepEqual(planRuns([], { speed: 32 }), []));
test("a speed that is not a positive number is refused", () => {
  for (const speed of [0, -1, NaN, Infinity, undefined, "4"]) {
    assert.throws(() => planRuns([chunk], { speed }), RangeError, String(speed));
  }
});
