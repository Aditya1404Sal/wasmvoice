/** Pages in a chapter when the PDF has no outline. */
export const PAGES_PER_CHAPTER = 10;

/**
 * The text of one page: lines end after hasEOL, a hyphen between lower-case letters at a line end is removed.
 * @param {{ str: string, hasEOL?: boolean }[]} items
 * @returns {string}
 */
export function joinPageText(items) {
  const raw = items.map((i) => i.str + (i.hasEOL ? "\n" : "")).join("");
  return raw
    .replace(/([a-z])-\n(?=[a-z])/g, "$1")
    .replace(/ {2,}/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}

/**
 * Chapters from the outline's top-level items (each runs to the page before the next), else from every 10 pages.
 * @param {{ pageTexts: string[], outline: { title: string, pageIndex: number }[] | null }} pdf
 * @returns {{ title: string, text: string }[]}
 */
export function pdfChapters({ pageTexts, outline }) {
  const spans = [];
  const items = (outline ?? []).filter((i) => i.pageIndex >= 0 && i.pageIndex < pageTexts.length);
  if (items.length) {
    const sorted = [...items].sort((a, b) => a.pageIndex - b.pageIndex);
    const unique = sorted.filter((item, i) => i === 0 || item.pageIndex !== sorted[i - 1].pageIndex);
    unique.forEach((item, i) => spans.push({ title: item.title, from: i === 0 ? 0 : item.pageIndex, to: unique[i + 1]?.pageIndex ?? pageTexts.length }));
  } else {
    for (let from = 0; from < pageTexts.length; from += PAGES_PER_CHAPTER) {
      const to = Math.min(from + PAGES_PER_CHAPTER, pageTexts.length);
      spans.push({ title: `Pages ${from + 1}–${to}`, from, to });
    }
  }
  return spans
    .map(({ title, from, to }) => ({ title, text: pageTexts.slice(from, to).filter(Boolean).join("\n\n") }))
    .filter((c) => c.text.trim());
}
