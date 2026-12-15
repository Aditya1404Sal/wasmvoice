// Stage 4 browser checks of Voices in Manage (site/js/ui/manage-view.js): the list with its Remove, Listen with a
// described voice, a row that another tab made stale, a book whose own voice was removed, and a voice made from a
// recording by an older version of the site.
import { OMNI, openForm, openPane, ownLabels, saveAndBack } from "./stage-4-form.mjs";
import { clickBook, removeBook, storedBook, tmpFile, waitForBookView, waitForReady } from "./book-helpers.mjs";
import { js, openTextTool, poll, storageMb, waitForEnd } from "./helpers.mjs";
import { PANE, card, pickVoice, visible } from "./stage-3-voices.mjs";

const GONE = "This voice is no longer available. Choose another voice.";
const IN_USE = "In use. You can remove it when the job is done.";
const FROM_RECORDING = "Made from a recording. wasmvoice no longer speaks with voices made from recordings. Remove it to free the space.";
// About 1800 characters: the narration is still at work while Manage is drawn.
const LONG_TEXT = Array.from({ length: 24 }, (_, i) => `This is sentence number ${i + 1} of a long text that is read while Manage is open.`).join(" ");
const BOOK = "gone-voice";
const BOOK_TEXT = "The baker opened the shop before the sun was up. The first bread came out of the oven at six.\n\n" +
  "In the evening the shelves were empty again. He swept the floor and went home to sleep.\n";
const PAUSED_BOOK = "Paused Voice Book";
const OLD_VOICE = { id: "old-recorded-voice", name: "Recorded voice" };
const OLD_BOOK = "Old Voice Book";
/** The narrowest readable name in a Manage row, in CSS pixels. */
const MIN_NAME_PX = 40;

/** Page code: the rows of the Voices list as { name, nameWidth, kind, size, mb, label, disabled, note }. */
const voiceRows = `[...document.querySelectorAll("#manage-voices .manage-row")].map((li) => ({
  name: li.querySelector(".manage-name").textContent,
  nameWidth: li.querySelector(".manage-name").getBoundingClientRect().width,
  kind: li.querySelector(".manage-kind")?.textContent ?? "",
  size: li.querySelector(".manage-size").textContent,
  mb: Number(/^(\\d+(?:\\.\\d)?) MB$/.exec(li.querySelector(".manage-size").textContent)?.[1]),
  label: li.querySelector(".manage-remove").textContent,
  disabled: li.querySelector(".manage-remove").disabled,
  note: li.querySelector(".manage-note")?.textContent ?? "",
}))`;

/** The paths of the stored files under `prefix`. */
const filesOf = (page, prefix) => page.eval(`(async () => {
  const { createOpfsStorage } = await import("/js/store/opfs.js");
  return (await (await createOpfsStorage()).list(${js(prefix)})).map((f) => f.path);
})()`);

/** True when the folder voices/<id> is still in OPFS. */
const folderLeft = (page, id) => page.eval(`(async () => {
  try {
    const voices = await (await navigator.storage.getDirectory()).getDirectoryHandle("voices");
    await voices.getDirectoryHandle(${js(id)});
    return true;
  } catch { return false; }
})()`);

/** Puts a paused OmniVoice book that speaks with `voice` on the shelf, through the page's own shelf. */
const addPausedBook = (page, title, voice) => page.eval(`(async () => {
  const [{ createOpfsStorage }, { createShelf }, { findModel }, { chunkCounts }] = await Promise.all([
    import("/js/store/opfs.js"), import("/js/store/shelf.js"), import("/js/catalogue/catalogue.js"), import("/js/jobs/convert-book.js")]);
  const entry = findModel(await (await fetch("/catalogue.json")).json(), ${js(OMNI)});
  const chapters = [{ title: "Only", text: "The lamp in the window burned all night. In the morning the street was white with snow." }];
  const shelf = createShelf(await createOpfsStorage());
  const book = { title: ${js(title)}, author: "", language: "en", cover: null, chapters };
  const item = await shelf.addBook({ book, language: "en", modelId: entry.id, voice: ${js(voice)},
    chunkCounts: chunkCounts({ chapters, entry, language: "en" }) });
  await shelf.update(item.id, { state: "paused" });
  return item.id;
})()`);

