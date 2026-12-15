// Stage 4 browser checks of "Describe a voice" (site/js/ui/own-voice-form.js, text-tool.js): the form offers only a
// description, only OmniVoice takes a described voice, and an audio file dropped on the page is not a voice.
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { encodeWav } from "../../site/js/audio/wav.js";
import { bookRows } from "./book-helpers.mjs";
import { READY, js, openTextTool, waitForEnd, watchStatus } from "./helpers.mjs";
import { CHIP_LABEL, TEXT, cardVoices, chosenIn, pickCard, pickVoice, settled, storedChoice, visible } from "./stage-3-voices.mjs";

export const POCKET = "pocket-tts-en-q8";
export const OMNI = "omnivoice-q8-16";
const SUPERTONIC = "supertonic-3-f16";
const KOKORO = "kokoro-82m-q8";
const NO_DESCRIBED = "This model cannot use a described voice.";
const ONE_SENTENCE = "The old ferry left the harbour just before the storm came in.";
/** The parts of a voice made from a recording or a file: none is on the page. */
const CLONE_PARTS = ["own-record", "own-drop", "own-file", "own-consent", "own-transcript", "own-clip", "own-read", "own-choose"];
const DESCRIBE_LISTS = ["own-gender", "own-age", "own-pitch", "own-style", "own-accent"];

/** Shows the Text tab's chooser for English and waits for its cards. */
export async function openTextChooser(page) {
  await page.choose("#language", "en");
  await settled(page, TEXT);
}

/** Chooses the model's card in the Text tab, clicks its "Describe a voice" and waits for the form. */
export async function openForm(page, model) {
  await pickCard(page, TEXT, model);
  await page.click(`${TEXT} .voice-describe`);
  await page.waitFor(`${visible("own-voice")} && document.getElementById("text-pane").hidden`, { timeout: 5_000, what: "the form" });
}

/** Saves the open form and waits for the Text tab; answers the model's checked chip with its voice and label. */
export async function saveAndBack(page, model) {
  const checked = `${TEXT} .voice-chips[data-model=${js(model)}] .voice-chip[aria-checked="true"]`;
  await page.click("#own-save");
  await page.waitFor(`${visible("text-pane")} && document.getElementById("own-voice").hidden &&
    !document.querySelector(${js(TEXT)}).hasAttribute("aria-busy") &&
    document.querySelector(${js(checked)})?.dataset.voice.startsWith("own:")`, { timeout: 10_000, what: "the Text tab with the new voice" });
  return page.eval(`(() => {
    const chip = document.querySelector(${js(checked)});
    return { value: chip.dataset.voice, label: ${CHIP_LABEL}(chip) };
  })()`);
}

/** A voice of the voice store (its meta) by the option id "own:<id>". */
const storedVoice = (page, optionId) => page.eval(`(async () => {
  const [{ createVoiceStore }, { createOpfsStorage }] = await Promise.all([import("/js/voices/voice-store.js"), import("/js/store/opfs.js")]);
  return createVoiceStore({ storage: await createOpfsStorage() }).get(${js(optionId.slice("own:".length))});
})()`);

/** The own voices that a model's chips list in the Text tab, by label (it chooses the model's card and shows all its chips). */
export async function ownLabels(page, model) {
  const chips = await cardVoices(page, TEXT, model, `(c) => [c.dataset.voice, ${CHIP_LABEL}(c)]`);
  return chips.filter(([id]) => id.startsWith("own:")).map(([, label]) => label);
}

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
      await openTextChooser(page);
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
      assert.equal(await page.eval(visible("text-pane")), true, "Cancel does not go back to the Text tab");
      assert.deepEqual(await ownLabels(page, OMNI), before, "Cancel saved a voice");

      await openForm(page, OMNI);
      // The lists offer only OmniVoice's own words (voices/description.js); the engine refuses others, such as "older".
      await page.choose("#own-gender", "male");
      await page.choose("#own-age", "elderly");
      await page.choose("#own-pitch", "low pitch");
      assert.equal(await page.text("#own-description"), "male, elderly, low pitch");
      await page.fill("#own-name", "Low voice");
      const chosen = await saveAndBack(page, OMNI);
      log(`the OmniVoice card: ${js(chosen)}`);
      assert.equal(chosen.label, "Low voice");
      // The saved voice is the choice for texts at once.
      assert.deepEqual(await chosenIn(page, TEXT), { modelId: OMNI, voice: chosen.value });
      assert.deepEqual(await storedChoice(page, "text"), { modelId: OMNI, voice: chosen.value });
      assert.ok(!(await ownLabels(page, POCKET)).includes("Low voice"), "PocketTTS lists a described voice");
      // Reading the PocketTTS chips chose its card: the described voice again.
      await pickVoice(page, TEXT, OMNI, chosen.value);
      const meta = await storedVoice(page, chosen.value);
      assert.deepEqual({ name: meta?.name, kind: meta?.kind, description: meta?.description },
        { name: "Low voice", kind: "description", description: "male, elderly, low pitch" });

      assert.equal((await chosenIn(page, TEXT)).voice, chosen.value);
      assert.deepEqual(await storedChoice(page, "text"), { modelId: OMNI, voice: chosen.value });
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
      await openTextChooser(page);
      const rowFacts = async (model) => {
        await pickCard(page, TEXT, model);
        return page.eval(`(() => {
          const box = document.querySelector(${js(`${TEXT} .voice-voices`)});
          return { text: box.querySelector(".voice-no-own")?.textContent ?? "", add: !!box.querySelector(".voice-add"),
            describe: box.querySelectorAll(".voice-describe").length, own: box.querySelectorAll("optgroup").length };
        })()`);
      };
      for (const model of [SUPERTONIC, KOKORO, POCKET]) {
        assert.deepEqual(await rowFacts(model), { text: NO_DESCRIBED, add: false, describe: 0, own: 0 }, model);
      }
      const omni = await rowFacts(OMNI);
      assert.deepEqual({ ...omni, own: undefined }, { text: "", add: false, describe: 1, own: undefined });
    },
  },
  {
    name: "an audio file dropped on the page is refused like any file that is not a book",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await openTextChooser(page);
      await openForm(page, OMNI);
      const books = (await bookRows(page)).length;
      const took = await page.eval(dropFile("#own-title", { name: "voice.wav", type: "audio/wav", bytes: toneWav(5) }));
      assert.equal(took, true, "the browser would open the dropped file");
      await page.waitFor(`document.getElementById("book-status").textContent === "The site reads EPUB, PDF and TXT files."`,
        { timeout: 10_000, what: "the type message of the books" });
      const state = await page.eval(`({ form: ${visible("own-voice")}, books: ${visible("books-pane")} })`);
      log(js(state));
      assert.deepEqual(state, { form: false, books: true });
      assert.equal((await bookRows(page)).length, books, "the dropped file became a book");
    },
  },
];
