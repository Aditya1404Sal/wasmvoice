// Stage 3 browser checks of the language of a text (site/js/text/language-guess.js, ui/text-tool.js, jobs/add-book.js).
// Headless Chrome reports the language detector as "downloadable", so these checks exercise the guess from the letters.
import { closeIntro, js, openTextTool, poll, sleep } from "./helpers.mjs";
import { closeChoosePane, removeBook, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { TEXT, settled } from "./stage-3-voices.mjs";

// A TXT book is titled by its file name.
const GREEK_BOOK = "greek";
const GREEK = "Καλημέρα σας. Ο καιρός είναι πολύ ωραίος σήμερα και πηγαίνουμε στο πάρκο. ".repeat(3);
const KOREAN = "안녕하세요. 오늘은 날씨가 아주 좋습니다. 우리는 공원에 갑니다.";

const select = (page, id) => page.eval(`(() => { const s = document.getElementById(${js(id)}); return s.selectedOptions[0]?.textContent ?? ""; })()`);
const typeText = (page, value) => page.fill("#text", value);

export const languageChecks = [
  {
    name: "a Greek TXT book is Greek",
    timeout: 60_000,
    async run({ page, site, tmp, assert, log }) {
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "greek.txt", GREEK)]);
      await closeChoosePane(page, GREEK_BOOK);
      const book = await poll(() => storedBook(page, GREEK_BOOK), Boolean, "the stored book");
      log(`stored language ${book.language}, model ${book.modelId}`);
      assert.equal(book.language, "el");
      await removeBook(page, GREEK_BOOK);
    },
  },
  {
    name: "the Text tool follows the text",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      assert.equal(await select(page, "language"), "English");
      await typeText(page, KOREAN);
      await page.waitFor(`document.getElementById("language").value === "ko"`, { timeout: 5_000, what: "the language to follow the Korean text" });
      assert.equal(await select(page, "language"), "Korean");
      await settled(page, TEXT);
      const { model, voices } = await page.eval(`({
        model: document.querySelector("#text-voices .model-card:has(.model-pick[aria-checked=true]) .voice-name")?.textContent ?? "",
        voices: document.querySelectorAll("#text-voices .voice-chip").length,
      })`);
      log(`Korean: model ${model}, ${voices} voices`);
      assert.ok(voices > 0, "the voice list is empty");

      // Greek text changes it again: the guess is not a choice by hand.
      await typeText(page, GREEK);
      await page.waitFor(`document.getElementById("language").value === "el"`, { timeout: 5_000, what: "a later guess to change it" });

      // The person chooses English: new text does not change it.
      await page.choose("#language", "en");
      await typeText(page, KOREAN);
      await sleep(1500);
      assert.equal(await page.eval(`document.getElementById("language").value`), "en");

      // An empty text starts the guessing again.
      await typeText(page, "");
      await typeText(page, KOREAN);
      await page.waitFor(`document.getElementById("language").value === "ko"`, { timeout: 5_000, what: "the guess to start again after an empty text" });
    },
  },
];
