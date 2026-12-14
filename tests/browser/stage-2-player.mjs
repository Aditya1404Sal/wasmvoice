// Stage 2 browser checks of the book player: chapters in sequence, the lock screen, a chapter made later,
// Remove of the book in play, and selecting a book while something plays. stage-2.check.mjs runs them in order.
import { js, mark, poll, sleep } from "./helpers.mjs";
import {
  AUDIO, CHECK_BOOK, CHECK_CHAPTERS, COVER_PNG, EMPTY_BAR, PLAYER_TITLE, SINE_CHAPTER, audioTime, bookRows, bookTitleButton,
  chapterMark, clickBook, endSlowReads, playButton, slowNextRead, storedBook, waitForBookView, waitForStart, waitUntilPlaying,
} from "./book-helpers.mjs";
import { TEST_TITLE } from "./texts.mjs";

// The book-path player harness: chapters made by the encoder worker, put on the shelf as a book, played by the page's player.
const HARNESS = {
  title: "Harness Book",
  author: "H. Writer",
  chapters: [
    { title: "Sine One", seconds: 25 },
    { title: "Sine Two", seconds: 8 },
    { title: "Made Later", text: "The last chapter is made by the voice while the book waits." },
  ],
};
/** Records the Media Session action handlers in window.__actions (a page script, before the app starts). */
const RECORD_ACTIONS = `(() => {
  window.__actions = {};
  const set = MediaSession.prototype.setActionHandler;
  MediaSession.prototype.setActionHandler = function (action, handler) {
    window.__actions[action] = handler;
    return set.call(this, action, handler);
  };
})();`;

/** Puts the harness book on the shelf: its sine chapters ready, the others waiting, the book paused. */
const addHarnessBook = (page) => page.eval(`(async () => {
  const sine = ${SINE_CHAPTER};
  const [{ createShelf }, { createOpfsStorage }, { findModel }, { chunkCounts, chapterFile }] = await Promise.all([
    import("/js/store/shelf.js"), import("/js/store/opfs.js"), import("/js/catalogue/catalogue.js"), import("/js/jobs/convert-book.js")]);
  const entry = findModel(await (await fetch("/catalogue.json")).json(), "supertonic-3-f16");
  const spec = ${js(HARNESS)};
  const png = Uint8Array.from(atob(${js(COVER_PNG)}), (c) => c.charCodeAt(0));
  const book = {
    title: spec.title, author: spec.author, language: "en", cover: { type: "image/png", bytes: png },
    chapters: spec.chapters.map((c) => ({ title: c.title, text: c.text ?? "A chapter of one tone." })),
  };
  const counts = chunkCounts({ chapters: book.chapters, entry, language: "en" });
  const shelf = createShelf(await createOpfsStorage());
  const item = await shelf.addBook({ book, language: "en", modelId: entry.id, voice: "M1", chunkCounts: counts });
  for (const [i, c] of spec.chapters.entries()) {
    if (!c.seconds) continue;
    const { m4a, seconds } = await sine(entry.sampleRate, c.seconds, c.title);
    await shelf.saveFile(item.id, chapterFile(i), m4a);
    await shelf.updateChapter(item.id, i, { state: "ready", done: counts[i], seconds });
  }
  await shelf.update(item.id, { state: "paused" });
  return item.id;
})()`);

const narrationTitle = `[...document.querySelectorAll("#shelf-list .item-title")].find((b) => b.textContent === ${js(TEST_TITLE)})`;

