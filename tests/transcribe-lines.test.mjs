import test from "node:test";
import assert from "node:assert/strict";
import { makeLines, formatClock, toTxt, toSrt, toVtt, toParagraphs } from "../site/js/transcribe/lines.js";

const w = (word, start, end) => ({ word, start, end });
const L = (start, end, text) => ({ start, end, text });

/** Lines a, b, c, ... of 1 s each, with these gaps between them. */
function spaced(gaps) {
  const lines = [L(0, 1, "a")];
  for (const gap of gaps) {
    const start = lines.at(-1).end + gap;
    lines.push(L(start, start + 1, String.fromCharCode(97 + lines.length)));
  }
  return lines;
}

test("a sentence end, a long pause, 84 characters and 7 seconds end a line", () => {
  // sentence end
  let lines = makeLines([w("Good", 0, 0.3), w("evening.", 0.3, 0.8), w("Welcome", 0.9, 1.3), w("all", 1.3, 1.5)], "en");
  assert.deepEqual(lines.map((l) => l.text), ["Good evening.", "Welcome all"]);
  assert.equal(lines[1].start, 0.9);
  assert.equal(lines[1].end, 1.5);
  // pause of 0.8 s or more ends the line; 0.79 s does not
  lines = makeLines([w("one", 0, 0.5), w("two", 1.3, 1.6), w("three", 2.39, 2.6)], "en");
  assert.deepEqual(lines.map((l) => l.text), ["one", "two three"]);
  // 84 characters: 12 words of 6 letters + spaces = 83; a 13th would pass 84
  const words = [];
  for (let i = 0; i < 13; i++) words.push(w("abcdef", i * 0.1, i * 0.1 + 0.1));
  lines = makeLines(words, "en");
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text.length, 83);
  assert.equal(lines[1].text, "abcdef");
  // 7 seconds
  const slow = [];
  for (let i = 0; i < 14; i++) slow.push(w("hm", i * 0.7, i * 0.7 + 0.5));
  lines = makeLines(slow, "en");
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(l.end - l.start <= 7);
  assert.equal(lines.map((l) => l.text).join(" "), slow.map(() => "hm").join(" "));
});

test("Devanagari danda ends a line", () => {
  const lines = makeLines([w("ॐ", 0, 0.4), w("नमः", 0.4, 0.9), w("शिवाय।", 0.9, 1.5), w("हरि", 1.5, 1.9), w("ॐ॥", 1.9, 2.3)], "hi");
  assert.deepEqual(lines.map((l) => l.text), ["ॐ नमः शिवाय।", "हरि ॐ॥"]);
});

test("no-space languages join without a space", () => {
  const lines = makeLines([w("你", 0, 0.2), w("好", 0.2, 0.4), w("吗？", 0.4, 0.8), w("好", 0.8, 1)], "zh");
  assert.deepEqual(lines.map((l) => l.text), ["你好吗？", "好"]);
  assert.equal(makeLines([w("a", 0, 1), w("b", 1, 2)], "yue")[0].text, "ab");
  assert.equal(makeLines([w("a", 0, 1), w("b", 1, 2)], "en")[0].text, "a b");
  assert.deepEqual(makeLines([], "en"), []);
});

test("clock and txt", () => {
  assert.equal(formatClock(4.9), "0:00:04");
  assert.equal(formatClock(4325), "1:12:05");
  assert.equal(toTxt([{ start: 4.2, end: 6.9, text: "Hello." }, { start: 4325, end: 4330, text: "Bye" }]), "[0:00:04] Hello.\n[1:12:05] Bye\n");
});

test("the SRT has numbered cues with comma milliseconds", () => {
  const lines = [{ start: 4.2, end: 6.9, text: "Hello." }, { start: 3725.0006, end: 3727, text: "Next" }];
  assert.equal(toSrt(lines), "1\n00:00:04,200 --> 00:00:06,900\nHello.\n\n2\n01:02:05,001 --> 01:02:07,000\nNext\n\n");
});

