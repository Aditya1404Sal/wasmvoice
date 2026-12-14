// Page texts rebuilt from the positions and fonts of pdf.js text content (lines, headings, listings, inline code, tables).
import { looksLikeCode, markInline, markListing, markTable, stripMarks } from "../text/marks.js";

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
const CELL_GAP = 1.5;
const CELL_ALIGN = 0.6;
const TABLE_LINES = 3;
// A run whose direction leans more than this (as a share of its length) is rotated.
const TURNED = 0.05;
// A word larger than this times the page's most common size never joins a line of smaller words.
const BIG = 1.5;
// The height of a capital letter as a share of its font size.
const CAP_TOP = 0.8;
// Lines with a second cell at one x that make a page in columns whatever the content order.
const COLUMN_LINES = 8;
// A line at most this times the body line spacing from a body line is body text (rule 6).
const BODY_SPACING = 1.25;
// A column jump lands this share of the text width right of its left edge, in the top share of its height,
// with this many lines and this share of the page's characters on each side.
const JUMP_BAND = 1 / 3;
const JUMP_TOP = 1 / 3;
const JUMP_LINES = 3;
const JUMP_SHARE = 0.2;

const MARKER = /^[\d*†‡,]+$/;
// 1 to 4 digits, or a lower-case roman numeral up to 39.
const PAGE_NUMBER = /^(?:\d{1,4}|(?=.)x{0,3}(?:ix|iv|v?i{0,3}))$/;
const NUMBERED_HEADING = /^\d+(\.\d+)+\s/;
const SENTENCE_END = /[.!?:;,]$/;
const PARAGRAPH_END = /[.!?:"”)]$/;
const FOOTNOTE = /^Footnote (\d+)m(?=\p{Lu})/u;

/**
 * One text line of a page. Pieces are runs of prose or of mono words, with their spaces; spaces sit in prose pieces.
 * `cells` are the line's parts between wide gaps (rule 12), only when there are 2 or more.
 * `proseChars` and `monoChars` count the characters of non-mono and mono words by size (rule 5).
 * `alone` marks a rotated or vertical run: a line and a block of its own.
 * @typedef {{ text: string, mono: boolean }} Piece
 * @typedef {{ x: number, y: number, end: number, size: number, mono: boolean, oneFont: boolean, charWidth: number,
 *   pieces: Piece[], cells: { x: number, pieces: Piece[] }[], proseChars: [number, number][], monoChars: [number, number][],
 *   alone?: boolean }} Line
 */

const round1 = (n) => Math.round(n * 10) / 10;
const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
const mostCommon = (map) => [...map].reduce((best, e) => (e[1] > best[1] ? e : best), [0, 0])[0];
const plainOf = (line) => line.pieces.map((p) => p.text).join("");
const marked = (pieces) => pieces.map((p) => (p.mono ? markInline(p.text) : p.text)).join("");

/**
 * Rule 1: each run split into words; a word's x is its share of the run's width. A rotated or vertical run
 * stays whole. `order` is the run's place in the content stream.
 */
function wordsOf({ items, styles }) {
  const words = [];
  const turned = [];
  items.forEach((item, order) => {
    const str = typeof item.str === "string" ? stripMarks(item.str) : "";
    if (!str.trim()) return;
    const [a, b, c, d, x, y] = item.transform;
    const size = Math.hypot(c, d);
    const mono = styles[item.fontName]?.fontFamily === "monospace";
    const font = item.fontName;
    if (item.dir === "ttb" || !(a > 0 && Math.abs(b) <= TURNED * a)) {
      turned.push({ str: str.replace(/\s+/g, " ").trim(), x, end: x, y, size, mono, font, order });
      return;
    }
    const per = item.width / str.length;
    for (const m of str.matchAll(/\S+/g)) {
      words.push({ str: m[0], x: x + per * m.index, end: x + per * (m.index + m[0].length), y, size, mono, font, order });
    }
  });
  return { words, turned };
}

/** Words as pieces: mono words next to each other are one piece. Words of one run always have their space. */
function piecesOf(words) {
  const pieces = [];
  words.forEach((w, i) => {
    const prev = words[i - 1];
    const space = prev && (w.order === prev.order || w.x - prev.end > SPACE_GAP * w.size) ? " " : "";
    const last = pieces.at(-1);
    if (last?.mono === w.mono) last.text += space + w.str;
    else if (w.mono) {
      if (last) last.text += space;
      pieces.push({ text: w.str, mono: true });
    } else pieces.push({ text: space + w.str, mono: false });
  });
  return pieces;
}

/** Rules 3, 4 and 12: one line from its words, without footnote markers, and its cells. Its size is that of most characters. */
function lineOf({ words }) {
  const chars = new Map();
  for (const w of words) add(chars, round1(w.size), w.str.length);
  const size = mostCommon(chars);
  const { y } = words.find((w) => round1(w.size) === size);
  const kept = words
    .filter((w) => !(w.size < MARKER_SIZE * size && w.y > y + MARKER_RAISE * size && MARKER.test(w.str)))
    .sort((a, b) => a.x - b.x);
  const prose = new Map();
  const mono = new Map();
  const cells = [];
  kept.forEach((w, i) => {
    add(w.mono ? mono : prose, round1(w.size), w.str.length);
    if (i > 0 && w.x - kept[i - 1].end <= CELL_GAP * size) cells.at(-1).push(w);
    else cells.push([w]);
  });
  const pieces = piecesOf(kept);
  const wide = kept.find((w) => w.str.length >= 3 && w.end > w.x);
  return {
    x: kept[0].x, y, end: kept.at(-1).end, size,
    mono: pieces.length === 1 && pieces[0].mono,
    oneFont: kept.every((w) => w.font === kept[0].font),
    charWidth: wide ? (wide.end - wide.x) / wide.str.length : 0,
    pieces,
    cells: cells.length > 1 ? cells.map((c) => ({ x: c[0].x, pieces: piecesOf(c) })) : [],
    proseChars: [...prose],
    monoChars: [...mono],
  };
}

/** Rule 3: words on one baseline are a group, top to bottom; `x` is the group's left edge. */
function groupsOf(words) {
  const groups = [];
  let line = null;
  for (const w of words.sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (line && Math.abs(line.y - w.y) <= SAME_LINE * Math.max(line.size, w.size)) {
      line.words.push(w);
      line.x = Math.min(line.x, w.x);
      // The baseline is the y of the group's largest words.
      if (w.size > line.size) Object.assign(line, { size: w.size, y: w.y });
    } else groups.push((line = { x: w.x, y: w.y, size: w.size, words: [w] }));
  }
  return groups;
}

const leftmost = (group) => group.words.reduce((a, b) => (b.x < a.x ? b : a));

/**
 * A drop cap (one or two letters) goes in front of the first word of the top line it spans; a space only when
 * that line starts further right than the other lines it spans. Returns false when it spans no line.
 */
function placeDropCap(cap, groups) {
  const [w] = cap.words;
  if (cap.words.length !== 1 || !/^\p{L}{1,2}$/u.test(w.str)) return false;
  const spanned = groups.filter((g) => g.y >= w.y - SAME_LINE * g.size && g.y <= w.y + CAP_TOP * w.size
    && g.x >= w.end - SPACE_GAP * g.size);
  if (!spanned.length) return false;
  const top = spanned.reduce((a, b) => (b.y > a.y ? b : a));
  const first = leftmost(top);
  const below = spanned.filter((g) => g !== top).map((g) => g.x);
  const space = below.length && first.x - Math.min(...below) > SPACE_GAP * first.size ? " " : "";
  first.str = w.str + space + first.str;
  return true;
}

/**
 * A page in columns: most lines have a second cell at one x, and there are many such lines or the content stream
 * reads one column before the next (other lines' runs come between a line's own runs). Code lines never pair (rule 12).
 */
function inColumns(lines, groups, code) {
  const pairs = (l) => !(code && l.mono) && l.cells.length > 1;
  const starts = new Map();
  for (const l of lines) if (pairs(l)) add(starts, Math.round(l.cells[1].x), 1);
  const x2 = mostCommon(starts);
  const paired = lines.flatMap((l, i) => (pairs(l) && Math.abs(l.cells[1].x - x2) <= CELL_ALIGN * l.size ? [i] : []));
  if (paired.length <= lines.length / 2) return false;
  if (paired.length >= COLUMN_LINES) return true;
  const lineOfRun = new Map();
  groups.forEach((g, i) => g.words.forEach((w) => lineOfRun.set(w.order, i)));
  const stretches = new Map();
  let last = -1;
  for (const order of [...lineOfRun.keys()].sort((a, b) => a - b)) {
    const i = lineOfRun.get(order);
    if (i !== last) add(stretches, i, 1);
    last = i;
  }
  return paired.filter((i) => stretches.get(i) > 1).length > paired.length / 2;
}

/**
 * A page whose content stream goes down one column, then jumps back up near the top into a band further right,
 * with much text before the jump and in that band after it. Code words do not count.
 */
function jumpsColumn(words, code) {
  const runs = [];
  let [left, right, top, bottom, total] = [Infinity, -Infinity, -Infinity, Infinity, 0];
  for (const w of words) {
    if (code && w.mono) continue;
    const last = runs.at(-1);
    if (last?.order === w.order) last.n += w.str.length;
    else runs.push({ order: w.order, x: w.x, y: w.y, size: w.size, n: w.str.length });
    if (w.x < left) left = w.x;
    if (w.end > right) right = w.end;
    if (w.y > top) top = w.y;
    if (w.y < bottom) bottom = w.y;
    total += w.str.length;
  }
  const band = left + JUMP_BAND * (right - left);
  const high = top - JUMP_TOP * (top - bottom);
  const newLine = (i) => i === 0 || Math.abs(runs[i].y - runs[i - 1].y) > SAME_LINE * runs[i].size;
  const enough = (chars, lines) => lines >= JUMP_LINES && chars >= JUMP_SHARE * total;
  let chars = 0;
  let lines = 0;
  // A jump inside a stretch already measured has a shorter stretch, so each run is measured once.
  let end = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (i >= end && i > 0 && r.y - runs[i - 1].y > r.size && r.y >= high && r.x >= band && enough(chars, lines)) {
      let after = 0;
      let afterLines = 0;
      for (end = i; end < runs.length && runs[end].x >= band; end++) {
        after += runs[end].n;
        if (end === i || newLine(end)) afterLines++;
      }
      if (enough(after, afterLines)) return true;
    }
    chars += r.n;
    if (newLine(i)) lines++;
  }
  return false;
}

