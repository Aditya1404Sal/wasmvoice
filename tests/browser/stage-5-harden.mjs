// Stage 5 hardening as the person sees it: the book buttons after a failure, the page's start, and the Text tool's
// waiting line. The engine workers are stand-ins where a check needs a failure (engine-failures.mjs).
import { closeIntro, js, openTextTool, STOPPED } from "./helpers.mjs";
import { bookState, removeBook } from "./book-helpers.mjs";
import { FAKE_ENGINE, REAL_ENGINE, startBook } from "./engine-failures.mjs";

const RETRIED = "Retried Book";
const RETRY_ALL = "Try again on all failed chapters";
const WAITING = "Waiting: a book is converting. Your text goes next.";
const status = `document.getElementById("status").textContent`;
const shown = (id) => `!document.getElementById(${js(id)}).hidden`;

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
];
