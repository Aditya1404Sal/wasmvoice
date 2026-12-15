import test from "node:test";
import assert from "node:assert/strict";
import { runBatch, EngineRunError, EngineStartError, messageOf } from "../site/js/engine/run-controller.js";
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
test("an error from onLine reaches the caller with the log tail", async () => {
  const boom = new Error("consumer bug");
  const e = createFakeEngine();
  await assert.rejects(
    runBatch(e.module, e.logSource, { args: [], lines: ["a", "b", "c"] }, (l) => { if (l.index === 1) throw boom; }),
    (err) => err instanceof EngineRunError && err.cause === boom && err.message === "consumer bug" && err.status === 0 &&
      err.logTail.some((l) => l.includes("request.line_3")));
  assert.equal(e.logSource.listener, null);
});

test("messageOf gives a readable message for anything thrown", () => {
  assert.equal(messageOf(new RangeError("too big")), "too big");
  assert.equal(messageOf(new Error("")), "Error");
  assert.equal(messageOf({ name: "ExitStatus", message: "Program terminated with exit(3)", status: 3 }), "Program terminated with exit(3)");
  assert.equal(messageOf(new Event("error")), "error");
  assert.equal(messageOf(Object.assign(new Event("error"), { message: "Uncaught RangeError: no memory" })), "error: Uncaught RangeError: no memory");
  assert.equal(messageOf({ code: 42 }), '{"code":42}');
  assert.equal(messageOf({ text: "x".repeat(500) }).length, 200);
  assert.equal(messageOf("plain text"), "plain text");
  assert.equal(messageOf(undefined), "undefined");
  assert.equal(messageOf(null), "null");
  const loop = {};
  loop.self = loop;
  assert.equal(typeof messageOf(loop), "string");
});

test("an engine run error counts as started unless it says otherwise", () => {
  assert.equal(new EngineRunError("x", 1, []).started, true);
  assert.equal(new EngineRunError("x", null, [], false).started, false);
  const start = new EngineStartError({ cause: new Error("x") });
  assert.ok(start instanceof Error);
  assert.deepEqual([start.name, start.message, start.cause.message], ["EngineStartError", "the voice engine could not start", "x"]);
});

test("an empty list of lines is refused before the engine starts", async () => {
  const e = createFakeEngine();
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: [] }, () => {}), TypeError);
  assert.equal(e.record.args, null);
});

test("the lines file is removed after the run, also after a failure", async () => {
  const { engine } = await run();
  assert.ok(!engine.fsPaths().includes("/lines.txt"));
  const failing = createFakeEngine({ failAtLine: 2 });
  await assert.rejects(runBatch(failing.module, failing.logSource, { args: [], lines: ["a", "b"] }, () => {}), EngineRunError);
  assert.ok(!failing.fsPaths().includes("/lines.txt"));
});

test("files left in the out folder are not taken for this run's lines", async () => {
  const e = createFakeEngine({ failAtLine: 1 });
  e.module.FS.writeFile("/out/line_1.wav", Uint8Array.of(1));
  e.module.FS.writeFile("/out/line_2.wav", Uint8Array.of(2));
  const seen = [];
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a", "b"] }, (l) => seen.push(l)), EngineRunError);
  assert.deepEqual(seen, []);
});

test("after a crash, a file the engine still has open is not delivered", async () => {
  const e = createFakeEngine({ crashWhileWriting: 2 });
  const seen = [];
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a", "b", "c"] }, (l) => seen.push(l)),
    (err) => err instanceof EngineRunError && err.message === "unreachable");
  assert.deepEqual(seen.map((l) => l.index), [0]);
});

test("a read error that ends the delivery is kept as the cause", async () => {
  const e = createFakeEngine({ readErrorAt: 2 });
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a", "b", "c"] }, () => {}),
    (err) => err instanceof EngineRunError && err.message === "engine finished with 1 of 3 lines" && /EIO/.test(err.cause?.message));
});

test("a thrown exit keeps its status, and a thrown object gives a readable reason", async () => {
  const exit = createFakeEngine({ throwValue: { name: "ExitStatus", message: "Program terminated with exit(3)", status: 3 } });
  await assert.rejects(runBatch(exit.module, exit.logSource, { args: [], lines: ["a"] }, () => {}),
    (err) => err instanceof EngineRunError && err.status === 3 && err.message === "Program terminated with exit(3)");
  const object = createFakeEngine({ throwValue: { code: "OOM" } });
  await assert.rejects(runBatch(object.module, object.logSource, { args: [], lines: ["a"] }, () => {}),
    (err) => err instanceof EngineRunError && err.status === null && err.message === '{"code":"OOM"}');
});

test("a callMain that throws at once or rejects is a run error, and the run cleans up", async () => {
  for (const callMain of [() => { throw new Error("trap at start"); }, async () => { throw new Error("trap at start"); }]) {
    const e = createFakeEngine();
    e.module.callMain = callMain;
    await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a"] }, () => {}),
      (err) => err instanceof EngineRunError && err.message === "trap at start" && err.status === null);
    assert.equal(e.logSource.listener, null);
    assert.ok(!e.fsPaths().includes("/lines.txt"));
  }
});

test("a callMain that returns its status at once, not a promise, is read the same", async () => {
  const e = createFakeEngine();
  e.module.callMain = () => 1;
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a"] }, () => {}),
    (err) => err instanceof EngineRunError && err.status === 1 && err.message === "engine exited with status 1");
});

test("the log tail keeps the last 40 lines", async () => {
  const e = createFakeEngine();
  e.module.callMain = async () => {
    for (let n = 1; n <= 50; n++) e.logSource.listener?.(`log ${n}`);
    return 1;
  };
  await assert.rejects(runBatch(e.module, e.logSource, { args: [], lines: ["a"] }, () => {}),
    (err) => err.logTail.length === 40 && err.logTail[0] === "log 11" && err.logTail.at(-1) === "log 50");
});
