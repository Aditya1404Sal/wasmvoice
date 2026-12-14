// Turns 16-bit mono PCM into an .m4a file: our AAC encoder and our M4A writer, joined.
import { createAacEncoder } from "./aac-encoder.js";
import { buildM4a } from "./mp4.js";
import { aacBitrate } from "./bitrate.js";

/**
 * @param {{ sampleRate: number, pcm: Int16Array, title?: string, bitrate?: number, createEncoder?: typeof createAacEncoder }} input
 * @returns {Promise<{ m4a: Uint8Array, seconds: number }>}
 */
export async function pcmToM4a({ sampleRate, pcm, title, bitrate, createEncoder = createAacEncoder }) {
  const encoder = await createEncoder({ sampleRate, bitrate: bitrate ?? aacBitrate(sampleRate) });
  try {
    const frames = [];
    for (let at = 0; at < pcm.length; at += sampleRate) {
      frames.push(...encoder.encode(pcm.subarray(at, at + sampleRate)));
    }
    frames.push(...encoder.flush());
    const m4a = buildM4a({
      sampleRate, channels: 1, audioSpecificConfig: encoder.audioSpecificConfig, frames, title,
      priming: encoder.priming, sampleCount: pcm.length,
    });
    return { m4a, seconds: pcm.length / sampleRate };
  } finally {
    encoder.close();
  }
}
