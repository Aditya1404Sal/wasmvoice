import test from "node:test";
import assert from "node:assert/strict";
import { parseEpub } from "../site/js/books/epub.js";
import { makeEpub } from "./helpers/epub.mjs";
import { makeZip } from "./helpers/zip.mjs";

const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
const ch = (title, n = 2, extra = {}) => ({
  title,
  paragraphs: Array.from({ length: n }, (_, i) => `${title}, sentence ${i + 1}.`),
  ...extra,
});
const read = (bytes) => parseEpub(bytes, { fileName: "x.epub" });

test("metadata: title, authors, language and cover", async () => {
  const book = await read(makeEpub({ title: "T", author: ["A", "B"], language: "fr-FR", toc: "nav", chapters: [ch("One")], cover: { type: "image/png", bytes: png } }));
  assert.deepEqual([book.title, book.author, book.language], ["T", "A, B", "fr"]);
  assert.deepEqual([...book.cover.bytes], [...png]);
  assert.equal(book.cover.type, "image/png");
});

test("the cover comes from the cover meta element when there is no cover-image property", async () => {
  const book = await read(makeEpub({ toc: "ncx", chapters: [ch("One")], cover: { type: "image/png", bytes: png } }));
  assert.deepEqual([...book.cover.bytes], [...png]);
  const gif = await read(makeEpub({ toc: "nav", chapters: [ch("One")], cover: { type: "image/gif", bytes: png } }));
  assert.equal(gif.cover, null);
});

test("the title falls back to the file name", async () => {
  const book = await parseEpub(makeEpub({ toc: "nav", chapters: [ch("One")] }), { fileName: "My Book.epub" });
  assert.deepEqual([book.title, book.author, book.language], ["My Book", "", null]);
});

