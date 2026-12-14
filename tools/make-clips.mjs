// Makes the ready voice clips (site/clips/**, one for each voice of clipList) with the site's own engine and encoder,
// in headless Chrome over CDP, and writes site/clips/clips.json.
//   node tools/make-clips.mjs [--only <modelId>] [--force] [--headed]
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { launchChrome } from "./browser/cdp.mjs";
import { audioFacts, SILENCE_RMS } from "./browser/audio-check.mjs";
import { clipList } from "../site/js/voices/clips.js";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const SITE_DIR = join(REPO, "site");
const CLIPS_DIR = join(SITE_DIR, "clips");
const MIRROR_DIR = join(homedir(), "Desktop", "audiobook-spike", "models");
const OWNER_PORT = 8590;
// A clip over the size limit is encoded again at the next bitrate.
const BITRATES = [48000, 40000, 32000];
const MAX_CLIP_BYTES = 81920;
const CLIP_LIMIT_MS = 180_000;

export const USAGE = "Usage: node tools/make-clips.mjs [--only <modelId>] [--force] [--headed]";

/** @param {string[]} argv */
export function parseArgs(argv) {
  const options = { only: null, force: false, headed: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--only" && argv[i + 1] && !argv[i + 1].startsWith("--")) options.only = argv[++i];
    else if (argv[i] === "--force") options.force = true;
    else if (argv[i] === "--headed") options.headed = true;
    else throw new Error(`unknown option ${argv[i]}\n${USAGE}`);
  }
  return options;
}

/** The manifest object with sorted keys. */
export function sortedManifest(clips) {
  const sort = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  const out = {};
  for (const model of Object.keys(clips).sort()) {
    out[model] = {};
    for (const language of Object.keys(clips[model]).sort()) out[model][language] = sort(clips[model][language]);
  }
  return { version: 1, clips: out };
}

