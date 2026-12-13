# wasmvoice

wasmvoice is a static website that makes speech in the browser. The text-to-speech engine runs on the person's own device as WebAssembly, and nothing leaves the device except the model download from Hugging Face.

## Start the local server

    node tools/serve.mjs [--port 8590] [--mirror <dir>]

It serves `site/` on `127.0.0.1` with the cross-origin isolation headers. With `--mirror`, the URL `/hf-mirror/<path>` serves `<dir>/<path>`.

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

`wr.sh` takes only `deploy test`, `deploy live`, `versions test` and `versions live`; any other form exits 2. A deploy stages the site, runs the scan (`node deploy/scan.mjs --require-env`) and stops on any finding. The live site uses `deploy/wrangler.live.jsonc`.
