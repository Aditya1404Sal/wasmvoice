import test from "node:test";
import assert from "node:assert/strict";
import { parseTxt } from "../site/js/books/txt.js";
import { cleanChapters, splitIntoParts, BookError, PART_CHARS } from "../site/js/books/book.js";

const txt = (s) => new TextEncoder().encode(s);
const words = (s) => s.split(/\s+/).filter(Boolean);

test("chapter lines make chapters", () => {
  const book = parseTxt(txt("Some words first.\n\nCHAPTER I\n\nIt was dark.\n\nChapter 2. The Sea\n\nWaves came."), { fileName: "sea.txt" });
  assert.deepEqual(book.chapters.map((c) => c.title), ["sea", "CHAPTER I", "Chapter 2. The Sea"]);
  assert.equal(book.chapters[1].text, "CHAPTER I\n\nIt was dark.");
});

test("roman numeral headings", () =>
  assert.deepEqual(parseTxt(txt("I.\n\nOne.\n\nII. The Machine\n\nTwo."), { fileName: "a.txt" }).chapters.map((c) => c.title), ["I.", "II. The Machine"]));

test("a one-line paragraph that starts with I is not a heading", () => {
  const book = parseTxt(txt("I went home.\n\nChapter 1\n\nA.\n\nChapter 2\n\nB."), { fileName: "a.txt" });
  assert.deepEqual(book.chapters.map((c) => c.title), ["a", "Chapter 1", "Chapter 2"]);
  assert.equal(book.chapters[0].text, "I went home.");
});

test("one heading alone does not split the book", () =>
  assert.equal(parseTxt(txt("Chapter 1\n\nText here."), { fileName: "a.txt" }).chapters.length, 1));

test("a line inside a paragraph is not a heading", () => {
  const book = parseTxt(txt("Chapter 1 was long\nand slow.\n\nChapter 2\n\nB."), { fileName: "a.txt" });
  assert.equal(book.chapters.length, 1);
});

test("without headings the book is cut into parts of at most 20000 characters at paragraph ends", () => {
  const paragraph = "word ".repeat(199) + "end.";
  const input = Array(50).fill(paragraph).join("\n\n");
  const book = parseTxt(txt(input), { fileName: "long.txt" });
  assert.deepEqual(book.chapters.map((c) => c.title), ["Part 1", "Part 2", "Part 3"]);
  for (const c of book.chapters) {
    assert.ok(c.text.length <= PART_CHARS);
    assert.ok(c.text.endsWith("end."));
  }
  assert.deepEqual(words(book.chapters.map((c) => c.text).join(" ")), words(input));
});

test("the Project Gutenberg header and footer are left out", () => {
  const input = "Title: The Time Machine\nAuthor: H. G. Wells\n\n*** START OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***\n\nI.\n\nA.\n\nII.\n\nB.\n\n*** END OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***\n\nLicence text.";
  const book = parseTxt(txt(input), { fileName: "pg35.txt" });
  assert.equal(book.title, "The Time Machine");
  assert.equal(book.author, "H. G. Wells");
  assert.ok(!book.chapters.some((c) => c.text.includes("Licence") || c.text.includes("***")));
  assert.equal(book.chapters.length, 2);
});

test("a byte order mark and Windows line ends", () => {
  const book = parseTxt(txt("﻿Chapter 1\r\n\r\nA.\r\n\r\nChapter 2\r\n\r\nB."), { fileName: "w.txt" });
  assert.equal(book.chapters.length, 2);
  for (const c of book.chapters) {
    assert.ok(!c.text.includes("\r"));
    assert.ok(!c.text.includes("﻿"));
    assert.ok(!c.title.includes("﻿"));
  }
});

test("an empty file gives no chapters", () => {
  const book = parseTxt(txt(" \n\n "), { fileName: "e.txt" });
  assert.deepEqual(book.chapters, []);
  assert.equal(book.language, null);
  assert.equal(book.cover, null);
});

test("cleanChapters drops chapters without text and numbers empty titles", () =>
  assert.deepEqual(cleanChapters([{ title: " ", text: "a" }, { title: "B", text: " \n" }, { title: "C\n x", text: "c" }]),
    [{ title: "Chapter 1", text: "a" }, { title: "C x", text: "c" }]));

test("splitIntoParts cuts at a blank line, then a sentence end, then a space, then the limit", () => {
  assert.deepEqual(splitIntoParts("aaaa\n\nbbbb cccc", 10), ["aaaa", "bbbb cccc"]);
  assert.deepEqual(splitIntoParts("aaa. bbb ccc ddd", 10), ["aaa.", "bbb ccc", "ddd"]);
  assert.deepEqual(splitIntoParts("aaaaaaaaaaaa", 5), ["aaaaa", "aaaaa", "aa"]);
  assert.equal(new BookError("empty", "x").name, "BookError");
});

test("private-use characters in the text are removed", () => {
  const book = parseTxt(txt("An ornament \uE000 sits here.\n\nThen \uE002 more (prose) follows."), { fileName: "a.txt" });
  assert.equal(book.chapters[0].text, "An ornament  sits here.\n\nThen  more (prose) follows.");
});
