import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { fakeRunEngine, fakeAudio, FAKE_LOG_TAIL } from "./helpers/fake-jobs.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { EngineRunError } from "../site/js/engine/run-controller.js";
import { findModel, engineArgs, chunkCharsFor, charsPerSecond } from "../site/js/catalogue/catalogue.js";
import { splitIntoChunks } from "../site/js/text/chunker.js";
import { planRuns } from "../site/js/engine/run-plan.js";
import { SAMPLES } from "../site/js/text/samples.js";
import { speechText } from "../site/js/text/speech-text.js";
import { markListing } from "../site/js/text/marks.js";
import { engineUrlFor } from "../site/js/config.js";
import { GAP_SECONDS } from "../site/js/text/narration.js";
import {
  convertBook, bookPercent, chunkCounts, chapterFile, segmentFile, CHAPTER_END_SECONDS,
} from "../site/js/jobs/convert-book.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
// At this speed each chunk is a run of its own.
const entry = { ...findModel(catalogue, "supertonic-3-f16"), referenceSpeed: 0.001 };
const MODEL_FILES = [{ mount: "/model.gguf", blob: new Blob([]) }];
const TWO_CHAPTERS = ["A.\n\nBb.\n\nCcc.", "Dddd.\n\nEeeee."];

const segmentBytes = (pushes) => new TextEncoder().encode(JSON.stringify(pushes));
const jsonOf = async (blob) => JSON.parse(await blob.text());

/** One book on a fake shelf, and fake deps that record their calls. */
async function setup({ chapters = TWO_CHAPTERS, language = "en", failAtCall, started, onCall, wallMs } = {}) {
  const storage = createFakeStorage();
  const shelf = createShelf(storage);
  const book = {
    title: "Book", author: "Someone", language: null, cover: null,
    chapters: chapters.map((text, i) => ({ title: `Chapter ${i + 1}`, text })),
  };
  const item = await shelf.addBook({
    book, language, modelId: entry.id, voice: "M1", chunkCounts: chunkCounts({ chapters: book.chapters, entry, language }),
  });
  const runEngine = fakeRunEngine({ sampleRate: entry.sampleRate, failAtCall, started, onCall, wallMs });
  const audio = fakeAudio();
  const modelCalls = [];
  const deps = {
    shelf,
    entryFor: (id) => (id === entry.id ? entry : undefined),
    async ensureModel(model, { onProgress }) {
      modelCalls.push(model);
      onProgress?.({ file: "model.gguf", loadedBytes: 5, totalBytes: 10, entryLoadedBytes: 105, entryTotalBytes: 110 });
      return MODEL_FILES;
    },
    runEngine,
    openSegmentEncoder: audio.openSegmentEncoder,
    joinSegments: audio.joinSegments,
  };
  /** The item's file names under `prefix`, sorted. */
  const files = async (prefix = "") =>
    (await storage.list(`shelf/${item.id}/${prefix}`)).map((f) => f.path.slice(`shelf/${item.id}/`.length)).sort();
  return { shelf, item, deps, job: { id: item.id, deps }, audio, engineCalls: runEngine.calls, modelCalls, files };
}

test("a book becomes ready with one M4A for each chapter", async () => {
  const { job, shelf, item, files } = await setup();
  assert.equal(await convertBook(job), "ready");
  assert.equal(chapterFile(0), "chapter-001.m4a");
  assert.equal(segmentFile(0, 0), "parts/001/0001.bin");
  assert.deepEqual(await files(), ["book.json", "chapter-001.m4a", "chapter-002.m4a", "meta.json"]);
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "ready");
  assert.deepEqual(stored.chapters.map((c) => [c.state, c.done, c.segments, c.seconds]), [["ready", 3, 3, 3], ["ready", 2, 2, 2]]);
  assert.equal(stored.seconds, 5);
});

test("a Japanese book plans its runs with its own characters a second", async () => {
  const text = Array(4).fill(SAMPLES.ja).join("");
  const { job, deps, engineCalls } = await setup({ chapters: [text], language: "ja" });
  assert.equal(await convertBook({ ...job, deps: { ...deps, speedFor: () => 1 } }), "ready");
  const chunks = splitIntoChunks(text, { maxChars: chunkCharsFor(entry, "ja"), locale: "ja" });
  assert.equal(engineCalls.length, planRuns(chunks, { speed: 1, charsPerSecond: charsPerSecond("ja") }).length);
  assert.ok(engineCalls.length > planRuns(chunks, { speed: 1, charsPerSecond: 16 }).length);
});

