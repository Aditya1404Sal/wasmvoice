import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findModel, chunkCharsFor } from "../site/js/catalogue/catalogue.js";
import { splitIntoChunks } from "../site/js/text/chunker.js";
import { markListing } from "../site/js/text/marks.js";
import { sampleFor } from "../site/js/text/samples.js";
import { BOOK_SAMPLE_MIN_CHARS, bookSampleText, typedSampleText } from "../site/js/text/book-sample.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const kokoro = findModel(catalogue, "kokoro-82m-q8");
const omni = findModel(catalogue, "omnivoice-q8-16");
const first = (text) => splitIntoChunks(text, { maxChars: chunkCharsFor(kokoro, "en"), locale: "en" })[0];
const sentences = (n) => Array.from({ length: n }, (_, i) => `Sentence number ${i} is here.`).join(" ");

test("the minimum is 400 characters", () => assert.equal(BOOK_SAMPLE_MIN_CHARS, 400));

test("skips short front pages", () => {
  const long = sentences(40);
  const chapters = [{ title: "Title", text: "Title page" }, { title: "Note", text: "x".repeat(120) }, { title: "One", text: long }];
  assert.equal(bookSampleText(chapters, kokoro, "en"), first(long));
});

test("falls back to the first text", () => {
  const chapters = [{ title: "A", text: "  " }, { title: "B", text: "A short line. Another one." }, { title: "C", text: "Later text." }];
  assert.equal(bookSampleText(chapters, kokoro, "en"), "A short line. Another one.");
});

test("null for no text", () => {
  assert.equal(bookSampleText([], kokoro, "en"), null);
  assert.equal(bookSampleText([{ title: "A", text: " \n " }], kokoro, "en"), null);
});

test("uses the model's chunk size", () => {
  const small = { ...kokoro, chunkChars: 300, chunkCharsByLanguage: undefined };
  const out = bookSampleText([{ title: "A", text: sentences(60) }], small, "en");
  assert.ok(out.length > 0 && out.length <= 300);
});

test("the sample reads code as words", () => {
  const text = `${markListing(["a = 1"])}\n\n${sentences(40)}`;
  assert.ok(bookSampleText([{ title: "One", text }], kokoro, "en").startsWith("Code. "));
});

test("a typed text gives its first chunk", () => {
  const text = sentences(60);
  const max = chunkCharsFor(kokoro, "en");
  assert.ok(text.length > max, `the text has ${text.length} characters`);
  const out = typedSampleText(text, kokoro, "en");
  assert.ok(out.length > 0 && out.length <= max, `the sample has ${out.length} characters`);
  assert.ok(text.startsWith(out));
  assert.equal(out, first(text));
});

test("a blank text gives the sample sentence", () => {
  assert.equal(typedSampleText("  \n", kokoro, "en"), sampleFor("en"));
});

test("a blank text in a language with no sample sentence gives null", () => {
  assert.equal(sampleFor("sw"), null);
  assert.equal(typedSampleText("  \n", omni, "sw"), null);
});
