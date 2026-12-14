// The encoder worker in Node: `self` is a stand-in that records the posts.
import test from "node:test";
import assert from "node:assert/strict";

const posted = [];
globalThis.self = { postMessage: (message) => posted.push(message) };
await import("../site/js/audio/encoder-worker.js");

test("a thrown value that is not an Error is answered with a readable message", async () => {
  const unreadable = { arrayBuffer() { throw { code: 42 }; } };
  self.onmessage({ data: { type: "join", segments: [unreadable], sampleRate: 24000, title: "" } });
  for (let i = 0; i < 20 && posted.length === 0; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(posted, [{ error: '{"code":42}' }]);
});
