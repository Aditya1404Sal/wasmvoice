import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { ModelStoreError } from "../site/js/store/model-store.js";
import { createJobQueue } from "../site/js/jobs/queue.js";
import { convertBook } from "../site/js/jobs/convert-book.js";
import { fakeRunEngine, fakeAudio } from "./helpers/fake-jobs.mjs";
import { EngineRunError, EngineStartError } from "../site/js/engine/run-controller.js";

const macrotask = () => new Promise((resolve) => setImmediate(resolve));
const abortError = () => new DOMException("Aborted", "AbortError");

/** A stored item with the id as its name; `order` sets its createdAt, so a lower order was added first. */
const itemOf = (id, order, { kind = "book", state = "paused", chapterState = "waiting" } = {}) => ({
  id, kind, title: id, language: "en", modelId: "m", voice: "M1", state, seconds: null,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, order)).toISOString(),
  ...(kind === "book"
    ? { chapters: [{ title: "One", chunks: 3, done: 0, segments: 0, state: chapterState, seconds: null }] }
    : { text: "Some text." }),
});

/** A stored transcript; `parts` is null until its audio is cut. */
const transcriptOf = (id, order, { state = "paused", parts = null } = {}) => ({
  id, kind: "transcript", title: id, language: "en", modelId: "whisper", source: { type: "file", name: "a.wav" },
  separate: false, state, seconds: null, parts,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, order)).toISOString(),
});

/**
 * A fake convertBook: `runs[id]` runs (2 by default). Before each run it awaits `betweenRuns` (a pause writes
 * "paused"); each run logs "<id>:<run>", calls `onRun`, waits one macrotask and then honours the signal
 * (logs "<id>:abort"). At the end the book is "ready". `fail[id]` is thrown at the start, after the job set its
 * first chapter "converting". With `lateCheckpoint`, a job that saw the abort writes one more checkpoint first.
 */
function fakeConvertBook({ shelf, log, runs = {}, onRun = () => {}, fail = {}, lateCheckpoint = false, active }) {
  const aborted = async (id) => {
    log.push(`${id}:abort`);
    if (lateCheckpoint) {
      await macrotask();
      await shelf.updateChapter(id, 0, { done: 1, segments: 1 });
    }
    throw abortError();
  };
  return async (id, { signal, betweenRuns, onProgress }) => {
    await shelf.updateChapter(id, 0, { state: "converting" });
    if (fail[id]) throw fail[id];
    for (let run = 0; run < (runs[id] ?? 2); run++) {
      if ((await betweenRuns()) === "pause") {
        await shelf.update(id, { state: "paused" });
        return "paused";
      }
      if (signal.aborted) return aborted(id);
      active.now++;
      active.max = Math.max(active.max, active.now);
      log.push(`${id}:${run}`);
      onRun(id, run);
      await macrotask();
      active.now--;
      if (signal.aborted) return aborted(id);
      onProgress({ phase: "speech", run });
    }
    await shelf.update(id, { state: "ready" });
    return "ready";
  };
}

/**
 * A queue over a fake shelf that holds `items`. With `gated`, the engine lock is held until `open()`,
 * like a lock that another job holds.
 */
async function setup({ items = [itemOf("A", 0), itemOf("B", 1)], gated = false, onChange = () => {}, convertTranscript, ...fake } = {}) {
  const storage = createFakeStorage();
  const shelf = createShelf(storage);
  for (const item of items) await storage.writeJson(`shelf/${item.id}/meta.json`, item);
  const log = [];
  const changes = [];
  const active = { now: 0, max: 0 };
  let open = () => {};
  const gate = gated ? new Promise((resolve) => { open = resolve; }) : null;
  const queue = createJobQueue({
    shelf,
    convertBook: fakeConvertBook({ shelf, log, active, ...fake }),
    convertTranscript: convertTranscript?.({ shelf, log }),
    runExclusive: async (fn) => {
      await gate;
      return fn();
    },
    onChange: (change) => {
      changes.push(change);
      onChange(change);
    },
  });
  const state = async (id) => (await shelf.get(id))?.state;
  /** Waits until every id has its state. */
  const until = async (wanted) => {
    for (let i = 0; i < 2000; i++) {
      const now = Object.fromEntries(await Promise.all(Object.keys(wanted).map(async (id) => [id, await state(id)])));
      if (Object.keys(wanted).every((id) => now[id] === wanted[id])) return;
      await macrotask();
    }
    assert.fail(`the states never became ${JSON.stringify(wanted)}; log ${JSON.stringify(log)}`);
  };
  return { storage, shelf, queue, log, changes, active, open, state, until };
}

