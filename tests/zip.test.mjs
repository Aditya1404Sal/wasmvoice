import test from "node:test";
import assert from "node:assert/strict";
import { readZip, unzip } from "../site/js/books/zip.js";
import { makeZip } from "./helpers/zip.mjs";

const dec = (b) => new TextDecoder().decode(b);

test("stored and deflated files read back", async () => {
  const zip = makeZip([
    { name: "mimetype", data: "application/epub+zip", store: true },
    { name: "a/b.txt", data: "hello ".repeat(1000) },
  ]);
  const entries = readZip(zip);
  assert.equal(dec(await unzip(zip, entries.get("mimetype"))), "application/epub+zip");
  assert.equal(dec(await unzip(zip, entries.get("a/b.txt"))), "hello ".repeat(1000));
  assert.equal(entries.get("a/b.txt").method, 8);
});

test("sizes come from the central directory when a data descriptor is used", async () => {
  const zip = makeZip([
    { name: "d.txt", data: "descriptor ".repeat(50), dataDescriptor: true },
    { name: "e.txt", data: "after", dataDescriptor: true, store: true },
  ]);
  const entries = readZip(zip);
  assert.equal(dec(await unzip(zip, entries.get("d.txt"))), "descriptor ".repeat(50));
  assert.equal(dec(await unzip(zip, entries.get("e.txt"))), "after");
});

test("UTF-8 names", () => {
  const entries = readZip(makeZip([{ name: "Kapitel ü.xhtml", data: "x" }]));
  assert.ok(entries.has("Kapitel ü.xhtml"));
});

test("a file that is not a ZIP is refused", () =>
  assert.throws(() => readZip(new Uint8Array(100)), { name: "BookError", code: "zip" }));

test("a wrong size is refused", async () => {
  const zip = makeZip([{ name: "a.txt", data: "abc", store: true }]);
  const entry = readZip(zip).get("a.txt");
  await assert.rejects(unzip(zip, { ...entry, size: entry.size + 1 }), { name: "BookError", code: "zip" });
});

test("the encrypted flag is reported, and reading such an entry is a drm error", async () => {
  const zip = makeZip([{ name: "s.txt", data: "secret", store: true, encrypted: true }]);
  const entry = readZip(zip).get("s.txt");
  assert.equal(entry.encrypted, true);
  await assert.rejects(unzip(zip, entry), { name: "BookError", code: "drm" });
});
