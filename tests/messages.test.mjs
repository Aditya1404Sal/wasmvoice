import test from "node:test";
import assert from "node:assert/strict";
import { BookError } from "../site/js/books/book.js";
import { NarrationError } from "../site/js/text/narration.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { dropFailuresLine, messageFor } from "../site/js/ui/messages.js";
import { VoiceError } from "../site/js/voices/voice-store.js";
import { EngineRunError, EngineStartError, EngineRepeatError } from "../site/js/engine/run-controller.js";

test("every BookError code is one plain sentence, without the technical text", () => {
  const codes = ["type", "pdf", "pdf-damaged", "zip", "epub", "drm", "empty", "language", "space"];
  for (const code of codes) {
    const message = messageFor(new BookError(code, `technical ${code} text`));
    assert.match(message, /^[A-Z][^]*\.$/, `${code}: ${message}`);
    assert.doesNotMatch(message, /technical|Something went wrong/, `${code}: ${message}`);
  }
  assert.equal(
    messageFor(new BookError("language", "supertonic-3-f16 cannot speak mr")),
    "This voice cannot speak the language of this book. Choose another language.",
  );
});

test("a narration and a book with the same code get their own message", () => {
  assert.equal(messageFor(new NarrationError("empty", "the text is empty")), "Type or paste some text first.");
  assert.equal(messageFor(new BookError("empty")), "This book has no text that the site can read.");
});

test("the download messages of a book name Continue; the Text tool keeps Try again", () => {
  for (const code of ["http", "hash", "size", "storage"]) {
    const error = new ModelStoreError(code, "technical");
    assert.doesNotMatch(messageFor(error), /technical|Something went wrong/, code);
    assert.match(messageFor(error), /Try again/, code);
    const book = messageFor(error, { book: true });
    assert.match(book, /Use Continue/, code);
    assert.doesNotMatch(book, /Try again/, code);
  }
  assert.equal(messageFor(new ModelStoreError("http", "x"), { book: true }), "The download stopped. Use Continue; it goes on where it stopped.");
});

test("a voice that is gone or that the model cannot use gets a plain sentence", () => {
  const cases = {
    gone: "This voice is no longer available. Choose another voice.",
    model: "This model cannot use this voice. Choose another voice.",
  };
  for (const [code, message] of Object.entries(cases)) assert.equal(messageFor(new VoiceError(code, "technical")), message, code);
});

test("a full device while a file is written gets a plain sentence, not the technical text", () => {
  const full = new DOMException("The quota has been exceeded.", "QuotaExceededError");
  assert.equal(messageFor(full), "There is not enough space on this device.");
});

test("the too-long text message points to a .txt file on the shelf", () => {
  assert.match(messageFor(new NarrationError("too-long", "x")), /Save the text as a \.txt file and drop it on the shelf under Audiobooks\./);
});

test("an engine that cannot start asks for a reload; a stopped engine keeps its message", () => {
  const start = new EngineStartError({ cause: new EngineRunError("x", null, [], false) });
  assert.equal(messageFor(start, { book: true }), "The voice engine could not start. Reload the page, then press Continue.");
  assert.equal(messageFor(new EngineRunError("x", 1, [])), "The voice engine stopped. Try again.");
});

test("an engine that fails the same way twice asks for a reload, then another voice", () => {
  const repeat = new EngineRepeatError({ cause: new EngineRunError("x", 1, []) });
  assert.equal(messageFor(repeat, { book: true }),
    "The voice engine failed the same way in two chapters. Reload the page, then press Continue. If it happens again, choose another voice.");
});

test("an audiobook too large for one M4B gets a plain sentence and a way on, also from the encoder worker", () => {
  const plain = "This audiobook is too large for one M4B file. Split the book into smaller files and add each one.";
  // The worker answers with the message only; the page gets a plain Error with that text.
  assert.equal(messageFor(new Error("the audiobook is too large for one M4B file"), { book: true }), plain);
  assert.equal(messageFor(new RangeError("the audiobook is too large for one M4B file"), { book: true }), plain);
});

test("a drop names each file that could not be read, with a short reason", () => {
  assert.equal(
    dropFailuresLine([{ name: "a.epub", error: new BookError("zip") }, { name: "b.pdf", error: new BookError("pdf") }], 5),
    "2 of 5 files could not be read: a.epub (damaged), b.pdf (no text)");
  assert.equal(
    dropFailuresLine([{ name: "c.docx", error: new BookError("type") }, { name: "d.txt", error: new Error("x") }], 2),
    "2 of 2 files could not be read: c.docx (not EPUB, PDF or TXT), d.txt (an error)");
});

test("a transcript's model and engine failures name speech to text, never a voice or a chapter", () => {
  const damaged = "The speech-to-text model file was damaged. Use Continue; it downloads again.";
  const cases = [
    [new EngineStartError({ cause: new EngineRunError("x", null, [], false) }),
      "The speech-to-text engine could not start. Reload the page, then press Continue."],
    [new EngineRepeatError({ cause: new EngineRunError("x", 1, []) }),
      "The speech-to-text engine failed the same way in two parts. Reload the page, then press Continue. If it happens again, try another file or link."],
    [new EngineRunError("x", 1, []), "The speech-to-text engine stopped. Try again."],
    [new ModelStoreError("quota", "x"), "There is not enough space on this device for the speech-to-text model."],
    [new ModelStoreError("hash", "x"), damaged],
    [new ModelStoreError("size", "x"), damaged],
    [new ModelStoreError("storage", "x"), "The speech-to-text model could not be saved on this device. Use Continue to try again."],
    [new ModelStoreError("http", "x"), "The download stopped. Use Continue; it goes on where it stopped."],
  ];
  for (const [i, [error, message]] of cases.entries()) {
    assert.equal(messageFor(error, { transcript: true }), message, `case ${i}`);
    assert.doesNotMatch(message, /voice|chapter/i, `case ${i}`);
  }
});
