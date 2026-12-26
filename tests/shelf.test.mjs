import test from "node:test";
import assert from "node:assert/strict";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf, ItemGoneError } from "../site/js/store/shelf.js";
import { speechText } from "../site/js/text/speech-text.js";
import { CELL, HEADER, LISTING_START, TABLE_END, markInline, markListing, markTable } from "../site/js/text/marks.js";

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

test("list reads the folder names and each meta.json, not every file", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.addBook(addBase);
  for (let c = 1; c <= 3; c++) await shelf.saveFile(item.id, `chapter-00${c}.m4a`, Uint8Array.of(c));
  const listed = [];
  const list = storage.list.bind(storage);
  storage.list = async (prefix) => { listed.push(prefix); return list(prefix); };
  assert.deepEqual((await shelf.list()).map((i) => i.id), [item.id]);
  assert.deepEqual(listed, []);
});

test("saveFile then readFile gives the same bytes", async () => {
  const { shelf } = setup();
  const item = await shelf.add(base);
  await shelf.saveFile(item.id, "audio.m4a", new Uint8Array([1, 2, 3]));
  await shelf.saveFile(item.id, "audio.m4a", new Uint8Array([4, 5]));
  const blob = await shelf.readFile(item.id, "audio.m4a");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [4, 5]);
});

test("saveStream writes the bytes of a stream, and a stream that breaks leaves no file", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.add(base);
  await shelf.saveStream(item.id, "source.webm", ReadableStream.from([new Uint8Array([1, 2]), new Uint8Array([3])]));
  const blob = await shelf.readFile(item.id, "source.webm");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3]);

  const broken = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array([9]));
      controller.error(new Error("the stream broke"));
    },
  });
  await assert.rejects(shelf.saveStream(item.id, "source.webm", broken), /the stream broke/);
  assert.equal(await storage.size(`shelf/${item.id}/source.webm`), null);
  await assert.rejects(shelf.saveStream(item.id, "../x", ReadableStream.from([])), TypeError);
});

test("remove takes the item's folder in one step", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.addBook(addBase);
  await shelf.saveFile(item.id, "chapter-001.m4a", Uint8Array.of(1));
  const removed = [];
  const remove = storage.remove.bind(storage);
  storage.remove = async (path) => { removed.push(path); return remove(path); };
  await shelf.remove(item.id);
  assert.deepEqual(removed, [`shelf/${item.id}`]);
  assert.deepEqual(await storage.list(`shelf/${item.id}/`), []);
});

