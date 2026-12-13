// The book view of the Audiobooks tool: the book's facts, voice and language, progress, buttons and chapters.
import { languagesFor, supportsLanguage } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { bookPercent } from "../jobs/convert-book.js";
import { formatClock } from "../player/playback.js";
import { fillLanguages, fillVoices, showLicence, modelLine } from "./text-tool.js";
import { formatLength, languageName } from "./shelf-view.js";
import { messageFor } from "./messages.js";

const $ = (id) => document.getElementById(id);

/** Characters of text for one second of speech (planRuns' default). */
const CHARS_PER_SECOND = 16;

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../jobs/convert-book.js").BookProgress} BookProgress
 */

/** Work done: a chapter with a checkpoint or a ready chapter. */
export const hasWork = (item) => item.chapters.some((c) => c.done > 0 || c.state === "ready");

const percentOf = (done, total) => (total > 0 ? Math.floor((100 * done) / total) : 0);

/** The chapter in work: the converting one, else the first that is neither ready nor failed. */
function chapterInWork(item) {
  const at = item.chapters.findIndex((c) => c.state === "converting");
  if (at >= 0) return at;
  return Math.max(0, item.chapters.findIndex((c) => c.state !== "ready" && c.state !== "failed"));
}

function facts(item) {
  const n = item.chapters.length;
  const length = item.state === "ready"
    ? `${formatLength(item.seconds)} of audio`
    : `approximately ${formatLength((item.textLength ?? 0) / CHARS_PER_SECOND)} of audio`;
  return [item.author, `${n} ${n === 1 ? "chapter" : "chapters"}`, languageName(item.language), length].filter(Boolean).join(" · ");
}

/** @param {ShelfItem} item @param {BookProgress | null} live */
function progressText(item, live) {
  const n = item.chapters.length;
  switch (item.state) {
    case "converting":
      if (live?.phase === "model") return modelLine(live);
      if (live?.phase === "speech") return `Chapter ${live.chapter + 1} of ${n} · ${live.percent}%`;
      return `Chapter ${chapterInWork(item) + 1} of ${n} · ${bookPercent(item)}%`;
    case "waiting":
      return "Waiting. Another book converts first.";
    case "paused":
      return `Paused at ${bookPercent(item)}%.`;
    case "ready":
      return "Ready.";
    default:
      return "Some chapters failed. Use Try again on them.";
  }
}

const MARKS = { ready: "✓", failed: "✕", waiting: "○" };

/** @param {{ state: string, done: number, chunks: number }} chapter @param {BookProgress | null} live of this chapter */
function markText(chapter, live) {
  if (live?.phase === "speech") return `◐ ${percentOf(live.doneChunks, live.totalChunks)}%`;
  if (chapter.state === "converting") return `◐ ${percentOf(chapter.done, chapter.chunks)}%`;
  return MARKS[chapter.state];
}

/**
 * Connects the book view's elements in index.html.
 * @param {{ entry: import("../catalogue/catalogue.js").ModelEntry, catalogue: { models: import("../catalogue/catalogue.js").ModelEntry[] },
 *   onPause: (item: ShelfItem) => void, onContinue: (item: ShelfItem) => void,
 *   onDownload: (item: ShelfItem) => Promise<void>, onRemove: (item: ShelfItem) => void,
 *   onPlay: (item: ShelfItem, chapter: number) => void, onRetry: (item: ShelfItem, chapter: number) => void,
 *   onChoice: (item: ShelfItem, choice: { voice: string, language: string }) => void }} handlers
 */
