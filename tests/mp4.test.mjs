import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildM4a } from "../site/js/audio/mp4.js";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { encodeWav, parseWav } from "../site/js/audio/wav.js";
import { splitAdts } from "./helpers/adts.mjs";
import { boxes, find, fourcc, u32, u64 } from "./helpers/mp4-boxes.mjs";
import { NO_AAC } from "./helpers/built.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const hasAfconvert = existsSync("/usr/bin/afconvert") && existsSync("/usr/bin/afinfo");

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

/** @returns {Int16Array} the same white noise on every run */
function noise(count) {
  const pcm = new Int16Array(count);
  let x = 1;
  for (let i = 0; i < count; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    pcm[i] = ((x >>> 16) - 32768) >> 1;
  }
  return pcm;
}

/** @returns {number} the shift k (-limit..limit) where decoded[i + k] best matches input[i], over a window in the middle */
function bestOffset(input, decoded, limit = 3000) {
  const from = 8000;
  const length = 4000;
  let best = 0;
  let bestScore = -Infinity;
  for (let k = -limit; k <= limit; k++) {
    let score = 0;
    for (let i = from; i < from + length; i++) score += input[i] * decoded[i + k];
    if (score > bestScore) {
      bestScore = score;
      best = k;
    }
  }
  return best;
}

test("macOS plays a file made with our encoder from its first sample", { skip: NO_AAC || !hasAfconvert }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "mp4-"));
  try {
    const pcm = noise(48000);
    const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
    const frames = [...enc.encode(pcm), ...enc.flush()];
    const file = buildM4a({
      sampleRate: 24000,
      channels: 1,
      audioSpecificConfig: enc.audioSpecificConfig,
      frames,
      priming: enc.priming,
      sampleCount: pcm.length,
    });
    enc.close();
    writeFileSync(join(dir, "enc.m4a"), file);
    const info = execFileSync("afinfo", [join(dir, "enc.m4a")]).toString();
    console.log(info.split("\n").filter((l) => /Data format|estimated duration|valid frames/.test(l)).join("\n"));
    assert.match(info, /1 ch,\s+24000 Hz, '?aac '?/);
    assert.ok(Math.abs(Number(/estimated duration: ([0-9.]+)/.exec(info)[1]) - 2.0) < 0.01);

    execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16", join(dir, "enc.m4a"), join(dir, "dec.wav")]);
    const decoded = parseWav(readFileSync(join(dir, "dec.wav"))).pcm;
    console.log(`decoded ${decoded.length} samples, best offset ${bestOffset(pcm, decoded)}`);
    assert.ok(Math.abs(decoded.length - pcm.length) <= 1, `${decoded.length} samples`);
    assert.ok(Math.abs(bestOffset(pcm, decoded)) <= 2, `shift ${bestOffset(pcm, decoded)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an edit list skips the priming and plays sampleCount samples", () => {
  const file = build({ priming: 1024, sampleCount: 3000 });
  const elst = find(file, ["moov", "trak", "edts", "elst"]);
  assert.equal(u32(file, elst.start + 8), 0, "version 0, no flags");
  assert.equal(u32(file, elst.start + 12), 1, "one entry");
  assert.equal(u32(file, elst.start + 16), 3000, "segment duration");
  assert.equal(u32(file, elst.start + 20), 1024, "media time");
  assert.equal(u32(file, elst.start + 24), 0x00010000, "media rate 1.0");
  assert.equal(u32(file, find(file, ["moov", "mvhd"]).start + 24), 3000);
  assert.equal(u32(file, find(file, ["moov", "trak", "tkhd"]).start + 28), 3000);
  assert.equal(u32(file, find(file, ["moov", "trak", "mdia", "mdhd"]).start + 24), 3072, "media duration stays the frame sum");
});

test("the gapless tag iTunSMPB carries the priming, the remainder and the sample count", () => {
  const file = build({ priming: 1024, sampleCount: 1500 }); // frames last 3072 in all, so the remainder is 548
  const ilst = find(file, ["moov", "udta", "meta", "ilst"]);
  const item = boxes(file, ilst.start + 8, ilst.end).find((b) => b.type === "----");
  assert.ok(item, "the ---- item is missing");
  const children = boxes(file, item.start + 8, item.end);
  const text = (type) => {
    const b = children.find((c) => c.type === type);
    return Buffer.from(file.subarray(b.start + 12, b.end)).toString();
  };
  assert.equal(text("mean"), "com.apple.iTunes");
  assert.equal(text("name"), "iTunSMPB");
  const data = children.find((b) => b.type === "data");
  assert.equal(u32(file, data.start + 8), 1, "UTF-8 text");
  const value = Buffer.from(file.subarray(data.start + 16, data.end)).toString();
  assert.equal(
    value,
    " 00000000 00000400 00000224 00000000000005DC" + " 00000000".repeat(8),
  );
  assert.equal(boxes(build()).length, 3);
  assert.ok(!Buffer.from(build()).includes("iTunSMPB"), "no tag without priming and sampleCount");
});

test("the title item holds UTF-8 text", () => {
  const file = build({ title: "Chapter one" });
  const data = find(file, ["moov", "udta", "meta", "ilst", "©nam", "data"]);
  assert.equal(u32(file, data.start + 8), 1, "type 1, UTF-8");
  assert.equal(u32(file, data.start + 12), 0, "locale 0");
  assert.deepEqual([...file.subarray(data.start + 16, data.end)], [...Buffer.from("Chapter one", "utf8")]);
});

test("stts and stsc describe the frames", () => {
  const file = build();
  const stts = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stts"]);
  assert.deepEqual([0, 1, 2].map((i) => u32(file, stts.start + 12 + 4 * i)), [1, 3, 1024], "one entry: 3 frames of 1024");
  assert.equal(stts.end - stts.start, 24);
  const stsc = find(file, ["moov", "trak", "mdia", "minf", "stbl", "stsc"]);
  assert.deepEqual([0, 1, 2, 3].map((i) => u32(file, stsc.start + 12 + 4 * i)), [1, 1, 3, 1], "one entry: chunk 1 holds 3 frames");
  assert.equal(stsc.end - stsc.start, 28);
});

test("an empty frame list is refused", () => assert.throws(() => build({ frames: [] }), RangeError));

test("the gapless remainder is never below 0", () => {
  const file = build({ frames: [sample(5, 1)], priming: 1024, sampleCount: 100 }); // 1024 - 1024 - 100 < 0
  const text = Buffer.from(file).toString("latin1");
  const at = text.indexOf(" 00000000 00000400 ");
  assert.ok(at >= 0, "the iTunSMPB text is missing");
  assert.equal(text.slice(at + 19, at + 27), "00000000", "the remainder field");
});

test("an edit list whose media time does not fit a signed 32-bit field is version 1", () => {
  const file = build({ priming: 2 ** 31, sampleCount: 3000 });
  const elst = find(file, ["moov", "trak", "edts", "elst"]);
  assert.equal(file[elst.start + 8], 1, "version 1");
  assert.equal(u64(file, elst.start + 24), 2 ** 31, "media time");
});
