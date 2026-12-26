import { createLineTracker } from "./line-tracker.js";

const LOG_TAIL = 40;
const MESSAGE_CHARS = 200;

export class EngineRunError extends Error {
  /**
   * @param {string} message @param {number | null} status @param {string[]} logTail
   * @param {boolean} [started] false: the engine never started (the worker failed before its first message)
   */
  constructor(message, status, logTail, started = true) {
    super(message);
    this.name = "EngineRunError";
    this.status = status;
    this.logTail = logTail;
    this.started = started;
  }
}

/** The engine could not start in this browser, so every chapter would fail alike. */
export class EngineStartError extends Error {
  /** @param {{ cause?: unknown }} [options] */
  constructor(options) {
    super("the voice engine could not start", options);
    this.name = "EngineStartError";
  }
}

/** Two chapters of one run failed with the same engine message: the engine, not the chapter, is at fault. */
export class EngineRepeatError extends Error {
  /** @param {{ cause?: unknown }} [options] */
  constructor(options) {
    super("the voice engine failed the same way in two chapters", options);
    this.name = "EngineRepeatError";
  }
}

/** The worker's message for a collected file that the engine did not write. @param {string} path */
export const missingFileMessage = (path) => `engine did not write ${path}`;

/** A failed chapter's or part's reason: the engine's message and its last log line. @param {EngineRunError} error */
export const reasonOf = (error) => [error.message, error.logTail?.at(-1)].filter(Boolean).join("\n");

/**
 * A readable message for anything thrown, never "[object Object]".
 * @param {unknown} error @returns {string}
 */
export function messageOf(error) {
  if (error instanceof Error) return error.message || error.name;
  if (typeof Event !== "undefined" && error instanceof Event) {
    const message = /** @type {any} */ (error).message;
    return typeof message === "string" && message ? `${error.type}: ${message}` : error.type;
  }
  if (error !== null && typeof error === "object") {
    const { message } = /** @type {any} */ (error);
    if (typeof message === "string" && message) return message;
    let json;
    try {
      json = JSON.stringify(error);
    } catch { /* a cycle or a BigInt: String below */ }
    if (typeof json === "string") return json.slice(0, MESSAGE_CHARS);
  }
  return String(error);
}

/** The exit status that a thrown ExitStatus carries, else null. */
export const thrownStatus = (error) => (Number.isInteger(error?.status) ? error.status : null);

/**
 * Runs the engine in batch mode: one text line in, one WAV out per line.
 * @param {{ FS: any, callMain: (args: string[]) => number | Promise<number> }} module
 * @param {{ listener: ((line: string) => void) | null }} logSource
 * @param {{ args: string[], lines: string[], linesPath?: string, outDir?: string }} job
 * @param {(line: { index: number, wav: Uint8Array, wallMs: number }) => void} onLine
 * @returns {Promise<{ wallMs: number[] }>}
 */
export async function runBatch(module, logSource, job, onLine) {
  const { args, lines, linesPath = "/lines.txt", outDir = "/out" } = job;
  if (lines.length === 0) throw new TypeError("a run needs at least one line");
  for (const line of lines) {
    if (typeof line !== "string" || line.trim() === "") throw new TypeError("a line must not be empty");
    if (/[\r\n]/.test(line)) throw new TypeError("a line must not contain a line break");
  }
  const { FS } = module;
  const tracker = createLineTracker();
  /** @type {string[]} */
  const logTail = [];
  let consumerError = null;
  let readError = null; // the last failed read, kept as the cause of a failure
  let delivered = 0; // lines 1..delivered are delivered

  const filePath = (n) => `${outDir}/line_${n}.wav`;
  // A file the engine still has open (it stopped while writing) may be half written.
  const isOpen = (path) => FS.streams?.some((stream) => stream?.path === path) === true;
  // Delivers line n; false when its file cannot be read or is still open. Other errors (unlink, onLine) propagate.
  const deliver = (n) => {
    const path = filePath(n);
    if (isOpen(path)) return false;
    let wav;
    try {
      wav = FS.readFile(path);
    } catch (e) {
      readError = e;
      return false;
    }
    FS.unlink(path);
    delivered = n;
    onLine({ index: n - 1, wav, wallMs: tracker.wallMs.get(n) ?? NaN });
    return true;
  };
  // Delivers every undelivered line up to the highest completed one, so a gap in the log skips nothing.
  const deliverComplete = (numbers) => {
    const upTo = Math.min(Math.max(0, ...numbers), lines.length);
    for (let n = delivered + 1; n <= upTo; n++) if (!deliver(n)) return;
  };

  FS.mkdirTree(outDir);
  // Files of an earlier run of this module are not this run's lines.
  for (const name of FS.readdir(outDir)) if (name !== "." && name !== "..") FS.unlink(`${outDir}/${name}`);
  FS.writeFile(linesPath, lines.join("\n") + "\n");

  logSource.listener = (line) => {
    logTail.push(line);
    if (logTail.length > LOG_TAIL) logTail.shift();
    if (consumerError !== null) return;
    try { deliverComplete(tracker.onLog(line)); } catch (e) { consumerError = e; }
  };

  let status = null;
  let thrown = null;
  try {
    status = await module.callMain([...args, "--batch-text-file", linesPath, "--out-dir", outDir, "--log"]);
  } catch (e) {
    thrown = e;
  } finally {
    logSource.listener = null;
  }
  FS.unlink(linesPath);

  const ended = thrown === null && status === 0;
  const exit = thrown === null ? status : thrownStatus(thrown);
  /** The run's EngineRunError with the log tail; a consumer error, else the last read error, is its cause. */
  const failure = (message, cause = readError) => {
    const error = new EngineRunError(message, exit, logTail);
    if (cause !== null) error.cause = cause;
    return error;
  };

  if (consumerError === null) {
    try {
      if (ended) deliverComplete(tracker.finish());
      // After a failure, keep every line whose file is complete, in order, before reporting it.
      else for (let n = delivered + 1; n <= lines.length; n++) if (!deliver(n)) break;
    } catch (e) {
      consumerError = e;
    }
  }
  if (consumerError !== null) throw failure(messageOf(consumerError), consumerError);
  if (!ended) throw failure(thrown !== null ? messageOf(thrown) : `engine exited with status ${status}`);
  if (delivered !== lines.length) throw failure(`engine finished with ${delivered} of ${lines.length} lines`);
  return { wallMs: lines.map((_, i) => tracker.wallMs.get(i + 1) ?? NaN) };
}
