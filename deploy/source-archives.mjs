// Makes the upstream source archives that the site serves under /source/: the Corresponding Source of the engine
// files (audio.cpp, the eSpeak-ng tarball the Kokoro build used, FFmpeg). An archive above 20 MiB is split into
// parts. The archives are cached in .deploy/source-cache/ (git-ignored), so a deploy does not rebuild them.
//   node deploy/source-archives.mjs        builds the cache when needed and prints the files
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../", import.meta.url));
export const CACHE = join(REPO, ".deploy/source-cache");
export const PART_BYTES = 20 * 1024 * 1024;
// The served names of the archives and their parts. scan.mjs uses it: these files are other people's code.
export const UPSTREAM_ARCHIVE = /^source\/[^/]+\.tar\.gz(\.part\d{2})?$/;

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const git = (dir, args, opts = {}) => execFileSync("git", ["-C", dir, ...args], { maxBuffer: 1 << 30, ...opts });

/** @returns {{ name: string, about: string, make: (path: string) => void }[]} the archives, from the pins in the repo */
function plan() {
  const audio = JSON.parse(readFileSync(join(REPO, "engine/families.json"), "utf8"));
  const families = Object.entries(audio.families);
  const ffmpeg = JSON.parse(readFileSync(join(REPO, "engine/aac/ffmpeg.json"), "utf8"));
  const audioSrc = join(REPO, "engine/.src/audio.cpp"), ffmpegSrc = join(REPO, "engine/aac/.src/ffmpeg");
  const short = audio.audioCpp.commit.slice(0, 7);

  // eSpeak-ng: the tarball, URL and SHA-256 that audio.cpp's espeak_static.cmake pins; the copy the Kokoro build downloaded.
  const cmake = readFileSync(join(audioSrc, "cmake/espeak_static.cmake"), "utf8");
  const espeakUrl = /^\s*URL (\S+)$/m.exec(cmake)?.[1], espeakSha = /URL_HASH SHA256=([0-9a-f]{64})/.exec(cmake)?.[1];
  const espeakName = /DOWNLOAD_NAME (\S+)/.exec(cmake)?.[1];
  if (!espeakUrl || !espeakSha || !espeakName) throw new Error("cmake/espeak_static.cmake: no URL, URL_HASH or DOWNLOAD_NAME");
  const espeakFamily = families.find(([, f]) => f.espeak)?.[0];
  const espeakTarball = join(REPO, "engine/.build", espeakFamily, "_deps/espeak-static/download", espeakName);

  const gitArchive = (dir, commit, prefix) => (path) => {
    git(dir, ["cat-file", "-e", `${commit}^{commit}`]);
    git(dir, ["archive", "--format=tar.gz", `--prefix=${prefix}/`, "-o", path, commit]);
  };
  return [
    {
      name: `audio.cpp-${short}.tar.gz`,
      about: `audio.cpp at commit ${audio.audioCpp.commit} (${audio.audioCpp.repo.replace(/\.git$/, "")}), made with git archive of that commit. ` +
        "It holds the eSpeak-ng changes (cmake/espeak_patch.cmake) and the libraries in external/. Its git submodule " +
        "external/audio.cpp-server-frontends is an empty folder here: the engine build does not use it (AUDIOCPP_BUILD_SERVER_FRONTENDS=OFF).",
      make: gitArchive(audioSrc, audio.audioCpp.commit, `audio.cpp-${short}`),
    },
    {
      name: espeakName,
      about: `The original eSpeak-ng tarball the Kokoro engine build used, unchanged: ${espeakUrl}, SHA-256 ${espeakSha}.`,
      make: (path) => {
        if (!existsSync(espeakTarball)) throw new Error(`${espeakTarball.slice(REPO.length)} is missing; engine/build.sh ${espeakFamily} downloads it`);
        const buf = readFileSync(espeakTarball);
        if (sha256(buf) !== espeakSha) throw new Error(`${espeakName} does not have the SHA-256 that espeak_static.cmake pins`);
        writeFileSync(path, buf);
      },
    },
    {
      name: `ffmpeg-${ffmpeg.tag}.tar.gz`,
      about: `FFmpeg ${ffmpeg.tag} at commit ${ffmpeg.commit} (https://github.com/FFmpeg/FFmpeg), made with git archive of that commit.`,
      make: gitArchive(ffmpegSrc, ffmpeg.commit, `ffmpeg-${ffmpeg.tag}`),
    },
  ];
}

/** Splits `path` into `<path>.part01`, ... of at most PART_BYTES each and removes it; returns the part paths. */
function splitFile(path) {
  const size = statSync(path).size, parts = [];
  const fd = openSync(path, "r");
  try {
    for (let offset = 0, n = 1; offset < size; offset += PART_BYTES, n++) {
      const buf = Buffer.alloc(Math.min(PART_BYTES, size - offset));
      readSync(fd, buf, 0, buf.length, offset);
      const part = `${path}.part${String(n).padStart(2, "0")}`;
      writeFileSync(part, buf);
      parts.push(part);
    }
  } finally { closeSync(fd); }
  rmSync(path);
  return parts;
}

/**
 * @typedef {{ name: string, size: number, sha256: string }} FileInfo
 * @typedef {FileInfo & { about: string, parts: FileInfo[] }} Archive
 * @returns {{ archives: Archive[], files: (FileInfo & { path: string })[] }} the archives and the files to serve
 */
export function sourceArchives() {
  const archives = plan();
  const key = JSON.stringify({ archives: archives.map((a) => [a.name, a.about]), PART_BYTES });
  const manifestPath = join(CACHE, "manifest.json");
  let manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : null;
  const intact = (m) => m?.key === key && m.archives.every((a) => (a.parts.length ? a.parts : [a])
    .every((f) => existsSync(join(CACHE, f.name)) && sha256(readFileSync(join(CACHE, f.name))) === f.sha256));
  if (!intact(manifest)) {
    const work = `${CACHE}.tmp-${process.pid}`;
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    try {
      manifest = { key, archives: [] };
      for (const a of archives) {
        const path = join(work, a.name);
        a.make(path);
        const buf = readFileSync(path);
        const parts = buf.length > PART_BYTES ? splitFile(path).map((p) => {
          const b = readFileSync(p);
          return { name: basename(p), size: b.length, sha256: sha256(b) };
        }) : [];
        manifest.archives.push({ name: a.name, size: buf.length, sha256: sha256(buf), about: a.about, parts });
      }
      writeFileSync(join(work, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
      rmSync(CACHE, { recursive: true, force: true });
      renameSync(work, CACHE);
    } catch (e) {
      rmSync(work, { recursive: true, force: true });
      throw e;
    }
  }
  const files = manifest.archives.flatMap((a) => (a.parts.length ? a.parts : [a])
    .map(({ name, size, sha256 }) => ({ name, size, sha256, path: join(CACHE, name) })));
  return { archives: manifest.archives, files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    for (const f of sourceArchives().files) console.log(`${f.name}  ${f.size} bytes  ${f.sha256}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
