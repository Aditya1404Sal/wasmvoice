// Stage 3 browser checks of a book's own model (site/js/jobs/add-book.js, ui/books-tool.js, ui/book-view.js):
// the French catalogue of a book, a conversion with the chosen model, a model that left the catalogue, and a
// language that no model speaks.
import { makeEpub } from "../helpers/epub.mjs";
import { closeIntro, js, poll } from "./helpers.mjs";
import {
  chapterMark, clickBook, removeBook, shortBook, storedBook, tmpFile, waitForBookView, waitForReady, waitForStart,
} from "./book-helpers.mjs";
import { PANE, cardRows, cardVoices, pickVoice, storedChoice, visible } from "./stage-3-voices.mjs";

const KOKORO = "kokoro-82m-q8";
const SUPERTONIC = "supertonic-3-f16";
const FRENCH = "Le Phare";
const FAROESE = "Faroese Book";
const GONE = "This voice is no longer available. Choose another voice.";
const LANGUAGE_MESSAGE = "This voice cannot speak the language of this book. Choose another language.";
const VOICE_QUESTION = "Change the voice? The audiobook is made again from the start.";

const frenchBook = () => makeEpub({
  title: FRENCH, author: "Une Autrice", language: "fr", toc: "nav",
  chapters: [
    { title: "Le Soir", paragraphs: ["Le gardien du phare montait chaque soir l’escalier étroit.", "Il comptait chaque marche par habitude."] },
    { title: "Le Matin", paragraphs: ["Au matin, la mer était calme et grise.", "Les bateaux rentraient lentement au port."] },
  ],
});

/** Clicks the book view's Change voice and waits for the pane: its cards, or its line for no card. */
async function openBookPane(page) {
  await page.click("#book-change-voice");
  await page.waitFor(`${visible("voice-pane")} && document.querySelector("#voice-rows .model-card, #voice-rows .voice-none")`,
    { timeout: 10_000, what: "the cards of Choose a voice" });
}

/** @returns {Promise<Record<string, string[]>>} the voice ids of each card of the pane, by model id (it chooses each card) */
async function rowVoices(page, rows) {
  const voices = [];
  for (const r of rows) voices.push([r.model, await cardVoices(page, PANE, r.model)]);
  return Object.fromEntries(voices);
}

/** @returns {Promise<string[]>} the voice ids of the book view's voice list */
const bookVoices = (page) => page.eval(`[...document.querySelectorAll("#book-voice option")].map((o) => o.value)`);

