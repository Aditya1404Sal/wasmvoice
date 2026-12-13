import test from "node:test";
import assert from "node:assert/strict";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";

const base = { kind: "narration", language: "en", modelId: "m", voice: "M1", text: "hello" };
const setup = () => {
  const storage = createFakeStorage();
  return { storage, shelf: createShelf(storage) };
};

test("add makes a waiting item with an id and a date", async () => {
  const { shelf } = setup();
  const item = await shelf.add(base);
  assert.equal(item.state, "waiting");
  assert.equal(item.seconds, null);
  assert.ok(item.id);
  assert.ok(!Number.isNaN(Date.parse(item.createdAt)));
  assert.deepEqual(await shelf.get(item.id), item);
});

test("a narration without a title gets the first 40 characters of its text", async () => {
  const { shelf } = setup();
  const item = await shelf.add({ ...base, text: "a".repeat(60) });
  assert.equal(item.title, "a".repeat(40) + "…");
  const short = await shelf.add({ ...base, text: "  hi \n\n there  " });
  assert.equal(short.title, "hi there");
});

test("update changes the stored item", async () => {
  const { shelf } = setup();
  const item = await shelf.add(base);
  const next = await shelf.update(item.id, { state: "ready", seconds: 12.5, id: "x", kind: "book", createdAt: "x" });
  assert.equal(next.state, "ready");
  assert.equal(next.seconds, 12.5);
  assert.equal(next.id, item.id);
  assert.equal(next.kind, "narration");
  assert.equal(next.createdAt, item.createdAt);
  assert.deepEqual(await shelf.get(item.id), next);
});

test("list is newest first", async () => {
  const { shelf, storage } = setup();
  const a = await shelf.add(base);
  const b = await shelf.add(base);
  const c = await shelf.add(base);
  for (const [item, at] of [[a, "2026-01-01T00:00:00.000Z"], [b, "2026-03-01T00:00:00.000Z"], [c, "2026-02-01T00:00:00.000Z"]]) {
    await storage.writeJson(`shelf/${item.id}/meta.json`, { ...item, createdAt: at });
  }
  assert.deepEqual((await shelf.list()).map((i) => i.id), [b.id, c.id, a.id]);
});

test("saveFile then readFile gives the same bytes", async () => {
  const { shelf } = setup();
  const item = await shelf.add(base);
  await shelf.saveFile(item.id, "audio.m4a", new Uint8Array([1, 2, 3]));
  await shelf.saveFile(item.id, "audio.m4a", new Uint8Array([4, 5]));
  const blob = await shelf.readFile(item.id, "audio.m4a");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [4, 5]);
});

test("remove deletes the item and all of its files", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.add(base);
  await shelf.saveFile(item.id, "audio.m4a", new Uint8Array([1]));
  await shelf.remove(item.id);
  assert.deepEqual(await storage.list("shelf/" + item.id + "/"), []);
  assert.deepEqual(await shelf.list(), []);
});

test("get of an unknown id is null", async () => {
  const { shelf } = setup();
  assert.equal(await shelf.get("nope"), null);
});
