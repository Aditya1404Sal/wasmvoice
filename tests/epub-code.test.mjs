import test from "node:test";
import assert from "node:assert/strict";
import { codeClasses } from "../site/js/books/epub-code.js";

test("codeClasses finds monospace font families by class", () => {
  const found = codeClasses([
    ".codeline { font-family: UbuntuMono; white-space: pre-wrap }",
    'p.src{font-family:"Courier New",monospace}',
    ".verse { white-space: pre-wrap; font-family: Georgia }",
  ]);
  assert.ok(found.has("codeline"));
  assert.ok(found.has("src"));
  assert.ok(!found.has("verse"));
});

test("odd css: comments, @media and a rule with no closing brace", () => {
  const found = codeClasses(["/* c */ @media screen { .a, .b { font-family: monospace !important } } .c { font-family: mono"]);
  assert.deepEqual([...found].sort(), ["a", "b"]);
});

test("only the class of the last simple selector counts", () => {
  const found = codeClasses(["div.listing .line { font-family: Menlo } td.cell > span.x { font-family: Consolas }"]);
  assert.deepEqual([...found].sort(), ["line", "x"]);
});
