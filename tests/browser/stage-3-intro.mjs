// Stage 3 browser checks of the first visit and the device line (site/js/ui/intro.js).
import { closeIntro, waitForEnd, watchStatus } from "./helpers.mjs";
import { TEST_TEXT } from "./texts.mjs";

const STARTED = `document.getElementById("app")?.hidden === false`;
const LINE = "This computer: fast";
const storedResult = (page) => page.eval(`JSON.parse(localStorage.getItem("wasmvoice.device"))`);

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
      assert.equal(await page.eval(`document.getElementById("intro").hidden`), false, "#intro is not shown");
      const text = await page.text("#intro");
      assert.match(text, /Hugging Face/);
      assert.equal(await page.eval(`document.getElementById("intro-start").disabled`), true);
      assert.equal(await page.text("#intro-status"), "Testing this computer…");
      await page.waitFor(`!document.getElementById("intro-start").disabled`, { timeout: 30_000, what: "the test to end" });
      assert.equal(await page.text("#intro-status"), LINE);
      assert.equal(await page.text("#device"), LINE);
      await page.click("#intro-start");
      assert.equal(await page.eval(`document.getElementById("intro").hidden`), true);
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
      assert.equal(await page.eval(`document.getElementById("intro").hidden`), true, "#intro is shown again");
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
      assert.equal(await page.eval(`document.getElementById("intro").hidden`), false, "#intro is not shown");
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
];
