import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildM4a } from "../site/js/audio/mp4.js";
import { moovEnd, readM4aHead } from "../site/js/audio/mp4-read.js";
import { buildM4b, m4bParts } from "../site/js/audio/m4b.js";
import { joinSegmentBytes } from "../site/js/audio/segment.js";
import { createSegmentEncoder } from "../site/js/audio/segment-encode.js";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { encodeWav } from "../site/js/audio/wav.js";
import { audioFacts, SILENCE_RMS } from "../tools/browser/audio-check.mjs";
import { boxes, childrenOf, find, fourcc, u32, u64 } from "./helpers/mp4-boxes.mjs";
import { NO_AAC } from "./helpers/built.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const createEncoder = (options) => createAacEncoder({ ...options, loadModule });
const hasAfconvert = existsSync("/usr/bin/afconvert") && existsSync("/usr/bin/afinfo");
const hasSwift = existsSync("/usr/bin/swift");
const READ_CHAPTERS = new URL("./helpers/read-chapters.swift", import.meta.url).pathname;

const asc = Uint8Array.of(0x13, 0x08);
const ENCD = [0x00, 0x00, 0x00, 0x0c, 0x65, 0x6e, 0x63, 0x64, 0x00, 0x00, 0x01, 0x00];
const sum = (list) => list.reduce((n, v) => n + v, 0);
const text = (bytes) => Buffer.from(bytes).toString();

/** The whole file: head, then each chapter's frame bytes (chapter k's bytes are k + 1), then tail. */
function assemble({ head, tail }, list = chapters) {
  const frames = list.map((c, k) => new Uint8Array(sum(c.sizes)).fill(k + 1));
  return new Uint8Array(Buffer.concat([head, ...frames, tail]));
}

/** @returns {{ type: string, start: number, end: number }[]} the two trak boxes */
const traks = (file) => childrenOf(file, find(file, ["moov"])).filter((b) => b.type === "trak");
const stbl = (file, trak, type) => find(file, ["mdia", "minf", "stbl", type], trak);
/** The u32 values of a full box body after version/flags, from `skip` words on. */
const words = (file, b, skip = 0) => Array.from({ length: (b.end - b.start - 12) / 4 - skip }, (_, i) => u32(file, b.start + 12 + 4 * (skip + i)));

/** @returns {{ start: number, title: string }[]} the Nero chapter list */
function nero(file) {
  const chpl = find(file, ["moov", "udta", "chpl"]);
  assert.equal(u32(file, chpl.start + 8), 0x01000000);
  assert.equal(u32(file, chpl.start + 12), 0);
  let at = chpl.start + 16;
  const count = file[at++];
  const out = [];
  for (let i = 0; i < count; i++) {
    const length = file[at + 8];
    out.push({ start: u64(file, at), title: text(file.subarray(at + 9, at + 9 + length)) });
    at += 9 + length;
  }
  assert.equal(at, chpl.end, "the list fills the chpl box");
  return out;
}

test("readM4aHead reads back what buildM4a wrote", () => {
  const frames = [5, 7, 9].map((n, i) => ({ data: new Uint8Array(n).fill(i + 1), duration: 1024 }));
  const file = buildM4a({ sampleRate: 24000, channels: 1, audioSpecificConfig: asc, frames, priming: 1024, sampleCount: 2000 });
  const head = readM4aHead(file.subarray(0, moovEnd(file)));
  assert.equal(head.sampleRate, 24000);
  assert.deepEqual([...head.audioSpecificConfig], [...asc]);
  assert.deepEqual(head.sizes, [5, 7, 9]);
  assert.equal(head.mediaDuration, 3072);
  assert.equal(head.priming, 1024);
  assert.equal(head.sampleCount, 2000);
  assert.deepEqual([...file.subarray(head.dataStart, head.dataEnd)], frames.flatMap((f) => [...f.data]));
});

