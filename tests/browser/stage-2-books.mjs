// Stage 2 browser checks: the player, books from EPUB and TXT files, Pause and Continue, the M4B download
// and Remove. They build on each other; stage-2.check.mjs runs them in order.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { parseEpub } from "../../site/js/books/epub.js";
import { roman } from "../../site/js/ui/roman.js";
import { makeEpub } from "../helpers/epub.mjs";
import { READY, js, mark, openTextTool, poll, sleep, storageMb, waitForEnd, watchStatus } from "./helpers.mjs";
import {
  AUDIO, CHECK_BOOK, CHECK_CHAPTERS, PLAYER_TITLE, audioTime, avfoundationChapters, ffprobeTags, bookRows, bookState, bookTitleButton,
  chapterMark, chapterRows, checkBook, clickBook, endSlowReads, ffprobeChapters, playButton, slowNextRead, stateOf, storedBook,
  closeChoosePane, startNewBook, tmpFile, waitForBookView, waitForReady, waitForStart, waitUntilPlaying,
} from "./book-helpers.mjs";
import { TEST_TEXT, TEST_TITLE } from "./texts.mjs";

/** Clicks a jump button on the paused player and returns the time before and after. */
async function jumpWith(page, button) {
  const before = await audioTime(page);
  await page.click(button);
  const after = await poll(() => audioTime(page), (t) => Math.abs(t - before) > 1, `${button} to move the time`, 5000);
  return { before, after };
}

const frenchBook = () => makeEpub({
  title: "Le Livre", author: "Une Autrice", language: "fr-FR", toc: "nav",
  chapters: [
    { title: "Le Début", paragraphs: ["Le gardien du phare montait chaque soir l’escalier étroit.", "Il comptait chaque marche par habitude."] },
    { title: "La Fin", paragraphs: ["Au matin, la mer était calme et grise.", "Les bateaux rentraient lentement au port."] },
  ],
});

/** About 4500 characters, so its audio (over 1 MB) shows in the storage line's MB number. */
const twoChaptersTxt = () => {
  const paragraph = (n) => `Paragraph ${n} of this chapter. The keeper of the small museum opened the doors at nine, swept the stone floor ` +
    "and set the chairs in a row. Visitors came slowly through the morning, looked at the old maps on the walls, and asked the same questions about the ships.";
  const chapter = (heading) => [heading, ...Array.from({ length: 8 }, (_, i) => paragraph(i + 1))].join("\n\n");
  return [chapter("CHAPTER I"), chapter("CHAPTER II")].join("\n\n") + "\n";
};

/** "mm:ss" or "h:mm:ss" -> seconds */
const clockSeconds = (text) => text.split(":").reduce((s, part) => s * 60 + Number(part), 0);

/**
 * Page code: records in window.__download what #book-download does while an M4B is made ("off", "on"),
 * the drawings of the book view that the check asks for ("draw") and the click on the download link ("link").
 */
const WATCH_DOWNLOAD = `(() => {
  const button = document.getElementById("book-download");
  const seen = window.__download = [];
  window.__downloadObserver = new MutationObserver(() => seen.push(button.disabled ? "off" : "on"));
  window.__downloadObserver.observe(button, { attributes: true, attributeFilter: ["disabled"] });
  window.__anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) seen.push("link");
    return window.__anchorClick.call(this);
  };
})()`;
const UNWATCH_DOWNLOAD = `(() => {
  window.__downloadObserver.disconnect();
  HTMLAnchorElement.prototype.click = window.__anchorClick;
  return window.__download;
})()`;
/** Page code: selects the book again every 100 ms (each time a new drawing) until the download link is clicked. */
const DRAW_UNTIL_LINK = (title) => `(async () => {
  for (let i = 0; i < 100 && !window.__download.includes("link"); i++) {
    ${bookTitleButton(title)}.click();
    window.__download.push("draw");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
})()`;

