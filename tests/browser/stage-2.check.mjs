// Stage 2 (audiobooks) as browser checks. The checks run in order on one page and build on each other:
// the player check makes the narration and stores the model; the book checks share "The Test Machine".
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";
import { parseEpub } from "../../site/js/books/epub.js";
import { makeEpub } from "../helpers/epub.mjs";
import { READY, js, mark, openTextTool, poll, sleep, storageMb, waitForEnd, watchStatus } from "./helpers.mjs";
import { TEST_TEXT, TEST_TITLE } from "./texts.mjs";

const run = promisify(execFile);
const AUDIO = `document.getElementById("audio")`;
const audioTime = (page) => page.eval(`${AUDIO}.currentTime`);
const PLAYER_TITLE = `document.getElementById("player-title").textContent`;

/** Waits until the player plays and #play says Pause. */
const waitUntilPlaying = (page) => page.waitFor(
  `!${AUDIO}.paused && ${AUDIO}.currentTime > 0 && document.getElementById("play").textContent === "Pause"`,
  { timeout: 10_000, what: "the player to play, with #play saying Pause" });

/** Clicks a jump button on the paused player and returns the time before and after. */
async function jumpWith(page, button) {
  const before = await audioTime(page);
  await page.click(button);
  const after = await poll(() => audioTime(page), (t) => Math.abs(t - before) > 1, `${button} to move the time`, 5000);
  return { before, after };
}

const SWIFT = "/usr/bin/swift";
const READ_CHAPTERS = new URL("../helpers/read-chapters.swift", import.meta.url).pathname;
/** Audiobookshelf reads files with ffprobe; Homebrew's, or one on PATH. */
const FFPROBE = ["/opt/homebrew/bin", ...(process.env.PATH ?? "").split(":")].map((dir) => join(dir, "ffprobe")).find((p) => existsSync(p));
/** A valid 1x1 PNG, for the cover. */
const COVER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwTpsJAAICATNWh+JUAAAAAElFTkSuQmCC";

/** Page code: an async function (sampleRate, seconds, title) -> { m4a, seconds }, a 440 Hz chapter from the encoder worker. */
const SINE_CHAPTER = `async (sampleRate, seconds, title) => {
  const { openSegmentEncoder, joinSegments } = await import("/js/audio/encoder-client.js");
  const { encodeWav } = await import("/js/audio/wav.js");
  const pcm = new Int16Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
  const encoder = openSegmentEncoder({ sampleRate });
  try {
    encoder.pushWav(encodeWav({ sampleRate, channels: 1, pcm }));
    const segment = await encoder.finish();
    return await joinSegments({ segments: [new Blob([segment])], sampleRate, title });
  } finally {
    encoder.close();
  }
}`;

// The books of the checks, built in ctx.tmp.
const CHECK_BOOK = "The Test Machine";
const CHECK_CHAPTERS = ["1 · The Beginning", "2 · The Long Middle", "3 · The End"];
const PLACES = ["the workshop", "the garden", "the long hall", "the river bank", "the hill above the town", "the old library", "the station", "the quiet square", "the orchard"];
/** About 240 characters: one chunk of Supertonic 3. */
const middleParagraph = (i) =>
  `Part ${i + 1} of the middle. The traveller stood in ${PLACES[i % PLACES.length]} and watched the light change slowly over the roofs. ` +
  "He wrote a few careful notes about the machine, the weather and the hour, and then he walked on without a word to anyone he met.";
const coverBytes = () => Buffer.from(COVER_PNG, "base64");

/** The check book: 3 chapters; the middle one has 45 paragraphs (46 chunks with its heading, 3 runs). */
const checkBook = () => makeEpub({
  title: CHECK_BOOK, author: "A. Writer", language: "en", toc: "nav", cover: { type: "image/png", bytes: coverBytes() },
  chapters: [
    { title: "The Beginning", paragraphs: ["The machine stood in the corner of the room, its brass rails bright in the lamp light.", "Nobody in the house knew yet what it could do."] },
    { title: "The Long Middle", paragraphs: Array.from({ length: 45 }, (_, i) => middleParagraph(i)) },
    { title: "The End", paragraphs: ["In the morning the machine was gone, and the room was very quiet.", "Only a few notes on the table were left behind."] },
  ],
});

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

/** Writes a file into the check's temporary folder and returns its path. */
async function tmpFile(tmp, name, bytes) {
  const path = join(tmp, name);
  await writeFile(path, bytes);
  return path;
}