test("moovEnd finds the end of moov from the first bytes", () => {
  const frames = [{ data: Uint8Array.of(1, 2, 3), duration: 1024 }];
  const file = buildM4a({ sampleRate: 24000, channels: 1, audioSpecificConfig: asc, frames });
  const [ftyp, moov] = boxes(file);
  assert.equal(moovEnd(file.subarray(0, ftyp.end + 8)), (ftyp.end - ftyp.start) + (moov.end - moov.start));
});

const chapters = [{ title: "One", sizes: Array(10).fill(5), mediaDuration: 10240 }, { title: "Two", sizes: Array(8).fill(6), mediaDuration: 8192 },
  { title: "Three", sizes: Array(4).fill(7), mediaDuration: 4096 }];
const m4b = (extra = {}) => buildM4b({ sampleRate: 24000, audioSpecificConfig: asc, chapters, priming: 1024, tailPadding: 100, title: "Book", author: "Writer", cover: null, ...extra });

test("an audio track, a chapter track and the boxes in order", () => {
  const parts = m4b();
  const file = assemble(parts);
  assert.equal(parts.totalBytes, file.length);
  assert.deepEqual(boxes(file).map((b) => b.type), ["ftyp", "moov", "mdat"]);
  assert.equal(boxes(file).at(-1).end, file.length);
  assert.equal(boxes(file).at(-1).start, parts.head.length - 8, "the mdat header ends the head");
  assert.equal(fourcc(file, 8), "M4B ");
  assert.equal(u32(file, 12), 0);
  assert.equal(text(file.subarray(16, boxes(file)[0].end)), "M4B mp42isom");
  assert.deepEqual(childrenOf(file, find(file, ["moov"])).map((b) => b.type), ["mvhd", "trak", "trak", "udta"]);
  assert.deepEqual(childrenOf(file, find(file, ["moov", "udta"])).map((b) => b.type), ["meta", "chpl"], "macOS reads meta only as the first box");
  const mvhd = find(file, ["moov", "mvhd"]);
  assert.equal(u32(file, mvhd.start + 20), 24000, "timescale");
  assert.equal(u32(file, mvhd.start + 24), 21404, "22528 - 1024 - 100");
  assert.equal(u32(file, mvhd.end - 4), 3, "next track id");
  const [audio, chapter] = traks(file);
  assert.equal(u32(file, find(file, ["tref", "chap"], audio).start + 8), 2);
  assert.equal(u32(file, find(file, ["tkhd"], audio).start + 20), 1);
  assert.equal(u32(file, find(file, ["tkhd"], audio).start + 28), 21404);
  const tkhd = find(file, ["tkhd"], chapter);
  assert.equal(u32(file, tkhd.start + 8), 2, "version 0, flags 2: in the movie, not enabled");
  assert.equal(u32(file, tkhd.start + 20), 2);
  assert.equal(u32(file, tkhd.start + 28), 21404);
  assert.equal(fourcc(file, find(file, ["mdia", "hdlr"], audio).start + 16), "soun");
  assert.equal(fourcc(file, find(file, ["mdia", "hdlr"], chapter).start + 16), "text");
  assert.deepEqual(childrenOf(file, find(file, ["mdia", "minf"], chapter)).map((b) => b.type), ["gmhd", "dinf", "stbl"]);
  const mdhd = find(file, ["mdia", "mdhd"], chapter);
  assert.deepEqual([u32(file, mdhd.start + 20), u32(file, mdhd.start + 24)], [24000, 21404]);
  assert.equal(u32(file, mdhd.start + 28) >>> 16, 0x55c4, "language und");
});

test("chapter starts skip the priming once", () => {
  const file = assemble(m4b());
  const [, chapter] = traks(file);
  assert.deepEqual(words(file, stbl(file, chapter, "stts")), [3, 1, 9216, 1, 8192, 1, 3996]);
  const list = nero(file);
  assert.deepEqual(list.map((c) => c.start), [0, 3840000, 7253333]);
  assert.deepEqual(list.map((c) => c.title), ["One", "Two", "Three"]);
});

