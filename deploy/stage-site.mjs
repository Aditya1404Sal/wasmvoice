// Makes .deploy/site: site/ without lab/, plus /source/ (the build files) and the eSpeak-ng source notice.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_FILES } from "./source-files.mjs";

export { SOURCE_FILES };
const REPO = fileURLToPath(new URL("../", import.meta.url));
const MAX_BYTES = 25 * 1024 * 1024;

const KOKORO_README = `eSpeak-ng 1.52.0 is in this folder under GPL-3.0-or-later. It was changed by audio.cpp's cmake/espeak_patch.cmake at audio.cpp commit 5c3becb.

The Corresponding Source:
- the eSpeak-ng 1.52.0 source: https://github.com/espeak-ng/espeak-ng/tree/1.52.0
- audio.cpp at 5c3becb: https://github.com/0xShug0/audio.cpp
- our build files, at /source/

The full notices are at /notices.html.
`;

/** @param {string} dir @param {string} lab @returns {string[]} the files of site/ that are served */
function servedSiteFiles(dir, lab) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (path === lab || e.name === ".DS_Store") return [];
    return e.isDirectory() ? servedSiteFiles(path, lab) : [path];
  });
}

/**
 * Builds the deploy folder at `out`. Every check runs before the old folder is touched, and a failure
 * while copying removes the folder, so a failed stage never leaves a folder that looks complete.
 */
export function stageSite(out = join(REPO, ".deploy", "site")) {
  const families = Object.keys(JSON.parse(readFileSync(join(REPO, "engine/families.json"), "utf8")).families);
  for (const f of families) {
    if (!existsSync(join(REPO, "site/engine", f, "audiocpp_cli.wasm"))) throw new Error(`the engine folder site/engine/${f}/ is missing`);
  }
  if (!existsSync(join(REPO, "site/codec/aac/aac.wasm"))) throw new Error("site/codec/aac/aac.wasm is missing");
  const sources = [
    ...servedSiteFiles(join(REPO, "site"), join(REPO, "site/lab")),
    ...SOURCE_FILES.map(({ from }) => join(REPO, from)),
  ];
  for (const file of sources) {
    if (statSync(file).size > MAX_BYTES) throw new Error(`${file.slice(REPO.length)} is above 25 MiB`);
  }
  rmSync(out, { recursive: true, force: true });
  try {
    mkdirSync(out, { recursive: true });
    const lab = join(REPO, "site/lab");
    cpSync(join(REPO, "site"), out, { recursive: true, filter: (src) => src !== lab && !src.endsWith(".DS_Store") });
    for (const { from, as } of SOURCE_FILES) {
      mkdirSync(dirname(join(out, as)), { recursive: true });
      cpSync(join(REPO, from), join(out, as));
    }
    writeFileSync(join(out, "engine/kokoro_tts/README.txt"), KOKORO_README);
  } catch (e) {
    rmSync(out, { recursive: true, force: true });
    throw e;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { console.log(`staged ${stageSite()}`); } catch (e) { console.error(e.message); process.exit(1); }
}
