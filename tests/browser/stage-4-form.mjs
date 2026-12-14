// Stage 4 browser checks of "Describe a voice" (site/js/ui/own-voice-form.js, voice-pane.js): the pane offers only a
// description, only OmniVoice takes a described voice, and an audio file dropped on the page is not a voice.
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { encodeWav } from "../../site/js/audio/wav.js";
import { bookRows } from "./book-helpers.mjs";
import { READY, js, openTextTool, waitForEnd, watchStatus } from "./helpers.mjs";
import { row, visible } from "./stage-3-voices.mjs";

export const POCKET = "pocket-tts-en-q8";
export const OMNI = "omnivoice-q8-16";
const SUPERTONIC = "supertonic-3-f16";
const KOKORO = "kokoro-82m-q8";
const NO_DESCRIBED = "This model cannot use a described voice.";
const ONE_SENTENCE = "The old ferry left the harbour just before the storm came in.";
/** The parts of a voice made from a recording or a file: none is on the page. */
const CLONE_PARTS = ["own-record", "own-drop", "own-file", "own-consent", "own-transcript", "own-clip", "own-read", "own-choose"];
const DESCRIBE_LISTS = ["own-gender", "own-age", "own-pitch", "own-style", "own-accent"];

/** Opens Choose a voice for an English text and waits for its rows. */
export async function openPane(page) {
  await page.choose("#language", "en");
  await page.click("#change-voice");
  await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-row").length > 0`,
    { timeout: 10_000, what: "the rows of Choose a voice" });
}

