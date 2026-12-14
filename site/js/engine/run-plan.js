import { CHARS_PER_SECOND } from "../catalogue/catalogue.js";

/**
 * Group chunks into engine runs. A run ends when the next chunk would pass
 * `maxChunks` or `budgetSeconds` of work; a run always has at least one chunk.
 * Work time of a chunk = audio seconds / speed (speed = real-time factor).
 * @param {string[]} chunks
 * @param {{ speed: number, maxChunks?: number, budgetSeconds?: number, charsPerSecond?: number }} options
 *   `charsPerSecond`: the language's (catalogue.js charsPerSecond)
 * @returns {string[][]}
 */
export function planRuns(chunks, { speed, maxChunks = 20, budgetSeconds = 30, charsPerSecond = CHARS_PER_SECOND.default }) {
  // 0 or NaN would switch the time budget off.
  if (!Number.isFinite(speed) || speed <= 0) throw new RangeError(`bad speed: ${speed}`);
  const runs = [];
  let run = [];
  let seconds = 0;
  for (const chunk of chunks) {
    const work = chunk.length / charsPerSecond / speed;
    if (run.length > 0 && (run.length + 1 > maxChunks || seconds + work > budgetSeconds)) {
      runs.push(run);
      run = [];
      seconds = 0;
    }
    run.push(chunk);
    seconds += work;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}
