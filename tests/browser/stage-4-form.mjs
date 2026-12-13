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

export const POCKET = "pocket-tts-en-q8";
export const OMNI = "omnivoice-q8-16";
const SUPERTONIC = "supertonic-3-f16";
const KOKORO = "kokoro-82m-q8";
const CONSENT = "This is my own voice, or I have the permission of the speaker.";
const NO_OWN = "This model cannot use your own voice.";
const RECORD = "Record 15 seconds";
const TWO_SENTENCES = "Good evening, and welcome to tonight's story. It begins on a quiet island, far to the north.";
const ONE_SENTENCE = "The old ferry left the harbour just before the storm came in.";
const NEEDS_WORDS = "OmniVoice needs the words of the clip. Read the whole text before you stop, or type what the clip says.";
export const NEEDS_TYPED = "OmniVoice needs the words of the clip. Type what the clip says.";
const SHORTER = "This clip is shorter than the text, so only PocketTTS can use it.";
const WAITING = "Waiting for the microphone. Allow it if the browser asks.";

/** Opens Choose a voice for an English text and waits for its rows. */
export async function openPane(page) {
  await page.choose("#language", "en");
  await page.click("#change-voice");
  await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-row").length > 0`,
    { timeout: 10_000, what: "the rows of Choose a voice" });
}

/** Clicks a row's button (`.voice-add` or `.voice-describe`) and waits for the form. */
export async function openForm(page, model, button) {
  await page.click(`${row(model)} ${button}`);
  await page.waitFor(`${visible("own-voice")} && document.getElementById("voice-pane").hidden`, { timeout: 5_000, what: "the form" });
}

const saveDisabled = (page) => page.eval(`document.getElementById("own-save").disabled`);

