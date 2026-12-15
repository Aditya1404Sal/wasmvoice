// Stage 5 hardening as the person sees it: the book buttons after a failure, the page's start, the Text tool's
// waiting line, and the voices. The engine workers are stand-ins where a check needs a failure (engine-failures.mjs).
import { closeIntro, js, mark, openTextTool, poll, sleep, STOPPED } from "./helpers.mjs";
import { ANDROID_METADATA, ANDROID_UA, setVisibility } from "./stage-2-jobs.mjs";
import {
  SINE_CHAPTER, bookState, bookTitleButton, clickBook, playButton, removeBook, storedBook, waitForBookView, waitForStart,
} from "./book-helpers.mjs";
import { FAKE_ENGINE, REAL_ENGINE, startBook } from "./engine-failures.mjs";
import { TEXT, settled, visible } from "./stage-3-voices.mjs";
import { OMNI, openForm, openTextChooser, saveAndBack } from "./stage-4-form.mjs";

const RETRIED = "Retried Book";
const RETRY_ALL = "Try again on all failed chapters";
const WAITING = "Waiting: a book is converting. Your text goes next.";
// The Text tool has no book, so the line names none.
const NO_SAMPLE = "No sample sentence for this language.";
const GONE_BOOK = "Gone Model Book";
const SAVED_VOICE = "Kept Voice";
const status = `document.getElementById("status").textContent`;
const shown = (id) => `!document.getElementById(${js(id)}).hidden`;
const KEY_CODES = { Tab: 9, Escape: 27 };
/** Presses a key as the keyboard does. */
async function press(page, key) {
  for (const type of ["rawKeyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: KEY_CODES[key] });
  }
}
/** Page code: the focused element is inside #intro (the body counts: the focus left the page for the browser). */
const focusInIntro = `(document.activeElement === document.body || document.getElementById("intro").contains(document.activeElement))`;
/** Page code: which tab is the current one (its "on" class and aria-current), and the texts of the h2 headings on view. */
const TABS_AND_HEADINGS = `({
  tabs: ["tab-books", "tab-text"].map((id) => document.getElementById(id))
    .filter((tab) => tab.classList.contains("on") || tab.hasAttribute("aria-current")).map((tab) => tab.id),
  headings: [...document.querySelectorAll("h2")].filter((h) => h.checkVisibility()).map((h) => h.textContent),
})`;

/**
 * Page code: puts a ready book on the shelf, a sine chapter of `seconds` for each chapter title; answers its id.
 * @param {string} title @param {{ title: string, seconds: number }[]} chapters
 */
export const addReadyBook = (title, chapters) => `(async () => {
  const [{ createShelf }, { createOpfsStorage }, { chapterFile }] = await Promise.all([
    import("/js/store/shelf.js"), import("/js/store/opfs.js"), import("/js/jobs/convert-book.js")]);
  const shelf = createShelf(await createOpfsStorage());
  const chapters = ${js(chapters)};
  const book = { title: ${js(title)}, author: "", chapters: chapters.map((c) => ({ title: c.title, text: "A made-up line of text." })) };
  const item = await shelf.addBook({ book, language: "en", modelId: "supertonic-3-f16", voice: "M1", chunkCounts: chapters.map(() => 1) });
  const sine = ${SINE_CHAPTER};
  for (const [i, c] of chapters.entries()) await shelf.saveFile(item.id, chapterFile(i), (await sine(24000, c.seconds, c.title)).m4a);
  await shelf.update(item.id, (latest) => ({
    state: "ready", seconds: chapters.reduce((sum, c) => sum + c.seconds, 0),
    chapters: latest.chapters.map((c, i) => ({ ...c, state: "ready", done: c.chunks, seconds: chapters[i].seconds })),
  }));
  return item.id;
})()`;
const FOCUS_BOOK = "Focus Book";
const TABS_BOOK = "Tabs Book";
// The book's own voice, chosen again: the shelf, the book view and an open Manage are drawn again.
const REDRAW = `document.getElementById("book-voice").dispatchEvent(new Event("change"))`;

/** Focuses the element that `find` (page code) gives, draws the lists again, and answers whether its new twin has the focus. */
async function keepsFocus(page, find, what) {
  await page.eval(`(() => { window.__focused = ${find}; window.__focused.focus(); })()`);
  if (!(await page.eval(`document.activeElement === window.__focused`))) throw new Error(`${what} takes no focus`);
  await page.eval(REDRAW);
  await page.waitFor(`!window.__focused.isConnected`, { timeout: 10_000, what: `a new drawing of ${what}` });
  return page.eval(`(() => {
    const now = ${find};
    return now === document.activeElement || (document.activeElement.outerHTML ?? "").slice(0, 120);
  })()`);
}

/** Page code: writes a made-up file under models/<id>/ for each id, for Manage's Voice models list. */
const FAKE_MODEL_FILES = (ids) => `(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  const storage = await createOpfsStorage();
  for (const id of ${js(ids)}) {
    await storage.append("models/" + id + "/made-up.bin", new Uint8Array(1024));
    await storage.flush("models/" + id + "/made-up.bin");
  }
})()`;
/** Page code: the paths still stored under models/<id>/. */
const modelFiles = (id) => `(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  return (await (await createOpfsStorage()).list("models/" + ${js(id)} + "/")).map((f) => f.path);
})()`;
/** Page code: the Remove button and the note of a Manage row. */
const manageButton = (id) => `document.querySelector(${js(`#manage-pane .manage-remove[data-id="${id}"]`)})`;
const manageNote = (id) => `(${manageButton(id)}?.closest("li").querySelector(".manage-note")?.textContent ?? "")`;
const IN_USE = "In use. You can remove it when the job is done.";

/** Opens Manage with made-up files for the first two models of the catalogue; answers their row ids. */
async function manageWithModels(page, site) {
  await page.goto(site);
  await closeIntro(page);
  const ids = await page.eval(`fetch("/catalogue.json").then((r) => r.json()).then((c) => c.models.slice(0, 2).map((m) => m.id))`);
  await page.eval(FAKE_MODEL_FILES(ids));
  await page.click("#manage");
  await page.waitFor(ids.map((id) => `${manageButton(`model:${id}`)}?.disabled === false`).join(" && "),
    { timeout: 10_000, what: "both made-up models in Manage" });
  return ids;
}

/** Page code: engine workers that start and then wait; window.__engineFail() makes each waiting run fail like a lost device. */
const HELD_ENGINE = `(() => {
  window.__RealWorker ??= window.Worker;
  const Real = window.__RealWorker;
  window.__engineRuns = [];
  window.__engineFail = () => { for (const fail of window.__engineRuns.splice(0)) fail(); };
  window.Worker = function (url, options) {
    if (!String(url).startsWith("/js/engine/engine-worker.js")) return new Real(url, options);
    const fake = {
      onmessage: null, onerror: null, onmessageerror: null, terminate() {},
      postMessage() {
        setTimeout(() => fake.onmessage?.({ data: { type: "status", phase: "mounting" } }));
        window.__engineRuns.push(() => fake.onmessage?.({ data: { type: "error", message: "device lost", status: 1, logTail: [] } }));
      },
    };
    return fake;
  };
})()`;
const PHONE_BOOK = "Phone Message Book";
const PHONE_MESSAGE = "On a phone, the work pauses while the page is in the background. It goes on now.";
const bookStatus = `document.getElementById("book-status").textContent`;

/**
 * Page code for the lab: engine workers that answer each line with half a second of silence; the second line of a run
 * has no time (no TIMING line). window.__engineArgs keeps the last run's arguments.
 */
const LAB_ENGINE = `(async () => {
  const { encodeWav } = await import("/js/audio/wav.js");
  const wav = encodeWav({ sampleRate: 24000, channels: 1, pcm: new Int16Array(12000) });
  window.__RealWorker ??= window.Worker;
  const Real = window.__RealWorker;
  window.Worker = function (url, options) {
    if (!String(url).startsWith("/js/engine/engine-worker.js")) return new Real(url, options);
    const fake = {
      onmessage: null, onerror: null, onmessageerror: null, terminate() {},
      postMessage({ args, lines }) {
        window.__engineArgs = args;
        const wallMs = lines.map((_, i) => (i === 1 ? NaN : 100));
        setTimeout(() => {
          lines.forEach((_, index) => fake.onmessage?.({ data: { type: "line", index, wav: wav.slice(), wallMs: wallMs[index] } }));
          fake.onmessage?.({ data: { type: "done", wallMs, initMs: 1, mountMs: 1 } });
        });
      },
    };
    return fake;
  };
})()`;
const labRow = (item) => `([...document.querySelectorAll("#results tr")].findLast((tr) => tr.cells[1]?.textContent === ${js(item)})?.cells[2].textContent ?? null)`;

export const hardenChecks = [
  {
    name: "the lab says when the catalogue cannot be read",
    timeout: 60_000,
    async run({ page, site }) {
      const off = page.on("Fetch.requestPaused", ({ requestId }) => {
        page.send("Fetch.fulfillRequest", { requestId, responseCode: 500, responseHeaders: [], body: "" }).catch(() => {});
      });
      await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/catalogue.json" }] });
      try {
        await page.goto(`${site}lab/`);
        await page.waitFor(`/^The catalogue could not be read/.test(document.getElementById("status").textContent)`,
          { timeout: 10_000, what: "the catalogue line" });
      } finally {
        off();
        await page.send("Fetch.disable");
      }
    },
  },
  {
    name: "the lab speaks with the default voice, shows no NaN speed and keeps one player",
    timeout: 3 * 60_000,
    async run({ page, site, assert }) {
      await page.goto(`${site}lab/`);
      await page.waitFor(`document.getElementById("status").textContent === "Ready."`, { timeout: 30_000, what: "the lab" });
      await page.eval(LAB_ENGINE);
      await page.eval(`(() => {
        window.__revoked = [];
        const revoke = URL.revokeObjectURL;
        URL.revokeObjectURL = (url) => { window.__revoked.push(url); revoke(url); };
      })()`);
      const kokoro = `[...document.querySelectorAll("#speak button")].find((b) => b.textContent.includes("Kokoro"))`;
      const speakOnce = async () => {
        await page.click(await mark(page, kokoro, "lab-kokoro"));
        await page.waitFor(`/: (done|failed)/.test(document.getElementById("status").textContent)`, { timeout: 120_000, what: "the Speak run" });
        assert.match(await page.text("#status"), /: done\.$/);
      };
      await speakOnce();
      assert.ok((await page.eval("window.__engineArgs")).includes("af_heart"), `the voice: ${js(await page.eval("window.__engineArgs"))}`);
      assert.equal(await page.eval(labRow("speed (audio seconds / work seconds)")), "unknown: a line has no time");
      const first = await page.eval(`document.querySelector("#player audio").src`);
      await speakOnce();
      assert.equal(await page.eval(`document.querySelectorAll("#player audio").length`), 1, "a player for each run");
      assert.ok(await page.eval(`window.__revoked.includes(${js(first)})`), "the first run's audio URL is not revoked");
      await page.eval(REAL_ENGINE);
    },
  },
  {
    name: "the phone message shows only on the book's own view while the book still converts",
    timeout: 5 * 60_000,
    async run({ page, site, tmp, assert }) {
      await page.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA, userAgentMetadata: ANDROID_METADATA });
      try {
        await page.goto(site);
        await closeIntro(page);
        assert.equal(await page.eval(`navigator.userAgentData?.mobile`), true);
        // Both chapters fail once; then only chapter 2 is tried again, so the book ends with that run.
        await page.eval(FAKE_ENGINE([{ type: "status", phase: "mounting" }, { type: "error", message: "device lost", status: 1, logTail: [] }], { numbered: true }));
        await startBook(page, tmp, PHONE_BOOK);
        await page.waitFor(`${bookState(PHONE_BOOK)} === "failed"`, { timeout: 180_000, what: `${PHONE_BOOK}: failed` });
        await page.eval(HELD_ENGINE);
        await page.click("#chapters li.chapter:nth-child(2) .chapter-retry");
        await page.waitFor(`/^converting/.test(${bookState(PHONE_BOOK)}) && window.__engineRuns.length === 1`,
          { timeout: 30_000, what: `${PHONE_BOOK}: chapter 2 in work` });

        // The Text tool is shown while the page is in the background and back: the book view gets no message.
        await page.click("#tab-text");
        await setVisibility(page, "hidden");
        await setVisibility(page, "visible");
        await sleep(1000);
        await page.click("#tab-books");
        assert.notEqual(await page.eval(bookStatus), PHONE_MESSAGE, "the message went to a book view that was not shown");

        // The book ends while the page is in the background: nothing goes on, so no message.
        await setVisibility(page, "hidden");
        await page.eval("window.__engineFail()");
        await page.waitFor(`${bookState(PHONE_BOOK)} === "failed"`, { timeout: 30_000, what: `${PHONE_BOOK}: failed again` });
        await setVisibility(page, "visible");
        await sleep(1000);
        assert.notEqual(await page.eval(bookStatus), PHONE_MESSAGE, "the message came for a book that ended");
      } finally {
        await page.eval(REAL_ENGINE);
        await setVisibility(page, "visible");
        await page.send("Emulation.setUserAgentOverride", { userAgent: "" });
        await page.reload();
        await waitForStart(page);
      }
      await removeBook(page, PHONE_BOOK);
    },
  },
  {
    name: "Manage draws its lists once for one removal",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const [removed, kept] = await manageWithModels(page, site);
      // Each drawing of Manage walks every model folder once; the removal itself does not walk the kept one.
      await page.eval(`(() => {
        window.__walks = 0;
        const entries = FileSystemDirectoryHandle.prototype.entries;
        window.__entries = entries;
        FileSystemDirectoryHandle.prototype.entries = function () {
          if (this.name === ${js(kept)}) window.__walks++;
          return entries.call(this);
        };
      })()`);
      try {
        await page.click(`#manage-pane .manage-remove[data-id="model:${removed}"]`);
        await page.waitFor(`!${manageButton(`model:${removed}`)}`, { timeout: 10_000, what: "the removed model's row to go" });
        await new Promise((resolve) => setTimeout(resolve, 1000));
        assert.equal(await page.eval("window.__walks"), 1, "Manage was drawn more than once");
      } finally {
        await page.eval(`FileSystemDirectoryHandle.prototype.entries = window.__entries`);
      }
      await page.eval(`(async () => {
        const { createOpfsStorage } = await import("/js/store/opfs.js");
        await (await createOpfsStorage()).remove(${js(`models/${kept}/made-up.bin`)});
      })()`);
      await page.click("#manage-close");
    },
  },
  {
    name: "Remove the files checks again at the click that no job has started",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const [model, other] = await manageWithModels(page, site);
      // A narration starts after Manage was drawn; it waits for the engine, which another job holds.
      await page.eval(`new Promise((granted) => navigator.locks.request("wasmvoice-convert", () => {
        granted(true);
        return new Promise((resolve) => { window.__releaseLock = resolve; });
      }))`);
      try {
        await page.fill("#text", "The lock is held for a moment.");
        await page.eval(`document.getElementById("make").click()`);
        await page.waitFor(`${status} === ${js(WAITING)}`, { timeout: 20_000, what: "the narration to wait" });
        assert.equal(await page.eval(`${manageButton(`model:${model}`)}.disabled`), false, "Manage was drawn again");
        await page.click(`#manage-pane .manage-remove[data-id="model:${model}"]`);
        await page.waitFor(`${manageNote(`model:${model}`)} === ${js(IN_USE)}`, { timeout: 10_000, what: "the in-use note" });
        assert.deepEqual(await page.eval(modelFiles(model)), [`models/${model}/made-up.bin`], "the files were removed while a job runs");
      } finally {
        await page.eval(`document.getElementById("cancel").click()`);
        await page.eval("window.__releaseLock?.()");
      }
      await page.waitFor(`${status} === ${js(STOPPED)}`, { timeout: 20_000, what: "Stopped." });
      await page.eval(`(async () => {
        const { createOpfsStorage } = await import("/js/store/opfs.js");
        const storage = await createOpfsStorage();
        for (const id of ${js([model, other])}) await storage.remove("models/" + id + "/made-up.bin");
      })()`);
      await page.click("#manage-close");
    },
  },
  {
    name: "a removal that fails says so in its Manage row",
    timeout: 60_000,
    async run({ page, site, assert }) {
      const [model, other] = await manageWithModels(page, site);
      await page.eval(`(() => {
        const removeEntry = FileSystemDirectoryHandle.prototype.removeEntry;
        FileSystemDirectoryHandle.prototype.removeEntry = function (name, options) {
          if (this.name !== ${js(model)}) return removeEntry.call(this, name, options);
          FileSystemDirectoryHandle.prototype.removeEntry = removeEntry;
          return Promise.reject(new DOMException("The file is in use.", "NoModificationAllowedError"));
        };
      })()`);
      await page.click(`#manage-pane .manage-remove[data-id="model:${model}"]`);
      await page.waitFor(`${manageNote(`model:${model}`)} === "Something went wrong: The file is in use."`,
        { timeout: 10_000, what: "the error in the row" });
      assert.equal(await page.eval(`${manageButton(`model:${model}`)}.disabled`), false, "Remove the files is off after the failure");
      // The next click tries again: the note goes, and so do the files.
      await page.click(`#manage-pane .manage-remove[data-id="model:${model}"]`);
      await page.waitFor(`!${manageButton(`model:${model}`)}`, { timeout: 10_000, what: "the model's row to go" });
      await page.eval(`(async () => {
        const { createOpfsStorage } = await import("/js/store/opfs.js");
        await (await createOpfsStorage()).remove(${js(`models/${other}/made-up.bin`)});
      })()`);
      await page.click("#manage-close");
    },
  },
  {
    name: "a new drawing of a list keeps the keyboard focus, and Manage names its lists",
    timeout: 90_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(addReadyBook(FOCUS_BOOK, [{ title: "One", seconds: 1 }, { title: "Two", seconds: 1 }]));
      await page.reload();
      await waitForStart(page);
      await clickBook(page, FOCUS_BOOK);
      await waitForBookView(page, FOCUS_BOOK);
      assert.equal(await keepsFocus(page, bookTitleButton(FOCUS_BOOK), "the shelf"), true, "the shelf lost the focus");
      assert.equal(await keepsFocus(page, `document.querySelector(${js(playButton(2))})`, "the chapters"), true,
        "the chapter list lost the focus");

      await page.click("#manage");
      await page.waitFor(`[...document.querySelectorAll("#manage-books .manage-name")].some((n) => n.textContent === ${js(FOCUS_BOOK)})`,
        { timeout: 10_000, what: "the book in Manage" });
      const labels = await page.eval(`["manage-books", "manage-narrations", "manage-voices", "manage-models"]
        .map((id) => document.getElementById(id).getAttribute("aria-label"))`);
      assert.deepEqual(labels, ["Stored books", "Stored narrations", "Stored voices", "Stored voice models"]);
      const manageRemove = `[...document.querySelectorAll("#manage-books .manage-row")]
        .find((li) => li.querySelector(".manage-name").textContent === ${js(FOCUS_BOOK)})?.querySelector(".manage-remove")`;
      assert.equal(await keepsFocus(page, manageRemove, "Manage"), true, "Manage lost the focus");
      await page.click("#manage-close");
      await removeBook(page, FOCUS_BOOK);
    },
  },
  {
    name: "Manage and the voice pane take the tab's place: no tab is current, and Books is one h2",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      assert.deepEqual((await page.eval(TABS_AND_HEADINGS)).tabs, ["tab-books"]);
      await page.click("#manage");
      await page.waitFor(shown("manage-pane"), { timeout: 10_000, what: "Manage" });
      const manage = await page.eval(TABS_AND_HEADINGS);
      assert.deepEqual(manage.tabs, [], "a tab is still the current one while Manage is open");
      assert.equal(manage.headings.filter((h) => h === "Books").length, 1, `the h2 headings: ${js(manage.headings)}`);
      assert.ok(manage.headings.includes("Manage"), `the h2 headings: ${js(manage.headings)}`);
      await page.click("#manage-close");
      await page.waitFor(shown("books-pane"), { timeout: 10_000, what: "the Audiobooks tool" });
      assert.deepEqual((await page.eval(TABS_AND_HEADINGS)).tabs, ["tab-books"]);

      // The voice pane of a ready book.
      await page.eval(addReadyBook(TABS_BOOK, [{ title: "One", seconds: 1 }]));
      await page.reload();
      await waitForStart(page);
      await clickBook(page, TABS_BOOK);
      await waitForBookView(page, TABS_BOOK);
      await page.click("#book-change-voice");
      await page.waitFor(shown("voice-pane"), { timeout: 10_000, what: "the voice pane" });
      assert.deepEqual((await page.eval(TABS_AND_HEADINGS)).tabs, [], "a tab is still the current one while the voice pane is open");
      await page.click("#voice-close");
      await page.waitFor(shown("books-pane"), { timeout: 10_000, what: "the Audiobooks tool" });
      assert.deepEqual((await page.eval(TABS_AND_HEADINGS)).tabs, ["tab-books"]);
      await removeBook(page, TABS_BOOK);
    },
  },
  {
    name: "the intro is a modal dialog: Tab stays in it and Escape closes it",
    timeout: 90_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      // The runner's own intro test must end first: it could save its result after the removal.
      await closeIntro(page);
      await page.eval(`localStorage.removeItem("wasmvoice.device")`);
      await page.reload();
      await page.waitFor(`document.getElementById("app")?.hidden === false && !document.getElementById("intro-start").disabled`,
        { timeout: 30_000, what: "the intro's test to end" });
      assert.equal(await page.eval(`document.querySelector("#intro:modal")?.id ?? null`), "intro", "the intro is not modal");
      // The look of the old overlay: the page's background over the whole window, no dialog frame.
      assert.deepEqual(await page.eval(`(() => {
        const intro = document.getElementById("intro");
        const box = intro.getBoundingClientRect();
        const style = getComputedStyle(intro);
        const { clientWidth, clientHeight } = document.documentElement;
        return { covers: Math.round(box.width) === clientWidth && Math.round(box.height) === clientHeight, border: style.borderTopWidth,
          background: style.backgroundColor === getComputedStyle(document.body).backgroundColor };
      })()`), { covers: true, border: "0px", background: true });
      const seen = [];
      for (let i = 0; i < 4; i++) {
        await press(page, "Tab");
        seen.push(await page.eval(`document.activeElement.id || document.activeElement.tagName`));
        assert.ok(await page.eval(focusInIntro), `Tab left the intro: ${js(seen)}`);
      }
      assert.ok(seen.includes("intro-start"), `Tab never reached Start: ${js(seen)}`);
      await press(page, "Escape");
      await page.waitFor(`!document.getElementById("intro").open`, { timeout: 5_000, what: "Escape to close the intro" });
      // The page behind works again: Tab reaches it.
      await press(page, "Tab");
      assert.ok(!(await page.eval(focusInIntro)), "the page behind takes no focus after the intro");
    },
  },
  {
    name: "one click tries every failed chapter again",
    timeout: 4 * 60_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      const fail = [{ type: "status", phase: "mounting" }, { type: "error", message: "device lost", status: 1, logTail: [] }];
      await page.eval(FAKE_ENGINE(fail, { numbered: true }));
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
    name: "Hear it in a language with no sample sentence says so",
    timeout: 60_000,
    async run({ page, site, assert }) {
      // Only OmniVoice speaks Swahili, and no sample sentence is written in it.
      await openTextTool(page, site);
      await page.fill("#text", "");
      await page.choose("#language", "sw");
      await settled(page, TEXT);
      assert.equal(await page.eval(`document.querySelector("#text-voices .model-pick[aria-checked=true]").closest(".model-card").dataset.model`), OMNI);
      assert.equal(await page.eval(shown("text-hear")), true, "no Hear it");
      assert.equal(await page.text("#text-hear"), "Hear it");
      await page.click("#text-hear");
      await page.waitFor(`${status} === ${js(NO_SAMPLE)}`, { timeout: 10_000, what: "the no-sample line" });
      assert.equal(await page.text("#text-hear"), "Hear it");
      // No job: Make the audio is on.
      assert.equal(await page.eval(`document.getElementById("make").disabled`), false, "a job started");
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
      await openTextChooser(page);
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
      await page.eval(`(async () => {
        const [{ createVoiceStore }, { createOpfsStorage }] = await Promise.all([import("/js/voices/voice-store.js"), import("/js/store/opfs.js")]);
        await createVoiceStore({ storage: await createOpfsStorage() }).remove(${js(added.value.slice("own:".length))});
      })()`);
    },
  },
  ...playerChecks(),
];

