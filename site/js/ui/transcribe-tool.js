// The Transcribe tab: a link (its audio comes through the helper on this computer) or a dropped file, the language
// and "Music behind the voice"; Start puts the transcript in the job queue. Below, the transcript on view: its
// progress, its buttons, its lines and the downloads.
import { totalBytes } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { isAbort } from "../text/narration.js";
import { whisperLanguages, languageLabel } from "../transcribe/languages.js";
import { formatClock, toParagraphs, toSrt, toTxt, toVtt } from "../transcribe/lines.js";
import { HelperError, fetchLinkAudio, helperStatus, storeLinkAudio, updateYtDlp } from "../transcribe/helper-client.js";
import { KEEP_OPEN } from "./book-view.js";
import { decimalSize } from "./bytes.js";
import { createHelperDialog } from "./helper-dialog.js";
import { messageFor } from "./messages.js";
import { formatLength } from "./shelf-view.js";
import { modelLine } from "./text-tool.js";

const $ = (id) => document.getElementById(id);
export const LANGUAGE_KEY = "wasmvoice.transcribeLanguage";
const CHOOSE = "Choose the language";
/** Whisper hears 16 kHz parts; "Music behind the voice" cuts 44.1 kHz parts first (16-bit mono WAV). */
const PART_RATE = { speech: 16000, song: 44100 };
/** A length that is not known gets the room of the spec's target case, 3 hours. */
const UNKNOWN_SECONDS = 3 * 3600;
const METADATA_MS = 5000;
const DOWNLOAD_URL_MS = 60_000;
const TYPES = { txt: "text/plain", srt: "application/x-subrip", vtt: "text/vtt" };

/** The free space cannot hold the parts of this transcript. */
class SpaceError extends Error {
  name = "SpaceError";
  constructor() {
    super("There is not enough space on this device for this transcript.");
  }
}

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("../jobs/transcribe.js").TranscribeProgress
 *   | { phase: "download", loadedBytes: number, totalBytes: number | null }} Progress
 */

/**
 * Start needs a language, and a file, a typed link, or a link whose audio came with Get (`item`).
 * @param {{ language: string, file: unknown, link: string, item?: unknown }} input @returns {boolean}
 */
export const canStart = ({ language, file, link, item = null }) => language !== "" && (!!file || !!item || link.trim() !== "");

