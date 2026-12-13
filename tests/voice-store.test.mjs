import test from "node:test";
import assert from "node:assert/strict";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createVoiceStore, VoiceError } from "../site/js/voices/voice-store.js";
import { encodeWav } from "../site/js/audio/wav.js";

const wav = (seconds = 4) => encodeWav({ sampleRate: 24000, channels: 1, pcm: new Int16Array(24000 * seconds) });
const setup = (storage = createFakeStorage()) => ({ storage, store: createVoiceStore({ storage }) });
const clip = { name: "Me", kind: "clip", clipWav: wav(), consent: true };

test("no consent, no voice", async () => {
  const { store, storage } = setup();
  for (const consent of [false, undefined, "yes"]) {
    await assert.rejects(store.add({ ...clip, consent }), (e) => e instanceof VoiceError && e.code === "consent");
  }
  assert.deepEqual(await storage.list("voices/"), []);
});

test("a clip voice is listed with its name", async () => {
  const { store } = setup();
  const voice = await store.add({ ...clip, name: "  Ada  ", transcript: "  hello there ", consent: true });
  assert.equal(voice.name, "Ada");
  assert.equal(voice.kind, "clip");
  assert.equal(voice.transcript, "hello there");
  assert.equal(voice.clipSeconds, 4);
  assert.deepEqual(await store.list(), [voice]);
  assert.deepEqual(await store.get(voice.id), voice);
  assert.equal((await store.clipOf(voice.id)).size, wav().length);
  assert.equal(await store.get("nope"), null);
  await assert.rejects(store.clipOf("nope"), (e) => e.code === "gone");
});

test("an empty name becomes My voice, an empty transcript is not stored", async () => {
  const { store } = setup();
  const voice = await store.add({ ...clip, name: "   ", transcript: "  " });
  assert.equal(voice.name, "My voice");
  assert.ok(!("transcript" in voice));
});

test("a clip voice needs a clip", async () => {
  const { store } = setup();
  await assert.rejects(store.add({ name: "x", kind: "clip", consent: true }), (e) => e.code === "clip");
});

test("a description voice needs a description", async () => {
  const { store, storage } = setup();
  for (const description of [undefined, "", "   ", "a".repeat(301)]) {
    await assert.rejects(store.add({ name: "d", kind: "description", description, consent: true }),
      (e) => e instanceof VoiceError && e.code === "description");
  }
  const voice = await store.add({ name: "d", kind: "description", description: " a calm woman ", consent: true });
  assert.equal(voice.description, "a calm woman");
  assert.ok(!("clipSeconds" in voice));
  assert.deepEqual((await storage.list("voices/")).map((f) => f.path), [`voices/${voice.id}/meta.json`]);
  await store.add({ name: "d", kind: "description", description: "a".repeat(300), consent: true });
});

test("remove takes every file", async () => {
  const { store, storage } = setup();
  const a = await store.add(clip);
  const b = await store.add(clip);
  await store.saveState(a.id, "e1", new Uint8Array(10));
  await store.remove(a.id);
  assert.deepEqual((await storage.list(`voices/${a.id}/`)), []);
  assert.deepEqual((await store.list()).map((v) => v.id), [b.id]);
});

test("a damaged meta.json is skipped", async () => {
  const { store, storage } = setup();
  const ok = await store.add(clip);
  await storage.append("voices/bad/meta.json", new TextEncoder().encode("{oops"));
  await storage.append("voices/nometa/clip.wav", wav());
  assert.deepEqual((await store.list()).map((v) => v.id), [ok.id]);
  assert.equal(await store.get("bad"), null);
});

test("list is newest first", async () => {
  const { store } = setup();
  const a = await store.add(clip);
  await new Promise((r) => setTimeout(r, 5));
  const b = await store.add(clip);
  assert.deepEqual((await store.list()).map((v) => v.id), [b.id, a.id]);
});

test("a state file is per entry", async () => {
  const { store, storage } = setup();
  const v = await store.add(clip);
  assert.equal(store.statePath(v.id, "e1"), `voices/${v.id}/state-e1.safetensors`);
  assert.equal(await store.hasState(v.id, "e1"), false);
  await store.saveState(v.id, "e1", new Uint8Array([1, 2, 3]));
  assert.equal(await store.hasState(v.id, "e1"), true);
  assert.equal(await store.hasState(v.id, "e2"), false);
  await store.saveState(v.id, "e1", new Uint8Array([9, 9]));
  assert.equal(await storage.size(store.statePath(v.id, "e1")), 2);
  assert.equal(await store.hasState(v.id, "e1"), true);
  assert.equal(await store.bytesOf(v.id), (await storage.list(`voices/${v.id}/`)).reduce((n, f) => n + f.bytes, 0));
});

test("a state file with a wrong size is not a state", async () => {
  const { store, storage } = setup();
  const v = await store.add(clip);
  await store.saveState(v.id, "e1", new Uint8Array(5));
  await storage.append(store.statePath(v.id, "e1"), new Uint8Array(1));
  assert.equal(await store.hasState(v.id, "e1"), false);
});

test("a failed state write leaves no state", async () => {
  const fake = createFakeStorage();
  let fail = false;
  const storage = { ...fake, append: async (p, b) => { if (fail && p.includes("state-")) throw new Error("disk"); return fake.append(p, b); } };
  const { store } = setup(storage);
  const v = await store.add(clip);
  fail = true;
  await assert.rejects(store.saveState(v.id, "e1", new Uint8Array(4)), /disk/);
  assert.equal(await store.hasState(v.id, "e1"), false);
  assert.equal(await fake.size(store.statePath(v.id, "e1")), null);
  assert.equal(await fake.readJson(`voices/${v.id}/state-e1.json`), null);
});
