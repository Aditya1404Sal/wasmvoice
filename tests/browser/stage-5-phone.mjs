// Stage 5 browser checks of look A on a phone (site/css/app.css up to 640 px, ui/player.js): the cover row, the mini
// player and its sheet, the footer line, the narrations under the text box, 44 px controls, two screenshots at 390 px.
import { contrastRatio } from "../helpers/contrast.mjs";
import { closeIntro, js } from "./helpers.mjs";
import {
  AUDIO, PLAYER_TITLE, bookState, clickBook, closeChoosePane, playButton, removeBook, shortBook, startNewBook, tmpFile,
  waitForReady, waitUntilPlaying,
} from "./book-helpers.mjs";
import { TEXT, settled, visible } from "./stage-3-voices.mjs";
import { SCHEME, measure, screenshot } from "./stage-5-look.mjs";

const READY = "The Time Machine";
const CHOOSING = "Pride and Prejudice";
export const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, mobile: true };
const PHONE_ONLY = ["#add-book", "#player-open", ".player-mini-progress", "#player-book", "#page-foot"];
const MINI_BG = "#2a2420";
const MINI_PROGRESS = "#9cc7b8";

/** Sets the page's size and waits until the layout has it, so no click lands in the old layout. */
export async function setWidth(page, metrics) {
  await page.send("Emulation.setDeviceMetricsOverride", metrics);
  await page.waitFor(`innerWidth === ${metrics.width}`, { timeout: 5000, what: `a ${metrics.width} px layout` });
}
const phone = (page) => setWidth(page, PHONE);
/** Page code: whether the element has a box (CSS may hide it without the hidden attribute). */
const shows = (selector) => `((document.querySelector(${js(selector)})?.getClientRects().length ?? 0) > 0)`;
const box = (selector) => `document.querySelector(${js(selector)}).getBoundingClientRect().toJSON()`;
const SHEET_OPEN = `document.getElementById("player-open").getAttribute("aria-expanded")`;

/** Page code: the mini player's colours as #rrggbb: the background, the book, the title, the clock and the progress line. */
const MINI_COLOURS = `(() => {
  const hex = (rgb) => "#" + rgb.match(/[\\d.]+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const style = (selector, pseudo) => getComputedStyle(document.querySelector(selector), pseudo);
  const line = document.querySelector(".player-mini-progress");
  return {
    background: hex(style("#player").backgroundColor),
    book: hex(style("#player-book").color),
    title: hex(style("#player-title").color),
    clock: hex(style("#clock").color),
    progress: line ? hex(style(".player-mini-progress", "::before").backgroundColor) : null,
  };
})()`;

/** The mini player has the tokens of spec 5.1, and its book, title, clock and progress read at 4.5:1 or more on it. */
async function miniContrast(page, assert, log, what) {
  const colours = await page.eval(MINI_COLOURS);
  assert.equal(colours.background, MINI_BG, `${what}: the mini player's background`);
  assert.equal(colours.progress, MINI_PROGRESS, `${what}: the progress line`);
  for (const part of ["book", "title", "clock", "progress"]) {
    const ratio = contrastRatio(colours[part], colours.background);
    log(`${what}: ${part} ${colours[part]} on ${colours.background} ${ratio.toFixed(2)}:1`);
    assert.ok(ratio >= 4.5, `${what}: the ${part} has ${ratio.toFixed(2)}:1`);
  }
}

/** The page is no wider than the phone: nothing scrolls the page sideways. */
async function noSideways(page, assert, what) {
  const width = await page.eval(`document.documentElement.scrollWidth`);
  assert.ok(width <= PHONE.width, `${what}: the page is ${width} px wide`);
}

/** Opens or closes the player sheet with #player-open. */
async function sheet(page, open) {
  await page.click("#player-open");
  await page.waitFor(`${SHEET_OPEN} === ${js(String(open))} && ${open ? "" : "!"}${shows("#speed")}`,
    { timeout: 5000, what: open ? "the player sheet" : "the mini player" });
}

