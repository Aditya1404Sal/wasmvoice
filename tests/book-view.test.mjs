import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findModel } from "../site/js/catalogue/catalogue.js";
import { unusableReason } from "../site/js/ui/book-view.js";

const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const book = (modelId, voice, language) => ({ modelId, voice, language });

test("a book whose model cannot speak its language says so, from the catalogue", () => {
  const reason = unusableReason(book("supertonic-3-f16", "M1", "sw"), findModel(cat, "supertonic-3-f16"));
  assert.match(reason, /cannot speak the language of this book/);
  assert.match(reason, /Change voice/);
});

test("a voice that left the catalogue has its own reason", () => {
  assert.match(unusableReason(book("gone", "x", "en"), undefined), /no longer available/);
  assert.match(unusableReason(book("supertonic-3-f16", "nobody", "en"), findModel(cat, "supertonic-3-f16")), /no longer available/);
});

test("a model that speaks the book's language has no reason", () => {
  assert.equal(unusableReason(book("supertonic-3-f16", "M1", "en"), findModel(cat, "supertonic-3-f16")), null);
});
