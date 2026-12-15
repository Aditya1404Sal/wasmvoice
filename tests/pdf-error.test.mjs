import test from "node:test";
import assert from "node:assert/strict";
import { mapPdfError, outlineOf } from "../site/js/books/pdf.js";

test("pdf.js errors become book errors", () => {
  assert.equal(mapPdfError({ name: "PasswordException" }).code, "drm");
  assert.equal(mapPdfError({ name: "InvalidPDFException" }).code, "pdf-damaged");
  assert.equal(mapPdfError(new Error("x")), null);
});

test("outlineOf reads the top level and one level down", async () => {
  const pdf = {
    getOutline: async () => [{ title: "Book", dest: [{ num: 1 }], items: [{ title: "One", dest: [{ num: 2 }], items: [] }] }],
    getPageIndex: async (ref) => ref.num - 1,
    getDestination: async () => null,
  };
  assert.deepEqual(await outlineOf(pdf), [{ title: "Book", pageIndex: 0, children: [{ title: "One", pageIndex: 1 }] }]);
});
