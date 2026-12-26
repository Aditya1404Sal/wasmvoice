// Turns timed words into lines, and lines into text, SRT, VTT and paragraphs.

const END_MARKS = /[.?!।॥。？！]$/;
const NO_SPACE = new Set(["zh", "ja", "th", "lo", "my", "yue"]);
const PAUSE_SECONDS = 0.8;
const MAX_CHARS = 84;
const MAX_SECONDS = 7;
const MIN_CUE_SECONDS = 0.2;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const graphemes = (text) => [...segmenter.segment(text)].length;

/** Words {word,start,end} to lines {start,end,text}; `language` is the Whisper code; a gap of `pauseSeconds` ends a line. */
export function makeLines(words, language, { pauseSeconds = PAUSE_SECONDS } = {}) {
  const glue = NO_SPACE.has(language) ? "" : " ";
  const lines = [];
  let cur = null;
  const flush = () => {
    if (cur) lines.push({ start: cur.start, end: cur.end, text: cur.parts.join(glue) });
    cur = null;
  };
  for (const { word, start, end } of words) {
    if (cur) {
      const chars = cur.chars + glue.length + graphemes(word);
      if (start - cur.end >= pauseSeconds || chars > MAX_CHARS || end - cur.start > MAX_SECONDS) flush();
    }
    if (cur) {
      cur.chars += glue.length + graphemes(word);
      cur.parts.push(word);
      cur.end = end;
    } else {
      cur = { start, end, parts: [word], chars: graphemes(word) };
    }
    if (END_MARKS.test(word)) flush();
  }
  flush();
  return fixTimes(lines);
}

// Cues in order, each start < end, no overlap; short cues get 0.2 s up to the next start.
function fixTimes(lines) {
  let prevEnd = 0;
  return lines.map((line, i) => {
    const start = Math.max(line.start, prevEnd);
    let end = Math.max(line.end, start + MIN_CUE_SECONDS);
    const nextStart = i + 1 < lines.length ? lines[i + 1].start : Infinity;
    if (nextStart > start) end = Math.min(end, nextStart);
    prevEnd = end;
    return { start, end, text: line.text };
  });
}

const pad = (n, size = 2) => String(n).padStart(size, "0");

/** `0:00:04` or `1:12:05`. */
export function formatClock(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

function stamp(seconds, point) {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}${point}${pad(ms % 1000, 3)}`;
}

export function toTxt(lines) {
  return lines.map((l) => `[${formatClock(l.start)}] ${l.text}\n`).join("");
}

export function toSrt(lines) {
  return lines
    .map((l, i) => `${i + 1}\n${stamp(l.start, ",")} --> ${stamp(l.end, ",")}\n${l.text}\n\n`)
    .join("");
}

// Players drop a cue with a bare &, < or >, so the VTT escapes them; & goes first.
const escapeVtt = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function toVtt(lines) {
  return "WEBVTT\n\n" + lines.map((l) => `${stamp(l.start, ".")} --> ${stamp(l.end, ".")}\n${escapeVtt(l.text)}\n\n`).join("");
}

const PARAGRAPH_FLOOR_SECONDS = 1.5;
const PARAGRAPH_MEDIAN_TIMES = 2;
const PARAGRAPH_MAX_LINES = 8;

/** The line texts of each paragraph: one starts at a gap of max(1.5 s, 2 × the median gap), or after 8 lines. */
export function toParagraphs(lines) {
  const gaps = lines.slice(1).map((line, i) => line.start - lines[i].end);
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
  const cut = Math.max(PARAGRAPH_FLOOR_SECONDS, PARAGRAPH_MEDIAN_TIMES * median);
  const paragraphs = [];
  lines.forEach((line, i) => {
    const last = paragraphs.at(-1);
    if (!last || gaps[i - 1] >= cut || last.length >= PARAGRAPH_MAX_LINES) paragraphs.push([line.text]);
    else last.push(line.text);
  });
  return paragraphs;
}
