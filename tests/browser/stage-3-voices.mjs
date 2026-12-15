// Stage 3 browser checks of "Choose a voice" in the Text tool (site/js/ui/voice-pane.js, site/js/voices/choice.js).
import { READY, js, openTextTool, poll, shelfRows, waitForEnd, watchStatus, withoutClips } from "./helpers.mjs";
import { TEST_TEXT } from "./texts.mjs";

const BUSY = "A narration is working. Try again when it is done.";
const KOKORO = "kokoro-82m-q8";
const SUPERTONIC = "supertonic-3-f16";
/** One paragraph of the test text: about 250 characters, more than 10 seconds of audio (a speed is stored). */
const PARAGRAPH = TEST_TEXT.split("\n\n")[0];

/** The two places of the voice chooser: the voice pane and the Text tab. */
export const PANE = "#voice-rows";
export const TEXT = "#text-voices";
export const visible = (id) => `document.getElementById(${js(id)}).hidden === false`;

/** The card of a model in a chooser. */
export const card = (scope, model) => `${scope} .model-card[data-model=${js(model)}]`;
/** The chip of a voice of a model: drawn only while the model's card is chosen. */
export const chipIn = (scope, model, voice) => `${scope} .voice-chips[data-model=${js(model)}] .voice-chip[data-voice=${js(voice)}]`;
/** Page code: the label of a chip, without its ▶ or ■ mark. */
export const CHIP_LABEL = `((chip) => [...chip.childNodes].filter((n) => !n.classList?.contains("voice-chip-play"))
  .map((n) => n.textContent).join("").trim())`;

/** Chooses the model's card unless it is chosen, and waits for its voice chips. */
export async function pickCard(page, scope, model) {
  const pick = `${card(scope, model)} .model-pick`;
  if (await page.eval(`document.querySelector(${js(pick)})?.getAttribute("aria-checked") !== "true"`)) await page.click(pick);
  await page.waitFor(`!!document.querySelector(${js(`${scope} .voice-chips[data-model=${js(model)}]`)})`,
    { timeout: 10_000, what: `the voices of ${model}` });
}

/** Presses the "All <n>" filter of the chosen card when another filter is pressed. */
async function allVoices(page, scope) {
  const all = `${scope} .voice-filters .voice-filter:first-child`;
  if (await page.eval(`document.querySelector(${js(all)})?.getAttribute("aria-pressed") === "false"`)) await page.click(all);
}

/** Chooses the model's card, then clicks the chip of the voice (behind "N more" too). */
export async function pickVoice(page, scope, model, voice) {
  await pickCard(page, scope, model);
  await allVoices(page, scope);
  if (await page.eval(`!document.querySelector(${js(chipIn(scope, model, voice))})`)) await page.click(`${scope} .voice-more`);
  await page.click(chipIn(scope, model, voice));
}

/** @returns {Promise<{ modelId: string | null, voice: string | null }>} the checked card and chip of a chooser */
export const chosenIn = (page, scope) => page.eval(`({
  modelId: document.querySelector(${js(`${scope} .model-pick[aria-checked=true]`)})?.closest(".model-card").dataset.model ?? null,
  voice: document.querySelector(${js(`${scope} .voice-chip[aria-checked=true]`)})?.dataset.voice ?? null,
})`);

/**
 * @returns {Promise<{ model: string, name: string, badge: string, speed: string, size: string, languages: string, voices: string,
 *   quality: string, licence: string, text: string }[]>} the facts of each card of a chooser
 */
export const cardRows = (page, scope) => page.eval(`[...document.querySelectorAll(${js(`${scope} .model-card`)})].map((card) => ({
  model: card.dataset.model,
  name: card.querySelector(".voice-name").textContent,
  badge: card.querySelector(".voice-badge")?.textContent ?? "",
  speed: card.querySelector(".voice-speed").textContent,
  size: card.querySelector(".voice-size").textContent,
  languages: card.querySelector(".voice-languages").textContent,
  voices: card.querySelector(".voice-count").textContent,
  quality: card.querySelector(".quality-dots").getAttribute("aria-label"),
  licence: card.querySelector("a.voice-licence")?.href ?? "",
  text: card.textContent,
}))`);

