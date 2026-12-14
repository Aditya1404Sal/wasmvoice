import { cleanChapters, splitIntoParts } from "./book.js";
import { stripMarks } from "../text/marks.js";

const WORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty";
const WORD_HEADING = new RegExp(`^(chapter|part|book)\\s+([0-9]+|[ivxlcdm]+|${WORDS})\\b`, "i");
// A bare numeral, or a numeral with a dot and a title. "I went home." is no heading.
const ROMAN_HEADING = /^[IVXLC]+\.?$|^[IVXLC]+\.\s+\S.*$/;

/**
 * Read a TXT file as a book. Chapters come from lines that look like chapter titles.
 * @param {Uint8Array} bytes
 * @param {{ fileName: string }} options
 * @returns {import("./book.js").Book}
 */
export function parseTxt(bytes, { fileName }) {
  // The book's own private-use characters go, so speech never takes one for a code marker.
  const all = stripMarks(new TextDecoder("utf-8").decode(bytes)).replace(/\r\n?/g, "\n");
  const { body, title: gTitle, author } = stripGutenberg(all);
  const title = gTitle || fileName.replace(/\.[^./\\]*$/, "");
  const paragraphs = body.split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
  const headings = paragraphs.filter(isHeading).length;

  let chapters;
  if (headings >= 2) {
    chapters = [{ title, text: "" }];
    for (const p of paragraphs) {
      if (isHeading(p)) chapters.push({ title: p, text: p });
      else {
        const last = chapters[chapters.length - 1];
        last.text += (last.text ? "\n\n" : "") + p;
      }
    }
  } else {
    const parts = splitIntoParts(paragraphs.join("\n\n"));
    chapters = parts.map((text, i) => ({ title: parts.length === 1 ? title : `Part ${i + 1}`, text }));
  }
  return { title, author, language: null, chapters: cleanChapters(chapters), cover: null };
}

function isHeading(paragraph) {
  return !paragraph.includes("\n") && paragraph.length <= 80 && (WORD_HEADING.test(paragraph) || ROMAN_HEADING.test(paragraph));
}

/** The line indexes of the Project Gutenberg START marker (-1 when there is none) and of the END marker after it (else the line count). */
export function gutenbergBounds(lines) {
  const start = lines.findIndex((l) => /^\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK/i.test(l));
  if (start < 0) return { start, end: lines.length };
  const end = lines.findIndex((l, i) => i > start && /^\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/i.test(l));
  return { start, end: end < 0 ? lines.length : end };
}

/** The text between the Project Gutenberg markers, with the header's title and author. */
function stripGutenberg(text) {
  const lines = text.split("\n");
  const { start, end } = gutenbergBounds(lines);
  if (start < 0) return { body: text, title: "", author: "" };
  const header = (key) => lines.slice(0, start).find((l) => l.startsWith(`${key}:`))?.slice(key.length + 1).trim() ?? "";
  return { body: lines.slice(start + 1, end).join("\n"), title: header("Title"), author: header("Author") };
}
