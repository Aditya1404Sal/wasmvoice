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
    speakCodeLine("case Node(l,r) => l + size(r)"),
    "case Node open paren l comma r close paren arrow l plus size open paren r close paren",
  );
});

test("names", () => {
  assert.equal(speakCodeLine("parseHeader"), "parse Header");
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

test("// and /* open a comment only at the line start, after white space or after ; { } ) ,", () => {
  assert.equal(speakCodeLine("curl http://localhost:8080/items"), "curl http colon slash slash localhost colon 8080 slash items");
  assert.equal(speakCodeLine("cp files/* dest/"), "cp files slash star dest slash");
  assert.equal(speakCodeLine("x = 1 // note"), "x equals 1 comment, note");
  assert.equal(speakCodeLine("/* c */"), "comment, c");
  assert.equal(speakCodeLine("f();// done"), "f open paren close paren semicolon comment, done");
  assert.equal(speakInlineCode("http://x.y/z"), "http colon slash slash x dot y slash z");
});

test("a hyphen between two letters reads dash", () => {
  assert.equal(speakCodeLine("Set-Cookie: id=1"), "Set dash Cookie colon id equals 1");
  assert.equal(speakCodeLine("(map-indexed f xs)"), "open paren map dash indexed f xs close paren");
  assert.equal(speakCodeLine("x-1"), "x minus 1");
  assert.equal(speakCodeLine("a - b"), "a minus b");
  assert.equal(speakCodeLine("-n"), "minus n");
});

test("an apostrophe between two letters is part of the word", () => {
  assert.equal(speakCodeLine("error: can't open the user's file"), "error colon can't open the user's file");
  assert.equal(speakCodeLine("print('don't')"), "print open paren quote don't, end quote close paren");
  assert.equal(speakCodeLine("f'{n} items'"), "f quote {n} items, end quote");
});

test("a lifetime is a tick, not a string", () => {
  assert.equal(
    speakCodeLine("fn longest<'a>(x: &'a str) -> &'a str {"),
    "fn longest less than tick a greater than open paren x colon ampersand tick a str close paren arrow ampersand tick a str open brace",
  );
});

test("# and -- at the line start are a comment only before a space or the line end", () => {
  assert.equal(speakCodeLine("#include <stdio.h>"), "hash include less than stdio dot h greater than");
  assert.equal(speakCodeLine("#[derive(Debug, Clone)]"), "hash open bracket derive open paren Debug comma Clone close paren close bracket");
  assert.equal(speakCodeLine("    --name web \\"), "minus minus name web backslash");
  assert.equal(speakCodeLine("# a comment"), "comment, a comment");
  assert.equal(speakCodeLine("-- a comment"), "comment, a comment");
  assert.equal(speakCodeLine("#"), "comment");
});

test("inline code has no line start, so # and -- are never comments there", () => {
  assert.equal(speakInlineCode("--verbose"), "minus minus verbose");
  assert.equal(speakInlineCode("# note"), "hash note");
  assert.equal(speakInlineCode("-- note"), "minus minus note");
});

test("a long line of short names or open quotes is spoken fast", () => {
  for (const unit of ["b+", "'a ", "f'a "]) {
    const start = performance.now();
    speakCodeLine(unit.repeat(30000));
    assert.ok(performance.now() - start < 1000, `${unit}: ${Math.round(performance.now() - start)} ms`);
  }
});