/** The page as read before the layout rebuild: runs in content order, a line break at each line end. */
function contentOrder(items) {
  const raw = items.filter((i) => typeof i.str === "string").map((i) => stripMarks(i.str) + (i.hasEOL ? "\n" : "")).join("");
  return raw.replace(/([a-z])-\n(?=[a-z])/g, "$1").replace(/ {2,}/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

/**
 * Rules 1-4 for one page: its lines, top to bottom, with their cells. Plain data, so the caller can drop the page's items.
 * A word much larger than the page's text never joins a smaller line; rotated and vertical runs are lines of their own
 * after the others. A page in columns, or of mostly rotated or vertical runs, is its text in content order instead.
 * @param {{ items: object[], styles: Record<string, { fontFamily?: string }> }} content from `page.getTextContent()`
 * @returns {Line[] | string}
 */
export function pageLines(content) {
  const { words, turned } = wordsOf(content);
  if (turned.length > new Set(words.map((w) => w.order)).size) return contentOrder(content.items);
  const chars = new Map();
  for (const w of words) add(chars, round1(w.size), w.str.length);
  const limit = BIG * mostCommon(chars);
  const big = (w) => w.size > limit;
  const groups = groupsOf(words.filter((w) => !big(w)));
  const bigGroups = groupsOf(words.filter(big)).filter((cap) => !placeDropCap(cap, groups));
  const all = [...groups, ...bigGroups].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = all.map(lineOf);
  // Mono lines are code unless they read like prose, as in a book set in a mono font.
  const code = looksLikeCode(lines.filter((l) => l.mono).map(plainOf));
  if (inColumns(lines, all, code) || jumpsColumn(words, code)) return contentOrder(content.items);
  return [...lines, ...turned.map((w) => ({ ...lineOf({ words: [w] }), alone: true }))];
}

/**
 * Rule 6: headers, footers, page numbers and running titles at the page edges go; code lines stay.
 * A line larger than the body text, inside the body band, or at the normal spacing from a body line stays.
 */
function dropRepeated(pages, isBodyLine, bodySize) {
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
  edges.forEach((page, p) => page.forEach((e) => {
    e.repeated = pagesWith.get(e.key) >= min || PAGE_NUMBER.test(e.plain);
    e.title = runningTitle(e, p);
  }));
  // The band runs from the most common top to the most common bottom height of body lines, without repeated lines,
  // so that titles on every page do not become the band's edge.
  const tops = new Map();
  const bottoms = new Map();
  // The most common distance between two body lines next to each other.
  const gaps = new Map();
  const flagged = edges.map((page) => new Set(page.filter((e) => e.repeated || e.title).map((e) => e.line)));
  const unflaggedBody = (l, p) => l && isBodyLine(l) && !flagged[p].has(l);
  pages.forEach((lines, p) => {
    lines.forEach((l, i) => {
      if (unflaggedBody(l, p) && unflaggedBody(lines[i - 1], p)) add(gaps, Math.round(lines[i - 1].y - l.y), 1);
    });
    const bodyLines = lines.filter((l) => unflaggedBody(l, p));
    if (!bodyLines.length) return;
    add(tops, Math.round(bodyLines[0].y), 1);
    add(bottoms, Math.round(bodyLines.at(-1).y), 1);
  });
  const top = mostCommon(tops);
  const bottom = mostCommon(bottoms);
  const spacing = mostCommon(gaps);
  const inBand = (line) => line.y <= top + TITLE_HEIGHT && line.y >= bottom - TITLE_HEIGHT;
  // Body text: inside the band, or at the normal spacing from the body line next to it.
  const isBody = (lines, i, p) => inBand(lines[i]) || [lines[i - 1], lines[i + 1]]
    .some((n) => unflaggedBody(n, p) && Math.abs(n.y - lines[i].y) <= BODY_SPACING * spacing);
  return pages.map((lines, p) => {
    const drop = new Set(edges[p].filter((e) => (e.repeated || e.title) && round1(e.line.size) <= bodySize
      && !isBody(lines, lines.indexOf(e.line), p)).map((e) => e.line));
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
  if (last?.kind !== kind || line.alone || last.lines.at(-1).alone) return true;
  if (kind === "code") return false;
  const prev = last.lines.at(-1);
  if (prev.y - line.y > PARAGRAPH_GAP * line.size) return true;
  // The indent rule is for body paragraphs: headings may be centred and footnotes may hang.
  if (kind === "paragraph") return line.x > prev.x + PARAGRAPH_INDENT * line.size;
  return kind === "small" && FOOTNOTE.test(plainOf(line));
}

/**
 * Rule 12: the number of lines from `i` on that are a table, else 0. A row is a non-code line with 2 or more cells,
 * of which 2 or more start near a cell start of the first line. Rows that all end with a page number are contents.
 */
function tableLength(lines, i) {
  const starts = lines[i].cells.map((c) => c.x);
  const isRow = (line) => !line.mono
    && line.cells.filter((c) => starts.some((x) => Math.abs(x - c.x) <= CELL_ALIGN * line.size)).length > 1;
  let n = 0;
  while (i + n < lines.length && isRow(lines[i + n])) n++;
  if (n < TABLE_LINES || lines.slice(i, i + n).every((l) => PAGE_NUMBER.test(plainOf(l.cells.at(-1))))) return 0;
  return n;
}

function blocksOf(lines, kindOfLine) {
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const rows = tableLength(lines, i);
    if (rows) {
      blocks.push({ kind: "table", lines: lines.slice(i, i + rows) });
      i += rows - 1;
      continue;
    }
    const kind = kindOfLine(lines[i]);
    if (startsBlock(lines[i], kind, blocks.at(-1))) blocks.push({ kind, lines: [lines[i]] });
    else blocks.at(-1).lines.push(lines[i]);
  }
  return blocks;
}

/**
 * Rule 10: a page's last paragraph, also when small blocks or rotated lines follow it, takes the next page's
 * first paragraph when it goes on. It keeps its place, before those blocks.
 */
function joinPages(pages) {
  let open = null;
  for (const blocks of pages) {
    // A page kept in content order ends the paragraph.
    if (!blocks) {
      open = null;
      continue;
    }
    const first = blocks[0];
    if (open && first?.kind === "paragraph" && !first.lines[0].alone
      && (!PARAGRAPH_END.test(plainOf(open.lines.at(-1))) || /^\p{Ll}/u.test(plainOf(first.lines[0])))) {
      open.lines.push(...first.lines);
      blocks.shift();
    }
    // A page with only small blocks left keeps the paragraph open for the page after it.
    const tail = blocks.findLast((b) => b.kind !== "small" && !b.lines[0].alone);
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
  const text = marked(out);
  return kind === "small" ? text.replace(FOOTNOTE, "Footnote $1: ") : text;
}

/** Rule 12: the first line is the header; each cell goes to the column whose start is nearest. */
function table(lines) {
  const starts = lines[0].cells.map((c) => c.x);
  const nearest = (x) => starts.reduce((best, s, i) => (Math.abs(s - x) < Math.abs(starts[best] - x) ? i : best), 0);
  const [header, ...rows] = lines.map((line) => {
    const row = starts.map(() => []);
    for (const cell of line.cells) row[nearest(cell.x)].push(marked(cell.pieces));
    return row.map((texts) => texts.join(" "));
  });
  return markTable({ header, rows });
}

/**
 * A book set in a mono font (a manuscript, a screenplay): more than half of its characters are mono,
 * and all its mono text together does not look like code.
 */
function monoIsBody(pages) {
  let mono = 0;
  let all = 0;
  for (const lines of pages) {
    for (const line of lines) {
      for (const [, n] of line.monoChars) mono += n;
      for (const [, n] of line.proseChars) all += n;
    }
  }
  if (mono <= (mono + all) / 2) return false;
  return !looksLikeCode(pages.flatMap((lines) => lines.flatMap((l) => l.pieces.filter((p) => p.mono).map((p) => p.text))));
}

// Mono is the body font: no line is code by its font and no word is inline code.
const asProse = (line) => ({
  ...line,
  mono: false,
  pieces: [{ text: plainOf(line), mono: false }],
  cells: line.cells.map((c) => ({ x: c.x, pieces: [{ text: plainOf(c), mono: false }] })),
  proseChars: [...line.proseChars, ...line.monoChars],
  monoChars: [],
});

/**
 * Rules 5-12 over the whole book: one marked text per page, blocks separated by blank lines.
 * A paragraph that goes on over a page break belongs to the earlier page. A page given as its text stays as it is.
 * @param {(Line[] | string)[]} pages each page from `pageLines`
 * @returns {string[]}
 */
export function pdfPageTexts(pages) {
  const laid = pages.map((page) => (typeof page === "string" ? [] : page));
  const book = monoIsBody(laid) ? laid.map((lines) => lines.map(asProse)) : laid;
  const sizes = new Map();
  for (const lines of book) for (const line of lines) for (const [size, n] of line.proseChars) add(sizes, size, n);
  const body = mostCommon(sizes);
  const kindOfLine = (line) => kindOf(line, body);
  const isBodyLine = (line) => !line.alone && kindOfLine(line) === "paragraph" && round1(line.size) === body;
  const kept = dropRepeated(book, isBodyLine, body);
  const widths = new Map();
  for (const lines of kept) for (const line of lines) if (isBodyLine(line)) add(widths, Math.round(line.end - line.x), 1);
  const bodyWidth = mostCommon(widths);
  const blocks = kept.map((lines, p) => (typeof pages[p] === "string" ? null : blocksOf(lines, kindOfLine)));
  joinPages(blocks);
  const render = (b) => (b.kind === "code" ? listing(b.lines) : b.kind === "table" ? table(b.lines) : prose(b, bodyWidth));
  return blocks.map((page, p) => (page ? page.map(render).join("\n\n") : pages[p]));
}
