# wasmvoice plan 7 (the Transcribe tab) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Transcribe tab on wasmvoice.com. You paste a YouTube link (through a local yt-dlp helper) or drop an audio or video file. Whisper runs on the device and gives the words with a time on each line, as text, SRT and VTT.

**Architecture:**
- **Part A, stage 0, measures first.** It converts the Whisper models, builds one new engine family (`transcribe`), builds the local helper, and times and judges the results. It ends at an owner gate.
- **Part B, the build.** One new FFmpeg build turns any input file into 16 kHz or 44.1 kHz mono PCM, in pieces. Pure modules then:
  - cut the PCM into parts of about 10 minutes;
  - run the voice separation, the voice detector and Whisper on each part, through the existing `runEngineSingle`;
  - turn the word times into lines.
- **Jobs and storage.** A transcript is a shelf item of kind `"transcript"`. It waits in the one job queue, in the same order as books. The helper is one Deno TypeScript file, installed by `install.sh` from a GitHub release.

**Tech Stack:**
- Plain ES modules in the browser.
- Node built-ins for the tests (`node --test`), and headless Chrome over CDP (`npm run check`).
- audio.cpp pinned at `5c3becb` (Emscripten 6.0.13).
- FFmpeg n9.1, the pin in `engine/aac/ffmpeg.json`, LGPL only.
- For the helper: Deno with built-in APIs only, the official yt-dlp release binary, and `deno test`.

**Spec:** `docs/specs/2026-12-25-wasmvoice-transcribe-design.md` (approved by the owner 2026-12-26). The spec is binding. Where this plan decides something that the spec leaves to the builder, it says "Plan call".

Branch: `build/transcribe` (head 39f7bd3). Line numbers below are at that commit.

## Global Constraints

- No npm, no Playwright or Puppeteer, and no new library. The outside code is limited to the following:
  - audio.cpp `5c3becb`, FFmpeg n9.1 (unmodified, no `--enable-gpl`, no `--enable-nonfree`) and pdf.js v6.5.438.
  - On the user's computer only: the official Deno and yt-dlp release binaries, pinned by version and sha256.
  - The helper imports nothing (no `jsr:`, `npm:` or `https:` imports).
- Everything on the site is static files. The page loads nothing from any host except these: the site, the pinned Hugging Face URLs, and `http://127.0.0.1:47821` (the helper).
- Every served file is at most 25 MiB (`engine/families.json` `maxWasmBytes`).
- Every button, select and box is at least 44 px high. Text contrast is at least 4.5:1 in light and dark, and `tests/contrast.test.mjs` gets every new colour pair.
- The user's file, its audio and its text never leave the device. The only exception: a link goes to the helper on the same computer.
- `tests/no-cloning.test.mjs` words stay out of `site/`. Task 14 adds `getDisplayMedia` to that list, because the owner said "No" to tab listening.
- `site/privacy.html` must not match `/recording|clip|transcript|Record/` (`tests/notices.test.mjs:86`). There, write "the text", not "transcript".
- `site/notices.html` must not match `/open source/i` (`tests/notices.test.mjs:92`).
- The deploy scan words never appear in `site/` or `helper/`: `/Users/`, the user name, the private email, `.superpowers`, `Ruling: `, `P<n>-R<n>`, `subagent`, and the private words from the local words file.
- Test media stays out of the repo and the tests. That covers clips, their text, lyrics and the owner's links. Fixtures are synthetic tones, or speech made by our own engine from a sentence in the repo. Stage 0 files live in `.superpowers/transcribe-stage-0/`, which git ignores.
- Never start, stop or use ports 8581 or 8590. The helper port is **47821**. Browser checks run with `npm run check -- --only <name>`. Unit tests run with `npm test`, and the helper tests with `deno test --allow-net --allow-run --allow-read --allow-write --allow-env helper/`.
- Work only in `~/Desktop/wasmvoice`. Keep at least 100 GiB of disk free.
- Commits: `git commit -s`, no Co-Authored-By trailer, and no `#N` in messages. Nothing is pushed. These need the owner's word at the time: the Hugging Face upload (approved for after gate G1), the GitHub release of the helper, every deploy, and every push.
- Code comments are one or two short lines. UI text uses short, plain sentences, like the existing messages.

## Review Focus

1. **A part with no speech** (an intro with music, applause, silence) gives no lines. Whisper must not invent words there. Test: Task 13, `a part without speech gives no lines`.
2. **A 3-hour file never sits in memory whole.** Decoding and cutting hold at most one part, plus one piece. Test: Task 9, `the part writer holds at most maxSeconds of audio`.
3. **A reload during the work** goes on from the first part that is not ready, with no line twice. Test: Task 13, `a stopped job goes on from the first part that is not ready`.
4. **The helper is missing, stops during a download, or yt-dlp fails** (a private video, a live stream). The page says so in one line, and the item does not stay "converting". Tests: Task 14, `a download that stops mid-way fails the item with the helper's reason`; Task 4, `a live video is refused`.
5. **Another website or a rebinding host calls the helper.** The helper answers 403 and runs nothing. Test: Task 4, `requests from other origins or hosts get 403 and start no yt-dlp`.

---

# Part A: stage 0 (measure first)

**Gate G0, before Task 3.** The controller needs `.superpowers/transcribe-stage-0/clips.txt` with four lines, `<kind> <link>`. The kinds are `chant`, `bhajan`, `marathi-song` and `english-talk`. The owner gives the links. If the file is missing when Task 3 starts, stop and ask the owner for it.

### Task 1: The Whisper models as GGUF, made on this Mac

