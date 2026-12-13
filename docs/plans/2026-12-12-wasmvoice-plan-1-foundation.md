# wasmvoice Plan 1: Foundation and Text Tool. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person pastes text on a local wasmvoice page and gets an audio file that Supertonic 3 made in the browser, after four device checks passed on the owner's Mac and Android phone.

**Architecture:** A static site in `site/` made of plain JavaScript modules. The engine is the audio.cpp CLI built as wasm, one build for each model family, and it runs in a Web Worker in short batch runs. All logic that does not need a browser is in modules that Node tests. The browser-only parts are thin, and the owner checks them by hand.

**Tech Stack:** JavaScript ES modules with JSDoc types, HTML, CSS. Node 26 built-ins for tests and the local server (`node --test`, `node:http`). Emscripten 6.0.13. audio.cpp at commit `5c3becb`. WebGPU, WebCodecs, OPFS.

**Spec:** `docs/specs/2026-12-12-wasmvoice-v1-design.md`. Read it before you start a task.

**Scope:** This plan covers stage 0 (the four checks) and stage 1 (the Text tool) of the spec's build order. Stages 2 to 5 (audiobooks, device test, own voice, PDF) get their own plans after the stage 0 results, because those results can change them.

## Global Constraints

- No npm download and no new tool or library. This plan needs none. If you think you need one, stop and ask the owner.
- No Playwright and no browser automation. Tests use Node built-ins, the shell and curl only. Browser behaviour is checked by the owner from the try guides in `docs/try/`.
- Plain JavaScript modules, JSDoc types, no framework, no bundler.
- The interface text is English.
- Nothing leaves the device: no analytics, no error reports, no request to any host other than the site itself and `huggingface.co`.
- Engine: audio.cpp commit `5c3becb5bbab461a4e5bc7ec9eb4d67fa81a3222`, Emscripten `6.0.13`, 32-bit wasm, SIMD, threads, JSPI, WebGPU on.
- One engine file for each model family. Each `audiocpp_cli.wasm` must be below 25 MiB (26214400 bytes).
- Weight URLs name the Hugging Face commit `d10b30545a7488e023baf7e34833c26a431734d7` and have a size and a SHA-256 hash.
- A run is at most 20 chunks, or approximately 30 seconds of work, whichever is less.
- Phones do not get a model whose files are larger than 500 MB (`500 * 1024 * 1024` bytes).
- AAC audio is mono: 64000 bit/s for 44100 Hz voices, 48000 bit/s for 24000 Hz voices.
- (2026-12-13, owner decision) AAC is made by our own encoder: FFmpeg's native AAC encoder, release `n9.1` (commit `74e4393595cf2b5857f0da925c4e0dd74ea306e5`), LGPL-2.1-or-later, compiled to its own wasm file with nothing else of FFmpeg in it. The browser's WebCodecs AAC encoder is not used (Chrome accepts only 44100 and 48000 Hz). See Task 7b.
- The local server sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
- Our code is Apache-2.0.
- Git: commit locally with `git commit -s`. No co-author trailer. No `#123` references in messages. Never push, publish or deploy.
- Before a heavy build on this Mac, take the shared build slot as `~/Desktop/golem/tmp/team/locks/README.md` describes, and free it after the build.
- Work only in `~/Desktop/wasmvoice`. Never run a command in `~/Desktop/wasmCloud`. Never type `gl` (on this Mac it is an alias for `git pull`).
- First make it work from end to end. Do not add edge-case handling that this plan does not name.

## Review Focus

These five conditions are the most probable to hurt a person who uses the Text tool. Each has a test in the task that owns the code.

1. A model download is cut, or the server ignores the range request. Expected: the download continues or starts again cleanly, and a damaged file is never used. (Task 4)
2. The device storage is full during a model download. Expected: one clear "not enough space" error, and the partial file stays for a later try. (Task 4)
3. The engine fails in the middle of a run, for example when the GPU device is lost. Expected: the completed lines are kept, the person sees one error, and the page stays usable. (Tasks 6 and 11)
4. The text has no sentence ends, has line breaks, or is only spaces. Expected: each chunk stays below the limit, no line break reaches the engine, and an empty text gives a message. (Tasks 5 and 11)
5. The text is in a language that the selected model cannot speak. Expected: the tool refuses with a message and makes no audio. (Tasks 3 and 11)

## File Structure

```
wasmvoice/
  package.json                 "type": "module", no dependencies
  LICENSE  README.md  .gitignore
  docs/specs/  docs/plans/  docs/try/stage-0.md  docs/try/stage-1.md
  engine/
    families.json              pinned engine commit, the four families, the size limit
    build.sh                   builds one family, or all
  tools/
    serve.mjs                  local server: headers, byte ranges, model mirror
    check-engine-sizes.mjs     fails if an engine file is 25 MiB or more
  site/
    index.html  css/app.css  catalogue.json
    engine/<family>/           build output, not in git
    lab/index.html  lab/lab.js the stage 0 check page
    js/
      app.js  config.js  features.js
      catalogue/catalogue.js   catalogue rules
      text/chunker.js          text to chunks
      text/narration.js        one text narration from start to end
      engine/run-plan.js       chunks to runs
      engine/line-tracker.js   which line's audio is complete
      engine/run-controller.js one batch run on an engine module
      engine/engine-worker.js  worker shell (classic worker)
      engine/engine-client.js  page side of the worker
      audio/wav.js  audio/mp4.js  audio/bitrate.js
      audio/encoder-worker.js  audio/encoder-client.js
      store/sha256.js  store/model-store.js  store/opfs.js  store/shelf.js
      ui/text-tool.js  ui/shelf-view.js  ui/player.js  ui/unsupported.js
  tests/
    *.test.mjs  helpers/fake-storage.mjs  helpers/fake-engine.mjs  helpers/adts.mjs
```

Rule for each task: logic that can run without a browser goes into a module with Node tests. A worker file or a UI file only connects such modules to browser APIs.

---

## Stage 0: the four checks

### Task 1: Repository and local server

**Files:**
- Create: `package.json`, `.gitignore`, `LICENSE`, `README.md`, `tools/serve.mjs`, `site/index.html`
- Test: `tests/serve.test.mjs`

**Interfaces:**
- Produces: `createServer({ root: string, mirrorDir?: string }) -> http.Server` from `tools/serve.mjs`. CLI: `node tools/serve.mjs [--port 8590] [--mirror <dir>]`, root is `site/`. The URL `/hf-mirror/<path>` serves `<mirrorDir>/<path>`.

- [ ] **Step 1: Start the repository**

Run in `~/Desktop/wasmvoice`: `git init -b main`.
`package.json`: `{ "name": "wasmvoice", "private": true, "type": "module", "scripts": { "test": "node --test tests/" } }`.
`.gitignore`: `site/engine/*/`, `engine/.src/`, `engine/.build/`, `.toolchain/`, `.DS_Store`.
`LICENSE`: the standard Apache-2.0 text. Copy it from `~/Desktop/audiobook-spike/src/audio.cpp/external/sentencepiece/LICENSE` (202 lines).
`site/index.html`: a page with the title `wasmvoice` and one line of text. Task 11 replaces it.

- [ ] **Step 2: Write the failing tests**

Each test starts the server on port 0 with a temporary `root` and `mirrorDir`, and closes it at the end.

```js
test("pages have the isolation headers", async () => {
  const res = await fetch(url + "/index.html");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(res.headers.get("cross-origin-embedder-policy"), "require-corp");
  assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
});
test("a wasm file has the wasm content type", async () => {
  assert.equal((await fetch(url + "/a.wasm")).headers.get("content-type"), "application/wasm");
});
test("a byte range returns 206 and only that range", async () => {
  // root/ten.bin holds the bytes 0..9
  const res = await fetch(url + "/ten.bin", { headers: { range: "bytes=2-5" } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 2-5/10");
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [2, 3, 4, 5]);
});
test("an open range returns the rest of the file", async () => { /* bytes=7- gives [7, 8, 9] */ });
test("the mirror path maps to the mirror folder", async () => {
  // mirrorDir/a/b.bin exists
  assert.equal((await fetch(url + "/hf-mirror/a/b.bin")).status, 200);
});
test("a path outside the root is refused", async () => {
  // secret.txt is next to the root folder. Send the raw path "/../secret.txt" with request() of node:http,
  // because fetch removes the ".." before it sends.
  assert.ok(status === 403 || status === 404);
  assert.ok(!body.includes("secret"));
});
test("a directory URL serves its index.html", async () => { /* /lab/ gives lab/index.html */ });
test("an unknown file is 404", async () => { /* ... */ });
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `node --test tests/serve.test.mjs`
Expected: FAIL, the module `tools/serve.mjs` does not exist.

- [ ] **Step 4: Implement `tools/serve.mjs`**

Use `node:http`, `node:fs` and `node:path` only. Content types: `.html`, `.js`, `.mjs`, `.css`, `.json`, `.wasm`, `.txt`, `.svg`, `.png`, and `application/octet-stream` for all others. Send `Cache-Control: no-store`. Stream files; do not read a file fully into memory (the mirror serves files above 1 GB). Bind to `127.0.0.1`.

- [ ] **Step 5: Run the tests to see them pass**

Run: `node --test tests/serve.test.mjs`
Expected: PASS, 8 tests.

- [ ] **Step 6: Write `README.md` and commit**

README: what wasmvoice is (two sentences from the spec's Intent), how to start the server, how to run the tests.

```bash
git add -A
git commit -s -m "chore: repository, licence and local server"
```

### Task 2: Engine builds, one file for each model family

**Files:**
- Create: `engine/families.json`, `engine/build.sh`, `tools/check-engine-sizes.mjs`
- Test: `tests/families.test.mjs`
- Output, not in git: `site/engine/<family>/audiocpp_cli.js`, `site/engine/<family>/audiocpp_cli.wasm`, `site/engine/kokoro_tts/espeak-ng-data.bin`

**Interfaces:**
- Produces: four engine folders below `site/engine/`: `supertonic`, `kokoro_tts`, `pocket_tts`, `omnivoice`. Each `audiocpp_cli.js` defines the global function `createAudioCpp(options)`, which returns a module with `callMain`, `FS` and `ENV`.

- [ ] **Step 1: Write `engine/families.json`**

```json
{
  "audioCpp": { "repo": "https://github.com/0xShug0/audio.cpp.git",
                "commit": "5c3becb5bbab461a4e5bc7ec9eb4d67fa81a3222" },
  "emscripten": "6.0.13",
  "maxWasmBytes": 26214400,
  "families": {
    "supertonic": { "models": "supertonic" },
    "kokoro_tts": { "models": "kokoro_tts", "espeak": true },
    "pocket_tts": { "models": "pocket_tts" },
    "omnivoice":  { "models": "omnivoice" }
  }
}
```

- [ ] **Step 2: Write the guard test `tests/families.test.mjs`**

```js
test("the engine commit is a full hash", () => assert.match(cfg.audioCpp.commit, /^[0-9a-f]{40}$/));
test("the size limit is 25 MiB", () => assert.equal(cfg.maxWasmBytes, 25 * 1024 * 1024));
test("the four families are present", () =>
  assert.deepEqual(Object.keys(cfg.families).sort(), ["kokoro_tts", "omnivoice", "pocket_tts", "supertonic"]));
