// Stage 5 browser checks of the voice pane (site/js/ui/voice-pane.js): a chip for each voice and one bar at the bottom.
// The checks run in order on one page.
import { closeIntro, js, poll, sleep } from "./helpers.mjs";
import { bookState, clickBook, removeBook, shortBook, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { chip, row, visible } from "./stage-3-voices.mjs";
import { TEST_TEXT } from "./texts.mjs";

const OMNI = "omnivoice-q8-16";
const TITLE = "Pane Book";
const CONVERTING = "Converting Book";
const KOKORO = "kokoro-82m-q8";
const BUSY = "A narration is working. Try again when it is done.";
const BLOB_PLAYS = `(() => {
  const a = document.getElementById("voice-audio");
  return a.src.startsWith("blob:") && !a.paused && a.currentTime > 0 && a.duration > 0.5;
})()`;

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
      if (!stored) {
        // The row and the bar give the model's size in one unit.
        const size = (await page.text(`${row(OMNI)} .voice-size`)).replace(/ · on this device$/, "");
        assert.equal(await page.text("#voice-bar-note"), `First use downloads ${size}`);
      }
      assert.equal(await page.eval(`document.getElementById("voice-hear").hidden`), false, "the book sample button is offered");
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
    name: "a clip gives way to the book sample",
    timeout: 180_000,
    async run({ page, assert }) {
      const selector = `${chip(KOKORO, "af_heart")}.has-clip`;
      await page.click(selector);
      await page.waitFor(`document.getElementById("voice-audio").currentTime > 0`, { timeout: 5000, what: "the clip to play" });
      assert.equal(await page.eval(`document.getElementById("voice-hear").hidden`), false, "no book sample button");
      await page.click("#voice-hear");
      assert.equal(await page.eval(`document.querySelectorAll("#voice-rows .voice-chip.playing").length`), 0, "the clip still plays");
      assert.equal(await page.text("#voice-hear"), "Stop");
      assert.notEqual(await page.text("#voice-bar-note"), "Stopped.");
      await page.waitFor(BLOB_PLAYS, { timeout: 170_000, what: "the book sample to play" });
      await page.click("#voice-hear");
      await page.waitFor(`document.getElementById("voice-audio").paused && document.getElementById("voice-bar-note").textContent === "Stopped."`,
        { timeout: 5000, what: "the sample to stop" });
    },
  },
  {
    name: "hear it read from your book",
    timeout: 180_000,
    async run({ page, assert }) {
      assert.equal(await page.text("#voice-hear"), "Hear it read from your book");
      await page.click("#voice-hear");
      await page.waitFor(BLOB_PLAYS, { timeout: 120_000, what: "the book sample to play" });
      assert.match(await page.eval(`document.getElementById("voice-audio").src`), /^blob:/);
      await page.click("#voice-hear");
      await page.waitFor(`document.getElementById("voice-audio").paused`, { timeout: 5000, what: "the sample to stop" });
    },
  },
  {
    name: "a book sample stopped by another voice leaves no busy line",
    timeout: 180_000,
    async run({ page, assert }) {
      await page.click("#voice-hear");
      await page.waitFor(`document.getElementById("voice-bar-note").textContent === "Making the sample."`,
        { timeout: 120_000, what: "the book sample at work" });
      // Another voice while the sample is made: the sample stops; no narration runs.
      await page.click(chip(OMNI, "auto"));
      assert.notEqual(await page.text("#voice-bar-note"), BUSY);
      await page.waitFor(`!document.getElementById("voice-hear").disabled`, { timeout: 60_000, what: "Hear on" });
      await sleep(1000);
      assert.notEqual(await page.text("#voice-bar-note"), BUSY);
      assert.equal(await page.eval(`document.getElementById("voice-hear").disabled`), false);
    },
  },
  {
    name: "a narration blocks the book sample",
    timeout: 240_000,
    async run({ page, assert }) {
      // The narration starts from the Text tool under the open pane: Hear is off before any click, and says why.
      await page.eval(`(() => {
        const text = document.getElementById("text");
        text.value = ${js([TEST_TEXT, TEST_TEXT, TEST_TEXT, TEST_TEXT].join("\n\n"))};
        text.dispatchEvent(new Event("input", { bubbles: true }));
        document.getElementById("make").click();
      })()`);
      await page.waitFor(`document.getElementById("make").disabled`, { timeout: 10_000, what: "the narration to start" });
      await page.waitFor(`document.getElementById("voice-hear").disabled && document.getElementById("voice-bar-note").textContent === ${js(BUSY)}`,
        { timeout: 10_000, what: "Hear off with the busy message" });
      assert.equal(await page.text("#voice-hear"), "Hear it read from your book");
      await page.waitFor(`!document.getElementById("make").disabled`, { timeout: 200_000, what: "the narration to end" });
      await page.waitFor(`${visible("voice-pane")}`, { timeout: 5000, what: "the pane to stay" }).catch(async () => {
        await page.click("#tab-books");
        await clickBook(page, TITLE);
        await waitForBookView(page, TITLE);
        await page.click("#book-choose");
        await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the pane of the book" });
      });
      await page.waitFor(`!document.getElementById("voice-hear").disabled && ${js(BUSY)} !== document.getElementById("voice-bar-note").textContent`,
        { timeout: 10_000, what: "Hear on again" });
    },
  },
  {
    name: "while a book converts",
    timeout: 300_000,
    async run({ page, tmp, assert }) {
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
      await page.setFiles("#book-file", [await tmpFile(tmp, "converting-book.epub", shortBook(CONVERTING))]);
      await waitForBookView(page, CONVERTING);
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0`,
        { timeout: 30_000, what: "the pane of the second book" });
      await page.click(chip(KOKORO, "af_heart"));
      await page.click("#voice-primary");
      await page.waitFor(`/^(converting|ready)/.test(${bookState(CONVERTING)})`, { timeout: 120_000, what: "the second book to convert" });
      await clickBook(page, TITLE);
      await waitForBookView(page, TITLE);
      await page.click("#book-choose");
      await page.waitFor(`${visible("voice-pane")} && !document.getElementById("voice-hear").hidden`, { timeout: 10_000, what: "the pane of the first book" });
      await page.click(chip(KOKORO, "af_heart"));
      await page.click("#voice-hear");
      await page.waitFor(BLOB_PLAYS, { timeout: 180_000, what: "the book sample to play" });
      assert.match(await page.eval(bookState(CONVERTING)), /^(converting|ready)/);
      await page.click("#voice-hear");
      await page.waitFor(`document.getElementById("voice-audio").paused`, { timeout: 5000, what: "the sample to stop" });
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
