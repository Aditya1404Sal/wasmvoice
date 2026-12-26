import test from "node:test";
import assert from "node:assert/strict";
import {
  asrArgs, vadArgs, separateArgs, parseWords, parseSegments, keepSpoken, keepVoiced, VOICE_STEM_PATH,
} from "../site/js/transcribe/part-run.js";

// The exact shapes the engine writes (file_sink.cpp word and segment writers).
const WORDS = '[{"start_sample":1600,"end_sample":5760,"word":"lighthouse","confidence":0},'
  + '{"start_sample":6400,"end_sample":9600,"word":"keeper,","confidence":0}]';
const SEGMENTS = '[{"start_sample":16000,"end_sample":80000,"confidence":0.9},'
  + '{"start_sample":96000,"end_sample":160000,"confidence":0.8}]';

test("asrArgs", () => {
  assert.deepEqual(asrArgs({ language: "hi" }), [
    "--task", "asr", "--family", "crisperwhisper", "--model", "/model.gguf",
    "--audio", "/in/part.wav", "--request-option", "language=hi",
    "--text-out", "/out/text.txt", "--words-out", "/out/words.json",
    "--backend", "webgpu", "--threads", "1",
  ]);
});

test("vadArgs", () => {
  assert.deepEqual(vadArgs(), [
    "--task", "vad", "--family", "silero_vad", "--model", "/vad/",
    "--audio", "/in/part.wav", "--segments-out", "/out/segments.json",
    "--backend", "cpu", "--threads", "1",
  ]);
});

test("separateArgs per family", () => {
  assert.deepEqual(separateArgs("roformer"), [
    "--task", "sep", "--family", "mel_band_roformer", "--model", "/separate.gguf",
    "--audio", "/in/part.wav", "--out-dir", "/out",
    "--backend", "webgpu", "--threads", "1",
  ]);
  assert.throws(() => separateArgs("demucs"), /demucs/);
  assert.throws(() => separateArgs("other"), /other/);
  assert.equal(VOICE_STEM_PATH, "/out/vocals.wav");
});

test("parseWords converts samples to seconds and adds the part start", () => {
  const w = parseWords(WORDS, 600);
  assert.deepEqual(w, [
    { word: "lighthouse", start: 600.1, end: 600.36 },
    { word: "keeper,", start: 600.4, end: 600.6 },
  ]);
  assert.equal(parseWords(WORDS, 0, 8000)[0].start, 0.2);
  assert.deepEqual(parseWords("[]", 5), []);
});

test("parseSegments", () => {
  assert.deepEqual(parseSegments(SEGMENTS, 10), [
    { start: 11, end: 15 }, { start: 16, end: 20 },
  ]);
  assert.deepEqual(parseSegments("[]", 0), []);
});

test("keepSpoken drops words outside every segment", () => {
  const segs = [{ start: 0, end: 5 }, { start: 20, end: 30 }];
  const words = [
    { word: "a", start: 12.0, end: 12.4 },
    { word: "b", start: 5.1, end: 5.2 },
    { word: "c", start: 21, end: 22 },
    { word: "d", start: 5.6, end: 5.8 },
  ];
  assert.deepEqual(keepSpoken(words, segs).map((w) => w.word), ["b", "c"]);
  assert.deepEqual(keepSpoken(words, segs, 1).map((w) => w.word), ["b", "c", "d"]);
  assert.deepEqual(keepSpoken(words, []), []);
});

/** 16 kHz PCM: `seconds` of silence with a tone of `amplitude` in each [from, to) second range. */
function stem(seconds, tones) {
  const pcm = new Int16Array(seconds * 16000);
  for (const { from, to, amplitude } of tones) {
    for (let i = from * 16000; i < to * 16000; i++) pcm[i] = Math.round(amplitude * Math.sin((2 * Math.PI * 440 * i) / 16000));
  }
  return pcm;
}

test("keepVoiced keeps a word when the voice is loud within the margin", () => {
  // A sine of amplitude A has an RMS of A / sqrt(2): 800 is about -35 dBFS, 100 about -53 dBFS.
  const pcm = stem(10, [{ from: 1, to: 2, amplitude: 800 }, { from: 6, to: 7, amplitude: 100 }]);
  const words = [
    { word: "sung", start: 1.2, end: 1.6 },
    { word: "edge", start: 2.2, end: 2.4 }, // the voice ends 0.2 s before it
    { word: "far", start: 3, end: 3.5 },
    { word: "faint", start: 6.2, end: 6.6 },
    { word: "silent", start: 8, end: 8 },
  ];
  assert.deepEqual(keepVoiced(words, pcm, 0).map((w) => w.word), ["sung", "edge"]);
  assert.deepEqual(keepVoiced(words, pcm, 0, { marginSeconds: 0.1 }).map((w) => w.word), ["sung"]);
  assert.deepEqual(keepVoiced(words, pcm, 0, { thresholdDb: -55 }).map((w) => w.word), ["sung", "edge", "faint"]);
});

test("keepVoiced reads word times from the file start and stays inside the part", () => {
  const pcm = stem(4, [{ from: 0, to: 0.5, amplitude: 800 }, { from: 3.6, to: 4, amplitude: 800 }]);
  const words = [
    { word: "first", start: 600, end: 600.3 },
    { word: "middle", start: 601.5, end: 602 },
    { word: "last", start: 603.8, end: 604 },
  ];
  assert.deepEqual(keepVoiced(words, pcm, 600).map((w) => w.word), ["first", "last"]);
  assert.deepEqual(keepVoiced([], pcm, 600), []);
});
