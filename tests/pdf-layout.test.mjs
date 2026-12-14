import test from "node:test";
import assert from "node:assert/strict";
import { pageLines, pdfPageTexts } from "../site/js/books/pdf-layout.js";
import { codeOnlyInProgrammingBooks, markInline as I, markListing, markTable } from "../site/js/text/marks.js";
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
// A page with a sentence and a listing that looks like code; 3 of them make a programming book.
const CODE = ["val sample = Seq(4,5,6)", "val total = sample.sum", "println(total)"];
const codePage = (i) => textContent([
  { str: `Example ${tag(i)} sums a list.`, x: 50, y: 740 },
  ...CODE.map((str, j) => ({ str, x: 50, y: 712 - 12 * j, size: 10, mono: true })),
]);
const CODE_PAGES = [0, 1, 2].map(codePage);
// The chapter texts of a PDF book as parsePdf gates them, one chapter per page.
const pdfBook = (contents) =>
  codeOnlyInProgrammingBooks(read(contents).map((text, i) => ({ title: tag(i), text })), { plainTables: true }).map((c) => c.text);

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
    ["cells", "charWidth", "end", "mono", "monoChars", "oneFont", "pieces", "proseChars", "size", "x", "y"],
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

// n full body lines from `top`, different on each page, with a page number at the foot.
const fullPage = (i, n, extra = []) => textContent([
  ...extra,
  ...Array.from({ length: n }, (_, j) => ({ str: `Each full line of body text is as wide as the others ${tag(i)}${tag(j)}`, x: 50, y: 700 - 14 * j, width: 300 })),
  { str: String(i + 1), x: 300, y: 40 },
]);

test("a running head of two lines close together goes", () => {
  const contents = Array.from({ length: 10 }, (_, i) => textContent([
    { str: "The Book of Trees", x: 50, y: 770 },
    { str: String(i + 1), x: 50, y: 758 },
    ...body(pageBody(i)),
  ]));
  assert.deepEqual(read(contents), contents.map((_, i) => pageBody(i).join(" ")));
});

test("a chapter heading larger than the body stays at a page edge", () => {
  const texts = read(Array.from({ length: 40 }, (_, i) => fullPage(i, 20, i % 4 ? [] : [{ str: `Chapter ${i / 4 + 1}`, x: 50, y: 740, size: 18 }])));
  assert.equal(texts.filter((t) => /^Chapter \d+\n\n/.test(t)).length, 10);
});

test("a chapter number alone at a page edge stays", () => {
  const texts = read(Array.from({ length: 40 }, (_, i) => fullPage(i, 20, i % 8 ? [] : [{ str: String(i / 8 + 1), x: 300, y: 740, size: 18 }])));
  for (const [page, number] of [[0, "1"], [8, "2"], [16, "3"]]) assert.ok(texts[page].startsWith(`${number}\n\n`), texts[page].slice(0, 20));
});

test("a body line of digits at normal spacing from the body stays", () => {
  const texts = read([fullPage(0, 5, [{ str: "1984", x: 50, y: 630 }]), fullPage(1, 5), fullPage(2, 5)]);
  assert.match(texts[0], /\bae 1984\b/);
});

