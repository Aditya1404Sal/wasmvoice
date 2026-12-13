// Stage 4 browser checks of "Add your voice" (site/js/ui/own-voice-form.js, voice-pane.js), acceptance item 9: the
// consent tick, a recorded voice that PocketTTS speaks with, a described voice that OmniVoice speaks with, and the
// models that cannot use a person's voice. The microphone is Chrome's fake one.
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { encodeWav } from "../../site/js/audio/wav.js";
import { READ_ALOUD } from "../../site/js/text/samples.js";
import { tmpFile } from "./book-helpers.mjs";
import { READY, js, openTextTool, sleep, waitForEnd, watchStatus } from "./helpers.mjs";
import { row, storedChoice, visible } from "./stage-3-voices.mjs";
import { setMicrophone } from "./stage-4-clip.mjs";

const POCKET = "pocket-tts-en-q8";
const OMNI = "omnivoice-q8-16";
const SUPERTONIC = "supertonic-3-f16";
const KOKORO = "kokoro-82m-q8";
const CONSENT = "This is my own voice, or I have the permission of the speaker.";
const NO_OWN = "This model cannot use your own voice.";
const RECORD = "Record 15 seconds";
const TWO_SENTENCES = "Good evening, and welcome to tonight's story. It begins on a quiet island, far to the north.";
const ONE_SENTENCE = "The old ferry left the harbour just before the storm came in.";
// OmniVoice takes only its own words in a description: "elderly", not "older" (prompt_builder.cpp, instruct_en_to_zh).
const DESCRIPTION = "male, elderly, low pitch";

/** Opens Choose a voice for an English text and waits for its rows. */
async function openPane(page) {
  await page.choose("#language", "en");
  await page.click("#change-voice");
  await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-row").length > 0`,
    { timeout: 10_000, what: "the rows of Choose a voice" });
}

/** Clicks a row's button (`.voice-add` or `.voice-describe`) and waits for the form. */
async function openForm(page, model, button) {
  await page.click(`${row(model)} ${button}`);
  await page.waitFor(`${visible("own-voice")} && document.getElementById("voice-pane").hidden`, { timeout: 5_000, what: "the form" });
}

const saveDisabled = (page) => page.eval(`document.getElementById("own-save").disabled`);

/** Records for about `seconds` with #own-record (a second click stops) and answers the clip line once it is done. */
async function record(page, seconds) {
  await page.click("#own-record");
  if ((await page.text("#own-record")) !== "Stop") throw new Error("the button does not say Stop while it records");
  await sleep(seconds * 1000);
  await page.click("#own-record");
  return page.waitFor(`(() => {
    const button = document.getElementById("own-record");
    return !button.disabled && button.textContent === ${js(RECORD)} && document.getElementById("own-clip-status").textContent;
  })()`, { timeout: 20_000, what: "the end of the recording" });
}

/** Saves the open form and waits for the pane; answers the select of the row with its value and selected label. */
async function saveAndBack(page, model) {
  await page.click("#own-save");
  await page.waitFor(`${visible("voice-pane")} && document.getElementById("own-voice").hidden &&
    document.querySelector(${js(`${row(model)} .voice-voice`)})?.value.startsWith("own:")`, { timeout: 10_000, what: "the pane with the new voice" });
  return page.eval(`(() => {
    const select = document.querySelector(${js(`${row(model)} .voice-voice`)});
    const option = select.selectedOptions[0];
    return { value: select.value, label: option.textContent, group: option.parentElement.label ?? null };
  })()`);
}

/** The own voices that a row's select lists, by label. */
const ownLabels = (page, model) => page.eval(`[...document.querySelectorAll(${js(`${row(model)} .voice-voice optgroup option`)})].map((o) => o.textContent)`);

/** The narration of `text` from the shelf, with the loudness of its WAV. */
const narrationOf = (page, text) => page.eval(`(async () => {
  const [{ createShelf }, { createOpfsStorage }, { parseWav }] = await Promise.all([
    import("/js/store/shelf.js"), import("/js/store/opfs.js"), import("/js/audio/wav.js")]);
  const shelf = createShelf(await createOpfsStorage());
  const item = (await shelf.list()).find((i) => i.kind === "narration" && i.text === ${js(text)});
  if (!item) return null;
  const { sampleRate, pcm } = parseWav(new Uint8Array(await (await shelf.readFile(item.id, "audio.wav")).arrayBuffer()));
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
  return { modelId: item.modelId, voice: item.voice, state: item.state, seconds: pcm.length / sampleRate, rms: pcm.length ? Math.sqrt(sum / pcm.length) : 0 };
})()`);

