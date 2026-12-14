import test from "node:test";
import assert from "node:assert/strict";
import { createOpfsStorage } from "../site/js/store/opfs.js";

const notFound = () => new DOMException("A requested file or directory could not be found.", "NotFoundError");

/**
 * A fake OPFS folder. A file is its size or its text; `null` is a file that is gone by the time getFile() runs
 * (Chrome lists a writable's `.crswap` file until close() moves it over the real file). `reads` gets the name
 * of every file that getFile() opens.
 */
function fakeFolder(tree, reads = []) {
  const fileOf = (name, value) => ({
    kind: "file",
    async getFile() {
      reads.push(name);
      if (value === null) throw notFound();
      return typeof value === "string" ? new File([value], name, { lastModified: 1 }) : { size: value, lastModified: 1 };
    },
  });
  return {
    kind: "directory",
    async getDirectoryHandle(name) {
      const sub = tree[name];
      if (!sub || typeof sub !== "object") throw notFound();
      return fakeFolder(sub, reads);
    },
    async getFileHandle(name) {
      if (!(name in tree) || (tree[name] && typeof tree[name] === "object")) throw notFound();
      return fileOf(name, tree[name]);
    },
    async removeEntry(name) {
      if (!(name in tree)) throw notFound();
      delete tree[name];
    },
    async *entries() {
      for (const [name, value] of Object.entries(tree)) {
        if (value && typeof value === "object") yield [name, fakeFolder(value, reads)];
        else yield [name, fileOf(name, value)];
      }
    },
  };
}

/** Runs `body` with a Storage on `root` as the page's OPFS root. */
async function withRoot(root, body) {
  Object.defineProperty(navigator, "storage", { value: { getDirectory: async () => root }, configurable: true });
  try {
    await body(await createOpfsStorage());
  } finally {
    delete navigator.storage;
  }
}

test("list skips Chrome's swap files and files that are gone during the walk", async () => {
  const root = fakeFolder({
    shelf: {
      a: { "meta.json": 10, "meta.json.crswap": 12, "chapter-001.m4a": 300 },
      b: { "meta.json": 11, parts: { "001": { "0001.bin": null, "0002.bin": 40 } } },
    },
  });
  Object.defineProperty(navigator, "storage", { value: { getDirectory: async () => root }, configurable: true });
  try {
    const storage = await createOpfsStorage();
    const listed = (await storage.list("shelf/")).sort((x, y) => (x.path < y.path ? -1 : 1));
    assert.deepEqual(listed, [
      { path: "shelf/a/chapter-001.m4a", bytes: 300, modified: 1 },
      { path: "shelf/a/meta.json", bytes: 10, modified: 1 },
      { path: "shelf/b/meta.json", bytes: 11, modified: 1 },
      { path: "shelf/b/parts/001/0002.bin", bytes: 40, modified: 1 },
    ]);
  } finally {
    delete navigator.storage;
  }
});

test("folders gives the names of the folders under a prefix and reads no file", async () => {
  const reads = [];
  const root = fakeFolder({ shelf: { a: { "meta.json": 10, parts: { "001": {} } }, b: {}, "stray.json": 3 } }, reads);
  await withRoot(root, async (storage) => {
    assert.deepEqual((await storage.folders("shelf/")).sort(), ["a", "b"]);
    assert.deepEqual(await storage.folders("nothing/"), []);
  });
  assert.deepEqual(reads, []);
});

test("readJson of a JSON file that a crash left empty or cut is null", async () => {
  const tree = { models: { m: { "a.ok.json": "", "b.ok.json": '{"bytes":', "c.ok.json": '{"bytes":5}' } } };
  await withRoot(fakeFolder(tree), async (storage) => {
    assert.equal(await storage.readJson("models/m/a.ok.json"), null);
    assert.equal(await storage.readJson("models/m/b.ok.json"), null);
    assert.deepEqual(await storage.readJson("models/m/c.ok.json"), { bytes: 5 });
    assert.equal(await storage.readJson("models/m/missing.ok.json"), null);
  });
  // A first write that is still going on is empty too, so nothing is removed.
  assert.deepEqual(Object.keys(tree.models.m).sort(), ["a.ok.json", "b.ok.json", "c.ok.json"]);
});
