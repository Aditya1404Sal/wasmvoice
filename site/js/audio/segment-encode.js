// Worker side of a chapter run: speech and silence in, one packed segment out.
import { createAacEncoder } from "./aac-encoder.js";
import { aacBitrate } from "./bitrate.js";
import { packSegment } from "./segment.js";
import { parseWav } from "./wav.js";

/**
 * @param {{ sampleRate: number, createEncoder?: typeof createAacEncoder }} options
 * @returns {Promise<{ pushWav: (wav: Uint8Array) => void, pushSilence: (samples: number) => void, finish: () => Uint8Array, close: () => void }>}
 */
export async function createSegmentEncoder({ sampleRate, createEncoder = createAacEncoder }) {
  const encoder = await createEncoder({ sampleRate, bitrate: aacBitrate(sampleRate) });
  const frames = [];
  let samples = 0;
  const push = (pcm) => {
    for (const frame of encoder.encode(pcm)) frames.push(frame);
    samples += pcm.length;
  };
  return {
    pushWav(wav) {
      const parsed = parseWav(wav);
      if (parsed.sampleRate !== sampleRate) throw new RangeError(`the audio is ${parsed.sampleRate} Hz, the book is ${sampleRate} Hz`);
      if (parsed.channels !== 1) throw new RangeError(`the audio has ${parsed.channels} channels, books are mono`);
      push(parsed.pcm);
    },
    pushSilence(count) {
      // In pieces of one second, so the silence never needs a big buffer.
      for (let left = count; left > 0; left -= sampleRate) push(new Int16Array(Math.min(left, sampleRate)));
    },
    finish() {
      try {
        for (const frame of encoder.flush()) frames.push(frame);
        return packSegment({ audioSpecificConfig: encoder.audioSpecificConfig, frames, samples, priming: encoder.priming });
      } finally {
        encoder.close();
      }
    },
    close: () => encoder.close(),
  };
}
