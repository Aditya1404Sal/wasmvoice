// Page side of the decoder worker: any audio or video file to mono 16-bit PCM, one piece of at most 10 s at a time.
import { abortError } from "../abort.js";

const WORKER_URL = "/js/transcribe/decode-worker.js";
const RATES = [16000, 44100];
const MESSAGES = {
  unreadable: "This file cannot be read. Use MP3, M4A, MP4, WEBM, OGG or WAV.",
  "no-audio": "This file has no sound.",
};

export class DecodeError extends Error {
  /** @param {"unreadable" | "no-audio"} code */
  constructor(code) {
    super(MESSAGES[code]);
    this.name = "DecodeError";
    this.code = code;
  }
}

/**
 * Decodes `blob` to mono 16-bit PCM at `rate`, in a worker. Each piece goes to `onPiece` with the index of its first
 * sample; the next piece is decoded only after `onPiece` has ended, so the pieces never pile up.
 * @param {Blob} blob
 * @param {{ rate: 16000 | 44100, onPiece: (pcm: Int16Array, startSample: number) => void | Promise<void>, signal?: AbortSignal }} options
 * @returns {Promise<{ samples: number, sampleRate: number }>} rejects with a DecodeError when the file has no audio
 *   that can be read
 */
export function decodeFile(blob, { rate, onPiece, signal }) {
  if (!RATES.includes(rate)) return Promise.reject(new RangeError(`the rate must be 16000 or 44100, not ${rate}`));
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL);
    let ended = false;
    /** Ends the worker once; true for the first call. */
    const end = () => {
      if (ended) return false;
      ended = true;
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
      return true;
    };
    const fail = (error) => end() && reject(error);
    const onAbort = () => fail(abortError());
    signal?.addEventListener("abort", onAbort, { once: true });

    worker.onmessage = async ({ data }) => {
      if (ended) return;
      if (data.type === "piece") {
        try {
          await onPiece(data.pcm, data.start);
        } catch (e) {
          fail(e);
          return;
        }
        if (!ended) worker.postMessage({ type: "next" });
      } else if (data.type === "end") {
        end();
        resolve({ samples: data.samples, sampleRate: rate });
      } else {
        fail(data.code in MESSAGES ? new DecodeError(data.code) : new Error(data.error));
      }
    };
    worker.onerror = (event) => fail(new Error(event.message || "the decoder worker failed"));
    worker.onmessageerror = () => fail(new Error("the decoder worker sent a message that could not be read"));
    worker.postMessage({ type: "open", blob, rate });
  });
}
