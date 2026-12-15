// Stage 6 hardening as the person sees it: several files dropped at once name the ones that could not be read, the
// file button takes several files, the voice pane of a removed book closes, and a stopped sample holds no other one.
import { clearWidth, closeIntro, js, poll, sleep, watchStatus } from "./helpers.mjs";
import { bookState, DROP_ON, removeBook, shortBook, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { makePdf } from "../helpers/pdf.mjs";
import { contrastRatio } from "../helpers/contrast.mjs";
import { SCHEME } from "./stage-5-look.mjs";
import { HELD_ENGINE, REAL_ENGINE, startBook } from "./engine-failures.mjs";
import { ANDROID_METADATA, ANDROID_UA } from "./stage-2-jobs.mjs";

const LANGUAGE_MESSAGE = "This voice cannot speak the language of this book. Choose another language.";
const GOOD = "Good Drop";
const SECOND = "Second Drop";
const THIRD = "Third Drop";
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const dropLine = `document.getElementById("drop-status")`;
/** File names of 60 characters without a space: a good book and a file that cannot be read. */
const LONG_NAMES = ["Designing_Data_Intensive_Applications_The_Big_Ideas_Beh.epub", "Unreadable_Designing_Data_Intensive_Applications_Big_Id.epub"];
/** Page code: the drop line's text, where that text ends, the inner edge of the shelf, and the page's width. */
const LINE_BOX = `(() => {
  const line = document.getElementById("drop-status");
  const shelf = line.closest(".shelf");
  const range = document.createRange();
  range.selectNodeContents(line);
  return { text: line.textContent, shown: line.getClientRects().length > 0, right: range.getBoundingClientRect().right,
    edge: shelf.getBoundingClientRect().right - parseFloat(getComputedStyle(shelf).paddingRight),
    page: document.documentElement.scrollWidth, inner: innerWidth };
})()`;
const WELCOME_POINTS = ["Books of any length.", "Free. No sign-up and no account.",
  "Your books stay on this device. The voices run in this browser.", "Open source (Apache-2.0)."];
const HINT = "Drop an EPUB, PDF or TXT file on the shelf to make an audiobook.";
/** Page code: each shown text of the welcome panel with its colour and the background behind it, as #rrggbb. */
const WELCOME_COLOURS = `(() => {
  const hex = (rgb) => "#" + rgb.match(/[\\d.]+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const backdrop = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const colour = getComputedStyle(e).backgroundColor;
      if (!/^rgba\\(.*,\\s*0\\)$/.test(colour) && colour !== "transparent") return colour;
    }
    return "rgb(255, 255, 255)";
  };
  return [...document.querySelectorAll("#book-empty *")]
    .filter((el) => el.getClientRects().length > 0 && [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()))
    .map((el) => ({ what: el.tagName.toLowerCase() + " " + JSON.stringify(el.textContent.trim().slice(0, 30)),
      colour: hex(getComputedStyle(el).color), background: hex(backdrop(el)) }));
})()`;
const COMPUTER_LINE = "Keep this tab open until the book is ready. It can be in the background; the computer must not sleep.";
const PHONE_LINE = "Keep this page in front with the screen on. In the background the work pauses.";
const keepOpen = `(() => { const el = document.getElementById("keep-open"); return el.hidden ? null : el.textContent; })()`;
const BUSY = "A narration is working. Try again when it is done.";

export const hardenChecks = [
  {
    name: "a drop of several files names the ones that could not be read",
    timeout: 120_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`(() => {
        window.seen = [];
        new MutationObserver(() => window.seen.push(${dropLine}.textContent))
          .observe(${dropLine}, { childList: true, characterData: true, subtree: true });
      })()`);
      await page.eval(DROP_ON("#books-pane", [
        { name: "Good Drop.epub", base64: b64(shortBook(GOOD)) },
        { name: "broken.epub", base64: b64(new TextEncoder().encode("not a book")) },
        { name: "scan.pdf", base64: b64(makePdf({ pages: [["x"]], noText: true })) },
      ]));
      const line = "2 of 3 files could not be read: broken.epub (damaged), scan.pdf (no text)";
      await page.waitFor(`${dropLine}.textContent === ${js(line)}`, { timeout: 60_000, what: "the failure line" });
      assert.ok((await page.eval("window.seen")).includes("Reading broken.epub."), "the line named the file being read");
      assert.ok(await page.eval(`${dropLine}.classList.contains("error")`), "the line is an error");
      await waitForBookView(page, GOOD);
      await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
      await page.click("#voice-primary");
      assert.equal(await page.eval(`${dropLine}.textContent`), line, "the line stays after Start");
      await page.eval(DROP_ON("#books-pane", [{ name: "Second Drop.epub", base64: b64(shortBook(SECOND)) }]));
      await page.waitFor(`${dropLine}.textContent === ""`, { timeout: 30_000, what: "the emptied line" });
      await waitForBookView(page, SECOND);
      await removeBook(page, SECOND);
      await removeBook(page, GOOD);
    },
  },
  {
    name: "a long file name stays inside the shelf",
    timeout: 180_000,
    async run({ page, site, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      const titles = [];
      try {
        for (const width of [390, 1280]) {
          const title = `Long Name ${width}`;
          await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
          await page.waitFor(`innerWidth === ${width}`, { timeout: 5000, what: `a ${width} px layout` });
          // Each line is measured when it is written: `Reading <name>.` shows only while that file is read.
          await page.eval(`(() => {
            window.__lineObserver?.disconnect();
            window.__lineBoxes = [];
            window.__lineObserver = new MutationObserver(() => window.__lineBoxes.push(${LINE_BOX}));
            window.__lineObserver.observe(${dropLine}, { childList: true, characterData: true, subtree: true });
          })()`);
          await page.eval(DROP_ON("#books-pane", [
            { name: LONG_NAMES[0], base64: b64(shortBook(title)) },
            { name: LONG_NAMES[1], base64: b64(new TextEncoder().encode("not a book")) },
          ]));
          const failures = `1 of 2 files could not be read: ${LONG_NAMES[1]} (damaged)`;
          await page.waitFor(`${dropLine}.textContent === ${js(failures)}`, { timeout: 60_000, what: "the failure line" });
          titles.push(title);
          await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
          const boxes = (await page.eval("window.__lineBoxes")).filter((b) => b.text);
          const texts = boxes.map((b) => b.text);
          for (const text of [...LONG_NAMES.map((name) => `Reading ${name}.`), failures]) {
            assert.ok(texts.includes(text), `${width} px: no line ${js(text)} in ${js(texts)}`);
          }
          for (const b of boxes) {
            log(`${width} px, ${js(b.text.slice(0, 24))}: the text ends at ${Math.round(b.right)} px, the shelf at ${Math.round(b.edge)} px, the page is ${b.page} px wide`);
            assert.ok(b.shown, `${width} px, ${js(b.text)}: the line is not shown`);
            assert.ok(b.page <= b.inner, `${width} px, ${js(b.text)}: the page is ${b.page} px wide in a ${b.inner} px window`);
            assert.ok(b.right <= b.edge + 0.5, `${width} px, ${js(b.text)}: the text ends at ${b.right} px, the shelf at ${b.edge} px`);
          }
        }
      } finally {
        await page.eval(`window.__lineObserver?.disconnect()`);
        await clearWidth(page);
        for (const title of titles) await removeBook(page, title);
      }
    },
  },
  {
    name: "the file button takes several files",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      assert.ok(await page.eval(`document.getElementById("book-file").multiple`), "the input takes several files");
      await page.setFiles("#book-file", [
        await tmpFile(tmp, "second-drop.epub", shortBook(SECOND)),
        await tmpFile(tmp, "third-drop.epub", shortBook(THIRD)),
      ]);
      await poll(() => page.eval(`[...document.querySelectorAll("#books-list .item-title")].map((b) => b.textContent)`),
        (titles) => titles.includes(SECOND) && titles.includes(THIRD), "both books on the shelf", 60_000);
      await removeBook(page, SECOND);
      await removeBook(page, THIRD);
    },
  },
  {
    name: "a book that no model spoke waits for a voice after its language changes",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      const title = "Faroese Wait";
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`localStorage.setItem("wasmvoice.choice", ${js(JSON.stringify({ book: { modelId: "kokoro-82m-q8", voice: "af_bella" } }))})`);
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "faroese-wait.epub", shortBook(title, "fo"))]);
      await waitForBookView(page, title);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(LANGUAGE_MESSAGE)}`,
        { timeout: 10_000, what: "the language message" });
      const engineCalls = () => page.eval(`performance.getEntriesByType("resource").filter((e) => e.name.includes("/engine/")).length`);
      const before = await engineCalls();
      const dialogs = page.dialogs.length;
      await page.choose("#book-language", "en");
      await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
      assert.equal(await page.text("#voice-title"), `Choose a voice for "${title}"`);
      await poll(() => page.text("#voice-chosen"), (t) => t === "Chosen: Kokoro · Bella (US, female)", "the chosen voice");
      assert.equal((await storedBook(page, title)).state, "choosing");
      await sleep(3000);
      assert.equal(await engineCalls(), before, "no engine file was fetched");
      assert.deepEqual(page.dialogs.slice(dialogs), []);
      await removeBook(page, title);
    },
  },
  {
    name: "the pane closes when its book is removed beside it",
    timeout: 120_000,
    async run({ page, site, tmp }) {
      const title = "Removed Beside";
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "removed-beside.epub", shortBook(title))]);
      await waitForBookView(page, title);
      await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
      await removeBook(page, title);
      await page.waitFor(`document.getElementById("voice-pane").hidden && !document.getElementById("books-pane").hidden`,
        { timeout: 5000, what: "the Audiobooks tool in place of the pane" });
    },
  },
  {
    name: "a sample stopped in the pane does not hold Hear it in the Text tab",
    timeout: 300_000,
    async run({ page, site, tmp, assert, log }) {
      const title = "Two Samples";
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "two-samples.epub", shortBook(title))]);
      await waitForBookView(page, title);
      await page.waitFor(`!document.getElementById("voice-pane").hidden && !document.getElementById("voice-hear").hidden
        && !document.getElementById("voice-hear").disabled`, { timeout: 30_000, what: "Hear it read from your book" });
      await watchStatus(page);
      await page.click("#voice-hear");
      // While the sample is made, Close stops it (its job still ends) and the Text tab's Hear it comes in the same
      // task, before that end.
      await page.waitFor(`new Promise((resolve) => {
        const note = document.getElementById("voice-bar-note");
        const atWork = () => {
          if (note.textContent !== "Making the sample.") return;
          observer.disconnect();
          document.getElementById("voice-close").click();
          document.getElementById("tab-text").click();
          document.getElementById("text-hear").click();
          resolve(true);
        };
        const observer = new MutationObserver(atWork);
        observer.observe(note, { childList: true, characterData: true, subtree: true });
        atWork();
      })`, { timeout: 120_000, what: "the book sample at work" });
      const end = await page.waitFor(`(() => {
        const audio = document.getElementById("text-sample-audio");
        if (audio.currentTime > 0.2 && !audio.paused) return "playing";
        const status = document.getElementById("status");
        return status.classList.contains("error") && status.textContent;
      })()`, { timeout: 180_000, what: "the Text tab's sample to play" });
      const seen = await page.eval("window.__statusSeen");
      const download = (line) => line?.startsWith("Getting the voice model");
      log(`the status lines (the last download line only): ${js(seen.filter((line, i) => !download(line) || !download(seen[i + 1])))}`);
      assert.equal(end, "playing", `the status lines: ${js(seen)}`);
      assert.equal(seen.includes(BUSY), false, `the status lines: ${js(seen)}`);
      assert.equal(seen.includes("Starting."), true, `the status lines: ${js(seen)}`);
      await page.click("#text-hear");
      await page.waitFor(`document.getElementById("text-hear").textContent === "Hear it"`, { timeout: 5000, what: "the sample to stop" });
      await page.click("#tab-books");
      await removeBook(page, title);
    },
  },
  {
    name: "the welcome panel shows until it is closed",
    timeout: 120_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await page.eval(`localStorage.removeItem("wasmvoice.welcome")`);
      await page.goto(site);
      await closeIntro(page);
      const shown = (id) => page.eval(`document.getElementById(${js(id)}).getClientRects().length > 0`);
      assert.ok(await shown("welcome"), "the panel shows");
      assert.equal(await page.text("#welcome-title"), "Turn any book into an audiobook");
      assert.deepEqual(await page.eval(`[...document.querySelectorAll("#welcome li")].map((li) => li.textContent.trim())`), WELCOME_POINTS);
      assert.equal(await page.eval(`document.querySelectorAll("#welcome li > svg[aria-hidden=true]").length`), 4, "a check mark each");
      assert.deepEqual(await page.eval(`(() => { const a = document.querySelector("#welcome a");
        return [a.textContent, a.getAttribute("href"), a.target, a.rel]; })()`),
      ["Open source", "https://github.com/Aditya1404Sal/wasmvoice", "_blank", "noopener noreferrer"]);
      const box = await page.eval(`(() => { const r = document.getElementById("welcome-close").getBoundingClientRect(); return [r.width, r.height]; })()`);
      assert.ok(box[0] >= 44 && box[1] >= 44, `the close button is ${box} px`);
      const dark = `matchMedia("(prefers-color-scheme: dark)").matches`;
      const ownScheme = await page.eval(dark);
      try {
        for (const value of ["light", "dark"]) {
          await page.send("Emulation.setEmulatedMedia", SCHEME(value));
          await page.waitFor(`matchMedia("(prefers-color-scheme: ${value})").matches`, { timeout: 5000, what: `the ${value} palette` });
          await sleep(600);
          const texts = await page.eval(WELCOME_COLOURS);
          assert.ok(texts.length >= 7, `${texts.length} texts`);
          const low = texts.map((t) => ({ ...t, ratio: contrastRatio(t.colour, t.background) })).filter((t) => t.ratio < 4.5);
          assert.deepEqual(low, [], `${value}: texts under 4.5:1`);
        }
      } finally {
        // Later steps and checks run in the default scheme again.
        await page.send("Emulation.setEmulatedMedia", { features: [] });
      }
      await page.waitFor(`${dark} === ${ownScheme}`, { timeout: 5000, what: "the page's own colour scheme" });
      await page.click("#welcome-close");
      assert.ok(!(await shown("welcome")), "the panel is hidden after the close");
      assert.equal(await page.text("#book-empty .book-hint"), HINT);
      assert.ok(await page.eval(`document.querySelector("#book-empty .book-hint").getClientRects().length > 0`), "the hint stays");
      await page.goto(site);
      await closeIntro(page);
      assert.ok(!(await shown("welcome")), "still closed after a reload");
      await page.eval(`localStorage.removeItem("wasmvoice.welcome")`);
      await page.goto(site);
      await closeIntro(page);
      assert.ok(await shown("welcome"), "open again without the key");
      const title = "Welcome Away";
      await page.eval(DROP_ON("#books-pane", [{ name: "Welcome Away.epub", base64: b64(shortBook(title)) }]));
      await waitForBookView(page, title);
      assert.ok(await page.eval(`document.getElementById("book-empty").hidden`), "the empty view is gone");
      await removeBook(page, title);
      await page.eval(`localStorage.removeItem("wasmvoice.welcome")`);
    },
  },
  {
    name: "the keep-open line says what to do for the device while a book converts",
    timeout: 5 * 60_000,
    async run({ page, site, tmp, assert }) {
      const computer = "Keep Open";
      const phone = "Keep Open Phone";
      const converting = (title) => page.waitFor(`/^converting/.test(${bookState(title)}) && window.__engineRuns.length === 1`,
        { timeout: 60_000, what: `${title}: in work` });
      try {
        await page.goto(site);
        await closeIntro(page);
        await page.eval(HELD_ENGINE);
        await startBook(page, tmp, computer);
        await converting(computer);
        assert.equal(await page.eval(keepOpen), COMPUTER_LINE);
        // Pause ends the work at the run's boundary, so the line goes.
        await page.click("#book-pause");
        await page.eval("window.__engineFail()");
        await page.waitFor(`/^(paused|failed)/.test(${bookState(computer)})`, { timeout: 30_000, what: `${computer}: not converting` });
        assert.equal(await page.eval(keepOpen), null, "the line stays after the work ended");
        await page.eval(REAL_ENGINE);
        await removeBook(page, computer);

        await page.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA, userAgentMetadata: ANDROID_METADATA });
        await page.goto(site);
        await closeIntro(page);
        await page.eval(HELD_ENGINE);
        await startBook(page, tmp, phone);
        await converting(phone);
        assert.equal(await page.eval(keepOpen), PHONE_LINE);
      } finally {
        await page.eval(REAL_ENGINE);
        await page.send("Emulation.setUserAgentOverride", { userAgent: "" });
        await page.reload();
        await closeIntro(page);
      }
      for (const title of [computer, phone]) await removeBook(page, title).catch(() => {});
    },
  },
];
