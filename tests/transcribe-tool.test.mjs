import test from "node:test";
import assert from "node:assert/strict";
import { canStart, progressLine, transcriptSpace } from "../site/js/ui/transcribe-tool.js";

test("Start waits for a language and a file or link", () => {
  const file = { name: "talk.mp3" };
  const link = "https://youtu.be/abc";
  assert.equal(canStart({ language: "", file, link: "" }), false, "a file, no language");
  assert.equal(canStart({ language: "", file: null, link }), false, "a link, no language");
  assert.equal(canStart({ language: "mr", file: null, link: "" }), false, "a language, nothing in");
  assert.equal(canStart({ language: "mr", file: null, link: "   " }), false, "a language, only spaces in the link field");
  assert.equal(canStart({ language: "mr", file, link: "" }), true, "a file and a language");
  assert.equal(canStart({ language: "mr", file: null, link }), true, "a link and a language");
  // A link whose audio came with Get waits on the shelf for its language.
  assert.equal(canStart({ language: "mr", file: null, link: "", item: { id: "t1" } }), true, "a link that is in");
  assert.equal(canStart({ language: "", file: null, link: "", item: { id: "t1" } }), false, "a link that is in, no language");
});

test("the progress line reads like the spec", () => {
  const parts = (done, total, left) => progressLine({ phase: "parts", doneSeconds: done, totalSeconds: total, leftSeconds: left });
  assert.equal(parts(4320, 11100, 1500), "1 h 12 min of 3 h 05 min · 25 min left");
  // No "left" part before the first part is done.
  assert.equal(parts(4320, 11100, null), "1 h 12 min of 3 h 05 min");
  assert.equal(parts(0, 2700, null), "0 min of 45 min");
  assert.equal(parts(600, 2700, 3700), "10 min of 45 min · 1 h 02 min left");
  // A part of a minute left counts as a minute.
  assert.equal(parts(2690, 2700, 10), "44 min of 45 min · 1 min left");
  assert.equal(parts(2700, 2700, 0), "45 min of 45 min");
  assert.equal(parts(0, 6, null), "0 s of 6 s");
  assert.equal(parts(3, 6, 2.2), "3 s of 6 s · 3 s left");
  // While the file is read its length is not known yet.
  assert.equal(progressLine({ phase: "reading", doneSeconds: 750, totalSeconds: null, leftSeconds: null }), "Reading the audio: 12 min");
  assert.equal(progressLine({ phase: "reading", doneSeconds: 4, totalSeconds: null, leftSeconds: null }), "Reading the audio: 4 s");
  assert.equal(progressLine({ phase: "model", loadedBytes: 5e8, totalBytes: 1715217344 }),
    "Getting the speech-to-text model: 500 MB of 1.72 GB (one time)");
  assert.equal(progressLine({ phase: "download", loadedBytes: 12e6, totalBytes: 140e6 }), "Getting the audio: 12 MB of 140 MB");
  assert.equal(progressLine({ phase: "download", loadedBytes: 12e6, totalBytes: null }), "Getting the audio: 12 MB");
});

test("a transcript needs room for its parts at the peak and twice the models it does not have yet", () => {
  // 3 hours: 16 kHz parts are 345.6 MB, the 44.1 kHz parts of a song 952.56 MB.
  assert.deepEqual(transcriptSpace({ seconds: 10800, separate: false, missingBytes: 0 }), { model: 0, output: 345_600_000 });
  assert.deepEqual(transcriptSpace({ seconds: 10800, separate: true, missingBytes: 1_966_966_272 }),
    { model: 3_933_932_544, output: 952_560_000 });
  // A length that is not known counts as 3 hours.
  assert.deepEqual(transcriptSpace({ seconds: null, separate: false, missingBytes: 0 }), { model: 0, output: 345_600_000 });
});
