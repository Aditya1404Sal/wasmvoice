import test from "node:test";
import assert from "node:assert/strict";
import { parseEpub } from "../site/js/books/epub.js";
import { makeEpub } from "./helpers/epub.mjs";
import { makeZip } from "./helpers/zip.mjs";
import { markListing, markInline, markTable } from "../site/js/text/marks.js";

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

test("an EPUB 3 nav with nested lists gives its entries in document order", async () => {
  const book = await read(makeEpub({
    toc: "nav",
    chapters: [ch("H1", 2, { tocTitle: "Part 1" }), ch("H2", 2, { depth: 1, tocTitle: "Chapter 1" }), ch("H3", 2, { depth: 1, tocTitle: "Chapter 2" }), ch("H4", 2, { tocTitle: "Part 2" })],
  }));
  assert.deepEqual(book.chapters.map((c) => c.title), ["Part 1", "Chapter 1", "Chapter 2", "Part 2"]);
  assert.ok(book.chapters[1].text.startsWith("H2\n\nH2, sentence 1."));
});

test("an encrypted entry is DRM, a damaged one is skipped", async () => {
  const epub = makeEpub({ toc: "none", chapters: [ch("One"), ch("Two")], cover: { type: "image/png", bytes: png } });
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
  // The cover too: encrypted stops the import, damaged leaves the book without a cover.
  await assert.rejects(read(patched("OEBPS/images/cover.png", 8, (f) => f | 1)), { name: "BookError", code: "drm" });
  const noCover = await read(patched("OEBPS/images/cover.png", 10, () => 99));
  assert.equal(noCover.cover, null);
  assert.deepEqual(noCover.chapters.map((c) => c.title), ["One", "Two"]);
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

// Code and tables. A programming book needs 3 listings that look like code.
const listings = Array.from({ length: 3 }, (_, i) => `<pre>def f${i}(x) = {\n  x + 1\n}</pre>`).join("<p>Next.</p>");
const codeBook = (html, css) => read(makeEpub({ toc: "nav", css, chapters: [{ title: "One", html: html + "<p>Next.</p>" + listings }] }));
const chapterText = (book) => book.chapters[0].text.replace(/^One\n\n/, "");

test("pre is a listing", async () => {
  const text = chapterText(await codeBook("<p>Intro text here.</p>"));
  assert.ok(text.includes(markListing(["def f0(x) = {", "  x + 1", "}"])));
});

test("a Calibre code table is a listing of the code cells", async () => {
  const rows = ["val a = f(1)", "val b = g(a)", "val c = h(b)"].map((c, i) => `<tr><td class="codeinfo"><span> </span></td><td class="codeline">${c}</td></tr>`);
  const html = `<table class="processedcode">${rows.join("")}</table>`;
  const text = chapterText(await codeBook(html, ".codeline, .codeinfo { font-family: UbuntuMono }"));
  assert.ok(text.includes(markListing(["val a = f(1)", "val b = g(a)", "val c = h(b)"])));
});

test("line numbers in a code table are dropped", async () => {
  const rows = ["a = f(1)", "b = g(a)"].map((c, i) => `<tr><td class="codeinfo">${i + 1}</td><td class="codeline">${c}</td></tr>`);
  const text = chapterText(await codeBook(`<table>${rows.join("")}</table>`, ".codeline, .codeinfo { font-family: monospace }"));
  assert.ok(text.includes(markListing(["a = f(1)", "b = g(a)"])));
});

test("one div per code line is one listing", async () => {
  const html = `<div class="cl">a = f(1);</div><div class="cl">b = g(a);</div><div class="cl">c = h(b);</div>`;
  const text = chapterText(await codeBook(html, ".cl{font-family:monospace}"));
  assert.ok(text.includes(markListing(["a = f(1);", "b = g(a);", "c = h(b);"])));
});

test("inline code", async () => {
  const text = chapterText(await codeBook("<p>Call <code>f(x)</code> now.</p>"));
  assert.ok(text.includes("Call " + markInline("f(x)") + " now."));
});

test("a poem stays text", async () => {
  const text = chapterText(await codeBook('<p class="verse">Roses</p>', ".verse{white-space:pre-wrap}"));
  assert.ok(text.includes("Roses"));
  assert.ok(!text.includes(markListing(["Roses"])));
});

test("one code element is a listing, and br splits lines", async () => {
  const text = chapterText(await codeBook("<p><code>x = f(1)</code></p><div class=\"code\">a = 1<br/>b = 2</div>"));
  assert.ok(text.includes(markListing(["x = f(1)", "a = 1", "b = 2"])));
});

test("a novel keeps its pre as text", async () => {
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html: "<pre>Dear Sir,\nI write.</pre>" }] }));
  assert.equal(chapterText(book), "Dear Sir, I write.");
  assert.ok(!/[\uE000-\uE007]/.test(chapterText(book)));
});

