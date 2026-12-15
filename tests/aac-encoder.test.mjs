import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { parseWav } from "../site/js/audio/wav.js";
import { toAdts } from "./helpers/adts.mjs";
import { NO_AAC } from "./helpers/built.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const hasAfconvert = existsSync("/usr/bin/afconvert") && existsSync("/usr/bin/afinfo");

/** @returns {Int16Array} a sine of `hz`, amplitude 0.5 */
function tone(sampleRate, seconds, hz = 440) {
  const pcm = new Int16Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * hz * i) / sampleRate));
  return pcm;
}

/** @returns {Int16Array} the same white noise on every run */
function noise(sampleRate, seconds) {
  const pcm = new Int16Array(Math.round(sampleRate * seconds));
  let x = 1;
  for (let i = 0; i < pcm.length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    pcm[i] = ((x >>> 16) - 32768) >> 1; // half scale
  }
  return pcm;
}

test("the AudioSpecificConfig is AAC-LC mono at 24000 Hz", { skip: NO_AAC }, async () => {
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  assert.deepEqual([...enc.audioSpecificConfig.subarray(0, 2)], [0x13, 0x08]);
  enc.close();
});

test("the AudioSpecificConfig is AAC-LC mono at 44100 Hz", { skip: NO_AAC }, async () => {
  const enc = await createAacEncoder({ sampleRate: 44100, bitrate: 64000, loadModule });
  assert.deepEqual([...enc.audioSpecificConfig.subarray(0, 2)], [0x12, 0x08]);
  enc.close();
});

test("every frame lasts 1024 samples", { skip: NO_AAC }, async () => {
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  const frames = [...enc.encode(tone(24000, 3)), ...enc.flush()];
  enc.close();
  assert.ok(frames.length > 0);
  for (const frame of frames) {
    assert.equal(frame.duration, 1024);
    assert.ok(frame.data.length > 0);
  }
});

test("the frames cover the whole input", { skip: NO_AAC }, async () => {
  const pcm = tone(24000, 2);
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  const frames = [];
  let at = 0;
  for (const size of [1, 1023, 5000, 777, 20000, 3, 21196]) {
    frames.push(...enc.encode(pcm.subarray(at, at + size)));
    at += size;
  }
  assert.equal(at, 48000);
  frames.push(...enc.flush());
  enc.close();
  assert.ok(frames.length * 1024 >= 48000, `${frames.length} frames`);
  assert.ok(frames.length * 1024 < 48000 + 3 * 1024, `${frames.length} frames`);
});

test("macOS decodes our AAC to the same tone", { skip: NO_AAC || !hasAfconvert }, async () => {
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  const frames = [...enc.encode(tone(24000, 2)), ...enc.flush()];
  enc.close();

  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-aac-"));
  try {
    const aac = join(dir, "out.aac");
    const wavPath = join(dir, "out.wav");
    writeFileSync(aac, toAdts({ sampleRate: 24000, frames }));
    // Older macOS prints 'aac ' in quotes, macOS 26 without.
    assert.match(execFileSync("afinfo", [aac], { encoding: "utf8" }), /1 ch,\s+24000 Hz, '?aac '?/);
    execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16", aac, wavPath]);
    const wav = parseWav(readFileSync(wavPath));
    assert.equal(wav.sampleRate, 24000);
    assert.equal(wav.channels, 1);
    assert.ok(Math.abs(wav.pcm.length / 24000 - 2) <= 0.2, `${wav.pcm.length} samples`);

    const middle = wav.pcm.subarray(12000, 36000); // 0.5 s to 1.5 s
    let rising = 0;
    for (let i = 1; i < middle.length; i++) if (middle[i - 1] < 0 && middle[i] >= 0) rising++;
    assert.ok(Math.abs(rising - 440) <= 5, `${rising} Hz`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("it is fast enough for a book", { skip: NO_AAC }, async (t) => {
  const pcm = noise(24000, 60);
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  const start = performance.now();
  let frames = 0;
  for (let at = 0; at < pcm.length; at += 24000) frames += enc.encode(pcm.subarray(at, at + 24000)).length;
  frames += enc.flush().length;
  const seconds = (performance.now() - start) / 1000;
  enc.close();
  t.diagnostic(`60 s of audio in ${seconds.toFixed(2)} s: ${(60 / seconds).toFixed(1)}x real time, ${frames} frames`);
  assert.ok(seconds < 3, `${seconds.toFixed(2)} s`);
});

test("the encoder reports its priming", { skip: NO_AAC }, async () => {
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  assert.equal(enc.priming, 1024);
  enc.close();
});

test("encode and flush after close are refused", { skip: NO_AAC }, async () => {
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  enc.encode(tone(24000, 0.01));
  enc.close();
  assert.throws(() => enc.encode(tone(24000, 0.01)), /the encoder is closed/);
  assert.throws(() => enc.flush(), /the encoder is closed/);
});

test("an input buffer that cannot be allocated is refused, and the encoder is closed", async () => {
  const closed = [];
  const module = {
    HEAPU8: new Uint8Array(16), _aac_open: () => 7, _aac_extradata: () => 0, _aac_extradata_size: () => 2,
    _malloc: () => 0, _free() {}, _aac_close: (handle) => closed.push(handle),
  };
  const loadFake = async () => ({ default: async () => module });
  await assert.rejects(createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule: loadFake }), /memory/);
  assert.deepEqual(closed, [7]);
});