/** The player's hardening: a chapter that cannot be read, the clock, the seek bar and the saved place. */
function playerChecks() {
  const UNREADABLE = "Unreadable Book";
  const CANNOT_READ = "The chapter could not be read. Try again.";
  const SEEK_BOOK = "Seek Book";
  const SAVED_BOOK = "Saved Place Book";
  const UNSAVED_BOOK = "Unsaved Place Book";
  const playerTitle = `document.getElementById("player-title").textContent`;
  const clock = `document.getElementById("clock").textContent`;
  const audio = `document.getElementById("audio")`;
  const OTHER_BOOK = "Other Shelf Book";
  /** Page code: a good chapter file of one second. */
  const SINE_CHAPTER_FILE = (title) => `(await (${SINE_CHAPTER})(24000, 1, ${js(title)})).m4a`;
  /** Page code: writes `bytes` (page code) as chapter `index` of the book. */
  const writeChapter = (id, index, bytes) => `(async () => {
    const [{ chapterFile }, { createShelf }, { createOpfsStorage }] = await Promise.all([
      import("/js/jobs/convert-book.js"), import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
    await createShelf(await createOpfsStorage()).saveFile(${js(id)}, chapterFile(${index}), ${bytes});
  })()`;

  /** Adds the book, reloads, opens it, and waits until the player holds its first chapter, paused. */
  async function openReadyBook(page, site, title, chapters) {
    await page.goto(site);
    await closeIntro(page);
    const id = await page.eval(addReadyBook(title, chapters));
    await page.reload();
    await waitForStart(page);
    await clickBook(page, title);
    await waitForBookView(page, title);
    await page.waitFor(`!document.getElementById("play").disabled && ${audio}.readyState >= 1`, { timeout: 10_000, what: "the player to hold the book" });
    return id;
  }

  return [
    {
      name: "a chapter that cannot be read stops the player and says so in its title",
      timeout: 90_000,
      async run({ page, site, assert }) {
        const id = await openReadyBook(page, site, UNREADABLE,
          [{ title: "One", seconds: 1 }, { title: "Two", seconds: 1 }, { title: "Three", seconds: 1 }]);
        // Chapter 2's file cannot be read once; chapter 3's file is no audio.
        await page.eval(`(async () => {
          const [{ chapterFile }, { createShelf }, { createOpfsStorage }] = await Promise.all([
            import("/js/jobs/convert-book.js"), import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
          await createShelf(await createOpfsStorage()).saveFile(${js(id)}, chapterFile(2), new TextEncoder().encode("no audio here"));
          const name = chapterFile(1);
          const getFileHandle = FileSystemDirectoryHandle.prototype.getFileHandle;
          FileSystemDirectoryHandle.prototype.getFileHandle = function (fileName, options) {
            if (fileName !== name) return getFileHandle.call(this, fileName, options);
            FileSystemDirectoryHandle.prototype.getFileHandle = getFileHandle;
            return Promise.reject(new DOMException("A requested file could not be found.", "NotFoundError"));
          };
        })()`);
        // Chapter 1 plays to its end; the next chapter cannot be read.
        await page.click(playButton(1));
        await page.waitFor(`${playerTitle} === ${js(CANNOT_READ)}`, { timeout: 15_000, what: "the line for chapter 2" });
        assert.equal(await page.text("#play"), "Play");
        // A file that is no audio says the same.
        await page.click(playButton(3));
        await page.waitFor(`${playerTitle} === ${js(CANNOT_READ)}`, { timeout: 15_000, what: "the line for chapter 3" });
        assert.equal(await page.text("#play"), "Play");

        // Try again with the bar's Play: the chapter is read again, and a good file now plays.
        await page.eval(writeChapter(id, 2, SINE_CHAPTER_FILE("Three")));
        await page.click("#play");
        await page.waitFor(`${playerTitle} === "III · Three" && !${audio}.paused`, { timeout: 15_000, what: "chapter 3 to play again" });

        // After a file that is no audio, a book chosen on the shelf goes in the player.
        await page.eval(writeChapter(id, 0, `new TextEncoder().encode("no audio here")`));
        await page.waitFor(`${audio}.ended || ${audio}.paused`, { timeout: 15_000, what: "chapter 3 to end" });
        await page.click(playButton(1));
        await page.waitFor(`${playerTitle} === ${js(CANNOT_READ)}`, { timeout: 15_000, what: "the line for chapter 1" });
        await page.eval(addReadyBook(OTHER_BOOK, [{ title: "Only", seconds: 1 }]));
        await page.eval(REDRAW);
        await clickBook(page, OTHER_BOOK);
        await page.waitFor(`${playerTitle} === "I · Only"`, { timeout: 15_000, what: "the chosen book in the player" });
        await removeBook(page, OTHER_BOOK);
        await removeBook(page, UNREADABLE);
      },
    },
    {
      name: "the clock follows a jump while paused, and the seek bar stays under a held thumb",
      timeout: 90_000,
      async run({ page, site, assert }) {
        await openReadyBook(page, site, SEEK_BOOK, [{ title: "Long", seconds: 40 }]);
        // The clock right after the click, before the seek has ended.
        assert.equal(await page.eval(`(() => { document.getElementById("forward15").click(); return ${clock}; })()`), "00:15 / 00:40");

        await page.click("#play");
        await page.waitFor(`!${audio}.paused`, { timeout: 10_000, what: "the book to play" });
        const box = await page.eval(`(() => { const b = document.getElementById("seek").getBoundingClientRect(); return { x: b.left + b.width / 4, y: b.top + b.height / 2 }; })()`);
        const mouse = { x: box.x, y: box.y, button: "left", clickCount: 1 };
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
        try {
          const held = await page.eval(`document.getElementById("seek").value`);
          await sleep(1500);
          assert.equal(await page.eval(`document.getElementById("seek").value`), held, "the thumb moved while it was held");
        } finally {
          await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
        }
        await page.click("#play");
        await page.waitFor(`${audio}.paused`, { timeout: 10_000, what: "the book to pause" });
        await removeBook(page, SEEK_BOOK);
      },
    },
    {
      name: "a jump while paused is saved without a play or a pause",
      timeout: 90_000,
      async run({ page, site, assert }) {
        await openReadyBook(page, site, SAVED_BOOK, [{ title: "Long", seconds: 40 }]);
        await page.click("#forward15");
        await page.waitFor(`!${audio}.seeking && ${audio}.currentTime === 15`, { timeout: 10_000, what: "the jump" });
        const saved = await poll(async () => (await storedBook(page, SAVED_BOOK)).position?.seconds ?? null,
          (seconds) => seconds === 15, "the place to be saved", 5_000).catch((e) => e.message);
        assert.equal(saved, 15);
        await removeBook(page, SAVED_BOOK);
      },
    },
    {
      name: "a place that cannot be saved is logged, not dropped",
      timeout: 90_000,
      async run({ page, site, assert }) {
        await openReadyBook(page, site, UNSAVED_BOOK, [{ title: "Long", seconds: 40 }]);
        // The next write of a meta.json fails.
        await page.eval(`(() => {
          const createWritable = FileSystemFileHandle.prototype.createWritable;
          FileSystemFileHandle.prototype.createWritable = function (options) {
            if (this.name !== "meta.json") return createWritable.call(this, options);
            FileSystemFileHandle.prototype.createWritable = createWritable;
            return Promise.reject(new DOMException("The disk is full.", "QuotaExceededError"));
          };
        })()`);
        const logged = page.console.length;
        await page.click("#play");
        await page.waitFor(`!${audio}.paused`, { timeout: 10_000, what: "the book to play" });
        await page.click("#play");
        await poll(() => page.console.slice(logged).join("\n"), (lines) => /The disk is full/.test(lines), "the save error in the log", 5_000);
        await removeBook(page, UNSAVED_BOOK);
      },
    },
  ];
}
