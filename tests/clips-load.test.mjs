import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clipPath, clipList, parseClips, loadClips, CLIPS_URL } from "../site/js/voices/clips.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));

test("a clip path names the model, the primary language and the voice", () => {
  assert.equal(CLIPS_URL, "/clips/clips.json");
  assert.equal(clipPath("kokoro-82m-q8", "en-GB", "af_heart"), "/clips/kokoro-82m-q8/en/af_heart.m4a");
});

test("the clip list skips OmniVoice and has 524 entries", () => {
  const list = clipList(catalogue);
  assert.equal(list.length, 524);
  assert.equal(list.some((c) => c.modelId === "omnivoice-q8-16"), false);
  const kokoro = catalogue.models.find((m) => m.id === "kokoro-82m-q8");
  for (const c of list.filter((x) => x.modelId === "kokoro-82m-q8")) {
    assert.equal(c.language, kokoro.voices.find((v) => v.id === c.voiceId).language);
  }
  const keys = list.map((c) => `${c.modelId}/${c.language}/${c.voiceId}`);
  assert.deepEqual(keys, [...keys].sort());
});

test("parseClips gives the URL of a listed clip and null for others", () => {
  const clips = parseClips({ version: 1, clips: { m: { en: { v: { bytes: 1, sha256: "x" } } } } });
  assert.equal(clips.urlFor("m", "en", "v"), "/clips/m/en/v.m4a");
  assert.equal(clips.urlFor("m", "en", "w"), null);
  assert.equal(clips.urlFor("m", "en-GB", "v"), "/clips/m/en/v.m4a");
  assert.equal(parseClips({ version: 2, clips: { m: { en: { v: {} } } } }).urlFor("m", "en", "v"), null);
  assert.equal(parseClips(null).urlFor("m", "en", "v"), null);
});

test("a missing manifest gives the empty form", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const clips = await loadClips(() => Promise.reject(new Error("offline")));
    assert.equal(clips.urlFor("m", "en", "v"), null);
    const bad = await loadClips(async () => ({ ok: true, json: async () => { throw new Error("bad"); } }));
    assert.equal(bad.urlFor("m", "en", "v"), null);
  } finally {
    console.warn = warn;
  }
});