/** Lets the queue run until nothing moves any more: the loop has ended. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await macrotask();
};

test("books convert one after the other in the order they were added", async () => {
  const { queue, log, changes, open, until } = await setup({ gated: true });
  await queue.enqueueBook("B");
  await queue.enqueueBook("A");
  open();
  await until({ A: "ready", B: "ready" });
  assert.deepEqual(log, ["A:0", "A:1", "B:0", "B:1"]);
  assert.ok(changes.some((c) => c.id === "A" && c.progress?.phase === "speech"), "a progress change of A");
  assert.equal(queue.converting(), null);
});

test("a short job runs at the next run boundary of a book", async () => {
  let short = null;
  const { queue, log, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id === "A" && run === 0) short = queue.runShort(async () => { log.push("short"); return 7; });
    },
  });
  await queue.enqueueBook("A");
  await until({ A: "ready" });
  assert.equal(await short, 7);
  assert.deepEqual(log, ["A:0", "short", "A:1", "A:2"]);
});

test("a short job with no book runs at once", async () => {
  const { queue, log } = await setup();
  const signal = new AbortController().signal;
  let seen = null;
  assert.equal(await queue.runShort(async (s) => { seen = s; return "done"; }, { signal }), "done");
  assert.equal(seen, signal);
  assert.deepEqual(log, []);
});

test("only one job runs at a time", async () => {
  const shorts = [];
  const { queue, log, active, until } = await setup({
    onRun: (id, run) => {
      if (id !== "A" || run !== 0) return;
      for (const name of ["s1", "s2"]) {
        shorts.push(queue.runShort(async () => {
          active.now++;
          active.max = Math.max(active.max, active.now);
          log.push(name);
          await macrotask();
          active.now--;
        }));
      }
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "ready", B: "ready" });
  await Promise.all(shorts);
  assert.deepEqual(log, ["A:0", "s1", "s2", "A:1", "B:0", "B:1"]);
  assert.equal(active.max, 1);
});

test("a pause of a converting book takes effect at the next boundary", async () => {
  let pausing = null;
  const { queue, log, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id === "A" && run === 0) pausing = queue.pause("A");
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused", B: "ready" });
  await pausing;
  assert.deepEqual(log, ["A:0", "B:0", "B:1"]);
});

test("pausing is true from the pause of the book in work until its job ends", async () => {
  const seen = [];
  const { queue, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id !== "A" || seen.length >= 3) return;
      seen.push(`run ${run}: ${queue.pausing("A")}`);
      if (run === 0) {
        queue.pause("A");
        seen.push(`asked: ${queue.pausing("A")} ${queue.pausing("B")}`);
      }
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused", B: "ready" });
  seen.push(`ended: ${queue.pausing("A")}`);
  assert.deepEqual(seen, ["run 0: false", "asked: true false", "ended: false"]);

  // A waiting book pauses at once: there is nothing to wait for.
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  queue.pause("B");
  assert.equal(queue.pausing("B"), false);
  await until({ A: "ready", B: "paused" });
  assert.equal(queue.pausing("A"), false);
});

test("a pause of a waiting book takes it out at once", async () => {
  let pausing = null;
  let atPause = null;
  const { queue, log, state, open, until } = await setup({
    gated: true,
    onRun: (id, run) => {
      if (id === "A" && run === 0) pausing = queue.pause("B").then(async () => { atPause = await state("B"); });
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  open();
  await until({ A: "ready" });
  await pausing;
  await settle();
  assert.equal(atPause, "paused");
  assert.equal(await state("B"), "paused");
  assert.deepEqual(log, ["A:0", "A:1"]);
});

test("a continued book takes its old place among the waiting books", async () => {
  let continuing = null;
  const { queue, log, until } = await setup({
    items: [itemOf("A", 0), itemOf("B", 1), itemOf("C", 2)],
    onRun: (id, run) => {
      if (id === "B" && run === 0) continuing = queue.enqueueBook("A");
    },
  });
  await queue.enqueueBook("B");
  await queue.enqueueBook("C");
  await until({ A: "ready", B: "ready", C: "ready" });
  await continuing;
  assert.deepEqual(log, ["B:0", "B:1", "A:0", "A:1", "C:0", "C:1"]);
});

test("remove of a converting book aborts it and removes its files", async () => {
  let removing = null;
  const { queue, shelf, storage, log, until } = await setup({
    onRun: (id, run) => {
      if (id === "A" && run === 0) removing = queue.remove("A");
    },
  });
  await shelf.saveFile("A", "parts/001/0001.bin", Uint8Array.of(1, 2, 3));
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ B: "ready" });
  await removing;
  assert.equal(await shelf.get("A"), null);
  assert.deepEqual(await storage.list("shelf/A/"), []);
  assert.deepEqual(log, ["A:0", "A:abort", "B:0", "B:1"]);
});

test("an aborted short job that has not started is taken out", async () => {
  const controller = new AbortController();
  let ran = false;
  let short = null;
  const { queue, until } = await setup({
    onRun: (id, run) => {
      if (id !== "A" || run !== 0) return;
      short = assert.rejects(queue.runShort(async () => { ran = true; }, { signal: controller.signal }), { name: "AbortError" });
      controller.abort();
    },
  });
  await queue.enqueueBook("A");
  await until({ A: "ready" });
  await short;
  assert.equal(ran, false);
});

test("a book error pauses that book and the next book goes on", async () => {
  const error = new ModelStoreError("http", "x");
  const { queue, shelf, changes, until } = await setup({ fail: { A: error } });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused", B: "ready" });
  assert.ok(changes.some((c) => c.id === "A" && c.error === error), "the error reached onChange");
  // The book and its converting chapter are set back in the same write, like recover.
  assert.deepEqual((await shelf.get("A")).chapters.map((c) => c.state), ["waiting"]);
});

test("restart stops a converting book, resets it and queues it again", async () => {
  let restarting = null;
  const { queue, log, until } = await setup({
    items: [itemOf("A", 0)],
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !restarting) {
        restarting = queue.restart("A", async () => { log.push("reset"); });
      }
    },
  });
  await queue.enqueueBook("A");
  await until({ A: "ready" });
  await restarting;
  assert.deepEqual(log, ["A:0", "A:abort", "reset", "A:0", "A:1"]);
});

test("restart waits for the stopped job's last write before the reset", async () => {
  let restarting = null;
  const { queue, shelf, until } = await setup({
    items: [itemOf("A", 0)],
    lateCheckpoint: true,
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !restarting) {
        restarting = queue.restart("A", () => shelf.resetBook("A", { chunkCounts: [3] }).then(() => {}));
      }
    },
  });
  await queue.enqueueBook("A");
  await until({ A: "ready" });
  await restarting;
  const { done, segments } = (await shelf.get("A")).chapters[0];
  assert.deepEqual({ done, segments }, { done: 0, segments: 0 });
});

test("remove waits for the stopped job's last write before it removes the files", async () => {
  let removing = null;
  const { queue, shelf, storage, log, until } = await setup({
    lateCheckpoint: true,
    onRun: (id, run) => {
      if (id === "A" && run === 0) removing = queue.remove("A").then(() => log.push("removed"));
    },
  });
  const updateChapter = shelf.updateChapter;
  shelf.updateChapter = (id, index, patch) => updateChapter(id, index, patch).finally(() => { if (patch.done === 1) log.push("last write"); });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ B: "ready" });
  await removing;
  assert.equal(await shelf.get("A"), null);
  assert.deepEqual(await storage.list("shelf/A/"), []);
  assert.deepEqual(log.filter((l) => !l.startsWith("B:")), ["A:0", "A:abort", "last write", "removed"]);
});

test("a restarted book keeps its place among the waiting books", async () => {
  // A reset that takes a while, so the loop could take another book meanwhile.
  const slowReset = (log) => async () => {
    log.push("reset");
    for (let i = 0; i < 5; i++) await macrotask();
  };

  // The book in work: A converting, B waiting.
  let restarting = null;
  const inWork = await setup({
    gated: true,
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !restarting) restarting = inWork.queue.restart("A", slowReset(inWork.log));
    },
  });
  await inWork.queue.enqueueBook("A");
  await inWork.queue.enqueueBook("B");
  inWork.open();
  await inWork.until({ A: "ready", B: "ready" });
  await restarting;
  assert.deepEqual(inWork.log, ["A:0", "A:abort", "reset", "A:0", "A:1", "B:0", "B:1"]);

  // A waiting book: C converting, A and B waiting; A restarts while C ends.
  let waitingRestart = null;
  const waiting = await setup({
    items: [itemOf("A", 0), itemOf("B", 1), itemOf("C", 2)],
    onRun: (id, run) => {
      if (id === "C" && run === 0) {
        waiting.queue.enqueueBook("A");
        waiting.queue.enqueueBook("B");
      }
      if (id === "C" && run === 1) waitingRestart = waiting.queue.restart("A", slowReset(waiting.log));
    },
  });
  await waiting.queue.enqueueBook("C");
  await waiting.until({ A: "ready", B: "ready", C: "ready" });
  await waitingRestart;
  assert.deepEqual(waiting.log, ["C:0", "C:1", "reset", "A:0", "A:1", "B:0", "B:1"]);
});

test("recover pauses unfinished books and fails unfinished narrations", async () => {
  const items = [
    itemOf("B1", 0, { state: "converting", chapterState: "converting" }),
    itemOf("B2", 1, { state: "waiting" }),
    itemOf("B3", 2, { state: "ready", chapterState: "ready" }),
    itemOf("B4", 3, { state: "failed", chapterState: "failed" }),
    itemOf("N1", 4, { kind: "narration", state: "converting" }),
    itemOf("N2", 5, { kind: "narration", state: "waiting" }),
    itemOf("N3", 6, { kind: "narration", state: "ready" }),
  ];
  const { queue, shelf, log } = await setup({ items });
  await queue.recover();
  const after = Object.fromEntries((await shelf.list()).map((i) => [i.id, [i.state, i.chapters?.map((c) => c.state)]]));
  assert.deepEqual(after, {
    B1: ["paused", ["waiting"]],
    B2: ["paused", ["waiting"]],
    B3: ["ready", ["ready"]],
    B4: ["failed", ["failed"]],
    N1: ["failed", undefined],
    N2: ["failed", undefined],
    N3: ["ready", undefined],
  });
  assert.deepEqual(await shelf.get("B3"), items[2]);
  assert.deepEqual(await shelf.get("N3"), items[6]);
  assert.deepEqual(log, []);
});

test("recover leaves a choosing book", async () => {
  const changes = [];
  const { queue, shelf } = await setup({
    items: [itemOf("C", 0, { state: "choosing" })],
    onChange: (change) => changes.push(change),
  });
  await queue.recover();
  assert.equal((await shelf.get("C")).state, "choosing");
  assert.ok(!changes.some((c) => c.id === "C"));
});

test("a job added while the loop ends still runs", async () => {
  let added = null;
  const { queue, log, state, until } = await setup({
    onChange: ({ id, progress }) => {
      // The change at the end of A's job, after its last run.
      if (id === "A" && !progress && !added && log.includes("A:1")) added = queue.enqueueBook("B");
    },
  });
  await queue.enqueueBook("A");
  await until({ A: "ready" });
  await added;
  await until({ B: "ready" });
  assert.equal(await state("B"), "ready");
  assert.deepEqual(log, ["A:0", "A:1", "B:0", "B:1"]);
});

/** Records each state written to the meta.json of `id` from now on. */
function recordStates(storage, id) {
  const states = [];
  const write = storage.writeJson;
  storage.writeJson = async (path, value) => {
    if (path === `shelf/${id}/meta.json`) states.push(value.state);
    return write.call(storage, path, value);
  };
  return states;
}

