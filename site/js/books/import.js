import { BookError } from "./book.js";
import { parseEpub } from "./epub.js";
import { parsePdf } from "./pdf.js";
import { parseTxt } from "./txt.js";

/**
 * Read a dropped file as a book, by its extension.
 * @param {{ name: string, arrayBuffer(): Promise<ArrayBuffer> }} file
 * @returns {Promise<import("./book.js").Book>}
 */
export async function importBook(file) {
  const ext = /\.([^./\\]*)$/.exec(file.name)?.[1].toLowerCase();
  if (ext !== "epub" && ext !== "pdf" && ext !== "txt") throw new BookError("type", `cannot read .${ext ?? ""} files`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const options = { fileName: file.name };
  const book = ext === "epub" ? await parseEpub(bytes, options) : ext === "pdf" ? await parsePdf(bytes, options) : parseTxt(bytes, options);
  if (!book.chapters.length) throw new BookError("empty", "the book has no text");
  return book;
}
