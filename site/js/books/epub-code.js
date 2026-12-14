import { localName } from "./xml.js";

const MONO_FAMILY = /mono|courier|consol|menlo|monaco|code/i;
const CODE_CLASS = /code|listing/i;
const INLINE_TAGS = new Set(["code", "kbd", "samp", "tt"]);
const BLOCK_TAGS = new Set("p div h1 h2 h3 h4 h5 h6 li blockquote section article dd dt figcaption pre table ul ol figure aside dl".split(" "));
const CONTAINER_TAGS = new Set([...BLOCK_TAGS, "td", "th", "tr", "tbody", "thead", "tfoot", "caption"]);
const SKIPPED = new Set(["head", "script", "style", "rt", "rp"]);
const SKIPPED_TYPES = ["pagebreak", "noteref", "footnote", "endnote", "rearnote"];
const NOT_CODE_CELL = /^[\s\d•●○◦◉①-⑳❶-❿➀-➉]*$/u;

const tag = (el) => localName(el.name).toLowerCase();
const elements = (el) => el.children.filter((c) => typeof c !== "string");
const classOf = (el) => (el.attrs.class ?? "").split(/\s+/).filter(Boolean);

/**
 * Classes whose CSS rule sets a monospace font-family (the class of the last simple selector).
 * @param {string[]} cssTexts
 * @returns {Set<string>}
 */
export function codeClasses(cssTexts) {
  const found = new Set();
  for (const css of cssTexts) {
    for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const family = /font-family\s*:\s*([^;]+)/i.exec(body)?.[1];
      if (!family || !MONO_FAMILY.test(family)) continue;
      for (const selector of selectors.split(",")) {
        const last = selector.trim().split(/[\s>+~]+/).pop();
        for (const [, name] of last.matchAll(/\.([\w-]+)/g)) found.add(name);
      }
    }
  }
  return found;
}

/** @param {import("./xml.js").XmlElement} el @param {Set<string>} classes */
export const isCodeElement = (el, classes) => classOf(el).some((c) => classes.has(c) || CODE_CLASS.test(c));

/** Elements the importer never reads: page breaks, note references, footnotes, ruby text, scripts and styles. */
export function isSkipped(el) {
  const type = el.attrs["epub:type"] ?? Object.entries(el.attrs).find(([k]) => k.endsWith(":type"))?.[1];
  return SKIPPED.has(tag(el)) || (type ?? "").split(/\s+/).some((t) => SKIPPED_TYPES.includes(t));
}

/** Raw text of an element: white space kept, `br` and block children break lines. */
function rawText(el) {
  let out = "";
  for (const child of el.children) {
    if (typeof child === "string") out += child;
    else if (isSkipped(child)) continue;
    else if (tag(child) === "br") out += "\n";
    else {
      const block = BLOCK_TAGS.has(tag(child));
      out += (block && out && !out.endsWith("\n") ? "\n" : "") + rawText(child) + (block ? "\n" : "");
    }
  }
  return out;
}

/** The lines of a listing element; a leading newline and trailing empty lines go. */
export function listingLines(el) {
  const lines = rawText(el).replace(/ /g, " ").replace(/\r\n?/g, "\n").replace(/^\n/, "").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}

const hasBlockChild = (el) => elements(el).some((c) => BLOCK_TAGS.has(tag(c)));

/** A `pre`, a code-class block without block children, or a block that holds one `code` element only. */
export function isListingElement(el, classes) {
  const name = tag(el);
  if (name === "pre") return true;
  if (!BLOCK_TAGS.has(name) || name === "table") return false;
  if (isCodeElement(el, classes)) return !hasBlockChild(el);
  const kids = elements(el);
  const blank = el.children.every((c) => typeof c !== "string" || !c.trim());
  return blank && kids.length === 1 && INLINE_TAGS.has(tag(kids[0]));
}

const rowsOf = (el) =>
  elements(el).flatMap((c) => (["thead", "tbody", "tfoot"].includes(tag(c)) ? rowsOf(c) : tag(c) === "tr" ? [c] : []));
const cellsOf = (row) => elements(row).filter((c) => tag(c) === "td" || tag(c) === "th");
const cellText = (cell) => rawText(cell).replace(/ /g, " ").replace(/\s+/g, " ").trim();

/** A code cell is marked as code itself or holds one marked element. */
const isCodeCell = (cell, classes) => isCodeElement(cell, classes) || (elements(cell).length === 1 && isCodeElement(elements(cell)[0], classes));

/** The lines of a table whose non-empty cells are all code cells, else null. */
export function codeTableLines(table, classes) {
  const lines = [];
  let codeCells = 0;
  for (const row of rowsOf(table)) {
    const kept = [];
    for (const cell of cellsOf(row)) {
      if (!cellText(cell)) continue;
      if (!isCodeCell(cell, classes)) return null;
      codeCells++;
      if (!NOT_CODE_CELL.test(cellText(cell))) kept.push(...listingLines(cell));
    }
    if (kept.length) lines.push(...kept);
    else if (cellsOf(row).some((c) => isCodeCell(c, classes))) lines.push("");
  }
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return codeCells && lines.length ? lines : null;
}

/**
 * A data table: at least 2 rows with 2 or more non-empty cells each; the header is the `thead` row, else a first row of `th`.
 * @returns {{ header: string[] | null, rows: string[][] } | null}
 */
export function tableOf(table, classes) {
  if (codeTableLines(table, classes)) return null;
  const rows = rowsOf(table).map((row) => ({ row, texts: cellsOf(row).map(cellText) })).filter((r) => r.texts.some(Boolean));
  if (rows.filter((r) => r.texts.filter(Boolean).length >= 2).length < 2) return null;
  const inHead = (r) => elements(table).some((c) => tag(c) === "thead" && rowsOf(c).includes(r.row));
  const first = rows[0];
  const hasHeader = inHead(first) || cellsOf(first.row).every((c) => tag(c) === "th");
  return { header: hasHeader ? first.texts : null, rows: (hasHeader ? rows.slice(1) : rows).map((r) => r.texts) };
}

/** Whether an element is inline code: `code kbd samp tt` or a code class, and not a container. */
export const isInlineCode = (el, classes) =>
  (INLINE_TAGS.has(tag(el)) || isCodeElement(el, classes)) && !CONTAINER_TAGS.has(tag(el)) && !hasBlockChild(el);
