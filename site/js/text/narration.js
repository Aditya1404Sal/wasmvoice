// One text narration from start to end: checks, model, speech runs, audio files on the shelf.
import { supportsLanguage, engineArgs, chunkCharsFor, totalBytes } from "../catalogue/catalogue.js";
import { splitIntoChunks } from "./chunker.js";
import { planRuns } from "../engine/run-plan.js";
import { parseWav, encodeWav, concatPcm } from "../audio/wav.js";
import { engineUrlFor } from "../config.js";
import { ModelStoreError } from "../store/model-store.js";

export const TEXT_MAX_CHARS = 20000;
export const GAP_SECONDS = 0.15;

export class NarrationError extends Error {
  /** @param {"empty" | "too-long" | "language" | "space"} code @param {string} message ("space" comes from app.js) */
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
 * @param {{ textLength: number, entry: ModelEntry, modelStored: boolean }} input
 * @returns {{ model: number, output: number }}
 */
export function spaceNeeded({ textLength, entry, modelStored }) {
  return {
    model: modelStored ? 0 : 2 * totalBytes(entry),
    output: Math.ceil(1.25 * (textLength / 16) * entry.sampleRate * 2),
  };
}

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {{ phase: "model" | "speech" | "file", loadedBytes?: number, totalBytes?: number,
 *   doneChunks?: number, totalChunks?: number }} NarrationProgress
 * @typedef {{
 *   ensureModel: (entry: ModelEntry, options: { onProgress?: Function, signal?: AbortSignal }) => Promise<{ mount: string, blob: Blob }[]>,
 *   runEngine: (options: object) => Promise<{ wallMs: number[] }>,
 *   encodeM4a: (input: { sampleRate: number, pcm: Int16Array, title?: string }) => Promise<{ m4a: Uint8Array, seconds: number }>,
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 * }} NarrationDeps
 */

export const abortError = () => new DOMException("Aborted", "AbortError");
/** An AbortError, or a model download that was stopped. */
export const isAbort = (e) => e?.name === "AbortError" || (e instanceof ModelStoreError && e.code === "aborted");

export function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

/** Settles like `promise`, or rejects with an AbortError as soon as `signal` aborts. */
function untilAborted(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Makes one narration. The checks reject with a NarrationError before a shelf item exists.
 * After that, an abort removes the item and rejects with an AbortError; any other error marks it failed.
 * @param {{ text: string, entry: ModelEntry, language: string, voice: string, speed: number,
 *   deps: NarrationDeps, onProgress?: (progress: NarrationProgress) => void, signal?: AbortSignal }} options
 * @returns {Promise<ShelfItem>} the ready item, with the files audio.m4a and audio.wav
 */
export async function narrate({ text, entry, language, voice, speed, deps, onProgress, signal }) {
  if (text.trim() === "") throw new NarrationError("empty", "the text is empty");
  if (text.length > TEXT_MAX_CHARS) throw new NarrationError("too-long", `the text is longer than ${TEXT_MAX_CHARS} characters`);
  if (!supportsLanguage(entry, language)) throw new NarrationError("language", `${entry.id} cannot speak ${language}`);
  const args = engineArgs(entry, { language, voice });

  const { shelf } = deps;
  const added = await shelf.add({ kind: "narration", language, modelId: entry.id, voice, text });
  const item = await shelf.update(added.id, { state: "converting" });
  try {
    const files = await deps.ensureModel(entry, {
      onProgress: ({ loadedBytes, totalBytes }) => onProgress?.({ phase: "model", loadedBytes, totalBytes }),
      signal,
    });
    throwIfAborted(signal);

    const chunks = splitIntoChunks(text, { maxChars: chunkCharsFor(entry, language), locale: language });
    const runs = planRuns(chunks, { speed });
    /** @type {Int16Array[]} in the order of the chunks */
    const parts = new Array(chunks.length);
    let format = null;
    let doneChunks = 0;
    const workMs = [];
    onProgress?.({ phase: "speech", doneChunks, totalChunks: chunks.length });

    let offset = 0;
    for (const lines of runs) {
      const first = offset; // the engine counts the lines of each run from 0
      const result = await deps.runEngine({
        engineUrl: engineUrlFor(entry), files, env: entry.env ?? {}, args, lines, signal,
        onLine: ({ index, wav }) => {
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

    onProgress?.({ phase: "file" });
    const { sampleRate, channels } = format;
    const pcm = concatPcm(parts, Math.round(GAP_SECONDS * sampleRate) * channels);
    const seconds = pcm.length / channels / sampleRate;
    // The WAV first: encodeM4a moves the PCM buffer to its worker.
    const wav = encodeWav({ sampleRate, channels, pcm });
    const { m4a } = await untilAborted(deps.encodeM4a({ sampleRate, pcm, title: item.title }), signal);
    throwIfAborted(signal);
    await shelf.saveFile(item.id, "audio.m4a", m4a);
    await shelf.saveFile(item.id, "audio.wav", wav);

    const knownMs = workMs.filter(Number.isFinite).reduce((sum, ms) => sum + ms, 0);
    const measured = knownMs > 0 ? { measuredSpeed: seconds / (knownMs / 1000) } : {};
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
