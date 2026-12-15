// Stage 6 browser checks of the voice chooser (site/js/ui/voice-chooser.js): first drawn by page code into an element
// of its own, apart from the pane and the Text tab, then in the Text tab and the pane of the page. The checks share
// one page; each shows the chooser it needs.
import { closeIntro, js, mark, openTextTool } from "./helpers.mjs";
import {
  DROP_ON, clickBook, playButton, removeBook, shortBook, waitForBookView, waitForStart, waitUntilPlaying,
} from "./book-helpers.mjs";
import { CHIP_LABEL, PANE, TEXT, chipIn, chosenIn, pickVoice, settled, storedChoice, visible } from "./stage-3-voices.mjs";
import { addReadyBook } from "./stage-5-harden.mjs";

const ROOT = "#check-chooser";
const KOKORO = "kokoro-82m-q8";
const SUPERTONIC = "supertonic-3-f16";
const OMNI = "omnivoice-q8-16";
const POCKET_EN = "pocket-tts-en-q8";
const HEART_CLIP = /\/clips\/kokoro-82m-q8\/en\/af_heart\.m4a$/;
const INLINE_BOOK = "Inline Book";
const TWO_PLACES = "Two Places";

/**
 * Page code: a chooser in div#check-chooser with an audio of its own. window.__show(options) shows it and logs each
 * choice as [how, modelId, voice] in window.__log, a sample as ["sample", the audio's src], Describe as ["describe", id].
 */
const CHOOSER_HARNESS = `(async () => {
  const [{ createVoiceChooser }, { recommend }, { loadClips }] = await Promise.all([
    import("/js/ui/voice-chooser.js"), import("/js/device/recommend.js"), import("/js/voices/clips.js")]);
  const catalogue = await (await fetch("/catalogue.json")).json();
  const root = document.createElement("div");
  root.id = "check-chooser";
  const audio = document.createElement("audio");
  document.body.append(root, audio);
  window.__log = [];
  window.__audio = audio;
  const chooser = createVoiceChooser({
    root, audio, catalogue,
    store: { isStored: async () => false },
    recommendFor: ({ purpose, language }) => recommend(catalogue, { purpose, language, deviceClass: "computer" }),
    clips: await loadClips(),
    ownVoices: () => window.__own ?? [],
    onSample: () => window.__log.push(["sample", audio.getAttribute("src")]),
  });
  window.__show = (options) => chooser.show({
    ...options,
    onChoose: (choice, { how }) => window.__log.push([how, choice.modelId, choice.voice]),
    onDescribe: (entry) => window.__log.push(["describe", entry.id]),
  });
})()`;

/** Page code: the recommendation of a purpose and a language, with the recommended model's default voice. */
const recommendation = (purpose, language) => `(async () => {
  const [{ recommend }, { defaultVoice, findModel }] = await Promise.all([
    import("/js/device/recommend.js"), import("/js/catalogue/catalogue.js")]);
  const catalogue = await (await fetch("/catalogue.json")).json();
  const { rows, recommendedId } = recommend(catalogue, { purpose: ${js(purpose)}, language: ${js(language)}, deviceClass: "computer" });
  return { models: rows.map((r) => r.entry.id), recommendedId, voice: defaultVoice(findModel(catalogue, recommendedId), ${js(language)}) };
})()`;

/**
 * Opens the page with the harness when it has none yet, then shows the chooser with a fresh log.
 * @returns {Promise<{ modelId: string, voice: string } | null>} what show resolves
 */
async function showChooser(page, site, options, own = []) {
  if (!(await page.eval(`typeof window.__show === "function"`))) {
    await page.goto(site);
    await closeIntro(page);
    await page.eval(CHOOSER_HARNESS);
  }
  return page.eval(`(() => {
    window.__own = ${js(own)};
    window.__log = [];
    return window.__show(${js(options)});
  })()`);
}

const card = (model) => `${ROOT} .model-card[data-model=${js(model)}]`;
const pick = (model) => `${card(model)} .model-pick`;
const chip = (voice) => `${ROOT} .voice-chip[data-voice=${js(voice)}]`;

