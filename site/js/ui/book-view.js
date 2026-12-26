// The book view of the Audiobooks tool: the book's facts, voice and language, progress, buttons and chapters.
import { charsPerSecond, languagesFor, supportsLanguage } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { bookPercent } from "../jobs/convert-book.js";
import { formatClock } from "../player/playback.js";
import { coverElement } from "./cover.js";
import { replaceKeepingFocus } from "./keep-focus.js";
import { roman } from "./roman.js";
import { fillLanguages, fillVoices, showLicence, modelLine } from "./text-tool.js";
import { formatLength, languageName } from "./shelf-view.js";
import { messageFor, VOICE_GONE as GONE } from "./messages.js";
import { voiceOptions } from "../voices/voice-options.js";

const $ = (id) => document.getElementById(id);

/** The advice for keeping a book converting, by device; `transcript`: for a transcript (computers only). */
export const KEEP_OPEN = {
  computer: "Keep this tab open until the book is ready. It can be in the background; the computer must not sleep.",
  phone: "Keep this page in front with the screen on. In the background the work pauses.",
  transcript: "Keep this tab open until the text is ready. It can be in the background; the computer must not sleep.",
};
const CANNOT_SPEAK = "This voice cannot speak the language of this book. Choose another language.";

/**
 * Why a book cannot go on with its voice, from the catalogue (not stored): the voice left the catalogue or the
 * person's voices (a voice made from a recording counts as gone), or its model does not speak the book's language
 * (a stage 2 Chinese book stored with Supertonic 3). A ready book needs no voice: a gone voice is no reason.
 * @param {ShelfItem} item @param {ModelEntry | undefined} model
 * @param {import("../voices/choice.js").OwnVoice[]} [ownVoices] the person's voices @returns {string | null}
 */
export function unusableReason(item, model, ownVoices = []) {
  const known = model && (model.voices.some((v) => v.id === item.voice) ||
    voiceOptions(model, item.language, ownVoices).own.some((v) => v.id === item.voice));
  if (!known) return item.state === "ready" ? null : GONE;
  return supportsLanguage(model, item.language) ? null : CANNOT_SPEAK;
}

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../jobs/convert-book.js").BookProgress} BookProgress
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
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

/** The facts line of a book; before its audio is made, the length from its text and language. @param {ShelfItem} item */
export function factsText(item) {
  const n = item.chapters.length;
  const length = item.state === "ready"
    ? `${formatLength(item.seconds)} of audio`
    : `approximately ${formatLength((item.textLength ?? 0) / charsPerSecond(item.language))} of audio`;
  return [item.author, `${n} ${n === 1 ? "chapter" : "chapters"}`, languageName(item.language), length].filter(Boolean).join(" · ");
}