export function createBookView({ entry, catalogue, onPause, onContinue, onDownload, onRemove, onPlay, onRetry, onChoice }) {
  const status = $("book-status");
  const empty = $("book-empty");
  const book = $("book");
  const cover = $("book-cover");
  const voice = $("book-voice");
  const language = $("book-language");
  const progress = $("book-progress");
  const pause = $("book-pause");
  const resume = $("book-continue");
  const download = $("book-download");
  const chapters = $("chapters");

  /** @type {ShelfItem | null} */
  let current = null;
  /** @type {HTMLLIElement[]} */
  let rows = [];
  /** @type {Set<string>} books whose M4B is being made: one build at a time, also across redraws */
  const building = new Set();

  $("book-model").textContent = entry.name;
  fillLanguages(language, languagesFor(catalogue, deviceClass()));
  fillVoices(voice, entry, language.value);
  showLicence($("book-licence"), entry);
  // The book's own language when the voice cannot speak it, so the list shows what to change.
  const otherLanguage = new Option("", "");
  otherLanguage.disabled = true;

  const choose = () => onChoice(current, { voice: voice.value, language: language.value });
  voice.onchange = choose;
  language.onchange = () => {
    if (supportsLanguage(entry, language.value)) fillVoices(voice, entry, language.value);
    choose();
  };
  pause.onclick = () => {
    pause.disabled = true;
    onPause(current);
  };
  resume.onclick = () => {
    resume.disabled = true;
    onContinue(current);
  };
  download.onclick = async () => {
    const { id } = current;
    building.add(id);
    download.disabled = true;
    try {
      await onDownload(current);
    } finally {
      building.delete(id);
      if (current) download.disabled = current.state !== "ready" || building.has(current.id);
    }
  };
  $("book-remove").onclick = () => onRemove(current);

  function button(className, text, onclick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = text;
    b.onclick = onclick;
    return b;
  }

  function chapterRow(item, chapter, index, live) {
    const li = document.createElement("li");
    li.className = "chapter";
    const mark = document.createElement("span");
    mark.className = `chapter-mark ${chapter.state}`;
    mark.textContent = markText(chapter, live?.chapter === index ? live : null);
    const title = document.createElement("span");
    title.className = "chapter-title";
    title.textContent = `${index + 1} · ${chapter.title}`;
    li.append(mark, title);
    if (chapter.state === "ready") {
      const length = document.createElement("span");
      length.className = "chapter-length";
      length.textContent = formatClock(chapter.seconds);
      li.append(length, button("chapter-play", "Play", () => onPlay(item, index)));
    } else if (chapter.state === "failed") {
      li.append(button("chapter-retry", "Try again", (event) => {
        event.currentTarget.disabled = true;
        onRetry(item, index);
      }));
    }
    return li;
  }

  function setStatus(message, error) {
    status.textContent = message;
    status.classList.toggle("error", error);
  }

  return {
    /**
     * Shows a book from its stored item; `live` is its newest progress while it converts, and `pausing`
     * is true while its pause waits for the next run boundary.
     * @param {ShelfItem} item @param {{ cover: string | null, live: BookProgress | null, pausing: boolean }} options
     */
    show(item, { cover: coverUrl, live, pausing }) {
      current = item;
      empty.hidden = true;
      book.hidden = false;
      cover.hidden = !coverUrl;
      if (coverUrl) cover.src = coverUrl;
      else cover.removeAttribute("src");
      $("book-title").textContent = item.title;
      $("book-facts").textContent = facts(item);

      otherLanguage.remove();
      if (![...language.options].some((o) => o.value === item.language)) {
        otherLanguage.value = item.language;
        otherLanguage.textContent = languageName(item.language);
        language.add(otherLanguage, 0);
      }
      // A change on a book with work done asks first (onChoice).
      language.value = item.language;
      if (supportsLanguage(entry, item.language)) fillVoices(voice, entry, item.language);
      voice.value = item.voice;

      const converting = item.state === "converting" || item.state === "waiting";
      pause.hidden = !converting;
      pause.disabled = pausing;
      // Continue would fail at once while the voice cannot speak the book's language.
      resume.hidden = item.state !== "paused" || !supportsLanguage(entry, item.language);
      resume.disabled = false;
      download.disabled = item.state !== "ready" || building.has(item.id);
      progress.textContent = progressText(item, live);

      const inWork = item.state === "converting" ? live : null;
      rows = item.chapters.map((chapter, i) => chapterRow(item, chapter, i, inWork));
      chapters.replaceChildren(...rows);
    },

    /** Live progress of the shown book: the progress line and its chapter's mark, without a storage read. */
    progress(live) {
      if (!current) return;
      progress.textContent = progressText({ ...current, state: "converting" }, live);
      if (live.phase === "speech" && rows[live.chapter]) {
        const mark = rows[live.chapter].querySelector(".chapter-mark");
        mark.className = "chapter-mark converting";
        mark.textContent = markText(current.chapters[live.chapter], live);
      }
    },

    hide() {
      current = null;
      rows = [];
      book.hidden = true;
      empty.hidden = false;
      chapters.replaceChildren();
    },

    showError: (error) => setStatus(messageFor(error, { book: true }), true),
    /** @param {string} message a plain sentence that is not an error */
    showMessage: (message) => setStatus(message, false),
    clearStatus: () => setStatus("", false),
  };
}
