import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createModelStore, ModelStoreError } from "../site/js/store/model-store.js";
import { createFakeStorage } from "./helpers/fake-storage.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const URL1 = "https://huggingface.co/x/y/resolve/abc/file.gguf";
const data = new Uint8Array(randomBytes(5000));
const entryFor = (over = {}) => ({
  id: "m",
  files: [{ url: URL1, bytes: data.length, sha256: sha(data), mount: "/model/file.gguf", ...over }],
});

/** Serves bodies by URL; honours "Range: bytes=N-" unless ignoreRange; cutAfter errors the body stream. */
function fakeFetch(files, { cutAfter, ignoreRange } = {}) {
  const requests = [];
  const fn = async (url, init = {}) => {
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    requests.push({ url, headers });
    const body = files[url];
    if (!body) return new Response(null, { status: 404 });
    let start = 0, status = 200;
    const m = /^bytes=(\d+)-$/.exec(headers.range ?? "");
    if (m && !ignoreRange) { start = Number(m[1]); status = 206; }
    const slice = body.subarray(start);
    let pos = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (init.signal?.aborted) return controller.error(new DOMException("aborted", "AbortError"));
        if (cutAfter !== undefined && pos >= cutAfter) return controller.error(new TypeError("network lost"));
        if (pos >= slice.length) return controller.close();
        const end = Math.min(pos + 500, slice.length, cutAfter ?? Infinity);
        controller.enqueue(slice.subarray(pos, end));
        pos = end;
      },
    });
    return new Response(stream, { status });
  };
  fn.requests = requests;
  return fn;
}

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

test("it downloads, stores and returns the file", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  const out = await store.ensure(entryFor());
  assert.equal(out[0].mount, "/model/file.gguf");
  assert.deepEqual(await bytesOf(out[0].blob), data);
  assert.deepEqual(await storage.readJson("models/m/file.gguf.ok.json"), { bytes: 5000, sha256: sha(data) });
  assert.equal(await store.isStored(entryFor()), true);
});

test("an empty marker that a crash left makes the store check the file again, without a download", async () => {
  const storage = createFakeStorage();
  await createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) }).ensure(entryFor());
  await storage.remove("models/m/file.gguf.ok.json");
  await storage.append("models/m/file.gguf.ok.json", new Uint8Array(0));
  const f = fakeFetch({ [URL1]: data });
  const out = await createModelStore({ storage, fetchFn: f }).ensure(entryFor());
  assert.equal(f.requests.length, 0);
  assert.deepEqual(await bytesOf(out[0].blob), data);
  assert.deepEqual(await storage.readJson("models/m/file.gguf.ok.json"), { bytes: 5000, sha256: sha(data) });
});

test("a second ensure makes no request", async () => {
  const f = fakeFetch({ [URL1]: data });
  const store = createModelStore({ storage: createFakeStorage(), fetchFn: f });
  await store.ensure(entryFor());
  await store.ensure(entryFor());
  assert.equal(f.requests.length, 1);
});

test("a cut download continues with a range request", async () => {
  const storage = createFakeStorage();
  const cut = fakeFetch({ [URL1]: data }, { cutAfter: 1000 });
  await assert.rejects(createModelStore({ storage, fetchFn: cut }).ensure(entryFor()), { code: "http" });
  assert.equal(await storage.size("models/m/file.gguf"), 1000);
  const f = fakeFetch({ [URL1]: data });
  const out = await createModelStore({ storage, fetchFn: f }).ensure(entryFor());
  assert.equal(f.requests[0].headers.range, "bytes=1000-");
  assert.deepEqual(await bytesOf(out[0].blob), data);
});

test("a server that ignores the range starts again from zero", async () => {
  const storage = createFakeStorage();
  await assert.rejects(createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }, { cutAfter: 1000 }) }).ensure(entryFor()), { code: "http" });
  const f = fakeFetch({ [URL1]: data }, { ignoreRange: true });
  const out = await createModelStore({ storage, fetchFn: f }).ensure(entryFor());
  assert.equal(f.requests[0].headers.range, "bytes=1000-");
  assert.equal(await storage.size("models/m/file.gguf"), 5000);
  assert.deepEqual(await bytesOf(out[0].blob), data);
});