```

Run: `node --test tests/families.test.mjs`. Expected: PASS, 3 tests. This test does not come first, because the file is data: it guards later edits of the pinned values.

- [ ] **Step 3: Prepare the toolchain and the engine source**

```bash
cd ~/Desktop/wasmvoice
mkdir -p .toolchain engine/.src
cp -cR ~/Desktop/audiobook-spike/emsdk .toolchain/emsdk
(cd .toolchain/emsdk && EMSDK_PYTHON=/opt/homebrew/bin/python3.14 ./emsdk activate 6.0.13)
git init engine/.src/audio.cpp
git -C engine/.src/audio.cpp fetch --depth 1 https://github.com/0xShug0/audio.cpp.git 5c3becb5bbab461a4e5bc7ec9eb4d67fa81a3222
git -C engine/.src/audio.cpp checkout FETCH_HEAD
```

Expected: `.toolchain/emsdk/upstream/emscripten/emcc --version` prints `6.0.13`, and `git -C engine/.src/audio.cpp rev-parse HEAD` prints the pinned commit. The engine's one submodule (server frontends) is not necessary, because the builds set `AUDIOCPP_BUILD_SERVER_FRONTENDS=OFF`.

- [ ] **Step 4: Write `engine/build.sh <family>|all`**

For one family, the script does this:

1. Sets `EMSDK_PYTHON=/opt/homebrew/bin/python3.14` and sources `.toolchain/emsdk/emsdk_env.sh`.
2. For a family with `"espeak": true`, first makes the eSpeak data with a native build:
   ```bash
   cmake -S engine/.src/audio.cpp -B engine/.build/native-espeak -DCMAKE_BUILD_TYPE=Release \
     -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS=kokoro_tts -DAUDIOCPP_STATIC_ESPEAK=ON \
     -DAUDIOCPP_BUILD_SERVER_FRONTENDS=OFF -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF \
     -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF
   cmake --build engine/.build/native-espeak --target audiocpp_espeak_package -j 12
   ```
   The data file is `engine/.build/native-espeak/_deps/espeak-static/espeak-ng-data.bin`. The engine's own build downloads the eSpeak-ng 1.52.0 source from GitHub for this step and for the Kokoro wasm build, as it did in the spike. Apart from the engine source, this is the only download of the build.
3. Configures and builds the wasm in `engine/.build/<family>`:
   ```bash
   emcmake cmake -S engine/.src/audio.cpp -B engine/.build/<family> \
     -DCMAKE_BUILD_TYPE=Release \
     -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS=<models> \
     -DAUDIOCPP_DEPLOYMENT_BUILD=ON \
     -DENGINE_ENABLE_WEBGPU=ON -DGGML_WEBGPU_JSPI=ON \
     -DENGINE_ENABLE_CUDA=OFF -DENGINE_ENABLE_HIP=OFF \
     -DENGINE_ENABLE_VULKAN=OFF -DENGINE_ENABLE_METAL=OFF \
     -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF \
     -DENGINE_ENABLE_NATIVE_CPU=OFF -DENGINE_ENABLE_LLAMAFILE=OFF \
     -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF \
     -DAUDIOCPP_BUILD_SERVER_FRONTENDS=OFF -DAUDIOCPP_BUILD_C_API=OFF \
     -DENGINE_BUILD_TESTS=OFF \
     '-DCMAKE_EXE_LINKER_FLAGS=-pthread -sPTHREAD_POOL_SIZE=navigator.hardwareConcurrency' \
     '-DCMAKE_CXX_FLAGS=-fwasm-exceptions -msimd128 -pthread' \
     '-DCMAKE_C_FLAGS=-msimd128 -pthread'
   cmake --build engine/.build/<family> --target audiocpp_cli -j 12
   ```
   The espeak family adds `-DAUDIOCPP_STATIC_ESPEAK=ON` and `-DAUDIOCPP_ESPEAK_DATA_PACKAGE=<absolute path of the data file>`.
4. Copies `engine/.build/<family>/bin/audiocpp_cli.js` and `audiocpp_cli.wasm` to `site/engine/<family>/`. For the espeak family it also copies `espeak-ng-data.bin` there.

The script stops at the first error (`set -euo pipefail`) and prints each output file with its size.

- [ ] **Step 5: Write `tools/check-engine-sizes.mjs`**

It reads `engine/families.json`. For each family it prints one line, `<family>  <size in MiB, one decimal>  ok|TOO LARGE|MISSING`. It exits with 1 if a file is missing or is `maxWasmBytes` or more.

- [ ] **Step 6: Build all four families and check the sizes**

Take the build slot first (see Global Constraints). Then:

Run: `engine/build.sh all && node tools/check-engine-sizes.mjs`
Expected: four lines that end with `ok`, exit code 0. Free the build slot.

**If a file is TOO LARGE: stop.** Do not change flags to make it fit. Report the four sizes to the owner; the spec gives him the choice.

- [ ] **Step 7: Record and commit**

Write the four sizes into `docs/try/stage-0-results.md` under the heading "Engine file sizes".

```bash
git add engine tools tests docs
git commit -s -m "build: one release engine file for each model family"
```

### Task 3: Model catalogue

**Files:**
- Create: `site/catalogue.json`, `site/js/catalogue/catalogue.js`
- Test: `tests/catalogue.test.mjs`

**Interfaces:**
- Produces, from `catalogue.js`:
  - `PHONE_MAX_BYTES = 500 * 1024 * 1024`
  - `validateCatalogue(data) -> string[]` (the errors; empty means valid)
  - `findModel(catalogue, id) -> ModelEntry | undefined`
  - `totalBytes(entry) -> number`
  - `supportsLanguage(entry, language: string) -> boolean`
  - `modelsFor(catalogue, { language, deviceClass: "computer" | "phone" }) -> ModelEntry[]`
  - `engineArgs(entry, { language, voice }) -> string[]`
  - `chunkCharsFor(entry, language: string) -> number`
- `ModelEntry` (a JSDoc typedef in `catalogue.js`): `id`, `name`, `family`, `engine` (site path that ends with `/`), `files: { url, bytes, sha256: string | null, mount }[]`, `languages: "*" | Record<string, string>` (primary language tag to the engine's language code), `voices: { id, label, default?: true }[]`, `features: { clone: boolean, design: boolean }`, `licence: { name, url, personalUseOnly: boolean }`, `sampleRate`, `quality`, `referenceSpeed`, `phones: boolean`, `chunkChars`, `chunkCharsByLanguage?: Record<string, number>`, `args: string[]`, `env?: Record<string, string>`.

- [ ] **Step 1: Write `site/catalogue.json`**

A JSON object `{ "models": [ ... ] }` with these four entries. Every Hugging Face URL is `https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/<path>`.

| id | family, engine | files: path, bytes, sha256, mount |
|---|---|---|
| `supertonic-3-f16` | `supertonic`, `engine/supertonic/` | `Supertonic-3-GGUF/supertonic-3-f16.gguf`, 312785732, `7a44c47d1f387e4fb163e2eed9615b58470c77e26ac8b2b1a6be49dfb8670899`, `/model.gguf` |
| `kokoro-82m-q8` | `kokoro_tts`, `engine/kokoro_tts/` | `Kokoro-82M-GGUF/kokoro-82m-q8_0.gguf`, 189550976, `9a4ca6176460cdc8c7845b804c0bbe85a4791ee3ffff568a3fdadbb708c63f47`, `/model.gguf`; and the site file `engine/kokoro_tts/espeak-ng-data.bin`, its real byte count, sha256 `null`, `/espeak-ng-data.bin` |
| `pocket-tts-en-q8` | `pocket_tts`, `engine/pocket_tts/` | `PocketTTS-GGUF/english/pocket-tts-english-q8_0.gguf`, 127867968, `3f71cf6a51f93c2f2e554e98970a3f49fb9a98d0c64bed5a815e65be3d2ff588`, `/model.gguf`; and `PocketTTS-GGUF/english/embeddings/alba.safetensors`, 6194424, `69c32db63ca56843d994f81f343f62e0bf2d73f7e4c9bc73e44bb1110b1d8845`, `/alba.safetensors` |
| `omnivoice-q8-16` | `omnivoice`, `engine/omnivoice/` | `OmniVoice-GGUF/omnivoice-q8_0.gguf`, 1350296096, `0e5a721edd1b08d9067ef66f40ded609a6b14f5a8445c703f9869736cabd350a`, `/model.gguf` |

| id | name | languages | voices (default first) | clone, design | licence name, personalUseOnly | sampleRate | quality | referenceSpeed | phones | chunkChars |
|---|---|---|---|---|---|---|---|---|---|---|
| `supertonic-3-f16` | Supertonic 3 | each of `en ko ja ar bg cs da de el es et fi fr hi hr hu id it lt lv nl pl pt ro ru sk sl sv tr uk vi` mapped to itself | `M1 M2 M3 M4 M5 F1 F2 F3 F4 F5` | false, false | OpenRAIL-M, false | 44100 | 3 | 32 | true | 300 |
| `kokoro-82m-q8` | Kokoro | `{ "en": "en-us" }` | `af_heart af_bella af_nicole af_sarah am_adam am_michael` | false, false | Apache-2.0, false | 24000 | 2 | 11 | true | 240 |
| `pocket-tts-en-q8` | PocketTTS | `{ "en": "en" }` | `alba` | true, false | CC-BY-4.0, false | 24000 | 1 | 7.8 | true | 300 |
| `omnivoice-q8-16` | OmniVoice | `"*"` | `auto` (label "Automatic") | true, true | CC-BY-NC, true | 24000 | 4 | 1.6 | false | 300 |

`args` for each entry (`{language}` and `{voice}` are placeholders):

- Supertonic 3: `["--language", "{language}", "--voice-id", "{voice}"]`
- Kokoro: `["--language", "{language}", "--voice-id", "{voice}", "--session-option", "kokoro_tts.weight_context_mb=32", "--session-option", "kokoro_tts.predictor_duration_graph_arena_mb=128", "--session-option", "kokoro_tts.predictor_text_graph_arena_mb=128", "--session-option", "kokoro_tts.predictor_tail_graph_arena_mb=256"]`, and `env`: `{ "AUDIOCPP_ESPEAK_DATA": "/espeak-ng-data.bin" }`
- PocketTTS: `["--request-option", "voice_embedding_file=/{voice}.safetensors"]`
- OmniVoice: `["--num-inference-steps", "16"]`

Licence URLs: Supertonic `https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE`, Kokoro `https://huggingface.co/hexgrad/Kokoro-82M`, PocketTTS `https://huggingface.co/kyutai/pocket-tts`, OmniVoice `https://huggingface.co/k2-fsa/OmniVoice#license`.

