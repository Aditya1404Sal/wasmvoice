// Prints the size of each engine wasm file and exits 1 if one is missing or too large.
import { readFileSync, statSync } from "node:fs";

const root = new URL("../", import.meta.url);
const cfg = JSON.parse(readFileSync(new URL("engine/families.json", root), "utf8"));
let failed = false;

for (const family of Object.keys(cfg.families)) {
  let size;
  try {
    size = statSync(new URL(`site/engine/${family}/audiocpp_cli.wasm`, root)).size;
  } catch {
    console.log(`${family}  -  MISSING`);
    failed = true;
    continue;
  }
  const tooLarge = size >= cfg.maxWasmBytes;
  if (tooLarge) failed = true;
  console.log(`${family}  ${(size / 1048576).toFixed(1)} MiB  ${tooLarge ? "TOO LARGE" : "ok"}`);
}
process.exit(failed ? 1 : 0);