test("a file whose marker is for another version downloads again from zero", async () => {
  const storage = createFakeStorage();
  await createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) }).ensure(entryFor());
  // The catalogue now pins a new version of the file at the same URL.
  for (const next of [new Uint8Array(randomBytes(6000)), new Uint8Array(randomBytes(6000))]) {
    const f = fakeFetch({ [URL1]: next });
    const out = await createModelStore({ storage, fetchFn: f }).ensure(entryFor({ bytes: next.length, sha256: sha(next) }));
    assert.equal(f.requests[0].headers.range, undefined);
    assert.deepEqual(await bytesOf(out[0].blob), next);
  }
});

test("a wrong hash is refused and the file is removed", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(store.ensure(entryFor({ sha256: "0".repeat(64) })), { code: "hash" });
  assert.equal(await storage.size("models/m/file.gguf"), null);
  assert.equal(await storage.size("models/m/file.gguf.ok.json"), null);
});

test("the body of an error answer is cancelled", async () => {
  let cancelled = false;
  const body = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(10)); }, cancel() { cancelled = true; } });
  const fetchFn = async () => new Response(body, { status: 503 });
  await assert.rejects(createModelStore({ storage: createFakeStorage(), fetchFn }).ensure(entryFor()), { code: "http" });
  assert.equal(cancelled, true);
});

test("a body longer than the file stops at the file's size and is refused", async () => {
  const storage = createFakeStorage();
  const longer = new Uint8Array(randomBytes(9000));
  const events = [];
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: longer }) });
  await assert.rejects(store.ensure(entryFor({ bytes: 5000, sha256: null }), { onProgress: (p) => events.push(p) }), { code: "size" });
  assert.ok(events.every((p) => p.loadedBytes <= p.totalBytes), JSON.stringify(events.at(-1)));
  assert.equal(await storage.size("models/m/file.gguf"), null);
  assert.equal(await storage.size("models/m/file.gguf.ok.json"), null);
});

test("a wrong size is refused", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(store.ensure(entryFor({ bytes: 4000 })), { code: "size" });
  assert.equal(await storage.size("models/m/file.gguf"), null);
  assert.equal(await storage.size("models/m/file.gguf.ok.json"), null);
});

test("a body shorter than the file is refused and the file is removed", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(store.ensure(entryFor({ bytes: 6000 })), { code: "size", message: "file.gguf has the wrong size" });
  assert.equal(await storage.size("models/m/file.gguf"), null);
  assert.equal(await storage.size("models/m/file.gguf.ok.json"), null);
});

test("a stored part longer than the file is removed and the download starts from zero", async () => {
  const storage = createFakeStorage();
  await storage.append("models/m/file.gguf", new Uint8Array(randomBytes(6000)));
  const f = fakeFetch({ [URL1]: data });
  const out = await createModelStore({ storage, fetchFn: f }).ensure(entryFor());
  assert.equal(f.requests[0].headers.range, undefined);
  assert.deepEqual(await bytesOf(out[0].blob), data);
});

test("a 404 is an http error that names the status", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({}) });
  await assert.rejects(store.ensure(entryFor()), { code: "http", message: `${URL1} answered 404` });
  assert.equal(await storage.size("models/m/file.gguf.ok.json"), null);
});

test("when the flush after a failed download throws too, the download's error is kept", async () => {
  const storage = createFakeStorage();
  storage.flush = async () => { throw new DOMException("The file is locked.", "NoModificationAllowedError"); };
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }, { cutAfter: 1000 }) });
  await assert.rejects(store.ensure(entryFor()), { code: "http", message: "download of file.gguf failed: network lost" });
});

test("the store asks for a flush each time flushEvery bytes were appended", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }), flushEvery: 1000 });
  await store.ensure(entryFor());
  // 500-byte pieces: a flush after every second piece, then the closing flush.
  assert.deepEqual(storage.flushLog.map((f) => f.size), [1000, 2000, 3000, 4000, 5000, 5000]);
});

test("below flushEvery the store flushes only once, at the end", async () => {
  const storage = createFakeStorage();
  await createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) }).ensure(entryFor());
  assert.deepEqual(storage.flushLog.map((f) => f.size), [5000]);
});