test("removeLost removes old folders without a readable meta.json, and keeps new ones", async () => {
  const { shelf, storage } = setup();
  const kept = await shelf.addBook(addBase);
  // A crash during Remove or Add left these.
  await storage.writeJson("shelf/lost/book.json", { chapters: [] });
  await storage.append("shelf/lost/chapter-001.m4a", Uint8Array.of(1));
  await storage.append("shelf/empty-meta/meta.json", new Uint8Array(0));
  const folders = async () => (await storage.folders("shelf/")).sort();
  // Files of the last ten minutes stay: another tab may be adding that book.
  await shelf.removeLost();
  assert.deepEqual(await folders(), ["empty-meta", kept.id, "lost"].sort());
  await shelf.removeLost({ now: Date.now() + 11 * 60_000 });
  assert.deepEqual(await folders(), [kept.id]);
  assert.deepEqual(await shelf.get(kept.id), kept);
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

const book = { title: "B", author: "A", language: "en", cover: { type: "image/jpeg", bytes: Uint8Array.of(1, 2) },
  chapters: [{ title: "One", text: "a." }, { title: "Two", text: "bb." }] };
const addBase = { book, language: "en", modelId: "m", voice: "M1", chunkCounts: [1, 3] };
const bytes = async (blob) => [...new Uint8Array(await blob.arrayBuffer())];

test("addBook stores the text, the cover and the chapters", async () => {
  const { shelf } = setup();
  const item = await shelf.addBook(addBase);
  assert.equal(item.kind, "book");
  assert.equal(item.state, "choosing");
  assert.equal(item.cover, "cover.jpg");
  assert.equal(item.textLength, 5);
  assert.deepEqual(item.chapters[1], { title: "Two", chunks: 3, done: 0, segments: 0, state: "waiting", seconds: null });
  assert.deepEqual(await shelf.get(item.id), item);
  assert.deepEqual(await shelf.readBookText(item.id), book.chapters);
  assert.deepEqual(await bytes(await shelf.readFile(item.id, "cover.jpg")), [1, 2]);
});

test("a book's textLength is the length of the text the voice reads", async () => {
  const { shelf } = setup();
  const text = markListing(["f(x)", "g(y)"]);
  const item = await shelf.addBook({ ...addBase, book: { ...book, chapters: [{ title: "One", text }] }, chunkCounts: [1] });
  assert.equal(item.textLength, speechText(text, "en").length);
  assert.ok(item.textLength > 2 * text.length);
});

test("a book that could not be saved is not listed", async () => {
  const storage = createFakeStorage();
  const append = storage.append.bind(storage);
  storage.append = async (path, data) => {
    if (path.endsWith("cover.jpg")) throw new Error("disk full");
    return append(path, data);
  };
  const shelf = createShelf(storage);
  await assert.rejects(shelf.addBook(addBase), /disk full/);
  assert.deepEqual(await shelf.list(), []);
});

test("two updates at the same time keep both changes", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  await Promise.all([
    shelf.update(id, () => ({ position: { chapter: 1, seconds: 5 } })),
    shelf.updateChapter(id, 0, { done: 1 }),
  ]);
  const got = await shelf.get(id);
  assert.deepEqual(got.position, { chapter: 1, seconds: 5 });
  assert.equal(got.chapters[0].done, 1);
});

test("an update after a remove of the same id rejects and brings nothing back", async () => {
  const { shelf, storage } = setup();
  const { id } = await shelf.addBook(addBase);
  const first = shelf.update(id, { state: "converting" });
  const removed = shelf.remove(id);
  const late = shelf.update(id, { position: { chapter: 0, seconds: 1 } });
  await first;
  await removed;
  await assert.rejects(late, /no such shelf item/);
  // The player's position save knows this one error apart from the others.
  await assert.rejects(shelf.update(id, { position: { chapter: 0, seconds: 2 } }), ItemGoneError);
  assert.deepEqual(await storage.list(`shelf/${id}/`), []);
  assert.equal(await shelf.get(id), null);
});

test("updateChapter changes one chapter", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  const next = await shelf.updateChapter(id, 1, { state: "ready", seconds: 3 });
  assert.equal(next.chapters[1].state, "ready");
  assert.equal(next.chapters[1].seconds, 3);
  assert.equal(next.chapters[1].chunks, 3);
  assert.equal(next.chapters[0].state, "waiting");
});

test("resetBook removes the audio and starts the chapters again", async () => {
  const { shelf, storage } = setup();
  const { id } = await shelf.addBook(addBase);
  await shelf.saveFile(id, "chapter-001.m4a", Uint8Array.of(1));
  await shelf.saveFile(id, "parts/002/0001.bin", Uint8Array.of(2));
  await shelf.updateChapter(id, 0, { state: "ready", done: 1, segments: 1, seconds: 4 });
  await shelf.update(id, { state: "ready", seconds: 9, position: { chapter: 0, seconds: 2 } });
  const next = await shelf.resetBook(id, { voice: "F1", chunkCounts: [2, 2] });
  const names = (await storage.list(`shelf/${id}/`)).map((f) => f.path.slice(`shelf/${id}/`.length)).sort();
  assert.deepEqual(names, ["book.json", "cover.jpg", "meta.json"]);
  assert.equal(next.voice, "F1");
  assert.equal(next.language, "en");
  assert.equal(next.state, "waiting");
  assert.equal(next.seconds, null);
  assert.equal("position" in next, false);
  assert.deepEqual(next.chapters.map((c) => [c.chunks, c.done, c.segments, c.state, c.seconds]),
    [[2, 0, 0, "waiting", null], [2, 0, 0, "waiting", null]]);
  assert.deepEqual(await shelf.get(id), next);
});

