// Stage 5 hardening as the person sees it: the book buttons after a failure, the page's start, the Text tool's
// waiting line, and the voices. The engine workers are stand-ins where a check needs a failure (engine-failures.mjs).
import { closeIntro, js, openTextTool, STOPPED } from "./helpers.mjs";
import { SINE_CHAPTER, bookState, clickBook, removeBook, waitForBookView, waitForStart } from "./book-helpers.mjs";
import { FAKE_ENGINE, REAL_ENGINE, startBook } from "./engine-failures.mjs";
import { row, visible } from "./stage-3-voices.mjs";
import { OMNI, openForm, openPane, saveAndBack } from "./stage-4-form.mjs";

const RETRIED = "Retried Book";
const RETRY_ALL = "Try again on all failed chapters";
const WAITING = "Waiting: a book is converting. Your text goes next.";
// The Text tool has no book, so the line names none.
const NO_SAMPLE = "No sample sentence for this language.";
const GONE_BOOK = "Gone Model Book";
const SAVED_VOICE = "Kept Voice";
const status = `document.getElementById("status").textContent`;
const shown = (id) => `!document.getElementById(${js(id)}).hidden`;
const barNote = `document.getElementById("voice-bar-note").textContent`;

export const hardenChecks = [
  {
    name: "one click tries every failed chapter again",
    timeout: 4 * 60_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      const fail = [{ type: "status", phase: "mounting" }, { type: "error", message: "device lost", status: 1, logTail: [] }];
      await page.eval(FAKE_ENGINE(fail));
      try {
        await startBook(page, tmp, RETRIED);
        await page.waitFor(`${bookState(RETRIED)} === "failed"`, { timeout: 180_000, what: `${RETRIED}: failed` });
        await page.waitFor(shown("book-retry-all"), { timeout: 10_000, what: "the try-all button" });
        assert.equal(await page.text("#book-retry-all"), RETRY_ALL);
        assert.ok((await page.eval(`document.getElementById("book-retry-all").getBoundingClientRect().height`)) >= 44);
        assert.equal(await page.eval("window.__engineWorkers"), 2, "one engine run for each chapter");

        // One click: both chapters run again, and the book fails again with the same stand-in.
        await page.eval("window.__engineWorkers = 0");
        await page.click("#book-retry-all");
        await page.waitFor(`window.__engineWorkers === 2 && ${bookState(RETRIED)} === "failed"`,
          { timeout: 60_000, what: "both chapters tried again" });
        await page.waitFor(shown("book-retry-all"), { timeout: 10_000, what: "the try-all button again" });
      } finally {
        await page.eval(REAL_ENGINE);
      }
      await removeBook(page, RETRIED);
    },
  },
  {
    name: "a GPU request that fails shows the cannot-run page",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", {
        source: `if (navigator.gpu) navigator.gpu.requestAdapter = () => Promise.reject(new Error("the GPU process ended"));`,
      });
      try {
        await page.goto(site);
        await page.waitFor(`!!document.querySelector("main.unsupported")`, { timeout: 30_000, what: "the cannot-run page" });
        const missing = await page.eval(`[...document.querySelectorAll("main.unsupported li")].map((li) => li.textContent)`);
        assert.ok(missing.includes("WebGPU"), js(missing));
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    },
  },
  {
    name: "Make shows the waiting line while another job holds the engine",
    timeout: 2 * 60_000,
    async run({ page, site }) {
      await openTextTool(page, site);
      // Another job holds the engine lock, like a device test or another tab.
      await page.eval(`new Promise((granted) => navigator.locks.request("wasmvoice-convert", () => {
        granted(true);
        return new Promise((resolve) => { window.__releaseLock = resolve; });
      }))`);
      try {
        await page.fill("#text", "The lock is held for a moment.");
        await page.click("#make");
        await page.waitFor(`${status} === ${js(WAITING)}`, { timeout: 20_000, what: "the waiting line" });
        await page.click("#cancel");
        await page.waitFor(`${status} === ${js(STOPPED)}`, { timeout: 20_000, what: "Stopped." });
      } finally {
        await page.eval("window.__releaseLock?.()");
      }
    },
  },
  {
    name: "Listen in a language with no sample sentence says so",
    timeout: 60_000,
    async run({ page, site, assert }) {
      // Only OmniVoice speaks Swahili, and no sample sentence is written in it.
      await openTextTool(page, site);
      await page.choose("#language", "sw");
      await page.click("#change-voice");
      await page.waitFor(`${visible("voice-pane")} && !!document.querySelector(${js(row(OMNI))}) && ${shown("voice-hear")}`,
        { timeout: 10_000, what: "the OmniVoice row and Listen" });
      assert.equal(await page.text("#voice-hear"), "Listen");
      await page.click("#voice-hear");
      await page.waitFor(`${barNote} === ${js(NO_SAMPLE)}`, { timeout: 10_000, what: "the no-sample line" });
      assert.equal(await page.text("#voice-hear"), "Listen");
      await page.click("#voice-close");
    },
  },
  {
    name: "a ready book whose model is gone has no empty voice list",
    timeout: 90_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`(async () => {
        const [{ createShelf }, { createOpfsStorage }, { chapterFile }] = await Promise.all([
          import("/js/store/shelf.js"), import("/js/store/opfs.js"), import("/js/jobs/convert-book.js")]);
        const shelf = createShelf(await createOpfsStorage());
        const book = { title: ${js(GONE_BOOK)}, author: "", chapters: [{ title: "One", text: "A made-up line of text." }] };
        const item = await shelf.addBook({ book, language: "en", modelId: "gone-model", voice: "gone-voice", chunkCounts: [1] });
        const sine = ${SINE_CHAPTER};
        await shelf.saveFile(item.id, chapterFile(0), (await sine(24000, 1, "One")).m4a);
        await shelf.update(item.id, (latest) => ({
          state: "ready", seconds: 1, chapters: latest.chapters.map((c) => ({ ...c, state: "ready", done: c.chunks, seconds: 1 })),
        }));
      })()`);
      await page.reload();
      await waitForStart(page);
      await clickBook(page, GONE_BOOK);
      await waitForBookView(page, GONE_BOOK);
      const view = await page.eval(`({
        status: document.getElementById("book-status").textContent,
        voiceList: !document.getElementById("book-voice").closest("label").hidden,
        change: ${shown("book-change-voice")},
      })`);
      assert.deepEqual(view, { status: "", voiceList: false, change: true });
      // Change voice works: the pane offers voices and Use this voice.
      await page.click("#book-change-voice");
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0 &&
        !document.getElementById("voice-primary").disabled`, { timeout: 10_000, what: "the voice pane with a chosen voice" });
      await page.click("#voice-close");
      await removeBook(page, GONE_BOOK);
    },
  },
  {
    name: "a saved voice stays chosen when the voice list cannot be read",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, OMNI);
      // The next walk of the voices folder fails once: after the save, the list cannot be read.
      await page.eval(`(() => {
        const entries = FileSystemDirectoryHandle.prototype.entries;
        FileSystemDirectoryHandle.prototype.entries = function () {
          if (this.name !== "voices") return entries.call(this);
          FileSystemDirectoryHandle.prototype.entries = entries;
          throw new DOMException("The folder could not be read.", "NotReadableError");
        };
      })()`);
      await page.fill("#own-name", SAVED_VOICE);
      const added = await saveAndBack(page, OMNI);
      assert.equal(added.label, SAVED_VOICE);
      assert.equal(await page.text("#own-status"), "");
      await page.click("#voice-close");
      await page.eval(`(async () => {
        const [{ createVoiceStore }, { createOpfsStorage }] = await Promise.all([import("/js/voices/voice-store.js"), import("/js/store/opfs.js")]);
        await createVoiceStore({ storage: await createOpfsStorage() }).remove(${js(added.value.slice("own:".length))});
      })()`);
    },
  },
];
