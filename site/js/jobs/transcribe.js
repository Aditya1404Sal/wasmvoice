// One transcript from start to end: the audio cut into parts, the words of each part with a checkpoint after
// every part, and the timed lines. An interruption loses at most the part in work.
import { abortError } from "../abort.js";
import { encodeWav, parseWav, concatPcm } from "../audio/wav.js";
import {
  EngineRunError, EngineStartError, EngineRepeatError, missingFileMessage, reasonOf,
} from "../engine/run-controller.js";
import { isAbort, throwIfAborted } from "../text/narration.js";
import { DecodeError } from "../transcribe/decode-client.js";
import { makeLines } from "../transcribe/lines.js";
import { createPartWriter } from "../transcribe/parts.js";
import {
  asrArgs, vadArgs, separateArgs, parseWords, parseSegments, keepSpoken, keepVoiced, VOICE_STEM_PATH,
} from "../transcribe/part-run.js";

export const ENGINE_URL = "/engine/transcribe/";
/** Whisper and the voice detector hear 16 kHz; the separation model takes only 44.1 kHz. */
const SPEECH_RATE = 16000;
const SEPARATION_RATE = 44100;
/** Sung phrases are often 1-3 s apart: with 3 s, most song lines hold 3 to 10 words. */
const SONG_PAUSE_SECONDS = 3;
const LOST_FILE = "The page was closed before the file was read. Drop the file again.";
const PART_PATH = "/in/part.wav";
const WORDS_PATH = "/out/words.json";
const SEGMENTS_PATH = "/out/segments.json";

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {{ mount: string, blob: Blob }} MountFile
 * @typedef {{ asr: MountFile[], vad: MountFile[], sep: MountFile[] }} TranscribeModels
 *   `asr`: Whisper at /model.gguf; `vad`: the voice detector under /vad/ (without separation);
 *   `sep`: the separation model at /separate.gguf (with separation)
 * @typedef {{ phase: "model", loadedBytes: number, totalBytes: number }
 *   | { phase: "reading" | "parts", doneSeconds: number, totalSeconds: number | null, leftSeconds: number | null }} TranscribeProgress
 *   `totalSeconds` is null while the file is read; `leftSeconds` is null until a part is done in this run.
 * @typedef {{
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   decodeFile: typeof import("../transcribe/decode-client.js").decodeFile,
 *   runEngineSingle: typeof import("../engine/engine-client.js").runEngineSingle,
 *   ensureModels: (options: { separate: boolean, signal?: AbortSignal,
 *     onProgress?: (progress: { loadedBytes: number, totalBytes: number }) => void }) => Promise<TranscribeModels>,
 *   sourceBlob: (item: ShelfItem) => Blob | null | Promise<Blob | null>,
 *   now?: () => number,
 * }} TranscribeDeps `sourceBlob` is null for a dropped file that the page no longer holds; `now` counts milliseconds
 */

/** @param {number} index from 0 @param {"wav" | "voice.wav" | "json"} type @returns {string} `part-001.wav` for (0, "wav") */
export const partFile = (index, type) => `part-${String(index + 1).padStart(3, "0")}.${type}`;

const utf8 = new TextEncoder();
const textOf = (bytes) => new TextDecoder().decode(bytes);
const withPart = (parts, index, patch) => parts.map((p, i) => (i === index ? { ...p, ...patch } : p));
const secondsOf = (parts, keep) => parts.reduce((sum, p) => (keep(p) ? sum + p.seconds : sum), 0);
const toDo = (part) => part.state === "waiting" || part.state === "converting";

/** Whisper can time words past the part's end: a word that starts there goes, a later end is cut to it. */
const insidePart = (words, end) => words.filter((w) => w.start < end).map((w) => (w.end > end ? { ...w, end } : w));

/**
 * Cuts the audio into parts once, then makes the words of each part to do, then the lines. `pauseSignal` stops the
 * model download; other pauses wait for `betweenRuns`, which comes after the reading and after each part.
 * @param {{ id: string, deps: TranscribeDeps, signal?: AbortSignal, pauseSignal?: AbortSignal,
 *   betweenRuns?: () => Promise<"go" | "pause">, onProgress?: (progress: TranscribeProgress) => void }} options
 * @returns {Promise<"ready" | "failed" | "paused">}
 */
