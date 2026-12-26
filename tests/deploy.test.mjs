import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import http from "node:http";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { kokoroReadme, servedSiteFiles, stageSite, SOURCE_FILES } from "../deploy/stage-site.mjs";
import { configProblems, TARGETS } from "../deploy/wr.mjs";
import { SOURCE_INDEX } from "../deploy/source-files.mjs";
import { NO_ENGINE } from "./helpers/built.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));
let tmp, out;
before(() => { tmp = mkdtempSync(join(tmpdir(), "wasmvoice-deploy-")); if (!NO_ENGINE) out = stageSite("test", join(tmp, "site")); });
after(() => rmSync(tmp, { recursive: true, force: true }));

const run = (file, args, env = {}) =>
  spawnSync(file.endsWith(".sh") ? "bash" : "node", [join(REPO, file), ...args], { encoding: "utf8", env: { ...process.env, ...env } });

test("the deploy folder has no lab and has the source files", { skip: NO_ENGINE }, () => {
  assert.ok(!existsSync(join(out, "lab")));
  assert.ok(existsSync(join(out, "index.html")));
  assert.ok(existsSync(join(out, "_headers")));
  for (const { as } of SOURCE_FILES) assert.ok(existsSync(join(out, as)), as);
  for (const f of ["supertonic", "kokoro_tts", "pocket_tts", "omnivoice"]) assert.ok(existsSync(join(out, "engine", f, "audiocpp_cli.wasm")), f);
  assert.ok(existsSync(join(out, "codec/aac/aac.wasm")));
  assert.ok(existsSync(join(out, "codec/decode/decode.wasm")));
});

/** The eSpeak-ng version that audio.cpp's cmake/espeak_static.cmake pins (the tarball the Kokoro build uses). */
const espeakVersion = () =>
  /DOWNLOAD_NAME espeak-ng-(\S+)\.tar\.gz/.exec(readFileSync(join(REPO, "engine/.src/audio.cpp/cmake/espeak_static.cmake"), "utf8"))[1];

test("the deploy folder names the eSpeak-ng source next to the Kokoro engine, with the pinned versions", { skip: NO_ENGINE }, () => {
  const text = readFileSync(join(out, "engine/kokoro_tts/README.txt"), "utf8");
  const { audioCpp } = JSON.parse(readFileSync(join(REPO, "engine/families.json"), "utf8"));
  const short = audioCpp.commit.slice(0, 7), espeak = espeakVersion();
  for (const s of [`eSpeak-ng ${espeak}`, "GPL-3.0-or-later", "cmake/espeak_patch.cmake", `commit ${short}`,
    `https://github.com/espeak-ng/espeak-ng/tree/${espeak}`, `${audioCpp.repo.replace(/\.git$/, "")}/tree/${audioCpp.commit}`,
    "/source/index.html", `/source/espeak-ng-${espeak}.tar.gz`, `/source/audio.cpp-${short}.tar.gz`, "/licenses/espeak-ng-GPL-3.0.txt", "/notices.html"])
    assert.ok(text.includes(s), s);
});

