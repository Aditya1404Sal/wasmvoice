import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { fakeRunEngine, fakeAudio } from "./helpers/fake-jobs.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { createVoiceStore, VoiceError } from "../site/js/voices/voice-store.js";
import { voiceOptions, voiceRun, createPrepareVoice, isOwnVoice, ownVoiceId, clipNeedsWords } from "../site/js/voices/voice-options.js";
import { findModel, engineArgs } from "../site/js/catalogue/catalogue.js";
import { encodeWav } from "../site/js/audio/wav.js";
import { narrate, makeSample } from "../site/js/text/narration.js";
import { convertBook, chunkCounts } from "../site/js/jobs/convert-book.js";
import { messageFor } from "../site/js/ui/messages.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const supertonic = findModel(catalogue, "supertonic-3-f16");
const kokoro = findModel(catalogue, "kokoro-82m-q8");
const pocket = findModel(catalogue, "pocket-tts-en-q8");
const omni = findModel(catalogue, "omnivoice-q8-16");
const MODEL = [{ mount: "/model.gguf", blob: new Blob([]) }];
const clipWav = encodeWav({ sampleRate: 24000, channels: 1, pcm: new Int16Array(24000 * 4) });

async function stored() {
  const voiceStore = createVoiceStore({ storage: createFakeStorage() });
  const clip = await voiceStore.add({ name: "Mine", kind: "clip", clipWav, transcript: "Hello there.", consent: true });
  const bare = await voiceStore.add({ name: "Bare", kind: "clip", clipWav, consent: true });
  const text = await voiceStore.add({ name: "Deep", kind: "description", description: "A deep calm voice", consent: true });
  return { voiceStore, clip, bare, text };
}
const mounts = (files) => files.map((f) => f.mount);

test("Supertonic has no own voices", async () => {
  const { clip, text } = await stored();
  for (const e of [supertonic, kokoro]) {
    const { builtIn, own } = voiceOptions(e, "en", [clip, text]);
    assert.deepEqual(own, []);
    assert.ok(builtIn.length > 0);
  }
});

test("PocketTTS lists clip voices, not description voices", async () => {
  const { clip, text } = await stored();
  assert.deepEqual(voiceOptions(pocket, "en", [clip, text]).own, [{ id: `own:${clip.id}`, label: "Mine", kind: "clip" }]);
});

test("OmniVoice lists both", async () => {
  const { clip, text } = await stored();
  assert.deepEqual(voiceOptions(omni, "en", [clip, text]).own.map((v) => v.kind), ["clip", "description"]);
});

test("OmniVoice lists a clip voice only with its words; PocketTTS lists every clip voice", async () => {
  const { clip, bare, text } = await stored();
  assert.deepEqual(voiceOptions(omni, "en", [clip, bare, text]).own.map((v) => v.label), ["Mine", "Deep"]);
  assert.deepEqual(voiceOptions(pocket, "en", [clip, bare, text]).own.map((v) => v.label), ["Mine", "Bare"]);
  assert.equal(clipNeedsWords(omni), true);
  assert.equal(clipNeedsWords(pocket), false);
});

test("own voice ids", () => {
  assert.ok(isOwnVoice("own:abc") && !isOwnVoice("alba") && !isOwnVoice(undefined));
  assert.equal(ownVoiceId("own:abc"), "abc");
});

test("a built-in voice is as before", async () => {
  const run = await voiceRun({ entry: supertonic, language: "en", voiceId: "M1", files: MODEL });
  assert.equal(run.files, MODEL);
  assert.deepEqual(run.args, engineArgs(supertonic, { language: "en", voice: "M1" }));
});

test("a PocketTTS own voice is prepared once", async () => {
  const { voiceStore, clip } = await stored();
  const calls = [];
  const prepare = async (input) => { calls.push(input); return new Uint8Array([1, 2, 3]); };
  const input = { entry: pocket, language: "en", voiceId: `own:${clip.id}`, files: MODEL, voiceStore, prepare };
  const first = await voiceRun(input);
  const second = await voiceRun(input);
  assert.equal(calls.length, 1);
  assert.deepEqual(mounts(calls[0].files), ["/model.gguf"]);
  assert.equal(calls[0].clip.size, clipWav.length);
  for (const run of [first, second]) {
    assert.deepEqual(mounts(run.files), ["/model.gguf", "/voice.safetensors"]);
    assert.deepEqual([...new Uint8Array(await run.files[1].blob.arrayBuffer())], [1, 2, 3]);
    assert.ok(run.args.includes("voice_embedding_file=/voice.safetensors"));
  }
});