export const bookChecks = [
  {
    name: "a French book offers only French voices",
    timeout: 120_000,
    async run({ page, site, tmp, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "le-phare.epub", frenchBook())]);
      await waitForBookView(page, FRENCH);
      const added = await poll(() => storedBook(page, FRENCH), Boolean, "the stored book");
      log(`added with ${added.modelId} ${added.voice}; the view says ${js(await page.text("#book-model"))}`);

      // The pane of a new book is open: Choose a voice for the book.
      await page.waitFor(`${visible("voice-pane")} && document.querySelector("#voice-rows .model-card")`, { timeout: 10_000, what: "the cards of Choose a voice" });
      assert.equal(await page.text("#voice-for"), "For a book in French");
      assert.equal(await page.eval(`document.getElementById("books-pane").hidden`), true, "the book view shows under the pane");
      const rows = await cardRows(page, PANE);
      const voices = await rowVoices(page, rows);
      for (const r of rows) log(`${r.name} (${r.model})${r.badge ? ` [${r.badge}]` : ""}: ${r.speed} · ${voices[r.model].length} voices`);
      assert.deepEqual(rows.map((r) => r.name).sort(), ["Kokoro", "OmniVoice", "PocketTTS", "Supertonic 3"]);
      assert.deepEqual(rows.map((r) => r.model).sort(), [KOKORO, "omnivoice-q8-16", "pocket-tts-fr-q8", SUPERTONIC]);
      // The new book took the recommended model, with its default voice for French.
      assert.equal(added.modelId, rows.find((r) => r.badge === "Recommended")?.model);

      // No row speaks only English: every row's model speaks French, and Kokoro lists only its French voice.
      const catalogue = await page.eval(`fetch("/catalogue.json").then((r) => r.json())`);
      for (const r of rows) {
        const entry = catalogue.models.find((m) => m.id === r.model);
        assert.ok("fr" in entry.languages, `${r.model} does not speak French`);
        const english = entry.voices.filter((v) => v.language === "en").map((v) => v.id);
        assert.deepEqual(voices[r.model].filter((v) => english.includes(v)), [], `${r.model} offers English voices`);
      }
      assert.deepEqual(voices[KOKORO], ["ff_siwis"]);
      // The PocketTTS row is the French model: its list has the French voice daan.
      assert.ok(voices["pocket-tts-fr-q8"].includes("daan"), js(voices["pocket-tts-fr-q8"]));
    },
  },
  {
    name: "a book converts with the chosen model",
    timeout: 420_000,
    async run({ page, assert, log }) {
      const dialogs = page.dialogs.length;
      await pickVoice(page, PANE, KOKORO, "ff_siwis");
      await page.click("#voice-primary");
      assert.equal(await page.eval(visible("books-pane")), true, "the pane did not close");
      // The book starts after a storage read: the choice is saved a moment after the click.
      assert.deepEqual(await poll(() => storedChoice(page, "book"), Boolean, "the saved choice"), { modelId: KOKORO, voice: "ff_siwis" });

      // The first model may have made the whole short book already: the states come from storage, after the reset.
      const changed = await poll(() => storedBook(page, FRENCH), (b) => b?.modelId === KOKORO, "the book on Kokoro", 30_000);
      assert.equal(changed.voice, "ff_siwis");
      assert.equal(changed.language, "fr");
      await poll(() => storedBook(page, FRENCH), (b) => b.chapters[0].state === "ready", "chapter 1 ready with Kokoro", 300_000);
      const stored = await poll(() => storedBook(page, FRENCH), (b) => b.state === "ready", "the book ready with Kokoro", 120_000);
      await waitForReady(page, FRENCH, 30_000);
      assert.equal(await page.eval(chapterMark(1)), "✓");
      log(`ready with ${stored.modelId} ${stored.voice}: ${stored.chapters.map((c) => `${c.seconds?.toFixed(1)} s`).join(", ")}; ` +
        `questions: ${js(page.dialogs.slice(dialogs))}`);
      assert.deepEqual([stored.modelId, stored.voice, stored.state], [KOKORO, "ff_siwis", "ready"]);
      // A question only when the first model had made a part already.
      assert.ok(page.dialogs.slice(dialogs).every((d) => d === VOICE_QUESTION), js(page.dialogs.slice(dialogs)));

      // The view shows the book's own model, and its voice list is that model's voices for French.
      assert.equal(await page.text("#book-model"), "Kokoro");
      assert.equal(await page.text("#book-licence"), "Voice model: Kokoro (Apache-2.0)");
      assert.deepEqual(await bookVoices(page), ["ff_siwis"]);
      assert.equal(await page.eval(`document.getElementById("book-voice").value`), "ff_siwis");
    },
  },
  {
    name: "a book whose model is gone",
    timeout: 420_000,
    async run({ page, assert, log }) {
      await page.eval(`(async () => {
        const [{ createShelf }, { createOpfsStorage }] = await Promise.all([import("/js/store/shelf.js"), import("/js/store/opfs.js")]);
        const shelf = createShelf(await createOpfsStorage());
        const item = (await shelf.list()).find((i) => i.kind === "book" && i.title === ${js(FRENCH)});
        await shelf.update(item.id, { modelId: "gone-model", state: "paused" });
      })()`);
      await page.reload();
      await waitForStart(page);
      await clickBook(page, FRENCH);
      await waitForBookView(page, FRENCH);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(GONE)}`,
        { timeout: 10_000, what: "the gone message" });
      const view = await page.eval(`({
        continue: !document.getElementById("book-continue").hidden,
        change: !document.getElementById("book-change-voice").hidden && !document.getElementById("book-change-voice").disabled,
        voices: document.querySelectorAll("#book-voice option").length,
      })`);
      log(js(view));
      assert.deepEqual(view, { continue: false, change: true, voices: 0 });

      // Change voice is the way out: another model makes the book again, and the message goes.
      const dialogs = page.dialogs.length;
      await openBookPane(page);
      await pickVoice(page, PANE, SUPERTONIC, "M1");
      await page.click("#voice-primary");
      await poll(() => storedBook(page, FRENCH), (b) => b?.modelId === SUPERTONIC, "the book on Supertonic 3", 30_000);
      assert.deepEqual(page.dialogs.slice(dialogs), [VOICE_QUESTION]);
      await page.waitFor(`document.getElementById("book-status").textContent === "" && document.getElementById("book-voice").value !== ""`,
        { timeout: 10_000, what: "no message, and a voice in the list" });
      await poll(() => storedBook(page, FRENCH), (b) => b.state === "ready", "the book ready with Supertonic 3", 300_000);
      await waitForReady(page, FRENCH, 30_000);
      assert.equal(await page.text("#book-model"), "Supertonic 3");
      assert.equal(await page.eval(`document.getElementById("book-voice").value`), "M1");
      await removeBook(page, FRENCH);
      await page.eval(`(() => {
        const choices = JSON.parse(localStorage.getItem("wasmvoice.choice"));
        delete choices.book;
        localStorage.setItem("wasmvoice.choice", JSON.stringify(choices));
      })()`);
    },
  },
  {
    name: "no voice speaks the language of a book",
    timeout: 60_000,
    async run({ page, tmp, assert }) {
      // No model of the catalogue speaks Faroese: the book waits with the language message.
      await page.setFiles("#book-file", [await tmpFile(tmp, "faroese.epub", shortBook(FAROESE, "fo"))]);
      await waitForBookView(page, FAROESE);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(LANGUAGE_MESSAGE)}`,
        { timeout: 10_000, what: "the language message" });
      assert.equal(await page.eval(`document.getElementById("book-continue").hidden`), true);

      await openBookPane(page);
      assert.equal(await page.text("#voice-for"), "For a book in Faroese");
      assert.equal(await page.text("#voice-rows"), "No voice on this computer speaks Faroese.");
      assert.equal(await page.eval(`document.querySelectorAll("#voice-rows .model-card").length`), 0);
      await page.click("#voice-close");
      assert.equal(await page.eval(visible("books-pane")), true, "Close does not go back to the book view");
      await removeBook(page, FAROESE);
    },
  },
];
