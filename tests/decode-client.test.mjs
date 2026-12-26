import test from "node:test";
import assert from "node:assert/strict";
import { decodeFile, DecodeError } from "../site/js/transcribe/decode-client.js";

/** A stand-in for the browser's Worker (Node has none): it records what the page posts and can answer. */
class FakeWorker {
  static made = [];
  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.posted = [];
    this.terminated = false;
    FakeWorker.made.push(this);
  }
  postMessage(message) { this.posted.push(message); }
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
const tick = () => new Promise((resolve) => setImmediate(resolve));
const blob = new Blob([Uint8Array.of(1, 2, 3)]);

test("the decoder starts one classic worker with the Blob and the rate", withWorker(async () => {
  decodeFile(blob, { rate: 16000, onPiece: () => {} });
  const [worker] = FakeWorker.made;
  assert.equal(worker.url, "/js/transcribe/decode-worker.js");
  assert.equal(worker.options, undefined);
  assert.deepEqual(worker.posted, [{ type: "open", blob, rate: 16000 }]);
  worker.terminate();
}));

test("each piece goes to onPiece in order, and the next is asked for only after onPiece has ended", withWorker(async () => {
  const got = [];
  let release;
  const done = decodeFile(blob, {
    rate: 44100,
    onPiece: (pcm, start) => {
      got.push([[...pcm], start]);
      return new Promise((resolve) => (release = resolve));
    },
  });
  const [worker] = FakeWorker.made;
  worker.answer({ type: "piece", pcm: Int16Array.of(1, 2), start: 0 });
  await tick();
  assert.deepEqual(worker.posted.map((m) => m.type), ["open"]);
  release();
  await tick();
  assert.deepEqual(worker.posted.map((m) => m.type), ["open", "next"]);
  worker.answer({ type: "piece", pcm: Int16Array.of(3), start: 2 });
  await tick();
  release();
  await tick();
  worker.answer({ type: "end", samples: 3 });
  assert.deepEqual(await done, { samples: 3, sampleRate: 44100 });
  assert.deepEqual(got, [[[1, 2], 0], [[3], 2]]);
  assert.equal(worker.terminated, true);
}));

test("the worker's codes reject with a DecodeError and the message for that code", withWorker(async () => {
  const cases = [
    ["unreadable", "This file cannot be read. Use MP3, M4A, MP4, WEBM, OGG or WAV."],
    ["no-audio", "This file has no sound."],
  ];
  for (const [code, message] of cases) {
    const done = decodeFile(blob, { rate: 16000, onPiece: () => {} });
    const worker = FakeWorker.made.at(-1);
    worker.answer({ error: code, code });
    await assert.rejects(done, (e) => e instanceof DecodeError && e.name === "DecodeError" && e.code === code && e.message === message);
    assert.equal(worker.terminated, true);
  }
}));

test("a worker error without a code rejects with a plain Error", withWorker(async () => {
  const done = decodeFile(blob, { rate: 16000, onPiece: () => {} });
  FakeWorker.made[0].answer({ error: "the decoder could not start" });
  await assert.rejects(done, (e) => !(e instanceof DecodeError) && e.message === "the decoder could not start");
  const failed = decodeFile(blob, { rate: 16000, onPiece: () => {} });
  FakeWorker.made[1].onerror({ message: "" });
  await assert.rejects(failed, /the decoder worker failed/);
  assert.equal(FakeWorker.made[1].terminated, true);
}));

test("an onPiece that throws ends the worker and rejects with its error", withWorker(async () => {
  const done = decodeFile(blob, { rate: 16000, onPiece: async () => { throw new Error("the disk is full"); } });
  const [worker] = FakeWorker.made;
  worker.answer({ type: "piece", pcm: Int16Array.of(1), start: 0 });
  await assert.rejects(done, /the disk is full/);
  assert.equal(worker.terminated, true);
  assert.deepEqual(worker.posted.map((m) => m.type), ["open"]);
}));

