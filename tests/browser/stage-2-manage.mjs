// Stage 2 browser check of the Manage view (spec 6.8). It removes the model files, so it runs after
// every check that needs the model on disk; its last step makes a narration, which downloads the model again.
import { READY, js, poll, sleep, storageMb, waitForEnd, watchStatus } from "./helpers.mjs";

const MODEL_NAME = "Supertonic 3";
const TWO_SENTENCES = "The ferry left the harbour at noon. By the evening it reached the island.";
const MODEL_LINE = /^Getting the voice model: /;

/** Page code: the rows of a Manage list as { name, mb, label }. */
const manageRows = (list) => `[...document.querySelectorAll("#${list} .manage-row")].map((li) => ({
  name: li.querySelector(".manage-name").textContent,
  mb: Number(/^(\\d+) MB$/.exec(li.querySelector(".manage-size").textContent)?.[1]),
  label: li.querySelector(".manage-remove").textContent,
  disabled: li.querySelector(".manage-remove").disabled,
}))`;

export const manageChecks = [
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
      // A drawing of the lists between the press and the release of a click can swallow it: click again.
      for (let attempt = 1; ; attempt++) {
        await page.click("#manage-narrations .manage-remove");
        try {
          await poll(() => page.eval(manageRows("manage-narrations")), (rows) => rows.length === narrations.length - 1, "the narration row to go away", 3000);
          break;
        } catch (e) {
          if (attempt >= 3) throw e;
        }
      }
      await page.click("#manage-close");
    },
  },
];
