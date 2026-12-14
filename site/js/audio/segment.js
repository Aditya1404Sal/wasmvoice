// A segment is the AAC of one run of a chapter: a complete stream of its own, in our own small format.
// Segments of a chapter are joined into one M4A, so a checkpoint never depends on encoder state.
import { buildM4a } from "./mp4.js";

const MAGIC = "WVS1";
const FRAME_SAMPLES = 1024;
const HEADER = 4 + 4 + 4 + 4 + 1;

/**
 * Layout, little-endian: "WVS1", u32 frame count, u32 samples, u32 priming, u8 config length, the config,
 * u16 size of each frame, the frame bytes.
 * @param {{ audioSpecificConfig: Uint8Array, frames: { data: Uint8Array, duration: number }[], samples: number, priming: number }} input
 *   `samples` is the PCM samples pushed to the encoder, silence included.
 * @returns {Uint8Array}
 */
export function packSegment({ audioSpecificConfig, frames, samples, priming }) {
  for (const f of frames) {
    if (f.duration !== FRAME_SAMPLES) throw new RangeError(`a frame lasts ${f.duration} samples, not ${FRAME_SAMPLES}`);
    if (f.data.length > 0xffff) throw new RangeError(`a frame has ${f.data.length} bytes`);
  }
  const config = audioSpecificConfig.length;
  const bodyBytes = frames.reduce((n, f) => n + f.data.length, 0);
  const out = new Uint8Array(HEADER + config + frames.length * 2 + bodyBytes);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = MAGIC.charCodeAt(i);
  view.setUint32(4, frames.length, true);
  view.setUint32(8, samples, true);
  view.setUint32(12, priming, true);
  out[16] = config;
  out.set(audioSpecificConfig, HEADER);
  let sizes = HEADER + config;
  let at = sizes + frames.length * 2;
  for (const f of frames) {
    view.setUint16(sizes, f.data.length, true);
    sizes += 2;
    out.set(f.data, at);
    at += f.data.length;
  }
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {{ audioSpecificConfig: Uint8Array, frames: { data: Uint8Array, duration: number }[], samples: number, priming: number }}
 */
export function unpackSegment(bytes) {
  if (bytes.length < HEADER || String.fromCharCode(...bytes.subarray(0, 4)) !== MAGIC) throw new TypeError("not a segment");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(4, true);
  const config = bytes[16];
  const audioSpecificConfig = bytes.subarray(HEADER, HEADER + config);
  let sizes = HEADER + config;
  let at = sizes + count * 2;
  if (at > bytes.length) throw new TypeError("the segment is cut short");
  const frames = [];
  for (let i = 0; i < count; i++, sizes += 2) {
    const size = view.getUint16(sizes, true);
    if (at + size > bytes.length) throw new TypeError("the segment is cut short");
    frames.push({ data: bytes.subarray(at, at + size), duration: FRAME_SAMPLES });
    at += size;
  }
  return { audioSpecificConfig, frames, samples: view.getUint32(8, true), priming: view.getUint32(12, true) };
}

const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The sampling frequencies of the 4-bit index in an AudioSpecificConfig. */
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** The sample rate in an AAC-LC AudioSpecificConfig: 5 bits object type, then the index (15: a 24-bit rate). */
function configRate(config) {
  const index = ((config[0] & 0x07) << 1) | (config[1] >> 7);
  if (index !== 15) return AAC_RATES[index];
  return ((config[1] & 0x7f) << 17) | (config[2] << 9) | (config[3] << 1) | (config[4] >> 7);
}

/**
 * Joins the segments of one chapter, in order, into an M4A. The primings and paddings of the inner segments
 * stay in the audio as silence, inside the pause between two chunks.
 * @param {Uint8Array[]} segments
 * @param {{ sampleRate: number, title?: string }} options
 * @returns {{ m4a: Uint8Array, seconds: number }}
 */
export function joinSegmentBytes(segments, { sampleRate, title }) {
  if (segments.length === 0) throw new RangeError("there are no segments to join");
  const parts = segments.map(unpackSegment);
  const first = parts[0];
  const last = parts.at(-1);
  if (parts.some((p) => !sameBytes(p.audioSpecificConfig, first.audioSpecificConfig))) {
    throw new RangeError("the segments have different encoder configs");
  }
  const encoded = configRate(first.audioSpecificConfig);
  if (encoded !== sampleRate) throw new RangeError(`the segments are ${encoded} Hz, not ${sampleRate} Hz`);
  const frames = parts.flatMap((p) => p.frames);
  const tail = last.frames.length * FRAME_SAMPLES - last.priming - last.samples;
  const sampleCount = frames.length * FRAME_SAMPLES - first.priming - tail;
  const m4a = buildM4a({
    sampleRate, channels: 1, audioSpecificConfig: first.audioSpecificConfig, frames, title,
    priming: first.priming, sampleCount,
  });
  return { m4a, seconds: sampleCount / sampleRate };
}
