// Stage 4 browser checks: voice cloning works in the browser build of the engine. A reference clip is made in the
// page with Supertonic 3 and resampled the lab's way (site/lab/lab.js clipWav); then PocketTTS prepares a voice
// file from it and speaks with it, and OmniVoice speaks with the clip and from a description.
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { closeIntro, js } from "./helpers.mjs";

/** About 10 seconds of English in Supertonic 3's voice F1. */
const CLIP_TEXT = "The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. " +
  "At the top he lit the great lamp, and its beam swept the water.";
const ENGLISH = ["Good evening, and welcome to tonight's story.", "It begins on a quiet island, far to the north."];
const FRENCH = "Le gardien du phare montait chaque soir l’escalier étroit, en comptant chaque marche par habitude.";
const DESCRIPTION = "female, young adult, moderate pitch";
const MIB = 1024 * 1024;

/**
 * Runs in the page (its text is sent over CDP): puts the tools of these checks on window.__stage4, once.
 * Each tool answers { error: { message, status, logTail } } when the engine run fails, so the check can log it.
 */
async function installTools() {
  if (window.__stage4) return;
  const [{ findModel, engineArgs, defaultVoice }, { createModelStore }, { createOpfsStorage }, { rewriteModelUrl, engineUrlFor },
    { runEngine, runEngineSingle }, { parseWav, encodeWav, concatPcm }] = await Promise.all([
    import("/js/catalogue/catalogue.js"), import("/js/store/model-store.js"), import("/js/store/opfs.js"),
    import("/js/config.js"), import("/js/engine/engine-client.js"), import("/js/audio/wav.js")]);
  const catalogue = await (await fetch("/catalogue.json")).json();
  const mirror = localStorage.getItem("wasmvoice.mirror") === "1";
  const store = createModelStore({ storage: await createOpfsStorage(), rewriteUrl: (url) => rewriteModelUrl(url, mirror) });
  const CLIP_RATE = 24000;
  const CLIP_SECONDS = 15;
  const since = (started) => (performance.now() - started) / 1000;
  const entryOf = (id) => findModel(catalogue, id) ?? (() => { throw new Error(`no catalogue entry ${id}`); })();
  /** @type {{ ref: Uint8Array | null, refSeconds: number, voices: Record<string, Uint8Array> }} */
  const state = { ref: null, refSeconds: 0, voices: {} };

  /** The model's files (without a voice's file), from the store or the mirror. */
  async function modelFiles(entry) {
    const started = performance.now();
    const files = await store.ensure(entry);
    return { files, filesSeconds: since(started) };
  }

  /** One batch run; the WAVs of all lines joined, with the run's seconds and the audio's length and loudness. */
  async function batch(entry, { files, args, lines }) {
    const parts = [];
    let format = null;
    const started = performance.now();
    const result = await runEngine({
      engineUrl: engineUrlFor(entry), files, env: entry.env, args, lines,
      onLine: ({ wav }) => {
        const { sampleRate, channels, pcm } = parseWav(wav);
        format = { sampleRate, channels };
        parts.push(pcm);
      },
    });
    const runSeconds = since(started);
    const pcm = concatPcm(parts, 0);
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    return {
      pcm, format,
      facts: {
        lines: parts.length, runSeconds,
        startSeconds: (result.initMs + result.mountMs) / 1000,
        workSeconds: result.wallMs.reduce((s, ms) => s + ms, 0) / 1000,
        sampleRate: format?.sampleRate ?? 0,
        audioSeconds: format ? pcm.length / format.channels / format.sampleRate : 0,
        rms: pcm.length ? Math.sqrt(sum / pcm.length) : 0,
      },
    };
  }

  const guarded = (work) => async (...args) => {
    try {
      return await work(...args);
    } catch (e) {
      return { error: { message: `${e?.name ?? "Error"}: ${e?.message ?? e}`, status: e?.status ?? null, logTail: e?.logTail ?? [] } };
    }
  };

  window.__stage4 = {
    /** Makes the reference clip once: Supertonic 3 speaks `text`, then the lab's clipWav (24000 Hz mono, at most 15 s). */
    clip: guarded(async ({ modelId, voice, text }) => {
      if (state.ref) return { made: false, seconds: state.refSeconds };
      const entry = entryOf(modelId);
      const { files, filesSeconds } = await modelFiles(entry);
      const said = await batch(entry, { files, args: engineArgs(entry, { language: "en", voice }), lines: [text] });
      const decoded = await new OfflineAudioContext(1, 1, CLIP_RATE).decodeAudioData(encodeWav({ ...said.format, pcm: said.pcm }).buffer);
      const context = new OfflineAudioContext(1, Math.min(decoded.length, CLIP_SECONDS * CLIP_RATE), CLIP_RATE);
      const source = context.createBufferSource();
      source.buffer = decoded;
      source.connect(context.destination);
      source.start();
      const samples = (await context.startRendering()).getChannelData(0);
      const pcm = Int16Array.from(samples, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
      state.ref = encodeWav({ sampleRate: CLIP_RATE, channels: 1, pcm });
      state.refSeconds = pcm.length / CLIP_RATE;
      return { made: true, filesSeconds, source: said.facts, seconds: state.refSeconds };
    }),

    /** The PocketTTS preparation run: the clip in, the voice file out (kept in the page for `speak`). */
    prepare: guarded(async ({ modelId }) => {
      if (!state.ref) throw new Error("no reference clip");
      const entry = entryOf(modelId);
      const { files, filesSeconds } = await modelFiles(entry);
      const args = ["--task", "clon", "--family", "pocket_tts", "--model", "/model.gguf", "--backend", "webgpu", "--threads", "1",
        "--voice-ref", "/ref.wav", "--voice-state-out", "/voice.safetensors"];
      const started = performance.now();
      const done = await runEngineSingle({
        engineUrl: engineUrlFor(entry), env: entry.env,
        files: [...files, { mount: "/ref.wav", blob: new Blob([state.ref]) }],
        args, collect: ["/voice.safetensors"],
      });
      const runSeconds = since(started);
      const file = done.files.find((f) => f.path === "/voice.safetensors");
      if (!file) throw new Error("the run gave no /voice.safetensors");
      state.voices[modelId] = file.bytes;
      return { filesSeconds, runSeconds, bytes: file.bytes.length, args };
    }),

    /**
     * A batch run with the entry's default voice args; `ownVoice` swaps the built-in voice file for the prepared one,
     * `ref` mounts the clip at /ref.wav, `extra` is added to the args.
     */
    speak: guarded(async ({ modelId, language, lines, ownVoice = false, ref = false, extra = [] }) => {
      const entry = entryOf(modelId);
      const { files, filesSeconds } = await modelFiles(entry);
      const mounts = [...files];
      let args = engineArgs(entry, { language, voice: defaultVoice(entry, language) });
      if (ownVoice) {
        const voice = state.voices[modelId];
        if (!voice) throw new Error(`no prepared voice for ${modelId}`);
        mounts.push({ mount: "/voice.safetensors", blob: new Blob([voice]) });
        args = args.map((a) => (a.startsWith("voice_embedding_file=") ? "voice_embedding_file=/voice.safetensors" : a));
      }
      if (ref) {
        if (!state.ref) throw new Error("no reference clip");
        mounts.push({ mount: "/ref.wav", blob: new Blob([state.ref]) });
      }
      args = [...args, ...extra];
      const { facts } = await batch(entry, { files: mounts, args, lines });
      return { filesSeconds, ...facts, args };
    }),
  };
}

const s = (seconds) => `${seconds.toFixed(1)} s`;

/** Calls a tool of window.__stage4; an engine failure logs the engine's last lines and fails the check. */
async function call(ctx, tool, options) {
  await closeIntro(ctx.page);
  await ctx.page.eval(`(${installTools})()`);
  const answer = await ctx.page.eval(`window.__stage4.${tool}(${js(options)})`);
  if (answer?.error) {
    const { message, status, logTail } = answer.error;
    ctx.log(`${tool} failed: ${message} (exit status ${status ?? "none"})`);
    for (const line of logTail) ctx.log(`engine: ${line}`);
    throw new Error(`${tool} ${js(options.modelId)}: ${message}\n${logTail.slice(-8).join("\n")}`);
  }
  return answer;
}

/** Makes the reference clip, unless an earlier check of this page made it. */
async function makeClip(ctx) {
  const clip = await call(ctx, "clip", { modelId: "supertonic-3-f16", voice: "F1", text: CLIP_TEXT });
  if (clip.made) {
    ctx.log(`reference clip: Supertonic 3 F1, run ${s(clip.source.runSeconds)} (start and copy ${s(clip.source.startSeconds)}), ` +
      `${s(clip.source.audioSeconds)} at ${clip.source.sampleRate} Hz -> ${s(clip.seconds)} at 24000 Hz mono` +
      ` (model files ${s(clip.filesSeconds)})`);
  }
  ctx.assert.ok(clip.seconds >= 3 && clip.seconds <= 15, `the clip is ${clip.seconds} s`);
}

async function prepare(ctx, modelId) {
  await makeClip(ctx);
  const voice = await call(ctx, "prepare", { modelId });
  ctx.log(`${modelId} preparation run: ${s(voice.runSeconds)}, /voice.safetensors ${(voice.bytes / MIB).toFixed(2)} MiB` +
    ` (model files ${s(voice.filesSeconds)})`);
  ctx.assert.ok(voice.bytes > MIB, `the voice file has ${voice.bytes} bytes`);
}

async function speak(ctx, label, options) {
  const said = await call(ctx, "speak", options);
  ctx.log(`${label}: run ${s(said.runSeconds)} (start and copy ${s(said.startSeconds)}, work ${s(said.workSeconds)}), ` +
    `${said.lines} lines, ${s(said.audioSeconds)} of audio at ${said.sampleRate} Hz, rms ${Math.round(said.rms)}` +
    ` (model files ${s(said.filesSeconds)})`);
  ctx.log(`${label} args: ${said.args.join(" ")}`);
  ctx.assert.equal(said.lines, options.lines.length, "a line gave no audio");
  ctx.assert.ok(said.audioSeconds > 1, `the audio is ${said.audioSeconds} s long`);
  ctx.assert.ok(said.rms > SILENCE_RMS, `the audio is silent (rms ${said.rms})`);
}

export const cloneChecks = [
  {
    name: "PocketTTS prepares a voice",
    timeout: 10 * 60_000,
    run: (ctx) => prepare(ctx, "pocket-tts-en-q8"),
  },
  {
    name: "PocketTTS speaks with it",
    timeout: 5 * 60_000,
    run: (ctx) => speak(ctx, "PocketTTS English, own voice", { modelId: "pocket-tts-en-q8", language: "en", lines: ENGLISH, ownVoice: true }),
  },
  {
    name: "a French PocketTTS voice",
    timeout: 10 * 60_000,
    async run(ctx) {
      await prepare(ctx, "pocket-tts-fr-q8");
      await speak(ctx, "PocketTTS French, own voice", { modelId: "pocket-tts-fr-q8", language: "fr", lines: [FRENCH], ownVoice: true });
    },
  },
  {
    name: "OmniVoice speaks with a clip",
    timeout: 15 * 60_000,
    async run(ctx) {
      await makeClip(ctx);
      await speak(ctx, "OmniVoice, the clip", {
        modelId: "omnivoice-q8-16", language: "en", lines: ENGLISH, ref: true,
        extra: ["--voice-ref", "/ref.wav", "--request-option", `reference_text=${CLIP_TEXT}`],
      });
    },
  },
  {
    // The engine refuses a clone without the clip's words (prompt_builder.cpp:805-808 at 5c3becb).
    name: "OmniVoice needs the words of the clip",
    timeout: 15 * 60_000,
    async run(ctx) {
      await makeClip(ctx);
      const answer = await ctx.page.eval(`window.__stage4.speak(${js({
        modelId: "omnivoice-q8-16", language: "en", lines: [ENGLISH[0]], ref: true, extra: ["--voice-ref", "/ref.wav"],
      })})`);
      const said = answer?.error ? [answer.error.message, ...answer.error.logTail].join("\n") : "";
      ctx.log(answer?.error ? `the engine: ${answer.error.logTail.filter((l) => /reference_text|failed/.test(l)).join(" | ")}` : `made audio: ${js(answer)}`);
      ctx.assert.ok(answer?.error, "OmniVoice made audio from a clip without its words");
      ctx.assert.match(said, /requires reference_text when reference audio is provided/);
    },
  },
  {
    name: "OmniVoice speaks from a description",
    timeout: 15 * 60_000,
    run: (ctx) => speak(ctx, "OmniVoice, a description", {
      modelId: "omnivoice-q8-16", language: "en", lines: ENGLISH, extra: ["--instruct", DESCRIPTION],
    }),
  },
];
