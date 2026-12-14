import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { fakeRunEngine, fakeEncodeM4a } from "./helpers/fake-jobs.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { findModel, engineArgs, chunkCharsFor, totalBytes, charsPerSecond } from "../site/js/catalogue/catalogue.js";
import { splitIntoChunks } from "../site/js/text/chunker.js";
import { planRuns } from "../site/js/engine/run-plan.js";
import { SAMPLES } from "../site/js/text/samples.js";
import { parseWav, encodeWav } from "../site/js/audio/wav.js";
import { EngineRunError } from "../site/js/engine/run-controller.js";
import { engineUrlFor } from "../site/js/config.js";
import { narrate, makeSample, spaceNeeded, TEXT_MAX_CHARS, GAP_SECONDS } from "../site/js/text/narration.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const entry = findModel(catalogue, "supertonic-3-f16");
const TEXT = "One. Two.\n\nThree.";

/** Fakes for the four deps (the engine's in tests/helpers/fake-jobs.mjs). */
function setup({ wallMs } = {}) {
  const runEngine = fakeRunEngine({ sampleRate: entry.sampleRate, wallMs });
  const engineCalls = runEngine.calls;
  const encodeM4a = fakeEncodeM4a();
  const deps = {
    shelf: createShelf(createFakeStorage()),
    async ensureModel(_entry, { onProgress }) {
      onProgress?.({ file: "supertonic-3-f16.gguf", loadedBytes: 10, totalBytes: 10, entryLoadedBytes: 10, entryTotalBytes: 10 });
      return [{ mount: "/model.gguf", blob: new Blob([]) }];
    },
    runEngine,
    encodeM4a,
  };
  const base = { text: TEXT, entry, language: "en", voice: "M1", speed: 32, deps };
  return { deps, base, engineCalls, encodeCalls: encodeM4a.calls };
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

test("the encoder worker builds the WAV, not the page", async () => {
  const { deps, base, encodeCalls } = setup();
  let built = null;
  const encodeM4a = deps.encodeM4a;
  deps.encodeM4a = async (input) => {
    const answer = await encodeM4a(input);
    built = answer.wav;
    return answer;
  };
  const item = await narrate(base);
  assert.equal(encodeCalls[0].wav, true);
  assert.deepEqual(new Uint8Array(await (await deps.shelf.readFile(item.id, "audio.wav")).arrayBuffer()), built);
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

test("the measured speed needs the work time of every line", async () => {
  const { base } = setup({ wallMs: () => 500 });
  const item = await narrate(base);
  assert.ok(Math.abs(item.measuredSpeed - 2 / 1) < 0.01);

  // A sum of only some lines' times would make the speed look higher than it is.
  for (const wallMs of [(_run, line) => (line === 0 ? 500 : NaN), () => NaN]) {
    const without = await narrate(setup({ wallMs }).base);
    assert.equal("measuredSpeed" in without, false);
  }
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

test("a Cancel during either file write removes the item", async () => {
  for (const at of ["audio.m4a", "audio.wav"]) {
    const { deps, base } = setup();
    const controller = new AbortController();
    const saveFile = deps.shelf.saveFile;
    deps.shelf.saveFile = async (id, name, bytes) => {
      await saveFile(id, name, bytes);
      if (name === at) controller.abort();
    };
    await assert.rejects(narrate({ ...base, signal: controller.signal }), { name: "AbortError" }, at);
    assert.deepEqual(await deps.shelf.list(), [], at);
  }
});

test("a failed model download leaves no item", async () => {
  const { deps, base } = setup();
  await assert.rejects(narrate({ ...base, deps: { ...deps, ensureModel: async () => { throw new ModelStoreError("http", "x"); } } }),
    { code: "http" });
  assert.equal((await deps.shelf.list()).length, 0);
});

test("the signal reaches the model store, the engine and the encoder", async () => {
  const { deps, base, engineCalls } = setup();
  const { signal } = new AbortController();
  const seen = {};
  const recorded = {
    ...deps,
    ensureModel: (model, options) => { seen.model = options.signal; return deps.ensureModel(model, options); },
    encodeM4a: (options) => { seen.encoder = options.signal; return deps.encodeM4a(options); },
  };
  await narrate({ ...base, signal, deps: recorded });
  assert.equal(seen.model, signal);
  assert.ok(engineCalls.length > 0);
  for (const call of engineCalls) assert.equal(call.signal, signal);
  assert.equal(seen.encoder, signal);
});

test("the model progress counts all files of the model", async () => {
  const { deps, base } = setup();
  const ensureModel = async (_entry, { onProgress }) => {
    onProgress?.({ file: "b.gguf", loadedBytes: 5, totalBytes: 10, entryLoadedBytes: 105, entryTotalBytes: 110 });
    return [{ mount: "/model.gguf", blob: new Blob([]) }];
  };
  const events = [];
  await narrate({ ...base, deps: { ...deps, ensureModel }, onProgress: (e) => events.push(e) });
  assert.deepEqual(events.filter((e) => e.phase === "model"), [{ phase: "model", loadedBytes: 105, totalBytes: 110 }]);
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
  assert.equal(spaceNeeded({ textLength: 16000, entry, language: "en", modelStored: true }).output, 110250000);
});

test("the space for the output uses the language's characters a second", () => {
  // 4300 Chinese characters at 4.3 per second = 1000 seconds.
  assert.equal(spaceNeeded({ textLength: 4300, entry, language: "zh", modelStored: true }).output, 110250000);
});

test("Japanese plans its runs with its own characters a second", async () => {
  const text = Array(4).fill(SAMPLES.ja).join("");
  const chunks = splitIntoChunks(text, { maxChars: chunkCharsFor(entry, "ja"), locale: "ja" });
  const { base, engineCalls } = setup();
  await narrate({ ...base, text, language: "ja", speed: 1 });
  assert.equal(engineCalls.length, planRuns(chunks, { speed: 1, charsPerSecond: charsPerSecond("ja") }).length);
  assert.ok(engineCalls.length > planRuns(chunks, { speed: 1, charsPerSecond: 16 }).length);
});

const pocket = findModel(catalogue, "pocket-tts-fr-q8");

test("the engine gets the voice file", async () => {
  const { deps, engineCalls } = setup();
  const mounted = [];
  const ensureModel = async (e, options) => {
    mounted.push(options.voice);
    return [{ mount: "/model.gguf", blob: new Blob([]) }, { mount: "/alba.safetensors", blob: new Blob([]) }];
  };
  await narrate({ text: TEXT, entry: pocket, language: "fr", voice: "alba", speed: 32, deps: { ...deps, ensureModel } });
  assert.deepEqual(mounted, ["alba"]);
  assert.deepEqual(engineCalls[0].files.map((f) => f.mount), ["/model.gguf", "/alba.safetensors"]);
});

test("the space check counts the voice file twice, like the model", () => {
  const base = { textLength: 0, entry: pocket, modelStored: false };
  const plain = spaceNeeded(base).model;
  const withVoice = spaceNeeded({ ...base, voice: "alba" }).model;
  assert.equal(plain, 2 * totalBytes(pocket));
  assert.equal(withVoice - plain, 2 * pocket.voices.find((v) => v.id === "alba").file.bytes);
  assert.equal(spaceNeeded({ ...base, voice: "alba", modelStored: true }).model, 0);
});

test("a stereo result is refused before encodeM4a", async () => {
  const { deps, base, encodeCalls } = setup();
  const stereo = async (options) => {
    options.onLine({ index: 0, wav: encodeWav({ sampleRate: entry.sampleRate, channels: 2, pcm: new Int16Array(200) }) });
    return { wallMs: [1] };
  };
  await assert.rejects(narrate({ ...base, text: "One.", deps: { ...deps, runEngine: stereo } }), { name: "NarrationError" });
  assert.equal(encodeCalls.length, 0);
});

const slowly = (runEngine) => Object.assign(async (options) => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  return runEngine(options);
}, { calls: runEngine.calls });

test("onMeasured gets the summed audio and the engine's own work time of all runs", async () => {
  // The engine reports 700 ms for each line; the page waits only about 5 ms for each run.
  const { deps, base, engineCalls } = setup({ wallMs: () => 700 });
  deps.runEngine = slowly(deps.runEngine);
  const measures = [];
  await narrate({ ...base, speed: 0.001, onMeasured: (m) => measures.push(m) });
  assert.equal(engineCalls.length, 2);
  assert.equal(measures.length, 1);
  assert.equal(measures[0].audioSeconds, 2);
  assert.equal(measures[0].workSeconds, 1.4);
});

test("onMeasured is not called unless every line reported its work time", async () => {
  const { base } = setup({ wallMs: (_run, line) => (line === 0 ? 500 : NaN) });
  const measures = [];
  await narrate({ ...base, onMeasured: (m) => measures.push(m) });
  assert.deepEqual(measures, []);
});

test("the given speed plans the runs", async () => {
  const fast = setup();
  await narrate({ ...fast.base, speed: 32 });
  const slow = setup();
  await narrate({ ...slow.base, speed: 0.001 });
  assert.equal(fast.engineCalls.length, 1);
  assert.equal(slow.engineCalls.length, 2);
});

test("a sample makes a WAV and leaves nothing on the shelf", async () => {
  const { deps, base } = setup();
  const { wav, seconds } = await makeSample({ text: "One. Two.", entry, language: "en", voice: "M2", speed: 32, deps });
  const parsed = parseWav(wav);
  assert.equal(parsed.sampleRate, entry.sampleRate);
  assert.ok(Math.abs(parsed.pcm.length / parsed.sampleRate - seconds) < 0.001);
  assert.deepEqual(await deps.shelf.list(), []);
  await assert.rejects(makeSample({ ...base, text: "  " }), { code: "empty" });
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(makeSample({ ...base, signal: stopped.signal }), { name: "AbortError" });
  assert.deepEqual(await deps.shelf.list(), []);
});
