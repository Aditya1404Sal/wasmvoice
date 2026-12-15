/** Pages in a chapter when the PDF has no outline. */
export const PAGES_PER_CHAPTER = 10;

/** The page indexes in range, sorted, one item for each page (the first title of a page stays). */
function usable(items, pageCount) {
  const sorted = (items ?? []).filter((i) => i.pageIndex >= 0 && i.pageIndex < pageCount).sort((a, b) => a.pageIndex - b.pageIndex);
  return sorted.filter((item, i) => i === 0 || item.pageIndex !== sorted[i - 1].pageIndex);
}

/**
 * Chapters from the outline's top level (each runs to the page before the next); a top level of one page goes one
 * level down; else from every 10 pages.
 * @param {{ pageTexts: string[], outline: { title: string, pageIndex: number, children?: { title: string, pageIndex: number }[] }[] | null }} pdf
 * @returns {{ title: string, text: string }[]}
 */
export function pdfChapters({ pageTexts, outline }) {
  const spans = [];
  const top = usable(outline, pageTexts.length);
  const level = top.length >= 2 ? top : usable((outline ?? []).flatMap((i) => i.children ?? []), pageTexts.length);
  if (level.length >= 2) {
    level.forEach((item, i) => spans.push({ title: item.title, from: i === 0 ? 0 : item.pageIndex, to: level[i + 1]?.pageIndex ?? pageTexts.length }));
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
