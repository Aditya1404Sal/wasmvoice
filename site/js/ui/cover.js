// Book covers: the cover image of the book, or a cloth cover made from the title.

/** @typedef {{ cloth: string, ink: string, rule: string }} Cloth */

/** Cloth colours with the title colour (4.5:1 or more on the cloth) and the colour of the thin rule. */
export const CLOTHS = [
  { cloth: "#6E2F2A", ink: "#EFDDB2", rule: "#C9B27E" }, // oxblood
  { cloth: "#2E4756", ink: "#E6E1D3", rule: "#9FB0BA" }, // navy
  { cloth: "#34503F", ink: "#ECE3C8", rule: "#B3BE9C" }, // forest
  { cloth: "#4E2F48", ink: "#F0E1EA", rule: "#B99AB0" }, // plum
  { cloth: "#7A5A1E", ink: "#F7EDD3", rule: "#D8BE7E" }, // ochre
  { cloth: "#D9CCB4", ink: "#3B2F27", rule: "#8C7A62" }, // linen
];

/** FNV-1a, 32 bits, of the UTF-8 bytes. */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash;
}

/** @param {string} title @returns {Cloth} the same cloth for the same title */
export const clothFor = (title) => CLOTHS[fnv1a(title) % CLOTHS.length];

function span(className, text) {
  const el = document.createElement("span");
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

/**
 * The cover of a book: its image, else a cloth cover with the title, a rule and the author. It is decoration:
 * the title button next to it names the book.
 * @param {{ title: string, author?: string, imageUrl?: string | null, size: "shelf" | "book" }} book
 * @returns {HTMLElement}
 */
export function coverElement({ title, author = "", imageUrl = null, size }) {
  if (imageUrl) {
    const img = document.createElement("img");
    img.className = `cover cover-${size}`;
    img.src = imageUrl;
    img.alt = "";
    return img;
  }
  const { cloth, ink, rule } = clothFor(title);
  const div = document.createElement("div");
  div.className = `cover cover-${size} cloth-cover`;
  div.setAttribute("aria-hidden", "true");
  div.style.setProperty("--cloth", cloth);
  div.style.setProperty("--cloth-ink", ink);
  div.style.setProperty("--cloth-rule", rule);
  // A file name as a title joins its words with "_" or "-": they count as separate words.
  div.style.setProperty("--cloth-chars", String(Math.max(4, ...title.split(/[\s_-]+/).map((word) => [...word].length))));
  div.append(span("cloth-title", title), span("cloth-rule"));
  if (author) div.append(span("cloth-author", author));
  return div;
}
