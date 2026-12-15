import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SITE_JS = fileURLToPath(new URL("../site/js/", import.meta.url));
const sources = readdirSync(SITE_JS, { recursive: true })
  .filter((name) => name.endsWith(".js"))
  .map((name) => ({ name, text: readFileSync(SITE_JS + name, "utf8") }));

/** The files whose text matches `pattern`. */
const filesWith = (pattern) => sources.filter((s) => pattern.test(s.text)).map((s) => s.name).sort();

test("each small helper is written once in the site code", () => {
  assert.deepEqual(filesWith(/sameBytes = /), ["audio/mp4-read.js"]);
  assert.deepEqual(filesWith(/\/ 1e6\b/), ["ui/bytes.js"]);
  assert.deepEqual(filesWith(/\/ 1048576\b|1024 \*\* 3|104857\.6/), []);
  assert.deepEqual(filesWith(/split\(\/\[-_\]\/\)/), ["catalogue/catalogue.js"]);
  assert.deepEqual(filesWith(/new DOMException\([^)]*"AbortError"\)/), ["abort.js"]);
});
