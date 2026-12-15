// Stage 5 browser checks of the voice pane (site/js/ui/voice-pane.js): a card for each model, a chip for each voice of
// the chosen one, and one bar at the bottom.
// The checks run in order on one page.
import { closeIntro, js, poll, sleep } from "./helpers.mjs";
import { bookState, checkBook, clickBook, removeBook, shortBook, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { PANE, TEXT, card, chipIn, pickCard, pickVoice, settled, visible } from "./stage-3-voices.mjs";
import { TEST_TEXT } from "./texts.mjs";

const OMNI = "omnivoice-q8-16";
const TITLE = "Pane Book";
const CONVERTING = "Converting Book";
const KOKORO = "kokoro-82m-q8";
const BUSY = "A narration is working. Try again when it is done.";
const SAMPLE_WAITING = "Waiting: a book is converting. The sample comes next.";
const BLOB_PLAYS = `(() => {
  const a = document.getElementById("voice-audio");
  return a.src.startsWith("blob:") && !a.paused && a.currentTime > 0 && a.duration > 0.5;
})()`;

const paneModels = (page) => page.eval(`[...document.querySelectorAll("#voice-rows .model-card")].map((c) => c.dataset.model)`);

export const paneChecks = [
  {
    name: "cards and chips replace the rows",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "pane-book.epub", shortBook(TITLE))]);
      await waitForBookView(page, TITLE);
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .model-card").length > 0`,
        { timeout: 30_000, what: "the cards of the pane" });
      const found = await page.eval(`(() => {
        const cards = [...document.querySelectorAll("#voice-rows .model-card")];
        const groups = [...document.querySelectorAll("#voice-rows .voice-chips")];
        return {
          cards: cards.length,
          picks: cards.every((c) => c.querySelector(".model-pick[role=radio]") !== null),
          picked: document.querySelectorAll("#voice-rows .model-pick[aria-checked=true]").length,
          groups: groups.length,
          group: groups.every((g) => g.getAttribute("role") === "radiogroup" && g.getAttribute("aria-label").startsWith("Voices of ")),
          selects: document.querySelectorAll("#voice-rows select.voice-voice").length,
          old: document.querySelectorAll(".voice-listen, .voice-use, .voice-sample").length,
          small: [...document.querySelectorAll("#voice-rows .voice-chip")].filter((c) => c.getBoundingClientRect().height < 44).length,
          title: document.getElementById("voice-title").textContent,
          primary: document.getElementById("voice-primary").textContent,
          checked: document.querySelectorAll("#voice-rows .voice-chip[aria-checked=true]").length,
        };
      })()`);
      assert.ok(found.cards > 0);
      assert.deepEqual({ ...found, cards: 0 }, {
        cards: 0, picks: true, picked: 1, groups: 1, group: true, selects: 0, old: 0, small: 0, title: `Choose a voice for "${TITLE}"`,
        primary: "Start the audiobook", checked: 1,
      });
    },
  },
  {
    name: "a chip without a clip only selects",
    timeout: 60_000,
    async run({ page, assert }) {
      assert.ok((await paneModels(page)).includes(OMNI), "no OmniVoice card");
      const stored = await page.eval(`document.querySelector(${js(`${card(PANE, OMNI)} .voice-size`)}).textContent.endsWith("on this device")`);
      await pickVoice(page, PANE, OMNI, "auto");
      assert.equal(await page.eval(`document.querySelector(${js(chipIn(PANE, OMNI, "auto"))}).getAttribute("aria-checked")`), "true");
      assert.match(await page.text("#voice-chosen"), /^Chosen: .*OmniVoice.* · Automatic$/);
      await sleep(3000);
      assert.equal(await page.eval(`performance.getEntriesByType("resource").some((e) => /\\/hf-mirror\\/.*omni/i.test(e.name))`), false,
        "an OmniVoice file was requested");
      if (!stored) {
        // The card and the bar give the model's size in one unit.
        const size = (await page.text(`${card(PANE, OMNI)} .voice-size`)).replace(/ · on this device$/, "");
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
      await pickCard(page, PANE, KOKORO);
      const selector = `${chipIn(PANE, KOKORO, "af_heart")}.has-clip`;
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
      await pickCard(page, PANE, KOKORO);
      const selector = `${chipIn(PANE, KOKORO, "af_heart")}.has-clip`;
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
      await pickVoice(page, PANE, OMNI, "auto");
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
      // The check book's long middle chapter keeps it converting while the sample waits for a run boundary.
      await page.setFiles("#book-file", [await tmpFile(tmp, "converting-book.epub", checkBook(CONVERTING))]);
      await waitForBookView(page, CONVERTING);
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0`,
        { timeout: 30_000, what: "the pane of the second book" });
      await pickVoice(page, PANE, KOKORO, "af_heart");
      await page.click("#voice-primary");
      await page.waitFor(`/^converting/.test(${bookState(CONVERTING)})`, { timeout: 120_000, what: "the second book to convert" });
      await clickBook(page, TITLE);
      await waitForBookView(page, TITLE);
      await page.click("#book-choose");
      await page.waitFor(`${visible("voice-pane")} && !document.getElementById("voice-hear").hidden`, { timeout: 10_000, what: "the pane of the first book" });
      await pickVoice(page, PANE, KOKORO, "af_heart");
      // Each line of the bar from before the click; the state of the converting book at the click.
      const atClick = await page.eval(`(() => {
        const notes = window.notes = [];
        new MutationObserver((records) => {
          for (const record of records) for (const node of record.addedNodes) notes.push(node.textContent);
        }).observe(document.getElementById("voice-bar-note"), { childList: true, characterData: true, subtree: true });
        const state = ${bookState(CONVERTING)};
        document.getElementById("voice-hear").click();
        return state;
      })()`);
      assert.match(atClick, /^converting/);
      await page.waitFor(BLOB_PLAYS, { timeout: 180_000, what: "the book sample to play" });
      const notes = await page.eval("window.notes");
      assert.deepEqual(notes.slice(0, 2), ["Starting.", SAMPLE_WAITING], `the bar's lines: ${js(notes)}`);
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
      await poll(() => paneModels(page), (m) => m.length > 0 && m.join() !== before.join(), "the cards of French", 30_000);
      const stored = await poll(() => storedBook(page, TITLE), (b) => /^fr/.test(b?.language ?? ""), "the book in French", 30_000);
      assert.match(stored.language, /^fr/);
      assert.equal(await page.eval(`document.getElementById("voice-language").value`), "fr");
      assert.equal(await page.eval(`document.querySelectorAll("#voice-rows .voice-chip[aria-checked=true]").length`), 1);
      assert.equal((await storedBook(page, TITLE)).state, "choosing");
    },
  },
  {
    name: "the Text tab has cards, chips and Hear it, and no Change voice",
    timeout: 60_000,
    async run({ page, assert }) {
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
      await removeBook(page, TITLE);
      // The check book of "while a book converts" still converts: it goes, so it holds no engine in later checks.
      await removeBook(page, CONVERTING);
      await page.click("#tab-text");
      await settled(page, TEXT);
      const tab = () => page.eval(`({
        gone: ["change-voice", "voice", "licence"].filter((id) => document.getElementById(id) !== null),
        cards: document.querySelectorAll("#text-voices .model-card").length > 0,
        chips: document.querySelectorAll("#text-voices .voice-chip").length > 0,
        hear: document.getElementById("text-hear").checkVisibility(),
        label: document.getElementById("text-hear").textContent,
      })`);
      const expected = { gone: [], cards: true, chips: true, hear: true, label: "Hear it" };
      assert.deepEqual(await tab(), expected);
      // Hear it is there for a voice with no ready clip and for one with a clip.
      await pickVoice(page, TEXT, OMNI, "auto");
      assert.deepEqual(await tab(), expected, "OmniVoice");
      await pickCard(page, TEXT, KOKORO);
      assert.equal(await page.eval(`!!document.querySelector("#text-voices .voice-chip.has-clip[aria-checked=true]")`), true, "no chosen clip chip");
      assert.deepEqual(await tab(), expected, "Kokoro");
    },
  },
];
