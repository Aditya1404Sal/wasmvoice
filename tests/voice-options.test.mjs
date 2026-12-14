import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { fakeRunEngine, fakeAudio, fakeEncodeM4a } from "./helpers/fake-jobs.mjs";
import { oldClipMeta, writeOldClipVoice } from "./helpers/old-voices.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { createVoiceStore, VoiceError } from "../site/js/voices/voice-store.js";
import { voiceOptions, voiceRun, isOwnVoice, ownVoiceId, takesDescription } from "../site/js/voices/voice-options.js";
import { findModel, engineArgs } from "../site/js/catalogue/catalogue.js";
import { narrate, makeSample } from "../site/js/text/narration.js";
import { convertBook, chunkCounts } from "../site/js/jobs/convert-book.js";
import { messageFor, VOICE_GONE } from "../site/js/ui/messages.js";
import { hasVoice } from "../site/js/voices/choice.js";
import { unusableReason } from "../site/js/ui/book-view.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const supertonic = findModel(catalogue, "supertonic-3-f16");
const kokoro = findModel(catalogue, "kokoro-82m-q8");
const pocket = findModel(catalogue, "pocket-tts-en-q8");
const omni = findModel(catalogue, "omnivoice-q8-16");
const MODEL = [{ mount: "/model.gguf", blob: new Blob([]) }];

/** A voice store with a described voice and a voice made from a recording by an older version of the site. */
async function stored() {
  const storage = createFakeStorage();
  const voiceStore = createVoiceStore({ storage });
  const text = await voiceStore.add({ name: "Deep", description: "male, elderly, low pitch" });
  const clip = await writeOldClipVoice(storage, "old-clip", "Recorded");
  return { storage, voiceStore, text, clip };
}
const mounts = (files) => files.map((f) => f.mount);

test("no model offers a voice made from a recording", () => {
  const clip = oldClipMeta("c1");
  const described = { id: "d1", name: "Deep", kind: "description", description: "male, elderly, low pitch" };
  for (const entry of catalogue.models) {
    for (const language of Object.keys(entry.languages)) {
      const { own } = voiceOptions(entry, language, [clip, described]);
      assert.deepEqual(own.filter((v) => v.kind !== "description"), [], `${entry.id} ${language}`);
      assert.equal(hasVoice(entry, language, "own:c1", [clip, described]), false, `${entry.id} ${language}`);
      const book = { modelId: entry.id, voice: "own:c1", language };
      assert.equal(unusableReason(book, entry, [clip, described]), VOICE_GONE, `${entry.id} ${language}`);
    }
  }
});

test("only OmniVoice offers a described voice", async () => {
  const { text, clip } = await stored();
  for (const e of [supertonic, kokoro, pocket]) {
    const { builtIn, own } = voiceOptions(e, "en", [clip, text]);
    assert.deepEqual(own, [], e.id);
    assert.ok(builtIn.length > 0);
  }
  assert.deepEqual(voiceOptions(omni, "en", [clip, text]).own, [{ id: `own:${text.id}`, label: "Deep", kind: "description" }]);
});

test("one rule says which model takes a described voice", () => {
  assert.deepEqual(catalogue.models.filter(takesDescription).map((e) => e.id), [omni.id]);
  assert.equal(takesDescription({ id: "x" }), false);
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

test("a description voice gets --instruct and no file", async () => {
  const { voiceStore, text } = await stored();
  const run = await voiceRun({ entry: omni, language: "en", voiceId: `own:${text.id}`, files: MODEL, voiceStore });
  assert.deepEqual(mounts(run.files), ["/model.gguf"]);
  assert.deepEqual(run.args.slice(-2), ["--instruct", "male, elderly, low pitch"]);
});

test("a voice made from a recording is gone at run time, for every model", async () => {
  const { voiceStore, clip } = await stored();
  for (const entry of [supertonic, kokoro, pocket, omni]) {
    const error = await voiceRun({ entry, language: "en", voiceId: `own:${clip.id}`, files: MODEL, voiceStore }).catch((e) => e);
    assert.ok(error instanceof VoiceError && error.code === "gone", `${entry.id}: ${error}`);
    assert.equal(messageFor(error), VOICE_GONE);
  }
});

test("a model without descriptions cannot use a described voice", async () => {
  const { voiceStore, text } = await stored();
  for (const entry of [supertonic, kokoro, pocket]) {
    await assert.rejects(voiceRun({ entry, language: "en", voiceId: `own:${text.id}`, files: MODEL, voiceStore }),
      (e) => e instanceof VoiceError && e.code === "model", entry.id);
  }
  assert.equal(messageFor(new VoiceError("model")), "This model cannot use this voice. Choose another voice.");
});

/** Deps of a narration or a book with an own voice. */
function jobDeps(entry, voiceStore) {
  const runEngine = fakeRunEngine({ sampleRate: entry.sampleRate });
  const audio = fakeAudio();
  return {
    shelf: createShelf(createFakeStorage()), voiceStore, runEngine,
    entryFor: () => entry,
    async ensureModel() { return MODEL; },
    encodeM4a: fakeEncodeM4a(),
    openSegmentEncoder: audio.openSegmentEncoder, joinSegments: audio.joinSegments,
  };
}

test("a narration and a sample with a described voice speak with --instruct", async () => {
  const { voiceStore, text } = await stored();
  const deps = jobDeps(omni, voiceStore);
  const item = await narrate({ text: "One.", entry: omni, language: "en", voice: `own:${text.id}`, speed: 32, deps });
  assert.equal(item.state, "ready");
  assert.ok(deps.runEngine.calls[0].args.includes("--instruct"));
  const sample = await makeSample({ text: "One.", entry: omni, language: "en", voice: `own:${text.id}`, speed: 32, deps });
  assert.ok(sample.seconds > 0);
});

for (const kind of ["removed", "made from a recording"]) {
  test(`a voice ${kind}: a narration says the voice is gone and leaves nothing`, async () => {
    const { voiceStore, text, clip } = await stored();
    const deps = jobDeps(omni, voiceStore);
    let voice = `own:${clip.id}`;
    if (kind === "removed") {
      await voiceStore.remove(text.id);
      voice = `own:${text.id}`;
    }
    const error = await narrate({ text: "One.", entry: omni, language: "en", voice, speed: 32, deps }).catch((e) => e);
    assert.ok(error instanceof VoiceError && error.code === "gone", String(error));
    assert.equal(messageFor(error), VOICE_GONE);
    assert.deepEqual(await deps.shelf.list(), []);
    assert.equal(deps.runEngine.calls.length, 0);
  });

  test(`a voice ${kind}: a book says the voice is gone`, async () => {
    const { voiceStore, text, clip } = await stored();
    const deps = jobDeps(omni, voiceStore);
    const voice = kind === "removed" ? `own:${text.id}` : `own:${clip.id}`;
    const book = { title: "B", author: "A", language: null, cover: null, chapters: [{ title: "C", text: "A.\n\nBb." }] };
    const item = await deps.shelf.addBook({
      book, language: "en", modelId: omni.id, voice, chunkCounts: chunkCounts({ chapters: book.chapters, entry: omni, language: "en" }),
    });
    if (kind === "removed") await voiceStore.remove(text.id);
    await assert.rejects(convertBook({ id: item.id, deps }), (e) => e instanceof VoiceError && e.code === "gone");
    const after = await deps.shelf.get(item.id);
    assert.ok(after.chapters.every((c) => c.state !== "converting" && c.state !== "ready"));
    assert.equal(deps.runEngine.calls.length, 0);
  });
}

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