// The shelf and the book view.
const BOOK_ROWS = `[...document.querySelectorAll("#books-list .item")].map((li) => ({
  title: li.querySelector(".item-title").textContent,
  state: li.querySelector(".item-state").textContent,
  cover: !!li.querySelector(".item-cover"),
}))`;
/** @returns {Promise<{ title: string, state: string, cover: boolean }[]>} the book rows, newest first */
const bookRows = (page) => page.eval(BOOK_ROWS);
/** Page code: the shelf state of the book with this title, or "". */
const bookState = (title) => `((${BOOK_ROWS}).find((r) => r.title === ${js(title)})?.state ?? "")`;
const stateOf = (page, title) => page.eval(bookState(title));

/** @returns {Promise<{ mark: string, title: string, length: string | null }[]>} the chapter rows of the book view */
const chapterRows = (page) => page.eval(`[...document.querySelectorAll("#chapters li.chapter")].map((li) => ({
  mark: li.querySelector(".chapter-mark").textContent,
  title: li.querySelector(".chapter-title").textContent,
  length: li.querySelector(".chapter-length")?.textContent ?? null,
}))`);
/** Page code: the mark of chapter n (from 1). */
const chapterMark = (n) => `(document.querySelector("#chapters li.chapter:nth-child(${n}) .chapter-mark")?.textContent ?? "")`;
const playButton = (n) => `#chapters li.chapter:nth-child(${n}) .chapter-play`;

/** Clicks an element that `find` returns; tries again when a new drawing of the shelf replaced it. */
async function clickFound(page, find, name) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.click(await mark(page, find, name));
    } catch (e) {
      if (attempt >= 3) throw e;
      await sleep(300);
    }
  }
}
const clickBook = (page, title, part = ".item-title") => clickFound(page,
  `[...document.querySelectorAll("#books-list .item")].find((li) => li.querySelector(".item-title").textContent === ${js(title)})?.querySelector(${js(part)})`,
  `book-${part}`);

/** Waits until the book view shows this title. */
const waitForBookView = (page, title, timeout = 60_000) => page.waitFor(
  `!document.getElementById("book").hidden && document.getElementById("book-title").textContent === ${js(title)}`,
  { timeout, what: `the book view of ${title}` });

const waitForReady = (page, title, timeout) => page.waitFor(
  `document.getElementById("book-title").textContent === ${js(title)} && document.getElementById("book-progress").textContent === "Ready."`,
  { timeout, what: `${title}: Ready.` });

const waitForStart = (page) => page.waitFor(`document.getElementById("app")?.hidden === false`, { what: "the page to start again" });

/** The stored item of a book, read from the page's storage (meta.json). */
const storedBook = (page, title) => page.eval(`(async () => {
  const [{ createShelf }, { createOpfsStorage }] = await Promise.all([import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
  const items = await createShelf(await createOpfsStorage()).list();
  return items.find((i) => i.kind === "book" && i.title === ${js(title)}) ?? null;
})()`);

/** "mm:ss" or "h:mm:ss" -> seconds */
const clockSeconds = (text) => text.split(":").reduce((s, part) => s * 60 + Number(part), 0);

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

