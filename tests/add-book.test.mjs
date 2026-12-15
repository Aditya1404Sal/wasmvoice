import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { findModel, totalBytes } from "../site/js/catalogue/catalogue.js";
import { chunkCounts } from "../site/js/jobs/convert-book.js";
import { addBookFromFile, bookSpaceNeeded } from "../site/js/jobs/add-book.js";
import { messageFor } from "../site/js/ui/messages.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const entry = findModel(catalogue, "supertonic-3-f16");
const kokoro = findModel(catalogue, "kokoro-82m-q8");
const FALLBACK = { modelId: entry.id, voice: "M1" };

const LONG = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} of the long chapter goes on for a while here.`).join(" ");

/** A book as importBook gives it. */
const bookWith = (language) => ({
  title: "A Book",
  author: "Someone",
  language,
  cover: null,
  chapters: [{ title: "One", text: "Short." }, { title: "Two", text: LONG }],
});

/**
 * addBookFromFile with a fake importBook that returns `book` for the file it gets, and a fake recommendation
 * that recommends `recommendedId` for every language.
 */
async function add(book, { defaultLanguage = "en", choice = null, recommendedId = entry.id, guess } = {}) {
  const shelf = createShelf(createFakeStorage());
  const file = { name: "a-book.epub" };
  const seen = [];
  const importBook = async (f) => {
    seen.push(f);
    return book;
  };
  const asked = [];
  const recommendFor = (input) => {
    asked.push(input);
    return { recommendedId };
  };
  const result = await addBookFromFile({
    file, defaultLanguage, catalogue, deviceClass: "computer", choice, recommendFor, fallback: FALLBACK, deps: { shelf, importBook, guess },
  });
  assert.deepEqual(seen, [file]);
  return { ...result, shelf, asked };
}

test("an EPUB's language is kept", async () => {
  const { item, error, shelf } = await add(bookWith("fr"), { defaultLanguage: "de" });
  assert.equal(item.language, "fr");
  assert.equal(error, null);
  assert.equal(item.state, "choosing");
  assert.equal(item.voice, "M1");
  assert.equal(item.modelId, entry.id);
  assert.equal((await shelf.get(item.id)).language, "fr");
});

test("a TXT gets the default language", async () => {
  const { item, error } = await add(bookWith(null), { defaultLanguage: "de" });
  assert.equal(item.language, "de");
  assert.equal(error, null);
});

for (const code of ["und", "mul", "mis", "zxx", "UND"]) {
  test(`an EPUB whose language is "${code}" gets the guess of its text`, async () => {
    const { item, error } = await add(bookWith(code), { guess: async () => ({ language: "en" }) });
    assert.equal(item.language, "en");
    assert.equal(item.modelId, entry.id);
    assert.equal(item.voice, "M1");
    assert.equal(error, null);
    assert.notEqual(item.state, "paused");
  });
}

test("a TXT takes the language of its letters", async () => {
  const greek = { ...bookWith(null), chapters: [{ title: "One", text: "Καλημέρα σας. Ο καιρός είναι πολύ ωραίος σήμερα." }] };
  const { item } = await add(greek, { defaultLanguage: "de" });
  assert.equal(item.language, "el");
});

test("the chunk counts come from the model and the language", async () => {
  const book = bookWith("en");
  const { item } = await add(book);
  const expected = chunkCounts({ chapters: book.chapters, entry, language: "en" });
  assert.deepEqual(item.chapters.map((c) => c.chunks), expected);
  assert.ok(expected[1] > 1, `the long chapter has ${expected[1]} chunks`);
});

test("a French book gets the recommended French model", async () => {
  const book = bookWith("fr");
  const { item, error, asked, shelf } = await add(book, { recommendedId: kokoro.id });
  assert.deepEqual(asked, [{ purpose: "book", language: "fr" }]);
  assert.equal(error, null);
  assert.deepEqual([item.modelId, item.voice, item.state], [kokoro.id, "ff_siwis", "choosing"]);
  assert.deepEqual(item.chapters.map((c) => c.chunks), chunkCounts({ chapters: book.chapters, entry: kokoro, language: "fr" }));
  assert.deepEqual(await shelf.get(item.id), item);
});

test("a stored book choice is used", async () => {
  const { item, error } = await add(bookWith("fr"), { choice: { modelId: kokoro.id, voice: "ff_siwis" } });
  assert.equal(error, null);
  assert.deepEqual([item.modelId, item.voice], [kokoro.id, "ff_siwis"]);

  // A choice whose voice does not speak the book's language keeps the model with its default voice.
  const english = await add(bookWith("en"), { choice: { modelId: kokoro.id, voice: "ff_siwis" } });
  assert.deepEqual([english.item.modelId, english.item.voice], [kokoro.id, "af_heart"]);
});

test("no model speaks it: the book is paused with the language message", async () => {
  // No model of the catalogue speaks Faroese.
  const { item, error, shelf } = await add(bookWith("fo"));
  assert.equal(item.language, "fo");
  assert.deepEqual([item.modelId, item.voice], [FALLBACK.modelId, FALLBACK.voice]);
  assert.equal(item.state, "paused");
  assert.equal((await shelf.get(item.id)).state, "paused");
  assert.equal(error?.name, "BookError");
  assert.equal(messageFor(error, { book: true }), "This voice cannot speak the language of this book. Choose another language.");
});

test("the space for a book", () => {
  // Supertonic 3 (44100 Hz, 64000 bit/s), 16000 characters: 1000 s x 64000 / 8 x 1.25.
  assert.deepEqual(bookSpaceNeeded({ textLength: 16000, entry, language: "en", modelStored: false }), { model: 2 * totalBytes(entry), output: 10_000_000 });
  assert.deepEqual(bookSpaceNeeded({ textLength: 16000, entry, language: "en", modelStored: true }), { model: 0, output: 10_000_000 });
  // Chinese: 4300 characters at 4.3 per second are the same 1000 s.
  assert.deepEqual(bookSpaceNeeded({ textLength: 4300, entry, language: "zh", modelStored: true }), { model: 0, output: 10_000_000 });
});
