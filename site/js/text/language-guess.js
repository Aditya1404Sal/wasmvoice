// The language of a text: from its letters, or from the browser's built-in detector when it is already on the device.
import { primary } from "../catalogue/catalogue.js";

const SAMPLE = 2000;
const MIN_CONFIDENCE = 0.6;
const SCRIPTS = {
  hangul: /\p{Script=Hangul}/u,
  kana: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
  han: /\p{Script=Han}/u,
  greek: /\p{Script=Greek}/u,
  devanagari: /\p{Script=Devanagari}/u,
  arabic: /\p{Script=Arabic}/u,
  cyrillic: /\p{Script=Cyrillic}/u,
};

/**
 * The language that one script of the first 2000 characters gives: Hangul ko, kana with Han ja, Han zh, Greek el,
 * Devanagari hi, Arabic ar, Cyrillic uk (with one of і ї є ґ) or ru. Latin and other scripts: null.
 * @param {string} text @returns {string | null}
 */
export function scriptLanguage(text) {
  const count = Object.fromEntries(Object.keys(SCRIPTS).map((name) => [name, 0]));
  let letters = 0;
  for (const ch of String(text).slice(0, SAMPLE)) {
    if (!/\p{L}/u.test(ch)) continue;
    letters++;
    for (const [name, re] of Object.entries(SCRIPTS)) {
      if (re.test(ch)) {
        count[name]++;
        break;
      }
    }
  }
  if (letters === 0) return null;
  const half = letters / 2;
  if (count.hangul > half) return "ko";
  if (count.kana + count.han > half && count.kana >= letters * 0.1) return "ja";
  if (count.han > half) return "zh";
  if (count.greek > half) return "el";
  if (count.devanagari > half) return "hi";
  if (count.arabic > half) return "ar";
  if (count.cyrillic > half) return /[іїєґІЇЄҐ]/.test(String(text).slice(0, SAMPLE)) ? "uk" : "ru";
  return null;
}

/**
 * The detector is asked only when `availability()` says "available": on "downloadable" Chrome would fetch a model
 * from Google, and nothing leaves the device but voice models (spec 6.12).
 * @param {string} text
 * @param {{ detector?: any, navigatorLanguage?: string }} options `detector` is the global LanguageDetector or undefined
 * @returns {Promise<{ language: string | null, source: "detector" | "script" | "browser" }>}
 */
export async function guessLanguage(text, { detector, navigatorLanguage } = {}) {
  const sample = String(text).slice(0, SAMPLE);
  if (detector) {
    try {
      if ((await detector.availability()) !== "available") throw new Error("not available");
      const results = await (await detector.create()).detect(sample);
      const top = results?.[0];
      if (top?.detectedLanguage && top.confidence >= MIN_CONFIDENCE && top.detectedLanguage !== "und") {
        return { language: primary(top.detectedLanguage), source: "detector" };
      }
    } catch {
      // The detector is only a help (also when it is not available): the letters decide.
    }
  }
  const script = scriptLanguage(sample);
  if (script) return { language: script, source: "script" };
  return { language: navigatorLanguage ? primary(navigatorLanguage) : null, source: "browser" };
}
