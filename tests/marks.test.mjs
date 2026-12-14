import test from "node:test";
import assert from "node:assert/strict";
import {
  markListing, markInline, markTable, looksLikeCode, codeOnlyInProgrammingBooks, LISTING_START, TABLE_START,
} from "../site/js/text/marks.js";

const MARKS = /[-]/;
// A listing that counts for the gate: it looks like code and has 2 lines.
const code = (n) => Array.from({ length: n }, () => markListing(["val x = f(1)", "val y = g(x)"])).join("\n\n");
const book = (text) => [{ title: "One", text }];

test("a listing is its lines between markers", () => {
  assert.equal(markListing(["a", "", "b"]), "a\n\nb");
  assert.equal(markInline("x"), "x");
});

test("a table is its rows, with the header first", () => {
  assert.equal(markTable({ header: ["H1", "H2"], rows: [["a", "b"]] }), "H1H2\nab");
  assert.equal(markTable({ header: null, rows: [["a", "b"]] }), "ab");
});

test("looksLikeCode counts symbols", () => {
  assert.equal(looksLikeCode(["val x = f(1)"]), true);
  assert.equal(looksLikeCode(["Dear Sir, I write to you."]), false);
  assert.equal(looksLikeCode([]), false);
});

test("a book with 3 code listings keeps them", () => {
  const text = code(3);
  assert.deepEqual(codeOnlyInProgrammingBooks(book(text)), book(text));
});

test("a book with 2 code listings loses the markers", () => {
  const out = codeOnlyInProgrammingBooks(book(`${code(1)}\n\n${markListing(["line one", "line two"])}\n\nSee ${markInline("x")} now.`));
  assert.ok(!MARKS.test(out[0].text));
  assert.ok(out[0].text.includes("\n\nline one. line two.\n\n"));
  assert.ok(out[0].text.endsWith("See x now."));
});

test("a listing with no code symbols does not count", () => {
  const text = Array.from({ length: 3 }, () => markListing(["Dear Sir, I write."])).join("\n\n");
  assert.ok(!MARKS.test(codeOnlyInProgrammingBooks(book(text))[0].text));
});

test("plain tables: a table reads as its rows unless the book is a programming book", () => {
  const rows = [[markInline("size"), "Int", "The count."], ["tags", "", "May be empty"]];
  const table = markTable({ header: ["Name", "Type", "Note"], rows });
  const text = `Intro.\n\n${table}\n\nEnd.`;
  assert.equal(codeOnlyInProgrammingBooks(book(text), { plainTables: true })[0].text,
    "Intro.\n\nName Type Note. size Int The count. tags May be empty.\n\nEnd.");
  const programming = `${code(3)}\n\n${table}`;
  assert.deepEqual(codeOnlyInProgrammingBooks(book(programming), { plainTables: true }), book(programming));
});

test("tables stay in every book", () => {
  const table = markTable({ header: ["A", "B"], rows: [["1", "2"]] });
  const out = codeOnlyInProgrammingBooks(book(`${markListing(["x"])}\n\n${table}`));
  assert.ok(out[0].text.includes(table));
  assert.ok(!out[0].text.includes(LISTING_START));
  assert.ok(out[0].text.includes(TABLE_START));
});

test("a listing counts for the gate only with a letter or digit, and 2 lines or 30 characters", () => {
  const three = (lines) => Array.from({ length: 3 }, () => markListing(lines)).join("\n\n");
  assert.ok(!MARKS.test(codeOnlyInProgrammingBooks(book(three(["* * *"])))[0].text));
  assert.ok(!MARKS.test(codeOnlyInProgrammingBooks(book(three(["f(x) + 1"])))[0].text));
  assert.deepEqual(codeOnlyInProgrammingBooks(book(three(["f(x)", "g(y)"]))), book(three(["f(x)", "g(y)"])));
  assert.deepEqual(codeOnlyInProgrammingBooks(book(three(["val total = items.map(price).sum()"]))), book(three(["val total = items.map(price).sum()"])));
});
