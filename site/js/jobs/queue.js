// All engine work goes through one queue (spec 6.6): books one after the other in the order they were added,
// and short jobs (text narrations) first, at the next run boundary of the book in work.
import { abortError } from "../abort.js";
import { throwIfAborted } from "../text/narration.js";
import { EngineStartError, EngineRepeatError, messageOf } from "../engine/run-controller.js";

/**
 * @typedef {import("../store/shelf.js").ShelfItem} ShelfItem
 * @typedef {import("./convert-book.js").BookProgress} BookProgress
 * @typedef {{ id: string, progress?: BookProgress, error?: unknown }} QueueChange
 */

/** The key of the item's list of units: a book's chapters, a transcript's parts. */
const unitsKey = (item) => (item.kind === "transcript" ? "parts" : "chapters");

const waitingAgain = (units) => units.map((u) => (u.state === "converting" ? { ...u, state: "waiting" } : u));

/** An interrupted book or transcript: "paused", and its converting chapters or parts "waiting" (a transcript may have no parts yet). */
const pausedItem = (item) => {
  const key = unitsKey(item);
  return { state: "paused", ...(item[key] ? { [key]: waitingAgain(item[key]) } : {}) };
};

const isQuota = (error) => error?.name === "QuotaExceededError" || error?.code === "quota";

/** Oldest first; the same date sorts by id. */
const before = (a, b) => a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);

/**
 * @param {{
 *   shelf: ReturnType<typeof import("../store/shelf.js").createShelf>,
 *   convertBook: (id: string, options: { signal: AbortSignal, pauseSignal: AbortSignal, betweenRuns: () => Promise<"go" | "pause">,
 *     onProgress: (progress: BookProgress) => void }) => Promise<"ready" | "failed" | "paused">,
 *   convertTranscript: same call shape as `convertBook`, for the items of kind "transcript",
 *   runExclusive?: (fn: () => Promise<void>) => Promise<void>,
 *   onChange?: (change: QueueChange) => void,
 * }} options `runExclusive` holds the engine lock while the loop runs
 */
