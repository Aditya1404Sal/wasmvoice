import test from "node:test";
import assert from "node:assert/strict";
import { BookError } from "../site/js/books/book.js";
import { NarrationError } from "../site/js/text/narration.js";
import { messageFor } from "../site/js/ui/messages.js";

test("every BookError code is one plain sentence, without the technical text", () => {
  const codes = ["type", "pdf", "zip", "epub", "drm", "empty", "language", "space"];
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