test("hold pauses the book in work at its boundary and takes no new book; release goes on in the added order", async () => {
  let holding = false;
  const { queue, log, state, open, until } = await setup({
    gated: true,
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !holding) {
        holding = true;
        queue.hold();
      }
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  open();
  await until({ A: "paused" });
  await settle();
  assert.equal(queue.converting(), null);
  assert.equal(await state("B"), "waiting");
  assert.deepEqual(log, ["A:0"]);

  await queue.release();
  await until({ A: "ready", B: "ready" });
  // The fake starts a job from run 0 again: A's whole second job comes before B's.
  assert.deepEqual(log, ["A:0", "A:0", "A:1", "A:2", "B:0", "B:1"]);
});

test("a release before the run boundary cancels the hold's pause", async () => {
  let states = null;
  let pausingAfter = null;
  const { queue, storage, log, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id !== "A" || run !== 0) return;
      states = recordStates(storage, "A");
      queue.hold();
      queue.release();
      pausingAfter = queue.pausing("A");
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "ready", B: "ready" });
  assert.equal(pausingAfter, false);
  assert.ok(!states.includes("waiting") && !states.includes("paused") && states.at(-1) === "ready",
    `A's states after the hold: ${states.join(", ")}`);
  assert.deepEqual(log, ["A:0", "A:1", "A:2", "B:0", "B:1"]);
});

