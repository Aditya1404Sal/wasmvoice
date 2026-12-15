import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pcmToM4a } from "../site/js/audio/m4a-encode.js";
import { createAacEncoder } from "../site/js/audio/aac-encoder.js";
import { aacBitrate } from "../site/js/audio/bitrate.js";
import { NO_AAC } from "./helpers/built.mjs";

const loadModule = () => import(new URL("../site/codec/aac/aac.js", import.meta.url).href);
const createEncoder = (options) => createAacEncoder({ ...options, loadModule });
const hasAfinfo = existsSync("/usr/bin/afinfo");

/** @returns {Int16Array} a sine of 440 Hz, amplitude 0.5 */
function tone(sampleRate, seconds) {
  const pcm = new Int16Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  return pcm;
}

async function checkWithAfinfo(sampleRate) {
  const { m4a } = await pcmToM4a({ sampleRate, pcm: tone(sampleRate, 2), title: "test", createEncoder });
  const dir = mkdtempSync(join(tmpdir(), "m4a-encode-"));
  try {
    writeFileSync(join(dir, "out.m4a"), m4a);
    const info = execFileSync("afinfo", [join(dir, "out.m4a")]).toString();
    console.log(info.split("\n").filter((l) => /Data format|estimated duration/.test(l)).join("\n"));
    assert.match(info, new RegExp(`1 ch,\\s+${sampleRate} Hz, '?aac '?`));
    assert.ok(Math.abs(Number(/estimated duration: ([0-9.]+)/.exec(info)[1]) - 2.0) < 0.01);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("macOS reads the M4A that we make at 24000 Hz", { skip: NO_AAC || !hasAfinfo }, () => checkWithAfinfo(24000));
test("the same at 44100 Hz", { skip: NO_AAC || !hasAfinfo }, () => checkWithAfinfo(44100));

test("seconds is the PCM length divided by the sample rate", { skip: NO_AAC }, async () => {
  const { seconds, m4a } = await pcmToM4a({ sampleRate: 24000, pcm: tone(24000, 1.5), createEncoder });
  assert.equal(seconds, 1.5);
  assert.ok(m4a.length > 0);
});

test("the encoder is closed when building fails", async () => {
  let closed = 0;
  const failing = async () => ({
    audioSpecificConfig: new Uint8Array(2), priming: 1024,
    encode: () => { throw new Error("encode failed"); },
    flush: () => [], close: () => { closed++; },
  });
  await assert.rejects(pcmToM4a({ sampleRate: 24000, pcm: tone(24000, 1), createEncoder: failing }), /encode failed/);
  assert.equal(closed, 1);
});

test("a given bitrate reaches the encoder; without one the default bitrate does", { skip: NO_AAC }, async () => {
  const seen = [];
  const spy = (options) => { seen.push(options.bitrate); return createEncoder(options); };
  await pcmToM4a({ sampleRate: 24000, pcm: tone(24000, 0.5), bitrate: 48000, createEncoder: spy });
  await pcmToM4a({ sampleRate: 24000, pcm: tone(24000, 0.5), createEncoder: spy });
  assert.equal(seen[0], 48000);
  assert.equal(seen[1], aacBitrate(24000));
});
