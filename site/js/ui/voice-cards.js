// The facts of a model card and the voice filters: plain functions, no DOM (the chooser draws them).
import { defaultVoice } from "../catalogue/catalogue.js";
import { conversionSeconds } from "../device/speeds.js";
import { hasVoice } from "../voices/choice.js";

/**
 * @typedef {import("../device/recommend.js").Row} Row
 * @typedef {import("../voices/choice.js").Choice} Choice
 * @typedef {import("../voices/choice.js").OwnVoice} OwnVoice
 */

export const MAX_CHIPS = 10;
export const QUALITY_DOTS = 4;

/** @param {Row} row */
export const speedText = ({ speed, kind }) => (kind === "unknown" ? "speed unknown" : `${Number(speed.toFixed(1))}x real time (${kind})`);

/** @param {Row} row @returns {"fast" | "slow" | "unknown"} */
export const speedTone = ({ kind, fastEnough }) => (kind === "unknown" ? "unknown" : fastEnough ? "fast" : "slow");

/** The languages of the model over all its entries: PocketTTS has one entry for each language. */
export function languagesText(catalogue, entry) {
  const n = new Set(catalogue.models.filter((m) => m.family === entry.family).flatMap((m) => Object.keys(m.languages))).size;
  return `${n} ${n === 1 ? "language" : "languages"}`;
}

export const voicesText = (n) => `${n} ${n === 1 ? "voice" : "voices"}`;
export const qualityLabel = (q) => `Quality ${q} of ${QUALITY_DOTS}`;

/** @param {number} seconds @returns {string} "About 2 h 5 min for this book"; under an hour "About 40 min for this book" */
export function bookTime(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return `About ${hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`} for this book`;
}

/** The book time on the recommended card, when no model is fast enough; else null. */
export function bookTimeFor({ rows, row, recommendedId, textLength, language }) {
  const slow = Number.isFinite(textLength) && !rows.some((r) => r.fastEnough);
  if (!slow || row.entry.id !== recommendedId) return null;
  return bookTime(conversionSeconds({ textLength, speed: row.speed, language }));
}

/** The gender and accents a label carries in a trailing "(...)": "Heart (US, female)". */
export function voiceTraits(label) {
  const parts = /\(([^()]*)\)\s*$/.exec(label)?.[1].split(",").map((p) => p.trim()).filter(Boolean) ?? [];
  let gender = null;
  const accents = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "female" || lower === "male") gender = lower;
    else accents.push(part);
  }
  return { gender, accents };
}

/** @param {{ id: string, label: string }[]} voices @returns {{ id: string, label: string }[]} */
export function voiceFilters(voices) {
  if (voices.length <= MAX_CHIPS) return [];
  const traits = voices.map((v) => voiceTraits(v.label));
  const accents = [...new Set(traits.flatMap((t) => t.accents))];
  const genders = ["female", "male"].filter((g) => traits.some((t) => t.gender === g));
  if (genders.length === 0 && accents.length === 0) return [];
  return [
    { id: "all", label: `All ${voices.length}` },
    ...genders.map((g) => ({ id: g, label: g[0].toUpperCase() + g.slice(1) })),
    ...accents.map((a) => ({ id: `accent:${a}`, label: a })),
  ];
}

export function filterVoices(voices, filterId) {
  if (filterId === "female" || filterId === "male") return voices.filter((v) => voiceTraits(v.label).gender === filterId);
  if (filterId.startsWith("accent:")) return voices.filter((v) => voiceTraits(v.label).accents.includes(filterId.slice(7)));
  return voices;
}

/** The chips to draw: ten, then "N more"; the chosen voice is never behind it. */
export function shownVoices(voices, { expanded, chosenId }) {
  const all = expanded || voices.length <= MAX_CHIPS || voices.findIndex((v) => v.id === chosenId) >= MAX_CHIPS;
  return all ? { shown: voices, more: 0 } : { shown: voices.slice(0, MAX_CHIPS), more: voices.length - MAX_CHIPS };
}

/**
 * The choice after the models are drawn: the current model keeps its voice when it has it (else its default voice);
 * a model that is gone gives the recommended row (else the first) with its default voice.
 * @param {{ rows: Row[], recommendedId: string | null, current: Choice | null, language: string, ownVoices: OwnVoice[] }} input
 * @returns {Choice | null}
 */
export function drawnChoice({ rows, recommendedId, current, language, ownVoices }) {
  if (rows.length === 0) return null;
  const kept = current && rows.find((r) => r.entry.id === current.modelId);
  if (kept) return { modelId: current.modelId, voice: voiceForModel({ entry: kept.entry, language, remembered: current.voice, ownVoices }) };
  const { entry } = rows.find((r) => r.entry.id === recommendedId) ?? rows[0];
  return { modelId: entry.id, voice: defaultVoice(entry, language) };
}

/** The remembered voice when the model has it, else the model's default voice. */
export const voiceForModel = ({ entry, language, remembered, ownVoices }) =>
  hasVoice(entry, language, remembered, ownVoices) ? remembered : defaultVoice(entry, language);
