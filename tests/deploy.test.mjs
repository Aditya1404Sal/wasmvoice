import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageSite, SOURCE_FILES } from "../deploy/stage-site.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));
let tmp, out;
before(() => { tmp = mkdtempSync(join(tmpdir(), "wasmvoice-deploy-")); out = stageSite(join(tmp, "site")); });
after(() => rmSync(tmp, { recursive: true, force: true }));

const run = (file, args, env = {}) =>
  spawnSync(file.endsWith(".sh") ? "bash" : "node", [join(REPO, file), ...args], { encoding: "utf8", env: { ...process.env, ...env } });

test("the deploy folder has no lab and has the source files", () => {
  assert.ok(!existsSync(join(out, "lab")));
  assert.ok(existsSync(join(out, "index.html")));
  assert.ok(existsSync(join(out, "_headers")));
  for (const { as } of SOURCE_FILES) assert.ok(existsSync(join(out, as)), as);
  for (const f of ["supertonic", "kokoro_tts", "pocket_tts", "omnivoice"]) assert.ok(existsSync(join(out, "engine", f, "audiocpp_cli.wasm")), f);
  assert.ok(existsSync(join(out, "codec/aac/aac.wasm")));
});

test("the deploy folder names the eSpeak-ng source next to the Kokoro engine", () => {
  const text = readFileSync(join(out, "engine/kokoro_tts/README.txt"), "utf8");
  for (const s of ["eSpeak-ng 1.52.0", "GPL-3.0-or-later", "cmake/espeak_patch.cmake", "5c3becb",
    "https://github.com/espeak-ng/espeak-ng/tree/1.52.0", "https://github.com/0xShug0/audio.cpp", "/source/", "/notices.html"])
    assert.ok(text.includes(s), s);
});

test("every notices link is in the deploy folder", () => {
  for (const page of ["notices.html", "privacy.html"]) {
    const html = readFileSync(join(out, page), "utf8");
    const links = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1])
      .filter((u) => !/^[a-z]+:/i.test(u) && !u.startsWith("#")).map((u) => u.split("#")[0]);
    for (const link of links) {
      const path = link === "/" ? "/index.html" : link;
      assert.ok(existsSync(join(out, path)), `${page}: ${link}`);
    }
  }
});

test("site/_headers sends the isolation headers that tools/serve.mjs sends", () => {
  const text = readFileSync(join(REPO, "site/_headers"), "utf8");
  assert.match(text, /^\/\*$/m);
  for (const h of ["Cross-Origin-Opener-Policy: same-origin", "Cross-Origin-Embedder-Policy: require-corp", "Cross-Origin-Resource-Policy: cross-origin"])
    assert.ok(text.includes(h), h);
});

test("the scan finds a path in a binary file", () => {
  const dir = join(tmp, "bin"); mkdirSync(dir);
  writeFileSync(join(dir, "a.wasm"), Buffer.concat([Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]), Buffer.from("xx/Users/x/yy")]));
  writeFileSync(join(dir, "ok.txt"), "clean");
  const r = run("deploy/scan.mjs", ["--env", join(tmp, "none.env"), dir]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a\.wasm: a Mac path/);
  assert.ok(!r.stdout.includes("ok.txt"));
});

test("the scan names an env value without printing it", () => {
  const dir = join(tmp, "envdir"); mkdirSync(dir);
  const secret = "tok_Zq81xK_not_real";
  writeFileSync(join(dir, "page.html"), `<p>${secret}</p>`);
  writeFileSync(join(tmp, "x.env"), `CLOUDFLARE_API_TOKEN=${secret}\nEMPTY=\n`);
  const r = run("deploy/scan.mjs", ["--env", join(tmp, "x.env"), dir]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /page\.html: the value of CLOUDFLARE_API_TOKEN/);
  assert.ok(!r.stdout.includes(secret) && !r.stderr.includes(secret));
});

test("the scan finds the ledger words and the project names, and passes a clean folder", () => {
  const dir = join(tmp, "words"); mkdirSync(dir);
  writeFileSync(join(dir, "a.txt"), "see .superpowers and Ruling: x and P4b-R3 and a subagent; BETTY, golem, wasmcloud");
  const r = run("deploy/scan.mjs", ["--env", join(tmp, "none.env"), dir]);
  for (const rule of [".superpowers", "Ruling", "a ruling number", "subagent", "Betty", "Golem", "wasmCloud"])
    assert.ok(r.stdout.includes(rule), rule);
  const clean = join(tmp, "clean"); mkdirSync(clean);
  writeFileSync(join(clean, "a.txt"), "nothing private here");
  assert.equal(run("deploy/scan.mjs", ["--env", join(tmp, "none.env"), clean]).status, 0);
});

test("the wrapper refuses another Worker before it reads the env file", () => {
  const cfg = join(tmp, "other.jsonc");
  writeFileSync(cfg, '{\n  "name": "other"\n}\n');
  const r = run("deploy/wr.sh", ["--config", cfg, "deploy"], { WRANGLER_BIN: "/usr/bin/true", WASMVOICE_CF_ENV: join(tmp, "missing.env") });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refusing/);
  assert.equal(run("deploy/wr.sh", ["deploy"], { WRANGLER_BIN: "/usr/bin/true", WASMVOICE_CF_ENV: join(tmp, "missing.env") }).status, 2);
});

test("the wrapper runs wrangler for the two Worker configs", () => {
  writeFileSync(join(tmp, "cf.env"), "CLOUDFLARE_API_TOKEN=t\nCLOUDFLARE_ACCOUNT_ID=a\n");
  for (const cfg of ["deploy/wrangler.test.jsonc", "deploy/wrangler.jsonc"]) {
    const r = run("deploy/wr.sh", ["--config", join(REPO, cfg), "deploy"], { WRANGLER_BIN: "/usr/bin/true", WASMVOICE_CF_ENV: join(tmp, "cf.env") });
    assert.equal(r.status, 0, cfg + r.stderr);
  }
});

test("the Worker configs serve the deploy folder as assets only", () => {
  for (const [file, name, route] of [["wrangler.test.jsonc", "wasmvoice-test", "test.wasmvoice.com"], ["wrangler.jsonc", "wasmvoice", "wasmvoice.com"]]) {
    const c = JSON.parse(readFileSync(join(REPO, "deploy", file), "utf8"));
    assert.equal(c.name, name);
    assert.equal(c.main, undefined);
    assert.equal(c.compatibility_date, "2026-12-01");
    assert.equal(c.assets.directory, "../.deploy/site");
    assert.equal(c.workers_dev, false);
    assert.deepEqual(c.routes, [{ pattern: route, custom_domain: true }]);
  }
});
