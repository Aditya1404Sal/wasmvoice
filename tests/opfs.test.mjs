import test from "node:test";
import assert from "node:assert/strict";
import { createOpfsStorage } from "../site/js/store/opfs.js";

const notFound = () => new DOMException("A requested file or directory could not be found.", "NotFoundError");

/**
 * A fake OPFS folder. A file is its size; `null` is a file that is gone by the time getFile() runs
 * (Chrome lists a writable's `.crswap` file until close() moves it over the real file).
 */
function fakeFolder(tree) {
  return {
    kind: "directory",
    async getDirectoryHandle(name) {
      const sub = tree[name];
      if (!sub || typeof sub !== "object") throw notFound();
      return fakeFolder(sub);
    },
    async *entries() {
      for (const [name, value] of Object.entries(tree)) {
        if (value && typeof value === "object") yield [name, fakeFolder(value)];
        else yield [name, { kind: "file", async getFile() { if (value === null) throw notFound(); return { size: value }; } }];
      }
    },
  };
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
      { path: "shelf/a/chapter-001.m4a", bytes: 300 },
      { path: "shelf/a/meta.json", bytes: 10 },
      { path: "shelf/b/meta.json", bytes: 11 },
      { path: "shelf/b/parts/001/0002.bin", bytes: 40 },
    ]);
  } finally {
    delete navigator.storage;
  }
});
