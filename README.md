# wasmvoice

wasmvoice is a static website that makes speech in the browser. The text-to-speech engine runs on the person's own device as WebAssembly, and nothing leaves the device except the model download from Hugging Face.

## Start the local server

    node tools/serve.mjs [--port 8590] [--mirror <dir>]

It serves `site/` on `127.0.0.1` with the cross-origin isolation headers. With `--mirror`, the URL `/hf-mirror/<path>` serves `<dir>/<path>`.

## Run the tests

    npm test

(or `node --test "tests/**/*.test.mjs"`)

## Licence

The AAC encoder in `site/codec/aac/` is FFmpeg's (n9.1, built by `engine/aac/build.sh`) under the LGPL-2.1-or-later; see `site/codec/aac/README.txt`.
