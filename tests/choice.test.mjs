import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { loadChoice, saveChoice, pickModel } from "../site/js/voices/choice.js";
import { recommend } from "../site/js/device/recommend.js";
import { REFERENCE_SCORE } from "../site/js/device/reference.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url)));

/** A localStorage stand-in. */
const memoryStorage = () => {
  const items = new Map();
  return {
    items,
    getItem: (name) => (items.has(name) ? items.get(name) : null),
    setItem: (name, value) => { items.set(name, String(value)); },
  };
};

/** pickModel for a text, with the real recommendation of the device class. */
const pick = ({ language = "en", deviceClass = "computer", choice = null, models = catalogue, ownVoices } = {}) => pickModel(models, {
  language, deviceClass, choice, ownVoices,
  recommendation: recommend(models, { purpose: "text", language, deviceClass, score: REFERENCE_SCORE, measured: {} }),
});

const SUPERTONIC = { modelId: "supertonic-3-f16", voice: "M1" };

test("a stored choice is used when it speaks the language", () => {
  assert.deepEqual(pick({ choice: { modelId: "kokoro-82m-q8", voice: "af_bella" } }), { modelId: "kokoro-82m-q8", voice: "af_bella" });
  assert.deepEqual(pick({ language: "fr", choice: { modelId: "supertonic-3-f16", voice: "F1" } }), { modelId: "supertonic-3-f16", voice: "F1" });
});

test("no stored choice gives the recommendation with its default voice", () => {
  assert.deepEqual(pick(), SUPERTONIC);
  assert.deepEqual(pick({ language: "fr", models: { models: catalogue.models.filter((m) => m.id !== "supertonic-3-f16") } }),
    { modelId: "kokoro-82m-q8", voice: "ff_siwis" });
});

test("a choice for a model that is gone gives the recommendation", () => {
  assert.deepEqual(pick({ choice: { modelId: "gone-model", voice: "M1" } }), SUPERTONIC);
});

test("a choice whose voice is gone keeps the model with its default voice", () => {
  assert.deepEqual(pick({ choice: { modelId: "kokoro-82m-q8", voice: "af_gone" } }), { modelId: "kokoro-82m-q8", voice: "af_heart" });
  // An English Kokoro voice does not speak French: the model stays with its French default.
  assert.deepEqual(pick({ language: "fr", choice: { modelId: "kokoro-82m-q8", voice: "af_bella" } }), { modelId: "kokoro-82m-q8", voice: "ff_siwis" });
});

const CLIP_VOICE = { id: "v1", name: "Test voice", kind: "clip" };
const DESCRIBED = { id: "v2", name: "Low", kind: "description" };

test("a described voice is kept", () => {
  const omni = { modelId: "omnivoice-q8-16", voice: "own:v2" };
  assert.deepEqual(pick({ choice: omni, ownVoices: [CLIP_VOICE, DESCRIBED] }), omni);
});

test("a voice made from a recording is not kept: the model's default voice", () => {
  assert.deepEqual(pick({ choice: { modelId: "pocket-tts-en-q8", voice: "own:v1" }, ownVoices: [CLIP_VOICE, DESCRIBED] }),
    { modelId: "pocket-tts-en-q8", voice: "alba" });
  assert.deepEqual(pick({ choice: { modelId: "omnivoice-q8-16", voice: "own:v1" }, ownVoices: [CLIP_VOICE, DESCRIBED] }),
    { modelId: "omnivoice-q8-16", voice: "auto" });
});

test("a removed own voice gives the default voice", () => {
  assert.deepEqual(pick({ choice: { modelId: "omnivoice-q8-16", voice: "own:v2" }, ownVoices: [CLIP_VOICE] }),
    { modelId: "omnivoice-q8-16", voice: "auto" });
  assert.deepEqual(pick({ choice: { modelId: "omnivoice-q8-16", voice: "own:v2" } }), { modelId: "omnivoice-q8-16", voice: "auto" });
  // PocketTTS cannot use a description voice.
  assert.deepEqual(pick({ choice: { modelId: "pocket-tts-en-q8", voice: "own:v2" }, ownVoices: [DESCRIBED] }),
    { modelId: "pocket-tts-en-q8", voice: "alba" });
});

test("a choice whose model does not speak the language gives the recommendation", () => {
  assert.deepEqual(pick({ language: "ko", choice: { modelId: "kokoro-82m-q8", voice: "af_bella" } }), SUPERTONIC);
});

test("a choice the phone cannot use gives the recommendation", () => {
  assert.deepEqual(pick({ deviceClass: "phone", choice: { modelId: "omnivoice-q8-16", voice: "auto" } }), SUPERTONIC);
});

test("no model speaks it gives null", () => {
  const small = { models: catalogue.models.filter((m) => !("ja" in m.languages)) };
  assert.equal(pick({ language: "ja", models: small }), null);
  assert.equal(pick({ language: "ja", models: small, choice: SUPERTONIC }), null);
});

test("a saved choice comes back for its purpose", () => {
  const storage = memoryStorage();
  assert.equal(loadChoice(storage, "text"), null);
  saveChoice(storage, "text", { modelId: "kokoro-82m-q8", voice: "af_bella" });
  saveChoice(storage, "book", SUPERTONIC);
  assert.ok(storage.items.has("wasmvoice.choice"));
  assert.deepEqual(loadChoice(storage, "text"), { modelId: "kokoro-82m-q8", voice: "af_bella" });
  assert.deepEqual(loadChoice(storage, "book"), SUPERTONIC);
});

test("storage that throws", () => {
  const storage = {
    getItem() { throw new DOMException("denied", "SecurityError"); },
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  };
  assert.equal(loadChoice(storage, "text"), null);
  assert.doesNotThrow(() => saveChoice(storage, "text", SUPERTONIC));
});

test("a damaged value", () => {
  for (const damaged of ["{", "null", "5", "\"text\"", "[1,2]", JSON.stringify({ text: 5 }), JSON.stringify({ text: { modelId: 5, voice: "M1" } })]) {
    const storage = memoryStorage();
    storage.setItem("wasmvoice.choice", damaged);
    assert.equal(loadChoice(storage, "text"), null, damaged);
    assert.doesNotThrow(() => saveChoice(storage, "text", SUPERTONIC), damaged);
    assert.deepEqual(loadChoice(storage, "text"), SUPERTONIC, damaged);
  }
});

test("the jobs import nothing from the page's ui folder", () => {
  for (const name of readdirSync(new URL("../site/js/jobs/", import.meta.url))) {
    const source = readFileSync(new URL(`../site/js/jobs/${name}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /from "\.\.\/ui\//, name);
  }
});