test("chapters follow the EPUB 3 table of contents", async () => {
  // The title page is not in the table of contents; the headings differ from the entry titles.
  const book = await read(makeEpub({
    toc: "nav",
    chapters: [ch("Title page", 1, { inToc: false }), ch("H1", 2, { tocTitle: "One" }), ch("H2", 2, { tocTitle: "Two" }), ch("H3", 2, { tocTitle: "Three" })],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["One", "Two", "Three"]);
  assert.ok(book.chapters[1].text.startsWith("H2\n\nH2, sentence 1."));
  assert.ok(!book.chapters.some((c) => c.text.includes("Title page")));
});

test("the NCX is used when there is no nav document, nested points in order", async () => {
  const book = await read(makeEpub({
    toc: "ncx",
    chapters: [ch("Title page", 1, { inToc: false }), ch("H1", 2, { tocTitle: "Part 1" }), ch("H2", 2, { depth: 1, tocTitle: "Chapter 1" }), ch("H3", 2, { depth: 1, tocTitle: "Chapter 2" })],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["Part 1", "Chapter 1", "Chapter 2"]);
  assert.ok(!book.chapters.some((c) => c.text.includes("Title page")));
});

test("two chapters in one file are cut at their anchors", async () => {
  const book = await read(makeEpub({
    toc: "nav",
    chapters: [ch("First", 2, { file: "both.xhtml", anchor: "c1" }), ch("Second", 2, { file: "both.xhtml", anchor: "c2" })],
  }));
  assert.equal(book.chapters.length, 2);
  assert.ok(!book.chapters[0].text.includes("Second"));
  assert.ok(book.chapters[1].text.startsWith("Second\n\nSecond, sentence 1."));
});

test("text before the first entry is not read", async () => {
  const book = await read(makeEpub({ toc: "nav", chapters: [ch("Title page", 1, { inToc: false }), ch("One"), ch("Two")] }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["One", "Two"]);
  assert.ok(!book.chapters.some((c) => c.text.includes("Title page")));
});

test("without a table of contents each file is a chapter named by its first heading", async () => {
  const book = await read(makeEpub({ toc: "none", chapters: [ch("Alpha"), ch("Beta")] }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["Alpha", "Beta"]);
});

test("paths with ../ and %20 resolve", async () => {
  const book = await read(makeEpub({
    toc: "nav", opfDir: "OEBPS", navFile: "nav/nav.xhtml",
    chapters: [
      ch("Title page", 1, { file: "Text/title page.xhtml", inToc: false }),
      ch("H1", 2, { file: "Text/chapter one.xhtml", tocTitle: "One" }),
      ch("H2", 2, { file: "Text/two.xhtml", tocTitle: "Two" }),
    ],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["One", "Two"]);
  assert.ok(book.chapters[0].text.startsWith("H1\n\nH1, sentence 1."));
});

test("an encrypted entry is DRM, a damaged one is skipped", async () => {
  const epub = makeEpub({ toc: "none", chapters: [ch("One"), ch("Two")] });
  /** Change a 16-bit field of the central directory record of `name`. */
  const patched = (name, field, change) => {
    const copy = epub.slice();
    const view = new DataView(copy.buffer);
    const bytes = new TextEncoder().encode(name);
    for (let i = 0; i + 46 + bytes.length < copy.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50 && bytes.every((b, k) => copy[i + 46 + k] === b)) {
        view.setUint16(i + field, change(view.getUint16(i + field, true)), true);
        return copy;
      }
    }
    throw new Error("entry not found");
  };
  await assert.rejects(read(patched("OEBPS/ch0.xhtml", 8, (f) => f | 1)), { name: "BookError", code: "drm" });
  await assert.rejects(read(patched("OEBPS/content.opf", 8, (f) => f | 1)), { name: "BookError", code: "drm" });
  const damaged = await read(patched("OEBPS/ch0.xhtml", 10, () => 99));
  assert.deepEqual(damaged.chapters.map((c) => c.title), ["Two"]);
});

test("page numbers and note markers are not read", async () => {
  const book = await read(makeEpub({
    toc: "nav",
    chapters: [{ title: "One", paragraphs: [
      'Hello <span epub:type="pagebreak" title="12">12</span>world<a epub:type="noteref" href="#n1">1</a>. <aside epub:type="footnote">Note.</aside>Done.',
    ] }],
  }));
  assert.ok(!/12|Note\./.test(book.chapters[0].text));
  assert.ok(/Hello world\. Done\./.test(book.chapters[0].text));
});

test("entities become characters", async () => {
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", paragraphs: ["a&nbsp;b &mdash; c &eacute;"] }] }));
  assert.ok(book.chapters[0].text.includes("a b — c é"));
});

test("linear=no items are left out", async () => {
  const book = await read(makeEpub({
    toc: "none", linearNo: ["notes"],
    chapters: [ch("One"), ch("Notes", 2, { file: "notes.xhtml" }), ch("Two")],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["One", "Two"]);
});

test("a book locked with DRM is refused", async () => {
  const epub = makeEpub({ toc: "nav", chapters: [ch("One")], encryption: "http://www.w3.org/2001/04/xmlenc#aes128-cbc" });
  await assert.rejects(read(epub), { name: "BookError", code: "drm" });
});

test("font obfuscation is not DRM", async () => {
  const book = await read(makeEpub({ toc: "nav", chapters: [ch("One")], encryption: "http://www.idpf.org/2008/embedding" }));
  assert.equal(book.chapters.length, 1);
});

test("an EPUB without text is refused", async () => {
  await assert.rejects(read(makeEpub({ toc: "nav", chapters: [{ title: "", paragraphs: ["", ""] }] })), { name: "BookError", code: "empty" });
});

test("an EPUB without container.xml is refused", async () => {
  await assert.rejects(read(makeZip([{ name: "mimetype", data: "application/epub+zip", store: true }])), { name: "BookError", code: "epub" });
});

test("a three-letter language code becomes its two-letter tag; an unparsable tag keeps the plain rule", async () => {
  const lang = async (language) => (await read(makeEpub({ language, toc: "nav", chapters: [ch("One")] }))).language;
  assert.equal(await lang("eng"), "en");
  assert.equal(await lang("fre"), "fr");
  assert.equal(await lang("fra"), "fr");
  assert.equal(await lang("ger"), "de");
  assert.equal(await lang("spa"), "es");
  assert.equal(await lang("fr-FR"), "fr");
  assert.equal(await lang("not a tag"), "not a tag".split(/[-_]/)[0]);
});

test("a Project Gutenberg EPUB keeps the text between its markers and no licence chapter", async () => {
  const START = "*** START OF THE PROJECT GUTENBERG EBOOK THE TEST MACHINE ***";
  const END = "*** END OF THE PROJECT GUTENBERG EBOOK THE TEST MACHINE ***";
  const book = await read(makeEpub({
    title: "The Test Machine", toc: "nav",
    chapters: [
      { title: "The Test Machine", file: "one.xhtml", paragraphs: ["Title: The Test Machine", "Release date: 2026", START, "Opening words."] },
      { title: "Chapter 2", file: "two.xhtml", paragraphs: ["Second chapter text.", END] },
      { title: "THE FULL PROJECT GUTENBERG LICENSE", file: "two.xhtml", paragraphs: ["Licence terms and conditions."] },
    ],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["The Test Machine", "Chapter 2"]);
  const all = book.chapters.map((c) => c.text).join("\n");
  assert.match(all, /Opening words\./);
  assert.match(all, /Second chapter text\./);
  assert.doesNotMatch(all, /Release date|Title: |START OF|END OF|Licence terms|LICENSE/);
});