Supertonic 3 also has `"chunkCharsByLanguage": { "ja": 120, "ko": 120 }`. These are the engine's own limits for the two languages.

Scope of this plan: Kokoro and PocketTTS are listed for English only. Kokoro ties each voice to one language, and PocketTTS has one weight file for each language. The schema for that comes with the languages stage (stage 3).

- [ ] **Step 2: Write the failing tests**

```js
test("the shipped catalogue is valid", () => assert.deepEqual(validateCatalogue(cat), []));
test("it has the four first models", () => assert.deepEqual(cat.models.map((m) => m.id),
  ["supertonic-3-f16", "kokoro-82m-q8", "pocket-tts-en-q8", "omnivoice-q8-16"]));
test("each Hugging Face URL names the pinned commit", () => {
  for (const m of cat.models) for (const f of m.files)
    if (f.url.startsWith("https://")) assert.ok(f.url.includes("/resolve/d10b30545a7488e023baf7e34833c26a431734d7/"));
});
test("a language matches on its primary tag", () => {
  assert.equal(supportsLanguage(findModel(cat, "supertonic-3-f16"), "en-GB"), true);
  assert.equal(supportsLanguage(findModel(cat, "supertonic-3-f16"), "mr"), false);
  assert.equal(supportsLanguage(findModel(cat, "omnivoice-q8-16"), "mr"), true);
});
test("a phone gets no model above 500 MB and none with phones false", () =>
  assert.deepEqual(modelsFor(cat, { language: "en", deviceClass: "phone" }).map((m) => m.id),
    ["supertonic-3-f16", "kokoro-82m-q8", "pocket-tts-en-q8"]));
test("a computer gets all four for English", () =>
  assert.equal(modelsFor(cat, { language: "en", deviceClass: "computer" }).length, 4));
test("French gets only the models that speak French", () =>
  assert.deepEqual(modelsFor(cat, { language: "fr", deviceClass: "computer" }).map((m) => m.id),
    ["supertonic-3-f16", "omnivoice-q8-16"]));
test("engineArgs for Supertonic 3", () =>
  assert.deepEqual(engineArgs(findModel(cat, "supertonic-3-f16"), { language: "en-US", voice: "M1" }),
    ["--task", "tts", "--family", "supertonic", "--model", "/model.gguf", "--backend", "webgpu",
     "--threads", "1", "--request-option", "seed=1234", "--language", "en", "--voice-id", "M1"]));
test("Japanese and Korean get the smaller chunk size", () => {
  assert.equal(chunkCharsFor(findModel(cat, "supertonic-3-f16"), "ja-JP"), 120);
  assert.equal(chunkCharsFor(findModel(cat, "supertonic-3-f16"), "en"), 300);
});
test("engineArgs for Kokoro uses the engine's language code", () =>
  assert.ok(engineArgs(findModel(cat, "kokoro-82m-q8"), { language: "en", voice: "af_heart" }).join(" ").includes("--language en-us")));
test("engineArgs refuses a voice that the entry does not list", () =>
  assert.throws(() => engineArgs(findModel(cat, "supertonic-3-f16"), { language: "en", voice: "nobody" }), RangeError));
test("engineArgs refuses a language that the entry does not support", () =>
  assert.throws(() => engineArgs(findModel(cat, "supertonic-3-f16"), { language: "mr", voice: "M1" }), RangeError));
test("validateCatalogue reports bad entries", () => {
  // one entry each: duplicate id, an http:// URL, a Hugging Face file with sha256 null, bytes 0, engine without a final "/"
  assert.equal(validateCatalogue(bad).length, 5);
});
```

- [ ] **Step 3: Run to see them fail**

Run: `node --test tests/catalogue.test.mjs`. Expected: FAIL, `catalogue.js` does not exist.

- [ ] **Step 4: Implement `site/js/catalogue/catalogue.js`**

`engineArgs` returns `["--task", "tts", "--family", entry.family, "--model", "/model.gguf", "--backend", "webgpu", "--threads", "1", "--request-option", "seed=1234"]` followed by `entry.args` with the placeholders filled. The fixed seed keeps the voice the same from chunk to chunk. For `languages: "*"`, `{language}` is the primary tag. A site file (a URL that does not start with `https://`) may have `sha256: null`; a Hugging Face file may not.

- [ ] **Step 5: Run to see them pass, then commit**

Run: `node --test tests/catalogue.test.mjs`. Expected: PASS, 13 tests.

```bash
git add site/catalogue.json site/js/catalogue tests/catalogue.test.mjs
git commit -s -m "feat: model catalogue with the four first models"
```

### Task 4: Hash and model store

**Files:**
- Create: `site/js/store/sha256.js`, `site/js/store/model-store.js`, `tests/helpers/fake-storage.mjs`
- Test: `tests/sha256.test.mjs`, `tests/model-store.test.mjs`

**Interfaces:**
- Consumes: `ModelEntry` from Task 3.
- Produces:
  - `createSha256() -> { update(bytes: Uint8Array): void, digestHex(): string }` (incremental, pure JavaScript)
  - The **Storage interface**. Task 7 implements it on OPFS; `fake-storage.mjs` implements it in memory for tests:
    ```
    size(path) -> Promise<number | null>        null when the file does not exist
    append(path, bytes: Uint8Array) -> Promise<void>   makes the file when it is missing
    read(path) -> Promise<Blob>
    remove(path) -> Promise<void>               no error when the file is missing
    readJson(path) -> Promise<object | null>
    writeJson(path, value) -> Promise<void>
    list(prefix) -> Promise<{ path: string, bytes: number }[]>
    ```
  - `createModelStore({ storage, fetchFn = fetch, rewriteUrl = (url) => url }) -> { ensure, isStored, remove }`
    - `ensure(entry, { onProgress?, signal? }) -> Promise<{ mount: string, blob: Blob }[]>`, in the order of `entry.files`
    - `isStored(entry) -> Promise<boolean>`
    - `remove(entry) -> Promise<void>`
    - `onProgress({ file: string, loadedBytes: number, totalBytes: number })`
  - `ModelStoreError` with `code`: `"http" | "hash" | "size" | "quota" | "aborted"`
  - Storage paths: the file is `models/<entry.id>/<last part of the URL>`. The marker `models/<entry.id>/<last part>.ok.json` holds `{ bytes, sha256 }` and is written only after the checks passed.

- [ ] **Step 1: Write the failing hash tests**

```js
import { createHash, randomBytes } from "node:crypto";
const ref = (b) => createHash("sha256").update(b).digest("hex");
test("empty input", () => assert.equal(createSha256().digestHex(), ref(Buffer.alloc(0))));
test("abc", () => { const h = createSha256(); h.update(new TextEncoder().encode("abc")); assert.equal(h.digestHex(), ref("abc")); });
test("1 MiB in one update", () => { /* random bytes, equals ref */ });
test("1 MiB in seven uneven updates gives the same hash", () => { /* cut points 1, 63, 64, 65, 1000, 70000 */ });
```

- [ ] **Step 2: Write the failing model store tests**

The test file has a `fakeFetch(files, { cutAfter?, ignoreRange? })`: it serves `Uint8Array` bodies by URL, honours `Range: bytes=N-` with 206 unless `ignoreRange`, ends the body stream with an error after `cutAfter` bytes, and records each request's URL and headers.

