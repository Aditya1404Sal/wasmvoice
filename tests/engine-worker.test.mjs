// The engine worker (a classic worker script) in Node: its worker globals and createAudioCpp are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import { createFakeEngine } from "./helpers/fake-engine.mjs";
import { missingFileMessage } from "../site/js/engine/run-controller.js";

const posted = [];
globalThis.WorkerNavigator = class {};
globalThis.importScripts = () => {};
globalThis.self = {
  location: { href: "http://site.test/js/engine/engine-worker.js?engine=/engine/supertonic/" },
  postMessage: (message) => posted.push(message),
};
await import("../site/js/engine/engine-worker.js");

/** Runs one message through the worker with this createAudioCpp and returns what it posted. */
async function runWith(createAudioCpp, message) {
  posted.length = 0;
  globalThis.createAudioCpp = createAudioCpp;
  await self.onmessage({ data: { type: "run", files: [], env: {}, args: [], ...message } });
  return posted.map(({ wav, ...rest }) => rest);
}

/** A createAudioCpp that gives the fake engine, its log going to the worker's print. */
const fakeModule = (options) => async ({ print }) => {
  const engine = createFakeEngine(options);
  engine.logSource.listener = print;
  return engine.module;
};

test("an engine that cannot be made sends one readable error and no message before it", async () => {
  const messages = await runWith(async () => { throw { reason: "out of memory" }; }, { lines: ["a"] });
  assert.deepEqual(messages, [{ type: "error", message: '{"reason":"out of memory"}', status: null, logTail: [] }]);
});

test("the first message comes once the engine exists", async () => {
  const messages = await runWith(fakeModule(), { lines: ["a", "b"] });
  assert.deepEqual(messages.map((m) => m.phase ?? m.type), ["mounting", "working", "line", "line", "done"]);
});

test("a single run that throws an exit keeps its status and message", async () => {
  const exit = { name: "ExitStatus", message: "Program terminated with exit(3)", status: 3 };
  const messages = await runWith(fakeModule({ throwValue: exit }), { collect: ["/out.wav"] });
  assert.deepEqual(messages.at(-1), { type: "error", message: "Program terminated with exit(3)", status: 3, logTail: [] });
});

test("a collected file that the engine did not write fails the run with its path", async () => {
  const messages = await runWith(fakeModule(), { collect: ["/out/segments.json"] });
  assert.equal(missingFileMessage("/out/segments.json"), "engine did not write /out/segments.json");
  assert.deepEqual(messages.at(-1), { type: "error", message: missingFileMessage("/out/segments.json"), status: 0, logTail: [] });
});
