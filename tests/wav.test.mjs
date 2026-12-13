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
  const samples = Int16Array.from({ length: 10001 }, () => Math.floor(Math.random() * 65536) - 32768);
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
