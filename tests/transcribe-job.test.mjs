import test from "node:test";
import assert from "node:assert/strict";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { encodeWav } from "../site/js/audio/wav.js";
import { DecodeError } from "../site/js/transcribe/decode-client.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { EngineRunError, EngineStartError, missingFileMessage } from "../site/js/engine/run-controller.js";
import { asrArgs, vadArgs, separateArgs, VOICE_STEM_PATH } from "../site/js/transcribe/part-run.js";
import { transcribeItem, partFile, ENGINE_URL } from "../site/js/jobs/transcribe.js";

const SPEECH_RATE = 16000;
const MODELS = {
  asr: [{ mount: "/model.gguf", blob: new Blob(["whisper"]) }],
  vad: [{ mount: "/vad/silero_vad_16k.safetensors", blob: new Blob(["silero"]) }],
  sep: [{ mount: "/separate.gguf", blob: new Blob(["roformer"]) }],
};
const utf8 = new TextEncoder();
const w = (word, start, end) => ({ word, start, end });

/**
 * A fake decodeFile in pieces of 10 s. The source (any blob that is not a WAV) is `seconds` of silence, with the
 * sample k + 1 at `markers[k]` seconds, so each part holds its own number; a WAV is resampled to the nearest sample.
 */
function fakeDecoder({ seconds, markers, error, errorAt }) {
  const calls = [];
  const decodeFile = async (blob, { rate, onPiece, signal }) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const isWav = String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF";
    calls.push({ rate, wav: isWav });
    if (!isWav && error && errorAt === undefined) throw error;
    let pcm;
    if (isWav) {
      const wav = readWav(bytes);
      pcm = new Int16Array(Math.round((wav.pcm.length * rate) / wav.sampleRate));
      for (let i = 0; i < pcm.length; i++) pcm[i] = wav.pcm[Math.floor((i * wav.sampleRate) / rate)];
    } else {
      pcm = new Int16Array(Math.round(seconds * rate));
      markers.forEach((at, k) => { pcm[Math.round(at * rate)] = k + 1; });
    }
    for (let at = 0; at < pcm.length; at += 10 * rate) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (!isWav && error && at >= errorAt * rate) throw error;
      await onPiece(pcm.slice(at, at + 10 * rate), at);
    }
    return { samples: pcm.length, sampleRate: rate };
  };
  decodeFile.calls = calls;
  return decodeFile;
}

/** A WAV that encodeWav made (a 44-byte header), read without a copy. */
function readWav(bytes) {
  const sampleRate = new DataView(bytes.buffer, bytes.byteOffset).getUint32(24, true);
  return { sampleRate, pcm: new Int16Array(bytes.buffer, bytes.byteOffset + 44, (bytes.length - 44) / 2) };
}

/** The first sample that is not 0 (a part's number), and the loudest sample. */
function scan(pcm) {
  let mark = 0;
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i];
    if (!mark && v) mark = v;
    if (v > peak) peak = v;
    else if (-v > peak) peak = -v;
  }
  return { mark, peak };
}

const samplesJson = (list, extra) => utf8.encode(JSON.stringify(list.map((x) => ({
  start_sample: Math.round(x.start * SPEECH_RATE), end_sample: Math.round(x.end * SPEECH_RATE), ...extra(x),
}))));

/**
 * A fake runEngineSingle that acts like the engine worker: a collected file the run did not write fails it.
 * `asr(part)` gives words and `vad(part)` segments, in seconds from the part's start; null writes no file, as the
 * engine does when it finds no words or no speech. `sep(samples, rate)` gives the voice stem. `onCall` runs before the work.
 */
