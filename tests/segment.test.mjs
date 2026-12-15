import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packSegment, unpackSegment, joinSegmentBytes } from "../site/js/audio/segment.js";
import { createSegmentEncoder } from "../site/js/audio/segment-encode.js";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { encodeWav, parseWav } from "../site/js/audio/wav.js";
import { NO_AAC } from "./helpers/built.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const createEncoder = (options) => createAacEncoder({ ...options, loadModule });
const hasAfconvert = existsSync("/usr/bin/afconvert") && existsSync("/usr/bin/afinfo");

const fake = (n, fill) => Array.from({ length: n }, (_, i) => ({ data: Uint8Array.of(fill, i), duration: 1024 }));
const asc = Uint8Array.of(0x13, 0x08, 0x56, 0xe5, 0x00);

const tone = (sampleRate, seconds, hz = 440) => {
  const pcm = new Int16Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * hz * i) / sampleRate));
  return pcm;
};
const wavOf = (sampleRate, seconds, channels = 1) =>
  encodeWav({ sampleRate, channels, pcm: channels === 1 ? tone(sampleRate, seconds) : new Int16Array(sampleRate * seconds * channels) });

/** Finds a box by walking the top level and the named containers. */
function findBox(bytes, path) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let [from, to] = [0, bytes.length];
  let found = null;
  for (const name of path) {
    found = null;
    for (let at = from; at + 8 <= to; ) {
      const size = view.getUint32(at, true) === 0 ? 0 : view.getUint32(at, false);
      if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === name) { found = [at + 8, at + size]; break; }
      at += size;
    }
    if (!found) return null;
    [from, to] = found;
  }
  return bytes.subarray(...found);
}

test("pack then unpack gives the same frames and numbers", () => {
  const frames = fake(3, 7);
  const back = unpackSegment(packSegment({ audioSpecificConfig: asc, frames, samples: 2000, priming: 1024 }));
  assert.deepEqual([...back.audioSpecificConfig], [...asc]);
  assert.equal(back.samples, 2000);
  assert.equal(back.priming, 1024);
  assert.equal(back.frames.length, 3);
  back.frames.forEach((f, i) => {
    assert.equal(f.duration, 1024);
    assert.deepEqual([...f.data], [...frames[i].data]);
  });
  assert.throws(() => unpackSegment(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17)), TypeError);
});

test("a frame that is not 1024 samples is refused", () =>
  assert.throws(() => packSegment({ audioSpecificConfig: asc, frames: [{ data: Uint8Array.of(1), duration: 960 }], samples: 1, priming: 1024 }), RangeError));

test("a join skips the first priming and the last padding", () => {
  const a = packSegment({ audioSpecificConfig: asc, frames: fake(3, 1), samples: 2000, priming: 1024 });
  const b = packSegment({ audioSpecificConfig: asc, frames: fake(2, 2), samples: 1000, priming: 1024 });
  const { m4a, seconds } = joinSegmentBytes([a, b], { sampleRate: 24000, title: "One" });
  // segment duration 4072 = 5 x 1024 - 1024 - (2048 - 1024 - 1000)
  assert.ok(Math.abs(seconds - 4072 / 24000) < 1e-9);
  const elst = findBox(m4a, ["moov", "trak", "edts", "elst"]);
  const v = new DataView(elst.buffer, elst.byteOffset, elst.byteLength);
  assert.equal(v.getUint32(4, false), 1); // entry count
  assert.equal(v.getUint32(8, false), 4072); // segment duration
  assert.equal(v.getUint32(12, false), 1024); // media time
  const mdat = findBox(m4a, ["mdat"]);
  assert.deepEqual([...mdat], [1, 0, 1, 1, 1, 2, 2, 0, 2, 1]);
});

test("segments with different configs are refused", () => {
  const a = packSegment({ audioSpecificConfig: asc, frames: fake(1, 1), samples: 10, priming: 1024 });
  const b = packSegment({ audioSpecificConfig: Uint8Array.of(0x12, 0x08), frames: fake(1, 1), samples: 10, priming: 1024 });
  assert.throws(() => joinSegmentBytes([a, b], { sampleRate: 24000 }), RangeError);
  assert.throws(() => joinSegmentBytes([], { sampleRate: 24000 }), RangeError);
});

test("the segment encoder refuses another sample rate and stereo", { skip: NO_AAC }, async () => {
  const enc = await createSegmentEncoder({ sampleRate: 24000, createEncoder });
  assert.throws(() => enc.pushWav(wavOf(44100, 0.1)), RangeError);
  assert.throws(() => enc.pushWav(wavOf(24000, 0.1, 2)), RangeError);
  enc.close();
});

test("samples count the speech and the silence", { skip: NO_AAC }, async () => {
  const enc = await createSegmentEncoder({ sampleRate: 24000, createEncoder });
  enc.pushWav(wavOf(24000, 1));
  enc.pushSilence(3600);
  enc.pushWav(wavOf(24000, 0.5));
  const seg = unpackSegment(enc.finish());
  assert.equal(seg.samples, 24000 + 3600 + 12000);
  assert.equal(seg.priming, 1024);
  assert.ok(seg.frames.length >= Math.ceil(seg.samples / 1024));
});

test("macOS decodes a chapter joined from two segments to its length", { skip: NO_AAC || !hasAfconvert }, async () => {
  const make = async () => {
    const enc = await createSegmentEncoder({ sampleRate: 24000, createEncoder });
    enc.pushWav(wavOf(24000, 0.5));
    enc.pushSilence(3600);
    return enc.finish();
  };
  const { m4a, seconds } = joinSegmentBytes([await make(), await make()], { sampleRate: 24000, title: "Joined" });
  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-segment-"));
  try {
    const file = join(dir, "chapter.m4a");
    const wavPath = join(dir, "chapter.wav");
    writeFileSync(file, m4a);
    execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16", file, wavPath]);
    const { pcm } = parseWav(readFileSync(wavPath));
    assert.ok(Math.abs(pcm.length - seconds * 24000) <= 2, `${pcm.length} samples, expected ${seconds * 24000}`);
    let sum = 0;
    for (const s of pcm) sum += s * s;
    assert.ok(Math.sqrt(sum / pcm.length) > 100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a join at a sample rate that the encoder config does not have is refused", () => {
  const a = packSegment({ audioSpecificConfig: asc, frames: fake(1, 1), samples: 10, priming: 1024 }); // 24000 Hz
  assert.throws(() => joinSegmentBytes([a], { sampleRate: 44100 }), RangeError);
  assert.equal(joinSegmentBytes([a], { sampleRate: 24000 }).m4a.length > 0, true);
});
