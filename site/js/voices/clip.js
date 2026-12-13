// A voice clip (mono 24000 Hz WAV, at most 15 seconds) from a file's bytes or from the microphone.
import { encodeWav } from "../audio/wav.js";

export const CLIP_RATE = 24000;
export const CLIP_SECONDS = 15;
export const MIN_SECONDS = 3;
export const SILENT_RMS = 0.005;
/** Wall-clock seconds recorded at least: recorded audio runs about 40 ms short, and a clip under 3 s is "short". */
export const MIN_RECORD_SECONDS = 3.2;
/** A quick reader's pace: a recording of at least (words / 3) seconds is taken to hold the whole text read aloud. */
export const WORDS_PER_SECOND = 3;

/** @param {number} seconds the recording's length @param {string} text the text read aloud @returns {boolean} */
export const clipCoversText = (seconds, text) =>
  seconds >= text.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND;

/** A clip that cannot be used. `code`: "audio" (cannot decode), "short", "silent", "microphone". */
export class ClipError extends Error {
  /** @param {"audio" | "short" | "silent" | "microphone"} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = "ClipError";
    this.code = code;
  }
}

/**
 * Any audio the browser can decode, as mono 24000 Hz WAV of at most 15 seconds (`cut`: the clip was longer).
 * "short" and "silent" are judged before the cut (silent: on the part that is kept).
 * @param {ArrayBuffer | Uint8Array} bytes
 * @returns {Promise<{ wav: Uint8Array, seconds: number, cut: boolean }>}
 */
export async function clipFromBytes(bytes) {
  const buffer = bytes instanceof Uint8Array ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes.slice(0);
  let decoded;
  try {
    decoded = await new OfflineAudioContext(1, 1, CLIP_RATE).decodeAudioData(buffer);
  } catch {
    throw new ClipError("audio", "This file is not audio that the browser can read.");
  }
  if (decoded.duration < MIN_SECONDS) throw new ClipError("short", "The clip is too short. Use at least 3 seconds of speech.");
  const context = new OfflineAudioContext(1, Math.min(decoded.length, CLIP_SECONDS * CLIP_RATE), CLIP_RATE);
  const source = context.createBufferSource();
  source.buffer = decoded;
  source.connect(context.destination);
  source.start();
  const samples = (await context.startRendering()).getChannelData(0);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  if (Math.sqrt(sum / samples.length) < SILENT_RMS) throw new ClipError("silent", "The clip has no sound in it.");
  const pcm = Int16Array.from(samples, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
  return { wav: encodeWav({ sampleRate: CLIP_RATE, channels: 1, pcm }), seconds: pcm.length / CLIP_RATE, cut: decoded.length > pcm.length };
}

/**
 * Records the microphone for `seconds`, or until `signal` aborts (an abort before 3.2 s waits until 3.2 s).
 * @param {{ seconds?: number, signal?: AbortSignal, onTick?: (secondsRecorded: number) => void }} options
 * @returns {Promise<{ wav: Uint8Array, seconds: number, cut: boolean }>}
 */
export async function recordClip({ seconds = CLIP_SECONDS, signal, onTick } = {}) {
  seconds = Math.max(seconds, MIN_RECORD_SECONDS);
  if (!navigator.mediaDevices?.getUserMedia) throw new ClipError("microphone", "This browser has no microphone to use.");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    if (["NotAllowedError", "NotFoundError", "SecurityError", "NotReadableError"].includes(e?.name)) {
      throw new ClipError("microphone", e.name === "NotFoundError" ? "No microphone was found." : "The microphone is not allowed. Allow it in the browser, or drop a file instead.");
    }
    throw e;
  }
  try {
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise((resolve, reject) => {
      recorder.onstop = resolve;
      recorder.onerror = (event) => reject(event.error ?? new Error("the recording failed"));
    });
    const started = performance.now();
    const elapsed = () => (performance.now() - started) / 1000;
    recorder.start();
    await new Promise((resolve) => {
      let timer;
      const check = () => {
        const now = elapsed();
        onTick?.(Math.min(Math.floor(now), seconds));
        if (now >= seconds || (signal?.aborted && now >= MIN_RECORD_SECONDS)) return resolve();
        const toSecond = 1000 - ((now * 1000) % 1000);
        const toAbort = signal?.aborted ? (MIN_RECORD_SECONDS - now) * 1000 : Infinity;
        timer = setTimeout(check, Math.max(20, Math.min(toSecond, toAbort)));
      };
      signal?.addEventListener("abort", () => { clearTimeout(timer); check(); }, { once: true });
      check();
    });
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    return await clipFromBytes(await new Blob(chunks).arrayBuffer());
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}