/** Records for about `seconds` with #own-record (a second click stops) and answers the clip line once it is done. */
export async function record(page, seconds) {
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
export async function saveAndBack(page, model) {
  await page.click("#own-save");
  await page.waitFor(`${visible("voice-pane")} && document.getElementById("own-voice").hidden &&
    document.querySelector(${js(`${row(model)} .voice-voice`)})?.value.startsWith("own:")`, { timeout: 10_000, what: "the pane with the new voice" });
  return page.eval(`(() => {
    const select = document.querySelector(${js(`${row(model)} .voice-voice`)});
    const option = select.selectedOptions[0];
    return { value: select.value, label: option.textContent, group: option.parentElement.label ?? null };
  })()`);
}

/** A voice of the voice store (its meta) by the option id "own:<id>", and whether PocketTTS's voice file is kept. */
const storedVoice = (page, optionId) => page.eval(`(async () => {
  const [{ createVoiceStore }, { createOpfsStorage }] = await Promise.all([import("/js/voices/voice-store.js"), import("/js/store/opfs.js")]);
  const voices = createVoiceStore({ storage: await createOpfsStorage() });
  const id = ${js(optionId.slice("own:".length))};
  return { ...(await voices.get(id)), prepared: await voices.hasState(id, ${js(POCKET)}) };
})()`);

const wordsNote = (page) => page.text("#own-words");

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
export function toneWav(seconds, amplitude) {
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
      // About 4 s cannot hold the 26 words of the text: PocketTTS only, unless the person types the words.
      assert.equal(await wordsNote(page), SHORTER);
      assert.equal(await page.eval(visible("own-transcript-line")), true, "a short recording does not offer the words field");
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
      // The 5 s recording does not hold the whole text: no words, so OmniVoice cannot use it.
      assert.ok(!(await ownLabels(page, OMNI)).includes("Test voice"), "OmniVoice lists a clip voice without its words");
      assert.equal((await storedVoice(page, chosen.value)).transcript, undefined, "a short recording kept the whole text");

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
      assert.equal((await storedVoice(page, chosen.value)).prepared, true, "no PocketTTS voice file was kept");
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
      assert.equal(await page.text("#own-description"), "female, young adult, moderate pitch");
      // The selects offer only OmniVoice's own words (voices/description.js); the engine refuses others, such as "older".
      await page.choose("#own-gender", "male");
      await page.choose("#own-age", "elderly");
      await page.choose("#own-pitch", "low pitch");
      assert.equal(await page.text("#own-description"), "male, elderly, low pitch");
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
      assert.equal((await storedVoice(page, chosen.value)).description, "male, elderly, low pitch");
    },
  },
  {
    name: "OmniVoice needs the words of a dropped clip",
    timeout: 10 * 60_000,
    async run({ page, site, tmp, assert, log }) {
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, OMNI, ".voice-add");
      await page.setFiles("#own-file", [await tmpFile(tmp, "tone.wav", toneWav(5, 0.3))]);
      await page.waitFor(`document.getElementById("own-clip-status").textContent === "Your clip is ready: 5 seconds."`, { timeout: 15_000, what: "the clip" });
      // A dropped clip was not read from the page: the sentence asks only for its words.
      assert.equal(await wordsNote(page), NEEDS_TYPED);
      assert.equal(await page.eval(visible("own-transcript-optional")), false, "the words are called optional for OmniVoice");
      await page.click("#own-consent");
      assert.equal(await saveDisabled(page), true, "Save works without the words");
      const words = "A clear tone for the test of the page.";
      await page.fill("#own-transcript", words);
      assert.equal(await wordsNote(page), "");
      assert.equal(await saveDisabled(page), false, "Save does not work with the words and the tick");
      await page.fill("#own-name", "Clip voice");
      const chosen = await saveAndBack(page, OMNI);
      log(`the OmniVoice row: ${js(chosen)}`);
      assert.equal(chosen.label, "Clip voice");
      assert.equal((await storedVoice(page, chosen.value)).transcript, words);

      await page.click(`${row(OMNI)} .voice-use`);
      const seen = await narrate(page, ONE_SENTENCE, 9 * 60_000, assert);
      log(`statuses: ${seen.join(" | ")}`);
      const item = await narrationOf(page, ONE_SENTENCE);
      log(`the narration: ${item?.modelId} ${item?.voice}, ${item?.seconds.toFixed(1)} s, rms ${Math.round(item?.rms ?? 0)}`);
      assert.equal(item?.voice, chosen.value);
      assert.ok(item.rms > SILENCE_RMS, `the audio is silent (rms ${item.rms})`);
    },
  },
  {
    name: "the countdown starts with the recording",
    timeout: 60_000,
    async run(ctx) {
      const { page, site, assert, log } = ctx;
      await setMicrophone(ctx, "granted");
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, POCKET, ".voice-add");
      // Each text of the clip line in order, and the moment the recorder starts: a spy that calls the real start().
      await page.eval(`(() => {
        const seen = window.__clipSeen = [];
        const take = window.__clipTake = (records) => { for (const r of records) for (const n of r.addedNodes) seen.push(n.textContent); };
        window.__clipObserver = new MutationObserver(take);
        window.__clipObserver.observe(document.getElementById("own-clip-status"), { childList: true });
        const start = window.__realStart = MediaRecorder.prototype.start;
        MediaRecorder.prototype.start = function (...args) {
          take(window.__clipObserver.takeRecords());
          seen.push("<the recorder starts>");
          return start.apply(this, args);
        };
      })()`);
      let seen;
      try {
        log(`the clip: ${await record(page, 4)}`);
      } finally {
        seen = await page.eval(`(() => {
          window.__clipTake(window.__clipObserver.takeRecords());
          window.__clipObserver.disconnect();
          MediaRecorder.prototype.start = window.__realStart;
          return window.__clipSeen;
        })()`);
      }
      log(`the clip line: ${seen.join(" | ")}`);
      assert.equal(seen[0], WAITING, "the first line after Record is not the wait for the microphone");
      const started = seen.indexOf("<the recorder starts>");
      const counting = seen.findIndex((line) => line.startsWith("Recording."));
      assert.ok(started > 0 && counting > started, "the countdown showed before the recorder started");
      await page.click("#own-cancel");
      await page.click("#voice-close");
    },
  },
  {
    name: "a recording of the whole text keeps its words",
    timeout: 120_000,
    async run(ctx) {
      const { page, site, assert, log } = ctx;
      await setMicrophone(ctx, "granted");
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, OMNI, ".voice-add");
      await page.click("#own-consent");
      log(`a stop at 4 s: ${await record(page, 4)}`);
      assert.equal(await wordsNote(page), NEEDS_WORDS);
      assert.equal(await saveDisabled(page), true, "Save works for OmniVoice with a clip shorter than the text");
      // 26 words need at least 26 / 3 seconds (WORDS_PER_SECOND).
      log(`a stop at 10 s: ${await record(page, 10)}`);
      assert.equal(await wordsNote(page), "");
      assert.equal(await page.eval(visible("own-transcript-line")), false, "a recording of the whole text asks for its words");
      assert.equal(await saveDisabled(page), false, "Save does not work with a recording of the whole text");
      await page.fill("#own-name", "Read voice");
      const chosen = await saveAndBack(page, OMNI);
      assert.equal(chosen.label, "Read voice");
      assert.equal((await storedVoice(page, chosen.value)).transcript, READ_ALOUD.en);
      assert.ok((await ownLabels(page, POCKET)).includes("Read voice"), "PocketTTS does not list the clip voice");
      await page.click("#voice-close");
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
        return text && text !== "Reading the clip." && text !== ${js(WAITING)} && !text.startsWith("Recording.") ? text : "";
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
