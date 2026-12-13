// The recommended model for a purpose and a language (spec 6.4).
import { modelsFor } from "../catalogue/catalogue.js";
import { speedOf } from "./speeds.js";

export const FAST_ENOUGH = { book: 10, text: 3 };

/**
 * @typedef {{ entry: any, speed: number, kind: "estimate" | "measured" | "unknown", fastEnough: boolean, bestQualitySlow: boolean }} Row
 */

/**
 * @param {{ models: any[] }} catalogue
 * @param {{ purpose: "book" | "text", language: string, deviceClass: "computer" | "phone", score?: number | null, measured?: Record<string, number> }} options
 * @returns {{ rows: Row[], recommendedId: string | null }}
 */
export function recommend(catalogue, { purpose, language, deviceClass, score = null, measured = {} }) {
  const rows = modelsFor(catalogue, { language, deviceClass }).map((entry) => {
    const { speed, kind } = speedOf(entry, { score, measured });
    return { entry, speed, kind, fastEnough: speed >= FAST_ENOUGH[purpose], bestQualitySlow: false };
  });
  if (rows.length === 0) return { rows, recommendedId: null };

  const byQuality = (a, b) => b.entry.quality - a.entry.quality || b.speed - a.speed;
  const fast = rows.filter((r) => r.fastEnough).sort(byQuality);
  const recommended = fast[0] ?? [...rows].sort((a, b) => b.speed - a.speed)[0];
  const best = [...rows].sort(byQuality)[0];
  if (!best.fastEnough) best.bestQualitySlow = true;

  rows.sort((a, b) => (b === recommended) - (a === recommended) || byQuality(a, b));
  return { rows, recommendedId: recommended.entry.id };
}

/**
 * @param {{ book: { rows: Row[], recommendedId: string | null }, text: { rows: Row[], recommendedId: string | null } }} recommendations
 * @returns {"fast" | "good for short texts" | "slow"}
 */
export function deviceLabel({ book, text }) {
  const fast = ({ rows, recommendedId }) => rows.find((r) => r.entry.id === recommendedId)?.fastEnough === true;
  if (fast(book)) return "fast";
  return fast(text) ? "good for short texts" : "slow";
}