test("a full device gives the quota error and keeps the part", async () => {
  const storage = createFakeStorage({ quotaBytes: 2000 });
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(store.ensure(entryFor()), (e) => e instanceof ModelStoreError && e.code === "quota");
  assert.equal(await storage.size("models/m/file.gguf"), 2000);
});

test("a full device while the marker is written gives the quota error", async () => {
  const storage = createFakeStorage();
  storage.writeJson = async () => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(store.ensure(entryFor()), (e) => e instanceof ModelStoreError && e.code === "quota");
});

test("a storage error that is not about space is a storage error, not a download error", async () => {
  const storage = createFakeStorage();
  storage.append = async () => { throw new DOMException("The file is locked.", "NoModificationAllowedError"); };
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(store.ensure(entryFor()), (e) => e instanceof ModelStoreError && e.code === "storage");
});

test("an abort gives the aborted error and keeps the part", async () => {
  const storage = createFakeStorage();
  const ac = new AbortController();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await assert.rejects(
    store.ensure(entryFor(), { signal: ac.signal, onProgress: (p) => { if (p.loadedBytes >= 1000) ac.abort(); } }),
    { code: "aborted" });
  const kept = await storage.size("models/m/file.gguf");
  assert.ok(kept >= 1000 && kept < 5000);
});

test("a Cancel while the stored part is hashed stops the hash and keeps the part", async () => {
  const storage = createFakeStorage();
  await storage.append("models/m/file.gguf", data.subarray(0, 4000));
  const ac = new AbortController();
  let reads = 0;
  // A stored part read in 500-byte pieces; the Cancel comes at the first piece.
  storage.read = async () => ({
    stream: () => new ReadableStream({
      pull(controller) {
        if (++reads === 1) ac.abort();
        if (reads > 8) return controller.close();
        controller.enqueue(data.subarray((reads - 1) * 500, reads * 500));
      },
    }),
  });
  const f = fakeFetch({ [URL1]: data });
  await assert.rejects(createModelStore({ storage, fetchFn: f }).ensure(entryFor(), { signal: ac.signal }), { code: "aborted" });
  assert.ok(reads < 4, `${reads} pieces read`);
  assert.equal(f.requests.length, 0);
  assert.equal(await storage.size("models/m/file.gguf"), 4000);
});

test("a stopped download flushes its part", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }, { cutAfter: 1000 }) });
  await assert.rejects(store.ensure(entryFor()), { code: "http" });
  const log = storage.flushLog.filter((f) => f.path === "models/m/file.gguf");
  assert.ok(log.length > 0);
  const last = storage.flushLog.at(-1);
  assert.equal(last.path, "models/m/file.gguf");
  assert.equal(last.appends, storage.lastAppendIndex.get("models/m/file.gguf"));
  assert.equal(last.size, 1000);
});

test("rewriteUrl changes the request URL", async () => {
  const f = fakeFetch({ "https://mirror.test/file.gguf": data });
  const store = createModelStore({ storage: createFakeStorage(), fetchFn: f, rewriteUrl: () => "https://mirror.test/file.gguf" });
  await store.ensure(entryFor());
  assert.equal(f.requests[0].url, "https://mirror.test/file.gguf");
});

test("a site file with sha256 null is checked by size only", async () => {
  const site = new Uint8Array(300).fill(7);
  const entry = { id: "m", files: [{ url: "engine/k/data.bin", bytes: 300, sha256: null, mount: "/d.bin" }] };
  const store = createModelStore({ storage: createFakeStorage(), fetchFn: fakeFetch({ "engine/k/data.bin": site }) });
  const out = await store.ensure(entry);
  assert.deepEqual(await bytesOf(out[0].blob), site);
});

test("remove deletes the files and the markers", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) });
  await store.ensure(entryFor());
  await store.remove(entryFor());
  assert.deepEqual(await storage.list("models/m/"), []);
  assert.equal(await store.isStored(entryFor()), false);
});

