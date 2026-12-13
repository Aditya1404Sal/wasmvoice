// Stage 4 browser checks of Voices in Manage (site/js/ui/manage-view.js): the list with its Remove, and a book
// whose own voice was removed. The microphone is Chrome's fake one.
import { setMicrophone } from "./stage-4-clip.mjs";
import { POCKET, openForm, openPane, record, saveAndBack } from "./stage-4-form.mjs";
import { clickBook, removeBook, storedBook, tmpFile, waitForBookView, waitForReady } from "./book-helpers.mjs";
import { js, openTextTool, poll, storageMb, waitForEnd } from "./helpers.mjs";
import { row, visible } from "./stage-3-voices.mjs";

const GONE = "This voice is no longer available. Choose another voice.";
const IN_USE = "In use. You can remove it when the job is done.";
// About 1800 characters: the narration is still at work while Manage is drawn.
const LONG_TEXT = Array.from({ length: 24 }, (_, i) => `This is sentence number ${i + 1} of a long text that is read while Manage is open.`).join(" ");
const BOOK = "gone-voice";
const BOOK_TEXT = "The baker opened the shop before the sun was up. The first bread came out of the oven at six.\n\n" +
  "In the evening the shelves were empty again. He swept the floor and went home to sleep.\n";

/** Page code: the rows of the Voices list as { name, kind, size, mb, label, disabled, note }. */
const voiceRows = `[...document.querySelectorAll("#manage-voices .manage-row")].map((li) => ({
  name: li.querySelector(".manage-name").textContent,
  kind: li.querySelector(".manage-kind").textContent,
  size: li.querySelector(".manage-size").textContent,
  mb: Number(/^(\\d+(?:\\.\\d)?) MB$/.exec(li.querySelector(".manage-size").textContent)?.[1]),
  label: li.querySelector(".manage-remove").textContent,
  disabled: li.querySelector(".manage-remove").disabled,
  note: li.querySelector(".manage-note")?.textContent ?? "",
}))`;

/** Clicks Remove on the voice's row in the open Manage, and waits until the row is gone. */
async function removeVoiceRow(page, name) {
  const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === name && !x.disabled), `Remove of ${name}`);
  await page.click(`#manage-voices .manage-row:nth-child(${rows.findIndex((x) => x.name === name) + 1}) .manage-remove`);
  await poll(() => page.eval(voiceRows), (r) => !r.some((x) => x.name === name), `the row of ${name} to go away`);
}

/** Records a PocketTTS voice with the name in the Text tool's pane and chooses it there; answers its option id. */
async function makeVoice(ctx, name) {
  const { page, site } = ctx;
  await setMicrophone(ctx, "granted");
  await openTextTool(page, site);
  await openPane(page);
  await openForm(page, POCKET, ".voice-add");
  await record(page, 4);
  await page.fill("#own-name", name);
  await page.click("#own-consent");
  const chosen = await saveAndBack(page, POCKET);
  await page.click("#voice-close");
  return chosen.value;
}

