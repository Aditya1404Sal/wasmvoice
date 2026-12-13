// Manage (spec 6.8): remove a book, a narration, one of the person's own voices, or the stored files of a voice model.
import { listName } from "../catalogue/catalogue.js";
import { languageName } from "./language-names.js";

const $ = (id) => document.getElementById(id);

const megabytes = (bytes) => `${Math.round(bytes / 1048576)} MB`;
const sum = (files) => files.reduce((n, f) => n + f.bytes, 0);

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @param {{
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   storage: { list: (prefix: string) => Promise<{ path: string, bytes: number }[]> },
 *   store: ReturnType<typeof import("../store/model-store.js").createModelStore>,
 *   catalogue: { models: import("../catalogue/catalogue.js").ModelEntry[] },
 *   jobRuns: () => boolean,
 *   removeItem: (item: ShelfItem) => Promise<void>,
 *   voices: ReturnType<typeof import("../voices/voice-store.js").createVoiceStore>,
 *   removeVoice: (voice: import("../voices/voice-store.js").Voice) => Promise<void>,
 *   onOpen: () => void,
 *   onClose: () => void,
 *   refreshLater: () => void,
 * }} options `jobRuns`: a book is in work or a short job runs; `removeItem` asks first where a book needs it
 */
export function createManageView({ shelf, storage, store, catalogue, jobRuns, removeItem, voices, removeVoice, onOpen, onClose, refreshLater }) {
  const pane = $("manage-pane");
  const lists = { books: $("manage-books"), narrations: $("manage-narrations"), voices: $("manage-voices"), models: $("manage-models") };
  let seq = 0;

  function row(name, bytes, label, disabled, onClick, kind) {
    const li = document.createElement("li");
    li.className = "manage-row";
    const title = document.createElement("span");
    title.className = "manage-name";
    title.textContent = name;
    const size = document.createElement("span");
    size.className = "manage-size muted";
    size.textContent = megabytes(bytes);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "manage-remove";
    button.textContent = label;
    button.disabled = disabled;
    button.onclick = () => {
      button.disabled = true;
      onClick().catch((e) => console.error(e)).finally(() => { refreshLater(); draw().catch((e) => console.error(e)); });
    };
    li.append(title);
    if (kind) {
      const kindText = document.createElement("span");
      kindText.className = "manage-kind muted";
      kindText.textContent = kind;
      li.append(kindText);
    }
    li.append(size, button);
    return li;
  }

  function fill(list, rows) {
    if (rows.length === 0) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "Nothing stored.";
      list.replaceChildren(li);
    } else list.replaceChildren(...rows);
  }

  /** Reads the sizes from storage and draws the three lists. */
  async function draw() {
    const mine = ++seq;
    const items = await shelf.list();
    const sizes = await Promise.all(items.map((item) => shelf.bytesOf(item.id)));
    const own = await voices.list();
    const ownSizes = await Promise.all(own.map((v) => voices.bytesOf(v.id)));
    const stored = await Promise.all(catalogue.models.map(async (entry) => ({ entry, files: await storage.list(`models/${entry.id}/`) })));
    if (mine !== seq) return;
    const itemRows = (kind) => items.flatMap((item, i) => item.kind !== kind ? [] : [row(
      item.title, sizes[i], "Remove",
      kind === "narration" && item.state === "converting" && jobRuns(),
      () => removeItem(item),
    )]);
    fill(lists.books, itemRows("book"));
    fill(lists.narrations, itemRows("narration"));
    fill(lists.voices, own.map((v, i) => row(
      v.name, ownSizes[i], "Remove", false, () => removeVoice(v),
      v.kind === "clip" ? "your recording" : "from a description")));
    // The engine reads the model files while a job runs.
    fill(lists.models, stored.filter((s) => s.files.length > 0).map(({ entry, files }) =>
      row(listName(catalogue, entry, languageName), sum(files), "Remove the files", jobRuns(), () => store.remove(entry))));
  }

  $("manage").onclick = () => {
    onOpen();
    pane.hidden = false;
    draw().catch((e) => console.error(e));
  };
  $("manage-close").onclick = () => onClose();

  return {
    /** Draws the lists again when the pane is open. */
    refresh() {
      if (!pane.hidden) draw().catch((e) => console.error(e));
    },
    hide() {
      pane.hidden = true;
    },
  };
}
