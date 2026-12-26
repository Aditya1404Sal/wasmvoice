import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import { abortError } from "../site/js/abort.js";
import { HelperError, REFUSED } from "../site/js/transcribe/helper-client.js";
import { createHelperDialog } from "../site/js/ui/helper-dialog.js";
import { canStart, createTranscribeTool, progressLine, transcriptSpace } from "../site/js/ui/transcribe-tool.js";

test("Start waits for a language and a file or link", () => {
  const file = { name: "talk.mp3" };
  const link = "https://youtu.be/abc";
  assert.equal(canStart({ language: "", file, link: "" }), false, "a file, no language");
  assert.equal(canStart({ language: "", file: null, link }), false, "a link, no language");
  assert.equal(canStart({ language: "mr", file: null, link: "" }), false, "a language, nothing in");
  assert.equal(canStart({ language: "mr", file: null, link: "   " }), false, "a language, only spaces in the link field");
  assert.equal(canStart({ language: "mr", file, link: "" }), true, "a file and a language");
  assert.equal(canStart({ language: "mr", file: null, link }), true, "a link and a language");
  // A link whose audio came with Get waits on the shelf for its language.
  assert.equal(canStart({ language: "mr", file: null, link: "", item: { id: "t1" } }), true, "a link that is in");
  assert.equal(canStart({ language: "", file: null, link: "", item: { id: "t1" } }), false, "a link that is in, no language");
});

test("the progress line reads like the spec", () => {
  const parts = (done, total, left) => progressLine({ phase: "parts", doneSeconds: done, totalSeconds: total, leftSeconds: left });
  assert.equal(parts(4320, 11100, 1500), "1 h 12 min of 3 h 05 min · 25 min left");
  // No "left" part before the first part is done.
  assert.equal(parts(4320, 11100, null), "1 h 12 min of 3 h 05 min");
  assert.equal(parts(0, 2700, null), "0 min of 45 min");
  assert.equal(parts(600, 2700, 3700), "10 min of 45 min · 1 h 02 min left");
  // A part of a minute left counts as a minute.
  assert.equal(parts(2690, 2700, 10), "44 min of 45 min · 1 min left");
  assert.equal(parts(2700, 2700, 0), "45 min of 45 min");
  assert.equal(parts(0, 6, null), "0 s of 6 s");
  assert.equal(parts(3, 6, 2.2), "3 s of 6 s · 3 s left");
  // While the file is read its length is not known yet.
  assert.equal(progressLine({ phase: "reading", doneSeconds: 750, totalSeconds: null, leftSeconds: null }), "Reading the audio: 12 min");
  assert.equal(progressLine({ phase: "reading", doneSeconds: 4, totalSeconds: null, leftSeconds: null }), "Reading the audio: 4 s");
  assert.equal(progressLine({ phase: "model", loadedBytes: 5e8, totalBytes: 1715217344 }),
    "Getting the speech-to-text model: 500 MB of 1.72 GB (one time)");
  assert.equal(progressLine({ phase: "download", loadedBytes: 12e6, totalBytes: 140e6 }), "Getting the audio: 12 MB of 140 MB");
  assert.equal(progressLine({ phase: "download", loadedBytes: 12e6, totalBytes: null }), "Getting the audio: 12 MB");
});

test("a transcript needs room for its parts at the peak and twice the models it does not have yet", () => {
  // 3 hours: 16 kHz parts are 345.6 MB, the 44.1 kHz parts of a song 952.56 MB.
  assert.deepEqual(transcriptSpace({ seconds: 10800, separate: false, missingBytes: 0 }), { model: 0, output: 345_600_000 });
  assert.deepEqual(transcriptSpace({ seconds: 10800, separate: true, missingBytes: 1_966_966_272 }),
    { model: 3_933_932_544, output: 952_560_000 });
  // A length that is not known counts as 3 hours.
  assert.deepEqual(transcriptSpace({ seconds: null, separate: false, missingBytes: 0 }), { model: 0, output: 345_600_000 });
  // Parts already on the shelf need no more output room.
  assert.deepEqual(transcriptSpace({ seconds: 10800, separate: true, missingBytes: 5, partsStored: true }), { model: 10, output: 0 });
});

