import { chunkCharsFor } from "../catalogue/catalogue.js";
import { splitIntoChunks } from "./chunker.js";
import { sampleFor } from "./samples.js";
import { speechText } from "./speech-text.js";

export const BOOK_SAMPLE_MIN_CHARS = 400;

/** The first chunk that the model would read of the text; null when it gives none. */
const firstChunk = (text, entry, language) =>
  splitIntoChunks(speechText(text, language), { maxChars: chunkCharsFor(entry, language), locale: language })[0] ?? null;

/**
 * The text of "Hear it read from your book": the first chunk of the first chapter with a real page of text.
 * @param {{ title: string, text: string }[]} chapters
 * @returns {string | null} null when no chapter has text
 */
export function bookSampleText(chapters, entry, language) {
  const texts = chapters.map((c) => c.text.trim());
  const text = texts.find((t) => t.length >= BOOK_SAMPLE_MIN_CHARS) ?? texts.find((t) => t.length > 0);
  if (text === undefined) return null;
  return firstChunk(text, entry, language);
}

/**
 * The text of the Text tab's "Hear it": the first chunk of the typed text, or the language's sample sentence when the
 * box is empty.
 * @param {string} text @param {import("../catalogue/catalogue.js").ModelEntry} entry @param {string} language
 * @returns {string | null} null for an empty box in a language with no sample sentence
 */
export function typedSampleText(text, entry, language) {
  const typed = text.trim();
  return typed === "" ? sampleFor(language) : firstChunk(typed, entry, language);
}