const table = (inner) => read(makeEpub({ toc: "nav", chapters: [{ title: "One", html: `<table>${inner}</table>` }] })).then(chapterText);

test("tables: thead gives the header", async () => {
  const text = await table("<thead><tr><td>Name</td><td>Size</td></tr></thead><tbody><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></tbody>");
  assert.equal(text, markTable({ header: ["Name", "Size"], rows: [["a", "1"], ["b", "2"]] }));
});

test("tables: a first row of th is the header", async () => {
  const text = await table("<tr><th>Name</th><th>Size</th></tr><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr>");
  assert.equal(text, markTable({ header: ["Name", "Size"], rows: [["a", "1"], ["b", "2"]] }));
});

test("tables: no header gives a null header", async () => {
  const text = await table("<tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr>");
  assert.equal(text, markTable({ header: null, rows: [["a", "1"], ["b", "2"]] }));
});

test("tables: a one-column table is plain text", async () => {
  const text = await table("<tr><td>a</td></tr><tr><td>b</td></tr><tr><td>c</td></tr>");
  assert.equal(text, "a\n\nb\n\nc");
});

test("tables: a caption is a paragraph before the table", async () => {
  const text = await table("<caption>Sizes</caption><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr>");
  assert.equal(text, "Sizes\n\n" + markTable({ header: null, rows: [["a", "1"], ["b", "2"]] }));
});

test("a figure with a code class holds a listing and a caption", async () => {
  const html = `<figure class="code"><figcaption>Listing 1 Adding</figcaption><pre>a = 1\nb = a + 2</pre></figure>`;
  const text = chapterText(await codeBook(html));
  assert.ok(text.includes("Listing 1 Adding\n\n" + markListing(["a = 1", "b = a + 2"])));
});

test("a novel figure with a listing class keeps its blocks", async () => {
  const html = `<figure class="listing"><figcaption>Fig 1</figcaption><p>Line one.</p><p>Line two.</p></figure>`;
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(chapterText(book), "Fig 1\n\nLine one.\n\nLine two.");
});

test("a note reference in a table cell is not cell text", async () => {
  const text = await table(`<tr><td>a<a epub:type="noteref" href="#n1">1</a></td><td>b</td></tr><tr><td>c</td><td>d</td></tr>`);
  assert.equal(text, markTable({ header: null, rows: [["a", "b"], ["c", "d"]] }));
});

// Page breaks and notes given by role, and a note reference that is a link alone in sup.
const NOT_READ = [
  ["a page break with role doc-pagebreak", '<span role="doc-pagebreak" id="p12" aria-label="12">12</span>'],
  ["a note reference with role doc-noteref", '<a role="doc-noteref" href="#n1">1</a>'],
  ["a footnote with role doc-footnote", '<aside role="doc-footnote" id="n1">The note.</aside>'],
  ["an endnote with role doc-endnote", '<span role="doc-endnote" id="e1">The note.</span>'],
  ["a note reference written as a link in sup", '<sup><a href="notes.xhtml#n1" id="r1">[12]</a></sup>'],
];
for (const [name, html] of NOT_READ) {
  test(`${name} is not read, in a paragraph and in a table cell`, async () => {
    const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html: `<p>Hello${html} world.</p>` }] }));
    assert.equal(chapterText(book), "Hello world.");
    const text = await table(`<tr><td>a${html}</td><td>b</td></tr><tr><td>c</td><td>d</td></tr>`);
    assert.equal(text, markTable({ header: null, rows: [["a", "b"], ["c", "d"]] }));
  });
}

