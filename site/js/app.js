// The page: checks the browser, then connects the Text tool, the shelf, the job queue, the player, the Audiobooks
// tool (ui/books-tool.js) and the Transcribe tool (ui/transcribe-tool.js) to the real modules.
import { useCatalogueNames } from "./ui/language-names.js";
import { findModel, totalBytes } from "./catalogue/catalogue.js";
import { createModelStore, ModelStoreError } from "./store/model-store.js";
import { createOpfsStorage } from "./store/opfs.js";
import { createShelf, ItemGoneError } from "./store/shelf.js";
import { runEngine, runEngineSingle } from "./engine/engine-client.js";
import { encodeM4a, openSegmentEncoder, joinSegments } from "./audio/encoder-client.js";
import { rewriteModelUrl } from "./config.js";
import { probeFeatures, checkFeatures } from "./features.js";
import { narrate, makeSample, checkText, spaceNeeded, throwIfAborted, NarrationError } from "./text/narration.js";
import { convertBook } from "./jobs/convert-book.js";
import { transcribeItem } from "./jobs/transcribe.js";
import { decodeFile } from "./transcribe/decode-client.js";
import { createJobQueue } from "./jobs/queue.js";
import { createWakeLock } from "./device/wake-lock.js";
import { renderUnsupported } from "./ui/unsupported.js";
import { createTextTool } from "./ui/text-tool.js";
import { createShelfView } from "./ui/shelf-view.js";
import { createBooksTool } from "./ui/books-tool.js";
import { createManageView } from "./ui/manage-view.js";
import { createTranscribeTool } from "./ui/transcribe-tool.js";
import { createPlayer } from "./ui/player.js";
import { createIntro } from "./ui/intro.js";
import { createWelcome } from "./ui/welcome.js";
import { createVoicePane } from "./ui/voice-pane.js";
import { createVoiceChooser } from "./ui/voice-chooser.js";
import { createOwnVoiceForm } from "./ui/own-voice-form.js";
import { loadClips } from "./voices/clips.js";
import { deviceClass } from "./features.js";
import { currentDeviceKey } from "./device/device-result.js";
import { createSpeedStore, speedOf } from "./device/speeds.js";
import { recommend } from "./device/recommend.js";
import { createVoiceStore } from "./voices/voice-store.js";

/** A book in a language that no model on this device speaks gets this model, paused, until its language changes. */
const BOOK_FALLBACK = { modelId: "supertonic-3-f16", voice: "M1" };
const MIRROR_KEY = "wasmvoice.mirror";
// One engine at a time, also across tabs; a held lock also keeps a background tab working.
const LOCK = "wasmvoice-convert";
const WAITING = "Waiting: a book is converting. Your text goes next.";

const $ = (id) => document.getElementById(id);
/** True while a job holds the engine lock: a device test, or work in another tab. */
const lockHeld = async () => (await navigator.locks.query()).held?.some((lock) => lock.name === LOCK) ?? false;

start().catch((e) => {
  console.error(e);
  $("loading").textContent = `The page could not start: ${e?.message ?? e}`;
});

/** The measured speeds under the device key; the intro (ui/intro.js) sets `score`, from the stored result or the GPU test. */
async function createSpeeds() {
  const key = await currentDeviceKey();
  const store = createSpeedStore(localStorage, key);
  return {
    key,
    /** @type {number | null} */
    score: null,
    measured: () => store.get(),
    record: (modelId, measure) => store.record(modelId, measure),
    speedOf(model) {
      return speedOf(model, { score: this.score, measured: store.get() });
    },
  };
}