test("an abort ends the worker and rejects with an AbortError; a piece after it is not passed on", withWorker(async () => {
  const controller = new AbortController();
  let pieces = 0;
  const done = decodeFile(blob, { rate: 16000, onPiece: () => pieces++, signal: controller.signal });
  const [worker] = FakeWorker.made;
  controller.abort();
  await assert.rejects(done, { name: "AbortError" });
  assert.equal(worker.terminated, true);
  worker.answer({ type: "piece", pcm: Int16Array.of(1), start: 0 });
  assert.equal(pieces, 0);
}));

test("an abort while onPiece runs asks for no next piece", withWorker(async () => {
  const controller = new AbortController();
  const done = decodeFile(blob, {
    rate: 16000, signal: controller.signal,
    onPiece: async () => controller.abort(),
  });
  const [worker] = FakeWorker.made;
  worker.answer({ type: "piece", pcm: Int16Array.of(1), start: 0 });
  await assert.rejects(done, { name: "AbortError" });
  await tick();
  assert.deepEqual(worker.posted.map((m) => m.type), ["open"]);
}));

test("an aborted signal or a rate other than 16000 or 44100 starts no worker", withWorker(async () => {
  await assert.rejects(decodeFile(blob, { rate: 16000, onPiece: () => {}, signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(decodeFile(blob, { rate: 48000, onPiece: () => {} }), RangeError);
  assert.equal(FakeWorker.made.length, 0);
}));

// The real decoder worker (a classic script) in Node, behind the client: its wasm module is a stand-in.
let workerRun = 0;
/**
 * Loads a fresh copy of decode-worker.js whose module gives these pulls (sample counts) in turn, and links it to
 * the client as its Worker. Each pull of n > 0 samples holds 1, 2, ... n.
 */
async function linkWorker(pulls, openCode = 0) {
  const heap = new Int16Array(64).map((_, i) => i + 1);
  globalThis.importScripts = () => {};
  globalThis.FileReaderSync = class { readAsArrayBuffer() { return new ArrayBuffer(0); } };
  globalThis.createDecodeModule = async () => ({
    HEAP16: heap, HEAPU8: new Uint8Array(heap.buffer),
    _decode_open: () => openCode, _decode_pull: () => pulls.shift(), _decode_out: () => 0, _decode_close: () => {},
  });
  const worker = { postMessage: null };
  globalThis.self = worker;
  await import(`../site/js/transcribe/decode-worker.js?run=${++workerRun}`);
  const onmessage = worker.onmessage;
  globalThis.Worker = class {
    constructor() { worker.postMessage = (data) => this.onmessage?.({ data }); }
    postMessage(data) { onmessage({ data }); }
    terminate() {}
  };
}

const withLinkedWorker = (fn) => async () => {
  try {
    await fn();
  } finally {
    for (const name of ["Worker", "self", "importScripts", "FileReaderSync", "createDecodeModule"]) delete globalThis[name];
  }
};

test("the worker hands over each piece with its start, then the sample count", withLinkedWorker(async () => {
  await linkWorker([3, 2, 0]);
  const got = [];
  const result = await decodeFile(blob, { rate: 16000, onPiece: (pcm, start) => got.push([[...pcm], start]) });
  assert.deepEqual(got, [[[1, 2, 3], 0], [[1, 2], 3]]);
  assert.deepEqual(result, { samples: 5, sampleRate: 16000 });
}));

test("an audio stream that decodes to no samples is no-audio", withLinkedWorker(async () => {
  await linkWorker([0]);
  await assert.rejects(decodeFile(blob, { rate: 16000, onPiece: () => {} }),
    (e) => e instanceof DecodeError && e.code === "no-audio" && e.message === "This file has no sound.");
}));

test("the worker's open and pull failures are DecodeErrors", withLinkedWorker(async () => {
  for (const [pulls, openCode, code] of [[[], 1, "unreadable"], [[], 2, "no-audio"], [[-5], 0, "unreadable"]]) {
    await linkWorker(pulls, openCode);
    await assert.rejects(decodeFile(blob, { rate: 16000, onPiece: () => {} }), (e) => e instanceof DecodeError && e.code === code);
  }
}));
