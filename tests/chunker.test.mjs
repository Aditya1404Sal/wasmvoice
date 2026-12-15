import test from "node:test";
import assert from "node:assert/strict";
import { splitIntoChunks } from "../site/js/text/chunker.js";

test("short sentences join into one chunk", () =>
  assert.deepEqual(splitIntoChunks("One. Two."), ["One. Two."]));
test("a chunk does not cut a sentence", () => {
  const out = splitIntoChunks("First sentence here. Second sentence is here. Third one.", { maxChars: 40 });
  assert.ok(out.length >= 2);
  for (const c of out) { assert.ok(c.length <= 40); assert.ok(c.endsWith(".")); }
});
test("a blank line always starts a new chunk", () =>
  assert.deepEqual(splitIntoChunks("One.\n\nTwo."), ["One.", "Two."]));
test("a line break inside a paragraph becomes a space", () =>
  assert.deepEqual(splitIntoChunks("One line\nand more."), ["One line and more."]));
test("no chunk has a line break or is empty", () => {
  const text = "A\r\nb.\r\n\r\n\r\n\t\tC d.\n \n \n\nE\tf. G h.\r\n";
  const out = splitIntoChunks(text, { maxChars: 8 });
  assert.ok(out.length > 0);
  for (const c of out) {
    assert.ok(c.length > 0);
    assert.ok(!/[\r\n\t]/.test(c));
    assert.equal(c, c.trim());
  }
});
test("5000 characters without a sentence end stay below the limit", () => {
  const out = splitIntoChunks("word ".repeat(1000));
  for (const c of out) assert.ok(c.length <= 300);
});
test("5000 characters without any space are cut at the limit", () => {
  const out = splitIntoChunks("x".repeat(5000));
  assert.equal(out.length, 17);
});
test("an empty text gives no chunks", () => {
  assert.deepEqual(splitIntoChunks(""), []);
  assert.deepEqual(splitIntoChunks(" \n\t \n"), []);
});
test("all words stay, in the same order", () => {
  const text = "The quick brown fox. Jumps over\nthe lazy dog!\n\nA second paragraph? Yes, it is. " + "more words ".repeat(100);
  const words = (s) => s.split(/\s+/).filter(Boolean);
  const out = splitIntoChunks(text, { maxChars: 50 });
  assert.deepEqual(words(out.join(" ")), words(text));
});
test("Japanese splits at its own sentence end", () =>
  assert.deepEqual(splitIntoChunks("今日は晴れです。明日は雨です。", { maxChars: 10, locale: "ja" }), ["今日は晴れです。", "明日は雨です。"]));
test("a cut never splits an emoji", () => {
  const cases = [
    ["😀".repeat(400), 301],
    ["a".repeat(299) + "😀" + "b".repeat(10), 300],
  ];
  for (const [text, maxChars] of cases) {
    const out = splitIntoChunks(text, { maxChars });
    for (const c of out) {
      assert.ok(c.length <= maxChars);
      assert.ok(c.isWellFormed(), "lone surrogate in chunk");
    }
    assert.equal(out.join(""), text);
  }
});
test("a limit of one still ends and keeps emoji whole", () => {
  assert.deepEqual(splitIntoChunks("😀😀", { maxChars: 1 }), ["😀", "😀"]);
  assert.deepEqual(splitIntoChunks("ab", { maxChars: 1 }), ["a", "b"]);
});

test("a sentence of exactly maxChars stays whole, also after another sentence", () => {
  const exact = "Exactly twenty char.";
  assert.equal(exact.length, 20);
  assert.deepEqual(splitIntoChunks(exact, { maxChars: 20 }), [exact]);
  assert.deepEqual(splitIntoChunks(`Hi. ${exact}`, { maxChars: 20 }), ["Hi.", exact]);
  assert.deepEqual(splitIntoChunks(exact, { maxChars: 19 }), ["Exactly twenty", "char."]);
  // Two sentences that fill the limit exactly share a chunk.
  assert.deepEqual(splitIntoChunks("Hi. Abc.", { maxChars: 8 }), ["Hi. Abc."]);
});

test("a long Japanese sentence without spaces is cut at the limit and keeps every character", () => {
  const text = "日本語の文".repeat(140) + "。";
  const out = splitIntoChunks(text, { locale: "ja" });
  assert.deepEqual(out.map((c) => c.length), [300, 300, 101]);
  assert.equal(out.join(""), text);
});
