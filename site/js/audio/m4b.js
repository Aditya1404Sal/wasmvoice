// The M4B audiobook: the chapter M4As' frames in one file, with chapter marks in both forms that players read
// (a QuickTime chapter track for Apple, the Nero chpl list for FFmpeg-based players), title, author and cover.
// The file is head + each chapter's frame bytes + tail, so the chapter audio never has to be in memory here.
import {
  ascii, audioTrak, box, dataItem, dinf, fullBox, gaplessItem, hdlr, mdatHeader, mdhd, metaBox, mvhd, textItem, tkhd,
  u32Array, u32s,
} from "./mp4.js";
import { moovEnd, readM4aHead, sameBytes } from "./mp4-read.js";

const LIMIT = 2 ** 32;
// The encoder worker passes only the message to the page, so the page knows this error by its text.
export const M4B_TOO_LARGE = "the audiobook is too large for one M4B file";
const NERO_MAX = 255;
const HEAD_READ = 64 * 1024;
const COVER_TYPES = { "image/jpeg": 13, "image/png": 14 };
const utf8 = new TextEncoder();

/** Follows every text sample of the chapter track: the text encoding is UTF-8. */
const ENCD = Uint8Array.of(0x00, 0x00, 0x00, 0x0c, 0x65, 0x6e, 0x63, 0x64, 0x00, 0x00, 0x01, 0x00);

/** The media header of the chapter track, copied from FFmpeg's mov_write_gmhd_tag: gmin, then the text atom. */
const GMHD = box(
  "gmhd",
  fullBox("gmin", 0, Uint8Array.of(0x00, 0x40, 0x80, 0x00, 0x80, 0x00, 0x80, 0x00, 0, 0, 0, 0)), // graphics mode, opcolor, balance
  box("text", Uint8Array.of(0, 1), u32s(0, 0, 0, 1, 0, 0, 0, 0x4000), Uint8Array.of(0, 0)),
);

/** The text sample entry: reserved, data reference index 1, the QuickTime text description (justification 1). */
const TEXT_ENTRY = box("text", new Uint8Array(6), Uint8Array.of(0, 1), u32s(0, 1), new Uint8Array(35));

/** UTF-8 bytes cut to at most `max` bytes at a character boundary. */
function cutUtf8(bytes, max) {
  if (bytes.length <= max) return bytes;
  let end = max;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end);
}

/** A u64 start in units of 100 ns, rounded. */
function start100ns(samples, sampleRate) {
  const rate = BigInt(sampleRate);
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, (BigInt(samples) * 20_000_000n + rate) / (2n * rate));
  return out;
}