test("the audio chunk offsets point at each chapter's frames", () => {
  const file = assemble(m4b());
  const [audio] = traks(file);
  const offsets = words(file, stbl(file, audio, "stco"), 1);
  assert.equal(offsets.length, 3);
  offsets.forEach((offset, k) => {
    const n = sum(chapters[k].sizes);
    assert.deepEqual([...file.subarray(offset, offset + n)], Array(n).fill(k + 1), `chapter ${k + 1}`);
  });
  assert.deepEqual(words(file, stbl(file, audio, "stsc")), [3, 1, 10, 1, 2, 8, 1, 3, 4, 1]);
  assert.deepEqual(words(file, stbl(file, audio, "stsz")), [0, 22, ...chapters.flatMap((c) => c.sizes)]);
  assert.deepEqual(words(file, stbl(file, audio, "stts")), [1, 22, 1024]);
  assert.deepEqual(words(file, find(file, ["edts", "elst"], audio)), [1, 21404, 1024, 0x00010000]);
  assert.equal(u32(file, find(file, ["mdia", "mdhd"], audio).start + 24), 22528);
});

test("the chapter text samples hold the titles", () => {
  const parts = m4b();
  const samples = chapters.map((c) => [0, c.title.length, ...Buffer.from(c.title), ...ENCD]);
  assert.deepEqual([...parts.tail], samples.flat());
  const file = assemble(parts);
  const [, chapter] = traks(file);
  const offset = parts.head.length + sum(chapters.map((c) => sum(c.sizes)));
  assert.deepEqual(words(file, stbl(file, chapter, "stco")), [1, offset]);
  assert.deepEqual(words(file, stbl(file, chapter, "stsc")), [1, 1, 3, 1]);
  assert.deepEqual(words(file, stbl(file, chapter, "stsz")), [0, 3, ...samples.map((s) => s.length)]);
  assert.deepEqual([...file.subarray(offset)], [...parts.tail]);
  const stsd = stbl(file, chapter, "stsd");
  const entry = find(file, ["text"], stsd);
  assert.equal(entry.end - entry.start, 8 + 8 + 43);
  assert.deepEqual([...file.subarray(entry.start + 8, entry.end)], [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, ...Array(35).fill(0)]);
});

test("title, author and cover are in the metadata", () => {
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
  const items = (file) => {
    const ilst = find(file, ["moov", "udta", "meta", "ilst"]);
    return Object.fromEntries(childrenOf(file, ilst).filter((b) => b.type !== "----").map((b) => {
      const data = find(file, ["data"], b);
      return [b.type, { type: u32(file, data.start + 8), bytes: file.subarray(data.start + 16, data.end) }];
    }));
  };
  const file = assemble(m4b({ cover: { type: "image/png", bytes: png } }));
  const got = items(file);
  for (const type of ["©nam", "©alb"]) assert.deepEqual([got[type].type, text(got[type].bytes)], [1, "Book"], type);
  assert.deepEqual([got["©ART"].type, text(got["©ART"].bytes)], [1, "Writer"]);
  assert.equal(got.covr.type, 14);
  assert.deepEqual([...got.covr.bytes], [...png]);
  assert.equal(items(assemble(m4b({ cover: { type: "image/jpeg", bytes: png } }))).covr.type, 13);
  const plain = items(assemble(m4b({ author: "" })));
  assert.deepEqual(Object.keys(plain), ["©nam", "©alb"], "no author item and no cover item");
  assert.ok(Buffer.from(file).includes(" 00000000 00000400 00000064 000000000000539C"), "iTunSMPB: priming, tail padding, D");
});

