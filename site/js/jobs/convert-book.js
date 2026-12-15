// One book from start to end: the model, the speech runs of each chapter with a checkpoint after every run,
// and one M4A for each chapter on the shelf. An interruption loses at most the run in work.
import { supportsLanguage, chunkCharsFor, charsPerSecond } from "../catalogue/catalogue.js";
import { splitIntoChunks } from "../text/chunker.js";
import { speechText } from "../text/speech-text.js";
import { planRuns } from "../engine/run-plan.js";
import { EngineRunError, EngineStartError, EngineRepeatError } from "../engine/run-controller.js";
import { engineUrlFor } from "../config.js";
import { wavSeconds } from "../audio/wav.js";
import { BookError } from "../books/book.js";
import { GAP_SECONDS, loadModel, throwIfAborted, knownWorkMs, isAbort } from "../text/narration.js";
import { voiceRun } from "../voices/voice-options.js";
import { VoiceError } from "../voices/voice-store.js";

/** Silence at the end of each chapter, so the M4B pauses between chapters. */
export const CHAPTER_END_SECONDS = 1;

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {{ phase: "model", loadedBytes: number, totalBytes: number }
 *   | { phase: "speech", chapter: number, doneChunks: number, totalChunks: number, percent: number }
 *   | { phase: "chapter", chapter: number }} BookProgress
 *   `doneChunks` and `totalChunks` count the chapter's chunks; `percent` is the book's.
 * @typedef {{
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   entryFor: (modelId: string) => ModelEntry,
 *   ensureModel: (entry: ModelEntry, options: { voice?: string, onProgress?: Function, signal?: AbortSignal }) => Promise<{ mount: string, blob: Blob }[]>,
 *   runEngine: typeof import("../engine/engine-client.js").runEngine,
 *   openSegmentEncoder: typeof import("../audio/encoder-client.js").openSegmentEncoder,
 *   joinSegments: typeof import("../audio/encoder-client.js").joinSegments,
 *   speedFor?: (entry: ModelEntry) => number,
 *   voiceStore?: ReturnType<typeof import("../voices/voice-store.js").createVoiceStore>,
 *   recordSpeed?: (modelId: string, measure: { audioSeconds: number, workSeconds: number }) => void,
 * }} BookDeps
 */

const number = (index, width) => String(index + 1).padStart(width, "0");
const partsFolder = (chapter) => `parts/${number(chapter, 3)}/`;

/** @param {number} index from 0 @returns {string} `chapter-001.m4a` for 0 */
export const chapterFile = (index) => `chapter-${number(index, 3)}.m4a`;

/** @param {number} chapter from 0 @param {number} segment from 0 @returns {string} `parts/001/0001.bin` for (0, 0) */
export const segmentFile = (chapter, segment) => `${partsFolder(chapter)}${number(segment, 4)}.bin`;

const chunksOf = (text, entry, language) =>
  splitIntoChunks(speechText(text, language), { maxChars: chunkCharsFor(entry, language), locale: language });

/**
 * @param {{ chapters: { text: string }[], entry: ModelEntry, language: string }} input
 * @returns {number[]} the number of chunks of each chapter
 */
export const chunkCounts = ({ chapters, entry, language }) => chapters.map(({ text }) => chunksOf(text, entry, language).length);

/**
 * The share of the book's chunks that are done; a ready chapter counts all its chunks.
 * @param {{ chapters: { chunks: number, done: number, state: string }[] }} item a stored item, or one with live counts
 * @returns {number} 0 to 100, rounded down
 */
export function bookPercent(item) {
  let done = 0;
  let chunks = 0;
  for (const chapter of item.chapters) {
    chunks += chapter.chunks;
    done += chapter.state === "ready" ? chapter.chunks : chapter.done;
  }
  return chunks > 0 ? Math.floor((100 * done) / chunks) : 0;
}

const withDone = (item, index, done) => ({ chapters: item.chapters.map((c, i) => (i === index ? { ...c, done } : c)) });

/** A failed chapter's reason: the engine's message and its last log line. */
const reasonOf = (error) => [error.message, error.logTail?.at(-1)].filter(Boolean).join("\n");

/**
 * Converts the chapters that are not ready and not failed, in order. A checkpoint (`done`, `segments`) is saved
 * after every run; a segment file beyond the checkpoint is made again. An abort rejects with an AbortError; an
 * engine that could not start rejects with an EngineStartError, and no chapter is marked failed.
 * `pauseSignal` stops the model download and pauses the book; once speech runs, a pause waits for `betweenRuns`.
 * @param {{ id: string, deps: BookDeps, signal?: AbortSignal, pauseSignal?: AbortSignal,
 *   betweenRuns?: () => Promise<"go" | "pause">, onProgress?: (progress: BookProgress) => void }} options
 * @returns {Promise<"ready" | "failed" | "paused">}
 */