test("hold, release and hold again within one run pause the book at its boundary", async () => {
  let done = false;
  const { queue, log, state, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id !== "A" || run !== 0 || done) return;
      done = true;
      queue.hold();
      queue.release();
      queue.hold();
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused" });
  await settle();
  assert.deepEqual(log, ["A:0"]);
  assert.equal(await state("B"), "waiting");
  await queue.release();
  await until({ A: "ready", B: "ready" });
});

test("a Pause of the person before or during the hold stays a Pause after the release", async () => {
  for (const order of [["pause", "hold"], ["hold", "pause"]]) {
    let done = false;
    const { queue, log, state, until } = await setup({
      runs: { A: 3 },
      onRun: (id, run) => {
        if (id !== "A" || run !== 0 || done) return;
        done = true;
        for (const step of order) {
          if (step === "pause") queue.pause("A");
          else queue.hold();
        }
      },
    });
    await queue.enqueueBook("A");
    await queue.enqueueBook("B");
    await until({ A: "paused" });
    await queue.release();
    await until({ B: "ready" });
    await settle();
    assert.equal(await state("A"), "paused", order.join(" then "));
    assert.deepEqual(log, ["A:0", "B:0", "B:1"], order.join(" then "));
  }
});

test("a book that ends while held is not queued again by the release", async () => {
  const { queue, log, state, until } = await setup({
    runs: { A: 1 },
    onRun: (id, run) => {
      if (id === "A" && run === 0) queue.hold();
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "ready" });
  await settle();
  assert.equal(await state("B"), "waiting");
  assert.equal(queue.converting(), null);
  await queue.release();
  await until({ B: "ready" });
  await settle();
  assert.equal(await state("A"), "ready");
  assert.deepEqual(log, ["A:0", "B:0", "B:1"]);
});

test("a short job runs while the queue is held", async () => {
  const { queue, log, state, until } = await setup();
  queue.hold();
  await queue.enqueueBook("A");
  assert.equal(await queue.runShort(async () => { log.push("short"); return 1; }), 1);
  await settle();
  assert.equal(await state("A"), "waiting");
  assert.deepEqual(log, ["short"]);
  await queue.release();
  await until({ A: "ready" });
});

test("a book removed while held is not queued again by the release", async () => {
  let done = false;
  const { queue, log, shelf, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !done) {
        done = true;
        queue.hold();
      }
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused" });
  await queue.remove("A");
  await queue.release();
  await until({ B: "ready" });
  assert.equal(await shelf.get("A"), null);
  assert.deepEqual(log, ["A:0", "B:0", "B:1"]);
});

test("a release while the hold's pause is being written queues the book again", async () => {
  let done = false;
  let releasing = null;
  const { queue, storage, log, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !done) {
        done = true;
        queue.hold();
      }
    },
  });
  const write = storage.writeJson;
  storage.writeJson = async (path, value) => {
    // The release comes just before the job's own "paused" reaches storage.
    if (path === "shelf/A/meta.json" && value.state === "paused" && !releasing) releasing = queue.release();
    return write.call(storage, path, value);
  };
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "ready", B: "ready" });
  await releasing;
  assert.deepEqual(log, ["A:0", "A:0", "A:1", "A:2", "B:0", "B:1"]);
});