/** "40 s" with `small`; else "25 min" or "3 h 05 min" (whole minutes). */
function span(seconds, small) {
  if (small) return `${Math.floor(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** The name of a transcript's files: its title, without a dropped file's extension. @param {ShelfItem} item */
const fileName = (item) => (item.source.type === "file" ? item.title.replace(/\.[^./]+$/, "") : item.title);

/** @param {Progress} progress @returns {string} the progress line, for example "1 h 12 min of 3 h 05 min · 25 min left" */
export function progressLine(progress) {
  switch (progress.phase) {
    case "download": {
      const { loadedBytes, totalBytes: total } = progress;
      return `Getting the audio: ${decimalSize(loadedBytes)}${total ? ` of ${decimalSize(total)}` : ""}`;
    }
    case "model":
      return modelLine(progress, "speech-to-text model");
    case "reading":
      return `Reading the audio: ${span(progress.doneSeconds, progress.doneSeconds < 60)}`;
    default: {
      const { doneSeconds, totalSeconds, leftSeconds } = progress;
      // Seconds for a file under a minute; else minutes, and a part of a minute left counts as one.
      const small = totalSeconds < 60;
      const line = `${span(doneSeconds, small)} of ${span(totalSeconds, small)}`;
      if (leftSeconds === null || leftSeconds <= 0) return line;
      return `${line} · ${span(small ? Math.ceil(leftSeconds) : Math.ceil(leftSeconds / 60) * 60, small)} left`;
    }
  }
}

/**
 * Bytes of free storage a transcript needs: its parts at the peak (the whole length as 16-bit WAV, at 44.1 kHz with
 * `separate`; none once the parts are stored), and twice the model files it does not have yet, as for a book.
 * @param {{ seconds: number | null, separate: boolean, missingBytes: number, partsStored?: boolean }} input
 * @returns {{ model: number, output: number }}
 */
export function transcriptSpace({ seconds, separate, missingBytes, partsStored = false }) {
  const rate = separate ? PART_RATE.song : PART_RATE.speech;
  return { model: 2 * missingBytes, output: partsStored ? 0 : Math.ceil((seconds ?? UNKNOWN_SECONDS) * rate * 2) };
}

/** The length of a media file as the browser reads it, or null. @param {Blob | undefined} file */
function mediaSeconds(file) {
  if (!file) return Promise.resolve(null);
  return new Promise((resolve) => {
    const media = new Audio();
    const url = URL.createObjectURL(file);
    const end = (seconds) => {
      clearTimeout(timer);
      media.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : null);
    };
    const timer = setTimeout(() => end(null), METADATA_MS);
    media.preload = "metadata";
    media.onloadedmetadata = () => end(media.duration);
    media.onerror = () => end(null);
    media.src = url;
  });
}

const readySeconds = (parts) => parts.reduce((n, p) => (p.state === "ready" ? n + p.seconds : n), 0);
const allSeconds = (parts) => parts.reduce((n, p) => n + p.seconds, 0);
const working = (item) => item.state === "converting" || item.state === "waiting";

/** The progress line of a transcript without live progress, from its stored state. @param {ShelfItem} item */
function stateLine(item) {
  const sofar = item.parts && progressLine({
    phase: "parts", doneSeconds: readySeconds(item.parts), totalSeconds: allSeconds(item.parts), leftSeconds: null,
  });
  switch (item.state) {
    case "converting":
      return sofar ?? "";
    case "waiting":
      return "Waiting. Another job comes first.";
    case "paused":
      return sofar ? `Paused at ${sofar}.` : "Paused.";
    case "ready":
      return "Ready.";
    case "failed":
      return item.parts?.some((p) => p.state === "failed") ? "Some parts failed. Use Try again." : "";
    default:
      return "";
  }
}

/**
 * Connects the Transcribe tab's elements in index.html.
 * @param {{
 *   catalogue: { transcribe: { whisper: import("../catalogue/catalogue.js").ModelEntry,
 *     separate: import("../catalogue/catalogue.js").ModelEntry } },
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   store: ReturnType<typeof import("../store/model-store.js").createModelStore>,
 *   queue: ReturnType<typeof import("../jobs/queue.js").createJobQueue>,
 *   selection: { id: string | null, seq: number },
 *   storage: Storage,
 *   checkSpace: (need: { model: number, output: number }, short: Error) => Promise<void>,
 *   showTool: (name: "transcribe") => void,
 *   refreshLater: () => void,
 *   wakeLock?: ReturnType<typeof import("../device/wake-lock.js").createWakeLock> | null,
 *   helper?: { helperStatus: typeof helperStatus, fetchLinkAudio: typeof fetchLinkAudio, updateYtDlp: typeof updateYtDlp },
 * }} options `selection` is the page's selected item, shared with app.js; `storage` keeps the language choice
 */
export function createTranscribeTool({
  catalogue, shelf, store, queue, selection, storage, checkSpace, showTool, refreshLater, wakeLock = null,
  helper = { helperStatus, fetchLinkAudio, updateYtDlp },
}) {
  const { whisper, separate: separation } = catalogue.transcribe;
  const phone = deviceClass() === "phone";
  const pane = $("transcribe-pane");
  const form = $("transcribe-form");
  const link = /** @type {HTMLInputElement} */ ($("transcribe-link"));
  const get = $("transcribe-get");
  const cancel = $("transcribe-cancel");
  const fileInput = /** @type {HTMLInputElement} */ ($("transcribe-file"));
  const drop = $("transcribe-drop");
  const language = /** @type {HTMLSelectElement} */ ($("transcribe-language"));
  const separate = /** @type {HTMLInputElement} */ ($("transcribe-separate"));
  const start = $("transcribe-start");
  const status = $("transcribe-status");
  const update = $("transcribe-update");
  const section = $("transcript");
  const bar = /** @type {HTMLProgressElement} */ ($("transcribe-bar"));
  const progress = $("transcribe-progress");
  const keepOpen = $("transcribe-keep-open");
  const keepScreen = $("transcribe-keep-screen");
  const keepScreenOn = /** @type {HTMLInputElement} */ ($("transcribe-keep-screen-on"));
  const keepScreenNote = $("transcribe-keep-screen-note");
  const pause = $("transcribe-pause");
  const resume = $("transcribe-continue");
  const retry = $("transcribe-retry");
  const lineList = $("transcribe-lines");
  const linesWindow = $("transcribe-lines-window");
  const showMore = $("transcribe-more");
  const copy = $("transcribe-copy");
  const saves = { txt: $("transcribe-download-txt"), srt: $("transcribe-download-srt"), vtt: $("transcribe-download-vtt") };
  const pdf = $("transcribe-download-pdf");
  const printOut = $("transcript-print");
  const dialog = createHelperDialog({ status: helper.helperStatus });

  /** @type {Map<string, File>} the files dropped in this visit, by transcript */
  const files = new Map();
  /** @type {Map<string, Progress>} the newest progress of a transcript in work or in download */
  const live = new Map();
  /** @type {Map<string, unknown>} why a transcript stopped; it shows until the transcript goes on */
  const errors = new Map();
  /** @type {Map<string, { controller: AbortController, done: Promise<unknown> }>} the link downloads, by transcript */
  const downloads = new Map();
  /** @type {Map<string, Promise<{ start: number, end: number, text: string }[]>>} the lines of ready transcripts */
  const linesOf = new Map();
  /** @type {Set<string>} the transcripts on the shelf at the last drawing */
  let known = new Set();
  /** @type {ShelfItem | null} the transcript on view */
  let current = null;
  /** @type {File | null} a file that waits for Start */
  let pendingFile = null;
  /** @type {string | null} a link transcript (its audio came with Get) that waits for Start */
  let pendingId = null;
  let getting = false;
  /** The transcript whose audio Get fetches again, so its Try again and Continue wait. */
  let gettingInto = null;
  /** @type {AbortController | null} set while Get waits for the helper's answer (until the title) */
  let asking = null;
  let starting = false;
  /** @type {unknown} an error of the form (no transcript yet), shown until the next action */
  let formError = null;
  /** @type {{ url: string, into: ShelfItem | null, then: { language: string, separate: boolean } | null } | null} */
  let failedLink = null;
  /** @type {string | null} the transcript whose lines are drawn */
  let linesShown = null;

  $("transcribe-phone").hidden = !phone;
  form.hidden = phone;

  const choose = new Option(CHOOSE, "");
  choose.disabled = true;
  language.replaceChildren(choose, ...whisperLanguages().map((l) => new Option(languageLabel(l), l.code)));
  let saved = null;
  try { saved = storage.getItem(LANGUAGE_KEY); } catch { /* storage blocked: no choice */ }
  language.value = saved && [...language.options].some((o) => o.value === saved) ? saved : "";

  const textOf = (error) => (typeof error === "string" || error instanceof SpaceError ? String(error?.message ?? error) : messageFor(error, { transcript: true }));

  /** The form's error first, then the details line while Get waits, else the reason of the transcript on view; Update yt-dlp goes with a yt-dlp failure. */
  function showStatus() {
    const viewed = asking ? null : current && (errors.get(current.id) ?? (current.state !== "ready" ? current.error : null));
    const error = formError ?? viewed ?? null;
    status.textContent = error ? textOf(error) : asking ? "Getting the video's details." : "";
    status.classList.toggle("error", !!error);
    cancel.hidden = !asking;
    update.hidden = !(error instanceof HelperError && error.code === "yt-dlp" && failedLink);
  }

  /** Every error of the tab goes to the console once, with its code and helper line. */
  function logError(id, error) {
    console.error("wasmvoice transcribe:", { id, code: error?.code, line: error?.line, message: textOf(error) }, error);
  }

  /** The error shows at once and is stored on the transcript, so it stays after a reload until Try again or Continue. */
  function setError(id, error) {
    logError(id, error);
    errors.set(id, error);
    const text = textOf(error);
    shelf.update(id, (latest) => (latest.state === "ready" ? {} : { error: text })).then(refreshLater, () => {});
    if (id === current?.id) showStatus();
  }

  function clearError(id) {
    errors.delete(id);
    // The copy on view still holds the stored error until the next draw.
    if (id === current?.id) {
      current = { ...current, error: undefined };
      showStatus();
    }
  }

  function showFormError(error) {
    logError(null, error);
    formError = error;
    showStatus();
  }

  function renderForm() {
    get.disabled = getting || link.value.trim() === "";
    start.disabled = starting || (getting && !pendingId) ||
      !canStart({ language: language.value, file: pendingFile, link: link.value, item: pendingId });
    $("transcribe-input").textContent = pendingFile?.name ?? "";
  }

  /** The progress line and its bar: live progress, else the stored state. */
  function drawProgress() {
    if (!current) return;
    const now = live.get(current.id) ?? null;
    progress.textContent = now ? progressLine(now) : stateLine(current);
    const converting = current.state === "converting";
    const [value, max] = now?.phase === "parts" ? [now.doneSeconds, now.totalSeconds]
      : now?.phase === "model" || now?.phase === "download" ? [now.loadedBytes, now.totalBytes ?? 0]
        : !now && converting && current.parts ? [readySeconds(current.parts), allSeconds(current.parts)]
          : [null, 0];
    bar.hidden = !now && !converting;
    if (value === null || !max) bar.removeAttribute("value");
    else {
      bar.max = max;
      bar.value = Math.min(value, max);
    }
  }

  /** @returns {Promise<{ start: number, end: number, text: string }[]>} */
  function readLines(id) {
    if (!linesOf.has(id)) {
      const read = shelf.readFile(id, "lines.json").then(async (blob) => JSON.parse(await blob.text()));
      read.catch(() => linesOf.delete(id));
      linesOf.set(id, read);
    }
    return linesOf.get(id);
  }

  /** The lines of a ready transcript, drawn once for each transcript. */
  async function drawLines(item) {
    if (linesShown === item.id) return;
    linesShown = item.id;
    let list;
    try {
      list = await readLines(item.id);
    } catch (e) {
      console.error(e);
      linesShown = null;
      return;
    }
    if (current?.id !== item.id) return;
    lineList.replaceChildren(...list.map((line) => {
      const li = document.createElement("li");
      const time = document.createElement("span");
      time.className = "line-time";
      time.textContent = `[${formatClock(line.start)}]`;
      li.append(time, ` ${line.text}`);
      return li;
    }));
    lineList.hidden = false;
    foldLines(false);
  }

  /** A transcript longer than the window shows folded, with Show more; a short one shows whole. */
  function foldLines(open) {
    linesWindow.classList.toggle("folded", !open);
    const long = lineList.scrollHeight > lineList.clientHeight;
    if (!long) linesWindow.classList.remove("folded");
    showMore.hidden = open || !long;
  }

  function draw() {
    section.hidden = phone || !current;
    showStatus();
    if (!current) return;
    const item = current;
    $("transcript-title").textContent = item.title;
    drawProgress();
    const busy = working(item);
    const fetching = downloads.has(item.id) || gettingInto === item.id;
    keepOpen.hidden = !(busy || fetching);
    keepOpen.textContent = KEEP_OPEN.transcript;
    keepScreen.hidden = !(wakeLock?.supported && busy);
    keepScreenOn.checked = !!wakeLock?.enabled();
    keepScreenNote.hidden = keepScreen.hidden || !keepScreenOn.checked;
    pause.hidden = !busy;
    pause.disabled = queue.pausing(item.id);
    resume.hidden = item.state !== "paused" || fetching;
    resume.disabled = false;
    retry.hidden = item.state !== "failed" || fetching;
    retry.disabled = false;
    // The engine's reason, for the person who wants to know why.
    retry.title = item.parts?.find((p) => p.state === "failed" && p.error)?.error ?? "";
    const ready = item.state === "ready";
    for (const button of [copy, ...Object.values(saves), pdf]) button.hidden = !ready;
    if (ready) drawLines(item);
    else {
      linesShown = null;
      lineList.hidden = true;
      lineList.replaceChildren();
      linesWindow.classList.remove("folded");
      showMore.hidden = true;
    }
  }

  /** Shows the transcript in the tab. */
  function selectId(id) {
    selection.seq++;
    selection.id = id;
    formError = null;
    showTool("transcribe");
    refreshLater();
  }

  /** A file for Start; it replaces a typed link and a link that came with Get. */
  function takeFile(file) {
    pendingFile = file;
    pendingId = null;
    link.value = "";
    formError = null;
    renderForm();
    showStatus();
  }

  /** A transcript with no language never went through Start: it waits for Start again, with the form's choices. */
  async function backToStart(id) {
    await shelf.update(id, { state: "choosing", error: undefined });
    pendingId = id;
    pendingFile = null;
    link.value = "";
    selectId(id);
    renderForm();
  }

  /** Checks the space, then the transcript joins the queue; when the space is short it is paused with the message. */
  async function enqueue(item) {
    if (!item.language) return backToStart(item.id);
    try {
      const partsStored = !!item.parts;
      // Stored parts need no output room, so the media length is not read.
      const seconds = partsStored ? null : item.source.type === "link" ? item.source.seconds ?? null : await mediaSeconds(files.get(item.id));
      let missingBytes = 0;
      for (const entry of item.separate ? [whisper, separation] : [whisper]) {
        if (!(await store.isStored(entry))) missingBytes += totalBytes(entry);
      }
      await checkSpace(transcriptSpace({ seconds, separate: item.separate, missingBytes, partsStored }), new SpaceError());
    } catch (e) {
      if (item.state !== "paused") await shelf.update(item.id, { state: "paused" });
      setError(item.id, e);
      refreshLater();
      return;
    }
    clearError(item.id);
    await queue.enqueueBook(item.id);
  }

  /**
   * Gets the link's audio through the helper into a new transcript that waits for Start ("choosing"), or again into
   * `into`. Without the helper the setup dialog waits for it first.
   * @returns {Promise<ShelfItem | null>} the transcript with its audio, or null when it did not come
   */
  async function getLink(url, into = null, then = null) {
    // The helper gets one video at a time.
    if (getting) throw new HelperError("busy");
    getting = true;
    gettingInto = into?.id ?? null;
    failedLink = null;
    formError = null;
    const controller = new AbortController();
    asking = controller;
    showStatus();
    renderForm();
    let id = into?.id ?? null;
    try {
      if (!(await helper.helperStatus(controller.signal)).ok) await dialog.waitForHelper();
      const audio = await helper.fetchLinkAudio(url, {
        signal: controller.signal,
        onBytes: (bytes) => {
          if (!id) return;
          live.set(id, { phase: "download", ...bytes });
          if (id === current?.id) drawProgress();
        },
      });
      asking = null;
      showStatus();
      const name = audio.title || url;
      if (into) {
        await shelf.update(id, (latest) => ({ source: { ...latest.source, seconds: audio.seconds }, error: undefined }));
      } else {
        // Only Start chooses the language and the box: a Get alone stores none.
        const item = await shelf.addTranscript({
          title: name, language: then?.language ?? "", modelId: whisper.id, source: { type: "link", name, url, seconds: audio.seconds },
          separate: then?.separate ?? false, state: "choosing",
        });
        id = item.id;
        known.add(id);
        pendingId = id;
        pendingFile = null;
        link.value = "";
      }
      live.set(id, { phase: "download", loadedBytes: 0, totalBytes: audio.bytes });
      const done = storeLinkAudio({ shelf, id, audio, messageOf: textOf });
      downloads.set(id, { controller, done });
      selectId(id);
      return await done;
    } catch (e) {
      // The dialog was closed, or the transcript was removed during its download.
      if (isAbort(e)) return null;
      if (e instanceof HelperError && e.code === "yt-dlp") failedLink = { url, into, then };
      if (id) setError(id, e);
      else showFormError(e);
      return null;
    } finally {
      getting = false;
      gettingInto = null;
      asking = null;
      showStatus();
      if (id) {
        downloads.delete(id);
        live.delete(id);
      }
      renderForm();
      refreshLater();
    }
  }

  /** The audio of a link transcript whose download never ended comes again; any other comes as it is. */
  const withSource = (item) => (item.source.type === "link" && !item.parts && !item.source.file ? getLink(item.source.url, item) : item);

  /** Start for a link transcript: after its download, with the chosen language and box. */
  async function startId(id, { language: code, separate: song }) {
    if (pendingId === id) pendingId = null;
    await downloads.get(id)?.done.catch(() => {});
    let item = await shelf.get(id);
    // A download that failed keeps its reason; Try again gets the audio again.
    if (!item || item.state === "failed") return refreshLater();
    item = await withSource(item);
    if (!item) return;
    await enqueue(await shelf.update(id, { language: code, separate: song }));
  }

  async function startFile(file, { language: code, separate: song }) {
    const item = await shelf.addTranscript({
      title: file.name, language: code, modelId: whisper.id, source: { type: "file", name: file.name }, separate: song,
    });
    files.set(item.id, file);
    known.add(item.id);
    selectId(item.id);
    await enqueue(item);
  }

  /** Start: the file, the link that came with Get, or the typed link (Get first). */
  async function startForm() {
    const choice = { language: language.value, separate: separate.checked };
    starting = true;
    formError = null;
    renderForm();
    try {
      if (pendingFile) {
        const file = pendingFile;
        pendingFile = null;
        await startFile(file, choice);
      } else if (pendingId) {
        await startId(pendingId, choice);
      } else if (link.value.trim()) {
        const item = await getLink(link.value.trim(), null, choice);
        if (item) await startId(item.id, choice);
      }
    } finally {
      starting = false;
      renderForm();
    }
  }

  /** Continue and Try again: a stopped download comes again, the failed parts wait again, and the queue goes on. */
  async function goOn(item) {
    clearError(item.id);
    // The stored reason goes first, so a redraw during the details step cannot bring it back.
    let fresh = await shelf.update(item.id, { error: undefined });
    if (!fresh) return refreshLater();
    fresh = await withSource(fresh);
    if (!fresh) return;
    if (fresh.parts?.some((p) => p.state === "failed") || fresh.error) {
      fresh = await shelf.update(fresh.id, (latest) => ({
        error: undefined,
        ...(latest.parts ? { parts: latest.parts.map((p) => (p.state === "failed" ? { ...p, state: "waiting", error: undefined } : p)) } : {}),
      }));
    }
    await enqueue(fresh);
  }

  async function save(kind) {
    const item = current;
    const text = { txt: toTxt, srt: toSrt, vtt: toVtt }[kind](await readLines(item.id));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: `${TYPES[kind]};charset=utf-8` }));
    a.download = `${fileName(item)}.${kind}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), DOWNLOAD_URL_MS);
  }

  /** The transcript with no times, in paragraphs, for the browser's Save as PDF; the title names the file. */
  async function printTranscript(item) {
    const lines = await readLines(item.id);
    const name = fileName(item);
    const listed = whisperLanguages().find((l) => l.code === item.language);
    const heading = document.createElement("h1");
    heading.dir = "auto";
    heading.textContent = name;
    const about = document.createElement("p");
    about.className = "print-meta";
    about.textContent = `${listed ? languageLabel(listed) : item.language} · ${formatLength(item.seconds)}`;
    // A song keeps one line of the song on each line.
    const paragraphs = toParagraphs(lines).map((texts) => {
      const p = document.createElement("p");
      p.dir = "auto";
      if (item.separate) p.className = "song";
      p.textContent = texts.join(item.separate ? "\n" : " ");
      return p;
    });
    printOut.replaceChildren(heading, about, ...paragraphs);
    const pageTitle = document.title;
    document.title = name;
    window.addEventListener("afterprint", () => {
      document.title = pageTitle;
      printOut.replaceChildren();
    }, { once: true });
    window.print();
  }

  async function remove(item) {
    if (!confirm("Remove this transcript?")) return refreshLater();
    const download = downloads.get(item.id);
    download?.controller.abort();
    await download?.done.catch(() => {});
    if (item.id === selection.id) {
      selection.seq++;
      selection.id = null;
    }
    if (pendingId === item.id) pendingId = null;
    try {
      await queue.remove(item.id);
    } finally {
      for (const map of [files, live, errors, linesOf]) map.delete(item.id);
      refreshLater();
    }
  }

  /** An error of a button of the transcript on view. */
  const failFor = (id) => (error) => {
    setError(id, error);
  };
  const fail = (error) => (current ? failFor(current.id)(error) : showFormError(error));

  link.addEventListener("input", () => {
    if (link.value.trim()) {
      pendingFile = null;
      pendingId = null;
    }
    renderForm();
  });
  link.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !get.disabled) get.click();
  });
  cancel.onclick = () => asking?.abort();
  get.onclick = () => getLink(link.value.trim()).catch(showFormError);
  language.onchange = () => {
    try { storage.setItem(LANGUAGE_KEY, language.value); } catch { /* kept for this visit */ }
    renderForm();
  };
  start.onclick = () => startForm().catch(showFormError);
  // Update yt-dlp, then the same link once more.
  update.onclick = async () => {
    const again = failedLink;
    if (!again) return;
    update.disabled = true;
    try {
      await helper.updateYtDlp();
      if (again.into) clearError(again.into.id);
      const item = await getLink(again.url, again.into, again.then);
      if (item && again.then) await startId(item.id, again.then);
    } catch (e) {
      showFormError(e);
    } finally {
      update.disabled = false;
    }
  };
  $("transcribe-choose").onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (file) takeFile(file);
  };
  pause.onclick = () => {
    pause.disabled = true;
    queue.pause(current.id).catch(failFor(current.id));
  };
  resume.onclick = () => {
    resume.disabled = true;
    goOn(current).catch(failFor(current.id));
  };
  retry.onclick = () => {
    retry.disabled = true;
    goOn(current).catch(failFor(current.id));
  };
  showMore.onclick = () => foldLines(true);
  copy.onclick = () => readLines(current.id).then((list) => navigator.clipboard.writeText(toTxt(list))).catch(failFor(current.id));
  for (const [kind, button] of Object.entries(saves)) button.onclick = () => save(kind).catch(failFor(current.id));
  pdf.onclick = () => printTranscript(current).catch(failFor(current.id));
  keepScreenOn.onchange = () => {
    keepScreenNote.hidden = !keepScreenOn.checked;
    wakeLock?.setEnabled(keepScreenOn.checked).catch(() => {});
  };

  // While the tab shows, a file dropped anywhere but on the shelf's book drop zone is for Transcribe; the capture
  // comes before the page's book drop.
  const carriesFiles = (event) => event.dataTransfer?.types.includes("Files") === true;
  const ours = (event) => !phone && !pane.hidden && carriesFiles(event) && !event.target?.closest?.("#drop");
  document.addEventListener("dragover", (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    drop.classList.toggle("over", drop.contains(event.target));
  }, true);
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  document.addEventListener("drop", (event) => {
    if (!ours(event)) return;
    event.preventDefault();
    event.stopPropagation();
    drop.classList.remove("over");
    const [file] = event.dataTransfer.files;
    if (file) takeFile(file);
  }, true);

  renderForm();

  return {
    /** A transcript on the shelf opens in the tab; one that waits for its language is what Start starts. */
    select(item) {
      if (item.state === "choosing") {
        pendingId = item.id;
        pendingFile = null;
        link.value = "";
      }
      selectId(item.id);
    },

    remove,

    showError: fail,

    /** @returns {boolean} true for a transcript of this page: the queue's changes of it come here */
    owns: (id) => known.has(id) || files.has(id) || downloads.has(id),

    /** Draws the transcript on view from the shelf's transcripts. @param {ShelfItem[]} items */
    show(items) {
      known = new Set(items.map((i) => i.id));
      current = items.find((i) => i.id === selection.id) ?? null;
      // A transcript that started, or went away, no longer waits for Start.
      if (pendingId && !items.some((i) => i.id === pendingId && i.state === "choosing") && !downloads.has(pendingId)) pendingId = null;
      draw();
      renderForm();
    },

    /** Progress shows at once without a storage read; any other change draws the shelf and the tab again. */
    onQueueChange({ id, progress: now, error }) {
      if (now) {
        live.set(id, now);
        if (id === current?.id) drawProgress();
        return;
      }
      live.delete(id);
      if (error) {
        setError(id, error);
      }
      refreshLater();
    },

    /**
     * The job's source: a dropped file while this page holds it (else null), or a link's stored audio.
     * @param {ShelfItem} item @returns {Promise<Blob | null>}
     */
    async sourceBlob(item) {
      if (item.source.type === "file") return files.get(item.id) ?? null;
      // A link whose download never ended has no audio: Continue gets it again.
      if (!item.source.file) throw new HelperError("stopped");
      return shelf.readFile(item.id, item.source.file);
    },
  };
}
