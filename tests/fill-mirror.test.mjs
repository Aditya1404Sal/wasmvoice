import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download, fileTarget, filesToFetch, transcribeFilesToFetch } from "../tools/fill-mirror.mjs";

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

/** Runs `fn` with a fetch that answers `body` as if it came from `finalUrl` (after redirects). */
async function withFetch(finalUrl, body, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    const response = new Response(body);
    Object.defineProperty(response, "url", { value: finalUrl });
    return response;
  };
  try { return await fn(); } finally { globalThis.fetch = original; }
}
const HF = "https://huggingface.co/o/r/resolve/c/a.bin";

test("download refuses a redirect to a host that is not Hugging Face's, and keeps nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-fill-"));
  try {
    const path = join(dir, "a.bin");
    const file = { url: HF, bytes: 3, sha256: createHash("sha256").update("abc").digest("hex") };
    await withFetch("https://files.example.com/a.bin", "abc", () => assert.rejects(download(file, path), /files\.example\.com/));
    assert.ok(!existsSync(path) && !existsSync(`${path}.part`));
    await withFetch("https://cas-bridge.xethub.hf.co/x/a.bin", "abc", () => download(file, path));
    assert.equal(readFileSync(path, "utf8"), "abc");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("download stops reading at the catalogue's size", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-fill-"));
  try {
    let pulled = 0;
    const body = new ReadableStream({
      pull(controller) { pulled++; if (pulled > 50) controller.close(); else controller.enqueue(new Uint8Array(65536)); },
    });
    const file = { url: HF, bytes: 65536, sha256: "0".repeat(64) };
    await withFetch(HF, body, () => assert.rejects(download(file, join(dir, "a.bin")), /more than 65536 bytes/));
    assert.ok(pulled < 10, `${pulled} chunks were read`);
    assert.ok(!existsSync(join(dir, "a.bin.part")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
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

import { SAMPLES, sampleFor } from "../site/js/text/samples.js";
import { readFileSync } from "node:fs";

test("every language of Supertonic 3, Kokoro and PocketTTS has a sample of 60 to 120 characters", () => {
  const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const tags = new Set(cat.models.filter((m) => m.family !== "omnivoice").flatMap((m) => Object.keys(m.languages)));
  for (const tag of tags) assert.ok(SAMPLES[tag], `no sample for ${tag}`);
  for (const [tag, text] of Object.entries(SAMPLES)) {
    const n = [...text].length;
    assert.ok(n >= 60 && n <= 120, `${tag}: ${n} characters`);
  }
  assert.equal(sampleFor("fr-CA"), SAMPLES.fr);
});

test("a language with no sample sentence has none, not the English one", () => {
  // Swahili: only OmniVoice speaks it.
  assert.equal(sampleFor("sw"), null);
  assert.equal(sampleFor("constructor"), null);
});

test("--transcribe fills the mirror with the Whisper and separation files", () => {
  const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const files = transcribeFilesToFetch(cat);
  assert.deepEqual(files.map((f) => f.mount), ["/model.gguf", "/separate.gguf"]);
  assert.deepEqual(files.map((f) => fileTarget(f.url, "/m")), [
    "/m/whisper/whisper-large-v3-q8_0.gguf",
    "/m/Mel-Band-RoFormer-GGUF/mel-band-roformer-q8_0.gguf",
  ]);
  // The Whisper name is the one tests/browser/stage-7-real.mjs looks for.
  assert.match(fileTarget(files[0].url, "/m"), /whisper.*\.gguf$/i);
});
