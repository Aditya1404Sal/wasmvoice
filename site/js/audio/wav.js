// 16-bit PCM WAV helpers.

/** WAV samples are little-endian; on such a machine an Int16Array's bytes are already in that order. */
const LITTLE_ENDIAN = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

/**
 * @param {Uint8Array} bytes
 * @returns {{ sampleRate: number, channels: number, pcm: Int16Array }}
 * @throws {TypeError} for anything but a whole 16-bit PCM WAV
 */
export function parseWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new TypeError("not a WAV file");
  let fmt = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) throw new TypeError("the WAV fmt chunk is cut short");
      // PCM: format tag 1, or the extensible tag 0xFFFE with the PCM sub-format (macOS afconvert writes that).
      const format = view.getUint16(body, true);
      const extensiblePcm = format === 0xfffe && size >= 40 && body + 26 <= bytes.length && view.getUint16(body + 24, true) === 1;
      if (format !== 1 && !extensiblePcm) throw new TypeError("only PCM WAV is supported");
      if (view.getUint16(body + 14, true) !== 16) throw new TypeError("only 16-bit PCM is supported");
      fmt = { channels: view.getUint16(body + 2, true), sampleRate: view.getUint32(body + 4, true) };
    } else if (id === "data") {
      if (!fmt) throw new TypeError("WAV data before fmt chunk");
      if (size > bytes.length - body) throw new TypeError("the WAV data chunk is longer than the file");
      const length = size & ~1;
      const pcm = new Int16Array(length / 2);
      for (let i = 0; i < pcm.length; i++) pcm[i] = view.getInt16(body + i * 2, true);
      return { ...fmt, pcm };
    }
    offset = body + size + (size & 1);
  }
  throw new TypeError("WAV has no data chunk");
}

/**
 * The seconds of speech in a WAV: the one definition of a job's audio seconds (the engine's samples, no gaps).
 * Read it before the bytes are transferred to a worker.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function wavSeconds(bytes) {
  const { sampleRate, channels, pcm } = parseWav(bytes);
  return pcm.length / channels / sampleRate;
}

/**
 * @param {{ sampleRate: number, channels: number, pcm: Int16Array }} wav
 * @returns {Uint8Array}
 */
export function encodeWav({ sampleRate, channels, pcm }) {
  const dataBytes = pcm.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const put = (o, s) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  put(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  put(36, "data");
  view.setUint32(40, dataBytes, true);
  if (LITTLE_ENDIAN) out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, dataBytes), 44);
  else for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
  return out;
}

/**
 * Joins the parts with `gapSamples` of silence between two parts.
 * @param {Int16Array[]} parts
 * @param {number} gapSamples
 * @returns {Int16Array}
 */
export function concatPcm(parts, gapSamples) {
  const total = parts.reduce((n, p) => n + p.length, 0) + gapSamples * Math.max(0, parts.length - 1);
  const out = new Int16Array(total);
  let at = 0;
  parts.forEach((p, i) => {
    if (i > 0) at += gapSamples;
    out.set(p, at);
    at += p.length;
  });
  return out;
}
