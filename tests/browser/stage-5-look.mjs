// Stage 5 browser checks of look A on a computer (site/css/app.css, ui/cover.js, ui/book-view.js): the palette in
// light and dark, serif titles, 44 px controls, the Contents rows, cloth covers, and two screenshots at 1280 x 900.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { closeIntro, js, sleep } from "./helpers.mjs";
import {
  AUDIO, PLAYER_TITLE, bookState, clickBook, closeChoosePane, playButton, removeBook, shortBook, tmpFile,
  waitForBookView, waitForReady, waitUntilPlaying,
} from "./book-helpers.mjs";
import { visible } from "./stage-3-voices.mjs";

const READY = "The Quiet Orchard";
const CHOOSING = "A Winter Journey";
export const SCHEME = (value) => ({ features: [{ name: "prefers-color-scheme", value }] });
const BACKGROUND = `getComputedStyle(document.body).backgroundColor`;

/** Page code: the shelf row of a book. */
const shelfRow = (title) =>
  `[...document.querySelectorAll("#books-list .item")].find((li) => li.querySelector(".item-title").textContent === ${js(title)})`;

/** Titles that come from a file name: one long word joined by `_` or `-`. */
const FILE_NAME_TITLES = ["the_time_machine", "programming-in-scala-5th-edition", "Supercalifragilisticexpialidocious"];
/** Titles of words that fit: none of their words may be split over two lines. */
const WORD_TITLES = [READY];

/** Page code: each shown cloth cover with this title, its title's font size and whether the title's box stays inside the cover. */
const clothTitles = (title) => `[...document.querySelectorAll(".cloth-cover")]
  .filter((cover) => cover.getClientRects().length > 0 && cover.querySelector(".cloth-title")?.textContent === ${js(title)})
  .map((cover) => {
    const text = cover.querySelector(".cloth-title");
    const outer = cover.getBoundingClientRect();
    const inner = text.getBoundingClientRect();
    const node = text.firstChild;
    const split = [...node.textContent.matchAll(/[^\\s]+/g)].filter((m) => {
      const range = document.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      return range.getClientRects().length !== 1;
    }).map((m) => m[0]);
    return {
      split,
      where: cover.closest("#book-cover") ? "book view" : "shelf",
      size: parseFloat(getComputedStyle(text).fontSize),
      inside: inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 &&
        inner.bottom <= outer.bottom + 0.5 && text.scrollWidth <= text.clientWidth,
    };
  })`;

/** Page code: the visible controls under the elements with these ids, and those under 44 px high. */
const controls = (ids) => `(() => {
  const small = [];
  let count = 0;
  for (const id of ${js(ids)}) {
    for (const el of document.getElementById(id).querySelectorAll("button, select, .voice-chip, #keep-screen")) {
      if (el.getClientRects().length === 0) continue;
      count++;
      const height = el.getBoundingClientRect().height;
      if (height < 44) small.push((el.id ? "#" + el.id : "." + [...el.classList].join(".")) + " " + height.toFixed(1));
    }
  }
  return { count, small };
})()`;

export async function measure(page, ids, assert, log, what) {
  const { count, small } = await page.eval(controls(ids));
  log(`${what}: ${count} controls`);
  assert.ok(count > 0, `${what}: no control measured`);
  assert.deepEqual(small, [], `${what}: controls under 44 px`);
}

/**
 * A screenshot without a hover, after the colour transitions of a palette change have ended.
 * @param {string} [scroll] page code that scrolls to the part to show; by default the top of the page
 */
export async function screenshot(page, reportDir, name, log, scroll = `window.scrollTo(0, 0)`) {
  await mkdir(reportDir, { recursive: true });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await page.eval(scroll);
  await sleep(600);
  const path = join(reportDir, name);
  await page.screenshot(path);
  log(path);
}