function fakeEngine({ asr = () => [], vad = () => [{ start: 0, end: 600 }], sep, onCall, clock }) {
  const calls = [];
  const runEngineSingle = async ({ engineUrl, files, env, args, collect, signal }) => {
    const task = args[args.indexOf("--task") + 1];
    const audio = readWav(new Uint8Array(await files.find((f) => f.mount === "/in/part.wav").blob.arrayBuffer()));
    const { mark, peak } = scan(audio.pcm);
    const call = {
      task, part: mark, peak, engineUrl, env, args, collect, mounts: files.map((f) => f.mount),
      sampleRate: audio.sampleRate, samples: audio.pcm.length,
    };
    calls.push(call);
    if (clock) clock.ms += 150_000;
    onCall?.(call);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const out = new Map();
    if (task === "sep") {
      out.set(VOICE_STEM_PATH, encodeWav({ sampleRate: audio.sampleRate, channels: 1, pcm: sep(audio.pcm.length, audio.sampleRate) }));
    }
    if (task === "vad") {
      const segments = vad(mark);
      if (segments) out.set("/out/segments.json", samplesJson(segments, () => ({ confidence: 0.9 })));
    }
    if (task === "asr") {
      const words = asr(mark);
      if (words) out.set("/out/words.json", samplesJson(words, (x) => ({ word: x.word, confidence: 0 })));
    }
    return {
      files: collect.map((path) => {
        if (!out.has(path)) throw new EngineRunError(missingFileMessage(path), 0, [], true);
        return { path, bytes: out.get(path) };
      }),
    };
  };
  runEngineSingle.calls = calls;
  return runEngineSingle;
}

/** `samples` at `rate`: a 440 Hz tone of amplitude 8000 in each [from, to) second range, silence elsewhere. */
function tone(samples, rate, ranges) {
  const pcm = new Int16Array(samples);
  for (const [from, to] of ranges) {
    for (let i = from * rate; i < Math.min(samples, to * rate); i++) pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate));
  }
  return pcm;
}

/** One transcript on a fake shelf: 25 minutes cut into parts of 600, 600 and 300 s, each with its number inside. */
async function setup({ seconds = 1500, markers = [300, 900, 1350], separate = false, link = false, lost = false,
  decodeError, errorAt, engine = {} } = {}) {
  const storage = createFakeStorage();
  const shelf = createShelf(storage);
  const source = link ? { type: "link", name: "Talk", url: "https://example.test/v" } : { type: "file", name: "talk.m4a" };
  const item = await shelf.addTranscript({ title: "Talk", language: "en", modelId: "whisper", source, separate });
  const file = new Blob(["not a wav"]);
  if (link) await shelf.saveFile(item.id, "source.webm", utf8.encode("not a wav"));
  const clock = { ms: 0 };
  const decodeFile = fakeDecoder({ seconds, markers, error: decodeError, errorAt });
  const runEngineSingle = fakeEngine({ clock, ...engine });
  const modelCalls = [];
  const deps = {
    shelf,
    decodeFile,
    runEngineSingle,
    async ensureModels({ separate: withSeparation, onProgress }) {
      modelCalls.push({ separate: withSeparation });
      onProgress?.({ loadedBytes: 5, totalBytes: 10 });
      return { asr: MODELS.asr, vad: withSeparation ? [] : MODELS.vad, sep: withSeparation ? MODELS.sep : [] };
    },
    sourceBlob: (it) => (link ? shelf.readFile(it.id, "source.webm") : lost ? null : file),
    now: () => clock.ms,
  };
  const files = async () => (await storage.list(`shelf/${item.id}/`)).map((f) => f.path.slice(`shelf/${item.id}/`.length)).sort();
  const json = async (name) => JSON.parse(await (await shelf.readFile(item.id, name)).text());
  return {
    storage, shelf, item, deps, job: { id: item.id, deps }, engineCalls: runEngineSingle.calls, decodeCalls: decodeFile.calls,
    modelCalls, files, lines: () => json("lines.json"), json,
  };
}

const order = (calls) => calls.map((c) => `${c.task}:${c.part}`);

