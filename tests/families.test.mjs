import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkEngineSizes } from "../tools/check-engine-sizes.mjs";

const cfg = JSON.parse(readFileSync(new URL("../engine/families.json", import.meta.url), "utf8"));

test("the engine commit is a full hash", () => assert.match(cfg.audioCpp.commit, /^[0-9a-f]{40}$/));
test("the size limit is 25 MiB", () => assert.equal(cfg.maxWasmBytes, 25 * 1024 * 1024));
test("the five families are present", () =>
  assert.deepEqual(Object.keys(cfg.families).sort(), ["kokoro_tts", "omnivoice", "pocket_tts", "supertonic", "transcribe"]));

// silero_vad is not a models entry: audio.cpp always links it into the runtime.
test("the transcribe family holds Whisper, the voice detector and both separation models", () => {
  assert.equal(cfg.families.transcribe.models, "crisperwhisper;roformer;demucs");
  const dir = new URL("../site/models/silero_vad/", import.meta.url);
  assert.ok(readdirSync(dir).includes("silero_vad_16k.safetensors"));
  assert.match(readFileSync(new URL("LICENSE.txt", dir), "utf8"), /MIT License/);
});

test("the README says how to build the engine, with the pins of engine/families.json", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.split(/\n#{2,3} Build the engine\n/)[1]?.split(/\n#{2,3} /)[0];
  assert.ok(section, "no Build the engine section");
  for (const s of ["engine/build.sh all", "engine/aac/build.sh", "engine/decode/build.sh", "node tools/check-engine-sizes.mjs", ".toolchain/emsdk", "engine/.src/audio.cpp",
    `emsdk install ${cfg.emscripten}`, `${cfg.audioCpp.repo} ${cfg.audioCpp.commit}`]) assert.ok(section.includes(s), s);
});

test("the size check covers every served file of each family, and the files each one needs", () => {
  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-sizes-"));
  try {
    const put = (family, name, bytes) => {
      mkdirSync(join(dir, family), { recursive: true });
      writeFileSync(join(dir, family, name), "");
      truncateSync(join(dir, family, name), bytes);
    };
    const small = 1024, big = cfg.maxWasmBytes + 1;
    for (const f of ["supertonic", "pocket_tts", "omnivoice", "transcribe"]) { put(f, "audiocpp_cli.wasm", small); put(f, "audiocpp_cli.js", small); }
    put("kokoro_tts", "audiocpp_cli.wasm", small); put("kokoro_tts", "audiocpp_cli.js", small); put("kokoro_tts", "espeak-ng-data.bin", small);
    assert.deepEqual(checkEngineSizes(dir, cfg).failed, false, checkEngineSizes(dir, cfg).lines.join("\n"));
    put("supertonic", "audiocpp_cli.js", big);
    put("kokoro_tts", "espeak-ng-data.bin", big);
    rmSync(join(dir, "pocket_tts", "audiocpp_cli.js"));
    const { lines, failed } = checkEngineSizes(dir, cfg);
    assert.equal(failed, true);
    for (const want of [/^supertonic\/audiocpp_cli\.js .*TOO LARGE$/, /^kokoro_tts\/espeak-ng-data\.bin .*TOO LARGE$/, /^pocket_tts\/audiocpp_cli\.js .*MISSING$/])
      assert.ok(lines.some((l) => want.test(l)), `${want}\n${lines.join("\n")}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the size check covers the decoder: decode.js and decode.wasm must be there and below the limit", () => {
  const dir = mkdtempSync(join(tmpdir(), "wasmvoice-sizes-"));
  try {
    const put = (name, bytes) => {
      writeFileSync(join(dir, name), "");
      truncateSync(join(dir, name), bytes);
    };
    const families = { ...cfg, families: {} };
    put("decode.js", 1024);
    assert.equal(checkEngineSizes(join(dir, "none"), families, dir).failed, true);
    assert.ok(checkEngineSizes(join(dir, "none"), families, dir).lines.includes("codec/decode/decode.wasm  -  MISSING"));
    put("decode.wasm", 1024);
    assert.equal(checkEngineSizes(join(dir, "none"), families, dir).failed, false);
    put("decode.wasm", cfg.maxWasmBytes + 1);
    const { lines, failed } = checkEngineSizes(join(dir, "none"), families, dir);
    assert.equal(failed, true);
    assert.ok(lines.some((l) => /^codec\/decode\/decode\.wasm .*TOO LARGE$/.test(l)), lines.join("\n"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