test("the VTT has dot milliseconds", () => {
  const vtt = toVtt([{ start: 4.2, end: 6.9, text: "Hello." }]);
  assert.equal(vtt, "WEBVTT\n\n00:00:04.200 --> 00:00:06.900\nHello.\n\n");
});

test("cues never overlap, invert or have zero length", () => {
  const lines = makeLines([
    w("a.", 0, 2), w("b.", 1, 1.5), w("c.", 1.5, 1.5), w("d.", 1.55, 1.2), w("e.", 5, 5),
  ], "en");
  assert.equal(lines.length, 5);
  lines.forEach((l, i) => {
    assert.ok(l.start < l.end, `line ${i} start < end`);
    if (i + 1 < lines.length) assert.ok(l.end <= lines[i + 1].start, `line ${i} ends before the next starts`);
  });
  const last = lines[4];
  assert.ok(Math.abs(last.end - last.start - 0.2) < 1e-9);
  // a short cue keeps up to 0.2 s but never passes the next start
  const tight = makeLines([w("x.", 0, 0), w("y.", 0.1, 0.5)], "en");
  assert.equal(tight[0].end, 0.1);
});

test("the 84 limit counts graphemes, not UTF-16 units", () => {
  const word = "शिवाय"; // 3 graphemes, 5 UTF-16 units
  const words = [];
  for (let i = 0; i < 21; i++) words.push(w(word, i * 0.1, i * 0.1 + 0.1)); // 21*3 + 20 = 83
  let lines = makeLines(words.slice(0, 21), "hi");
  assert.equal(lines.length, 1);
  assert.ok(lines[0].text.length > 100);
  words.push(w("ॐ", 2.1, 2.2)); // 83 + 1 + 1 = 85 > 84
  lines = makeLines(words, "hi");
  assert.equal(lines.length, 2);
  assert.equal(lines[1].text, "ॐ");
});

test("a longer pause can be asked for", () => {
  const words = [w("one", 0, 0.5), w("two", 1.5, 1.8), w("three", 3.6, 3.9)];
  assert.deepEqual(makeLines(words, "en").map((l) => l.text), ["one", "two", "three"]);
  assert.deepEqual(makeLines(words, "en", { pauseSeconds: 1.5 }).map((l) => l.text), ["one two", "three"]);
  assert.deepEqual(makeLines(words, "en", {}).map((l) => l.text), ["one", "two", "three"]);
});

test("the vtt escapes &, < and >; the srt and txt keep them", () => {
  const lines = [{ start: 1, end: 2, text: "Tom & Jerry <live> 3 > 2" }];
  assert.equal(toVtt(lines), "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nTom &amp; Jerry &lt;live&gt; 3 &gt; 2\n\n");
  assert.ok(toSrt(lines).includes("Tom & Jerry <live> 3 > 2"));
  assert.ok(toTxt(lines).includes("Tom & Jerry <live> 3 > 2"));
});

test("paragraphs start at long gaps", () => {
  assert.deepEqual(toParagraphs(spaced([0.5, 0.5, 2, 0.5])), [["a", "b", "c"], ["d", "e"]]);
});

test("a song's long median moves the cut", () => {
  // the median gap is 3, so a paragraph starts at a gap of 6 or more
  assert.deepEqual(toParagraphs(spaced([3, 3, 3, 10, 3])), [["a", "b", "c", "d"], ["e", "f"]]);
});

test("a paragraph holds at most 8 lines", () => {
  const lines = Array.from({ length: 20 }, (_, i) => L(i * 1.1, i * 1.1 + 1, `line ${i}`));
  assert.deepEqual(toParagraphs(lines).map((p) => p.length), [8, 8, 4]);
});

test("no lines, no paragraphs", () => {
  assert.deepEqual(toParagraphs([]), []);
});
