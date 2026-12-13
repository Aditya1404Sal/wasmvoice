import { createLineTracker } from "./line-tracker.js";

const LOG_TAIL = 40;

export class EngineRunError extends Error {
  /** @param {string} message @param {number | null} status @param {string[]} logTail */
  constructor(message, status, logTail) {
    super(message);
    this.name = "EngineRunError";
    this.status = status;
    this.logTail = logTail;
  }
}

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
  for (const line of lines) {
    if (typeof line !== "string" || line.trim() === "") throw new TypeError("a line must not be empty");
    if (/[\r\n]/.test(line)) throw new TypeError("a line must not contain a line break");
  }
  const { FS } = module;
  const tracker = createLineTracker();
  /** @type {string[]} */
  const logTail = [];
  let delivered = 0; // lines 1..delivered are delivered

  const filePath = (n) => `${outDir}/line_${n}.wav`;
  const deliver = (n) => {
    const path = filePath(n);
    const wav = FS.readFile(path);
    FS.unlink(path);
    delivered = n;
    onLine({ index: n - 1, wav, wallMs: tracker.wallMs.get(n) ?? 0 });
  };
  const deliverComplete = (numbers) => {
    for (const n of numbers) if (n > delivered) deliver(n);
  };

  FS.mkdirTree(outDir);
  FS.writeFile(linesPath, lines.join("\n") + "\n");

  logSource.listener = (line) => {
    logTail.push(line);
    if (logTail.length > LOG_TAIL) logTail.shift();
    deliverComplete(tracker.onLog(line));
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

  if (thrown === null && status === 0) {
    deliverComplete(tracker.finish());
  } else {
    // Keep every line whose file exists, in order, before reporting the failure.
    for (let n = delivered + 1; n <= lines.length; n++) {
      try { deliver(n); } catch { break; }
    }
    const reason = thrown ? String(thrown?.message ?? thrown) : `engine exited with status ${status}`;
    throw new EngineRunError(reason, thrown ? null : status, logTail);
  }
  return { wallMs: lines.map((_, i) => tracker.wallMs.get(i + 1) ?? 0) };
}
