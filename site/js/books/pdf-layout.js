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
const PAGE_NUMBER = /^(?:\d{1,4}|(?=[ivxlcdm])m{0,4}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3}))$/i;
const NUMBERED_HEADING = /^\d+(\.\d+)+\s/;
const SENTENCE_END = /[.!?:;,]$/;
const PARAGRAPH_END = /[.!?:"”)]$/;
const FOOTNOTE = /^Footnote (\d+)m(?=\p{Lu})/u;

const round1 = (n) => Math.round(n * 10) / 10;
const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
const mostCommon = (map) => [...map].reduce((best, e) => (e[1] > best[1] ? e : best), [0, 0])[0];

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

/** Rules 3 and 4: one line from its words, without footnote markers; counts prose characters by size. */
function lineOf({ y, size, words }, sizes) {
  const kept = words
    .filter((w) => !(w.size < MARKER_SIZE * size && w.y > y + MARKER_RAISE * size && MARKER.test(w.str)))
    .sort((a, b) => a.x - b.x);
  const mono = kept.every((w) => w.mono);
  let text = "";
  let plain = "";
  kept.forEach((w, i) => {
    const space = i > 0 && w.x - kept[i - 1].end > SPACE_GAP * w.size ? " " : "";
    text += space + (w.mono && !mono ? markInline(w.str) : w.str);
    plain += space + w.str;
    if (!w.mono) add(sizes, round1(w.size), w.str.length);
  });
  const wide = kept.find((w) => w.str.length >= 3 && w.end > w.x);
  return {
    y, size, x: kept[0].x, end: kept.at(-1).end, mono, text, plain,
    oneFont: kept.every((w) => w.font === kept[0].font),
    charWidth: wide ? (wide.end - wide.x) / wide.str.length : 0,
  };
}

/** A page's lines, top to bottom; words within a line's tolerance of its baseline join it. */
function linesOf(content, sizes) {
  const groups = [];
  let line = null;
  for (const w of wordsOf(content).sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (line && Math.abs(line.y - w.y) <= SAME_LINE * Math.max(line.size, w.size)) {
      line.words.push(w);
      // The baseline is the y of the line's largest words.
      if (w.size > line.size) Object.assign(line, { size: w.size, y: w.y });
    } else groups.push((line = { y: w.y, size: w.size, words: [w] }));
  }
  return groups.map((g) => lineOf(g, sizes));
}

/** Rule 6: headers, footers, page numbers and running titles at the page edges go; code lines stay. */
function dropRepeated(pages) {
  const edges = pages.map((lines) =>
    lines.filter((l, i) => !l.mono && (i < 2 || i >= lines.length - 2)).map((line) => ({ line, key: line.plain.replace(/\d+/g, "#") })));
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
      .filter((e) => pagesWith.get(e.key) >= min || PAGE_NUMBER.test(e.line.plain) || runningTitle(e, p))
      .map((e) => e.line));
    return lines.filter((l) => !drop.has(l));
  });
}

/** Rule 7. */
function kindOf(line, body) {
  if (line.mono) return "code";
  if (line.size >= HEADING_SIZE * body) return "heading";
  if (NUMBERED_HEADING.test(line.plain) && line.oneFont && line.size >= body - NUMBERED_HEADING_SIZE) return "heading";
  if (line.size <= SMALL_SIZE * body) return "small";
  return "paragraph";
}

/** Rules 8 and 9: code lines in a row are one listing; prose splits at a gap, an indent or a footnote. */
function startsBlock(line, last) {
  if (last?.kind !== line.kind) return true;
  if (line.kind === "code") return false;
  const prev = last.lines.at(-1);
  if (prev.y - line.y > PARAGRAPH_GAP * line.size) return true;
  // The indent rule is for body paragraphs: headings may be centred and footnotes may hang.
  if (line.kind === "paragraph") return line.x > prev.x + PARAGRAPH_INDENT * line.size;
  return line.kind === "small" && FOOTNOTE.test(line.plain);
}

function blocksOf(lines) {
  const blocks = [];
  for (const line of lines) {
    if (startsBlock(line, blocks.at(-1))) blocks.push({ kind: line.kind, lines: [line] });
    else blocks.at(-1).lines.push(line);
  }
  return blocks;
}

/** Rule 10: a paragraph at a page end takes the next page's first paragraph when it goes on. */
function joinPages(pages) {
  let last = null;
  for (const blocks of pages) {
    const first = blocks[0];
    if (last?.kind === "paragraph" && first?.kind === "paragraph"
      && (!PARAGRAPH_END.test(last.lines.at(-1).plain) || /^\p{Ll}/u.test(first.lines[0].plain))) {
      last.lines.push(...first.lines);
      blocks.shift();
    }
    if (blocks.length) last = blocks.at(-1);
  }
}

/** Rule 8: a listing's lines with indentation as spaces and an empty line at a large gap. */
function listing(lines) {
  const left = Math.min(...lines.map((l) => l.x));
  const charWidth = lines.find((l) => l.charWidth > 0)?.charWidth ?? MONO_ADVANCE * lines[0].size;
  const out = [];
  lines.forEach((l, i) => {
    if (i > 0 && lines[i - 1].y - l.y > EMPTY_LINE_GAP * l.size) out.push("");
    out.push(" ".repeat(Math.round((l.x - left) / charWidth)) + l.text);
  });
  return markListing(out);
}

/** Rules 9 and 11: prose lines joined; a line-end hyphen goes; a short line ends a sentence. */
function prose({ kind, lines }, bodyWidth) {
  // A heading that wraps is one title, so its short lines do not end sentences.
  const short = kind === "heading" ? 0 : SHORT_LINE * bodyWidth;
  let text = lines[0].text;
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    if (/\p{Ll}-$/u.test(a.text) && /^\p{Ll}/u.test(b.text)) text = text.slice(0, -1) + b.text;
    else text += (a.end - a.x < short && !SENTENCE_END.test(a.plain) ? ". " : " ") + b.text;
  }
  return kind === "small" ? text.replace(FOOTNOTE, "Footnote $1: ") : text;
}

/**
 * One marked text per page (spec 5.1 rules 1-11): blocks separated by blank lines, listings and inline code marked.
 * A paragraph that goes on over a page break belongs to the earlier page.
 * @param {{ items: object[], styles: Record<string, { fontFamily?: string }> }[]} contents
 * @returns {string[]}
 */
export function pdfPageTexts(contents) {
  const sizes = new Map();
  const pages = dropRepeated(contents.map((c) => linesOf(c, sizes)));
  const body = mostCommon(sizes);
  const widths = new Map();
  for (const lines of pages) {
    for (const line of lines) {
      line.kind = kindOf(line, body);
      if (line.kind === "paragraph" && round1(line.size) === body) add(widths, Math.round(line.end - line.x), 1);
    }
  }
  const bodyWidth = mostCommon(widths);
  const blocks = pages.map(blocksOf);
  joinPages(blocks);
  return blocks.map((page) => page.map((b) => (b.kind === "code" ? listing(b.lines) : prose(b, bodyWidth))).join("\n\n"));
}