/** What the chooser shows: the cards, the chosen one, the chips, the filters, "N more" and the log. */
const chooserState = (page) => page.eval(`(() => {
  const all = (selector) => [...document.querySelectorAll(${js(ROOT)} + " " + selector)];
  const more = document.querySelector(${js(`${ROOT} .voice-more`)});
  return {
    models: all(".model-card").map((c) => c.dataset.model),
    picked: all(".model-pick[aria-checked=true]").map((b) => b.closest(".model-card").dataset.model),
    chosenCards: all(".model-card.chosen").map((c) => c.dataset.model),
    voicesOf: all(".voice-voices").map((v) => v.dataset.model),
    chips: all(".voice-chip").map((c) => c.dataset.voice),
    checked: all(".voice-chip[aria-checked=true]").map((c) => c.dataset.voice),
    filterGroups: all(".voice-filters").length,
    filters: all(".voice-filter").map((b) => b.textContent),
    pressed: all(".voice-filter[aria-pressed=true]").map((b) => b.textContent),
    more: more ? more.textContent : null,
    log: window.__log,
  };
})()`);

async function clickFilter(page, label) {
  await page.click(await mark(page, `[...document.querySelectorAll(${js(`${ROOT} .voice-filter`)})].find((b) => b.textContent === ${js(label)})`, `filter-${label}`));
}

