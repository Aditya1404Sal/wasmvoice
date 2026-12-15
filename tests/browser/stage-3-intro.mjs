// Stage 3 browser checks of the first visit and the device line (site/js/ui/intro.js).
import { closeIntro, js, waitForEnd, watchStatus } from "./helpers.mjs";
import { TEST_TEXT } from "./texts.mjs";

const STARTED = `document.getElementById("app")?.hidden === false`;
const LINE = "This computer: fast";
const storedResult = (page) => page.eval(`JSON.parse(localStorage.getItem("wasmvoice.device"))`);
const LOCK = "wasmvoice-convert";
const WAITS = "The test waits for work in another tab. You can start now.";
const FAILED = "The speed test did not work on this computer. Speeds are estimates.";
const UNKNOWN = "This computer: speed unknown";
/** Page code: the device line gives a measured speed, whatever it is on a busy machine. */
const MEASURED = `/^This computer: (fast|good for short texts|slow)$/.test(document.getElementById("device").textContent)`;
const lockHeldIn = (page) => page.eval(`navigator.locks.query().then((s) => s.held.some((l) => l.name === ${js(LOCK)}))`);

// Before the page's own scripts: every GPU device request fails, so the device test fails; the adapter still answers.
const NO_GPU_DEVICE = `(() => {
  const real = GPU.prototype.requestAdapter;
  GPU.prototype.requestAdapter = async function (...args) {
    const adapter = await real.apply(this, args);
    return adapter && new Proxy(adapter, {
      get(target, key) {
        if (key === "requestDevice") return () => Promise.reject(new Error("no GPU device in this check"));
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
})()`;

