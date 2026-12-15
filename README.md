# wasmvoice

wasmvoice is a static website that makes speech in the browser. The text-to-speech engine runs on the person's own device as WebAssembly, and nothing leaves the device except the model download from Hugging Face.

## Start the local server

    node tools/serve.mjs [--port 8590] [--mirror <dir>] [--staged]

It serves `site/` on `127.0.0.1` with the cross-origin isolation headers. With `--mirror`, the URL `/hf-mirror/<path>` serves `<dir>/<path>`. With `--staged`, it serves the deploy folder `.deploy/site` instead (make it with `node deploy/stage-site.mjs test`): only that folder has the `/source/` files and the Kokoro README that the notices link to.

## Build the engine

The engine files (`site/engine/<family>/`) and the AAC encoder (`site/codec/aac/aac.js` and `aac.wasm`) are not in git. Without them, `npm test` skips the tests that need them and says why. To build them on a Mac:

1. Emscripten, with emsdk in `.toolchain/emsdk`. The scripts use Python at `/opt/homebrew/bin/python3.14` (Emscripten needs 3.10 or newer) and CMake.

        git clone https://github.com/emscripten-core/emsdk.git .toolchain/emsdk
        cd .toolchain/emsdk && EMSDK_PYTHON=/opt/homebrew/bin/python3.14 ./emsdk install 6.0.13 && EMSDK_PYTHON=/opt/homebrew/bin/python3.14 ./emsdk activate 6.0.13; cd -

2. audio.cpp at the commit that `engine/families.json` pins, in `engine/.src/audio.cpp`:

        git init engine/.src/audio.cpp
        git -C engine/.src/audio.cpp fetch --depth 1 https://github.com/0xShug0/audio.cpp.git 5c3becb5bbab461a4e5bc7ec9eb4d67fa81a3222
        git -C engine/.src/audio.cpp checkout FETCH_HEAD

3. `engine/build.sh all` builds the four engine families into `site/engine/` (or one family: `engine/build.sh kokoro_tts`). It stops when the toolchain or the source is missing, or when their versions differ from `engine/families.json`. Then `node tools/check-engine-sizes.mjs` checks that every engine file is below 25 MiB.
4. `engine/aac/build.sh` fetches FFmpeg at the tag that `engine/aac/ffmpeg.json` pins and builds `site/codec/aac/`.

## Make the ready voice clips

    node tools/make-clips.mjs [--only <modelId>] [--force] [--headed]

It makes one short clip for each built-in voice of Supertonic 3, Kokoro and PocketTTS, with the site's own engine and encoder in headless Chrome, and writes `site/clips/` and `site/clips/clips.json`. Run it on the owner's Mac when the catalogue or the sample sentences change; `tests/clips.test.mjs` fails until the clips match the catalogue. It needs the engine files (see above) and the local model copy in `~/Desktop/audiobook-spike/models`. Commit the clips.

## Books and PDF

The site reads EPUB, TXT and text PDF files. PDF import uses pdf.js 6.5.438, which is vendored in the repository. A PDF without an outline gets one chapter for every 10 pages; a scanned PDF has no text and gets a message.

## Run the tests

    npm test

It runs the unit tests (`node --test "tests/**/*.test.mjs"`), then `tests/fresh-clone.last.mjs` on its own. That file runs the unit tests again in a copy of the tree without the built files. It runs last because two runs at the same time slow each other's timed tests.

## Run the browser checks

    npm run check

(or `node tools/browser/run.mjs`)

It starts its own server and a throwaway headless Chrome, runs the checks in `tests/browser/` and closes both. Flags:

- `--only <name>`: one check file (its stem, for example `stage-2`) or the checks whose name contains `<name>`.
- `--real-download`: download the models from Hugging Face. Without it, the runner uses the local copy in `~/Desktop/audiobook-spike/models` and stops when that folder is missing.
- `--epub <path>`: a book file for the checks that need one.
- `--phone`: run the checks marked `phone: true` in Chrome on a connected Android phone (USB debugging on).
- `--headed`: a Chrome window placed off-screen instead of headless Chrome.

The report (a summary, `report.json` and screenshots of failures) is written to `.browser-report/<time>/`.

## Licence

The AAC encoder in `site/codec/aac/` is FFmpeg's (n9.1, built by `engine/aac/build.sh`) under the LGPL-2.1-or-later; see `site/codec/aac/README.txt`.

## Deploy

Only on the owner's word, and the test site first.

    deploy/wr.sh deploy test                           # stages, scans, then deploys wasmvoice-test
    deploy/smoke.sh https://test.wasmvoice.com
    node deploy/smoke-page.mjs https://test.wasmvoice.com

`wr.sh` takes only `deploy test`, `deploy live`, `versions test` and `versions live`; any other form exits 2. It runs the wrangler executable named in `WRANGLER_BIN`. Without it, it uses the owner's copy in `~/Desktop/android-unkernel/tools/wrangler/`, and it stops with a message when that is missing. The Cloudflare values come from `~/.config/wasmvoice/cloudflare.env`, or from the file named in `WASMVOICE_CF_ENV`. A deploy stages the site for its target (`node deploy/stage-site.mjs test|live`; the test site also gets `X-Robots-Tag: noindex`), runs the scan (`node deploy/scan.mjs --require-env`) and stops on any finding. The live site uses `deploy/wrangler.live.jsonc`.

Staging puts the upstream source of the engine files (audio.cpp, eSpeak-ng, FFmpeg) under `/source/`, made by `deploy/source-archives.mjs` and cached in `.deploy/source-cache/`. Cloudflare's Network Error Logging (the `NEL` and `Report-To` headers) stays on by the owner's decision; `smoke.sh` prints a note line that says whether they are present, and the privacy page says so.