/** Clicks the row's "Describe a voice" and waits for the form. */
export async function openForm(page, model) {
  await page.click(`${row(model)} .voice-describe`);
  await page.waitFor(`${visible("own-voice")} && document.getElementById("voice-pane").hidden`, { timeout: 5_000, what: "the form" });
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

/** A voice of the voice store (its meta) by the option id "own:<id>". */
const storedVoice = (page, optionId) => page.eval(`(async () => {
  const [{ createVoiceStore }, { createOpfsStorage }] = await Promise.all([import("/js/voices/voice-store.js"), import("/js/store/opfs.js")]);
  return createVoiceStore({ storage: await createOpfsStorage() }).get(${js(optionId.slice("own:".length))});
})()`);

/** The own voices that a row's select lists, by label. */
export const ownLabels = (page, model) =>
  page.eval(`[...document.querySelectorAll(${js(`${row(model)} .voice-voice optgroup option`)})].map((o) => o.textContent)`);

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

/** A 24000 Hz mono WAV of a 440 Hz tone. */
const toneWav = (seconds) => encodeWav({ sampleRate: 24000, channels: 1,
  pcm: Int16Array.from({ length: Math.round(seconds * 24000) }, (_, i) => Math.round(Math.sin(i * 2 * Math.PI * 440 / 24000) * 0.3 * 32767)) });

/** Page code: drops one file on the element; answers whether the page took the drop (the browser does not open the file). */
const dropFile = (selector, { name, type, bytes }) => `(() => {
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(${js(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0))], ${js(name)}, { type: ${js(type)} }));
  const target = document.querySelector(${js(selector)});
  target.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }));
  const drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
  target.dispatchEvent(drop);
  return drop.defaultPrevented;
})()`;

export const formChecks = [
  {
    name: "the voice pane offers only a description",
    timeout: 10 * 60_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await openPane(page);
      const before = await ownLabels(page, OMNI);
      await openForm(page, OMNI);
      assert.equal(await page.text("#own-title"), "Describe a voice");
      assert.deepEqual(await page.eval(`${js(CLONE_PARTS)}.filter((id) => document.getElementById(id))`), [],
        "a part of a voice from a recording or a file is on the page");
      assert.equal(await page.eval(`document.querySelectorAll("#own-voice input[type=file], #own-voice input[type=checkbox], #own-voice textarea").length`), 0,
        "the form has a file input, a tick or a words field");
      assert.deepEqual(await page.eval(`${js(DESCRIBE_LISTS)}.map((id) => document.getElementById(id)?.checkVisibility() === true)`),
        DESCRIBE_LISTS.map(() => true), "a list of the description is not visible");
      assert.equal(await page.text("#own-description"), "female, young adult, moderate pitch");
      assert.equal(await page.eval(`document.getElementById("own-name").value`), "My voice");
      assert.equal(await page.eval(`document.getElementById("own-save").disabled`), false, "Save does not work with the first choices");
      await page.click("#own-cancel");
      assert.equal(await page.eval(visible("voice-pane")), true, "Cancel does not go back to the pane");
      assert.deepEqual(await ownLabels(page, OMNI), before, "Cancel saved a voice");

      await openForm(page, OMNI);
      // The lists offer only OmniVoice's own words (voices/description.js); the engine refuses others, such as "older".
      await page.choose("#own-gender", "male");
      await page.choose("#own-age", "elderly");
      await page.choose("#own-pitch", "low pitch");
      assert.equal(await page.text("#own-description"), "male, elderly, low pitch");
      await page.fill("#own-name", "Low voice");
      const chosen = await saveAndBack(page, OMNI);
      log(`the OmniVoice row: ${js(chosen)}`);
      assert.deepEqual({ label: chosen.label, group: chosen.group }, { label: "Low voice", group: "Your voices" });
      assert.ok(!(await ownLabels(page, POCKET)).includes("Low voice"), "PocketTTS lists a described voice");
      const meta = await storedVoice(page, chosen.value);
      assert.deepEqual({ name: meta?.name, kind: meta?.kind, description: meta?.description },
        { name: "Low voice", kind: "description", description: "male, elderly, low pitch" });

      await page.click(`${row(OMNI)} .voice-use`);
      assert.equal(await page.eval(`document.getElementById("voice").value`), chosen.value);
      await page.fill("#text", ONE_SENTENCE);
      await watchStatus(page);
      await page.click("#make");
      const end = await waitForEnd(page, 9 * 60_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      const item = await narrationOf(page, ONE_SENTENCE);
      log(`the narration: ${item?.modelId} ${item?.voice}, ${item?.seconds.toFixed(1)} s, rms ${Math.round(item?.rms ?? 0)}`);
      assert.equal(item?.modelId, OMNI);
      assert.equal(item.voice, chosen.value);
      assert.ok(item.rms > SILENCE_RMS, `the audio is silent (rms ${item.rms})`);
    },
  },
  {
    name: "only OmniVoice takes a described voice",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await openTextTool(page, site);
      await openPane(page);
      const rowFacts = (model) => page.eval(`(() => {
        const li = document.querySelector(${js(row(model))});
        return { text: li.querySelector(".voice-no-own")?.textContent ?? "", add: !!li.querySelector(".voice-add"),
          describe: li.querySelectorAll(".voice-describe").length, own: li.querySelectorAll("optgroup").length };
      })()`);
      for (const model of [SUPERTONIC, KOKORO, POCKET]) {
        assert.deepEqual(await rowFacts(model), { text: NO_DESCRIBED, add: false, describe: 0, own: 0 }, model);
      }
      const omni = await rowFacts(OMNI);
      assert.deepEqual({ ...omni, own: undefined }, { text: "", add: false, describe: 1, own: undefined });
      await page.click("#voice-close");
    },
  },
  {
    name: "an audio file dropped on the page is refused like any file that is not a book",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, OMNI);
      const books = (await bookRows(page)).length;
      const took = await page.eval(dropFile("#own-title", { name: "voice.wav", type: "audio/wav", bytes: toneWav(5) }));
      assert.equal(took, true, "the browser would open the dropped file");
      await page.waitFor(`document.getElementById("book-status").textContent === "The site reads EPUB and TXT files."`,
        { timeout: 10_000, what: "the type message of the books" });
      const state = await page.eval(`({ form: ${visible("own-voice")}, books: ${visible("books-pane")} })`);
      log(js(state));
      assert.deepEqual(state, { form: false, books: true });
      assert.equal((await bookRows(page)).length, books, "the dropped file became a book");
    },
  },
];
