import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageSite, SOURCE_FILES } from "../deploy/stage-site.mjs";
import { configProblems } from "../deploy/wr.mjs";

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

// A fake wrangler: prints its arguments, working folder and the variables it was given, echoes the secrets, leaves a marker.
function fakeWrangler(extra = "") {
  const bin = join(tmp, "fake-wrangler.sh");
  writeFileSync(bin, `#!/bin/bash
echo "ARGS: $*"; echo "CWD: $(pwd)"; echo "CF_ENV=[$CLOUDFLARE_ENV] WR=[$WRANGLER_FOO] METRICS=[$WRANGLER_SEND_METRICS]"
echo "LOG=[$WRANGLER_LOG_PATH]"; echo "token $CLOUDFLARE_API_TOKEN account $CLOUDFLARE_ACCOUNT_ID"; echo "err $CLOUDFLARE_ACCOUNT_ID" >&2
touch "${tmp}/wrangler-ran"
${extra}
`, { mode: 0o755 });
  return bin;
}
const TOKEN = "tok_Zq81xK_not_real", ACCOUNT = "acc_9f3b_not_real";
const envFile = (name, text) => { const f = join(tmp, name); writeFileSync(f, text); return f; };
const goodEnv = () => envFile("cf.env", `CLOUDFLARE_API_TOKEN=${TOKEN}\nCLOUDFLARE_ACCOUNT_ID=${ACCOUNT}\n`);

test("the wrapper accepts only its four forms", () => {
  const env = { WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: join(tmp, "missing.env") };
  for (const args of [[], ["deploy"], ["deploy", "prod"], ["deploy", "test", "--name", "x"], ["deploy", "--name", "x", "test"], ["versions", "upload", "test"],
    ["--config", "x.jsonc", "deploy"], ["whoami", "test"], ["deploy", "test", "live"], ["versions", "constructor"], ["versions", "__proto__"], ["deploy", "toString"]]) {
    rmSync(join(tmp, "wrangler-ran"), { force: true });
    const r = run("deploy/wr.sh", args, env);
    assert.equal(r.status, 2, args.join(" "));
    assert.ok(!existsSync(join(tmp, "wrangler-ran")));
  }
});

test("a .env file in deploy/ stops the wrapper before wrangler runs", () => {
  const dotenv = join(REPO, "deploy", ".env");
  rmSync(join(tmp, "wrangler-ran"), { force: true });
  writeFileSync(dotenv, "WRANGLER_CI_OVERRIDE_NAME=other-worker\n");
  try {
    const r = run("deploy/wr.sh", ["versions", "test"], { WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: goodEnv() });
    assert.equal(r.status, 2);
    assert.ok(!existsSync(join(tmp, "wrangler-ran")));
  } finally { rmSync(dotenv, { force: true }); }
});

test("the config guard refuses a duplicate key, a comment-hidden name, an env block, another directory and a main key", () => {
  const good = '{ "name": "wasmvoice-test", "assets": { "directory": "../.deploy/site" } }';
  assert.deepEqual(configProblems(good, "wasmvoice-test"), []);
  assert.deepEqual(configProblems("// c\n" + good.replace("}", ",}"), "wasmvoice-test"), []);
  assert.ok(configProblems(good, "wasmvoice").length);
  assert.ok(configProblems('{ "name": "wasmvoice-test", "name": "other", "assets": { "directory": "../.deploy/site" } }', "wasmvoice-test").length);
  assert.ok(configProblems('{ /* "name": "wasmvoice-test", */ "name": "other", "assets": { "directory": "../.deploy/site" } }', "wasmvoice-test").length);
  assert.ok(configProblems(good.replace(/\}$/, ', "env": {} }'), "wasmvoice-test").some((p) => /env/.test(p)));
  assert.ok(configProblems(good.replace(/\}$/, ', "main": "x.js" }'), "wasmvoice-test").some((p) => /main/.test(p)));
  assert.ok(configProblems(good.replace("../.deploy/site", ".."), "wasmvoice-test").some((p) => /directory/.test(p)));
  assert.ok(configProblems("{ not json", "wasmvoice-test").length);
});

test("deploy stages, scans, then runs wrangler with fixed arguments, a clean environment and filtered output", () => {
  const r = run("deploy/wr.sh", ["deploy", "test"], {
    WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: goodEnv(), CLOUDFLARE_ENV: "x", WRANGLER_FOO: "y", CLOUDFLARE_API_KEY: "k",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(tmp, "wrangler-ran")));
  assert.ok(r.stdout.includes(`ARGS: deploy --config ${join(REPO, "deploy/wrangler.test.jsonc")}`), r.stdout);
  const cwd = /^CWD: (.*)$/m.exec(r.stdout)[1];
  assert.ok(!cwd.startsWith(REPO) && cwd.includes("wasmvoice-wrangler-"), cwd);
  assert.ok(!existsSync(cwd), "the working folder is removed");
  assert.match(r.stdout, /LOG=\[[^\]]*wasmvoice-wrangler-[^\]]*\/logs\]/);
  assert.ok(r.stdout.includes("CF_ENV=[] WR=[] METRICS=[false]"));
  assert.ok(r.stdout.includes("token <CLOUDFLARE_API_TOKEN> account <CLOUDFLARE_ACCOUNT_ID>"));
  assert.ok(r.stderr.includes("err <CLOUDFLARE_ACCOUNT_ID>"));
  for (const v of [TOKEN, ACCOUNT]) assert.ok(!r.stdout.includes(v) && !r.stderr.includes(v));
  const v = run("deploy/wr.sh", ["versions", "live"], { WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: goodEnv() });
  assert.equal(v.status, 0);
  assert.ok(v.stdout.includes(`ARGS: versions list --config ${join(REPO, "deploy/wrangler.live.jsonc")}`));
});

