import { localName, textOf } from "./xml.js";
import { markInline } from "../text/marks.js";

const MONO_FAMILY = /mono|courier|consol|menlo|monaco|code/i;
const CODE_CLASS = /code|listing/i;
const INLINE_TAGS = new Set(["code", "kbd", "samp", "tt"]);
const BLOCK_TAGS = new Set("p div h1 h2 h3 h4 h5 h6 li blockquote section article dd dt figcaption pre table ul ol figure aside dl".split(" "));
const CONTAINER_TAGS = new Set([...BLOCK_TAGS, "td", "th", "tr", "tbody", "thead", "tfoot", "caption"]);
const SKIPPED = new Set(["head", "script", "style", "rt", "rp"]);
const SKIPPED_TYPES = ["pagebreak", "noteref", "footnote", "endnote", "rearnote"];
const SKIPPED_ROLES = ["doc-pagebreak", "doc-noteref", "doc-footnote", "doc-endnote"];
// The text of a note reference: up to 4 digits or note signs, in brackets or not.
const NOTE_MARK = /^[[(]?[\p{N}*†‡§¶]{1,4}[\])]?$/u;
const NOT_CODE_CELL = /^[\s\d•●○◦◉①-⑳❶-❿➀-➉]*$/u;
const PRE_SPACE = /white-space\s*:\s*pre(?:-wrap|-line)?\b/i;

const tag = (el) => localName(el.name).toLowerCase();
const elements = (el) => el.children.filter((c) => typeof c !== "string");
const classOf = (el) => (el.attrs.class ?? "").split(/\s+/).filter(Boolean);

/**
 * Classes named by CSS rules (the class of the last simple selector): `mono` rules set a monospace font-family,
 * `pre` rules keep newlines (white-space pre, pre-wrap or pre-line). The classes of `base` are kept.
 * @typedef {{ mono: Set<string>, pre: Set<string> }} CssClasses
 * @param {string[]} cssTexts
 * @param {CssClasses} [base]
 * @returns {CssClasses}
 */
export function cssClasses(cssTexts, base = { mono: new Set(), pre: new Set() }) {
  const mono = new Set(base.mono);
  const pre = new Set(base.pre);
  for (const css of cssTexts) {
    for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const family = /font-family\s*:\s*([^;]+)/i.exec(body)?.[1];
      const sets = [family && MONO_FAMILY.test(family) && mono, PRE_SPACE.test(body) && pre].filter(Boolean);
      for (const selector of sets.length ? selectors.split(",") : []) {
        const last = selector.trim().split(/[\s>+~]+/).pop();
        for (const [, name] of last.matchAll(/\.([\w-]+)/g)) for (const set of sets) set.add(name);
      }
    }
  }
  return { mono, pre };
}

/** Classes whose CSS rule sets a monospace font-family. @param {string[]} cssTexts @returns {Set<string>} */
export const codeClasses = (cssTexts) => cssClasses(cssTexts).mono;

/** @param {import("./xml.js").XmlElement} el @param {CssClasses} css */
export const isCodeElement = (el, css) => classOf(el).some((c) => css.mono.has(c) || CODE_CLASS.test(c));

/** A `sup` that holds only a link to a note, with a note mark as its text: `<sup><a href="#n1">1</a></sup>`. */
function isNoteLink(el) {
  if (tag(el) !== "sup") return false;
  const [a, ...more] = elements(el);
  return a && !more.length && tag(a) === "a" && (a.attrs.href ?? "").includes("#")
    && el.children.every((c) => typeof c !== "string" || !c.trim()) && NOTE_MARK.test(textOf(a).trim());
}

/**
 * Elements the importer never reads: page breaks, note references, footnotes and endnotes (by `epub:type` or `role`),
 * ruby text, scripts and styles.
 */
export function isSkipped(el) {
  const type = el.attrs["epub:type"] ?? Object.entries(el.attrs).find(([k]) => k.endsWith(":type"))?.[1];
  return SKIPPED.has(tag(el)) || isNoteLink(el)
    || (type ?? "").split(/\s+/).some((t) => SKIPPED_TYPES.includes(t))
    || (el.attrs.role ?? "").split(/\s+/).some((r) => SKIPPED_ROLES.includes(r));
}

/**
 * Text of an element: `br`, rows and block children break lines; a newline in the source does so only in `pre`
 * or a class with white-space pre, elsewhere white space is one space. A cell ends with a space.
 * With `marks`, inline code is marked.
 */
