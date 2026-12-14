// Page texts rebuilt from the positions and fonts of pdf.js text content (lines, headings, listings, inline code).
import { markInline, markListing } from "../text/marks.js";

const SAME_LINE = 0.45;
const SPACE_GAP = 0.12;
const MARKER_SIZE = 0.9;
const MARKER_RAISE = 0.2;
const EDGE_PAGES_MIN = 3;
const EDGE_PAGES_SHARE = 0.2;
const TITLE_HEIGHT = 2;
const TITLE_PAGES_NEAR = 5;
const TITLE_PAGES_MIN = 2;
const HEADING_SIZE = 1.15;
const NUMBERED_HEADING_SIZE = 0.5;
const SMALL_SIZE = 0.8;
const EMPTY_LINE_GAP = 2.5;
const PARAGRAPH_GAP = 1.9;
const PARAGRAPH_INDENT = 0.8;
const SHORT_LINE = 0.6;
// Advance of a standard fixed-pitch font (Courier), for a listing with no word of 3 or more characters.
const MONO_ADVANCE = 0.6;

const MARKER = /^[\d*†‡,]+$/;
// 1 to 4 digits, or a lower-case roman numeral up to 39.
const PAGE_NUMBER = /^(?:\d{1,4}|(?=.)x{0,3}(?:ix|iv|v?i{0,3}))$/;
const NUMBERED_HEADING = /^\d+(\.\d+)+\s/;
const SENTENCE_END = /[.!?:;,]$/;
const PARAGRAPH_END = /[.!?:"”)]$/;
const FOOTNOTE = /^Footnote (\d+)m(?=\p{Lu})/u;

/**
 * One text line of a page. Pieces are runs of prose or of mono words, with their spaces; spaces sit in prose pieces.
 * `proseChars` counts the characters of non-mono words by size (rule 5).
 * @typedef {{ x: number, y: number, end: number, size: number, mono: boolean, oneFont: boolean, charWidth: number,
 *   pieces: { text: string, mono: boolean }[], proseChars: [number, number][] }} Line
 */

const round1 = (n) => Math.round(n * 10) / 10;
const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
const mostCommon = (map) => [...map].reduce((best, e) => (e[1] > best[1] ? e : best), [0, 0])[0];
const plainOf = (line) => line.pieces.map((p) => p.text).join("");

/** Rule 1: each run split into words; a word's x is its share of the run's width. */
function wordsOf({ items, styles }) {
  const words = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.str) continue;
    const [, , c, d, x, y] = item.transform;
    const size = Math.hypot(c, d);
    const mono = styles[item.fontName]?.fontFamily === "monospace";
    const per = item.width / item.str.length;
    for (const m of item.str.matchAll(/\S+/g)) {
      words.push({ str: m[0], x: x + per * m.index, end: x + per * (m.index + m[0].length), y, size, mono, font: item.fontName });
    }
  }
  return words;
}

/** Rules 3 and 4: one line from its words, without footnote markers; mono words next to each other are one piece. */
function lineOf({ y, size, words }) {
  const kept = words
    .filter((w) => !(w.size < MARKER_SIZE * size && w.y > y + MARKER_RAISE * size && MARKER.test(w.str)))
    .sort((a, b) => a.x - b.x);
  const pieces = [];
  const chars = new Map();
  kept.forEach((w, i) => {
    const space = i > 0 && w.x - kept[i - 1].end > SPACE_GAP * w.size ? " " : "";
    const last = pieces.at(-1);
    if (last?.mono === w.mono) last.text += space + w.str;
    else if (w.mono) {
      if (last) last.text += space;
      pieces.push({ text: w.str, mono: true });
    } else pieces.push({ text: space + w.str, mono: false });
    if (!w.mono) add(chars, round1(w.size), w.str.length);
  });
  const wide = kept.find((w) => w.str.length >= 3 && w.end > w.x);
  return {
    x: kept[0].x, y, end: kept.at(-1).end, size,
    mono: pieces.length === 1 && pieces[0].mono,
    oneFont: kept.every((w) => w.font === kept[0].font),
    charWidth: wide ? (wide.end - wide.x) / wide.str.length : 0,
    pieces,
    proseChars: [...chars],
  };
}

/**
 * Rules 1-4 for one page: its lines, top to bottom. Plain data, so the caller can drop the page's items.
 * @param {{ items: object[], styles: Record<string, { fontFamily?: string }> }} content from `page.getTextContent()`
 * @returns {Line[]}
 */
export function pageLines(content) {
  const groups = [];
  let line = null;
  for (const w of wordsOf(content).sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (line && Math.abs(line.y - w.y) <= SAME_LINE * Math.max(line.size, w.size)) {
      line.words.push(w);
      // The baseline is the y of the line's largest words.
      if (w.size > line.size) Object.assign(line, { size: w.size, y: w.y });
    } else groups.push((line = { y: w.y, size: w.size, words: [w] }));
  }
  return groups.map(lineOf);
}

/** Rule 6: headers, footers, page numbers and running titles at the page edges go; code lines stay. */
function dropRepeated(pages) {
  const edges = pages.map((lines) => lines
    .filter((l, i) => !l.mono && (i < 2 || i >= lines.length - 2))
    .map((line) => {
      const plain = plainOf(line);
      return { line, plain, key: plain.replace(/\d+/g, "#") };
    }));
  const pagesWith = new Map();
  for (const page of edges) for (const key of new Set(page.map((e) => e.key))) add(pagesWith, key, 1);
  const min = Math.max(EDGE_PAGES_MIN, EDGE_PAGES_SHARE * pages.length);
  const runningTitle = ({ line, key }, p) => {
    let near = 0;
    for (let q = Math.max(0, p - TITLE_PAGES_NEAR); q <= Math.min(pages.length - 1, p + TITLE_PAGES_NEAR); q++) {
      if (q !== p && edges[q].some((e) => e.key === key && Math.abs(e.line.y - line.y) <= TITLE_HEIGHT)) near++;
    }
    return near >= TITLE_PAGES_MIN;
  };
  return pages.map((lines, p) => {
    const drop = new Set(edges[p]
      .filter((e) => pagesWith.get(e.key) >= min || PAGE_NUMBER.test(e.plain) || runningTitle(e, p))
      .map((e) => e.line));
    return lines.filter((l) => !drop.has(l));
  });
}

