import test from "node:test";
import assert from "node:assert/strict";
import { speechText } from "../site/js/text/speech-text.js";
import { markListing, markInline, markTable } from "../site/js/text/marks.js";

const MARKS = /[-]/;
const table = markTable({ header: ["Route", "Verb"], rows: [["/applications", "POST"]] });

test("text without markers is unchanged", () => assert.equal(speechText("One.\n\nTwo.", "en"), "One.\n\nTwo."));

test("a listing", () => {
  assert.equal(
    speechText(markListing(["def f(x) = {", "", "  x + 1", "}"]), "en"),
    "Code. def f open paren x close paren equals open brace. x plus 1. close brace. End of code.",
  );
  assert.equal(speechText(markListing(["+----+----+", "a"]), "en"), "Code. a. End of code.");
});

test("inline code", () => {
  assert.equal(speechText(`the type ${markInline("Int => Int")}.`, "en"), "the type Int arrow Int.");
});

test("a table with a header", () => {
  assert.equal(speechText(table, "en"), "Table. Row 1. Route: /applications. Verb: POST. End of table.");
  assert.equal(
    speechText(markTable({ header: ["A", "B"], rows: [["end.", ""]] }), "en"),
    "Table. Row 1. A: end. End of table.",
  );
});

test("a table without a header", () => {
  assert.equal(
    speechText(markTable({ header: null, rows: [["a", "b"], ["c", "d"]] }), "en"),
    "Table. Row 1. a. b. Row 2. c. d. End of table.",
  );
});

test("inline code in a table cell is read as words", () => {
  const t = markTable({ header: ["Type"], rows: [[markInline("Int => Int")]] });
  assert.equal(speechText(t, "en"), "Table. Row 1. Type: Int arrow Int. End of table.");
});

test("another language", () => {
  assert.equal(speechText(markListing(["def f(x) = {", "  x + 1", "}"]), "de"), "def f(x) = {. x + 1. }.");
  assert.equal(speechText(`ein ${markInline("a => b")} hier`, "de"), "ein a => b hier");
  assert.equal(speechText(table, "de"), "Route: /applications. Verb: POST.");
});

test("an unclosed listing", () => {
  assert.equal(speechText("x = 1", "en"), "Code. x equals 1. End of code.");
  assert.ok(!MARKS.test(speechText("abcdx", "en")));
});