**Files:**
- Create: `engine/whisper/whisper.json`. The pins:
  - `{ "turbo": { "repo": "openai/whisper-large-v3-turbo", "revision": "<commit sha>" }, "full": { "repo": "openai/whisper-large-v3", "revision": "<commit sha>" }, "type": "q8_0" }`
  - Take each revision from `https://huggingface.co/api/models/<repo>` (`sha`) on the day of the task.
- Create: `engine/whisper/convert.sh`. Usage: `engine/whisper/convert.sh turbo|full`.
- Create: `site/js/transcribe/whisper-languages.json`. The language codes in the order of the checkpoint's `generation_config.json` `lang_to_id`, without the `<|` `|>` marks.
- Test: `tests/whisper-pins.test.mjs`.

**Interfaces:**
- Produces:
  - `engine/.build/whisper/<turbo|full>-q8_0.gguf`, git ignored.
  - `engine/.build/native-tools/bin/audiocpp_gguf` and `audiocpp_cli`, a native Metal build used by Tasks 2 and 5.
  - `whisper-languages.json`, an array of 100 strings.

- [ ] **Step 1: Write the failing test.**
  - `test("both checkpoints are pinned to a 40-character commit")`: for `turbo` and `full`, `revision` matches `/^[0-9a-f]{40}$/`, and `type === "q8_0"`.
  - `test("the language list has the 100 Whisper codes")`: the JSON array has length 100, has no duplicates, and includes `"en"`, `"hi"`, `"mr"`, `"sa"`, `"ta"`, `"te"`, `"bn"`, `"gu"`, `"kn"`, `"ml"`, `"pa"`, `"ur"`, `"yue"` and `"jw"`.
- [ ] **Step 2:** Run `node --test tests/whisper-pins.test.mjs`. Expected: FAIL (no files).
- [ ] **Step 3: Write `convert.sh`.**
  - It builds native audio.cpp from `engine/.src/audio.cpp`, with `-DAUDIOCPP_MODELS="crisperwhisper;silero_vad;roformer;demucs"` (check the family names against `src/models/`), into `engine/.build/native-tools`.
  - It downloads `model.safetensors`, `config.json`, `generation_config.json`, `tokenizer.json`, `preprocessor_config.json` and `LICENSE` (when present) at the pinned revision, into `engine/.build/whisper-src/<name>/`.
  - It runs `audiocpp_gguf --input …/model.safetensors --root … --family crisperwhisper --model-spec model_specs/crisperwhisper.json --type q8_0 --output engine/.build/whisper/<name>-q8_0.gguf` (`docs/models/crisperwhisper.md:179-189`).
  - If a checkpoint is stored in FP32, cast it to F16 first (`docs/models/crisperwhisper.md:46-50`).
  - It writes `whisper-languages.json` from `generation_config.json`.
- [ ] **Step 4:** Run `engine/whisper/convert.sh turbo`, then `engine/whisper/convert.sh full`, then the test. Expected:
  - The test passes.
  - The turbo file is about 934 MB, and the full file is about 1.6 GB.
  - In the ledger, write each size and sha256 (`shasum -a 256`).
- [ ] **Step 5: Native smoke test.** Run the native `audiocpp_cli --task asr --family crisperwhisper --model <turbo gguf> --backend metal --audio engine/.build/whisper/smoke.wav --request-option language=en --text-out engine/.build/whisper/smoke.txt --words-out engine/.build/whisper/smoke-words.json`. Make `smoke.wav` with `say -o engine/.build/whisper/smoke.aiff "The lighthouse keeper climbed the narrow stairs each evening."` and `ffmpeg -i … -ar 16000 -ac 1 smoke.wav`. It stays local. Expected: the text contains "lighthouse", and the words JSON has times. Write the words JSON's field names and its time unit (samples or seconds, and at which rate: `app/workflow/file_sink.cpp:300`) in the ledger. Tasks 10 and 13 rely on them.
- [ ] **Step 6: Commit.** `git add engine/whisper site/js/transcribe/whisper-languages.json tests/whisper-pins.test.mjs && git commit -s -m "feat: convert Whisper large-v3 and turbo to GGUF"`

### Task 2: The `transcribe` engine family in the browser

**Files:**
- Modify: `engine/families.json`. Add `"transcribe": { "models": "crisperwhisper;silero_vad;roformer;demucs" }`, using the family names checked in Task 1.
- Modify: `engine/build.sh`, if a family with several models needs it.
- Modify: `tests/families.test.mjs` and `tests/engine-build.test.mjs`. The new family is listed and is at most 25 MiB.
- Create: `site/models/silero_vad/`, the bundled Silero VAD files from `assets/framework/models/silero_vad`, with their MIT notice. Plan call: they are served by the site, because they are small.

**Interfaces:**
- Produces: `site/engine/transcribe/audiocpp_cli.{js,wasm}`, and the mount layout that Tasks 3, 10 and 13 use:
  - `/model.gguf` (Whisper);
  - `/vad/` (the Silero files);
  - `/separate.gguf` (a separation model);
  - `/in/part.wav`, `/out/text.txt`, `/out/words.json` and `/out/segments.json`.

- [ ] **Step 1: Write the failing test.** In `tests/families.test.mjs`: `test("the transcribe family holds Whisper, the voice detector and both separation models")`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Change `families.json` and `build.sh`, then run `engine/build.sh transcribe`.
- [ ] **Step 4:** Run `node tools/check-engine-sizes.mjs` and `npm test`. Expected: both pass. The wasm is at most 26,214,400 bytes. Write its size in the ledger.
  - **If it is too big:** split the family into `transcribe` (`crisperwhisper;silero_vad`) and `separate` (`roformer;demucs`).
  - Record that as a ruling. Later tasks then mount a separation model in the `separate` family's engine.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: a transcribe engine family"`

