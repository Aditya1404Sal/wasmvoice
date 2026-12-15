import test from "node:test";
import assert from "node:assert/strict";
import { inflateRaw, readZip, unzip } from "../site/js/books/zip.js";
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

test("a name without the UTF-8 flag is read as code page 437, unless it is valid UTF-8", () => {
  // "Kapitel ü" in code page 437 (ü = 0x81), and the same name in UTF-8 written by a tool that sets no flag.
  const cp437 = Uint8Array.from([..."Kapitel ".split("").map((c) => c.charCodeAt(0)), 0x81, ..."1.xhtml".split("").map((c) => c.charCodeAt(0))]);
  const utf8 = new TextEncoder().encode("Kapitel ü2.xhtml");
  const entries = readZip(makeZip([{ name: "", nameBytes: cp437, data: "x" }, { name: "", nameBytes: utf8, data: "y" }]));
  assert.deepEqual([...entries.keys()], ["Kapitel ü1.xhtml", "Kapitel ü2.xhtml"]);
});

test("an entry that inflates past its size stops there and is refused", async () => {
  const zip = makeZip([{ name: "bomb.xhtml", data: new Uint8Array(20_000_000) }]);
  const entry = readZip(zip).get("bomb.xhtml");
  let inflated = null;
  const inflate = async (data, max) => {
    inflated = await inflateRaw(data, max).catch((e) => e);
    if (inflated instanceof Error) throw inflated;
    return inflated;
  };
  await assert.rejects(unzip(zip, { ...entry, size: 1000 }, { inflate }), { name: "BookError", code: "zip" });
  assert.ok(inflated instanceof RangeError, `the inflater gave ${inflated?.length ?? inflated} bytes`);
});

/** A copy of the one-file ZIP with `edit(view, eocd, central)` applied; offsets are those of the EOCD and the central entry. */
function patched(edit, files = [{ name: "a.txt", data: "abc", store: true }]) {
  const zip = makeZip(files).slice();
  const view = new DataView(zip.buffer);
  const eocd = zip.length - 22;
  edit(view, eocd, view.getUint32(eocd + 16, true));
  return zip;
}
const zipError = (message) => ({ name: "BookError", code: "zip", message });

test("a ZIP64 directory or entry is refused with its own message", () => {
  const edits = [
    (v, eocd) => v.setUint16(eocd + 10, 0xffff, true),
    (v, eocd) => v.setUint32(eocd + 12, 0xffffffff, true),
    (v, eocd) => v.setUint32(eocd + 16, 0xffffffff, true),
    (v, eocd, cd) => v.setUint32(cd + 20, 0xffffffff, true),
    (v, eocd, cd) => v.setUint32(cd + 24, 0xffffffff, true),
    (v, eocd, cd) => v.setUint32(cd + 42, 0xffffffff, true),
  ];
  for (const [i, edit] of edits.entries()) assert.throws(() => readZip(patched(edit)), zipError("ZIP64 is not supported"), `edit ${i}`);
});

test("a central directory that is not where the end record says, or holds fewer entries, is refused", () => {
  assert.throws(() => readZip(patched((v, eocd, cd) => v.setUint32(eocd + 16, cd - 1, true))), zipError("bad central directory"));
  assert.throws(() => readZip(patched((v, eocd) => v.setUint16(eocd + 10, 2, true))), zipError("bad central directory"));
});

test("an unknown method, a bad local header and a truncated entry are refused", async () => {
  const zip = makeZip([{ name: "a.txt", data: "abc", store: true }]);
  const entry = readZip(zip).get("a.txt");
  await assert.rejects(unzip(zip, { ...entry, method: 12 }), zipError("unsupported method 12"));
  await assert.rejects(unzip(zip, { ...entry, offset: entry.offset + 1 }), zipError("bad local header"));
  await assert.rejects(unzip(zip, { ...entry, offset: zip.length - 10 }), zipError("bad local header"));
  await assert.rejects(unzip(zip, { ...entry, compressedSize: zip.length }), zipError("truncated entry"));
});

test("deflate data that cannot be inflated is a zip error that names the entry", async () => {
  const zip = makeZip([{ name: "c.xhtml", data: "deflated ".repeat(20) }]);
  const entry = readZip(zip).get("c.xhtml");
  // The data after the 30-byte local header and the name; 0xff bytes start a reserved block type that no inflater accepts.
  const start = entry.offset + 30 + "c.xhtml".length;
  const broken = zip.slice();
  broken.fill(0xff, start, start + entry.compressedSize);
  await assert.rejects(unzip(broken, entry), zipError("cannot inflate c.xhtml"));
});
