import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync(new URL("../engine/families.json", import.meta.url), "utf8"));

test("the engine commit is a full hash", () => assert.match(cfg.audioCpp.commit, /^[0-9a-f]{40}$/));
test("the size limit is 25 MiB", () => assert.equal(cfg.maxWasmBytes, 25 * 1024 * 1024));
test("the four families are present", () =>
  assert.deepEqual(Object.keys(cfg.families).sort(), ["kokoro_tts", "omnivoice", "pocket_tts", "supertonic"]));
