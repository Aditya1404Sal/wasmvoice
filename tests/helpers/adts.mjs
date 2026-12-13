// ADTS framing for raw AAC-LC mono frames, so that other tools can read our AAC.

const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/**
 * Puts a 7-byte ADTS header (AAC-LC, mono, no CRC) before each raw frame.
 * @param {{ sampleRate: number, frames: { data: Uint8Array }[] }} input
 * @returns {Uint8Array}
 */
export function toAdts({ sampleRate, frames }) {
  const index = RATES.indexOf(sampleRate);
  if (index < 0) throw new RangeError(`no ADTS frequency index for ${sampleRate} Hz`);
  const out = new Uint8Array(frames.reduce((n, f) => n + 7 + f.data.length, 0));
  let at = 0;
  for (const { data } of frames) {
    const length = 7 + data.length;
    out.set([
      0xff,
      0xf1, // MPEG-4, layer 0, no CRC
      (1 << 6) | (index << 2), // profile AAC-LC (object type 2 - 1), channel configuration bit 2 = 0
      (1 << 6) | (length >> 11), // channel configuration 1 (mono)
      (length >> 3) & 0xff,
      ((length & 7) << 5) | 0x1f, // buffer fullness 0x7ff: variable bit rate
      0xfc, // one raw data block
    ], at);
    out.set(data, at + 7);
    at += length;
  }
  return out;
}
