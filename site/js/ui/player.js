// The player bar at the bottom: a narration, or the chapters of a book in sequence, with 15 second
// jumps, a speed, a seek bar, the stored book position and the lock screen controls (Media Session).
import {
  SPEEDS, SKIP_SECONDS, SAVE_EVERY_SECONDS, nextChapter, previousChapter, skipTo, formatClock,
} from "../player/playback.js";
import { roman } from "./roman.js";

const $ = (id) => document.getElementById(id);
const HINT = "Select a book or a narration on the shelf to play it.";
const CANNOT_READ = { book: "The chapter could not be read. Try again.", narration: "The narration could not be read. Try again." };
const SPEED_KEY = "wasmvoice.speed";

/** A download name from the title: letters, digits, spaces, "_" and "-" only. */
const fileBase = (title) => title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "narration";

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @param {{ onPosition: (bookId: string, position: { chapter: number, seconds: number }) => void }} options
 */
export function createPlayer({ onPosition }) {
  const bar = $("player");
  const openButton = $("player-open");
  const progress = bar.querySelector(".player-mini-progress");
  // The book's title, for the phone's mini player; empty for a narration, whose title is the player title.
  const bookName = $("player-book");
  const title = $("player-title");
  const audio = $("audio");
  const playButton = $("play");
  const back = $("back15");
  const forward = $("forward15");
  const seek = $("seek");
  const clock = $("clock");
  const speed = $("speed");
  const m4aLink = $("download-m4a");
  const wavLink = $("download-wav");
  const session = "mediaSession" in navigator ? navigator.mediaSession : null;

  /** @type {{ audio: string | null, wav: string | null, cover: string | null }} the object URLs in use */
  const urls = { audio: null, wav: null, cover: null };
  /** @type {{ id: string, item: ShelfItem, chapter: number, readChapter: (index: number) => Promise<Blob> } | null} */
  let book = null;
  let narration = false;
  // A newer play call or clear() makes an older chapter read that is still running come to nothing.
  let loading = 0;
  // The `loading` number of a Play whose file is still being read (0: none); playing() counts it.
  let starting = 0;
  /** @type {{ seconds: number, play: boolean } | null} what to do when the loaded file's metadata is known */
  let pending = null;
  // True from the loaded file's metadata on: before that, audio.currentTime is not a place in the book.
  let ready = false;
  let savedAt = 0;
  // True while the person holds the seek bar's thumb: the bar does not follow the audio meanwhile.
  let dragging = false;
  // The `loading` number of the file in the audio element; an error of an older file is not shown.
  let loaded = 0;
  /** @type {(() => void) | null} after a file that could not be read or played: Play reads it again */
  let retry = null;
  /** @type {{ title: string, readFiles: () => Promise<{ m4a: Blob, wav: Blob }> } | null} the narration in play */
  let narrationSource = null;

  /** Replaces one object URL; the old one is revoked. */
  function setUrl(name, blob, type) {
    const old = urls[name];
    urls[name] = blob ? URL.createObjectURL(type ? new Blob([blob], { type }) : blob) : null;
    if (old) URL.revokeObjectURL(old);
    return urls[name];
  }

  const chapterTitle = () => `${roman(book.chapter + 1)} · ${book.item.chapters[book.chapter].title}`;

  function save() {
    if (!book || !ready) return;
    savedAt = audio.currentTime;
    onPosition(book.id, { chapter: book.chapter, seconds: audio.currentTime });
  }

  /** Before the player loads other audio: a book that plays keeps its place. */
  function leave() {
    if (!audio.paused) save();
  }

  function setMetadata(metadata) {
    if (session) session.metadata = metadata ? new MediaMetadata(metadata) : null;
  }

  function positionState() {
    if (!session?.setPositionState || !Number.isFinite(audio.duration)) return;
    try {
      session.setPositionState({
        duration: audio.duration, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, audio.duration),
      });
    } catch { /* a browser that refuses the state still plays */ }
  }

  function setHandler(action, handler) {
    try {
      session?.setActionHandler(action, handler);
    } catch { /* an action this browser does not know */ }
  }

  function setControls(on) {
    for (const el of [playButton, back, forward, seek]) el.disabled = !on;
  }

  // The text stays the button's name; the class picks the drawn play or pause mark.
  const syncPlay = () => {
    playButton.textContent = audio.paused ? "Play" : "Pause";
    playButton.classList.toggle("playing", !audio.paused);
  };

  function syncTime() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    seek.max = String(duration);
    if (!dragging) seek.value = String(Math.min(audio.currentTime, duration));
    clock.textContent = `${formatClock(audio.currentTime)} / ${formatClock(duration)}`;
    // The phone's mini player draws its thin progress line from this fraction.
    progress.style.setProperty("--progress", String(duration > 0 ? Math.min(audio.currentTime / duration, 1) : 0));
  }

  /** Moves the audio to `seconds`; the clock shows the new place at once, not when the seek has ended. */
  function moveTo(seconds) {
    audio.currentTime = seconds;
    syncTime();
  }

  function jump(delta) {
    if (Number.isFinite(audio.duration)) moveTo(skipTo(audio.currentTime, delta, audio.duration));
  }

  /** A file that cannot be read or played: the bar says so and stops; its Play calls `again`. */
  function cannotRead(again) {
    audio.pause();
    // Nothing is about to play any more.
    pending = null;
    starting = 0;
    retry = again;
    title.textContent = book ? CANNOT_READ.book : CANNOT_READ.narration;
    title.classList.remove("muted");
  }

  /** Runs `start` (a load); a read that fails says so, and Play runs it again. */
  function tryLoad(start) {
    const seq = loading + 1; // the load number that `start` takes
    start().catch((e) => {
      console.error(e);
      if (seq === loading) cannotRead(() => tryLoad(start));
    });
  }

  function load(src, start) {
    ready = false;
    // A pause() while the file was read ended its Play: the file loads at its place and does not play.
    pending = { ...start, play: start.play && starting === loading };
    // From here `pending.play` counts a Play that is about to start.
    starting = 0;
    loaded = loading;
    retry = null;
    audio.src = src;
    setControls(true);
    syncPlay();
  }

  function showLinks(show) {
    for (const link of [m4aLink, wavLink]) {
      link.hidden = !show;
      if (!show) link.removeAttribute("href");
    }
  }

  /** Reads the file of load number `seq`; for a Play, playing() is true meanwhile, until load(), pause() or a failed read. */
  async function read(seq, play, reader) {
    if (play) starting = seq;
    try {
      return await reader();
    } catch (e) {
      if (starting === seq) starting = 0;
      throw e;
    }
  }

  /** Loads one chapter of a book; `item`, `readChapter` and `cover` default to the book in play. */
  async function openChapter({ item = book.item, chapter, seconds = 0, readChapter = book.readChapter, cover = null, play = true }) {
    const seq = ++loading;
    const file = await read(seq, play, () => readChapter(chapter));
    if (seq !== loading) return;
    leave();
    if (book?.id !== item.id) setUrl("cover", cover);
    book = { id: item.id, item, chapter, readChapter };
    narration = false;
    setUrl("wav", null);
    showLinks(false);
    bookName.textContent = item.title;
    title.textContent = chapterTitle();
    title.classList.remove("muted");
    setMetadata({
      title: item.chapters[chapter].title,
      artist: item.author ?? "",
      album: item.title,
      artwork: urls.cover ? [{ src: urls.cover }] : [],
    });
    setHandler("previoustrack", () => goTo(previousChapter(book.item.chapters, book.chapter)));
    setHandler("nexttrack", () => goTo(nextChapter(book.item.chapters, book.chapter)));
    load(setUrl("audio", file, "audio/mp4"), { seconds, play });
  }

  function goTo(chapter) {
    if (book && chapter !== null) tryLoad(() => openChapter({ chapter }));
  }

  /** Reads the narration's files and loads them. @returns {Promise<boolean>} false when a newer load came first */
  async function playNarration({ title: name, readFiles, play = true }) {
    const seq = ++loading;
    const { m4a, wav } = await read(seq, play, readFiles);
    if (seq !== loading) return false;
    leave();
    book = null;
    narration = true;
    narrationSource = { title: name, readFiles };
    setUrl("cover", null);
    const src = setUrl("audio", m4a, "audio/mp4");
    const base = fileBase(name);
    m4aLink.href = src;
    m4aLink.download = `${base}.m4a`;
    wavLink.href = setUrl("wav", wav, "audio/wav");
    wavLink.download = `${base}.wav`;
    showLinks(true);
    bookName.textContent = "";
    title.textContent = name;
    title.classList.remove("muted");
    setMetadata({ title: name });
    setHandler("previoustrack", null);
    setHandler("nexttrack", null);
    load(src, { seconds: 0, play });
    return true;
  }

  /** At the end of a chapter: the next ready chapter plays, or the bar says why it stopped. */
  function goOn() {
    const next = nextChapter(book.item.chapters, book.chapter);
    if (next !== null) return goTo(next);
    title.textContent = book.chapter + 1 < book.item.chapters.length
      ? `Chapter ${book.chapter + 2} is not ready yet.`
      : "The end of the book.";
  }

  function play() {
    if (retry) return retry();
    if (!audio.src) return;
    if (book && audio.ended) goOn();
    else audio.play().catch(() => {});
  }

  for (const value of SPEEDS) speed.add(new Option(`${value}x`, String(value)));
  const stored = Number(localStorage.getItem(SPEED_KEY));
  speed.value = String(SPEEDS.includes(stored) ? stored : 1);
  audio.defaultPlaybackRate = audio.playbackRate = Number(speed.value);
  speed.onchange = () => {
    // The default rate holds when the next file loads.
    audio.defaultPlaybackRate = audio.playbackRate = Number(speed.value);
    localStorage.setItem(SPEED_KEY, speed.value);
  };

  // On a phone, the mini player opens as a sheet with all the controls.
  openButton.onclick = () => openButton.setAttribute("aria-expanded", String(bar.classList.toggle("open")));
  playButton.onclick = () => (audio.paused ? play() : audio.pause());
  back.onclick = () => jump(-SKIP_SECONDS);
  forward.onclick = () => jump(SKIP_SECONDS);
  seek.oninput = () => {
    if (Number.isFinite(audio.duration)) moveTo(Number(seek.value));
  };
  seek.addEventListener("pointerdown", () => { dragging = true; });
  // The thumb is let go: the bar follows the audio again, and the place is saved.
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    syncTime();
    save();
  };
  for (const event of ["pointerup", "pointercancel"]) document.addEventListener(event, endDrag);
  seek.addEventListener("change", endDrag);

  audio.addEventListener("loadedmetadata", () => {
    const start = pending;
    pending = null;
    if (start?.seconds) audio.currentTime = Math.min(start.seconds, audio.duration);
    ready = true;
    savedAt = audio.currentTime;
    positionState();
    syncTime();
    if (start?.play) {
      audio.play().catch(() => {});
      save();
    }
  });
  audio.addEventListener("play", () => {
    if (book) title.textContent = chapterTitle();
    syncPlay();
  });
  audio.addEventListener("pause", () => {
    syncPlay();
    save();
  });
  audio.addEventListener("ended", () => {
    if (book) goOn();
  });
  audio.addEventListener("timeupdate", () => {
    syncTime();
    if (!audio.paused && Math.abs(audio.currentTime - savedAt) >= SAVE_EVERY_SECONDS) save();
  });
  for (const event of ["durationchange", "emptied"]) audio.addEventListener(event, () => { syncTime(); syncPlay(); });
  audio.addEventListener("ratechange", positionState);
  audio.addEventListener("seeked", () => {
    positionState();
    syncTime();
    // A jump or a seek is kept at once, also while paused; a drag is saved when the thumb is let go.
    if (!dragging && audio.currentTime !== savedAt) save();
  });
  audio.addEventListener("error", () => {
    // clear() takes the src away, and a newer load replaces this file: neither is a file to read.
    if (!audio.getAttribute("src") || loaded !== loading) return;
    console.error(audio.error);
    // Play reads the same chapter or narration again, from the same place.
    const seconds = ready ? audio.currentTime : (pending?.seconds ?? 0);
    const chapter = book?.chapter;
    const source = narrationSource;
    cannotRead(() => tryLoad(() => (chapter === undefined ? playNarration(source) : openChapter({ chapter, seconds }))));
  });

  setHandler("play", play);
  setHandler("pause", () => audio.pause());
  setHandler("seekbackward", () => jump(-SKIP_SECONDS));
  setHandler("seekforward", () => jump(SKIP_SECONDS));
  setHandler("seekto", ({ seekTime }) => {
    if (Number.isFinite(audio.duration)) audio.currentTime = skipTo(seekTime, 0, audio.duration);
  });
  setControls(false);
  syncTime();

  return {
    /**
     * @param {{ title: string, readFiles: () => Promise<{ m4a: Blob, wav: Blob }>, play?: boolean }} narration
     *   the files are read here, so a Play counts as playing while they are read
     * @returns {Promise<boolean>} false when a newer play call or clear() came first
     */
    playNarration,

    /**
     * @param {{ item: ShelfItem, chapter: number, seconds?: number, readChapter: (index: number) => Promise<Blob>,
     *   cover: Blob | null, play?: boolean }} options
     */
    playBook: (options) => openChapter(options),

    /** Pauses what plays; a Play whose file is still read or loads does not start. */
    pause() {
      starting = 0;
      if (pending) pending.play = false;
      audio.pause();
    },

    /** @param {ShelfItem} item new chapter states of the book in play */
    update(item) {
      if (book?.id === item.id) book.item = item;
    },

    clear() {
      ++loading;
      book = null;
      narration = false;
      narrationSource = null;
      pending = null;
      retry = null;
      ready = false;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      for (const name of Object.keys(urls)) setUrl(name, null);
      showLinks(false);
      bookName.textContent = "";
      title.textContent = HINT;
      title.classList.add("muted");
      setMetadata(null);
      setHandler("previoustrack", null);
      setHandler("nexttrack", null);
      setControls(false);
      syncTime();
    },

    /** @returns {{ kind: "narration" } | { kind: "book", id: string, chapter: number } | null} */
    current() {
      if (book) return { kind: "book", id: book.id, chapter: book.chapter };
      return narration ? { kind: "narration" } : null;
    },

    /** @returns {boolean} true while audio plays, or while the file of a Play is read or about to start playing */
    playing() {
      return !audio.paused || pending?.play === true || (starting !== 0 && starting === loading);
    },
  };
}
