// Helpers of the stage 2 browser checks: the check books, the shelf rows, the book view, the player bar,
// and the chapter readers of an M4B.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { makeEpub } from "../helpers/epub.mjs";
import { closeIntro, js, mark, poll, sleep } from "./helpers.mjs";

const execFileAsync = promisify(execFile);
const SWIFT = "/usr/bin/swift";
const READ_CHAPTERS = new URL("../helpers/read-chapters.swift", import.meta.url).pathname;
/** Audiobookshelf reads files with ffprobe; Homebrew's, or one on PATH. */
const FFPROBE = ["/opt/homebrew/bin", ...(process.env.PATH ?? "").split(":")].map((dir) => join(dir, "ffprobe")).find((p) => existsSync(p));

/** @returns {Promise<{ title: string, start: number }[] | null>} the chapters as AVFoundation reads them; null without swift */
export async function avfoundationChapters(path) {
  if (!existsSync(SWIFT)) return null;
  const { stdout } = await execFileAsync(SWIFT, [READ_CHAPTERS, path], { timeout: 120_000 });
  return stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

/** @returns {Promise<{ title: string, start: number }[] | null>} the chapters as ffprobe reads them; null without ffprobe */
export async function ffprobeChapters(path) {
  if (!FFPROBE) return null;
  const { stdout } = await execFileAsync(FFPROBE, ["-v", "error", "-show_chapters", "-of", "json", path], { timeout: 60_000 });
  return (JSON.parse(stdout).chapters ?? []).map((c) => ({ title: c.tags?.title, start: Number(c.start_time) }));
}

/** @returns {Promise<{ title?: string, artist?: string, cover: boolean } | null>} the title and author tags and whether a cover stream is attached, as ffprobe reads them; null without ffprobe */
export async function ffprobeTags(path) {
  if (!FFPROBE) return null;
  const { stdout } = await execFileAsync(FFPROBE, ["-v", "error", "-show_format", "-show_streams", "-of", "json", path], { timeout: 60_000 });
  const info = JSON.parse(stdout);
  const tags = Object.fromEntries(Object.entries(info.format?.tags ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const cover = (info.streams ?? []).some((s) => s.codec_type === "video" && s.disposition?.attached_pic === 1);
  return { title: tags.title, artist: tags.artist ?? tags.album_artist, cover };
}

export const AUDIO = `document.getElementById("audio")`;
export const audioTime = (page) => page.eval(`${AUDIO}.currentTime`);
export const PLAYER_TITLE = `document.getElementById("player-title").textContent`;
export const EMPTY_BAR = "Select a book or a narration on the shelf to play it.";

/** Waits until the player plays and #play says Pause. */
export const waitUntilPlaying = (page) => page.waitFor(
  `!${AUDIO}.paused && ${AUDIO}.currentTime > 0 && document.getElementById("play").textContent === "Pause"`,
  { timeout: 10_000, what: "the player to play, with #play saying Pause" });

/** A valid 1x1 PNG, for the cover. */
export const COVER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwTpsJAAICATNWh+JUAAAAAElFTkSuQmCC";
const coverBytes = () => Buffer.from(COVER_PNG, "base64");

/** Page code: an async function (sampleRate, seconds, title) -> { m4a, seconds }, a 440 Hz chapter from the encoder worker. */
export const SINE_CHAPTER = `async (sampleRate, seconds, title) => {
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
export const CHECK_BOOK = "The Test Machine";
export const CHECK_CHAPTERS = ["I · The Beginning", "II · The Long Middle", "III · The End"];
const PLACES = ["the workshop", "the garden", "the long hall", "the river bank", "the hill above the town", "the old library", "the station", "the quiet square", "the orchard"];
/** About 240 characters: one chunk of Supertonic 3. */
const middleParagraph = (i) =>
  `Part ${i + 1} of the middle. The traveller stood in ${PLACES[i % PLACES.length]} and watched the light change slowly over the roofs. ` +
  "He wrote a few careful notes about the machine, the weather and the hour, and then he walked on without a word to anyone he met.";

/** The check book (or a copy with another title): 3 chapters; the middle one has 45 paragraphs (46 chunks with its heading, 3 runs). */
export const checkBook = (title = CHECK_BOOK) => makeEpub({
  title, author: "A. Writer", language: "en", toc: "nav", cover: { type: "image/png", bytes: coverBytes() },
  chapters: [
    { title: "The Beginning", paragraphs: ["The machine stood in the corner of the room, its brass rails bright in the lamp light.", "Nobody in the house knew yet what it could do."] },
    { title: "The Long Middle", paragraphs: Array.from({ length: 45 }, (_, i) => middleParagraph(i)) },
    { title: "The End", paragraphs: ["In the morning the machine was gone, and the room was very quiet.", "Only a few notes on the table were left behind."] },
  ],
});

/** A short book: two chapters of two sentences each. */
export const shortBook = (title, language = "en") => makeEpub({
  title, author: "B. Writer", language, toc: "nav",
  chapters: [
    { title: "Morning", paragraphs: ["The baker opened the shop before the sun was up.", "The first bread came out of the oven at six."] },
    { title: "Evening", paragraphs: ["In the evening the shelves were empty again.", "He swept the floor and went home to sleep."] },
  ],
});

/** Writes a file into the check's temporary folder and returns its path. */
export async function tmpFile(tmp, name, bytes) {
  const path = join(tmp, name);
  await writeFile(path, bytes);
  return path;
}

// The shelf and the book view.
const BOOK_ROWS = `[...document.querySelectorAll("#books-list .item")].map((li) => ({
  title: li.querySelector(".item-title").textContent,
  state: li.querySelector(".item-state").textContent,
  cover: !!li.querySelector("img.item-cover"),
}))`;
/** @returns {Promise<{ title: string, state: string, cover: boolean }[]>} the book rows, newest first; `cover`: the book's own image */
export const bookRows = (page) => page.eval(BOOK_ROWS);
/** Page code: the shelf state of the book with this title, or "". */
export const bookState = (title) => `((${BOOK_ROWS}).find((r) => r.title === ${js(title)})?.state ?? "")`;
export const stateOf = (page, title) => page.eval(bookState(title));
/** Page code: the title button of the book's shelf row, or undefined. */
export const bookTitleButton = (title) =>
  `[...document.querySelectorAll("#books-list .item-title")].find((b) => b.textContent === ${js(title)})`;

/**
 * Waits until the shelf row of the book says "<word> · N%" and returns N.
 * @param {"converting" | "paused"} word
 */
export async function percentOf(page, title, word, timeout = 60_000) {
  const found = await page.waitFor(`(() => {
    const m = new RegExp(${js(`^${word} · (\\d+)%$`)}).exec(${bookState(title)});
    return m && { percent: Number(m[1]) };
  })()`, { timeout, what: `${title}: ${word} · N%` });
  return found.percent;
}

/** @returns {Promise<{ mark: string, title: string, length: string | null }[]>} the chapter rows of the book view */
export const chapterRows = (page) => page.eval(`[...document.querySelectorAll("#chapters li.chapter")].map((li) => ({
  mark: li.querySelector(".chapter-mark").textContent,
  title: li.querySelector(".chapter-title").textContent,
  length: li.querySelector(".chapter-length")?.textContent ?? null,
}))`);
/** Page code: the mark of chapter n (from 1). */
export const chapterMark = (n) => `(document.querySelector("#chapters li.chapter:nth-child(${n}) .chapter-mark")?.textContent ?? "")`;
export const playButton = (n) => `#chapters li.chapter:nth-child(${n}) .chapter-play`;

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
export const clickBook = (page, title, part = ".item-title") => clickFound(page,
  `[...document.querySelectorAll("#books-list .item")].find((li) => li.querySelector(".item-title").textContent === ${js(title)})?.querySelector(${js(part)})`,
  `book-${part}`);

/** Removes a book with its shelf row's Remove button and waits until the row is gone. */
export async function removeBook(page, title) {
  await clickBook(page, title, ".remove");
  await poll(() => bookRows(page), (rows) => !rows.some((r) => r.title === title), `${title} to go away`, 60_000);
}

/** Waits until the book view shows this title. */
export const waitForBookView = (page, title, timeout = 60_000) => page.waitFor(
  `!document.getElementById("book").hidden && document.getElementById("book-title").textContent === ${js(title)}`,
  { timeout, what: `the book view of ${title}` });

export const waitForReady = (page, title, timeout) => page.waitFor(
  `document.getElementById("book-title").textContent === ${js(title)} && document.getElementById("book-progress").textContent === "Ready."`,
  { timeout, what: `${title}: Ready.` });

export async function waitForStart(page) {
  await page.waitFor(`document.getElementById("app")?.hidden === false`, { what: "the page to start again" });
  await closeIntro(page);
}

/**
 * Makes the next read of one shelf file 800 ms slower, so a click can land while it is read. Page code:
 * FileSystemDirectoryHandle.prototype.getFileHandle waits once for that folder and name; the shelf list
 * walks the folders with entries() and is not slowed.
 */
export const slowNextRead = (page, id, name) => page.eval(`(() => {
  window.__slow = { folder: ${js(id)}, name: ${js(name)} };
  if (window.__getFileHandle) return;
  window.__getFileHandle = FileSystemDirectoryHandle.prototype.getFileHandle;
  FileSystemDirectoryHandle.prototype.getFileHandle = async function (name, options) {
    const slow = window.__slow;
    if (slow && this.name === slow.folder && name === slow.name) {
      window.__slow = null;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    return window.__getFileHandle.call(this, name, options);
  };
})()`);
/** Ends slowNextRead. */
export const endSlowReads = (page) => page.eval(`(() => {
  if (window.__getFileHandle) FileSystemDirectoryHandle.prototype.getFileHandle = window.__getFileHandle;
  delete window.__getFileHandle;
  window.__slow = null;
})()`);

/** The stored item of a book, read from the page's storage (meta.json). */
export const storedBook = (page, title) => page.eval(`(async () => {
  const [{ createShelf }, { createOpfsStorage }] = await Promise.all([import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
  const items = await createShelf(await createOpfsStorage()).list();
  return items.find((i) => i.kind === "book" && i.title === ${js(title)}) ?? null;
})()`);

/**
 * Starts a new book that waits in "choosing": waits for its book view, closes the voice pane, and clicks Start.
 * It returns when the book is waiting, converting or ready.
 */
export async function startNewBook(page, title) {
  await waitForBookView(page, title);
  await page.waitFor(`document.getElementById("book-progress").textContent === "This book waits for a voice."`,
    { timeout: 30_000, what: `${title}: waiting for a voice` });
  // The pane opens a moment after the book view shows; a book after a reload has none.
  await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 5_000, what: "the voice pane" }).catch(() => {});
  if (await page.eval(`!document.getElementById("voice-pane").hidden`)) await page.click("#voice-close");
  await page.waitFor(`!document.getElementById("book-start").hidden`, { timeout: 10_000, what: "the Start button" });
  await page.click("#book-start");
  await page.waitFor(`/^(waiting|converting|ready)/.test(${bookState(title)})`, { timeout: 60_000, what: `${title} to start` });
}

/** Closes the voice pane of a new book without starting it, and waits for the book view. */
export async function closeChoosePane(page, title) {
  await waitForBookView(page, title);
  await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 10_000, what: "the voice pane" });
  await page.click("#voice-close");
  await page.waitFor(`!document.getElementById("books-pane").hidden`, { timeout: 10_000, what: "the book view" });
}

/** Page code: drops the files on the element, outside the drop zone; returns whether dragover and drop were prevented. */
export const DROP_ON = (selector, files) => `(() => {
  const data = new DataTransfer();
  for (const { name, base64 } of ${js(files)}) {
    data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type: "application/epub+zip" }));
  }
  const target = document.querySelector(${js(selector)});
  const over = new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true });
  target.dispatchEvent(over);
  const drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
  target.dispatchEvent(drop);
  return { dragover: over.defaultPrevented, drop: drop.defaultPrevented };
})()`;
