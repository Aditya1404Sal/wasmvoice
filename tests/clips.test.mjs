import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { clipList } from "../site/js/voices/clips.js";

const SITE = new URL("../site/", import.meta.url);
const catalogue = JSON.parse(readFileSync(new URL("catalogue.json", SITE), "utf8"));
const MAX_CLIP = 81920;
const MAX_ALL = 26214400;

const manifest = existsSync(new URL("clips/clips.json", SITE)) ? JSON.parse(readFileSync(new URL("clips/clips.json", SITE), "utf8")) : { clips: {} };
const fileOf = ({ modelId, language, voiceId }) => new URL(`clips/${modelId}/${language}/${voiceId}.m4a`, SITE);

test("every voice the catalogue offers has a clip in the manifest", () => {
  const missing = clipList(catalogue).filter((c) => !manifest.clips[c.modelId]?.[c.language]?.[c.voiceId]);
  assert.deepEqual(missing.slice(0, 5), []);
});

test("the manifest has no entry outside the catalogue", () => {
  const wanted = new Set(clipList(catalogue).map((c) => `${c.modelId}/${c.language}/${c.voiceId}`));
  const found = Object.entries(manifest.clips).flatMap(([m, langs]) =>
    Object.entries(langs).flatMap(([l, voices]) => Object.keys(voices).map((v) => `${m}/${l}/${v}`)));
  assert.deepEqual(found.filter((key) => !wanted.has(key)), []);
});

test("each clip file has the size and SHA-256 of its entry, an MP4 head, and stays in the budget", () => {
  let total = 0;
  for (const c of clipList(catalogue)) {
    const entry = manifest.clips[c.modelId]?.[c.language]?.[c.voiceId];
    const bytes = readFileSync(fileOf(c));
    const name = `${c.modelId}/${c.language}/${c.voiceId}`;
    assert.equal(bytes.length, entry?.bytes, `${name} size`);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), entry?.sha256, `${name} hash`);
    assert.equal(bytes.subarray(4, 8).toString("latin1"), "ftyp", `${name} is an MP4`);
    assert.ok(bytes.length <= MAX_CLIP, `${name} is ${bytes.length} bytes`);
    total += bytes.length;
  }
  assert.ok(total <= MAX_ALL, `all clips are ${total} bytes`);
});
