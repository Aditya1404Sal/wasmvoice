// Stage 5 browser checks of Choose, then Start (site/js/ui/books-tool.js, ui/book-view.js): a new book waits in
// "choosing" until Start. The checks run in order on one page.
import { closeIntro, js, poll, sleep } from "./helpers.mjs";
import {
  DROP_ON, bookState, clickBook, removeBook, shortBook, startNewBook, stateOf, storedBook, tmpFile, waitForBookView, waitForStart,
} from "./book-helpers.mjs";
import { chip, row, storedChoice, visible } from "./stage-3-voices.mjs";

const SUPERTONIC = "supertonic-3-f16";
const ONE = "Choosing One";
const TWO = "Choosing Two";
const FIRST = "Drop First";
const SECOND = "Drop Second";
const LANGUAGE = "Choosing French";
const SHORT = "Short Space";
const WORKING = /^(waiting|converting|ready)/;
const DROP_A = ["Drop A One", "Drop A Two"];
const DROP_B = ["Drop B One", "Drop B Two"];

const hidden = (id) => `document.getElementById(${js(id)}).hidden`;
/** The files of one drop: a short EPUB for each title. */
const epubFiles = (titles) => titles.map((t) => ({
  name: `${t.toLowerCase().replaceAll(" ", "-")}.epub`, base64: Buffer.from(shortBook(t)).toString("base64"),
}));
const paneTitle = (title) => `Choose a voice for "${title}"`;

/** Drops the books on the book pane, waits for the pane of the first one, and closes it. */
async function dropAndClose(page, titles, assert) {
  assert.deepEqual(await page.eval(DROP_ON("#books-pane", epubFiles(titles))), { dragover: true, drop: true });
  await page.waitFor(`${visible("voice-pane")} && document.getElementById("voice-title").textContent === ${js(paneTitle(titles[0]))}`,
    { timeout: 30_000, what: `the pane for ${titles[0]}` });
  await page.click("#voice-close");
  await page.waitFor(`!${hidden("books-pane")}`, { timeout: 10_000, what: "the book view" });
}