export const manageVoiceChecks = [
  {
    name: "Manage lists and removes a voice",
    timeout: 120_000,
    async run(ctx) {
      const { page, assert, log } = ctx;
      const voiceId = (await makeVoice(ctx, "Manage voice")).slice("own:".length);
      const filesOf = (prefix) => page.eval(`(async () => {
        const { createOpfsStorage } = await import("/js/store/opfs.js");
        return (await (await createOpfsStorage()).list(${js(prefix)})).map((f) => f.path);
      })()`);
      assert.ok((await filesOf(`voices/${voiceId}/`)).length > 0, "the voice has no files before Remove");
      const othersBefore = (await filesOf("voices/")).filter((p) => !p.startsWith(`voices/${voiceId}/`));
      const mbBefore = await storageMb(page);
      await page.click("#manage");
      const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Manage voice"), "the voice in the Voices list");
      log(`storage ${mbBefore} MB; voices ${js(rows)}`);
      const mine = rows.find((r) => r.name === "Manage voice");
      assert.deepEqual({ kind: mine.kind, label: mine.label }, { kind: "your recording", label: "Remove" });
      // A 4 s clip is about 0.2 MB: under 10 MB the size has one decimal.
      assert.match(mine.size, /^\d\.\d MB$/, "a voice under 10 MB shows no decimal");
      assert.ok(mine.mb > 0 && mine.mb < 1, `a 4 s clip is ${mine.size}`);
      const dialogs = page.dialogs.length;
      await page.click(`#manage-voices .manage-row:nth-child(${rows.indexOf(mine) + 1}) .manage-remove`);
      await poll(() => page.eval(voiceRows), (r) => !r.some((x) => x.name === "Manage voice"), "the voice row to go away");
      assert.deepEqual(page.dialogs.slice(dialogs), ['Remove the voice "Manage voice"? Books that use it can choose another voice.']);
      assert.deepEqual(await filesOf(`voices/${voiceId}/`), [], "files of the removed voice are left");
      const folderLeft = await page.eval(`(async () => {
        try {
          const voices = await (await navigator.storage.getDirectory()).getDirectoryHandle("voices");
          await voices.getDirectoryHandle(${js(voiceId)});
          return true;
        } catch { return false; }
      })()`);
      assert.equal(folderLeft, false, "the empty folder of the removed voice is left");
      const othersAfter = (await filesOf("voices/")).filter((p) => !p.startsWith(`voices/${voiceId}/`));
      assert.deepEqual(othersAfter.sort(), othersBefore.sort(), "Remove touched the files of other voices");
      log(`storage ${mbBefore} MB; ${othersAfter.length} files of other voices kept`);
      await page.click("#manage-close");
      // The app's list follows: the Text tool's voice list no longer offers it.
      await page.click("#tab-text");
      assert.equal(await page.eval(`[...document.querySelectorAll("#voice option")].some((o) => o.textContent === "Manage voice")`), false);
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
      // The book's own voice: the PocketTTS row of Choose a voice, with the recorded voice.
      await page.click("#book-change-voice");
      await page.waitFor(`${visible("voice-pane")} && document.querySelector(${js(row(POCKET))})`, { timeout: 10_000, what: "the PocketTTS row" });
      await page.choose(`${row(POCKET)} .voice-voice`, voiceId);
      await page.click(`${row(POCKET)} .voice-use`);
      await poll(() => storedBook(page, BOOK), (b) => b?.modelId === POCKET && b.voice === voiceId, "the book with the own voice", 30_000);
      await waitForReady(page, BOOK, 10 * 60_000);
      const stored = await storedBook(page, BOOK);
      log(`ready with ${stored.modelId} ${stored.voice}`);
      assert.equal(await page.text("#book-status"), "");

      await page.click("#manage");
      const rows = await poll(() => page.eval(voiceRows), (r) => r.some((x) => x.name === "Gone voice"), "the voice in the Voices list");
      await page.click(`#manage-voices .manage-row:nth-child(${rows.findIndex((x) => x.name === "Gone voice") + 1}) .manage-remove`);
      await poll(() => page.eval(voiceRows), (r) => !r.some((x) => x.name === "Gone voice"), "the voice row to go away");
      await page.click("#manage-close");
      await page.click("#tab-books");
      await clickBook(page, BOOK);
      await waitForBookView(page, BOOK);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(GONE)}`, { timeout: 10_000, what: "the gone message" });
      const view = await page.eval(`({
        change: !document.getElementById("book-change-voice").hidden && !document.getElementById("book-change-voice").disabled,
        voices: document.querySelectorAll("#book-voice option").length,
      })`);
      log(js(view));
      assert.equal(view.change, true, "Change voice is not offered");
      await removeBook(page, BOOK);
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
      await page.choose(`${row(POCKET)} .voice-voice`, busy);
      await page.click(`${row(POCKET)} .voice-use`);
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
];
