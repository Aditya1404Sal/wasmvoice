import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../", import.meta.url));
// Set in the copy, so this test does not copy again from there.
const IN_COPY = process.env.WASMVOICE_FRESH_CLONE === "1";

test("npm test passes in a fresh clone: the tests that need a build skip and say how to build", { skip: IN_COPY && "in the copy" }, () => {
  const tmp = mkdtempSync(join(tmpdir(), "wasmvoice-clone-"));
  try {
    // What a clone of this tree holds: the tracked files and the new files that git does not ignore.
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: REPO, encoding: "utf8" })
      .split("\0").filter((f) => f && existsSync(join(REPO, f)));
    for (const f of files) {
      mkdirSync(dirname(join(tmp, f)), { recursive: true });
      copyFileSync(join(REPO, f), join(tmp, f), constants.COPYFILE_FICLONE);
    }
    // Without NODE_TEST_CONTEXT, which the runner sets for its own children: the copy's run reports in plain text.
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const r = spawnSync(process.execPath, ["--test", "tests/**/*.test.mjs"], {
      cwd: tmp, encoding: "utf8", timeout: 300_000, env: { ...env, WASMVOICE_FRESH_CLONE: "1" },
    });
    const failed = r.stdout.split("\n").filter((l) => /^\s*✖/.test(l) && !/failing tests:/.test(l));
    assert.equal(r.status, 0, failed.join("\n") || r.stderr);
    assert.match(r.stdout, /^ℹ skipped [1-9]/m);
    assert.match(r.stdout, /# site\/codec\/aac\/aac\.js is not built: run engine\/aac\/build\.sh/);
    assert.match(r.stdout, /# the engine is not built here: see "Build the engine" in README\.md/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
