// The page: checks the browser, then connects the Audiobooks tool, the Text tool, the shelf, the job queue
// and the player to the real modules.
import { findModel } from "./catalogue/catalogue.js";
import { createModelStore, ModelStoreError } from "./store/model-store.js";
import { createOpfsStorage } from "./store/opfs.js";
import { createShelf } from "./store/shelf.js";
import { runEngine } from "./engine/engine-client.js";
import { encodeM4a, openSegmentEncoder, joinSegments, makeM4b } from "./audio/encoder-client.js";
import { rewriteModelUrl } from "./config.js";
import { probeFeatures, checkFeatures } from "./features.js";
import { narrate, spaceNeeded, NarrationError } from "./text/narration.js";
import { importBook } from "./books/import.js";
import { BookError } from "./books/book.js";
import { convertBook, chunkCounts, chapterFile } from "./jobs/convert-book.js";
import { createJobQueue } from "./jobs/queue.js";
import { addBookFromFile, bookSpaceNeeded, defaultLanguageFor } from "./jobs/add-book.js";
import { resumePoint } from "./player/playback.js";
import { renderUnsupported } from "./ui/unsupported.js";
import { createTextTool } from "./ui/text-tool.js";
import { createShelfView } from "./ui/shelf-view.js";
import { createBookView, hasWork } from "./ui/book-view.js";
import { createPlayer } from "./ui/player.js";

const MODEL_ID = "supertonic-3-f16";
const BOOK_VOICE = "M1";
const MIRROR_KEY = "wasmvoice.mirror";
// One engine at a time, also across tabs; a held lock also keeps a background tab working.
const LOCK = "wasmvoice-convert";
const DOWNLOAD_URL_MS = 60_000;

const $ = (id) => document.getElementById(id);

start().catch((e) => {
  console.error(e);
  $("loading").textContent = `The page could not start: ${e?.message ?? e}`;
});