### Task 3: The lab measures speech to text in Chrome (M1, M3)

**Files:**
- Modify: `site/lab/index.html` and `site/lab/lab.js`. Add a "Speech to text" section with:
  - a model file input (GGUF), an audio file input (WAV) and a language text field (default `en`);
  - a "Separate first" box with its own model file input;
  - a Run button.
- Create: `tests/browser/stage-7-measure.mjs` and `tests/browser/stage-7.check.mjs`.
- Create: `tools/transcribe/stage0-clips.sh`. It reads `clips.txt`, downloads each link with the brew `yt-dlp -f bestaudio`, and uses ffmpeg to cut minutes 5-15 of each clip. It writes `<kind>-16k.wav` (16 kHz mono) and `<kind>-44k.wav` (44.1 kHz mono) into `.superpowers/transcribe-stage-0/clips/`.

**Interfaces:**
- Consumes: `runEngineSingle({ engineUrl, files, args, collect })` (`site/js/engine/engine-client.js:70`). Mount the `File` objects straight from the inputs.
- Produces: the lab's result line. It reads `audio <s> s · wall <s> s · speed <x>× real time`, and the text below it.

- [ ] **Step 1: The check.**
  - `stage-7-measure.mjs` exports `measureChecks`. One check per clip kind: `english-talk`, `bhajan`, `chant`.
  - It runs with turbo, and then turbo with Mel-Band-RoFormer separation on the 44k WAV.
  - It is skipped unless `WASMVOICE_STAGE0` names the stage-0 folder. It sets the file inputs over CDP (`DOM.setFileInputFiles`), clicks Run and reads the result line.
  - It writes `{ kind, separate, audioSeconds, wallSeconds, speed }` to `.superpowers/transcribe-stage-0/speed.json`.
- [ ] **Step 2:** Run `npm run check -- --only stage-7`. Expected: SKIP (no `WASMVOICE_STAGE0`).
- [ ] **Step 3:** Write the lab section. Build the args as in Task 2's layout: `--task asr --family crisperwhisper --model /model.gguf --audio /in/part.wav --request-option language=<code> --text-out /out/text.txt --words-out /out/words.json`. With separation, first run `--task separate`, with the exact task and stem flags from `docs/audio_tools.md:257-367`, and collect the voice stem. Then run ASR on it.
- [ ] **Step 4:** Run `tools/transcribe/stage0-clips.sh`, then `WASMVOICE_STAGE0=.superpowers/transcribe-stage-0 npm run check -- --only stage-7`. Expected: three PASS lines, and `speed.json` exists. Write the speeds in the ledger.
  - **Pass bar:** speed ≥ 1.0 without separation, for every clip.
  - **Below 1.0:** stop, and give the owner the numbers with approach C (spec: "Below real time, stop and bring approach C to the owner").
- [ ] **Step 5: Commit** (the lab, the check and the script; no clip and no output). `git commit -s -m "feat: the lab times speech to text"`

### Task 4: The local helper

**Files:**
- Create: `helper/helper.ts`, `helper/install.sh`, `helper/uninstall.sh`, `helper/pins.json`, `helper/README.md`, `helper/helper.test.ts` and `helper/test/fake-yt-dlp.sh`.

