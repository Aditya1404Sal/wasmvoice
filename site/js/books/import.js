import { BookError } from "./book.js";
import { parseEpub } from "./epub.js";
import { parseTxt } from "./txt.js";

/**
 * Read a dropped file as a book, by its extension.
 * @param {{ name: string, arrayBuffer(): Promise<ArrayBuffer> }} file
 * @returns {Promise<import("./book.js").Book>}
 */
export async function importBook(file) {
  const ext = /\.([^./\\]*)$/.exec(file.name)?.[1].toLowerCase();
  if (ext === "pdf") throw new BookError("pdf", "PDF files come later");
  if (ext !== "epub" && ext !== "txt") throw new BookError("type", `cannot read .${ext ?? ""} files`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const book = ext === "epub" ? await parseEpub(bytes, { fileName: file.name }) : parseTxt(bytes, { fileName: file.name });
  if (!book.chapters.length) throw new BookError("empty", "the book has no text");
  return book;
}
