// Page side of the encoder worker: one new worker for each call, ended after the answer.
const WORKER_URL = "/js/audio/encoder-worker.js";

/**
 * Encodes mono 16-bit PCM to an M4A in a worker. The PCM buffer is transferred, so `pcm` is empty afterwards.
 * @param {{ sampleRate: number, pcm: Int16Array, title?: string }} input
 * @returns {Promise<{ m4a: Uint8Array, seconds: number }>}
 */
export function encodeM4a({ sampleRate, pcm, title }) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, { type: "module" });
    const settle = (fn, value) => {
      worker.terminate();
      fn(value);
    };
    worker.onmessage = ({ data }) => {
      if (data.error !== undefined) settle(reject, new Error(data.error));
      else settle(resolve, { m4a: data.m4a, seconds: data.seconds });
    };
    worker.onerror = (event) => settle(reject, new Error(event.message || "the encoder worker failed"));
    worker.onmessageerror = () => settle(reject, new Error("the encoder worker sent a message that could not be read"));
    worker.postMessage({ sampleRate, pcm, title }, [pcm.buffer]);
  });
}
