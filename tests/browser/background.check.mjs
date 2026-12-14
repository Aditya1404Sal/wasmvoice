// A book in a minimized window (document hidden) on a computer: it keeps converting and gets ready.
// The window is minimized over CDP, so the page is hidden as when the person minimizes it.
import { closeIntro, js } from "./helpers.mjs";
import { bookState, removeBook, shortBook, startNewBook, tmpFile } from "./book-helpers.mjs";

const TITLE = "Background Book";

/** Page code: from now on, window.__seen holds each new { state, ready, visibility } of the book. */
const RECORD = `(() => {
  const seen = window.__seen = [];
  const note = () => {
    const now = {
      state: ${bookState(TITLE)},
      ready: document.querySelectorAll("#chapters .chapter-play").length,
      visibility: document.visibilityState,
    };
    const last = seen.at(-1);
    if (!last || last.state !== now.state || last.ready !== now.ready || last.visibility !== now.visibility) seen.push(now);
  };
  note();
  const observer = new MutationObserver(note);
  for (const id of ["books-list", "chapters"]) {
    observer.observe(document.getElementById(id), { childList: true, characterData: true, subtree: true });
  }
  document.addEventListener("visibilitychange", note);
})()`;

/** Minimizes or restores the window of the page at `site`. */
async function setWindow(browser, site, windowState) {
  const { targetInfos } = await browser.send("Target.getTargets");
  const target = targetInfos.find((t) => t.type === "page" && t.url.startsWith(site));
  const { windowId } = await browser.send("Browser.getWindowForTarget", { targetId: target.targetId });
  await browser.send("Browser.setWindowBounds", { windowId, bounds: { windowState } });
}

export const checks = [
  {
    name: "a book in a minimized window keeps converting and gets ready",
    timeout: 5 * 60_000,
    async run({ page, browser, site, tmp, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "background-book.epub", shortBook(TITLE))]);
      await startNewBook(page, TITLE);
      // The model download comes first, so the speech runs start after the window is gone.
      await page.waitFor(`/^converting/.test(${bookState(TITLE)})`, { timeout: 60_000, what: `${TITLE} converting` });
      await page.eval(RECORD);
      try {
        await setWindow(browser, site, "minimized");
        await page.waitFor(`document.visibilityState === "hidden"`, { timeout: 10_000, what: "the page to be hidden" });
        await page.waitFor(`/^(ready|paused|failed)/.test(${bookState(TITLE)})`, { timeout: 180_000, what: `${TITLE} to end` });
      } finally {
        await setWindow(browser, site, "normal");
      }
      const seen = await page.eval("window.__seen");
      log(seen.map((s) => `${s.state} · ${s.ready} ready · ${s.visibility}`).join(" -> "));
      const hidden = seen.filter((s) => s.visibility === "hidden");
      assert.ok(hidden.length > 0, "the page was never hidden");
      assert.ok(seen.every((s) => !/^(paused|failed)/.test(s.state)), `the book stopped: ${js(seen)}`);
      assert.match(hidden.at(-1).state, /^ready/, "the book got ready while the page was hidden");
      assert.ok(hidden.at(-1).ready > hidden[0].ready, `no chapter got ready while the page was hidden: ${js(seen)}`);
      await page.waitFor(`document.visibilityState === "visible"`, { timeout: 10_000, what: "the page to be visible again" });
      await removeBook(page, TITLE);
    },
  },
];
