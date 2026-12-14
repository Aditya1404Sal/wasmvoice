// A small MP4 writer for AAC audio: raw AAC frames in, a playable .m4a out.
// Boxes have 32-bit sizes. All frames go into one chunk in a single mdat after moov.
// The box writers are exported for the M4B writer (m4b.js).

const encoder = new TextEncoder();
const LIMIT = 2 ** 32;

/** @param {string} type four characters (latin1) @param {...Uint8Array} parts @returns {Uint8Array} */
export function box(type, ...parts) {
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

/** A full box with a version and 24 flag bits before the body. */
const versionBox = (type, version, flags, ...parts) =>
  box(type, Uint8Array.of(version, flags >> 16, (flags >> 8) & 0xff, flags & 0xff), ...parts);

/** A full box of version 0. */
export const fullBox = (type, flags, ...parts) => versionBox(type, 0, flags, ...parts);

/** @param {ArrayLike<number>} words 32-bit big-endian values, any number of them @returns {Uint8Array} */
export function u32Array(words) {
  const out = new Uint8Array(words.length * 4);
  const view = new DataView(out.buffer);
  for (let i = 0; i < words.length; i++) view.setUint32(i * 4, words[i]);
  return out;
}

/** @param {...number} words 32-bit big-endian values @returns {Uint8Array} */
export const u32s = (...words) => u32Array(words);

/** A time field: 64 bits in a version 1 box, else 32 bits. */
function time(long, value) {
  if (!long) return u32s(value);
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value));
  return out;
}

const zeros = (n) => new Uint8Array(n);
const MATRIX = u32s(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);
export const ascii = (text) => encoder.encode(text);

/** The movie header. Times past 32 bits make it version 1. */
export function mvhd(timescale, duration, nextTrackId) {
  const long = duration >= LIMIT;
  return versionBox(
    "mvhd", long ? 1 : 0, 0,
    time(long, 0), time(long, 0), u32s(timescale), time(long, duration), u32s(0x00010000),
    Uint8Array.of(1, 0), zeros(10), // volume 1.0 and reserved
    MATRIX,
    zeros(24), // pre-defined
    u32s(nextTrackId),
  );
}

/** A track header; `volume` is 8.8 fixed point (0x0100 for audio, 0 otherwise). */
export function tkhd({ id, flags, duration, volume }) {
  const long = duration >= LIMIT;
  return versionBox(
    "tkhd", long ? 1 : 0, flags,
    time(long, 0), time(long, 0), u32s(id, 0), time(long, duration),
    zeros(8), Uint8Array.of(0, 0, 0, 0, volume >> 8, volume & 0xff, 0, 0), MATRIX, zeros(8),
  );
}

/** A media header with the language "und". */
export function mdhd(timescale, duration) {
  const long = duration >= LIMIT;
  return versionBox("mdhd", long ? 1 : 0, 0, time(long, 0), time(long, 0), u32s(timescale), time(long, duration), Uint8Array.of(0x55, 0xc4, 0, 0));
}

/** An edit list of one entry: play `duration` samples from media time `mediaTime`. */
function edts(duration, mediaTime) {
  // media_time is signed (version 0 holds it below 2^31), segment_duration is not.
  const long = duration >= LIMIT || mediaTime >= LIMIT / 2;
  return box("edts", versionBox("elst", long ? 1 : 0, 0, u32s(1), time(long, duration), time(long, mediaTime), u32s(0x00010000)));
}

/** The data information: the media is in this file. */
export const dinf = () => box("dinf", fullBox("dref", 0, u32s(1), fullBox("url ", 1)));

/** The handler box of a track. */
export const hdlr = (type, name) => fullBox("hdlr", 0, zeros(4), ascii(type), zeros(12), ascii(name), zeros(1));

/** The esds box: ES descriptor > decoder config (MPEG-4 audio) > decoder specific info (the config), plus SL config. */
function esds(config) {
  const info = Uint8Array.of(0x05, config.length, ...config);
  const decoder = Uint8Array.of(0x04, 13 + info.length, 0x40, 0x15, ...zeros(11), ...info);
  const es = Uint8Array.of(0x03, 3 + decoder.length + 3, 0, 0, 0, ...decoder, 0x06, 0x01, 0x02);
  return fullBox("esds", 0, es);
}

const hex = (n, digits) => n.toString(16).toUpperCase().padStart(digits, "0");

/** The iTunes-style metadata box with its items, such as the title and the gapless tag. */
export function metaBox(items) {
  const handler = fullBox("hdlr", 0, zeros(4), ascii("mdir"), ascii("appl"), zeros(9));
  return fullBox("meta", 0, handler, box("ilst", ...items));
}

/** A metadata item of the given data type (1 = UTF-8, 13 = JPEG, 14 = PNG), locale 0. */
export const dataItem = (type, dataType, bytes) => box(type, box("data", u32s(dataType, 0), bytes));