function rawText(el, css, keep = false, marks = false) {
  const pre = keep || tag(el) === "pre" || classOf(el).some((c) => css.pre.has(c));
  let out = "";
  for (const child of el.children) {
    if (typeof child === "string") out += pre ? child : child.replace(/[ \t\n\r\f]+/g, " ");
    else if (isSkipped(child)) continue;
    else if (tag(child) === "br") out += "\n";
    else if (marks && isInlineCode(child, css)) out += inlineCodeText(child, css);
    else {
      const name = tag(child);
      const block = BLOCK_TAGS.has(name) || name === "tr";
      const after = block ? "\n" : name === "td" || name === "th" ? " " : "";
      out += (block && out && !out.endsWith("\n") ? "\n" : "") + rawText(child, css, pre, marks) + after;
    }
  }
  return out;
}

/** The lines of a listing element; a leading newline and trailing empty lines go. */
export function listingLines(el, css) {
  const lines = rawText(el, css).replace(/\u00A0/g, " ").replace(/\r\n?/g, "\n").replace(/^\n/, "").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}

const hasBlockChild = (el) => elements(el).some((c) => BLOCK_TAGS.has(tag(c)));

/** A `pre`, a code-class block without block children, or a block that holds one `code` element only; never a heading. */
export function isListingElement(el, css) {
  const name = tag(el);
  if (name === "pre") return true;
  if (!BLOCK_TAGS.has(name) || name === "table" || /^h[1-6]$/.test(name)) return false;
  if (isCodeElement(el, css)) return !hasBlockChild(el);
  const kids = elements(el);
  const blank = el.children.every((c) => typeof c !== "string" || !c.trim());
  return blank && kids.length === 1 && INLINE_TAGS.has(tag(kids[0]));
}

const rowsOf = (el) =>
  elements(el).flatMap((c) => (["thead", "tbody", "tfoot"].includes(tag(c)) ? rowsOf(c) : tag(c) === "tr" ? [c] : []));
const cellsOf = (row) => elements(row).filter((c) => tag(c) === "td" || tag(c) === "th");
const cellText = (cell, css, marks = false) => rawText(cell, css, false, marks).replace(/\s+/g, " ").trim();

/** A code cell is marked as code itself or holds one marked element. */
const isCodeCell = (cell, css) =>
  isCodeElement(cell, css) || (elements(cell).length === 1 && isCodeElement(elements(cell)[0], css));

/** The lines of a table whose non-empty cells are all code cells, else null. */
export function codeTableLines(table, css) {
  const lines = [];
  let codeCells = 0;
  for (const row of rowsOf(table)) {
    const kept = [];
    for (const cell of cellsOf(row)) {
      const text = cellText(cell, css);
      if (!text) continue;
      if (!isCodeCell(cell, css)) return null;
      codeCells++;
      if (!NOT_CODE_CELL.test(text)) kept.push(...listingLines(cell, css));
    }
    if (kept.length) lines.push(...kept);
    else if (cellsOf(row).some((c) => isCodeCell(c, css))) lines.push("");
  }
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return codeCells && lines.length ? lines : null;
}

/**
 * A data table: at least 2 rows with 2 or more non-empty cells each; the header is the `thead` row, else a first row of `th`.
 * Inline code in a cell is marked.
 * @returns {{ header: string[] | null, rows: string[][] } | null}
 */
export function tableOf(table, css) {
  if (codeTableLines(table, css)) return null;
  const rows = rowsOf(table)
    .map((row) => ({ row, texts: cellsOf(row).map((c) => cellText(c, css, true)) }))
    .filter((r) => r.texts.some(Boolean));
  if (rows.filter((r) => r.texts.filter(Boolean).length >= 2).length < 2) return null;
  const inHead = (r) => elements(table).some((c) => tag(c) === "thead" && rowsOf(c).includes(r.row));
  const first = rows[0];
  const hasHeader = inHead(first) || cellsOf(first.row).every((c) => tag(c) === "th");
  return { header: hasHeader ? first.texts : null, rows: (hasHeader ? rows.slice(1) : rows).map((r) => r.texts) };
}

/** Whether an element is inline code: `code kbd samp tt` or a code class, and not a container. */
export const isInlineCode = (el, css) =>
  (INLINE_TAGS.has(tag(el)) || isCodeElement(el, css)) && !CONTAINER_TAGS.has(tag(el)) && !hasBlockChild(el);

/** Inline code marked; white space at its edges stays outside the mark, so words around it keep their spaces. */
export function inlineCodeText(el, css) {
  const raw = rawText(el, css);
  const code = raw.replace(/\s+/g, " ").trim();
  if (!code) return /\s/.test(raw) ? " " : "";
  return (/^\s/.test(raw) ? " " : "") + markInline(code) + (/\s$/.test(raw) ? " " : "");
}