export async function convertBook({ id, deps, signal, pauseSignal, betweenRuns = async () => "go", onProgress }) {
  const { shelf } = deps;
  let item = await shelf.get(id);
  if (!item) throw new Error(`no such book: ${id}`);
  const { language, voice } = item;
  const entry = deps.entryFor(item.modelId);
  if (!entry) throw new VoiceError("gone", `No such model: ${item.modelId}`);
  if (!supportsLanguage(entry, language)) throw new BookError("language", `${entry.id} cannot speak ${language}`);

  let loaded;
  try {
    const stops = [signal, pauseSignal].filter(Boolean);
    loaded = await loadModel({ deps, entry, voice, signal: stops.length > 0 ? AbortSignal.any(stops) : undefined, onProgress });
  } catch (e) {
    // The stored part of the download stays; Continue goes on from there.
    if (!isAbort(e) || signal?.aborted || !pauseSignal?.aborted) throw e;
    await shelf.update(id, { state: "paused" });
    return "paused";
  }
  const { files, args } = await voiceRun({ entry, language, voiceId: voice, files: loaded, voiceStore: deps.voiceStore });

  const texts = await shelf.readBookText(id);
  const { sampleRate } = entry;
  const speed = deps.speedFor?.(entry) ?? entry.referenceSpeed;
  const gap = Math.round(GAP_SECONDS * sampleRate);

  /** The last chapter of this run that failed in the engine, with the engine's message. */
  let lastFailed = null;

  /** @returns {Promise<"ready" | "failed" | "paused">} */
  async function convertChapter(c) {
    const chunks = chunksOf(texts[c].text, entry, language);
    const stored = item.chapters[c];
    // Work done at another chunk size does not match these chunks: the chapter starts again.
    const restart = stored.chunks !== chunks.length && stored.done > 0 ? { done: 0, segments: 0 } : {};
    // A new try drops the reason of an earlier failure.
    item = await shelf.updateChapter(id, c, { chunks: chunks.length, state: "converting", error: undefined, ...restart });
    let { done, segments } = item.chapters[c];
    const speech = (doneChunks) => onProgress?.({
      phase: "speech", chapter: c, doneChunks, totalChunks: chunks.length, percent: bookPercent(withDone(item, c, doneChunks)),
    });
    speech(done);

    let audioSeconds = 0;
    /** @type {number | null} null once a line of the chapter has reported no time */
    let workSeconds = 0;
    for (const lines of planRuns(chunks.slice(done), { speed, charsPerSecond: charsPerSecond(language) })) {
      if ((await betweenRuns()) === "pause") {
        await shelf.update(id, (latest) => ({
          state: "paused",
          chapters: latest.chapters.map((chapter, i) => (i === c ? { ...chapter, state: "waiting" } : chapter)),
        }));
        return "paused";
      }
      throwIfAborted(signal);

      const first = done; // the engine counts the lines of each run from 0
      const encoder = deps.openSegmentEncoder({ sampleRate, signal });
      let bytes;
      try {
        const { wallMs } = await deps.runEngine({
          engineUrl: engineUrlFor(entry), files, env: entry.env ?? {}, args, lines, signal,
          onLine: ({ index, wav }) => {
            const at = first + index;
            if (at > 0) encoder.pushSilence(gap);
            audioSeconds += wavSeconds(wav); // before pushWav moves the buffer to the encoder
            encoder.pushWav(wav);
            if (at === chunks.length - 1) encoder.pushSilence(CHAPTER_END_SECONDS * sampleRate);
            speech(at + 1);
          },
        });
        const workMs = knownWorkMs(wallMs);
        workSeconds = workSeconds === null || workMs === null ? null : workSeconds + workMs / 1000;
        bytes = await encoder.finish();
      } catch (e) {
        encoder.close();
        throwIfAborted(signal);
        if (!(e instanceof EngineRunError)) throw e;
        // An engine that never started would fail every chapter alike: the book stops once instead.
        if (!e.started) throw new EngineStartError({ cause: e });
        console.error(e, e.logTail);
        if (lastFailed?.message === e.message) {
          // The same message in two chapters: the engine is at fault, so both chapters wait and the book pauses.
          await shelf.updateChapter(id, lastFailed.chapter, { state: "waiting", error: undefined });
          await shelf.updateChapter(id, c, { state: "waiting" });
          throw new EngineRepeatError({ cause: e });
        }
        lastFailed = { chapter: c, message: e.message };
        item = await shelf.updateChapter(id, c, { state: "failed", error: reasonOf(e) });
        return "failed";
      }
      // A crash between these two writes leaves a segment beyond the checkpoint: that run is made again.
      await shelf.saveFile(id, segmentFile(c, segments), bytes);
      item = await shelf.updateChapter(id, c, { done: done + lines.length, segments: segments + 1 });
      ({ done, segments } = item.chapters[c]);
    }

    const parts = [];
    for (let k = 0; k < segments; k++) parts.push(await shelf.readFile(id, segmentFile(c, k)));
    const { m4a, seconds } = await deps.joinSegments({ segments: parts, sampleRate, title: item.chapters[c].title, signal });
    await shelf.saveFile(id, chapterFile(c), m4a);
    item = await shelf.updateChapter(id, c, { state: "ready", seconds });
    if (workSeconds !== null) deps.recordSpeed?.(entry.id, { audioSeconds, workSeconds });
    await shelf.removeFiles(id, partsFolder(c));
    onProgress?.({ phase: "chapter", chapter: c });
    lastFailed = null;
    return "ready";
  }

  for (let c = 0; c < item.chapters.length; c++) {
    const { state } = item.chapters[c];
    if (state === "ready" || state === "failed") continue;
    if ((await convertChapter(c)) === "paused") return "paused";
  }

  item = await shelf.update(id, (latest) =>
    latest.chapters.every((c) => c.state === "ready")
      ? { state: "ready", seconds: latest.chapters.reduce((sum, c) => sum + c.seconds, 0) }
      : { state: "failed" });
  if (item.state !== "ready") return "failed";
  await shelf.removeFiles(id, "parts/");
  return "ready";
}