/** The progress line of a book. @param {ShelfItem} item @param {BookProgress | null} live */
export function progressText(item, live) {
  const n = item.chapters.length;
  switch (item.state) {
    case "converting":
      if (live?.phase === "model") return modelLine(live);
      if (live?.phase === "speech") return `Chapter ${live.chapter + 1} of ${n} · ${live.percent}%`;
      return `Chapter ${chapterInWork(item) + 1} of ${n} · ${bookPercent(item)}%`;
    case "choosing":
      return "This book waits for a voice.";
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
 * Connects the book view's elements in index.html. Each book shows its own model (`entryFor(item.modelId)`).
 * @param {{ entryFor: (modelId: string) => ModelEntry | undefined, catalogue: { models: ModelEntry[] },
 *   onPause: (item: ShelfItem) => void, onContinue: (item: ShelfItem) => void,
 *   onDownload: (item: ShelfItem) => Promise<void>, onRemove: (item: ShelfItem) => void,
 *   onPlay: (item: ShelfItem, chapter: number) => void, onRetry: (item: ShelfItem, chapter: number) => void,
 *   onRetryAll: (item: ShelfItem) => void, onVoice: (item: ShelfItem, voice: string) => void, onLanguage: (item: ShelfItem, language: string) => void,
 *   onChangeVoice: (item: ShelfItem) => void, onChoose: (item: ShelfItem) => void, onStart: (item: ShelfItem) => void, ownVoices?: () => import("../voices/choice.js").OwnVoice[],
 *   wakeLock?: { supported: boolean, enabled: () => boolean, setEnabled: (on: boolean) => Promise<void> } }} handlers
 *   `ownVoices` gives the person's voices as they are now
 */
export function createBookView({
  entryFor, catalogue, onPause, onContinue, onDownload, onRemove, onPlay, onRetry, onRetryAll, onVoice, onLanguage, onChangeVoice, onChoose, onStart,
  ownVoices = () => [], wakeLock = null,
}) {
  const status = $("book-status");
  const empty = $("book-empty");
  const book = $("book");
  const cover = $("book-cover");
  const voice = $("book-voice");
  const voiceField = voice.closest("label");
  const language = $("book-language");
  const progress = $("book-progress");
  const pause = $("book-pause");
  const resume = $("book-continue");
  const retryAll = $("book-retry-all");
  const download = $("book-download");
  const chapters = $("chapters");

  /** @type {ShelfItem | null} */
  let current = null;
  /** @type {HTMLLIElement[]} */
  let rows = [];
  /** @type {Set<string>} books whose M4B is being made: one build at a time, also across redraws */
  const building = new Set();

  fillLanguages(language, languagesFor(catalogue, deviceClass()));
  // The book's own language when no model in the list speaks it, so the list shows what to change.
  const otherLanguage = new Option("", "");
  otherLanguage.disabled = true;

  // A change on a book with work done asks first; No draws the book's own values again.
  voice.onchange = () => onVoice(current, voice.value);
  language.onchange = () => onLanguage(current, language.value);
  $("book-change-voice").onclick = () => onChangeVoice(current);
  const choose = $("book-choose");
  const start = $("book-start");
  choose.onclick = () => onChoose(current);
  start.onclick = () => {
    start.disabled = true;
    onStart(current);
  };
  const keepOpen = $("keep-open");
  const keepScreen = $("keep-screen");
  const keepScreenOn = $("keep-screen-on");
  const keepScreenNote = $("keep-screen-note");
  const showNote = () => { keepScreenNote.hidden = keepScreen.hidden || !keepScreenOn.checked; };
  keepScreenOn.onchange = () => {
    showNote();
    wakeLock?.setEnabled(keepScreenOn.checked).catch(() => {});
  };
  pause.onclick = () => {
    pause.disabled = true;
    onPause(current);
  };
  resume.onclick = () => {
    resume.disabled = true;
    onContinue(current);
  };
  retryAll.onclick = () => {
    retryAll.disabled = true;
    onRetryAll(current);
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

  function span(className, text) {
    const s = document.createElement("span");
    s.className = className;
    s.textContent = text;
    return s;
  }

  /** A Contents line: mark, "IV · title", a dotted leader, the length or the state, and its button. */
  function chapterRow(item, chapter, index, live) {
    const li = document.createElement("li");
    li.className = "chapter";
    li.append(
      span(`chapter-mark ${chapter.state}`, markText(chapter, live?.chapter === index ? live : null)),
      span("chapter-title", `${roman(index + 1)} · ${chapter.title}`),
      span("leader", ""),
    );
    if (chapter.state === "ready") {
      const play = button("chapter-play", "", () => onPlay(item, index));
      play.dataset.id = `play:${item.id}:${index}`;
      play.setAttribute("aria-label", `Play chapter ${index + 1}`);
      li.append(span("chapter-length", formatClock(chapter.seconds)), play);
    } else {
      li.append(span(`chapter-state ${chapter.state}`, chapter.state));
      if (chapter.state === "failed") {
        const retry = button("chapter-retry", "Try again", (event) => {
          event.currentTarget.disabled = true;
          onRetry(item, index);
        });
        retry.dataset.id = `retry:${item.id}:${index}`;
        // The engine's reason, for the person who wants to know why.
        if (chapter.error) retry.title = chapter.error;
        li.append(retry);
      }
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
      // The cover is made again only when it changes, so an image does not flash on every redraw.
      const coverKey = JSON.stringify([item.title, item.author ?? "", coverUrl]);
      if (cover.dataset.key !== coverKey) {
        cover.dataset.key = coverKey;
        cover.replaceChildren(coverElement({ title: item.title, author: item.author, imageUrl: coverUrl, size: "book" }));
      }
      $("book-title").textContent = item.title;
      $("book-facts").textContent = factsText(item);

      otherLanguage.remove();
      if (![...language.options].some((o) => o.value === item.language)) {
        otherLanguage.value = item.language;
        otherLanguage.textContent = languageName(item.language);
        language.add(otherLanguage, 0);
      }
      language.value = item.language;

      // The book's own model. A model that left the catalogue has no voices to list: Change voice is the way on.
      const model = entryFor(item.modelId);
      const mine = ownVoices();
      const reason = unusableReason(item, model, mine);
      voiceField.hidden = !model;
      $("book-model").textContent = model?.name ?? "";
      if (model) {
        fillVoices(voice, model, item.language, mine);
        showLicence($("book-licence"), model);
      } else {
        voice.replaceChildren();
        $("book-licence").replaceChildren();
      }
      voice.value = item.voice;
      // A drawing from before a model change can come last: the message follows the item that is drawn.
      if (reason) setStatus(reason, true);
      else if (status.textContent === GONE || status.textContent === CANNOT_SPEAK) setStatus("", false);

      const converting = item.state === "converting" || item.state === "waiting";
      pause.hidden = !converting;
      pause.disabled = pausing;
      // Continue and the try-all button would fail at once while the voice is gone or cannot speak the book's language.
      resume.hidden = item.state !== "paused" || reason !== null;
      resume.disabled = false;
      retryAll.hidden = item.state !== "failed" || reason !== null;
      retryAll.disabled = false;
      keepOpen.hidden = !converting;
      keepOpen.textContent = KEEP_OPEN[deviceClass()];
      keepScreen.hidden = !(wakeLock?.supported && converting);
      keepScreenOn.checked = !!wakeLock?.enabled();
      showNote();
      const choosing = item.state === "choosing";
      $("book-change-voice").hidden = choosing;
      choose.hidden = !choosing;
      start.hidden = !choosing;
      start.disabled = reason !== null;
      start.textContent = `Start with ${model?.name ?? ""} · ${voice.selectedOptions[0]?.textContent ?? ""}`;
      download.disabled = item.state !== "ready" || building.has(item.id);
      progress.textContent = progressText(item, live);

      const inWork = item.state === "converting" ? live : null;
      rows = item.chapters.map((chapter, i) => chapterRow(item, chapter, i, inWork));
      replaceKeepingFocus(chapters, rows);
    },

    /** Live progress of the shown book: the progress line and its chapter's mark, without a storage read. */
    progress(live) {
      if (!current) return;
      progress.textContent = progressText({ ...current, state: "converting" }, live);
      if (live.phase === "speech" && rows[live.chapter]) {
        const mark = rows[live.chapter].querySelector(".chapter-mark");
        mark.className = "chapter-mark converting";
        mark.textContent = markText(current.chapters[live.chapter], live);
        const state = rows[live.chapter].querySelector(".chapter-state");
        if (state) {
          state.className = "chapter-state converting";
          state.textContent = "converting";
        }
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
