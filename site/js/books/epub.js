import { primary } from "../catalogue/catalogue.js";
import { BookError, cleanChapters } from "./book.js";
import { readZip, unzip } from "./zip.js";
import { gutenbergBounds } from "./txt.js";
import {
  cssClasses, isSkipped, isListingElement, isInlineCode, inlineCodeText, listingLines, codeTableLines, tableOf,
} from "./epub-code.js";
import {
  markListing, markTable, codeOnlyInProgrammingBooks, isListing, stripMarks,
  LISTING_START, LISTING_END, TABLE_START, TABLE_END, CELL, HEADER,
} from "../text/marks.js";
import { parseXml, children, descendants, first, attr, textOf, localName } from "./xml.js";

const FONT_OBFUSCATION = ["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"];
const BLOCKS = new Set("p div h1 h2 h3 h4 h5 h6 li blockquote section article dd dt figcaption pre tr br".split(" "));
const HTML_TYPES = ["application/xhtml+xml", "text/html"];
const NCX_TYPE = "application/x-dtbncx+xml";
const CELL_MARKS = new RegExp(`[${CELL}${HEADER}]`, "g");

/**
 * Read an EPUB as a book: chapters from the table of contents, else the NCX, else the files.
 * @param {Uint8Array} bytes
 * @param {{ fileName: string, inflate?: (data: Uint8Array) => Promise<Uint8Array> }} options
 * @returns {Promise<import("./book.js").Book>}
 */
export async function parseEpub(bytes, { fileName, inflate }) {
  const entries = readZip(bytes);
  const readEntry = async (path) => {
    const entry = entries.get(path);
    return entry ? unzip(bytes, entry, { inflate }) : null;
  };
  const readXml = async (path, code = "epub") => {
    const data = await readEntry(path);
    if (!data) return null;
    try {
      // The book's own private-use characters go before any marker is added.
      return parseXml(stripMarks(new TextDecoder("utf-8").decode(data)));
    } catch {
      throw new BookError(code, `cannot read ${path}`);
    }
  };

  await refuseDrm(entries, readXml);
  const container = await readXml("META-INF/container.xml");
  const opfPath = container && attr(first(container, "rootfile") ?? { attrs: {} }, "full-path");
  const opf = opfPath ? await readXml(opfPath) : null;
  if (!opf) throw new BookError("epub", "no package document");
  const opfDir = dirOf(opfPath);

  const items = new Map();
  for (const el of descendants(opf, "item")) {
    const href = attr(el, "href");
    const id = attr(el, "id");
    if (href === undefined || id === undefined) continue;
    items.set(id, { id, path: resolvePath(opfDir, href), mediaType: attr(el, "media-type") ?? "", properties: tokens(attr(el, "properties")) });
  }
  const spineEl = first(opf, "spine");
  const spine = (spineEl ? children(spineEl, "itemref") : [])
    .filter((ref) => attr(ref, "linear") !== "no")
    .map((ref) => items.get(attr(ref, "idref")))
    .filter((item) => item && HTML_TYPES.includes(item.mediaType));

  const sheets = [];
  for (const item of items.values()) {
    const data = item.mediaType === "text/css" ? await readEntry(item.path).catch(skipUnlessDrm) : null;
    if (data) sheets.push(new TextDecoder("utf-8").decode(data));
  }
  const sheetCss = cssClasses(sheets);

  const docs = [];
  for (const item of spine) {
    const root = await readXml(item.path).catch(skipUnlessDrm);
    const css = root ? cssClasses(descendants(root, "style").map(textOf), sheetCss) : sheetCss;
    docs.push({ path: item.path, ...(root ? extractBlocks(root, css) : { blocks: [], ids: new Map(), heading: "" }) });
  }

  const tocEntries = (await navEntries(items, readXml)) ?? (await ncxEntries(items, spineEl, readXml)) ?? [];
  const chapters = buildChapters(docs, tocEntries);

  const title = collapse(textOf(first(opf, "title") ?? { children: [] })) || fileName.replace(/\.[^./\\]*$/, "");
  const author = descendants(opf, "creator").map((el) => collapse(textOf(el))).filter(Boolean).join(", ");
  const language = primary(collapse(textOf(first(opf, "language") ?? { children: [] }))) || null;
  const book = { title, author, language, chapters: codeOnlyInProgrammingBooks(cleanChapters(trimGutenberg(chapters))), cover: await readCover(opf, items, readEntry) };
  if (!book.chapters.length) throw new BookError("empty", "the book has no text");
  return book;
}

/**
 * Keeps only the text between the Project Gutenberg markers (the TXT reader's rule), tested on lines without
 * markers; a chapter left empty is dropped.
 */
