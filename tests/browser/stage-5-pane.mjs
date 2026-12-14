// Stage 5 browser checks of the voice pane (site/js/ui/voice-pane.js): a chip for each voice and one bar at the bottom.
// The checks run in order on one page.
import { closeIntro, js, poll, sleep } from "./helpers.mjs";
import { removeBook, shortBook, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { chip, row, visible } from "./stage-3-voices.mjs";

const OMNI = "omnivoice-q8-16";
const TITLE = "Pane Book";

const paneModels = (page) => page.eval(`[...document.querySelectorAll("#voice-rows .voice-row")].map((li) => li.dataset.model)`);

export const paneChecks = [
  {
    name: "chips replace the voice list",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "pane-book.epub", shortBook(TITLE))]);
      await waitForBookView(page, TITLE);
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-row").length > 0`,
        { timeout: 30_000, what: "the rows of the pane" });
      const found = await page.eval(`({
        rows: document.querySelectorAll("#voice-rows .voice-row").length,
        bare: [...document.querySelectorAll("#voice-rows .voice-row")].filter((li) => li.querySelector(".voice-chip") === null).length,
        selects: document.querySelectorAll("#voice-rows select.voice-voice").length,
        old: document.querySelectorAll(".voice-listen, .voice-use, .voice-sample").length,
        small: [...document.querySelectorAll("#voice-rows .voice-chip")].filter((c) => c.getBoundingClientRect().height < 44).length,
        title: document.getElementById("voice-title").textContent,
        groups: [...document.querySelectorAll("#voice-rows .voice-chips")].every((g) => g.getAttribute("role") === "radiogroup" && g.getAttribute("aria-label").startsWith("Voices of ")),
        primary: document.getElementById("voice-primary").textContent,
        checked: document.querySelectorAll("#voice-rows .voice-chip[aria-checked=true]").length,
      })`);
      assert.ok(found.rows > 0);
      assert.deepEqual({ ...found, rows: 0 }, {
        rows: 0, bare: 0, selects: 0, old: 0, small: 0, title: `Choose a voice for "${TITLE}"`, groups: true,
        primary: "Start the audiobook", checked: 1,
      });
    },
  },
  {
    name: "a chip without a clip only selects",
    timeout: 60_000,
    async run({ page, assert }) {
      assert.ok((await paneModels(page)).includes(OMNI), "no OmniVoice row");
      const stored = await page.eval(`document.querySelector(${js(`${row(OMNI)} .voice-size`)}).textContent.endsWith("on this device")`);
      await page.click(chip(OMNI, "auto"));
      assert.equal(await page.eval(`document.querySelector(${js(chip(OMNI, "auto"))}).getAttribute("aria-checked")`), "true");
      assert.match(await page.text("#voice-chosen"), /^Chosen: .*OmniVoice.* · Automatic$/);
      await sleep(3000);
      assert.equal(await page.eval(`performance.getEntriesByType("resource").some((e) => /\\/hf-mirror\\/.*omni/i.test(e.name))`), false,
        "an OmniVoice file was requested");
      if (!stored) assert.match(await page.text("#voice-bar-note"), /^First use downloads /);
      assert.equal(await page.eval(`document.getElementById("voice-hear").hidden`), true, "no sample button without the book sample");
    },
  },
  {
    name: "a clip chip plays at once",
    timeout: 60_000,
    async run({ page, assert }) {
      const KOKORO = "kokoro-82m-q8";
      const mirrorCalls = () => page.eval(`performance.getEntriesByType("resource").filter((e) => e.name.includes("/hf-mirror/")).length`);
      const before = await mirrorCalls();
      const selector = `${row(KOKORO)} .voice-chip.has-clip[data-voice="af_heart"]`;
      assert.equal(await page.eval(`document.querySelector(${js(selector)}) !== null`), true, "no Kokoro chip with a clip");
      await page.click(selector);
      await page.waitFor(`document.getElementById("voice-audio").currentTime > 0`, { timeout: 2000, what: "the clip to play" });
      assert.match(await page.eval(`document.getElementById("voice-audio").src`), /\/clips\/kokoro-82m-q8\/en\/af_heart\.m4a$/);
      assert.equal(await page.eval(`document.querySelector(${js(selector)}).getAttribute("aria-checked")`), "true");
      assert.equal(await mirrorCalls(), before, "a model file was requested");
      await page.click(selector);
      await page.waitFor(`document.getElementById("voice-audio").paused`, { timeout: 2000, what: "the clip to stop" });
    },
  },
  {
    name: "language list for a new book",
    timeout: 120_000,
    async run({ page, assert }) {
      assert.equal(await page.eval(`document.getElementById("voice-language").closest("[hidden]") === null`), true);
      const before = await paneModels(page);
      await page.choose("#voice-language", "fr");
      await poll(() => paneModels(page), (m) => m.length > 0 && m.join() !== before.join(), "the rows of French", 30_000);
      const stored = await poll(() => storedBook(page, TITLE), (b) => /^fr/.test(b?.language ?? ""), "the book in French", 30_000);
      assert.match(stored.language, /^fr/);
      assert.equal(await page.eval(`document.getElementById("voice-language").value`), "fr");
      assert.equal(await page.eval(`document.querySelectorAll("#voice-rows .voice-chip[aria-checked=true]").length`), 1);
      assert.equal((await storedBook(page, TITLE)).state, "choosing");
    },
  },
  {
    name: "the text tool keeps Use this voice",
    timeout: 60_000,
    async run({ page, assert }) {
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
      await removeBook(page, TITLE);
      await page.click("#tab-text");
      await page.click("#change-voice");
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0`,
        { timeout: 10_000, what: "the pane from the Text tool" });
      assert.equal(await page.text("#voice-primary"), "Use this voice");
      assert.equal(await page.text("#voice-hear"), "Listen");
      // A voice with a ready clip needs no Listen button; a chip without a clip does.
      await page.click(chip(OMNI, "auto"));
      assert.equal(await page.eval(`document.getElementById("voice-hear").hidden`), false);
      assert.equal(await page.eval(`document.getElementById("voice-language-field").hidden`), true);
      assert.equal(await page.text("#voice-title"), "Choose a voice");
      await page.click("#voice-close");
    },
  },
];
