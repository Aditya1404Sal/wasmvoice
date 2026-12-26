// Fills the local model mirror (the folder that tools/browser/run.mjs serves at /hf-mirror/) from the catalogue.
// Usage: node tools/fill-mirror.mjs [--mirror <dir>] [--all-voices] [--transcribe] [<model id>...]
// --transcribe fetches the Whisper and voice separation files of the Transcribe tab.
// Only the https://huggingface.co/ URLs of the catalogue are fetched, and each file's SHA-256 is checked.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { defaultVoice } from "../site/js/catalogue/catalogue.js";
import { mirrorPath } from "../site/js/config.js";
import { MIRROR_DIR } from "./browser/run.mjs";

const CATALOGUE = new URL("../site/catalogue.json", import.meta.url);
const USER_AGENT = "wasmvoice-fill-mirror";
// Hugging Face sends a file from its own hosts (huggingface.co, or a CDN under hf.co); a redirect may go only there.
const HF_HOST = /^(?:[a-z0-9-]+\.)*(?:huggingface\.co|hf\.co)$/;

/**
 * @param {string} url a https://huggingface.co/<repo>/resolve/<commit>/<path> URL
 * @param {string} dir the mirror folder
 * @returns {string} <dir>/<path>, with the repo's mirror folder in front for a repo that has one
 */
export function fileTarget(url, dir) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== "huggingface.co") throw new Error(`${url} is not on https://huggingface.co/`);
  const m = /\/resolve\/[^/]+\/(.+)$/.exec(u.pathname);
  if (!m) throw new Error(`${url} has no /resolve/<commit>/<path>`);
  const root = resolve(dir);
  // A repo with its own mirror folder (Whisper) is placed there, as the page looks for it.
  const target = resolve(root, decodeURIComponent(mirrorPath(url) ?? m[1]));
  if (!target.startsWith(root + sep)) throw new Error(`${url} leaves the mirror folder`);
  return target;
}

/** @returns {{ url: string, bytes: number, sha256: string }[]} the Hugging Face files of an entry: its files and the voice files */
export function filesToFetch(entry, allVoices) {
  const voices = allVoices
    ? entry.voices
    : [...new Set(Object.keys(entry.languages).map((l) => defaultVoice(entry, l)))].map((id) => entry.voices.find((v) => v.id === id));
  return [...entry.files, ...voices.map((v) => v.file).filter(Boolean)].filter((f) => f.url.startsWith("https://"));
}

/** @returns {{ url: string, bytes: number, sha256: string, mount: string }[]} the Hugging Face files of Whisper and of the voice separation */
export function transcribeFilesToFetch(catalogue) {
  const { whisper, separate } = catalogue.transcribe;
  return [...whisper.files, ...separate.files].filter((f) => f.url.startsWith("https://"));
}

async function sha256Of(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function haveFile(path, file) {
  const info = await stat(path).catch(() => null);
  return info?.size === file.bytes && (await sha256Of(path)) === file.sha256;
}

export async function download(file, path) {
  const part = `${path}.part`;
  await mkdir(dirname(path), { recursive: true });
  try {
    const response = await fetch(file.url, { headers: { "user-agent": USER_AGENT } });
    const final = new URL(response.url || file.url);
    if (final.protocol !== "https:" || !HF_HOST.test(final.hostname)) throw new Error(`${file.url}: redirected to ${final.host}, not a Hugging Face host`);
    if (!response.ok || !response.body) throw new Error(`${file.url}: HTTP ${response.status}`);
    const hash = createHash("sha256");
    const out = createWriteStream(part);
    let bytes = 0;
    await pipeline(Readable.fromWeb(response.body), async function* (source) {
      for await (const chunk of source) {
        bytes += chunk.length;
        if (bytes > file.bytes) throw new Error(`${file.url}: more than ${file.bytes} bytes, the size the catalogue says`);
        hash.update(chunk);
        yield chunk;
      }
    }, out);
    const sha = hash.digest("hex");
    if (bytes !== file.bytes || sha !== file.sha256) throw new Error(`${file.url}: got ${bytes} bytes, sha256 ${sha}; the catalogue says ${file.bytes}, ${file.sha256}`);
    await rename(part, path);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

async function main(argv) {
  let dir = MIRROR_DIR;
  let allVoices = false;
  let transcribe = false;
  const ids = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--mirror") dir = argv[++i];
    else if (argv[i] === "--all-voices") allVoices = true;
    else if (argv[i] === "--transcribe") transcribe = true;
    else if (argv[i].startsWith("--")) throw new Error(`unknown option ${argv[i]}`);
    else ids.push(argv[i]);
  }
  if (ids.length === 0 && !transcribe) throw new Error("Usage: node tools/fill-mirror.mjs [--mirror <dir>] [--all-voices] [--transcribe] [<model id>...]");
  const catalogue = JSON.parse(await readFile(CATALOGUE, "utf8"));
  const files = ids.flatMap((id) => {
    const entry = catalogue.models.find((m) => m.id === id);
    if (!entry) throw new Error(`no model ${id} in the catalogue`);
    return filesToFetch(entry, allVoices);
  });
  if (transcribe) files.push(...transcribeFilesToFetch(catalogue));
  for (const file of files) {
    const path = fileTarget(file.url, dir);
    const mb = `${(file.bytes / 1048576).toFixed(1)} MB`;
    if (await haveFile(path, file)) console.log(`have  ${mb}  ${path}`);
    else {
      await download(file, path);
      console.log(`done  ${mb}  ${path}`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e?.message ?? e);
    process.exit(1);
  });
}
