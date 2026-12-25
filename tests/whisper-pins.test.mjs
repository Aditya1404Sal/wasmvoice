import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

test("both checkpoints are pinned to a 40-character commit", () => {
  const pins = read("../engine/whisper/whisper.json");
  for (const name of ["turbo", "full"]) assert.match(pins[name].revision, /^[0-9a-f]{40}$/, name);
  assert.equal(pins.type, "q8_0");
});

test("the language list has the 100 Whisper codes", () => {
  const codes = read("../site/js/transcribe/whisper-languages.json");
  assert.equal(codes.length, 100);
  assert.equal(new Set(codes).size, codes.length, "duplicates");
  for (const c of ["en", "hi", "mr", "sa", "ta", "te", "bn", "gu", "kn", "ml", "pa", "ur", "yue", "jw"]) assert.ok(codes.includes(c), c);
});