// A minimal DOM: the elements that createTranscribeTool reads and writes.
class Opt {
  constructor(label, value) { this.textContent = label; this.value = value; this.disabled = false; }
}
class El {
  constructor() {
    this.children = [];
    this._value = "";
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.textContent = "";
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  get options() { return this.children.filter((c) => c instanceof Opt); }
  replaceChildren(...c) {
    this.children = c;
    if (c[0] instanceof Opt) this._value = c[0].value;
  }
  get value() { return this._value; }
  set value(v) { this._value = this.options.length === 0 || this.options.some((o) => o.value === v) ? v : ""; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  removeEventListener() {}
  removeAttribute() {}
  contains() { return false; }
  click() {}
  showModal() {}
  close() {}
}

/** Waits until `check` is true, as a page waits for a change. */
async function until(check, what) {
  for (let n = 0; n < 200; n++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`waited for ${what}`);
}

/**
 * A Transcribe tab over an in-memory shelf, a queue that records what joins it, and a helper whose first download
 * stops after a few bytes.
 */
function tab(options = {}) {
  const els = new Map();
  globalThis.document = {
    getElementById: (id) => { if (!els.has(id)) els.set(id, new El()); return els.get(id); },
    createElement: () => new El(),
    addEventListener() {},
  };
  globalThis.Option = Opt;
  const $ = (id) => document.getElementById(id);
  const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
  const storage = options.storage ?? createFakeStorage();
  const shelf = createShelf(storage);
  // Every state that meta.json of a transcript had on disk, in order.
  const states = [];
  const writeJson = storage.writeJson.bind(storage);
  storage.writeJson = async (path, value) => {
    if (value?.kind === "transcript") states.push(value.state);
    return writeJson(path, value);
  };
  const queued = [];
  const queue = { enqueueBook: async (id) => { queued.push(id); }, pause: async () => {}, remove: (id) => shelf.remove(id), pausing: () => false };
  let downloads = 0;
  const helper = options.helper ?? {
    helperStatus: async () => ({ ok: true, ytDlp: "2026.12.01" }),
    async fetchLinkAudio() {
      const first = ++downloads === 1;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(8).fill(7));
          if (first) controller.error(new HelperError("stopped"));
          else controller.close();
        },
      });
      return { title: "A talk", seconds: 42, type: "audio/webm", bytes: 16, stream };
    },
    updateYtDlp: async () => ({ ytDlp: "2026.12.02" }),
  };
  const selection = { id: null, seq: 0 };
  const memory = new Map();
  let tool;
  const refresh = async () => tool.show((await shelf.list()).filter((i) => i.kind === "transcript"));
  tool = createTranscribeTool({
    catalogue, shelf, queue, selection, helper,
    store: { isStored: options.isStored ?? (async () => true) },
    storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) },
    checkSpace: options.checkSpace ?? (async () => {}),
    showTool() {},
    refreshLater: () => { refresh(); },
  });
  return { $, shelf, states, queued, tool, refresh, onlyItem: async () => (await shelf.list()).find((i) => i.kind === "transcript") };
}

test("Try again after a stopped Get download gets the audio again and brings the transcript back to Start", async () => {
  const { $, states, queued, onlyItem } = tab();
  // Get needs no language: the select still asks for one.
  $("transcribe-link").value = "https://youtu.be/abc";
  $("transcribe-link").listeners.input();
  assert.equal($("transcribe-language").value, "");
  await $("transcribe-get").onclick();
  let item = await onlyItem();
  assert.equal(item.state, "failed", "the stopped download fails the transcript");
  assert.equal(item.source.file, undefined);

  $("transcribe-retry").onclick();
  await until(async () => (await onlyItem()).source.file === "source.webm", "the audio again");
  await until(async () => queued.length > 0 || (await onlyItem()).state === "choosing", "Start or the queue");
  assert.deepEqual(queued, [], "Try again queued a transcript that never went through Start");
  assert.ok(!states.includes("waiting"), `a Get transcript was stored as waiting: ${states.join(", ")}`);

  // Start queues it with the choices of the form.
  $("transcribe-language").value = "mr";
  $("transcribe-language").onchange();
  $("transcribe-separate").checked = true;
  assert.equal($("transcribe-start").disabled, false, "Start is off");
  await $("transcribe-start").onclick();
  item = await onlyItem();
  assert.deepEqual(queued, [item.id]);
  assert.deepEqual([item.language, item.separate], ["mr", true]);
});