export const checks = [
  {
    name: "the audio worker makes a chapter file",
    timeout: 120_000,
    async run({ page, site, tmp, assert, audioFacts, log }) {
      await page.goto(site);
      const made = await page.eval(`(async () => {
        const { openSegmentEncoder, joinSegments } = await import("/js/audio/encoder-client.js");
        const { encodeWav } = await import("/js/audio/wav.js");
        const sampleRate = 24000;
        const pcm = new Int16Array(sampleRate);
        for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(16384 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
        const segment = async (silence) => {
          const encoder = openSegmentEncoder({ sampleRate });
          try {
            if (silence) encoder.pushSilence(silence);
            encoder.pushWav(encodeWav({ sampleRate, channels: 1, pcm }));
            return await encoder.finish();
          } finally {
            encoder.close();
          }
        };
        const segments = [await segment(0), await segment(3600)];
        const { m4a, seconds } = await joinSegments({ segments: segments.map((s) => new Blob([s])), sampleRate, title: "Chapter" });
        let text = "";
        for (let i = 0; i < m4a.length; i += 0x8000) text += String.fromCharCode(...m4a.subarray(i, i + 0x8000));
        return { base64: btoa(text), seconds };
      })()`);
      const file = `${tmp}/chapter.m4a`;
      await writeFile(file, Buffer.from(made.base64, "base64"));
      const facts = await audioFacts(file);
      log(`${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.channels} ch, ${facts.seconds.toFixed(3)} s (worker said ${made.seconds.toFixed(3)} s), rms ${Math.round(facts.rms)}`);
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 24000);
      assert.equal(facts.channels, 1);
      assert.ok(Math.abs(facts.seconds - made.seconds) < 0.15, `the file has ${facts.seconds} s, the worker said ${made.seconds} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
    },
  },
  {
    name: "the audio worker makes an M4B with chapter marks",
    timeout: 180_000,
    async run({ page, site, assert, audioFacts, log }) {
      await page.goto(site);
      const made = await page.eval(`(async () => {
        const { makeM4b } = await import("/js/audio/encoder-client.js");
        const sine = ${SINE_CHAPTER};
        const sampleRate = 24000;
        const chapterFile = async (seconds, title) => new Blob([(await sine(sampleRate, seconds, title)).m4a], { type: "audio/mp4" });
        const chapters = [{ title: "One", file: await chapterFile(1, "One") }, { title: "Two", file: await chapterFile(2, "Two") }];
        const png = Uint8Array.from(atob(${JSON.stringify(COVER_PNG)}), (c) => c.charCodeAt(0));
        const book = await makeM4b({
          chapters, title: "Check Book", author: "Check Writer", cover: { type: "image/png", blob: new Blob([png], { type: "image/png" }) },
        });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(book);
        link.download = "Check Book.m4b";
        link.dataset.check = "m4b";
        document.body.append(link);
        return { bytes: book.size, type: book.type };
      })()`);
      const { path, name } = await page.download(() => page.eval(`document.querySelector("[data-check=m4b]").click()`));
      const facts = await audioFacts(path);
      log(`${name}: ${made.bytes} bytes, ${made.type}; ${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.seconds.toFixed(3)} s, rms ${Math.round(facts.rms)}`);
      assert.equal(name, "Check Book.m4b");
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 24000);
      assert.ok(facts.seconds >= 3.0 && facts.seconds <= 3.1, `${facts.seconds} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
      if (existsSync(SWIFT)) {
        const { stdout } = await run(SWIFT, [READ_CHAPTERS, path], { timeout: 120_000 });
        const chapters = stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
        log(`AVFoundation: ${chapters.map((c) => `${c.title} at ${c.start.toFixed(3)} s`).join(", ")}`);
        assert.deepEqual(chapters.map((c) => c.title), ["One", "Two"]);
      } else {
        log("no swift: the chapter titles are not read back");
      }
    },
  },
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
      await waitForBookView(page, CHECK_BOOK);
      assert.equal(await page.eval(`document.getElementById("books-pane").hidden`), false);
      const facts = await page.text("#book-facts");
      log(`facts: ${facts}`);
      assert.ok(facts.startsWith("A. Writer · 3 chapters · English · approximately"), facts);
      assert.deepEqual((await chapterRows(page)).map((r) => r.title), CHECK_CHAPTERS);
      const rows = await poll(() => bookRows(page), (r) => r.length === before.length + 1, "the new book row");
      assert.equal(rows[0].title, CHECK_BOOK);
      assert.equal(rows[0].cover, true, "the shelf row has no .item-cover");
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
      const { path, name } = await page.download(() => page.click("#book-download"), { timeout: 180_000 });
      const facts = await audioFacts(path);
      log(`${name}: ${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.seconds.toFixed(1)} s (chapters shown: ${lengths.join(" + ")} s), rms ${Math.round(facts.rms)}`);
      assert.equal(name, `${CHECK_BOOK}.m4b`);
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 44100);
      assert.ok(Math.abs(facts.seconds - shown) <= 3, `the file has ${facts.seconds} s, the chapters ${shown} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
      const titles = ["The Beginning", "The Long Middle", "The End"];
      if (existsSync(SWIFT)) {
        const { stdout } = await run(SWIFT, [READ_CHAPTERS, path], { timeout: 120_000 });
        const chapters = stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
        log(`AVFoundation: ${chapters.map((c) => `${c.title} at ${c.start.toFixed(1)} s`).join(", ")}`);
        assert.deepEqual(chapters.map((c) => c.title), titles);
      } else {
        log("no swift: AVFoundation does not read the chapters");
      }
      if (FFPROBE) {
        const { stdout } = await run(FFPROBE, ["-v", "error", "-show_chapters", "-of", "json", path], { timeout: 60_000 });
        const chapters = JSON.parse(stdout).chapters ?? [];
        log(`ffprobe: ${chapters.map((c) => `${c.tags?.title} at ${Number(c.start_time).toFixed(1)} s`).join(", ")}`);
        assert.deepEqual(chapters.map((c) => c.tags?.title), titles);
      } else {
        log("no ffprobe: the chapters are not read as Audiobookshelf reads them");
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
      await waitForBookView(page, "two-chapters");
      assert.deepEqual((await chapterRows(page)).map((r) => r.title), ["1 · CHAPTER I", "2 · CHAPTER II"]);
      await waitForReady(page, "two-chapters", 360_000);
      log(`shelf: ${await stateOf(page, "two-chapters")}`);
    },
  },
  {
    name: "a French EPUB",
    timeout: 420_000,
    async run({ page, tmp, assert, log }) {
      await page.setFiles("#book-file", [await tmpFile(tmp, "le-livre.epub", frenchBook())]);
      await waitForBookView(page, "Le Livre");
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
      await page.waitFor(`${status} === "The site reads EPUB and TXT files."`, { timeout: 10_000, what: "the type message" });
      await page.setFiles("#book-file", [await tmpFile(tmp, "scan.pdf", "%PDF-1.4 not a book")]);
      await page.waitFor(`${status} === "PDF books come later. For now, use an EPUB or a TXT file."`, { timeout: 10_000, what: "the pdf message" });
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
        await page.waitFor(`${PLAYER_TITLE} === "1 · Sine One" && ${AUDIO}.paused && !document.getElementById("play").disabled`,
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
        await page.waitFor(`${PLAYER_TITLE} === "2 · Sine Two" && !${AUDIO}.paused`, { timeout: 10_000, what: "nexttrack" });
        await page.eval(`window.__actions.previoustrack()`);
        await page.waitFor(`${PLAYER_TITLE} === "1 · Sine One" && !${AUDIO}.paused`, { timeout: 10_000, what: "previoustrack" });

        // The position is saved every 10 s while it plays, without a pause (the end of the chapter is 25 s).
        const ten = await poll(() => storedBook(page, HARNESS.title),
          (item) => item?.position?.chapter === 0 && item.position.seconds >= 9.5 && item.position.seconds < 24, "the 10 s position save", 20_000);
        log(`saved while playing: ${js(ten.position)}`);

        // Chapter 1 ends, chapter 2 plays at the same speed; chapter 3 is not made yet.
        await page.waitFor(`${PLAYER_TITLE} === "2 · Sine Two"`, { timeout: 30_000, what: "the next chapter" });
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
        await page.waitFor(`${PLAYER_TITLE} === "3 · Made Later" && !${AUDIO}.paused && ${AUDIO}.duration > 1`,
          { timeout: 10_000, what: "#play to go on to chapter 3" });
        await page.fill("#seek", String((await page.eval(`${AUDIO}.duration`)) - 0.5));
        await page.waitFor(`${PLAYER_TITLE} === "The end of the book." && ${AUDIO}.paused`, { timeout: 15_000, what: "The end of the book." });

        // A narration has no track buttons.
        await page.click(await mark(page,
          `[...document.querySelectorAll("#shelf-list .item-title")].find((b) => b.textContent === ${js(TEST_TITLE)})`, "narration"));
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
      await page.waitFor(`${PLAYER_TITLE} === "1 · Sine One"`, { timeout: 10_000, what: "chapter 1 in the player" });
      await waitUntilPlaying(page);
      const t0 = await audioTime(page);
      await clickBook(page, HARNESS.title);
      await sleep(1500);
      const kept = await page.eval(`({ paused: ${AUDIO}.paused, title: ${PLAYER_TITLE}, time: ${AUDIO}.currentTime })`);
      log(`before the select ${t0.toFixed(2)} s, after ${js(kept)}`);
      assert.deepEqual([kept.paused, kept.title], [false, "1 · Sine One"]);
      assert.ok(kept.time > t0, `the time went from ${t0} s to ${kept.time} s`);

      const dialogs = page.dialogs.length;
      await page.click("#book-remove");
      await page.waitFor(`${PLAYER_TITLE} === "Select a book or a narration on the shelf to play it." && document.getElementById("play").disabled && !${AUDIO}.getAttribute("src")`,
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
    timeout: 60_000,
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
      await page.click(await mark(page,
        `[...document.querySelectorAll("#shelf-list .item-title")].find((b) => b.textContent === ${js(TEST_TITLE)})`, "narration"));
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
    },
  },
  {
    name: "a real EPUB keeps its table of contents",
    needs: "epub",
    timeout: 180_000,
    async run({ page, options, assert, log }) {
      const book = await parseEpub(new Uint8Array(await readFile(options.epub)), { fileName: basename(options.epub) });
      const expected = book.chapters.map((c, i) => `${i + 1} · ${c.title}`);
      const before = (await bookRows(page)).length;
      await page.setFiles("#book-file", [options.epub]);
      await waitForBookView(page, book.title);
      await page.waitFor(`document.querySelectorAll("#chapters li.chapter").length === ${expected.length}`,
        { timeout: 10_000, what: `${expected.length} chapter rows` });
      const titles = (await chapterRows(page)).map((r) => r.title);
      log(`${book.title}: ${titles.length} chapters, the first ${js(titles.slice(0, 3))}`);
      assert.deepEqual(titles, expected);
      await page.click("#book-remove");
      await poll(() => bookRows(page), (rows) => rows.length === before, "the book to go away", 60_000);
    },
  },
];