test("Try again on a chapter while its book converts leaves the book converting until it is ready", async (t) => {
  t.mock.method(console, "error", () => {});
  const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const entry = { ...catalogue.models.find((m) => m.id === "supertonic-3-f16"), referenceSpeed: 0.001 };
  const shelf = createShelf(createFakeStorage());
  const chapters = [1, 2, 3, 4].map((n) => ({ title: `C${n}`, text: "A.\n\nBb.\n\nCcc." }));
  const item = await shelf.addBook({
    book: { title: "B", author: "", language: "en", cover: null, chapters },
    language: "en", modelId: entry.id, voice: "M1", chunkCounts: [3, 3, 3, 3],
  });
  const realRun = fakeRunEngine({ sampleRate: entry.sampleRate });
  const audio = fakeAudio();
  let calls = 0;
  const deps = {
    shelf, entryFor: () => entry, ensureModel: async () => [],
    runEngine: async (opts) => {
      if (++calls === 1) throw new EngineRunError("boom", 1, []);
      await macrotask();
      return realRun(opts);
    },
    openSegmentEncoder: audio.openSegmentEncoder, joinSegments: audio.joinSegments,
  };
  const queue = createJobQueue({ shelf, convertBook: (id, o) => convertBook({ id, deps, ...o }), onChange: () => {} });
  const states = [];
  let retried = false;
  const updateChapter = shelf.updateChapter;
  shelf.updateChapter = async (id, i, patch) => {
    const out = await updateChapter(id, i, patch);
    if (patch.state === "failed" && !retried) {
      retried = true;
      // Try again on the failed chapter while chapters 2 to 4 convert.
      setImmediate(async () => {
        await updateChapter(id, i, { state: "waiting" });
        await queue.enqueueBook(id);
      });
    } else if (retried && patch.done !== undefined) states.push(out.state);
    return out;
  };
  await queue.enqueueBook(item.id);
  for (let i = 0; i < 2000 && (await shelf.get(item.id)).state !== "ready"; i++) await macrotask();
  assert.equal((await shelf.get(item.id)).state, "ready");
  assert.ok(retried && states.length > 0, "the retry happened while the book converted");
  assert.deepEqual([...new Set(states)], ["converting"]);
});

