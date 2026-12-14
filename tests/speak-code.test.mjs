import test from "node:test";
import assert from "node:assert/strict";
import { speakCodeLine, speakInlineCode, SYMBOL_WORDS } from "../site/js/text/speak-code.js";

const TABLE = [
  ["===", "triple equals"], ["!==", "not double equals"], ["...", "dot dot dot"],
  ["=>", "arrow"], ["->", "arrow"], ["<-", "left arrow"],
  ["::", "colon colon"], [":=", "colon equals"], ["==", "equals equals"],
  ["!=", "not equals"], ["<=", "less or equal"], [">=", "greater or equal"],
  ["&&", "and"], ["||", "or"], ["++", "plus plus"],
  ["--", "minus minus"], ["+=", "plus equals"], ["-=", "minus equals"],
  ["*=", "times equals"], ["/=", "slash equals"], ["<<", "shift left"],
  [">>", "shift right"], ["(", "open paren"], [")", "close paren"],
  ["[", "open bracket"], ["]", "close bracket"], ["{", "open brace"],
  ["}", "close brace"], ["=", "equals"], ["+", "plus"],
  ["-", "minus"], ["*", "star"], ["/", "slash"],
  ["%", "percent"], ["<", "less than"], [">", "greater than"],
  ["!", "not"], ["&", "ampersand"], ["|", "pipe"],
  ["^", "caret"], ["~", "tilde"], ["?", "question mark"],
  ["@", "at"], ["#", "hash"], ["$", "dollar"],
  ["\\", "backslash"], [":", "colon"], [";", "semicolon"],
  [",", "comma"], [".", "dot"], ["'", "tick"],
  ["`", "backtick"],
];

test("every symbol has its words", () => {
  for (const [symbol, words] of TABLE) {
    if (symbol === "'" || symbol === "`") {
      assert.equal(speakCodeLine("x" + symbol), "x " + words);
    } else {
      assert.equal(speakCodeLine("a " + symbol + " b"), "a " + words + " b", symbol);
    }
  }
  assert.equal(SYMBOL_WORDS.length, TABLE.length);
  for (let i = 1; i < SYMBOL_WORDS.length; i++) {
    assert.ok(SYMBOL_WORDS[i - 1][0].length >= SYMBOL_WORDS[i][0].length, "longest first");
  }
});

test("the example line", () => {
  assert.equal(
    speakCodeLine("case Cons(x,xs) => x + sum(xs)"),
    "case Cons open paren x comma xs close paren arrow x plus sum open paren xs close paren",
  );
});

test("names", () => {
  assert.equal(speakCodeLine("formatResult"), "format Result");
  assert.equal(speakCodeLine("HTTPServer"), "HTTP Server");
  assert.equal(speakCodeLine("is_empty"), "is underscore empty");
  assert.equal(speakCodeLine("_"), "underscore");
  assert.equal(speakCodeLine("r1"), "r1");
});

test("numbers", () => {
  assert.equal(speakCodeLine("-42"), "minus 42");
  assert.equal(speakCodeLine("x-1"), "x minus 1");
  assert.equal(speakCodeLine("f(-1)"), "f open paren minus 1 close paren");
  assert.equal(speakCodeLine("1.0"), "1.0");
});

test("strings", () => {
  assert.equal(speakCodeLine('"Hello, World"'), "quote Hello, World, end quote");
  assert.equal(speakCodeLine('""'), "empty string");
  assert.equal(speakCodeLine("'ab'"), "quote ab, end quote");
  assert.equal(speakCodeLine("'a'"), "tick a tick");
});

test("comments", () => {
  assert.equal(speakCodeLine("x = 1 // the start"), "x equals 1 comment, the start");
  assert.equal(speakCodeLine("# note"), "comment, note");
  assert.equal(speakCodeLine("  -- sql note"), "comment, sql note");
  assert.equal(speakCodeLine("a /* b */ c"), "a comment, b, c");
});

test("prompts", () => {
  assert.equal(speakCodeLine("scala> val x = 1"), "scala prompt, val x equals 1");
  assert.equal(speakCodeLine("$ ls -la"), "shell prompt, ls minus la");
  assert.equal(speakCodeLine(">>> print(1)"), "prompt, print open paren 1 close paren");
  assert.equal(speakCodeLine("a > b"), "a greater than b");
});

test("drawings", () => {
  assert.equal(speakCodeLine("+----+----+"), "");
  assert.equal(speakCodeLine("├── src"), "src");
  assert.equal(speakCodeLine("====="), "");
  assert.equal(speakCodeLine("}"), "close brace");
  assert.equal(speakCodeLine("})});"), "close brace close paren close brace close paren semicolon");
  assert.equal(speakCodeLine("a ---- b"), "a b");
  assert.equal(speakCodeLine("a === b"), "a triple equals b");
  assert.equal(speakCodeLine("f(...)"), "f open paren dot dot dot close paren");
  assert.equal(speakCodeLine("   "), "");
});

test("other characters", () => {
  assert.equal(speakCodeLine("x § y"), "x § y");
});

test("inline", () => {
  assert.equal(speakInlineCode("Int => Int"), "Int arrow Int");
});
