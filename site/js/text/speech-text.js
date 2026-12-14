// Turns marked chapter text into what the voice reads: code and tables as words.
import { primary } from "../catalogue/catalogue.js";
import { speakCodeLine, speakInlineCode } from "./speak-code.js";
import {
  LISTING_START, LISTING_END, INLINE_START, INLINE_END, TABLE_START, TABLE_END, CELL, HEADER, plainSentences,
} from "./marks.js";

const LISTING = new RegExp(`${LISTING_START}([^${LISTING_END}]*)(?:${LISTING_END}|$)`, "g");
const INLINE = new RegExp(`${INLINE_START}([^${INLINE_END}]*)(?:${INLINE_END}|$)`, "g");
const TABLE = new RegExp(`${TABLE_START}([^${TABLE_END}]*)(?:${TABLE_END}|$)`, "g");
const MARKS = /[\uE000-\uE007]/g;

const stop = (s) => (/[.!?:;,]$/.test(s) ? s : `${s}.`);

function listing(body, english) {
  const lines = body.split("\n");
  if (!english) return plainSentences(lines);
  const spoken = lines.map(speakCodeLine).filter(Boolean).map(stop);
  return spoken.length ? ["Code.", ...spoken, "End of code."].join(" ") : "";
}

function table(body, english) {
  const rows = body.split("\n");
  const header = rows[0]?.startsWith(HEADER) ? rows.shift().slice(1).split(CELL).map((h) => h.trim()) : null;
  const cellText = (c) => c.replace(INLINE, (_, code) => (english ? speakInlineCode(code) : code)).trim();
  const spoken = rows.map((row, r) => {
    const cells = row.split(CELL).map((c, i) => {
      const text = cellText(c);
      if (!text) return "";
      return stop(header?.[i] ? `${header[i]}: ${text}` : text);
    }).filter(Boolean);
    return english ? [`Row ${r + 1}.`, ...cells].join(" ") : cells.join(" ");
  });
  return english ? ["Table.", ...spoken, "End of table."].join(" ") : spoken.join(" ");
}

/**
 * @param {string} text chapter text, with markers or without
 * @param {string} language the book's language code
 * @returns {string} text for the chunker; no marker is left in it
 */
export function speechText(text, language) {
  const english = primary(language) === "en";
  return text
    .replace(TABLE, (_, body) => table(body, english))
    .replace(LISTING, (_, body) => listing(body, english))
    .replace(INLINE, (_, code) => (english ? speakInlineCode(code) : code))
    .replace(MARKS, "");
}
