// The page: checks the browser, then connects the Text tool, the shelf and the player to the real modules.
import { findModel } from "./catalogue/catalogue.js";
import { createModelStore, ModelStoreError } from "./store/model-store.js";
import { createOpfsStorage } from "./store/opfs.js";
import { createShelf } from "./store/shelf.js";
import { runEngine } from "./engine/engine-client.js";
import { encodeM4a } from "./audio/encoder-client.js";
import { rewriteModelUrl } from "./config.js";
import { probeFeatures, checkFeatures } from "./features.js";
import { narrate, spaceNeeded, NarrationError } from "./text/narration.js";
import { renderUnsupported } from "./ui/unsupported.js";
import { createTextTool } from "./ui/text-tool.js";
import { createShelfView } from "./ui/shelf-view.js";
import { createPlayer } from "./ui/player.js";

const MODEL_ID = "supertonic-3-f16";
const MIRROR_KEY = "wasmvoice.mirror";
// One engine at a time, also across tabs; a held lock also keeps a background tab working.
const LOCK = "wasmvoice-convert";

start().catch((e) => {
  console.error(e);
  document.getElementById("loading").textContent = `The page could not start: ${e?.message ?? e}`;
});

async function start() {
  const { ok, missing } = checkFeatures(await probeFeatures());
  if (!ok) {
    renderUnsupported(document.body, missing);
    return;
  }

  const response = await fetch("/catalogue.json");
  if (!response.ok) throw new Error(`the catalogue answered ${response.status}`);
  const entry = findModel(await response.json(), MODEL_ID);
  const storage = await createOpfsStorage();
  const shelf = createShelf(storage);
  const store = createModelStore({
    storage,
    rewriteUrl: (url) => rewriteModelUrl(url, localStorage.getItem(MIRROR_KEY) === "1"),
  });
  navigator.storage.persist().catch(() => {});

  const deps = { ensureModel: (model, options) => store.ensure(model, options), runEngine, encodeM4a, shelf };
  /** @type {string | null} */
  let selectedId = null;
  let busy = false;
  /** @type {AbortController | null} */
  let work = null;
  let rendered = 0;
  let selecting = 0;

  // A function patch in the shelf's per-book chain: the converter's checkpoints in the same book stay.
  // A save after the book was removed rejects; the position is gone with the book.
  const player = createPlayer({
    onPosition: (id, position) => { shelf.update(id, () => ({ position })).catch(() => {}); },
  });
  const view = createShelfView({
    onSelect: (item) => select(item).catch((e) => tool.showError(e)),
    onRemove: (item) => remove(item).catch((e) => tool.showError(e)),
  });
  const tool = createTextTool({ entry, onMake: make, onCancel: () => work?.abort() });

  async function refreshShelf() {
    const seq = ++rendered;
    const [items, { usage }] = await Promise.all([shelf.list(), navigator.storage.estimate()]);
    if (seq === rendered) view.render(items.filter((i) => i.kind === "narration"), { selectedId, usage, busy });
  }
  const refreshLater = () => { refreshShelf().catch((e) => console.error(e)); };

  /** Throws when the free space cannot hold the model download and the narration's files. */
  async function checkSpace(text) {
    const need = spaceNeeded({ textLength: text.length, entry, modelStored: await store.isStored(entry) });
    const { quota, usage } = await navigator.storage.estimate();
    const free = quota - usage;
    if (free < need.model) throw new ModelStoreError("quota", "the free space is less than twice the model size");
    if (free < need.model + need.output) throw new NarrationError("space", "the free space cannot hold this narration");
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
      const item = await navigator.locks.request(LOCK, { signal }, async () => {
        await checkSpace(text);
        return narrate({
          text, entry, language, voice, speed: entry.referenceSpeed, deps, signal,
          onProgress: (progress) => {
            tool.showProgress(progress);
            // The item is on the shelf from the first progress event; each new phase shows its state.
            if (progress.phase !== phase) {
              phase = progress.phase;
              refreshLater();
            }
          },
        });
      });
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
    const [m4a, wav] = await Promise.all([shelf.readFile(item.id, "audio.m4a"), shelf.readFile(item.id, "audio.wav")]);
    if (seq !== selecting) return;
    selectedId = item.id;
    player.playNarration({ title: item.title, m4a, wav, play: true });
    refreshLater();
  }

  async function remove(item) {
    try {
      if (item.id === selectedId) {
        selecting++;
        selectedId = null;
        player.clear();
      }
      await shelf.remove(item.id);
    } finally {
      refreshLater();
    }
  }

  await refreshShelf();
  document.getElementById("loading").remove();
  document.getElementById("app").hidden = false;
}