test("Continue on a transcript with stored parts asks room only for the models it does not have", async () => {
  const needs = [];
  const { $, shelf, queued, tool, refresh } = tab({ checkSpace: async (need) => { needs.push(need); }, isStored: async () => true });
  const added = await shelf.addTranscript({
    title: "A talk", language: "en", modelId: "whisper-large-v3-q8", separate: false,
    source: { type: "file", name: "talk.mp3" },
  });
  const item = await shelf.update(added.id, {
    state: "paused",
    parts: [{ start: 0, seconds: 600, state: "ready" }, { start: 600, seconds: 600, state: "waiting" }],
  });
  await refresh();
  tool.select(item);
  await refresh();
  $("transcribe-continue").onclick();
  await until(async () => queued.length > 0, "the queue");
  assert.deepEqual(needs, [{ model: 0, output: 0 }]);
});

test("Continue on a transcript that never went through Start brings it back to Start", async () => {
  const { $, shelf, queued, tool, refresh } = tab();
  // A Get transcript stopped by a reload: paused, with its audio, and no language chosen.
  const added = await shelf.addTranscript({
    title: "A talk", language: "", modelId: "whisper-large-v3-q8", separate: false,
    source: { type: "link", name: "A talk", url: "https://youtu.be/abc", seconds: 42 },
  });
  await shelf.saveFile(added.id, "source.webm", new Uint8Array(8));
  const item = await shelf.update(added.id, (latest) => ({ state: "paused", source: { ...latest.source, file: "source.webm" } }));
  await refresh();
  tool.select(item);
  await refresh();
  assert.equal($("transcribe-continue").hidden, false, "Continue is hidden");
  $("transcribe-continue").onclick();
  await until(async () => queued.length > 0 || (await shelf.get(item.id)).state === "choosing", "Start or the queue");
  assert.deepEqual(queued, [], "Continue queued a transcript that never went through Start");
  assert.equal($("transcribe-start").disabled, true, "Start without a language");
});

test("a transcript's error stays after a reload until Continue", async () => {
  const storage = createFakeStorage();
  const first = tab({ storage, checkSpace: async (need, short) => { throw short; } });
  const added = await first.shelf.addTranscript({
    title: "A talk", language: "en", modelId: "whisper-large-v3-q8", separate: false,
    source: { type: "file", name: "talk.mp3" },
  });
  const item = await first.shelf.update(added.id, { state: "paused", parts: [{ start: 0, seconds: 600, state: "ready" }] });
  await first.refresh();
  first.tool.select(item);
  await first.refresh();
  const short = "There is not enough space on this device for this transcript.";
  first.$("transcribe-continue").onclick();
  await until(() => first.$("transcribe-status").textContent === short, "the message");
  await until(async () => (await first.shelf.get(item.id)).error === short, "the stored error");

  const second = tab({ storage });
  await second.refresh();
  second.tool.select(await second.shelf.get(item.id));
  await second.refresh();
  assert.equal(second.$("transcribe-status").textContent, short);

  second.$("transcribe-continue").onclick();
  await until(async () => second.queued.length > 0, "the queue");
  assert.equal(second.$("transcribe-status").textContent, "");
  assert.equal((await second.shelf.get(item.id)).error, undefined);
});

test("the console gets a transcript's error with its code and helper line", async () => {
  const error = new HelperError("yt-dlp", "ERROR: x");
  const helper = {
    helperStatus: async () => ({ ok: true, ytDlp: "2026.12.01" }),
    fetchLinkAudio: async () => { throw error; },
    updateYtDlp: async () => ({ ytDlp: "2026.12.02" }),
  };
  const { $, shelf, tool, refresh } = tab({ helper });
  const added = await shelf.addTranscript({
    title: "A talk", language: "", modelId: "whisper-large-v3-q8", separate: false,
    source: { type: "link", name: "A talk", url: "https://youtu.be/abc", seconds: 42 },
  });
  const item = await shelf.update(added.id, { state: "failed" });
  await refresh();
  tool.select(item);
  await refresh();
  const calls = [];
  const original = console.error;
  console.error = (...args) => { calls.push(args); };
  try {
    $("transcribe-retry").onclick();
    await until(() => calls.length > 0, "the console line");
  } finally {
    console.error = original;
  }
  assert.deepEqual(calls, [["wasmvoice transcribe:", {
    id: item.id, code: "yt-dlp", line: "ERROR: x", message: "yt-dlp could not get this video: ERROR: x",
  }, error]]);
});

