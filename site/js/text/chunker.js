/**
 * Split text into chunks of at most `maxChars` characters, cut at sentence ends.
 * One chunk is one line for the speech engine, so no chunk has a line break.
 * @param {string} text
 * @param {{ maxChars?: number, locale?: string }} [options]
 * @returns {string[]}
 */
export function splitIntoChunks(text, { maxChars = 300, locale = "en" } = {}) {
  const segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
  const chunks = [];
  for (const paragraph of text.split(/\r?\n[ \t\r\n]*\r?\n/)) {
    const flat = paragraph.replace(/\s+/g, " ").trim();
    if (!flat) continue;
    let current = "";
    const flush = () => {
      if (current.trim()) chunks.push(current.trim());
      current = "";
    };
    for (const { segment } of segmenter.segment(flat)) {
      if (segment.trim().length > maxChars) {
        flush();
        chunks.push(...cutLongSentence(segment.trim(), maxChars));
      } else if ((current + segment).trim().length > maxChars) {
        flush();
        current = segment;
      } else {
        current += segment;
      }
    }
    flush();
  }
  return chunks;
}

/** Cut at the last space before the limit, or at the limit when there is none. */
function cutLongSentence(sentence, maxChars) {
  const pieces = [];
  let rest = sentence;
  while (rest.length > maxChars) {
    let at = rest.lastIndexOf(" ", maxChars);
    if (at <= 0) {
      at = maxChars;
      // Do not split a surrogate pair.
      const last = rest.charCodeAt(at - 1);
      if (last >= 0xd800 && last <= 0xdbff) at += at > 1 ? -1 : 1;
    }
    pieces.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trimStart();
  }
  if (rest) pieces.push(rest);
  return pieces;
}
