// engine/build.sh in a temp tree with a fake toolchain: fake emcc, emcmake and cmake on the PATH. Nothing compiles.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "wasmvoice-engine-build-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

/**
 * A tree with engine/build.sh, a families.json with one family, and what `parts` asks for: the toolchain (a fake emcc
 * of `emcc` version), the audio.cpp source (a git repo; `pin` is its commit unless given), and the built files' text.
 */
function tree({ toolchain = true, emcc = "6.0.13", source = true, pin, js = "js", wasm = "wasm", stat = true } = {}) {
  const root = join(tmp, `t${n++}`);
  const bin = join(root, "fake-bin"), nodeBin = join(root, "node-bin");
  mkdirSync(join(root, "engine"), { recursive: true });
  mkdirSync(nodeBin);
  symlinkSync(process.execPath, join(nodeBin, "node"));
  copyFileSync(join(REPO, "engine/build.sh"), join(root, "engine/build.sh"));
  let commit = "0".repeat(40);
  if (source) {
    const src = join(root, "engine/.src/audio.cpp");
    mkdirSync(src, { recursive: true });
    const git = (...args) => execFileSync("git", ["-C", src, ...args], {
      encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
    }).trim();
    git("init", "-q");
    writeFileSync(join(src, "CMakeLists.txt"), "");
    git("add", "."); git("commit", "-q", "-m", "x");
    commit = git("rev-parse", "HEAD");
  }
  writeFileSync(join(root, "engine/families.json"), JSON.stringify({
    audioCpp: { repo: "https://example.invalid/audio.cpp.git", commit: pin ?? commit }, emscripten: "6.0.13", maxWasmBytes: 26214400,
    families: { supertonic: { models: "supertonic" } },
  }));
  if (toolchain) {
    mkdirSync(join(root, ".toolchain/emsdk"), { recursive: true });
    writeFileSync(join(root, ".toolchain/emsdk/emsdk_env.sh"), `export PATH="${bin}:$PATH"\n`);
    mkdirSync(bin);
    const tool = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    if (emcc) tool("emcc", `echo "emcc (Emscripten gcc/clang-like replacement + linker emulating GNU ld) ${emcc} (abc)"`);
    tool("emcmake", 'exec "$@"');
    // The build step writes the two engine files; every call is logged.
    tool("cmake", `echo "cmake $*" >> "${root}/cmake.log"
if [ "$1" = --build ]; then mkdir -p "$2/bin"; printf '%s' '${js}' > "$2/bin/audiocpp_cli.js"; printf '%s' '${wasm}' > "$2/bin/audiocpp_cli.wasm"; fi`);
    // GNU stat reads -f as "file system": a size from `stat -f %z` would be wrong there.
    if (!stat) tool("stat", 'echo "stat: no -f here" >&2; exit 1');
  }
  return root;
}

const build = (root) => spawnSync("bash", [join(root, "engine/build.sh"), "supertonic"], {
  encoding: "utf8", env: { HOME: process.env.HOME, PATH: `${join(root, "node-bin")}:/usr/bin:/bin` },
});
const ran = (root) => existsSync(join(root, "cmake.log"));

test("a missing toolchain or engine source stops the build with a message that names it", () => {
  for (const [parts, want] of [[{ toolchain: false }, /\.toolchain\/emsdk\/emsdk_env\.sh/], [{ emcc: null }, /emcc/],
    [{ source: false }, /engine\/\.src\/audio\.cpp is missing/]]) {
    const root = tree(parts);
    const r = build(root);
    assert.notEqual(r.status, 0, JSON.stringify(parts));
    assert.match(r.stderr, want, JSON.stringify(parts));
    assert.match(r.stderr, /Build the engine/, JSON.stringify(parts));
    assert.ok(!ran(root), "cmake ran");
  }
});

test("an audio.cpp commit or an emcc version other than the pins stops the build", () => {
  const other = tree({ pin: "1".repeat(40) });
  const a = build(other);
  assert.notEqual(a.status, 0);
  assert.match(a.stderr, /engine\/families\.json pins 1{40}/);
  assert.ok(!ran(other));
  const old = tree({ emcc: "6.0.12" });
  const b = build(old);
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /emcc is 6\.0\.12; engine\/families\.json pins 6\.0\.13/);
  assert.ok(!ran(old));
});

test("with the pinned toolchain and source, the build runs and prints each file's size", () => {
  const root = tree({ js: "x".repeat(123), stat: false });
  const r = build(root);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(ran(root));
  assert.equal(readFileSync(join(root, "site/engine/supertonic/audiocpp_cli.js"), "utf8").length, 123);
  assert.match(r.stdout, /site\/engine\/supertonic\/audiocpp_cli\.js  123 bytes/);
});

test("a built file that holds a /Users/ path stops the build", () => {
  const r = build(tree({ js: "a path /Users/someone/src/x.cpp in the js" }));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /hold .* or a path under \/Users/);
});

test("git ignores the a.out files that the ggml configure step leaves in the repo root", () => {
  const lines = readFileSync(join(REPO, ".gitignore"), "utf8").split("\n");
  assert.ok(lines.includes("/a.out.*"), lines.join(" "));
});
