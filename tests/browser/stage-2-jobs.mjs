// Stage 2 browser checks of many jobs and interruptions (spec 6.6): a reload, a narration during a book,
// two books, the reason a book stopped, a language the voice cannot speak, a new voice, a new language, and a
// phone in the background. They build on the earlier stage 2 checks; stage-2.check.mjs runs them in order.
import { READY, js, poll, sleep, waitForEnd, watchStatus } from "./helpers.mjs";
import {
  AUDIO, DROP_ON, CHECK_BOOK, CHECK_CHAPTERS, EMPTY_BAR, PLAYER_TITLE, bookState, checkBook, chapterMark, chapterRows, clickBook,
  percentOf, playButton, removeBook, shortBook, startNewBook, stateOf, storedBook, tmpFile, waitForBookView, waitForReady, waitForStart,
  waitUntilPlaying,
} from "./book-helpers.mjs";

const WAITING = "Waiting: a book is converting. Your text goes next.";
const VOICE_QUESTION = "Change the voice? The audiobook is made again from the start.";
const LANGUAGE_QUESTION = "Change the language? The audiobook is made again from the start.";
const QUOTA_MESSAGE = "There is not enough space on this device for the voice model.";
const SUPERTONIC = "supertonic-3-f16";
const LANGUAGE_MESSAGE = "This voice cannot speak the language of this book. Choose another language.";
const PHONE_MESSAGE = "On a phone, the work pauses while the page is in the background. It goes on now.";
const TWO_SENTENCES = "The ferry left the harbour at noon. By the evening it reached the island.";

export const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36";
export const ANDROID_METADATA = {
  brands: [{ brand: "Google Chrome", version: "158" }, { brand: "Chromium", version: "158" }],
  platform: "Android", platformVersion: "14.0.0", architecture: "", model: "Pixel 8", mobile: true,
};

/** Page code: the shelf state, the buttons and the chapter marks of the shown book. */
const VIEW = `({
  progress: document.getElementById("book-progress").textContent,
  pause: !document.getElementById("book-pause").hidden,
  continue: !document.getElementById("book-continue").hidden,
  marks: [...document.querySelectorAll("#chapters .chapter-mark")].map((m) => m.textContent),
})`;

/** Sets document.visibilityState and fires visibilitychange, as a phone does when the page goes to the background. */
export const setVisibility = (page, state) => page.eval(`(() => {
  Object.defineProperty(document, "visibilityState", { value: ${js(state)}, configurable: true });
  Object.defineProperty(document, "hidden", { value: ${state === "hidden"}, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
})()`);

/** Page code: from now on, window.__seen holds each new { state, marks } of the book's shelf row and the chapter list. */
const RECORD_BOOK = (title) => `(() => {
  const seen = window.__seen = [];
  const note = () => {
    const now = { state: ${bookState(title)}, marks: [...document.querySelectorAll("#chapters .chapter-mark")].map((m) => m.textContent) };
    const last = seen.at(-1);
    if (!last || last.state !== now.state || last.marks.join("|") !== now.marks.join("|")) seen.push(now);
  };
  note();
  window.__seenObserver?.disconnect();
  window.__seenObserver = new MutationObserver(note);
  window.__seenObserver.observe(document.getElementById("app"), { childList: true, subtree: true, characterData: true });
})()`;
const STOP_RECORDING = `(() => { window.__seenObserver.disconnect(); return window.__seen; })()`;

/** Puts a paused book on the shelf whose text file is gone, so its job fails at the start. Returns its id and text. */
const addBrokenBook = (page, title) => page.eval(`(async () => {
  const [{ createShelf }, { createOpfsStorage }, { findModel }, { chunkCounts }] = await Promise.all([
    import("/js/store/shelf.js"), import("/js/store/opfs.js"), import("/js/catalogue/catalogue.js"), import("/js/jobs/convert-book.js")]);
  const entry = findModel(await (await fetch("/catalogue.json")).json(), "supertonic-3-f16");
  const chapters = [{ title: "Only", text: "Only\\n\\nThe lamp in the window burned all night. In the morning the street was white with snow." }];
  const storage = await createOpfsStorage();
  const shelf = createShelf(storage);
  const book = { title: ${js(title)}, author: "", language: "en", cover: null, chapters };
  const item = await shelf.addBook({ book, language: "en", modelId: entry.id, voice: "M1", chunkCounts: chunkCounts({ chapters, entry, language: "en" }) });
  await shelf.update(item.id, { state: "paused" });
  await storage.remove("shelf/" + item.id + "/book.json");
  return { id: item.id, chapters };
})()`);
const restoreText = (page, { id, chapters }) => page.eval(`(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  await (await createOpfsStorage()).writeJson(${js(`shelf/${id}/book.json`)}, { chapters: ${js(chapters)} });
})()`);

