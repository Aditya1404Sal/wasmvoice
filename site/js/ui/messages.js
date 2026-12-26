// The plain messages that the page shows for an error.
import { NarrationError, TEXT_MAX_CHARS } from "../text/narration.js";
import { ModelStoreError } from "../store/model-store.js";
import { EngineRunError, EngineStartError, EngineRepeatError } from "../engine/run-controller.js";
import { BookError } from "../books/book.js";
import { VoiceError } from "../voices/voice-store.js";
import { M4B_TOO_LARGE } from "../audio/m4b.js";
import { HelperError } from "../transcribe/helper-client.js";
import { DecodeError } from "../transcribe/decode-client.js";

export const VOICE_GONE = "This voice is no longer available. Choose another voice.";
const VOICE_MESSAGES = {
  gone: VOICE_GONE,
  model: "This model cannot use this voice. Choose another voice.",
};

export const BUSY = "A narration is working. Try again when it is done.";
/** A sample waits for the run boundary of a converting book (or a job of another tab). */
export const SAMPLE_WAITING = "Waiting: a book is converting. The sample comes next.";
const DAMAGED = "The voice model file was damaged. Try again; it downloads again.";
const MESSAGES = {
  empty: "Type or paste some text first.",
  "too-long": `This text is longer than ${TEXT_MAX_CHARS.toLocaleString("en-US")} characters. Save the text as a .txt file and drop it on the shelf under Audiobooks.`,
  language: "This voice cannot speak that language.",
  busy: BUSY,
  quota: "There is not enough space on this device for the voice model.",
  space: "There is not enough space on this device to save this narration.",
  http: "The download stopped. Try again; it continues where it stopped.",
  hash: DAMAGED,
  size: DAMAGED,
  storage: "The voice model could not be saved on this device. Try again.",
};
// In the book view the button is Continue.
const BOOK_DOWNLOAD_MESSAGES = {
  http: "The download stopped. Use Continue; it goes on where it stopped.",
  hash: "The voice model file was damaged. Use Continue; it downloads again.",
  size: "The voice model file was damaged. Use Continue; it downloads again.",
  storage: "The voice model could not be saved on this device. Use Continue to try again.",
};

const BROKEN_EPUB = "This EPUB file is damaged. The site cannot read it.";
const BOOK_MESSAGES = {
  type: "The site reads EPUB, PDF and TXT files.",
  pdf: "This PDF has no text that the site can read.",
  "pdf-damaged": "This PDF file is damaged. The site cannot read it.",
  zip: BROKEN_EPUB,
  epub: BROKEN_EPUB,
  drm: "This book is locked (DRM). The site can only read books without DRM.",
  empty: "This book has no text that the site can read.",
  language: "This voice cannot speak the language of this book. Choose another language.",
  space: "There is not enough space on this device for this audiobook.",
};

const DROP_REASONS = {
  zip: "damaged", epub: "damaged", "pdf-damaged": "damaged", pdf: "no text", empty: "no text", drm: "locked",
  type: "not EPUB, PDF or TXT",
};

/** @param {{ name: string, error: unknown }[]} failures @param {number} total @returns {string} the line for the files of a drop that could not be read */
export function dropFailuresLine(failures, total) {
  const reason = (error) => (error instanceof BookError && DROP_REASONS[error.code]) || "an error";
  return `${failures.length} of ${total} files could not be read: ${failures.map((f) => `${f.name} (${reason(f.error)})`).join(", ")}`;
}

/** @param {any} error @param {{ book?: boolean }} [options] book: the message is shown in the book view @returns {string} one plain message */
export function messageFor(error, { book = false } = {}) {
  if (book && error instanceof ModelStoreError && BOOK_DOWNLOAD_MESSAGES[error.code]) return BOOK_DOWNLOAD_MESSAGES[error.code];
  if (error instanceof BookError && BOOK_MESSAGES[error.code]) return BOOK_MESSAGES[error.code];
  if ((error instanceof NarrationError || error instanceof ModelStoreError) && MESSAGES[error.code]) return MESSAGES[error.code];
  if (error instanceof VoiceError && VOICE_MESSAGES[error.code]) return VOICE_MESSAGES[error.code];
  // The helper's and the decoder's errors carry their plain message.
  if (error instanceof HelperError || error instanceof DecodeError) return error.message;
  if (error instanceof EngineStartError) return "The voice engine could not start. Reload the page, then press Continue.";
  if (error instanceof EngineRepeatError) {
    return "The voice engine failed the same way in two chapters. Reload the page, then press Continue. If it happens again, choose another voice.";
  }
  if (error instanceof EngineRunError) return "The voice engine stopped. Try again.";
  // A storage write that found the device full (a voice, a narration file).
  if (error?.name === "QuotaExceededError") return "There is not enough space on this device.";
  if (error?.message === M4B_TOO_LARGE) return "This audiobook is too large for one M4B file. Split the book into smaller files and add each one.";
  return `Something went wrong: ${error?.message ?? error}`;
}
