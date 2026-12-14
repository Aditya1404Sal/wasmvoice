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

test("a book with a described voice that exists is usable", () => {
  const omni = findModel(cat, "omnivoice-q8-16");
  const mine = [{ id: "v1", name: "Test voice", kind: "description", description: "female" }];
  assert.equal(unusableReason(book("omnivoice-q8-16", "own:v1", "en"), omni, mine), null);
  assert.match(unusableReason(book("omnivoice-q8-16", "own:v1", "en"), omni), /no longer available/);
  assert.match(unusableReason(book("omnivoice-q8-16", "own:v2", "en"), omni, mine), /no longer available/);
});

test("a ready book needs no voice: no reason, also when its voice is gone or was made from a recording", () => {
  const mine = [{ id: "v1", name: "Recorded", kind: "clip", transcript: "Hello." }];
  const omni = findModel(cat, "omnivoice-q8-16");
  for (const voice of ["own:v1", "own:removed"]) {
    assert.equal(unusableReason({ ...book("omnivoice-q8-16", voice, "en"), state: "ready" }, omni, mine), null, voice);
    for (const state of ["converting", "waiting", "paused", "failed"]) {
      assert.match(unusableReason({ ...book("omnivoice-q8-16", voice, "en"), state }, omni, mine), /no longer available/, `${voice} ${state}`);
    }
  }
});

test("a book whose voice was made from a recording says the voice is no longer available", () => {
  const mine = [{ id: "v1", name: "Recorded", kind: "clip", transcript: "Hello." }];
  for (const id of ["pocket-tts-en-q8", "omnivoice-q8-16"]) {
    assert.match(unusableReason(book(id, "own:v1", "en"), findModel(cat, id), mine), /no longer available/, id);
  }
});

test("a book that waits for a voice says so", () => {
  const item = { state: "choosing", chapters: [{ title: "One", chunks: 2, done: 0, segments: 0, state: "waiting", seconds: null }] };
  assert.equal(bookView.progressText(item, null), "This book waits for a voice.");
});

test("the approximate audio length of a book uses its language's characters a second", () => {
  const waiting = (language, textLength) => ({ state: "waiting", language, textLength, chapters: [{}] });
  // 6000 s: 96000 English characters at 16 a second, 31800 Japanese ones at 5.3.
  assert.match(bookView.factsText?.(waiting("en", 96000)) ?? "", /approximately 1 h 40 min of audio$/);
  assert.match(bookView.factsText?.(waiting("ja", 31800)) ?? "", /approximately 1 h 40 min of audio$/);
});
