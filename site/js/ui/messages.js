// The plain messages that the page shows for an error.
import { NarrationError, TEXT_MAX_CHARS } from "../text/narration.js";
import { ModelStoreError } from "../store/model-store.js";
import { EngineRunError } from "../engine/run-controller.js";
import { BookError } from "../books/book.js";
import { VoiceError } from "../voices/voice-store.js";
import { ClipError } from "../voices/clip.js";

export const VOICE_GONE = "This voice is no longer available. Choose another voice.";
const VOICE_MESSAGES = {
  gone: VOICE_GONE,
  words: "OmniVoice needs the words of the clip.",
  model: "This model cannot use this voice. Choose another voice.",
};

const CLIP_MESSAGES = {
  short: "The clip is too short. Record at least 3 seconds.",
  audio: "This file is not audio the browser can read.",
  silent: "The clip is silent.",
  microphone: "The page cannot use the microphone. You can drop a clip instead.",
};

const DAMAGED = "The voice model file was damaged. Try again; it downloads again.";
const MESSAGES = {
  empty: "Type or paste some text first.",
  "too-long": `This text is longer than ${TEXT_MAX_CHARS.toLocaleString("en-US")} characters. Save the text as a .txt file and drop it on the shelf under Audiobooks.`,
  language: "This voice cannot speak that language.",
  quota: "There is not enough space on this device for the voice model.",
  space: "There is not enough space on this device to save this narration.",
  http: "The download stopped. Try again; it continues where it stopped.",
  hash: DAMAGED,
  size: DAMAGED,
};
// In the book view the button is Continue.
const BOOK_DOWNLOAD_MESSAGES = {
  http: "The download stopped. Use Continue; it goes on where it stopped.",
  hash: "The voice model file was damaged. Use Continue; it downloads again.",
  size: "The voice model file was damaged. Use Continue; it downloads again.",
};

const BROKEN_EPUB = "This EPUB file is damaged. The site cannot read it.";
const BOOK_MESSAGES = {
  type: "The site reads EPUB and TXT files.",
  pdf: "PDF books come later. For now, use an EPUB or a TXT file.",
  zip: BROKEN_EPUB,
  epub: BROKEN_EPUB,
  drm: "This book is locked (DRM). The site can only read books without DRM.",
  empty: "This book has no text that the site can read.",
  language: "This voice cannot speak the language of this book. Choose another language.",
  space: "There is not enough space on this device for this audiobook.",
};

/** @param {any} error @param {{ book?: boolean }} [options] book: the message is shown in the book view @returns {string} one plain message */
export function messageFor(error, { book = false } = {}) {
  if (book && error instanceof ModelStoreError && BOOK_DOWNLOAD_MESSAGES[error.code]) return BOOK_DOWNLOAD_MESSAGES[error.code];
  if (error instanceof BookError && BOOK_MESSAGES[error.code]) return BOOK_MESSAGES[error.code];
  if ((error instanceof NarrationError || error instanceof ModelStoreError) && MESSAGES[error.code]) return MESSAGES[error.code];
  if (error instanceof VoiceError && VOICE_MESSAGES[error.code]) return VOICE_MESSAGES[error.code];
  if (error instanceof ClipError && CLIP_MESSAGES[error.code]) return CLIP_MESSAGES[error.code];
  if (error instanceof EngineRunError) return "The voice engine stopped. Try again.";
  return `Something went wrong: ${error?.message ?? error}`;
}
