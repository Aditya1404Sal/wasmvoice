import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createFakeStorage } from "./helpers/fake-storage.mjs";
import { createShelf } from "../site/js/store/shelf.js";
import {
  HELPER, REFUSED, HelperError, helperStatus, fetchLinkAudio, updateYtDlp, storeLinkAudio,
} from "../site/js/transcribe/helper-client.js";

const STOPPED = "The download stopped. Check that the helper runs, then try again.";
const MESSAGES = {
  live: "Live videos cannot be downloaded.",
  link: "This is not a link to a video.",
  busy: "The helper is getting another video. Try again when it is done.",
  playlist: "Playlists cannot be downloaded. Paste the link of one video.",
  stopped: STOPPED,
};

/** A fake helper on a free port; `handle(req, res, body)` answers each request. */
async function fakeHelper(handle) {
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    handle(req, res, body);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}

/** A base URL with nothing listening on it. */
async function closedBase() {
  const { base, close } = await fakeHelper(() => {});
  await close();
  return base;
}

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

/** Answers POST /audio with `size` bytes of audio, and stops after `send` of them when `send` is smaller. */
const audioAnswer = (size, send = size) => (req, res) => {
  res.writeHead(200, {
    "Content-Type": "audio/webm", "X-Title": encodeURIComponent("A title — ॐ"), "X-Duration": "42.5", "X-Bytes": String(size),
  });
  res.write(new Uint8Array(send).fill(7));
  if (send < size) setTimeout(() => res.socket.destroy(), 20);
  else res.end();
};

const transcriptOn = async (shelf) => shelf.addTranscript({
  title: "A title — ॐ", language: "", modelId: "whisper-large-v3-q8",
  source: { type: "link", name: "A title — ॐ", url: "https://x.test/v" }, separate: false,
});

test("the helper is on 127.0.0.1:47821", () => {
  assert.equal(HELPER, "http://127.0.0.1:47821");
});

test("a missing helper is { ok: false }", async () => {
  assert.deepEqual(await helperStatus(undefined, { base: await closedBase() }), { ok: false });

  // A socket that never answers counts as no helper once the request's own time is up.
  const hung = await fakeHelper(() => {});
  try {
    assert.deepEqual(await helperStatus(undefined, { base: hung.base, timeoutMs: 100 }), { ok: false });
  } finally {
    await hung.close();
  }

  const other = await fakeHelper((req, res) => json(res, 200, { name: "something else" }));
  const helper = await fakeHelper((req, res) => json(res, 200, { name: "wasmvoice-helper", version: 1, ytDlp: "2099.01.01" }));
  try {
    assert.deepEqual(await helperStatus(undefined, { base: other.base }), { ok: false });
    assert.deepEqual(await helperStatus(undefined, { base: helper.base }), { ok: true, ytDlp: "2099.01.01" });
  } finally {
    await other.close();
    await helper.close();
  }
});

test("each helper error code becomes its HelperError", async () => {
  const answers = {
    link: [400, { error: "link" }], busy: [409, { error: "busy" }], live: [422, { error: "live" }],
    playlist: [422, { error: "playlist" }], fail: [502, { error: "yt-dlp", line: "ERROR: [fake] fail: This video is not available" }],
  };
  const seen = [];
  const helper = await fakeHelper((req, res, body) => {
    seen.push(`${req.method} ${req.url} ${req.headers["content-type"]}`);
    const [status, answer] = answers[JSON.parse(body).url.split("/").pop()];
    json(res, status, answer);
  });
  try {
    for (const code of ["link", "busy", "live", "playlist"]) {
      await assert.rejects(fetchLinkAudio(`https://x.test/${code}`, { base: helper.base }), (e) => {
        assert.ok(e instanceof HelperError, code);
        assert.deepEqual([e.code, e.message], [code, MESSAGES[code]]);
        return true;
      });
    }
    await assert.rejects(fetchLinkAudio("https://x.test/fail", { base: helper.base }), (e) => {
      assert.ok(e instanceof HelperError);
      assert.equal(e.code, "yt-dlp");
      assert.equal(e.line, "ERROR: [fake] fail: This video is not available");
      assert.equal(e.message, "yt-dlp could not get this video: ERROR: [fake] fail: This video is not available");
      return true;
    });
    assert.equal(seen[0], "POST /audio application/json");
  } finally {
    await helper.close();
  }
  // A helper that is gone when the link goes out: the download stopped.
  await assert.rejects(fetchLinkAudio("https://x.test/v", { base: await closedBase() }), (e) => {
    assert.ok(e instanceof HelperError);
    assert.deepEqual([e.code, e.message], ["missing", STOPPED]);
    return true;
  });
});

