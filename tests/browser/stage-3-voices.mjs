// Stage 3 browser checks of the voice chooser in the Text tab (site/js/ui/text-tool.js, site/js/voices/choice.js), and
// the chooser helpers that the later checks share.
import { READY, js, openTextTool, poll, shelfRows, waitForEnd, watchStatus, withoutClips } from "./helpers.mjs";
import { TEST_TEXT } from "./texts.mjs";

const KOKORO = "kokoro-82m-q8";
const SUPERTONIC = "supertonic-3-f16";
/** One paragraph of the test text: about 250 characters, more than 10 seconds of audio (a speed is stored). */
const PARAGRAPH = TEST_TEXT.split("\n\n")[0];

/** The two places of the voice chooser: the voice pane and the Text tab. */
export const PANE = "#voice-rows";
export const TEXT = "#text-voices";
export const visible = (id) => `document.getElementById(${js(id)}).hidden === false`;

/** Waits until a chooser has drawn its newest show: no show still reads (aria-busy) and one card is chosen. */
export const settled = (page, scope) => page.waitFor(`(() => {
  const root = document.querySelector(${js(scope)});
  return !!root && !root.hasAttribute("aria-busy") && !!root.querySelector(".model-pick[aria-checked=true]");
})()`, { timeout: 30_000, what: `the chooser in ${scope}` });

/** The card of a model in a chooser. */
export const card = (scope, model) => `${scope} .model-card[data-model=${js(model)}]`;
/** The chip of a voice of a model: drawn only while the model's card is chosen. */
export const chipIn = (scope, model, voice) => `${scope} .voice-chips[data-model=${js(model)}] .voice-chip[data-voice=${js(voice)}]`;
/** Page code: the label of a chip, without its ▶ or ■ mark. */
export const CHIP_LABEL = `((chip) => [...chip.childNodes].filter((n) => !n.classList?.contains("voice-chip-play"))
  .map((n) => n.textContent).join("").trim())`;