test("the engine gets the catalogue arguments and each chapter's chunks", async () => {
  const { job, engineCalls } = await setup();
  await convertBook(job);
  const chunksOf = (text) => splitIntoChunks(text, { maxChars: chunkCharsFor(entry, "en"), locale: "en" });
  assert.deepEqual(engineCalls.slice(0, 3).flatMap((c) => c.lines), chunksOf(TWO_CHAPTERS[0]));
  assert.deepEqual(engineCalls.slice(3).flatMap((c) => c.lines), chunksOf(TWO_CHAPTERS[1]));
  for (const call of engineCalls) {
    assert.deepEqual(call.args, engineArgs(entry, { language: "en", voice: "M1" }));
    assert.equal(call.engineUrl, engineUrlFor(entry));
    assert.deepEqual(call.env, {});
    assert.equal(call.files, MODEL_FILES);
  }
});

test("silence goes between chunks and at the end of each chapter", async () => {
  const { job, shelf, item } = await setup({ chapters: ["A.\n\nBb."] });
  await convertBook(job);
  assert.equal(entry.sampleRate, 44100);
  assert.equal(GAP_SECONDS, 0.15);
  assert.equal(CHAPTER_END_SECONDS, 1);
  assert.deepEqual(await jsonOf(await shelf.readFile(item.id, chapterFile(0))),
    [["wav:2"], ["silence:6615", "wav:3", "silence:44100"]]);
});

test("each run saves a segment and its checkpoint", async () => {
  const { job, shelf, item, files } = await setup({ chapters: ["A.\n\nBb."] });
  const seen = [];
  const betweenRuns = async () => {
    const { done, segments, state } = (await shelf.get(item.id)).chapters[0];
    seen.push({ done, segments, state, parts: await files("parts/") });
    return "go";
  };
  assert.equal(await convertBook({ ...job, betweenRuns }), "ready");
  assert.deepEqual(seen, [
    { done: 0, segments: 0, state: "converting", parts: [] },
    { done: 1, segments: 1, state: "converting", parts: ["parts/001/0001.bin"] },
  ]);
});

test("a resumed book goes on from its checkpoint", async () => {
  const { job, shelf, item, engineCalls, audio } = await setup({ chapters: ["A.\n\nBb.\n\nCcc."] });
  await shelf.saveFile(item.id, segmentFile(0, 0), segmentBytes(["old 1"]));
  await shelf.saveFile(item.id, segmentFile(0, 1), segmentBytes(["old 2"]));
  await shelf.updateChapter(item.id, 0, { done: 2, segments: 2 });
  assert.equal(await convertBook(job), "ready");
  assert.deepEqual(engineCalls.map((c) => c.lines), [["Ccc."]]);
  assert.deepEqual(audio.joins.map((j) => j.segments), [[["old 1"], ["old 2"], ["silence:6615", "wav:4", "silence:44100"]]]);
});

test("a segment saved without its checkpoint is made again", async () => {
  const { job, shelf, item, engineCalls, audio } = await setup({ chapters: ["A.\n\nBb.\n\nCcc."] });
  await shelf.saveFile(item.id, segmentFile(0, 0), segmentBytes(["old 1"]));
  await shelf.saveFile(item.id, segmentFile(0, 1), segmentBytes(["stale 2"]));
  await shelf.updateChapter(item.id, 0, { done: 1, segments: 1 });
  assert.equal(await convertBook(job), "ready");
  assert.deepEqual(engineCalls.map((c) => c.lines), [["Bb."], ["Ccc."]]);
  assert.deepEqual(audio.joins.map((j) => j.segments),
    [[["old 1"], ["silence:6615", "wav:3"], ["silence:6615", "wav:4", "silence:44100"]]]);
  assert.equal((await shelf.get(item.id)).chapters[0].segments, 3);
});