test("wrangler output stays filtered when wrangler is killed", () => {
  const r = run("deploy/wr.sh", ["versions", "test"], { WRANGLER_BIN: fakeWrangler("kill -9 $$"), WASMVOICE_CF_ENV: goodEnv() });
  assert.notEqual(r.status, 0);
  for (const v of [TOKEN, ACCOUNT]) assert.ok(!r.stdout.includes(v) && !r.stderr.includes(v));
  assert.ok(r.stdout.includes("<CLOUDFLARE_API_TOKEN>"));
});

test("a scan finding stops a deploy before wrangler runs, and a missing or empty env file does too", () => {
  rmSync(join(tmp, "wrangler-ran"), { force: true });
  const found = run("deploy/wr.sh", ["deploy", "test"], { WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: envFile("bad.env", "CLOUDFLARE_API_TOKEN=DOCTYPE\nCLOUDFLARE_ACCOUNT_ID=a1\n") });
  assert.equal(found.status, 1);
  assert.match(found.stderr, /the value of CLOUDFLARE_API_TOKEN/);
  assert.ok(!existsSync(join(tmp, "wrangler-ran")));
  for (const f of [join(tmp, "missing.env"), envFile("empty.env", "")]) {
    const r = run("deploy/wr.sh", ["deploy", "test"], { WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: f });
    assert.equal(r.status, 3);
    assert.ok(!existsSync(join(tmp, "wrangler-ran")));
  }
  const s = run("deploy/scan.mjs", ["--require-env", "--env", join(tmp, "missing.env"), join(tmp, "clean")]);
  assert.equal(s.status, 1);
  assert.match(s.stdout, /env file missing/);
});

test("a stage that fails while copying leaves no deploy folder", () => {
  const blocker = join(tmp, "blocker"); writeFileSync(blocker, "a file, not a folder");
  assert.throws(() => stageSite(join(blocker, "site")));
  assert.ok(!existsSync(join(blocker, "site")));
});

test("the scan rules for the email, Ruling and subagent ignore case", () => {
  const dir = join(tmp, "case"); mkdirSync(dir);
  writeFileSync(join(dir, "a.txt"), "RULING: x SUBAGENT");
  const r = run("deploy/scan.mjs", ["--env", join(tmp, "none.env"), dir]);
  assert.match(r.stdout, /Ruling/); assert.match(r.stdout, /subagent/);
});

/** A server that answers like Workers: .html paths redirect (307) to the path without .html; every answer has the headers. */
function workersLike(dir, { headersOn404 = true } = {}) {
  const H = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp", "Cross-Origin-Resource-Policy": "cross-origin" };
  const server = http.createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (path.endsWith(".html") && path !== "/index.html") { res.writeHead(307, { ...H, Location: path.slice(0, -5) }); return res.end(); }
    let file = path === "/" ? "/index.html" : path;
    if (!file.includes(".") ) file += ".html";
    const full = join(dir, file);
    if (file.startsWith("/lab") || !existsSync(full) || !statSync(full).isFile()) { res.writeHead(404, headersOn404 ? H : {}); return res.end(); }
    res.writeHead(200, H); res.end(readFileSync(full));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
const runAsync = (file, args) => new Promise((resolve) => {
  execFile("bash", [join(REPO, file), ...args], (error, stdout) => resolve({ status: error ? error.code : 0, stdout }));
});

test("smoke.sh passes on a Workers-like site with redirects", async () => {
  const server = await workersLike(out);
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`]);
    assert.equal(r.status, 0, r.stdout);
    assert.ok(r.stdout.includes("ok   /notices.html status 200"));
    assert.ok(r.stdout.includes("ok   /catalogue.json status 200"));
    assert.ok(r.stdout.includes("ok   /engine/kokoro_tts/espeak-ng-data.bin cross-origin-resource-policy"));
    assert.ok(r.stdout.includes("ok   /no-such-file-wasmvoice-smoke status 404"));
    assert.ok(!r.stdout.includes("FAIL"));
  } finally { server.close(); }
});

test("smoke.sh fails when a 404 has no isolation headers", async () => {
  const server = await workersLike(out, { headersOn404: false });
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL \/no-such-file-wasmvoice-smoke cross-origin-opener-policy/);
  } finally { server.close(); }
});

test("the Worker configs serve the deploy folder as assets only", () => {
  for (const [file, name, route] of [["wrangler.test.jsonc", "wasmvoice-test", "test.wasmvoice.com"], ["wrangler.live.jsonc", "wasmvoice", "wasmvoice.com"]]) {
    const c = JSON.parse(readFileSync(join(REPO, "deploy", file), "utf8"));
    assert.equal(c.name, name);
    assert.equal(c.main, undefined);
    assert.equal(c.compatibility_date, "2026-12-01");
    assert.equal(c.assets.directory, "../.deploy/site");
    assert.equal(c.workers_dev, false);
    assert.equal(c.preview_urls, false);
    assert.deepEqual(c.routes, [{ pattern: route, custom_domain: true }]);
  }
});