```js
test("it downloads, stores and returns the file", async () => { /* blob bytes equal; marker exists */ });
test("a second ensure makes no request", async () => { assert.equal(requests.length, 1); });
test("a cut download continues with a range request", async () => {
  await assert.rejects(store.ensure(entry), { code: "http" });       // cut after 1000 of 5000 bytes
  await store.ensure(entry);                                          // second try, no cut
  assert.equal(requests[1].headers.range, "bytes=1000-");
  /* stored bytes equal the full file */
});
test("a server that ignores the range starts again from zero", async () => { /* stored bytes equal the full file, not 6000 bytes */ });
test("a wrong hash is refused and the file is removed", async () => {
  await assert.rejects(store.ensure(entryWithWrongHash), { code: "hash" });
  assert.equal(await storage.size("models/m/file.gguf"), null);
});
test("a wrong size is refused", async () => { /* entry.bytes differs: code "size" */ });
test("a full device gives the quota error and keeps the part", async () => {
  // storage.append throws a DOMException named QuotaExceededError after 2000 bytes
  await assert.rejects(store.ensure(entry), { code: "quota" });
  assert.equal(await storage.size("models/m/file.gguf"), 2000);
});
test("an abort gives the aborted error and keeps the part", async () => { /* AbortController */ });
test("rewriteUrl changes the request URL", async () => { /* requests[0].url is the rewritten one */ });
test("a site file with sha256 null is checked by size only", async () => { /* passes */ });
test("remove deletes the files and the markers", async () => { /* storage.list("models/m/") is empty */ });
test("progress reports the loaded bytes up to the total", async () => { /* last event loadedBytes === totalBytes */ });
```

- [ ] **Step 3: Run to see them fail**

Run: `node --test tests/sha256.test.mjs tests/model-store.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 4: Implement `sha256.js`, `fake-storage.mjs` and `model-store.js`**

When a part of a file is in storage and has no marker, `ensure` reads that part back into the hasher first, then requests `Range: bytes=<part size>-`. A 200 answer to a range request means: remove the part and start again.

- [ ] **Step 5: Run to see them pass, then commit**

Run: `node --test tests/sha256.test.mjs tests/model-store.test.mjs`. Expected: PASS, 16 tests.

```bash
git add site/js/store tests
git commit -s -m "feat: model store with resume and hash check"
```

### Task 5: Text chunks and runs

**Files:**
- Create: `site/js/text/chunker.js`, `site/js/engine/run-plan.js`
- Test: `tests/chunker.test.mjs`, `tests/run-plan.test.mjs`

**Interfaces:**
- Produces:
  - `splitIntoChunks(text: string, { maxChars = 300, locale = "en" } = {}) -> string[]`
  - `planRuns(chunks: string[], { speed: number, maxChunks = 20, budgetSeconds = 30, charsPerSecond = 16 }) -> string[][]`

- [ ] **Step 1: Write the failing chunker tests**

```js
test("short sentences join into one chunk", () =>
  assert.deepEqual(splitIntoChunks("One. Two."), ["One. Two."]));
test("a chunk does not cut a sentence", () => {
  const out = splitIntoChunks("First sentence here. Second sentence is here. Third one.", { maxChars: 40 });
  assert.ok(out.length >= 2);
  for (const c of out) { assert.ok(c.length <= 40); assert.ok(c.endsWith(".")); }
});
test("a blank line always starts a new chunk", () =>
  assert.deepEqual(splitIntoChunks("One.\n\nTwo."), ["One.", "Two."]));
test("a line break inside a paragraph becomes a space", () =>
  assert.deepEqual(splitIntoChunks("One line\nand more."), ["One line and more."]));
test("no chunk has a line break or is empty", () => { /* for a text with \r\n, tabs and many blank lines */ });
test("5000 characters without a sentence end stay below the limit", () => {
  const out = splitIntoChunks("word ".repeat(1000));
  for (const c of out) assert.ok(c.length <= 300);
});
test("5000 characters without any space are cut at the limit", () => {
  const out = splitIntoChunks("x".repeat(5000));
  assert.equal(out.length, 17);
});
test("an empty text gives no chunks", () => {
  assert.deepEqual(splitIntoChunks(""), []);
  assert.deepEqual(splitIntoChunks(" \n\t \n"), []);
});
test("all words stay, in the same order", () => { /* the words of the chunks joined equal the words of the input */ });
test("Japanese splits at its own sentence end", () =>
  assert.deepEqual(splitIntoChunks("今日は晴れです。明日は雨です。", { maxChars: 10, locale: "ja" }), ["今日は晴れです。", "明日は雨です。"]));
```

- [ ] **Step 2: Write the failing run plan tests**

```js
const chunk = "x".repeat(160);                       // 10 seconds of audio at 16 characters per second
test("a fast model fills runs of 20 chunks", () =>
  assert.deepEqual(planRuns(Array(45).fill(chunk), { speed: 32 }).map((r) => r.length), [20, 20, 5]));
test("a slow model gets runs inside the 30 second budget", () => {
  const runs = planRuns(Array(45).fill(chunk), { speed: 1.6 });   // 6.25 s of work for each chunk
  assert.equal(runs[0].length, 4);
  assert.equal(runs.length, 12);
});
test("one chunk above the budget is a run of one", () =>
  assert.deepEqual(planRuns(["x".repeat(300)], { speed: 0.1 }).map((r) => r.length), [1]));
test("the order is kept", () => { /* runs.flat() deep-equals the chunks */ });
test("no chunks, no runs", () => assert.deepEqual(planRuns([], { speed: 32 }), []));
```

- [ ] **Step 3: Run to see them fail**

Run: `node --test tests/chunker.test.mjs tests/run-plan.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 4: Implement both modules**

`chunker.js` uses `Intl.Segmenter(locale, { granularity: "sentence" })`. A sentence longer than `maxChars` is cut at the last space before the limit, or at the limit when it has no space. Paragraphs are split at blank lines first. In a paragraph, each run of white space becomes one space, and the sentences are joined as they are in the text, so Japanese gets no added spaces. Each chunk is trimmed.

- [ ] **Step 5: Run to see them pass, then commit**

Run: `node --test tests/chunker.test.mjs tests/run-plan.test.mjs`. Expected: PASS, 15 tests.

```bash
git add site/js/text site/js/engine/run-plan.js tests
git commit -s -m "feat: text chunks and run planning"
```

### Task 6: Engine run controller and WAV

**Files:**
- Create: `site/js/engine/line-tracker.js`, `site/js/engine/run-controller.js`, `site/js/audio/wav.js`, `tests/helpers/fake-engine.mjs`
- Test: `tests/line-tracker.test.mjs`, `tests/run-controller.test.mjs`, `tests/wav.test.mjs`

**Interfaces:**
- Produces:
  - `createLineTracker() -> { onLog(line: string): number[], finish(): number[], wallMs: Map<number, number> }`. `onLog` returns the 1-based numbers of the lines whose WAV file is complete now.
  - `runBatch(module, logSource, job, onLine) -> Promise<{ wallMs: number[] }>`
    - `module`: `{ FS: { writeFile(path, data), readFile(path) -> Uint8Array, unlink(path), mkdirTree(path) }, callMain(args: string[]) -> number | Promise<number> }`
    - `logSource`: `{ listener: ((line: string) => void) | null }`. The owner of the module calls `logSource.listener?.(line)` for each log line.
    - `job`: `{ args: string[], lines: string[], linesPath?: string = "/lines.txt", outDir?: string = "/out" }`
    - `onLine({ index: number, wav: Uint8Array, wallMs: number })`, `index` is 0-based
  - `EngineRunError` with `status: number | null` and `logTail: string[]` (the last 40 log lines)
  - `parseWav(bytes: Uint8Array) -> { sampleRate: number, channels: number, pcm: Int16Array }`
  - `encodeWav({ sampleRate, channels, pcm: Int16Array }) -> Uint8Array`
  - `concatPcm(parts: Int16Array[], gapSamples: number) -> Int16Array` (silence of `gapSamples` between two parts)

**Facts about the engine that this task depends on** (from its source, see the spec section 5.2):
- The log line of a batch request is `[TIMING] request.line_3.wall_ms 489.245`. It can have a `[TIMING ts=...]` form too; match on `request.line_<N>.wall_ms <number>`.
- The engine prints that line **before** it writes `line_3.wav`. So the log of line N means that the file of line N-1 is complete. The last file is complete when `callMain` returns.

- [ ] **Step 1: Write `tests/helpers/fake-engine.mjs`**

`createFakeEngine({ failAtLine?: number }) -> { module, logSource, fsPaths() }`. Its `callMain(args)` reads the paths after `--batch-text-file` and `--out-dir`, then for each line N: calls the listener with the TIMING line, waits one microtask, then writes `<outDir>/line_N.wav` (a valid 16-bit mono WAV whose first sample is N). With `failAtLine: N` it prints `error: device lost` in place of the TIMING line of line N, writes no file for line N, and returns 1. Its `FS.readFile` throws for a path that does not exist.

- [ ] **Step 2: Write the failing tests**