test("a failed preparation leaves no file", async () => {
  const { voiceStore, clip } = await stored();
  const input = { entry: pocket, language: "en", voiceId: `own:${clip.id}`, files: MODEL, voiceStore };
  await assert.rejects(voiceRun({ ...input, prepare: async () => { throw new Error("device lost"); } }), /device lost/);
  assert.equal(await voiceStore.hasState(clip.id, pocket.id), false);
  const run = await voiceRun({ ...input, prepare: async () => new Uint8Array([9]) });
  assert.equal(run.files.length, 2);
});

test("a voice removed during the preparation", async () => {
  const storage = createFakeStorage();
  const voiceStore = createVoiceStore({ storage });
  const clip = await voiceStore.add({ name: "Mine", kind: "clip", clipWav, consent: true });
  const prepare = async () => { await voiceStore.remove(clip.id); return new Uint8Array([1]); };
  await assert.rejects(
    voiceRun({ entry: pocket, language: "en", voiceId: `own:${clip.id}`, files: MODEL, voiceStore, prepare }),
    (e) => e instanceof VoiceError && e.code === "gone");
  assert.deepEqual(await storage.list(`voices/${clip.id}/`), []);
});

test("OmniVoice gets the clip and its transcript", async () => {
  const { voiceStore, clip } = await stored();
  const run = await voiceRun({ entry: omni, language: "en", voiceId: `own:${clip.id}`, files: MODEL, voiceStore });
  assert.deepEqual(mounts(run.files), ["/model.gguf", "/ref.wav"]);
  assert.deepEqual(run.args.slice(-4), ["--voice-ref", "/ref.wav", "--request-option", "reference_text=Hello there."]);
});

test("OmniVoice refuses a clip voice without its words", async () => {
  const { voiceStore, bare } = await stored();
  const error = await voiceRun({ entry: omni, language: "en", voiceId: `own:${bare.id}`, files: MODEL, voiceStore }).catch((e) => e);
  assert.ok(error instanceof VoiceError && error.code === "words", String(error));
  assert.equal(error.message, "OmniVoice needs the words of the clip.");
  assert.equal(messageFor(error), "OmniVoice needs the words of the clip.");
});

test("voiceRun checks the model's features and the voice's kind", async () => {
  const { voiceStore, clip, text } = await stored();
  let prepared = 0;
  const prepare = async () => { prepared++; return new Uint8Array([1]); };
  for (const [entry, voice] of [[pocket, text], [supertonic, clip], [supertonic, text], [kokoro, clip]]) {
    await assert.rejects(voiceRun({ entry, language: "en", voiceId: `own:${voice.id}`, files: MODEL, voiceStore, prepare }),
      (e) => e instanceof VoiceError && e.code === "model", `${entry.id} with a ${voice.kind} voice`);
  }
  assert.equal(prepared, 0);
  assert.equal(messageFor(new VoiceError("model")), "This model cannot use this voice. Choose another voice.");
});

test("a voice removed just before its PocketTTS state is saved: the run says gone and leaves no file", async () => {
  const storage = createFakeStorage();
  const voiceStore = createVoiceStore({ storage });
  const v = await voiceStore.add({ name: "Mine", kind: "clip", clipWav, consent: true });
  const racing = { ...voiceStore, async saveState(id, entryId, bytes) { await voiceStore.remove(id); return voiceStore.saveState(id, entryId, bytes); } };
  await assert.rejects(
    voiceRun({ entry: pocket, language: "en", voiceId: `own:${v.id}`, files: MODEL, voiceStore: racing, prepare: async () => new Uint8Array(6_000) }),
    (e) => e instanceof VoiceError && e.code === "gone");
  assert.deepEqual(await storage.list(`voices/${v.id}/`), []);
});

test("a description voice gets --instruct", async () => {
  const { voiceStore, text } = await stored();
  const run = await voiceRun({ entry: omni, language: "en", voiceId: `own:${text.id}`, files: MODEL, voiceStore });
  assert.deepEqual(mounts(run.files), ["/model.gguf"]);
  assert.deepEqual(run.args.slice(-2), ["--instruct", "A deep calm voice"]);
});