test("an engine that cannot start pauses the book once, with its chapters waiting", async () => {
  const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const entry = { ...catalogue.models.find((m) => m.id === "supertonic-3-f16"), referenceSpeed: 0.001 };
  const shelf = createShelf(createFakeStorage());
  const chapters = [1, 2, 3].map((n) => ({ title: `C${n}`, text: "A.\n\nBb." }));
  const item = await shelf.addBook({
    book: { title: "B", author: "", language: "en", cover: null, chapters },
    language: "en", modelId: entry.id, voice: "M1", chunkCounts: [2, 2, 2],
  });
  const audio = fakeAudio();
  let calls = 0;
  const deps = {
    shelf, entryFor: () => entry, ensureModel: async () => [],
    runEngine: async () => {
      calls++;
      throw new EngineRunError("[object Object]", null, [], false);
    },
    openSegmentEncoder: audio.openSegmentEncoder, joinSegments: audio.joinSegments,
  };
  const changes = [];
  const queue = createJobQueue({ shelf, convertBook: (id, o) => convertBook({ id, deps, ...o }), onChange: (c) => changes.push(c) });
  await queue.enqueueBook(item.id);
  for (let i = 0; i < 2000 && (await shelf.get(item.id)).state !== "paused"; i++) await macrotask();
  await settle();
  const stored = await shelf.get(item.id);
  assert.equal(stored.state, "paused");
  assert.deepEqual(stored.chapters.map((c) => c.state), ["waiting", "waiting", "waiting"]);
  assert.equal(calls, 1);
  assert.equal(changes.filter((c) => c.error instanceof EngineStartError).length, 1);
});