test("a file becomes parts, then words, then lines", async () => {
  const words = {
    // "late" ends past the part's end, "ghost" starts there: Whisper times words beyond the audio.
    1: [w("Part", 1, 1.4), w("one.", 1.4, 2), w("late", 599.5, 601), w("ghost", 600, 600.4)],
    2: [w("Part", 1, 1.4), w("two.", 1.4, 2)],
    3: [w("Part", 1, 1.4), w("three.", 1.4, 2)],
  };
  const { job, shelf, item, engineCalls, decodeCalls, modelCalls, files, lines } = await setup({
    link: true, engine: { asr: (part) => words[part], vad: () => [{ start: 0, end: 3 }, { start: 599, end: 600 }] },
  });
  const phases = [];
  assert.equal(await transcribeItem({ ...job, onProgress: (p) => phases.push(p.phase) }), "ready");

  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "ready");
  assert.equal(stored.seconds, 1500);
  assert.deepEqual(stored.parts, [
    { start: 0, seconds: 600, state: "ready" }, { start: 600, seconds: 600, state: "ready" },
    { start: 1200, seconds: 300, state: "ready" },
  ]);
  assert.deepEqual(decodeCalls, [{ rate: 16000, wav: false }]);
  assert.deepEqual(modelCalls, [{ separate: false }]);
  assert.deepEqual([...new Set(phases)], ["reading", "model", "parts"]);

  assert.deepEqual(order(engineCalls), ["vad:1", "asr:1", "vad:2", "asr:2", "vad:3", "asr:3"]);
  for (const call of engineCalls) {
    assert.equal(call.engineUrl, ENGINE_URL);
    assert.equal(call.sampleRate, 16000);
    const vad = call.task === "vad";
    assert.deepEqual(call.args, vad ? vadArgs() : asrArgs({ language: "en" }));
    assert.deepEqual(call.mounts, vad ? ["/vad/silero_vad_16k.safetensors", "/in/part.wav"] : ["/model.gguf", "/in/part.wav"]);
    assert.deepEqual(call.collect, vad ? ["/out/segments.json"] : ["/out/words.json"]);
  }

  // Each part's start is added; the word that starts at the part's end goes, and "late" ends there.
  assert.deepEqual(await lines(), [
    { start: 1, end: 2, text: "Part one." },
    { start: 599.5, end: 600, text: "late" },
    { start: 601, end: 602, text: "Part two." },
    { start: 1201, end: 1202, text: "Part three." },
  ]);
  // The downloaded source and the part WAVs are gone; the words of each part stay.
  assert.deepEqual(await files(), ["lines.json", "meta.json", "part-001.json", "part-002.json", "part-003.json"]);
  assert.equal(partFile(0, "wav"), "part-001.wav");
});

test("a stopped job goes on from the first part that is not ready", async () => {
  const { job, shelf, item, engineCalls, decodeCalls, lines } = await setup({ engine: { asr: (part) => [w(`Part${part}.`, 2, 3)] } });
  let boundaries = 0;
  // The first boundary comes after the reading, the second after part 1.
  const pauseAfterPart1 = async () => (++boundaries === 2 ? "pause" : "go");
  assert.equal(await transcribeItem({ ...job, betweenRuns: pauseAfterPart1 }), "paused");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "paused");
  assert.deepEqual(stored.parts.map((p) => p.state), ["ready", "waiting", "waiting"]);

  engineCalls.length = 0;
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual(order(engineCalls), ["vad:2", "asr:2", "vad:3", "asr:3"]);
  assert.equal(decodeCalls.length, 1);
  assert.deepEqual((await lines()).map((l) => l.text), ["Part1.", "Part2.", "Part3."]);
});

test("a reload during a part makes that part again, and no other", async () => {
  const reload = new AbortController();
  const { job, shelf, item, engineCalls, lines } = await setup({
    engine: {
      asr: (part) => [w(`Part${part}.`, 2, 3)],
      onCall: (call) => { if (call.task === "asr" && call.part === 2) reload.abort(); },
    },
  });
  await assert.rejects(transcribeItem({ ...job, signal: reload.signal }), { name: "AbortError" });
  assert.deepEqual((await shelf.get(item.id)).parts.map((p) => p.state), ["ready", "converting", "waiting"]);

  engineCalls.length = 0;
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual(order(engineCalls), ["vad:2", "asr:2", "vad:3", "asr:3"]);
  assert.deepEqual((await lines()).map((l) => l.text), ["Part1.", "Part2.", "Part3."]);
});

