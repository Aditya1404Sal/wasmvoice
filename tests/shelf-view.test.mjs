import { test } from "node:test";
import assert from "node:assert/strict";
import { stateText } from "../site/js/ui/shelf-view.js";

test("a book that waits for a voice says Choose a voice", () => {
  assert.equal(stateText({ kind: "book", state: "choosing" }), "Choose a voice");
});

test("a transcript says Choose the language, its percent while it works, and its length and language when ready", () => {
  const parts = [{ start: 0, seconds: 600, state: "ready" }, { start: 600, seconds: 200, state: "waiting" }];
  assert.equal(stateText({ kind: "transcript", state: "choosing", parts: null }), "Choose the language");
  assert.equal(stateText({ kind: "transcript", state: "converting", parts }), "converting · 75%");
  assert.equal(stateText({ kind: "transcript", state: "paused", parts }), "paused · 75%");
  // Before its audio is cut a transcript has no parts and no percent.
  assert.equal(stateText({ kind: "transcript", state: "converting", parts: null }), "converting");
  assert.equal(stateText({ kind: "transcript", state: "ready", parts, seconds: 800, language: "mr" }), "ready · 13 min 20 s · Marathi");
});