test("a checkpoint made at another chunk size starts the chapter again", async () => {
  const text = "A. Bb. Ccc. Dddd. Eeeee. Ffffff.";
  const sized = (chunkChars) => ({ ...entry, chunkChars, chunkCharsByLanguage: {} });
  const { job, deps, shelf, item, engineCalls, audio } = await setup({ chapters: [text] });
  // Before a site update: one chunk for each sentence; paused after two runs.
  let boundaries = 0;
  const before = { ...deps, entryFor: () => sized(3) };
  assert.equal(await convertBook({ ...job, deps: before, betweenRuns: async () => (++boundaries === 3 ? "pause" : "go") }), "paused");
  assert.deepEqual(engineCalls.flatMap((c) => c.lines), ["A.", "Bb."]);
  // After it: larger chunks. Continue speaks every chunk once, in order, and the old parts are not used.
  const chunks = splitIntoChunks(text, { maxChars: 7, locale: "en" });
  assert.deepEqual(chunks, ["A. Bb.", "Ccc.", "Dddd.", "Eeeee.", "Ffffff."]);
  assert.equal(await convertBook({ ...job, deps: { ...deps, entryFor: () => sized(7) } }), "ready");
  assert.deepEqual(engineCalls.slice(2).flatMap((c) => c.lines), chunks);
  const spoken = audio.joins[0].segments.flat().filter((push) => push.startsWith("wav:"));
  assert.deepEqual(spoken, chunks.map((chunk) => `wav:${chunk.length}`));
  const chapter = (await shelf.get(item.id)).chapters[0];
  assert.deepEqual([chapter.chunks, chapter.done, chapter.segments], [5, 5, 5]);
});

test("a chapter whose runs are done but has no file is joined", async () => {
  const { job, shelf, item, engineCalls, audio, files } = await setup({ chapters: ["A.\n\nBb."] });
  await shelf.saveFile(item.id, segmentFile(0, 0), segmentBytes(["wav:2"]));
  await shelf.saveFile(item.id, segmentFile(0, 1), segmentBytes(["silence:6615", "wav:3", "silence:44100"]));
  // The join reads only the segments the checkpoint counts.
  await shelf.saveFile(item.id, segmentFile(0, 2), segmentBytes(["stale 3"]));
  await shelf.updateChapter(item.id, 0, { done: 2, segments: 2, state: "converting" });
  let boundaries = 0;
  assert.equal(await convertBook({ ...job, betweenRuns: async () => { boundaries++; return "go"; } }), "ready");
  assert.equal(engineCalls.length, 0);
  assert.equal(boundaries, 0);
  assert.deepEqual(audio.log, []);
  assert.equal(audio.joins.length, 1);
  assert.deepEqual(audio.joins[0], {
    sampleRate: 44100, title: "Chapter 1", segments: [["wav:2"], ["silence:6615", "wav:3", "silence:44100"]],
  });
  const chapter = (await shelf.get(item.id)).chapters[0];
  assert.deepEqual([chapter.state, chapter.seconds], ["ready", 2]);
  assert.deepEqual(await files(), ["book.json", "chapter-001.m4a", "meta.json"]);
});

test("a pause at a run boundary keeps the work", async () => {
  const { job, shelf, item, engineCalls, audio, files } = await setup();
  let boundaries = 0;
  const betweenRuns = async () => (++boundaries === 2 ? "pause" : "go");
  assert.equal(await convertBook({ ...job, betweenRuns }), "paused");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "paused");
  assert.deepEqual(stored.chapters.map(({ state, done, segments }) => ({ state, done, segments })), [
    { state: "waiting", done: 1, segments: 1 },
    { state: "waiting", done: 0, segments: 0 },
  ]);
  assert.equal(engineCalls.length, 1);
  assert.deepEqual(audio.log, ["open", "finish"]);
  assert.deepEqual(await files("parts/"), ["parts/001/0001.bin"]);
});

test("an engine failure fails that chapter and the next chapter goes on", async (t) => {
  t.mock.method(console, "error", () => {});
  const { job, shelf, item, audio, files } = await setup({ failAtCall: 1 });
  assert.equal(await convertBook(job), "failed");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "failed");
  assert.deepEqual(stored.chapters.map((c) => c.state), ["failed", "ready"]);
  assert.deepEqual(audio.log.slice(0, 2), ["open", "close"]);
  assert.deepEqual(await files(), ["book.json", "chapter-002.m4a", "meta.json"]);
});

