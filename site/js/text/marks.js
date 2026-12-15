// Private-use markers the importers put in chapter text; they are never shown or spoken.
export const LISTING_START = "\uE000";
export const LISTING_END = "\uE001";
export const INLINE_START = "\uE002";
export const INLINE_END = "\uE003";
export const TABLE_START = "\uE004";
export const TABLE_END = "\uE005";
export const CELL = "\uE006";
export const HEADER = "\uE007";

export const CODE_SYMBOL_SHARE = 0.03;
export const PROGRAMMING_BOOK_LISTINGS = 3;

const CODE_SYMBOLS = new Set("(){}[]<>=;/\\|&*+_$#@^~%");
const LISTING = new RegExp(`${LISTING_START}([^${LISTING_END}]*)(?:${LISTING_END}|$)`, "g");
const INLINE = new RegExp(`${INLINE_START}([^${INLINE_END}]*)(?:${INLINE_END}|$)`, "g");
const TABLE = new RegExp(`${TABLE_START}([^${TABLE_END}]*)(?:${TABLE_END}|$)`, "g");
const MARKS = /[\uE000-\uE007]/g;
const LISTING_MIN_LINES = 2;
const LISTING_MIN_CHARS = 30;

/** A book's own text without the characters the markers use, so none of them is taken for a marker. */
export const stripMarks = (text) => text.replace(MARKS, "");

const CLOSES = { [LISTING_START]: LISTING_END, [INLINE_START]: INLINE_END, [TABLE_START]: TABLE_END };

/** Each start marker is closed by its own end marker, in order, and cells and headers are inside a table. */
export function wholeMarks(text) {
  const open = [];
  for (const mark of text.match(MARKS) ?? []) {
    if (CLOSES[mark]) open.push(CLOSES[mark]);
    else if (mark === CELL || mark === HEADER) {
      if (!open.includes(TABLE_END)) return false;
    } else if (open.pop() !== mark) return false;
  }
  return open.length === 0;
}

/** A listing has a letter or digit; a drawing or a scene break such as `* * *` is none. @param {string[]} lines */
export const isListing = (lines) => /[\p{L}\p{N}]/u.test(lines.join(""));

/** A listing counts toward a programming book with 2 non-blank lines or 30 non-space characters, and code symbols. */
function countsAsCode(lines) {
  const enough = lines.filter((l) => l.trim()).length >= LISTING_MIN_LINES
    || lines.join("").replace(/\s/g, "").length >= LISTING_MIN_CHARS;
  return enough && isListing(lines) && looksLikeCode(lines);
}

/** @param {string[]} lines @returns {string} */
export const markListing = (lines) => LISTING_START + lines.join("\n") + LISTING_END;

/** @param {string} code @returns {string} */
export const markInline = (code) => INLINE_START + code + INLINE_END;

/** @param {{ header: string[] | null, rows: string[][] }} table @returns {string} */
export function markTable({ header, rows }) {
  const lines = rows.map((row) => row.join(CELL));
  if (header) lines.unshift(HEADER + header.join(CELL));
  return TABLE_START + lines.join("\n") + TABLE_END;
}

/** @param {string[]} lines @returns {boolean} symbols are at least 3 % of the non-space characters */
export function looksLikeCode(lines) {
  const chars = [...lines.join("")].filter((c) => !/\s/.test(c));
  if (chars.length === 0) return false;
  return chars.filter((c) => CODE_SYMBOLS.has(c)).length / chars.length >= CODE_SYMBOL_SHARE;
}

/**
 * Each non-empty line trimmed, ended with a full stop unless it ends with `. ! ? : ; ,`, joined by spaces.
 * @param {string[]} lines @returns {string}
 */
export const plainSentences = (lines) =>
  lines.map((l) => l.trim()).filter(Boolean).map((l) => (/[.!?:;,]$/.test(l) ? l : `${l}.`)).join(" ");

/** A table's rows as plain sentences: each row's non-empty cells joined by spaces. */
const plainRows = (body) =>
  plainSentences(body.split("\n").map((row) => row.replace(HEADER, "").split(CELL).filter((cell) => cell.trim()).join(" ")));

/**
 * A book with fewer than 3 code-like listings (see `countsAsCode`) is not a programming book:
 * its listings become plain text and its inline code plain words. Tables stay, unless `plainTables`
 * (tables found by layout) makes them plain rows.
 * @param {{ title: string, text: string }[]} chapters
 * @param {{ plainTables?: boolean }} [options]
 * @returns {{ title: string, text: string }[]}
 */
export function codeOnlyInProgrammingBooks(chapters, { plainTables = false } = {}) {
  let listings = 0;
  for (const { text } of chapters) {
    for (const m of text.matchAll(LISTING)) {
      const lines = m[1].split("\n");
      if (countsAsCode(lines)) listings++;
    }
  }
  if (listings >= PROGRAMMING_BOOK_LISTINGS) return chapters;
  return chapters.map((c) => {
    const text = c.text.replace(LISTING, (_, body) => plainSentences(body.split("\n"))).replace(INLINE, "$1");
    return { ...c, text: plainTables ? text.replace(TABLE, (_, body) => plainRows(body)) : text };
  });
}
