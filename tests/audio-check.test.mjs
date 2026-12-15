import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audioFacts, SILENCE_RMS } from "../tools/browser/audio-check.mjs";
import { pcmToM4a } from "../site/js/audio/m4a-encode.js";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { encodeWav } from "../site/js/audio/wav.js";
import { NO_AAC } from "./helpers/built.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const createEncoder = (options) => createAacEncoder({ ...options, loadModule });
const hasAfconvert = existsSync("/usr/bin/afconvert") && existsSync("/usr/bin/afinfo");

/** @returns {Int16Array} a sine of 440 Hz, amplitude 0.5 */
function tone(sampleRate, seconds) {
  const pcm = new Int16Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  return pcm;
}

/** Writes `bytes` into a new temporary folder, runs `body` with the path, then removes the folder. */
async function withFile(name, bytes, body) {
  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-audio-test-"));
  try {
    const path = join(dir, name);
    writeFileSync(path, bytes);
    await body(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("audioFacts of an M4A tone", { skip: NO_AAC || !hasAfconvert }, async () => {
  const { m4a } = await pcmToM4a({ sampleRate: 24000, pcm: tone(24000, 1), title: "tone", createEncoder });
  await withFile("tone.m4a", m4a, async (m4aPath) => {
    const facts = await audioFacts(m4aPath);
    assert.match(facts.format, /aac/);
    assert.equal(facts.sampleRate, 24000);
    assert.equal(facts.channels, 1);
    assert.ok(Math.abs(facts.seconds - 1.0) < 0.01, `seconds ${facts.seconds}`);
    assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
  });
});

test("audioFacts of a silent WAV", { skip: !hasAfconvert }, async () => {
  const wav = encodeWav({ sampleRate: 44100, channels: 1, pcm: new Int16Array(44100) });
  await withFile("silence.wav", wav, async (wavPath) => {
    const facts = await audioFacts(wavPath);
    assert.equal(facts.sampleRate, 44100);
    assert.equal(facts.channels, 1);
    assert.equal(facts.seconds, 1.0);
    assert.ok(facts.rms < SILENCE_RMS, `rms ${facts.rms}`);
  });
});