async function start() {
  const { ok, missing } = checkFeatures(await probeFeatures());
  if (!ok) {
    renderUnsupported(document.body, missing);
    return;
  }

  const response = await fetch("/catalogue.json");
  if (!response.ok) throw new Error(`the catalogue answered ${response.status}`);
  const catalogue = await response.json();
  const entryFor = (id) => findModel(catalogue, id);
  const entry = entryFor(MODEL_ID);
  const storage = await createOpfsStorage();
  const shelf = createShelf(storage);
  const store = createModelStore({
    storage,
    rewriteUrl: (url) => rewriteModelUrl(url, localStorage.getItem(MIRROR_KEY) === "1"),
  });
  navigator.storage.persist().catch(() => {});

  const ensureModel = (model, options) => store.ensure(model, options);
  const deps = { ensureModel, runEngine, encodeM4a, shelf };
  const bookDeps = { shelf, entryFor, ensureModel, runEngine, openSegmentEncoder, joinSegments };

  /** @type {string | null} the selected book or narration */
  let selectedId = null;
  /** @type {string | null} the narration in the player */
  let narrationId = null;
  let busy = false;
  /** @type {AbortController | null} */
  let work = null;
  let rendered = 0;
  let selecting = 0;
  /** @type {Map<string, import("./jobs/convert-book.js").BookProgress>} the newest progress of a book in work */
  const live = new Map();
  /** @type {Map<string, Promise<{ blob: Blob, url: string } | null>>} book covers, read once */
  const covers = new Map();

  const queue = createJobQueue({
    shelf,
    convertBook: (id, options) => convertBook({ id, deps: bookDeps, ...options }),
    runExclusive: (fn) => navigator.locks.request(LOCK, fn),
    onChange: (change) => onQueueChange(change),
  });

  // A function patch in the shelf's per-book chain: the converter's checkpoints in the same book stay.
  // A save after the book was removed rejects; the position is gone with the book.
  const player = createPlayer({
    onPosition: (id, position) => { shelf.update(id, () => ({ position })).catch(() => {}); },
  });
  const view = createShelfView({
    onSelect: (item) => select(item).catch((e) => showError(item, e)),
    onRemove: (item) => (item.kind === "book" ? removeBook(item) : remove(item)).catch((e) => showError(item, e)),
  });
  const tool = createTextTool({ entry, onMake: make, onCancel: () => work?.abort() });
  const bookView = createBookView({
    entry,
    onPause: (item) => queue.pause(item.id).catch(showBookError),
    onContinue: (item) => startBook(item).catch(showBookError),
    onDownload: (item) => download(item).catch(showBookError),
    onRemove: (item) => removeBook(item).catch(showBookError),
    onPlay: (item, chapter) => playChapter(item, chapter).catch(showBookError),
    onRetry: (item, chapter) => retry(item, chapter).catch(showBookError),
    onChoice: (item, choice) => change(item, choice).catch(showBookError),
  });

  function showBookError(error) {
    console.error(error);
    bookView.showError(error);
  }
  const showError = (item, error) => (item.kind === "book" ? showBookError(error) : tool.showError(error));

  // The tools: Audiobooks (the page opens on it) and Text.
  const tabs = { books: $("tab-books"), text: $("tab-text") };
  const panes = { books: $("books-pane"), text: $("text-pane") };
  function showTool(name) {
    for (const key of Object.keys(tabs)) {
      tabs[key].classList.toggle("on", key === name);
      if (key === name) tabs[key].setAttribute("aria-current", "page");
      else tabs[key].removeAttribute("aria-current");
      panes[key].hidden = key !== name;
    }
  }
  tabs.books.onclick = () => showTool("books");
  tabs.text.onclick = () => showTool("text");

  /** The cover of a book; its object URL lives until the book is removed. */
  function coverOf(item) {
    if (!item.cover) return Promise.resolve(null);
    if (!covers.has(item.id)) {
      covers.set(item.id, shelf.readFile(item.id, item.cover).then((blob) => ({ blob, url: URL.createObjectURL(blob) }), () => null));
    }
    return covers.get(item.id);
  }
  function dropCover(id) {
    covers.get(id)?.then((cover) => cover && URL.revokeObjectURL(cover.url));
    covers.delete(id);
  }

  /** Draws the shelf and the selected book from storage, and gives the player the new chapter states. */
  async function refreshShelf() {
    const seq = ++rendered;
    const [items, { usage }] = await Promise.all([shelf.list(), navigator.storage.estimate()]);
    const books = items.filter((i) => i.kind === "book");
    const coverUrls = new Map();
    for (const [i, cover] of (await Promise.all(books.map(coverOf))).entries()) {
      if (cover) coverUrls.set(books[i].id, cover.url);
    }
    if (seq !== rendered) return;
    for (const item of books) player.update(item);
    view.render(items, { selectedId, usage, busy, covers: coverUrls });
    const selected = books.find((i) => i.id === selectedId);
    if (selected) bookView.show(selected, { cover: coverUrls.get(selected.id) ?? null, live: live.get(selected.id) ?? null });
    else bookView.hide();
  }
  const refreshLater = () => { refreshShelf().catch((e) => console.error(e)); };

  /** Progress shows at once without a storage read; any other change draws the shelf and the book again. */
  function onQueueChange({ id, progress, error }) {
    if (progress && progress.phase !== "chapter") {
      live.set(id, progress);
      if (id === selectedId) bookView.progress(progress);
      return;
    }
    live.delete(id);
    if (error && id === selectedId) showBookError(error);
    else if (error) console.error(error);
    refreshLater();
  }

  /** Throws when the free space cannot hold the model download, or the model and the output (then `short`). */
  async function checkSpace(need, short) {
    const { quota, usage } = await navigator.storage.estimate();
    const free = quota - usage;
    if (free < need.model) throw new ModelStoreError("quota", "the free space is less than twice the model size");
    if (free < need.model + need.output) throw short;
  }

  async function checkBookSpace(item) {
    const bookEntry = entryFor(item.modelId);
    const need = bookSpaceNeeded({ textLength: item.textLength, entry: bookEntry, modelStored: await store.isStored(bookEntry) });
    await checkSpace(need, new BookError("space", "the free space cannot hold this audiobook"));
  }

  async function make({ text, language, voice }) {
    if (busy) return;
    busy = true;
    work = new AbortController();
    const { signal } = work;
    tool.setBusy(true);
    tool.showStatus("Starting.");
    let phase = null;
    try {
      // A short job: it runs at the next run boundary of a book in work, inside the queue's engine lock.
      const item = await queue.runShort(async () => {
        const need = spaceNeeded({ textLength: text.length, entry, modelStored: await store.isStored(entry) });
        await checkSpace(need, new NarrationError("space", "the free space cannot hold this narration"));
        return narrate({
          text, entry, language, voice, speed: entry.referenceSpeed, deps, signal,
          onProgress: (progress) => {
            tool.showProgress(progress);
            // The item is on the shelf from the first speech event (after the model); each new phase shows its state.
            if (progress.phase !== phase) {
              phase = progress.phase;
              refreshLater();
            }
          },
        });
      }, { signal });
      tool.showStatus("The narration is ready.");
      await select(item);
    } catch (e) {
      if (e?.name === "AbortError") tool.showStatus("Stopped.");
      else {
        console.error(e);
        tool.showError(e);
      }
    } finally {
      busy = false;
      work = null;
      tool.setBusy(false);
      refreshLater();
    }
  }

  async function select(item) {
    const seq = ++selecting;
    if (item.kind === "book") return selectBook(item, seq);
    const [m4a, wav] = await Promise.all([shelf.readFile(item.id, "audio.m4a"), shelf.readFile(item.id, "audio.wav")]);
    if (seq !== selecting) return;
    selectedId = narrationId = item.id;
    showTool("text");
    player.playNarration({ title: item.title, m4a, wav, play: true });
    refreshLater();
  }

  const readerOf = (id) => (index) => shelf.readFile(id, chapterFile(index));

  /** Shows the book. An idle player (empty, or paused) loads the book's resume point without playing; what plays keeps playing. */
  async function selectBook(item, seq) {
    if (item.id !== selectedId) bookView.clearStatus();
    selectedId = item.id;
    showTool("books");
    refreshLater();
    if (player.current()?.id === item.id || player.playing()) return;
    const fresh = await shelf.get(item.id);
    const point = fresh && resumePoint(fresh);
    const cover = point && (await coverOf(fresh));
    if (!point || seq !== selecting || player.playing()) return;
    await player.playBook({ item: fresh, ...point, readChapter: readerOf(fresh.id), cover: cover?.blob ?? null, play: false });
  }

  async function playChapter(item, chapter) {
    const cover = await coverOf(item);
    await player.playBook({ item, chapter, readChapter: readerOf(item.id), cover: cover?.blob ?? null });
  }

  /** The space check, then the queue. When the space is short, the book is paused and the message shows. */
  async function startBook(item) {
    try {
      await checkBookSpace(item);
    } catch (e) {
      if (item.state !== "paused") await shelf.update(item.id, { state: "paused" });
      refreshLater();
      throw e;
    }
    await queue.enqueueBook(item.id);
  }

  async function addFile(file) {
    showTool("books");
    bookView.clearStatus();
    try {
      const { item, supported } = await addBookFromFile({
        file, entry, voice: BOOK_VOICE, defaultLanguage: defaultLanguageFor(entry, navigator.language), deps: { shelf, importBook },
      });
      await select(item);
      if (supported) await startBook(item);
      else bookView.showError(new BookError("language", `${entry.id} cannot speak ${item.language}`));
    } catch (e) {
      showBookError(e);
    } finally {
      refreshLater();
    }
  }

  async function addFiles(files) {
    for (const file of files) await addFile(file);
  }

  async function retry(item, chapter) {
    await shelf.updateChapter(item.id, chapter, { state: "waiting" });
    await queue.enqueueBook(item.id);
  }

  /** A new voice or language for a book without work done: it starts again (a book with work asks first, next stage). */
  async function change(item, { voice, language }) {
    const fresh = await shelf.get(item.id);
    if (!fresh || hasWork(fresh)) return refreshLater();
    const bookEntry = entryFor(fresh.modelId);
    const counts = chunkCounts({ chapters: await shelf.readBookText(fresh.id), entry: bookEntry, language });
    try {
      await checkBookSpace(fresh);
    } catch (e) {
      refreshLater();
      throw e;
    }
    bookView.clearStatus();
    await queue.restart(fresh.id, () => shelf.resetBook(fresh.id, { voice, language, chunkCounts: counts }));
  }

  async function download(item) {
    const chapters = await Promise.all(item.chapters.map(async (c, i) => ({ title: c.title, file: await readerOf(item.id)(i) })));
    const cover = await coverOf(item);
    const m4b = await makeM4b({
      chapters,
      title: item.title,
      author: item.author ?? "",
      cover: cover && { type: item.cover === "cover.png" ? "image/png" : "image/jpeg", blob: cover.blob },
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(m4b);
    link.download = `${item.title}.m4b`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_URL_MS);
  }

  async function removeBook(item) {
    if (!confirm("Remove this book and its audio?")) return refreshLater();
    // The bar empties first, so no position of this book is saved afterwards.
    if (player.current()?.id === item.id) player.clear();
    if (item.id === selectedId) {
      selecting++;
      selectedId = null;
    }
    try {
      await queue.remove(item.id);
    } finally {
      live.delete(item.id);
      dropCover(item.id);
      refreshLater();
    }
  }

  async function remove(item) {
    try {
      if (item.id === narrationId && player.current()?.kind === "narration") player.clear();
      if (item.id === selectedId) {
        selecting++;
        selectedId = null;
      }
      await shelf.remove(item.id);
    } finally {
      refreshLater();
    }
  }

  // A book file: dropped on the drop zone, or chosen with the button.
  const drop = $("drop");
  const fileInput = $("book-file");
  $("choose-book").onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const files = [...fileInput.files];
    fileInput.value = "";
    addFiles(files).catch(showBookError);
  };
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("over");
    addFiles([...event.dataTransfer.files]).catch(showBookError);
  });

  await refreshShelf();
  $("loading").remove();
  $("app").hidden = false;
}