export const lookChecks = [
  {
    name: "light tokens",
    timeout: 60_000,
    async run({ page, site, assert }) {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.send("Emulation.setEmulatedMedia", SCHEME("light"));
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`performance.setResourceTimingBufferSize(10000)`);
      assert.equal(await page.eval(BACKGROUND), "rgb(245, 239, 228)");
    },
  },
  {
    name: "generated cover",
    timeout: 60_000,
    async run({ page, tmp, assert }) {
      await page.setFiles("#book-file", [await tmpFile(tmp, "look-ready.epub", shortBook(READY))]);
      await closeChoosePane(page, READY);
      const found = await page.eval(`({
        shelf: !!${shelfRow(READY)}?.querySelector(".cloth-cover"),
        book: !!document.querySelector("#book-cover .cloth-cover") && !document.getElementById("book-cover").hidden,
        cloth: document.querySelector("#book-cover .cloth-cover")?.style.getPropertyValue("--cloth") ?? "",
      })`);
      assert.equal(found.shelf, true, "no .cloth-cover on the shelf");
      assert.equal(found.book, true, "no .cloth-cover in the book view");
      assert.match(found.cloth, /^#[0-9A-F]{6}$/i);
    },
  },
  {
    name: "44 px controls",
    timeout: 300_000,
    async run({ page, tmp, assert, log }) {
      await measure(page, ["books-pane", "player"], assert, log, "a book that waits for a voice");
      await page.click("#book-choose");
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0`,
        { timeout: 30_000, what: "the voice pane" });
      await measure(page, ["voice-pane", "player"], assert, log, "the voice pane");
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
      await page.click("#book-start");
      await page.waitFor(`/^(waiting|converting|ready)/.test(${bookState(READY)})`, { timeout: 60_000, what: `${READY} to start` });
      await measure(page, ["books-pane", "player"], assert, log, "a book that converts");
      // A second book waits for a voice, so the shelf and the screenshots show two covers.
      await page.setFiles("#book-file", [await tmpFile(tmp, "look-choosing.epub", shortBook(CHOOSING))]);
      await closeChoosePane(page, CHOOSING);
      assert.equal(await page.eval(`!!${shelfRow(CHOOSING)}?.querySelector(".cloth-cover")`), true);
      await clickBook(page, READY);
      await waitForBookView(page, READY);
      await waitForReady(page, READY, 240_000);
      await measure(page, ["books-pane", "player"], assert, log, "a ready book");
    },
  },
  {
    name: "contents rows",
    timeout: 60_000,
    async run({ page, assert }) {
      const row = await page.eval(`(() => {
        const li = document.querySelector("#chapters li.chapter");
        return {
          parts: [...li.children].map((c) => c.classList[0]),
          title: li.querySelector(".chapter-title").textContent,
          leader: li.querySelector(".leader") ? getComputedStyle(li.querySelector(".leader")).borderBottomStyle : null,
          play: li.querySelector(".chapter-play")?.getAttribute("aria-label") ?? null,
          heading: document.querySelector(".contents-title")?.textContent ?? null,
        };
      })()`);
      assert.match(row.title, /^[IVXLCDM]+ · /);
      assert.deepEqual(row, {
        parts: ["chapter-mark", "chapter-title", "leader", "chapter-length", "chapter-play"],
        title: "I · Morning", leader: "dotted", play: "Play chapter 1", heading: "Contents",
      });
      await page.click(playButton(1));
      await waitUntilPlaying(page);
      assert.equal(await page.eval(PLAYER_TITLE), "I · Morning");
      await page.click("#play");
      await page.waitFor(`${AUDIO}.paused`, { timeout: 5000, what: "the player to pause" });
    },
  },
  {
    name: "a pane sample pauses the player",
    timeout: 240_000,
    async run({ page, assert }) {
      // The chapter loops, so it still plays when the sample starts unless the sample pauses it.
      await page.eval(`${AUDIO}.loop = true`);
      try {
        await page.click(playButton(1));
        await waitUntilPlaying(page);
        await page.click("#book-change-voice");
        // The rows first: the bar moves down when they are drawn.
        await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0 &&
          !document.getElementById("voice-hear").hidden && !document.getElementById("voice-hear").disabled`,
          { timeout: 30_000, what: "the pane with Hear it read from your book" });
        // Hear it read from your book, in the book's own voice.
        await page.click("#voice-hear");
        await page.waitFor(`document.getElementById("voice-audio").src.startsWith("blob:") && document.getElementById("voice-audio").currentTime > 0`,
          { timeout: 180_000, what: "the book sample to play" });
        assert.equal(await page.eval(`${AUDIO}.paused`), true, "the chapter plays on under the book sample");
        await page.click("#voice-hear");
        await page.waitFor(`document.getElementById("voice-audio").paused`, { timeout: 5000, what: "the sample to stop" });
        // A chip with a ready clip.
        await page.click("#play");
        await waitUntilPlaying(page);
        const clipChip = "#voice-rows .voice-chip.has-clip";
        await page.click(clipChip);
        await page.waitFor(`document.getElementById("voice-audio").currentTime > 0`, { timeout: 5000, what: "the clip to play" });
        assert.equal(await page.eval(`${AUDIO}.paused`), true, "the chapter plays on under the clip");
        await page.click(clipChip);
        await page.waitFor(`document.getElementById("voice-audio").paused`, { timeout: 5000, what: "the clip to stop" });
      } finally {
        await page.eval(`${AUDIO}.loop = false`);
      }
      // The sample does not start the chapter again; Play does.
      assert.equal(await page.eval(`${AUDIO}.paused`), true);
      await page.click("#voice-close");
      await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
    },
  },
  {
    name: "serif titles",
    timeout: 30_000,
    async run({ page, assert }) {
      for (const selector of ["#book-title", ".contents-title", ".chapter-title"]) {
        assert.match(await page.eval(`getComputedStyle(document.querySelector(${js(selector)})).fontFamily`), /Iowan Old Style/, selector);
      }
    },
  },
  {
    name: "no other host",
    timeout: 30_000,
    async run({ page, assert, log }) {
      const { count, others } = await page.eval(`(() => {
        const names = performance.getEntriesByType("resource").map((e) => e.name);
        return { count: names.length, others: names.filter((n) => /^https?:/.test(n) && new URL(n).host !== location.host) };
      })()`);
      log(`${count} resources, all from ${await page.eval("location.host")}`);
      assert.ok(count > 0);
      assert.deepEqual(others, []);
    },
  },
  {
    name: "screenshot look-light-1280.png",
    timeout: 30_000,
    async run({ page, reportDir, log }) {
      await screenshot(page, reportDir, "look-light-1280.png", log);
    },
  },
  {
    name: "dark tokens",
    timeout: 30_000,
    async run({ page, assert }) {
      await page.send("Emulation.setEmulatedMedia", SCHEME("dark"));
      await page.waitFor(`${BACKGROUND} === "rgb(28, 25, 23)"`, { timeout: 5000, what: "the dark background" }).catch(() => {});
      assert.equal(await page.eval(BACKGROUND), "rgb(28, 25, 23)");
    },
  },
  {
    name: "a cloth title keeps each word on one line",
    timeout: 30_000,
    async run({ page, assert, log }) {
      const covers = await page.eval(clothTitles(READY));
      assert.equal(covers.length, 2, "the shelf cover and the big cover");
      for (const c of covers) {
        log(`${c.where}: ${c.size.toFixed(1)} px, split words: ${c.split.join(", ") || "none"}`);
        assert.deepEqual(c.split, [], `${c.where}: words split over lines`);
      }
    },
  },
  {
    name: "screenshot look-dark-1280.png",
    timeout: 120_000,
    async run({ page, reportDir, log }) {
      await screenshot(page, reportDir, "look-dark-1280.png", log);
      await page.send("Emulation.setEmulatedMedia", { features: [] });
      await page.send("Emulation.clearDeviceMetricsOverride", {});
      for (const title of [READY, CHOOSING]) await removeBook(page, title);
    },
  },
  {
    name: "cloth titles from file names",
    timeout: 120_000,
    async run({ page, site, tmp, assert, log }) {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.goto(site);
      await closeIntro(page);
      const titles = [...FILE_NAME_TITLES, ...WORD_TITLES];
      for (const [i, title] of titles.entries()) {
        await page.setFiles("#book-file", [await tmpFile(tmp, `file-name-${i}.epub`, shortBook(title))]);
        await closeChoosePane(page, title);
      }
      try {
        for (const width of [1280, 390]) {
          await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
          await page.waitFor(`innerWidth === ${width}`, { timeout: 5000, what: `a ${width} px layout` });
          for (const title of titles) {
            // The shelf shows both covers; the book view shows the selected one, on a computer only.
            await clickBook(page, title);
            await waitForBookView(page, title);
            const covers = await page.eval(clothTitles(title));
            for (const c of covers) log(`${width} px, ${title}, ${c.where}: ${c.size.toFixed(1)} px, inside: ${c.inside}`);
            assert.equal(covers.length, width > 640 ? 2 : 1, `${width} px, ${title}: the cloth covers shown`);
            for (const c of covers) {
              assert.ok(c.size >= 9, `${width} px, ${title}, ${c.where}: the title is ${c.size.toFixed(1)} px`);
              assert.ok(c.inside, `${width} px, ${title}, ${c.where}: the title runs outside its cover`);
              if (WORD_TITLES.includes(title)) assert.deepEqual(c.split, [], `${width} px, ${title}, ${c.where}: words split over lines`);
            }
          }
        }
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        for (const title of titles) await removeBook(page, title);
      }
    },
  },
];