test("progress reports the loaded bytes up to the total", async () => {
  const events = [];
  const store = createModelStore({ storage: createFakeStorage(), fetchFn: fakeFetch({ [URL1]: data }) });
  await store.ensure(entryFor(), { onProgress: (p) => events.push(p) });
  assert.deepEqual(events.at(-1), { file: "file.gguf", loadedBytes: 5000, totalBytes: 5000, entryLoadedBytes: 5000, entryTotalBytes: 5000 });
});

test("progress counts the bytes of the whole entry", async () => {
  const URL2 = "https://huggingface.co/x/y/resolve/abc/second.bin";
  const second = new Uint8Array(randomBytes(3000));
  const storage = createFakeStorage();
  const f = fakeFetch({ [URL1]: data, [URL2]: second });
  await createModelStore({ storage, fetchFn: f }).ensure(entryFor());
  const both = { id: "m", files: [...entryFor().files, { url: URL2, bytes: 3000, sha256: sha(second), mount: "/second.bin" }] };
  const events = [];
  await createModelStore({ storage, fetchFn: f }).ensure(both, { onProgress: (p) => events.push(p) });
  assert.deepEqual(events[0], { file: "second.bin", loadedBytes: 500, totalBytes: 3000, entryLoadedBytes: 5500, entryTotalBytes: 8000 });
  assert.deepEqual(events.at(-1), { file: "second.bin", loadedBytes: 3000, totalBytes: 3000, entryLoadedBytes: 8000, entryTotalBytes: 8000 });
});

// A model whose voices bring their own file.
const voiceData = { alba: new Uint8Array(randomBytes(700)), anna: new Uint8Array(randomBytes(900)) };
const voiceUrl = (id) => `https://huggingface.co/x/y/resolve/abc/embeddings/${id}.safetensors`;
const pocketEntry = () => ({
  id: "pocket-tts-fr-q8",
  files: [{ url: URL1, bytes: data.length, sha256: sha(data), mount: "/model.gguf" }],
  voices: Object.keys(voiceData).map((id) => ({
    id, file: { url: voiceUrl(id), bytes: voiceData[id].length, sha256: sha(voiceData[id]), mount: `/${id}.safetensors` },
  })),
});
const pocketBodies = { [URL1]: data, [voiceUrl("alba")]: voiceData.alba, [voiceUrl("anna")]: voiceData.anna };

test("only the missing voice file downloads", async () => {
  const storage = createFakeStorage();
  await createModelStore({ storage, fetchFn: fakeFetch({ [URL1]: data }) }).ensure(pocketEntry());
  const f = fakeFetch(pocketBodies);
  const store = createModelStore({ storage, fetchFn: f });
  assert.equal(await store.isStored(pocketEntry(), "alba"), false);
  const out = await store.ensure(pocketEntry(), { voice: "alba" });
  assert.deepEqual(f.requests.map((r) => r.url), [voiceUrl("alba")]);
  assert.deepEqual(out.map((o) => o.mount), ["/model.gguf", "/alba.safetensors"]);
  assert.equal(await store.isStored(pocketEntry(), "alba"), true);
  assert.equal(await store.isStored(pocketEntry(), "anna"), false);
  assert.ok(await storage.size("models/pocket-tts-fr-q8/alba.safetensors") > 0);
});

test("remove takes the voice files too", async () => {
  const storage = createFakeStorage();
  const store = createModelStore({ storage, fetchFn: fakeFetch(pocketBodies) });
  await store.ensure(pocketEntry(), { voice: "alba" });
  await store.ensure(pocketEntry(), { voice: "anna" });
  assert.equal((await storage.list("models/pocket-tts-fr-q8/")).length, 6);
  await store.remove(pocketEntry());
  assert.deepEqual(await storage.list("models/pocket-tts-fr-q8/"), []);
});

test("the progress counts the voice file", async () => {
  const store = createModelStore({ storage: createFakeStorage(), fetchFn: fakeFetch(pocketBodies) });
  const events = [];
  await store.ensure(pocketEntry(), { voice: "alba", onProgress: (p) => events.push(p) });
  assert.ok(events.length > 0);
  assert.ok(events.every((p) => p.entryTotalBytes === data.length + voiceData.alba.length));
  assert.equal(events.at(-1).entryLoadedBytes, data.length + voiceData.alba.length);
});
