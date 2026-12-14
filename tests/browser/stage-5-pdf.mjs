// Stage 5 browser checks of PDF books (site/js/books/pdf.js with the vendored pdf.js).
import { closeIntro, js, poll } from "./helpers.mjs";
import { bookRows, removeBook, stateOf, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { makePdf } from "../helpers/pdf.mjs";

const TITLE = "Pdf Book";
const status = `document.getElementById("book-status").textContent`;
const sentence = (n) => `This is sentence number ${n} of the page, and it is long enough to count.`;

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
];