```js
// line-tracker
test("the log of line N completes line N-1", () => {
  const t = createLineTracker();
  assert.deepEqual(t.onLog("[TIMING] request.line_1.wall_ms 788.88"), []);
  assert.deepEqual(t.onLog("[TIMING ts=20261212-212815] request.line_2.wall_ms 489.2"), [1]);
  assert.deepEqual(t.onLog("session.wall_ms 489.1"), []);
  assert.deepEqual(t.finish(), [2]);
  assert.equal(t.wallMs.get(1), 788.88);
});

// run-controller
test("it delivers each line in order with its audio", async () => {
  const seen = [];
  await runBatch(module, logSource, { args: ["--task", "tts"], lines: ["a", "b", "c"] }, (l) => seen.push(l));
  assert.deepEqual(seen.map((l) => l.index), [0, 1, 2]);
  assert.deepEqual(seen.map((l) => parseWav(l.wav).pcm[0]), [1, 2, 3]);
});
test("it passes the batch arguments to the engine", async () => {
  // the fake records its args and the content of the lines file
  assert.deepEqual(recordedArgs, ["--task", "tts", "--batch-text-file", "/lines.txt", "--out-dir", "/out", "--log"]);
  assert.equal(recordedLinesFile, "a\nb\nc\n");
});
test("delivered files are removed from the engine", async () => { assert.deepEqual(fsPaths().filter((p) => p.endsWith(".wav")), []); });
test("a failure keeps the completed lines and reports the log", async () => {
  const seen = [];
  await assert.rejects(runBatch(failing.module, failing.logSource, { args: [], lines: ["a", "b", "c", "d", "e"] }, (l) => seen.push(l)),
    (e) => e instanceof EngineRunError && e.status === 1 && e.logTail.some((l) => l.includes("device lost")));
  assert.deepEqual(seen.map((l) => l.index), [0, 1]);          // failAtLine: 3
});
test("a line with a line break is refused before the engine starts", async () => {
  await assert.rejects(runBatch(module, logSource, { args: [], lines: ["a\nb"] }, () => {}), TypeError);
});
test("an empty line is refused", async () => { /* TypeError */ });
test("the listener is removed after the run", async () => { assert.equal(logSource.listener, null); });

// wav
test("encode then parse gives the same samples", () => { /* 24000 Hz, mono, 5 samples */ });
test("parse finds the data chunk after an extra chunk", () => { /* a WAV with a LIST chunk before data */ });
test("concatPcm puts silence between the parts", () =>
  assert.deepEqual([...concatPcm([Int16Array.of(1, 2), Int16Array.of(3)], 2)], [1, 2, 0, 0, 3]));
```

- [ ] **Step 3: Run to see them fail**

Run: `node --test tests/line-tracker.test.mjs tests/run-controller.test.mjs tests/wav.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 4: Implement the three modules**

`runBatch` reads and delivers a file only when the tracker says that its line is complete. On a failure it first delivers each file that already exists, in order, then throws.

- [ ] **Step 5: Run to see them pass, then commit**

Run: `node --test tests/line-tracker.test.mjs tests/run-controller.test.mjs tests/wav.test.mjs`. Expected: PASS, 11 tests.

```bash
git add site/js/engine site/js/audio/wav.js tests
git commit -s -m "feat: engine run controller and WAV helpers"
```

### Task 7: Engine worker, device checks and the lab page

This task ends stage 0. Its result is a page that the owner uses for the four checks.

**Files:**
- Create: `site/js/engine/engine-worker.js`, `site/js/engine/engine-client.js`, `site/js/store/opfs.js`, `site/js/features.js`, `site/js/config.js`, `site/lab/index.html`, `site/lab/lab.js`, `docs/try/stage-0.md`
- Test: `tests/features.test.mjs`, `tests/config.test.mjs`

**Interfaces:**
- Consumes: `runBatch`, `parseWav`, `encodeWav` (Task 6); `createModelStore` and the Storage interface (Task 4); the catalogue functions (Task 3); `splitIntoChunks`, `planRuns` (Task 5).
- Produces:
  - **Worker protocol.** The page makes the worker with `new Worker("/js/engine/engine-worker.js?engine=" + encodeURIComponent(engineUrl))`. It is a classic worker: it loads the engine with `importScripts(engineUrl + "audiocpp_cli.js")` and our modules with `await import("./run-controller.js")`.
    - Page to worker, one message: `{ type: "run", files: { mount: string, blob: Blob }[], env: Record<string, string>, args: string[], lines?: string[], collect?: string[] }`. With `lines` it is a batch run. Without `lines` the worker calls `callMain(args)` one time and returns the files named in `collect`.
    - Worker to page: `{ type: "status", phase: "starting" | "mounting" | "working" }`, `{ type: "line", index, wav, wallMs }` (the `wav` buffer is transferred), `{ type: "done", wallMs: number[], initMs, mountMs, files?: { path, bytes }[] }`, `{ type: "error", message, status, logTail }`.
    - One worker does one run. The page ends it after `done` or `error`.
  - `runEngine({ engineUrl, files, env?, args, lines, onLine, onStatus?, signal? }) -> Promise<{ wallMs: number[], initMs: number, mountMs: number }>`
  - `runEngineSingle({ engineUrl, files, env?, args, collect, signal? }) -> Promise<{ files: { path: string, bytes: Uint8Array }[] }>`
  - Both reject with `EngineRunError` on an engine error, and with a `DOMException` named `AbortError` when `signal` aborts (the worker is ended).
  - `createOpfsStorage() -> Promise<Storage>` (the Storage interface of Task 4, on `navigator.storage.getDirectory()`)
  - `FEATURES = ["webgpu", "shader-f16", "jspi", "isolation", "aac", "opfs"]`
  - `checkFeatures(env: Record<string, boolean>) -> { ok: boolean, missing: string[] }`
  - `probeFeatures() -> Promise<Record<string, boolean>>` (browser only)
  - `probeAac(sampleRate: number) -> Promise<boolean>` (browser only: it encodes one second of silence with `mp4a.40.2`, mono, and returns true when at least one frame comes out)
  - `rewriteModelUrl(url: string, mirrorOn: boolean) -> string`: with `mirrorOn`, the prefix `https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/` becomes `/hf-mirror/`. A site file (a URL that does not start with `https://`) always gets a `/` in front, so it resolves from the site root on each page.
  - `engineUrlFor(entry) -> string`: `"/" + entry.engine`

- [ ] **Step 1: Write the failing tests**

```js
// features
test("all features present is ok", () =>
  assert.deepEqual(checkFeatures({ webgpu: true, "shader-f16": true, jspi: true, isolation: true, aac: true, opfs: true }), { ok: true, missing: [] }));
test("missing features are listed in the fixed order", () =>
  assert.deepEqual(checkFeatures({ webgpu: true, "shader-f16": false, jspi: true, isolation: true, aac: false, opfs: true }),
    { ok: false, missing: ["shader-f16", "aac"] }));
test("an absent key counts as missing", () => assert.equal(checkFeatures({}).missing.length, 6));

// config
test("the mirror rewrites a pinned Hugging Face URL", () =>
  assert.equal(rewriteModelUrl("https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/Supertonic-3-GGUF/supertonic-3-f16.gguf", true),
    "/hf-mirror/Supertonic-3-GGUF/supertonic-3-f16.gguf"));
test("without the mirror the URL stays", () => { /* same input, false: unchanged */ });
test("a site file becomes a path from the site root", () => {
  assert.equal(rewriteModelUrl("engine/kokoro_tts/espeak-ng-data.bin", true), "/engine/kokoro_tts/espeak-ng-data.bin");
  assert.equal(rewriteModelUrl("engine/kokoro_tts/espeak-ng-data.bin", false), "/engine/kokoro_tts/espeak-ng-data.bin");
});
```

Run: `node --test tests/features.test.mjs tests/config.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 2: Implement `features.js` and `config.js`, and run the tests**

`probeFeatures` detects JSPI with `typeof WebAssembly.Suspending === "function"`, isolation with `self.crossOriginIsolated`, and `shader-f16` on the adapter from `navigator.gpu.requestAdapter()`. `aac` is true only when `probeAac(44100)` and `probeAac(24000)` are both true.

Run: `node --test tests/features.test.mjs tests/config.test.mjs`. Expected: PASS, 6 tests.

- [ ] **Step 3: Implement `engine-worker.js` and `engine-client.js`**

The worker makes the engine module when the `run` message arrives, because `env` goes into the module's `preRun` (`Object.assign(module.ENV, env)`). It gives `createAudioCpp` the options `mainScriptUrlOrBlob` (the absolute URL of `audiocpp_cli.js`) and `locateFile` (the engine folder), as the spike's worker does; the engine's threads need both. It copies each blob into the engine's file system in pieces of 64 MiB (`FS.open`, `FS.truncate`, `FS.write`). Its `print` and `printErr` callbacks call `logSource.listener`. The working reference for all of this is the spike's worker: `~/Desktop/audiobook-spike/page/spike-worker.js`.

- [ ] **Step 4: Implement `opfs.js`**

`append` uses `createWritable({ keepExistingData: true })` and `seek` to the current size. `read` returns the `File` of the handle. Paths with `/` map to directories.

- [ ] **Step 5: Build the lab page**

`site/lab/index.html` and `lab.js`: a plain page, with no design work. It has a checkbox "Use the local copy of the models" (stored in `localStorage` as `wasmvoice.mirror` with the value `"1"`), a results table, and these buttons. Each button adds rows to the table and to one JSON object.

1. **Check this device.** `probeFeatures()` and `probeAac(44100)` and `probeAac(24000)`. Rows: each feature with yes or no, the GPU description, `navigator.deviceMemory`, the storage quota.
2. **Speak with `<model>`**, one button for each model that `modelsFor` returns for this device class. It downloads the model with a progress line, makes chunks from the test paragraph repeated three times, plans runs with `speed: entry.referenceSpeed`, runs them, and plays the result. Rows: download seconds, audio seconds, work seconds, speed (audio seconds / work seconds). A selector above these buttons sets the test text: `Paragraph` (the default), or `Numbers and dates`, which is this text: `On 3 March 2024, Dr. Rao paid $1,250.50 for 12 kg of tea at 9:45 a.m. The 2nd order, no. 47, was 3.5% cheaper, e.g. 1/4 less tax.`
3. **Own voice with PocketTTS.** The clip is a file from a file input, or else the audio of the last button 2 run. The page converts it to 24000 Hz mono WAV (`OfflineAudioContext`, then `encodeWav`). Run A, with `runEngineSingle`: `["--task", "clon", "--family", "pocket_tts", "--model", "/model.gguf", "--backend", "webgpu", "--threads", "1", "--voice-ref", "/ref.wav", "--voice-state-out", "/voice.safetensors"]`, `collect: ["/voice.safetensors"]`. Run B, a batch run with `--request-option voice_embedding_file=/voice.safetensors`, with the voice file mounted. Rows: voice file bytes, speed. It plays the result.
4. **Own voice with OmniVoice** (not on a phone). A batch run with `--voice-ref /ref.wav` added to the entry's args. It plays the result.
5. **Background test.** Runs of one chunk each with the selected model, one after the other for 120 seconds, inside `navigator.locks.request("wasmvoice-convert", ...)`. Rows: the number of runs, the usual time of one run, and the longest time between the ends of two runs.
6. **Remove the stored models.** Calls `remove` of the model store for each catalogue entry.
7. **Copy results.** Puts the JSON object on the clipboard.

The test paragraph is `~/Desktop/audiobook-spike/page/paragraph.txt`; copy its text into `lab.js`.

- [ ] **Step 6: Check what a machine can check**

```bash
node --test tests/
node --check site/js/engine/engine-worker.js && node --check site/js/engine/engine-client.js && node --check site/js/store/opfs.js && node --check site/lab/lab.js
node tools/serve.mjs --mirror ~/Desktop/audiobook-spike/models &
curl -sI http://127.0.0.1:8590/lab/ | head -1
curl -sI http://127.0.0.1:8590/engine/supertonic/audiocpp_cli.wasm | grep -i content-type
curl -sI http://127.0.0.1:8590/hf-mirror/Supertonic-3-GGUF/supertonic-3-f16.gguf | grep -i content-length
```

Expected: all tests pass; no syntax error; `HTTP/1.1 200 OK`; `application/wasm`; `content-length: 312785732`.

- [ ] **Step 7: Write `docs/try/stage-0.md` and commit**

One step and one expected result on each line. Part A, on the Mac in Google Chrome at `http://127.0.0.1:8590/lab/`: tick the local copy box; button 1 (all six features "yes"); button 2 for each of the four models (each plays clear speech; the speeds are near 32x, 11x, 7.8x and 1.6x); button 2 again for each model with the text `Numbers and dates` (the owner writes down what a model reads wrongly); buttons 3 and 4 (the voice resembles the clip); button 5 with Supertonic 3, then with OmniVoice: put the tab in the background immediately after the click and come back after two minutes (the longest time is not more than twice the usual time of one run); then the download check: untick the local copy box, click button 6, and click button 2 for PocketTTS (the download comes from Hugging Face and the speech plays); button 7 and paste. Part B, on the Android phone: connect it with `adb reverse tcp:8590 tcp:8590` and open `http://localhost:8590/lab/` in Chrome; buttons 1, 2 (the three small models), 3 and 7.

