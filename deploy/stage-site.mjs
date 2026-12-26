// Makes .deploy/site: site/ without lab/, plus /source/ (the build files, the upstream source archives and their
// index) and the eSpeak-ng source notice. The test target's deploy folder also asks search engines not to index it.
//   node deploy/stage-site.mjs test|live
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCE_FILES, SOURCE_INDEX } from "./source-files.mjs";
import { sourceArchives } from "./source-archives.mjs";

export { SOURCE_FILES };
const REPO = fileURLToPath(new URL("../", import.meta.url));
const MAX_BYTES = 25 * 1024 * 1024;
const TARGETS = ["test", "live"];

/**
 * The GPL-3.0 6(d) directions next to the Kokoro engine files.
 * @param {{ repo: string, commit: string }} pin audioCpp of engine/families.json
 * @param {{ name: string, parts: unknown[] }} audioCpp @param {{ name: string }} espeak the archives of sourceArchives()
 */
export function kokoroReadme(pin, audioCpp, espeak) {
  const version = /^espeak-ng-(.+)\.tar\.gz$/.exec(espeak.name)?.[1];
  if (!version) throw new Error(`${espeak.name} does not name an eSpeak-ng version`);
  const short = pin.commit.slice(0, 7);
  return `eSpeak-ng ${version} is in this folder under GPL-3.0-or-later. The licence text is at /licenses/espeak-ng-GPL-3.0.txt.
It was changed by audio.cpp's cmake/espeak_patch.cmake at audio.cpp commit ${short}.

The Corresponding Source is on this site. /source/index.html lists every file with its size and SHA-256:
- the eSpeak-ng ${version} source: /source/${espeak.name} (the original tarball the build used)
- audio.cpp at commit ${short}, which holds the changes: /source/${audioCpp.name}, in ${audioCpp.parts.length} parts
  (join them with: cat ${audioCpp.name}.part* > ${audioCpp.name})
- our build files: /source/build.sh and /source/families.json

Upstream: https://github.com/espeak-ng/espeak-ng/tree/${version}
and ${pin.repo.replace(/\.git$/, "")}/tree/${pin.commit}

The full notices are at /notices.html.
`;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fileRow = (f) => `<li><a href="/source/${f.name}">${f.name}</a>, ${f.size} bytes, SHA-256 <code>${f.sha256}</code></li>`;

/** /source/index.html: every file under /source/ with its size and SHA-256, and how to join the parts. */
function sourceIndex(archives, buildFiles) {
  const upstream = archives.map((a) => `  <section class="notice">
    <h3>${a.name}</h3>
    <p>${esc(a.about)}</p>
    <ul>
      ${(a.parts.length ? a.parts : [a]).map(fileRow).join("\n      ")}
    </ul>${a.parts.length ? `
    <p>It is in ${a.parts.length} parts of at most 20 MiB. Join them with <code>cat ${a.name}.part* &gt; ${a.name}</code>. The joined file is ${a.size} bytes, SHA-256 <code>${a.sha256}</code>.</p>` : ""}
  </section>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Source - wasmvoice</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="stylesheet" href="/css/app.css">
</head>
<body class="doc">
<main class="doc-page">
  <p><a href="/">Back to wasmvoice</a></p>
  <h1>Source</h1>
  <p>These are the sources of the engine files of this site, on the same site as the engine files. The <a href="/notices.html">notices page</a> names each part and its licence.</p>

  <h2>Upstream source</h2>
${upstream}

  <h2>Our build files</h2>
  <ul>
    ${buildFiles.map(fileRow).join("\n    ")}
  </ul>
</main>
</body>
</html>
`;
}

/**
 * @param {string} dir @param {string} lab @returns {string[]} the files of site/ that are served
 * A symlink throws: the size check and the scan would not read what it points to.
 */
export function servedSiteFiles(dir, lab, top = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (path === lab || e.name === ".DS_Store") return [];
    if (e.isSymbolicLink()) throw new Error(`site/${relative(top, path)} is a symlink; the deploy folder takes none`);
    return e.isDirectory() ? servedSiteFiles(path, lab, top) : [path];
  });
}

/**
 * Builds the deploy folder for `target` (test | live) at `out`. Every check runs before the old folder is touched,
 * and a failure while copying removes the folder, so a failed stage never leaves a folder that looks complete.
 */
export function stageSite(target, out = join(REPO, ".deploy", "site")) {
  if (!TARGETS.includes(target)) throw new Error(`the target must be test or live, not ${target}`);
  const pins = JSON.parse(readFileSync(join(REPO, "engine/families.json"), "utf8"));
  const families = Object.keys(pins.families);
  for (const f of families) {
    if (!existsSync(join(REPO, "site/engine", f, "audiocpp_cli.wasm"))) throw new Error(`the engine folder site/engine/${f}/ is missing`);
  }
  for (const codec of ["aac/aac.wasm", "decode/decode.wasm"]) {
    if (!existsSync(join(REPO, "site/codec", codec))) throw new Error(`site/codec/${codec} is missing`);
  }
  const { archives, files: archiveFiles } = sourceArchives();
  const sources = [
    ...servedSiteFiles(join(REPO, "site"), join(REPO, "site/lab")),
    ...SOURCE_FILES.map(({ from }) => join(REPO, from)),
    ...archiveFiles.map((f) => f.path),
  ];
  for (const file of sources) {
    if (statSync(file).size > MAX_BYTES) throw new Error(`${file.startsWith(REPO) ? file.slice(REPO.length) : file} is above 25 MiB`);
  }
  const buildFiles = SOURCE_FILES.map(({ from, as }) => {
    const buf = readFileSync(join(REPO, from));
    return { name: as.slice("source/".length), size: buf.length, sha256: createHash("sha256").update(buf).digest("hex") };
  });
  rmSync(out, { recursive: true, force: true });
  try {
    mkdirSync(out, { recursive: true });
    const lab = join(REPO, "site/lab");
    cpSync(join(REPO, "site"), out, { recursive: true, filter: (src) => src !== lab && !src.endsWith(".DS_Store") });
    for (const { from, as } of SOURCE_FILES) {
      mkdirSync(dirname(join(out, as)), { recursive: true });
      cpSync(join(REPO, from), join(out, as));
    }
    for (const f of archiveFiles) cpSync(f.path, join(out, "source", f.name));
    writeFileSync(join(out, SOURCE_INDEX), sourceIndex(archives, buildFiles));
    const [audioCpp, espeak] = archives;
    writeFileSync(join(out, "engine/kokoro_tts/README.txt"), kokoroReadme(pins.audioCpp, audioCpp, espeak));
    if (target === "test") {
      const headers = readFileSync(join(out, "_headers"), "utf8");
      if (!/^\/\*\n/.test(headers)) throw new Error("_headers does not start with the /* rule");
      writeFileSync(join(out, "_headers"), headers.replace(/^\/\*\n/, "/*\n  X-Robots-Tag: noindex\n"));
    }
  } catch (e) {
    rmSync(out, { recursive: true, force: true });
    throw e;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { console.log(`staged ${stageSite(process.argv[2])}`); } catch (e) { console.error(e.message); process.exit(1); }
}