test("a failed chapter keeps the reason, and a new try drops it", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { job, shelf, item } = await setup({ chapters: ["A.", "Bb."], failAtCall: 1 });
  assert.equal(await convertBook(job), "failed");
  const failed = (await shelf.get(item.id)).chapters[0];
  assert.equal(failed.state, "failed");
  assert.equal(failed.error, "device lost\nerror: device lost");
  assert.equal(logged.mock.callCount(), 1);
  const [error, tail] = logged.mock.calls[0].arguments;
  assert.deepEqual([error.message, tail], ["device lost", FAKE_LOG_TAIL]);

  await shelf.updateChapter(item.id, 0, { state: "waiting" });
  assert.equal(await convertBook(job), "ready");
  assert.ok(!("error" in (await shelf.get(item.id)).chapters[0]));
});

test("an error that is neither the engine's nor an abort stops the book, keeps the checkpoint, and a new run goes on", async () => {
  let failing = true;
  const bug = new TypeError("the encoder worker went away");
  const onCall = (_, call) => { if (failing && call === 2) throw bug; };
  const { job, shelf, item, engineCalls, audio, files } = await setup({ chapters: ["A.\n\nBb.\n\nCcc."], onCall });
  await assert.rejects(convertBook(job), (e) => e === bug);
  assert.deepEqual(audio.log, ["open", "finish", "open", "close"]);
  const stopped = (await shelf.get(item.id)).chapters[0];
  assert.deepEqual([stopped.state, stopped.done, stopped.segments, "error" in stopped], ["converting", 1, 1, false]);
  assert.deepEqual(await files("parts/"), [segmentFile(0, 0)]);

  failing = false;
  assert.equal(await convertBook(job), "ready");
  assert.deepEqual(engineCalls.map((c) => c.lines), [["A."], ["Bb."], ["Bb."], ["Ccc."]]);
  assert.equal((await shelf.get(item.id)).state, "ready");
});

test("an engine that never starts pauses the book once", async () => {
  const { job, shelf, item, engineCalls } = await setup({ failAtCall: 1, started: false });
  await assert.rejects(convertBook(job), (e) =>
    e.name === "EngineStartError" && e.message === "the voice engine could not start" && e.cause?.started === false);
  assert.equal(engineCalls.length, 1);
  const stored = await shelf.get(item.id);
  assert.ok(stored.chapters.every((c) => c.state !== "failed" && !("error" in c)), JSON.stringify(stored.chapters));
});

const chapterStates = async (shelf, id) => (await shelf.get(id)).chapters.map((c) => c.state);

test("two chapters that fail with the same error pause the book once", async (t) => {
  t.mock.method(console, "error", () => {});
  const { job, shelf, item, engineCalls } = await setup({
    chapters: ["A.", "Bb.", "Ccc."],
    onCall: () => { throw new EngineRunError("out of memory", 1, ["oom"], true); },
  });
  await assert.rejects(convertBook(job), (e) => e.name === "EngineRepeatError" && e.cause.message === "out of memory");
  assert.equal(engineCalls.length, 2);
  const { chapters } = await shelf.get(item.id);
  assert.deepEqual(chapters.map((c) => c.state), ["waiting", "waiting", "waiting"]);
  assert.ok(chapters.every((c) => !("error" in c)), JSON.stringify(chapters));
});

test("different errors fail chapter by chapter", async (t) => {
  t.mock.method(console, "error", () => {});
  const { job, shelf, item } = await setup({
    chapters: ["A.", "Bb.", "Ccc."],
    onCall: (_, call) => { throw new EngineRunError(`error ${call}`, 1, [], true); },
  });
  assert.equal(await convertBook(job), "failed");
  assert.deepEqual(await chapterStates(shelf, item.id), ["failed", "failed", "failed"]);
});

test("a ready chapter between two failures counts again", async (t) => {
  t.mock.method(console, "error", () => {});
  const { job, shelf, item } = await setup({
    chapters: ["A.", "Bb.", "Ccc."],
    onCall: (_, call) => { if (call !== 2) throw new EngineRunError("out of memory", 1, [], true); },
  });
  assert.equal(await convertBook(job), "failed");
  assert.deepEqual(await chapterStates(shelf, item.id), ["failed", "ready", "failed"]);
});

