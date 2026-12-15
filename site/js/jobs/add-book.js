// A dropped file becomes a book on the shelf; the space a book needs.
import { charsPerSecond, findModel } from "../catalogue/catalogue.js";
import { aacBitrate } from "../audio/bitrate.js";
import { BookError } from "../books/book.js";
import { spaceNeeded } from "../text/narration.js";
import { pickModel } from "../voices/choice.js";
import { chunkCounts } from "./convert-book.js";
import { guessLanguage } from "../text/language-guess.js";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../voices/choice.js").Choice} Choice
 */

/**
 * Reads the file as a book and puts it on the shelf with the model and voice for its language: the person's
 * choice for books, else the recommendation (pickModel). When no model on this device speaks the language,
 * the book gets `fallback`, is set to "paused", and the language error comes back. A book with no language in
 * its file (TXT, or a code like "und") gets the guess of its first 2000 characters (`deps.guess` replaces the real guess in tests).
 * @param {{ file: { name: string, arrayBuffer(): Promise<ArrayBuffer> }, defaultLanguage: string,
 *   catalogue: { models: ModelEntry[] }, deviceClass: "computer" | "phone", choice: Choice | null,
 *   ownVoices?: import("../voices/choice.js").OwnVoice[],
 *   recommendFor: (input: { purpose: "book", language: string }) => { recommendedId: string | null },
 *   fallback: Choice, deps: { shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   importBook: typeof import("../books/import.js").importBook,
 *   guess?: (text: string) => Promise<{ language: string | null }> } }} input
 * @returns {Promise<{ item: ShelfItem, error: BookError | null }>}
 */
export async function addBookFromFile({ file, defaultLanguage, catalogue, deviceClass, choice, ownVoices = [], recommendFor, fallback, deps }) {
  const book = await deps.importBook(file);
  const language = namedLanguage(book.language) ?? (await guessBookLanguage(book, defaultLanguage, deps.guess)) ?? defaultLanguage;
  const picked = pickModel(catalogue, {
    language, deviceClass, choice, ownVoices, recommendation: recommendFor({ purpose: "book", language }),
  });
  const { modelId, voice } = picked ?? fallback;
  const counts = chunkCounts({ chapters: book.chapters, entry: findModel(catalogue, modelId), language });
  const item = await deps.shelf.addBook({ book, language, modelId, voice, chunkCounts: counts });
  if (picked) return { item, error: null };
  return {
    item: await deps.shelf.update(item.id, { state: "paused" }),
    error: new BookError("language", `no model on this device speaks ${language}`),
  };
}

/** ISO 639 codes that name no language (undetermined, multiple, uncoded, no linguistic content) count as missing. */
const NO_LANGUAGE = new Set(["und", "mul", "mis", "zxx"]);
const namedLanguage = (code) => (code && !NO_LANGUAGE.has(code.toLowerCase()) ? code : null);

/** The guess for the first 2000 characters of the book's text; the default language stands in for the browser's. */
async function guessBookLanguage(book, defaultLanguage, guess) {
  const text = book.chapters.map((c) => c.text).join("\n\n").slice(0, 2000);
  const ask = guess ?? ((t) => guessLanguage(t, { detector: globalThis.LanguageDetector, navigatorLanguage: defaultLanguage }));
  return (await ask(text)).language;
}

/**
 * Bytes of free storage a book needs: the model download as for a narration, and the AAC audio at the
 * language's characters a second plus a quarter for the files and the metadata (books store no WAV).
 * @param {{ textLength: number, entry: ModelEntry, language: string, voice?: string, modelStored: boolean }} input
 * @returns {{ model: number, output: number }}
 */
export function bookSpaceNeeded({ textLength, entry, language, voice, modelStored }) {
  const { model } = spaceNeeded({ textLength, entry, language, voice, modelStored });
  return { model, output: Math.ceil((1.25 * (textLength / charsPerSecond(language)) * aacBitrate(entry.sampleRate)) / 8) };
}
