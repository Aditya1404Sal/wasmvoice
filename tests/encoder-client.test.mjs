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
