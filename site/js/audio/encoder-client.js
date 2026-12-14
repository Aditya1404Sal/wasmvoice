// Page side of the encoder worker: one new worker for each task, ended after the answer.
const WORKER_URL = "/js/audio/encoder-worker.js";

/** A view that does not own its whole buffer is copied, so a transfer does not take other bytes with it. */
function owned(view) {
  return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength ? view : view.slice();
}

const abortError = () => new DOMException("The encoding was stopped.", "AbortError");

/**
 * Starts a worker. `onData` gets each answer and the `end` function; `onError` gets the one failure
 * (a worker error, a failed post, an abort). Nothing is called after the worker ended.
 * @param {AbortSignal | undefined} signal
 * @param {(data: any, end: () => void) => void} onData
 * @param {(error: Error) => void} onError
 */
function startWorker(signal, onData, onError) {
  const worker = new Worker(WORKER_URL, { type: "module" });
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    worker.terminate();
    signal?.removeEventListener("abort", onAbort);
  };
  const fail = (error) => {
    if (ended) return;
    end();
    onError(error);
  };
  const onAbort = () => fail(abortError());
  worker.onmessage = ({ data }) => {
    if (ended) return;
    if (data.error !== undefined) fail(new Error(data.error));
    else onData(data, end);
  };
  worker.onerror = (event) => fail(new Error(event.message || "the encoder worker failed"));
  worker.onmessageerror = () => fail(new Error("the encoder worker sent a message that could not be read"));
  // A signal that is already aborted ends the worker before any post, so no buffer is transferred.
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  /** Posts a message; a post that throws ends the worker and rejects. */
  const post = (message, transfer = []) => {
    if (ended) return;
    try {
      worker.postMessage(message, transfer);
    } catch (e) {
      fail(e instanceof Error ? e : new Error(String(e)));
    }
  };
  return { post, fail, end };
}

/**
 * Encodes mono 16-bit PCM to an M4A in a worker. The PCM buffer is transferred, so `pcm` is empty afterwards
 * (a view that does not own its whole buffer is copied first). With `wav`, the worker also builds the PCM's WAV.
 * @param {{ sampleRate: number, pcm: Int16Array, title?: string, bitrate?: number, wav?: boolean, signal?: AbortSignal }} input
 * @returns {Promise<{ m4a: Uint8Array, seconds: number, wav?: Uint8Array }>}
 */
export function encodeM4a({ sampleRate, pcm, title, bitrate, wav, signal }) {
  return oneAnswer(signal, (post) => {
    const own = owned(pcm);
    post({ type: "m4a", sampleRate, pcm: own, title, bitrate, wav }, [own.buffer]);
  });
}

/**
 * Joins the segments of a chapter into an M4A in a worker.
 * @param {{ segments: Blob[], sampleRate: number, title?: string, signal?: AbortSignal }} input
 * @returns {Promise<{ m4a: Uint8Array, seconds: number }>}
 */
export function joinSegments({ segments, sampleRate, title, signal }) {
  return oneAnswer(signal, (post) => post({ type: "join", segments, sampleRate, title }));
}

/**
 * Makes the M4B audiobook in a worker. The worker reads only the head of each chapter file; the Blob refers to the
 * chapter files' frames, so no chapter audio passes through the page's memory.
 * @param {{ chapters: { title: string, file: Blob }[], title: string, author: string,
 *   cover: { type: "image/jpeg" | "image/png", blob: Blob } | null, signal?: AbortSignal }} book
 * @returns {Promise<Blob>}
 */
export async function makeM4b({ chapters, title, author, cover, signal }) {
  const { head, tail, ranges } = await oneAnswer(signal, (post) => post({ type: "m4b", chapters, title, author, cover }));
  const audio = chapters.map((c, i) => c.file.slice(ranges[i].start, ranges[i].end));
  return new Blob([head, ...audio, tail], { type: "audio/mp4" });
}

/** Posts one message to a new worker and resolves with its one answer. */
function oneAnswer(signal, send) {
  return new Promise((resolve, reject) => {
    const worker = startWorker(
      signal,
      (data, end) => {
        end();
        resolve(data);
      },
      reject,
    );
    send(worker.post);
  });
}

/**
 * One run of a chapter: push speech and silence, then finish for the packed segment. A push after a failure throws
 * it at once. `close()` ends the worker; a pending or later `finish()` then rejects with an AbortError.
 * @param {{ sampleRate: number, signal?: AbortSignal }} input
 * @returns {{ pushWav: (wav: Uint8Array) => void, pushSilence: (samples: number) => void, finish: () => Promise<Uint8Array>, close: () => void }}
 */
export function openSegmentEncoder({ sampleRate, signal }) {
  let settle = null;
  let failure = null;
  const worker = startWorker(
    signal,
    (data, end) => {
      end();
      settle?.resolve(data.segment);
    },
    (error) => {
      failure = error;
      settle?.reject(error);
    },
  );
  worker.post({ type: "segment", sampleRate });
  return {
    pushWav(wav) {
      if (failure) throw failure;
      const own = owned(wav);
      worker.post({ type: "wav", wav: own }, [own.buffer]);
    },
    pushSilence(samples) {
      if (failure) throw failure;
      worker.post({ type: "silence", samples });
    },
    finish() {
      return new Promise((resolve, reject) => {
        if (failure) return reject(failure);
        settle = { resolve, reject };
        worker.post({ type: "finish" });
      });
    },
    close() {
      worker.end();
      failure ??= abortError();
      settle?.reject(failure);
    },
  };
}
