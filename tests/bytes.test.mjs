import test from "node:test";
import assert from "node:assert/strict";
import { decimalSize } from "../site/js/ui/bytes.js";

test("every size is decimal, the unit of a download", () => {
  assert.equal(decimalSize(0), "0 MB");
  assert.equal(decimalSize(312_785_732), "313 MB");
  assert.equal(decimalSize(999_400_000), "999 MB");
  assert.equal(decimalSize(999_600_000), "1.00 GB");
  assert.equal(decimalSize(1_350_296_096), "1.35 GB");
});
