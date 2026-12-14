// Engine checks: every run's worker gives its memory back, so a long book keeps converting, and a run of each
// engine family ends. A book of a few hundred chunks makes dozens of runs, each in a new engine worker.
// Then the engine failures as the page shows them (engine-failures.mjs).
import { closeIntro } from "./helpers.mjs";
import { failureChecks } from "./engine-failures.mjs";

const RUNS = 60;
const LINES = ["The server answered in time.", "Libraries"];
const RUN_LIMIT_MS = 120_000;

/** Runs in the page: puts window.__engineRuns(modelId, voice, runs, lines, limitMs) on the page, once. */
async function installRunner() {
  if (window.__engineRuns) return;
  const [{ findModel, engineArgs }, { createModelStore }, { createOpfsStorage }, { rewriteModelUrl, engineUrlFor },
    { runEngine }] = await Promise.all([
    import("/js/catalogue/catalogue.js"), import("/js/store/model-store.js"), import("/js/store/opfs.js"),
    import("/js/config.js"), import("/js/engine/engine-client.js")]);
  const catalogue = await (await fetch("/catalogue.json")).json();
  const mirror = localStorage.getItem("wasmvoice.mirror") === "1";
  const store = createModelStore({ storage: await createOpfsStorage(), rewriteUrl: (url) => rewriteModelUrl(url, mirror) });
  const filesOf = {};
  // The number of the first run that fails or does not end in time, with its message, or failedAt null.
  window.__engineRuns = async (modelId, voice, runs, lines, limitMs) => {
    const entry = findModel(catalogue, modelId);
    filesOf[modelId] ??= await store.ensure(entry, { voice });
    const args = engineArgs(entry, { language: "en", voice });
    for (let run = 1; run <= runs; run++) {
      let delivered = 0;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), limitMs);
      try {
        await runEngine({
          engineUrl: engineUrlFor(entry), files: filesOf[modelId], env: entry.env ?? {}, args, lines, signal: controller.signal,
          onLine: () => { delivered++; },
        });
      } catch (e) {
        const message = controller.signal.aborted ? `no end within ${limitMs / 1000} s` : String(e?.message ?? e);
        return { failedAt: run, message, logTail: (e?.logTail ?? []).slice(-5) };
      } finally {
        clearTimeout(timer);
      }
      if (delivered !== lines.length) return { failedAt: run, message: `${delivered} of ${lines.length} lines` };
    }
    return { failedAt: null };
  };
}

/** Runs `runs` engine runs of one model in the page and asserts that all of them end with all their lines. */
async function runsOf({ page, assert, log }, modelId, voice, runs) {
  await closeIntro(page);
  await page.eval(`(${installRunner})()`);
  const result = await page.eval(`window.__engineRuns(${JSON.stringify(modelId)}, ${JSON.stringify(voice)}, ${runs}, ${JSON.stringify(LINES)}, ${RUN_LIMIT_MS})`);
  if (result.failedAt !== null) log(`${modelId}: run ${result.failedAt} failed: ${result.message} ${JSON.stringify(result.logTail ?? [])}`);
  assert.equal(result.failedAt, null, `every one of ${runs} ${modelId} runs gives all its lines`);
}

export const checks = [
  {
    name: `${RUNS} engine runs in a row`,
    timeout: 10 * 60_000,
    run: (ctx) => runsOf(ctx, "supertonic-3-f16", "M1", RUNS),
  },
  {
    name: "a Kokoro run ends",
    timeout: 5 * 60_000,
    run: (ctx) => runsOf(ctx, "kokoro-82m-q8", "af_heart", 2),
  },
  {
    name: "a PocketTTS run ends",
    timeout: 5 * 60_000,
    run: (ctx) => runsOf(ctx, "pocket-tts-en-q8", "alba", 2),
  },
  {
    name: "an OmniVoice run ends",
    timeout: 8 * 60_000,
    run: (ctx) => runsOf(ctx, "omnivoice-q8-16", "auto", 2),
  },
  ...failureChecks,
];