function trimGutenberg(chapters) {
  const flat = chapters.flatMap((c, chapter) => c.text.split("\n").map((line) => ({ chapter, line })));
  const { start, end } = gutenbergBounds(flat.map((l) => stripMarks(l.line)));
  if (start < 0) return chapters;
  const kept = flat.slice(start + 1, end);
  return chapters
    .map((c, i) => ({ ...c, text: dropOrphanMarks(kept.filter((l) => l.chapter === i).map((l) => l.line).join("\n")).trim() }))
    .filter((c) => c.text);
}

/** A listing or table marker whose partner a cut removed goes; cells left outside a table become spaces. */
function dropOrphanMarks(text) {
  for (const [open, close] of [[LISTING_START, LISTING_END], [TABLE_START, TABLE_END]]) {
    const cells = (part) => (open === TABLE_START ? part.replace(CELL_MARKS, " ") : part);
    const end = text.indexOf(close);
    if (end >= 0 && text.lastIndexOf(open, end) < 0) text = cells(text.slice(0, end)) + text.slice(end + 1);
    const start = text.lastIndexOf(open);
    if (start >= 0 && text.indexOf(close, start) < 0) text = text.slice(0, start) + cells(text.slice(start + 1));
  }
  return text;
}

/** A damaged file is skipped on purpose (the book still opens); an encrypted one is DRM and stops the import. */
function skipUnlessDrm(error) {
  if (error?.code === "drm") throw error;
  return null;
}

async function refuseDrm(entries, readXml) {
  if (entries.has("META-INF/rights.xml")) throw new BookError("drm", "rights.xml");
  const encryption = await readXml("META-INF/encryption.xml").catch(skipUnlessDrm);
  if (!encryption) return;
  for (const data of descendants(encryption, "EncryptedData")) {
    const method = first(data, "EncryptionMethod");
    if (!method || !FONT_OBFUSCATION.includes(attr(method, "Algorithm"))) throw new BookError("drm", "encrypted content");
  }
}

/** Cut the spine into chapters at the table-of-contents marks. */
function buildChapters(docs, tocEntries) {
  const marks = [];
  for (const entry of tocEntries) {
    const spineIndex = docs.findIndex((d) => d.path === entry.path);
    if (spineIndex < 0) continue;
    marks.push({ spineIndex, block: docs[spineIndex].ids.get(entry.fragment) ?? 0, title: entry.title });
  }
  marks.sort((a, b) => a.spineIndex - b.spineIndex || a.block - b.block);
  const kept = marks.filter((m, i) => i === 0 || m.spineIndex !== marks[i - 1].spineIndex || m.block !== marks[i - 1].block);
  if (!kept.length) return docs.map((d) => ({ title: d.heading, text: d.blocks.join("\n\n") }));
  return kept.map((mark, i) => {
    const next = kept[i + 1];
    const end = next ?? { spineIndex: docs.length - 1, block: Infinity };
    const parts = [];
    for (let s = mark.spineIndex; s <= end.spineIndex; s++) {
      const from = s === mark.spineIndex ? mark.block : 0;
      const to = s === end.spineIndex && next ? end.block : Infinity;
      parts.push(...docs[s].blocks.slice(from, to));
    }
    return { title: mark.title, text: parts.join("\n\n") };
  });
}

/** @returns {Promise<{ path: string, fragment: string, title: string }[] | null>} */
async function navEntries(items, readXml) {
  const navItem = [...items.values()].find((i) => i.properties.includes("nav"));
  const doc = navItem && (await readXml(navItem.path).catch(skipUnlessDrm));
  if (!doc) return null;
  const navs = descendants(doc, "nav");
  const nav = navs.find((n) => tokens(epubType(n)).includes("toc")) ?? navs[0];
  if (!nav) return null;
  const out = [];
  for (const a of descendants(nav, "a")) {
    const href = attr(a, "href");
    if (href) out.push({ ...splitHref(dirOf(navItem.path), href), title: collapse(textOf(a)) });
  }
  return out.length ? out : null;
}

/** @returns {Promise<{ path: string, fragment: string, title: string }[] | null>} */
async function ncxEntries(items, spineEl, readXml) {
  const id = spineEl && attr(spineEl, "toc");
  const item = (id && items.get(id)) || [...items.values()].find((i) => i.mediaType === NCX_TYPE);
  const doc = item && (await readXml(item.path).catch(skipUnlessDrm));
  if (!doc) return null;
  const out = [];
  for (const point of descendants(doc, "navPoint")) {
    const src = attr(children(point, "content")[0] ?? { attrs: {} }, "src");
    const label = children(point, "navLabel")[0];
    if (src) out.push({ ...splitHref(dirOf(item.path), src), title: label ? collapse(textOf(label)) : "" });
  }
  return out.length ? out : null;
}

