import test from "node:test";
import assert from "node:assert/strict";
import { pageLines, pdfPageTexts } from "../site/js/books/pdf-layout.js";
import { markInline as I, markListing } from "../site/js/text/marks.js";
import { textContent } from "./helpers/pdf.mjs";

const read = (contents) => pdfPageTexts(contents.map(pageLines));
// Body lines at size 12, 14 units apart from the top of a 792-unit page.
const body = (texts, { top = 740, width } = {}) => texts.map((str, i) => ({ str, x: 50, y: top - 14 * i, width }));
// A letter tag per page index (a, b, ..., z, aa, ab, ...), so page texts differ without digits.
const tag = (i) => (i >= 26 ? tag(Math.floor(i / 26) - 1) : "") + String.fromCharCode(97 + (i % 26));
// Three body lines that differ on every page.
const pageBody = (i) => [`Text of page ${tag(i)} begins.`, `The middle of page ${tag(i)}.`, `The end of page ${tag(i)}.`];
// A page of prose, so that a short code fixture is not a book set in a mono font.
const PROSE = ["This page of prose has more words than the code.", "So the body font of the book is not mono."];
const withProse = (runs) => read([textContent(runs), textContent(body(PROSE))])[0];

test("inline code in its sentence", () => {
  const runs = [
    { str: "foo(x),", x: 80, y: 700, mono: true },
    { str: "now.", x: 170, y: 700 },
    { str: "Call", x: 50, y: 700 },
    { str: "bar", x: 140, y: 700, mono: true },
  ];
  assert.equal(withProse(runs), `Call ${I("foo(x), bar")} now.`);
  const gap = [{ str: "7 (n)", x: 100, y: 700, mono: true, width: 30 }, { str: ",", x: 106, y: 700, width: 3 }];
  assert.equal(withProse(gap), `${I("7")}, ${I("(n)")}`);
});

test("mono words next to each other are one piece", () => {
  const runs = [
    { str: "Print", x: 50, y: 700 },
    { str: '"hello', x: 86, y: 700, mono: true },
    { str: 'world"', x: 134, y: 700, mono: true },
    { str: "now.", x: 184, y: 700 },
  ];
  assert.equal(withProse(runs), `Print ${I('"hello world"')} now.`);
});

test("inline code wrapped over two lines is one piece", () => {
  const runs = [
    { str: "The type", x: 50, y: 700 },
    { str: "(n:", x: 104, y: 700, mono: true },
    { str: "Long)", x: 50, y: 686, mono: true },
    { str: "is shown here.", x: 92, y: 686 },
  ];
  assert.deepEqual(read([textContent(runs)]), [`The type ${I("(n: Long)")} is shown here.`]);
});

test("page lines are plain data", () => {
  const lines = pageLines(textContent([{ str: "Call", x: 50, y: 700 }, { str: "foo(x)", x: 80, y: 700, mono: true }]));
  assert.deepEqual(JSON.parse(JSON.stringify(lines)), lines);
  assert.deepEqual(
    Object.keys(lines[0]).sort(),
    ["charWidth", "end", "mono", "monoChars", "oneFont", "pieces", "proseChars", "size", "x", "y"],
  );
  assert.deepEqual(lines[0].pieces, [{ text: "Call ", mono: false }, { text: "foo(x)", mono: true }]);
});

test("headings come first", () => {
  const runs = [
    ...body(["The first body line of the page.", "The second body line of the page."]),
    { str: "4.2.1 Folding small lists", x: 50, y: 712 },
    { str: "A third body line after it.", x: 50, y: 698 },
    { str: "A Big Heading", x: 50, y: 760, size: 16 },
  ];
  assert.deepEqual(read([textContent(runs)]), [
    "A Big Heading\n\nThe first body line of the page. The second body line of the page.\n\n4.2.1 Folding small lists\n\nA third body line after it.",
  ]);
});

