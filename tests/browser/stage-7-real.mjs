// Stage 7 (the real run): Supertonic makes a WAV from the lighthouse sentence, the Transcribe tab turns it back into
// text, and the page gives a .txt with "lighthouse" and an .srt with at least one cue. It skips until the local model
// copy holds a Whisper GGUF (node tools/fill-mirror.mjs --transcribe). The ids below are those of the Task 14 tab.
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { MIRROR_DIR } from "../../tools/browser/run.mjs";
import { defaultVoice } from "../../site/js/catalogue/catalogue.js";
import { READY, openTextTool, sleep, waitForEnd, watchStatus } from "./helpers.mjs";
import { TEXT, chosenIn, pickVoice } from "./stage-3-voices.mjs";
import { TEST_TEXT } from "./texts.mjs";

const SUPERTONIC = "supertonic-3-f16";
const SENTENCE = TEST_TEXT.split("\n\n")[0];
const TAB = "#tab-transcribe";
const FILE = "#transcribe-file";
const LANGUAGE = "#transcribe-language";
const START = "#transcribe-start";
const DOWNLOADS = { txt: "#transcribe-download-txt", srt: "#transcribe-download-srt" };
const WORK_TIMEOUT = 60 * 60_000;

/** @returns {string | null} why the check cannot run: the local model copy has no Whisper file */
function skipReason() {
  const has = existsSync(MIRROR_DIR) && readdirSync(MIRROR_DIR, { recursive: true }).some((f) => /whisper.*\.gguf$/i.test(String(f)));
  return has ? null : "the local model copy has no Whisper file (node tools/fill-mirror.mjs --transcribe)";
}

/** Makes the WAV of SENTENCE in the Text tab, the way stage 3 does, and answers its path. */
async function makeSpeech({ page, site }) {
  await openTextTool(page, site);
  await page.fill("#text", SENTENCE);
  await sleep(1500);
  await page.choose("#language", "en");
  await pickVoice(page, TEXT, SUPERTONIC, defaultVoice(JSON.parse(await readFile(new URL("../../site/catalogue.json", import.meta.url), "utf8")).models
    .find((m) => m.id === SUPERTONIC), "en"));
  await chosenIn(page, TEXT);
  await watchStatus(page);
  await page.click("#make");
  const end = await waitForEnd(page, 600_000);
  if (end.text !== READY) throw new Error(`the status says ${end.text}; details: ${end.details}`);
  return (await page.download(() => page.click("#download-wav"))).path;
}

export const realChecks = [
  {
    name: "a spoken lighthouse sentence becomes a transcript with a .txt and an .srt",
    skip: skipReason(),
    timeout: 2 * WORK_TIMEOUT,
    async run(ctx) {
      const { page, assert, log } = ctx;
      const wav = await makeSpeech(ctx);
      await page.click(TAB);
      await page.setFiles(FILE, [wav]);
      await page.choose(LANGUAGE, "en");
      await page.click(START);
      await page.waitFor(`(() => { const b = document.querySelector(${JSON.stringify(DOWNLOADS.txt)}); return !!b && !b.disabled && !b.hidden; })()`,
        { timeout: WORK_TIMEOUT, what: "the transcript to be ready" });
      const txt = await readFile((await page.download(() => page.click(DOWNLOADS.txt))).path, "utf8");
      const srt = await readFile((await page.download(() => page.click(DOWNLOADS.srt))).path, "utf8");
      log(`${txt.length} characters of text, ${(srt.match(/-->/g) ?? []).length} cue(s)`);
      assert.match(txt, /lighthouse/i);
      assert.match(srt, /^1\r?\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\r?\n/m);
    },
  },
];