**Interfaces (the protocol; Task 14 relies on it):**
- **Listening:** the helper listens on `127.0.0.1:47821` only.
- **Allowed origins:** `https://wasmvoice.com`, `https://test.wasmvoice.com` and, only when the env `WASMVOICE_HELPER_DEV=1` is set, `http://127.0.0.1:<any>` and `http://localhost:<any>` (for the browser checks).
- **Host check:** `Host` must be `127.0.0.1:47821` or `localhost:47821`. Anything else, or a bad `Origin`, gets **403** with no body, and nothing runs.
- **CORS:** `OPTIONS` answers the CORS preflight, with `Access-Control-Allow-Origin: <origin>`, `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: content-type`, `Access-Control-Allow-Private-Network: true` and `Vary: Origin`.
- **`GET /status`:** returns `200 {"name":"wasmvoice-helper","version":1,"ytDlp":"<yt-dlp --version>"}`.
- **`POST /audio`** with `{"url":"<http(s) link>"}`:
  1. First `yt-dlp --ignore-config --no-playlist --js-runtimes deno:<path> -J -- <url>`.
  2. If `is_live` is true: 422 `{"error":"live"}`.
  3. Then stream `yt-dlp --ignore-config --no-playlist --js-runtimes deno:<path> -f "bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio" -o - -- <url>` as the body.
  4. Headers: `Content-Type` (`audio/webm` or `audio/mp4`), `X-Title` (the URI-encoded title), `X-Duration` (seconds) and `X-Bytes` (the format's `filesize` or `filesize_approx`, when known). `Access-Control-Expose-Headers` names them.
  5. A failure of yt-dlp before the first byte: 502 `{"error":"yt-dlp","line":"<its last stderr line>"}`. A link that is not `http:` or `https:`: 400 `{"error":"link"}`.
  6. Only one download runs at a time. A second one gets 409 `{"error":"busy"}`.
  7. The URL goes to yt-dlp as one argument after `--`, never through a shell.
- **`POST /update`:** runs `yt-dlp -U`, at most once in 24 hours, also when it starts by itself. It returns `{"ytDlp":"<version>"}`.
- **Paths:** `yt-dlp` and `deno` come from `~/.wasmvoice-helper/bin/`. The env `WASMVOICE_YTDLP` overrides yt-dlp (the tests use the fake).

- [ ] **Step 1: Write the failing tests** in `helper/helper.test.ts`. Start the server on a free port with the fake yt-dlp.
  - `requests from other origins or hosts get 403 and start no yt-dlp`: an `Origin` of `https://example.com`, a `Host` of `evil.test:47821`, and no `Origin` at all. Each gets 403, and the fake's call log stays empty.
  - `status answers wasmvoice.com with CORS`.
  - `a link streams the audio with its title and length`: the fake prints JSON for `-J` and 1 MiB of bytes for `-o -`. The body is 1 MiB, and `X-Title` decodes to the fake title.
  - `a live video is refused`: 422 `live`.
  - `a link that is not http(s) is refused`: `file:///etc/passwd` gets 400 `link`, and yt-dlp is not called.
  - `a second download at the same time is busy`: 409.
  - `the link reaches yt-dlp as one argument after --`: the fake logs its argv. `https://x.test/a b;rm -rf ~` is one argument.
- [ ] **Step 2:** Run `deno test … helper/`. Expected: FAIL.
- [ ] **Step 3:** Write `helper.ts` with `Deno.serve` and `Deno.Command`. Keep `checkRequest(req: Request): Response | null` and `ytDlpArgs(url: string, deno: string): string[]` as exported pure functions.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Write `install.sh`** (POSIX `sh`, Mac and Linux, x86_64 and arm64).
  - It refuses root (it must not run with `sudo`).
  - It needs `curl`, `unzip` and `shasum` or `sha256sum`, and if one is missing it says which.
  - It downloads, from `pins.json` values written into the script, the Deno zip for the platform from `github.com/denoland/deno/releases` and the yt-dlp binary (`yt-dlp_macos`, `yt-dlp_linux` or `yt-dlp_linux_aarch64`) from `github.com/yt-dlp/yt-dlp/releases`. It checks each against its pinned sha256.
  - It downloads `helper.ts` from the same release as itself, checked by sha256.
  - It installs into `~/.wasmvoice-helper/`.
  - On a Mac: `~/Library/LaunchAgents/com.wasmvoice.helper.plist` (RunAtLoad, KeepAlive, through `launchctl bootstrap gui/$(id -u)`). On Linux: `~/.config/systemd/user/wasmvoice-helper.service` (`systemctl --user enable --now`). Without systemd: a `nohup` start, and a line that says how to start it again after a restart.
  - It ends with: `The helper is running. Go back to wasmvoice.com.`
  - `uninstall.sh` stops and removes the service and the folder.
  - `install.sh --local <dir>` takes the files from a folder instead of a release, for M5.
- [ ] **Step 6: M5 on this Mac.**
  1. Run `sh helper/install.sh --local helper/`.
  2. In a browser check run with `WASMVOICE_HELPER_DEV=1`, from the check server's origin, run `fetch("http://127.0.0.1:47821/status")` in a cross-origin-isolated page. Grant Chrome's local network access over CDP if Chrome asks (`Browser.grantPermissions`). Write in the ledger whether a prompt appeared and its permission name.
  3. Then `POST /audio` with the `chant` link from `clips.txt`. Write the bytes, the time and the format in the ledger.
  4. Run `sh ~/.wasmvoice-helper/uninstall.sh`.
  - Expected: status 200 with CORS in the isolated page, and the audio arrives.
- [ ] **Step 7: Commit.** `git commit -s -m "feat: a local helper that gets a link's audio with yt-dlp"`

### Task 5: Quality runs (M4) and the stage-0 report

**Files:**
- Create: `tools/transcribe/stage0-quality.sh`. It uses the native `audiocpp_cli` from Task 1, on Metal.
- Output, all local: `.superpowers/transcribe-stage-0/quality/<kind>/<model>-<separation>.txt` and `.superpowers/transcribe-stage-0/report.md`.

- [ ] **Step 1:** For each of the four clips, run 6 combinations:
  - models `turbo` and `full`;
  - separation `none`, `roformer` and `demucs`.
  - Separation runs on the 44k WAV. Whisper runs on the voice stem, or on the 16k WAV.
  - Each output is lines with `[m:ss]` times, made by the same rules as Task 11. Count the lines that the engine's loop repair took (`repair=` in the log: `src/models/crisperwhisper/whisper_runtime.cpp:406`).
- [ ] **Step 2:** Write `report.md`:
  - the sizes from Task 1, the engine size from Task 2, the speeds from Task 3, and the helper result from Task 4;
  - for each clip, the 6 texts side by side, with the repair count;
  - my pick of the model and the separation, with the reason. Choose the separation that gives the better text on the two songs, and on a tie the smaller file.
- [ ] **Step 3: No commit.** The report holds clip text, so it stays local.

**Gate G1: stop.**
- Send the owner `report.md` with SendUserFile, and ask in the question dialog, with my pick first:
  1. Which model, turbo or full? He judges the Indic text.
  2. Which separation, Mel-Band-RoFormer or HTDemucs?
  3. His Hugging Face user name. Also: is `hf auth whoami` set up on this Mac, or should he run the upload command himself?
- Record his answers as owner decisions in the ledger. Then remove the losing models from the `transcribe` family (Task 2's files), rebuild the engine, and commit. `git commit -s -m "feat: the transcribe family keeps the chosen models"`

# Part B: the build

### Task 6: The model on Hugging Face and in the catalogue

**Files:**
- Create: `engine/whisper/model-card.md`. It is the README for the Hugging Face repo `<user>/wasmvoice-whisper-gguf`. It holds:
  - the source repo and revision;
  - the conversion command;
  - the audio.cpp commit;
  - the sha256;
  - "MIT, as the source model".
- Modify: `site/catalogue.json`. Add a top-level `"transcribe"` object with these fields:
  - `"whisper": { id, name, family: "transcribe", engine: "engine/transcribe/", files: [{ url, bytes, sha256, mount: "/model.gguf" }], licence: { name: "MIT", url } }`
  - `"separate": { id, name, family, engine, files: [{ …, mount: "/separate.gguf" }], licence }`. Its `url` is the pinned `audio-cpp/audio.cpp-gguf` URL with `resolve/<commit>/`.
  - `"vad": { files: [site paths under models/silero_vad/] }`.
- Modify: `site/js/catalogue/catalogue.js`. Add `validateTranscribe(data): string[]`, which uses the same file rules as `validateCatalogue`. Call it from `validateCatalogue`.
- Modify: `site/js/config.js`. Make `rewriteModelUrl` mirror a list of pinned prefixes: today's `HF_PINNED` plus the Whisper repo's `resolve/<commit>/`.
- Modify: `tools/fill-mirror.mjs`. Add `--transcribe`, which fills the mirror with the transcribe files.
- Create: `site/licenses/whisper-MIT.txt`.
- Test: `tests/catalogue.test.mjs`, `tests/config.test.mjs` and `tests/fill-mirror.test.mjs`.

- [ ] **Step 1: The upload** (approved by the owner, "Yes, after stage 0"). Create the Hugging Face repo, then upload the chosen GGUF, `model-card.md` as `README.md`, and the source `LICENSE`. Write the commit sha of the upload in the ledger. If `hf auth whoami` fails, give the owner the exact `hf upload` command and wait.
- [ ] **Step 2: Failing tests.**
  - `test("the transcribe entries need https URLs with a sha256, or site paths")`;
  - `test("a Whisper file URL is mirrored")`;
  - `test("--transcribe fills the mirror with the Whisper and separation files")`.
- [ ] **Step 3:** Implement the changes. Then run `npm test`. Expected: PASS.
- [ ] **Step 4: Commit.** `git commit -s -m "feat: the transcribe models in the catalogue"`

### Task 7: The decoder (FFmpeg n9.1 to wasm)

**Files:**
- Create: `engine/decode/build.sh`. It builds the same FFmpeg pin as `engine/aac/ffmpeg.json` (read that file; no second pin) into `site/codec/decode/decode.{js,wasm}`, with:
  - demuxers `mov`, `matroska`, `ogg`, `mp3` and `wav`;
  - FFmpeg's own decoders `aac`, `opus`, `mp3float`, `vorbis`, `flac`, `pcm_s16le` and `pcm_f32le` (no outside library such as libopus);
  - `swresample`.
- Create: `engine/decode/decode_shim.c` (a custom AVIOContext whose read callback calls a JS import) and `engine/decode/README.txt` (copied to `site/codec/decode/README.txt`).
- Modify: `.gitignore` (`site/codec/decode/decode.*`, `engine/decode/.build/`), `deploy/stage-site.mjs` and `deploy/source-files.mjs` (the new build files in `/source/`), and `tools/check-engine-sizes.mjs` (it checks `decode.wasm` too).
- Create: `site/js/transcribe/decode-worker.js` (a classic worker) and `site/js/transcribe/decode-client.js`.
- Test: `tests/decode-client.test.mjs` (the pure parts) and `tests/browser/stage-7-decode.mjs`.
- Create: `tools/transcribe/make-fixtures.sh`. It uses ffmpeg to make `tests/fixtures/transcribe/tone.{mp3,m4a,mp4,webm,ogg,wav}`: a 1 kHz tone for 3 s, then 1 s of silence, then a 440 Hz tone for 2 s, at 44.1 kHz stereo. The mp4 also has a 64×64 video track. Plus `noaudio.mp4` (video only). Each file is under 100 KB. The fixtures are committed.

**Interfaces:**
- Produces: `decodeFile(blob: Blob, { rate: 16000 | 44100, onPiece: (pcm: Int16Array, startSample: number) => void | Promise<void>, signal?: AbortSignal }): Promise<{ samples: number, sampleRate: number }>`.
  - The worker reads the Blob with `FileReaderSync` in 1 MiB slices, so the read callback is synchronous.
  - Each piece is at most 10 s of mono audio.
  - It rejects with `DecodeError` (exported), `code: "unreadable" | "no-audio"`.

- [ ] **Step 1: Failing browser check** (`decodeChecks` in `stage-7-decode.mjs`): `every fixture decodes to 6 s of mono audio at 16 kHz and 44.1 kHz`. The sample count is within ±0.05 s × rate, and the silence from 3.0 to 4.0 s has an RMS below 0.01 of full scale. Also `a video-only file is no-audio, and random bytes are unreadable`.
- [ ] **Step 2:** Run `npm run check -- --only stage-7-decode`. Expected: FAIL.
- [ ] **Step 3:** Run `engine/decode/build.sh`, and write the worker and the client.
- [ ] **Step 4:** Run the check and `node tools/check-engine-sizes.mjs`. Expected: PASS, with `decode.wasm` at most 25 MiB. Write its size in the ledger.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: decode any audio or video file to mono PCM in pieces"`

### Task 8: The language list

**Files:**
- Create: `site/js/transcribe/languages.js`.
- Test: `tests/transcribe-languages.test.mjs`.

**Interfaces:**
- Produces: `whisperLanguages(locale = "en"): { code: string, english: string, own: string }[]`.
  - It is sorted by `english`. The names come from `Intl.DisplayNames`. `jw` is named as `jv`.
  - When `own` equals `english`, the label shows one name only.
- Produces: `languageLabel({ english, own }): string`, which gives `"Marathi (मराठी)"`.

- [ ] **Step 1: Failing tests.**
  - `test("100 languages, sorted by English name, Marathi with its own name")`: the label for `mr` is `Marathi (मराठी)`, and the label for `en` is `English`.
  - `test("Javanese is found under jw")`.
- [ ] **Steps 2-4:** Run the test and see it fail. Implement. Run it and see it pass.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: the Whisper language list"`

### Task 9: Parts

**Files:**
- Create: `site/js/transcribe/parts.js`.
- Test: `tests/transcribe-parts.test.mjs`.

**Interfaces:**
- Produces: `createPartWriter({ rate: number, targetSeconds = 600, searchSeconds = 60, writePart: (index: number, pcm: Int16Array, startSample: number) => Promise<void> }): { push(pcm: Int16Array): Promise<void>, end(): Promise<number /* parts */> }`.
- Plan call:
  - **Where to cut:** in the window `[targetSeconds - searchSeconds, targetSeconds + searchSeconds]` after the part's start, cut at the middle of the quietest 200 ms (the lowest RMS).
  - **The last part** is whatever is left.
  - **Memory:** the writer never holds more than `targetSeconds + searchSeconds` of samples, plus one pushed piece.

- [ ] **Step 1: Failing tests.**
  - `test("a quiet place near 10 minutes is the cut")`: 25 min of tone at 16 kHz, with 300 ms of silence at 9:40 and at 19:50. Expect three parts: starts at 0, ~9:40.15 and ~19:50.15 (±0.1 s), and their lengths add up to the total.
  - `test("the part writer holds at most maxSeconds of audio")`: push 3 hours in 10 s pieces. Spy on the held length after each push. It stays ≤ (600 + 60 + 10) s × rate.
  - `test("a file shorter than 9 minutes is one part")`.
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: cut long audio into parts at quiet places"`

### Task 10: Engine arguments and the outputs of one part

**Files:**
- Create: `site/js/transcribe/part-run.js`.
- Test: `tests/transcribe-part-run.test.mjs`.

**Interfaces:**
- Consumes: Task 2's mount layout. Task 1's ledger note on the words JSON (field names, and the time unit and rate).
- Produces:
  - `asrArgs({ language }): string[]`
  - `vadArgs(): string[]`, with `--task vad --family silero_vad --model /vad/ --audio /in/part.wav --segments-out /out/segments.json`
  - `separateArgs(): string[]`
  - `parseWords(json: string, partStartSeconds: number): { word: string, start: number, end: number }[]`: times in seconds, from the file's start.
  - `parseSegments(json: string, partStartSeconds: number): { start: number, end: number }[]`
  - `keepSpoken(words, segments, marginSeconds = 0.3)`: drops the words whose middle is outside every segment, with the margin added.

- [ ] **Step 1: Failing tests.** Each argument list equals its exact expected array. `parseWords` adds the part start. `keepSpoken` drops a word at 12.0-12.4 when the segments are [0-5] and [20-30], and keeps a word at 5.1-5.2. Use a JSON sample in the exact shape from Task 1's note.
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: the engine arguments and outputs of a transcribe part"`

### Task 11: Lines and the three downloads

**Files:**
- Create: `site/js/transcribe/lines.js`.
- Test: `tests/transcribe-lines.test.mjs`.

**Interfaces:**
- Produces:
  - `makeLines(words): { start: number, end: number, text: string }[]`
  - `formatClock(seconds): string`: `0:00:04`, or `1:12:05`
  - `toTxt(lines): string`: lines of the form `[h:mm:ss] text`
  - `toSrt(lines): string`
  - `toVtt(lines): string`, which starts with `WEBVTT`
- **Plan call:** a line ends after a word that ends with `. ? ! । ॥ 。 ？ ！`, or before a pause of 0.8 s or more, or before the line would pass 84 characters or 7 s. Words are joined with one space. For `zh`, `ja`, `th`, `lo`, `my` and `yue`, words are joined with no space (`src/models/crisperwhisper/alignment.cpp:25`).

- [ ] **Step 1: Failing tests.**
  - `test("a sentence end, a long pause, 84 characters and 7 seconds end a line")`
  - `test("the SRT has numbered cues with comma milliseconds")`: `00:00:04,200 --> 00:00:06,900`
  - `test("the VTT has dot milliseconds")`
  - `test("Devanagari danda ends a line")`
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: lines with times, and text, SRT and VTT"`

### Task 12: Transcripts on the shelf and in the queue

**Files:**
- Modify: `site/js/store/shelf.js`. Add the `"transcript"` kind to `ShelfItem` (`:8`), and add `addTranscript({ title, language, modelId, source, separate }): Promise<ShelfItem>`.
  - The state starts as `"waiting"`. `source` is `{ type: "file" | "link", name: string, url?: string }`. `parts` starts as `null`.
  - A transcript's files in its folder: `source.<ext>` (links only), `part-NNN.wav`, `part-NNN.json` and `lines.json`.
- Modify: `site/js/jobs/queue.js`.
  - `createJobQueue` takes `convertTranscript` with the same signature as `convertBook` (`:27`). It calls the right one by `item.kind`.
  - `pausedBook` (`:14`) becomes `pausedItem`, which maps `chapters` or `parts`. The failure marking at `:122-132` marks a transcript's converting part.
  - The waiting list holds books and transcripts, oldest first (`before`, `:22`).
- Test: `tests/shelf.test.mjs` and `tests/queue.test.mjs`.

- [ ] **Step 1: Failing tests.**
  - `test("a transcript added after a book waits for the book")`
  - `test("an interrupted transcript is paused, and its converting part is waiting again")`
  - `test("an engine failure marks the transcript's converting part failed, with the reason")`
  - `test("addTranscript writes meta.json with kind transcript and no parts")`
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass. The existing queue and shelf tests stay green.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: transcripts wait in the job queue with books"`

### Task 13: The transcribe job

**Files:**
- Create: `site/js/jobs/transcribe.js`.
- Test: `tests/transcribe-job.test.mjs`, with fake deps.

**Interfaces:**
- Produces: `transcribeItem({ id, deps, signal, pauseSignal, betweenRuns = async () => "go", onProgress }): Promise<"ready" | "failed" | "paused">`.
  - `deps`: `{ shelf, storage, decodeFile, runEngineSingle, ensureModels({ separate, signal }), sourceBlob(item) }`. `ensureModels` downloads the Whisper model, and also the separation model when `separate` is on, with the model store (`ensure(entry, { onProgress, signal })`, `site/js/store/model-store.js:155`).
  - `onProgress`: `{ phase: "model" | "reading" | "parts", doneSeconds, totalSeconds, leftSeconds | null }`.
- The steps:
  1. **If `parts` is null:** read the source with `decodeFile`. The rate is 44100 if `separate`, else 16000. Write the parts through `createPartWriter`. Save `parts` (each `{ start, seconds, state: "waiting" }`) in `meta.json`. Delete `source.<ext>`.
     - For a dropped file whose `File` is gone after a reload, the item fails with `"The page was closed before the file was read. Drop the file again."`
  2. **Each part that is not ready:**
     - If `separate`: run the separation, and use the 16 kHz voice stem from then on (Plan call: resample with the decode worker's `swresample`, through `decodeFile` on the stem WAV).
     - Run the VAD, then ASR, then `keepSpoken`. Save `part-NNN.json`, mark the part ready, and call `betweenRuns()`.
  3. **When every part is ready:** run `makeLines` over all the parts' words, save `lines.json`, delete the `part-NNN.wav` files, and set the state to `"ready"`.
  - `leftSeconds` comes from the measured speed of the parts done in this session. It is `null` before the first part is done.

- [ ] **Step 1: Failing tests.**
  - `test("a file becomes parts, then words, then lines")`
  - `test("a stopped job goes on from the first part that is not ready")`: the job stops after part 1 of 3. The next run calls the engine only for parts 2 and 3, and `lines.json` has no line twice.
  - `test("a part without speech gives no lines")`: the fake VAD returns `[]` and the fake ASR returns words. The result has no lines from that part.
  - `test("with separate on, the voice stem goes to Whisper")`
  - `test("a dropped file lost before the parts were cut fails with the drop-again message")`
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: the transcribe job"`

### Task 14: The Transcribe tab, the helper client, the shelf list and Manage

**Files:**
- Create: `site/js/transcribe/helper-client.js`.
  - `HELPER = "http://127.0.0.1:47821"`
  - `helperStatus(signal): Promise<{ ok: true, ytDlp: string } | { ok: false }>`
  - `fetchLinkAudio(url, { signal, onBytes }): Promise<{ title: string, seconds: number | null, type: string, stream: ReadableStream }>`
  - It rejects with `HelperError`, `code: "missing" | "live" | "link" | "busy" | "yt-dlp" | "stopped"`, and `line?`.
- Create: `site/js/ui/transcribe-tool.js` (`createTranscribeTool(deps)`) and `site/js/ui/helper-dialog.js`.
- Modify: `site/index.html`. Add the tab `<button id="tab-transcribe" class="tab" type="button">Transcribe</button>` between Text and Subtitles, a `<main id="transcribe-pane" class="tool" hidden>`, and `<dialog id="helper-dialog">`.
- Modify: `site/js/app.js` (`tabs`/`panes` at `:156-157`; the queue gets `convertTranscript`), `site/js/ui/shelf-view.js` (a "Transcripts" list after Narrations, empty text `No transcripts yet.`), `site/js/ui/manage-view.js` (transcript rows with the kind `Transcript`, and the transcribe model rows), `site/css/app.css`, and `tests/no-cloning.test.mjs` (add `/getDisplayMedia/`).
- Test: `tests/helper-client.test.mjs` (a Node `http` fake helper), `tests/transcribe-tool.test.mjs`, and `tests/browser/stage-7-tab.mjs`.

**UI text** (exact; the spec's sketch):

| Where | Text |
|---|---|
| Link field placeholder, button | `Paste a YouTube link`, `Get` |
| Drop | `or drop an audio or video file here`, `or choose a file` |
| Language select, first option | `Choose the language` |
| Box | `Music behind the voice (a song)` |
| Start | `Start` |
| Progress | `1 h 12 min of 3 h 05 min · 25 min left` (no "left" part before the first part is done) |
| Downloads | `Copy`, `Download .txt`, `.srt`, `.vtt` |
| Phone | `Transcribe needs a computer for now.` |
| Dialog title | `Get YouTube links on this computer` |
| Dialog lines | `A small helper on this computer downloads the audio with yt-dlp, through your own internet connection. Nothing goes through a wasmvoice server.` / `Paste this line in Terminal (Mac or Linux) and press Return:` / `It installs yt-dlp, Deno and the helper in ~/.wasmvoice-helper, with no admin password. It starts the helper now and at each login.` / `To remove it all: sh ~/.wasmvoice-helper/uninstall.sh` / `Chrome may ask if wasmvoice.com may connect to apps on this device. Choose Allow.` / `Download only what you may download.` |
| Dialog status | `Waiting for the helper.`, then `The helper is ready.` |
| Errors | `live`: `Live videos cannot be downloaded.` · `link`: `This is not a link to a video.` · `busy`: `The helper is getting another video. Try again when it is done.` · `yt-dlp`: `yt-dlp could not get this video: <line>` · `stopped`: `The download stopped. Check that the helper runs, then try again.` · unreadable file: `This file cannot be read. Use MP3, M4A, MP4, WEBM, OGG or WAV.` · no audio: `This file has no sound.` |

- The curl line is `curl -fsSL https://github.com/Aditya1404Sal/wasmvoice/releases/download/helper-v1/install.sh | sh`.
- Get: if `helperStatus` is not ok, open the dialog, and poll every 2 s until ready. Then fetch the audio. Stream it into `shelf/<id>/source.<webm|m4a>` while the progress shows the bytes against `X-Bytes`. Then the item joins the queue.
- The video's title shows above the progress.
- When a download fails with `yt-dlp`, an `Update yt-dlp` button appears next to the message. It calls `POST /update`, then tries the same link once more.
- A transcript on the shelf opens in the Transcribe tab: its lines, the downloads, and the progress while it works.
- In `app.js`, the queue gets `convertTranscript: (id, options) => transcribeItem({ id, deps, ...options })`, as for books.
- The language select remembers the last choice in `localStorage` under `wasmvoice.transcribeLanguage`. Start is disabled until a language is chosen and a file or link is in.
- The keep-open line and the wake lock work as for books (`KEEP_OPEN` from `site/js/ui/book-view.js`, and `createWakeLock`).

- [ ] **Step 1: Failing tests.**
  - `tests/helper-client.test.mjs`:
    - `a missing helper is { ok: false }`
    - `each helper error code becomes its HelperError`
    - `a download that stops mid-way fails the item with the helper's reason`: the fake closes the socket after half the bytes. The rejection is `stopped`.
  - `tests/transcribe-tool.test.mjs`: `Start waits for a language and a file or link` and `the progress line reads like the spec`.
  - `stage-7-tab.mjs`, run against a dev helper with the fake yt-dlp (`WASMVOICE_HELPER_DEV=1`):
    - `a link with no helper opens the dialog, and the dialog sees the helper start`
    - `a yt-dlp failure shows Update yt-dlp, which updates and tries again`
    - `a transcript on the shelf opens in the tab with its lines`
    - `a dropped fixture file becomes a transcript on the shelf`, using a fake engine run through the existing browser-check engine stubs in `tests/browser/engine-failures.mjs`
    - `the phone message replaces the tab's controls` (`phone: true`)
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass. `npm test` and `npm run check -- --only stage-7` pass.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: the Transcribe tab"`

### Task 15: The real end-to-end check, and the site text

**Files:**
- Create: `tests/browser/stage-7-real.mjs`. It is skipped unless the mirror holds the transcribe files (`node tools/fill-mirror.mjs --transcribe`). It drops a WAV that Supertonic makes in the check from the lighthouse sentence. It expects a ready transcript whose `.txt` contains `lighthouse`, and an SRT with at least one cue.
- Modify: `site/index.html`, the intro (`:16`): `wasmvoice turns text and books into speech, and speech into text, and it does the work inside this browser.`
- Modify: `site/privacy.html`. Under "What stays on your device", add `<li>A file you drop in Transcribe, its audio and the text made from it stay on this device.</li>`. Under "What leaves your device", add `<li>A link you paste goes only to the helper on this computer, if you installed it. The helper downloads the audio from YouTube through your own internet connection, so YouTube sees your device's address, as when you watch the video.</li>`.
- Modify: `site/notices.html`. Add Whisper large-v3 or turbo (MIT, linking `/licenses/whisper-MIT.txt`), the chosen separation model (MIT), Silero VAD (MIT), and "FFmpeg n9.1, demuxers and decoders" (LGPL, the same source as the AAC encoder).
- Modify: `README.md` (a Transcribe paragraph and the helper) and `helper/README.md` (what it installs, the protocol, and how to remove it).
- Create: `docs/try/stage-7.md`, the owner's hand test:
  - install the helper with the curl line (from `--local` until the release exists);
  - one YouTube link (the chant), one dropped MP4, and one song with the box on;
  - a reload during the work;
  - remove the helper.
- Test: `tests/notices.test.mjs` and `tests/intro.test.mjs`, with the new exact lines.

- [ ] **Step 1: Failing tests.** Add the new exact strings to the notices and intro tests. The privacy regex check stays unchanged.
- [ ] **Steps 2-4:** Run, see it fail, implement, run, see it pass. Then `npm run check -- --only stage-7-real` passes on this Mac.
- [ ] **Step 5: Commit.** `git commit -s -m "docs: the site names Transcribe and its helper"`

### Task 16: Full checks, then the owner's word

- [ ] **Step 1:** Run `npm test`, `npm run check`, `deno test … helper/`, and `node deploy/scan.mjs --require-env` on the staged site. Also run the scan words over `helper/`. Expected: everything passes. Write the counts in the ledger.
- [ ] **Step 2: Stop, and ask the owner.** In the question dialog, my pick first:
  1. Publish the GitHub release `helper-v1`: `install.sh`, `uninstall.sh`, `helper.ts`, `SHA256SUMS`.
  2. Deploy to the test site.
  3. After his hand test with `docs/try/stage-7.md`: deploy live.
  - Each step runs only on his word. Before each deploy: `deploy/stage-site.mjs`, the scan, then `deploy/wr.sh deploy test|live`, then `deploy/smoke.sh` and `deploy/smoke-page.mjs`.