test("a storage error inside release does not stop the next book from starting", async () => {
  let held = false;
  const { queue, storage, until } = await setup({
    runs: { A: 3 },
    onRun: (id, run) => {
      if (id === "A" && run === 0 && !held) {
        held = true;
        queue.hold();
      }
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused" });
  const readJson = storage.readJson;
  let failed = false;
  storage.readJson = async (path) => {
    if (!failed && path === "shelf/A/meta.json") {
      failed = true;
      throw new Error("a storage read failed");
    }
    return readJson.call(storage, path);
  };
  await assert.rejects(queue.release(), /a storage read failed/);
  await until({ B: "ready" });
});

/** A book of `count` chapters on a fake shelf, and a queue that runs the real convertBook with `deps` over fakes. */
async function realQueue({ count = 2, onChange = () => {}, ...extra } = {}) {
  const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const entry = { ...catalogue.models.find((m) => m.id === "supertonic-3-f16"), referenceSpeed: 0.001 };
  const storage = createFakeStorage();
  const shelf = createShelf(storage);
  const chapters = Array.from({ length: count }, (_, i) => ({ title: `C${i + 1}`, text: "A.\n\nBb." }));
  const item = await shelf.addBook({
    book: { title: "B", author: "", language: "en", cover: null, chapters },
    language: "en", modelId: entry.id, voice: "M1", chunkCounts: chapters.map(() => 2),
  });
  const audio = fakeAudio();
  const deps = {
    shelf, entryFor: () => entry, ensureModel: async () => [], runEngine: fakeRunEngine({ sampleRate: entry.sampleRate }),
    openSegmentEncoder: audio.openSegmentEncoder, joinSegments: audio.joinSegments, ...extra,
  };
  const changes = [];
  const queue = createJobQueue({
    shelf, convertBook: (id, o) => convertBook({ id, deps, ...o }),
    onChange: (change) => { changes.push(change); onChange(change); },
  });
  const stored = () => shelf.get(item.id);
  /** Waits until the book's state is `state`. */
  const until = async (state) => {
    for (let i = 0; i < 2000 && (await stored())?.state !== state; i++) await macrotask();
    assert.equal((await stored())?.state, state);
  };
  return { id: item.id, shelf, storage, deps, queue, changes, stored, until };
}

test("a Pause during the model download stops the download, and Continue downloads on", async () => {
  const signals = [];
  let begun = () => {};
  const downloading = new Promise((resolve) => { begun = resolve; });
  const { id, queue, stored, until } = await realQueue({
    ensureModel: (_model, { signal }) => {
      signals.push(signal);
      if (signals.length > 1) return Promise.resolve([]);
      begun();
      // A download that only an abort ends, like a long one on a slow line.
      return new Promise((_, reject) => signal.addEventListener("abort",
        () => reject(new ModelStoreError("aborted", "download aborted")), { once: true }));
    },
  });
  await queue.enqueueBook(id);
  await downloading;
  await queue.pause(id);
  await until("paused");
  assert.equal(queue.converting(), null);
  assert.deepEqual((await stored()).chapters.map((c) => c.state), ["waiting", "waiting"]);
  await queue.enqueueBook(id);
  await until("ready");
  assert.equal(signals.length, 2);
});

test("the same error twice in one chapter fails that chapter, and the book goes on", async (t) => {
  t.mock.method(console, "error", () => {});
  const fakes = fakeAudio();
  const { id, queue, changes, stored, until } = await realQueue({
    joinSegments: async (input) => {
      if (input.title === "C1") throw new Error("the disk is full");
      return fakes.joinSegments(input);
    },
  });
  await queue.enqueueBook(id);
  await until("paused");
  assert.deepEqual((await stored()).chapters.map((c) => c.state), ["waiting", "waiting"]);
  // Continue: the same error in the same chapter.
  await queue.enqueueBook(id);
  await until("failed");
  const { chapters } = await stored();
  assert.deepEqual(chapters.map((c) => c.state), ["failed", "ready"]);
  assert.equal(chapters[0].error, "the disk is full");
  assert.equal(changes.filter((c) => c.error).length, 1, "the book's message shows once");
});

test("an engine that cannot start pauses the book again at each Continue, its chapters waiting", async () => {
  const { id, queue, changes, stored, until } = await realQueue({
    runEngine: async () => { throw new EngineRunError("no engine", null, [], false); },
  });
  for (let round = 1; round <= 2; round++) {
    await queue.enqueueBook(id);
    await until("paused");
    await settle();
    assert.deepEqual((await stored()).chapters.map((c) => c.state), ["waiting", "waiting"]);
    assert.equal(changes.filter((c) => c.error instanceof EngineStartError).length, round);
  }
});

test("a repeated engine error pauses the book once, its chapters waiting", async (t) => {
  t.mock.method(console, "error", () => {});
  const { id, queue, changes, stored, until } = await realQueue({
    runEngine: async () => { throw new EngineRunError("out of memory", 1, [], true); },
  });
  for (let round = 1; round <= 2; round++) {
    await queue.enqueueBook(id);
    await until("paused");
    await settle();
    assert.deepEqual((await stored()).chapters.map((c) => c.state), ["waiting", "waiting"]);
    assert.equal(changes.filter((c) => c.error?.name === "EngineRepeatError").length, round);
  }
});

test("a full disk is not counted twice: the chapter stays waiting", async () => {
  const fakes = fakeAudio();
  const { id, queue, stored, until } = await realQueue({
    joinSegments: async (input) => {
      if (input.title === "C1") throw new DOMException("full", "QuotaExceededError");
      return fakes.joinSegments(input);
    },
  });
  for (let round = 0; round < 2; round++) {
    await queue.enqueueBook(id);
    await until("paused");
    await settle();
    assert.deepEqual((await stored()).chapters.map((c) => c.state), ["waiting", "waiting"]);
  }
});

/**
 * Holds the storage write of a "waiting" state (one that `matches` too) until `open()`, so a call can land while it
 * is written.
 */
function holdWaitingWrite(storage, matches = () => true) {
  const writeJson = storage.writeJson;
  let open = () => {};
  const gate = new Promise((resolve) => { open = resolve; });
  let written = () => {};
  const writing = new Promise((resolve) => { written = resolve; });
  storage.writeJson = async (path, value) => {
    if (value?.state === "waiting" && matches(value)) {
      written();
      await gate;
    }
    return writeJson.call(storage, path, value);
  };
  return { open, writing };
}

test("a Pause while Continue writes the state keeps the book paused", async () => {
  const { queue, storage, log, state } = await setup();
  const hold = holdWaitingWrite(storage);
  const enqueuing = queue.enqueueBook("A");
  await hold.writing;
  const pausing = queue.pause("A");
  hold.open();
  await Promise.all([enqueuing, pausing]);
  await settle();
  assert.equal(await state("A"), "paused");
  assert.deepEqual(log, []);
});

test("a Remove while Continue writes the state removes the book without an error", async () => {
  const { queue, storage, log, changes, state } = await setup();
  const hold = holdWaitingWrite(storage);
  const enqueuing = queue.enqueueBook("A");
  await hold.writing;
  const removing = queue.remove("A");
  hold.open();
  await Promise.all([enqueuing, removing]);
  await settle();
  assert.equal(await state("A"), undefined);
  assert.equal(log.includes("A:0"), false);
  assert.deepEqual(changes.filter((c) => c.error), []);
});

test("a Pause during a restart's reset keeps the book paused", async () => {
  let open = () => {};
  const gate = new Promise((resolve) => { open = resolve; });
  let resetting = () => {};
  const inReset = new Promise((resolve) => { resetting = resolve; });
  const { queue, log, state } = await setup({ items: [itemOf("A", 0)] });
  const restarting = queue.restart("A", async () => {
    resetting();
    await gate;
  });
  await inReset;
  const pausing = queue.pause("A");
  open();
  await Promise.all([restarting, pausing]);
  await settle();
  assert.equal(await state("A"), "paused");
  assert.deepEqual(log, []);
});

test("an AbortError that the queue did not cause pauses the book like any error", async () => {
  const error = abortError();
  const { queue, changes, until } = await setup({ fail: { A: error } });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ A: "paused", B: "ready" });
  assert.ok(changes.some((c) => c.id === "A" && c.error === error), "the error reached onChange");
});

test("a lock request that fails rejects the waiting short jobs", async (t) => {
  t.mock.method(console, "error", () => {});
  const shelf = createShelf(createFakeStorage());
  const queue = createJobQueue({
    shelf, convertBook: async () => "ready", runExclusive: async () => { throw new Error("no lock"); },
  });
  let outcome = "pending";
  queue.runShort(async () => 1).then(() => { outcome = "resolved"; }, (e) => { outcome = e.message; });
  await settle();
  assert.equal(outcome, "no lock");
});

test("a pause write that fails after a book error is logged", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { queue, storage, changes, until } = await setup({ fail: { A: new ModelStoreError("http", "x") } });
  const writeJson = storage.writeJson;
  const writeError = new Error("the disk is full");
  storage.writeJson = async (path, value) => {
    if (value?.state === "paused") throw writeError;
    return writeJson.call(storage, path, value);
  };
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ B: "ready" });
  assert.ok(logged.mock.calls.some((call) => call.arguments.includes(writeError)), "the write error is logged");
  assert.ok(changes.some((c) => c.id === "A" && c.error), "the book's own error still shows");
});

