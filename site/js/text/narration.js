// One text narration from start to end: checks, model, speech runs, audio files on the shelf.
import { supportsLanguage, chunkCharsFor, filesFor } from "../catalogue/catalogue.js";
import { splitIntoChunks } from "./chunker.js";
import { planRuns } from "../engine/run-plan.js";
import { parseWav, encodeWav, concatPcm, wavSeconds } from "../audio/wav.js";
import { engineUrlFor } from "../config.js";
import { ModelStoreError } from "../store/model-store.js";
import { voiceRun } from "../voices/voice-options.js";

export const TEXT_MAX_CHARS = 20000;
export const GAP_SECONDS = 0.15;

export class NarrationError extends Error {
  /** @param {"empty" | "too-long" | "language" | "space" | "format"} code @param {string} message ("space" comes from app.js) */
  constructor(code, message) {
    super(message);
    this.name = "NarrationError";
    this.code = code;
  }
}

/**
 * Bytes of free storage a conversion needs. A download needs about twice the model for a while
 * (Chrome commits OPFS writes through a copy); the output is the WAV at 16 characters per second
 * (planRuns' default), mono 16-bit, plus a quarter for the M4A and the metadata.
 * @param {{ textLength: number, entry: ModelEntry, voice?: string, modelStored: boolean }} input
 * @returns {{ model: number, output: number }}
 */
export function spaceNeeded({ textLength, entry, voice, modelStored }) {
  return {
    model: modelStored ? 0 : 2 * filesFor(entry, voice).reduce((sum, f) => sum + f.bytes, 0),
    output: Math.ceil(1.25 * (textLength / 16) * entry.sampleRate * 2),
  };
}

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {{ phase: "model" | "voice" | "speech" | "file", loadedBytes?: number, totalBytes?: number,
 *   doneChunks?: number, totalChunks?: number }} NarrationProgress
 * @typedef {{
 *   ensureModel: (entry: ModelEntry, options: { voice?: string, onProgress?: Function, signal?: AbortSignal }) => Promise<{ mount: string, blob: Blob }[]>,
 *   runEngine: (options: object) => Promise<{ wallMs: number[] }>,
 *   encodeM4a: (input: { sampleRate: number, pcm: Int16Array, title?: string, signal?: AbortSignal }) => Promise<{ m4a: Uint8Array, seconds: number }>,
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   voiceStore?: ReturnType<typeof import("../voices/voice-store.js").createVoiceStore>,
 *   prepareVoice?: ReturnType<typeof import("../voices/voice-options.js").createPrepareVoice>,
 * }} NarrationDeps
 */

export const abortError = () => new DOMException("Aborted", "AbortError");
/** An AbortError, or a model download that was stopped. */
export const isAbort = (e) => e?.name === "AbortError" || (e instanceof ModelStoreError && e.code === "aborted");

export function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

/**
 * The engine's own synthesis time: the sum of the known `wallMs` of its lines, without the worker start,
 * the wasm init and the model copy.
 * @param {number[]} wallMs @returns {number} milliseconds
 */
export const knownWorkMs = (wallMs) => wallMs.filter(Number.isFinite).reduce((sum, ms) => sum + ms, 0);

/**
 * Gets the model's files, for narrations and books. The progress counts all files of the model;
 * a stopped download rejects with an AbortError.
 * @param {{ deps: { ensureModel: NarrationDeps["ensureModel"] }, entry: ModelEntry, voice?: string, signal?: AbortSignal,
 *   onProgress?: (progress: { phase: "model", loadedBytes: number, totalBytes: number }) => void }} input
 * @returns {Promise<{ mount: string, blob: Blob }[]>}
 */
export async function loadModel({ deps, entry, voice, signal, onProgress }) {
  let files;
  try {
    files = await deps.ensureModel(entry, {
      voice,
      onProgress: ({ entryLoadedBytes, entryTotalBytes }) =>
        onProgress?.({ phase: "model", loadedBytes: entryLoadedBytes, totalBytes: entryTotalBytes }),
      signal,
    });
  } catch (e) {
    throw isAbort(e) ? abortError() : e;
  }
  throwIfAborted(signal);
  return files;
}

/**
 * The checks of a text before any work.
 * @param {{ text: string, entry: ModelEntry, language: string }} input
 * @throws {NarrationError} "empty", "too-long" or "language"
 */
export function checkText({ text, entry, language }) {
  if (text.trim() === "") throw new NarrationError("empty", "the text is empty");
  if (text.length > TEXT_MAX_CHARS) throw new NarrationError("too-long", `the text is longer than ${TEXT_MAX_CHARS} characters`);
  if (!supportsLanguage(entry, language)) throw new NarrationError("language", `${entry.id} cannot speak ${language}`);
}

/**
 * The speech of a text: its runs through the engine, the parts joined with the gaps. `onProgress` gets the speech phase.
 * @param {{ text: string, entry: ModelEntry, language: string, speed: number, files: { mount: string, blob: Blob }[], args: string[],
 *   runEngine: NarrationDeps["runEngine"], onProgress?: (progress: NarrationProgress) => void, signal?: AbortSignal }} options
 * @returns {Promise<{ sampleRate: number, channels: number, pcm: Int16Array, seconds: number, workMs: number[] }>}
 */
