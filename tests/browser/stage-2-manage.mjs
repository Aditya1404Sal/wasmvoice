// Stage 2 browser check of the Manage view (spec 6.8). It removes the model files, so it runs after
// every check that needs the model on disk; its last step makes a narration, which downloads the model again.
import { READY, js, mark, poll, sleep, storageMb, waitForEnd, watchStatus } from "./helpers.mjs";
import { checkBook, percentOf, startNewBook, storedBook, tmpFile } from "./book-helpers.mjs";

const MODEL_NAME = "Supertonic 3";
const TWO_SENTENCES = "The ferry left the harbour at noon. By the evening it reached the island.";
const MODEL_LINE = /^Getting the voice model: /;
const IN_USE = "In use. You can remove it when the job is done.";
const REMOVE_QUESTION = "Remove this book and its audio?";

/** Page code: the Remove button and the note of the Manage row named `name` in `list`. */
const manageRow = (list, name) => `(() => {
  const li = [...document.querySelectorAll("#${list} .manage-row")].find((r) => r.querySelector(".manage-name").textContent === ${js(name)});
  return li ? { disabled: li.querySelector(".manage-remove").disabled, note: li.querySelector(".manage-note")?.textContent ?? "" } : null;
})()`;

/** Page code: the rows of a Manage list as { name, mb, label }. */
const manageRows = (list) => `[...document.querySelectorAll("#${list} .manage-row")].map((li) => ({
  name: li.querySelector(".manage-name").textContent,
  mb: Number(/^(\\d+) MB$/.exec(li.querySelector(".manage-size").textContent)?.[1]),
  label: li.querySelector(".manage-remove").textContent,
  disabled: li.querySelector(".manage-remove").disabled,
}))`;

export const manageChecks = [
  {
    name: "while a book converts, Remove the files is off; the book itself is removed from Manage",
    timeout: 180_000,
    async run({ page, tmp, assert, log }) {
      const title = "Manage Book";
      await page.setFiles("#book-file", [await tmpFile(tmp, "manage-book.epub", checkBook(title))]);
      await startNewBook(page, title);
      await percentOf(page, title, "converting", 60_000);
      await page.click("#manage");
      await page.waitFor(`${manageRow("manage-books", title)} !== null && ${manageRow("manage-models", MODEL_NAME)} !== null`,
        { timeout: 10_000, what: "the book and the model in Manage" });
      const model = await page.eval(manageRow("manage-models", MODEL_NAME));
      const book = await page.eval(manageRow("manage-books", title));
      log(`while converting: model ${js(model)}, book ${js(book)}`);
      assert.deepEqual(model, { disabled: true, note: IN_USE });
      assert.equal(book.disabled, false, "a converting book cannot be removed from Manage");

      const dialogs = page.dialogs.length;
      const remove = await mark(page, `[...document.querySelectorAll("#manage-books .manage-row")]
        .find((r) => r.querySelector(".manage-name").textContent === ${js(title)}).querySelector(".manage-remove")`, "manage-book-remove");
      await page.click(remove);
      await page.waitFor(`${manageRow("manage-books", title)} === null`, { timeout: 30_000, what: "the book's row to go" });
      assert.deepEqual(page.dialogs.slice(dialogs), [REMOVE_QUESTION]);
      assert.equal(await storedBook(page, title), null, "the book is still on the shelf");
      // With the job gone, the model's files can be removed again.
      await page.waitFor(`${manageRow("manage-models", MODEL_NAME)}?.disabled === false`, { timeout: 30_000, what: "Remove the files to be on" });
      assert.equal((await page.eval(manageRow("manage-models", MODEL_NAME))).note, "");
      await page.click("#manage-close");
    },
  },
  {
    name: "Manage removes a model's files",
    timeout: 360_000,
    async run({ page, assert, log }) {
      // Books of earlier checks may still convert; the model files are read until they end.
      await poll(() => page.eval(`[...document.querySelectorAll("#books-list .item-state, #shelf-list .item-state")]
        .some((s) => /^(converting|waiting)/.test(s.textContent))`), (busy) => !busy, "the shelf to have no work", 240_000);
      await sleep(500);

      const mbBefore = await storageMb(page);
      await page.click("#manage");
      const models = await poll(() => page.eval(manageRows("manage-models")), (rows) => rows.length > 0, "the Voice models list");
      log(`storage ${mbBefore} MB; models ${js(models)}`);
      assert.equal(models.length, 1);
      assert.equal(models[0].name, MODEL_NAME);
      assert.equal(models[0].label, "Remove the files");
      assert.ok(models[0].mb >= 295 && models[0].mb <= 300, `the model shows ${models[0].mb} MB`);
      assert.equal(models[0].disabled, false);
      for (const list of ["manage-books", "manage-narrations"]) {
        for (const r of await page.eval(manageRows(list))) assert.equal(r.label, "Remove");
      }

      await page.click("#manage-models .manage-remove");
      await poll(() => page.eval(manageRows("manage-models")), (rows) => rows.length === 0, "the model row to go away");
      const mbAfter = await poll(() => storageMb(page), (mb) => mb <= mbBefore - 290, `the storage line to drop by 290 MB from ${mbBefore}`);
      log(`storage: ${mbBefore} MB -> ${mbAfter} MB`);

      // Close goes back to the pane that was open; a narration then needs the model again.
      await page.click("#manage-close");
      await page.waitFor(`document.getElementById("manage-pane").hidden && !document.getElementById("books-pane").hidden`,
        { timeout: 5000, what: "the Audiobooks pane after Close" });
      await page.click("#tab-text");
      await page.fill("#text", TWO_SENTENCES);
      await watchStatus(page);
      await page.click("#make");
      const end = await waitForEnd(page, 300_000);
      log(`status: ${end.seen.filter((t) => MODEL_LINE.test(t)).slice(0, 1)} ... ${end.text}`);
      assert.ok(end.seen.some((t) => MODEL_LINE.test(t)), `no model download line: ${end.seen.join(" | ")}`);
      assert.equal(end.text, READY, `details: ${end.details}`);

      // A narration is removed from Manage as from the shelf.
      await page.click("#manage");
      const narrations = await poll(() => page.eval(manageRows("manage-narrations")), (rows) => rows.length > 0, "the narration row");
      assert.ok(narrations.every((r) => !r.disabled), js(narrations));
      // A drawing of the lists between the press and the release of a click can swallow it: click again, but only
      // when that button was replaced; a click on the same button that did nothing is a failure.
      for (let attempt = 1; ; attempt++) {
        const button = await mark(page, `document.querySelector("#manage-narrations .manage-remove")`, `narration-remove-${attempt}`);
        await page.click(button);
        try {
          await poll(() => page.eval(manageRows("manage-narrations")), (rows) => rows.length === narrations.length - 1, "the narration row to go away", 3000);
          break;
        } catch (e) {
          const replaced = await page.eval(`!document.querySelector(${js(button)})`);
          if (!replaced || attempt >= 3) throw e;
        }
      }
      await page.click("#manage-close");
    },
  },
];
