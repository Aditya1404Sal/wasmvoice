// Estimated and measured speeds of a model (speed = audio seconds made for each second of work).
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

/** Seconds of work to convert `textLength` characters (16 characters make a second of audio, as in planRuns). */
export const conversionSeconds = ({ textLength, speed }) => textLength / 16 / speed;

/**
 * The measured speeds for one device key. A storage that throws never throws to the caller; the values stay in memory.
 * @param {{ getItem: (name: string) => string | null, setItem: (name: string, value: string) => void }} storage localStorage
 * @param {string} key
 */
export function createSpeedStore(storage, key) {
  /** @type {Record<string, { speed: number, at: string }>} */
  let models = {};
  try {
    const stored = JSON.parse(storage.getItem(ITEM));
    if (stored?.key === key && stored.models && typeof stored.models === "object") models = { ...stored.models };
  } catch { /* damaged or unreadable: empty */ }

  return {
    /** @returns {Record<string, number>} */
    get() {
      return Object.fromEntries(Object.entries(models)
        .filter(([, m]) => Number.isFinite(m?.speed) && m.speed > 0)
        .map(([id, m]) => [id, m.speed]));
    },
    /** Short runs say little: under 10 seconds of audio nothing is stored. */
    record(modelId, { audioSeconds, workSeconds }) {
      if (!(audioSeconds >= MIN_AUDIO_SECONDS) || !(workSeconds > 0)) return;
      models[modelId] = { speed: audioSeconds / workSeconds, at: new Date().toISOString() };
      try {
        storage.setItem(ITEM, JSON.stringify({ key, models }));
      } catch { /* kept for this visit */ }
    },
  };
}
