import test from "node:test";
import assert from "node:assert/strict";
import { openSegmentEncoder } from "../site/js/audio/encoder-client.js";

/** A stand-in for the browser's Worker (Node has none): it records the message types and can answer. */
class FakeWorker {
  static made = [];
  constructor() {
    this.types = [];
    this.terminated = false;
    FakeWorker.made.push(this);
  }
  postMessage(message) { this.types.push(message.type); }
  terminate() { this.terminated = true; }
  answer(data) { this.onmessage?.({ data }); }
}

const withWorker = (fn) => async () => {
  FakeWorker.made = [];
  globalThis.Worker = FakeWorker;
  try {
    await fn();
  } finally {
    delete globalThis.Worker;
  }
};

test("finish() resolves with the worker's segment and ends the worker", withWorker(async () => {
  const encoder = openSegmentEncoder({ sampleRate: 24000 });
  const [worker] = FakeWorker.made;
  encoder.pushSilence(10);
  const finished = encoder.finish();
  worker.answer({ segment: Uint8Array.of(1, 2) });
  assert.deepEqual([...(await finished)], [1, 2]);
  assert.deepEqual(worker.types, ["segment", "silence", "finish"]);
  assert.equal(worker.terminated, true);
  encoder.close();
}));

test("close() during a pending finish() rejects it with an AbortError", withWorker(async () => {
  const encoder = openSegmentEncoder({ sampleRate: 24000 });
  const finished = encoder.finish();
  encoder.close();
  await assert.rejects(finished, { name: "AbortError" });
  assert.equal(FakeWorker.made[0].terminated, true);
}));

test("finish() after close() rejects with an AbortError", withWorker(async () => {
  const encoder = openSegmentEncoder({ sampleRate: 24000 });
  encoder.close();
  await assert.rejects(encoder.finish(), { name: "AbortError" });
  assert.deepEqual(FakeWorker.made[0].types, ["segment"]);
}));

test("an abort signal ends the worker and rejects finish()", withWorker(async () => {
  const controller = new AbortController();
  const encoder = openSegmentEncoder({ sampleRate: 24000, signal: controller.signal });
  const finished = encoder.finish();
  controller.abort();
  await assert.rejects(finished, { name: "AbortError" });
  assert.equal(FakeWorker.made[0].terminated, true);
  await assert.rejects(encoder.finish(), { name: "AbortError" });
}));

test("encodeM4a posts the given bitrate to the worker", withWorker(async () => {
  const { encodeM4a } = await import("../site/js/audio/encoder-client.js");
  let posted = null;
  globalThis.Worker = class extends FakeWorker { postMessage(m) { posted = m; } };
  const done = encodeM4a({ sampleRate: 24000, pcm: new Int16Array(10), bitrate: 48000, wav: true });
  assert.equal(posted.bitrate, 48000);
  assert.equal(posted.wav, true);
  const [worker] = FakeWorker.made;
  worker.answer({ m4a: new Uint8Array(1), seconds: 0 });
  await done;
}));

test("a push after the worker failed throws at once", withWorker(async () => {
  const encoder = openSegmentEncoder({ sampleRate: 24000 });
  FakeWorker.made[0].answer({ error: "the encoder broke" });
  assert.throws(() => encoder.pushSilence(10), /the encoder broke/);
  assert.throws(() => encoder.pushWav(new Uint8Array(4)), /the encoder broke/);
}));

test("encodeM4a with a signal that is already aborted rejects and keeps the PCM", withWorker(async () => {
  const { encodeM4a } = await import("../site/js/audio/encoder-client.js");
  // Like a real worker, a post moves the transferred buffers away.
  globalThis.Worker = class extends FakeWorker {
    postMessage(message, transfer) {
      structuredClone(message, { transfer });
      super.postMessage(message);
    }
  };
  const stopped = new AbortController();
  stopped.abort();
  const pcm = new Int16Array(10);
  await assert.rejects(encodeM4a({ sampleRate: 24000, pcm, signal: stopped.signal }), { name: "AbortError" });
  assert.equal(pcm.length, 10);
}));
