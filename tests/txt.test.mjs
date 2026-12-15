import test from "node:test";
import assert from "node:assert/strict";
import { decodeText, parseTxt } from "../site/js/books/txt.js";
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
  const book = parseTxt(txt("\uFEFFChapter 1\r\n\r\nA.\r\n\r\nChapter 2\r\n\r\nB."), { fileName: "w.txt" });
  assert.equal(book.chapters.length, 2);
  for (const c of book.chapters) {
    assert.ok(!c.text.includes("\r"));
    assert.ok(!c.text.includes("\uFEFF"));
    assert.ok(!c.title.includes("\uFEFF"));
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

test("a file that is not UTF-8 is read as Windows-1252 (Latin-1 Project Gutenberg files)", () => {
  // "Café" with é = 0xE9, and quotes 0x93 and 0x94, as Windows-1252 writes them.
  const latin = Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x6f, 0x6b, 0x94, 0x2e]);
  assert.equal(parseTxt(latin, { fileName: "l.txt" }).chapters[0].text, "Café “ok”.");
  assert.equal(parseTxt(txt("Café “ok”."), { fileName: "u.txt" }).chapters[0].text, "Café “ok”.");
});

test("a heading line with its title on the next line is one chapter cut", () => {
  const book = parseTxt(txt("CHAPTER I.\nThe Time Traveller\n\nIt was dark.\n\nCHAPTER II.\nThe Machine\n\nIt was light."), { fileName: "t.txt" });
  assert.deepEqual(book.chapters.map((c) => c.title), ["CHAPTER I. The Time Traveller", "CHAPTER II. The Machine"]);
  assert.equal(book.chapters[0].text, "CHAPTER I.\nThe Time Traveller\n\nIt was dark.");
});

test("a word after Chapter, Part or Book is no number: no chapter cut", () => {
  for (const line of ["Book dim", "Part mix", "Part mix, part magic.", "CIVIL."]) {
    const book = parseTxt(txt(`${line}\n\nOne.\n\nChapter 1\n\nTwo.\n\nChapter 2\n\nThree.`), { fileName: "w.txt" });
    assert.deepEqual(book.chapters.map((c) => c.title), ["w", "Chapter 1", "Chapter 2"], line);
  }
  const numbered = parseTxt(txt("Part iv\n\nOne.\n\nBook Twelve\n\nTwo.\n\nChapter XL: The End\n\nThree."), { fileName: "n.txt" });
  assert.deepEqual(numbered.chapters.map((c) => c.title), ["Part iv", "Book Twelve", "Chapter XL: The End"]);
});

test("runs of blank lines read like one blank line", () => {
  const one = parseTxt(txt("A.\n\nB.\n\nC."), { fileName: "b.txt" });
  const many = parseTxt(txt("A.\n\n\n\nB.\n \n\t\n\nC."), { fileName: "b.txt" });
  assert.deepEqual(many.chapters, one.chapters);
});

test("private-use characters in the text are removed", () => {
  const book = parseTxt(txt("An ornament \uE000 sits here.\n\nThen \uE002 more (prose) follows."), { fileName: "a.txt" });
  assert.equal(book.chapters[0].text, "An ornament  sits here.\n\nThen  more (prose) follows.");
});

test("one stray byte keeps a UTF-8 file UTF-8", () => {
  const bytes = Uint8Array.from([...txt("“Café"), 0x92, ...txt(" déjà vu”")]);
  assert.equal(decodeText(bytes), "“Café déjà vu”");
});

test("as many bad bytes as good characters is Windows-1252", () => {
  assert.equal(decodeText(Uint8Array.from([0xc3, 0xa9, 0x93])), "Ã©“");
});
