import test from "node:test";
import assert from "node:assert/strict";
import { PAGES_PER_CHAPTER, joinPageText, pdfChapters } from "../site/js/books/pdf-chapters.js";

const pages = (n) => Array.from({ length: n }, (_, i) => `Page ${i + 1} text.`);

test("joins lines and hyphens", () => {
  assert.equal(joinPageText([{ str: "exam-", hasEOL: true }, { str: "ple text" }]), "example text");
  assert.equal(joinPageText([{ str: "One  line", hasEOL: true }, { str: "Two", hasEOL: true }]), "One line\nTwo");
  assert.equal(joinPageText([{ str: "well-", hasEOL: true }, { str: "Known" }]), "well-\nKnown");
});

test("outline chapters", () => {
  const out = pdfChapters({ pageTexts: pages(8), outline: [{ title: "One", pageIndex: 0 }, { title: "Two", pageIndex: 3 }] });
  assert.deepEqual(out.map((c) => c.title), ["One", "Two"]);
  assert.equal(out[0].text, "Page 1 text.\n\nPage 2 text.\n\nPage 3 text.");
  assert.equal(out[1].text, pages(8).slice(3).join("\n\n"));
});

test("out-of-order outline", () => {
  const out = pdfChapters({ pageTexts: pages(6), outline: [{ title: "Two", pageIndex: 3 }, { title: "One", pageIndex: 0 }] });
  assert.deepEqual(out.map((c) => c.title), ["One", "Two"]);
});

test("repeated page keeps the first title", () => {
  const out = pdfChapters({ pageTexts: pages(6), outline: [{ title: "A", pageIndex: 0 }, { title: "B", pageIndex: 0 }, { title: "C", pageIndex: 4 }] });
  assert.deepEqual(out.map((c) => c.title), ["A", "C"]);
});

test("front pages join the first chapter", () => {
  const out = pdfChapters({ pageTexts: pages(6), outline: [{ title: "One", pageIndex: 2 }] });
  assert.equal(out.length, 1);
  assert.ok(out[0].text.startsWith("Page 1 text."));
});

test("no outline gives chapters of 10 pages", () => {
  assert.equal(PAGES_PER_CHAPTER, 10);
  for (const outline of [null, []]) {
    const out = pdfChapters({ pageTexts: pages(25), outline });
    assert.deepEqual(out.map((c) => c.title), ["Pages 1–10", "Pages 11–20", "Pages 21–25"]);
  }
});

test("empty chapters are dropped", () => {
  const texts = pages(6).map((t, i) => (i >= 3 ? "" : t));
  const out = pdfChapters({ pageTexts: texts, outline: [{ title: "One", pageIndex: 0 }, { title: "Blank", pageIndex: 3 }] });
  assert.deepEqual(out.map((c) => c.title), ["One"]);
});