test("a part without speech gives no lines", async () => {
  const { job, json, lines } = await setup({
    engine: {
      asr: (part) => [w(`Part${part}.`, 2, 3)],
      // Part 2: the engine writes no segments file, as it does when it hears no speech. Part 3: an empty list.
      vad: (part) => (part === 1 ? [{ start: 1, end: 4 }] : part === 2 ? null : []),
    },
  });
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual((await lines()).map((l) => l.text), ["Part1."]);
  assert.deepEqual(await json(partFile(1, "json")), []);
  assert.deepEqual(await json(partFile(2, "json")), []);
});

/** Separation on: one part of 20 s whose voice is loud at 2-6 s and 18-20 s; the rest is a music break. */
const SONG = {
  seconds: 20, markers: [10], separate: true,
  engine: {
    sep: (samples, rate) => tone(samples, rate, [[2, 6], [18, 20]]),
    asr: () => [w("sung", 3, 3.5), w("again", 5, 5.5), w("break", 12, 12.5), w("held", 19.5, 23), w("after", 20.5, 21)],
  },
};
const SONG_LINES = [{ start: 3, end: 5.5, text: "sung again" }, { start: 19.5, end: 20, text: "held" }];

test("a part with no words gives no lines, and the transcript is ready", async () => {
  // Part 2: Whisper finds no words, so the engine writes no words file.
  const { job, shelf, item, json, lines } = await setup({ engine: { asr: (part) => (part === 2 ? null : [w(`Part${part}.`, 2, 3)]) } });
  assert.equal(await transcribeItem(job), "ready");
  assert.equal((await shelf.get(item.id)).state, "ready");
  assert.deepEqual((await lines()).map((l) => l.text), ["Part1.", "Part3."]);
  assert.deepEqual(await json(partFile(1, "json")), []);
});

test("with separate on, the voice stem goes to Whisper", async () => {
  const { job, engineCalls, decodeCalls, modelCalls, lines, files } = await setup({
    seconds: 20, markers: [10], separate: true,
    engine: {
      // The voice is loud at 2-6 s and 18-20 s of the 20 s part; the rest is a music break.
      sep: (samples, rate) => tone(samples, rate, [[2, 6], [18, 20]]),
      asr: () => [w("sung", 3, 3.5), w("again", 5, 5.5), w("break", 12, 12.5), w("held", 19.5, 23), w("after", 20.5, 21)],
    },
  });
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual(modelCalls, [{ separate: true }]);
  // The file is read at 44.1 kHz for the separation, and the stem again at 16 kHz.
  assert.deepEqual(decodeCalls, [{ rate: 44100, wav: false }, { rate: 16000, wav: true }]);
  // No voice detector: it does not hear singing.
  assert.deepEqual(engineCalls.map((c) => c.task), ["sep", "asr"]);
  const [sep, asr] = engineCalls;
  assert.equal(sep.sampleRate, 44100);
  assert.equal(sep.part, 1);
  assert.deepEqual(sep.args, separateArgs("roformer"));
  assert.deepEqual(sep.mounts, ["/separate.gguf", "/in/part.wav"]);
  assert.deepEqual(sep.collect, [VOICE_STEM_PATH]);
  assert.equal(asr.sampleRate, 16000);
  assert.equal(asr.samples, 20 * 16000);
  assert.ok(asr.peak > 4000, "Whisper hears the stem, not the part");
  assert.deepEqual(asr.mounts, ["/model.gguf", "/in/part.wav"]);
  // "break" lies where the stem is quiet, "after" starts past the part's end; the longer pause of songs joins
  // words 1.5 s apart.
  assert.deepEqual(await lines(), SONG_LINES);
  assert.deepEqual(await files(), ["lines.json", "meta.json", "part-001.json"]);
});

