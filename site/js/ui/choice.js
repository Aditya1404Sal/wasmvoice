// The person's model and voice for each purpose, and the model a text or a book starts with.
import { defaultVoice, modelsFor, voicesFor } from "../catalogue/catalogue.js";
import { voiceOptions } from "../voices/voice-options.js";

const ITEM = "wasmvoice.choice";

/**
 * @typedef {{ modelId: string, voice: string }} Choice
 * @typedef {{ id: string, name: string, kind: "clip" | "description" }} OwnVoice a voice of the voice store; a "clip" voice
 *   (made from a recording by an older version) is never offered
 */

/**
 * True when the entry offers the voice for the language: a built-in voice, or a person's own voice that it can use.
 * @param {import("../catalogue/catalogue.js").ModelEntry} entry @param {string} language @param {string} voiceId
 * @param {OwnVoice[]} [ownVoices]
 */
export function hasVoice(entry, language, voiceId, ownVoices = []) {
  const { builtIn, own } = voiceOptions(entry, language, ownVoices);
  return builtIn.some((v) => v.id === voiceId) || own.some((v) => v.id === voiceId);
}

/** @returns {Record<string, unknown>} the stored choices; damaged or unreadable: none */
function readAll(storage) {
  try {
    const stored = JSON.parse(storage.getItem(ITEM));
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch {
    return {};
  }
}

/**
 * @param {{ getItem: (name: string) => string | null }} storage localStorage
 * @param {"book" | "text"} purpose
 * @returns {Choice | null} null when nothing is stored, the value is damaged or the storage throws
 */
export function loadChoice(storage, purpose) {
  const choice = readAll(storage)[purpose];
  return typeof choice?.modelId === "string" && typeof choice.voice === "string"
    ? { modelId: choice.modelId, voice: choice.voice }
    : null;
}

/**
 * A storage that throws changes nothing; the caller keeps the choice for this visit.
 * @param {{ getItem: (name: string) => string | null, setItem: (name: string, value: string) => void }} storage localStorage
 * @param {"book" | "text"} purpose
 * @param {Choice} choice
 */
export function saveChoice(storage, purpose, { modelId, voice }) {
  try {
    storage.setItem(ITEM, JSON.stringify({ ...readAll(storage), [purpose]: { modelId, voice } }));
  } catch { /* kept in memory by the caller */ }
}

/**
 * The stored choice when its model speaks the language on this device class (with its voice, else the model's
 * default voice for the language); otherwise the recommended model with its default voice.
 * @param {{ models: import("../catalogue/catalogue.js").ModelEntry[] }} catalogue
 * @param {{ purpose: "book" | "text", language: string, deviceClass: "computer" | "phone", choice: Choice | null,
 *   recommendation: { recommendedId: string | null }, ownVoices?: OwnVoice[] }} options `recommendation` is recommend()
 *   for the same purpose and language; an own voice of the choice is kept while `ownVoices` has it
 * @returns {Choice | null} null when no model speaks the language
 */
export function pickModel(catalogue, { language, deviceClass, choice, recommendation, ownVoices = [] }) {
  // A model with no voice for the language cannot speak it (defaultVoice needs one).
  const usable = modelsFor(catalogue, { language, deviceClass }).filter((m) => voicesFor(m, language).length > 0);
  const chosen = choice && usable.find((m) => m.id === choice.modelId);
  if (chosen) {
    const kept = hasVoice(chosen, language, choice.voice, ownVoices);
    return { modelId: chosen.id, voice: kept ? choice.voice : defaultVoice(chosen, language) };
  }
  const recommended = usable.find((m) => m.id === recommendation?.recommendedId);
  return recommended ? { modelId: recommended.id, voice: defaultVoice(recommended, language) } : null;
}
