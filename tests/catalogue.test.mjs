import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  validateCatalogue, findModel, supportsLanguage, modelsFor, engineArgs, chunkCharsFor,
  voicesFor, defaultVoice, filesFor, languagesFor, defaultLanguage, listName, charsPerSecond,
} from "../site/js/catalogue/catalogue.js";
import { readM4aHead } from "../site/js/audio/mp4-read.js";
import { SAMPLES } from "../site/js/text/samples.js";

const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));

test("the characters a second of a language: 16, and the ready clips' measure for Japanese, Korean and Chinese", () => {
  assert.equal(charsPerSecond("en"), 16);
  assert.equal(charsPerSecond("fr-CA"), 16);
  assert.equal(charsPerSecond("constructor"), 16);
  assert.equal(charsPerSecond("ja"), 5.3);
  assert.equal(charsPerSecond("ko"), 6.9);
  assert.equal(charsPerSecond("zh-Hans"), 4.3);
});

test("the Japanese, Korean and Chinese rates are the sample sentence over the default voice's ready clip", () => {
  // Supertonic 3 speaks Japanese and Korean; Kokoro is the model with Chinese clips.
  for (const [modelId, language] of [["supertonic-3-f16", "ja"], ["supertonic-3-f16", "ko"], ["kokoro-82m-q8", "zh"]]) {
    const voice = defaultVoice(findModel(cat, modelId), language);
    const clip = readFileSync(new URL(`../site/clips/${modelId}/${language}/${voice}.m4a`, import.meta.url));
    const { sampleCount, sampleRate } = readM4aHead(new Uint8Array(clip));
    const measured = Math.floor((SAMPLES[language].length / (sampleCount / sampleRate)) * 10) / 10;
    assert.equal(charsPerSecond(language), measured, `${language} ${voice}`);
  }
});

test("the shipped catalogue is valid", () => assert.deepEqual(validateCatalogue(cat), []));
test("it has Supertonic, Kokoro, seven PocketTTS and OmniVoice", () => assert.deepEqual(cat.models.map((m) => m.id),
  ["supertonic-3-f16", "kokoro-82m-q8", ...["en", "fr", "de", "el", "it", "pt", "es"].map((l) => `pocket-tts-${l}-q8`), "omnivoice-q8-16"]));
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
test("a computer gets all four kinds for English", () =>
  assert.equal(modelsFor(cat, { language: "en", deviceClass: "computer" }).length, 4));
test("French gets the models that speak French", () =>
  assert.deepEqual(modelsFor(cat, { language: "fr", deviceClass: "computer" }).map((m) => m.id),
    ["supertonic-3-f16", "kokoro-82m-q8", "pocket-tts-fr-q8", "omnivoice-q8-16"]));
test("engineArgs for Supertonic 3", () =>
  assert.deepEqual(engineArgs(findModel(cat, "supertonic-3-f16"), { language: "en-US", voice: "M1" }),
    ["--task", "tts", "--family", "supertonic", "--model", "/model.gguf", "--backend", "webgpu",
     "--threads", "1", "--request-option", "seed=1234", "--language", "en", "--voice-id", "M1"]));
test("Japanese and Korean get the smaller chunk size", () => {
  assert.equal(chunkCharsFor(findModel(cat, "supertonic-3-f16"), "ja-JP"), 120);
  assert.equal(chunkCharsFor(findModel(cat, "supertonic-3-f16"), "en"), 300);
});
test("engineArgs for Kokoro uses the voice's language letter", () =>
  assert.ok(has(engineArgs(findModel(cat, "kokoro-82m-q8"), { language: "en", voice: "af_heart" }), "--language", "a")));
test("engineArgs with own skips the voice list and fills {voice}", () => {
  const args = engineArgs(findModel(cat, "pocket-tts-fr-q8"), { language: "fr", voice: "voice", own: true });
  assert.ok(args.includes("voice_embedding_file=/voice.safetensors"));
  assert.ok(args.includes("pocket_tts.language=french"));
});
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
  assert.deepEqual(validateCatalogue(bad), [
    "dup: duplicate id",
    "http: http://example.com/x.gguf is not an https:// URL or a site path",
    `nohash: ${hf.url} needs a sha256`,
    `nobytes: ${hf.url} needs a byte count above 0`,
    "noslash: engine must end with \"/\"",
  ]);
});

const kokoro = findModel(cat, "kokoro-82m-q8");
const pocketFr = findModel(cat, "pocket-tts-fr-q8");
const omni = findModel(cat, "omnivoice-q8-16");
const supertonic = findModel(cat, "supertonic-3-f16");
const has = (args, ...pair) => args.some((_, i) => args[i] === pair[0] && args[i + 1] === pair[1]);

