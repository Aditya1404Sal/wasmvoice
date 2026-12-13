// docs/try/stage-1.md Part A as browser checks. The checks run in order on one page and build on
// each other: check 1 makes the English narration that checks 2, 3, 4 and 8 use.
import { readFile } from "node:fs/promises";
import { parseWav } from "../../site/js/audio/wav.js";
import { SILENCE_RMS } from "../../tools/browser/audio-check.mjs";

const PARAGRAPH = "The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. " +
  "At the top he lit the great lamp, and its slow beam swept across the dark water, guiding the fishing boats safely home through the cold autumn fog.";
const TEST_TEXT = [PARAGRAPH, PARAGRAPH, PARAGRAPH].join("\n\n");
const FRENCH = "Le gardien du phare montait chaque soir l’escalier étroit, en comptant chaque marche par habitude.";
// The shelf's title rule: the first 40 characters, then "…".
const ENGLISH_TITLE = TEST_TEXT.replace(/\s+/g, " ").slice(0, 40) + "…";

const READY = "The narration is ready.";
const STOPPED = "Stopped.";
const MODEL_LINE = /^Getting the voice model: (\d+) of 298 MB \(one time\)$/;
const ENGLISH_STATE = /^ready · (\d+ s|\d+ min \d+ s) · English$/;
const LAB_SPEAK = "Speak with Supertonic 3";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const js = (value) => JSON.stringify(value);

/** Opens the Text tool and waits until it has started. */
async function openTextTool(page, site) {
  await page.goto(site);
  const state = await page.waitFor(`(() => {
    if (document.getElementById("app")?.hidden === false) return "started";
    return document.getElementById("app") && !/could not start/.test(document.getElementById("loading")?.textContent ?? "") ? "" : "failed";
  })()`, { what: "the Text tool to start" });
  if (state !== "started") throw new Error(`the page did not start: ${await page.visibleText()}`);
}

/** From now on, records each text that #status shows in window.__statusSeen. */
async function watchStatus(page) {
  await page.eval(`(() => {
    const status = document.getElementById("status");
    window.__statusObserver?.disconnect();
    const seen = window.__statusSeen = [status.textContent];
    window.__statusObserver = new MutationObserver(() => {
      if (seen.at(-1) !== status.textContent) seen.push(status.textContent);
    });
    window.__statusObserver.observe(status, { childList: true, characterData: true, subtree: true });
  })()`);
}

/** Waits until a Make has ended (ready, stopped or an error) and #make works again. */
async function waitForEnd(page, timeout) {
  await page.waitFor(`(() => {
    const status = document.getElementById("status");
    const ended = status.classList.contains("error") || [${js(READY)}, ${js(STOPPED)}].includes(status.textContent);
    return ended && !document.getElementById("make").disabled;
  })()`, { timeout, what: "the end of Make the audio" });
  return {
    text: await page.text("#status"),
    details: await page.text("#details-text"),
    seen: await page.eval("window.__statusSeen ?? []"),
  };
}

/** Clicks Make the audio and waits for the end. */
async function make(page, timeout = 180_000) {
  await watchStatus(page);
  await page.click("#make");
  return waitForEnd(page, timeout);
}

/** @returns {Promise<{ title: string, state: string }[]>} the shelf rows, newest first */
const shelfRows = (page) => page.eval(`[...document.querySelectorAll("#shelf-list .item")].map((li) => ({
  title: li.querySelector(".item-title").textContent,
  state: li.querySelector(".item-state").textContent,
}))`);

/** Calls `read` until `test` accepts its value, and returns that value. */
async function poll(read, test, what, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (test(value)) return value;
    if (Date.now() > deadline) throw new Error(`waited ${timeout / 1000} s for ${what}; last: ${js(value)}`);
    await sleep(200);
  }
}

const waitForShelf = (page, test, what) => poll(() => shelfRows(page), test, what);

const isEnglish = (row) => row.title === ENGLISH_TITLE && ENGLISH_STATE.test(row.state);
/** The newest row of the English test narration, or -1. */
const englishRow = (rows) => rows.findIndex(isEnglish);
const rowSelector = (index) => `#shelf-list > li:nth-child(${index + 1})`;

