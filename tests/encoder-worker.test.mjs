// The encoder worker in Node: `self` is a stand-in that records the posts.
import test from "node:test";
import assert from "node:assert/strict";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { parseWav } from "../site/js/audio/wav.js";
import { NO_AAC } from "./helpers/built.mjs";

const posted = [];
globalThis.self = { postMessage: (message) => posted.push(message) };
await import("../site/js/audio/encoder-worker.js");

const answered = async () => {
  for (let i = 0; i < 200 && posted.length === 0; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("a thrown value that is not an Error is answered with a readable message", async () => {
  posted.length = 0;
  const unreadable = { arrayBuffer() { throw { code: 42 }; } };
  self.onmessage({ data: { type: "join", segments: [unreadable], sampleRate: 24000, title: "" } });
  await answered();
  assert.deepEqual(posted, [{ error: '{"code":42}' }]);
});

test("an m4a task with wav: true also answers the WAV of the same PCM", { skip: NO_AAC }, async () => {
  posted.length = 0;
  const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
  // In Node the message is not cloned, so the test's encoder (with a file URL for the codec) reaches pcmToM4a.
  const createEncoder = (options) => createAacEncoder({ ...options, loadModule });
  const pcm = Int16Array.from({ length: 4800 }, (_, i) => (i % 200) - 100);
  self.onmessage({ data: { type: "m4a", sampleRate: 24000, pcm: pcm.slice(), title: "", wav: true, createEncoder } });
  await answered();
  const [answer] = posted;
  assert.ok(answer.m4a.length > 0, JSON.stringify(answer));
  assert.equal(answer.seconds, 0.2);
  assert.deepEqual(parseWav(answer.wav), { sampleRate: 24000, channels: 1, pcm });
});
