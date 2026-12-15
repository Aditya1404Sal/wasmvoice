import test from "node:test";
import assert from "node:assert/strict";
import { runEngine, runEngineSingle } from "../site/js/engine/engine-client.js";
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

test("line and status messages reach onLine and onStatus in order", withWorker(async () => {
  const seen = [];
  const done = runEngine({ engineUrl: "/e/", files: [], args: [], lines: ["a", "b"],
    onLine: (l) => seen.push(["line", l.index, [...l.wav], l.wallMs]), onStatus: (phase) => seen.push(["status", phase]) });
  const [worker] = FakeWorker.made;
  worker.send({ type: "status", phase: "mounting" });
  worker.send({ type: "status", phase: "working" });
  worker.send({ type: "line", index: 0, wav: Uint8Array.of(1), wallMs: 7 });
  worker.send({ type: "line", index: 1, wav: Uint8Array.of(2), wallMs: 8 });
  worker.send({ type: "done", wallMs: [7, 8], initMs: 0, mountMs: 0 });
  await done;
  assert.deepEqual(seen, [["status", "mounting"], ["status", "working"], ["line", 0, [1], 7], ["line", 1, [2], 8]]);
}));

test("an error thrown by onLine ends the run with that error, and later messages change nothing", withWorker(async () => {
  const boom = new Error("consumer bug");
  const phases = [];
  const failed = runEngine({ engineUrl: "/e/", files: [], args: [], lines: ["a"], onLine: () => { throw boom; }, onStatus: (p) => phases.push(p) });
  const [worker] = FakeWorker.made;
  worker.send({ type: "line", index: 0, wav: Uint8Array.of(1), wallMs: 1 });
  worker.send({ type: "status", phase: "working" });
  worker.send({ type: "done", wallMs: [1], initMs: 0, mountMs: 0 });
  await assert.rejects(failed, (e) => e === boom);
  assert.deepEqual(phases, []);
  assert.equal(worker.terminated, true);
}));

test("an abort ends the worker at once, and an aborted signal starts no worker", withWorker(async () => {
  const ac = new AbortController();
  const running = runEngine({ engineUrl: "/e/", files: [], args: [], lines: ["a"], onLine: () => {}, signal: ac.signal });
  ac.abort();
  await assert.rejects(running, { name: "AbortError" });
  assert.equal(FakeWorker.made[0].terminated, true);
  await assert.rejects(runEngine({ engineUrl: "/e/", files: [], args: [], lines: ["a"], onLine: () => {}, signal: ac.signal }), { name: "AbortError" });
  assert.equal(FakeWorker.made.length, 1);
}));

test("a single run sends the files to collect and returns the collected files", withWorker(async () => {
  const done = runEngineSingle({ engineUrl: "/e/", files: [], args: ["--y"], collect: ["/out.bin"] });
  const [worker] = FakeWorker.made;
  assert.deepEqual(worker.posted, [{ type: "run", files: [], env: {}, args: ["--y"], collect: ["/out.bin"] }]);
  worker.send({ type: "done", files: [{ path: "/out.bin", bytes: Uint8Array.of(9) }] });
  assert.deepEqual(await done, { files: [{ path: "/out.bin", bytes: Uint8Array.of(9) }] });
}));
