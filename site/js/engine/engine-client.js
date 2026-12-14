// Page side of the engine worker: one new worker for each run, ended after "done" or "error".
import { EngineRunError } from "./run-controller.js";

const WORKER_URL = "/js/engine/engine-worker.js";

/**
 * @typedef {{ mount: string, blob: Blob }} MountFile
 * @typedef {"mounting" | "working"} Phase
 */

/**
 * Starts a worker, sends one run message and settles on its "done" or "error".
 * @returns {Promise<any>} the "done" message
 */
function runInWorker(engineUrl, message, { onLine, onStatus, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const worker = new Worker(WORKER_URL + "?engine=" + encodeURIComponent(engineUrl));
    let settled = false;
    const end = () => {
      settled = true;
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    const fail = (error) => { end(); reject(error); };
    const onAbort = () => fail(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });
    // The worker's first message comes once the engine exists: a failure before it means the engine never started.
    let heard = false;
    const failRun = (message, status, logTail) => fail(new EngineRunError(message, status, logTail, heard));

    worker.onerror = (event) => {
      if (!settled) failRun(event.message || "the engine worker failed", null, []);
    };
    worker.onmessageerror = () => {
      if (!settled) failRun("the engine worker sent a message that could not be read", null, []);
    };
    worker.onmessage = ({ data }) => {
      if (settled) return;
      if (data.type === "error") return failRun(data.message, data.status, data.logTail);
      heard = true;
      if (data.type === "status") onStatus?.(data.phase);
      else if (data.type === "line") {
        try { onLine?.({ index: data.index, wav: data.wav, wallMs: data.wallMs }); } catch (e) { fail(e); }
      } else if (data.type === "done") { end(); resolve(data); }
    };
    worker.postMessage(message);
  });
}

/**
 * One batch run: one text line in, one WAV out per line.
 * @param {{ engineUrl: string, files: MountFile[], env?: Record<string, string>, args: string[], lines: string[],
 *   onLine: (line: { index: number, wav: Uint8Array, wallMs: number }) => void,
 *   onStatus?: (phase: Phase) => void, signal?: AbortSignal }} options
 * @returns {Promise<{ wallMs: number[], initMs: number, mountMs: number }>}
 */
export async function runEngine({ engineUrl, files, env, args, lines, onLine, onStatus, signal }) {
  const done = await runInWorker(engineUrl, { type: "run", files, env: env ?? {}, args, lines }, { onLine, onStatus, signal });
  return { wallMs: done.wallMs, initMs: done.initMs, mountMs: done.mountMs };
}

/**
 * One call of the engine's CLI; returns the files named in `collect`.
 * @param {{ engineUrl: string, files: MountFile[], env?: Record<string, string>, args: string[], collect: string[],
 *   signal?: AbortSignal }} options
 * @returns {Promise<{ files: { path: string, bytes: Uint8Array }[] }>}
 */
export async function runEngineSingle({ engineUrl, files, env, args, collect, signal }) {
  const done = await runInWorker(engineUrl, { type: "run", files, env: env ?? {}, args, collect }, { signal });
  return { files: done.files };
}
