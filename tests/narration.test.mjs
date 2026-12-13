import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { findModel, engineArgs, chunkCharsFor, totalBytes } from "../site/js/catalogue/catalogue.js";
import { splitIntoChunks } from "../site/js/text/chunker.js";
import { encodeWav, parseWav } from "../site/js/audio/wav.js";
import { EngineRunError } from "../site/js/engine/run-controller.js";
import { engineUrlFor } from "../site/js/config.js";
import { narrate, spaceNeeded, TEXT_MAX_CHARS, GAP_SECONDS } from "../site/js/text/narration.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const entry = findModel(catalogue, "supertonic-3-f16");
const TEXT = "One. Two.\n\nThree.";

/**
 * Fakes for the four deps. Each engine line gives one second of audio at the entry's sample rate;
 * its samples hold the line's length, so a test can see which line went where.
 */
function setup({ wallMs = () => 100 } = {}) {
  const engineCalls = [];
  const encodeCalls = [];
  const deps = {
    shelf: createShelf(createFakeStorage()),
    async ensureModel(_entry, { onProgress }) {
      onProgress?.({ file: "supertonic-3-f16.gguf", loadedBytes: 10, totalBytes: 10 });
      return [{ mount: "/model.gguf", blob: new Blob([]) }];
    },
    async runEngine(options) {
      engineCalls.push(options);
      if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const times = options.lines.map((line, index) => {
        const pcm = new Int16Array(entry.sampleRate).fill(line.length);
        const ms = wallMs(engineCalls.length - 1, index);
        options.onLine({ index, wav: encodeWav({ sampleRate: entry.sampleRate, channels: 1, pcm }), wallMs: ms });
        return ms;
      });
      return { wallMs: times, initMs: 1, mountMs: 1 };
    },
    async encodeM4a({ sampleRate, pcm, title }) {
      encodeCalls.push({ sampleRate, samples: pcm.length, title });
      const seconds = pcm.length / sampleRate;
      // Like the real worker: the PCM buffer moves away, so the caller's copy is empty afterwards.
      structuredClone(pcm.buffer, { transfer: [pcm.buffer] });
      return { m4a: new Uint8Array([1, 2, 3]), seconds };
    },
  };
  const base = { text: TEXT, entry, language: "en", voice: "M1", speed: 32, deps };
  return { deps, base, engineCalls, encodeCalls };
}

const wavSeconds = async (shelf, id) => {
  const { sampleRate, pcm } = parseWav(new Uint8Array(await (await shelf.readFile(id, "audio.wav")).arrayBuffer()));
  return pcm.length / sampleRate;
};

test("it makes a ready item with both files", async () => {
  const { deps, base } = setup();
  const item = await narrate(base);
  assert.equal(item.state, "ready");
  assert.equal(item.kind, "narration");
  assert.equal(item.modelId, entry.id);
  assert.deepEqual(await deps.shelf.get(item.id), item);
  assert.ok((await deps.shelf.readFile(item.id, "audio.m4a")).size > 0);
  assert.ok((await deps.shelf.readFile(item.id, "audio.wav")).size > 0);
  assert.ok(Math.abs((await wavSeconds(deps.shelf, item.id)) - item.seconds) < 0.001);
});

test("the length includes a gap between two chunks", async () => {
  const { base, encodeCalls } = setup();
  const item = await narrate(base);
  assert.equal(GAP_SECONDS, 0.15);
  assert.ok(Math.abs(item.seconds - 2.15) < 0.01);
  assert.equal(encodeCalls[0].sampleRate, entry.sampleRate);
  assert.equal(encodeCalls[0].samples, Math.round(2.15 * entry.sampleRate));
});

test("the engine gets the catalogue arguments and the planned lines", async () => {
  const { base, engineCalls } = setup();
  await narrate(base);
  assert.deepEqual(engineCalls[0].args, engineArgs(entry, { language: "en", voice: "M1" }));
  assert.equal(engineCalls[0].engineUrl, engineUrlFor(entry));
  assert.deepEqual(engineCalls[0].env, {});
  assert.deepEqual(engineCalls[0].files, [{ mount: "/model.gguf", blob: engineCalls[0].files[0].blob }]);
  assert.deepEqual(engineCalls.flatMap((c) => c.lines),
    splitIntoChunks(TEXT, { maxChars: chunkCharsFor(entry, "en"), locale: "en" }));
});