/** Clicks Remove on the voice's row in the open Manage, and waits until the row is gone. */
async function removeVoiceRow(page, name) {
  const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === name && !x.disabled), `Remove of ${name}`);
  await page.click(`#manage-voices .manage-row:nth-child(${rows.findIndex((x) => x.name === name) + 1}) .manage-remove`);
  await poll(() => page.eval(voiceRows), (r) => !r.some((x) => x.name === name), `the row of ${name} to go away`);
}

/** Describes an OmniVoice voice with the name in the Text tool's pane; answers its option id. */
async function makeVoice(ctx, name) {
  const { page, site } = ctx;
  await openTextTool(page, site);
  await openPane(page);
  await openForm(page, OMNI);
  await page.fill("#own-name", name);
  const chosen = await saveAndBack(page, OMNI);
  await page.click("#voice-close");
  return chosen.value;
}

export const manageVoiceChecks = [
  {
    name: "Manage lists and removes a voice",
    timeout: 120_000,
    async run(ctx) {
      const { page, assert, log } = ctx;
      const optionId = await makeVoice(ctx, "Manage voice");
      const voiceId = optionId.slice("own:".length);
      // The Text tool speaks with it.
      await openPane(page);
      await pickVoice(page, PANE, OMNI, optionId);
      await page.click("#voice-primary");
      assert.equal(await page.eval(`document.getElementById("voice").value`), optionId);
      assert.ok((await filesOf(page, `voices/${voiceId}/`)).length > 0, "the voice has no files before Remove");
      const othersBefore = (await filesOf(page, "voices/")).filter((p) => !p.startsWith(`voices/${voiceId}/`));
      const mbBefore = await storageMb(page);
      await page.click("#manage");
      const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Manage voice"), "the voice in the Voices list");
      log(`storage ${mbBefore} MB; voices ${js(rows)}`);
      const mine = rows.find((r) => r.name === "Manage voice");
      // A description is a few bytes: under 10 MB the size has one decimal.
      assert.deepEqual({ kind: mine.kind, size: mine.size, label: mine.label, note: mine.note },
        { kind: "from a description", size: "0.0 MB", label: "Remove", note: "" });
      const removeButton = `#manage-voices .manage-row:nth-child(${rows.indexOf(mine) + 1}) .manage-remove`;

      // Cancel in the question keeps the voice, its files and its row (P4-T6-M1).
      await page.eval(`(() => {
        window.__asked = [];
        window.__confirm = window.confirm;
        window.confirm = (message) => { window.__asked.push(message); return false; };
      })()`);
      try {
        await page.click(removeButton);
        await page.waitFor(`window.__asked.length === 1`, { timeout: 5_000, what: "the question" });
      } finally {
        await page.eval(`window.confirm = window.__confirm`);
      }
      const kept = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Manage voice" && !x.disabled), "Remove on again after Cancel");
      assert.equal(kept.find((x) => x.name === "Manage voice").note, "");
      assert.ok((await filesOf(page, `voices/${voiceId}/`)).length > 0, "Cancel removed the files of the voice");

      const dialogs = page.dialogs.length;
      await page.click(removeButton);
      await poll(() => page.eval(voiceRows), (r) => !r.some((x) => x.name === "Manage voice"), "the voice row to go away");
      assert.deepEqual(page.dialogs.slice(dialogs), ['Remove the voice "Manage voice"? Books that use it can choose another voice.']);
      assert.deepEqual(await filesOf(page, `voices/${voiceId}/`), [], "files of the removed voice are left");
      assert.equal(await folderLeft(page, voiceId), false, "the empty folder of the removed voice is left");
      const othersAfter = (await filesOf(page, "voices/")).filter((p) => !p.startsWith(`voices/${voiceId}/`));
      assert.deepEqual(othersAfter.sort(), othersBefore.sort(), "Remove touched the files of other voices");
      await page.click("#manage-close");
      // The app's list follows: the Text tool no longer offers it and speaks with OmniVoice's own voice (P4-T6-M1).
      await page.click("#tab-text");
      const tool = await page.eval(`({
        offered: [...document.querySelectorAll("#voice option")].some((o) => o.textContent === "Manage voice"),
        voice: document.getElementById("voice").value,
        model: document.getElementById("licence").textContent,
      })`);
      log(`the Text tool after Remove: ${js(tool)}`);
      assert.deepEqual(tool, { offered: false, voice: "auto", model: "Voice model: OmniVoice (CC-BY-NC)" });
    },
  },
  {
    // P4-T6-M1: Listen speaks with a described voice.
    name: "Listen plays a sample of a described voice",
    timeout: 5 * 60_000,
    async run(ctx) {
      const { page, assert, log } = ctx;
      const optionId = await makeVoice(ctx, "Listen voice");
      await openPane(page);
      await pickVoice(page, PANE, OMNI, optionId);
      assert.equal(await page.text("#voice-hear"), "Listen");
      await page.click("#voice-hear");
      // A failed sample ends with Listen and its message in the bar.
      const ended = await page.waitFor(`(() => {
        const audio = document.getElementById("voice-audio");
        if (audio.currentTime > 0.2 && !audio.paused) return "playing";
        return document.getElementById("voice-hear").textContent === "Listen" && document.getElementById("voice-bar-note").textContent;
      })()`, { timeout: 4 * 60_000, what: "the sample to play" });
      assert.equal(ended, "playing");
      const bar = await page.eval(`({
        chosen: document.getElementById("voice-chosen").textContent,
        note: document.getElementById("voice-bar-note").textContent,
        label: document.getElementById("voice-hear").textContent,
      })`);
      log(js(bar));
      assert.deepEqual(bar, { chosen: "Chosen: OmniVoice · Listen voice", note: "", label: "Stop" });
      await page.click("#voice-hear");
      await page.click("#voice-close");
      await page.click("#manage");
      await removeVoiceRow(page, "Listen voice");
      await page.click("#manage-close");
    },
  },
  {
    // P4-T6-M1: a row that another tab made stale.
    name: "Remove of a voice that another tab removed takes the row away without an error",
    timeout: 120_000,
    async run(ctx) {
      const { page, browser, site, assert } = ctx;
      const optionId = await makeVoice(ctx, "Stale voice");
      const voiceId = optionId.slice("own:".length);
      // The Text tool speaks with it, so its list shows whether the page read the voices again.
      await openPane(page);
      await pickVoice(page, PANE, OMNI, optionId);
      await page.click("#voice-primary");
      assert.equal(await page.eval(`document.getElementById("voice").value`), optionId);
      await page.click("#manage");
      await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Stale voice" && !x.disabled), "Remove of Stale voice");
      const other = await browser.newPage();
      try {
        await other.goto(site + "notices.html");
        await other.eval(`(async () => {
          const [{ createOpfsStorage }, { createVoiceStore }] = await Promise.all([import("/js/store/opfs.js"), import("/js/voices/voice-store.js")]);
          await createVoiceStore({ storage: await createOpfsStorage() }).remove(${js(voiceId)});
        })()`);
      } finally {
        await other.send("Page.close").catch(() => {});
      }
      assert.equal(await folderLeft(page, voiceId), false, "the other tab left the folder");
      assert.ok((await page.eval(voiceRows)).some((x) => x.name === "Stale voice"), "Manage read the voices again by itself");
      const dialogs = page.dialogs.length;
      const logged = page.console.length;
      await removeVoiceRow(page, "Stale voice");
      assert.deepEqual(page.dialogs.slice(dialogs), ['Remove the voice "Stale voice"? Books that use it can choose another voice.']);
      assert.deepEqual((await page.eval(voiceRows)).map((x) => x.note).filter(Boolean), [], "a row has a note");
      await page.click("#manage-close");
      await page.click("#tab-text");
      const tool = await page.eval(`({
        offered: [...document.querySelectorAll("#voice option")].some((o) => o.textContent === "Stale voice"),
        voice: document.getElementById("voice").value,
      })`);
      assert.deepEqual(tool, { offered: false, voice: "auto" }, "the Text tool still has the voice");
      assert.deepEqual(page.console.slice(logged), [], "Remove logged an error");
    },
  },
  {
    name: "a book whose voice was removed",
    timeout: 12 * 60_000,
    async run(ctx) {
      const { page, tmp, assert, log } = ctx;
      const voiceId = await makeVoice(ctx, "Gone voice");
      await page.click("#tab-books");
      await page.setFiles("#book-file", [await tmpFile(tmp, `${BOOK}.txt`, BOOK_TEXT)]);
      await waitForBookView(page, BOOK);
      // The book's own voice: the OmniVoice row of Choose a voice (open for the new book), with the described voice.
      await page.waitFor(`${visible("voice-pane")} && document.querySelector(${js(card(PANE, OMNI))})`, { timeout: 10_000, what: "the OmniVoice card" });
      await pickVoice(page, PANE, OMNI, voiceId);
      await page.click("#voice-primary");
      await poll(() => storedBook(page, BOOK), (b) => b?.modelId === OMNI && b.voice === voiceId, "the book with the own voice", 30_000);
      await waitForReady(page, BOOK, 10 * 60_000);
      const stored = await storedBook(page, BOOK);
      log(`ready with ${stored.modelId} ${stored.voice}`);
      assert.equal(await page.text("#book-status"), "");
      // A second book with the same voice that still has work to do.
      await addPausedBook(page, PAUSED_BOOK, voiceId);

      await page.click("#manage");
      const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Gone voice"), "the voice in the Voices list");
      await page.click(`#manage-voices .manage-row:nth-child(${rows.findIndex((x) => x.name === "Gone voice") + 1}) .manage-remove`);
      await poll(() => page.eval(voiceRows), (r) => !r.some((x) => x.name === "Gone voice"), "the voice row to go away");
      await page.click("#manage-close");
      await page.click("#tab-books");
      // The paused book needs the voice for its work: it says the voice is gone and offers Change voice.
      await clickBook(page, PAUSED_BOOK);
      await waitForBookView(page, PAUSED_BOOK);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(GONE)}`, { timeout: 10_000, what: "the gone message" });
      const view = await page.eval(`({
        change: !document.getElementById("book-change-voice").hidden && !document.getElementById("book-change-voice").disabled,
        resume: !document.getElementById("book-continue").hidden,
      })`);
      log(`the paused book: ${js(view)}`);
      assert.deepEqual(view, { change: true, resume: false });
      // The ready book needs no voice: no message, it plays and downloads.
      await clickBook(page, BOOK);
      await waitForBookView(page, BOOK);
      await page.waitFor(`document.getElementById("book-progress").textContent === "Ready."`, { timeout: 10_000, what: "the ready book" });
      const ready = await page.eval(`({
        status: document.getElementById("book-status").textContent,
        download: !document.getElementById("book-download").disabled,
        play: document.querySelectorAll("#chapters .chapter-play").length,
      })`);
      log(`the ready book: ${js(ready)}`);
      assert.deepEqual({ ...ready, play: ready.play > 0 }, { status: "", download: true, play: true });
      await removeBook(page, BOOK);
      await removeBook(page, PAUSED_BOOK);
    },
  },
  {
    name: "Remove of a voice waits while a job speaks with it",
    timeout: 5 * 60_000,
    async run(ctx) {
      const { page, assert, log } = ctx;
      await makeVoice(ctx, "Idle voice");
      const busy = await makeVoice(ctx, "Busy voice");
      await openPane(page);
      await pickVoice(page, PANE, OMNI, busy);
      await page.click("#voice-primary");
      await page.fill("#text", LONG_TEXT);
      await page.click("#make");
      await page.click("#manage");
      const rows = await poll(() => page.eval(voiceRows), (r) => ["Idle voice", "Busy voice"].every((n) => r.some((x) => x.name === n)),
        "both voices in the Voices list");
      const working = await page.eval(`!document.getElementById("cancel").hidden`);
      log(`while the narration works (${working}): ${js(rows)}`);
      assert.equal(working, true, "the narration ended before Manage was drawn");
      const of = (name) => { const r = rows.find((x) => x.name === name); return { disabled: r.disabled, note: r.note }; };
      assert.deepEqual(of("Busy voice"), { disabled: true, note: IN_USE });
      const busyWidth = rows.find((x) => x.name === "Busy voice").nameWidth;
      assert.ok(busyWidth >= MIN_NAME_PX, `the name of the row In use is ${busyWidth} px wide`);
      assert.deepEqual(of("Idle voice"), { disabled: false, note: "" });

      await page.click("#manage-close");
      await page.click("#cancel");
      const end = await waitForEnd(page, 2 * 60_000);
      log(`the narration: ${end.text}`);
      await page.click("#manage");
      const after = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Busy voice" && !x.disabled),
        "Remove of Busy voice after the job");
      assert.equal(after.find((x) => x.name === "Busy voice").note, "");
      for (const name of ["Busy voice", "Idle voice"]) await removeVoiceRow(page, name);
      await page.click("#manage-close");
    },
  },
  {
    name: "an old recorded voice is listed with its note and can be removed",
    timeout: 120_000,
    async run(ctx) {
      const { page, site, assert, log } = ctx;
      await openTextTool(page, site);
      // As an older version of the site stored it (meta.json, clip.wav, a PocketTTS voice file and its marker), and a
      // paused OmniVoice book that speaks with it; the page's own voice store reads it.
      const listed = await page.eval(`(async () => {
        const [{ createOpfsStorage }, { createVoiceStore }] = await Promise.all([import("/js/store/opfs.js"), import("/js/voices/voice-store.js")]);
        const storage = await createOpfsStorage();
        const dir = "voices/${OLD_VOICE.id}/";
        for (const [name, bytes] of [["clip.wav", 200_000], ["state-pocket-tts-en-q8.safetensors", 500_000]]) {
          await storage.append(dir + name, new Uint8Array(bytes));
          await storage.flush(dir + name);
        }
        await storage.writeJson(dir + "state-pocket-tts-en-q8.json", { bytes: 500_000 });
        await storage.writeJson(dir + "meta.json", { id: ${js(OLD_VOICE.id)}, name: ${js(OLD_VOICE.name)}, kind: "clip",
          transcript: "The lighthouse keeper climbed the narrow stairs at dusk.", clipSeconds: 4, createdAt: new Date().toISOString() });
        return (await createVoiceStore({ storage }).list()).map((v) => [v.id, v.kind]);
      })()`);
      await addPausedBook(page, OLD_BOOK, `own:${OLD_VOICE.id}`);
      log(`the voice store lists ${js(listed)}`);
      assert.ok(listed.some(([id, kind]) => id === OLD_VOICE.id && kind === "clip"), "the voice store does not list the old voice");

      // The page reads the voices at start: the voice is in no voice list.
      await openTextTool(page, site);
      await openPane(page);
      const offered = await page.eval(`[...document.querySelectorAll("#voice option, #voice-rows option")]
        .filter((o) => o.textContent === ${js(OLD_VOICE.name)}).length`);
      assert.equal(offered, 0, "a voice list offers the old voice");
      assert.ok(!(await ownLabels(page, OMNI)).includes(OLD_VOICE.name));
      await page.click("#voice-close");

      // A book that speaks with it says that the voice is gone, as for a removed voice.
      await page.click("#tab-books");
      await clickBook(page, OLD_BOOK);
      await waitForBookView(page, OLD_BOOK);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(GONE)}`, { timeout: 10_000, what: "the gone message" });
      assert.equal(await page.eval(`document.getElementById("book-continue").hidden`), true, "Continue is offered");
      assert.equal(await page.eval(`[...document.querySelectorAll("#book-voice option")].some((o) => o.textContent === ${js(OLD_VOICE.name)})`), false);

      await page.click("#manage");
      const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === OLD_VOICE.name), "the old voice in the Voices list");
      const old = rows.find((r) => r.name === OLD_VOICE.name);
      log(js(old));
      // 200 000 + 500 000 bytes of files, and the two small JSON files.
      assert.deepEqual({ kind: old.kind, note: old.note, size: old.size, label: old.label, disabled: old.disabled },
        { kind: "", note: FROM_RECORDING, size: "0.7 MB", label: "Remove", disabled: false });
      assert.ok(old.nameWidth >= MIN_NAME_PX, `the name of the old voice's row is ${old.nameWidth} px wide`);
      const dialogs = page.dialogs.length;
      await removeVoiceRow(page, OLD_VOICE.name);
      assert.deepEqual(page.dialogs.slice(dialogs), [`Remove the voice "${OLD_VOICE.name}"? Books that use it can choose another voice.`]);
      assert.deepEqual(await filesOf(page, `voices/${OLD_VOICE.id}/`), [], "files of the old voice are left");
      assert.equal(await folderLeft(page, OLD_VOICE.id), false, "the folder of the old voice is left");
      await page.click("#manage-close");
      await page.click("#tab-books");
      await clickBook(page, OLD_BOOK);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(GONE)}`, { timeout: 10_000, what: "the gone message after Remove" });
      await removeBook(page, OLD_BOOK);
    },
  },
];