/** The Nero chapter list: the first 255 chapters, titles cut to 255 bytes. */
function chpl(titles, starts, sampleRate) {
  const count = Math.min(titles.length, NERO_MAX);
  const entries = [];
  for (let k = 0; k < count; k++) {
    const title = cutUtf8(titles[k], 255);
    entries.push(start100ns(starts[k], sampleRate), Uint8Array.of(title.length), title);
  }
  return box("chpl", u32s(0x01000000, 0), Uint8Array.of(count), concat(entries)); // version 1, then a reserved word
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The QuickTime chapter track, id 2: one text sample for each chapter, all in one chunk at `offset`. */
function chapterTrak({ sampleRate, duration, lengths, sampleSizes, offset }) {
  const stbl = box(
    "stbl",
    fullBox("stsd", 0, u32s(1), TEXT_ENTRY),
    fullBox("stts", 0, u32s(lengths.length), u32Array(lengths.flatMap((d) => [1, d]))),
    fullBox("stsc", 0, u32s(1, 1, lengths.length, 1)),
    fullBox("stsz", 0, u32s(0, sampleSizes.length), u32Array(sampleSizes)),
    fullBox("stco", 0, u32s(1, offset)),
  );
  return box(
    "trak",
    tkhd({ id: 2, flags: 2, duration, volume: 0 }), // in the movie, not enabled
    box("mdia", mdhd(sampleRate, duration), hdlr("text", "SubtitleHandler"), box("minf", GMHD, dinf(), stbl)),
  );
}

/**
 * Writes an M4B audiobook from the frames of its chapter M4As.
 * @param {{ sampleRate: number, audioSpecificConfig: Uint8Array,
 *   chapters: { title: string, sizes: number[], mediaDuration: number }[], priming: number, tailPadding: number,
 *   title: string, author: string, cover: { type: "image/jpeg" | "image/png", bytes: Uint8Array } | null }} book
 *   `priming` is skipped at the start of the first chapter, `tailPadding` at the end of the last one; the primings and
 *   paddings between chapters stay in the audio.
 * @returns {{ head: Uint8Array, tail: Uint8Array, totalBytes: number }} the file is head, each chapter's frame bytes
 *   in order, then tail
 */
export function buildM4b({ sampleRate, audioSpecificConfig, chapters, priming, tailPadding, title, author, cover }) {
  if (chapters.length === 0) throw new RangeError("the audiobook has no chapters");
  // Times in samples: chapter k starts at the media time of its first frame, less the priming that is skipped.
  const starts = [];
  let mediaTotal = 0;
  for (const c of chapters) {
    starts.push(starts.length === 0 ? 0 : mediaTotal - priming);
    mediaTotal += c.mediaDuration;
  }
  const duration = mediaTotal - priming - tailPadding;
  const lengths = starts.map((s, k) => (k + 1 < starts.length ? starts[k + 1] : duration) - s);
  if (lengths.some((d) => d >= LIMIT)) throw new RangeError("a chapter is too long for one M4B file");

  const titles = chapters.map((c) => utf8.encode(c.title));
  const tail = concat(titles.flatMap((t) => [Uint8Array.of(t.length >> 8, t.length & 0xff), t, ENCD]));
  const sampleSizes = titles.map((t) => 2 + t.length + ENCD.length);
  const chapterBytes = chapters.map((c) => c.sizes.reduce((n, s) => n + s, 0));
  const audioBytes = chapterBytes.reduce((n, b) => n + b, 0);

  // The frame duration of each chapter, as stts runs. All frames of a chapter have one length (readM4aHead checks it).
  const runs = [];
  for (const c of chapters) {
    if (c.sizes.length === 0) continue;
    const d = c.mediaDuration / c.sizes.length;
    if (runs.at(-1)?.[1] === d) runs.at(-1)[0] += c.sizes.length;
    else runs.push([c.sizes.length, d]);
  }

  const items = [];
  if (title) items.push(textItem("©nam", title), textItem("©alb", title));
  if (author) items.push(textItem("©ART", author));
  if (cover) {
    const type = COVER_TYPES[cover.type];
    if (!type) throw new RangeError(`a cover of type ${cover.type} cannot go into the file`);
    items.push(dataItem("covr", type, cover.bytes));
  }
  items.push(gaplessItem(priming, tailPadding, duration));
  // meta goes first: macOS reads the gapless tag only from the first box of udta.
  const udta = box("udta", metaBox(items), chpl(titles, starts, sampleRate));

  const ftyp = box("ftyp", ascii("M4B "), u32s(0), ascii("M4B mp42isom"));
  /** @returns {Uint8Array} the moov box; its size does not depend on `dataStart` */
  const moov = (dataStart) => {
    const chunks = [];
    let offset = dataStart;
    chapters.forEach((c, k) => {
      chunks.push({ offset, count: c.sizes.length });
      offset += chapterBytes[k];
    });
    return box(
      "moov",
      mvhd(sampleRate, duration, 3),
      audioTrak({
        sampleRate, channels: 1, audioSpecificConfig, sizes: chapters.flatMap((c) => c.sizes), runs, duration, priming,
        chunks, chapterTrack: 2,
      }),
      chapterTrak({ sampleRate, duration, lengths, sampleSizes, offset }),
      udta,
    );
  };
  const dataStart = ftyp.length + moov(0).length + 8; // the frames start after the mdat header
  const totalBytes = dataStart + audioBytes + tail.length;
  if (totalBytes >= LIMIT) throw new RangeError(M4B_TOO_LARGE);
  const head = concat([ftyp, moov(dataStart), mdatHeader(audioBytes + tail.length)]);
  return { head, tail, totalBytes };
}

/** Reads the head of a chapter M4A: the first 64 KiB, and more when moov is longer. */
async function chapterHead(file) {
  const first = new Uint8Array(await file.slice(0, HEAD_READ).arrayBuffer());
  const end = moovEnd(first);
  return readM4aHead(end <= first.length ? first : new Uint8Array(await file.slice(0, end).arrayBuffer()));
}

/**
 * Plans an M4B from chapter M4A files: reads their heads, writes the M4B head and tail.
 * @param {{ chapters: { title: string, file: Blob }[], title: string, author: string,
 *   cover: { type: "image/jpeg" | "image/png", blob: Blob } | null }} book
 * @returns {Promise<{ head: Uint8Array, tail: Uint8Array, ranges: { start: number, end: number }[] }>} the file is
 *   head, then `file.slice(start, end)` of each chapter, then tail
 */
export async function m4bParts({ chapters, title, author, cover }) {
  if (chapters.length === 0) throw new RangeError("the audiobook has no chapters");
  const heads = [];
  for (const c of chapters) heads.push(await chapterHead(c.file));
  const first = heads[0];
  heads.forEach((h, i) => {
    if (h.sampleRate !== first.sampleRate || !sameBytes(h.audioSpecificConfig, first.audioSpecificConfig)) {
      throw new RangeError(`chapter ${i + 1} was encoded differently from chapter 1`);
    }
  });
  const last = heads.at(-1);
  const { head, tail } = buildM4b({
    sampleRate: first.sampleRate,
    audioSpecificConfig: first.audioSpecificConfig,
    chapters: heads.map((h, i) => ({ title: chapters[i].title, sizes: h.sizes, mediaDuration: h.mediaDuration })),
    priming: first.priming,
    tailPadding: last.mediaDuration - last.priming - last.sampleCount,
    title,
    author,
    cover: cover && { type: cover.type, bytes: new Uint8Array(await cover.blob.arrayBuffer()) },
  });
  return { head, tail, ranges: heads.map((h) => ({ start: h.dataStart, end: h.dataEnd })) };
}
