import { test } from "node:test";
import assert from "node:assert/strict";
import { aacBitrate } from "../site/js/audio/bitrate.js";

test("the bitrate rule", () => {
  assert.equal(aacBitrate(44100), 64000);
  assert.equal(aacBitrate(24000), 48000);
});
