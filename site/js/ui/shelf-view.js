// The shelf: the books, the narrations and the storage line.
import { bookPercent } from "../jobs/convert-book.js";

import { coverElement } from "./cover.js";
import { languageName } from "./language-names.js";
import { megabytes } from "./bytes.js";
import { replaceKeepingFocus } from "./keep-focus.js";

export { languageName };

/** @param {number} seconds @returns {string} for example "1 min 40 s" */
export function formatLength(seconds) {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** @param {number} bytes */
const formatBytes = (bytes) =>
  bytes < 1024 ** 3 ? megabytes(bytes) : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

const readyText = (item) => ["ready", formatLength(item.seconds), languageName(item.language)].join(" · ");

/** A book's state with the percent of its last checkpoint; a narration's state. */
export function stateText(item) {
  if (item.state === "choosing") return "Choose a voice";
  if (item.state === "ready") return readyText(item);
  if (item.kind === "book" && (item.state === "converting" || item.state === "paused")) return `${item.state} · ${bookPercent(item)}%`;
  return item.state;
}

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @param {{ onSelect: (item: ShelfItem) => void, onRemove: (item: ShelfItem) => void }} handlers
 */
export function createShelfView({ onSelect, onRemove }) {
  const books = document.getElementById("books-list");
  const narrations = document.getElementById("shelf-list");
  const storage = document.getElementById("storage");

  function row(item, { selected, busy, cover }) {
    const li = document.createElement("li");
    li.className = selected ? "item selected" : "item";

    // A book shows its cover, or a cloth cover; a click on it opens the book like its title.
    if (item.kind === "book") {
      const shown = coverElement({ title: item.title, author: item.author, imageUrl: cover, size: "shelf" });
      shown.classList.add("item-cover");
      shown.onclick = () => onSelect(item);
      li.append(shown);
    }

    const title = document.createElement("button");
    title.type = "button";
    title.className = "item-title";
    title.dataset.id = `open:${item.id}`;
    title.textContent = item.title;
    // A book opens in every state; a narration plays once it is ready.
    title.disabled = item.kind !== "book" && item.state !== "ready";
    if (selected) title.setAttribute("aria-current", "true");
    title.onclick = () => onSelect(item);

    const state = document.createElement("span");
    state.className = `item-state ${item.state}`;
    state.textContent = stateText(item);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.dataset.id = `remove:${item.id}`;
    remove.textContent = "Remove";
    // The narration in work belongs to the running Make; Cancel stops it.
    remove.disabled = item.kind !== "book" && busy && item.state === "converting";
    remove.onclick = () => {
      remove.disabled = true;
      onRemove(item);
    };

    li.append(title, state, remove);
    return li;
  }

  function fill(list, items, empty, state) {
    if (items.length === 0) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = empty;
      list.replaceChildren(li);
    } else {
      replaceKeepingFocus(list, items.map((item) =>
        row(item, { selected: item.id === state.selectedId, busy: state.busy, cover: state.covers.get(item.id) ?? null })));
    }
  }

  return {
    /**
     * @param {ShelfItem[]} items books and narrations, newest first
     * @param {{ selectedId: string | null, usage: number, busy: boolean, covers: Map<string, string> }} state
     *   `covers`: object URLs of the book covers by id
     */
    render(items, state) {
      fill(books, items.filter((i) => i.kind === "book"), "No books yet.", state);
      fill(narrations, items.filter((i) => i.kind === "narration"), "No narrations yet.", state);
      storage.textContent = `${formatBytes(state.usage)} used in this browser`;
    },
  };
}
