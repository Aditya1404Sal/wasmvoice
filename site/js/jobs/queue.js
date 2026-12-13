// All engine work goes through one queue (spec 6.6): books one after the other in the order they were added,
// and short jobs (text narrations) first, at the next run boundary of the book in work.
import { abortError, isAbort, throwIfAborted } from "../text/narration.js";

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("./convert-book.js").BookProgress} BookProgress
 * @typedef {{ id: string, progress?: BookProgress, error?: unknown }} QueueChange
 */

/** An interrupted book: "paused", and its converting chapters "waiting". */
const pausedBook = (item) => ({
  state: "paused",
  chapters: item.chapters.map((c) => (c.state === "converting" ? { ...c, state: "waiting" } : c)),
});

/** Oldest first; the same date sorts by id. */
const before = (a, b) => a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);

/**
 * @param {{
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   convertBook: (id: string, options: { signal: AbortSignal, betweenRuns: () => Promise<"go" | "pause">,
 *     onProgress: (progress: BookProgress) => void }) => Promise<"ready" | "failed" | "paused">,
 *   runExclusive?: (fn: () => Promise<void>) => Promise<void>,
 *   onChange?: (change: QueueChange) => void,
 * }} options `runExclusive` holds the engine lock while the loop runs
 */
export function createJobQueue({ shelf, convertBook, runExclusive = (fn) => fn(), onChange = () => {} }) {
  /** @type {{ id: string, createdAt: string }[]} the waiting books, oldest first */
  const waiting = [];
  /** @type {{ job: (signal?: AbortSignal) => Promise<any>, signal?: AbortSignal, resolve: Function, reject: Function, onAbort: () => void }[]} */
  const shorts = [];
  /** @type {{ id: string, controller: AbortController, pauseAsked: boolean, ended: Promise<void> } | null} */
  let current = null;
  let running = false;
  /** @type {Set<Promise<void>>} restarts in progress; the loop takes no book until they have queued theirs again */
  const restarts = new Set();

  const notify = (change) => {
    try {
      onChange(change);
    } catch (e) {
      console.error(e);
    }
  };

  const dropWaiting = (id) => {
    const at = waiting.findIndex((w) => w.id === id);
    if (at >= 0) waiting.splice(at, 1);
    return at >= 0;
  };

  /** Takes the book out of the queue; a book in work is aborted, and this waits until its job has ended. */
  async function stop(id) {
    dropWaiting(id);
    const job = current?.id === id ? current : null;
    if (!job) return;
    job.controller.abort();
    await job.ended;
  }

  async function runShorts() {
    while (shorts.length > 0) {
      const short = shorts.shift();
      short.signal?.removeEventListener("abort", short.onAbort);
      try {
        short.resolve(await short.job(short.signal));
      } catch (e) {
        short.reject(e);
      }
    }
  }

  async function runBook(id) {
    let end = () => {};
    const job = { id, controller: new AbortController(), pauseAsked: false, ended: new Promise((resolve) => { end = resolve; }) };
    const { signal } = job.controller;
    current = job;
    let error = null;
    try {
      await shelf.update(id, { state: "converting" });
      notify({ id });
      throwIfAborted(signal);
      await convertBook(id, {
        signal,
        betweenRuns: async () => {
          await runShorts();
          return job.pauseAsked ? "pause" : "go";
        },
        onProgress: (progress) => notify({ id, progress }),
      });
    } catch (e) {
      // An aborted job was stopped by remove or restart, which set its state themselves.
      if (!isAbort(e) && !signal.aborted) {
        error = e;
        await shelf.update(id, pausedBook).catch(() => {});
      }
    }
    current = null;
    end();
    notify(error ? { id, error } : { id });
  }

  async function loop() {
    for (;;) {
      if (shorts.length > 0) {
        await runShorts();
        continue;
      }
      // A restarted book is back in the queue before the next book is taken, so it keeps its place.
      if (restarts.size > 0) {
        await Promise.all(restarts);
        continue;
      }
      const next = waiting.shift();
      // The last empty check and the end are one synchronous step, so a job added later starts a new loop.
      if (!next) {
        running = false;
        return;
      }
      await runBook(next.id);
    }
  }

  function start() {
    if (running) return;
    running = true;
    Promise.resolve()
      .then(() => runExclusive(loop))
      .catch((e) => {
        // The loop catches the errors of its jobs; this is the lock failing.
        running = false;
        console.error(e);
      });
  }

  const queue = {
    /** The book becomes "waiting" and joins the waiting books in createdAt order (the book in work runs again after its job). */
    async enqueueBook(id) {
      const item = await shelf.update(id, { state: "waiting" });
      if (!waiting.some((w) => w.id === id)) {
        const entry = { id, createdAt: item.createdAt };
        const at = waiting.findIndex((w) => before(entry, w));
        waiting.splice(at < 0 ? waiting.length : at, 0, entry);
      }
      notify({ id });
      start();
    },

    /** A waiting book is "paused" at once; the book in work pauses at its next run boundary. */
    async pause(id) {
      const queued = dropWaiting(id);
      if (current?.id === id) {
        current.pauseAsked = true;
      } else if (queued) {
        await shelf.update(id, { state: "paused" });
        notify({ id });
      }
    },

    /** Stops the book's work and removes it with its files. */
    async remove(id) {
      await stop(id);
      await shelf.remove(id);
      notify({ id });
    },

    /**
     * Stops the book's work, then `reset` (after the stopped job's last write), then queues it again in its
     * createdAt place; meanwhile the loop takes no other book.
     */
    async restart(id, reset) {
      let release = () => {};
      const held = new Promise((resolve) => { release = resolve; });
      restarts.add(held);
      try {
        await stop(id);
        await reset();
        await queue.enqueueBook(id);
      } finally {
        restarts.delete(held);
        release();
      }
    },

    /**
     * Runs `job` before any book, at the next run boundary. An abort before its start takes it out.
     * @template T
     * @param {(signal?: AbortSignal) => Promise<T>} job
     * @param {{ signal?: AbortSignal }} [options]
     * @returns {Promise<T>}
     */
    runShort(job, { signal } = {}) {
      if (signal?.aborted) return Promise.reject(abortError());
      return new Promise((resolve, reject) => {
        const short = {
          job, signal, resolve, reject,
          onAbort: () => {
            const at = shorts.indexOf(short);
            if (at < 0) return;
            shorts.splice(at, 1);
            reject(abortError());
          },
        };
        signal?.addEventListener("abort", short.onAbort, { once: true });
        shorts.push(short);
        start();
      });
    },

    /** @returns {string | null} the id of the book in work */
    converting() {
      return current?.id ?? null;
    },

    /** @returns {boolean} true while the book in work has a pause that waits for its next run boundary */
    pausing(id) {
      return current?.id === id && current.pauseAsked;
    },

    /** After a reload: unfinished books are "paused", unfinished narrations "failed". */
    async recover() {
      for (const item of await shelf.list()) {
        if (item.state !== "converting" && item.state !== "waiting") continue;
        await shelf.update(item.id, item.kind === "book" ? pausedBook : { state: "failed" });
        notify({ id: item.id });
      }
    },
  };
  return queue;
}