test("the notices name the eSpeak-ng version that audio.cpp pins", { skip: NO_ENGINE }, () => {
  const notices = readFileSync(join(REPO, "site/notices.html"), "utf8");
  const found = [...notices.matchAll(/eSpeak-ng(?:<\/b>)? (\d+\.\d+\.\d+)|espeak-ng\/tree\/([^"]+)/g)].map((m) => m[1] ?? m[2]);
  assert.ok(found.length > 0);
  for (const v of found) assert.equal(v, espeakVersion());
});

test("the Kokoro README takes its versions from the pins, not from typed text", () => {
  const commit = "abcdef0123456789abcdef0123456789abcdef01";
  const text = kokoroReadme({ repo: "https://github.com/someone/audio.cpp.git", commit },
    { name: "audio.cpp-abcdef0.tar.gz", parts: [{}, {}, {}] }, { name: "espeak-ng-9.8.7.tar.gz" });
  for (const s of ["eSpeak-ng 9.8.7 is in this folder", "at audio.cpp commit abcdef0.", "audio.cpp at commit abcdef0, which holds the changes",
    "https://github.com/espeak-ng/espeak-ng/tree/9.8.7", `https://github.com/someone/audio.cpp/tree/${commit}`, "in 3 parts"])
    assert.ok(text.includes(s), s);
  assert.ok(!/1\.52\.0|5c3becb|0xShug0/.test(text), text);
});

test("every notices link is in the deploy folder", { skip: NO_ENGINE }, () => {
  for (const page of ["notices.html", "privacy.html", SOURCE_INDEX]) {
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

const MICROPHONE_OFF = /^\/\*\n(?:  .*\n)*  Permissions-Policy: microphone=\(\)\n/m;

test("site/_headers turns the microphone off for every path", () => {
  assert.match(readFileSync(join(REPO, "site/_headers"), "utf8"), MICROPHONE_OFF);
});

test("the deploy folder's _headers keeps the microphone off", { skip: NO_ENGINE }, () => {
  assert.match(readFileSync(join(out, "_headers"), "utf8"), MICROPHONE_OFF);
});

test("the test target's deploy folder says noindex, the live one does not", { skip: NO_ENGINE }, () => {
  assert.match(readFileSync(join(out, "_headers"), "utf8"), /^\/\*\n(?:  .*\n)*  X-Robots-Tag: noindex\n/m);
  const live = stageSite("live", join(tmp, "live"));
  assert.ok(!readFileSync(join(live, "_headers"), "utf8").includes("X-Robots-Tag"));
  assert.ok(!readFileSync(join(REPO, "site/_headers"), "utf8").includes("X-Robots-Tag"));
  rmSync(live, { recursive: true, force: true });
  assert.throws(() => stageSite("prod", join(tmp, "prod")), /target/);
  assert.ok(!existsSync(join(tmp, "prod")));
});

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

test("/source/ holds the upstream sources in parts of at most 20 MiB, each listed with its size and SHA-256", { skip: NO_ENGINE }, () => {
  const dir = join(out, "source");
  const index = readFileSync(join(out, SOURCE_INDEX), "utf8");
  const files = readdirSync(dir).filter((f) => f !== "index.html");
  for (const f of files) {
    const buf = readFileSync(join(dir, f));
    assert.ok(buf.length <= 20 * 1024 * 1024 || !/\.tar\.gz/.test(f), `${f} is above 20 MiB`);
    assert.ok(index.includes(`href="/source/${f}"`), `${f} is not linked`);
    assert.ok(index.includes(sha256(buf)), `${f}: its SHA-256 is not listed`);
    assert.ok(index.includes(String(buf.length)), `${f}: its size is not listed`);
  }
  const espeakPin = /URL_HASH SHA256=([0-9a-f]{64})/.exec(readFileSync(join(REPO, "engine/.src/audio.cpp/cmake/espeak_static.cmake"), "utf8"))[1];
  assert.equal(sha256(readFileSync(join(dir, "espeak-ng-1.52.0.tar.gz"))), espeakPin);
  assert.ok(files.includes("ffmpeg-n9.1.tar.gz"));
  const parts = files.filter((f) => f.startsWith("audio.cpp-5c3becb.tar.gz.part")).sort();
  assert.ok(parts.length >= 2, "audio.cpp is split into parts");
  assert.ok(index.includes("cat audio.cpp-5c3becb.tar.gz.part* &gt; audio.cpp-5c3becb.tar.gz"));
  assert.ok(index.includes(sha256(Buffer.concat(parts.map((p) => readFileSync(join(dir, p)))))), "the joined archive's SHA-256 is listed");
  for (const { as } of SOURCE_FILES) assert.ok(index.includes(`href="/${as}"`), as);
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
  writeFileSync(join(dir, "a.txt"), "see .superpowers and Ruling: x and P4b-R3 and a subagent; ACMEWORD, zorblax");
  writeFileSync(join(tmp, "words.txt"), "Acmeword\nZorblax\n");
  const r = run("deploy/scan.mjs", ["--env", join(tmp, "none.env"), "--words", join(tmp, "words.txt"), dir]);
  for (const rule of [".superpowers", "Ruling", "a ruling number", "subagent", "Acmeword", "Zorblax"])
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
echo "ENV: $(compgen -e | tr '\n' ' ')"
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

const goodConfig = (domain = "test.wasmvoice.com", name = "wasmvoice-test") => `{ "name": "${name}", "compatibility_date": "2026-12-01",
  "assets": { "directory": "../.deploy/site" }, "workers_dev": false, "preview_urls": false,
  "routes": [{ "pattern": "${domain}", "custom_domain": true }] }`;

test("the config guard refuses a duplicate key, a comment-hidden name, an env block, another directory and a main key", () => {
  const good = goodConfig(), T = TARGETS.test;
  assert.deepEqual(configProblems(good, T), []);
  assert.deepEqual(configProblems("// c\n" + good.replace(/\}$/, ",}"), T), []);
  assert.ok(configProblems(good, TARGETS.live).length);
  assert.ok(configProblems(good.replace('"name": "wasmvoice-test",', '"name": "wasmvoice-test", "name": "other",'), T).length);
  assert.ok(configProblems(good.replace('"name": "wasmvoice-test",', '/* "name": "wasmvoice-test", */ "name": "other",'), T).length);
  assert.ok(configProblems(good.replace(/\}$/, ', "env": {} }'), T).some((p) => /env/.test(p)));
  assert.ok(configProblems(good.replace(/\}$/, ', "main": "x.js" }'), T).some((p) => /main/.test(p)));
  assert.ok(configProblems(good.replace("../.deploy/site", ".."), T).some((p) => /directory/.test(p)));
  assert.ok(configProblems("{ not json", T).length);
});

test("the config guard allows only the known keys and pins routes, workers_dev and preview_urls per target", () => {
  const T = TARGETS.test, good = goodConfig();
  const refused = (text, re) => assert.ok(configProblems(text, T).some((p) => re.test(p)), `${re}: ${configProblems(text, T)}`);
  refused(good.replace(/\}$/, ', "account_id": "x" }'), /account_id/);
  refused(good.replace(/\}$/, ', "zone_id": "x" }'), /zone_id/);
  refused(good.replace(/\}$/, ', "vars": {} }'), /vars/);
  refused(goodConfig("wasmvoice.com"), /routes/);
  refused(goodConfig("other.example.com"), /routes/);
  refused(good.replace('"custom_domain": true', '"custom_domain": false'), /routes/);
  refused(good.replace('"custom_domain": true', '"custom_domain": true, "zone_name": "wasmvoice.com"'), /routes/);
  refused(good.replace('}] }', '}, { "pattern": "x.wasmvoice.com", "custom_domain": true }] }'), /routes/);
  refused(good.replace(/,\s*"routes": \[[^\]]*\]/, ""), /routes/);
  refused(good.replace('"workers_dev": false', '"workers_dev": true'), /workers_dev/);
  refused(good.replace('"workers_dev": false, ', ""), /workers_dev/);
  refused(good.replace('"preview_urls": false', '"preview_urls": true'), /preview_urls/);
  refused(good.replace(/"preview_urls": false,\s*/, ""), /preview_urls/);
  refused(good.replace('"directory": "../.deploy/site"', '"directory": "../.deploy/site", "run_worker_first": true'), /assets/);
  refused(good.replace(/"compatibility_date": "2026-12-01",\s*/, ""), /compatibility_date/);
  assert.deepEqual(configProblems(goodConfig("wasmvoice.com", "wasmvoice"), TARGETS.live), []);
  assert.ok(configProblems(goodConfig("test.wasmvoice.com", "wasmvoice"), TARGETS.live).some((p) => /routes/.test(p)));
});

test("deploy stages, scans, then runs wrangler with fixed arguments, a clean environment and filtered output", { skip: NO_ENGINE }, () => {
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

test("proxy, TLS and CA variables do not reach wrangler", () => {
  const ca = join(tmp, "ca.pem"); writeFileSync(ca, "");
  const dropped = { HTTP_PROXY: "http://127.0.0.1:9", https_proxy: "http://127.0.0.1:9", All_Proxy: "socks5://127.0.0.1:9", NO_PROXY: "*",
    no_proxy: "*", http_proxy: "http://127.0.0.1:9", NODE_TLS_REJECT_UNAUTHORIZED: "0", NODE_EXTRA_CA_CERTS: ca, SSL_CERT_FILE: ca, SSL_CERT_DIR: tmp,
    NODE_USE_SYSTEM_CA: "1" };
  const r = run("deploy/wr.sh", ["versions", "test"], { WRANGLER_BIN: fakeWrangler(), WASMVOICE_CF_ENV: goodEnv(), ...dropped });
  assert.equal(r.status, 0, r.stderr);
  const names = /^ENV: (.*)$/m.exec(r.stdout)[1].split(" ").filter(Boolean);
  assert.ok(names.includes("CLOUDFLARE_API_TOKEN") && names.includes("PATH"), names.join(" "));
  for (const n of names) assert.ok(!/^(https?_proxy|all_proxy|no_proxy|node_tls_reject_unauthorized|node_extra_ca_certs|node_use_system_ca|ssl_cert_file|ssl_cert_dir)$/i.test(n), n);
});

test("a deploy scan fails when git has no user.email", () => {
  const noEmail = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.email", GIT_CONFIG_VALUE_0: "" };
  const s = run("deploy/scan.mjs", ["--require-env", "--env", goodEnv(), join(tmp, "clean")], noEmail);
  assert.equal(s.status, 1);
  assert.match(s.stdout, /user\.email/);
  assert.equal(run("deploy/scan.mjs", ["--require-env", "--env", goodEnv(), join(tmp, "clean")]).status, 0);
});

test("wrangler output stays filtered when wrangler is killed", () => {
  const r = run("deploy/wr.sh", ["versions", "test"], { WRANGLER_BIN: fakeWrangler("kill -9 $$"), WASMVOICE_CF_ENV: goodEnv() });
  assert.notEqual(r.status, 0);
  for (const v of [TOKEN, ACCOUNT]) assert.ok(!r.stdout.includes(v) && !r.stderr.includes(v));
  assert.ok(r.stdout.includes("<CLOUDFLARE_API_TOKEN>"));
});

test("wrangler's line about its log folder is dropped, because the wrapper removes that folder", () => {
  const r = run("deploy/wr.sh", ["versions", "test"], {
    WRANGLER_BIN: fakeWrangler('echo "🪵  Logs were written to \\"$WRANGLER_LOG_PATH/wrangler-1.log\\"" >&2; echo "after" >&2; exit 1'),
    WASMVOICE_CF_ENV: goodEnv(),
  });
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes("after"), r.stderr);
  assert.ok(!r.stderr.includes("Logs were written"), r.stderr);
});

test("SIGHUP stops wrangler and removes the wrapper's working folder", async () => {
  const cwdFile = join(tmp, "hup-cwd");
  rmSync(cwdFile, { force: true });
  const child = spawn("bash", [join(REPO, "deploy/wr.sh"), "versions", "test"], {
    env: { ...process.env, WRANGLER_BIN: fakeWrangler(`pwd > "${cwdFile}"; exec sleep 20`), WASMVOICE_CF_ENV: goodEnv() }, stdio: "ignore",
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  for (let i = 0; i < 100 && !existsSync(cwdFile); i++) await new Promise((r) => setTimeout(r, 100));
  const work = readFileSync(cwdFile, "utf8").trim();
  assert.ok(existsSync(work) && work.includes("wasmvoice-wrangler-"), work);
  child.kill("SIGHUP");
  await exited;
  assert.ok(!existsSync(work), `${work} is left`);
});

test("without WRANGLER_BIN and with no wrangler at the default path, the wrapper says so before it runs anything", () => {
  const home = join(tmp, "empty-home"); mkdirSync(home, { recursive: true });
  const r = run("deploy/wr.sh", ["versions", "test"], { WRANGLER_BIN: "", HOME: home, WASMVOICE_CF_ENV: goodEnv() });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /set WRANGLER_BIN/);
  // A bare name is looked up on the PATH, as before.
  rmSync(join(tmp, "wrangler-ran"), { force: true });
  fakeWrangler();
  const byName = run("deploy/wr.sh", ["versions", "test"], { WRANGLER_BIN: "fake-wrangler.sh", PATH: `${tmp}:${process.env.PATH}`, WASMVOICE_CF_ENV: goodEnv() });
  assert.equal(byName.status, 0, byName.stderr);
  assert.ok(existsSync(join(tmp, "wrangler-ran")));
});

test("a scan finding stops a deploy before wrangler runs, and a missing or empty env file does too", { skip: NO_ENGINE }, () => {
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

test("staging refuses a symlink in site/, whether it points to a file or a folder", () => {
  const site = join(tmp, "linked-site");
  mkdirSync(join(site, "lab"), { recursive: true });
  mkdirSync(join(site, "css"));
  writeFileSync(join(site, "index.html"), "<p>x</p>");
  writeFileSync(join(tmp, "outside.txt"), "outside");
  assert.deepEqual(servedSiteFiles(site, join(site, "lab")), [join(site, "index.html")]);
  symlinkSync(join(tmp, "outside.txt"), join(site, "css", "file-link.css"));
  assert.throws(() => servedSiteFiles(site, join(site, "lab")), /css\/file-link\.css is a symlink/);
  rmSync(join(site, "css", "file-link.css"));
  symlinkSync(tmp, join(site, "folder-link"));
  assert.throws(() => servedSiteFiles(site, join(site, "lab")), /folder-link is a symlink/);
});

test("a stage that fails while copying leaves no deploy folder", { skip: NO_ENGINE }, () => {
  const blocker = join(tmp, "blocker"); writeFileSync(blocker, "a file, not a folder");
  assert.throws(() => stageSite("test", join(blocker, "site")));
  assert.ok(!existsSync(join(blocker, "site")));
});

test("the scan rules for the email, Ruling and subagent ignore case", () => {
  const dir = join(tmp, "case"); mkdirSync(dir);
  writeFileSync(join(dir, "a.txt"), "RULING: x SUBAGENT");
  const r = run("deploy/scan.mjs", ["--env", join(tmp, "none.env"), dir]);
  assert.match(r.stdout, /Ruling/); assert.match(r.stdout, /subagent/);
});

/** The content types that the Workers-like server gives, by file extension. */
const TYPES = { ".m4a": "audio/mp4", ".mjs": "text/javascript; charset=utf-8" };

/** A server that answers like Workers: .html paths redirect (307) to the path without .html; every answer has the headers. */
function workersLike(dir, { headersOn404 = true, extra = {}, types = TYPES } = {}) {
  const H = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp", "Cross-Origin-Resource-Policy": "cross-origin",
    "Permissions-Policy": "microphone=()", ...extra };
  const server = http.createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (path.endsWith(".html") && path !== "/index.html") { res.writeHead(307, { ...H, Location: path.slice(0, -5) }); return res.end(); }
    let file = path === "/" ? "/index.html" : path;
    if (!file.includes(".") ) file += ".html";
    const full = join(dir, file);
    if (file.startsWith("/lab") || !existsSync(full) || !statSync(full).isFile()) { res.writeHead(404, headersOn404 ? H : {}); return res.end(); }
    const type = types[file.slice(file.lastIndexOf("."))];
    res.writeHead(200, type ? { ...H, "Content-Type": type } : H); res.end(readFileSync(full));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
const NOINDEX = { "X-Robots-Tag": "noindex" };
const runAsync = (file, args) => new Promise((resolve) => {
  execFile("bash", [join(REPO, file), ...args], (error, stdout) => resolve({ status: error ? error.code : 0, stdout }));
});

test("the source index links the SVG favicon", { skip: NO_ENGINE }, () => {
  assert.ok(readFileSync(join(out, SOURCE_INDEX), "utf8").includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg">'));
});

test("smoke.sh passes on a Workers-like site with redirects", { skip: NO_ENGINE }, async () => {
  const server = await workersLike(out, { extra: NOINDEX });
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "test"]);
    assert.equal(r.status, 0, r.stdout);
    for (const l of ["/licenses/ggml-MIT.txt", "/codec/aac/LICENSE.LGPL-2.1.txt", "/source/index.html", "/engine/kokoro_tts/README.txt"])
      assert.ok(r.stdout.includes(`ok   ${l} status 200`), l);
    assert.ok(r.stdout.includes("ok   /source/audio.cpp-5c3becb.tar.gz.part01 status 200 (HEAD)"));
    assert.ok(r.stdout.includes("ok   / x-robots-tag noindex"));
    assert.ok(r.stdout.includes("note / no nel header"));
    assert.ok(r.stdout.includes("ok   /notices.html status 200"));
    assert.ok(r.stdout.includes("ok   /favicon.svg status 200"));
    assert.ok(r.stdout.includes("ok   /catalogue.json status 200"));
    assert.ok(r.stdout.includes("ok   /clips/clips.json status 200"));
    assert.match(r.stdout, /ok   \/clips\/.*\.m4a content-type audio\/mp4/);
    assert.ok(r.stdout.includes("ok   /engine/kokoro_tts/espeak-ng-data.bin cross-origin-resource-policy"));
    assert.ok(r.stdout.includes("ok   /no-such-file-wasmvoice-smoke status 404"));
    assert.ok(r.stdout.includes("ok   / permissions-policy microphone=()"));
    for (const f of ["/vendor/pdfjs/pdf.mjs", "/vendor/pdfjs/pdf.worker.mjs"]) {
      assert.ok(r.stdout.includes(`ok   ${f} status 200`), f);
      assert.ok(r.stdout.includes(`ok   ${f} content-type text/javascript; charset=utf-8`), f);
    }
    assert.match(r.stdout, /ok   \/vendor\/pdfjs\/cmaps\/[^ ]+\.bcmap status 200/);
    assert.ok(!r.stdout.includes("FAIL"));
  } finally { server.close(); }
});

test("smoke.sh fails when the host gives pdf.js another content type than JavaScript", { skip: NO_ENGINE }, async () => {
  const server = await workersLike(out, { extra: NOINDEX, types: { ...TYPES, ".mjs": "application/octet-stream" } });
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "test"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL \/vendor\/pdfjs\/pdf\.mjs content-type: got 'application\/octet-stream'/);
    assert.match(r.stdout, /FAIL \/vendor\/pdfjs\/pdf\.worker\.mjs content-type: got 'application\/octet-stream'/);
  } finally { server.close(); }
});

test("smoke.sh notes Cloudflare's NEL and Report-To headers and does not fail on them", { skip: NO_ENGINE }, async () => {
  const extra = { NEL: '{"report_to":"cf-nel","max_age":604800}', "Report-To": '{"group":"cf-nel"}' };
  const server = await workersLike(out, { extra: { ...NOINDEX, ...extra } });
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "test"]);
    assert.equal(r.status, 0, r.stdout);
    assert.ok(r.stdout.includes("note / nel header present"));
    assert.ok(r.stdout.includes("note / report-to header present"));
  } finally { server.close(); }
});

