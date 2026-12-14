/**
 * @typedef {{ title: string, text: string }} Chapter
 * @typedef {{
 *   title: string,
 *   author: string,
 *   language: string | null,
 *   chapters: Chapter[],
 *   cover: { type: "image/jpeg" | "image/png", bytes: Uint8Array } | null,
 * }} Book
 * `language` is a primary language subtag in lower case ("fr"), or null.
 */

/** Why a file cannot become a book. */
export class BookError extends Error {
  /** @param {"type"|"pdf"|"pdf-damaged"|"zip"|"epub"|"drm"|"empty"|"language"|"space"} code @param {string} [message] */
  constructor(code, message = code) {
    super(message);
    this.name = "BookError";
    this.code = code;
  }
}

/** The longest part of a book without chapter lines. */
export const PART_CHARS = 20000;

/**
 * Normalise chapters: line ends, trimmed text, no empty chapters, plain titles.
 * @param {Chapter[]} chapters
 * @returns {Chapter[]}
 */
export function cleanChapters(chapters) {
  const kept = [];
  for (const chapter of chapters) {
    const text = String(chapter.text ?? "").replace(/\r\n?/g, "\n").trim();
    if (!text) continue;
    kept.push({ title: String(chapter.title ?? "").replace(/\s+/g, " ").trim(), text });
  }
  return kept.map((c, i) => ({ title: c.title || `Chapter ${i + 1}`, text: c.text }));
}

/**
 * Cut text into parts of at most `maxChars`: at the last blank line before the
 * limit, else the last sentence end, else the last space, else at the limit.
 * @param {string} text
 * @param {number} [maxChars]
 * @returns {string[]}
 */
export function splitIntoParts(text, maxChars = PART_CHARS) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars + 1);
    const at = lastBlankLine(window) ?? lastSentenceEnd(window) ?? lastSpace(window) ?? safeLimit(rest, maxChars);
    const part = rest.slice(0, at).trim();
    if (part) parts.push(part);
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function lastBlankLine(window) {
  let at = null;
  for (const m of window.matchAll(/\n[ \t]*\n/g)) if (m.index > 0) at = m.index;
  return at;
}

function lastSentenceEnd(window) {
  let at = null;
  for (const m of window.matchAll(/[.!?] /g)) at = m.index + 1;
  return at;
}

function lastSpace(window) {
  const at = window.search(/\s\S*$/);
  return at > 0 ? at : null;
}

function safeLimit(rest, maxChars) {
  const last = rest.charCodeAt(maxChars - 1);
  return last >= 0xd800 && last <= 0xdbff && maxChars > 1 ? maxChars - 1 : maxChars;
}