test("resetBook writes meta.json before it removes the audio", async () => {
  const { shelf, storage } = setup();
  const { id } = await shelf.addBook(addBase);
  await shelf.saveFile(id, "chapter-001.m4a", Uint8Array.of(1));
  await shelf.updateChapter(id, 0, { state: "ready", done: 1, segments: 1, seconds: 4 });
  await shelf.update(id, { state: "ready", seconds: 9 });
  // The page ends while the audio is removed.
  storage.remove = async () => { throw new Error("the tab was closed"); };
  await assert.rejects(shelf.resetBook(id, { chunkCounts: [1, 3] }), /the tab was closed/);
  const item = await shelf.get(id);
  assert.equal(item.state, "waiting");
  assert.deepEqual(item.chapters.map((c) => c.state), ["waiting", "waiting"]);
});

test("resetBook changes the model", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  const next = await shelf.resetBook(id, { modelId: "kokoro-82m-q8", voice: "ff_siwis", language: "fr", chunkCounts: [2, 4] });
  assert.deepEqual([next.modelId, next.voice, next.language], ["kokoro-82m-q8", "ff_siwis", "fr"]);
  assert.deepEqual(next.chapters.map((c) => c.chunks), [2, 4]);
  assert.deepEqual(await shelf.get(id), next);
  // Without a modelId the model stays.
  assert.equal((await shelf.resetBook(id, { voice: "ff_siwis", chunkCounts: [2, 4] })).modelId, "kokoro-82m-q8");
});

test("removeFiles removes only the files with that prefix", async () => {
  const { shelf, storage } = setup();
  const { id } = await shelf.add(base);
  await shelf.saveFile(id, "parts/001/0001.bin", Uint8Array.of(1));
  await shelf.saveFile(id, "parts/002/0001.bin", Uint8Array.of(2));
  await shelf.removeFiles(id, "parts/001/");
  const names = (await storage.list(`shelf/${id}/`)).map((f) => f.path.slice(`shelf/${id}/`.length)).sort();
  assert.deepEqual(names, ["meta.json", "parts/002/0001.bin"]);
});

test("removeFiles refuses a prefix that would take the item's own files", async () => {
  const { shelf, storage } = setup();
  const { id } = await shelf.addBook(addBase);
  for (const prefix of ["meta", "meta.json", "b", "book.json", "cover"]) {
    await assert.rejects(shelf.removeFiles(id, prefix), TypeError, prefix);
  }
  const names = (await storage.list(`shelf/${id}/`)).map((f) => f.path.slice(`shelf/${id}/`.length)).sort();
  assert.deepEqual(names, ["book.json", "cover.jpg", "meta.json"]);
});

test("removeFiles waits for the item's earlier operations", async () => {
  const { shelf, storage } = setup();
  const { id } = await shelf.addBook(addBase);
  const calls = [];
  const writeJson = storage.writeJson.bind(storage);
  const list = storage.list.bind(storage);
  storage.writeJson = async (path, value) => { calls.push("write"); return writeJson(path, value); };
  storage.list = async (prefix) => { calls.push("list"); return list(prefix); };
  await Promise.all([shelf.update(id, { state: "waiting" }), shelf.removeFiles(id, "parts/")]);
  assert.deepEqual(calls, ["write", "list"]);
});

test("a chunk count for each chapter, or the book is not changed", async () => {
  const { shelf } = setup();
  await assert.rejects(shelf.addBook({ ...addBase, chunkCounts: [1] }), RangeError);
  const { id } = await shelf.addBook(addBase);
  const before = await shelf.get(id);
  await assert.rejects(shelf.setChoice(id, { modelId: "m", voice: "v", language: "en", chunkCounts: [1] }), RangeError);
  await assert.rejects(shelf.setChoice(id, { modelId: "m", voice: "v", language: "en", chunkCounts: [1, -1] }), RangeError);
  await assert.rejects(shelf.resetBook(id, { chunkCounts: [1, 2, 3] }), RangeError);
  assert.deepEqual(await shelf.get(id), before);
});

test("bytesOf grows by the sizes of the files saved", async () => {
  const { shelf, storage } = setup();
  // "é" is 2 bytes in UTF-8, and meta.json holds it 60 times (the text and the title): bytes, not characters.
  const { id } = await shelf.add({ ...base, text: "é".repeat(30) });
  const before = await shelf.bytesOf(id);
  const meta = JSON.stringify(await shelf.get(id));
  assert.equal(before, meta.length + 60);
  await shelf.saveFile(id, "a.bin", new Uint8Array(1000));
  await shelf.saveFile(id, "parts/b.bin", new Uint8Array(234));
  assert.equal(await shelf.bytesOf(id), before + 1234);
  await storage.remove(`shelf/${id}/a.bin`);
  assert.equal(await shelf.bytesOf(id), before + 234);
});

