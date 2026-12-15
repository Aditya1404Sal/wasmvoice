// Stage 3: every model of the catalogue makes audio in each language it speaks, with that language's default voice.
// Each pair goes through the page the way a person does: paste the sample, choose the language, choose the model in
// "Choose a voice", Make the audio, then read the WAV of the narration.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseWav } from "../../site/js/audio/wav.js";
import { defaultVoice } from "../../site/js/catalogue/catalogue.js";
import { sampleFor } from "../../site/js/text/samples.js";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { READY, js, openTextTool, sleep, waitForEnd, watchStatus } from "./helpers.mjs";
import { PANE, card, pickVoice } from "./stage-3-voices.mjs";

const catalogue = JSON.parse(await readFile(new URL("../../site/catalogue.json", import.meta.url), "utf8"));
/** OmniVoice speaks 648 languages; the check covers the three that the spec names. */
const OMNIVOICE_CHECKED = ["en", "fr", "zh"];

/** @returns {{ entry: any, language: string, voice: string }[]} */
function pairs() {
  return catalogue.models.flatMap((entry) =>
    (entry.family === "omnivoice" ? OMNIVOICE_CHECKED : Object.keys(entry.languages))
      .map((language) => ({ entry, language, voice: defaultVoice(entry, language) })));
}

async function speak({ page, site, tmp, audioFacts }, { entry, language, voice }) {
  await openTextTool(page, site);
  await page.fill("#text", sampleFor(language));
  // The language guess runs 500 ms after the text changes; choosing a language by hand ends it.
  await sleep(1500);
  await page.choose("#language", language);
  await page.click("#change-voice");
  await page.waitFor(`document.getElementById("voice-pane").hidden === false && !!document.querySelector(${js(card(PANE, entry.id))})`,
    { timeout: 10_000, what: `the ${entry.name} card for ${language}` });
  await pickVoice(page, PANE, entry.id, voice);
  await page.click("#voice-primary");
  const shown = await page.eval(`document.getElementById("voice").value`);
  if (shown !== voice) throw new Error(`the voice select shows ${shown}, expected ${voice}`);

  await watchStatus(page);
  await page.click("#make");
  const end = await waitForEnd(page, 600_000);
  if (end.text !== READY) throw new Error(`the status says ${js(end.text)}; details: ${end.details}`);
  const { path } = await page.download(() => page.click("#download-wav"));
  const { sampleRate, channels, pcm } = parseWav(new Uint8Array(await readFile(path)));
  const seconds = pcm.length / channels / sampleRate;
  const { rms } = await audioFacts(path);
  if (seconds < 0.5) throw new Error(`the audio is ${seconds.toFixed(2)} s long`);
  if (!(rms > SILENCE_RMS)) throw new Error(`the audio is silent (rms ${Math.round(rms)})`);
  return { seconds, rms, sampleRate };
}

export const checks = [
  {
    name: "every model and language makes audio",
    timeout: 120 * 60_000,
    async run(ctx) {
      const failed = [];
      const all = pairs();
      for (const [i, pair] of all.entries()) {
        const label = `${pair.entry.name} ${pair.language} ${pair.voice}`;
        const started = Date.now();
        try {
          const facts = await speak(ctx, pair);
          ctx.log(`PASS ${label}: ${((Date.now() - started) / 1000).toFixed(1)} s (${facts.seconds.toFixed(1)} s of audio, ${facts.sampleRate} Hz, rms ${Math.round(facts.rms)}) [${i + 1}/${all.length}]`);
        } catch (e) {
          const text = (await ctx.page.text("#status").catch(() => "")) + " | " + (await ctx.page.text("#details-text").catch(() => ""));
          ctx.log(`FAIL ${label}: ${String(e?.message ?? e).split("\n")[0]} [status: ${text.slice(0, 600)}] [${i + 1}/${all.length}]`);
          failed.push(`${pair.entry.id} ${pair.language}`);
        }
      }
      ctx.assert.deepEqual(failed, [], `${failed.length} of ${all.length} pairs failed`);
    },
  },
];
