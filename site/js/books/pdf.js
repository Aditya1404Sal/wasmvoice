import { primary } from "../catalogue/catalogue.js";
import { codeOnlyInProgrammingBooks } from "../text/marks.js";
import { BookError } from "./book.js";
import { pdfChapters } from "./pdf-chapters.js";
import { pageLines, pdfPageTexts } from "./pdf-layout.js";

const VENDOR = "/vendor/pdfjs/";
const MIN_CHARS = 20;

/** @param {any} error @returns {BookError | null} the book error for a pdf.js error, or null for any other */
export function mapPdfError(error) {
  if (error?.name === "PasswordException") return new BookError("drm", "the PDF needs a password");
  if (error?.name === "InvalidPDFException") return new BookError("pdf-damaged", "the PDF file is damaged");
  return null;
}

/** The page index an outline item points to, or -1. */
async function pageIndexOf(pdf, dest) {
  try {
    const target = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    const ref = target?.[0];
    if (ref === null || ref === undefined) return -1;
    return typeof ref === "object" ? await pdf.getPageIndex(ref) : ref;
  } catch {
    return -1;
  }
}

/** An outline item with its page, or null when it has no page or no title. */
async function resolved(pdf, item) {
  const pageIndex = await pageIndexOf(pdf, item.dest);
  return pageIndex >= 0 && item.title?.trim() ? { title: item.title.trim(), pageIndex } : null;
}

/** @returns {Promise<{ title: string, pageIndex: number, children: { title: string, pageIndex: number }[] }[] | null>} the top-level items and their direct children */
export async function outlineOf(pdf) {
  const out = [];
  for (const item of (await pdf.getOutline()) ?? []) {
    const top = await resolved(pdf, item);
    if (!top) continue;
    const children = [];
    for (const child of item.items ?? []) {
      const c = await resolved(pdf, child);
      if (c) children.push(c);
    }
    out.push({ ...top, children });
  }
  return out.length ? out : null;
}

/**
 * Read a text PDF as a book: its text rebuilt from the page layout, chapters from its outline, else every 10 pages.
 * Code stays marked only in a programming book.
 * @param {Uint8Array} bytes
 * @param {{ fileName: string }} options
 * @returns {Promise<import("./book.js").Book>}
 */
export async function parsePdf(bytes, { fileName }) {
  const pdfjs = await import("/vendor/pdfjs/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = `${VENDOR}pdf.worker.mjs`;
  const task = pdfjs.getDocument({ data: bytes, cMapUrl: `${VENDOR}cmaps/`, cMapPacked: true, isEvalSupported: false, disableFontFace: true });
  try {
    const pdf = await task.promise;
    // Only each page's lines are kept, not its text items.
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      pages.push(pageLines(await page.getTextContent()));
      page.cleanup();
    }
    const pageTexts = pdfPageTexts(pages);
    if (pageTexts.join("").replace(/\s/g, "").length < MIN_CHARS) throw new BookError("pdf", "the PDF has no text");
    const info = (await pdf.getMetadata()).info ?? {};
    const lang = primary(String(info.Language ?? ""));
    return {
      title: String(info.Title ?? "").trim() || fileName.replace(/\.[^./\\]*$/, ""),
      author: String(info.Author ?? "").trim(),
      language: /^[a-z]{2,3}$/.test(lang) ? lang : null,
      // A table found by layout alone is read as a table only in a programming book.
      chapters: codeOnlyInProgrammingBooks(pdfChapters({ pageTexts, outline: await outlineOf(pdf) }), { plainTables: true }),
      cover: null,
    };
  } catch (error) {
    throw mapPdfError(error) ?? error;
  } finally {
    // A failing destroy must not hide the real error.
    await task.destroy().catch(() => {});
  }
}
