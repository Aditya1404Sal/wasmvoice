// Prints the size of every served engine file and exits 1 if one is missing or too large.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @param {string} engineDir the folder with one subfolder per family (site/engine)
 * @param {{ maxWasmBytes: number, families: Record<string, { espeak?: boolean }> }} cfg engine/families.json
 * @returns {{ lines: string[], failed: boolean }}
 */
export function checkEngineSizes(engineDir, cfg) {
  const lines = [];
  let failed = false;
  for (const [family, { espeak }] of Object.entries(cfg.families)) {
    const dir = join(engineDir, family);
    let names = [];
    try { names = readdirSync(dir).filter((n) => n !== ".DS_Store").sort(); } catch { /* the folder is missing: every file is */ }
    const needed = ["audiocpp_cli.js", "audiocpp_cli.wasm", ...(espeak ? ["espeak-ng-data.bin"] : [])];
    for (const name of needed.filter((n) => !names.includes(n))) {
      lines.push(`${family}/${name}  -  MISSING`);
      failed = true;
    }
    for (const name of names) {
      const size = statSync(join(dir, name)).size;
      const tooLarge = size >= cfg.maxWasmBytes;
      if (tooLarge) failed = true;
      lines.push(`${family}/${name}  ${(size / 1048576).toFixed(1)} MiB  ${tooLarge ? "TOO LARGE" : "ok"}`);
    }
  }
  return { lines, failed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = fileURLToPath(new URL("../", import.meta.url));
  const cfg = JSON.parse(readFileSync(join(repo, "engine/families.json"), "utf8"));
  const { lines, failed } = checkEngineSizes(join(repo, "site/engine"), cfg);
  for (const line of lines) console.log(line);
  process.exit(failed ? 1 : 0);
}