/** Makes a narration of `text` with the Text tool's voice; answers the statuses it showed, without the download lines. */
async function narrate(page, text, timeout, assert) {
  await page.fill("#text", text);
  await watchStatus(page);
  await page.click("#make");
  const end = await waitForEnd(page, timeout);
  assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
  return end.seen.filter((line) => line && !line.startsWith("Getting the voice model"));
}

/** A 24000 Hz mono WAV of a 440 Hz tone (amplitude 0 is silence). */
function toneWav(seconds, amplitude) {
  const pcm = Int16Array.from({ length: Math.round(seconds * 24000) }, (_, i) => Math.round(Math.sin(i * 2 * Math.PI * 440 / 24000) * amplitude * 32767));
  return encodeWav({ sampleRate: 24000, channels: 1, pcm });
}

export const formChecks = [
  {
    name: "without the tick the save button stays off",
    timeout: 120_000,
    async run(ctx) {
      const { page, site, assert, log } = ctx;
      await setMicrophone(ctx, "granted");
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, POCKET, ".voice-add");
      assert.equal(await page.text("#own-title"), "Add your voice");
      assert.equal(await page.text("#own-read"), READ_ALOUD.en);
      assert.equal(await page.text("label.own-consent"), CONSENT);
      assert.equal(await page.eval(`document.getElementById("own-name").value`), "My voice");
      assert.equal(await page.eval(`document.getElementById("own-consent").checked`), false);
      assert.equal(await saveDisabled(page), true, "Save works before a clip");
      const line = await record(page, 4);
      log(`after about 4 s: ${js(line)}`);
      assert.match(line, /^Your clip is ready: [3-5] seconds\.$/);
      assert.equal(await page.eval(visible("own-transcript-line")), false, "a recorded clip asks for its words");
      assert.equal(await saveDisabled(page), true, "Save works without the tick");
      await page.click("#own-consent");
      assert.equal(await saveDisabled(page), false, "Save does not work with the clip and the tick");
      await page.click("#own-consent");
      assert.equal(await saveDisabled(page), true, "Save works after the tick is taken away");
      await page.click("#own-cancel");
      assert.equal(await page.eval(visible("voice-pane")), true, "Cancel does not go back to the pane");
      assert.deepEqual(await ownLabels(page, POCKET), [], "Cancel saved a voice");
      await page.click("#voice-close");
    },
  },
  {
    name: "a recorded voice speaks with PocketTTS",
    timeout: 6 * 60_000,
    async run(ctx) {
      const { page, site, assert, log } = ctx;
      await setMicrophone(ctx, "granted");
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, POCKET, ".voice-add");
      log(`the clip: ${await record(page, 5)}`);
      await page.fill("#own-name", "Test voice");
      await page.click("#own-consent");
      const chosen = await saveAndBack(page, POCKET);
      log(`the PocketTTS row: ${js(chosen)}`);
      assert.deepEqual({ label: chosen.label, group: chosen.group }, { label: "Test voice", group: "Your voices" });
      assert.deepEqual(await ownLabels(page, OMNI), ["Test voice"], "OmniVoice does not list the clip voice");

      await page.click(`${row(POCKET)} .voice-use`);
      assert.equal(await page.eval(visible("text-pane")), true, "the pane did not close");
      assert.match(await page.text("#licence"), /^Voice model: PocketTTS /);
      assert.equal(await page.eval(`document.getElementById("voice").value`), chosen.value);
      assert.equal(await page.eval(`document.getElementById("voice").selectedOptions[0].textContent`), "Test voice");
      assert.deepEqual(await storedChoice(page, "text"), { modelId: POCKET, voice: chosen.value });

      const seen = await narrate(page, TWO_SENTENCES, 5 * 60_000, assert);
      log(`statuses: ${seen.join(" | ")}`);
      assert.ok(seen.includes("Preparing your voice."), "the voice file was not prepared in the job");
      const item = await narrationOf(page, TWO_SENTENCES);
      log(`the narration: ${item?.modelId} ${item?.voice}, ${item?.seconds.toFixed(1)} s, rms ${Math.round(item?.rms ?? 0)}`);
      assert.equal(item?.modelId, POCKET);
      assert.equal(item.voice, chosen.value);
      assert.ok(item.seconds > 1, `the audio is ${item.seconds} s long`);
      assert.ok(item.rms > SILENCE_RMS, `the audio is silent (rms ${item.rms})`);
      const prepared = await page.eval(`(async () => {
        const [{ createVoiceStore }, { createOpfsStorage }] = await Promise.all([import("/js/voices/voice-store.js"), import("/js/store/opfs.js")]);
        return createVoiceStore({ storage: await createOpfsStorage() }).hasState(${js(chosen.value.slice(4))}, ${js(POCKET)});
      })()`);
      assert.equal(prepared, true, "no PocketTTS voice file was kept");
    },
  },
  {
    name: "a described voice speaks with OmniVoice",
    timeout: 10 * 60_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, OMNI, ".voice-describe");
      assert.equal(await page.text("#own-title"), "Describe a voice");
      assert.equal(await page.eval(visible("own-clip")), false, "the description form asks for a clip");
      assert.equal(await page.eval(`document.getElementById("own-description").placeholder`), "For example: female, young adult, moderate pitch");
      await page.fill("#own-description", DESCRIPTION);
      await page.fill("#own-name", "Low voice");
      assert.equal(await saveDisabled(page), true, "Save works without the tick");
      await page.click("#own-consent");
      assert.equal(await saveDisabled(page), false, "Save does not work with the description and the tick");
      const chosen = await saveAndBack(page, OMNI);
      log(`the OmniVoice row: ${js(chosen)}`);
      assert.deepEqual({ label: chosen.label, group: chosen.group }, { label: "Low voice", group: "Your voices" });
      assert.ok(!(await ownLabels(page, POCKET)).includes("Low voice"), "PocketTTS lists a description voice");

      await page.click(`${row(OMNI)} .voice-use`);
      assert.equal(await page.eval(`document.getElementById("voice").value`), chosen.value);
      const seen = await narrate(page, ONE_SENTENCE, 9 * 60_000, assert);
      log(`statuses: ${seen.join(" | ")}`);
      const item = await narrationOf(page, ONE_SENTENCE);
      log(`the narration: ${item?.modelId} ${item?.voice}, ${item?.seconds.toFixed(1)} s, rms ${Math.round(item?.rms ?? 0)}`);
      assert.equal(item?.modelId, OMNI);
      assert.equal(item.voice, chosen.value);
      assert.ok(item.rms > SILENCE_RMS, `the audio is silent (rms ${item.rms})`);
    },
  },
  {
    name: "Supertonic cannot use your own voice",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await openTextTool(page, site);
      await openPane(page);
      for (const model of [SUPERTONIC, KOKORO]) {
        const r = await page.eval(`(() => {
          const li = document.querySelector(${js(row(model))});
          return { text: li.querySelector(".voice-no-own")?.textContent ?? "", add: !!li.querySelector(".voice-add"),
            describe: !!li.querySelector(".voice-describe"), own: li.querySelectorAll("optgroup").length };
        })()`);
        assert.deepEqual(r, { text: NO_OWN, add: false, describe: false, own: 0 }, model);
      }
      assert.equal(await page.eval(`!!document.querySelector(${js(`${row(POCKET)} .voice-add`)})`), true);
      assert.equal(await page.eval(`!!document.querySelector(${js(`${row(POCKET)} .voice-describe`)})`), false);
      assert.equal(await page.eval(`document.querySelectorAll(${js(`${row(OMNI)} .voice-add, ${row(OMNI)} .voice-describe`)}).length`), 2);
      await page.click("#voice-close");
    },
  },
  {
    name: "a dropped clip, and the plain messages",
    timeout: 60_000,
    async run(ctx) {
      const { page, site, tmp, assert, log } = ctx;
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, POCKET, ".voice-add");
      const line = () => page.waitFor(`(() => {
        const text = document.getElementById("own-clip-status").textContent;
        return text && text !== "Reading the clip." && !text.startsWith("Recording.") ? text : "";
      })()`, { timeout: 15_000, what: "the clip line" });

      await setMicrophone(ctx, "denied");
      try {
        await page.click("#own-record");
        assert.equal(await line(), "The page cannot use the microphone. You can drop a clip instead.");
      } finally {
        await setMicrophone(ctx, "granted");
      }
      const files = [
        ["notes.wav", new TextEncoder().encode("This is not audio, only a few words of plain text."), "This file is not audio the browser can read."],
        ["short.wav", toneWav(2, 0.3), "The clip is too short. Record at least 3 seconds."],
        ["silent.wav", toneWav(5, 0), "The clip is silent."],
        ["tone.wav", toneWav(5, 0.3), "Your clip is ready: 5 seconds."],
      ];
      for (const [name, bytes, expected] of files) {
        await page.eval(`document.getElementById("own-clip-status").textContent = ""`);
        await page.setFiles("#own-file", [await tmpFile(tmp, name, bytes)]);
        const said = await line();
        log(`${name}: ${said}`);
        assert.equal(said, expected, name);
      }
      assert.equal(await page.eval(visible("own-transcript-line")), true, "a dropped clip does not ask for its words");
      await page.click("#own-consent");
      assert.equal(await saveDisabled(page), false);
      await page.click("#own-cancel");
      await page.click("#voice-close");
    },
  },
];
