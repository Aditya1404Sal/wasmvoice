import test from "node:test";
import assert from "node:assert/strict";
import { runEngine } from "../site/js/engine/engine-client.js";
import { EngineRunError } from "../site/js/engine/run-controller.js";

/** A stand-in for the browser's Worker (Node has none): it records its posts, and a test sends its answers. */
class FakeWorker {
  static made = [];
  constructor(url) {
    this.url = url;
    this.posted = [];
    this.terminated = false;
    FakeWorker.made.push(this);
  }
  postMessage(message) { this.posted.push(message); }
  terminate() { this.terminated = true; }
  send(data) { this.onmessage?.({ data }); }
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

const run = () => runEngine({ engineUrl: "/engine/supertonic/", files: [], args: ["--x"], lines: ["a"], onLine: () => {} });
const engineError = (started) => (e) => e instanceof EngineRunError && e.started === started;

test("a run resolves with the worker's done message and ends the worker", withWorker(async () => {
  const done = run();
  const [worker] = FakeWorker.made;
  assert.equal(worker.url, "/js/engine/engine-worker.js?engine=%2Fengine%2Fsupertonic%2F");
  assert.deepEqual(worker.posted, [{ type: "run", files: [], env: {}, args: ["--x"], lines: ["a"] }]);
  worker.send({ type: "status", phase: "mounting" });
  worker.send({ type: "done", wallMs: [5], initMs: 1, mountMs: 2 });
  assert.deepEqual(await done, { wallMs: [5], initMs: 1, mountMs: 2 });
  assert.equal(worker.terminated, true);
}));

test("an error before any other message is an engine that did not start", withWorker(async () => {
  const failed = run();
  FakeWorker.made[0].send({ type: "error", message: "out of memory", status: null, logTail: [] });
  await assert.rejects(failed, engineError(false));
  assert.equal(FakeWorker.made[0].terminated, true);
}));

test("an error after a status message is a run that started", withWorker(async () => {
  const failed = run();
  const [worker] = FakeWorker.made;
  worker.send({ type: "status", phase: "mounting" });
  worker.send({ type: "error", message: "device lost", status: 1, logTail: ["error: device lost"] });
  await assert.rejects(failed, (e) => engineError(true)(e) && e.message === "device lost" && e.status === 1);
}));

test("a worker error says whether a message came before it", withWorker(async () => {
  const early = run();
  FakeWorker.made[0].onerror({ message: "Uncaught NetworkError" });
  await assert.rejects(early, (e) => engineError(false)(e) && e.message === "Uncaught NetworkError");
  const late = run();
  FakeWorker.made[1].send({ type: "status", phase: "working" });
  FakeWorker.made[1].onerror({});
  await assert.rejects(late, (e) => engineError(true)(e) && e.message === "the engine worker failed");
}));

test("a message that cannot be read ends the run", withWorker(async () => {
  const failed = run();
  const [worker] = FakeWorker.made;
  worker.send({ type: "status", phase: "mounting" });
  worker.onmessageerror(new Event("messageerror"));
  await assert.rejects(failed, (e) => engineError(true)(e) && /could not be read/.test(e.message));
  assert.equal(worker.terminated, true);
}));
