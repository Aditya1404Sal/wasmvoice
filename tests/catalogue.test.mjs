import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  validateCatalogue, findModel, supportsLanguage, modelsFor, engineArgs, chunkCharsFor,
} from "../site/js/catalogue/catalogue.js";

const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));

test("the shipped catalogue is valid", () => assert.deepEqual(validateCatalogue(cat), []));
test("it has the four first models", () => assert.deepEqual(cat.models.map((m) => m.id),
  ["supertonic-3-f16", "kokoro-82m-q8", "pocket-tts-en-q8", "omnivoice-q8-16"]));
test("each Hugging Face URL names the pinned commit", () => {
  for (const m of cat.models) for (const f of m.files)
    if (f.url.startsWith("https://")) assert.ok(f.url.includes("/resolve/d10b30545a7488e023baf7e34833c26a431734d7/"));
});
test("a language matches on its primary tag", () => {
  assert.equal(supportsLanguage(findModel(cat, "supertonic-3-f16"), "en-GB"), true);
  assert.equal(supportsLanguage(findModel(cat, "supertonic-3-f16"), "mr"), false);
  assert.equal(supportsLanguage(findModel(cat, "omnivoice-q8-16"), "mr"), true);
});
test("a phone gets no model above 500 MB and none with phones false", () =>
  assert.deepEqual(modelsFor(cat, { language: "en", deviceClass: "phone" }).map((m) => m.id),
    ["supertonic-3-f16", "kokoro-82m-q8", "pocket-tts-en-q8"]));
test("a computer gets all four for English", () =>
  assert.equal(modelsFor(cat, { language: "en", deviceClass: "computer" }).length, 4));
test("French gets only the models that speak French", () =>
  assert.deepEqual(modelsFor(cat, { language: "fr", deviceClass: "computer" }).map((m) => m.id),
    ["supertonic-3-f16", "omnivoice-q8-16"]));
test("engineArgs for Supertonic 3", () =>
  assert.deepEqual(engineArgs(findModel(cat, "supertonic-3-f16"), { language: "en-US", voice: "M1" }),
    ["--task", "tts", "--family", "supertonic", "--model", "/model.gguf", "--backend", "webgpu",
     "--threads", "1", "--request-option", "seed=1234", "--language", "en", "--voice-id", "M1"]));
test("Japanese and Korean get the smaller chunk size", () => {
  assert.equal(chunkCharsFor(findModel(cat, "supertonic-3-f16"), "ja-JP"), 120);
  assert.equal(chunkCharsFor(findModel(cat, "supertonic-3-f16"), "en"), 300);
});
test("engineArgs for Kokoro uses the engine's language code", () =>
  assert.ok(engineArgs(findModel(cat, "kokoro-82m-q8"), { language: "en", voice: "af_heart" }).join(" ").includes("--language en-us")));
test("engineArgs refuses a voice that the entry does not list", () =>
  assert.throws(() => engineArgs(findModel(cat, "supertonic-3-f16"), { language: "en", voice: "nobody" }), RangeError));
test("engineArgs refuses a language that the entry does not support", () =>
  assert.throws(() => engineArgs(findModel(cat, "supertonic-3-f16"), { language: "mr", voice: "M1" }), RangeError));
test("validateCatalogue reports bad entries", () => {
  const base = findModel(cat, "supertonic-3-f16");
  const copy = (over) => ({ ...structuredClone(base), ...over });
  const hf = base.files[0];
  const bad = { models: [
    copy({ id: "dup" }),
    copy({ id: "dup" }),
    copy({ id: "http", files: [{ ...hf, url: "http://example.com/x.gguf" }] }),
    copy({ id: "nohash", files: [{ ...hf, sha256: null }] }),
    copy({ id: "nobytes", files: [{ ...hf, bytes: 0 }] }),
    copy({ id: "noslash", engine: "engine/supertonic" }),
  ] };
  // duplicate id (1), http:// URL (1), Hugging Face sha256 null (1), bytes 0 (1), engine without "/" (1)
  assert.equal(validateCatalogue(bad).length, 5);
});