export const introChecks = [
  {
    name: "the first visit tests the device",
    timeout: 60_000,
    async run({ page, assert, log }) {
      // The runner's own intro test must end first: it could save its result after the removal.
      await closeIntro(page);
      await page.eval(`localStorage.removeItem("wasmvoice.device")`);
      await page.reload();
      await page.waitFor(STARTED, { what: "the page to start" });
      assert.equal(await page.eval(`document.getElementById("intro").open`), true, "#intro is not shown");
      const text = await page.text("#intro");
      assert.match(text, /Hugging Face/);
      assert.equal(await page.eval(`document.getElementById("intro-start").disabled`), true);
      assert.equal(await page.text("#intro-status"), "Testing this computer…");
      await page.waitFor(`!document.getElementById("intro-start").disabled`, { timeout: 30_000, what: "the test to end" });
      assert.equal(await page.text("#intro-status"), LINE);
      assert.equal(await page.text("#device"), LINE);
      await page.click("#intro-start");
      assert.equal(await page.eval(`document.getElementById("intro").open`), false);
      const stored = await storedResult(page);
      log(`stored ${JSON.stringify(stored)}`);
      assert.ok(stored.score > 0, `score ${stored.score}`);
      assert.ok(stored.key.includes("|"), `key ${stored.key}`);
    },
  },
  {
    name: "the second visit does not test again",
    timeout: 60_000,
    async run({ page, assert, log }) {
      const before = await storedResult(page);
      const started = Date.now();
      await page.reload();
      await page.waitFor(`${STARTED} && document.getElementById("device").textContent !== ""`, { what: "the page to start" });
      const seconds = (Date.now() - started) / 1000;
      log(`the device line after ${seconds.toFixed(2)} s`);
      assert.ok(seconds < 1, `the device line came after ${seconds} s`);
      assert.equal(await page.eval(`document.getElementById("intro").open`), false, "#intro is shown again");
      assert.equal(await page.text("#device"), LINE);
      assert.deepEqual(await storedResult(page), before);
    },
  },
  {
    name: "a new browser version tests again",
    timeout: 60_000,
    async run({ page, assert }) {
      await page.eval(`(() => {
        const item = JSON.parse(localStorage.getItem("wasmvoice.device"));
        const parts = item.key.split("|");
        parts[parts.length - 1] = "1.0.0.0";
        item.key = parts.join("|");
        localStorage.setItem("wasmvoice.device", JSON.stringify(item));
      })()`);
      await page.reload();
      await page.waitFor(STARTED, { what: "the page to start" });
      assert.equal(await page.eval(`document.getElementById("intro").open`), true, "#intro is not shown");
      await closeIntro(page);
      assert.equal(await page.text("#device"), LINE);
      assert.ok(!(await storedResult(page)).key.endsWith("|1.0.0.0"), "the stored key is still the old one");
    },
  },
  {
    name: "Test again runs the test",
    timeout: 60_000,
    async run({ page, assert }) {
      await page.eval(`(() => {
        window.__lines = [document.getElementById("device").textContent];
        new MutationObserver(() => {
          const text = document.getElementById("device").textContent;
          if (window.__lines.at(-1) !== text) window.__lines.push(text);
        }).observe(document.getElementById("device"), { childList: true, characterData: true, subtree: true });
      })()`);
      await page.click("#device-again");
      assert.equal(await page.eval(`document.getElementById("device-again").disabled`), true);
      await page.waitFor(`document.getElementById("device").textContent === ${JSON.stringify(LINE)} && !document.getElementById("device-again").disabled`,
        { timeout: 30_000, what: "the second test to end" });
      assert.deepEqual(await page.eval("window.__lines"), [LINE, "Testing this computer…", LINE]);
      assert.equal(await page.text("#device-note"), "");
    },
  },
  {
    name: "Test again is off while a job runs",
    timeout: 240_000,
    async run({ page, assert, log }) {
      await page.click("#tab-text");
      await page.fill("#text", TEST_TEXT);
      await watchStatus(page);
      await page.click("#make");
      assert.equal(await page.eval(`document.getElementById("device-again").disabled`), true, "Test again is on while the job starts");
      await page.eval(`document.getElementById("device-again").click()`);
      await page.waitFor(`document.getElementById("make").disabled === true`, { timeout: 10_000, what: "the job to run" });
      assert.equal(await page.eval(`document.getElementById("device-again").disabled`), true, "Test again is on while the job runs");
      assert.equal(await page.text("#device"), LINE, "a click on the disabled button started a test");
      const end = await waitForEnd(page, 200_000);
      log(`the job ended with ${JSON.stringify(end.text)}`);
      await page.waitFor(`!document.getElementById("device-again").disabled`, { timeout: 10_000, what: "Test again to be on again" });
    },
  },
  {
    name: "work in another tab holds the engine: the intro says the test waits, and the test runs after it",
    timeout: 60_000,
    async run({ page, browser, site, assert }) {
      // Another tab of the site holds the engine lock, as a converting book there does.
      const other = await browser.newPage();
      try {
        await other.goto(site + "notices.html");
        await other.eval(`void navigator.locks.request(${js(LOCK)}, () => new Promise((resolve) => { window.__release = resolve; }))`);
        await other.waitFor(`navigator.locks.query().then((s) => s.held.some((l) => l.name === ${js(LOCK)}))`, { timeout: 5_000, what: "the other tab's lock" });

        await page.eval(`localStorage.removeItem("wasmvoice.device")`);
        await page.reload();
        await page.waitFor(`${STARTED} && document.getElementById("intro-status").textContent === ${js(WAITS)}`,
          { timeout: 10_000, what: "the intro to say that the test waits" });
        assert.equal(await page.eval(`document.getElementById("intro-start").disabled`), false, "Start is off");
        await page.click("#intro-start");
        assert.equal(await page.eval(`document.getElementById("intro").open`), false);
        assert.equal(await page.text("#device"), "Testing this computer…");
        assert.equal(await storedResult(page), null, "a result was stored while the test waited");

        await other.eval("window.__release()");
        await page.waitFor(MEASURED, { timeout: 30_000, what: "the test after the other tab's work" });
        assert.ok((await storedResult(page)).score > 0);
        assert.equal(await lockHeldIn(page), false);
      } finally {
        await other.send("Page.close").catch(() => {});
      }
    },
  },
  {
    name: "a device test that fails says so, and Test again runs it again",
    timeout: 60_000,
    async run({ page, assert }) {
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: NO_GPU_DEVICE });
      try {
        await page.eval(`localStorage.removeItem("wasmvoice.device")`);
        await page.reload();
        await page.waitFor(`${STARTED} && document.getElementById("intro-status").textContent === ${js(FAILED)}`,
          { timeout: 30_000, what: "the intro to say that the test failed" });
        assert.equal(await page.eval(`document.getElementById("intro-start").disabled`), false, "Start is off");
        assert.equal(await page.text("#device"), UNKNOWN);
        assert.equal(await page.text("#device-note"), FAILED);
        // The failed result is kept for this device, so the intro does not come back.
        assert.equal((await storedResult(page)).score, null);
        await page.click("#intro-start");
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
      await page.reload();
      await page.waitFor(`${STARTED} && document.getElementById("device").textContent === ${js(UNKNOWN)}`, { what: "the stored result" });
      assert.equal(await page.eval(`document.getElementById("intro").open`), false, "the intro came back");
      await page.click("#device-again");
      await page.waitFor(`${MEASURED} && !document.getElementById("device-again").disabled`,
        { timeout: 30_000, what: "Test again to give a score" });
      assert.equal(await page.text("#device-note"), "");
      assert.ok((await storedResult(page)).score > 0);
    },
  },
];
