// The stage 0 lab: the owner's hand checks of the device, the engine, the voices and the storage.
import { findModel, modelsFor, engineArgs, chunkCharsFor } from "../js/catalogue/catalogue.js";
import { createModelStore } from "../js/store/model-store.js";
import { createOpfsStorage } from "../js/store/opfs.js";
import { splitIntoChunks } from "../js/text/chunker.js";
import { planRuns } from "../js/engine/run-plan.js";
import { runEngine, runEngineSingle } from "../js/engine/engine-client.js";
import { parseWav, encodeWav, concatPcm } from "../js/audio/wav.js";
import { encodeM4a } from "../js/audio/encoder-client.js";
import { FEATURES, probeFeatures, probeAac, deviceClass } from "../js/features.js";
import { rewriteModelUrl, engineUrlFor } from "../js/config.js";

const PARAGRAPH = "The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. " +
  "At the top he lit the great lamp, and its slow beam swept across the dark water, guiding the fishing boats safely home through the cold autumn fog.";
const TEXTS = {
  paragraph: { label: "Paragraph", text: [PARAGRAPH, PARAGRAPH, PARAGRAPH].join(" ") },
  numbers: {
    label: "Numbers and dates",
    text: "On 3 March 2024, Dr. Rao paid $1,250.50 for 12 kg of tea at 9:45 a.m. The 2nd order, no. 47, was 3.5% cheaper, e.g. 1/4 less tax.",
  },
};
const GAP_SECONDS = 0.15;
const CLIP_RATE = 24000;
const CLIP_SECONDS = 15;
const BACKGROUND_MS = 120_000;
const MIRROR_KEY = "wasmvoice.mirror";
const PHASES = { starting: "starting the engine", mounting: "copying the model into the engine", working: "making speech" };

const $ = (id) => document.getElementById(id);
const mib = (bytes) => (bytes / 1048576).toFixed(0);
const defaultVoice = (entry) => entry.voices[0].id;
const testText = () => TEXTS[$("text").value];

const report = { page: "wasmvoice lab", userAgent: navigator.userAgent, deviceClass: deviceClass(), rows: [] };
/** @type {{ sampleRate: number, channels: number, pcm: Int16Array } | null} the audio of the last Speak run */
let lastSpeech = null;
let store = null;
let busy = false;

const catalogue = await (await fetch("/catalogue.json")).json();
const models = modelsFor(catalogue, { language: "en", deviceClass: report.deviceClass });
const pocket = models.find((m) => m.family === "pocket_tts");
const omni = models.find((m) => m.family === "omnivoice");

$("mirror").checked = localStorage.getItem(MIRROR_KEY) === "1";
$("mirror").onchange = () => {
  if ($("mirror").checked) localStorage.setItem(MIRROR_KEY, "1");
  else localStorage.removeItem(MIRROR_KEY);
};
for (const entry of models) {
  const button = document.createElement("button");
  button.className = "work";
  button.textContent = `Speak with ${entry.name}`;
  button.onclick = () => guarded(`Speak with ${entry.name} (${testText().label})`, (check) => speakButton(check, entry));
  $("speak").append(button, " ");
  $("background-model").add(new Option(entry.name, entry.id));
}
$("own-pocket").hidden = !pocket;
$("own-omni").hidden = !omni;

$("check").onclick = () => guarded("Check this device", checkDevice);
$("own-pocket").onclick = () => guarded("Own voice with PocketTTS", (check) => ownVoicePocket(check, pocket));
$("own-omni").onclick = () => guarded("Own voice with OmniVoice", (check) => ownVoiceOmni(check, omni));
$("background").onclick = () => {
  const entry = findModel(catalogue, $("background-model").value);
  guarded(`Background test with ${entry.name} (${testText().label})`, (check) => backgroundTest(check, entry));
};
$("make-m4a").onclick = () => guarded("Make an M4A", makeM4a);
$("remove").onclick = () => guarded("Remove the stored models", removeModels);
$("copy").onclick = copyResults;
status("Ready.");

function status(text) {
  $("status").textContent = text;
}

/** Adds one row to the table and to the JSON report. */
function row(check, item, value) {
  const shown = typeof value === "number" ? Math.round(value * 100) / 100 : value;
  report.rows.push({ check, item, value: shown });
  const tr = $("results").insertRow();
  for (const cell of [check, item, String(shown)]) tr.insertCell().textContent = cell;
}

/** Runs one check at a time; an error becomes a row and the engine log goes below the table. */
async function guarded(check, work) {
  if (busy) return;
  busy = true;
  const buttons = document.querySelectorAll("button.work");
  for (const b of buttons) b.disabled = true;
  $("log").textContent = "";
  try {
    status(`${check}: working.`);
    await work(check);
    status(`${check}: done.`);
  } catch (e) {
    const message = typeof e?.code === "string" ? `${e.code}: ${e.message}` : e?.message || String(e);
    row(check, "error", message);
    if (e?.logTail?.length) $("log").textContent = e.logTail.join("\n");
    status(`${check}: failed. ${message}`);
  } finally {
    for (const b of buttons) b.disabled = false;
    busy = false;
  }
}

