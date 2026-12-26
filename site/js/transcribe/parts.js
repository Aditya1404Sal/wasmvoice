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
 * @param {{ rate: number, targetSeconds?: number, searchSeconds?: number,
 *   writePart: (index: number, pcm: Int16Array, startSample: number) => Promise<void> }} options
 */
export function createPartWriter({ rate, targetSeconds = 600, searchSeconds = 60, writePart }) {
  const quiet = Math.round(QUIET_SECONDS * rate);
  const lowest = Math.round((targetSeconds - searchSeconds) * rate);
  const highest = Math.round((targetSeconds + searchSeconds) * rate);
  let chunks = [];
  let held = 0;
  let index = 0;
  let startSample = 0;

  const gather = () => {
    const all = new Int16Array(held);
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    return all;
  };

  async function emit(all, cut) {
    await writePart(index++, all.slice(0, cut), startSample);
    startSample += cut;
    const rest = all.slice(cut);
    chunks = rest.length ? [rest] : [];
    held = rest.length;
  }

  return {
    async push(pcm) {
      chunks.push(pcm.slice());
      held += pcm.length;
      while (held >= highest) {
        const all = gather();
        await emit(all, quietestMiddle(all, lowest, highest, quiet));
      }
    },
    async end() {
      if (held > 0) await emit(gather(), held);
      return index;
    },
  };
}
