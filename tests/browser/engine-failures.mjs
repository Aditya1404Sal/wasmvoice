// Engine failures as the person sees them: a failed chapter keeps the engine's reason, and an engine that cannot
// start pauses the book once. The page's engine workers are stand-ins that answer with fixed messages.
import { closeIntro, js } from "./helpers.mjs";
import { bookState, closeChoosePane, removeBook, shortBook, storedBook, tmpFile } from "./book-helpers.mjs";

const FAILING = "Failing Book";
const STOPPED = "Stopped Book";
const REPEATING = "Repeating Book";
const REPEATED = "The voice engine failed the same way in two chapters. Reload the page, then press Continue. If it happens again, choose another voice.";
const CANNOT_START = "The voice engine could not start. Reload the page, then press Continue.";

/**
 * Page code: from now on each engine worker answers the run with `messages`; window.__engineWorkers counts them.
 * `numbered`: an error message ends with the number of its worker, so no two runs fail alike.
 */
export const FAKE_ENGINE = (messages, { numbered = false } = {}) => `(() => {
  window.__RealWorker ??= window.Worker;
  const Real = window.__RealWorker;
  window.__engineWorkers = 0;
  window.Worker = function (url, options) {
    if (!String(url).startsWith("/js/engine/engine-worker.js")) return new Real(url, options);
    const number = ++window.__engineWorkers;
    const fake = {
      onmessage: null, onerror: null, onmessageerror: null, terminate() {},
      postMessage() { setTimeout(() => { for (const data of ${js(messages)}) fake.onmessage?.({ data: ${numbered} && data.message ? { ...data, message: data.message + " " + number } : data }); }); },
    };
    return fake;
  };
})()`;
/** Page code: engine workers that start and then wait; window.__engineFail() makes each waiting run fail like a lost device. */
export const HELD_ENGINE = `(() => {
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
/**
 * Page code: from now on each engine worker ends its run with the files it collects that `outputs` names (a path to
 * the file's text); window.__engineCalls holds the arguments of each run.
 */
export const FILE_ENGINE = (outputs) => `(() => {
  window.__RealWorker ??= window.Worker;
  const Real = window.__RealWorker;
  const outputs = ${js(outputs)};
  window.__engineCalls = [];
  window.Worker = function (url, options) {
    if (!String(url).startsWith("/js/engine/engine-worker.js")) return new Real(url, options);
    const fake = {
      onmessage: null, onerror: null, onmessageerror: null, terminate() {},
      postMessage({ args, collect = [] }) {
        window.__engineCalls.push(args);
        setTimeout(() => {
          fake.onmessage?.({ data: { type: "status", phase: "mounting" } });
          const files = collect.filter((path) => path in outputs).map((path) => ({ path, bytes: new TextEncoder().encode(outputs[path]) }));
          fake.onmessage?.({ data: { type: "done", wallMs: [], initMs: 0, mountMs: 0, files } });
        });
      },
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
      await page.eval(FAKE_ENGINE([{ type: "status", phase: "mounting" }, { type: "error", message: "device lost", status: 1, logTail }], { numbered: true }));
      try {
        await startBook(page, tmp, FAILING);
        await page.waitFor(`${bookState(FAILING)} === "failed"`, { timeout: 180_000, what: `${FAILING}: failed` });
        const titles = await page.waitFor(`(() => {
          const buttons = [...document.querySelectorAll("#chapters .chapter-retry")];
          return buttons.length === 2 && buttons.map((b) => b.title);
        })()`, { timeout: 10_000, what: "a Try again button on each chapter" });
        assert.deepEqual(titles, ["device lost 1\nerror: device lost", "device lost 2\nerror: device lost"]);
        assert.equal(await page.eval("window.__engineWorkers"), 2, "one engine run for each chapter");
      } finally {
        await page.eval(REAL_ENGINE);
      }
      await removeBook(page, FAILING);
    },
  },
  {
    name: "an engine that fails the same way in two chapters pauses the book once",
    timeout: 4 * 60_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(FAKE_ENGINE([{ type: "status", phase: "mounting" }, { type: "error", message: "device lost", status: 1, logTail: [] }]));
      try {
        await startBook(page, tmp, REPEATING);
        await page.waitFor(`/^paused/.test(${bookState(REPEATING)})`, { timeout: 180_000, what: `${REPEATING}: paused` });
        await page.waitFor(`document.getElementById("book-status").textContent === ${js(REPEATED)}`,
          { timeout: 10_000, what: "the repeated-error message" });
        const stored = await storedBook(page, REPEATING);
        assert.deepEqual(stored.chapters.map((c) => c.state), ["waiting", "waiting"]);
        assert.equal(await page.eval("window.__engineWorkers"), 2, "two engine runs, then the book stopped");
      } finally {
        await page.eval(REAL_ENGINE);
      }
      await removeBook(page, REPEATING);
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