const converting = /^converting · \d+%$/;

export const jobChecks = [
  {
    name: "a reload pauses the book and Continue goes on from its checkpoint",
    timeout: 360_000,
    async run({ page, tmp, assert, log }) {
      const title = "Reload Book";
      await page.setFiles("#book-file", [await tmpFile(tmp, "reload-book.epub", checkBook(title))]);
      await startNewBook(page, title);
      await page.waitFor(`(() => { const m = /^◐ (\\d+)%$/.exec(${chapterMark(2)}); return m && Number(m[1]) > 0; })()`,
        { timeout: 180_000, what: "chapter 2 of Reload Book: ◐ N% with N > 0" });
      const before = await percentOf(page, title, "converting", 10_000);
      await page.reload();
      await waitForStart(page);
      const after = await percentOf(page, title, "paused", 10_000);
      const stored = await storedBook(page, title);
      assert.ok(after >= before - 5, `converting at ${before}% before the reload, paused at ${after}% after it`);
      assert.deepEqual(stored.chapters.map((c) => c.state), ["ready", "waiting", "waiting"], "no chapter stays converting");

      await clickBook(page, title);
      await waitForBookView(page, title);
      const view = await page.eval(VIEW);
      log(`converting · ${before}% before the reload; after it: paused · ${after}%, ${js(view)}`);
      assert.deepEqual({ ...view, marks: view.marks.map((m) => m[0]) },
        { progress: `Paused at ${after}%.`, pause: false, continue: true, marks: ["✓", "○", "○"] });
      await page.click("#book-continue");
      const going = await percentOf(page, title, "converting", 60_000);
      log(`Continue: converting · ${going}%`);
      assert.ok(going >= after, `paused at ${after}%, went on at ${going}%`);
      await waitForReady(page, title, 300_000);
    },
  },
  {
    name: "a narration made during a book conversion is ready in less than one minute",
    timeout: 300_000,
    async run({ page, tmp, assert, log }) {
      const title = "Busy Book";
      await page.setFiles("#book-file", [await tmpFile(tmp, "busy-book.epub", checkBook(title))]);
      await startNewBook(page, title);
      await percentOf(page, title, "converting", 60_000);
      await page.click("#tab-text");
      await page.fill("#text", TWO_SENTENCES);
      await watchStatus(page);
      const clicked = Date.now();
      await page.click("#make");
      const end = await waitForEnd(page, 120_000);
      const seconds = (Date.now() - clicked) / 1000;
      const waited = end.seen.includes(WAITING);
      const speech = end.seen.filter((t) => /^Making the audio: \d+ of \d+ parts$/.test(t));
      log(`ready after ${seconds.toFixed(1)} s; ${waited ? "the waiting line showed" : "no waiting line"}; ${speech.join(", ")}`);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      assert.ok(waited || speech.length > 0, `neither the waiting line nor the speech progress: ${end.seen.join(" | ")}`);
      assert.ok(seconds < 60, `the narration took ${seconds} s`);
      const state = await poll(() => stateOf(page, title), (s) => converting.test(s), `${title}: converting again`, 60_000);
      log(`${title}: ${state}`);
      // The next checks start with no book in work.
      await removeBook(page, title);
    },
  },
  {
    name: "a narration that is ready while a chapter plays does not take the player",
    timeout: 300_000,
    async run({ page, tmp, assert, log }) {
      const title = "Playing Book";
      await page.setFiles("#book-file", [await tmpFile(tmp, "playing-book.epub", checkBook(title))]);
      await startNewBook(page, title);
      await page.waitFor(`${chapterMark(1)} === "✓" && ${converting}.test(${bookState(title)})`,
        { timeout: 240_000, what: `chapter 1 of ${title} ✓ while the book converts` });
      // Make a narration, then play the chapter before the narration ends.
      await page.click("#tab-text");
      await page.fill("#text", TWO_SENTENCES);
      await watchStatus(page);
      await page.click("#make");
      await page.click("#tab-books");
      await page.click(playButton(1));
      await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[0])}`, { timeout: 10_000, what: "chapter 1 in the player" });
      await waitUntilPlaying(page);
      // The chapter plays on until the narration is ready, however long the narration takes on a busy machine.
      await page.eval(`${AUDIO}.loop = true`);
      try {
        // Make works again only after the app has chosen what plays (the narration's last step), so no wait follows.
        const end = await waitForEnd(page, 120_000);
        assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
        const now = await page.eval(`({
          title: ${PLAYER_TITLE}, paused: ${AUDIO}.paused,
          booksTab: document.getElementById("tab-books").classList.contains("on"),
          textTab: document.getElementById("tab-text").classList.contains("on"),
        })`);
        log(`the narration is ready; the player: ${js(now)}`);
        assert.deepEqual(now, { title: CHECK_CHAPTERS[0], paused: false, booksTab: true, textTab: false });
      } finally {
        await page.eval(`${AUDIO}.loop = false`);
      }
      await removeBook(page, title);
    },
  },
  {
    name: "two books convert one after the other",
    timeout: 300_000,
    async run({ page, assert, log }) {
      const titles = ["First Book", "Second Book"];
      await page.click("#tab-books");
      // Both files dropped at once on the book pane, outside the drop zone.
      const files = titles.map((t) => ({ name: `${t.toLowerCase().replace(" ", "-")}.epub`, base64: Buffer.from(shortBook(t)).toString("base64") }));
      const prevented = await page.eval(DROP_ON("#books-pane", files));
      assert.deepEqual(prevented, { dragover: true, drop: true });
      // The pane opens for the first book; its Start opens the pane for the second.
      for (const t of titles) await startNewBook(page, t);

      const samples = [];
      const deadline = Date.now() + 240_000;
      for (;;) {
        const now = [await stateOf(page, titles[0]), await stateOf(page, titles[1])];
        samples.push(now);
        if (now.every((s) => s.startsWith("ready"))) break;
        if (Date.now() > deadline) throw new Error(`the two books did not end ready: ${js(samples.slice(-5))}`);
        await sleep(500);
      }
      const states = samples.map(([a, b]) => `${a.split(" ")[0]}/${b.split(" ")[0]}`).filter((s, i, all) => s !== all[i - 1]);
      log(`${samples.length} samples: ${states.join(" -> ")}`);
      assert.ok(samples.some(([a, b]) => converting.test(a) && b === "waiting"), `First Book never converted while Second Book waited: ${states.join(" -> ")}`);
      assert.ok(!samples.some(([a, b]) => converting.test(a) && converting.test(b)), `both converted at once: ${states.join(" -> ")}`);
      const readyAt = titles.map((_, k) => samples.findIndex((s) => s[k].startsWith("ready")));
      assert.ok(readyAt[0] < readyAt[1], `ready at samples ${readyAt.join(" and ")}`);
    },
  },
  {
    name: "the reason a book stopped stays in its view until Continue",
    timeout: 180_000,
    async run({ page, assert, log }) {
      const title = "Broken Book";
      const broken = await addBrokenBook(page, title);
      await page.reload();
      await waitForStart(page);
      await clickBook(page, title);
      await waitForBookView(page, title);
      await page.click("#book-continue");
      const reason = await page.waitFor(`(() => {
        const s = document.getElementById("book-status");
        return s.classList.contains("error") && s.textContent;
      })()`, { timeout: 60_000, what: "the reason in #book-status" });
      log(`reason: ${reason}`);
      assert.match(reason, /^Something went wrong: no book text/);
      await percentOf(page, title, "paused", 10_000);

      // Another book, then this one again: the reason is still there.
      await clickBook(page, "Le Livre");
      await waitForBookView(page, "Le Livre");
      assert.equal(await page.text("#book-status"), "");
      await clickBook(page, title);
      await waitForBookView(page, title);
      assert.equal(await page.text("#book-status"), reason);

      // Continue clears it; with its text back, the book converts.
      await restoreText(page, broken);
      await page.click("#book-continue");
      assert.equal(await page.text("#book-status"), "");
      await waitForReady(page, title, 120_000);
      assert.equal(await page.text("#book-status"), "");
      await removeBook(page, title);
    },
  },
  {
    name: "a book in a language the voice cannot speak has no Continue, and a new language asks for a voice, and Start begins it",
    timeout: 180_000,
    async run({ page, tmp, assert, log }) {
      const title = "Other Language Book";
      // No model of the catalogue speaks Faroese (since stage 3 a book takes a model that speaks its language).
      await page.setFiles("#book-file", [await tmpFile(tmp, "other-language.epub", shortBook(title, "fo"))]);
      await waitForBookView(page, title);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(LANGUAGE_MESSAGE)}`,
        { timeout: 10_000, what: "the language message" });
      await percentOf(page, title, "paused", 10_000);
      const view = await page.eval(VIEW);
      log(`${js(view)}; language list: ${await page.eval(`document.getElementById("book-language").selectedOptions[0]?.textContent`)}`);
      assert.deepEqual([view.pause, view.continue], [false, false], "Pause or Continue shows");

      await clickBook(page, "Le Livre");
      await waitForBookView(page, "Le Livre");
      await clickBook(page, title);
      await waitForBookView(page, title);
      assert.equal(await page.text("#book-status"), LANGUAGE_MESSAGE);

      // No work done: a new language asks for a voice like a new book, without a question; Start begins it.
      const dialogs = page.dialogs.length;
      await page.choose("#book-language", "en");
      await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
      await page.click("#voice-primary");
      await waitForReady(page, title, 120_000);
      assert.deepEqual(page.dialogs.slice(dialogs), []);
      assert.equal(await page.text("#book-status"), "");
      const state = await stateOf(page, title);
      log(`shelf: ${state}`);
      assert.match(state, /^ready · .+ · English$/);
      await removeBook(page, title);
    },
  },
  {
    name: "a new voice makes the book again",
    timeout: 420_000,
    async run({ page, assert, log }) {
      await clickBook(page, CHECK_BOOK);
      await waitForBookView(page, CHECK_BOOK);
      assert.match(await stateOf(page, CHECK_BOOK), /^ready · /);
      assert.equal(await page.eval(`document.getElementById("book-voice").disabled`), false);

      // No: the list goes back and the book stays as it is.
      await page.eval(`(() => {
        window.__asked = [];
        window.__confirm = window.confirm;
        window.confirm = (message) => { window.__asked.push(message); return false; };
      })()`);
      try {
        await page.choose("#book-voice", "F2");
        await page.waitFor(`window.__asked.length === 1 && document.getElementById("book-voice").value === "M1"`,
          { timeout: 10_000, what: "the question, then #book-voice back on M1" });
      } finally {
        await page.eval(`window.confirm = window.__confirm`);
      }
      assert.deepEqual(await page.eval(`window.__asked`), [VOICE_QUESTION]);
      await sleep(500);
      assert.match(await stateOf(page, CHECK_BOOK), /^ready · /);
      assert.equal((await storedBook(page, CHECK_BOOK)).voice, "M1");

      // Yes, while the book plays: the bar empties, and no position of the old audio is saved on the new book.
      await page.click(playButton(2));
      await page.waitFor(`${PLAYER_TITLE} === ${js(CHECK_CHAPTERS[1])}`, { timeout: 10_000, what: "chapter 2 in the player" });
      await waitUntilPlaying(page);
      await page.eval(RECORD_BOOK(CHECK_BOOK));
      const dialogs = page.dialogs.length;
      await page.choose("#book-voice", "F1");
      await page.waitFor(`${PLAYER_TITLE} === ${js(EMPTY_BAR)} && document.getElementById("play").disabled && ${AUDIO}.paused`,
        { timeout: 30_000, what: "the empty player bar" });
      assert.deepEqual(page.dialogs.slice(dialogs), [VOICE_QUESTION]);
      await waitForReady(page, CHECK_BOOK, 300_000);
      const seen = await page.eval(STOP_RECORDING);

      const again = seen.map((s) => /^converting · (\d+)%$/.exec(s.state)).find(Boolean);
      const restarted = seen.find((s) => s.marks.length === 3 && s.marks.every((m) => m === "○" || m.startsWith("◐")));
      log(`first after the change: ${again?.[0]}; chapters ${js(restarted?.marks)}; ${seen.length} drawings recorded`);
      assert.ok(again, `no converting state: ${js(seen.map((s) => s.state))}`);
      assert.ok(Number(again[1]) < 50, `the book went on at ${again[1]}%`);
      assert.ok(restarted, `the chapters never showed ○ or ◐ only: ${js(seen.map((s) => s.marks))}`);
      assert.equal(await page.eval(`document.getElementById("book-voice").value`), "F1");
      const stored = await storedBook(page, CHECK_BOOK);
      assert.equal(stored.voice, "F1");
      assert.equal(stored.position, undefined, `a position from the old audio: ${js(stored.position)}`);
      assert.ok((await chapterRows(page)).every((r) => r.mark === "✓"));
    },
  },
  {
    // P3-T7-M4: the language question, the space check with the new model, and the voice kept by a model that speaks it.
    name: "a new language asks first, checks the space of the new model, and keeps the voice",
    timeout: 420_000,
    async run({ page, assert, log }) {
      await clickBook(page, CHECK_BOOK);
      await waitForBookView(page, CHECK_BOOK);
      const before = await storedBook(page, CHECK_BOOK);
      assert.deepEqual([before.state, before.language, before.modelId, before.voice], ["ready", "en", SUPERTONIC, "F1"]);

      // Supertonic does not speak Chinese, so a model that is not stored takes the book. 30 MB holds the book's
      // audio, but not that model's download.
      await page.eval(`(() => {
        window.__estimate = navigator.storage.estimate;
        navigator.storage.estimate = async () => ({ quota: 30e6, usage: 0 });
      })()`);
      const dialogs = page.dialogs.length;
      try {
        await page.choose("#book-language", "zh");
        await page.waitFor(`document.getElementById("book-status").textContent === ${js(QUOTA_MESSAGE)}`,
          { timeout: 10_000, what: "the space message" });
      } finally {
        await page.eval(`navigator.storage.estimate = window.__estimate`);
      }
      assert.deepEqual(page.dialogs.slice(dialogs), [LANGUAGE_QUESTION]);
      await page.waitFor(`document.getElementById("book-language").value === "en"`, { timeout: 10_000, what: "#book-language back on en" });
      const kept = await storedBook(page, CHECK_BOOK);
      assert.deepEqual([kept.state, kept.language, kept.modelId, kept.voice], ["ready", "en", SUPERTONIC, "F1"]);

      // French: Supertonic speaks it, so the book keeps the model and F1.
      await page.choose("#book-language", "fr");
      await poll(() => storedBook(page, CHECK_BOOK), (b) => b?.language === "fr" && b.state !== "ready", "the French book at work", 30_000);
      assert.deepEqual(page.dialogs.slice(dialogs), [LANGUAGE_QUESTION, LANGUAGE_QUESTION]);
      const french = await poll(() => storedBook(page, CHECK_BOOK), (b) => b.state === "ready", "the French book ready", 300_000);
      await waitForReady(page, CHECK_BOOK, 10_000);
      log(`after the change: ${french.modelId} ${french.voice} ${french.language}; ${await stateOf(page, CHECK_BOOK)}`);
      assert.deepEqual([french.modelId, french.voice], [SUPERTONIC, "F1"]);
      assert.equal(await page.eval(`document.getElementById("book-voice").value`), "F1");
      assert.equal(await page.text("#book-status"), "");
      assert.match(await stateOf(page, CHECK_BOOK), /^ready · .+ · French$/);
    },
  },
  {
    name: "on a phone the work pauses in the background",
    timeout: 360_000,
    async run({ page, tmp, assert, log }) {
      const title = "Phone Book";
      await page.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA, userAgentMetadata: ANDROID_METADATA });
      try {
        await page.reload();
        await waitForStart(page);
        assert.equal(await page.eval(`navigator.userAgentData?.mobile`), true);
        await page.setFiles("#book-file", [await tmpFile(tmp, "phone-book.epub", checkBook(title))]);
        await startNewBook(page, title);
        await percentOf(page, title, "converting", 60_000);
        await setVisibility(page, "hidden");
        const paused = await percentOf(page, title, "paused", 60_000);
        await setVisibility(page, "visible");
        await page.waitFor(`document.getElementById("book-status").textContent === ${js(PHONE_MESSAGE)}`,
          { timeout: 10_000, what: "the phone message" });
        const going = await percentOf(page, title, "converting", 60_000);
        log(`phone: paused · ${paused}% in the background, converting · ${going}% when back`);
        assert.ok(going >= paused, `paused at ${paused}%, went on at ${going}%`);
      } finally {
        await page.send("Emulation.setUserAgentOverride", { userAgent: "" });
        await page.reload();
        await waitForStart(page);
      }
      assert.deepEqual(await page.eval(`[navigator.userAgentData?.mobile, /Android/.test(navigator.userAgent)]`), [false, false]);

      // On a computer nothing pauses: the page in the background goes on (after the reload, Continue starts it again).
      await clickBook(page, title);
      await waitForBookView(page, title);
      await page.click("#book-continue");
      const start = await percentOf(page, title, "converting", 60_000);
      await setVisibility(page, "hidden");
      try {
        const states = [];
        const moved = await poll(async () => {
          const s = await stateOf(page, title);
          if (states.at(-1) !== s) states.push(s);
          return s;
        }, (s) => s.startsWith("ready") || s.startsWith("paused") || (converting.test(s) && s !== `converting · ${start}%`),
        "the book to go on while the page is hidden", 120_000);
        log(`computer, hidden: ${states.join(" -> ")}`);
        assert.ok(!moved.startsWith("paused"), `the book paused in the background: ${states.join(" -> ")}`);
      } finally {
        await setVisibility(page, "visible");
      }
      await removeBook(page, title);
    },
  },
];