test("more than 255 chapters: the Nero list keeps 255, the chapter track keeps all", () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ title: `Chapter ${i + 1}`, sizes: [5, 5], mediaDuration: 2048 }));
  const parts = m4b({ chapters: many });
  const file = assemble(parts, many);
  const list = nero(file);
  assert.equal(list.length, 255);
  assert.deepEqual([list[0], list[1], list[254]], [{ start: 0, title: "Chapter 1" }, { start: 426667, title: "Chapter 2" },
    { start: Math.round(((254 * 2048 - 1024) * 1e7) / 24000), title: "Chapter 255" }]);
  const [audio, chapter] = traks(file);
  assert.equal(u32(file, stbl(file, chapter, "stsz").start + 16), 300);
  assert.equal(u32(file, stbl(file, chapter, "stts").start + 12), 300);
  assert.ok(Buffer.from(parts.tail).includes("Chapter 300"));
  assert.equal(u32(file, stbl(file, audio, "stco").start + 12), 300);
  assert.equal(u32(file, stbl(file, audio, "stsc").start + 12), 300);
});

test("a long title is cut at 255 bytes on a character boundary in chpl", () => {
  const long = "é".repeat(200);
  const parts = m4b({ chapters: [{ ...chapters[0], title: long }, ...chapters.slice(1)] });
  const [first] = nero(assemble(parts));
  assert.equal(Buffer.byteLength(first.title), 254);
  assert.equal(first.title, "é".repeat(127));
  assert.deepEqual([...parts.tail.subarray(0, 2 + 400)], [1, 144, ...Buffer.from(long)], "the chapter track keeps the whole title");
});

test("no chapters, and 4 GiB or more, are refused", () => {
  assert.throws(() => m4b({ chapters: [] }), { name: "RangeError", message: "the audiobook has no chapters" });
  assert.throws(() => m4b({ chapters: [{ title: "x", sizes: [0xffffffff, 1], mediaDuration: 2048 }] }), { name: "RangeError", message: /too large/ });
});

/** A chapter M4A as the encoder writes it, with this rate and config. */
const chapterM4a = (sampleRate, audioSpecificConfig) => new Blob([buildM4a({
  sampleRate, channels: 1, audioSpecificConfig, priming: 1024, sampleCount: 2000,
  frames: [5, 7, 9].map((n) => ({ data: new Uint8Array(n), duration: 1024 })),
})]);

test("m4bParts refuses a chapter with another sample rate or another AAC config", async () => {
  const book = (second) => m4bParts({ chapters: [{ title: "One", file: chapterM4a(24000, asc) }, { title: "Two", file: second }], title: "B", author: "W", cover: null });
  await book(chapterM4a(24000, asc));
  const differs = { name: "RangeError", message: "chapter 2 was encoded differently from chapter 1" };
  await assert.rejects(book(chapterM4a(44100, asc)), differs);
  await assert.rejects(book(chapterM4a(24000, Uint8Array.of(0x13, 0x10))), differs);
  await assert.rejects(m4bParts({ chapters: [], title: "B", author: "W", cover: null }), { name: "RangeError", message: "the audiobook has no chapters" });
});

test("a book longer than 2^32 samples gets 64-bit times", () => {
  const half = 2 ** 31 + 1024;
  const long = [{ title: "A", sizes: [5, 5], mediaDuration: half }, { title: "B", sizes: [6, 6], mediaDuration: half }];
  const file = assemble(m4b({ chapters: long }), long);
  const D = 2 * half - 1024 - 100;
  const mvhd = find(file, ["moov", "mvhd"]);
  assert.deepEqual([file[mvhd.start + 8], u32(file, mvhd.start + 28), u64(file, mvhd.start + 32)], [1, 24000, D]);
  const [audio, chapter] = traks(file);
  for (const trak of [audio, chapter]) {
    const tkhd = find(file, ["tkhd"], trak);
    assert.deepEqual([file[tkhd.start + 8], u64(file, tkhd.start + 36)], [1, D]);
  }
  const mdhd = (trak) => find(file, ["mdia", "mdhd"], trak);
  assert.deepEqual([file[mdhd(audio).start + 8], u32(file, mdhd(audio).start + 28), u64(file, mdhd(audio).start + 32)], [1, 24000, 2 * half]);
  assert.deepEqual([file[mdhd(chapter).start + 8], u64(file, mdhd(chapter).start + 32)], [1, D]);
  const elst = find(file, ["edts", "elst"], audio);
  assert.deepEqual([file[elst.start + 8], u64(file, elst.start + 16), u64(file, elst.start + 24)], [1, D, 1024]);
  assert.deepEqual(words(file, stbl(file, chapter, "stts")), [2, 1, 2 ** 31, 1, D - 2 ** 31]);
  assert.deepEqual(words(file, stbl(file, audio, "stts")), [1, 4, half / 2]);
  assert.throws(() => m4b({ chapters: [{ title: "x", sizes: [5, 5], mediaDuration: 2 ** 33 }] }), { name: "RangeError", message: /too long/ }, "one chapter past 2^32 samples");
});

