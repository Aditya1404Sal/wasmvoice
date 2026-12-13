import test from "node:test";
import assert from "node:assert/strict";
import { parseDevToolsActivePort, chromeArgs } from "../tools/browser/cdp.mjs";
import { parseRunArgs, matchesOnly } from "../tools/browser/run.mjs";

test("the DevToolsActivePort file gives the port and the path", () =>
  assert.deepEqual(parseDevToolsActivePort("53211\n/devtools/browser/abc-123\n"), { port: 53211, path: "/devtools/browser/abc-123" }));

test("Chrome always gets a throwaway profile and no fixed port", () => {
  const args = chromeArgs({ headless: true, profileDir: "/tmp/wasmvoice-chrome-x" });
  assert.ok(args.includes("--user-data-dir=/tmp/wasmvoice-chrome-x"));
  assert.ok(args.includes("--remote-debugging-port=0"));
  assert.ok(args.includes("--headless=new"));
  assert.ok(!args.some((a) => a.includes("Library/Application Support/Google/Chrome")));
});

test("a headed window is placed off-screen", () =>
  assert.ok(chromeArgs({ headless: false, profileDir: "/p" }).includes("--window-position=-2400,0")));

test("the run options", () => {
  assert.deepEqual(parseRunArgs(["--only", "stage-2", "--real-download", "--epub", "/b.epub"]),
    { only: "stage-2", realDownload: true, headed: false, phone: false, epub: "/b.epub" });
  assert.deepEqual(parseRunArgs([]), { only: null, realDownload: false, headed: false, phone: false, epub: null });
});

test("--only matches a file stem or a part of a check name", () => {
  assert.equal(matchesOnly("stage-2.check.mjs", "Pause and Continue", "stage-2"), true);
  assert.equal(matchesOnly("stage-1.check.mjs", "make the audio", "stage-2"), false);
  assert.equal(matchesOnly("stage-1.check.mjs", "make the audio", "make the"), true);
  assert.equal(matchesOnly("stage-1.check.mjs", "x", null), true);
});
