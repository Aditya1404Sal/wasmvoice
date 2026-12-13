import test from "node:test";
import assert from "node:assert/strict";
import { BookError } from "../site/js/books/book.js";
import { NarrationError } from "../site/js/text/narration.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { messageFor } from "../site/js/ui/messages.js";
import { ClipError } from "../site/js/voices/clip.js";
import { VoiceError } from "../site/js/voices/voice-store.js";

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

test("the download messages of a book name Continue; the Text tool keeps Try again", () => {
  for (const code of ["http", "hash", "size"]) {
    const error = new ModelStoreError(code, "technical");
    assert.match(messageFor(error), /Try again/, code);
    const book = messageFor(error, { book: true });
    assert.match(book, /Use Continue/, code);
    assert.doesNotMatch(book, /Try again/, code);
  }
  assert.equal(messageFor(new ModelStoreError("http", "x"), { book: true }), "The download stopped. Use Continue; it goes on where it stopped.");
});

test("a clip that cannot be used and a microphone that cannot be used get plain sentences", () => {
  const cases = {
    short: "The clip is too short. Record at least 3 seconds.",
    audio: "This file is not audio the browser can read.",
    silent: "The clip is silent.",
    microphone: "The page cannot use the microphone. You can drop a clip instead.",
  };
  for (const [code, message] of Object.entries(cases)) assert.equal(messageFor(new ClipError(code, "technical")), message, code);
});

test("a voice that is gone or that the model cannot use gets a plain sentence", () => {
  const cases = {
    gone: "This voice is no longer available. Choose another voice.",
    words: "OmniVoice needs the words of the clip.",
    model: "This model cannot use this voice. Choose another voice.",
  };
  for (const [code, message] of Object.entries(cases)) assert.equal(messageFor(new VoiceError(code, "technical")), message, code);
});

test("the too-long text message points to a .txt file on the shelf", () => {
  assert.match(messageFor(new NarrationError("too-long", "x")), /Save the text as a \.txt file and drop it on the shelf under Audiobooks\./);
});
