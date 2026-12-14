// Stage 5 browser check of the wake-lock switch (site/js/device/wake-lock.js, ui/book-view.js). Chrome may lack
// `navigator.wakeLock`: then the switch must be hidden, and the check says so.
import { closeIntro } from "./helpers.mjs";
import { checkBook, removeBook, startNewBook, tmpFile, closeChoosePane } from "./book-helpers.mjs";

const TITLE = "Wake Book";
const KEY = "wasmvoice.keepScreenOn";
const hidden = (id) => `document.getElementById(${JSON.stringify(id)}).hidden`;

export const wakeChecks = [
  {
    name: "the wake-lock switch",
    timeout: 180_000,
    async run({ page, site, tmp, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`localStorage.removeItem(${JSON.stringify(KEY)})`);
      const supported = await page.eval(`!!navigator.wakeLock`);
      await page.setFiles("#book-file", [await tmpFile(tmp, "wake-book.epub", checkBook(TITLE))]);
      await closeChoosePane(page, TITLE);
      // A book that waits for a voice has no switch.
      assert.equal(await page.eval(hidden("keep-screen")), true, "the switch shows on a choosing book");
      await startNewBook(page, TITLE);
      if (!supported) {
        assert.equal(await page.eval(hidden("keep-screen")), true, "the switch shows without wakeLock");
        log("navigator.wakeLock is missing in this Chrome: the switch is hidden");
      } else {
        await page.waitFor(`!${hidden("keep-screen")}`, { timeout: 10_000, what: "the switch" });
        assert.equal(await page.eval(`document.getElementById("keep-screen-on").checked`), false, "the switch starts on");
        assert.equal(await page.eval(hidden("keep-screen-note")), true);
        assert.ok((await page.eval(`document.getElementById("keep-screen").getBoundingClientRect().height`)) >= 44);
        await page.click("#keep-screen-on");
        await page.waitFor(`!${hidden("keep-screen-note")}`, { timeout: 5000, what: "the note" });
        assert.equal(await page.eval(`localStorage.getItem(${JSON.stringify(KEY)})`), "1");
      }
      await removeBook(page, TITLE);
      await page.eval(`localStorage.removeItem(${JSON.stringify(KEY)})`);
    },
  },
];