If `adb` is not installed (`command -v adb` and `ls ~/Library/Android/sdk/platform-tools/adb` both fail), do not install it. Write that in the try guide as the first line of part B, for the owner.

```bash
git add site docs tests
git commit -s -m "feat: engine worker, device checks and the lab page"
```

- [ ] **Step 8: STOP for the owner's checks**

Give the owner `docs/try/stage-0.md`. Do not start Task 8 before he gave the results. Write his results into `docs/try/stage-0-results.md` and commit them.

**If a check fails, do not work around it.** The spec's risk table says which choice goes to the owner: a phone that cannot run the engine, a phone without AAC encoding, an engine file that is too large, voice cloning that fails in the browser, a conversion that stops in a background tab on the Mac.

### Task 7b: AAC encoder in wasm (added 2026-12-13)

**Why:** in stage 0, Chrome on the owner's Mac encoded AAC at 44100 Hz but refused 24000 Hz. Chrome's source accepts only 44100 and 48000 Hz for AAC (`VerifyCodecSupportStatic` in `third_party/blink/renderer/modules/webcodecs/audio_encoder.cc`). Kokoro, PocketTTS and OmniVoice speak at 24000 Hz. The owner chose "Bundle an AAC encoder (wasm)". This encoder becomes the only AAC path, for all sample rates.

