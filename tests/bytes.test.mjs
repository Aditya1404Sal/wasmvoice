import test from "node:test";
import assert from "node:assert/strict";
import { decimalSize, mb, megabytes } from "../site/js/ui/bytes.js";

const MB = 1048576;

test("one rounding of bytes to whole binary megabytes", () => {
  assert.equal(mb(0), 0);
  assert.equal(mb(1.4 * MB), 1);
  assert.equal(mb(1.5 * MB), 2);
  assert.equal(megabytes(850 * MB), "850 MB");
});

test("the voice pane's sizes are decimal, as a download states them", () => {
  assert.equal(decimalSize(0), "0 MB");
  assert.equal(decimalSize(312_785_732), "313 MB");
  assert.equal(decimalSize(999_400_000), "999 MB");
  assert.equal(decimalSize(999_600_000), "1.00 GB");
  assert.equal(decimalSize(1_350_296_096), "1.35 GB");
});