async function start() {
  const { ok, missing } = checkFeatures(await probeFeatures());
  if (!ok) {
    renderUnsupported(document.body, missing);
    return;
  }

  const response = await fetch("/catalogue.json");
  if (!response.ok) throw new Error(`the catalogue answered ${response.status}`);
  const catalogue = await response.json();
  useCatalogueNames(catalogue);
  const entryFor = (id) => findModel(catalogue, id);
  const storage = await createOpfsStorage();
  const shelf = createShelf(storage);
  // Files that a crash left outside any shelf item still count in the storage line.
  shelf.removeLost().catch((e) => console.error(e));
  const store = createModelStore({
    storage,
    rewriteUrl: (url) => rewriteModelUrl(url, localStorage.getItem(MIRROR_KEY) === "1"),
  });
  navigator.storage.persist().catch(() => {});

  const ensureModel = (model, options) => store.ensure(model, options);
  // The person's own voices (voices/ in OPFS): voices described in words.
  const voiceStore = createVoiceStore({ storage });
  /** @type {import("./voices/choice.js").OwnVoice[]} the store's list, read at start and after a change */
  let ownVoices = await voiceStore.list().catch((e) => {
    console.error(e);
    return [];
  });
  const deps = { ensureModel, runEngine, encodeM4a, shelf, voiceStore };
  // The speeds of this device; until the score is known every speed is the reference speed.
  const speeds = await createSpeeds();
  const clips = await loadClips();
  createWelcome({ storage: localStorage, root: $("book-empty"), panel: $("welcome"), close: $("welcome-close") });
  const intro = createIntro({
    catalogue, deviceClass: deviceClass(), device: speeds, storage: localStorage,
    jobRuns: () => queue.converting() !== null || work !== null,
    runExclusive: (fn) => navigator.locks.request(LOCK, fn), lockHeld,
  });
  /** The models for a purpose and a language, with the speeds of this device as they are now. */
  const recommendFor = ({ purpose, language }) =>
    recommend(catalogue, { purpose, language, deviceClass: deviceClass(), score: speeds.score, measured: speeds.measured() });
  const bookDeps = {
    shelf, entryFor, ensureModel, runEngine, openSegmentEncoder, joinSegments, voiceStore,
    speedFor: (model) => speeds.speedOf(model).speed,
    recordSpeed: (modelId, measure) => { speeds.record(modelId, measure); intro.showLine(); },
  };
  const transcribeDeps = {
    shelf, storage, decodeFile, runEngineSingle,
    ensureModels: (options) => ensureTranscribeModels(options),
    sourceBlob: (item) => transcribe.sourceBlob(item),
  };

  /**
   * The files of one transcript run: Whisper, and the separation model with `separate`, from the model store (their
   * progress counted as one download); without it the site's own voice detector files.
   * @returns {Promise<import("./jobs/transcribe.js").TranscribeModels>}
   */
  async function ensureTranscribeModels({ separate, signal, onProgress }) {
    const { whisper, separate: separation, vad } = catalogue.transcribe;
    const entries = separate ? [whisper, separation] : [whisper];
    const all = entries.reduce((sum, entry) => sum + totalBytes(entry), 0);
    let before = 0;
    const ensured = [];
    for (const entry of entries) {
      ensured.push(await store.ensure(entry, {
        signal,
        onProgress: (p) => onProgress?.({ loadedBytes: before + p.entryLoadedBytes, totalBytes: all }),
      }));
      before += totalBytes(entry);
    }
    const siteFile = async (file) => {
      const response = await fetch(rewriteModelUrl(file.url, false), { signal });
      if (!response.ok) throw new Error(`${file.url} answered ${response.status}`);
      return { mount: file.mount, blob: await response.blob() };
    };
    return { asr: ensured[0], sep: ensured[1] ?? [], vad: separate ? [] : await Promise.all(vad.files.map(siteFile)) };
  }

  /** The selected book or narration; a newer `seq` makes an older selection that still reads come to nothing. */
  const selection = { id: null, seq: 0 };
  /** @type {string | null} the narration in the player */
  let narrationId = null;
  let busy = false;
  /** @type {AbortController | null} */
  let work = null;
  /** @type {string | null} the voice of the short job in `work` (a narration or a sample) */
  let workVoice = null;
  /** True while a text narration works; a voice sample does not count. */
  let narrating = false;
  /** @type {Promise<void>} settles when the sample job in `work` has ended */
  let sampleEnded = Promise.resolve();
  let rendered = 0;

  const wakeLock = createWakeLock();
  const queue = createJobQueue({
    shelf,
    convertBook: (id, options) => convertBook({ id, deps: bookDeps, ...options }),
    convertTranscript: (id, options) => transcribeItem({ id, deps: transcribeDeps, ...options }),
    runExclusive: (fn) => navigator.locks.request(LOCK, fn),
    onChange: (change) => {
      (transcribe.owns(change.id) ? transcribe : books).onQueueChange(change);
      intro.refresh();
      wakeLock.setConverting(queue.converting() !== null);
    },
  });

  // A function patch in the shelf's per-book chain: the converter's checkpoints in the same book stay.
  // A save after the book was removed rejects; the position is gone with the book. Any other failure is logged.
  const player = createPlayer({
    onPosition: (id, position) => {
      shelf.update(id, () => ({ position })).catch((e) => { if (!(e instanceof ItemGoneError)) console.error(e); });
    },
  });
  const view = createShelfView({
    onSelect: (item) => select(item).catch((e) => showError(item, e)),
    onRemove: (item) => removeItem(item).catch((e) => showError(item, e)),
  });
  /** A book and a transcript stop their work first and ask; a narration goes at once. */
  const removeItem = (item) => (item.kind === "book" ? books.remove(item) : item.kind === "transcript" ? transcribe.remove(item) : remove(item));

  // The tools: Audiobooks (the page opens on it), Text and Transcribe. Manage, Choose a voice and Describe a voice take
  // their place while open.
  const tabs = { books: $("tab-books"), text: $("tab-text"), transcribe: $("tab-transcribe") };
  const panes = { books: $("books-pane"), text: $("text-pane"), transcribe: $("transcribe-pane") };
  let current = "books";
  /** The Text tab's clip and sample stop when the tab hides. */
  const stopText = () => {
    textChooser.stopClip();
    tool.stopSample();
  };
  /** Hides both tools; no tab is the current one while Manage, Choose a voice or Describe a voice is open. */
  const hideTools = () => {
    stopText();
    for (const key of Object.keys(panes)) {
      panes[key].hidden = true;
      tabs[key].classList.remove("on");
      tabs[key].removeAttribute("aria-current");
    }
  };
  // "Describe a voice": one form for the voice pane and the Text tab.
  const ownVoiceForm = createOwnVoiceForm({ save: saveVoice });
  // body.pane-open: on a phone the mini player hides while the voice pane is open. A sample pauses the player;
  // Play resumes it.
  const voicePane = createVoicePane({
    catalogue, store, recommendFor, clips, ownVoices: () => ownVoices, form: ownVoiceForm, narrationRuns: () => narrating,
    onSample: () => player.pause(),
    onOpen: () => { manage.hide(); hideTools(); document.body.classList.add("pane-open"); },
    onClose: () => showTool(current),
  });
  const hideVoicePane = () => {
    voicePane.hide();
    document.body.classList.remove("pane-open");
  };

  // A clip of the Text tab pauses the player and stops a sample of the Text tab.
  const textChooser = createVoiceChooser({
    root: $("text-voices"), audio: $("text-voice-audio"), catalogue, store, recommendFor, clips, ownVoices: () => ownVoices,
    onSample: () => {
      player.pause();
      tool.stopSample();
    },
  });
  const tool = createTextTool({
    catalogue, storage: localStorage, ownVoices: () => ownVoices, recommendFor, chooser: textChooser, openDescribe, listen,
    onSample: () => player.pause(), onMake: make, onCancel: () => work?.abort(),
  });
  const books = createBooksTool({
    entryFor, catalogue, storage: localStorage, recommendFor, openVoicePane: voicePane.openVoicePane, closeVoicePane: voicePane.closeFor,
    fallback: BOOK_FALLBACK, shelf, store, queue, player, selection, checkSpace, showTool, refreshLater, ownVoices: () => ownVoices,
    listen, wakeLock,
  });

  const transcribe = createTranscribeTool({
    catalogue, shelf, store, queue, selection, storage: localStorage, checkSpace, showTool, refreshLater, wakeLock,
  });

  const showError = (item, error) =>
    (item.kind === "book" ? books : item.kind === "transcript" ? transcribe : tool).showError(error);

  /** Shows a tool; body.tool-books, body.tool-text or body.tool-transcribe picks where a phone puts the shelf. */
  function showTool(name) {
    current = name;
    manage.hide();
    hideVoicePane();
    for (const key of Object.keys(tabs)) {
      document.body.classList.toggle(`tool-${key}`, key === name);
      tabs[key].classList.toggle("on", key === name);
      if (key === name) tabs[key].setAttribute("aria-current", "page");
      else tabs[key].removeAttribute("aria-current");
      panes[key].hidden = key !== name;
    }
    // The Text tab's cards show the speeds and stored models as they are now.
    if (name === "text") tool.refresh();
    else stopText();
  }

  /** "Describe a voice" from the Text tab, in place of the tab; Save or Cancel shows the tab again. */
  function openDescribe(onDone) {
    hideTools();
    ownVoiceForm.open({
      onDone: (voice) => {
        showTool("text");
        onDone(voice);
      },
    });
  }
  tabs.books.onclick = () => showTool("books");
  tabs.text.onclick = () => showTool("text");
  tabs.transcribe.onclick = () => showTool("transcribe");

  const manage = createManageView({
    shelf, storage, store, catalogue,
    jobRuns: () => queue.converting() !== null || work !== null,
    voices: voiceStore, removeVoice,
    jobVoices: (items) => [items.find((i) => i.id === queue.converting())?.voice ?? null, workVoice],
    removeItem,
    onOpen: () => { hideVoicePane(); hideTools(); },
    onClose: () => showTool(current),
    refreshLater,
  });

  /** Draws the shelf and the selected book from storage, and gives the player the new chapter states. */
  async function refreshShelf() {
    const seq = ++rendered;
    const [items, { usage }] = await Promise.all([shelf.list(), navigator.storage.estimate()]);
    const bookItems = items.filter((i) => i.kind === "book");
    const covers = await books.coverUrls(bookItems);
    if (seq !== rendered) return;
    for (const item of bookItems) player.update(item);
    view.render(items, { selectedId: selection.id, usage, busy, covers });
    books.show(bookItems.find((i) => i.id === selection.id) ?? null, covers);
    transcribe.show(items.filter((i) => i.kind === "transcript"));
    manage.refresh();
  }
  function refreshLater() {
    refreshShelf().catch((e) => console.error(e));
  }

  /** "Describe a voice": the voice store saves the description; the lists show the new voice. */
  async function saveVoice(input) {
    const voice = await voiceStore.add(input);
    // The voice is saved: a list that cannot be read now keeps the known voices and adds this one.
    await refreshVoices(() => [voice, ...ownVoices]);
    return voice;
  }

  /**
   * Reads the voice list again; the Text tool, the shelf and the book view follow it.
   * @param {() => typeof ownVoices} [fallback] the list to use when the store cannot be read; without it the error throws
   */
  async function refreshVoices(fallback) {
    try {
      ownVoices = await voiceStore.list();
    } catch (e) {
      if (!fallback) throw e;
      console.error(e);
      ownVoices = fallback();
    }
    tool.voicesChanged();
    refreshLater();
  }

  /** Manage's Remove for a voice: asks first; books that use it then say it is gone. */
  async function removeVoice(voice) {
    if (!confirm(`Remove the voice "${voice.name}"? Books that use it can choose another voice.`)) return;
    await voiceStore.remove(voice.id);
    await refreshVoices();
  }

  /** Throws when the free space cannot hold the model download, or the model and the output (then `short`). */
  async function checkSpace(need, short) {
    const { quota, usage } = await navigator.storage.estimate();
    const free = quota - usage;
    if (free < need.model) throw new ModelStoreError("quota", "the free space is less than twice the model size");
    if (free < need.model + need.output) throw short;
  }

  /**
   * The sample of a voice (the Text tab's Hear it, a book's Hear it read from your book): a short job like a narration,
   * with no shelf item and no file. `work` holds its controller, so the Test again button and the next job see a short
   * job at work. A stopped sample whose job still runs (the pane's or the Text tab's) holds this one until it ends.
   */
  async function listen({ entry, language, voice, text, signal, onProgress }) {
    // A narration at work gives busy; a stopped sample ends soon, so this one waits for it.
    while (work !== null && !narrating && work.signal.aborted) await sampleEnded;
    if (work !== null) throw new NarrationError("busy", "a narration is working");
    throwIfAborted(signal);
    let ended = () => {};
    sampleEnded = new Promise((resolve) => { ended = resolve; });
    busy = true;
    work = new AbortController();
    workVoice = voice;
    intro.refresh();
    const stop = () => work?.abort();
    signal.addEventListener("abort", stop);
    try {
      const need = spaceNeeded({ textLength: text.length, entry, language, voice, modelStored: await store.isStored(entry, voice) });
      await checkSpace(need, new Error("There is not enough free space for this sample."));
      // Like a narration, the sample waits for the next run boundary of a book in work.
      if (queue.converting() !== null || (await lockHeld())) onProgress({ phase: "waiting" });
      return await queue.runShort((jobSignal) => makeSample({
        text, entry, language, voice, speed: speeds.speedOf(entry).speed,
        deps, signal: jobSignal, onProgress,
      }), { signal: work.signal });
    } finally {
      signal.removeEventListener("abort", stop);
      busy = false;
      work = null;
      ended();
      workVoice = null;
      intro.refresh();
      refreshLater();
    }
  }

  /** A text narration with the Text tool's model and voice. */
  async function make({ text, entry, language, voice }) {
    if (busy) return;
    // A text error shows at once, before the space check and any wait for the engine.
    try {
      checkText({ text, entry, language });
    } catch (e) {
      tool.showError(e);
      return;
    }
    busy = true;
    narrating = true;
    work = new AbortController();
    workVoice = voice;
    intro.refresh();
    voicePane.jobsChanged();
    const { signal } = work;
    tool.setBusy(true);
    tool.showStatus("Starting.");
    let phase = null;
    try {
      const need = spaceNeeded({ textLength: text.length, entry, language, voice, modelStored: await store.isStored(entry, voice) });
      await checkSpace(need, new NarrationError("space", "the free space cannot hold this narration"));
      // A short job: it runs at the next run boundary of a book in work, inside the queue's engine lock.
      if (queue.converting() !== null || (await lockHeld())) tool.showStatus(WAITING);
      const item = await queue.runShort((jobSignal) => narrate({
        text, entry, language, voice, speed: speeds.speedOf(entry).speed, deps, signal: jobSignal,
        onMeasured: (measure) => speeds.record(entry.id, measure),
        onProgress: (progress) => {
          tool.showProgress(progress);
          // The item is on the shelf from the first speech event (after the model); each new phase shows its state.
          if (progress.phase !== phase) {
            phase = progress.phase;
            refreshLater();
          }
        },
      }), { signal });
      tool.showStatus("The narration is ready.");
      // What plays keeps playing and the tab stays; the narration waits on the shelf with its Play button.
      if (!player.playing()) await select(item);
    } catch (e) {
      if (e?.name === "AbortError") tool.showStatus("Stopped.");
      else {
        console.error(e);
        tool.showError(e);
      }
    } finally {
      busy = false;
      narrating = false;
      work = null;
      workVoice = null;
      intro.refresh();
      voicePane.jobsChanged();
      tool.setBusy(false);
      refreshLater();
      // A measured speed, a stored model: the Text tab's cards show them.
      tool.refresh();
    }
  }

  async function select(item) {
    if (item.kind === "book") return books.select(item);
    if (item.kind === "transcript") return transcribe.select(item);
    const seq = ++selection.seq;
    // The narration plays also when a book is selected while its files are read; the view follows the newest selection.
    const loaded = await player.playNarration({
      title: item.title,
      readFiles: async () => {
        const [m4a, wav] = await Promise.all([shelf.readFile(item.id, "audio.m4a"), shelf.readFile(item.id, "audio.wav")]);
        return { m4a, wav };
      },
    });
    if (loaded) narrationId = item.id;
    if (seq !== selection.seq) return;
    selection.id = item.id;
    showTool("text");
    refreshLater();
  }

  async function remove(item) {
    try {
      if (item.id === narrationId && player.current()?.kind === "narration") player.clear();
      if (item.id === selection.id) {
        selection.seq++;
        selection.id = null;
      }
      await shelf.remove(item.id);
    } finally {
      refreshLater();
    }
  }

  // After a reload, unfinished books are "paused" and unfinished narrations "failed". When another tab
  // holds the lock, that tab converts, and the states stay.
  await navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => lock && queue.recover())
    .catch((e) => console.error(e));
  await refreshShelf();
  // The Text tool started before the device score was known; with the score its recommendation can differ.
  intro.start().then(() => tool.deviceKnown()).catch((e) => console.error(e));
  $("loading").remove();
  $("app").hidden = false;
}
