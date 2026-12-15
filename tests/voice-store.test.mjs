import test from "node:test";
import assert from "node:assert/strict";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { writeOldClipVoice } from "./helpers/old-voices.mjs";
import { createVoiceStore, VoiceError } from "../site/js/voices/voice-store.js";
import { encodeWav } from "../site/js/audio/wav.js";

const setup = (storage = createFakeStorage()) => ({ storage, store: createVoiceStore({ storage }) });
const described = { name: "Me", description: "female, young adult, moderate pitch" };

test("a described voice is saved without a tick, and listed with its name", async () => {
  const { store, storage } = setup();
  const voice = await store.add({ ...described, name: "  Ada  " });
  assert.equal(voice.name, "Ada");
  assert.equal(voice.kind, "description");
  assert.equal(voice.description, "female, young adult, moderate pitch");
  assert.deepEqual(await store.list(), [voice]);
  assert.deepEqual(await store.get(voice.id), voice);
  assert.equal(await store.get("nope"), null);
  assert.deepEqual((await storage.list("voices/")).map((f) => f.path), [`voices/${voice.id}/meta.json`]);
});

test("the store makes no voice from a clip", async () => {
  const { store, storage } = setup();
  const clipWav = encodeWav({ sampleRate: 24000, channels: 1, pcm: new Int16Array(24000 * 4) });
  await assert.rejects(store.add({ name: "x", kind: "clip", clipWav, transcript: "Hello.", consent: true }),
    (e) => e instanceof VoiceError && e.code === "description");
  assert.deepEqual(await storage.list("voices/"), []);
  const voice = await store.add({ ...described, kind: "clip", clipWav });
  assert.equal(voice.kind, "description");
  assert.ok(!("clipSeconds" in voice) && !("transcript" in voice));
  assert.deepEqual((await storage.list("voices/")).map((f) => f.path), [`voices/${voice.id}/meta.json`]);
});

test("an empty name becomes My voice", async () => {
  const { store } = setup();
  assert.equal((await store.add({ ...described, name: "   " })).name, "My voice");
});

test("a description voice needs a description", async () => {
  const { store, storage } = setup();
  for (const description of [undefined, "", "   ", "a".repeat(301)]) {
    await assert.rejects(store.add({ name: "d", description }), (e) => e instanceof VoiceError && e.code === "description");
  }
  assert.deepEqual(await storage.list("voices/"), []);
  const voice = await store.add({ name: "d", description: " a calm woman " });
  assert.equal(voice.description, "a calm woman");
  await store.add({ name: "d", description: "a".repeat(300) });
});

test("a voice made from a recording by an older version is listed, sized and removed with all its files", async () => {
  const { store, storage } = setup();
  const kept = await store.add(described);
  const old = await writeOldClipVoice(storage, "old-clip");
  assert.deepEqual((await store.list()).map((v) => [v.id, v.kind]).sort(), [[kept.id, "description"], ["old-clip", "clip"]].sort());
  assert.deepEqual(await store.get("old-clip"), old);
  assert.equal(await store.bytesOf("old-clip"), (await storage.list("voices/old-clip/")).reduce((n, f) => n + f.bytes, 0));
  assert.ok((await store.bytesOf("old-clip")) > 4000);
  await store.remove("old-clip");
  assert.deepEqual(await storage.list("voices/old-clip/"), []);
  assert.deepEqual((await store.list()).map((v) => v.id), [kept.id]);
});

test("remove takes every file", async () => {
  const { store, storage } = setup();
  const a = await store.add(described);
  const b = await store.add(described);
  await store.remove(a.id);
  assert.deepEqual((await storage.list(`voices/${a.id}/`)), []);
  assert.deepEqual((await store.list()).map((v) => v.id), [b.id]);
});

test("a damaged meta.json is skipped", async () => {
  const { store, storage } = setup();
  const ok = await store.add(described);
  await storage.append("voices/bad/meta.json", new TextEncoder().encode("{oops"));
  await storage.append("voices/nometa/clip.wav", new Uint8Array(10));
  assert.deepEqual((await store.list()).map((v) => v.id), [ok.id]);
  assert.equal(await store.get("bad"), null);
});

test("list is newest first, and the same time sorts by id", async () => {
  let clock = Date.UTC(2026, 0, 1);
  const storage = createFakeStorage();
  const store = createVoiceStore({ storage, now: () => clock });
  const a = await store.add(described);
  clock += 1;
  const b = await store.add(described);
  assert.deepEqual([a.createdAt, b.createdAt], ["2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.001Z"]);
  assert.deepEqual((await store.list()).map((v) => v.id), [b.id, a.id]);
  // Two older voices of one time, written in the other order.
  for (const id of ["zz", "aa"]) await storage.writeJson(`voices/${id}/meta.json`, { ...a, id, createdAt: "2025-01-01T00:00:00.000Z" });
  assert.deepEqual((await store.list()).map((v) => v.id), [b.id, a.id, "aa", "zz"]);
});

