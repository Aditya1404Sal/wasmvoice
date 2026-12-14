import test from "node:test";
import assert from "node:assert/strict";
import { pdfPageTexts } from "../site/js/books/pdf-layout.js";
import { markListing } from "../site/js/text/marks.js";
import { textContent } from "./helpers/pdf.mjs";

// Body lines at size 12, 14 units apart from the top of a 792-unit page.
const body = (texts, { top = 740, width } = {}) => texts.map((str, i) => ({ str, x: 50, y: top - 14 * i, width }));
// A letter tag per page index (a, b, ..., z, aa, ab, ...), so page texts differ without digits.
const tag = (i) => (i >= 26 ? tag(Math.floor(i / 26) - 1) : "") + String.fromCharCode(97 + (i % 26));

test("inline code in its sentence", () => {
  const runs = [
    { str: "foo(x),", x: 80, y: 700, mono: true },
    { str: "now.", x: 170, y: 700 },
    { str: "Call", x: 50, y: 700 },
    { str: "bar", x: 140, y: 700, mono: true },
  ];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), ["Call foo(x), bar now."]);
  const gap = [{ str: "1 (x)", x: 100, y: 700, mono: true, width: 30 }, { str: ",", x: 106, y: 700, width: 3 }];
  assert.deepEqual(pdfPageTexts([textContent(gap)]), ["1, (x)"]);
});

test("headings come first", () => {
  const runs = [
    ...body(["The first body line of the page.", "The second body line of the page."]),
    { str: "2.5.1 Annonymous functions", x: 50, y: 712 },
    { str: "A third body line after it.", x: 50, y: 698 },
    { str: "A Big Heading", x: 50, y: 760, size: 16 },
  ];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), [
    "A Big Heading\n\nThe first body line of the page. The second body line of the page.\n\n2.5.1 Annonymous functions\n\nA third body line after it.",
  ]);
});

test("a wrapped heading reads as one title", () => {
  const runs = [
    { str: "Folding over", x: 50, y: 770, size: 16 },
    { str: "data structures", x: 50, y: 751, size: 16 },
    ...body(["A body line of the page that is wide.", "Another body line of the page is wide."]),
  ];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), [
    "Folding over data structures\n\nA body line of the page that is wide. Another body line of the page is wide.",
  ]);
});

test("repeated lines and page numbers go", () => {
  // The footer moves 3 units per page, so only the book-wide count removes it, not the running-title rule.
  const contents = Array.from({ length: 10 }, (_, i) => textContent([
    ...body([`Words on page ${tag(i)} start here.`, `More words on page ${tag(i)} follow.`]),
    { str: String(i + 1), x: 300, y: 120 },
    { str: "www.example.info", x: 250, y: 46 + 3 * i },
  ]));
  assert.deepEqual(
    pdfPageTexts(contents),
    contents.map((_, i) => `Words on page ${tag(i)} start here. More words on page ${tag(i)} follow.`),
  );
});

test("a lone page number or roman numeral at a page edge goes", () => {
  const runs = [{ str: "xii", x: 300, y: 770 }, ...body(["Front matter words.", "More of them here."]), { str: "7", x: 300, y: 60 }];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), ["Front matter words. More of them here."]);
});

test("running titles go", () => {
  const lines = (i) => [`Text of page ${tag(i)} begins.`, `The middle of page ${tag(i)}.`, `The end of page ${tag(i)}.`];
  const contents = Array.from({ length: 40 }, (_, i) => {
    const runs = body(lines(i));
    if (i >= 9 && i <= 12) runs.push({ str: "Chapter 2 Lists", x: 50, y: 770 });
    if (i === 19) runs.push(...body(["Chapter 2 Lists", "More text after the words.", "The last words of the page."], { top: 400 }));
    return textContent(runs);
  });
  const texts = pdfPageTexts(contents);
  for (const i of [9, 10, 11, 12]) assert.equal(texts[i], lines(i).join(" "));
  assert.ok(texts[19].includes("Chapter 2 Lists"));
});

test("a code line at a page edge stays", () => {
  const contents = Array.from({ length: 10 }, (_, i) => textContent([
    ...body([`Code for page ${tag(i)} is below.`]),
    { str: "def f(x) = {", x: 50, y: 712, mono: true },
    { str: "x", x: 50 + 2 * 7.2, y: 698, mono: true },
    { str: "}", x: 50, y: 684, mono: true },
  ]));
  pdfPageTexts(contents).forEach((text, i) => {
    assert.equal(text, `Code for page ${tag(i)} is below.\n\n${markListing(["def f(x) = {", "  x", "}"])}`);
  });
});