test("a wrapped heading reads as one title", () => {
  const runs = [
    { str: "Folding over", x: 50, y: 770, size: 16 },
    { str: "data structures", x: 50, y: 751, size: 16 },
    ...body(["A body line of the page that is wide.", "Another body line of the page is wide."]),
  ];
  assert.deepEqual(read([textContent(runs)]), [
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
    read(contents),
    contents.map((_, i) => `Words on page ${tag(i)} start here. More words on page ${tag(i)} follow.`),
  );
});

test("a lone page number or roman numeral at a page edge goes", () => {
  const runs = [{ str: "xii", x: 300, y: 770 }, ...body(["Front matter words.", "More of them here."]), { str: "7", x: 300, y: 60 }];
  assert.deepEqual(read([textContent(runs)]), ["Front matter words. More of them here."]);
});

test("an upper-case I, a word such as mix and xl at a page edge stay", () => {
  const runs = [{ str: "I", x: 50, y: 770 }, ...body(["Front matter words.", "More of them here."]), { str: "mix", x: 50, y: 60 }];
  assert.deepEqual(read([textContent(runs)]), ["I\n\nFront matter words. More of them here.\n\nmix"]);
  assert.deepEqual(read([textContent([{ str: "xl", x: 50, y: 770 }, ...body(["Front matter words."])])]), ["xl\n\nFront matter words."]);
});

test("running titles go", () => {
  const contents = Array.from({ length: 40 }, (_, i) => {
    const runs = body(pageBody(i));
    if (i >= 9 && i <= 12) runs.push({ str: "Chapter 4 Trees", x: 50, y: 770 });
    if (i === 19) runs.push({ str: "Chapter 4 Trees", x: 50, y: 400 });
    return textContent(runs);
  });
  const texts = read(contents);
  for (const i of [9, 10, 11, 12]) assert.equal(texts[i], pageBody(i).join(" "));
  // Kept as the last line of page 20 (rule 10 then joins the next page's first paragraph onto it).
  assert.ok(texts[19].includes("\n\nChapter 4 Trees "));
});

test("running titles on every page go", () => {
  // A new title every 5 pages: each is on too few pages for the count, so only the nearby-pages rule removes it.
  const contents = Array.from({ length: 40 }, (_, i) => textContent([
    { str: `Part ${tag(Math.floor(i / 5))} of the book`, x: 50, y: 770 },
    ...body(pageBody(i)),
  ]));
  assert.deepEqual(read(contents), contents.map((_, i) => pageBody(i).join(" ")));
});

test("a line repeated far apart or at another height stays", () => {
  const contents = Array.from({ length: 40 }, (_, i) => {
    const runs = body(pageBody(i));
    if ([4, 14, 24].includes(i)) runs.push({ str: "This line closes the page.", x: 50, y: 698 });
    if ([7, 17, 27].includes(i)) runs.push({ str: "Part One", x: 50, y: 770 });
    if ([32, 33, 34].includes(i)) runs.push({ str: "Summary", x: 50, y: 770 + 6 * (i - 32) });
    return textContent(runs);
  });
  const texts = read(contents);
  for (const i of [4, 14, 24]) assert.ok(texts[i].endsWith("This line closes the page."));
  for (const i of [7, 17, 27]) assert.ok(texts[i].startsWith("Part One\n\n"));
  for (const i of [32, 33, 34]) assert.ok(texts[i].startsWith("Summary\n\n"));
});

test("a label at the top of the body on nearby pages stays", () => {
  const contents = Array.from({ length: 40 }, (_, i) => textContent(body([
    ...([9, 11, 13].includes(i) ? [`EXERCISE 3.${i + 1}`] : []),
    ...pageBody(i),
  ])));
  const texts = read(contents);
  for (const i of [9, 11, 13]) assert.ok(texts[i].startsWith(`EXERCISE 3.${i + 1}`));
});

test("a code line at a page edge stays", () => {
  const contents = Array.from({ length: 10 }, (_, i) => textContent([
    ...body([`Code for page ${tag(i)} is below.`]),
    { str: "def f(x) = {", x: 50, y: 712, mono: true },
    { str: "x", x: 50 + 2 * 7.2, y: 698, mono: true },
    { str: "}", x: 50, y: 684, mono: true },
  ]));
  read(contents).forEach((text, i) => {
    assert.equal(text, `Code for page ${tag(i)} is below.\n\n${markListing(["def f(x) = {", "  x", "}"])}`);
  });
});

test("a book set in a mono font reads as prose", () => {
  const prose = (i) => [`The clerk reads letter ${tag(i)} at the desk`, "and folds it twice before he puts it", `back in drawer ${tag(i)}.`];
  const contents = Array.from({ length: 10 }, (_, i) => textContent([
    { str: "A Manuscript in Draft", x: 200, y: 770, mono: true },
    ...body(prose(i), { width: 300 }).map((run) => ({ ...run, mono: true })),
    { str: String(i + 1), x: 300, y: 40, mono: true },
  ]));
  const texts = read(contents);
  assert.deepEqual(texts, contents.map((_, i) => prose(i).join(" ")));
  for (const text of texts) assert.doesNotMatch(text, /\p{Co}/u);
});

test("footnote markers go", () => {
  const line = (raise) => textContent([
    { str: "Read about", x: 50, y: 700 },
    { str: "closures.", x: 116, y: 700 },
    { str: "5", x: 170, y: 700 + raise, size: 8 },
  ]);
  assert.deepEqual(read([line(4)]), ["Read about closures."]);
  assert.deepEqual(read([line(0)]), ["Read about closures.5"]);
});

test("a listing keeps indentation and empty lines", () => {
  const runs = [
    { str: "def twice(n: Long) = {", x: 60, y: 700, size: 10, mono: true },
    { str: "n * 2", x: 72, y: 688, size: 10, mono: true },
    { str: "}", x: 60, y: 658, size: 10, mono: true },
  ];
  assert.equal(withProse(runs), markListing(["def twice(n: Long) = {", "  n * 2", "", "}"]));
});

test("short lines end sentences", () => {
  const full = Array(20).fill("Each full line of body text is as wide as the others");
  const runs = [...body(full), { str: "Tree data type", x: 50, y: 440 }, { str: "leaf constructor", x: 50, y: 426 }];
  assert.deepEqual(read([textContent(runs)]), [`${full.join(" ")}\n\nTree data type. leaf constructor`]);
});

test("an indented line starts a paragraph", () => {
  const runs = [
    { str: "The first paragraph has one line", x: 50, y: 740, width: 300 },
    { str: "and a second one.", x: 50, y: 726, width: 300 },
    { str: "An indented line starts the next.", x: 62, y: 712, width: 288 },
  ];
  assert.deepEqual(read([textContent(runs)]), [
    "The first paragraph has one line and a second one.\n\nAn indented line starts the next.",
  ]);
});

test("a line-end hyphen between lower-case letters goes", () => {
  const [text] = read([textContent(body(["The words in this exam-", "ple are joined, a well-", "Known one is not."], { width: 300 }))]);
  assert.equal(text, "The words in this example are joined, a well- Known one is not.");
});

const first = "The first line of the paragraph runs on";

test("a paragraph across a page break", () => {
  const pages = (end, start) => read([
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

test("a paragraph joins the next page past a footnote", () => {
  const texts = read([
    textContent([...body([first, "and it carries on over the"], { width: 300 }), { str: "Footnote 3mA short note.", x: 50, y: 80, size: 9 }]),
    textContent([...body(["page break to the next one."], { width: 300 }), { str: "A second paragraph.", x: 50, y: 700, width: 300 }]),
  ]);
  assert.deepEqual(texts, [
    `${first} and it carries on over the page break to the next one.\n\nFootnote 3: A short note.`,
    "A second paragraph.",
  ]);
});

test("a heading or a listing after a paragraph ends it at the page break", () => {
  const ends = [
    [{ str: "A Closing Heading", x: 50, y: 680, size: 16 }, "A Closing Heading"],
    [{ str: "val n = 1", x: 50, y: 690, mono: true }, markListing(["val n = 1"])],
  ];
  for (const [run, block] of ends) {
    const texts = read([
      textContent(body([first, "and it carries on over the"], { width: 300 })),
      textContent([...body(["page break and goes on"], { width: 300 }), run]),
      textContent(body(["lower-case words start this page."], { width: 300 })),
    ]);
    assert.deepEqual(texts, [
      `${first} and it carries on over the page break and goes on`,
      block,
      "lower-case words start this page.",
    ]);
  }
});

// Two body lines, so that size 12 has the most characters (rule 5) next to the footnotes.
const lead = ["A body line sets the size of the body text.", "A second body line keeps it the most common."];
const text = lead.join(" ");

test("footnote prefix", () => {
  const one = [...body(lead), { str: "Footnote 5mSee the notes", x: 50, y: 80, size: 9 }];
  assert.deepEqual(read([textContent(one)]), [`${text}\n\nFootnote 5: See the notes`]);
  const two = [...one, { str: "Footnote 6mA word", x: 50, y: 69, size: 9 }];
  assert.deepEqual(read([textContent(two)]), [`${text}\n\nFootnote 5: See the notes\n\nFootnote 6: A word`]);
});

test("a footnote with a hanging indent stays one block", () => {
  const runs = [
    ...body(lead),
    { str: "Footnote 7mA note that runs on", x: 50, y: 80, size: 9, width: 258 },
    { str: "to its second line.", x: 62, y: 69, size: 9 },
  ];
  assert.deepEqual(read([textContent(runs)]), [`${text}\n\nFootnote 7: A note that runs on to its second line.`]);
});

test("missing font style", () => {
  const content = textContent([{ str: "foo(x) reads as prose.", x: 50, y: 700, mono: true }]);
  content.items[0].fontName = "f_gone";
  assert.deepEqual(read([content]), ["foo(x) reads as prose."]);
});

test("rotated text is kept", () => {
  const [page] = read([textContent([{ str: "Body words.", x: 50, y: 700 }, { str: "Draft copy", x: 590, y: 400, rotate: true }])]);
  assert.ok(page.includes("Body words."));
  assert.ok(page.includes("Draft copy"));
});

test("a page with no text is empty", () => {
  assert.deepEqual(read([]), []);
  assert.deepEqual(read([textContent([]), textContent([{ str: "  ", x: 50, y: 700 }])]), ["", ""]);
});
