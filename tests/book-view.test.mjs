import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findModel } from "../site/js/catalogue/catalogue.js";
import * as bookView from "../site/js/ui/book-view.js";

const { unusableReason } = bookView;

const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const book = (modelId, voice, language) => ({ modelId, voice, language });

test("a book whose model cannot speak its language says so, from the catalogue", () => {
  const reason = unusableReason(book("supertonic-3-f16", "M1", "sw"), findModel(cat, "supertonic-3-f16"));
  assert.match(reason, /cannot speak the language of this book/);
});

test("a voice that left the catalogue has its own reason", () => {
  assert.match(unusableReason(book("gone", "x", "en"), undefined), /no longer available/);
  assert.match(unusableReason(book("supertonic-3-f16", "nobody", "en"), findModel(cat, "supertonic-3-f16")), /no longer available/);
});

test("a model that speaks the book's language has no reason", () => {
  assert.equal(unusableReason(book("supertonic-3-f16", "M1", "en"), findModel(cat, "supertonic-3-f16")), null);
});

test("a book with an own voice that exists is usable", () => {
  const pocket = findModel(cat, "pocket-tts-en-q8");
  const mine = [{ id: "v1", name: "Test voice", kind: "clip" }];
  assert.equal(unusableReason(book("pocket-tts-en-q8", "own:v1", "en"), pocket, mine), null);
  assert.match(unusableReason(book("pocket-tts-en-q8", "own:v1", "en"), pocket), /no longer available/);
  assert.match(unusableReason(book("pocket-tts-en-q8", "own:v2", "en"), pocket, mine), /no longer available/);
});

test("a book whose voice file is made says so", () => {
  const item = { state: "converting", chapters: [{ state: "converting", done: 0, chunks: 4 }] };
  assert.equal(bookView.progressText?.(item, { phase: "voice" }), "Preparing your voice.");
});
