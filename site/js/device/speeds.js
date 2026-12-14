// Estimated and measured speeds of a model (speed = audio seconds made for each second of work).
import { charsPerSecond } from "../catalogue/catalogue.js";
import { REFERENCE_SCORE } from "./reference.js";

const ITEM = "wasmvoice.speeds";
export const MIN_AUDIO_SECONDS = 10;

/** @returns {number} the speed on this device, from the device score, rounded to 0.1 and at least 0.1 */
export const estimateSpeed = (entry, score) =>
  Math.max(0.1, Math.round((entry.referenceSpeed * score / REFERENCE_SCORE) * 10) / 10);

/**
 * A measured speed first, then the estimate; without a score the reference speed, as "unknown".
 * @param {{ id: string, referenceSpeed: number }} entry
 * @param {{ score?: number | null, measured?: Record<string, number> }} [state]
 * @returns {{ speed: number, kind: "estimate" | "measured" | "unknown" }}
 */
export function speedOf(entry, { score = null, measured = {} } = {}) {
  const own = measured[entry.id];
  if (Number.isFinite(own) && own > 0) return { speed: own, kind: "measured" };
  if (Number.isFinite(score) && score > 0) return { speed: estimateSpeed(entry, score), kind: "estimate" };
  return { speed: entry.referenceSpeed, kind: "unknown" };
}

/** Seconds of work to convert `textLength` characters of a language (its characters a second, as in planRuns). */
export const conversionSeconds = ({ textLength, speed, language }) => textLength / charsPerSecond(language) / speed;

/**
 * The measured speeds for one device key. A storage that throws never throws to the caller; the values stay in memory.
 * @param {{ getItem: (name: string) => string | null, setItem: (name: string, value: string) => void }} storage localStorage
 * @param {string} key
 */
export function createSpeedStore(storage, key) {
  /** @returns {Record<string, { speed: number, count?: number, at: string }>} the stored speeds of the key; damaged or unreadable: none */
  const read = () => {
    try {
      const stored = JSON.parse(storage.getItem(ITEM));
      return stored?.key === key && stored.models && typeof stored.models === "object" ? stored.models : {};
    } catch {
      return {};
    }
  };
  const valid = (m) => Number.isFinite(m?.speed) && m.speed > 0;
  let models = { ...read() };

  return {
    /** @returns {Record<string, number>} */
    get() {
      return Object.fromEntries(Object.entries(models).filter(([, m]) => valid(m)).map(([id, m]) => [id, m.speed]));
    },
    /**
     * Each record joins the model's running average. Short runs say little: under 10 seconds of audio nothing is stored.
     * The stored speeds are read first, so two tabs keep each other's.
     */
    record(modelId, { audioSeconds, workSeconds }) {
      if (!(audioSeconds >= MIN_AUDIO_SECONDS) || !(workSeconds > 0)) return;
      models = { ...models, ...read() };
      const old = models[modelId];
      const count = !valid(old) ? 0 : Number.isInteger(old.count) && old.count > 0 ? old.count : 1;
      const speed = ((count > 0 ? count * old.speed : 0) + audioSeconds / workSeconds) / (count + 1);
      models[modelId] = { speed, count: count + 1, at: new Date().toISOString() };
      try {
        storage.setItem(ITEM, JSON.stringify({ key, models }));
      } catch { /* kept for this visit */ }
    },
  };
}