/** Rule 7. */
function kindOf(line, body) {
  if (line.mono) return "code";
  if (line.size >= HEADING_SIZE * body) return "heading";
  if (line.oneFont && line.size >= body - NUMBERED_HEADING_SIZE && NUMBERED_HEADING.test(plainOf(line))) return "heading";
  if (line.size <= SMALL_SIZE * body) return "small";
  return "paragraph";
}

/** Rules 8 and 9: code lines in a row are one listing; prose splits at a gap, an indent or a footnote. */
function startsBlock(line, kind, last) {
  if (last?.kind !== kind) return true;
  if (kind === "code") return false;
  const prev = last.lines.at(-1);
  if (prev.y - line.y > PARAGRAPH_GAP * line.size) return true;
  // The indent rule is for body paragraphs: headings may be centred and footnotes may hang.
  if (kind === "paragraph") return line.x > prev.x + PARAGRAPH_INDENT * line.size;
  return kind === "small" && FOOTNOTE.test(plainOf(line));
}

function blocksOf(lines, kindOfLine) {
  const blocks = [];
  for (const line of lines) {
    const kind = kindOfLine(line);
    if (startsBlock(line, kind, blocks.at(-1))) blocks.push({ kind, lines: [line] });
    else blocks.at(-1).lines.push(line);
  }
  return blocks;
}

/**
 * Rule 10: a page's last paragraph, also when small blocks follow it, takes the next page's first paragraph
 * when it goes on. It keeps its place, before those small blocks.
 */
function joinPages(pages) {
  let open = null;
  for (const blocks of pages) {
    const first = blocks[0];
    if (open && first?.kind === "paragraph"
      && (!PARAGRAPH_END.test(plainOf(open.lines.at(-1))) || /^\p{Ll}/u.test(plainOf(first.lines[0])))) {
      open.lines.push(...first.lines);
      blocks.shift();
    }
    // A page with only small blocks left keeps the paragraph open for the page after it.
    const tail = blocks.findLast((b) => b.kind !== "small");
    if (tail) open = tail.kind === "paragraph" ? tail : null;
  }
}

/** Rule 8: a listing's lines with indentation as spaces and an empty line at a large gap. */
function listing(lines) {
  const left = Math.min(...lines.map((l) => l.x));
  const charWidth = lines.find((l) => l.charWidth > 0)?.charWidth ?? MONO_ADVANCE * lines[0].size;
  const out = [];
  lines.forEach((l, i) => {
    if (i > 0 && lines[i - 1].y - l.y > EMPTY_LINE_GAP * l.size) out.push("");
    out.push(" ".repeat(Math.round((l.x - left) / charWidth)) + plainOf(l));
  });
  return markListing(out);
}

/**
 * Rules 9 and 11: prose lines joined. Inline code that wraps stays one piece; a line-end hyphen goes;
 * a short line ends a sentence.
 */
function prose({ kind, lines }, bodyWidth) {
  // A heading that wraps is one title, so its short lines do not end sentences.
  const short = kind === "heading" ? 0 : SHORT_LINE * bodyWidth;
  const out = lines[0].pieces.map((p) => ({ ...p }));
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const [first, ...rest] = lines[i].pieces.map((p) => ({ ...p }));
    const last = out.at(-1);
    if (last.mono && first.mono) last.text += ` ${first.text}`;
    else if (!last.mono && !first.mono && /\p{Ll}-$/u.test(last.text) && /^\p{Ll}/u.test(first.text)) {
      last.text = last.text.slice(0, -1) + first.text;
    } else {
      out.push({ text: a.end - a.x < short && !SENTENCE_END.test(plainOf(a)) ? ". " : " ", mono: false }, first);
    }
    out.push(...rest);
  }
  const text = out.map((p) => (p.mono ? markInline(p.text) : p.text)).join("");
  return kind === "small" ? text.replace(FOOTNOTE, "Footnote $1: ") : text;
}

/**
 * Rules 5-11 over the whole book: one marked text per page, blocks separated by blank lines.
 * A paragraph that goes on over a page break belongs to the earlier page.
 * @param {Line[][]} pages each page's lines from `pageLines`
 * @returns {string[]}
 */
export function pdfPageTexts(pages) {
  const sizes = new Map();
  for (const lines of pages) for (const line of lines) for (const [size, n] of line.proseChars) add(sizes, size, n);
  const body = mostCommon(sizes);
  const kindOfLine = (line) => kindOf(line, body);
  const kept = dropRepeated(pages);
  const widths = new Map();
  for (const lines of kept) {
    for (const line of lines) {
      if (kindOfLine(line) === "paragraph" && round1(line.size) === body) add(widths, Math.round(line.end - line.x), 1);
    }
  }
  const bodyWidth = mostCommon(widths);
  const blocks = kept.map((lines) => blocksOf(lines, kindOfLine));
  joinPages(blocks);
  return blocks.map((page) => page.map((b) => (b.kind === "code" ? listing(b.lines) : prose(b, bodyWidth))).join("\n\n"));
}
