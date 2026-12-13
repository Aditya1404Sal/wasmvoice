import test from "node:test";
import assert from "node:assert/strict";
import { runBatch, EngineRunError } from "../site/js/engine/run-controller.js";
import { parseWav } from "../site/js/audio/wav.js";
import { createFakeEngine } from "./helpers/fake-engine.mjs";

const run = async (lines = ["a", "b", "c"], engine = createFakeEngine()) => {
  const seen = [];
  await runBatch(engine.module, engine.logSource, { args: ["--task", "tts"], lines }, (l) => seen.push(l));
  return { seen, engine };
};

test("it delivers each line in order with its audio", async () => {
  const { seen } = await run();
  assert.deepEqual(seen.map((l) => l.index), [0, 1, 2]);
  assert.deepEqual(seen.map((l) => parseWav(l.wav).pcm[0]), [1, 2, 3]);
  assert.deepEqual(seen.map((l) => l.wallMs), [101.5, 102.5, 103.5]);
});
test("it passes the batch arguments to the engine", async () => {
  const { engine } = await run();
  assert.deepEqual(engine.record.args, ["--task", "tts", "--batch-text-file", "/lines.txt", "--out-dir", "/out", "--log"]);
  assert.equal(engine.record.linesFile, "a\nb\nc\n");
});
test("delivered files are removed from the engine", async () => {
  const { engine } = await run();
  assert.deepEqual(engine.fsPaths().filter((p) => p.endsWith(".wav")), []);
});
test("a failure keeps the completed lines and reports the log", async () => {
  const failing = createFakeEngine({ failAtLine: 3 });
  const seen = [];
  await assert.rejects(
    runBatch(failing.module, failing.logSource, { args: [], lines: ["a", "b", "c", "d", "e"] }, (l) => seen.push(l)),
    (e) => e instanceof EngineRunError && e.status === 1 && e.logTail.some((l) => l.includes("device lost")));
  assert.deepEqual(seen.map((l) => l.index), [0, 1]);
  assert.equal(failing.logSource.listener, null);
});
test("a line with a line break is refused before the engine starts", async () => {
  const e = createFakeEngine();
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a\nb"] }, () => {}), TypeError);
  assert.equal(e.record.args, null);
});
test("an empty line is refused", async () => {
  const e = createFakeEngine();
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a", "  "] }, () => {}), TypeError);
});
test("the listener is removed after the run", async () => {
  const { engine } = await run();
  assert.equal(engine.logSource.listener, null);
});
test("a run that ends early is an error", async () => {
  const e = createFakeEngine({ stopAfter: 2 });
  const seen = [];
  await assert.rejects(
    runBatch(e.module, e.logSource, { args: [], lines: ["a", "b", "c"] }, (l) => seen.push(l)),
    (err) => err instanceof EngineRunError && err.status === 0 && Array.isArray(err.logTail));
  assert.deepEqual(seen.map((l) => l.index), [0, 1]);
});
test("a gap in the log still delivers every line in order", async () => {
  const e = createFakeEngine({ skipTimingAt: 2 });
  const seen = [];
  await runBatch(e.module, e.logSource, { args: [], lines: ["a", "b", "c"] }, (l) => seen.push(l));
  assert.deepEqual(seen.map((l) => l.index), [0, 1, 2]);
});
test("an error from onLine reaches the caller", async () => {
  const boom = new Error("consumer bug");
  const e = createFakeEngine();
  await assert.rejects(
    runBatch(e.module, e.logSource, { args: [], lines: ["a", "b", "c"] }, (l) => { if (l.index === 1) throw boom; }),
    (err) => err === boom);
  assert.equal(e.logSource.listener, null);
});
