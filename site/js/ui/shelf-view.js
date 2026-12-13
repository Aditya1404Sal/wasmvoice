// The shelf: the list of narrations and the storage line.
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

/** @param {number} seconds @returns {string} for example "1 min 40 s" */
function formatLength(seconds) {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** @param {number} bytes */
const formatBytes = (bytes) =>
  bytes < 1024 ** 3 ? `${Math.round(bytes / 1048576)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @param {{ onSelect: (item: ShelfItem) => void, onRemove: (item: ShelfItem) => void }} handlers
 */
export function createShelfView({ onSelect, onRemove }) {
  const list = document.getElementById("shelf-list");
  const storage = document.getElementById("storage");

  function row(item, { selected, busy }) {
    const li = document.createElement("li");
    li.className = selected ? "item selected" : "item";

    const title = document.createElement("button");
    title.type = "button";
    title.className = "item-title";
    title.textContent = item.title;
    title.disabled = item.state !== "ready";
    if (selected) title.setAttribute("aria-current", "true");
    title.onclick = () => onSelect(item);

    const state = document.createElement("span");
    state.className = `item-state ${item.state}`;
    state.textContent = item.state === "ready"
      ? ["ready", formatLength(item.seconds), languageNames.of(item.language)].join(" · ")
      : item.state;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.textContent = "Remove";
    // The item in work belongs to the running narration; Cancel stops it.
    remove.disabled = busy && item.state === "converting";
    remove.onclick = () => {
      remove.disabled = true;
      onRemove(item);
    };

    li.append(title, state, remove);
    return li;
  }

  return {
    /**
     * @param {ShelfItem[]} items
     * @param {{ selectedId: string | null, usage: number, busy: boolean }} state
     */
    render(items, { selectedId, usage, busy }) {
      if (items.length === 0) {
        const empty = document.createElement("li");
        empty.className = "muted";
        empty.textContent = "No narrations yet.";
        list.replaceChildren(empty);
      } else {
        list.replaceChildren(...items.map((item) => row(item, { selected: item.id === selectedId, busy })));
      }
      storage.textContent = `${formatBytes(usage)} used in this browser`;
    },
  };
}
