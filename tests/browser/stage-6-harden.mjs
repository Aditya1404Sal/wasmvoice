// Stage 6 hardening of book import as the person sees it: several files dropped at once name the ones that could
// not be read, and the file button takes several files.
import { closeIntro, js, poll, sleep } from "./helpers.mjs";
import { DROP_ON, removeBook, shortBook, storedBook, tmpFile, waitForBookView } from "./book-helpers.mjs";
import { makePdf } from "../helpers/pdf.mjs";

const LANGUAGE_MESSAGE = "This voice cannot speak the language of this book. Choose another language.";
const GOOD = "Good Drop";
const SECOND = "Second Drop";
const THIRD = "Third Drop";
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const dropLine = `document.getElementById("drop-status")`;

export const hardenChecks = [
  {
    name: "a drop of several files names the ones that could not be read",
    timeout: 120_000,
    async run({ page, site, assert }) {
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`(() => {
        window.seen = [];
        new MutationObserver(() => window.seen.push(${dropLine}.textContent))
          .observe(${dropLine}, { childList: true, characterData: true, subtree: true });
      })()`);
      await page.eval(DROP_ON("#books-pane", [
        { name: "Good Drop.epub", base64: b64(shortBook(GOOD)) },
        { name: "broken.epub", base64: b64(new TextEncoder().encode("not a book")) },
        { name: "scan.pdf", base64: b64(makePdf({ pages: [["x"]], noText: true })) },
      ]));
      const line = "2 of 3 files could not be read: broken.epub (damaged), scan.pdf (no text)";
      await page.waitFor(`${dropLine}.textContent === ${js(line)}`, { timeout: 60_000, what: "the failure line" });
      assert.ok((await page.eval("window.seen")).includes("Reading broken.epub."), "the line named the file being read");
      assert.ok(await page.eval(`${dropLine}.classList.contains("error")`), "the line is an error");
      await waitForBookView(page, GOOD);
      await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
      await page.click("#voice-primary");
      assert.equal(await page.eval(`${dropLine}.textContent`), line, "the line stays after Start");
      await page.eval(DROP_ON("#books-pane", [{ name: "Second Drop.epub", base64: b64(shortBook(SECOND)) }]));
      await page.waitFor(`${dropLine}.textContent === ""`, { timeout: 30_000, what: "the emptied line" });
      await waitForBookView(page, SECOND);
      await removeBook(page, SECOND);
      await removeBook(page, GOOD);
    },
  },
  {
    name: "the file button takes several files",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      await page.goto(site);
      await closeIntro(page);
      assert.ok(await page.eval(`document.getElementById("book-file").multiple`), "the input takes several files");
      await page.setFiles("#book-file", [
        await tmpFile(tmp, "second-drop.epub", shortBook(SECOND)),
        await tmpFile(tmp, "third-drop.epub", shortBook(THIRD)),
      ]);
      await poll(() => page.eval(`[...document.querySelectorAll("#books-list .item-title")].map((b) => b.textContent)`),
        (titles) => titles.includes(SECOND) && titles.includes(THIRD), "both books on the shelf", 60_000);
      await removeBook(page, SECOND);
      await removeBook(page, THIRD);
    },
  },
  {
    name: "a book that no model spoke waits for a voice after its language changes",
    timeout: 120_000,
    async run({ page, site, tmp, assert }) {
      const title = "Faroese Wait";
      await page.goto(site);
      await closeIntro(page);
      await page.eval(`localStorage.setItem("wasmvoice.choice", ${js(JSON.stringify({ book: { modelId: "kokoro-82m-q8", voice: "af_bella" } }))})`);
      await page.goto(site);
      await closeIntro(page);
      await page.setFiles("#book-file", [await tmpFile(tmp, "faroese-wait.epub", shortBook(title, "fo"))]);
      await waitForBookView(page, title);
      await page.waitFor(`document.getElementById("book-status").textContent === ${js(LANGUAGE_MESSAGE)}`,
        { timeout: 10_000, what: "the language message" });
      const engineCalls = () => page.eval(`performance.getEntriesByType("resource").filter((e) => e.name.includes("/engine/")).length`);
      const before = await engineCalls();
      const dialogs = page.dialogs.length;
      await page.choose("#book-language", "en");
      await page.waitFor(`!document.getElementById("voice-pane").hidden`, { timeout: 30_000, what: "the voice pane" });
      assert.equal(await page.text("#voice-title"), `Choose a voice for "${title}"`);
      await poll(() => page.text("#voice-chosen"), (t) => t === "Chosen: Kokoro · Bella (US, female)", "the chosen voice");
      assert.equal((await storedBook(page, title)).state, "choosing");
      await sleep(3000);
      assert.equal(await engineCalls(), before, "no engine file was fetched");
      assert.deepEqual(page.dialogs.slice(dialogs), []);
      await removeBook(page, title);
    },
  },
];