test("ready and failed chapters are skipped", async () => {
  const { job, shelf, item, engineCalls } = await setup({ chapters: ["A.", "Bb.", "Ccc."] });
  await shelf.updateChapter(item.id, 0, { state: "ready", done: 1, seconds: 1 });
  await shelf.updateChapter(item.id, 1, { state: "failed" });
  assert.equal(await convertBook(job), "failed");
  assert.deepEqual(engineCalls.flatMap((c) => c.lines), ["Ccc."]);
  assert.deepEqual((await shelf.get(item.id)).chapters.map((c) => c.state), ["ready", "failed", "ready"]);
});

test("a language the voice cannot speak is refused before any work", async () => {
  const { job, shelf, item, engineCalls, modelCalls } = await setup({ language: "mr" });
  await assert.rejects(convertBook(job), { name: "BookError", code: "language" });
  assert.equal(modelCalls.length, 0);
  assert.equal(engineCalls.length, 0);
  assert.deepEqual(await shelf.get(item.id), item);
});

test("a model that left the catalogue says the voice is gone, before any work", async () => {
  const { job, deps, modelCalls, engineCalls } = await setup();
  deps.entryFor = () => undefined;
  await assert.rejects(convertBook(job), { name: "VoiceError", code: "gone" });
  assert.equal(modelCalls.length, 0);
  assert.equal(engineCalls.length, 0);
});

test("an abort stops at once and closes the segment encoder", async () => {
  const during = new AbortController();
  const run = await setup({ onCall: () => during.abort() });
  await assert.rejects(convertBook({ ...run.job, signal: during.signal }), { name: "AbortError" });
  assert.equal(run.engineCalls.length, 1);
  assert.deepEqual(run.audio.log, ["open", "close"]);

  const atBoundary = new AbortController();
  const next = await setup();
  const betweenRuns = async () => { atBoundary.abort(); return "go"; };
  await assert.rejects(convertBook({ ...next.job, signal: atBoundary.signal, betweenRuns }), { name: "AbortError" });
  assert.deepEqual(next.audio.log, []);

  const download = await setup();
  const stopped = async () => { throw new ModelStoreError("aborted", "download aborted"); };
  await assert.rejects(convertBook({ ...download.job, deps: { ...download.deps, ensureModel: stopped } }), { name: "AbortError" });
});

test("progress: the model, the chunks and the percent", async () => {
  const { job } = await setup();
  const events = [];
  await convertBook({ ...job, onProgress: (e) => events.push(e) });
  assert.deepEqual(events[0], { phase: "model", loadedBytes: 105, totalBytes: 110 });
  const speech = events.filter((e) => e.phase === "speech");
  assert.deepEqual(speech.map((e) => [e.chapter, e.doneChunks, e.totalChunks, e.percent]), [
    [0, 0, 3, 0], [0, 1, 3, 20], [0, 2, 3, 40], [0, 3, 3, 60],
    [1, 0, 2, 60], [1, 1, 2, 80], [1, 2, 2, 100],
  ]);
  assert.deepEqual(events.filter((e) => e.phase === "chapter"), [{ phase: "chapter", chapter: 0 }, { phase: "chapter", chapter: 1 }]);
  const firstOfChapter1 = events.findIndex((e) => e.phase === "speech" && e.chapter === 1);
  assert.ok(events.findIndex((e) => e.phase === "chapter") < firstOfChapter1);
});

test("bookPercent counts done chunks and ready chapters", () => {
  assert.equal(bookPercent({ chapters: [
    { chunks: 4, done: 0, state: "ready" }, { chunks: 6, done: 3, state: "converting" }, { chunks: 10, done: 0, state: "waiting" },
  ] }), 35);
  assert.equal(bookPercent({ chapters: [] }), 0);
  assert.equal(bookPercent({ chapters: [{ chunks: 0, done: 0, state: "waiting" }] }), 0);
});

test("chunkCounts uses the model's chunk size and the language", () => {
  const text = "これは日本語の文です。".repeat(20);
  assert.equal(chunkCharsFor(entry, "ja"), 120);
  const counts = chunkCounts({ chapters: [{ text }, { text: "One. Two." }], entry, language: "ja" });
  assert.deepEqual(counts, [splitIntoChunks(text, { maxChars: 120, locale: "ja" }).length, 1]);
  assert.ok(counts[0] > splitIntoChunks(text, { maxChars: 300, locale: "ja" }).length);
});

