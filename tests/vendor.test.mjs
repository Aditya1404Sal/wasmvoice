import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const SITE = new URL("../site/", import.meta.url);
const sha = (path) => createHash("sha256").update(readFileSync(new URL(path, SITE))).digest("hex");

test("the pdf.js files match the hashes in VERSION.txt", () => {
  const version = readFileSync(new URL("vendor/pdfjs/VERSION.txt", SITE), "utf8");
  assert.match(version, /^pdf\.js 6\.5\.438$/m);
  for (const [name, path] of [["pdf.mjs", "vendor/pdfjs/pdf.mjs"], ["pdf.worker.mjs", "vendor/pdfjs/pdf.worker.mjs"], ["LICENSE", "licenses/pdfjs-Apache-2.0.txt"]]) {
    const line = version.split("\n").find((l) => l.startsWith(`${name} SHA-256`) || l.startsWith(`${name} SHA-256 (`));
    assert.ok(line, `${name} has no hash line`);
    assert.equal(line.match(/[0-9a-f]{64}/)[0], sha(path), name);
  }
});

test("the licence is linked and the character maps are there", () => {
  assert.ok(existsSync(new URL("licenses/pdfjs-Apache-2.0.txt", SITE)));
  assert.match(readFileSync(new URL("notices.html", SITE), "utf8"), /href="\/licenses\/pdfjs-Apache-2\.0\.txt"/);
  assert.ok(readdirSync(new URL("vendor/pdfjs/cmaps/", SITE)).filter((f) => f.endsWith(".bcmap")).length >= 100);
});