async function modelStore() {
  store ??= createModelStore({
    storage: await createOpfsStorage(),
    rewriteUrl: (url) => rewriteModelUrl(url, $("mirror").checked),
  });
  return store;
}

/** Gets the model files (from storage, or downloads them) and adds the download rows. */
async function download(check, entry) {
  const modelFiles = await modelStore();
  const source = (await modelFiles.isStored(entry, defaultVoice(entry))) ? "already stored" : $("mirror").checked ? "local copy" : "Hugging Face";
  const started = performance.now();
  const files = await modelFiles.ensure(entry, {
    voice: defaultVoice(entry),
    onProgress: ({ file, loadedBytes, totalBytes }) =>
      status(`${check}: getting ${file}, ${mib(loadedBytes)} of ${mib(totalBytes)} MiB`),
  });
  row(check, "model source", source);
  row(check, "download seconds", (performance.now() - started) / 1000);
  return files;
}

/** Speaks the selected test text in batch runs, adds the rows, plays the audio and returns it. */
async function speak(check, entry, { files, args }) {
  const chunks = splitIntoChunks(testText().text, { maxChars: chunkCharsFor(entry, "en"), locale: "en" });
  const runs = planRuns(chunks, { speed: entry.referenceSpeed });
  /** @type {Int16Array[]} */
  const parts = [];
  let format = null;
  let workMs = 0;
  let startMs = 0;
  for (const [i, lines] of runs.entries()) {
    const result = await runEngine({
      engineUrl: engineUrlFor(entry), files, env: entry.env, args, lines,
      onStatus: (phase) => status(`${check}: run ${i + 1} of ${runs.length}, ${PHASES[phase]}`),
      onLine: ({ wav }) => {
        const { sampleRate, channels, pcm } = parseWav(wav);
        format = { sampleRate, channels };
        parts.push(pcm);
        status(`${check}: ${parts.length} of ${chunks.length} parts`);
      },
    });
    workMs += result.wallMs.reduce((sum, ms) => sum + ms, 0);
    startMs += result.initMs + result.mountMs;
  }
  const pcm = concatPcm(parts, Math.round(GAP_SECONDS * format.sampleRate) * format.channels);
  const audioSeconds = pcm.length / format.channels / format.sampleRate;
  row(check, "chunks", `${chunks.length} in ${runs.length} runs`);
  row(check, "audio seconds", audioSeconds);
  row(check, "work seconds", workMs / 1000);
  row(check, "speed (audio seconds / work seconds)", audioSeconds / (workMs / 1000));
  row(check, "engine start and copy seconds", startMs / 1000);
  const audio = { ...format, pcm };
  play(check, audio);
  return audio;
}

function play(title, { sampleRate, channels, pcm }) {
  const label = document.createElement("p");
  label.textContent = title;
  const audio = document.createElement("audio");
  audio.controls = true;
  audio.src = URL.createObjectURL(new Blob([encodeWav({ sampleRate, channels, pcm })], { type: "audio/wav" }));
  $("player").prepend(label, audio);
  audio.play().catch(() => {});
}

// Button 1
async function checkDevice(check) {
  const features = await probeFeatures();
  for (const name of FEATURES) row(check, name, features[name] ? "yes" : "no");
  row(check, "AAC at 44100 Hz", (await probeAac(44100)) ? "yes" : "no");
  row(check, "AAC at 24000 Hz", (await probeAac(24000)) ? "yes" : "no");
  const info = (navigator.gpu ? await navigator.gpu.requestAdapter() : null)?.info;
  row(check, "GPU", info
    ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(", ") || "(no description)"
    : "no WebGPU adapter");
  row(check, "device memory (GB)", navigator.deviceMemory ?? "unknown");
  row(check, "CPU threads", navigator.hardwareConcurrency);
  const { quota } = await navigator.storage.estimate();
  row(check, "storage quota (GB)", quota / 1e9);
  row(check, "device class", report.deviceClass);
}

// Button 2
async function speakButton(check, entry) {
  const files = await download(check, entry);
  lastSpeech = await speak(check, entry, { files, args: engineArgs(entry, { language: "en", voice: defaultVoice(entry) }) });
}

