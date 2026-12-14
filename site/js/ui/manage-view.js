// Manage (spec 6.8): remove a book, a narration, one of the person's own voices, or the stored files of a voice model.
import { listName } from "../catalogue/catalogue.js";
import { languageName } from "./language-names.js";
import { isOwnVoice, ownVoiceId } from "../voices/voice-options.js";

const $ = (id) => document.getElementById(id);

const megabytes = (bytes) => `${Math.round(bytes / 1048576)} MB`;
const sum = (files) => files.reduce((n, f) => n + f.bytes, 0);
/** A voice's size: one decimal under 10 MB (a description is a few bytes), else whole MB. @param {number} bytes */
export const voiceSize = (bytes) => {
  const tenths = Math.round(bytes / 104857.6);
  return tenths < 100 ? `${(tenths / 10).toFixed(1)} MB` : megabytes(bytes);
};
const IN_USE = "In use. You can remove it when the job is done.";
/** A voice made from a recording by an older version of the site: it is listed only to be removed. */
const FROM_RECORDING = "Made from a recording. wasmvoice no longer speaks with voices made from recordings. Remove it to free the space.";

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
 *   jobVoices: (items: ShelfItem[]) => (string | null)[],
 *   onOpen: () => void,
 *   onClose: () => void,
 *   refreshLater: () => void,
 * }} options `jobRuns`: a book is in work or a short job runs; `removeItem` asks first where a book needs it;
 *   `jobVoices`: the voices that the jobs in work speak with (the book in work is one of `items`)
 */
export function createManageView({
  shelf, storage, store, catalogue, jobRuns, removeItem, voices, removeVoice, jobVoices, onOpen, onClose, refreshLater,
}) {
  const pane = $("manage-pane");
  const lists = { books: $("manage-books"), narrations: $("manage-narrations"), voices: $("manage-voices"), models: $("manage-models") };
  let seq = 0;

  /** @param {string} sizeText @param {string} [kind] @param {string} [note] a line under the row: why Remove is off, or what the row is */
  function row(name, sizeText, label, disabled, onClick, kind, note) {
    const li = document.createElement("li");
    li.className = "manage-row";
    const title = document.createElement("span");
    title.className = "manage-name";
    title.textContent = name;
    const size = document.createElement("span");
    size.className = "manage-size muted";
    size.textContent = sizeText;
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
    if (note) {
      const noteText = document.createElement("span");
      noteText.className = "manage-note muted small";
      noteText.textContent = note;
      li.append(noteText);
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
      item.title, megabytes(sizes[i]), "Remove",
      kind === "narration" && item.state === "converting" && jobRuns(),
      () => removeItem(item),
    )]);
    fill(lists.books, itemRows("book"));
    fill(lists.narrations, itemRows("narration"));
    // The engine reads a voice's files while a job speaks with it, like the model files below.
    const speaking = new Set(jobVoices(items).filter(isOwnVoice).map(ownVoiceId));
    // No job speaks with a voice made from a recording: its Remove is always on.
    fill(lists.voices, own.map((v, i) => v.kind === "clip"
      ? row(v.name, voiceSize(ownSizes[i]), "Remove", false, () => removeVoice(v), undefined, FROM_RECORDING)
      : row(v.name, voiceSize(ownSizes[i]), "Remove", speaking.has(v.id), () => removeVoice(v),
        "from a description", speaking.has(v.id) ? IN_USE : "")));
    // The engine reads the model files while a job runs.
    fill(lists.models, stored.filter((s) => s.files.length > 0).map(({ entry, files }) =>
      row(listName(catalogue, entry, languageName), megabytes(sum(files)), "Remove the files", jobRuns(), () => store.remove(entry))));
  }

  const open = () => {
    onOpen();
    pane.hidden = false;
    draw().catch((e) => console.error(e));
  };
  // Manage on the shelf, and in the footer line on a phone.
  for (const id of ["manage", "manage-phone"]) $(id).onclick = open;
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
