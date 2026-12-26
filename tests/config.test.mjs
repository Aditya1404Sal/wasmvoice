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

test("a Whisper file URL is mirrored", () => {
  const url = "https://huggingface.co/Aditya1404Sal/wasmvoice-whisper-gguf/resolve/7086800e478b06c09bf3c43fc947734da40319fc/whisper-large-v3-q8_0.gguf";
  assert.equal(rewriteModelUrl(url, true), "/hf-mirror/whisper/whisper-large-v3-q8_0.gguf");
  assert.equal(rewriteModelUrl(url, false), url);
  // Another commit of that repo is not mirrored.
  const other = url.replace("7086800e", "1111111e");
  assert.equal(rewriteModelUrl(other, true), other);
  const sep = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/Mel-Band-RoFormer-GGUF/mel-band-roformer-q8_0.gguf";
  assert.equal(rewriteModelUrl(sep, true), "/hf-mirror/Mel-Band-RoFormer-GGUF/mel-band-roformer-q8_0.gguf");
});
