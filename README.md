# wasmvoice

wasmvoice is a static website that makes speech in the browser. The text-to-speech engine runs on the person's own device as WebAssembly, and nothing leaves the device except the model download from Hugging Face.

## Start the local server

    node tools/serve.mjs [--port 8590] [--mirror <dir>] [--staged]

It serves `site/` on `127.0.0.1` with the cross-origin isolation headers. With `--mirror`, the URL `/hf-mirror/<path>` serves `<dir>/<path>`. With `--staged`, it serves the deploy folder `.deploy/site` instead (make it with `node deploy/stage-site.mjs test`): only that folder has the `/source/` files and the Kokoro README that the notices link to.

## Run the tests

    npm test

(or `node --test "tests/**/*.test.mjs"`)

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