const tone = (seconds) => {
  const pcm = new Int16Array(24000 * seconds);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / 24000));
  return pcm;
};

let real = null;
after(() => real && rmSync(real.dir, { recursive: true, force: true }));

/** Two chapters made like the book path makes them (one segment each, joined), as one M4B file; made once. */
async function realBook() {
  if (real) return real;
  const chapterFile = async (seconds) => {
    const encoder = await createSegmentEncoder({ sampleRate: 24000, createEncoder });
    encoder.pushWav(encodeWav({ sampleRate: 24000, channels: 1, pcm: tone(seconds) }));
    return joinSegmentBytes([encoder.finish()], { sampleRate: 24000 }).m4a;
  };
  const m4as = [await chapterFile(1), await chapterFile(2)];
  const heads = m4as.map((m4a) => readM4aHead(m4a));
  const { head, tail, ranges } = await m4bParts({
    chapters: [{ title: "One", file: new Blob([m4as[0]]) }, { title: "Two", file: new Blob([m4as[1]]) }],
    title: "Book", author: "Writer", cover: null,
  });
  const dir = mkdtempSync(join(tmpdir(), "m4b-"));
  const path = join(dir, "book.m4b");
  writeFileSync(path, Buffer.concat([head, ...m4as.map((m4a, i) => m4a.subarray(ranges[i].start, ranges[i].end)), tail]));
  const [a, b] = heads;
  const D = a.mediaDuration + b.mediaDuration - a.priming - (b.mediaDuration - b.priming - b.sampleCount);
  real = { dir, path, D, s1: a.mediaDuration - a.priming };
  return real;
}

test("macOS reads the M4B with its length", { skip: NO_AAC || !hasAfconvert }, async () => {
  const { path, D } = await realBook();
  const info = execFileSync("afinfo", [path]).toString();
  const seconds = Number(/estimated duration: ([0-9.]+)/.exec(info)[1]);
  assert.match(info, /1 ch,\s+24000 Hz, '?aac '?/);
  assert.ok(Math.abs(seconds - D / 24000) < 0.01, `afinfo says ${seconds} s, D is ${D / 24000} s`);
  const facts = await audioFacts(path);
  assert.ok(Math.abs(facts.seconds - D / 24000) < 0.01, `decoded ${facts.seconds} s`);
  assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
});

test("AVFoundation shows the chapter titles and times", { skip: NO_AAC || !hasSwift }, async () => {
  const { path, s1 } = await realBook();
  const out = execFileSync("/usr/bin/swift", [READ_CHAPTERS, path], { timeout: 120_000 }).toString();
  const list = out.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.deepEqual(list.map((c) => c.title), ["One", "Two"], out);
  assert.ok(Math.abs(list[0].start) < 0.01, `chapter 1 starts at ${list[0].start} s`);
  assert.ok(Math.abs(list[1].start - s1 / 24000) < 0.01, `chapter 2 starts at ${list[1].start} s, s1 is ${s1 / 24000} s`);
});

test("a chapter whose frames differ in length is refused", () => {
  const frames = [{ data: Uint8Array.of(1), duration: 1024 }, { data: Uint8Array.of(2), duration: 512 }];
  const file = buildM4a({ sampleRate: 24000, channels: 1, audioSpecificConfig: asc, frames });
  assert.throws(() => readM4aHead(file.subarray(0, moovEnd(file))), TypeError);
});