async function waitUntilPlaying(page) {
  await page.waitFor(`(() => { const a = document.getElementById("audio"); return !a.paused && a.currentTime > 0; })()`,
    { timeout: 5000, what: "#audio to play" });
}

/** Gives the element that `find` (a page expression) returns a data-check attribute, for click(). */
async function mark(page, find, name) {
  const found = await page.eval(`(() => { const el = ${find}; if (el) el.dataset.check = ${js(name)}; return !!el; })()`);
  if (!found) throw new Error(`no element for ${name}`);
  return `[data-check=${js(name)}]`;
}

/** Waits until the lab's #status says "<task>: done." (or failed) and returns it. */
async function labStatus(page, task, timeout) {
  return page.waitFor(`(() => {
    const text = document.getElementById("status").textContent;
    return text === ${js(`${task}: done.`)} || text.startsWith(${js(`${task}: failed.`)}) ? text : "";
  })()`, { timeout, what: `the lab status "${task}: done."` });
}

async function openLab(page, site) {
  await page.goto(`${site}lab/`);
  await page.waitFor(`document.getElementById("status")?.textContent === "Ready."`, { what: "the lab to be ready" });
}

/** Whether the page's own model store already holds Supertonic 3 (a phone may have it from earlier runs). */
const modelStored = (page) => page.eval(`(async () => {
  const [{ findModel }, { createModelStore }, { createOpfsStorage }] = await Promise.all([
    import("/js/catalogue/catalogue.js"), import("/js/store/model-store.js"), import("/js/store/opfs.js")]);
  const entry = findModel(await (await fetch("/catalogue.json")).json(), "supertonic-3-f16");
  return createModelStore({ storage: await createOpfsStorage() }).isStored(entry);
})()`);

/** The MB number of the storage line ("312 MB used in this browser" or "1.2 GB ..."). */
async function storageMb(page) {
  const line = await page.text("#storage");
  const m = /^(\d+(?:\.\d+)?) (MB|GB) used in this browser$/.exec(line);
  if (!m) throw new Error(`the storage line is ${js(line)}`);
  return Number(m[1]) * (m[2] === "GB" ? 1024 : 1);
}