test("the real catalogue is valid and no entry speaks \"*\"", () => {
  assert.deepEqual(validateCatalogue(cat), []);
  assert.ok(cat.models.every((m) => m.languages !== "*"));
});
test("Kokoro speaks 7 languages, not Japanese", () => {
  assert.deepEqual(Object.keys(kokoro.languages).sort(), ["en", "es", "fr", "hi", "it", "pt", "zh"]);
  assert.equal(supportsLanguage(kokoro, "ja"), false);
});
test("Kokoro voices follow their language", () => {
  assert.deepEqual(voicesFor(kokoro, "fr").map((v) => v.id), ["ff_siwis"]);
  assert.equal(defaultVoice(kokoro, "en"), "af_heart");
  assert.equal(voicesFor(kokoro, "en").length, 28);
  assert.equal(kokoro.voices.length, 49);
});
test("the voice gives the Kokoro language code", () => {
  assert.ok(has(engineArgs(kokoro, { language: "fr", voice: "ff_siwis" }), "--language", "f"));
  assert.ok(has(engineArgs(kokoro, { language: "en-GB", voice: "bf_emma" }), "--language", "b"));
  assert.throws(() => engineArgs(kokoro, { language: "fr", voice: "af_heart" }), RangeError);
});
test("one PocketTTS entry for each language", () => {
  const pockets = cat.models.filter((m) => m.family === "pocket_tts");
  assert.deepEqual(pockets.map((m) => m.id), ["en", "fr", "de", "el", "it", "pt", "es"].map((l) => `pocket-tts-${l}-q8`));
  for (const m of pockets) assert.equal(Object.keys(m.languages).length, 1);
  const args = engineArgs(pocketFr, { language: "fr", voice: "alba" });
  assert.ok(has(args, "--load-option", "pocket_tts.language=french"));
  assert.ok(has(args, "--request-option", "voice_embedding_file=/alba.safetensors"));
});
test("a PocketTTS voice brings its file", () => {
  const files = filesFor(pocketFr, "alba");
  assert.equal(files.length, 2);
  assert.deepEqual(files[1], {
    url: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/PocketTTS-GGUF/french/embeddings/alba.safetensors",
    bytes: 6244152, sha256: "4c80b1438668290542068bbc9515abd2c267f4cc86764c6633fcde395d1b2681", mount: "/alba.safetensors",
  });
  assert.deepEqual(filesFor(supertonic, "M1"), supertonic.files);
});
test("PocketTTS voices for each language", () => {
  const count = (l) => cat.models.find((m) => m.id === `pocket-tts-${l}-q8`).voices.length;
  assert.deepEqual(["en", "fr", "de", "el", "it", "pt", "es"].map(count), [26, 27, 26, 8, 26, 26, 26]);
  assert.equal(defaultVoice(findModel(cat, "pocket-tts-el-q8"), "el"), "athina");
});
test("OmniVoice names its language", () => {
  const voice = omni.voices[0].id;
  assert.ok(has(engineArgs(omni, { language: "fr", voice }), "--language", "fr"));
  assert.ok(has(engineArgs(omni, { language: "ar", voice }), "--language", "arb"));
  assert.equal(supportsLanguage(omni, "sw"), true);
});
test("every language that another model speaks is also an OmniVoice language", () => {
  for (const m of cat.models) for (const tag of Object.keys(m.languages)) assert.ok(supportsLanguage(omni, tag), `${m.id} ${tag}`);
});
test("phones get fewer languages", () => {
  const phone = languagesFor(cat, "phone");
  assert.ok(phone.includes("fr") && phone.includes("zh"));
  assert.ok(!phone.includes("sw"));
  assert.ok(languagesFor(cat, "computer").includes("sw"));
  assert.equal(new Set(phone).size, phone.length);
});
test("the default language", () => {
  assert.equal(defaultLanguage(cat, "computer", "fr-CA"), "fr");
  assert.equal(defaultLanguage(cat, "phone", "sw"), "en");
});
test("validateCatalogue refuses a voice, a file and a default that do not fit", () => {
  const edit = (f) => { const c = structuredClone(cat); f(c.models.find((m) => m.id === "pocket-tts-fr-q8"), c.models.find((m) => m.id === "kokoro-82m-q8")); return validateCatalogue(c); };
  assert.deepEqual(edit((p, k) => { k.voices[0].language = "ja"; }), ["kokoro-82m-q8: voice af_alloy speaks ja, which the entry does not"]);
  assert.deepEqual(edit((p) => { delete p.voices[0].file.sha256; }), [`pocket-tts-fr-q8: voice alba file ${pocketFr.voices[0].file.url} needs a sha256`]);
  assert.deepEqual(edit((p) => { p.voices[1].default = true; }), ["pocket-tts-fr-q8: fr has two default voices"]);
  assert.deepEqual(edit((p, k) => { k.languages.ja = "j"; }), ["kokoro-82m-q8: ja has no voice"]);
});
test("an entry whose name another entry shares is listed with its language", () => {
  const name = (id) => listName(cat, findModel(cat, id), (code) => ({ fr: "French", en: "English" })[code] ?? code);
  assert.equal(name("pocket-tts-fr-q8"), "PocketTTS (French)");
  assert.equal(name("pocket-tts-en-q8"), "PocketTTS (English)");
  assert.equal(name("kokoro-82m-q8"), "Kokoro");
  const names = cat.models.map((m) => listName(cat, m, (code) => code));
  assert.equal(new Set(names).size, names.length);
});

