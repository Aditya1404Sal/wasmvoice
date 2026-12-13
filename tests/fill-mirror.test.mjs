import assert from "node:assert/strict";
import { test } from "node:test";
import { fileTarget, filesToFetch } from "../tools/fill-mirror.mjs";

const FR = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/PocketTTS-GGUF/french/pocket-tts-french-q8_0.gguf";

test("fileTarget puts a file at the path after the commit", () => {
  assert.equal(fileTarget(FR, "/m"), "/m/PocketTTS-GGUF/french/pocket-tts-french-q8_0.gguf");
});

test("fileTarget refuses another host and a path outside the folder", () => {
  assert.throws(() => fileTarget("https://example.com/a/resolve/c/x.gguf", "/m"));
  assert.throws(() => fileTarget("http://huggingface.co/a/resolve/c/x.gguf", "/m"));
  assert.throws(() => fileTarget("https://huggingface.co/a/resolve/c/../../x.gguf", "/m"));
  assert.throws(() => fileTarget("https://huggingface.co/a/b/x.gguf", "/m"));
});

test("filesToFetch takes the files and the default voice of each language", () => {
  const f = (name) => ({ url: `https://huggingface.co/o/r/resolve/c/${name}`, bytes: 1, sha256: "a", mount: "/x" });
  const entry = {
    files: [f("m.gguf"), { url: "engine/x/data.bin", bytes: 1, sha256: null, mount: "/d" }],
    languages: { el: "greek" },
    voices: [{ id: "athina", default: true, file: f("athina.safetensors") }, { id: "eleni", file: f("eleni.safetensors") }],
  };
  assert.deepEqual(filesToFetch(entry, false).map((x) => x.url.split("/").pop()), ["m.gguf", "athina.safetensors"]);
  assert.deepEqual(filesToFetch(entry, true).map((x) => x.url.split("/").pop()), ["m.gguf", "athina.safetensors", "eleni.safetensors"]);
});

import { SAMPLES, sampleFor, READ_ALOUD, readAloudFor } from "../site/js/text/samples.js";
import { readFileSync } from "node:fs";

test("every language of Supertonic 3, Kokoro and PocketTTS has a sample of 60 to 120 characters", () => {
  const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const tags = new Set(cat.models.filter((m) => m.family !== "omnivoice").flatMap((m) => Object.keys(m.languages)));
  for (const tag of tags) assert.ok(SAMPLES[tag], `no sample for ${tag}`);
  for (const [tag, text] of Object.entries(SAMPLES)) {
    const n = [...text].length;
    assert.ok(n >= 60 && n <= 120, `${tag}: ${n} characters`);
  }
  assert.equal(sampleFor("xx"), SAMPLES.en);
  assert.equal(sampleFor("fr-CA"), SAMPLES.fr);
});

test("a text to read aloud for each PocketTTS language: three sentences, about 25 words; English for the others", () => {
  const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const tags = cat.models.filter((m) => m.family === "pocket_tts").flatMap((m) => Object.keys(m.languages));
  assert.deepEqual(Object.keys(READ_ALOUD).sort(), [...tags].sort());
  for (const [tag, text] of Object.entries(READ_ALOUD)) {
    assert.equal(text.split(/(?<=\.)\s+/).length, 3, `${tag}: three sentences`);
    // About 10 seconds at a normal pace (about 150 words a minute), well inside the 15 second recording.
    const words = text.split(/\s+/).length;
    assert.ok(words >= 22 && words <= 28, `${tag}: ${words} words`);
  }
  assert.equal(readAloudFor("fr-CA"), READ_ALOUD.fr);
  assert.equal(readAloudFor("sw"), READ_ALOUD.en);
  assert.equal(readAloudFor("ko"), READ_ALOUD.en);
});