/** @returns {Promise<string[]>} the voice ids of all the chips of a model (it chooses the model's card) */
export async function cardVoices(page, scope, model) {
  await pickCard(page, scope, model);
  await allVoices(page, scope);
  if (await page.eval(`!!document.querySelector(${js(`${scope} .voice-more`)})`)) await page.click(`${scope} .voice-more`);
  return page.eval(`[...document.querySelectorAll(${js(`${scope} .voice-chips[data-model=${js(model)}] .voice-chip`)})].map((c) => c.dataset.voice)`);
}

/** Clicks Change voice and waits for the cards. */
async function openPane(page) {
  await page.click("#change-voice");
  await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .model-card").length > 0`,
    { timeout: 10_000, what: "the cards of Choose a voice" });
  return cardRows(page, PANE);
}

/** The stored choice of a purpose. */
export const storedChoice = (page, purpose) => page.eval(`JSON.parse(localStorage.getItem("wasmvoice.choice"))?.[${js(purpose)}] ?? null`);

let restoreClips = async () => {};

export const voiceChecks = [
  {
    name: "the catalogue shows the four models",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      // Earlier checks made narrations: with no stored speed every row shows its estimate.
      await page.eval(`localStorage.removeItem("wasmvoice.speeds"); localStorage.removeItem("wasmvoice.choice")`);
      await openTextTool(page, site);
      await page.choose("#language", "en");
      const rows = await openPane(page);
      for (const r of rows) log(`${r.name}${r.badge ? ` [${r.badge}]` : ""}: ${r.speed} · ${r.size} · ${r.languages}`);
      assert.equal(await page.text(".pane-title"), "Choose a voice");
      assert.equal(await page.text("#voice-for"), "For a text in English");
      assert.equal(await page.eval(`document.getElementById("text-pane").hidden`), true, "the Text tool shows under the pane");
      assert.deepEqual(rows.map((r) => r.name).sort(), ["Kokoro", "OmniVoice", "PocketTTS", "Supertonic 3"]);
      assert.equal(rows[0].name, "Supertonic 3");
      assert.deepEqual(rows.map((r) => r.badge), ["Recommended", "", "", ""]);
      for (const r of rows) {
        assert.match(r.speed, /^\d+(\.\d)?x real time \(estimate\)$/, r.name);
        assert.match(r.size, /^(\d+ MB|\d+\.\d\d GB)( · on this device)?$/, r.name);
        assert.match(r.languages, /^\d+ languages$/, r.name);
        assert.match(r.licence, /^https:\/\//, r.name);
      }
      const omni = rows.find((r) => r.name === "OmniVoice");
      assert.match(omni.text, /Personal use only/);
      assert.match(omni.text, /Best quality, slow on this computer/);
      assert.equal(rows.filter((r) => /Personal use only|Best quality/.test(r.text)).length, 1, "another row has the OmniVoice notes");
      await page.click("#voice-close");
      assert.equal(await page.eval(visible("text-pane")), true, "Close does not go back to the Text tool");
      assert.equal(await page.eval(`document.getElementById("voice-pane").hidden`), true);
    },
  },
  {
    name: "a chosen voice makes the narration",
    timeout: 300_000,
    async run({ page, assert, log }) {
      await openPane(page);
      await pickVoice(page, PANE, KOKORO, "af_bella");
      await page.click("#voice-primary");
      assert.equal(await page.eval(visible("text-pane")), true, "the pane did not close");
      assert.equal(await page.text("#licence"), "Voice model: Kokoro (Apache-2.0)");
      assert.equal(await page.eval(`document.getElementById("voice").value`), "af_bella");
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_bella" });

      log(`a text of ${PARAGRAPH.length} characters`);
      const before = await shelfRows(page);
      await page.fill("#text", PARAGRAPH);
      await watchStatus(page);
      await page.click("#make");
      const end = await waitForEnd(page, 240_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      await poll(() => shelfRows(page), (r) => r.length === before.length + 1 && r[0].state.startsWith("ready"), "the new narration");
      const item = await page.eval(`(async () => {
        const [{ createShelf }, { createOpfsStorage }] = await Promise.all([import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
        const items = await createShelf(await createOpfsStorage()).list();
        return items.find((i) => i.kind === "narration" && i.text === ${js(PARAGRAPH)}) ?? null;
      })()`);
      log(`the narration: ${item?.modelId} ${item?.voice}, ${item?.seconds?.toFixed(1)} s`);
      assert.equal(item?.modelId, KOKORO);
      assert.equal(item.voice, "af_bella");

      const rows = await openPane(page);
      const kokoro = rows.find((r) => r.model === KOKORO);
      log(`Kokoro: ${kokoro.speed} · ${kokoro.size}`);
      assert.match(kokoro.speed, /^\d+(\.\d)?x real time \(measured\)$/);
      assert.equal(kokoro.size.endsWith(" · on this device"), true, kokoro.size);
      assert.equal(await page.eval(`document.querySelector(${js(chipIn(PANE, KOKORO, "af_bella"))}).getAttribute("aria-checked")`), "true", "the current voice is not selected");
      await page.click("#voice-close");
    },
  },
  {
    name: "the choice stays",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await openTextTool(page, site);
      assert.equal(await page.text("#licence"), "Voice model: Kokoro (Apache-2.0)");
      assert.equal(await page.eval(`document.getElementById("voice").value`), "af_bella");
    },
  },
  {
    name: "Listen plays a sample",
    timeout: 240_000,
    async run({ page, site, assert, log }) {
      // A voice with a ready clip has no Listen: this page has no clips, so Listen makes the sample on the device.
      restoreClips = await withoutClips(page);
      await openTextTool(page, site);
      const files = () => page.eval(`(async () => {
        const out = [];
        const walk = async (dir, path) => {
          for await (const [name, handle] of dir.entries()) {
            if (handle.kind === "directory") await walk(handle, path + name + "/");
            else out.push(path + name);
          }
        };
        await walk(await navigator.storage.getDirectory(), "");
        return out.filter((p) => p.startsWith("shelf/") || p.includes("/shelf/")).sort();
      })()`);
      const filesBefore = await files();
      const itemsBefore = await shelfRows(page);
      await openPane(page);
      await pickVoice(page, PANE, SUPERTONIC, "M2");
      assert.equal(await page.text("#voice-hear"), "Listen");
      await page.click("#voice-hear");
      assert.equal(await page.text("#voice-hear"), "Stop");
      const seen = await page.waitFor(`(() => {
        const audio = document.getElementById("voice-audio");
        return audio && audio.currentTime > 0.2 && !audio.paused ? audio.currentTime : false;
      })()`, { timeout: 180_000, what: "the sample to play" });
      log(`the sample plays: currentTime ${Number(seen).toFixed(2)}`);
      // The bar's button stops a playing sample.
      assert.equal(await page.text("#voice-hear"), "Stop");
      await page.click("#voice-hear");
      assert.equal(await page.text("#voice-hear"), "Listen");
      assert.deepEqual(await files(), filesBefore, "the sample left a file on the shelf");
      await page.click("#voice-close");
      assert.deepEqual((await shelfRows(page)).map((r) => r.title), itemsBefore.map((r) => r.title), "the shelf changed");
      assert.equal(await page.eval(`document.getElementById("voice-audio").getAttribute("src")`), null);
    },
  },
  {
    // P3-T10-M1: Listen waits for a stopped sample to end, and a narration turns it off.
    name: "Listen waits for a stopped sample, plays the newer choice, and is off while a narration works",
    timeout: 300_000,
    async run({ page, assert, log }) {
      const hear = `document.getElementById("voice-hear")`;
      const note = `document.getElementById("voice-bar-note").textContent`;
      await openPane(page);
      await pickVoice(page, PANE, SUPERTONIC, "M2");
      const logged = page.console.length;
      await page.click("#voice-hear");
      // Stop, another chip and Listen again, in one task: the stopped sample still holds the engine, so Listen
      // stays off until its job ends.
      const pending = await page.eval(`(() => {
        ${hear}.click();
        const stopped = ${note};
        document.querySelector(${js(chipIn(PANE, SUPERTONIC, "F3"))}).click();
        ${hear}.click();
        return { stopped, disabled: ${hear}.disabled, label: ${hear}.textContent, chosen: document.getElementById("voice-chosen").textContent };
      })()`);
      assert.deepEqual(pending, { stopped: "Stopped.", disabled: true, label: "Listen", chosen: "Chosen: Supertonic 3 · F3" });
      await page.waitFor(`!${hear}.disabled && ${hear}.textContent === "Listen"`, { timeout: 30_000, what: "Listen after the stopped sample" });
      await page.click("#voice-hear");
      // A failed sample ends with Listen and its message in the bar.
      const ended = await page.waitFor(`(() => {
        const audio = document.getElementById("voice-audio");
        if (audio.currentTime > 0.2 && !audio.paused) return "playing";
        return ${hear}.textContent === "Listen" && ${note};
      })()`, { timeout: 180_000, what: "the newer sample to play" });
      assert.equal(ended, "playing");
      const playing = await page.eval(`({ note: ${note}, chosen: document.getElementById("voice-chosen").textContent, label: ${hear}.textContent })`);
      log(`the newer sample: ${js(playing)}`);
      assert.deepEqual(playing, { note: "", chosen: "Chosen: Supertonic 3 · F3", label: "Stop" });
      assert.deepEqual(page.console.slice(logged), [], "a sample logged an error");
      await page.click("#voice-hear");
      await page.click("#voice-close");

      // A narration holds the engine: the pane's Listen is off and says why, and comes back after it.
      await page.fill("#text", PARAGRAPH);
      await watchStatus(page);
      await page.click("#make");
      await openPane(page);
      await page.waitFor(`${hear}.disabled && ${note} === ${js(BUSY)} && !document.getElementById("cancel").hidden`,
        { timeout: 10_000, what: "Listen off while the narration works" });
      const end = await waitForEnd(page, 180_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      // The ready narration may take the view (and close the pane): Listen is on when the pane opens again.
      await page.eval(`document.getElementById("voice-pane").hidden || document.getElementById("voice-close").click()`);
      await openPane(page);
      await page.waitFor(`!${hear}.disabled && ${note} !== ${js(BUSY)}`, { timeout: 10_000, what: "Listen on after the narration" });
      await page.click("#voice-close");
    },
  },
  {
    name: "Stop ends a sample and the next job still works",
    timeout: 240_000,
    async run({ page, assert, log }) {
      await openPane(page);
      const listen = "#voice-hear";
      await page.click(listen);
      assert.equal(await page.text(listen), "Stop");
      await page.click(listen);
      const line = await page.text("#voice-bar-note");
      log(`the bar says ${js(line)}`);
      await page.waitFor(`document.querySelector(${js(listen)}).textContent === "Listen"`, { timeout: 10_000, what: "the button to say Listen" });
      assert.doesNotMatch(line, /Making the sample|Getting the voice model/);
      assert.equal(line, "Stopped.");
      await page.click("#voice-close");
      const before = await shelfRows(page);
      await page.fill("#text", "One short sentence.");
      await watchStatus(page);
      await page.click("#make");
      const end = await waitForEnd(page, 180_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      await poll(() => shelfRows(page), (r) => r.length === before.length + 1 && r[0].state.startsWith("ready"), "the new narration");
      await restoreClips();
    },
  },
  {
    name: "a language the model does not speak",
    timeout: 60_000,
    async run({ page, assert }) {
      await page.choose("#language", "ko");
      assert.equal(await page.text("#licence"), "Voice model: Supertonic 3 (OpenRAIL-M)");
      assert.equal(await page.eval(`document.getElementById("voice").value`), "M1");
      // The tool took another model; the person's choice stays.
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_bella" });
    },
  },
];
