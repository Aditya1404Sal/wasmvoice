// A small MP4 writer for AAC audio: raw AAC frames in, a playable .m4a out.
// Boxes have 32-bit sizes. All frames go into one chunk in a single mdat after moov.

const encoder = new TextEncoder();

/** @param {string} type four characters (latin1) @param {...Uint8Array} parts @returns {Uint8Array} */
function box(type, ...parts) {
  const size = 8 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A full box: version 0 and 24 flag bits before the body. */
const fullBox = (type, flags, ...parts) =>
  box(type, Uint8Array.of(0, flags >> 16, (flags >> 8) & 0xff, flags & 0xff), ...parts);

/** @param {...number} words 32-bit big-endian values @returns {Uint8Array} */
function u32s(...words) {
  const out = new Uint8Array(words.length * 4);
  const view = new DataView(out.buffer);
  words.forEach((w, i) => view.setUint32(i * 4, w));
  return out;
}

const zeros = (n) => new Uint8Array(n);
const MATRIX = u32s(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);

/** The esds box: ES descriptor > decoder config (MPEG-4 audio) > decoder specific info (the config), plus SL config. */
function esds(config) {
  const info = Uint8Array.of(0x05, config.length, ...config);
  const decoder = Uint8Array.of(0x04, 13 + info.length, 0x40, 0x15, ...zeros(11), ...info);
  const es = Uint8Array.of(0x03, 3 + decoder.length + 3, 0, 0, 0, ...decoder, 0x06, 0x01, 0x02);
  return fullBox("esds", 0, es);
}

const ascii = (text) => encoder.encode(text);
const hex = (n, digits) => n.toString(16).toUpperCase().padStart(digits, "0");

/** The iTunes-style metadata: items such as the title and the gapless tag. */
function metaBoxes(items) {
  const hdlr = fullBox("hdlr", 0, zeros(4), ascii("mdir"), ascii("appl"), zeros(9));
  return box("udta", fullBox("meta", 0, hdlr, box("ilst", ...items)));
}

const textItem = (type, text) => box(type, box("data", u32s(1, 0), encoder.encode(text))); // type 1 = UTF-8, locale 0

/** Apple's gapless tag: encoder delay, padding at the end and the real sample count, as iTunes writes it. */
function gaplessItem(priming, remainder, sampleCount) {
  const text = ` 00000000 ${hex(priming, 8)} ${hex(remainder, 8)} ${hex(sampleCount, 16)}` + " 00000000".repeat(8);
  return box(
    "----",
    fullBox("mean", 0, ascii("com.apple.iTunes")),
    fullBox("name", 0, ascii("iTunSMPB")),
    box("data", u32s(1, 0), ascii(text)),
  );
}

/** @returns {Uint8Array} the moov box; its size does not depend on `chunkOffset` */
function moov({ sampleRate, channels, audioSpecificConfig, frames, title, priming, sampleCount }, chunkOffset) {
  const mediaDuration = frames.reduce((n, f) => n + f.duration, 0);
  const edited = priming !== undefined && sampleCount !== undefined;
  const items = [];
  if (title) items.push(textItem("\u00a9nam", title));
  if (edited) items.push(gaplessItem(priming, mediaDuration - priming - sampleCount, sampleCount));
  const duration = edited ? sampleCount : mediaDuration; // movie and track duration, in samples
  /** @type {[number, number][]} count and duration of each run of equal frame durations */
  const runs = [];
  for (const { duration: d } of frames) {
    if (runs.at(-1)?.[1] === d) runs.at(-1)[0]++;
    else runs.push([1, d]);
  }
  const mp4a = box(
    "mp4a",
    zeros(6), Uint8Array.of(0, 1), // reserved, data reference index
    zeros(8), // version, revision, vendor
    Uint8Array.of(0, channels, 0, 16), // channel count, sample size
    zeros(4), // compression id, packet size
    u32s(sampleRate * 65536), // 16.16 fixed point
    esds(audioSpecificConfig),
  );
  const stbl = box(
    "stbl",
    fullBox("stsd", 0, u32s(1), mp4a),
    fullBox("stts", 0, u32s(runs.length, ...runs.flat())),
    fullBox("stsc", 0, u32s(1, 1, frames.length, 1)),
    fullBox("stsz", 0, u32s(0, frames.length, ...frames.map((f) => f.data.length))),
    fullBox("stco", 0, u32s(1, chunkOffset)),
  );
  const minf = box(
    "minf",
    fullBox("smhd", 0, zeros(4)),
    box("dinf", fullBox("dref", 0, u32s(1), fullBox("url ", 1))),
    stbl,
  );
  const mdia = box(
    "mdia",
    fullBox("mdhd", 0, u32s(0, 0, sampleRate, mediaDuration), Uint8Array.of(0x55, 0xc4, 0, 0)), // language "und"
    fullBox("hdlr", 0, zeros(4), encoder.encode("soun"), zeros(12), encoder.encode("SoundHandler"), zeros(1)),
    minf,
  );
  const trak = box(
    "trak",
    fullBox("tkhd", 3, u32s(0, 0, 1, 0, duration), zeros(8), Uint8Array.of(0, 0, 0, 0, 1, 0, 0, 0), MATRIX, zeros(8)),
    ...(edited ? [box("edts", fullBox("elst", 0, u32s(1, sampleCount, priming, 0x00010000)))] : []),
    mdia,
  );
  const mvhd = fullBox(
    "mvhd",
    0,
    u32s(0, 0, sampleRate, duration, 0x00010000),
    Uint8Array.of(1, 0), zeros(10), // volume 1.0 and reserved
    MATRIX,
    zeros(24), // pre-defined
    u32s(2), // next track id
  );
  return box("moov", mvhd, trak, ...(items.length ? [metaBoxes(items)] : []));
}

/**
 * Writes an .m4a file: ftyp, moov, mdat.
 * @param {{ sampleRate: number, channels: number, audioSpecificConfig: Uint8Array,
 *   frames: { data: Uint8Array, duration: number }[], title?: string, priming?: number, sampleCount?: number }} input
 *   `duration` is in samples. With `priming` (samples to skip) and `sampleCount` (samples to play) the track gets an
 *   edit list, so players drop the encoder delay and the padding at the end.
 * @returns {Uint8Array}
 */
export function buildM4a(input) {
  const ftyp = box("ftyp", encoder.encode("M4A "), u32s(0), encoder.encode("M4A mp42isom"));
  const moovSize = moov(input, 0).length;
  const moovBox = moov(input, ftyp.length + moovSize + 8); // the frames start after the mdat header
  const mdat = box("mdat", ...input.frames.map((f) => f.data));
  const out = new Uint8Array(ftyp.length + moovBox.length + mdat.length);
  out.set(ftyp, 0);
  out.set(moovBox, ftyp.length);
  out.set(mdat, ftyp.length + moovBox.length);
  return out;
}