test("several runs keep the parts in the order of the text", async () => {
  const { deps, base, engineCalls } = setup();
  // At this speed each chunk is a run of its own.
  const item = await narrate({ ...base, text: "A.\n\nBb.\n\nCcc.", speed: 0.001 });
  assert.equal(engineCalls.length, 3);
  const { sampleRate, pcm } = parseWav(new Uint8Array(await (await deps.shelf.readFile(item.id, "audio.wav")).arrayBuffer()));
  const step = sampleRate + Math.round(GAP_SECONDS * sampleRate);
  assert.deepEqual([pcm[0], pcm[step], pcm[2 * step]], [2, 3, 4]);
});

test("progress counts the chunks", async () => {
  const { base } = setup();
  const events = [];
  await narrate({ ...base, onProgress: (e) => events.push(e) });
  assert.deepEqual(events.find((e) => e.phase === "model"), { phase: "model", loadedBytes: 10, totalBytes: 10 });
  const speech = events.filter((e) => e.phase === "speech");
  assert.deepEqual(speech.at(-1), { phase: "speech", doneChunks: 2, totalChunks: 2 });
  assert.equal(events.at(-1).phase, "file");
});

test("the measured speed counts only the work times that are known", async () => {
  const { base } = setup({ wallMs: (_run, line) => (line === 0 ? 500 : NaN) });
  const item = await narrate(base);
  assert.ok(Math.abs(item.measuredSpeed - 2.15 / 0.5) < 0.01);

  const unknown = setup({ wallMs: () => NaN });
  const without = await narrate(unknown.base);
  assert.equal("measuredSpeed" in without, false);
});

test("an empty text is refused", async () => {
  const { deps, base, engineCalls } = setup();
  await assert.rejects(narrate({ ...base, text: " \n " }), { name: "NarrationError", code: "empty" });
  assert.equal((await deps.shelf.list()).length, 0);
  assert.equal(engineCalls.length, 0);
});

test("a text above 20000 characters is refused", async () => {
  const { deps, base } = setup();
  assert.equal(TEXT_MAX_CHARS, 20000);
  await assert.rejects(narrate({ ...base, text: "a".repeat(20001) }), { name: "NarrationError", code: "too-long" });
  assert.equal((await deps.shelf.list()).length, 0);
  const item = await narrate({ ...base, text: "a".repeat(20000) });
  assert.equal(item.state, "ready");
});

test("a language that the model cannot speak is refused", async () => {
  const { deps, base, engineCalls } = setup();
  await assert.rejects(narrate({ ...base, language: "mr" }), { name: "NarrationError", code: "language" });
  assert.equal(engineCalls.length, 0);
  assert.equal((await deps.shelf.list()).length, 0);
});

test("an engine failure marks the item failed and passes the error on", async () => {
  const { deps, base } = setup();
  const failingRunEngine = async () => { throw new EngineRunError("device lost", 1, []); };
  await assert.rejects(narrate({ ...base, deps: { ...deps, runEngine: failingRunEngine } }), EngineRunError);
  const items = await deps.shelf.list();
  assert.equal(items.length, 1);
  assert.equal(items[0].state, "failed");
});

test("an abort removes the item", async () => {
  const { deps, base } = setup();
  const controller = new AbortController();
  const aborting = async (options) => {
    controller.abort();
    return deps.runEngine(options);
  };
  await assert.rejects(narrate({ ...base, signal: controller.signal, deps: { ...deps, runEngine: aborting } }),
    { name: "AbortError" });
  assert.equal((await deps.shelf.list()).length, 0);

  const stopped = async () => { throw new ModelStoreError("aborted", "download aborted"); };
  await assert.rejects(narrate({ ...base, deps: { ...deps, ensureModel: stopped } }), { name: "AbortError" });
  assert.equal((await deps.shelf.list()).length, 0);
});

test("the space for a conversion needs nothing for a stored model", () => {
  assert.equal(spaceNeeded({ textLength: 100, entry, modelStored: true }).model, 0);
});

test("the space for a model that is not stored is twice its size", () => {
  assert.equal(spaceNeeded({ textLength: 100, entry, modelStored: false }).model, 2 * totalBytes(entry));
});

test("the space for the output follows the text length and the sample rate", () => {
  // 16000 characters at 16 per second = 1000 seconds of 16-bit mono at 44100 Hz, plus a quarter
  assert.equal(entry.sampleRate, 44100);
  assert.equal(spaceNeeded({ textLength: 16000, entry, modelStored: true }).output, 110250000);
});
