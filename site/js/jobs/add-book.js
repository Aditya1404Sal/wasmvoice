// A dropped file becomes a book on the shelf; the default language and the space a book needs.
import { supportsLanguage } from "../catalogue/catalogue.js";
import { aacBitrate } from "../audio/bitrate.js";
import { spaceNeeded } from "../text/narration.js";
import { chunkCounts } from "./convert-book.js";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 */

/**
 * @param {ModelEntry} entry
 * @param {string} navigatorLanguage for example "fr-CA"
 * @returns {string} the primary tag of `navigatorLanguage` when the entry speaks it, else "en"
 */
export function defaultLanguageFor(entry, navigatorLanguage) {
  const own = String(navigatorLanguage).toLowerCase().split(/[-_]/)[0];
  return own && supportsLanguage(entry, own) ? own : "en";
}

/**
 * Reads the file as a book and puts it on the shelf. A book in a language the voice cannot speak is set to "paused".
 * @param {{ file: { name: string, arrayBuffer(): Promise<ArrayBuffer> }, entry: ModelEntry, voice: string,
 *   defaultLanguage: string, deps: { shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   importBook: typeof import("../books/import.js").importBook } }} input
 * @returns {Promise<{ item: ShelfItem, supported: boolean }>}
 */
export async function addBookFromFile({ file, entry, voice, defaultLanguage, deps }) {
  const book = await deps.importBook(file);
  const language = book.language ?? defaultLanguage;
  const counts = chunkCounts({ chapters: book.chapters, entry, language });
  let item = await deps.shelf.addBook({ book, language, modelId: entry.id, voice, chunkCounts: counts });
  const supported = supportsLanguage(entry, language);
  if (!supported) item = await deps.shelf.update(item.id, { state: "paused" });
  return { item, supported };
}

/**
 * Bytes of free storage a book needs: the model download as for a narration, and the AAC audio at
 * 16 characters per second plus a quarter for the files and the metadata (books store no WAV).
 * @param {{ textLength: number, entry: ModelEntry, modelStored: boolean }} input
 * @returns {{ model: number, output: number }}
 */
export function bookSpaceNeeded({ textLength, entry, modelStored }) {
  const { model } = spaceNeeded({ textLength, entry, modelStored });
  return { model, output: Math.ceil((1.25 * (textLength / 16) * aacBitrate(entry.sampleRate)) / 8) };
}