test("a key that every object inherits is no language", () => {
  const supertonicEntry = findModel(cat, "supertonic-3-f16");
  for (const key of ["constructor", "__proto__", "hasOwnProperty"]) {
    assert.equal(supportsLanguage(supertonicEntry, key), false, key);
    assert.equal(chunkCharsFor(supertonicEntry, key), supertonicEntry.chunkChars, key);
  }
});

test("validateCatalogue reports a missing file, a path to another host and a model without an id, without a crash", () => {
  const base = findModel(cat, "supertonic-3-f16");
  const copy = (over) => ({ ...structuredClone(base), ...over });
  const errors = validateCatalogue({ models: [
    copy({ id: "nullfile", files: [null] }),
    copy({ id: "otherhost", files: [{ ...base.files[0], url: "//example.com/model.gguf" }] }),
    copy({ id: "backslash", files: [{ ...base.files[0], url: "/\\example.com/model.gguf" }] }),
    copy({ id: undefined, engine: "engine/supertonic" }),
  ] });
  assert.ok(errors.some((e) => e.startsWith("nullfile: ")), errors.join("\n"));
  assert.ok(errors.some((e) => e.startsWith("otherhost: //example.com/model.gguf")), errors.join("\n"));
  assert.ok(errors.some((e) => e.startsWith("backslash: ")), errors.join("\n"));
  assert.ok(errors.some((e) => e.startsWith("model 3: engine")), errors.join("\n"));
  assert.ok(!errors.some((e) => e.startsWith("undefined")), errors.join("\n"));
});

test("defaultVoice and filesFor name what they cannot find", () => {
  const kokoroEntry = findModel(cat, "kokoro-82m-q8");
  // Kokoro has no German voice.
  assert.throws(() => defaultVoice(kokoroEntry, "de"), (e) => e instanceof RangeError && /kokoro-82m-q8/.test(e.message) && /\bde\b/.test(e.message));
  assert.throws(() => filesFor(kokoroEntry, "nobody"), (e) => e instanceof RangeError && /kokoro-82m-q8/.test(e.message) && /nobody/.test(e.message));
  // No voice, and a person's own voice, have no file of their own.
  assert.deepEqual(filesFor(kokoroEntry, undefined), kokoroEntry.files);
  assert.deepEqual(filesFor(findModel(cat, "omnivoice-q8-16"), "own:v1"), findModel(cat, "omnivoice-q8-16").files);
});

test("every model's quality is a whole number from 1 to 4", () => {
  for (const m of cat.models) assert.ok(Number.isInteger(m.quality) && m.quality >= 1 && m.quality <= 4, m.id);
});

test("the transcribe entries need https URLs with a sha256, or site paths", () => {
  const t = cat.transcribe;
  assert.ok(t, "no transcribe section");
  assert.deepEqual(validateCatalogue(cat), []);
  assert.equal(t.whisper.licence.name, "Apache-2.0");
  assert.deepEqual(t.whisper.files.map((f) => f.mount), ["/model.gguf"]);
  assert.deepEqual(t.separate.files.map((f) => f.mount), ["/separate.gguf"]);
  assert.equal(t.separate.family, "transcribe");
  assert.equal(t.separate.licence.url, "/licenses/mel-band-roformer-MIT.txt");
  assert.ok(t.vad.files.length > 0 && t.vad.files.every((f) => f.url.startsWith("models/silero_vad/")));
  const edit = (f) => { const c = structuredClone(cat); f(c.transcribe); return validateCatalogue(c); };
  const w = t.whisper.files[0];
  assert.deepEqual(edit((x) => { x.whisper.files[0].url = "http://example.com/w.gguf"; }),
    ["transcribe.whisper: http://example.com/w.gguf is not an https:// URL or a site path"]);
  assert.deepEqual(edit((x) => { x.whisper.files[0].sha256 = null; }), [`transcribe.whisper: ${w.url} needs a sha256`]);
  assert.deepEqual(edit((x) => { x.separate.files[0].bytes = 0; }), [`transcribe.separate: ${t.separate.files[0].url} needs a byte count above 0`]);
  assert.deepEqual(edit((x) => { x.vad.files[0].url = "//example.com/v.bin"; }), ["transcribe.vad: //example.com/v.bin is not an https:// URL or a site path"]);
  assert.deepEqual(edit((x) => { delete x.separate; }), ["transcribe.separate: missing"]);
  assert.deepEqual(edit((x) => { x.whisper.engine = "engine/transcribe"; }), ['transcribe.whisper: engine must end with "/"']);
});
