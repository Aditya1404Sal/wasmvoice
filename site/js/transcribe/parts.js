// Cuts a stream of 16-bit PCM into parts of about targetSeconds, at the quietest place.

const QUIET_SECONDS = 0.2;

/** Index of the middle of the quietest 200 ms of `pcm[from, to)` (the middle of a tie run). */
function quietestMiddle(pcm, from, to, quiet) {
  const energy = new Float64Array(to - from + 1); // exact: integer sums stay below 2^53
  for (let i = from; i < to; i++) energy[i - from + 1] = energy[i - from] + pcm[i] * pcm[i];
  let best = Infinity;
  let first = 0;
  let last = 0;
  for (let s = 0; s + quiet <= to - from; s++) {
    const e = energy[s + quiet] - energy[s];
    if (e < best) { best = e; first = last = s; } else if (e === best) last = s;
  }
  return from + Math.floor((first + last) / 2) + (quiet >> 1);
}

/**
 * One working buffer of target+search seconds plus one piece; writePart gets its own copy.
 * @param {{ rate: number, targetSeconds?: number, searchSeconds?: number, pieceSeconds?: number,
 *   writePart: (index: number, pcm: Int16Array, startSample: number) => Promise<void> }} options
 */
export function createPartWriter({ rate, targetSeconds = 600, searchSeconds = 60, pieceSeconds = 10, writePart }) {
  const quiet = Math.round(QUIET_SECONDS * rate);
  const lowest = Math.round((targetSeconds - searchSeconds) * rate);
  const highest = Math.round((targetSeconds + searchSeconds) * rate);
  let buffer = new Int16Array(highest + Math.round(pieceSeconds * rate));
  let held = 0;
  let index = 0;
  let startSample = 0;

  async function emit(cut) {
    const part = new Int16Array(cut);
    part.set(buffer.subarray(0, cut));
    buffer.copyWithin(0, cut, held);
    held -= cut;
    const start = startSample;
    startSample += cut;
    await writePart(index++, part, start);
  }

  return {
    async push(pcm) {
      if (held + pcm.length > buffer.length) {
        const bigger = new Int16Array(held + pcm.length);
        bigger.set(buffer.subarray(0, held));
        buffer = bigger;
      }
      buffer.set(pcm, held);
      held += pcm.length;
      while (held >= highest) await emit(quietestMiddle(buffer, lowest, highest, quiet));
    },
    async end() {
      if (held > 0) await emit(held);
      return index;
    },
  };
}