export async function transcribeItem({ id, deps, signal, pauseSignal, betweenRuns = async () => "go", onProgress }) {
  const { shelf } = deps;
  const now = deps.now ?? (() => performance.now());
  let item = await shelf.get(id);
  if (!item) throw new Error(`no such transcript: ${id}`);
  const { language, separate } = item;

  const fail = async (error) => {
    await shelf.update(id, { state: "failed", error });
    return "failed";
  };
  const pause = async () => {
    await shelf.update(id, { state: "paused" });
    return "paused";
  };
  const updatePart = (index, patch) => shelf.update(id, (latest) => ({ parts: withPart(latest.parts, index, patch) }));
  const run = async (args, files, collect) =>
    (await deps.runEngineSingle({ engineUrl: ENGINE_URL, files, env: {}, args, collect, signal })).files;

  /** Reads the source into part WAVs and saves the parts. @returns {Promise<boolean>} */
  async function cut() {
    const blob = await deps.sourceBlob(item);
    if (!blob) return false;
    const rate = separate ? SEPARATION_RATE : SPEECH_RATE;
    const parts = [];
    const writer = createPartWriter({
      rate,
      async writePart(index, pcm, startSample) {
        await shelf.saveFile(id, partFile(index, "wav"), encodeWav({ sampleRate: rate, channels: 1, pcm }));
        parts.push({ start: startSample / rate, seconds: pcm.length / rate, state: "waiting" });
      },
    });
    await deps.decodeFile(blob, {
      rate,
      signal,
      async onPiece(pcm, startSample) {
        const doneSeconds = (startSample + pcm.length) / rate;
        await writer.push(pcm);
        onProgress?.({ phase: "reading", doneSeconds, totalSeconds: null, leftSeconds: null });
      },
    });
    await writer.end();
    item = await shelf.update(id, { parts, error: undefined });
    return true;
  }

  /** After a failed cut the item keeps no parts and no audio, so the next try starts clean. */
  async function discardCut() {
    await shelf.removeFiles(id, "part-");
    await shelf.removeFiles(id, "source.");
    item = await shelf.update(id, (latest) => ({ source: { ...latest.source, file: undefined } }));
  }

  if (!item.parts) {
    let cutDone;
    try {
      cutDone = await cut();
    } catch (e) {
      // A pause or reload keeps the files: the next run cuts again over them.
      if (isAbort(e)) throw e;
      await discardCut();
      if (e instanceof DecodeError) return fail(e.message);
      throw e;
    }
    if (!cutDone) {
      await discardCut();
      return fail(LOST_FILE);
    }
    await shelf.removeFiles(id, "source.");
    if ((await betweenRuns()) === "pause") return pause();
    throwIfAborted(signal);
  }

  /** @type {TranscribeModels} */
  let models;
  try {
    const stops = [signal, pauseSignal].filter(Boolean);
    models = await deps.ensureModels({
      separate,
      signal: stops.length > 0 ? AbortSignal.any(stops) : undefined,
      onProgress: ({ loadedBytes, totalBytes }) => onProgress?.({ phase: "model", loadedBytes, totalBytes }),
    });
  } catch (e) {
    // The stored part of the download stays; Continue goes on from there.
    if (!isAbort(e)) throw e;
    if (signal?.aborted || !pauseSignal?.aborted) throw abortError();
    return pause();
  }
  throwIfAborted(signal);

  /** The 16 kHz voice stem of a 44.1 kHz part. */
  async function voiceStem(part) {
    const [stem] = await run(separateArgs("roformer"), [...models.sep, { mount: PART_PATH, blob: part }], [VOICE_STEM_PATH]);
    const pieces = [];
    await deps.decodeFile(new Blob([stem.bytes]), { rate: SPEECH_RATE, signal, onPiece: (pcm) => { pieces.push(pcm); } });
    return concatPcm(pieces, 0);
  }

  /** The JSON text of a run's one output, or "[]": the engine writes no segments or words file when it finds none. */
  async function listOf(args, part, modelFiles, path) {
    try {
      const [file] = await run(args, [...modelFiles, { mount: PART_PATH, blob: part }], [path]);
      return textOf(file.bytes);
    } catch (e) {
      if (e instanceof EngineRunError && e.message === missingFileMessage(path)) return "[]";
      throw e;
    }
  }

  /**
   * The 16 kHz voice of a separated part, stored as part-NNN.voice.wav. The mix goes only after the voice and its
   * mark are saved, so the separation always reads the mix and a reload never loses the part's audio.
   */
  async function storedVoice(p) {
    if (item.parts[p].voice) {
      const blob = await shelf.readFile(id, partFile(p, "voice.wav"));
      await shelf.removeFiles(id, partFile(p, "wav"));
      return { blob, pcm: parseWav(new Uint8Array(await blob.arrayBuffer())).pcm };
    }
    const pcm = await voiceStem(await shelf.readFile(id, partFile(p, "wav")));
    const wav = encodeWav({ sampleRate: SPEECH_RATE, channels: 1, pcm });
    await shelf.saveFile(id, partFile(p, "voice.wav"), wav);
    item = await updatePart(p, { voice: true });
    await shelf.removeFiles(id, partFile(p, "wav"));
    return { blob: new Blob([wav]), pcm };
  }

  /** The kept words of one part, timed from the file's start. Songs keep the words where the voice stem is loud. */
  async function wordsOf(p) {
    const { start, seconds } = item.parts[p];
    const voice = separate ? await storedVoice(p) : null;
    const audio = voice ? voice.blob : await shelf.readFile(id, partFile(p, "wav"));
    const segments = voice ? null : parseSegments(await listOf(vadArgs(), audio, models.vad, SEGMENTS_PATH), start);
    const words = await listOf(asrArgs({ language }), audio, models.asr, WORDS_PATH);
    const timed = insidePart(parseWords(words, start), start + seconds);
    return voice ? keepVoiced(timed, voice.pcm, start) : keepSpoken(timed, segments);
  }

  /** The last part of this run that failed in the engine, with the engine's message. */
  let lastFailed = null;

  /** @returns {Promise<"ready" | "failed">} */
  async function transcribePart(p) {
    // A new try drops the reason of an earlier failure.
    item = await updatePart(p, { state: "converting", error: undefined });
    let words;
    try {
      words = await wordsOf(p);
    } catch (e) {
      throwIfAborted(signal);
      if (!(e instanceof EngineRunError)) throw e;
      // An engine that never started would fail every part alike: the transcript stops once instead.
      if (!e.started) throw new EngineStartError({ cause: e });
      console.error(e, e.logTail);
      if (lastFailed?.message === e.message) {
        // The same message in two parts: the engine is at fault, so both parts wait and the transcript pauses.
        await updatePart(lastFailed.part, { state: "waiting", error: undefined });
        await updatePart(p, { state: "waiting" });
        throw new EngineRepeatError({ cause: e });
      }
      lastFailed = { part: p, message: e.message };
      item = await updatePart(p, { state: "failed", error: reasonOf(e) });
      return "failed";
    }
    await shelf.saveFile(id, partFile(p, "json"), utf8.encode(JSON.stringify(words)));
    item = await updatePart(p, { state: "ready" });
    lastFailed = null;
    return "ready";
  }

  const totalSeconds = secondsOf(item.parts, () => true);
  // The speed of the parts done in this run.
  let workMs = 0;
  let workSeconds = 0;
  const partsProgress = () => onProgress?.({
    phase: "parts",
    doneSeconds: secondsOf(item.parts, (p) => p.state === "ready"),
    totalSeconds,
    leftSeconds: workSeconds > 0 ? (secondsOf(item.parts, toDo) * workMs) / 1000 / workSeconds : null,
  });
  partsProgress();

  for (let p = 0; p < item.parts.length; p++) {
    if (!toDo(item.parts[p])) continue;
    const started = now();
    if ((await transcribePart(p)) === "ready") {
      workMs += now() - started;
      workSeconds += item.parts[p].seconds;
      partsProgress();
    }
    if ((await betweenRuns()) === "pause") return pause();
    throwIfAborted(signal);
  }

  // A part retried meanwhile is waiting again: only the stored parts count.
  item = await shelf.update(id, (latest) => (latest.parts.every((p) => p.state === "ready") ? {} : { state: "failed" }));
  if (item.state === "failed") return "failed";
  let words = [];
  for (let p = 0; p < item.parts.length; p++) {
    words = words.concat(JSON.parse(await (await shelf.readFile(id, partFile(p, "json"))).text()));
  }
  const lines = makeLines(words, language, separate ? { pauseSeconds: SONG_PAUSE_SECONDS } : {});
  await shelf.saveFile(id, "lines.json", utf8.encode(JSON.stringify(lines)));
  for (let p = 0; p < item.parts.length; p++) {
    await shelf.removeFiles(id, partFile(p, "wav"));
    await shelf.removeFiles(id, partFile(p, "voice.wav"));
  }
  await shelf.removeFiles(id, "source.");
  await shelf.update(id, { state: "ready", seconds: totalSeconds });
  return "ready";
}