test("list and remove use the folder's id, not the id inside meta.json", async () => {
  const { store, storage } = setup();
  const v = await store.add(described);
  const meta = await storage.readJson(`voices/${v.id}/meta.json`);
  for (const id of [undefined, "", "someone-else"]) {
    await storage.writeJson(`voices/${v.id}/meta.json`, { ...meta, id });
    assert.deepEqual((await store.list()).map((x) => x.id), [v.id], JSON.stringify(id));
    assert.equal((await store.get(v.id)).id, v.id);
  }
  const [listed] = await store.list();
  await store.remove(listed.id);
  assert.deepEqual(await store.list(), []);
  assert.deepEqual(await storage.list(`voices/${v.id}/`), []);
});

test("an id with a slash or two dots is refused", async () => {
  const { store, storage } = setup();
  const v = await store.add(described);
  await storage.writeJson("shelf/book/meta.json", { title: "kept" });
  for (const id of ["", ".", "..", "../shelf", "a/b", `${v.id}/..`]) {
    assert.equal(await store.get(id), null, JSON.stringify(id));
    await assert.rejects(store.remove(id), (e) => e instanceof VoiceError, JSON.stringify(id));
    await assert.rejects(store.bytesOf(id), (e) => e instanceof VoiceError, JSON.stringify(id));
  }
  assert.deepEqual((await store.list()).map((x) => x.id), [v.id]);
  assert.deepEqual(await storage.readJson("shelf/book/meta.json"), { title: "kept" });
});

test("list removes old folders without a readable meta.json, and keeps new ones", async () => {
  const { store, storage } = setup();
  const ok = await store.add(described);
  // A remove that stopped after meta.json, and a damaged meta.json.
  await storage.append("voices/lost/state.bin", new Uint8Array(10));
  await storage.append("voices/bad/meta.json", new TextEncoder().encode("{oops"));
  assert.deepEqual((await store.list()).map((v) => v.id), [ok.id]);
  assert.equal((await storage.list("voices/")).length, 3, "a folder that may be written now stays");
  await store.list({ now: Date.now() + 11 * 60_000 });
  assert.deepEqual((await storage.list("voices/")).map((f) => f.path), [`voices/${ok.id}/meta.json`]);
});

test("list keeps an old folder whose meta.json read throws, and still removes a lost or damaged one", async () => {
  const fake = createFakeStorage();
  const removed = [];
  const storage = {
    ...fake,
    async readJson(path) {
      if (path === "voices/v1/meta.json") throw new DOMException("the file could not be read", "NotReadableError");
      return fake.readJson(path);
    },
    async remove(path) { removed.push(path); return fake.remove(path); },
  };
  const store = createVoiceStore({ storage });
  await fake.writeJson("voices/v1/meta.json", { name: "Kept", kind: "description", description: "calm", createdAt: "2026-01-01T00:00:00.000Z" });
  // A remove that stopped after meta.json, and a damaged meta.json.
  await fake.append("voices/lost/state.bin", new Uint8Array(10));
  await fake.append("voices/bad/meta.json", new TextEncoder().encode("{oops"));
  const log = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await store.list({ now: Date.now() + 11 * 60_000 }), []);
  } finally {
    console.error = log;
  }
  assert.deepEqual(removed.sort(), ["voices/bad", "voices/lost"]);
  assert.deepEqual((await fake.list("voices/")).map((f) => f.path), ["voices/v1/meta.json"]);
});

test("remove takes meta.json first and leaves no empty folder", async () => {
  const fake = createFakeStorage();
  const removed = [];
  const store = createVoiceStore({ storage: { ...fake, async remove(p) { removed.push(p); return fake.remove(p); } } });
  const v = await store.add(described);
  await store.remove(v.id);
  assert.equal(removed[0], `voices/${v.id}/meta.json`);
  assert.equal(removed.at(-1), `voices/${v.id}`, "the folder itself is removed");
});

test("a failed write leaves no voice", async () => {
  const fake = createFakeStorage();
  const storage = { ...fake, writeJson: async () => { throw new Error("disk"); } };
  const { store } = setup(storage);
  await assert.rejects(store.add(described), /disk/);
  assert.deepEqual(await fake.list("voices/"), []);
});
