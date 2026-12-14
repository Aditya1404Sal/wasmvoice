// Reads back the head of an .m4a file that buildM4a (mp4.js) wrote: the frame sizes, the times and where the frames are.

const fourcc = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** True when two byte arrays hold the same bytes. */
export const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The offset where the moov box ends, from the top-level box headers before it (ftyp, then moov).
 * @param {Uint8Array} prefix the first bytes of the file, at least up to the moov header
 * @returns {number}
 */
export function moovEnd(prefix) {
  const view = viewOf(prefix);
  for (let at = 0; at + 8 <= prefix.length; ) {
    const size = view.getUint32(at);
    if (size < 8) break;
    if (fourcc(prefix, at + 4) === "moov") return at + size;
    at += size;
  }
  throw new TypeError("no moov box at the start of the file");
}

/** The decoder specific info (tag 5) in the esds descriptors that buildM4a writes. */
function decoderConfig(bytes, at, end) {
  /** Reads a descriptor tag and its size (1 to 4 bytes of 7 bits each). */
  const header = () => {
    const tag = bytes[at++];
    let size = 0;
    for (let i = 0; i < 4; i++) {
      const b = bytes[at++];
      size = (size << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return { tag, size };
  };
  if (header().tag !== 0x03 || bytes[at + 2] !== 0) throw new TypeError("the esds has no plain ES descriptor");
  at += 3; // ES id and flags
  if (header().tag !== 0x04) throw new TypeError("the esds has no decoder config");
  at += 13; // object type, stream type, buffer size, bitrates
  const info = header();
  if (info.tag !== 0x05 || at + info.size > end) throw new TypeError("the esds has no decoder specific info");
  return bytes.slice(at, at + info.size);
}

/**
 * Reads the head of a one-chunk .m4a file that buildM4a wrote.
 * @param {Uint8Array} bytes the file from its start, at least up to the end of moov
 * @returns {{ sampleRate: number, audioSpecificConfig: Uint8Array, sizes: number[], mediaDuration: number,
 *   priming: number, sampleCount: number, dataStart: number, dataEnd: number }}
 *   `priming` and `sampleCount` come from the edit list (media time and segment duration); without one, nothing is
 *   skipped. `[dataStart, dataEnd)` is the byte range of the frames in the file.
 */
export function readM4aHead(bytes) {
  const view = viewOf(bytes);
  /** @returns {{ start: number, end: number } | null} the body of the first box of `type` in `within` */
  const find = (within, type, skip = 0) => {
    for (let at = within.start; at + 8 <= within.end; ) {
      const size = view.getUint32(at);
      if (size < 8 || at + size > within.end) break;
      if (fourcc(bytes, at + 4) === type) return { start: at + 8 + skip, end: at + size };
      at += size;
    }
    return null;
  };
  const get = (within, type, skip) => {
    const found = find(within, type, skip);
    if (!found) throw new TypeError(`the file has no ${type} box where one belongs`);
    return found;
  };
  /** A time field of a version 0 (32 bits) or version 1 (64 bits) box. */
  const time = (at, long) => (long ? Number(view.getBigUint64(at)) : view.getUint32(at));

  const trak = get(get({ start: 0, end: bytes.length }, "moov"), "trak");
  const mdia = get(trak, "mdia");
  const stbl = get(get(mdia, "minf"), "stbl");

  const mdhd = get(mdia, "mdhd");
  const mdhdLong = bytes[mdhd.start] === 1;
  const sampleRate = view.getUint32(mdhd.start + (mdhdLong ? 20 : 12));
  const mediaDuration = time(mdhd.start + (mdhdLong ? 24 : 16), mdhdLong);

  const stsd = get(stbl, "stsd", 8); // version/flags and entry count
  const esds = get(get(stsd, "mp4a", 28), "esds"); // the audio sample entry fields come before esds
  const audioSpecificConfig = decoderConfig(bytes, esds.start + 4, esds.end);

  const stsz = get(stbl, "stsz");
  const fixed = view.getUint32(stsz.start + 4);
  const count = view.getUint32(stsz.start + 8);
  const sizes = new Array(count);
  for (let i = 0; i < count; i++) sizes[i] = fixed || view.getUint32(stsz.start + 12 + 4 * i);

  // The M4B writer takes one frame length for each chapter (m4b.js): one stts entry.
  if (view.getUint32(get(stbl, "stts").start + 4) !== 1) throw new TypeError("the frames of the file differ in length");
  const stco = get(stbl, "stco");
  if (view.getUint32(stco.start + 4) !== 1) throw new TypeError("the file has more than one chunk");
  const dataStart = view.getUint32(stco.start + 8);
  const dataEnd = dataStart + sizes.reduce((n, s) => n + s, 0);

  let priming = 0;
  let sampleCount = mediaDuration;
  const edts = find(trak, "edts");
  if (edts) {
    const elst = get(edts, "elst");
    const long = bytes[elst.start] === 1;
    sampleCount = time(elst.start + 8, long);
    priming = time(elst.start + (long ? 16 : 12), long);
  }
  return { sampleRate, audioSpecificConfig, sizes, mediaDuration, priming, sampleCount, dataStart, dataEnd };
}