/** Chooses the model's card unless it is chosen, and waits for its voice chips. */
export async function pickCard(page, scope, model) {
  await settled(page, scope);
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

/** @returns {Promise<{ modelId: string | null, voice: string | null }>} the checked card and chip of a chooser, once it has drawn */
export async function chosenIn(page, scope) {
  await settled(page, scope);
  return page.eval(`({
    modelId: document.querySelector(${js(`${scope} .model-pick[aria-checked=true]`)})?.closest(".model-card").dataset.model ?? null,
    voice: document.querySelector(${js(`${scope} .voice-chip[aria-checked=true]`)})?.dataset.voice ?? null,
  })`);
}

/**
 * @returns {Promise<{ model: string, name: string, badge: string, speed: string, size: string, languages: string, voices: string,
 *   quality: string, licence: string, text: string }[]>} the facts of each card of a chooser, once it has drawn
 */
export async function cardRows(page, scope) {
  await settled(page, scope);
  return page.eval(`[...document.querySelectorAll(${js(`${scope} .model-card`)})].map((card) => ({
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
}

/**
 * @param {string} [map] page code that maps a chip to what is returned; by default its voice id
 * @returns {Promise<any[]>} all the chips of a model, mapped (it chooses the model's card and shows every chip)
 */
export async function cardVoices(page, scope, model, map = "(c) => c.dataset.voice") {
  await pickCard(page, scope, model);
  await allVoices(page, scope);
  if (await page.eval(`!!document.querySelector(${js(`${scope} .voice-more`)})`)) await page.click(`${scope} .voice-more`);
  return page.eval(`[...document.querySelectorAll(${js(`${scope} .voice-chips[data-model=${js(model)}] .voice-chip`)})].map(${map})`);
}

/** The stored choice of a purpose. */
export const storedChoice = (page, purpose) => page.eval(`JSON.parse(localStorage.getItem("wasmvoice.choice"))?.[${js(purpose)}] ?? null`);

let restoreClips = async () => {};

/** Page code: the Text tab's Hear it button and its status line. */
const HEAR = `document.getElementById("text-hear")`;
const STATUS = `document.getElementById("status").textContent`;
/** Page code: the checked card and chip of the Text tab, as [model, voice]. */
const TEXT_CHOSEN = `[document.querySelector(${js(`${TEXT} .model-pick[aria-checked=true]`)})?.closest(".model-card").dataset.model ?? null,
  document.querySelector(${js(`${TEXT} .voice-chip[aria-checked=true]`)})?.dataset.voice ?? null]`;

export const voiceChecks = [
  {
    name: "the catalogue shows the four models",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      // Earlier checks made narrations: with no stored speed every card shows its estimate.
      await page.eval(`localStorage.removeItem("wasmvoice.speeds"); localStorage.removeItem("wasmvoice.choice")`);
      await openTextTool(page, site);
      await page.choose("#language", "en");
      const rows = await cardRows(page, TEXT);
      for (const r of rows) log(`${r.name}${r.badge ? ` [${r.badge}]` : ""}: ${r.speed} · ${r.size} · ${r.languages} · ${r.voices}`);
      assert.deepEqual(rows.map((r) => r.name).sort(), ["Kokoro", "OmniVoice", "PocketTTS", "Supertonic 3"]);
      assert.equal(rows[0].name, "Supertonic 3");
      assert.deepEqual(rows.map((r) => r.badge), ["Recommended", "", "", ""]);
      for (const r of rows) {
        assert.match(r.speed, /^\d+(\.\d)?x real time \(estimate\)$/, r.name);
        assert.match(r.size, /^(\d+ MB|\d+\.\d\d GB)( · on this device)?$/, r.name);
        assert.match(r.languages, /^\d+ languages$/, r.name);
        assert.match(r.voices, /^\d+ voices?$/, r.name);
        assert.match(r.licence, /^https:\/\//, r.name);
      }
      const omni = rows.find((r) => r.name === "OmniVoice");
      assert.match(omni.text, /Personal use only/);
      assert.match(omni.text, /Best quality, slow on this computer/);
      assert.equal(rows.filter((r) => /Personal use only|Best quality/.test(r.text)).length, 1, "another card has the OmniVoice notes");
    },
  },
  {
    name: "a chosen voice makes the narration",
    timeout: 300_000,
    async run({ page, assert, log }) {
      await pickVoice(page, TEXT, KOKORO, "af_bella");
      assert.deepEqual(await chosenIn(page, TEXT), { modelId: KOKORO, voice: "af_bella" });
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_bella" });

      log(`a text of ${PARAGRAPH.length} characters`);
      const before = await shelfRows(page);
      await page.fill("#text", PARAGRAPH);
      await watchStatus(page);
      await page.click("#make");
      // A chip clicked while the narration works plays its clip; the narration keeps its voice.
      await page.waitFor(`!document.getElementById("cancel").hidden`, { timeout: 10_000, what: "the narration to work" });
      await pickVoice(page, TEXT, KOKORO, "af_sky");
      const clip = await page.waitFor(`(() => {
        const audio = document.getElementById("text-voice-audio");
        return audio.currentTime > 0 && { cancel: !document.getElementById("cancel").hidden };
      })()`, { timeout: 10_000, what: "the af_sky clip to play" });
      log(`the clip plays while the narration works: ${clip.cancel}`);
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

      await pickVoice(page, TEXT, KOKORO, "af_bella");
      const rows = await cardRows(page, TEXT);
      const kokoro = rows.find((r) => r.model === KOKORO);
      log(`Kokoro: ${kokoro.speed} · ${kokoro.size}`);
      assert.match(kokoro.speed, /^\d+(\.\d)?x real time \(measured\)$/);
      assert.equal(kokoro.size.endsWith(" · on this device"), true, kokoro.size);
      assert.deepEqual(await chosenIn(page, TEXT), { modelId: KOKORO, voice: "af_bella" }, "the current voice is not selected");
    },
  },
  {
    name: "the choice stays",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await openTextTool(page, site);
      assert.deepEqual(await chosenIn(page, TEXT), { modelId: KOKORO, voice: "af_bella" });
    },
  },
  {
    name: "Hear it plays a sample",
    timeout: 240_000,
    async run({ page, site, assert, log }) {
      // Without the ready clips a chip only selects, so the chip clicks of these checks play nothing.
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
      // An empty box: Hear it reads the language's sample sentence.
      await page.fill("#text", "");
      await pickVoice(page, TEXT, SUPERTONIC, "M2");
      assert.equal(await page.text("#text-hear"), "Hear it");
      await page.click("#text-hear");
      assert.equal(await page.text("#text-hear"), "Stop");
      const seen = await page.waitFor(`(() => {
        const audio = document.getElementById("text-sample-audio");
        return audio && audio.currentTime > 0.2 && !audio.paused ? audio.currentTime : false;
      })()`, { timeout: 180_000, what: "the sample to play" });
      log(`the sample plays: currentTime ${Number(seen).toFixed(2)}`);
      // The button stops a playing sample.
      assert.equal(await page.text("#text-hear"), "Stop");
      await page.click("#text-hear");
      assert.equal(await page.text("#text-hear"), "Hear it");
      assert.deepEqual(await files(), filesBefore, "the sample left a file on the shelf");
      assert.deepEqual((await shelfRows(page)).map((r) => r.title), itemsBefore.map((r) => r.title), "the shelf changed");
      assert.equal(await page.eval(`document.getElementById("text-sample-audio").getAttribute("src")`), null);
    },
  },
  {
    // P3-T10-M1: Hear it waits for a stopped sample to end, and a narration turns it off.
    name: "Hear it waits for a stopped sample, plays the newer choice, and is off while a narration works",
    timeout: 300_000,
    async run({ page, assert, log }) {
      await pickVoice(page, TEXT, SUPERTONIC, "M2");
      const logged = page.console.length;
      await page.click("#text-hear");
      // Stop, another chip and Hear it again, in one task: the stopped sample still holds the engine, so Hear it
      // stays off until its job ends.
      const pending = await page.eval(`(() => {
        ${HEAR}.click();
        const stopped = ${STATUS};
        document.querySelector(${js(chipIn(TEXT, SUPERTONIC, "F3"))}).click();
        ${HEAR}.click();
        return { stopped, disabled: ${HEAR}.disabled, label: ${HEAR}.textContent, chosen: ${TEXT_CHOSEN} };
      })()`);
      assert.deepEqual(pending, { stopped: "Stopped.", disabled: true, label: "Hear it", chosen: [SUPERTONIC, "F3"] });
      await page.waitFor(`!${HEAR}.disabled && ${HEAR}.textContent === "Hear it"`, { timeout: 30_000, what: "Hear it after the stopped sample" });
      await page.click("#text-hear");
      // A failed sample ends with Hear it and its message in the status line.
      const ended = await page.waitFor(`(() => {
        const audio = document.getElementById("text-sample-audio");
        if (audio.currentTime > 0.2 && !audio.paused) return "playing";
        return ${HEAR}.textContent === "Hear it" && ${STATUS};
      })()`, { timeout: 180_000, what: "the newer sample to play" });
      assert.equal(ended, "playing");
      const playing = await page.eval(`({ note: ${STATUS}, chosen: ${TEXT_CHOSEN}, label: ${HEAR}.textContent })`);
      log(`the newer sample: ${js(playing)}`);
      assert.deepEqual(playing, { note: "", chosen: [SUPERTONIC, "F3"], label: "Stop" });
      assert.deepEqual(page.console.slice(logged), [], "a sample logged an error");
      await page.click("#text-hear");

      // A narration holds the engine: Hear it is off, and comes back after it.
      await page.fill("#text", PARAGRAPH);
      await watchStatus(page);
      await page.click("#make");
      await page.waitFor(`${HEAR}.disabled && !document.getElementById("cancel").hidden`,
        { timeout: 10_000, what: "Hear it off while the narration works" });
      const end = await waitForEnd(page, 180_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      await page.waitFor(`!${HEAR}.disabled`, { timeout: 10_000, what: "Hear it on after the narration" });
    },
  },
  {
    name: "Stop ends a sample and the next job still works",
    timeout: 240_000,
    async run({ page, assert, log }) {
      const hear = "#text-hear";
      await page.click(hear);
      assert.equal(await page.text(hear), "Stop");
      await page.click(hear);
      const line = await page.text("#status");
      log(`the status says ${js(line)}`);
      // The stopped job ends before the button is on again.
      await page.waitFor(`${HEAR}.textContent === "Hear it" && !${HEAR}.disabled`, { timeout: 10_000, what: "the button to say Hear it" });
      assert.doesNotMatch(line, /Making the sample|Getting the voice model/);
      assert.equal(line, "Stopped.");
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
      // A card click is a choice: the person's choice for texts is Kokoro again.
      await pickVoice(page, TEXT, KOKORO, "af_bella");
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_bella" });
      await page.choose("#language", "ko");
      assert.deepEqual(await chosenIn(page, TEXT), { modelId: SUPERTONIC, voice: "M1" });
      // The tool took another model; the person's choice stays.
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_bella" });
    },
  },
];
