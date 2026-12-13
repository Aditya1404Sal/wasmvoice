import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildM4a } from "../site/js/audio/mp4.js";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { encodeWav } from "../site/js/audio/wav.js";
import { splitAdts } from "./helpers/adts.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const hasAfconvert = existsSync("/usr/bin/afconvert") && existsSync("/usr/bin/afinfo");

const u32 = (b, at) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);
const fourcc = (b, at) => String.fromCharCode(...b.subarray(at, at + 4));

/** @returns {{ type: string, start: number, end: number }[]} the boxes in [from, to) */
function boxes(file, from = 0, to = file.length) {
  const out = [];
  for (let at = from; at < to; ) {
    const size = u32(file, at);
    out.push({ type: fourcc(file, at + 4), start: at, end: at + size });
    at += size;
  }
  return out;
}

/** Finds a box by a path of types, for example ["moov", "trak", "mdia", "mdhd"]. @returns {{ start: number, end: number }} */
function find(file, path) {
  let from = 0;
  let to = file.length;
  let found;
  for (const type of path) {
    found = boxes(file, from, to).find((b) => b.type === type);
    assert.ok(found, `box ${type} is missing`);
    from = found.start + 8;
    to = found.end;
    if (type === "stsd") from += 8; // version/flags and entry count
    if (type === "mp4a") from += 28; // the audio sample entry fields before the child boxes
  }
  return found;
}

const sample = (n, fill) => ({ data: new Uint8Array(n).fill(fill), duration: 1024 });
const frames3 = [sample(5, 1), sample(7, 2), sample(9, 3)];
const config = Uint8Array.of(0x13, 0x08);
const build = (extra = {}) => buildM4a({ sampleRate: 24000, channels: 1, audioSpecificConfig: config, frames: frames3, ...extra });

test("the boxes are in the order ftyp, moov, mdat", () => {
  const file = build();
  assert.deepEqual(boxes(file).map((b) => b.type), ["ftyp", "moov", "mdat"]);
  assert.equal(boxes(file).at(-1).end, file.length);
});

test("the major brand is M4A", () => {
  assert.equal(fourcc(build(), 8), "M4A ");
});

test("mdat holds the frames, one after the other", () => {
  const file = build();
  const mdat = boxes(file).find((b) => b.type === "mdat");
  assert.deepEqual([...file.subarray(mdat.start + 8, mdat.end)], frames3.flatMap((f) => [...f.data]));
});

test("the sample sizes and the chunk offset point at the frames", () => {
  const file = build();
  const stsz = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stsz"]);
  const stco = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stco"]);
  assert.equal(u32(file, stsz.start + 16), 3);
  const sizes = [0, 1, 2].map((i) => u32(file, stsz.start + 20 + 4 * i));
  assert.deepEqual(sizes, [5, 7, 9]);
  assert.equal(u32(file, stco.start + 12), 1);
  let at = u32(file, stco.start + 16);
  frames3.forEach((frame, i) => {
    assert.deepEqual([...file.subarray(at, at + sizes[i])], [...frame.data]);
    at += sizes[i];
  });
});

test("the duration is the sum of the frame durations", () => {
  const file = build();
  const mdhd = find(file, ["moov", "trak", "mdia", "mdhd"]);
  assert.equal(u32(file, mdhd.start + 20), 24000);
  assert.equal(u32(file, mdhd.start + 24), 3072);
  const mvhd = find(file, ["moov", "mvhd"]);
  assert.equal(u32(file, mvhd.start + 20), 24000);
  assert.equal(u32(file, mvhd.start + 24), 3072);
});

test("a title is stored as the name item", () => {
  const file = build({ title: "Chapter one" });
  const text = Buffer.from(file).toString("latin1");
  assert.ok(text.includes("©nam"));
  assert.ok(Buffer.from(file).includes(Buffer.from("Chapter one", "utf8")));
});

test("a longer AudioSpecificConfig is stored whole in the esds", () => {
  const long = Uint8Array.of(0x13, 0x08, 0x56, 0xe5, 0x00);
  const file = build({ audioSpecificConfig: long });
  const esds = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stsd", "mp4a", "esds"]);
  const body = file.subarray(esds.start + 12, esds.end); // after size, type and version/flags
  assert.equal(body[0], 0x03);
  assert.equal(body[1], body.length - 2, "ES descriptor length covers the rest");
  const info = body.indexOf(0x05, 2);
  assert.equal(body[info + 1], 5);
  assert.deepEqual([...body.subarray(info + 2, info + 7)], [...long]);
  assert.deepEqual([...body.subarray(info + 7)], [0x06, 0x01, 0x02]);
});

test("macOS reads a real AAC file that we wrote", { skip: !hasAfconvert }, () => {
  const dir = mkdtempSync(join(tmpdir(), "mp4-"));
  try {
    const pcm = new Int16Array(48000);
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / 24000));
    writeFileSync(join(dir, "in.wav"), encodeWav({ sampleRate: 24000, channels: 1, pcm }));
    execFileSync("afconvert", ["-f", "adts", "-d", "aac", join(dir, "in.wav"), join(dir, "out.aac")]);
    const split = splitAdts(readFileSync(join(dir, "out.aac")));
    const file = buildM4a({
      sampleRate: split.sampleRate,
      channels: split.channels,
      audioSpecificConfig: split.audioSpecificConfig,
      frames: split.frames.map((data) => ({ data, duration: 1024 })),
    });
    writeFileSync(join(dir, "out.m4a"), file);
    const info = execFileSync("afinfo", [join(dir, "out.m4a")]).toString();
    console.log(info.split("\n").filter((l) => /Data format|estimated duration/.test(l)).join("\n"));
    assert.match(info, /1 ch,\s+24000 Hz, '?aac '?/);
    assert.ok(Math.abs(Number(/estimated duration: ([0-9.]+)/.exec(info)[1]) - 2.0) < 0.15);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("macOS reads a file made with our encoder and its 5-byte config", { skip: !hasAfconvert }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "mp4-"));
  try {
    const pcm = new Int16Array(48000);
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / 24000));
    const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
    const frames = [...enc.encode(pcm), ...enc.flush()];
    const file = buildM4a({ sampleRate: 24000, channels: 1, audioSpecificConfig: enc.audioSpecificConfig, frames });
    enc.close();
    writeFileSync(join(dir, "enc.m4a"), file);
    const info = execFileSync("afinfo", [join(dir, "enc.m4a")]).toString();
    console.log(info.split("\n").filter((l) => /Data format|estimated duration/.test(l)).join("\n"));
    assert.match(info, /1 ch,\s+24000 Hz, '?aac '?/);
    assert.ok(Math.abs(Number(/estimated duration: ([0-9.]+)/.exec(info)[1]) - 2.0) < 0.15);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