test("a book with a voice that has a file mounts it in every run", async () => {
  const pocket = findModel(catalogue, "pocket-tts-fr-q8");
  const { shelf, deps, engineCalls } = await setup();
  const book = { title: "B", author: "A", language: null, cover: null, chapters: [{ title: "C", text: "A.\n\nBb." }] };
  const item = await shelf.addBook({
    book, language: "fr", modelId: pocket.id, voice: "alba", chunkCounts: chunkCounts({ chapters: book.chapters, entry: pocket, language: "fr" }),
  });
  const voices = [];
  const files = [{ mount: "/model.gguf", blob: new Blob([]) }, { mount: "/alba.safetensors", blob: new Blob([]) }];
  const own = {
    ...deps,
    entryFor: (id) => (id === pocket.id ? { ...pocket, referenceSpeed: 0.001, sampleRate: entry.sampleRate } : undefined),
    async ensureModel(_entry, options) { voices.push(options.voice); return files; },
  };
  const before = engineCalls.length;
  assert.equal(await convertBook({ id: item.id, deps: own }), "ready");
  assert.deepEqual(voices, ["alba"]);
  const calls = engineCalls.slice(before);
  assert.ok(calls.length >= 2);
  for (const call of calls) assert.deepEqual(call.files.map((f) => f.mount), ["/model.gguf", "/alba.safetensors"]);
});

test("recordSpeed gets each chapter's audio and work, and speedFor plans the runs", async () => {
  // The engine reports 250 ms for each line; the page waits only about 5 ms for each run.
  const { deps, shelf, item, engineCalls } = await setup({ wallMs: () => 250 });
  const base = deps.runEngine;
  deps.runEngine = Object.assign(async (o) => { await new Promise((r) => setTimeout(r, 5)); return base(o); }, { calls: base.calls });
  const recorded = [];
  const asked = [];
  deps.speedFor = (model) => { asked.push(model.id); return 1000; };
  deps.recordSpeed = (id, measure) => recorded.push([id, measure]);
  assert.equal(await convertBook({ id: item.id, deps }), "ready");
  // entry.referenceSpeed is 0.001 (a run for each chunk); speedFor makes one run for each chapter.
  assert.equal(engineCalls.length, 2);
  assert.ok(asked.length > 0 && asked.every((id) => id === entry.id));
  // workSeconds is the sum of the engine's wallMs, not the page's wall clock.
  assert.deepEqual(recorded, [[entry.id, { audioSeconds: 3, workSeconds: 0.75 }], [entry.id, { audioSeconds: 2, workSeconds: 0.5 }]]);
  assert.equal((await shelf.get(item.id)).state, "ready");
});

test("recordSpeed skips a chapter unless every line of its runs reported its work time", async () => {
  // A run for each chunk: chapter 1 is runs 0 to 2, chapter 2 is runs 3 and 4; run 2 reports no time.
  const { deps, item } = await setup({ wallMs: (run) => (run === 2 ? NaN : 400) });
  const recorded = [];
  deps.recordSpeed = (id, measure) => recorded.push(measure.workSeconds);
  await convertBook({ id: item.id, deps });
  assert.deepEqual(recorded, [0.8]);
});

test("chunk counts read code as words", () => {
  const chapters = [{ text: markListing(["a = 1", "b = 2"]) }];
  assert.deepEqual(chunkCounts({ chapters, entry: { ...entry, maxChars: 300 }, language: "en" }), [1]);
});

test("a very long code line is cut into chunks", () => {
  const text = markListing(["a+".repeat(1000)]);
  const max = chunkCharsFor(entry, "en");
  const counts = chunkCounts({ chapters: [{ text }], entry, language: "en" });
  assert.ok(counts[0] > 1);
  const chunks = splitIntoChunks(speechText(text, "en"), { maxChars: max, locale: "en" });
  assert.ok(chunks.every((c) => c.length <= max));
});

test("the engine reads a listing as words, with no marker", async () => {
  const chapter = `A short intro.\n\n${markListing(["val total = sum(items)", "println(total)"])}`;
  const { job, engineCalls } = await setup({ chapters: [chapter] });
  assert.equal(await convertBook(job), "ready");
  const lines = engineCalls.flatMap((c) => c.lines);
  assert.ok(lines.some((l) => l.includes("open paren")), lines.join(" | "));
  assert.ok(lines.every((l) => !/[\uE000-\uE007]/.test(l)), lines.join(" | "));
  assert.deepEqual(chunkCounts({ chapters: [{ text: chapter }], entry, language: "en" }), [lines.length]);
});