export const checks = [
  {
    name: "make the audio",
    phone: true,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      assert.equal(await page.eval(`document.getElementById("language").value`), "en");
      assert.equal(await page.eval(`document.getElementById("voice").value`), "M1");
      const before = await shelfRows(page);
      // The model line shows only when the model is downloaded ("one time").
      const storedBefore = await modelStored(page);
      await page.fill("#text", TEST_TEXT);
      const end = await make(page);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      const model = end.seen.filter((t) => MODEL_LINE.test(t));
      const speech = end.seen.filter((t) => /^Making the audio: \d+ of 3 parts$/.test(t));
      log(`model stored before: ${storedBefore ? "yes" : "no"}; ${model.length} model lines` +
        `${model.length ? ` (${model[0]} ... ${model.at(-1)})` : ""}; ${speech.join(", ")}`);
      if (storedBefore) assert.equal(model.length, 0, `a model line for a stored model; seen: ${end.seen.join(" | ")}`);
      else assert.ok(model.length > 0, `no model line; seen: ${end.seen.join(" | ")}`);
      assert.ok(speech.length > 0, `no "Making the audio: N of 3 parts"; seen: ${end.seen.join(" | ")}`);
      const rows = await waitForShelf(page, (r) => r.length === before.length + 1 && r[0].state.startsWith("ready"), "the new narration");
      assert.equal(rows[0].title, ENGLISH_TITLE);
      assert.match(rows[0].state, ENGLISH_STATE);
      log(`shelf: ${rows[0].title} / ${rows[0].state}`);
      await waitUntilPlaying(page);
    },
  },
  {
    name: "the M4A download",
    async run({ page, assert, audioFacts, log }) {
      const { path, name } = await page.download(() => page.click("#download-m4a"));
      assert.match(name, /\.m4a$/);
      const facts = await audioFacts(path);
      const duration = await page.eval(`document.getElementById("audio").duration`);
      log(`${name}: ${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.channels} ch, ${facts.seconds.toFixed(3)} s (player ${duration.toFixed(3)} s), rms ${Math.round(facts.rms)}`);
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 44100);
      assert.equal(facts.channels, 1);
      assert.ok(Math.abs(facts.seconds - duration) < 0.1, `the file has ${facts.seconds} s, the player ${duration} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
    },
  },
  {
    name: "the WAV download",
    async run({ page, assert, audioFacts, log }) {
      const { path, name } = await page.download(() => page.click("#download-wav"));
      assert.match(name, /\.wav$/);
      const { sampleRate, channels, pcm } = parseWav(new Uint8Array(await readFile(path)));
      const seconds = pcm.length / channels / sampleRate;
      const duration = await page.eval(`document.getElementById("audio").duration`);
      const { rms } = await audioFacts(path);
      log(`${name}: ${sampleRate} Hz, ${channels} ch, ${seconds.toFixed(3)} s (player ${duration.toFixed(3)} s), rms ${Math.round(rms)}`);
      assert.equal(sampleRate, 44100);
      assert.equal(channels, 1);
      assert.ok(Math.abs(seconds - duration) < 0.05, `the file has ${seconds} s, the player ${duration} s`);
      assert.ok(rms > SILENCE_RMS, `rms ${rms}`);
    },
  },
  {
    name: "the narration stays after a reload",
    phone: true,
    async run({ page, assert }) {
      const before = await shelfRows(page);
      await page.reload();
      await page.waitFor(`document.getElementById("app")?.hidden === false`, { what: "the Text tool to start again" });
      await watchStatus(page);
      const rows = await shelfRows(page);
      assert.deepEqual(rows, before);
      const index = englishRow(rows);
      assert.ok(index >= 0, `no English test narration on the shelf: ${js(rows)}`);
      await page.click(`${rowSelector(index)} .item-title`);
      await waitUntilPlaying(page);
      assert.equal(await page.text("#player-title"), ENGLISH_TITLE);
      const seen = await page.eval("window.__statusSeen");
      assert.ok(!seen.some((t) => t.startsWith("Getting the voice model")), `seen: ${seen.join(" | ")}`);
    },
  },
  {
    name: "French with voice F1",
    async run({ page, assert, log }) {
      const before = await shelfRows(page);
      await page.choose("#language", "fr");
      await page.fill("#text", FRENCH);
      await page.choose("#voice", "F1");
      const end = await make(page);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
      const rows = await waitForShelf(page, (r) => r.length === before.length + 1 && r[0].state.startsWith("ready"), "the French narration");
      log(`shelf: ${rows[0].title} / ${rows[0].state}`);
      assert.match(rows[0].state, / · French$/);
    },
  },
  {
    name: "an empty text",
    async run({ page, assert }) {
      await page.fill("#text", "");
      const end = await make(page, 30_000);
      assert.equal(end.text, "Type or paste some text first.");
      assert.equal(await page.eval(`document.getElementById("status").classList.contains("error")`), true);
    },
  },
  {
    name: "Cancel stops the work",
    async run({ page, assert, log }) {
      const long = Array(25).fill(TEST_TEXT).join("\n\n");
      assert.ok(long.length < 20000, `the long text has ${long.length} characters`);
      await page.choose("#language", "en");
      await page.choose("#voice", "M1");
      await page.fill("#text", long);
      const before = await shelfRows(page);
      await watchStatus(page);
      await page.click("#make");
      // Cancel while the parts count, after the engine has made at least one.
      const working = await page.waitFor(`(() => {
        const m = /^Making the audio: (\\d+) of \\d+ parts$/.exec(document.getElementById("status").textContent);
        return m && Number(m[1]) >= 1 ? m[0] : "";
      })()`, { timeout: 120_000, what: "Making the audio: N of M parts, N at least 1" });
      // The converting item is drawn first, so the count at the end shows that it was removed.
      await waitForShelf(page, (r) => r.length === before.length + 1 && r[0].state === "converting", "the converting item");
      await page.click("#cancel");
      const end = await waitForEnd(page, 60_000);
      log(`cancelled at "${working}"`);
      assert.equal(end.text, STOPPED, `the status says ${js(end.text)}; details: ${end.details}`);
      assert.equal(await page.eval(`document.getElementById("make").disabled`), false);
      // The work has really stopped: no part is counted after "Stopped.".
      await sleep(2000);
      const seen = await page.eval("window.__statusSeen");
      const later = seen.slice(seen.indexOf(STOPPED) + 1);
      assert.deepEqual(later.filter((t) => t.startsWith("Making the audio")), [], `after Stopped.: ${later.join(" | ")}`);
      assert.equal(await page.text("#status"), STOPPED);
      await waitForShelf(page, (r) => r.length === before.length && !r.some((row) => row.state === "converting"),
        `${before.length} items on the shelf, none converting`);
    },
  },
  {
    name: "Remove frees space",
    async run({ page, assert, log }) {
      const before = await shelfRows(page);
      const index = englishRow(before);
      assert.ok(index >= 0, `no English test narration on the shelf: ${js(before)}`);
      const mbBefore = await storageMb(page);
      await page.click(`${rowSelector(index)} .remove`);
      const rows = await waitForShelf(page, (r) => r.length === before.length - 1, "the row to go away");
      assert.equal(rows.filter(isEnglish).length, before.filter(isEnglish).length - 1);
      const mbAfter = await poll(() => storageMb(page), (mb) => mb < mbBefore, `the storage line to go below ${mbBefore} MB`);
      log(`storage: ${mbBefore} MB -> ${mbAfter} MB`);
    },
  },
  {
    name: "the lab makes an M4A",
    async run({ page, site, assert, options, audioFacts, log }) {
      await openLab(page, site);
      assert.equal(await page.eval(`document.getElementById("mirror").checked`), !options.realDownload);
      await page.click(await mark(page, `[...document.querySelectorAll("#speak button")].find((b) => b.textContent === ${js(LAB_SPEAK)})`, "speak"));
      assert.equal(await labStatus(page, `${LAB_SPEAK} (Paragraph)`, 180_000), `${LAB_SPEAK} (Paragraph): done.`);
      await page.click("#make-m4a");
      assert.equal(await labStatus(page, "Make an M4A", 60_000), "Make an M4A: done.");
      const link = await mark(page, `[...document.querySelectorAll("#player a")].find((a) => a.textContent === "Download lab-test.m4a")`, "lab-m4a");
      const { path, name } = await page.download(() => page.click(link));
      const facts = await audioFacts(path);
      log(`${name}: ${facts.format.split(" (")[0]} ${facts.sampleRate} Hz, ${facts.seconds.toFixed(3)} s, rms ${Math.round(facts.rms)}`);
      assert.equal(name, "lab-test.m4a");
      assert.match(facts.format, /aac/);
      assert.equal(facts.sampleRate, 44100);
      assert.ok(facts.seconds > 1, `${facts.seconds} s`);
      assert.ok(facts.rms > SILENCE_RMS, `rms ${facts.rms}`);
    },
  },
  {
    name: "resume a stopped download",
    needs: "real-download",
    async run({ page, site, assert, log }) {
      await openLab(page, site);
      if (await page.eval(`document.getElementById("mirror").checked`)) await page.click("#mirror");
      await page.click("#remove");
      assert.equal(await labStatus(page, "Remove the stored models", 60_000), "Remove the stored models: done.");

      await openTextTool(page, site);
      await page.fill("#text", TEST_TEXT);
      await watchStatus(page);
      await page.click("#make");
      const atCancel = await page.waitFor(`(() => {
        const m = ${MODEL_LINE}.exec(document.getElementById("status").textContent);
        return m && Number(m[1]) > 150 ? Number(m[1]) : 0;
      })()`, { timeout: 900_000, interval: 100, what: "the model download to pass 150 MB" });
      await page.click("#cancel");
      const stopped = await waitForEnd(page, 60_000);
      assert.equal(stopped.text, STOPPED, `the status says ${js(stopped.text)}; details: ${stopped.details}`);

      await watchStatus(page);
      await page.click("#make");
      const first = await page.waitFor(`window.__statusSeen.find((t) => ${MODEL_LINE}.test(t)) ?? ""`,
        { timeout: 120_000, what: "the first model line after Make" });
      const resumedAt = Number(MODEL_LINE.exec(first)[1]);
      log(`cancelled at ${atCancel} MB, went on at ${resumedAt} MB`);
      assert.ok(resumedAt >= atCancel - 20, `went on at ${resumedAt} MB after a cancel at ${atCancel} MB`);
      const end = await waitForEnd(page, 900_000);
      assert.equal(end.text, READY, `the status says ${js(end.text)}; details: ${end.details}`);
    },
  },
];