**Files:**
- Create: `engine/aac/build.sh`, `engine/aac/ffmpeg.json`, `engine/aac/aac_shim.c`, `site/codec/aac/LICENSE.LGPL-2.1.txt`, `site/codec/aac/README.txt`, `site/js/audio/aac-encoder.js`, `tests/helpers/adts.mjs`, `tests/aac-encoder.test.mjs`
- Modify: `.gitignore` (add `engine/aac/.src/`, `engine/aac/.build/`, `site/codec/aac/aac.js`, `site/codec/aac/aac.wasm`), `site/js/features.js` and `tests/features.test.mjs` (drop `"aac"` from the required features), `README.md` (one line on the encoder's licence)
- Output, not in git: `site/codec/aac/aac.js`, `site/codec/aac/aac.wasm`

**Interfaces:**
- Produces: `createAacEncoder({ sampleRate: number, bitrate: number }) -> Promise<AacEncoder>` from `site/js/audio/aac-encoder.js`, mono only.
  - `AacEncoder`: `{ audioSpecificConfig: Uint8Array, encode(pcm: Int16Array) -> AacFrame[], flush() -> AacFrame[], close(): void }`
  - `AacFrame`: `{ data: Uint8Array, duration: number }` (raw AAC frames without ADTS headers; `duration` in samples, 1024).
  - In a browser it loads `/codec/aac/aac.js`; in Node the test passes the module factory in: `createAacEncoder({ sampleRate, bitrate, loadModule })`, where `loadModule` defaults to `() => import("/codec/aac/aac.js")`.
  - `encode` may be called with any number of samples; the encoder keeps the rest below one frame for the next call.
- Produces: `FEATURES = ["webgpu", "shader-f16", "jspi", "isolation", "opfs"]` (no `"aac"`). `probeFeatures` still returns `aac` as information for the lab.
- Produces: `tests/helpers/adts.mjs` with `toAdts({ sampleRate, frames }) -> Uint8Array` (adds a 7-byte ADTS header to each raw frame). Task 8 adds `splitAdts` to the same file.

- [ ] **Step 1: Write `engine/aac/ffmpeg.json` and get the source**

`{ "tag": "n9.1", "commit": "74e4393595cf2b5857f0da925c4e0dd74ea306e5", "licence": "LGPL-2.1-or-later" }`. `build.sh` fetches that tag into `engine/aac/.src/ffmpeg` (`git init`, `git fetch --depth 1 https://github.com/FFmpeg/FFmpeg.git refs/tags/n9.1`, `git checkout FETCH_HEAD`) and stops if `git rev-parse HEAD` is not the pinned commit.

- [ ] **Step 2: Write `engine/aac/build.sh`**

With the Emscripten of `.toolchain/emsdk` (as in `engine/build.sh`), in `engine/aac/.build` (never in the repo root):
1. `emconfigure <src>/configure` with `--target-os=none --arch=x86_32 --enable-cross-compile --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm --disable-everything --disable-programs --disable-doc --disable-avdevice --disable-avformat --disable-swscale --disable-swresample --disable-avfilter --disable-network --disable-pthreads --disable-asm --disable-x86asm --disable-inline-asm --disable-debug --disable-autodetect --enable-encoder=aac --extra-cflags=-O3`. No `--enable-gpl`, no `--enable-nonfree`.
2. `emmake make -j 8` for `libavcodec/libavcodec.a` and `libavutil/libavutil.a`.
3. `emcc -O3 aac_shim.c libavcodec.a libavutil.a -o site/codec/aac/aac.js -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createAacModule -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH=1 -sEXPORTED_FUNCTIONS=<the shim functions, _malloc, _free> -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16`. No threads.
4. Copies `COPYING.LGPLv2.1` of the source to `site/codec/aac/LICENSE.LGPL-2.1.txt`, and prints the size of `aac.wasm`.

This is a small build (one library); it does not need the shared build slot.

- [ ] **Step 3: Write `engine/aac/aac_shim.c`**

A thin C layer over `avcodec_send_frame` / `avcodec_receive_packet` with the `aac` encoder, `AV_SAMPLE_FMT_FLTP`, mono, the given sample rate and bit rate. Functions: open (returns a handle or 0), the extradata pointer and length (the AudioSpecificConfig), encode one frame of 1024 samples (16-bit in, converted to float), flush, the packets out (pointer, size, duration), close. `site/codec/aac/README.txt` names FFmpeg n9.1, the licence, the source URL and `engine/aac/build.sh`.

- [ ] **Step 4: Write the failing tests `tests/aac-encoder.test.mjs`**

Each test loads the built module with `loadModule: () => import(<absolute path of site/codec/aac/aac.js>)`.

```js
test("the AudioSpecificConfig is AAC-LC mono at 24000 Hz", async () => {
  const enc = await createAacEncoder({ sampleRate: 24000, bitrate: 48000, loadModule });
  assert.deepEqual([...enc.audioSpecificConfig.subarray(0, 2)], [0x13, 0x08]); enc.close();
});
test("the AudioSpecificConfig is AAC-LC mono at 44100 Hz", async () => { /* [0x12, 0x08] at 64000 bit/s */ });
test("every frame lasts 1024 samples", async () => { /* 3 s of a tone: each frame.duration === 1024 */ });
test("the frames cover the whole input", async () => {
  // 2 s at 24000 Hz in 7 uneven encode() calls, then flush(): frames x 1024 >= 48000 and < 48000 + 3 x 1024
});
test("macOS decodes our AAC to the same tone", { skip: !hasAfconvert }, async () => {
  // 1. 2 s of a 440 Hz sine, 24000 Hz, 16-bit, amplitude 0.5; encode + flush
  // 2. write toAdts({ sampleRate: 24000, frames }) to out.aac
  // 3. afinfo out.aac matches /1 ch,\s+24000 Hz, 'aac '/
  // 4. afconvert -f WAVE -d LEI16 out.aac out.wav; parseWav: duration within 0.2 s of 2.0 s
  // 5. the zero crossings of the middle second give 440 Hz +- 5
});
test("it is fast enough for a book", async () => {
  // 60 s of noise at 24000 Hz: encode + flush takes less than 3 s (at least 20x real time); print the measured factor
});
```

Change `tests/features.test.mjs`: the full object has no `aac`; the missing-features test expects `["shader-f16"]` for `{ webgpu: true, "shader-f16": false, jspi: true, isolation: true, opfs: true }`; an empty object misses 5.

- [ ] **Step 5: Run them to see them fail, build, implement `aac-encoder.js`, run them to see them pass**

Run: `node --test tests/aac-encoder.test.mjs tests/features.test.mjs`. Expected first: FAIL (no module). Then `engine/aac/build.sh`, then implement. Expected: PASS, and the full suite passes. Record the size of `aac.wasm` and the measured speed in the report.

- [ ] **Step 6: Commit**

```bash
git add engine/aac site/codec/aac/LICENSE.LGPL-2.1.txt site/codec/aac/README.txt site/js/audio/aac-encoder.js site/js/features.js tests/aac-encoder.test.mjs tests/features.test.mjs tests/helpers/adts.mjs .gitignore README.md
git commit -s -m "feat: AAC encoder in wasm from FFmpeg"
```

---

## Stage 1: the Text tool

### Task 8: M4A writer

**Files:**
- Create: `site/js/audio/mp4.js`, `site/js/audio/bitrate.js`, `tests/helpers/adts.mjs`
- Test: `tests/mp4.test.mjs`, `tests/bitrate.test.mjs`

**Interfaces:**
- Consumes: `encodeWav` (Task 6), in the test only.
- Produces:
  - `buildM4a({ sampleRate: number, channels: number, audioSpecificConfig: Uint8Array, frames: { data: Uint8Array, duration: number }[], title?: string }) -> Uint8Array`. `duration` is in samples (1024 for AAC-LC). Box order: `ftyp` (major brand `M4A `), `moov`, `mdat`. The media timescale is `sampleRate`. With a `title`, the file has a `©nam` item.
  - `aacBitrate(sampleRate: number) -> 64000 | 48000`: 64000 when `sampleRate >= 32000`, else 48000.
  - Test helper `splitAdts(bytes) -> { audioSpecificConfig: Uint8Array, sampleRate, channels, frames: Uint8Array[] }` (the frames without their ADTS headers).

- [ ] **Step 1: Write the failing tests**

```js
test("the boxes are in the order ftyp, moov, mdat", () => { /* three fake frames of 5, 7 and 9 bytes */
  assert.deepEqual(topLevelBoxes(file).map((b) => b.type), ["ftyp", "moov", "mdat"]); });
test("the major brand is M4A", () => { /* bytes 8..12 are "M4A " */ });
test("mdat holds the frames, one after the other", () => { /* payload equals the frames joined */ });
test("the sample sizes and the chunk offset point at the frames", () => {
  // read stsz and stco from the file; file.subarray(offset, offset + 5) equals frame 0
});
test("the duration is the sum of the frame durations", () => { /* mdhd: timescale 24000, duration 3072 */ });
test("a title is stored as the name item", () => { /* the file contains "©nam" and the title bytes */ });
test("macOS reads a real AAC file that we wrote", { skip: !hasAfconvert }, () => {
  // 1. make a 2 second 440 Hz sine, 24000 Hz mono, with encodeWav; write it to a temp folder
  // 2. execFileSync("afconvert", ["-f", "adts", "-d", "aac", "in.wav", "out.aac"])
  // 3. splitAdts(out.aac), buildM4a(...), write out.m4a
  // 4. const info = execFileSync("afinfo", ["out.m4a"]).toString()
  assert.match(info, /1 ch,\s+24000 Hz, 'aac '/);
  assert.ok(Math.abs(Number(/estimated duration: ([0-9.]+)/.exec(info)[1]) - 2.0) < 0.15);
});
test("the bitrate rule", () => { assert.equal(aacBitrate(44100), 64000); assert.equal(aacBitrate(24000), 48000); });
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/mp4.test.mjs tests/bitrate.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement `mp4.js`, `bitrate.js` and `adts.mjs`**

`moov` holds `mvhd` and one `trak` (`tkhd`, `mdia` with `mdhd`, `hdlr` of type `soun`, and `minf` with `smhd`, `dinf`, and `stbl` with `stsd` (`mp4a` with `esds`), `stts`, `stsc`, `stsz`, `stco`). All frames are in one chunk. Because `moov` is before `mdat`, calculate the `moov` size first to know the chunk offset.

- [ ] **Step 4: Run to see them pass, then commit**

Run: `node --test tests/mp4.test.mjs tests/bitrate.test.mjs`. Expected: PASS, 8 tests on macOS.

```bash
git add site/js/audio tests
git commit -s -m "feat: M4A writer"
```

### Task 9: AAC encoder worker

**Files:**
- Create: `site/js/audio/m4a-encode.js`, `site/js/audio/encoder-worker.js`, `site/js/audio/encoder-client.js`
- Modify: `site/lab/index.html`, `site/lab/lab.js` (one more button)
- Test: `tests/m4a-encode.test.mjs`

**Interfaces:**
- Consumes: `buildM4a`, `aacBitrate` (Tasks 8 and 7); `createAacEncoder` (Task 7b).
- Produces: `pcmToM4a({ sampleRate, pcm: Int16Array, title?, createEncoder = createAacEncoder }) -> Promise<{ m4a: Uint8Array, seconds: number }>` in `m4a-encode.js` (pure; Node-tested). It feeds the samples in pieces of one second, flushes, and calls `buildM4a` with the encoder's `audioSpecificConfig` and frames, at `aacBitrate(sampleRate)`.
- Produces: `encodeM4a({ sampleRate: number, pcm: Int16Array, title?: string }) -> Promise<{ m4a: Uint8Array, seconds: number }>` in `encoder-client.js`. Mono only. The module worker (`new Worker(url, { type: "module" })`) calls `pcmToM4a` and posts the result with a transfer.

- [ ] **Step 1: Write the failing test `tests/m4a-encode.test.mjs`**

```js
test("macOS reads the M4A that we make at 24000 Hz", { skip: !hasAfinfo }, async () => {
  // 2 s of a 440 Hz sine; pcmToM4a with createEncoder bound to the Node loadModule of Task 7b
  // afinfo out.m4a matches /1 ch,\s+24000 Hz, 'aac '/ and the duration is within 0.15 s of 2.0
});
test("the same at 44100 Hz", { skip: !hasAfinfo }, async () => { /* ... */ });
test("seconds is the PCM length divided by the sample rate", async () => { /* 1.5 s in, seconds === 1.5 */ });
```

Run: `node --test tests/m4a-encode.test.mjs`. Expected: FAIL (no module).

- [ ] **Step 2: Implement `m4a-encode.js`, the worker and the client; run the test to see it pass**

Expected: PASS, 3 tests.

- [ ] **Step 3: Add the lab button "Make an M4A"**

It encodes the audio of the last "Speak" run and shows a download link `lab-test.m4a` and a row with the bytes and the seconds.

- [ ] **Step 4: Check what a machine can check, then commit**

Run: `node --test "tests/**/*.test.mjs" && node --check site/js/audio/encoder-worker.js && node --check site/js/audio/encoder-client.js && node --check site/lab/lab.js`
Expected: all tests pass and no syntax error. The owner checks the audio in Task 11's try guide.

```bash
git add site/js/audio/m4a-encode.js site/js/audio/encoder-worker.js site/js/audio/encoder-client.js site/lab/index.html site/lab/lab.js tests/m4a-encode.test.mjs
git commit -s -m "feat: AAC encoder worker"
```

### Task 10: Shelf store

**Files:**
- Create: `site/js/store/shelf.js`
- Test: `tests/shelf.test.mjs`

**Interfaces:**
- Consumes: the Storage interface and `fake-storage.mjs` (Task 4).
- Produces: `createShelf(storage) -> { add, update, list, get, remove, saveFile, readFile }`
  - `add({ kind: "narration" | "book", title?, language, modelId, voice, text? }) -> Promise<ShelfItem>`
  - `update(id, patch) -> Promise<ShelfItem>`; `get(id) -> Promise<ShelfItem | null>`; `list() -> Promise<ShelfItem[]>` (newest first); `remove(id) -> Promise<void>`
  - `saveFile(id, name: string, bytes: Uint8Array) -> Promise<void>`; `readFile(id, name) -> Promise<Blob>`
  - `ShelfItem`: `{ id: string, kind, title: string, language: string, modelId: string, voice: string, state: "waiting" | "converting" | "ready" | "paused" | "failed", seconds: number | null, measuredSpeed?: number, createdAt: string, text?: string }`
  - Storage paths: `shelf/<id>/meta.json` and `shelf/<id>/<name>`. `id` comes from `crypto.randomUUID()`.

- [ ] **Step 1: Write the failing tests**

```js
test("add makes a waiting item with an id and a date", async () => { /* state "waiting", seconds null */ });
test("a narration without a title gets the first 40 characters of its text", async () => {
  const item = await shelf.add({ kind: "narration", language: "en", modelId: "m", voice: "M1", text: "a".repeat(60) });
  assert.equal(item.title, "a".repeat(40) + "…");
});
test("update changes the stored item", async () => { /* state "ready", seconds 12.5; get returns the same */ });
test("list is newest first", async () => { /* three items */ });
test("saveFile then readFile gives the same bytes", async () => { /* audio.m4a */ });
test("remove deletes the item and all of its files", async () => { assert.deepEqual(await storage.list("shelf/" + id + "/"), []); });
test("get of an unknown id is null", async () => { /* ... */ });
```

- [ ] **Step 2: Run to see them fail, implement, run to see them pass**

Run: `node --test tests/shelf.test.mjs`. Expected: FAIL first (no module), then PASS, 7 tests.

- [ ] **Step 3: Commit**

```bash
git add site/js/store/shelf.js tests/shelf.test.mjs
git commit -s -m "feat: shelf store"
```

### Task 11: The Text tool

**Files:**
- Create: `site/js/text/narration.js`, `site/js/app.js`, `site/js/ui/text-tool.js`, `site/js/ui/shelf-view.js`, `site/js/ui/player.js`, `site/js/ui/unsupported.js`, `site/css/app.css`, `docs/try/stage-1.md`
- Modify: `site/index.html` (replace the placeholder)
- Test: `tests/narration.test.mjs`

**Interfaces:**
- Consumes: `splitIntoChunks`, `planRuns` (Task 5); `supportsLanguage`, `engineArgs`, `chunkCharsFor`, `totalBytes`, `findModel` (Task 3); `parseWav`, `encodeWav`, `concatPcm` (Task 6); `runEngine`, `engineUrlFor`, `rewriteModelUrl`, `probeFeatures`, `checkFeatures`, `createOpfsStorage` (Task 7); `createModelStore` (Task 4); `encodeM4a` (Task 9); `createShelf` (Task 10).
- Produces:
  - `TEXT_MAX_CHARS = 20000`, `GAP_SECONDS = 0.15`
  - `narrate({ text, entry, language, voice, speed, deps, onProgress?, signal? }) -> Promise<ShelfItem>`
    - `deps`: `{ ensureModel(entry, { onProgress, signal }) -> Promise<{ mount, blob }[]>, runEngine(options) -> Promise<{ wallMs }>, encodeM4a({ sampleRate, pcm, title }) -> Promise<{ m4a, seconds }>, shelf }`
    - `onProgress({ phase: "model" | "speech" | "file", loadedBytes?, totalBytes?, doneChunks?, totalChunks? })`
    - It rejects with `NarrationError`, `code`: `"empty" | "too-long" | "language"`, before it makes a shelf item.
    - The ready item has `seconds` (the PCM length divided by the sample rate) and `measuredSpeed` (those seconds divided by the engine's work seconds, which is the sum of `wallMs`).
    - Shelf files: `audio.m4a` and `audio.wav`.

- [ ] **Step 1: Write the failing tests for `narrate`**

The tests use fakes for all four `deps`. The fake `runEngine` calls `onLine` for each line with a WAV of one second at the entry's sample rate, and records its options.

```js
test("it makes a ready item with both files", async () => {
  const item = await narrate({ text: "One. Two.\n\nThree.", entry, language: "en", voice: "M1", speed: 32, deps });
  assert.equal(item.state, "ready");
  assert.ok((await deps.shelf.readFile(item.id, "audio.m4a")).size > 0);
  assert.ok((await deps.shelf.readFile(item.id, "audio.wav")).size > 0);
});
test("the length includes a gap between two chunks", async () => {
  // two chunks of 1 second each at 44100 Hz: 2 seconds + 0.15 seconds
  assert.ok(Math.abs(item.seconds - 2.15) < 0.01);
});
test("the engine gets the catalogue arguments and the planned lines", async () => {
  assert.deepEqual(engineCalls[0].args, engineArgs(entry, { language: "en", voice: "M1" }));
  assert.deepEqual(engineCalls.flatMap((c) => c.lines), splitIntoChunks("One. Two.\n\nThree.", { maxChars: chunkCharsFor(entry, "en"), locale: "en" }));
});
test("progress counts the chunks", async () => { /* the last speech event has doneChunks === totalChunks */ });
test("an empty text is refused", async () => { await assert.rejects(narrate({ ...base, text: " \n " }), { code: "empty" }); assert.equal((await deps.shelf.list()).length, 0); });
test("a text above 20000 characters is refused", async () => { /* code "too-long" */ });
test("a language that the model cannot speak is refused", async () => { /* Supertonic 3 with "mr": code "language", no engine call */ });
test("an engine failure marks the item failed and passes the error on", async () => {
  await assert.rejects(narrate({ ...base, deps: { ...deps, runEngine: failingRunEngine } }), EngineRunError);
  assert.equal((await deps.shelf.list())[0].state, "failed");
});
test("an abort removes the item", async () => { /* AbortError; the shelf is empty */ });
```

- [ ] **Step 2: Run to see them fail, implement `narration.js`, run to see them pass**

Run: `node --test tests/narration.test.mjs`. Expected: FAIL first (no module), then PASS, 9 tests.

`narrate` works in this order: checks, `shelf.add` and `shelf.update` to `converting`, `ensureModel`, `splitIntoChunks` with `chunkCharsFor(entry, language)`, `planRuns`, one `runEngine` for each run, `concatPcm` with a gap of `GAP_SECONDS`, `encodeM4a`, `saveFile` two times, `shelf.update` to "ready".

- [ ] **Step 3: Build the page**

Follow the spec section 6.11 and the confirmed wireframe (`~/Desktop/audiobook-spike/.superpowers/brainstorm/94590-1797093288/content/site-v1.html`, part 3). Stage 1 has this subset:

- **Top bar:** the name `wasmvoice`; the tabs `Audiobooks` (off, with the hint "next stage"), `Text` (on) and `Subtitles` (off, with the hint "version 2").
- **Left:** the heading `Narrations`, the list from `shelf.list()` with each item's title, state and length, and a storage line from `navigator.storage.estimate()`.
- **Right, the Text tool:** a text area with the placeholder `Paste or type the text for the narration here.`; the line `The text stays on this device. The voice runs in this tab.`; a language list with the 31 languages of Supertonic 3 (the default is the primary tag of `navigator.language` when it is in the list, else `en`); a voice list with the 10 voices (default `M1`); the line `Voice model: Supertonic 3 (OpenRAIL-M)`, which links to the licence URL of the entry; the button `Make the audio`.
- **While it works:** for the model, `Getting the voice model: 120 of 298 MB (one time)`; for the speech, `Making the audio: 3 of 12 parts`; a `Cancel` button.
- **When it is ready:** the item is selected on the shelf, the player plays `audio.m4a`, and two links download `audio.m4a` and `audio.wav`. Each shelf item has a `Remove` button.
- **Errors, in plain words:** `empty`: `Type or paste some text first.` `too-long`: `This text is longer than 20,000 characters. Longer texts come with the Audiobooks tool.` `language`: `This voice cannot speak that language.` Model store `quota`: `There is not enough space on this device for the voice model.` Model store `http`: `The download stopped. Try again; it continues where it stopped.` Model store `hash` or `size`: `The voice model file was damaged. Try again; it downloads again.` An engine error: `The voice engine stopped. Try again.`
- **A browser that cannot run the engine:** `app.js` runs `probeFeatures` first. If `checkFeatures` is not ok, it shows only the page from `unsupported.js`: the title `wasmvoice cannot run in this browser`, the missing features in plain words (`webgpu`: `WebGPU`, `shader-f16`: `16-bit numbers on the GPU`, `jspi`: `JavaScript Promise Integration`, `isolation`: `cross-origin isolation`, `opfs`: `private file storage`), and the line `It works in Google Chrome and Microsoft Edge on a computer, and in Chrome on many Android phones.`

`app.js` connects the real `deps`: the model store on OPFS with `rewriteModelUrl(url, localStorage.getItem("wasmvoice.mirror") === "1")`, `runEngine` with `engineUrlFor(entry)`, `encodeM4a`, and the shelf. The `speed` for `planRuns` is `entry.referenceSpeed`.

`app.js` also does three things from the spec:

- It calls `navigator.storage.persist()` one time.
- Before a model download, it compares the free space from `navigator.storage.estimate()` with `totalBytes(entry)`. If the space is not sufficient, it shows the `quota` message and starts no download.
- It runs each `narrate` call inside `navigator.locks.request("wasmvoice-convert", ...)`. So only one engine works at a time, and a background tab stays active.

A narration keeps its WAV file next to the M4A file. That is at most approximately 110 MB for the longest text, and `Remove` frees it. The style is simple and calm; the owner reviews it on the working page.

- [ ] **Step 4: Check what a machine can check**

```bash
node --test tests/
for f in site/js/app.js site/js/ui/*.js site/js/text/narration.js; do node --check "$f"; done
curl -s http://127.0.0.1:8590/ | grep -c "wasmvoice"
curl -sI http://127.0.0.1:8590/js/app.js | head -1
```

Expected: all tests pass; no syntax error; the count is 1 or more; `HTTP/1.1 200 OK`. Start the server as in Task 7 first if it does not run.

- [ ] **Step 5: Write `docs/try/stage-1.md` and commit**

One step and one expected result on each line, for Google Chrome on the Mac at `http://127.0.0.1:8590/`:

1. Paste the test paragraph and click `Make the audio`. Expected: the model download shows its progress (first time only), then the parts count up, then the narration is on the shelf and plays.
2. Click the M4A link and open the file in QuickTime Player. Expected: it plays, and its length matches the page.
3. Click the WAV link. Expected: the file plays.
4. Reload the page. Expected: the narration is on the shelf and plays. No download occurs.
5. Select the language French, paste a French sentence, select voice `F1`, and make the audio. Expected: French speech.
6. Click `Make the audio` with an empty text area. Expected: `Type or paste some text first.`
7. Paste a long text, click `Make the audio`, then `Cancel`. Expected: the work stops and no new item is on the shelf.
8. Click `Remove` on an item. Expected: it goes away, and the storage line becomes smaller.
9. Open the page in Safari. Expected: the "cannot run in this browser" page.
10. On the lab page, click `Make an M4A` after a `Speak` run. Expected: the downloaded file plays.

If stage 0 passed on the phone, the guide repeats steps 1, 2 and 4 on the phone.

```bash
git add site docs tests
git commit -s -m "feat: the Text tool"
```

- [ ] **Step 6: STOP for the owner's checks**

Give the owner `docs/try/stage-1.md`. This is acceptance item 2 of the spec. After he accepts it, the next plan (stage 2, audiobooks) is written.