export function createJobQueue({ shelf, convertBook, convertTranscript, runExclusive = (fn) => fn(), onChange = () => {} }) {
  /** @type {{ id: string, createdAt: string }[]} the waiting books and transcripts, oldest first */
  const waiting = [];
  /** @type {{ job: (signal?: AbortSignal) => Promise<any>, signal?: AbortSignal, resolve: Function, reject: Function, onAbort: () => void }[]} */
  const shorts = [];
  /**
   * `pauseAsked`: the person's Pause, which also aborts `pauser` (it stops a model download); `holdAsked`: the hold's
   * pause; `holdTaken`: the hold's pause reached the boundary.
   * @type {{ id: string, controller: AbortController, pauser: AbortController, pauseAsked: boolean, holdAsked: boolean,
   *   holdTaken: boolean, ended: Promise<void> } | null}
   */
  let current = null;
  let running = false;
  // While the queue is held, the loop takes no book (short jobs still run).
  let holding = false;
  /** @type {string | null} the book that the hold paused at its run boundary */
  let heldPause = null;
  /** @type {Set<Promise<void>>} restarts and releases in progress; the loop takes no book until they have queued theirs again */
  const restarts = new Set();
  /** @type {Map<string, { chapter: number, message: string }>} the error that last stopped a book in a chapter */
  const lastStops = new Map();
  /** @type {Map<string, Promise<void>>} books on their way into the queue (a state write, a restart); Pause and Remove wait */
  const entering = new Map();

  /** Runs `job` as the book's way into the queue. */
  function enter(id, job) {
    const run = job();
    entering.set(id, run);
    const done = () => { if (entering.get(id) === run) entering.delete(id); };
    run.then(done, done);
    return run;
  }

  /** Waits until the book's way into the queue has ended, also when it failed. */
  const entered = (id) => entering.get(id)?.catch(() => {});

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

  /** Puts a book among the waiting books in createdAt order, unless it is there. */
  const join = (id, createdAt) => {
    if (waiting.some((w) => w.id === id)) return;
    const entry = { id, createdAt };
    const at = waiting.findIndex((w) => before(entry, w));
    waiting.splice(at < 0 ? waiting.length : at, 0, entry);
  };

  /** Takes the book out of the queue; a book in work is aborted, and this waits until its job has ended. */
  async function stop(id) {
    dropWaiting(id);
    lastStops.delete(id);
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

  /**
   * Writes the state of a book that an error stopped: "paused", its converting chapter "waiting". The same error
   * twice in one chapter (not an engine that cannot start) fails that chapter instead, and the book goes on.
   * @returns {Promise<{ item: ShelfItem, failed: boolean }>} `failed`: the chapter failed
   */
  async function writeStop(id, error, job) {
    const message = messageOf(error);
    let failed = false;
    const item = await shelf.update(id, (latest) => {
      const key = unitsKey(latest);
      const at = (latest[key] ?? []).findIndex((c) => c.state === "converting");
      // Not counted: an engine that cannot run, and a full disk (the chapter would only fail again).
      const counted = at >= 0 && !(error instanceof EngineStartError || error instanceof EngineRepeatError || isQuota(error));
      const last = lastStops.get(id);
      failed = counted && last?.chapter === at && last.message === message;
      if (counted && !failed) lastStops.set(id, { chapter: at, message });
      else lastStops.delete(id);
      if (!failed) return pausedItem(latest);
      return {
        state: job.pauseAsked ? "paused" : "waiting",
        [key]: latest[key].map((c, i) => (i === at ? { ...c, state: "failed", error: message } : c)),
      };
    });
    return { item, failed };
  }

  async function runBook(id) {
    let end = () => {};
    const job = {
      id, controller: new AbortController(), pauser: new AbortController(), pauseAsked: false, holdAsked: false,
      holdTaken: false, ended: new Promise((resolve) => { end = resolve; }),
    };
    const { signal } = job.controller;
    current = job;
    let error = null;
    try {
      const item = await shelf.update(id, { state: "converting" });
      notify({ id });
      throwIfAborted(signal);
      await (item.kind === "transcript" ? convertTranscript : convertBook)(id, {
        signal,
        pauseSignal: job.pauser.signal,
        betweenRuns: async () => {
          await runShorts();
          if (job.pauseAsked) return "pause";
          if (!job.holdAsked) return "go";
          job.holdTaken = true;
          heldPause = id;
          return "pause";
        },
        onProgress: (progress) => notify({ id, progress }),
      });
    } catch (e) {
      // A job that the queue aborted was stopped by remove or restart, which set its state themselves.
      if (!signal.aborted) {
        const stopped = await writeStop(id, e, job).catch((writeError) => {
          console.error(writeError);
          return null;
        });
        if (stopped?.failed) {
          // Like a chapter that the engine failed: the chapter keeps the reason, the other chapters go on.
          console.error(e);
          if (stopped.item.state === "waiting" && !signal.aborted) {
            // A Pause that came during that write keeps the book paused; nothing awaits between this check and the end.
            if (job.pauseAsked) await shelf.update(id, { state: "paused" }).catch((writeError) => console.error(writeError));
            else join(id, stopped.item.createdAt);
          }
        } else error = e;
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
      const next = holding ? undefined : waiting.shift();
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
        // The loop catches the errors of its jobs; this is the lock failing. The short jobs that wait fail with it.
        running = false;
        console.error(e);
        for (const short of shorts.splice(0)) {
          short.signal?.removeEventListener("abort", short.onAbort);
          short.reject(e);
        }
      });
  }

  const queue = {
    /** The book becomes "waiting" and joins the waiting books in createdAt order (the book in work runs again after its job). */
    enqueueBook(id) {
      return enter(id, async () => {
        // The book in work stays "converting"; its job picks up the retried chapter.
        const item = current?.id === id ? await shelf.get(id) : await shelf.update(id, { state: "waiting" });
        // Another tab can remove the book in work.
        if (!item) return;
        join(id, item.createdAt);
        notify({ id });
        start();
      });
    },

    /** A waiting book is "paused" at once; the book in work pauses at its next run boundary. */
    async pause(id) {
      // A book on its way into the queue is paused once it is there.
      if (entering.has(id)) await entered(id);
      const queued = dropWaiting(id);
      if (current?.id === id) {
        current.pauseAsked = true;
        current.pauser.abort();
      } else if (queued) {
        await shelf.update(id, { state: "paused" });
        notify({ id });
      }
    },

    /** Stops the book's work and removes it with its files. */
    async remove(id) {
      if (entering.has(id)) await entered(id);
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
        await enter(id, async () => {
          await stop(id);
          await reset();
          await queue.enqueueBook(id);
        });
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

    /** @returns {boolean} true while the book in work has a Pause of the person that waits for its next run boundary */
    pausing(id) {
      return current?.id === id && current.pauseAsked;
    },

    /**
     * Holds the queue (a phone page in the background): no new book starts, and the book in work pauses at its
     * run boundary unless the person already paused it. Short jobs still run.
     */
    hold() {
      holding = true;
      // betweenRuns checks the person's Pause first, so it stays a Pause.
      if (current) current.holdAsked = true;
    },

    /**
     * Ends the hold. A pause of the hold that has not reached the boundary is taken back (the book goes on);
     * a book that the hold paused is queued again in its createdAt place if it is still "paused".
     */
    async release() {
      holding = false;
      const job = current;
      if (job?.holdAsked && !job.holdTaken) job.holdAsked = false;
      if (!job?.holdTaken && !heldPause) return start();
      // Like a restart: the loop takes no other book until the held book is back in its place.
      let done = () => {};
      const back = new Promise((resolve) => { done = resolve; });
      restarts.add(back);
      try {
        // The job writes its own "paused"; read the state after it.
        if (job?.holdTaken) await job.ended;
        const id = heldPause;
        heldPause = null;
        if (id && (await shelf.get(id))?.state === "paused") await queue.enqueueBook(id);
      } finally {
        restarts.delete(back);
        done();
        start();
      }
    },

    /** After a reload: unfinished books are "paused", unfinished narrations "failed". */
    async recover() {
      for (const item of await shelf.list()) {
        if (item.state !== "converting" && item.state !== "waiting") continue;
        await shelf.update(item.id, item.kind === "narration" ? { state: "failed" } : pausedItem);
        notify({ id: item.id });
      }
    },
  };
  return queue;
}