export const phoneChecks = [
  {
    name: "phone: the empty mini player",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await phone(page);
      await page.send("Emulation.setEmulatedMedia", SCHEME("light"));
      await page.goto(site);
      await closeIntro(page);
      assert.equal(await page.eval(`document.getElementById("player-title").classList.contains("muted")`), true, "the player is not empty");
      await miniContrast(page, assert, log, "empty, light");
    },
  },
  {
    name: "phone: two books",
    timeout: 300_000,
    async run({ page, tmp }) {
      await phone(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "phone-ready.epub", shortBook(READY))]);
      await startNewBook(page, READY);
      await page.setFiles("#book-file", [await tmpFile(tmp, "phone-choosing.epub", shortBook(CHOOSING))]);
      await closeChoosePane(page, CHOOSING);
      // A book that is ready when it is selected loads its first chapter into the player.
      await page.waitFor(`/^ready/.test(${bookState(READY)})`, { timeout: 240_000, what: `${READY}: ready` });
      await clickBook(page, READY);
      await waitForReady(page, READY, 10_000);
      await page.waitFor(`${PLAYER_TITLE} === "I · Morning"`, { timeout: 10_000, what: "the first chapter in the player" });
    },
  },
  {
    name: "phone: cover row",
    timeout: 30_000,
    async run({ page, assert }) {
      await phone(page);
      const row = await page.eval(`(() => {
        const list = document.getElementById("books-list");
        const items = [...list.querySelectorAll(".item")].map((li) => li.getBoundingClientRect());
        const add = document.getElementById("add-book").getBoundingClientRect();
        return {
          direction: getComputedStyle(list).flexDirection,
          overflow: getComputedStyle(list).overflowX,
          oneLine: items.every((r) => Math.abs(r.top - items[0].top) < 1) && Math.abs(add.top - items[0].top) < 1,
          addLast: items.every((r) => add.left >= r.right),
          drop: document.getElementById("drop").getClientRects().length > 0,
        };
      })()`);
      assert.deepEqual(row, { direction: "row", overflow: "auto", oneLine: true, addLast: true, drop: false });
      assert.equal(await page.eval(shows("#add-book")), true, "#add-book is hidden");
      assert.equal(await page.text("#add-book"), "+ Add a book");
      // The file input's own click opens the file chooser; the check stops it there.
      await page.eval(`document.getElementById("book-file").addEventListener("click", (event) => {
        window.__fileChooser = true;
        event.preventDefault();
      }, { once: true })`);
      await page.click("#add-book");
      await page.waitFor(`window.__fileChooser === true`, { timeout: 5000, what: "a click on #book-file" });
    },
  },
  {
    name: "phone: mini player",
    timeout: 60_000,
    async run({ page, assert, log }) {
      await phone(page);
      const mini = await page.eval(`(() => {
        const player = document.getElementById("player");
        const r = player.getBoundingClientRect();
        return { position: getComputedStyle(player).position, height: r.height, bottom: r.bottom };
      })()`);
      assert.equal(mini.position, "fixed");
      assert.ok(mini.height <= 72, `the mini player is ${mini.height} px high`);
      assert.ok(mini.bottom <= PHONE.height && mini.bottom >= PHONE.height - 30, `the mini player ends at ${mini.bottom} px`);
      assert.deepEqual(await page.eval(`[${shows("#play")}, ${shows("#player-book")}, ${shows("#player-title")}, ${shows("#speed")}, ${shows("#seek")}]`),
        [true, true, true, false, false], "the mini player shows play, the book and the chapter only");
      assert.equal(await page.eval(PLAYER_TITLE), "I · Morning");
      // The mini player names the book that plays, not only its chapter: the book view above may show another book.
      const text = await page.eval(`document.getElementById("player").innerText`);
      assert.ok(text.includes(READY) && text.includes("I · Morning"), `the mini player says ${js(text)}`);
      // A long book title stays on one line, cut with an ellipsis, and the mini player keeps its height.
      const long = await page.eval(`(() => {
        const book = document.getElementById("player-book");
        const before = book.textContent;
        book.textContent = "The Remarkable and Entirely Too Long History of a Very Small Lighthouse";
        const style = getComputedStyle(book);
        const found = {
          cut: book.scrollWidth > book.clientWidth, ellipsis: style.textOverflow,
          oneLine: book.getBoundingClientRect().height <= parseFloat(style.lineHeight) + 1,
          player: document.getElementById("player").getBoundingClientRect().height,
        };
        book.textContent = before;
        return found;
      })()`);
      assert.deepEqual([long.cut, long.ellipsis, long.oneLine], [true, "ellipsis", true], "a long title is not cut on one line");
      assert.ok(long.player <= 72, `with a long title the mini player is ${long.player} px high`);
      await miniContrast(page, assert, log, "light");
      await sheet(page, true);
      await sheet(page, false);
      // The progress line follows the audio.
      await page.click(playButton(1));
      await waitUntilPlaying(page);
      await page.waitFor(`(() => {
        const line = document.querySelector(".player-mini-progress");
        return Number(line.style.getPropertyValue("--progress")) > 0 && parseFloat(getComputedStyle(line, "::before").width) > 0;
      })()`, { timeout: 5000, what: "the progress line" });
      await page.click("#play");
      await page.waitFor(`${AUDIO}.paused`, { timeout: 5000, what: "the player to pause" });
    },
  },
  {
    name: "phone: pane hides the player",
    timeout: 30_000,
    async run({ page, assert }) {
      await phone(page);
      await page.click("#book-change-voice");
      await page.waitFor(visible("voice-pane"), { timeout: 10_000, what: "the voice pane" });
      assert.equal(await page.eval(`document.body.classList.contains("pane-open")`), true);
      assert.equal(await page.eval(shows("#player")), false, "the player shows over the voice pane");
      await page.click("#voice-close");
      await page.waitFor(shows("#player"), { timeout: 5000, what: "the player after the pane" });
      assert.equal(await page.eval(`document.body.classList.contains("pane-open")`), false);
    },
  },
  {
    name: "phone: footer",
    timeout: 30_000,
    async run({ page, assert }) {
      await phone(page);
      const foot = await page.eval(`(() => {
        const foot = document.getElementById("page-foot");
        return {
          shows: foot.getClientRects().length > 0,
          manage: ${shows("#manage-phone")} && foot.contains(document.getElementById("manage-phone")),
          links: [...foot.querySelectorAll("a")].filter((a) => a.getClientRects().length > 0).map((a) => a.getAttribute("href")),
          shelfLine: ${shows(".storage-line")},
          shelfLinks: ${shows(".site-links")},
        };
      })()`);
      assert.deepEqual(foot, { shows: true, manage: true, links: ["/notices.html", "/privacy.html"], shelfLine: false, shelfLinks: false });
      // The footer line ends the page, above the space of the mini player.
      await page.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
      const [line, player] = [await page.eval(box("#page-foot")), await page.eval(box("#player"))];
      assert.ok(line.bottom <= player.top, `the footer ends at ${line.bottom} px, the player starts at ${player.top} px`);
      await page.click("#manage-phone");
      await page.waitFor(visible("manage-pane"), { timeout: 10_000, what: "Manage" });
      await page.click("#manage-close");
      await page.waitFor(visible("books-pane"), { timeout: 10_000, what: "the book view" });
    },
  },
  {
    name: "phone: narrations under the text box",
    timeout: 30_000,
    async run({ page, assert }) {
      await phone(page);
      assert.equal(await page.eval(`document.body.classList.contains("tool-books")`), true);
      assert.equal(await page.eval(shows("#shelf-list")), false, "the narrations show with Audiobooks");
      await page.click("#tab-text");
      await page.waitFor(visible("text-pane"), { timeout: 10_000, what: "the Text tool" });
      const place = await page.eval(`({
        tool: [document.body.classList.contains("tool-text"), document.body.classList.contains("tool-books")],
        list: document.getElementById("shelf-list").getBoundingClientRect().top,
        text: document.getElementById("text").getBoundingClientRect().bottom,
        heading: ${shows("#shelf-heading")},
        books: ${shows("#books-list")},
      })`);
      assert.deepEqual(place.tool, [true, false], "body.tool-text");
      assert.ok(place.list > place.text, `the narrations start at ${place.list} px, the text box ends at ${place.text} px`);
      assert.deepEqual([place.heading, place.books], [true, false], "the Narrations heading shows, the books row hides");
      await page.click("#tab-books");
      await page.waitFor(visible("books-pane"), { timeout: 10_000, what: "the book view" });
    },
  },
  {
    name: "phone: 44 px controls at 390 px",
    timeout: 120_000,
    async run({ page, assert, log }) {
      await phone(page);
      await measure(page, ["app"], assert, log, "Audiobooks at 390 px");
      await noSideways(page, assert, "Audiobooks");
      await sheet(page, true);
      await measure(page, ["player"], assert, log, "the player sheet");
      await sheet(page, false);
      await page.click("#tab-text");
      await page.waitFor(visible("text-pane"), { timeout: 10_000, what: "the Text tool" });
      await settled(page, TEXT);
      await measure(page, ["app"], assert, log, "Text at 390 px");
      await noSideways(page, assert, "Text");
      // The voice pane of the book in the book view.
      await page.click("#tab-books");
      await page.waitFor(visible("books-pane"), { timeout: 10_000, what: "the book view" });
      await page.click("#book-change-voice");
      await page.waitFor(`${visible("voice-pane")} && document.querySelectorAll("#voice-rows .voice-chip").length > 0`,
        { timeout: 30_000, what: "the voice pane" });
      await measure(page, ["voice-pane"], assert, log, "the voice pane at 390 px");
      await noSideways(page, assert, "the voice pane");
      await page.click("#voice-close");
      await page.click("#manage-phone");
      await page.waitFor(`${visible("manage-pane")} && document.querySelectorAll("#manage-books .manage-row").length > 0`,
        { timeout: 10_000, what: "Manage" });
      await measure(page, ["manage-pane"], assert, log, "Manage at 390 px");
      await noSideways(page, assert, "Manage");
      await page.click("#manage-close");
      await page.click("#tab-books");
      await page.waitFor(visible("books-pane"), { timeout: 10_000, what: "the book view" });
    },
  },
  {
    name: "phone: screenshot look-light-390.png",
    timeout: 30_000,
    async run({ page, reportDir, log }) {
      await phone(page);
      await screenshot(page, reportDir, "look-light-390.png", log);
    },
  },
  {
    name: "phone: mini player in dark",
    timeout: 30_000,
    async run({ page, assert, log }) {
      await phone(page);
      await page.send("Emulation.setEmulatedMedia", SCHEME("dark"));
      await page.waitFor(`getComputedStyle(document.body).backgroundColor === "rgb(28, 25, 23)"`,
        { timeout: 5000, what: "the dark background" });
      await miniContrast(page, assert, log, "dark");
    },
  },
  {
    name: "phone: screenshot look-dark-390.png",
    timeout: 30_000,
    async run({ page, reportDir, log }) {
      await phone(page);
      await screenshot(page, reportDir, "look-dark-390.png", log);
    },
  },
  {
    name: "phone: the phone parts hide at 1280 px",
    timeout: 120_000,
    async run({ page, assert }) {
      await page.send("Emulation.setEmulatedMedia", { features: [] });
      await setWidth(page, { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      for (const selector of PHONE_ONLY) assert.equal(await page.eval(shows(selector)), false, `${selector} shows at 1280 px`);
      for (const selector of ["#books-heading", "#drop", ".storage-line", ".site-links", "#shelf-list"]) {
        assert.equal(await page.eval(shows(selector)), true, `${selector} hides at 1280 px`);
      }
      assert.equal(await page.eval(`getComputedStyle(document.getElementById("player")).position`), "sticky");
      // Removed before the override ends: the window's own width comes later, and a click could land in the old layout.
      for (const title of [READY, CHOOSING]) await removeBook(page, title);
      await page.send("Emulation.clearDeviceMetricsOverride", {});
    },
  },
];
