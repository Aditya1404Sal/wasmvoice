import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../tools/serve.mjs";

let tmp, server, url, port;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), "wasmvoice-serve-"));
  const root = join(tmp, "root");
  const mirror = join(tmp, "mirror");
  mkdirSync(join(root, "lab"), { recursive: true });
  mkdirSync(join(mirror, "a"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<p>hi</p>");
  writeFileSync(join(root, "a.wasm"), new Uint8Array([0, 97, 115, 109]));
  writeFileSync(join(root, "ten.bin"), new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
  writeFileSync(join(root, "lab", "index.html"), "lab page");
  writeFileSync(join(mirror, "a", "b.bin"), "mirror");
  writeFileSync(join(tmp, "secret.txt"), "secret");
  server = createServer({ root, mirrorDir: mirror });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  url = `http://127.0.0.1:${port}`;
});

after(() => {
  server.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("pages have the isolation headers", async () => {
  const res = await fetch(url + "/index.html");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(res.headers.get("cross-origin-embedder-policy"), "require-corp");
  assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
});

test("a wasm file has the wasm content type", async () => {
  assert.equal((await fetch(url + "/a.wasm")).headers.get("content-type"), "application/wasm");
});

test("a byte range returns 206 and only that range", async () => {
  const res = await fetch(url + "/ten.bin", { headers: { range: "bytes=2-5" } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 2-5/10");
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [2, 3, 4, 5]);
});

test("an open range returns the rest of the file", async () => {
  const res = await fetch(url + "/ten.bin", { headers: { range: "bytes=7-" } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 7-9/10");
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [7, 8, 9]);
});

test("the mirror path maps to the mirror folder", async () => {
  assert.equal((await fetch(url + "/hf-mirror/a/b.bin")).status, 200);
});

test("a path outside the root is refused", async () => {
  const { status, body } = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/../secret.txt", method: "GET" }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode, body: b }));
    });
    req.on("error", reject);
    req.end();
  });
  assert.ok(status === 403 || status === 404);
  assert.ok(!body.includes("secret"));
});

test("a directory URL serves its index.html", async () => {
  const res = await fetch(url + "/lab/");
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "lab page");
});

test("an unknown file is 404", async () => {
  assert.equal((await fetch(url + "/nope.txt")).status, 404);
});