test("first lines that differ only in a number stay", () => {
  const all = read(Array.from({ length: 12 }, (_, i) => fullPage(i, 20, [{ str: `Day ${i + 1}`, x: 50, y: 714 }]))).join(" ");
  for (let n = 1; n <= 12; n++) assert.match(all, new RegExp(`\\bDay ${n}\\b`));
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

test("a code-heavy book keeps its code", () => {
  // More than half of the characters are mono, but they are full of code symbols.
  const contents = Array.from({ length: 10 }, (_, i) => codePage(i));
  assert.deepEqual(read(contents), contents.map((_, i) => `Example ${tag(i)} sums a list.\n\n${markListing(CODE)}`));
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

// A table line: its cells at x 50, 200 and 350.
const row = (y, cells) => cells.map((str, i) => ({ str, x: 50 + 150 * i, y }));

// A table with a sentence directly above and below it.
const ROUTES = [
  { str: "The routes of the service are these.", x: 50, y: 726 },
  ...row(712, ["Path", "Method", "Use"]),
  ...row(698, ["/items", "GET", "List the items"]),
  ...row(684, ["/items", "POST", "Add an item"]),
  ...row(670, ["/items/{id}", "DELETE", "Remove an item"]),
  { str: "Each route answers with a page.", x: 50, y: 656 },
];
const ROUTES_TEXT = `The routes of the service are these.\n\n${markTable({
  header: ["Path", "Method", "Use"],
  rows: [["/items", "GET", "List the items"], ["/items", "POST", "Add an item"], ["/items/{id}", "DELETE", "Remove an item"]],
})}\n\nEach route answers with a page.`;

test("a table", () => {
  assert.equal(withProse(ROUTES), ROUTES_TEXT);
});

test("a table in a PDF book that is not a programming book reads as its rows", () => {
  assert.equal(pdfBook([textContent(ROUTES), textContent(body(PROSE))])[0], "The routes of the service are these.\n\n"
    + "Path Method Use. /items GET List the items. /items POST Add an item. /items/{id} DELETE Remove an item."
    + "\n\nEach route answers with a page.");
});

test("a table in a PDF programming book stays a table", () => {
  assert.equal(pdfBook([textContent(ROUTES), ...CODE_PAGES])[0], ROUTES_TEXT);
});

test("a contents page is not a table", () => {
  // Right-aligned page numbers, an arabic or a lower-case roman one, end every line.
  const entry = (y, title, page) => [{ str: title, x: 50, y }, { str: page, x: 500 - 6 * page.length, y }];
  const contents = textContent([
    { str: "Contents", x: 50, y: 760, size: 16 },
    ...entry(730, "Preface", "ix"),
    ...entry(716, "Lists and their folds", "1"),
    ...entry(702, "Trees from the ground up", "23"),
    ...entry(688, "Parsing small languages", "141"),
  ]);
  assert.equal(pdfBook([...CODE_PAGES, contents])[3],
    "Contents\n\nPreface ix Lists and their folds 1 Trees from the ground up 23 Parsing small languages 141");
});

test("a table whose last column is numbers stays a table", () => {
  const runs = [...row(712, ["Town", "Sales"]), ...row(698, ["Leeds", "40"]), ...row(684, ["York", "52"]), ...row(670, ["Bath", "7"])];
  assert.equal(pdfBook([textContent(runs), ...CODE_PAGES])[0],
    markTable({ header: ["Town", "Sales"], rows: [["Leeds", "40"], ["York", "52"], ["Bath", "7"]] }));
});

test("a table cell keeps its inline code and its column", () => {
  const runs = [
    ...row(712, ["Name", "Type", "Note"]),
    { str: "size", x: 50, y: 698, mono: true }, { str: "Int", x: 200, y: 698, mono: true }, { str: "The count.", x: 350, y: 698 },
    { str: "name", x: 50, y: 684, mono: true }, { str: "Always set.", x: 350, y: 684 },
    { str: "tags", x: 50, y: 670, mono: true }, { str: "List", x: 200, y: 670, mono: true }, { str: "May be empty.", x: 350, y: 670 },
  ];
  const rows = [[I("size"), I("Int"), "The count."], [I("name"), "", "Always set."], [I("tags"), I("List"), "May be empty."]];
  assert.equal(withProse(runs), markTable({ header: ["Name", "Type", "Note"], rows }));
});

test("a list of words is not a table", () => {
  // Two cells on each line, but only the first cell start lines up.
  const runs = [
    { str: "Oak", x: 50, y: 700 }, { str: "a tall tree,", x: 120, y: 700 },
    { str: "Elm", x: 50, y: 686 }, { str: "a wide one,", x: 160, y: 686 },
    { str: "Fir", x: 50, y: 672 }, { str: "green all year,", x: 100, y: 672 },
    { str: "Ash", x: 50, y: 658 }, { str: "pale in winter.", x: 200, y: 658 },
  ];
  assert.equal(withProse(runs), "Oak a tall tree, Elm a wide one, Fir green all year, Ash pale in winter.");
});

test("two lines with cells are not a table", () => {
  const runs = [...row(700, ["Path", "Method", "Use"]), ...row(686, ["/items", "GET", "List the items."])];
  assert.equal(withProse(runs), "Path Method Use /items GET List the items.");
});

test("a listing with aligned comments stays a listing", () => {
  const code = ["val a = 1       // one", "val bb = 22     // two", "val ccc = 333   // three"];
  const runs = code.map((str, j) => ({ str, x: 50, y: 700 - 12 * j, size: 10, mono: true }));
  assert.equal(withProse(runs), markListing(["val a = 1 // one", "val bb = 22 // two", "val ccc = 333 // three"]));
});

test("a page of a listing with its comments or line numbers in a column of their own is a listing", () => {
  const code = Array.from({ length: 12 }, (_, j) => `val v${j} = compute(${j})`);
  const page = (runs) => textContent([{ str: "The listing below runs each step.", x: 50, y: 740 }, ...runs]);
  const comments = code.flatMap((str, j) => [
    { str, x: 50, y: 700 - 12 * j, size: 10, mono: true },
    { str: `// step ${j}`, x: 260, y: 700 - 12 * j, size: 10, mono: true },
  ]);
  assert.equal(pdfBook([...CODE_PAGES, page(comments)])[3],
    `The listing below runs each step.\n\n${markListing(code.map((str, j) => `${str} // step ${j}`))}`);
  const numbered = code.flatMap((str, j) => [
    { str: String(j + 1), x: 30, y: 700 - 12 * j, size: 10, mono: true },
    { str, x: 60, y: 700 - 12 * j, size: 10, mono: true },
  ]);
  assert.equal(pdfBook([...CODE_PAGES, page(numbered)])[3],
    `The listing below runs each step.\n\n${markListing(code.map((str, j) => `${j + 1} ${str}`))}`);
});

test("a table in a book set in a mono font has no inline code", () => {
  const runs = [
    ...body(["The clerk files the report under its date", "and writes the totals in the ledger."], { width: 300 }),
    ...row(690, ["Month", "Total"]), ...row(676, ["May", "40"]), ...row(662, ["June", "52"]),
  ];
  assert.deepEqual(read([textContent(runs.map((run) => ({ ...run, mono: true })))]), [
    `The clerk files the report under its date and writes the totals in the ledger.\n\n${markTable({
      header: ["Month", "Total"], rows: [["May", "40"], ["June", "52"]],
    })}`,
  ]);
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

// The opening lines of a chapter that starts with a drop cap.
const OPENING = ["he morning was cold and the road was empty,", "so she walked on to the old mill by the river", "and sat down there to wait for the others."];

test("a drop cap goes in front of the first word of the top line it spans", () => {
  const two = textContent([
    { str: "T", x: 50, y: 686, size: 28, width: 17 },
    { str: OPENING[0], x: 70, y: 700, width: 280 },
    { str: OPENING[1], x: 70, y: 686, width: 280 },
    { str: OPENING[2], x: 50, y: 672, width: 300 },
  ]);
  assert.deepEqual(read([two]), [`T${OPENING.join(" ")}`]);
  const three = textContent([
    { str: "T", x: 50, y: 672, size: 40, width: 24 },
    ...OPENING.map((str, i) => ({ str, x: 78, y: 700 - 14 * i, width: 272 })),
    { str: "Then the bell rang in the tower of the old church.", x: 50, y: 658, width: 300 },
  ]);
  assert.deepEqual(read([three]), [`T${OPENING.join(" ")} Then the bell rang in the tower of the old church.`]);
});

test("a drop cap that is a whole word keeps its space", () => {
  const page = textContent([
    { str: "A", x: 50, y: 686, size: 28, width: 17 },
    { str: "long time ago the road was empty,", x: 73, y: 700, width: 277 },
    { str: OPENING[1], x: 70, y: 686, width: 280 },
    { str: OPENING[2], x: 50, y: 672, width: 300 },
  ]);
  assert.deepEqual(read([page]), [`A long time ago the road was empty, ${OPENING.slice(1).join(" ")}`]);
});

test("a diagonal watermark is a line of its own after the page's lines", () => {
  const lines = Array.from({ length: 12 }, (_, j) => `Body line ${tag(j)} of the page has these words in it`);
  const page = textContent([...body(lines, { width: 300 }), { str: "Licensed to a reader", x: 120, y: 610, size: 48, angle: 45, width: 420 }]);
  assert.deepEqual(read([page]), [`${lines.join(" ")}\n\nLicensed to a reader`]);
});

test("rotated margin text is a line of its own after the page's lines", () => {
  const full = Array(20).fill("Each full line of body text is as wide as the others");
  const page = textContent([...body(full, { width: 300 }), { str: "preprint, draft 3 of the notes", x: 20, y: 560, size: 20, rotate: true }]);
  assert.deepEqual(read([page]), [`${full.join(" ")}\n\npreprint, draft 3 of the notes`]);
});

test("a line's size is the size of most of its characters", () => {
  const runs = [
    ...body(lead),
    { str: "Then call", x: 50, y: 712 },
    { str: "fetch()", x: 110, y: 712, size: 14, mono: true },
    { str: "on the list of items.", x: 175, y: 712 },
  ];
  assert.deepEqual(read([textContent(runs)]), [`${text} Then call ${I("fetch()")} on the list of items.`]);
});

test("the words of one run keep their spaces when the run has no width", () => {
  assert.deepEqual(read([textContent([{ str: "three plain words", x: 50, y: 700, width: 0 }])]), ["three plain words"]);
});

// A column of lines at x, 12 units apart from 700 - dy; each run ends a line.
const column = (name, x, n = 6, dy = 0) => Array.from({ length: n }, (_, j) =>
  ({ str: `${name}${j + 1} words of this column line`, x, y: 700 - 12 * j - dy, size: 10, width: 220, eol: true }));
const columnOrder = (runs) => runs.map((r) => r.str).join("\n");

test("a page in two columns keeps the content order", () => {
  const left = column("L", 50);
  left[2].str = "L3 words of this exam-";
  left[3].str = "ple in the left column";
  const right = column("R", 320);
  const before = textContent(body([first, "and it carries on over the"], { width: 300 }));
  assert.deepEqual(read([before, textContent([...left, ...right])]), [
    `${first} and it carries on over the`,
    [...left, ...right].map((r) => r.str).join("\n").replace("exam-\nple", "example"),
  ]);
});

test("two columns whose lines do not line up keep the content order", () => {
  for (const n of [6, 12, 30]) {
    const runs = [...column("L", 50, n), ...column("R", 320, n, 6)];
    assert.deepEqual(read([textContent(runs)]), [columnOrder(runs)], `${n} lines`);
  }
});

test("two columns where one ends early keep the content order, also in a programming book", () => {
  for (const n of [10, 5]) {
    const runs = [...column("L", 50, 30), ...column("R", 320, n)];
    assert.deepEqual(read([textContent(runs)]), [columnOrder(runs)], `30 + ${n} lines`);
    assert.equal(pdfBook([...CODE_PAGES, textContent(runs)])[3], columnOrder(runs), `30 + ${n} lines`);
  }
});

test("two columns that do not line up under a full-width block keep the content order", () => {
  // A running head and a folio; a full-width line spans the text width.
  const frame = [{ str: "Journal of Trees, Vol. 3", x: 50, y: 770, size: 8, eol: true }, { str: "17", x: 300, y: 30, size: 8, eol: true }];
  const full = (str, y, size = 10) => ({ str, x: 50, y, size, width: 490, eol: true });
  const columns = (n, top) => [...column("L", 50, n).map((r) => ({ ...r, y: r.y - 700 + top })), ...column("R", 320, n, 6).map((r) => ({ ...r, y: r.y - 700 + top }))];
  // A paper's first page: title, authors and an abstract of 12 lines over two columns.
  const paper = [
    ...frame, full("A Study of the Growth of Trees", 740, 16), full("in Cold and Windy Places", 720, 16), full("A. Author, B. Author", 695),
    ...Array.from({ length: 12 }, (_, j) => full(`Abstract line ${j + 1} runs across the whole width of the page here and on`, 670 - 12 * j)),
    ...columns(36, 500),
  ];
  // A full-width figure at the top with a caption of 3 lines.
  const figure = [...frame, ...[0, 1, 2].map((j) => full(`Figure 2. Caption line ${j + 1} of the figure, which spans both columns`, 480 - 12 * j)), ...columns(31, 430)];
  assert.deepEqual(read([textContent(paper), textContent(figure)]), [columnOrder(paper), columnOrder(figure)]);
});

test("side-by-side listings drawn one after the other keep the content order", () => {
  const left = Array.from({ length: 12 }, (_, j) => ({ str: `int a${j} = f(${j});`, x: 50, y: 700 - 12 * j, size: 10, mono: true, eol: true }));
  const right = Array.from({ length: 12 }, (_, j) => ({ str: `val a${j} = f(${j})`, x: 320, y: 700 - 12 * j, size: 10, mono: true, eol: true }));
  const runs = [{ str: "The two versions side by side.", x: 50, y: 740, eol: true }, ...left, ...right];
  assert.equal(pdfBook([...CODE_PAGES, textContent(runs)])[3], columnOrder(runs));
});

test("a page in two columns of a book set in a mono font keeps the content order", () => {
  const mono = (runs) => runs.map((run) => ({ ...run, mono: true }));
  const prose = (i) => textContent(mono(body(Array.from({ length: 20 }, (_, j) => `The clerk reads letter ${tag(i)}${tag(j)} at the desk`))));
  const aligned = [...column("L", 50, 12), ...column("R", 320, 12)];
  const offset = [...column("L", 50, 12), ...column("R", 320, 12, 6)];
  // Runs in row order, with a space run between the columns.
  const rows = column("R", 320, 12).flatMap((r, j) => [{ ...aligned[j], eol: false }, { str: " ", x: 280, y: r.y, size: 10 }, r]);
  const texts = read([...[0, 1, 2, 3, 4].map(prose), ...[aligned, offset, rows].map((runs) => textContent(mono(runs)))]);
  assert.deepEqual(texts.slice(5), [columnOrder(aligned), columnOrder(offset), columnOrder(rows).replace(/\n \n/g, " ")]);
});

test("a one-column page reads as before whatever the order of its content stream", () => {
  const full = "Each full line of body text is as wide as the others";
  const lines = (i, n, top = 740) => body(Array.from({ length: n }, (_, j) => `${full} ${tag(i)}${tag(j)}.`), { top, width: 300 });
  // Each page as [runs in reading order, the same runs in stream order].
  const pages = [];
  // A running title at the left edge or centred and a page number come last: ten full pages and a page of 2 lines.
  [...Array(10).fill(20), 2].forEach((n, i) => {
    const edges = [
      { str: "The Book of Trees", x: i % 2 ? 160 : 50, y: 770, size: 9, width: 80 },
      { str: String(i + 1), x: 195, y: 40, size: 9, width: 10 },
    ];
    pages.push([[...edges, ...lines(i, n)], [...lines(i, n), ...edges]]);
  });
  // The lower half first, then the upper half at the same left edge.
  const halves = lines(11, 20);
  pages.push([halves, [...halves.slice(10), ...halves.slice(0, 10)]]);
  // A centred heading of three short lines after a full page; a right-aligned epigraph of two lines after 3 lines.
  const heading = ["Chapter Three", "The Pool", "of Tears"].map((str, j) => ({ str, x: 200 - 3.5 * str.length, y: 760 - 16 * j, size: 14 }));
  pages.push([[...heading, ...lines(12, 20, 700)], [...lines(12, 20, 700), ...heading]]);
  const epigraph = ["Not all those who wander", "are lost, the old song says."].map((str, j) => ({ str, x: 230, y: 760 - 14 * j, width: 120 }));
  pages.push([[...epigraph, ...lines(13, 3, 720)], [...lines(13, 3, 720), ...epigraph]]);
  // A right-aligned closing of 5 lines low on the page, drawn after the line below it: the stream rises little.
  const closing = ["With every good wish", "for the coming year,", "I remain, dear sir,", "your servant always,", "Henry Lane of Leeds"]
    .map((str, j) => ({ str, x: 230, y: 572 - 14 * j, width: 120 }));
  const last = lines(15, 1, 502);
  pages.push([[...lines(14, 12), ...closing, ...last], [...lines(14, 12), ...last, ...closing]]);
  const texts = read(pages.map(([ordered]) => textContent(ordered)));
  assert.deepEqual(read(pages.map(([, stream]) => textContent(stream))), texts);
  for (const text of texts.slice(0, 12)) assert.doesNotMatch(text, /Trees|\n/);
});

test("vertical text keeps the content order", () => {
  const lines = ["一行目の文です。", "二行目の文です。", "三行目の文です。", "四行目の文です。"];
  const page = textContent(lines.map((str, i) => ({ str, x: 500 - 20 * i, y: 740, width: 12, dir: "ttb", eol: true })));
  assert.deepEqual(read([page]), [lines.join("\n")]);
});

test("a two-column index in a programming book is not a table", () => {
  const left = ["abstraction 4, 12", "algebra 44", "applicative 205", "arrays 31, 33", "branching 19", "closures 22", "combinators 78", "currying 27"];
  const right = ["folds 38", "functors 187", "generators 126", "handlers 229", "laziness 64", "monads 199", "monoids 175", "parsers 146"];
  // Runs in row order, with the space runs a PDF has between them.
  const index = textContent([
    { str: "Index", x: 50, y: 760, size: 16, eol: true },
    ...left.flatMap((str, j) => [
      { str, x: 50, y: 730 - 12 * j, size: 9 },
      { str: " ", x: 200, y: 730 - 12 * j, size: 9 },
      { str: right[j], x: 320, y: 730 - 12 * j, size: 9, eol: true },
    ]),
  ]);
  assert.equal(pdfBook([...CODE_PAGES, index])[3], ["Index", ...left.map((l, j) => `${l} ${right[j]}`)].join("\n"));
});

test("private-use characters in the PDF text are removed", () => {
  const runs = [{ str: "An ornament \uE000 marks this line,", x: 50, y: 700 }, { str: "and a \uE004 table mark too.", x: 50, y: 686 }];
  assert.deepEqual(read([textContent(runs)]), ["An ornament marks this line, and a table mark too."]);
  assert.deepEqual(read([textContent([{ str: "縦の\uE002文です。", x: 500, y: 740, width: 12, dir: "ttb", eol: true }])]), ["縦の文です。"]);
});

test("a page with no text is empty", () => {
  assert.deepEqual(read([]), []);
  assert.deepEqual(read([textContent([]), textContent([{ str: "  ", x: 50, y: 700 }])]), ["", ""]);
});

test("1000 pages in under 3 s", () => {
  // 40 lines a page: 30 body lines, a table of 4 lines and a listing of 6.
  const cells = [["Key", "Value"], ["a", "one"], ["b", "two"], ["c", "three"]];
  const code = Array.from({ length: 6 }, (_, j) => `val ${tag(j)} = f(${j})`);
  const contents = Array.from({ length: 1000 }, (_, i) => textContent([
    ...body(Array.from({ length: 30 }, (_, j) => `Line ${tag(j)} of page ${tag(i)} has a few words in it.`)),
    ...cells.flatMap(([key, value], j) => [{ str: key, x: 50, y: 310 - 14 * j }, { str: value, x: 200, y: 310 - 14 * j }]),
    ...code.map((str, j) => ({ str, x: 50, y: 240 - 12 * j, size: 10, mono: true })),
  ]));
  const start = performance.now();
  const texts = pdfPageTexts(contents.map(pageLines));
  const ms = performance.now() - start;
  assert.equal(texts.length, 1000);
  assert.ok(ms < 3000, `${Math.round(ms)} ms`);
  assert.ok(texts[500].endsWith(`${markTable({ header: cells[0], rows: cells.slice(1) })}\n\n${markListing(code)}`));
});