/** Runs in the page: puts window.__makeClip(modelId, language, voiceId, bitrates, maxBytes, limitMs) on it, once. */
async function installMaker() {
  if (window.__makeClip) return;
  const [{ findModel, voicesFor }, { createModelStore }, { createOpfsStorage }, { rewriteModelUrl },
    { runEngine }, { makeSample }, { sampleFor }, { parseWav }, { encodeM4a }] = await Promise.all([
    import("/js/catalogue/catalogue.js"), import("/js/store/model-store.js"), import("/js/store/opfs.js"),
    import("/js/config.js"), import("/js/engine/engine-client.js"), import("/js/text/narration.js"),
    import("/js/text/samples.js"), import("/js/audio/wav.js"), import("/js/audio/encoder-client.js")]);
  const catalogue = await (await fetch("/catalogue.json")).json();
  const mirror = localStorage.getItem("wasmvoice.mirror") === "1";
  const store = createModelStore({ storage: await createOpfsStorage(), rewriteUrl: (url) => rewriteModelUrl(url, mirror) });
  const deps = { ensureModel: (model, options) => store.ensure(model, options), runEngine };
  window.__makeClip = async (modelId, language, voiceId, bitrates, maxBytes, limitMs) => {
    const entry = findModel(catalogue, modelId);
    const voice = voicesFor(entry, language).find((v) => v.id === voiceId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limitMs);
    try {
      const { wav } = await makeSample({
        text: sampleFor(language), entry, language, voice: voiceId, speed: entry.referenceSpeed, deps, signal: controller.signal,
      });
      const { sampleRate, pcm } = parseWav(wav);
      let m4a;
      for (const bitrate of bitrates) {
        ({ m4a } = await encodeM4a({ sampleRate, pcm: pcm.slice(), title: `${entry.name} · ${voice.label}`, bitrate }));
        if (m4a.length <= maxBytes) break;
      }
      let binary = "";
      for (let i = 0; i < m4a.length; i += 8192) binary += String.fromCharCode(...m4a.subarray(i, i + 8192));
      return btoa(binary);
    } finally {
      clearTimeout(timer);
    }
  };
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function main(argv) {
  const options = parseArgs(argv);
  const catalogue = JSON.parse(await readFile(join(SITE_DIR, "catalogue.json"), "utf8"));
  const wanted = clipList(catalogue);
  const list = options.only ? wanted.filter((c) => c.modelId === options.only) : wanted;
  if (list.length === 0) throw new Error(`no clips for ${options.only}`);

  const manifestFile = join(CLIPS_DIR, "clips.json");
  const previous = existsSync(manifestFile) ? JSON.parse(await readFile(manifestFile, "utf8")).clips ?? {} : {};
  // Entries outside the catalogue's clip list are dropped.
  const clips = {};
  for (const c of wanted) {
    const entry = previous[c.modelId]?.[c.language]?.[c.voiceId];
    if (entry) ((clips[c.modelId] ??= {})[c.language] ??= {})[c.voiceId] = entry;
  }
  const save = async () => {
    await mkdir(CLIPS_DIR, { recursive: true });
    const tmp = `${manifestFile}.tmp`;
    await writeFile(tmp, `${JSON.stringify(sortedManifest(clips), null, 2)}\n`);
    await rename(tmp, manifestFile);
  };

  const todo = [];
  for (const c of list) {
    const entry = clips[c.modelId]?.[c.language]?.[c.voiceId];
    const file = join(CLIPS_DIR, c.modelId, c.language, `${c.voiceId}.m4a`);
    if (!options.force && entry && existsSync(file)) {
      const bytes = await readFile(file);
      if (bytes.length === entry.bytes && sha256(bytes) === entry.sha256) continue;
    }
    todo.push({ ...c, file });
  }
  console.log(`${list.length} clips wanted, ${list.length - todo.length} already made, ${todo.length} to make`);
  if (todo.length === 0) { await save(); return 0; }

  const server = createServer({ root: SITE_DIR, mirrorDir: MIRROR_DIR });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const browser = await (async () => {
    try {
      const port = server.address().port;
      if (port === OWNER_PORT) throw new Error(`the system gave port ${OWNER_PORT}, the owner's site server port`);
      return { port, chrome: await launchChrome({ headless: !options.headed }) };
    } catch (e) {
      server.closeAllConnections();
      server.close();
      throw e;
    }
  })();
  let failed = 0;
  try {
    const page = await browser.chrome.newPage();
    await page.goto(`http://127.0.0.1:${browser.port}/`);
    await page.eval(`localStorage.setItem("wasmvoice.mirror", "1")`);
    await page.eval(`(${installMaker})()`);
    const started = Date.now();
    for (const [i, c] of todo.entries()) {
      const name = `${c.modelId}/${c.language}/${c.voiceId}`;
      try {
        const base64 = await page.eval(
          `window.__makeClip(${JSON.stringify(c.modelId)}, ${JSON.stringify(c.language)}, ${JSON.stringify(c.voiceId)}, ${JSON.stringify(BITRATES)}, ${MAX_CLIP_BYTES}, ${CLIP_LIMIT_MS})`);
        const bytes = Buffer.from(base64, "base64");
        await mkdir(dirname(c.file), { recursive: true });
        await writeFile(c.file, bytes);
        const facts = await audioFacts(c.file);
        if (!(facts.rms > SILENCE_RMS)) throw new Error(`the clip is silent (rms ${facts.rms.toFixed(1)})`);
        ((clips[c.modelId] ??= {})[c.language] ??= {})[c.voiceId] = { bytes: bytes.length, sha256: sha256(bytes) };
        await save();
        console.log(`[${i + 1}/${todo.length}] ${name} ${bytes.length} bytes ${facts.seconds.toFixed(1)} s rms ${facts.rms.toFixed(0)} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
      } catch (e) {
        failed++;
        await rm(c.file, { force: true });
        console.log(`[${i + 1}/${todo.length}] ${name} FAILED: ${String(e?.message ?? e).split("\n")[0]}`);
      }
    }
  } finally {
    await browser.chrome.close();
    server.closeAllConnections();
    server.close();
  }
  await save();
  console.log(failed ? `${failed} clips failed; run it again to make them` : "all clips made");
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e.message ?? e); process.exit(1); });
}
