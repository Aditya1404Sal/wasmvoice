// The player's rules that need no page: chapter order, the resume point, jumps and the clock.

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
export const SKIP_SECONDS = 15;
export const SAVE_EVERY_SECONDS = 10;

/** @param {{ state: string }[]} chapters */
const isReady = (chapters, index) => chapters[index]?.state === "ready";

/** @returns {number | null} index + 1 when that chapter is ready */
export const nextChapter = (chapters, index) => (isReady(chapters, index + 1) ? index + 1 : null);

/** @returns {number | null} index - 1 when that chapter is ready */
export const previousChapter = (chapters, index) => (isReady(chapters, index - 1) ? index - 1 : null);

/**
 * Where a book goes on: the stored position when its chapter is ready (inside the chapter),
 * else the start of the first ready chapter; null when no chapter is ready.
 * @param {{ chapters?: { state: string, seconds: number | null }[], position?: { chapter: number, seconds: number } }} item
 * @returns {{ chapter: number, seconds: number } | null}
 */
export function resumePoint(item) {
  const chapters = item.chapters ?? [];
  const position = item.position;
  if (position && isReady(chapters, position.chapter)) {
    const last = Math.max(0, (chapters[position.chapter].seconds ?? 0) - 1);
    return { chapter: position.chapter, seconds: Math.min(Math.max(0, position.seconds), last) };
  }
  const first = chapters.findIndex((c) => c.state === "ready");
  return first < 0 ? null : { chapter: first, seconds: 0 };
}

/** @returns {number} current + delta, inside [0, duration] */
export const skipTo = (current, delta, duration) => Math.min(Math.max(0, current + delta), duration);

const two = (n) => String(n).padStart(2, "0");

/** @returns {string} "03:12", or "1:02:03" from one hour; a time that is not known yet is "00:00" */
export function formatClock(seconds) {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(s / 3600);
  const rest = `${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}
