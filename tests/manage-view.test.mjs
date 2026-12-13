import test from "node:test";
import assert from "node:assert/strict";
import * as manageView from "../site/js/ui/manage-view.js";

const MB = 1048576;

test("the Voices list shows a size under 10 MB with one decimal, a larger size as a whole number", () => {
  const sizeOf = (bytes) => manageView.voiceSize?.(bytes);
  assert.equal(sizeOf(0), "0.0 MB");
  assert.equal(sizeOf(720_000), "0.7 MB");
  assert.equal(sizeOf(6.24 * MB), "6.2 MB");
  assert.equal(sizeOf(9.94 * MB), "9.9 MB");
  assert.equal(sizeOf(9.96 * MB), "10 MB");
  assert.equal(sizeOf(12.4 * MB), "12 MB");
});