test("a separated part keeps its voice: a reload before Whisper does not separate it again", async () => {
  const reload = new AbortController();
  const { job, shelf, item, engineCalls, decodeCalls, files, lines } = await setup({
    ...SONG, engine: { ...SONG.engine, onCall: (call) => { if (call.task === "asr") reload.abort(); } },
  });
  await assert.rejects(transcribeItem({ ...job, signal: reload.signal }), { name: "AbortError" });
  // The 16 kHz voice and its mark are stored, and the 44.1 kHz mix is gone.
  const [part] = (await shelf.get(item.id)).parts;
  assert.equal(part.voice, true);
  assert.deepEqual((await files()).filter((f) => f.startsWith("part-")), ["part-001.voice.wav"]);

  engineCalls.length = 0;
  decodeCalls.length = 0;
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual(engineCalls.map((c) => c.task), ["asr"]);
  assert.equal(engineCalls[0].sampleRate, 16000);
  assert.ok(engineCalls[0].peak > 4000, "Whisper hears the stored voice");
  assert.deepEqual(decodeCalls, []);
  assert.deepEqual(await lines(), SONG_LINES);
  assert.deepEqual(await files(), ["lines.json", "meta.json", "part-001.json"]);
});

test("a reload while the voice is written keeps the part's audio for the next run", async () => {
  const { job, storage, shelf, item, engineCalls, lines } = await setup(SONG);
  const append = storage.append;
  let closed = false;
  storage.append = async function (path, bytes) {
    if (!closed && path.endsWith(".voice.wav")) {
      closed = true;
      throw new Error("the page closed");
    }
    return append.call(this, path, bytes);
  };
  await assert.rejects(transcribeItem(job), /the page closed/);
  assert.equal((await shelf.get(item.id)).parts[0].voice, undefined);

  engineCalls.length = 0;
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual(engineCalls.map((c) => c.task), ["sep", "asr"]);
  assert.equal(engineCalls[0].sampleRate, 44100);
  assert.deepEqual(await lines(), SONG_LINES);
});

test("a voice file without its mark is made again from the part", async () => {
  const { job, shelf, item, engineCalls, lines } = await setup(SONG);
  // A reload between the voice's write and its mark: the file is there, the mark is not.
  await shelf.saveFile(item.id, partFile(0, "voice.wav"), encodeWav({ sampleRate: 16000, channels: 1, pcm: new Int16Array(16000 * 20) }));
  assert.equal(await transcribeItem(job), "ready");
  assert.deepEqual(engineCalls.map((c) => c.task), ["sep", "asr"]);
  assert.ok(engineCalls[1].peak > 4000, "Whisper hears the new voice, not the old file");
  assert.deepEqual(await lines(), SONG_LINES);
});

test("a dropped file lost before the parts were cut fails with the drop-again message", async () => {
  const { job, shelf, item, engineCalls, decodeCalls, modelCalls } = await setup({ lost: true });
  assert.equal(await transcribeItem(job), "failed");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "failed");
  assert.equal(stored.error, "The page was closed before the file was read. Drop the file again.");
  assert.equal(stored.parts, null);
  assert.equal(decodeCalls.length + engineCalls.length + modelCalls.length, 0);
});

test("a file that cannot be read fails with the decoder's message", async () => {
  const { job, shelf, item, engineCalls, modelCalls } = await setup({ decodeError: new DecodeError("unreadable") });
  assert.equal(await transcribeItem(job), "failed");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "failed");
  assert.equal(stored.error, "This file cannot be read. Use MP3, M4A, MP4, WEBM, OGG or WAV.");
  assert.equal(engineCalls.length + modelCalls.length, 0);
});

test("a lost file leaves no part files", async () => {
  const { job, shelf, item, files } = await setup({ lost: true });
  await shelf.saveFile(item.id, "part-001.wav", utf8.encode("x"));
  await shelf.saveFile(item.id, "part-002.wav", utf8.encode("x"));
  assert.equal(await transcribeItem(job), "failed");
  assert.equal((await shelf.get(item.id)).error, "The page was closed before the file was read. Drop the file again.");
  assert.deepEqual(await files(), ["meta.json"]);
});