export const chooseChecks = [
  {
    name: "a dropped book waits for a voice",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "choosing-one.epub", shortBook(ONE))]);
      await waitForBookView(page, ONE);
      const stored = await poll(() => storedBook(page, ONE), Boolean, "the stored book");
      assert.equal(stored.state, "choosing");
      await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the voice pane" });
      await sleep(3000);
      assert.equal(await page.eval(`performance.getEntriesByType("resource").some((e) => /\\/\\/[^/]+\\/engine\\/|engine-worker/.test(e.name))`), false,
        "the engine started");
      assert.match(await stateOf(page, ONE), /Choose a voice/);
    },
  },
  {
    name: "closing the pane keeps the book waiting",
    timeout: 120_000,
    async run({ page, assert }) {
      await page.click("#voice-close");
      await page.waitFor(`!${hidden("book-start")}`, { timeout: 10_000, what: "the Start button" });
      assert.match(await page.text("#book-start"), /^Start with /);
      await page.reload();
      await waitForStart(page);
      await clickBook(page, ONE);
      await waitForBookView(page, ONE);
      assert.equal((await storedBook(page, ONE)).state, "choosing");
      assert.equal(await page.eval(hidden("book-pause")), true);
      assert.equal(await page.eval(hidden("book-change-voice")), true);
      assert.equal(await page.text("#book-progress"), "This book waits for a voice.");
    },
  },
  {
    name: "start converts with the chosen voice",
    timeout: 120_000,
    async run({ page, assert }) {
      await page.click("#book-start");
      await page.waitFor(`${WORKING}.test(${bookState(ONE)})`, { timeout: 60_000, what: "the book to start" });
      const stored = await storedBook(page, ONE);
      assert.deepEqual(await storedChoice(page, "book"), { modelId: stored.modelId, voice: stored.voice });
      await removeBook(page, ONE);
    },
  },
  {
    name: "two books in one drop",
    timeout: 180_000,
    async run({ page, assert }) {
      // One drop of two files on the book pane.
      assert.deepEqual(await page.eval(DROP_ON("#books-pane", epubFiles([FIRST, SECOND]))), { dragover: true, drop: true });
      await page.waitFor(`${visible("voice-pane")} && document.querySelector(${js(`${row(SUPERTONIC)} .voice-chip`)})`,
        { timeout: 30_000, what: "the pane for the first book" });
      await waitForBookView(page, FIRST);
      await page.click(chip(SUPERTONIC, "F1"));
      await page.click("#voice-primary");
      await poll(() => storedBook(page, FIRST), (b) => b?.state !== "choosing", "the first book to start", 60_000);
      const first = await storedBook(page, FIRST);
      assert.deepEqual([first.modelId, first.voice], [SUPERTONIC, "F1"]);
      await waitForBookView(page, SECOND);
      await page.waitFor(visible("voice-pane"), { timeout: 30_000, what: "the pane for the second book" });
      const second = await poll(() => storedBook(page, SECOND), (b) => b?.voice === "F1", "the second book to follow the choice", 30_000);
      assert.deepEqual([second.state, second.modelId, second.voice], ["choosing", SUPERTONIC, "F1"]);
      await page.click("#voice-close");
      await removeBook(page, FIRST);
      await removeBook(page, SECOND);
    },
  },
  {
    name: "start opens the next book of the same drop",
    timeout: 180_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      // Drop A, then drop B; then Start on the first book of the older drop A.
      await dropAndClose(page, DROP_A, assert);
      await dropAndClose(page, DROP_B, assert);
      await clickBook(page, DROP_A[0]);
      await waitForBookView(page, DROP_A[0]);
      await page.waitFor(`!${hidden("book-start")}`, { timeout: 10_000, what: "the Start button" });
      await page.click("#book-start");
      await page.waitFor(visible("voice-pane"), { timeout: 30_000, what: "the pane for the next book" });
      assert.equal(await page.text("#voice-title"), paneTitle(DROP_A[1]));
      await waitForBookView(page, DROP_A[1]);
      // Drop A has no other book that waits: its last Start opens no pane, though drop B still waits.
      await page.waitFor(`document.querySelector(${js(`${row(SUPERTONIC)} .voice-chip`)}) && !document.getElementById("voice-primary").disabled`,
        { timeout: 30_000, what: "the pane rows" });
      await page.click("#voice-primary");
      await poll(() => storedBook(page, DROP_A[1]), (b) => b?.state !== "choosing", `${DROP_A[1]} to start`, 60_000);
      await sleep(2000);
      assert.equal(await page.eval(hidden("voice-pane")), true, "a pane opened for a book of another drop");
      for (const title of DROP_B) assert.equal((await storedBook(page, title)).state, "choosing");
      for (const title of [...DROP_A, ...DROP_B]) await removeBook(page, title);
    },
  },
  {
    name: "a language change while choosing asks nothing",
    timeout: 120_000,
    async run({ page, tmp, assert }) {
      await page.setFiles("#book-file", [await tmpFile(tmp, "choosing-french.epub", shortBook(LANGUAGE))]);
      await waitForBookView(page, LANGUAGE);
      await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the voice pane" });
      await page.click("#voice-close");
      const dialogs = page.dialogs.length;
      await page.choose("#book-language", "fr");
      const book = await poll(() => storedBook(page, LANGUAGE), (b) => b?.language === "fr", "the French book");
      assert.deepEqual(page.dialogs.slice(dialogs), []);
      assert.equal(book.state, "choosing");
      const catalogue = await page.eval(`fetch("/catalogue.json").then((r) => r.json())`);
      const entry = catalogue.models.find((m) => m.id === book.modelId);
      assert.ok(entry && "fr" in entry.languages, `${book.modelId} does not speak French`);
      await page.waitFor(`document.getElementById("book-model").textContent === ${js(entry.name)}`,
        { timeout: 10_000, what: "the model of the book" });
      assert.equal(await page.text("#book-progress"), "This book waits for a voice.");
      await removeBook(page, LANGUAGE);
    },
  },
  {
    name: "start with short space keeps choosing",
    timeout: 120_000,
    async run({ page, tmp, assert }) {
      await page.setFiles("#book-file", [await tmpFile(tmp, "short-space.epub", shortBook(SHORT))]);
      await waitForBookView(page, SHORT);
      await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the voice pane" });
      await page.click("#voice-close");
      await page.waitFor(`!${hidden("book-start")}`, { timeout: 10_000, what: "the Start button" });
      await page.eval(`navigator.storage.estimate = async () => ({ quota: 1e6, usage: 9e5 })`);
      await page.click("#book-start");
      await page.waitFor(`document.getElementById("book-status").classList.contains("error")`,
        { timeout: 30_000, what: "the space message" });
      assert.equal((await storedBook(page, SHORT)).state, "choosing");
      await page.reload();
      await waitForStart(page);
      await removeBook(page, SHORT);
    },
  },
];