export const textItem = (type, text) => dataItem(type, 1, encoder.encode(text));

/** Apple's gapless tag: encoder delay, padding at the end and the real sample count, as iTunes writes it. */
export function gaplessItem(priming, remainder, sampleCount) {
  const text = ` 00000000 ${hex(priming, 8)} ${hex(remainder, 8)} ${hex(sampleCount, 16)}` + " 00000000".repeat(8);
  return box(
    "----",
    fullBox("mean", 0, ascii("com.apple.iTunes")),
    fullBox("name", 0, ascii("iTunSMPB")),
    box("data", u32s(1, 0), ascii(text)),
  );
}

/**
 * The AAC track, id 1.
 * @param {{ sampleRate: number, channels: number, audioSpecificConfig: Uint8Array, sizes: ArrayLike<number>,
 *   runs: [number, number][], duration: number, priming?: number, chunks: { offset: number, count: number }[],
 *   chapterTrack?: number }} track
 *   `runs` are the stts entries (frame count, frame duration); `duration` is the track duration in samples; with
 *   `priming` the track gets an edit list that plays `duration` samples from `priming` on; `chunks` are the file offset
 *   and the frame count of each chunk; `chapterTrack` is the id of a QuickTime chapter track.
 * @returns {Uint8Array}
 */
export function audioTrak({ sampleRate, channels, audioSpecificConfig, sizes, runs, duration, priming, chunks, chapterTrack }) {
  const mediaDuration = runs.reduce((n, [count, d]) => n + count * d, 0);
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
    fullBox("stts", 0, u32s(runs.length), u32Array(runs.flat())),
    fullBox("stsc", 0, u32s(chunks.length), u32Array(chunks.flatMap((c, i) => [i + 1, c.count, 1]))),
    fullBox("stsz", 0, u32s(0, sizes.length), u32Array(sizes)),
    fullBox("stco", 0, u32s(chunks.length), u32Array(chunks.map((c) => c.offset))),
  );
  const minf = box("minf", fullBox("smhd", 0, zeros(4)), dinf(), stbl);
  const mdia = box("mdia", mdhd(sampleRate, mediaDuration), hdlr("soun", "SoundHandler"), minf);
  return box(
    "trak",
    tkhd({ id: 1, flags: 3, duration, volume: 0x0100 }),
    ...(priming !== undefined ? [edts(duration, priming)] : []),
    ...(chapterTrack !== undefined ? [box("tref", box("chap", u32s(chapterTrack)))] : []),
    mdia,
  );
}

/** Count and duration of each run of equal frame durations. @returns {[number, number][]} */
function durationRuns(frames) {
  const runs = [];
  for (const { duration: d } of frames) {
    if (runs.at(-1)?.[1] === d) runs.at(-1)[0]++;
    else runs.push([1, d]);
  }
  return runs;
}

/** @returns {Uint8Array} the moov box; its size does not depend on `chunkOffset` */
function moov({ sampleRate, channels, audioSpecificConfig, frames, title, priming, sampleCount }, chunkOffset) {
  const runs = durationRuns(frames);
  const mediaDuration = runs.reduce((n, [count, d]) => n + count * d, 0);
  const edited = priming !== undefined && sampleCount !== undefined;
  const items = [];
  if (title) items.push(textItem("©nam", title));
  if (edited) items.push(gaplessItem(priming, Math.max(0, mediaDuration - priming - sampleCount), sampleCount));
  const duration = edited ? sampleCount : mediaDuration; // movie and track duration, in samples
  const trak = audioTrak({
    sampleRate, channels, audioSpecificConfig, sizes: frames.map((f) => f.data.length), runs, duration,
    priming: edited ? priming : undefined, chunks: [{ offset: chunkOffset, count: frames.length }],
  });
  return box("moov", mvhd(sampleRate, duration, 2), trak, ...(items.length ? [box("udta", metaBox(items))] : []));
}

/** The 8-byte header of an mdat box that holds `payload` bytes. */
export function mdatHeader(payload) {
  const header = box("mdat");
  new DataView(header.buffer).setUint32(0, 8 + payload);
  return header;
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
  const { frames } = input;
  if (frames.length === 0) throw new RangeError("there is no audio to write");
  const ftyp = box("ftyp", ascii("M4A "), u32s(0), ascii("M4A mp42isom"));
  const dataStart = ftyp.length + moov(input, 0).length + 8; // the frames start after the mdat header
  const audioBytes = frames.reduce((n, f) => n + f.data.length, 0);
  if (dataStart + audioBytes >= LIMIT) throw new RangeError("the audio is too large for one M4A file");
  const out = new Uint8Array(dataStart + audioBytes);
  out.set(ftyp, 0);
  out.set(moov(input, dataStart), ftyp.length);
  out.set(mdatHeader(audioBytes), dataStart - 8);
  let at = dataStart;
  for (const f of frames) {
    out.set(f.data, at);
    at += f.data.length;
  }
  return out;
}