test("Get says it gets the video's details, and Cancel stops the request", async () => {
  let signal;
  const helper = {
    helperStatus: async () => ({ ok: true, ytDlp: "2026.12.01" }),
    fetchLinkAudio: (url, options) => new Promise((_, reject) => {
      signal = options.signal;
      signal.addEventListener("abort", () => reject(abortError()));
    }),
    updateYtDlp: async () => ({ ytDlp: "2026.12.02" }),
  };
  const { $, onlyItem } = tab({ helper });
  $("transcribe-link").value = "https://youtu.be/abc";
  $("transcribe-link").listeners.input();
  const getting = $("transcribe-get").onclick();
  await until(() => $("transcribe-status").textContent === "Getting the video's details." && !$("transcribe-cancel").hidden, "the status and Cancel");
  $("transcribe-cancel").onclick();
  await getting;
  assert.equal($("transcribe-status").textContent, "");
  assert.equal($("transcribe-cancel").hidden, true);
  assert.equal($("transcribe-link").value, "https://youtu.be/abc");
  assert.equal($("transcribe-get").disabled, false);
  assert.equal(await onlyItem(), undefined);
  assert.equal(signal.aborted, true);
});

const waitingHelper = (seen) => ({
  helperStatus: async () => ({ ok: true, ytDlp: "2026.12.01" }),
  fetchLinkAudio: (url, options) => new Promise((_, reject) => {
    seen.signal = options.signal;
    options.signal.addEventListener("abort", () => reject(abortError()));
  }),
  updateYtDlp: async () => ({ ytDlp: "2026.12.02" }),
});

test("while Get waits, the details line wins over the error of the transcript on view, and the error comes back after Cancel", async () => {
  const { $, shelf, tool, refresh } = tab({ helper: waitingHelper({}) });
  const added = await shelf.addTranscript({
    title: "A talk", language: "en", modelId: "whisper-large-v3-q8", separate: false,
    source: { type: "file", name: "talk.mp3" },
  });
  const item = await shelf.update(added.id, { state: "paused", error: "There is not enough space on this device for this transcript." });
  await refresh();
  tool.select(item);
  await refresh();
  assert.equal($("transcribe-status").textContent, "There is not enough space on this device for this transcript.");
  $("transcribe-link").value = "https://youtu.be/abc";
  $("transcribe-link").listeners.input();
  const getting = $("transcribe-get").onclick();
  await until(() => $("transcribe-status").textContent === "Getting the video's details." && !$("transcribe-cancel").hidden, "the details line and Cancel");
  $("transcribe-cancel").onclick();
  await getting;
  assert.equal($("transcribe-status").textContent, "There is not enough space on this device for this transcript.");
  assert.equal($("transcribe-cancel").hidden, true);
});

test("Try again on a link transcript without audio clears its stored error before the details step", async () => {
  const { $, shelf, tool, refresh } = tab({ helper: waitingHelper({}) });
  const added = await shelf.addTranscript({
    title: "A talk", language: "", modelId: "whisper-large-v3-q8", separate: false,
    source: { type: "link", name: "A talk", url: "https://youtu.be/abc", seconds: 42 },
  });
  const item = await shelf.update(added.id, { state: "failed", error: "The helper stopped." });
  await refresh();
  tool.select(item);
  await refresh();
  assert.equal($("transcribe-retry").hidden, false);
  $("transcribe-retry").onclick();
  await until(() => !$("transcribe-cancel").hidden, "the details step");
  assert.equal((await shelf.get(item.id)).error, undefined, "the stored error stayed during the wait");
  await refresh();
  assert.equal($("transcribe-retry").hidden, true, "Try again shows again during the wait");
  $("transcribe-cancel").onclick();
});

test("the dialog says when the helper refuses the page, and waits on", async () => {
  const { $ } = tab();
  const answers = [{ ok: false, refused: true }, { ok: false, refused: true }, { ok: true, ytDlp: "x" }];
  const seen = [];
  const status = async () => { seen.push($("helper-status").textContent); return answers.shift(); };
  const dialog = createHelperDialog({ status, pollMs: 5 });
  const answer = await dialog.waitForHelper();
  assert.deepEqual(answer, { ok: true, ytDlp: "x" });
  assert.deepEqual(seen.slice(1), [REFUSED, REFUSED]);
  assert.equal($("helper-status").textContent, "The helper is ready.");
});
