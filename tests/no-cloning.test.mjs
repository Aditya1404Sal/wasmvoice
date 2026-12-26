import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = fileURLToPath(new URL("../site/", import.meta.url));
// Binary files (.wasm, .bin) are not read.
const TEXT = new Set([".js", ".mjs", ".html", ".css", ".json", ".txt", ".md", ""]);
/** What the site would need to use the microphone, listen to a tab or clone a voice; none of it may be in site/. */
const FORBIDDEN = [/getUserMedia/, /getDisplayMedia/, /MediaRecorder/, /--voice-ref/, /reference_text/, /["']clon["']|--task[ =]+clon\b/, /READ_ALOUD/];

/** @returns {string[]} every file under `dir` */
const filesUnder = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));

test("no text file of the site uses the microphone, listens to a tab or clones a voice", () => {
  const files = filesUnder(SITE).filter((f) => TEXT.has(extname(f)));
  assert.ok(files.length > 50, `only ${files.length} text files under site/`);
  const found = files.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return FORBIDDEN.filter((re) => re.test(text)).map((re) => `${relative(SITE, file)}: ${re}`);
  });
  assert.deepEqual(found, []);
});
