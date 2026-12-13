import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { findModel, totalBytes } from "../site/js/catalogue/catalogue.js";
import { chunkCounts } from "../site/js/jobs/convert-book.js";
import { addBookFromFile, bookSpaceNeeded, defaultLanguageFor } from "../site/js/jobs/add-book.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const entry = findModel(catalogue, "supertonic-3-f16");

const LONG = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} of the long chapter goes on for a while here.`).join(" ");

/** A book as importBook gives it. */
const bookWith = (language) => ({
  title: "A Book",
  author: "Someone",
  language,
  cover: null,
  chapters: [{ title: "One", text: "Short." }, { title: "Two", text: LONG }],
});

/** addBookFromFile with a fake importBook that returns `book` for the file it gets. */
async function add(book, { defaultLanguage = "en" } = {}) {
  const shelf = createShelf(createFakeStorage());
  const file = { name: "a-book.epub" };
  const seen = [];
  const importBook = async (f) => {
    seen.push(f);
    return book;
  };
  const result = await addBookFromFile({ file, entry, voice: "M1", defaultLanguage, deps: { shelf, importBook } });
  assert.deepEqual(seen, [file]);
  return { ...result, shelf };
}

test("an EPUB's language is kept", async () => {
  const { item, supported, shelf } = await add(bookWith("fr"), { defaultLanguage: "de" });
  assert.equal(item.language, "fr");
  assert.equal(supported, true);
  assert.equal(item.state, "waiting");
  assert.equal(item.voice, "M1");
  assert.equal(item.modelId, entry.id);
  assert.equal((await shelf.get(item.id)).language, "fr");
});

test("a TXT gets the default language", async () => {
  const { item, supported } = await add(bookWith(null), { defaultLanguage: "de" });
  assert.equal(item.language, "de");
  assert.equal(supported, true);
});

test("the chunk counts come from the model and the language", async () => {
  const book = bookWith("en");
  const { item } = await add(book);
  const expected = chunkCounts({ chapters: book.chapters, entry, language: "en" });
  assert.deepEqual(item.chapters.map((c) => c.chunks), expected);
  assert.ok(expected[1] > 1, `the long chapter has ${expected[1]} chunks`);
});

test("a book in a language the voice cannot speak is added paused", async () => {
  const { item, supported, shelf } = await add(bookWith("mr"));
  assert.equal(supported, false);
  assert.equal(item.language, "mr");
  assert.equal(item.state, "paused");
  assert.equal((await shelf.get(item.id)).state, "paused");
});

test("the default language is the browser's when the model speaks it", () => {
  assert.equal(defaultLanguageFor(entry, "fr-CA"), "fr");
  assert.equal(defaultLanguageFor(entry, "mr-IN"), "en");
  // A model that speaks every language ("*") takes the browser's.
  assert.equal(defaultLanguageFor({ ...entry, languages: "*" }, "mr-IN"), "mr");
});

test("the space for a book", () => {
  // Supertonic 3 (44100 Hz, 64000 bit/s), 16000 characters: 1000 s x 64000 / 8 x 1.25.
  assert.deepEqual(bookSpaceNeeded({ textLength: 16000, entry, modelStored: false }), { model: 2 * totalBytes(entry), output: 10_000_000 });
  assert.deepEqual(bookSpaceNeeded({ textLength: 16000, entry, modelStored: true }), { model: 0, output: 10_000_000 });
});
