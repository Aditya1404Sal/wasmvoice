import { posix } from "node:path";
import { makeZip } from "./zip.mjs";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const encodePath = (p) => p.split("/").map((seg) => (seg === ".." ? seg : encodeURIComponent(seg).replace(/%2E/g, "."))).join("/");

/**
 * Build an EPUB in memory.
 * `tocTitle` is the title in the table of contents when it differs from the heading.
 * Paragraphs are XHTML fragments; `html` is raw XHTML used after the heading instead of them. `css` is a style sheet linked from every chapter. A chapter with `depth: 1` sits under the last chapter of depth 0 in the table of contents.
 * @param {{
 *   title?: string, author?: string | string[], language?: string, toc: "nav" | "ncx" | "none",
 *   opfDir?: string, navFile?: string,
 *   chapters: { title: string, paragraphs?: string[], html?: string, file?: string, anchor?: string, inToc?: boolean, depth?: number, tocTitle?: string }[],
 *   cover?: { type: string, bytes: Uint8Array }, encryption?: string, linearNo?: string[], css?: string,
 * }} o
 * @returns {Uint8Array}
 */
export function makeEpub({ title, author, language, toc, opfDir = "OEBPS", navFile = "nav.xhtml", chapters, cover, encryption, linearNo = [], css }) {
  const inOpf = (p) => posix.join(opfDir, p);
  const authors = author === undefined ? [] : [author].flat();
  const items = chapters.map((c, i) => ({ ...c, file: c.file ?? `ch${i}.xhtml`, anchor: c.anchor ?? `c${i}` }));

  // One XHTML file per distinct file name; chapters that share a file share its body.
  const bodies = new Map();
  for (const c of items) {
    const html = `<h2 id="${c.anchor}">${esc(c.title)}</h2>${c.html ?? c.paragraphs.map((p) => `<p>${p}</p>`).join("")}`;
    bodies.set(c.file, (bodies.get(c.file) ?? "") + html);
  }
  const idOf = (file) => posix.basename(file).replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9_-]/g, "_");
  const files = [...bodies.keys()];

  const manifest = files.map((f) => `<item id="${idOf(f)}" href="${encodePath(f)}" media-type="application/xhtml+xml"/>`);
  const entries = items.filter((c) => c.inToc !== false);
  const entryTitle = (c) => esc(c.tocTitle ?? c.title);
  let navPath = null;
  if (toc === "nav") {
    navPath = navFile;
    manifest.push(`<item id="nav" href="${encodePath(navFile)}" media-type="application/xhtml+xml" properties="nav"/>`);
  } else if (toc === "ncx") {
    navPath = "toc.ncx";
    manifest.push(`<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`);
  }
  const hrefFrom = (c) => encodePath(posix.relative(posix.dirname(navPath), c.file)) + `#${c.anchor}`;

  // Nest depth-1 entries under the previous depth-0 entry.
  const tree = [];
  for (const c of entries) {
    if (c.depth === 1 && tree.length) tree[tree.length - 1].kids.push(c);
    else tree.push({ c, kids: [] });
  }
  let tocFile = null;
  if (toc === "nav") {
    const li = ({ c, kids }) =>
      `<li><a href="${hrefFrom(c)}">${entryTitle(c)}</a>${kids.length ? `<ol>${kids.map((k) => li({ c: k, kids: [] })).join("")}</ol>` : ""}</li>`;
    tocFile = `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body>` +
      `<nav epub:type="landmarks"><ol><li><a href="${encodePath(items[0]?.file ?? "x")}">Start</a></li></ol></nav>` +
      `<nav epub:type="toc"><ol>${tree.map(li).join("")}</ol></nav></body></html>`;
  } else if (toc === "ncx") {
    let n = 0;
    const point = ({ c, kids }) =>
      `<navPoint id="n${++n}" playOrder="${n}"><navLabel><text>${entryTitle(c)}</text></navLabel><content src="${hrefFrom(c)}"/>${kids.map((k) => point({ c: k, kids: [] })).join("")}</navPoint>`;
    tocFile = `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>T</text></docTitle><navMap>${tree.map(point).join("")}</navMap></ncx>`;
  }

  if (css !== undefined) manifest.push(`<item id="css" href="style.css" media-type="text/css"/>`);

  let coverMeta = "";
  if (cover) {
    const ext = cover.type === "image/png" ? "png" : cover.type === "image/jpeg" ? "jpg" : "bin";
    manifest.push(`<item id="cover-img" href="images/cover.${ext}" media-type="${cover.type}"${toc === "nav" ? ' properties="cover-image"' : ""}/>`);
    if (toc !== "nav") coverMeta = `<meta name="cover" content="cover-img"/>`;
  }

  const spine = files.map((f) => `<itemref idref="${idOf(f)}"${linearNo.includes(idOf(f)) ? ' linear="no"' : ""}/>`);
  const opf =
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">` +
    `<dc:identifier id="id">urn:x</dc:identifier>${title === undefined ? "" : `<dc:title>${esc(title)}</dc:title>`}` +
    authors.map((a) => `<dc:creator>${esc(a)}</dc:creator>`).join("") +
    (language === undefined ? "" : `<dc:language>${language}</dc:language>`) + coverMeta +
    `</metadata><manifest>${manifest.join("")}</manifest><spine${toc === "ncx" ? ' toc="ncx"' : ""}>${spine.join("")}</spine></package>`;

  const zip = [
    { name: "mimetype", data: "application/epub+zip", store: true },
    {
      name: "META-INF/container.xml",
      data: `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${inOpf("content.opf")}" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
    { name: inOpf("content.opf"), data: opf },
  ];
  if (tocFile) zip.push({ name: inOpf(navPath), data: tocFile });
  for (const [file, body] of bodies) {
    zip.push({
      name: inOpf(file),
      data: `<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title>${css === undefined ? "" : '<link rel="stylesheet" type="text/css" href="style.css"/>'}<style>p{}</style></head><body>${body}</body></html>`,
    });
  }
  if (css !== undefined) zip.push({ name: inOpf("style.css"), data: css });
  if (cover) zip.push({ name: inOpf(`images/cover.${cover.type === "image/png" ? "png" : "jpg"}`), data: cover.bytes });
  if (encryption) {
    zip.push({
      name: "META-INF/encryption.xml",
      data: `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${encryption}"/><enc:CipherData><enc:CipherReference URI="${inOpf(files[0] ?? "x")}"/></enc:CipherData></enc:EncryptedData></encryption>`,
    });
  }
  return makeZip(zip);
}
