import test from "node:test";
import assert from "node:assert/strict";
import { mb, megabytes } from "../site/js/ui/bytes.js";

const MB = 1048576;

test("one rounding of bytes to whole binary megabytes", () => {
  assert.equal(mb(0), 0);
  assert.equal(mb(1.4 * MB), 1);
  assert.equal(mb(1.5 * MB), 2);
  assert.equal(megabytes(850 * MB), "850 MB");
});
