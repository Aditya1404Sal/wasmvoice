export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const js = (value) => JSON.stringify(value);

// Helpers shared by the browser check files.

export const READY = "The narration is ready.";
export const STOPPED = "Stopped.";

/**
 * Waits until the page has started and the first-visit test (if this profile still has none) has ended, then
 * closes the intro. A check must not measure while the intro's own GPU test runs, so every page load goes
 * through here.
 */
export async function closeIntro(page) {
  // The page answers once the intro is closed or its Start works, at the change itself: it clicks nothing.
  const state = await page.waitFor(`new Promise((resolve) => {
    const look = () => {
      if (document.getElementById("app")?.hidden !== false) return;
      if (!document.getElementById("intro").open) done("closed");
      else if (!document.getElementById("intro-start").disabled) done("start");
    };
    const observer = new MutationObserver(look);
    const done = (state) => { observer.disconnect(); resolve(state); };
    observer.observe(document.documentElement, { attributes: true, childList: true, subtree: true });
    look();
  })`, { timeout: 30_000, what: "the intro to end" });
  if (state === "start") {
    await page.click("#intro-start");
    await page.waitFor(`!document.getElementById("intro").open`, { timeout: 5_000, what: "the intro to close" });
  }
}

/** Opens the page, waits until it has started, and clicks #tab-text (the page opens on Audiobooks). */
export async function openTextTool(page, site) {
  await page.goto(site);
  const state = await page.waitFor(`(() => {
    if (document.getElementById("app")?.hidden === false) return "started";
    return document.getElementById("app") && !/could not start/.test(document.getElementById("loading")?.textContent ?? "") ? "" : "failed";
  })()`, { what: "the Text tool to start" });
  if (state !== "started") throw new Error(`the page did not start: ${await page.visibleText()}`);
  await closeIntro(page);
  await page.click("#tab-text");
}

/** From now on, records each text that #status shows in window.__statusSeen. */
export async function watchStatus(page) {
  await page.eval(`(() => {
    const status = document.getElementById("status");
    window.__statusObserver?.disconnect();
    const seen = window.__statusSeen = [status.textContent];
    window.__statusObserver = new MutationObserver(() => {
      if (seen.at(-1) !== status.textContent) seen.push(status.textContent);
    });
    window.__statusObserver.observe(status, { childList: true, characterData: true, subtree: true });
  })()`);
}

/** Waits until a Make has ended (ready, stopped or an error) and #make works again. */
export async function waitForEnd(page, timeout) {
  await page.waitFor(`(() => {
    const status = document.getElementById("status");
    const ended = status.classList.contains("error") || [${js(READY)}, ${js(STOPPED)}].includes(status.textContent);
    return ended && !document.getElementById("make").disabled;
  })()`, { timeout, what: "the end of Make the audio" });
  return {
    text: await page.text("#status"),
    details: await page.text("#details-text"),
    seen: await page.eval("window.__statusSeen ?? []"),
  };
}

/** @returns {Promise<{ title: string, state: string }[]>} the shelf rows, newest first */
export const shelfRows = (page) => page.eval(`[...document.querySelectorAll("#shelf-list .item")].map((li) => ({
  title: li.querySelector(".item-title").textContent,
  state: li.querySelector(".item-state").textContent,
}))`);

/** Calls `read` until `test` accepts its value, and returns that value. */
export async function poll(read, test, what, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (test(value)) return value;
    if (Date.now() > deadline) throw new Error(`waited ${timeout / 1000} s for ${what}; last: ${js(value)}`);
    await sleep(200);
  }
}

export const waitForShelf = (page, test, what) => poll(() => shelfRows(page), test, what);

/** Ends the size emulation and waits until the page has its window's own width, so no click lands in the old layout. */
export async function clearWidth(page) {
  const { bounds } = await page.send("Browser.getWindowForTarget");
  await page.send("Emulation.clearDeviceMetricsOverride", {});
  await page.waitFor(`innerWidth === ${bounds.width}`, { timeout: 5000, what: `the window's own width, ${bounds.width} px` });
}

/** Gives the element that `find` (a page expression) returns a data-check attribute, for click(). */
export async function mark(page, find, name) {
  const found = await page.eval(`(() => { const el = ${find}; if (el) el.dataset.check = ${js(name)}; return !!el; })()`);
  if (!found) throw new Error(`no element for ${name}`);
  return `[data-check=${js(name)}]`;
}

/** The MB number of the storage line ("312 MB used in this browser" or "1.2 GB ..."). */
export async function storageMb(page) {
  const line = await page.text("#storage");
  const m = /^(\d+(?:\.\d+)?) (MB|GB) used in this browser$/.exec(line);
  if (!m) throw new Error(`the storage line is ${js(line)}`);
  return Number(m[1]) * (m[2] === "GB" ? 1000 : 1);
}


/**
 * Serves an empty clips manifest, so no chip has a ready clip (a chip click only selects its voice).
 * @returns {() => Promise<void>} puts the real manifest back
 */
export async function withoutClips(page) {
  const body = Buffer.from(JSON.stringify({ version: 1, clips: {} })).toString("base64");
  const off = page.on("Fetch.requestPaused", ({ requestId }) => {
    page.send("Fetch.fulfillRequest", {
      requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body,
    }).catch(() => {});
  });
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/clips/clips.json" }] });
  return async () => {
    off();
    await page.send("Fetch.disable");
  };
}