test("a download that stops mid-way fails the item with the helper's reason", async () => {
  const helper = await fakeHelper(audioAnswer(64 * 1024, 32 * 1024));
  const shelf = createShelf(createFakeStorage());
  try {
    const item = await transcriptOn(shelf);
    const audio = await fetchLinkAudio("https://x.test/v", { base: helper.base });
    await assert.rejects(storeLinkAudio({ shelf, id: item.id, audio }), (e) => {
      assert.ok(e instanceof HelperError, String(e));
      assert.equal(e.code, "stopped");
      return true;
    });
    const stopped = await shelf.get(item.id);
    assert.deepEqual([stopped.state, stopped.error, stopped.source.file], ["failed", STOPPED, undefined]);
    assert.equal(await shelf.bytesOf(item.id), (await shelf.readFile(item.id, "meta.json")).size, "only meta.json is left");
  } finally {
    await helper.close();
  }
});

test("a whole download is stored as source.webm, with the title, the length and the bytes", async () => {
  const helper = await fakeHelper(audioAnswer(64 * 1024));
  const shelf = createShelf(createFakeStorage());
  try {
    const item = await transcriptOn(shelf);
    const bytes = [];
    const audio = await fetchLinkAudio("https://x.test/v", { base: helper.base, onBytes: (p) => bytes.push(p) });
    assert.deepEqual([audio.title, audio.seconds, audio.type, audio.bytes], ["A title — ॐ", 42.5, "audio/webm", 64 * 1024]);
    const stored = await storeLinkAudio({ shelf, id: item.id, audio });
    assert.equal(stored.source.file, "source.webm");
    assert.equal((await shelf.readFile(item.id, "source.webm")).size, 64 * 1024);
    assert.deepEqual(bytes.at(-1), { loadedBytes: 64 * 1024, totalBytes: 64 * 1024 });
  } finally {
    await helper.close();
  }
});

test("Update yt-dlp posts /update and answers the version", async () => {
  const seen = [];
  const helper = await fakeHelper((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    json(res, 200, { ytDlp: "2099.02.02" });
  });
  try {
    assert.deepEqual(await updateYtDlp({ base: helper.base }), { ytDlp: "2099.02.02" });
    assert.deepEqual(seen, ["POST /update"]);
  } finally {
    await helper.close();
  }
});

test("a helper that refuses the page: the status says so, and the audio is HelperError refused", async () => {
  const refuse = (req, res) => json(res, 403, { error: "refused" });
  const { base, close } = await fakeHelper(refuse);
  try {
    assert.deepEqual(await helperStatus(undefined, { base }), { ok: false, refused: true });
    await assert.rejects(fetchLinkAudio("https://youtu.be/abc", { base }), (e) =>
      e instanceof HelperError && e.code === "refused" && e.message === REFUSED);
  } finally {
    await close();
  }
  const bare = await fakeHelper((req, res) => { res.writeHead(403); res.end(); });
  try {
    assert.deepEqual(await helperStatus(undefined, { base: bare.base }), { ok: false });
  } finally {
    await bare.close();
  }
});