test("createPrepareVoice makes the clon run and returns the voice file", async () => {
  let seen;
  const prepare = createPrepareVoice({
    engineUrlFor: () => "engine/x/",
    runEngineSingle: async (o) => { seen = o; return { files: [{ path: "/voice.safetensors", bytes: new Uint8Array([7]) }] }; },
  });
  const bytes = await prepare({ entry: pocket, files: MODEL, clip: new Blob([clipWav]) });
  assert.deepEqual([...bytes], [7]);
  assert.deepEqual(seen.collect, ["/voice.safetensors"]);
  assert.deepEqual(mounts(seen.files), ["/model.gguf", "/ref.wav"]);
  assert.deepEqual(seen.args.slice(0, 4), ["--task", "clon", "--family", "pocket_tts"]);
});

/** Deps of a narration or a book with an own voice. */
function jobDeps(entry, voiceStore, extra = {}) {
  const runEngine = fakeRunEngine({ sampleRate: entry.sampleRate });
  const audio = fakeAudio();
  return {
    shelf: createShelf(createFakeStorage()), voiceStore, runEngine,
    entryFor: () => entry,
    async ensureModel() { return MODEL; },
    async encodeM4a({ pcm }) { return { m4a: new Uint8Array([1]), seconds: pcm.length / entry.sampleRate }; },
    openSegmentEncoder: audio.openSegmentEncoder, joinSegments: audio.joinSegments,
    ...extra,
  };
}

test("a narration with a PocketTTS own voice prepares, then speaks with the state file", async () => {
  const { voiceStore, clip } = await stored();
  const phases = [];
  const deps = jobDeps(pocket, voiceStore, { prepareVoice: async () => new Uint8Array([5]) });
  const item = await narrate({ text: "One.", entry: pocket, language: "en", voice: `own:${clip.id}`, speed: 32, deps, onProgress: (p) => phases.push(p.phase) });
  assert.equal(item.state, "ready");
  assert.ok(phases.includes("voice") && phases.indexOf("voice") < phases.indexOf("speech"));
  assert.deepEqual(mounts(deps.runEngine.calls[0].files), ["/model.gguf", "/voice.safetensors"]);
  const sample = await makeSample({ text: "One.", entry: pocket, language: "en", voice: `own:${clip.id}`, speed: 32, deps });
  assert.ok(sample.seconds > 0);
});

test("the voice is gone at run time: a narration", async () => {
  const { voiceStore, clip } = await stored();
  const deps = jobDeps(omni, voiceStore);
  await voiceStore.remove(clip.id);
  const error = await narrate({ text: "One.", entry: omni, language: "en", voice: `own:${clip.id}`, speed: 32, deps }).catch((e) => e);
  assert.ok(error instanceof VoiceError && error.code === "gone");
  assert.equal(messageFor(error), "This voice is no longer available. Choose another voice.");
  assert.deepEqual(await deps.shelf.list(), []);
  assert.equal(deps.runEngine.calls.length, 0);
});

test("the voice is gone at run time: a book", async () => {
  const { voiceStore, clip } = await stored();
  const deps = jobDeps(omni, voiceStore);
  const book = { title: "B", author: "A", language: null, cover: null, chapters: [{ title: "C", text: "A.\n\nBb." }] };
  const item = await deps.shelf.addBook({
    book, language: "en", modelId: omni.id, voice: `own:${clip.id}`, chunkCounts: chunkCounts({ chapters: book.chapters, entry: omni, language: "en" }),
  });
  await voiceStore.remove(clip.id);
  await assert.rejects(convertBook({ id: item.id, deps }), (e) => e instanceof VoiceError && e.code === "gone");
  const after = await deps.shelf.get(item.id);
  assert.ok(after.chapters.every((c) => c.state !== "converting" && c.state !== "ready"));
});

test("a book with an OmniVoice description voice speaks with --instruct", async () => {
  const { voiceStore, text } = await stored();
  const deps = jobDeps(omni, voiceStore);
  const book = { title: "B", author: "A", language: null, cover: null, chapters: [{ title: "C", text: "A.\n\nBb." }] };
  const item = await deps.shelf.addBook({
    book, language: "en", modelId: omni.id, voice: `own:${text.id}`, chunkCounts: chunkCounts({ chapters: book.chapters, entry: omni, language: "en" }),
  });
  assert.equal(await convertBook({ id: item.id, deps }), "ready");
  assert.ok(deps.runEngine.calls[0].args.includes("--instruct"));
});