async function speak({ text, entry, language, speed, files, args, runEngine, onProgress, signal }) {
  const chunks = splitIntoChunks(text, { maxChars: chunkCharsFor(entry, language), locale: language });
  const runs = planRuns(chunks, { speed });
  /** @type {Int16Array[]} in the order of the chunks */
  const parts = new Array(chunks.length);
  let format = null;
  let doneChunks = 0;
  const workMs = [];
  let speechSeconds = 0;
  onProgress?.({ phase: "speech", doneChunks, totalChunks: chunks.length });

  let offset = 0;
  for (const lines of runs) {
    const first = offset; // the engine counts the lines of each run from 0
    const result = await runEngine({
      engineUrl: engineUrlFor(entry), files, env: entry.env ?? {}, args, lines, signal,
      onLine: ({ index, wav }) => {
        speechSeconds += wavSeconds(wav);
        const { sampleRate, channels, pcm } = parseWav(wav);
        format = { sampleRate, channels };
        parts[first + index] = pcm;
        doneChunks++;
        onProgress?.({ phase: "speech", doneChunks, totalChunks: chunks.length });
      },
    });
    workMs.push(...result.wallMs);
    offset += lines.length;
    throwIfAborted(signal);
  }

  const { sampleRate, channels } = format;
  if (channels !== 1) throw new NarrationError("format", `the engine made ${channels} channels, not 1`);
  const pcm = concatPcm(parts, Math.round(GAP_SECONDS * sampleRate) * channels);
  parts.length = 0;
  return { sampleRate, channels, pcm, seconds: pcm.length / channels / sampleRate, speechSeconds, workMs };
}

/**
 * The files and arguments of a run with the voice; a person's own voice may first need an engine run.
 * @returns {Promise<{ files: { mount: string, blob: Blob }[], args: string[] }>}
 */
export async function prepareVoice({ entry, language, voice, files, deps, onProgress, signal }) {
  const prepare = deps.prepareVoice && (async (input) => {
    onProgress?.({ phase: "voice" });
    return deps.prepareVoice(input);
  });
  const run = await voiceRun({ entry, language, voiceId: voice, files, voiceStore: deps.voiceStore, prepare, signal });
  throwIfAborted(signal);
  return run;
}

/**
 * Makes a sample of a voice: the same checks, model and engine path as a narration, with no shelf item and no file.
 * Its speed is not measured (a sample is far under 10 seconds of audio).
 * @param {{ text: string, entry: ModelEntry, language: string, voice: string, speed: number,
 *   deps: Pick<NarrationDeps, "ensureModel" | "runEngine">, onProgress?: (progress: NarrationProgress) => void, signal?: AbortSignal }} options
 * @returns {Promise<{ wav: Uint8Array, seconds: number }>}
 */
export async function makeSample({ text, entry, language, voice, speed, deps, onProgress, signal }) {
  checkText({ text, entry, language });
  const loaded = await loadModel({ deps, entry, voice, signal, onProgress });
  const { files, args } = await prepareVoice({ entry, language, voice, files: loaded, deps, onProgress, signal });
  const { sampleRate, channels, pcm, seconds } = await speak({ text, entry, language, speed, files, args, runEngine: deps.runEngine, onProgress, signal });
  return { wav: encodeWav({ sampleRate, channels, pcm }), seconds };
}

/**
 * Makes one narration. The checks and the model come before the shelf item, so their errors leave no item.
 * After that, an abort removes the item and rejects with an AbortError; any other error marks it failed.
 * `onMeasured` gets the audio seconds and the engine's own synthesis seconds (the sum of the runs' `wallMs`).
 * @param {{ text: string, entry: ModelEntry, language: string, voice: string, speed: number,
 *   onMeasured?: (measure: { audioSeconds: number, workSeconds: number }) => void,
 *   deps: NarrationDeps, onProgress?: (progress: NarrationProgress) => void, signal?: AbortSignal }} options
 * @returns {Promise<ShelfItem>} the ready item, with the files audio.m4a and audio.wav
 */
export async function narrate({ text, entry, language, voice, speed, onMeasured, deps, onProgress, signal }) {
  checkText({ text, entry, language });
  const loaded = await loadModel({ deps, entry, voice, signal, onProgress });
  const { files, args } = await prepareVoice({ entry, language, voice, files: loaded, deps, onProgress, signal });

  const { shelf } = deps;
  const added = await shelf.add({ kind: "narration", language, modelId: entry.id, voice, text });
  const item = await shelf.update(added.id, { state: "converting" });
  try {
    const spoken = await speak({ text, entry, language, speed, files, args, runEngine: deps.runEngine, onProgress, signal });
    onProgress?.({ phase: "file" });
    const { sampleRate, channels, pcm, seconds } = spoken;
    // The WAV first: encodeM4a moves the PCM buffer to its worker.
    const wav = encodeWav({ sampleRate, channels, pcm });
    const { m4a } = await deps.encodeM4a({ sampleRate, pcm, title: item.title, signal });
    throwIfAborted(signal);
    await shelf.saveFile(item.id, "audio.m4a", m4a);
    await shelf.saveFile(item.id, "audio.wav", wav);

    const knownMs = knownWorkMs(spoken.workMs);
    onMeasured?.({ audioSeconds: spoken.speechSeconds, workSeconds: knownMs / 1000 });
    const measured = knownMs > 0 ? { measuredSpeed: spoken.speechSeconds / (knownMs / 1000) } : {};
    return await shelf.update(item.id, { state: "ready", seconds, ...measured });
  } catch (e) {
    // The cleanup is best effort: the first error is the one to report.
    if (isAbort(e)) {
      await shelf.remove(item.id).catch(() => {});
      throw abortError();
    }
    await shelf.update(item.id, { state: "failed" }).catch(() => {});
    throw e;
  }
}