test("list skips an item whose meta cannot be read", async () => {
  const { shelf, storage } = setup();
  const good = await shelf.add(base);
  await storage.append("shelf/broken/meta.json", new TextEncoder().encode("{"));
  assert.deepEqual((await shelf.list()).map((i) => i.id), [good.id]);
});

test("items with the same date have a fixed order", async () => {
  const { shelf, storage } = setup();
  const items = [await shelf.add(base), await shelf.add(base), await shelf.add(base)];
  for (const item of items) await storage.writeJson(`shelf/${item.id}/meta.json`, { ...item, createdAt: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual((await shelf.list()).map((i) => i.id), items.map((i) => i.id).sort());
});

test("names with .. or a leading / are refused", async () => {
  const { shelf } = setup();
  const { id } = await shelf.add(base);
  await assert.rejects(shelf.saveFile(id, "../x", new Uint8Array(1)), TypeError);
  await assert.rejects(shelf.saveFile(id, "a/../x", new Uint8Array(1)), TypeError);
  await assert.rejects(shelf.saveFile(id, "", new Uint8Array(1)), TypeError);
  await assert.rejects(shelf.readFile(id, "/x"), TypeError);
  await assert.rejects(shelf.removeFiles(id, "../"), TypeError);
  await shelf.saveFile(id, "parts/001/0001.bin", Uint8Array.of(7));
  assert.deepEqual(await bytes(await shelf.readFile(id, "parts/001/0001.bin")), [7]);
});

test("a text of exactly 40 characters is the whole title; 41 are cut", async () => {
  const { shelf } = setup();
  assert.equal((await shelf.add({ ...base, text: "b".repeat(40) })).title, "b".repeat(40));
  assert.equal((await shelf.add({ ...base, text: "b".repeat(41) })).title, "b".repeat(40) + "…");
});

test("a title cut keeps characters of two code units whole", async () => {
  const { shelf } = setup();
  assert.equal((await shelf.add({ ...base, text: "😀".repeat(50) })).title, "😀".repeat(40) + "…");
});

test("readFile of a missing file and update of an unknown id reject", async () => {
  const { shelf } = setup();
  const { id } = await shelf.add(base);
  await assert.rejects(shelf.readFile(id, "nope.bin"));
  await assert.rejects(shelf.update("unknown", { state: "ready" }), /no such shelf item/);
});

test("remove leaves the other items", async () => {
  const { shelf } = setup();
  const a = await shelf.add(base);
  const b = await shelf.add(base);
  await shelf.saveFile(a.id, "audio.m4a", Uint8Array.of(1));
  await shelf.saveFile(b.id, "audio.m4a", Uint8Array.of(2));
  await shelf.remove(a.id);
  assert.deepEqual((await shelf.list()).map((i) => i.id), [b.id]);
  assert.deepEqual(await bytes(await shelf.readFile(b.id, "audio.m4a")), [2]);
});

test("setChoice keeps \"choosing\"", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  const item = await shelf.setChoice(id, { modelId: "kokoro-82m-q8", voice: "af_heart", language: "en", chunkCounts: [4, 2] });
  assert.equal(item.state, "choosing");
  assert.deepEqual([item.modelId, item.voice, item.language], ["kokoro-82m-q8", "af_heart", "en"]);
  assert.deepEqual(item.chapters.map((c) => c.chunks), [4, 2]);
  assert.deepEqual(await shelf.get(id), item);
});

test("setChoice refuses a started book", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  await shelf.update(id, { state: "waiting" });
  await assert.rejects(shelf.setChoice(id, { modelId: "m", voice: "v", language: "en", chunkCounts: [1, 1] }), /not choosing/);
});

