// Manage (spec 6.8): remove a book, a narration, a transcript, one of the person's own voices, or the stored files of a
// voice model or a Transcribe model.
import { listName } from "../catalogue/catalogue.js";
import { languageName } from "./language-names.js";
import { decimalSize } from "./bytes.js";
import { replaceKeepingFocus } from "./keep-focus.js";
import { messageFor } from "./messages.js";
import { isOwnVoice, ownVoiceId } from "../voices/voice-options.js";

const $ = (id) => document.getElementById(id);

const sum = (files) => files.reduce((n, f) => n + f.bytes, 0);
/** A voice's size: one decimal under 10 MB (a description is a few bytes), else whole MB. @param {number} bytes */
export const voiceSize = (bytes) => {
  const tenths = Math.round(bytes / 1e5);
  return tenths < 100 ? `${(tenths / 10).toFixed(1)} MB` : decimalSize(bytes);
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
 *   catalogue: { models: import("../catalogue/catalogue.js").ModelEntry[],
 *     transcribe?: { whisper: import("../catalogue/catalogue.js").ModelEntry, separate: import("../catalogue/catalogue.js").ModelEntry } },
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
  const lists = {
    books: $("manage-books"), narrations: $("manage-narrations"), transcripts: $("manage-transcripts"), voices: $("manage-voices"),
    models: $("manage-models"), transcribeModels: $("manage-transcribe-models"),
  };
  // Whisper, and the voice separation of "Music behind the voice".
  const transcribeEntries = catalogue.transcribe ? [catalogue.transcribe.whisper, catalogue.transcribe.separate] : [];
  let seq = 0;
  /** @type {Map<string, string>} the message of a removal that failed, by row id; it shows until the next click */
  const failed = new Map();

  /**
   * @param {{ id: string, name: string, sizeText: string, label: string, disabled: boolean, onClick: () => Promise<void>,
   *   kind?: string, note?: string, busy?: () => boolean }} options `id` names the row across drawings; `note`: a line
   *   under the row (why Remove is off, or what the row is); `busy`: checked again at the click, as a job can start
   *   after the drawing
   */
  function row({ id, name, sizeText, label, disabled, onClick, kind, note, busy }) {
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
    button.dataset.id = id;
    button.textContent = label;
    button.disabled = disabled;
    // One drawing afterwards: refreshLater draws the shelf, the book view and these lists.
    button.onclick = () => {
      button.disabled = true;
      failed.delete(id);
      if (busy?.()) return refreshLater();
      onClick().catch((e) => {
        console.error(e);
        failed.set(id, messageFor(e));
      }).finally(refreshLater);
    };
    li.append(title);
    if (kind) {
      const kindText = document.createElement("span");
      kindText.className = "manage-kind muted";
      kindText.textContent = kind;
      li.append(kindText);
    }
    const error = failed.get(id);
    if (error || note) {
      const noteText = document.createElement("span");
      noteText.className = error ? "manage-note error small" : "manage-note muted small";
      noteText.textContent = error ?? note;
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
    } else replaceKeepingFocus(list, rows);
  }

  /** Reads the sizes from storage and draws the lists. */
  async function draw() {
    const mine = ++seq;
    const items = await shelf.list();
    const sizes = await Promise.all(items.map((item) => shelf.bytesOf(item.id)));
    const own = await voices.list();
    const ownSizes = await Promise.all(own.map((v) => voices.bytesOf(v.id)));
    const storedOf = (entries) => Promise.all(entries.map(async (entry) => ({ entry, files: await storage.list(`models/${entry.id}/`) })));
    const [stored, transcribeStored] = await Promise.all([storedOf(catalogue.models), storedOf(transcribeEntries)]);
    if (mine !== seq) return;
    const itemRows = (kind) => items.flatMap((item, i) => item.kind !== kind ? [] : [row({
      id: `item:${item.id}`, name: item.title, sizeText: decimalSize(sizes[i]), label: "Remove",
      disabled: kind === "narration" && item.state === "converting" && jobRuns(),
      onClick: () => removeItem(item), ...(kind === "transcript" ? { kind: "Transcript" } : {}),
    })]);
    fill(lists.books, itemRows("book"));
    fill(lists.narrations, itemRows("narration"));
    fill(lists.transcripts, itemRows("transcript"));
    // The engine reads a voice's files while a job speaks with it, like the model files below.
    const speaking = new Set(jobVoices(items).filter(isOwnVoice).map(ownVoiceId));
    // No job speaks with a voice made from a recording: its Remove is always on.
    fill(lists.voices, own.map((v, i) => row({
      id: `voice:${v.id}`, name: v.name, sizeText: voiceSize(ownSizes[i]), label: "Remove", onClick: () => removeVoice(v),
      ...(v.kind === "clip"
        ? { disabled: false, note: FROM_RECORDING }
        : { disabled: speaking.has(v.id), kind: "from a description", note: speaking.has(v.id) ? IN_USE : "" }),
    })));
    // The engine reads the model files while a job runs.
    const running = jobRuns();
    const modelRows = (list, name) => list.filter((s) => s.files.length > 0).map(({ entry, files }) => row({
      id: `model:${entry.id}`, name: name(entry), sizeText: decimalSize(sum(files)),
      label: "Remove the files", disabled: running, note: running ? IN_USE : "", busy: jobRuns, onClick: () => store.remove(entry),
    }));
    fill(lists.models, modelRows(stored, (entry) => listName(catalogue, entry, languageName)));
    fill(lists.transcribeModels, modelRows(transcribeStored, (entry) => entry.name));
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
