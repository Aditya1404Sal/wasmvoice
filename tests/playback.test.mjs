import test from "node:test";
import assert from "node:assert/strict";
import { nextChapter, previousChapter, resumePoint, skipTo, formatClock } from "../site/js/player/playback.js";

const ch = (state, seconds = 100) => ({ state, seconds });

test("the next chapter only when it is ready", () => {
  assert.equal(nextChapter([ch("ready"), ch("ready"), ch("converting")], 0), 1);
  assert.equal(nextChapter([ch("ready"), ch("ready"), ch("converting")], 1), null);
  assert.equal(nextChapter([ch("ready")], 0), null);
});

test("the previous chapter", () => {
  assert.equal(previousChapter([ch("ready"), ch("ready")], 1), 0);
  assert.equal(previousChapter([ch("failed"), ch("ready")], 1), null);
  assert.equal(previousChapter([ch("ready"), ch("ready")], 0), null);
});

test("the stored position is used when its chapter is ready", () =>
  assert.deepEqual(resumePoint({ chapters: [ch("ready"), ch("ready", 50)], position: { chapter: 1, seconds: 20 } }), { chapter: 1, seconds: 20 }));

test("a position in a chapter that is not ready falls back to the first ready chapter", () => {
  assert.deepEqual(
    resumePoint({ chapters: [ch("waiting"), ch("ready"), ch("converting")], position: { chapter: 2, seconds: 30 } }),
    { chapter: 1, seconds: 0 },
  );
  assert.deepEqual(resumePoint({ chapters: [ch("ready"), ch("ready")] }), { chapter: 0, seconds: 0 });
});

test("a position past the end is clamped; no ready chapter gives null", () => {
  assert.deepEqual(resumePoint({ chapters: [ch("ready", 50)], position: { chapter: 0, seconds: 70 } }), { chapter: 0, seconds: 49 });
  assert.equal(resumePoint({ chapters: [ch("waiting")] }), null);
});

test("skipTo stays inside the file", () => {
  assert.equal(skipTo(10, -15, 100), 0);
  assert.equal(skipTo(95, 15, 100), 100);
  assert.equal(skipTo(40, 15, 100), 55);
});

test("formatClock", () => {
  assert.equal(formatClock(192), "03:12");
  assert.equal(formatClock(700), "11:40");
  assert.equal(formatClock(3723), "1:02:03");
});