test("footnote markers go", () => {
  const line = (raise) => textContent([
    { str: "Read about", x: 50, y: 700 },
    { str: "lambdas.", x: 116, y: 700 },
    { str: "5", x: 164, y: 700 + raise, size: 8 },
  ]);
  assert.deepEqual(pdfPageTexts([line(4)]), ["Read about lambdas."]);
  assert.deepEqual(pdfPageTexts([line(0)]), ["Read about lambdas.5"]);
});

test("a listing keeps indentation and empty lines", () => {
  const runs = [
    { str: "def foo(x: Int) = {", x: 60, y: 700, size: 10, mono: true },
    { str: "x + 1", x: 72, y: 688, size: 10, mono: true },
    { str: "}", x: 60, y: 658, size: 10, mono: true },
  ];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), [markListing(["def foo(x: Int) = {", "  x + 1", "", "}"])]);
});

test("short lines end sentences", () => {
  const full = Array(20).fill("Each full line of body text is as wide as the others");
  const runs = [...body(full), { str: "List data type", x: 50, y: 440 }, { str: "data constructor", x: 50, y: 426 }];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), [`${full.join(" ")}\n\nList data type. data constructor`]);
});

test("an indented line starts a paragraph", () => {
  const runs = [
    { str: "The first paragraph has one line", x: 50, y: 740, width: 300 },
    { str: "and a second one.", x: 50, y: 726, width: 300 },
    { str: "An indented line starts the next.", x: 62, y: 712, width: 288 },
  ];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), [
    "The first paragraph has one line and a second one.\n\nAn indented line starts the next.",
  ]);
});

test("a line-end hyphen between lower-case letters goes", () => {
  const [text] = pdfPageTexts([textContent(body(["The words in this exam-", "ple are joined, a well-", "Known one is not."], { width: 300 }))]);
  assert.equal(text, "The words in this example are joined, a well- Known one is not.");
});

test("a paragraph across a page break", () => {
  const first = "The first line of the paragraph runs on";
  const pages = (end, start) => pdfPageTexts([
    textContent(body([first, end], { width: 300 })),
    textContent([...body([start], { width: 300 }), { str: "A second paragraph.", x: 50, y: 700, width: 300 }]),
  ]);
  assert.deepEqual(pages("and it carries on over the", "page break to the next one."), [
    `${first} and it carries on over the page break to the next one.`,
    "A second paragraph.",
  ]);
  assert.deepEqual(pages("and this paragraph ends here.", "Then a new one starts."), [
    `${first} and this paragraph ends here.`,
    "Then a new one starts.\n\nA second paragraph.",
  ]);
  assert.deepEqual(pages("and the language is called", "Scala by its makers."), [
    `${first} and the language is called Scala by its makers.`,
    "A second paragraph.",
  ]);
  assert.deepEqual(pages("and it stops at a short form, e.g.", "a list."), [
    `${first} and it stops at a short form, e.g. a list.`,
    "A second paragraph.",
  ]);
});

// Two body lines, so that size 12 has the most characters (rule 5) next to the footnotes.
const lead = ["A body line sets the size of the body text.", "A second body line keeps it the most common."];
const text = lead.join(" ");

test("footnote prefix", () => {
  const one = [...body(lead), { str: "Footnote 5mThe name", x: 50, y: 80, size: 9 }];
  assert.deepEqual(pdfPageTexts([textContent(one)]), [`${text}\n\nFootnote 5: The name`]);
  const two = [...one, { str: "Footnote 6mA word", x: 50, y: 69, size: 9 }];
  assert.deepEqual(pdfPageTexts([textContent(two)]), [`${text}\n\nFootnote 5: The name\n\nFootnote 6: A word`]);
});

test("a footnote with a hanging indent stays one block", () => {
  const runs = [
    ...body(lead),
    { str: "Footnote 7mA note that runs on", x: 50, y: 80, size: 9, width: 258 },
    { str: "to its second line.", x: 62, y: 69, size: 9 },
  ];
  assert.deepEqual(pdfPageTexts([textContent(runs)]), [`${text}\n\nFootnote 7: A note that runs on to its second line.`]);
});

test("missing font style", () => {
  const content = textContent([{ str: "foo(x) reads as prose.", x: 50, y: 700, mono: true }]);
  content.items[0].fontName = "f_gone";
  assert.deepEqual(pdfPageTexts([content]), ["foo(x) reads as prose."]);
});

test("rotated text is kept", () => {
  const [text] = pdfPageTexts([textContent([{ str: "Body words.", x: 50, y: 700 }, { str: "Draft copy", x: 590, y: 400, rotate: true }])]);
  assert.ok(text.includes("Body words."));
  assert.ok(text.includes("Draft copy"));
});

test("a page with no text is empty", () => {
  assert.deepEqual(pdfPageTexts([]), []);
  assert.deepEqual(pdfPageTexts([textContent([]), textContent([{ str: "  ", x: 50, y: 700 }])]), ["", ""]);
});