export const chooserChecks = [
  {
    name: "cards in the order of the recommendation",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await showChooser(page, site, { purpose: "book", language: "en", current: null });
      const expected = await page.eval(recommendation("book", "en"));
      const found = await page.eval(`(() => {
        const ORDER = ["voice-name", "voice-speed", "voice-size", "voice-languages", "voice-count", "quality-dots", "voice-licence"];
        const group = document.querySelector(${js(`${ROOT} .model-cards`)});
        const cards = [...group.querySelectorAll(".model-card")];
        const omni = document.querySelector(${js(card(OMNI))});
        return {
          group: [group.getAttribute("role"), group.getAttribute("aria-label")],
          models: cards.map((c) => c.dataset.model),
          firstBadge: cards[0].querySelector(".voice-badge")?.textContent ?? null,
          badges: group.querySelectorAll(".voice-badge").length,
          checked: group.querySelectorAll(".model-pick[role=radio][aria-checked=true]").length,
          described: cards.every((c) => {
            const facts = document.getElementById(c.querySelector(".model-pick").getAttribute("aria-describedby"));
            return facts !== null && facts === c.querySelector(".model-facts");
          }),
          orders: cards.map((c) => [...c.querySelectorAll(ORDER.map((n) => "." + n).join(", "))]
            .map((e) => ORDER.find((n) => e.classList.contains(n)))),
          personal: omni.querySelector(".voice-personal")?.textContent ?? null,
          quality: omni.querySelector(".quality-dots[role=img]")?.getAttribute("aria-label") ?? null,
          dots: [omni.querySelectorAll(".quality-dot").length, omni.querySelectorAll(".quality-dot.on").length],
        };
      })()`);
      assert.deepEqual(found.models, expected.models);
      assert.deepEqual(found.group, ["radiogroup", "Voice models"]);
      assert.equal(found.firstBadge, "Recommended");
      assert.equal(found.badges, 1);
      assert.equal(found.checked, 1);
      assert.equal(found.described, true, "a pick button is not described by its facts");
      const ORDER = ["voice-name", "voice-speed", "voice-size", "voice-languages", "voice-count", "quality-dots", "voice-licence"];
      assert.deepEqual(found.orders, found.models.map(() => ORDER));
      assert.equal(found.personal, "Personal use only");
      assert.equal(found.quality, "Quality 4 of 4");
      assert.deepEqual(found.dots, [4, 4]);
    },
  },
  {
    name: "a card click chooses its model, with its remembered voice",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await showChooser(page, site, { purpose: "book", language: "en", current: { modelId: KOKORO, voice: "af_bella" } });
      const chosen = async () => {
        const s = await chooserState(page);
        const last = s.log.filter(([how]) => how !== "sample").at(-1);
        return { picked: s.picked, chosenCards: s.chosenCards, voicesOf: s.voicesOf, checked: s.checked, last };
      };
      const expect = (model, voice, how) => ({ picked: [model], chosenCards: [model], voicesOf: [model], checked: [voice], last: [how, model, voice] });
      assert.deepEqual(await chosen(), expect(KOKORO, "af_bella", "drawn"));
      await page.click(pick(SUPERTONIC));
      assert.deepEqual(await chosen(), expect(SUPERTONIC, "M1", "card"));
      await page.click(chip("F3"));
      assert.deepEqual(await chosen(), expect(SUPERTONIC, "F3", "chip"));
      // A click on the facts of a card is a click on its pick button.
      await page.click(`${card(KOKORO)} .voice-count`);
      assert.deepEqual(await chosen(), expect(KOKORO, "af_bella", "card"));
      // The licence link only opens the licence (its navigation is held back here).
      const logged = (await chooserState(page)).log.length;
      await page.eval(`(() => {
        const hold = (event) => event.preventDefault();
        document.addEventListener("click", hold, true);
        document.querySelector(${js(`${card(SUPERTONIC)} .voice-licence`)}).click();
        document.removeEventListener("click", hold, true);
      })()`);
      assert.equal((await chooserState(page)).log.length, logged, "the licence link chose a model");
      await page.click(pick(SUPERTONIC));
      assert.deepEqual(await chosen(), expect(SUPERTONIC, "F3", "card"));
    },
  },
  {
    name: "filters and N more",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await showChooser(page, site, { purpose: "book", language: "en", current: { modelId: KOKORO, voice: "af_heart" } });
      let s = await chooserState(page);
      assert.deepEqual(s.filters, ["All 28", "Female", "Male", "US", "UK"]);
      assert.deepEqual(s.pressed, ["All 28"]);
      assert.equal(s.chips.length, 10);
      assert.equal(s.more, "18 more");
      await clickFilter(page, "UK");
      s = await chooserState(page);
      assert.deepEqual([s.pressed, s.chips.length, s.more], [["UK"], 8, null]);
      // The filter hides the chosen voice; the choice stays.
      assert.deepEqual([s.checked, s.log], [[], [["drawn", KOKORO, "af_heart"]]]);
      await clickFilter(page, "Female");
      s = await chooserState(page);
      assert.deepEqual([s.pressed, s.chips.length, s.more, s.checked], [["Female"], 10, "5 more", ["af_heart"]]);
      await page.click(`${ROOT} .voice-more`);
      s = await chooserState(page);
      assert.deepEqual([s.chips.length, s.more], [15, null]);

      await page.click(pick(SUPERTONIC));
      s = await chooserState(page);
      assert.deepEqual([s.filterGroups, s.chips.length, s.more], [0, 10, null]);

      await showChooser(page, site, { purpose: "text", language: "en", current: null });
      await page.click(pick(POCKET_EN));
      s = await chooserState(page);
      assert.deepEqual([s.voicesOf, s.filterGroups, s.chips.length, s.more], [[POCKET_EN], 0, 10, "16 more"]);
    },
  },
  {
    name: "a clip chip plays, and onSample comes before the clip",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await showChooser(page, site, { purpose: "book", language: "en", current: { modelId: KOKORO, voice: "af_bella" } });
      const heart = `${chip("af_heart")}.has-clip`;
      const playing = () => page.eval(`({
        playing: [...document.querySelectorAll(${js(`${ROOT} .voice-chip.playing`)})].map((c) => c.dataset.voice),
        mark: document.querySelector(${js(`${chip("af_heart")} .voice-chip-play`)})?.textContent ?? null,
      })`);
      assert.deepEqual(await playing(), { playing: [], mark: "▶" });
      await page.click(heart);
      await page.waitFor(`window.__audio.currentTime > 0`, { timeout: 2000, what: "the clip to play" });
      assert.match(await page.eval(`window.__audio.src`), HEART_CLIP);
      assert.deepEqual(await playing(), { playing: ["af_heart"], mark: "■" });
      const { log } = await chooserState(page);
      assert.deepEqual(log.map((entry) => entry[0]), ["drawn", "chip", "sample"]);
      assert.deepEqual(log[1], ["chip", KOKORO, "af_heart"]);
      assert.doesNotMatch(String(log[2][1]), HEART_CLIP, "the sample began after the clip was set");
      await page.click(heart);
      await page.waitFor(`window.__audio.paused`, { timeout: 2000, what: "the clip to stop" });
      assert.deepEqual(await playing(), { playing: [], mark: "▶" });
      assert.equal((await chooserState(page)).log.length, 3, "the second click chose again");
    },
  },
  {
    name: "OmniVoice chips and Describe a voice",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await showChooser(page, site, { purpose: "book", language: "en", current: null }, [{ id: "v1", name: "Low voice", kind: "description" }]);
      await page.click(pick(OMNI));
      const chips = await page.eval(`[...document.querySelectorAll(${js(`${ROOT} .voice-chip`)})].map((c) => [c.textContent, c.dataset.voice])`);
      assert.deepEqual(chips.map(([label]) => label), ["Automatic", "Low voice"]);
      assert.equal(chips[1][1], "own:v1");
      await page.click(`${ROOT} .voice-describe`);
      assert.deepEqual((await chooserState(page)).log.at(-1), ["describe", OMNI]);
      await page.click(pick(KOKORO));
      assert.equal(await page.text(`${ROOT} .voice-no-own`), "This model cannot use a described voice.");
      assert.equal(await page.eval(`document.querySelectorAll(${js(`${ROOT} .voice-describe`)}).length`), 0);
    },
  },
  {
    name: "no model speaks the language",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const shown = await showChooser(page, site, { purpose: "book", language: "fo", current: null });
      assert.equal(shown, null);
      assert.equal(await page.text(ROOT), "No voice on this computer speaks Faroese.");
      const s = await chooserState(page);
      assert.deepEqual([s.models, s.log], [[], []]);
    },
  },
  {
    name: "a stale current falls back",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const shown = await showChooser(page, site, { purpose: "book", language: "en", current: { modelId: "gone-model", voice: "x" } });
      const { recommendedId, voice } = await page.eval(recommendation("book", "en"));
      const badged = await page.eval(`document.querySelector(${js(`${ROOT} .voice-badge`)}).closest(".model-card").dataset.model`);
      const s = await chooserState(page);
      assert.equal(badged, recommendedId);
      assert.deepEqual([s.picked, s.checked], [[recommendedId], [voice]]);
      assert.deepEqual(s.log[0], ["drawn", recommendedId, voice]);
      assert.deepEqual(shown, { modelId: recommendedId, voice });
    },
  },
  {
    name: "a newer show replaces an older one",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await showChooser(page, site, { purpose: "book", language: "en", current: null });
      const shown = await page.eval(`(async () => {
        window.__log = [];
        const older = window.__show({ purpose: "book", language: "en", current: { modelId: ${js(KOKORO)}, voice: "af_bella" } });
        const newer = window.__show({ purpose: "book", language: "en", current: { modelId: ${js(SUPERTONIC)}, voice: "F2" } });
        return [await older, await newer];
      })()`);
      assert.deepEqual(shown, [null, { modelId: SUPERTONIC, voice: "F2" }]);
      const s = await chooserState(page);
      assert.deepEqual([s.picked, s.checked, s.log], [[SUPERTONIC], ["F2"], [["drawn", SUPERTONIC, "F2"]]]);
    },
  },
  {
    name: "the Text tab chooses inline",
    timeout: 120_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`localStorage.removeItem("wasmvoice.choice")`);
      await page.eval(addReadyBook(INLINE_BOOK, [{ title: "One", seconds: 3 }]));
      await page.reload();
      await waitForStart(page);
      await page.click("#tab-text");
      await settled(page, TEXT);
      const order = await page.eval(`(() => {
        const follows = (a, b) => !!(document.getElementById(a).compareDocumentPosition(document.getElementById(b)) & Node.DOCUMENT_POSITION_FOLLOWING);
        return { make: follows("text-voices", "make"), hear: follows("make", "text-hear") };
      })()`);
      assert.deepEqual(order, { make: true, hear: true });
      await page.click(`${TEXT} .model-card[data-model=${js(KOKORO)}] .model-pick`);
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_heart" });

      // A chapter plays in a loop; a clip chip of the Text tab pauses it.
      await page.click("#tab-books");
      await clickBook(page, INLINE_BOOK);
      await waitForBookView(page, INLINE_BOOK);
      await page.click(playButton(1));
      await waitUntilPlaying(page);
      await page.eval(`document.getElementById("audio").loop = true`);
      await page.click("#tab-text");
      await settled(page, TEXT);
      await page.click(`${chipIn(TEXT, KOKORO, "af_heart")}.has-clip`);
      await page.waitFor(`document.getElementById("text-voice-audio").currentTime > 0`, { timeout: 5000, what: "the clip to play" });
      assert.match(await page.eval(`document.getElementById("text-voice-audio").src`), HEART_CLIP);
      assert.equal(await page.eval(`document.getElementById("audio").paused`), true, "the player still plays");
      await page.click(chipIn(TEXT, KOKORO, "af_heart"));
      await removeBook(page, INLINE_BOOK);
    },
  },
  {
    // Review Focus 3.
    name: "a stale saved choice for texts falls back",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const stale = { modelId: "gone-model", voice: "gone" };
      await page.eval(`localStorage.setItem("wasmvoice.choice", ${js(JSON.stringify({ text: stale }))})`);
      await openTextTool(page, site);
      await settled(page, TEXT);
      const found = await page.eval(`(async () => {
        const { defaultVoice, findModel } = await import("/js/catalogue/catalogue.js");
        const catalogue = await (await fetch("/catalogue.json")).json();
        const all = (selector) => [...document.querySelectorAll(${js(TEXT)} + " " + selector)];
        const badged = all(".voice-badge").map((b) => b.closest(".model-card").dataset.model);
        return {
          badged,
          picked: all(".model-pick[aria-checked=true]").map((b) => b.closest(".model-card").dataset.model),
          checked: all(".voice-chip[aria-checked=true]").map((c) => c.dataset.voice),
          voice: badged.length === 1 ? defaultVoice(findModel(catalogue, badged[0]), document.getElementById("language").value) : null,
        };
      })()`);
      assert.equal(found.badged.length, 1, "no single Recommended card");
      assert.deepEqual([found.picked, found.checked], [found.badged, [found.voice]]);
      assert.deepEqual(await storedChoice(page, "text"), stale, "the stale choice was overwritten");
    },
  },
  {
    // Review Focus 5.
    name: "one model for the language",
    timeout: 60_000,
    async run({ page, assert }) {
      await page.choose("#language", "sw");
      await settled(page, TEXT);
      const found = await page.eval(`(() => {
        const all = (selector) => [...document.querySelectorAll(${js(TEXT)} + " " + selector)];
        return {
          models: all(".model-card").map((c) => c.dataset.model),
          picked: all(".model-pick[aria-checked=true]").map((b) => b.closest(".model-card").dataset.model),
          first: all(".voice-chip").slice(0, 1).map(${CHIP_LABEL}),
          describe: all(".voice-describe").length,
          filters: all(".voice-filters").length,
        };
      })()`);
      assert.deepEqual(found, { models: [OMNI], picked: [OMNI], first: ["Automatic"], describe: 1, filters: 0 });
    },
  },
  {
    // Review Focus 1.
    name: "the pane and the Text tab keep their own choices",
    timeout: 120_000,
    async run({ page, site, assert }) {
      await page.eval(`localStorage.setItem("wasmvoice.choice", ${js(JSON.stringify({ book: { modelId: SUPERTONIC, voice: "M3" } }))})`);
      await openTextTool(page, site);
      await page.choose("#language", "en");
      await pickVoice(page, TEXT, KOKORO, "af_bella");
      // The chip's clip plays; in a loop it still plays when the pane opens.
      await page.waitFor(`(() => { const a = document.getElementById("text-voice-audio"); return a.currentTime > 0 && !a.paused; })()`,
        { timeout: 5000, what: "the clip of af_bella" });
      await page.eval(`document.getElementById("text-voice-audio").loop = true`);
      const epub = Buffer.from(shortBook(TWO_PLACES)).toString("base64");
      await page.eval(DROP_ON("#text-pane", [{ name: "two-places.epub", base64: epub }]));
      await page.waitFor(`${visible("voice-pane")} && !!document.querySelector("#voice-rows .model-card")`,
        { timeout: 30_000, what: "the pane of the dropped book" });
      assert.equal(await page.eval(`document.getElementById("text-voice-audio").paused`), true, "the Text tab's clip still plays");
      assert.deepEqual(await chosenIn(page, PANE), { modelId: SUPERTONIC, voice: "M3" });
      await pickVoice(page, PANE, SUPERTONIC, "F2");
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
      await page.click("#tab-text");
      assert.deepEqual(await chosenIn(page, TEXT), { modelId: KOKORO, voice: "af_bella" });
      assert.deepEqual(await storedChoice(page, "text"), { modelId: KOKORO, voice: "af_bella" });
      assert.deepEqual(await storedChoice(page, "book"), { modelId: SUPERTONIC, voice: "M3" });
      await removeBook(page, TWO_PLACES);
    },
  },
];