test("Try again on the book in work after another tab removed it does nothing", async (t) => {
  t.mock.method(console, "error", () => {});
  let retried = null;
  const { queue, storage, until } = await setup({
    onRun: (id, run) => {
      if (id !== "A" || run !== 0) return;
      retried = storage.remove("shelf/A/meta.json").then(() => queue.enqueueBook("A"));
    },
  });
  await queue.enqueueBook("A");
  await queue.enqueueBook("B");
  await until({ B: "ready" });
  await retried;
});

test("a Pause while a repeated error's failed chapter is written keeps the book paused", async (t) => {
  t.mock.method(console, "error", () => {});
  const fakes = fakeAudio();
  const { id, queue, storage, stored, until } = await realQueue({
    joinSegments: async (input) => {
      if (input.title === "C1") throw new Error("the disk is full");
      return fakes.joinSegments(input);
    },
  });
  await queue.enqueueBook(id);
  await until("paused");
  // The second time fails chapter 1 and writes the book "waiting"; the Pause lands during that write.
  const hold = holdWaitingWrite(storage, (value) => value.chapters.some((c) => c.state === "failed"));
  await queue.enqueueBook(id);
  await hold.writing;
  await queue.pause(id);
  hold.open();
  await settle();
  await until("paused");
  assert.deepEqual((await stored()).chapters.map((c) => c.state), ["failed", "waiting"]);
  assert.equal(queue.converting(), null);
});

test("a transcript added after a book waits for the book", async () => {
  const { queue, log, until, open } = await setup({
    gated: true,
    items: [itemOf("A", 0), transcriptOf("T", 1)],
    runs: { A: 1 },
    convertTranscript: ({ shelf, log }) => async (id) => {
      log.push(`${id}:transcript`);
      await shelf.update(id, { state: "ready" });
      return "ready";
    },
  });
  await queue.enqueueBook("T");
  await queue.enqueueBook("A");
  open();
  await until({ A: "ready", T: "ready" });
  assert.deepEqual(log, ["A:0", "T:transcript"]);
});

test("an interrupted transcript is paused, and its converting part is waiting again", async () => {
  const parts = [{ state: "ready" }, { state: "converting" }];
  const { shelf, queue } = await setup({ items: [transcriptOf("T", 0, { state: "converting", parts }), transcriptOf("N", 1, { state: "waiting" })] });
  await queue.recover();
  assert.deepEqual((await shelf.get("T")).parts.map((p) => p.state), ["ready", "waiting"]);
  assert.equal((await shelf.get("T")).state, "paused");
  // Not cut yet: nothing to reset.
  const none = await shelf.get("N");
  assert.equal(none.state, "paused");
  assert.equal(none.parts, null);
});

test("an engine failure marks the transcript's converting part failed, with the reason", async (t) => {
  t.mock.method(console, "error", () => {});
  const error = new Error("the engine stopped");
  const { shelf, queue, until } = await setup({
    items: [transcriptOf("T", 0, { parts: [{ state: "ready" }, { state: "waiting" }] })],
    convertTranscript: ({ shelf }) => async (id) => {
      const { parts } = await shelf.get(id);
      if (parts.every((p) => p.state !== "waiting")) return "ready";
      await shelf.update(id, { parts: parts.map((p) => (p.state === "waiting" ? { ...p, state: "converting" } : p)) });
      throw error;
    },
  });
  await queue.enqueueBook("T");
  await until({ T: "paused" });
  // The same error twice in one part fails that part.
  await queue.enqueueBook("T");
  await until({ T: "waiting" });
  await settle();
  const { parts } = await shelf.get("T");
  assert.deepEqual(parts.map((p) => p.state), ["ready", "failed"]);
  assert.equal(parts[1].error, "the engine stopped");
});
