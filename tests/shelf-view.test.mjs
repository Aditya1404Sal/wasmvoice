import { test } from "node:test";
import assert from "node:assert/strict";
import { stateText } from "../site/js/ui/shelf-view.js";

test("a book that waits for a voice says Choose a voice", () => {
  assert.equal(stateText({ kind: "book", state: "choosing" }), "Choose a voice");
});
