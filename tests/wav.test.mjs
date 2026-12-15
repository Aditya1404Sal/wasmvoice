import test from "node:test";
import assert from "node:assert/strict";
import { parseWav, encodeWav, concatPcm } from "../site/js/audio/wav.js";

test("encode then parse gives the same samples", () => {
  const pcm = Int16Array.of(1, -2, 300, -32768, 32767);
  const back = parseWav(encodeWav({ sampleRate: 24000, channels: 1, pcm }));
  assert.equal(back.sampleRate, 24000);
  assert.equal(back.channels, 1);
  assert.deepEqual([...back.pcm], [...pcm]);
});
test("parse finds the data chunk after an extra chunk", () => {
  const plain = encodeWav({ sampleRate: 44100, channels: 1, pcm: Int16Array.of(7, 8, 9) });
  const list = Uint8Array.of(76, 73, 83, 84, 3, 0, 0, 0, 1, 2, 3, 0); // LIST, size 3, padded to 4
  const bytes = new Uint8Array(plain.length + list.length);
  bytes.set(plain.subarray(0, 36), 0);
  bytes.set(list, 36);
  bytes.set(plain.subarray(36), 36 + list.length);
  const back = parseWav(bytes);
  assert.equal(back.sampleRate, 44100);
  assert.deepEqual([...back.pcm], [7, 8, 9]);
});
test("encodeWav writes the same bytes as a per-sample writer", () => {
  const reference = ({ sampleRate, channels, pcm }) => {
    const out = new Uint8Array(44 + pcm.length * 2);
    const view = new DataView(out.buffer);
    out.set(new TextEncoder().encode("RIFF____WAVEfmt "), 0);
    out.set(new TextEncoder().encode("data"), 36);
    view.setUint32(4, 36 + pcm.length * 2, true);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    view.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
    return out;
  };
  // A fixed-seed generator, so a failure repeats.
  let seed = 12345;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
  const samples = Int16Array.from({ length: 10001 }, () => next() - 32768);
  samples[0] = -32768;
  samples[1] = 32767;
  const inner = samples.subarray(3, 10001);
  assert.ok(inner.byteOffset > 0);
  for (const pcm of [samples, inner]) {
    assert.deepEqual(encodeWav({ sampleRate: 44100, channels: 1, pcm }), reference({ sampleRate: 44100, channels: 1, pcm }));
  }
});
test("concatPcm puts silence between the parts", () =>
  assert.deepEqual([...concatPcm([Int16Array.of(1, 2), Int16Array.of(3)], 2)], [1, 2, 0, 0, 3]));

const sampleWav = () => encodeWav({ sampleRate: 24000, channels: 1, pcm: Int16Array.of(1, 2, 3) });

test("a WAV that is not PCM is refused", () => {
  const float = sampleWav();
  new DataView(float.buffer).setUint16(20, 3, true); // the IEEE float format tag
  assert.throws(() => parseWav(float), TypeError);
});

test("an extensible WAV is read when its sub-format is PCM", () => {
  // The 16-byte fmt grows to 40: cbSize 22, 16 valid bits, channel mask 4, then the sub-format GUID.
  const plain = sampleWav();
  const wav = new Uint8Array(plain.length + 24);
  wav.set(plain.subarray(0, 36));
  wav.set(plain.subarray(36), 60);
  const view = new DataView(wav.buffer);
  view.setUint32(4, wav.length - 8, true);
  view.setUint32(16, 40, true);
  view.setUint16(20, 0xfffe, true);
  view.setUint16(36, 22, true);
  view.setUint16(38, 16, true);
  view.setUint32(40, 4, true);
  view.setUint16(44, 1, true); // the sub-format: PCM
  assert.deepEqual([...parseWav(wav).pcm], [1, 2, 3]);
  view.setUint16(44, 3, true); // the sub-format: IEEE float
  assert.throws(() => parseWav(wav), TypeError);
});

test("a WAV whose fmt chunk is cut short is refused", () =>
  assert.throws(() => parseWav(sampleWav().slice(0, 26)), TypeError));

test("a data chunk that claims more bytes than the file has is refused", () => {
  const over = sampleWav();
  new DataView(over.buffer).setUint32(40, 1000, true);
  assert.throws(() => parseWav(over), { name: "TypeError", message: "the WAV data chunk is longer than the file" });
});

test("a WAV inside a larger buffer is read from its own offset", () => {
  const wav = sampleWav();
  const big = new Uint8Array(wav.length + 13);
  big.fill(0xee);
  big.set(wav, 7);
  const inner = big.subarray(7, 7 + wav.length);
  assert.equal(inner.byteOffset, 7);
  assert.deepEqual([...parseWav(inner).pcm], [1, 2, 3]);
});

test("a PCM WAV that is not 16-bit is refused", () => {
  for (const bits of [8, 24, 32]) {
    const wav = sampleWav();
    new DataView(wav.buffer).setUint16(34, bits, true);
    assert.throws(() => parseWav(wav), { name: "TypeError", message: "only 16-bit PCM is supported" }, `${bits} bits`);
  }
});

test("concatPcm with a gap of 0 joins the parts, and one part comes back alone", () => {
  assert.deepEqual([...concatPcm([Int16Array.of(1, 2), Int16Array.of(3)], 0)], [1, 2, 3]);
  assert.deepEqual([...concatPcm([Int16Array.of(4, 5)], 9)], [4, 5]);
  assert.deepEqual([...concatPcm([], 9)], []);
});

test("encodeWav writes the header values of a stereo 22050 Hz file", () => {
  const wav = encodeWav({ sampleRate: 22050, channels: 2, pcm: Int16Array.of(1, 2, 3, 4) });
  const view = new DataView(wav.buffer);
  const tag = (o) => String.fromCharCode(...wav.subarray(o, o + 4));
  assert.equal(wav.length, 52);
  assert.deepEqual([tag(0), view.getUint32(4, true), tag(8), tag(12), view.getUint32(16, true)], ["RIFF", 44, "WAVE", "fmt ", 16]);
  assert.deepEqual([view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true)], [1, 2, 22050]);
  assert.deepEqual([view.getUint32(28, true), view.getUint16(32, true), view.getUint16(34, true)], [88200, 4, 16]);
  assert.deepEqual([tag(36), view.getUint32(40, true)], ["data", 8]);
});