export const playerChecks = [
  {
    name: "the book player: chapters in sequence, the lock screen and a chapter made later",
    timeout: 300_000,
    async run({ page, assert, log }) {
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD_ACTIONS });
      try {
        await addHarnessBook(page);
        await page.reload();
        await waitForStart(page);
        await clickBook(page, HARNESS.title);
        await waitForBookView(page, HARNESS.title);
        // A selected book waits at its place without playing.
        await page.waitFor(`${PLAYER_TITLE} === "I · Sine One" && ${AUDIO}.paused && !document.getElementById("play").disabled`,
          { timeout: 10_000, what: "the book loaded in the player, not playing" });

        await page.choose("#speed", "2");
        await page.click(playButton(1));
        await waitUntilPlaying(page);
        assert.deepEqual(await page.eval(`["download-m4a", "download-wav"].map((id) => document.getElementById(id).hidden)`), [true, true]);
        const meta = await page.eval(`(() => {
          const m = navigator.mediaSession.metadata;
          return { title: m.title, artist: m.artist, album: m.album, art: m.artwork.map((a) => a.src) };
        })()`);
        log(`metadata: ${js(meta)}`);
        assert.deepEqual({ ...meta, art: meta.art.map((src) => src.startsWith("blob:")) },
          { title: "Sine One", artist: HARNESS.author, album: HARNESS.title, art: [true] });

        // The lock screen's track buttons move between chapters.
        await page.eval(`window.__actions.nexttrack()`);
        await page.waitFor(`${PLAYER_TITLE} === "II · Sine Two" && !${AUDIO}.paused`, { timeout: 10_000, what: "nexttrack" });
        await page.eval(`window.__actions.previoustrack()`);
        await page.waitFor(`${PLAYER_TITLE} === "I · Sine One" && !${AUDIO}.paused`, { timeout: 10_000, what: "previoustrack" });

        // The position is saved every 10 s while it plays, without a pause (the end of the chapter is 25 s).
        const ten = await poll(() => storedBook(page, HARNESS.title),
          (item) => item?.position?.chapter === 0 && item.position.seconds >= 9.5 && item.position.seconds < 24, "the 10 s position save", 20_000);
        log(`saved while playing: ${js(ten.position)}`);

        // Chapter 1 ends, chapter 2 plays at the same speed; chapter 3 is not made yet.
        await page.waitFor(`${PLAYER_TITLE} === "II · Sine Two"`, { timeout: 30_000, what: "the next chapter" });
        assert.equal(await page.eval(`${AUDIO}.playbackRate`), 2);
        await page.waitFor(`${PLAYER_TITLE} === "Chapter 3 is not ready yet." && ${AUDIO}.paused`, { timeout: 15_000, what: "Chapter 3 is not ready yet." });
        await page.click("#play");
        await sleep(1000);
        assert.deepEqual(await page.eval(`[${PLAYER_TITLE}, ${AUDIO}.paused]`), ["Chapter 3 is not ready yet.", true]);
        const before = await poll(() => storedBook(page, HARNESS.title), (item) => item?.position?.chapter === 1 && item.position.seconds > 7,
          "the position at the end of chapter 2");

        // The queue makes chapter 3; its change gives the player the new chapter states.
        await page.click("#book-continue");
        await page.waitFor(`${chapterMark(3)} === "✓"`, { timeout: 120_000, what: "chapter 3 to be made" });
        const after = await storedBook(page, HARNESS.title);
        assert.deepEqual(after.position, before.position, "the checkpoints kept the stored position");
        await page.click("#play");
        await page.waitFor(`${PLAYER_TITLE} === "III · Made Later" && !${AUDIO}.paused && ${AUDIO}.duration > 1`,
          { timeout: 10_000, what: "#play to go on to chapter 3" });
        await page.fill("#seek", String((await page.eval(`${AUDIO}.duration`)) - 0.5));
        await page.waitFor(`${PLAYER_TITLE} === "The end of the book." && ${AUDIO}.paused`, { timeout: 15_000, what: "The end of the book." });

        // A narration has no track buttons.
        await page.click(await mark(page, narrationTitle, "narration"));
        await waitUntilPlaying(page);
        assert.deepEqual(await page.eval(`[window.__actions.previoustrack === null, window.__actions.nexttrack === null, navigator.mediaSession.metadata.title]`),
          [true, true, TEST_TITLE]);
        await page.click("#play");
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await page.choose("#speed", "1").catch(() => {});
      }
    },
  },
  {
    name: "the book player: the book in play keeps playing when selected, and Remove empties the bar",
    timeout: 120_000,
    async run({ page, assert, log }) {
      await clickBook(page, HARNESS.title);
      await waitForBookView(page, HARNESS.title);
      const { id } = await storedBook(page, HARNESS.title);
      await page.click(playButton(1));
      await page.waitFor(`${PLAYER_TITLE} === "I · Sine One"`, { timeout: 10_000, what: "chapter 1 in the player" });
      await waitUntilPlaying(page);
      const t0 = await audioTime(page);
      await clickBook(page, HARNESS.title);
      await sleep(1500);
      const kept = await page.eval(`({ paused: ${AUDIO}.paused, title: ${PLAYER_TITLE}, time: ${AUDIO}.currentTime })`);
      log(`before the select ${t0.toFixed(2)} s, after ${js(kept)}`);
      assert.deepEqual([kept.paused, kept.title], [false, "I · Sine One"]);
      assert.ok(kept.time > t0, `the time went from ${t0} s to ${kept.time} s`);

      const dialogs = page.dialogs.length;
      await page.click("#book-remove");
      await page.waitFor(`${PLAYER_TITLE} === ${js(EMPTY_BAR)} && document.getElementById("play").disabled && !${AUDIO}.getAttribute("src")`,
        { timeout: 10_000, what: "the empty player bar" });
      assert.deepEqual(page.dialogs.slice(dialogs), ["Remove this book and its audio?"]);
      await sleep(3000);
      const files = await page.eval(`(async () => {
        const { createOpfsStorage } = await import("/js/store/opfs.js");
        return (await (await createOpfsStorage()).list(${js(`shelf/${id}/`)})).map((f) => f.path);
      })()`);
      assert.deepEqual(files, [], `files of the removed book: ${js(files)}`);
      assert.ok(!(await bookRows(page)).some((r) => r.title === HARNESS.title));
    },
  },
  {
    name: "selecting a book does not stop what is playing",
    timeout: 90_000,
    async run({ page, assert, log }) {
      const playerState = () => page.eval(`({ paused: ${AUDIO}.paused, title: ${PLAYER_TITLE}, time: ${AUDIO}.currentTime })`);
      // A book plays; another book is selected.
      await clickBook(page, CHECK_BOOK);
      await waitForBookView(page, CHECK_BOOK);
      await page.click(playButton(1));
      await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[0])}`, { timeout: 10_000, what: "chapter 1 in the player" });
      await waitUntilPlaying(page);
      const t0 = await audioTime(page);
      await clickBook(page, "Le Livre");
      await waitForBookView(page, "Le Livre");
      await sleep(1000);
      const book = await playerState();
      log(`book: ${t0.toFixed(2)} s, after selecting Le Livre ${js(book)}`);
      assert.deepEqual([book.paused, book.title], [false, CHECK_CHAPTERS[0]]);
      assert.ok(book.time > t0, `the time went from ${t0} s to ${book.time} s`);

      // A narration plays; a book is selected.
      await page.click(await mark(page, narrationTitle, "narration"));
      await page.waitFor(`${PLAYER_TITLE} === ${js(TEST_TITLE)}`, { timeout: 10_000, what: "the narration in the player" });
      await waitUntilPlaying(page);
      const t1 = await audioTime(page);
      await clickBook(page, CHECK_BOOK);
      await waitForBookView(page, CHECK_BOOK);
      await sleep(1000);
      const narration = await playerState();
      log(`narration: ${t1.toFixed(2)} s, after selecting ${CHECK_BOOK} ${js(narration)}`);
      assert.deepEqual([narration.paused, narration.title], [false, TEST_TITLE]);
      assert.ok(narration.time > t1, `the time went from ${t1} s to ${narration.time} s`);
      await page.click("#play");
      await page.waitFor(`${AUDIO}.paused`, { timeout: 5000, what: "the pause" });

      // A Play whose file is still being read counts as playing: a book selected in that moment does not cancel it.
      const { id: bookId } = await storedBook(page, CHECK_BOOK);
      const narrationId = await page.eval(`(async () => {
        const [{ createShelf }, { createOpfsStorage }] = await Promise.all([import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
        return (await createShelf(await createOpfsStorage()).list()).find((i) => i.title === ${js(TEST_TITLE)}).id;
      })()`);
      try {
        await slowNextRead(page, bookId, "chapter-002.m4a");
        await page.eval(`(() => {
          document.querySelector(${js(playButton(2))}).click();
          ${bookTitleButton("Le Livre")}.click();
        })()`);
        await waitForBookView(page, "Le Livre");
        await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[1])} && !${AUDIO}.paused`,
          { timeout: 10_000, what: `${CHECK_CHAPTERS[1]} to play after Le Livre was selected during its read` });
        await sleep(1000);
        const chapter = await playerState();
        log(`Play of chapter 2, Le Livre selected during the read: ${js(chapter)}`);
        assert.deepEqual([chapter.paused, chapter.title], [false, CHECK_CHAPTERS[1]]);
        await page.click("#play");
        await page.waitFor(`${AUDIO}.paused`, { timeout: 5000, what: "the pause" });

        await slowNextRead(page, narrationId, "audio.m4a");
        await page.eval(`(() => {
          ${narrationTitle}.click();
          ${bookTitleButton("Le Livre")}.click();
        })()`);
        await page.waitFor(`${PLAYER_TITLE} === ${js(TEST_TITLE)} && !${AUDIO}.paused`,
          { timeout: 10_000, what: "the narration to play after Le Livre was selected during its read" });
        await sleep(1000);
        const played = await playerState();
        const shown = await page.eval(`({ books: !document.getElementById("books-pane").hidden, title: document.getElementById("book-title").textContent })`);
        log(`narration, Le Livre selected during the read: ${js(played)}; view ${js(shown)}`);
        assert.deepEqual([played.paused, played.title], [false, TEST_TITLE]);
        assert.deepEqual(shown, { books: true, title: "Le Livre" }, "the view follows the newest selection");
      } finally {
        await endSlowReads(page);
      }
      await page.click("#play");
    },
  },
];
