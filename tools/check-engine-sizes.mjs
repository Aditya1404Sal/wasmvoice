// Prints the size of every served engine file and of the decoder, and exits 1 if one is missing or too large.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Adds a line for every file of `dir` and for each `needed` file that is missing.
 * @returns {boolean} true when a file is missing or too large
 */
function checkFolder(label, dir, needed, maxBytes, lines) {
  let failed = false;
  let names = [];
  try { names = readdirSync(dir).filter((n) => n !== ".DS_Store").sort(); } catch { /* the folder is missing: every file is */ }
  for (const name of needed.filter((n) => !names.includes(n))) {
    lines.push(`${label}/${name}  -  MISSING`);
    failed = true;
  }
  for (const name of names) {
    const size = statSync(join(dir, name)).size;
    const tooLarge = size >= maxBytes;
    if (tooLarge) failed = true;
    lines.push(`${label}/${name}  ${(size / 1048576).toFixed(1)} MiB  ${tooLarge ? "TOO LARGE" : "ok"}`);
  }
  return failed;
}

/**
 * @param {string} engineDir the folder with one subfolder per family (site/engine)
 * @param {{ maxWasmBytes: number, families: Record<string, { espeak?: boolean }> }} cfg engine/families.json
 * @param {string} [decodeDir] the decoder's folder (site/codec/decode), checked too when given
 * @returns {{ lines: string[], failed: boolean }}
 */
export function checkEngineSizes(engineDir, cfg, decodeDir) {
  const lines = [];
  let failed = false;
  for (const [family, { espeak }] of Object.entries(cfg.families)) {
    const needed = ["audiocpp_cli.js", "audiocpp_cli.wasm", ...(espeak ? ["espeak-ng-data.bin"] : [])];
    failed = checkFolder(family, join(engineDir, family), needed, cfg.maxWasmBytes, lines) || failed;
  }
  if (decodeDir) failed = checkFolder("codec/decode", decodeDir, ["decode.js", "decode.wasm"], cfg.maxWasmBytes, lines) || failed;
  return { lines, failed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = fileURLToPath(new URL("../", import.meta.url));
  const cfg = JSON.parse(readFileSync(join(repo, "engine/families.json"), "utf8"));
  const { lines, failed } = checkEngineSizes(join(repo, "site/engine"), cfg, join(repo, "site/codec/decode"));
  for (const line of lines) console.log(line);
  process.exit(failed ? 1 : 0);
}
