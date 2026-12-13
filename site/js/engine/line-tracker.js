// The engine logs `request.line_N.wall_ms <ms>` before it writes line_N.wav,
// so the log of line N means the file of line N-1 is complete.
const TIMING = /request\.line_(\d+)\.wall_ms\s+([0-9.]+)/;

export function createLineTracker() {
  let last = 0;
  /** @type {Map<number, number>} */
  const wallMs = new Map();
  return {
    wallMs,
    /** @param {string} line @returns {number[]} 1-based lines that are complete now */
    onLog(line) {
      const m = TIMING.exec(line);
      if (!m) return [];
      const n = Number(m[1]);
      wallMs.set(n, Number(m[2]));
      last = Math.max(last, n);
      return n > 1 ? [n - 1] : [];
    },
    /** @returns {number[]} the last line, complete once callMain has returned */
    finish() {
      return last > 0 ? [last] : [];
    },
  };
}