test("a decode failure removes the parts cut so far and the link's audio", async () => {
  const { job, shelf, item, files } = await setup({ link: true, seconds: 3000, decodeError: new DecodeError("unreadable"), errorAt: 1300 });
  await shelf.update(item.id, { source: { ...item.source, file: "source.webm" } });
  const saved = [];
  const saveFile = shelf.saveFile;
  shelf.saveFile = (id, name, bytes) => { saved.push(name); return saveFile(id, name, bytes); };
  assert.equal(await transcribeItem(job), "failed");
  assert.deepEqual(saved, ["part-001.wav", "part-002.wav"]);
  const stored = await shelf.get(item.id);
  assert.equal(stored.error, new DecodeError("unreadable").message);
  assert.deepEqual(await files(), ["meta.json"]);
  assert.equal(stored.source.file, undefined);
  assert.ok(!stored.parts);
});

test("a source left by a stop between the parts save and its removal goes when the transcript is ready", async () => {
  const { job, shelf, files } = await setup({ link: true });
  const removeFiles = shelf.removeFiles;
  let stopped = false;
  shelf.removeFiles = (id, prefix) => {
    if (prefix === "source." && !stopped) { stopped = true; throw new Error("reload"); }
    return removeFiles(id, prefix);
  };
  await assert.rejects(transcribeItem(job), /reload/);
  assert.ok((await files()).includes("source.webm"));
  assert.equal(await transcribeItem(job), "ready");
  assert.ok(!(await files()).includes("source.webm"));
});

test("the progress counts the seconds, with the time left once a part is done", async () => {
  // Each engine call takes 150 s on the fake clock: a part of 600 s takes 300 s, so the work runs at 2x.
  const { job } = await setup();
  const seen = [];
  await transcribeItem({ ...job, onProgress: (p) => seen.push(p) });
  const reading = seen.filter((p) => p.phase === "reading");
  assert.equal(reading.length, 150);
  assert.deepEqual(reading.at(-1), { phase: "reading", doneSeconds: 1500, totalSeconds: null, leftSeconds: null });
  assert.deepEqual(seen.filter((p) => p.phase === "model"), [{ phase: "model", loadedBytes: 5, totalBytes: 10 }]);
  assert.deepEqual(seen.filter((p) => p.phase === "parts"), [
    { phase: "parts", doneSeconds: 0, totalSeconds: 1500, leftSeconds: null },
    { phase: "parts", doneSeconds: 600, totalSeconds: 1500, leftSeconds: 450 },
    { phase: "parts", doneSeconds: 1200, totalSeconds: 1500, leftSeconds: 150 },
    { phase: "parts", doneSeconds: 1500, totalSeconds: 1500, leftSeconds: 0 },
  ]);
});

test("a pause during the model download keeps the parts that were cut", async () => {
  const { job, deps, shelf, item, engineCalls } = await setup();
  const pauser = new AbortController();
  deps.ensureModels = ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new ModelStoreError("aborted", "download aborted")), { once: true });
    pauser.abort();
  });
  assert.equal(await transcribeItem({ ...job, pauseSignal: pauser.signal }), "paused");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "paused");
  assert.deepEqual(stored.parts.map((p) => p.state), ["waiting", "waiting", "waiting"]);
  assert.equal(engineCalls.length, 0);
});

test("an engine failure fails its part, the other parts go on, and the transcript fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const failing = (started) => ({
    asr: (part) => [w(`Part${part}.`, 2, 3)],
    onCall: (call) => {
      if (call.task === "asr" && call.part === 2) throw new EngineRunError("device lost", 1, ["[TIMING] x", "error: device lost"], started);
    },
  });
  const { job, shelf, item, engineCalls, files } = await setup({ engine: failing(true) });
  assert.equal(await transcribeItem(job), "failed");
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "failed");
  assert.deepEqual(stored.parts.map((p) => p.state), ["ready", "failed", "ready"]);
  assert.equal(stored.parts[1].error, "device lost\nerror: device lost");
  assert.deepEqual(order(engineCalls), ["vad:1", "asr:1", "vad:2", "asr:2", "vad:3", "asr:3"]);
  assert.ok(!(await files()).includes("lines.json"));

  // An engine that never started would fail every part alike: the transcript stops at once, and no part fails.
  const start = await setup({ engine: failing(false) });
  await assert.rejects(transcribeItem(start.job), EngineStartError);
  assert.deepEqual((await start.shelf.get(start.item.id)).parts.map((p) => p.state), ["ready", "converting", "waiting"]);
});
