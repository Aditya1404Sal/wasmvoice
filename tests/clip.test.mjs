import test from "node:test";
import assert from "node:assert/strict";
import { clipCoversText, WORDS_PER_SECOND, CLIP_SECONDS } from "../site/js/voices/clip.js";
import { READ_ALOUD } from "../site/js/text/samples.js";

test("a recording covers the text when it lasts at least words / 3 seconds", () => {
  assert.equal(WORDS_PER_SECOND, 3);
  const twelve = "one two three four five six seven eight nine ten eleven twelve.";
  assert.equal(clipCoversText(4, twelve), true);
  assert.equal(clipCoversText(3.99, twelve), false);
  assert.equal(clipCoversText(15, twelve), true);
  // Spaces and line breaks are not words.
  assert.equal(clipCoversText(4, `  ${twelve.replaceAll(" ", "   ")}\n`), true);
});

test("a full recording covers each read-aloud text; a stop at 5 seconds does not", () => {
  for (const [tag, text] of Object.entries(READ_ALOUD)) {
    assert.equal(clipCoversText(CLIP_SECONDS, text), true, tag);
    assert.equal(clipCoversText(5, text), false, tag);
  }
});