test("a superscript that is no note reference is read", async () => {
  const html = '<p>Area m<sup>2</sup>, see <sup><a href="#s1">the side note</a></sup> and page <sup><a href="http://x.y/">3</a></sup>.</p>';
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(chapterText(book), "Area m2, see the side note and page 3.");
});

test("a page break in a pre is not code", async () => {
  const html = `<pre>a = 1\n<span epub:type="pagebreak" id="p4">45</span>b = 2</pre>`;
  const text = chapterText(await codeBook(html));
  assert.ok(text.includes(markListing(["a = 1", "b = 2"])));
});

test("a chapter title from a heading with inline code has no markers", async () => {
  const book = await read(makeEpub({ toc: "none", chapters: [{ title: "", html: "<h1>Using <code>map</code></h1><p>Text here.</p>" }] }));
  assert.equal(book.chapters[0].title, "Using map");
});

test("inline code keeps the spaces at its edges, in a novel and in a programming book", async () => {
  const html = '<p>He typed <tt>hello </tt>and waited.</p><p>The label read<span class="postcode"> SW1A </span>in ink.</p><p>A<tt> </tt>gap.</p>';
  const novel = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(chapterText(novel), "He typed hello and waited.\n\nThe label read SW1A in ink.\n\nA gap.");
  const text = chapterText(await codeBook("<p>Call <code>f(x) </code>now, then<code> g(y)</code>.</p>"));
  assert.ok(text.startsWith(`Call ${markInline("f(x)")} now, then ${markInline("g(y)")}.`), text);
});

test("a newline in the source breaks a listing line only in pre or in a class with white-space pre", async () => {
  const letter = '<p>She read the letter.</p><p class="letter">Dear Sir, I write to you about the house which\nstands empty at the end of the lane, and I ask\nwhether it is for sale.</p><p>She put it down.</p>';
  const novel = await read(makeEpub({ toc: "nav", css: '.letter { font-family: "Courier New", monospace }', chapters: [{ title: "One", html: letter }] }));
  assert.equal(chapterText(novel), "She read the letter.\n\n"
    + "Dear Sir, I write to you about the house which stands empty at the end of the lane, and I ask whether it is for sale.\n\nShe put it down.");
  const css = ".codeline { font-family: UbuntuMono; white-space: pre-wrap } .code { font-family: monospace }";
  const html = '<div class="codeline">a = f(1)\nb = g(a)</div><p>Then.</p><div class="code">val total = items\n    .map(price)\n    .sum()</div>';
  const text = chapterText(await codeBook(html, css));
  assert.ok(text.startsWith(`${markListing(["a = f(1)", "b = g(a)"])}\n\nThen.\n\n${markListing(["val total = items .map(price) .sum()"])}`), text);
});

test("the Gutenberg trim sees a marked line and leaves no marker behind", async () => {
  const html = "<pre>*** START OF THE PROJECT GUTENBERG EBOOK SAMPLE ***\nProduced by a volunteer.</pre><p>The story starts here and goes on.</p>"
    + "<pre>End of the sample\n*** END OF THE PROJECT GUTENBERG EBOOK SAMPLE ***\nLicence terms.</pre>";
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(book.chapters[0].text, "Produced by a volunteer.\n\nThe story starts here and goes on.\n\nEnd of the sample");
});

test("private-use characters in the book's text are removed", async () => {
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html: "<p>An ornament \uE000 sits here.</p><p>Then more (prose) follows.</p>" }] }));
  assert.equal(chapterText(book), "An ornament sits here.\n\nThen more (prose) follows.");
});

