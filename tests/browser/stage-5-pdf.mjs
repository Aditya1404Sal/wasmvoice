// Stage 5 browser checks of PDF books (site/js/books/pdf.js with the vendored pdf.js).
import { closeIntro, js, poll } from "./helpers.mjs";
import { bookRows, closeChoosePane, removeBook, stateOf, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { makePdf } from "../helpers/pdf.mjs";

const TITLE = "Pdf Book";
const CODE_TITLE = "Pdf Code Book";
const NOVEL_TITLE = "Pdf Novel";
const status = `document.getElementById("book-status").textContent`;
// A letter tag (a, b, ..., z, aa, ...): page texts that differ only in digits are taken as repeated footers.
const tag = (n) => (n >= 26 ? tag(Math.floor(n / 26) - 1) : "") + String.fromCharCode(97 + (n % 26));
const sentence = (n) => `This is sentence ${tag(n)} of the page, and it is long enough to count.`;
const LISTING = ["val sample = Seq(4,5,6)", "val total = sample.sum", "println(total)"];

/** A page of runs: Helvetica lines from the top, then Courier lines. */
const runsPage = (prose, mono = []) => [
  ...prose.map((text, i) => ({ text, x: 50, y: 740 - 14 * i })),
  ...mono.map((text, i) => ({ text, x: 50, y: 700 - 14 * prose.length - 12 * i, size: 10, mono: true })),
];

/** The speech text of a stored book's chapters, read in the page. */
const speechOf = (page, id) => page.eval(`(async () => {
  const [{ createShelf }, { createOpfsStorage }, { speechText }] = await Promise.all([
    import("/js/store/shelf.js"), import("/js/store/opfs.js"), import("/js/text/speech-text.js")]);
  const chapters = await createShelf(await createOpfsStorage()).readBookText(${js(id)});
  return chapters.map((c) => speechText(c.text, "en")).join("\\n\\n");
})()`);

/** Imports a generated PDF and returns its speech text; the book is removed again. */
async function importedSpeech({ page, tmp }, title, pages) {
  await page.setFiles("#book-file", [await tmpFile(tmp, `${title.toLowerCase().replaceAll(" ", "-")}.pdf`, makePdf({ title, pages }))]);
  await closeChoosePane(page, title);
  const stored = await poll(() => storedBook(page, title), Boolean, "the stored book");
  const speech = await speechOf(page, stored.id);
  await removeBook(page, title);
  return speech;
}

export const pdfChecks = [
  {
    name: "a text PDF becomes a book",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      const pages = Array.from({ length: 12 }, (_, i) => [sentence(i * 2 + 1), sentence(i * 2 + 2)]);
      const bytes = makePdf({ title: TITLE, pages, outline: [{ title: "First part", page: 0 }, { title: "Second part", page: 6 }] });
      await page.setFiles("#book-file", [await tmpFile(tmp, "pdf-book.pdf", bytes)]);
      await waitForBookView(page, TITLE);
      const stored = await poll(() => storedBook(page, TITLE), Boolean, "the stored book");
      assert.equal(stored.state, "choosing");
      const titles = stored.chapters.map((c) => c.title);
      assert.deepEqual(titles, ["First part", "Second part"]);
      assert.match(await stateOf(page, TITLE), /Choose a voice/);
    },
  },
  {
    name: "a PDF without text gets the message",
    timeout: 60_000,
    async run({ page, tmp, assert }) {
      const before = (await bookRows(page)).length;
      await page.setFiles("#book-file", [await tmpFile(tmp, "scan.pdf", makePdf({ pages: [[], []], noText: true }))]);
      await page.waitFor(`${status} === "This PDF has no text that the site can read."`, { timeout: 30_000, what: "the no-text message" });
      assert.equal((await bookRows(page)).length, before);
    },
  },
  {
    name: "a damaged PDF gets the message",
    timeout: 60_000,
    async run({ page, tmp, assert }) {
      const before = (await bookRows(page)).length;
      const valid = makePdf({ pages: [[sentence(1), sentence(2)]] });
      await page.setFiles("#book-file", [await tmpFile(tmp, "damaged.pdf", valid.slice(0, 200))]);
      await page.waitFor(`${status} === "This PDF file is damaged. The site cannot read it."`, { timeout: 30_000, what: "the damaged message" });
      assert.equal((await bookRows(page)).length, before);
      await removeBook(page, TITLE);
    },
  },
  {
    name: "a PDF listing is read as code",
    timeout: 120_000,
    async run({ page, tmp, assert }) {
      const intros = ["The first example sums a short list.", "The second example sums it again.", "The third example sums it once more."];
      const speech = await importedSpeech({ page, tmp }, CODE_TITLE, intros.map((intro) => runsPage([intro], LISTING)));
      assert.ok(speech.includes("Code. val sample equals Seq open paren 4 comma 5 comma 6 close paren."), speech);
    },
  },
  {
    name: "a PDF novel keeps its letter as text",
    timeout: 120_000,
    async run({ page, tmp, assert }) {
      const pages = Array.from({ length: 4 }, (_, i) => runsPage([sentence(2 * i), sentence(2 * i + 1)],
        i === 2 ? ["Dear Sir,", "I write to you about the house."] : []));
      // A table found by layout reads as plain rows in a book that is not a programming book.
      const rows = [["Room", "Window"], ["Hall", "North"], ["Study", "East"]];
      pages[1].push(...rows.flatMap((cells, r) => cells.map((text, c) => ({ text, x: 50 + 150 * c, y: 690 - 14 * r }))));
      const speech = await importedSpeech({ page, tmp }, NOVEL_TITLE, pages);
      assert.ok(speech.includes("Dear Sir, I write to you about the house."), speech);
      assert.ok(speech.includes("Room Window. Hall North. Study East."), speech);
      assert.ok(!speech.includes("Code.") && !speech.includes("Table."), speech);
    },
  },
];
