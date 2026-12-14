import test from "node:test";
import assert from "node:assert/strict";
import { mapPdfError } from "../site/js/books/pdf.js";

test("pdf.js errors become book errors", () => {
  assert.equal(mapPdfError({ name: "PasswordException" }).code, "drm");
  assert.equal(mapPdfError({ name: "InvalidPDFException" }).code, "pdf-damaged");
  assert.equal(mapPdfError(new Error("x")), null);
});