test("private-use characters written as character references are removed, in a novel and in a programming book", async () => {
  const html = "<p>An icon &#57344; here.</p><p>A glyph &#xE000; there, (in brackets).</p><p>The end.</p>";
  const plain = "An icon here.\n\nA glyph there, (in brackets).\n\nThe end.";
  const novel = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(chapterText(novel), plain);
  const text = chapterText(await codeBook(html));
  assert.ok(text.startsWith(`${plain}\n\nNext.\n\n${markListing(["def f0(x) = {", "  x + 1", "}"])}`), text);
});

test("inline code in a table cell is marked, and plain in a novel", async () => {
  const html = "<table><tr><th>Call</th><th>Type</th></tr><tr><td><code>f(x)</code></td><td><code>Int =&gt; Int</code></td></tr>"
    + "<tr><td><code>g()</code></td><td>Unit</td></tr></table>";
  const text = chapterText(await codeBook(html));
  const rows = [[markInline("f(x)"), markInline("Int => Int")], [markInline("g()"), "Unit"]];
  assert.ok(text.startsWith(markTable({ header: ["Call", "Type"], rows })), text);
  assert.equal(await table("<tr><td><code>a</code> b</td><td>c</td></tr><tr><td>d</td><td>e</td></tr>"),
    markTable({ header: null, rows: [["a b", "c"], ["d", "e"]] }));
});

test("a listing with nothing to read is no listing", async () => {
  const text = chapterText(await codeBook('<p>See this.</p><div class="code"><img src="a.png" alt=""/></div><pre></pre><p>After.</p>'));
  assert.ok(text.startsWith("See this.\n\nAfter.\n\nNext."), text);
});

test("a novel with scene breaks in pre and a word in tt reads as before", async () => {
  const html = "<p>One.</p><pre>* * *</pre><p>Two.</p><pre>* * *</pre><p>Three.</p><pre>* * *</pre><p>He typed <tt>stop.</tt> and left.</p>";
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(chapterText(book), "One.\n\n* * *\n\nTwo.\n\n* * *\n\nThree.\n\n* * *\n\nHe typed stop. and left.");
});

test("a heading made of code stays a heading", async () => {
  const text = chapterText(await codeBook("<h3><code>flatMap</code></h3><p>It maps and flattens.</p>"));
  assert.ok(text.startsWith(`${markInline("flatMap")}\n\nIt maps and flattens.`), text);
});

test("nested table cells keep a space between them", async () => {
  const text = await table("<tr><td>a</td><td><table><tr><td>p</td><td>q</td></tr></table></td></tr><tr><td>c</td><td>d</td></tr>");
  assert.equal(text, markTable({ header: null, rows: [["a", "p q"], ["c", "d"]] }));
});

test("a one-line code element is a listing in a programming book", async () => {
  const pre = chapterText(await codeBook('<p>Intro.</p><pre>{"id": "42"}</pre><p>After.</p>'));
  assert.ok(pre.includes(markListing(['{"id": "42"}'])), pre);
  const row = '<table class="processedcode"><tr><td class="codeinfo"></td><td class="codeline">{"id": "42"}</td></tr></table>';
  const table = chapterText(await codeBook(`<p>Intro.</p>${row}<p>After.</p>`, ".codeline, .codeinfo { font-family: UbuntuMono }"));
  assert.ok(table.includes(markListing(['{"id": "42"}'])), table);
});

test("three short one-line listings do not make a programming book", async () => {
  const html = "<p>One.</p><pre>val x = f(1)</pre><p>Two.</p><pre>val y = g(2)</pre><p>Three.</p><pre>val z = h(3)</pre>";
  const book = await read(makeEpub({ toc: "nav", chapters: [{ title: "One", html }] }));
  assert.equal(chapterText(book), "One.\n\nval x = f(1).\n\nTwo.\n\nval y = g(2).\n\nThree.\n\nval z = h(3).");
});