test("smoke.sh fails on the test site without noindex", { skip: NO_ENGINE }, async () => {
  const server = await workersLike(out);
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "test"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL \/ x-robots-tag/);
    assert.equal((await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "live"])).status, 0);
  } finally { server.close(); }
});

test("smoke.sh fails when the page does not turn the microphone off", { skip: NO_ENGINE }, async () => {
  const server = await workersLike(out, { extra: { ...NOINDEX, "Permissions-Policy": "camera=()" } });
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "test"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL \/ permissions-policy: got 'camera=\(\)', want microphone=\(\)/);
  } finally { server.close(); }
});

test("smoke.sh fails when a 404 has no isolation headers", { skip: NO_ENGINE }, async () => {
  const server = await workersLike(out, { headersOn404: false, extra: NOINDEX });
  try {
    const r = await runAsync("deploy/smoke.sh", [`http://127.0.0.1:${server.address().port}`, "test"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL \/no-such-file-wasmvoice-smoke cross-origin-opener-policy/);
  } finally { server.close(); }
});

/** @returns {string[]} the commands of `text` that run curl (shell lines, or `curl ...` spans of a Markdown file) */
const curlCommands = (text, markdown) => markdown
  ? [...text.matchAll(/`(curl [^`]*)`/g)].map((m) => m[1])
  : text.split("\n").filter((l) => /(^|[\s($])curl\s/.test(l) && !/^\s*#/.test(l));

test("every curl in smoke.sh and in the try guides has a time limit, longer for the engine files", () => {
  const smoke = readFileSync(join(REPO, "deploy/smoke.sh"), "utf8");
  const lines = curlCommands(smoke, false);
  assert.ok(lines.length >= 5, lines.join("\n"));
  for (const l of lines) assert.match(l, /--max-time /, l);
  assert.match(smoke, /\/engine\/\*\) echo 300 ;;/);
  for (const f of readdirSync(join(REPO, "docs/try")).filter((n) => n.endsWith(".md")))
    for (const c of curlCommands(readFileSync(join(REPO, "docs/try", f), "utf8"), true)) assert.match(c, /--max-time 60\b/, `${f}: ${c}`);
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
