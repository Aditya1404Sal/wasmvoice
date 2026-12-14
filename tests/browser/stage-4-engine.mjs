// Stage 4 browser check: the browser build of the engine speaks from a description with OmniVoice (`--instruct`).
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { closeIntro, js } from "./helpers.mjs";

const ENGLISH = ["Good evening, and welcome to tonight's story.", "It begins on a quiet island, far to the north."];
const DESCRIPTION = "female, young adult, moderate pitch";

/**
 * Runs in the page (its text is sent over CDP): one batch run with the entry's default voice args and `extra`, the
 * WAVs of all lines joined. Answers { error: { message, status, logTail } } when the engine run fails.
 */
async function speakInPage({ modelId, language, lines, extra }) {
  try {
    const [{ findModel, engineArgs, defaultVoice }, { createModelStore }, { createOpfsStorage }, { rewriteModelUrl, engineUrlFor },
      { runEngine }, { parseWav, concatPcm }] = await Promise.all([
      import("/js/catalogue/catalogue.js"), import("/js/store/model-store.js"), import("/js/store/opfs.js"),
      import("/js/config.js"), import("/js/engine/engine-client.js"), import("/js/audio/wav.js")]);
    const catalogue = await (await fetch("/catalogue.json")).json();
    const mirror = localStorage.getItem("wasmvoice.mirror") === "1";
    const store = createModelStore({ storage: await createOpfsStorage(), rewriteUrl: (url) => rewriteModelUrl(url, mirror) });
    const entry = findModel(catalogue, modelId);
    const files = await store.ensure(entry);
    const args = [...engineArgs(entry, { language, voice: defaultVoice(entry, language) }), ...extra];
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
    const pcm = concatPcm(parts, 0);
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    return {
      args, lines: parts.length, runSeconds: (performance.now() - started) / 1000,
      workSeconds: result.wallMs.reduce((total, ms) => total + ms, 0) / 1000,
      sampleRate: format?.sampleRate ?? 0,
      audioSeconds: format ? pcm.length / format.channels / format.sampleRate : 0,
      rms: pcm.length ? Math.sqrt(sum / pcm.length) : 0,
    };
  } catch (e) {
    return { error: { message: `${e?.name ?? "Error"}: ${e?.message ?? e}`, status: e?.status ?? null, logTail: e?.logTail ?? [] } };
  }
}

const s = (seconds) => `${seconds.toFixed(1)} s`;

export const engineChecks = [
  {
    name: "OmniVoice speaks from a description",
    timeout: 15 * 60_000,
    async run({ page, assert, log }) {
      await closeIntro(page);
      const options = { modelId: "omnivoice-q8-16", language: "en", lines: ENGLISH, extra: ["--instruct", DESCRIPTION] };
      const said = await page.eval(`(${speakInPage})(${js(options)})`);
      if (said?.error) {
        for (const line of said.error.logTail) log(`engine: ${line}`);
        throw new Error(`OmniVoice: ${said.error.message}\n${said.error.logTail.slice(-8).join("\n")}`);
      }
      log(`OmniVoice, a description: run ${s(said.runSeconds)} (work ${s(said.workSeconds)}), ${said.lines} lines, ` +
        `${s(said.audioSeconds)} of audio at ${said.sampleRate} Hz, rms ${Math.round(said.rms)}`);
      log(`args: ${said.args.join(" ")}`);
      assert.equal(said.lines, ENGLISH.length, "a line gave no audio");
      assert.ok(said.audioSeconds > 1, `the audio is ${said.audioSeconds} s long`);
      assert.ok(said.rms > SILENCE_RMS, `the audio is silent (rms ${said.rms})`);
    },
  },
];
