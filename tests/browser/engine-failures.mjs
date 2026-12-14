// Engine failures as the person sees them: a failed chapter keeps the engine's reason, and an engine that cannot
// start pauses the book once. The page's engine workers are stand-ins that answer with fixed messages.
import { closeIntro, js } from "./helpers.mjs";
import { bookState, closeChoosePane, removeBook, shortBook, storedBook, tmpFile } from "./book-helpers.mjs";

const FAILING = "Failing Book";
const STOPPED = "Stopped Book";
const CANNOT_START = "The voice engine could not start. Reload the page, then press Continue.";

/** Page code: from now on each engine worker answers the run with `messages`; window.__engineWorkers counts them. */
export const FAKE_ENGINE = (messages) => `(() => {
  window.__RealWorker ??= window.Worker;
  const Real = window.__RealWorker;
  window.__engineWorkers = 0;
  window.Worker = function (url, options) {
    if (!String(url).startsWith("/js/engine/engine-worker.js")) return new Real(url, options);
    window.__engineWorkers++;
    const fake = {
      onmessage: null, onerror: null, onmessageerror: null, terminate() {},
      postMessage() { setTimeout(() => { for (const data of ${js(messages)}) fake.onmessage?.({ data }); }); },
    };
    return fake;
  };
})()`;
export const REAL_ENGINE = `window.Worker = window.__RealWorker ?? window.Worker`;

/** Drops the book, closes the voice pane and clicks Start. */
export async function startBook(page, tmp, title) {
  await page.setFiles("#book-file", [await tmpFile(tmp, `${title.toLowerCase().replace(" ", "-")}.epub`, shortBook(title))]);
  await closeChoosePane(page, title);
  await page.waitFor(`!document.getElementById("book-start").hidden`, { timeout: 10_000, what: "the Start button" });
  await page.click("#book-start");
}

export const failureChecks = [
  {
    name: "a chapter that the engine fails keeps the engine's reason",
    timeout: 4 * 60_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      const logTail = ["[TIMING] request.line_1.wall_ms 100", "error: device lost"];
      await page.eval(FAKE_ENGINE([{ type: "status", phase: "mounting" }, { type: "error", message: "device lost", status: 1, logTail }]));
      try {
        await startBook(page, tmp, FAILING);
        await page.waitFor(`${bookState(FAILING)} === "failed"`, { timeout: 180_000, what: `${FAILING}: failed` });
        const titles = await page.waitFor(`(() => {
          const buttons = [...document.querySelectorAll("#chapters .chapter-retry")];
          return buttons.length === 2 && buttons.map((b) => b.title);
        })()`, { timeout: 10_000, what: "a Try again button on each chapter" });
        assert.deepEqual(titles, ["device lost\nerror: device lost", "device lost\nerror: device lost"]);
        assert.equal(await page.eval("window.__engineWorkers"), 2, "one engine run for each chapter");
      } finally {
        await page.eval(REAL_ENGINE);
      }
      await removeBook(page, FAILING);
    },
  },
  {
    name: "an engine that cannot start pauses the book once",
    timeout: 4 * 60_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(FAKE_ENGINE([{ type: "error", message: '{"reason":"out of memory"}', status: null, logTail: [] }]));
      try {
        await startBook(page, tmp, STOPPED);
        await page.waitFor(`/^paused/.test(${bookState(STOPPED)})`, { timeout: 180_000, what: `${STOPPED}: paused` });
        await page.waitFor(`document.getElementById("book-status").textContent === ${js(CANNOT_START)}`,
          { timeout: 10_000, what: "the could-not-start message" });
        const stored = await storedBook(page, STOPPED);
        assert.deepEqual(stored.chapters.map((c) => c.state), ["waiting", "waiting"]);
        assert.equal(await page.eval("window.__engineWorkers"), 1, "one engine run, then the book stopped");
      } finally {
        await page.eval(REAL_ENGINE);
      }
      await removeBook(page, STOPPED);
    },
  },
];
