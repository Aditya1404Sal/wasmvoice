import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const REPO = fileURLToPath(new URL("../", import.meta.url));
let tmp;
before(() => {
  tmp = mkdtempSync(join(tmpdir(), "wasmvoice-scan-"));
  writeFileSync(join(tmp, "none.env"), "");
  writeFileSync(join(tmp, "words.txt"), "# made-up words\nAcmeword\n\n  Zorblax  \n");
});
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Writes `files` (relative path -> Buffer or text) into a new folder and runs the scan on it. */
function scanFolder(name, files) {
  const dir = join(tmp, name);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return spawnSync("node", [join(REPO, "deploy/scan.mjs"), "--env", join(tmp, "none.env"), "--words", join(tmp, "words.txt"), dir], { encoding: "utf8" });
}
/** Splits `buf` into `n` parts named `<name>.part01` ... */
const split = (name, buf, n) => Object.fromEntries(Array.from({ length: n }, (_, i) =>
  [`${name}.part${String(i + 1).padStart(2, "0")}`, buf.subarray(Math.floor(i * buf.length / n), Math.floor((i + 1) * buf.length / n))]));
const noise = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7919) % 251));

test("the scan gunzips a .gz file and finds a private string in its content", () => {
  const r = scanFolder("gz", { "a/data.txt.gz": gzipSync(Buffer.concat([noise(200_000), Buffer.from(" /Users/x/ ")])) });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a\/data\.txt\.gz \(gunzipped\): a Mac path/);
});

test("the scan joins the parts of a split archive before it gunzips them", () => {
  const gz = gzipSync(Buffer.concat([noise(300_000), Buffer.from(`at /Users/${userInfo().username}/Desktop`), noise(300_000)]));
  const r = scanFolder("parts", split("source/x-1.0.tar.gz", gz, 3));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /source\/x-1\.0\.tar\.gz \(parts joined, gunzipped\): the macOS user name/);
});

test("the word rules skip the upstream archives; the private rules do not", () => {
  const words = Buffer.from("Zorblax and Acmeword, a subagent, Ruling: x, .superpowers, P4b-R3");
  const clean = scanFolder("upstream", { "source/up-1.0.tar.gz": gzipSync(words), ...split("source/big-2.tar.gz", gzipSync(words), 2) });
  assert.equal(clean.status, 0, clean.stdout);
  const mine = scanFolder("upstream-mac", { "source/up-1.0.tar.gz": gzipSync(Buffer.concat([words, Buffer.from(" /Users/someone/x ")])) });
  assert.equal(mine.status, 1);
  assert.match(mine.stdout, /source\/up-1\.0\.tar\.gz \(gunzipped\): a Mac path/);
  const ours = scanFolder("ours", { "js/app.js.gz": gzipSync(words) });
  assert.equal(ours.status, 1);
  assert.match(ours.stdout, /js\/app\.js\.gz \(gunzipped\): the name Zorblax/);
});

test("Mac paths that are in the upstream sources themselves pass, in their archives only", () => {
  const upstream = Buffer.from("see /Users/adityasharma/Projects/audio.cpp/assets and /Users/mark/Dev/pyaaf/x");
  assert.equal(scanFolder("known", { "source/audio.cpp-5c3becb.tar.gz": gzipSync(upstream) }).status, 0);
  const elsewhere = scanFolder("known-elsewhere", { "notes.txt.gz": gzipSync(upstream) });
  assert.equal(elsewhere.status, 1);
});

test("a .gz file that does not gunzip is a finding", () => {
  const r = scanFolder("broken", { "source/y-1.tar.gz.part01": gzipSync(randomBytes(100_000)).subarray(0, 5000) });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /source\/y-1\.tar\.gz: cannot gunzip/);
});

test("an env value with non-ASCII letters is found in a UTF-8 file, and not printed", () => {
  const secret = "tök_ünï_not_real";
  writeFileSync(join(tmp, "utf8.env"), `CLOUDFLARE_API_TOKEN=${secret}\n`);
  const dir = join(tmp, "utf8"); mkdirSync(dir);
  writeFileSync(join(dir, "page.html"), `<p>${secret}</p>`);
  const r = spawnSync("node", [join(REPO, "deploy/scan.mjs"), "--env", join(tmp, "utf8.env"), dir], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /page\.html: the value of CLOUDFLARE_API_TOKEN/);
  assert.ok(!r.stdout.includes(secret) && !r.stderr.includes(secret));
});

test("a symlink in the deploy folder is a finding, also one that points to a folder", () => {
  const dir = join(tmp, "links");
  mkdirSync(join(dir, "real"), { recursive: true });
  writeFileSync(join(dir, "real", "a.txt"), "clean");
  symlinkSync(join(dir, "real"), join(dir, "folder-link"));
  symlinkSync(join(dir, "real", "a.txt"), join(dir, "file-link"));
  const r = spawnSync("node", [join(REPO, "deploy/scan.mjs"), "--env", join(tmp, "none.env"), dir], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /^folder-link: a symlink/m);
  assert.match(r.stdout, /^file-link: a symlink/m);
  assert.ok(!/EISDIR/.test(r.stderr), r.stderr);
});

test("--require-env with a missing words file exits 2", () => {
  const dir = join(tmp, "nowords"); mkdirSync(dir);
  writeFileSync(join(tmp, "some.env"), "TOKEN=tok_not_real_1\n");
  const r = spawnSync("node", [join(REPO, "deploy/scan.mjs"), "--env", join(tmp, "some.env"), "--words", join(tmp, "absent.txt"), "--require-env", dir], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /words file missing/);
});
