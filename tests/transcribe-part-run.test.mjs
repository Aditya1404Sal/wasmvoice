import test from "node:test";
import assert from "node:assert/strict";
import {
  asrArgs, vadArgs, separateArgs, parseWords, parseSegments, keepSpoken, VOICE_STEM_PATH,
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
  ]);
});

test("vadArgs", () => {
  assert.deepEqual(vadArgs(), [
    "--task", "vad", "--family", "silero_vad", "--model", "/vad/",
    "--audio", "/in/part.wav", "--segments-out", "/out/segments.json",
  ]);
});

test("separateArgs per family", () => {
  assert.deepEqual(separateArgs("roformer"), [
    "--task", "sep", "--family", "mel_band_roformer", "--model", "/separate.gguf",
    "--audio", "/in/part.wav", "--out-dir", "/out",
  ]);
  assert.deepEqual(separateArgs("demucs"), [
    "--task", "sep", "--family", "htdemucs", "--model", "/separate.gguf",
    "--audio", "/in/part.wav", "--out-dir", "/out",
  ]);
  assert.throws(() => separateArgs("other"));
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