test("a new book's text keeps its markers", async () => {
  const { shelf, storage } = setup();
  const text = markListing(["x = 1", "y = 2"]);
  const item = await shelf.addBook({ ...addBase, book: { ...book, chapters: [{ title: "One", text }] }, chunkCounts: [1] });
  assert.equal((await shelf.readBookText(item.id))[0].text, text);
  assert.equal((await storage.readJson(`shelf/${item.id}/book.json`)).marks, 1);
});

test("old book text without the mark loses its private-use characters", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.addBook(addBase);
  // The book's own characters: a cell and a header mark outside any table.
  await storage.writeJson(`shelf/${item.id}/book.json`, { chapters: [{ title: "One", text: `a${CELL}b${HEADER}c` }] });
  assert.deepEqual(await shelf.readBookText(item.id), [{ title: "One", text: "abc" }]);
});

test("a book stored before the marks flag keeps whole marker pairs", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.addBook(addBase);
  // An import of the marker importers before the flag: a listing, and a table with inline code in a cell.
  const chapters = [
    { title: "One", text: `Before.\n${markListing(["for (int i = 0; i < n; i++) {", "}"])}\nAfter.` },
    { title: "Two", text: markTable({ header: ["Pattern", "Timeout"], rows: [["Circuit breaker", `250 ${markInline("ms")}`]] }) },
  ];
  await storage.writeJson(`shelf/${item.id}/book.json`, { chapters });
  assert.deepEqual(await shelf.readBookText(item.id), chapters);
});

test("a stray marker in old text is stripped", async () => {
  const { shelf, storage } = setup();
  const item = await shelf.addBook(addBase);
  await storage.writeJson(`shelf/${item.id}/book.json`, { chapters: [
    { title: "One", text: `${markListing(["x = 1"])} and ${LISTING_START}y` },
    { title: "Two", text: `z${TABLE_END}` },
  ] });
  assert.deepEqual(await shelf.readBookText(item.id), [{ title: "One", text: "x = 1 and y" }, { title: "Two", text: "z" }]);
});

test("backToChoosing turns a paused book without work into choosing", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  await shelf.update(id, { state: "paused" });
  const item = await shelf.backToChoosing(id, { modelId: "kokoro-82m-q8", voice: "af_bella", language: "fr", chunkCounts: [4, 2] });
  assert.equal(item.state, "choosing");
  assert.deepEqual([item.modelId, item.voice, item.language], ["kokoro-82m-q8", "af_bella", "fr"]);
  assert.deepEqual(item.chapters.map((c) => [c.chunks, c.state]), [[4, "waiting"], [2, "waiting"]]);
  assert.deepEqual(await shelf.get(id), item);
});

test("backToChoosing refuses a book with work", async () => {
  const { shelf } = setup();
  const { id } = await shelf.addBook(addBase);
  await shelf.update(id, { state: "paused" });
  await shelf.updateChapter(id, 0, { done: 1 });
  await assert.rejects(shelf.backToChoosing(id, { modelId: "m", voice: "v", language: "en", chunkCounts: [1, 1] }), /not a paused book without work/);
});

test("removeLost keeps a folder whose meta.json reads on the second try", async () => {
  const { shelf, storage } = setup();
  const kept = await shelf.addBook(addBase);
  const readJson = storage.readJson;
  let misses = 1;
  storage.readJson = async (path) => {
    if (path === `shelf/${kept.id}/meta.json` && misses-- > 0) return null;
    return readJson.call(storage, path);
  };
  await shelf.removeLost({ now: Date.now() + 11 * 60_000 });
  assert.deepEqual(await storage.folders("shelf/"), [kept.id]);
  assert.deepEqual(await shelf.get(kept.id), kept);
});

test("addTranscript writes meta.json with kind transcript and no parts", async () => {
  const { shelf, storage } = setup();
  const source = { type: "link", name: "talk", url: "https://example.com/v" };
  const item = await shelf.addTranscript({ title: "Talk", language: "en", modelId: "whisper", source, separate: true });
  assert.equal(item.kind, "transcript");
  assert.equal(item.state, "waiting");
  assert.equal(item.parts, null);
  assert.equal(item.separate, true);
  assert.deepEqual(item.source, source);
  assert.deepEqual(await storage.readJson(`shelf/${item.id}/meta.json`), item);
  assert.deepEqual((await shelf.list()).map((i) => i.id), [item.id]);
});
