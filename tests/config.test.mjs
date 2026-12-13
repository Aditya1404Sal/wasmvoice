import { test } from "node:test";
import assert from "node:assert/strict";
import { rewriteModelUrl } from "../site/js/config.js";

const PINNED = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/Supertonic-3-GGUF/supertonic-3-f16.gguf";

test("the mirror rewrites a pinned Hugging Face URL", () =>
  assert.equal(rewriteModelUrl(PINNED, true), "/hf-mirror/Supertonic-3-GGUF/supertonic-3-f16.gguf"));
test("without the mirror the URL stays", () => assert.equal(rewriteModelUrl(PINNED, false), PINNED));
test("a site file becomes a path from the site root", () => {
  assert.equal(rewriteModelUrl("engine/kokoro_tts/espeak-ng-data.bin", true), "/engine/kokoro_tts/espeak-ng-data.bin");
  assert.equal(rewriteModelUrl("engine/kokoro_tts/espeak-ng-data.bin", false), "/engine/kokoro_tts/espeak-ng-data.bin");
});
