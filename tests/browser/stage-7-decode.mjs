// Stage 7: the decoder (site/codec/decode) turns audio and video files into mono 16-bit PCM in pieces, in Chrome.
// The fixtures come from tools/transcribe/make-fixtures.sh: a 1 kHz tone for 3 s, 1 s of silence, a 440 Hz tone for 2 s.
import { readFileSync } from "node:fs";
import { js } from "./helpers.mjs";

const FIXTURES = new URL("../fixtures/transcribe/", import.meta.url);
const TONES = ["tone.mp3", "tone.m4a", "tone.mp4", "tone.webm", "tone.ogg", "tone.wav"];
const RATES = [16000, 44100];
const base64 = (name) => readFileSync(new URL(name, FIXTURES)).toString("base64");

/**
 * Page code: decodes the Blob that `blobCode` makes at `rate`. It gives the result with the pieces
 * ({ start, length, int16 }) and whether onPiece was ever called before the one before it had ended, or the error.
 */
const decode = (blobCode, rate, more = "") => `(async () => {
  const { decodeFile } = await import("/js/transcribe/decode-client.js");
  const pieces = [], chunks = [];
  let busy = false, overlap = false;
  const onPiece = async (pcm, start) => {
    overlap ||= busy;
    busy = true;
    pieces.push({ start, length: pcm.length, int16: pcm instanceof Int16Array });
    chunks.push(pcm.slice());
    await new Promise((resolve) => setTimeout(resolve, 5));
    busy = false;
  };
  try {
    const result = await decodeFile(${blobCode}, { rate: ${rate}, onPiece });
    const all = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
    chunks.reduce((at, c) => (all.set(c, at), at + c.length), 0);
    const span = (a, b) => all.subarray(Math.round(a * ${rate}), Math.round(b * ${rate}));
    const rms = (x) => Math.sqrt(x.reduce((s, v) => s + (v / 32768) ** 2, 0) / x.length);
    // Two sign changes for each period of a tone.
    const hz = (x) => {
      let n = 0;
      for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
      return n / 2 / (x.length / ${rate});
    };
    return { ...result, pieces, overlap, held: all.length${more} };
  } catch (e) {
    return { error: e.name, code: e.code, message: e.message };
  }
})()`;

const bytesBlob = (b64) => `new Blob([Uint8Array.from(atob(${js(b64)}), (c) => c.charCodeAt(0))])`;

/** Page code: a 16-bit stereo WAV of a 300 Hz tone, `seconds` long at 44.1 kHz (4.4 MB for 25 s: several 1 MiB reads). */
const longWav = (seconds) => `(() => {
  const rate = 44100, frames = ${seconds} * rate, bytes = new Uint8Array(44 + frames * 4), v = new DataView(bytes.buffer);
  const text = (at, s) => [...s].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, 36 + frames * 4, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true);
  v.setUint16(32, 4, true); v.setUint16(34, 16, true); text(36, "data"); v.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames; i++) {
    const s = Math.round(8000 * Math.sin(2 * Math.PI * 300 * i / rate));
    v.setInt16(44 + i * 4, s, true);
    v.setInt16(46 + i * 4, s, true);
  }
  return new Blob([bytes]);
})()`;

/** Page code: 64 KiB of xorshift32 bytes, the same on every run. */
const RANDOM_BLOB = `(() => {
  const bytes = new Uint8Array(65536);
  let x = 2463534242;
  for (let i = 0; i < bytes.length; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    bytes[i] = x & 255;
  }
  return new Blob([bytes]);
})()`;

/** The pieces are Int16Array, at most 10 s each, one after the other from 0, and they add up to the samples. */
function assertPieces(assert, out, rate, what) {
  let next = 0;
  for (const p of out.pieces) {
    assert.ok(p.int16, `${what}: a piece is not an Int16Array`);
    assert.equal(p.start, next, `${what}: a piece starts at ${p.start}, not ${next}`);
    assert.ok(p.length > 0 && p.length <= 10 * rate, `${what}: a piece of ${p.length} samples`);
    next += p.length;
  }
  assert.equal(next, out.samples, `${what}: the pieces add up to ${next}, not ${out.samples}`);
  assert.equal(out.held, out.samples, what);
  assert.equal(out.sampleRate, rate, what);
  assert.equal(out.overlap, false, `${what}: onPiece was called before the one before it had ended`);
}

export const decodeChecks = [
  {
    name: "every fixture decodes to 6 s of mono audio at 16 kHz and 44.1 kHz",
    timeout: 120_000,
    async run({ page, site, assert, log }) {
      await page.goto(site + "notices.html");
      for (const name of TONES) {
        const b64 = base64(name);
        for (const rate of RATES) {
          const what = `${name} at ${rate} Hz`;
          const out = await page.eval(decode(bytesBlob(b64), rate,
            ", silence: rms(span(3, 4)), tone: rms(span(0.5, 2.5)), high: hz(span(0.5, 2.5)), low: hz(span(4.5, 5.5))"));
          assert.equal(out.error, undefined, `${what}: ${out.error} ${out.code} ${out.message}`);
          assertPieces(assert, out, rate, what);
          assert.ok(Math.abs(out.samples - 6 * rate) <= 0.05 * rate, `${what}: ${out.samples} samples, not 6 s`);
          assert.ok(out.silence < 0.01, `${what}: the silence from 3 to 4 s has an RMS of ${out.silence}`);
          assert.ok(out.tone > 0.1, `${what}: the tone has an RMS of ${out.tone}`);
          assert.ok(Math.abs(out.high - 1000) < 20, `${what}: the first tone is ${out.high} Hz`);
          assert.ok(Math.abs(out.low - 440) < 10, `${what}: the second tone is ${out.low} Hz`);
          log(`${what}: ${out.samples} samples, silence RMS ${out.silence.toFixed(5)}, tones ${out.high.toFixed(1)} and ${out.low.toFixed(1)} Hz`);
        }
      }
    },
  },
  {
    name: "a video-only file is no-audio, and random bytes are unreadable",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await page.goto(site + "notices.html");
      const video = await page.eval(decode(bytesBlob(base64("noaudio.mp4")), 16000));
      assert.deepEqual(video, { error: "DecodeError", code: "no-audio", message: "This file has no sound." });
      const random = await page.eval(decode(RANDOM_BLOB, 16000));
      assert.deepEqual(random, {
        error: "DecodeError", code: "unreadable", message: "This file cannot be read. Use MP3, M4A, MP4, WEBM, OGG or WAV.",
      });
    },
  },
  {
    name: "a 25 s file comes in pieces of at most 10 s, one after the other",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await page.goto(site + "notices.html");
      for (const rate of RATES) {
        const out = await page.eval(decode(longWav(25), rate));
        assert.equal(out.error, undefined, `${out.error} ${out.code} ${out.message}`);
        assertPieces(assert, out, rate, `25 s at ${rate} Hz`);
        assert.ok(Math.abs(out.samples - 25 * rate) <= 0.05 * rate, `${out.samples} samples, not 25 s`);
        assert.equal(out.pieces.length, 3);
        log(`${rate} Hz: pieces of ${out.pieces.map((p) => p.length).join(", ")} samples`);
      }
    },
  },
];
