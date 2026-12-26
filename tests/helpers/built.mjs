// What a fresh clone lacks: the files that engine/build.sh, engine/aac/build.sh and engine/decode/build.sh make, and
// the engine's source.
// Each export is false when the files are here, else the reason a test that needs them skips.
import { existsSync, readFileSync } from "node:fs";

const at = (path) => new URL(`../../${path}`, import.meta.url);

export const NO_AAC = !existsSync(at("site/codec/aac/aac.js")) && "site/codec/aac/aac.js is not built: run engine/aac/build.sh";

const families = Object.keys(JSON.parse(readFileSync(at("engine/families.json"), "utf8")).families);
// deploy/stage-site.mjs needs every engine file, the AAC encoder, the decoder and the engine source (for /source/).
const ENGINE_FILES = [...families.map((f) => `site/engine/${f}/audiocpp_cli.wasm`), "site/codec/aac/aac.wasm", "site/codec/decode/decode.wasm",
  "engine/.src/audio.cpp"];
export const NO_ENGINE = !ENGINE_FILES.every((p) => existsSync(at(p))) && 'the engine is not built here: see "Build the engine" in README.md';