async function readCover(opf, items, readEntry) {
  let item = [...items.values()].find((i) => i.properties.includes("cover-image"));
  if (!item) {
    const meta = descendants(opf, "meta").find((m) => attr(m, "name") === "cover");
    item = meta && items.get(attr(meta, "content"));
  }
  if (!item || (item.mediaType !== "image/jpeg" && item.mediaType !== "image/png")) return null;
  const data = await readEntry(item.path).catch(skipUnlessDrm);
  return data ? { type: /** @type {"image/jpeg" | "image/png"} */ (item.mediaType), bytes: data } : null;
}

/**
 * The text blocks of a document, the block each id starts in, and its first heading.
 * Code listings, inline code and tables become marked blocks.
 * @param {import("./xml.js").XmlElement} root
 * @param {import("./epub-code.js").CssClasses} css the classes of its CSS rules
 */
function extractBlocks(root, css) {
  const blocks = [];
  const ids = new Map();
  let heading = "";
  let buffer = "";
  const flush = () => {
    const text = collapse(buffer);
    buffer = "";
    if (text) blocks.push(text);
  };
  const registerIds = (el) => {
    if (el.attrs.id !== undefined && !ids.has(el.attrs.id)) ids.set(el.attrs.id, blocks.length);
    for (const c of el.children) if (typeof c !== "string") registerIds(c);
  };
  const listingOf = (el) => {
    if (localName(el.name).toLowerCase() === "table") return codeTableLines(el, css);
    return isListingElement(el, css) ? listingLines(el, css) : null;
  };
  const tableBlock = (el) => {
    const table = tableOf(el, css);
    if (!table) return false;
    registerIds(el);
    const caption = el.children.find((c) => typeof c !== "string" && localName(c.name).toLowerCase() === "caption");
    const text = caption ? collapse(listingLines(caption, css).join(" ")) : "";
    if (text) blocks.push(text);
    blocks.push(markTable(table));
    return true;
  };
  const walk = (el) => {
    const local = localName(el.name).toLowerCase();
    const id = el.attrs.id;
    if (id !== undefined && !ids.has(id)) ids.set(id, blocks.length);
    if (isSkipped(el)) return;
    const isBlock = BLOCKS.has(local);
    if (isBlock) flush();
    const before = blocks.length;
    const read = (child) => {
      const name = localName(child.name).toLowerCase();
      if (name === "table") {
        flush();
        if (!tableBlock(child)) walk(child);
      } else if (!BLOCKS.has(name) && isInlineCode(child, css)) {
        buffer += inlineCodeText(child, css);
        registerIds(child);
      } else walk(child);
    };
    // The code blocks one after the other; with no letter or digit (empty, or `* * *`) they are read as text.
    let run = null;
    const endRun = () => {
      if (run && isListing(run.lines)) blocks.push(markListing(run.lines));
      else if (run) run.els.forEach(read);
      run = null;
    };
    for (const child of el.children) {
      if (typeof child === "string") {
        if (run && !child.trim()) continue;
        endRun();
        buffer += child;
        continue;
      }
      if (isSkipped(child)) {
        walk(child);
        continue;
      }
      const lines = listingOf(child);
      if (lines) {
        if (!run) {
          flush();
          run = { lines: [], els: [] };
        }
        registerIds(child);
        run.lines.push(...lines);
        run.els.push(child);
        continue;
      }
      endRun();
      read(child);
    }
    endRun();
    if (isBlock) flush();
    else if (local === "td" || local === "th") buffer += " ";
    if (!heading && /^h[123]$/.test(local) && blocks.length > before) heading = blocks[before].replace(/[\uE002\uE003]/g, "");
  };
  walk(root);
  flush();
  return { blocks, ids, heading };
}

const epubType = (el) => el.attrs["epub:type"] ?? Object.entries(el.attrs).find(([k]) => k.endsWith(":type"))?.[1];
const tokens = (value) => (value ?? "").split(/\s+/).filter(Boolean);
/** Collapse HTML white space; a no-break space stays. */
const collapse = (s) => s.replace(/[ \t\n\r\f]+/g, " ").replace(/^ | $/g, "");

const dirOf = (path) => path.slice(0, path.lastIndexOf("/") + 1);

/** Resolve a (possibly percent-encoded) href against a folder: "a/b/" + "../c%20d.xhtml" -> "a/c d.xhtml". */
function resolvePath(dir, href) {
  let path = href;
  try {
    path = decodeURIComponent(href);
  } catch {
    // keep the href as written
  }
  const out = path.startsWith("/") ? [] : dir.split("/").filter(Boolean);
  for (const seg of path.split("/")) {
    if (seg === "..") out.pop();
    else if (seg && seg !== ".") out.push(seg);
  }
  return out.join("/");
}

function splitHref(dir, href) {
  const hash = href.indexOf("#");
  const file = hash < 0 ? href : href.slice(0, hash);
  let fragment = hash < 0 ? "" : href.slice(hash + 1);
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // keep the fragment as written
  }
  return { path: resolvePath(dir, file), fragment };
}