/** The voice clip as 24000 Hz mono WAV, at most 15 seconds: the chosen file, or the last Speak run. */
async function clipWav(check) {
  const file = $("clip").files[0];
  let bytes;
  if (file) bytes = await file.arrayBuffer();
  else if (lastSpeech) bytes = encodeWav(lastSpeech).buffer;
  else throw new Error("Choose a voice clip, or click a Speak button first.");
  const decoded = await new OfflineAudioContext(1, 1, CLIP_RATE).decodeAudioData(bytes);
  const context = new OfflineAudioContext(1, Math.min(decoded.length, CLIP_SECONDS * CLIP_RATE), CLIP_RATE);
  const source = context.createBufferSource();
  source.buffer = decoded;
  source.connect(context.destination);
  source.start();
  const samples = (await context.startRendering()).getChannelData(0);
  const pcm = Int16Array.from(samples, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
  row(check, "clip", file ? file.name : "the last Speak run");
  row(check, "clip seconds", pcm.length / CLIP_RATE);
  return encodeWav({ sampleRate: CLIP_RATE, channels: 1, pcm });
}

// Button 3: run A prepares the voice file, run B speaks with it.
async function ownVoicePocket(check, entry) {
  const files = await download(check, entry);
  const ref = await clipWav(check);
  const model = files.filter((f) => f.mount === "/model.gguf");
  status(`${check}: preparing the voice`);
  const started = performance.now();
  const prepared = await runEngineSingle({
    engineUrl: engineUrlFor(entry), env: entry.env,
    files: [...model, { mount: "/ref.wav", blob: new Blob([ref]) }],
    args: ["--task", "clon", "--family", "pocket_tts", "--model", "/model.gguf", "--backend", "webgpu", "--threads", "1",
      "--voice-ref", "/ref.wav", "--voice-state-out", "/voice.safetensors"],
    collect: ["/voice.safetensors"],
  });
  const voice = prepared.files[0].bytes;
  row(check, "voice preparation seconds", (performance.now() - started) / 1000);
  row(check, "voice file bytes", voice.length);
  const args = engineArgs(entry, { language: "en", voice: "alba" })
    .map((arg) => (arg === "voice_embedding_file=/alba.safetensors" ? "voice_embedding_file=/voice.safetensors" : arg));
  await speak(check, entry, { files: [...model, { mount: "/voice.safetensors", blob: new Blob([voice]) }], args });
}

// Button 4
async function ownVoiceOmni(check, entry) {
  const files = await download(check, entry);
  const ref = await clipWav(check);
  await speak(check, entry, {
    files: [...files, { mount: "/ref.wav", blob: new Blob([ref]) }],
    args: [...engineArgs(entry, { language: "en", voice: defaultVoice(entry) }), "--voice-ref", "/ref.wav"],
  });
}

// Button 5: runs of one chunk, one after the other, while the tab may be in the background.
async function backgroundTest(check, entry) {
  const files = await download(check, entry);
  const [chunk] = splitIntoChunks(testText().text, { maxChars: chunkCharsFor(entry, "en"), locale: "en" });
  const args = engineArgs(entry, { language: "en", voice: defaultVoice(entry) });
  const durations = [];
  const ends = [];
  let hiddenMs = 0;
  let hiddenAt = document.hidden ? performance.now() : null;
  const onVisibility = () => {
    if (document.hidden) hiddenAt = performance.now();
    else if (hiddenAt !== null) { hiddenMs += performance.now() - hiddenAt; hiddenAt = null; }
  };
  document.addEventListener("visibilitychange", onVisibility);
  try {
    await navigator.locks.request("wasmvoice-convert", async () => {
      const started = performance.now();
      while (performance.now() - started < BACKGROUND_MS) {
        const runStarted = performance.now();
        await runEngine({ engineUrl: engineUrlFor(entry), files, env: entry.env, args, lines: [chunk], onLine: () => {} });
        const end = performance.now();
        durations.push(end - runStarted);
        ends.push(end);
        status(`${check}: ${ends.length} runs, ${Math.max(0, Math.round((BACKGROUND_MS - (end - started)) / 1000))} seconds left`);
      }
    });
  } finally {
    document.removeEventListener("visibilitychange", onVisibility);
    if (hiddenAt !== null) hiddenMs += performance.now() - hiddenAt;
  }
  const gaps = ends.slice(1).map((end, i) => end - ends[i]);
  row(check, "runs", durations.length);
  row(check, "usual seconds of one run (median)", median(durations) / 1000);
  row(check, "longest seconds between the ends of two runs", gaps.length ? Math.max(...gaps) / 1000 : "only one run");
  row(check, "seconds the tab was in the background", hiddenMs / 1000);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Button 6: encodes the audio of the last Speak run
async function makeM4a(check) {
  if (!lastSpeech) throw new Error("Click a Speak button first.");
  const started = performance.now();
  // A copy: the worker takes over the buffer that it is given.
  const { m4a, seconds } = await encodeM4a({ sampleRate: lastSpeech.sampleRate, pcm: lastSpeech.pcm.slice(), title: "lab test" });
  row(check, "encode seconds", (performance.now() - started) / 1000);
  row(check, "M4A bytes", m4a.length);
  row(check, "M4A audio seconds", seconds);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([m4a], { type: "audio/mp4" }));
  link.download = "lab-test.m4a";
  link.textContent = "Download lab-test.m4a";
  $("player").prepend(link);
}

// Button 7
async function removeModels(check) {
  const modelFiles = await modelStore();
  for (const entry of catalogue.models) await modelFiles.remove(entry);
  row(check, "models removed", catalogue.models.length);
  const { usage } = await navigator.storage.estimate();
  row(check, "storage in use afterwards (MiB)", usage / 1048576);
}

// Button 8
async function copyResults() {
  const json = JSON.stringify(report, null, 2);
  try {
    await navigator.clipboard.writeText(json);
    status("Results copied. Paste them into the chat.");
  } catch (e) {
    $("log").textContent = json;
    status(`Could not copy (${e.message}). The results are below the table: select them and copy them.`);
  }
}
