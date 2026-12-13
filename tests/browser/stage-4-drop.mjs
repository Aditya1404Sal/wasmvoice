// Stage 4 browser checks of a dropped clip in "Add your voice" (site/js/ui/own-voice-form.js): a clip longer than
// 15 seconds, and a file dropped on the page outside the form's drop zone.
import { tmpFile } from "./book-helpers.mjs";
import { js, openTextTool, shelfRows, sleep } from "./helpers.mjs";
import { visible } from "./stage-3-voices.mjs";
import { NEEDS_TYPED, OMNI, POCKET, openForm, openPane, toneWav } from "./stage-4-form.mjs";

const CUT = "Only the first 15 seconds of the clip are used. Type what those 15 seconds say.";
const READY_5 = "Your clip is ready: 5 seconds.";
const NOT_AUDIO = "This file is not audio the browser can read.";

const clipLine = (page, text, what) =>
  page.waitFor(`document.getElementById("own-clip-status").textContent === ${js(text)}`, { timeout: 15_000, what });

/** Page code: drops one file on the element; answers whether the page took the drop (the browser does not open the file). */
const dropFile = (selector, { name, type, bytes }) => `(() => {
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(${js(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0))], ${js(name)}, { type: ${js(type)} }));
  const target = document.querySelector(${js(selector)});
  target.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }));
  const drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
  target.dispatchEvent(drop);
  return drop.defaultPrevented;
})()`;

export const dropChecks = [
  {
    name: "a long dropped clip says that only its first 15 seconds are used",
    timeout: 60_000,
    async run({ page, site, tmp, assert }) {
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, OMNI, ".voice-add");
      await page.setFiles("#own-file", [await tmpFile(tmp, "long.wav", toneWav(20, 0.3))]);
      await clipLine(page, "Your clip is ready: 15 seconds.", "the long clip");
      assert.equal(await page.eval(visible("own-transcript-line")), true, "the words field is not shown");
      assert.equal(await page.eval(`document.getElementById("own-cut")?.hidden === false`), true, "the cut clip does not say so");
      assert.equal(await page.text("#own-cut"), CUT);
      assert.equal(await page.text("#own-words"), NEEDS_TYPED);
      await page.setFiles("#own-file", [await tmpFile(tmp, "five.wav", toneWav(5, 0.3))]);
      await clipLine(page, READY_5, "the 5 s clip");
      assert.equal(await page.eval(visible("own-cut")), false, "a clip of 5 seconds says it was cut");
      await page.click("#own-cancel");
      await page.click("#voice-close");
    },
  },
  {
    name: "a clip dropped outside the drop zone goes to the form, never to the books",
    timeout: 60_000,
    async run({ page, site, assert, log }) {
      await openTextTool(page, site);
      await openPane(page);
      await openForm(page, POCKET, ".voice-add");
      const books = (await shelfRows(page)).length;
      const audio = { name: "voice.wav", type: "audio/wav", bytes: toneWav(5, 0.3) };
      const text = { name: "dropped-book.txt", type: "text/plain", bytes: new TextEncoder().encode("A short book.\n\nIt has two parts.\n") };

      assert.equal(await page.eval(dropFile("#own-read", audio)), true, "the page did not take the dropped clip");
      await clipLine(page, READY_5, "the clip dropped on the text to read aloud");
      // A file that is not audio is ignored outside the zone: no book import, the form stays.
      assert.equal(await page.eval(dropFile("#own-title", text)), true, "the browser would open the dropped file");
      await sleep(1000);
      const state = await page.eval(`({ form: ${visible("own-voice")}, books: ${visible("books-pane")},
        clip: document.getElementById("own-clip-status").textContent })`);
      log(js(state));
      assert.deepEqual(state, { form: true, books: false, clip: READY_5 });
      assert.equal((await shelfRows(page)).length, books, "the dropped file became a book");
      // The zone itself takes any file and says what is wrong with it.
      await page.eval(dropFile("#own-drop", text));
      await clipLine(page, NOT_AUDIO, "the message for a file that is not audio");
      await page.click("#own-cancel");
      await page.click("#voice-close");
    },
  },
];