export const bookChecks = [
  {
    name: "the player: play, pause, 15 seconds, speed and seek",
    timeout: 300_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await page.fill("#text", TEST_TEXT);
      await watchStatus(page);
      await page.click("#make");
      const end = await waitForEnd(page, 180_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);

      await waitUntilPlaying(page);
      await page.click("#play");
      await page.waitFor(`${AUDIO}.paused && document.getElementById("play").textContent === "Play"`,
        { timeout: 5000, what: "#play to pause the audio and say Play" });

      const duration = await page.eval(`${AUDIO}.duration`);
      assert.ok(duration > (await audioTime(page)) + 16, `the narration has ${duration} s, too short for a 15 s jump`);
      const ahead = await jumpWith(page, "#forward15");
      assert.ok(Math.abs(ahead.after - ahead.before - 15) <= 0.5, `forward: ${ahead.before} s -> ${ahead.after} s`);
      const behind = await jumpWith(page, "#back15");
      assert.ok(Math.abs(behind.before - behind.after - 15) <= 0.5, `back: ${behind.before} s -> ${behind.after} s`);
      log(`${duration.toFixed(1)} s; forward ${ahead.before.toFixed(2)} -> ${ahead.after.toFixed(2)} s, back -> ${behind.after.toFixed(2)} s`);

      await page.choose("#speed", "1.5");
      assert.equal(await page.eval(`${AUDIO}.playbackRate`), 1.5);
      await page.reload();
      await waitForStart(page);
      assert.equal(await page.eval(`document.getElementById("speed").selectedOptions[0].textContent`), "1.5x");
      // The reloaded player is empty: select the narration again; it plays at the stored speed.
      await page.click(await mark(page,
        `[...document.querySelectorAll("#shelf-list .item-title")].find((b) => b.textContent === ${js(TEST_TITLE)})`, "narration"));
      await waitUntilPlaying(page);
      assert.equal(await page.eval(`${AUDIO}.playbackRate`), 1.5);
      await page.choose("#speed", "1");
      assert.equal(await page.eval(`${AUDIO}.playbackRate`), 1);

      const max = Number(await page.eval(`document.getElementById("seek").max`));
      await page.fill("#seek", String(max / 2));
      const middle = await page.eval(`({ time: ${AUDIO}.currentTime, duration: ${AUDIO}.duration })`);
      assert.ok(Math.abs(middle.time - middle.duration / 2) <= 1, `after the seek: ${middle.time} s of ${middle.duration} s`);

      assert.equal(await page.eval(`navigator.mediaSession.metadata?.title`), TEST_TITLE);
      const clock = await page.text("#clock");
      assert.match(clock, /^\d\d:\d\d \/ \d\d:\d\d$/);
      log(`seek to ${middle.time.toFixed(2)} of ${middle.duration.toFixed(2)} s; clock ${clock}`);
    },
  },
  {
    name: "an EPUB becomes a book with the chapters of its table of contents",
    timeout: 120_000,
    async run({ page, tmp, assert, log }) {
      const before = await bookRows(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "the-test-machine.epub", checkBook())]);
      await startNewBook(page, CHECK_BOOK);
      assert.equal(await page.eval(`document.getElementById("books-pane").hidden`), false);
      const facts = await page.text("#book-facts");
      log(`facts: ${facts}`);
      assert.ok(facts.startsWith("A. Writer · 3 chapters · English · approximately"), facts);
      assert.deepEqual((await chapterRows(page)).map((r) => r.title), CHECK_CHAPTERS);
      // The EPUB's own cover image, not a cloth cover, in the book view and on the shelf.
      await page.waitFor(`/^blob:/.test(document.querySelector("#book-cover img")?.src ?? "")`,
        { timeout: 10_000, what: "the cover image in the book view" });
      assert.equal(await page.eval(`!!document.querySelector("#book-cover .cloth-cover")`), false, "the book view shows a cloth cover");
      const rows = await poll(() => bookRows(page), (r) => r.length === before.length + 1, "the new book row");
      assert.equal(rows[0].title, CHECK_BOOK);
      assert.equal(rows[0].cover, true, "the shelf row has no cover image");
      log(`shelf: ${rows[0].title} / ${rows[0].state}`);
    },
  },
  {
    name: "chapter 1 plays while later chapters convert",
    timeout: 300_000,
    async run({ page, assert, log }) {
      const converting = /^converting · \d+%$/;
      await page.waitFor(`${chapterMark(1)} === "✓" && ${converting}.test(${bookState(CHECK_BOOK)})`,
        { timeout: 240_000, what: "chapter 1 ✓ while the book converts" });
      await page.click(playButton(1));
      // The narration of the player check may still play: wait for the chapter itself.
      await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[0])}`, { timeout: 10_000, what: "chapter 1 in the player" });
      await waitUntilPlaying(page);
      const state = await stateOf(page, CHECK_BOOK);
      log(`playing ${CHECK_CHAPTERS[0]} at ${(await audioTime(page)).toFixed(2)} s; shelf: ${state}; book: ${await page.text("#book-progress")}`);
      assert.match(state, converting);
    },
  },
  {
    name: "Pause and Continue",
    timeout: 300_000,
    async run({ page, assert, log }) {
      await page.waitFor(`/^◐ \\d+%$/.test(${chapterMark(2)})`, { timeout: 120_000, what: "chapter 2 to convert" });
      await page.click("#book-pause");
      // A new drawing of the view while the pause waits for the run boundary keeps Pause off.
      await clickBook(page, CHECK_BOOK);
      await sleep(500);
      const pending = await page.eval(`({ state: ${bookState(CHECK_BOOK)}, hidden: document.getElementById("book-pause").hidden,
        disabled: document.getElementById("book-pause").disabled })`);
      log(`after Pause and a new drawing: ${js(pending)}`);
      assert.ok(pending.hidden || pending.disabled, `Pause is on again while its pause waits: ${js(pending)}`);
      const paused = await page.waitFor(`(() => { const m = /^paused · (\\d+)%$/.exec(${bookState(CHECK_BOOK)}); return m ? Number(m[1]) : null; })()`,
        { timeout: 60_000, what: "paused · P%" });
      assert.equal(await page.text("#book-progress"), `Paused at ${paused}%.`);
      await page.click("#book-continue");
      const going = await page.waitFor(`(() => { const m = /^converting · (\\d+)%$/.exec(${bookState(CHECK_BOOK)}); return m ? Number(m[1]) : null; })()`,
        { timeout: 60_000, what: "converting · Q%" });
      log(`paused at ${paused}%, went on at ${going}%`);
      assert.ok(going >= paused, `paused at ${paused}%, went on at ${going}%`);
    },
  },
  {
    name: "the M4B download has the title and the chapter marks",
    timeout: 480_000,
    async run({ page, assert, audioFacts, log }) {
      await waitForReady(page, CHECK_BOOK, 300_000);
      const lengths = (await chapterRows(page)).map((r) => clockSeconds(r.length));
      const shown = lengths.reduce((a, b) => a + b, 0);
      // While the M4B is made, new drawings of the view keep Download off: no second build.
      // The read of chapter 3 is made slower, so the build lasts long enough for several drawings.
      const { id } = await storedBook(page, CHECK_BOOK);
      await page.eval(WATCH_DOWNLOAD);
      await slowNextRead(page, id, "chapter-003.m4a");
      let seen;
      let download;
      try {
        download = await page.download(async () => {
          await page.click("#book-download");
          await page.eval(DRAW_UNTIL_LINK(CHECK_BOOK));
        }, { timeout: 180_000 });
      } finally {
        seen = await page.eval(UNWATCH_DOWNLOAD);
        await endSlowReads(page);
      }
      const { path, name } = download;
      const beforeLink = seen.slice(0, seen.indexOf("link"));
      log(`#book-download while the M4B is made: ${seen.join(" ")}`);
      assert.ok(seen.includes("link"), `no download link: ${seen.join(" ")}`);
      assert.ok(beforeLink.filter((s) => s === "draw").length >= 2, `fewer than 2 drawings during the build: ${seen.join(" ")}`);
      assert.ok(!beforeLink.includes("on"), `Download was on during the build: ${seen.join(" ")}`);
      await page.waitFor(`!document.getElementById("book-download").disabled`, { timeout: 10_000, what: "Download on again after the build" });

      const facts = await audioFacts(path);
      log(`${name}: ${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.seconds.toFixed(1)} s (chapters shown: ${lengths.join(" + ")} s), rms ${Math.round(facts.rms)}`);
      assert.equal(name, `${CHECK_BOOK}.m4b`);
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 44100);
      assert.ok(Math.abs(facts.seconds - shown) <= 3, `the file has ${facts.seconds} s, the chapters ${shown} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
      const titles = ["The Beginning", "The Long Middle", "The End"];
      const avfoundation = await avfoundationChapters(path);
      if (avfoundation) {
        log(`AVFoundation: ${avfoundation.map((c) => `${c.title} at ${c.start.toFixed(1)} s`).join(", ")}`);
        assert.deepEqual(avfoundation.map((c) => c.title), titles);
      } else {
        log("no swift: AVFoundation does not read the chapters");
      }
      const ffprobe = await ffprobeChapters(path);
      if (ffprobe) {
        log(`ffprobe: ${ffprobe.map((c) => `${c.title} at ${c.start.toFixed(1)} s`).join(", ")}`);
        assert.deepEqual(ffprobe.map((c) => c.title), titles);
      } else {
        log("no ffprobe: the chapters are not read as Audiobookshelf reads them");
      }
      const tags = await ffprobeTags(path);
      if (tags) {
        log(`ffprobe tags: title ${js(tags.title)}, author ${js(tags.artist)}, cover ${tags.cover}`);
        assert.equal(tags.title, CHECK_BOOK);
        assert.equal(tags.artist, "A. Writer");
        assert.ok(tags.cover, "no cover stream with disposition attached_pic");
      }
    },
  },
  {
    name: "the player goes on to the next chapter and keeps the position",
    timeout: 180_000,
    async run({ page, assert, log }) {
      await page.click(playButton(1));
      await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[0])} && !${AUDIO}.paused && ${AUDIO}.duration > 3`,
        { timeout: 10_000, what: "chapter 1 to play" });
      await page.fill("#seek", String((await page.eval(`${AUDIO}.duration`)) - 2));
      await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[1])} && !${AUDIO}.paused && ${AUDIO}.duration > 40`,
        { timeout: 10_000, what: `${CHECK_CHAPTERS[1]} to play` });
      await page.fill("#seek", "30");
      await page.click("#play");
      await page.waitFor(`${AUDIO}.paused`, { timeout: 5000, what: "the pause" });
      const saved = await poll(() => storedBook(page, CHECK_BOOK),
        (item) => item?.position?.chapter === 1 && Math.abs(item.position.seconds - 30) < 2, "the stored position");

      await page.reload();
      await waitForStart(page);
      await clickBook(page, CHECK_BOOK);
      await waitForBookView(page, CHECK_BOOK);
      await page.waitFor(`!document.getElementById("play").disabled && ${AUDIO}.readyState >= 1 && ${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[1])}`,
        { timeout: 10_000, what: "the book's place in the player" });
      await page.click("#play");
      await waitUntilPlaying(page);
      const at = await page.eval(`({ title: ${PLAYER_TITLE}, time: ${AUDIO}.currentTime })`);
      log(`saved ${saved.position.seconds.toFixed(2)} s of chapter 2; after the reload ${at.title} at ${at.time.toFixed(2)} s`);
      assert.equal(at.title, CHECK_CHAPTERS[1]);
      assert.ok(Math.abs(at.time - 30) <= 2, `chapter 2 plays from ${at.time} s`);
      await page.click("#play");
    },
  },
  {
    name: "a TXT file becomes a book",
    timeout: 420_000,
    async run({ page, tmp, assert, log }) {
      await page.setFiles("#book-file", [await tmpFile(tmp, "two-chapters.txt", twoChaptersTxt())]);
      await startNewBook(page, "two-chapters");
      assert.deepEqual((await chapterRows(page)).map((r) => r.title), ["I · CHAPTER I", "II · CHAPTER II"]);
      await waitForReady(page, "two-chapters", 360_000);
      log(`shelf: ${await stateOf(page, "two-chapters")}`);
    },
  },
  {
    name: "a French EPUB",
    timeout: 420_000,
    async run({ page, tmp, assert, log }) {
      await page.setFiles("#book-file", [await tmpFile(tmp, "le-livre.epub", frenchBook())]);
      await startNewBook(page, "Le Livre");
      assert.equal(await page.eval(`document.getElementById("book-language").selectedOptions[0]?.textContent`), "French");
      await waitForReady(page, "Le Livre", 360_000);
      const state = await stateOf(page, "Le Livre");
      log(`shelf: ${state}; facts: ${await page.text("#book-facts")}`);
      assert.match(state, /^ready · .+ · French$/);
    },
  },
  {
    name: "a file that is not a book",
    timeout: 60_000,
    async run({ page, tmp, assert }) {
      const before = (await bookRows(page)).length;
      const status = `document.getElementById("book-status").textContent`;
      await page.setFiles("#book-file", [await tmpFile(tmp, "notes.docx", "PK not a book")]);
      await page.waitFor(`${status} === "The site reads EPUB, PDF and TXT files."`, { timeout: 10_000, what: "the type message" });
      await page.setFiles("#book-file", [await tmpFile(tmp, "scan.pdf", "%PDF-1.4 not a book")]);
      await page.waitFor(`${status} === "This PDF file is damaged. The site cannot read it."`, { timeout: 10_000, what: "the pdf message" });
      await sleep(1000);
      assert.equal((await bookRows(page)).length, before);
    },
  },
  {
    name: "Remove a book frees space",
    timeout: 60_000,
    async run({ page, assert, log }) {
      const before = await bookRows(page);
      assert.ok(before.some((r) => r.title === "two-chapters"), `no two-chapters on the shelf: ${js(before)}`);
      const mbBefore = await storageMb(page);
      const dialogs = page.dialogs.length;
      await clickBook(page, "two-chapters", ".remove");
      const rows = await poll(() => bookRows(page), (r) => r.length === before.length - 1, "the row to go away");
      assert.ok(!rows.some((r) => r.title === "two-chapters"));
      assert.deepEqual(page.dialogs.slice(dialogs), ["Remove this book and its audio?"]);
      const mbAfter = await poll(() => storageMb(page), (mb) => mb < mbBefore, `the storage line to go below ${mbBefore} MB`);
      log(`storage: ${mbBefore} MB -> ${mbAfter} MB`);
    },
  },
];

export const realEpubCheck = {
  name: "a real EPUB keeps its table of contents",
  needs: "epub",
  timeout: 180_000,
  async run({ page, options, assert, log }) {
    const book = await parseEpub(new Uint8Array(await readFile(options.epub)), { fileName: basename(options.epub) });
    const expected = book.chapters.map((c, i) => `${roman(i + 1)} · ${c.title}`);
    const before = (await bookRows(page)).length;
    await page.setFiles("#book-file", [options.epub]);
    await closeChoosePane(page, book.title);
    await page.waitFor(`document.querySelectorAll("#chapters li.chapter").length === ${expected.length}`,
      { timeout: 10_000, what: `${expected.length} chapter rows` });
    const titles = (await chapterRows(page)).map((r) => r.title);
    log(`${book.title}: ${titles.length} chapters, the first ${js(titles.slice(0, 3))}`);
    assert.deepEqual(titles, expected);
    await page.click("#book-remove");
    await poll(() => bookRows(page), (rows) => rows.length === before, "the book to go away", 60_000);
  },
};
