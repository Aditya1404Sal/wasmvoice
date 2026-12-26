import test from "node:test";
import assert from "node:assert/strict";
import { parseDevToolsActivePort, chromeArgs, Connection, attachPage, withTimeout, connectPhone } from "../tools/browser/cdp.mjs";
import { parseRunArgs, matchesOnly, checkTimeout, skipReason } from "../tools/browser/run.mjs";

const SESSION = "session-1";

/** A WebSocket stand-in: answers every call with {}, and Runtime.evaluate with `evaluate()` (undefined: never). */
class FakeSocket extends EventTarget {
  constructor(evaluate) {
    super();
    this.evaluate = evaluate;
  }
  send(text) {
    const { id, method } = JSON.parse(text);
    const result = method === "Runtime.evaluate" ? this.evaluate() : {};
    if (result !== undefined) setTimeout(() => this.emit({ id, result }));
  }
  emit(message) {
    this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) }));
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
}

async function fakePage(evaluate) {
  const ws = new FakeSocket(evaluate);
  const conn = new Connection(ws);
  return { ws, conn, page: await attachPage(conn, SESSION, { downloadPath: () => null }) };
}

/** Rejects like `promise` must, and within `ms`. */
async function rejectsWithin(promise, pattern, ms) {
  const started = Date.now();
  await assert.rejects(promise, pattern);
  assert.ok(Date.now() - started < ms, `took ${Date.now() - started} ms`);
}

const notReady = () => ({ result: { value: false } });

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

test("--only also matches the part of a file that a check comes from", () => {
  assert.equal(matchesOnly("stage-7.check.mjs", "every fixture decodes", "stage-7-decode", "stage-7-decode"), true);
  assert.equal(matchesOnly("stage-7.check.mjs", "the helper answers", "stage-7-decode", "stage-7-helper"), false);
  assert.equal(matchesOnly("stage-7.check.mjs", "the helper answers", "stage-7-decode"), false);
});

test("a check skips for its own reason, or for the option that its needs names", () => {
  const none = parseRunArgs([]);
  assert.equal(skipReason({ name: "a" }, none), null);
  assert.equal(skipReason({ name: "a", skip: null }, none), null);
  assert.equal(skipReason({ name: "a", skip: "needs WASMVOICE_HELPER=1" }, none), "needs WASMVOICE_HELPER=1");
  assert.equal(skipReason({ name: "a", needs: "epub" }, none), "needs --epub");
  assert.equal(skipReason({ name: "a", needs: "epub" }, parseRunArgs(["--epub", "/b.epub"])), null);
});

test("waitFor gives up at its timeout while the page does not answer", async () => {
  const { page } = await fakePage(() => undefined);
  await rejectsWithin(page.waitFor("ready()", { timeout: 300, what: "the busy page" }), /waited 0.3 s for the busy page/, 1000);
});

test("a crashed page ends a wait at once", async () => {
  const { ws, page } = await fakePage(notReady);
  setTimeout(() => ws.emit({ method: "Inspector.targetCrashed", params: {}, sessionId: SESSION }), 100);
  await rejectsWithin(page.waitFor("ready()", { timeout: 10_000, what: "the crash test" }), /the crash test: the page crashed/, 2000);
  await rejectsWithin(page.eval("1"), /the page crashed/, 100);
});

test("a page that goes away ends a load at once", async () => {
  const { ws, page } = await fakePage(notReady);
  setTimeout(() => ws.emit({ method: "Target.detachedFromTarget", params: { sessionId: SESSION } }), 100);
  await rejectsWithin(page.goto("http://127.0.0.1:1/"), /the page went away/, 2000);
});

test("a closed connection ends a wait at once", async () => {
  const { ws, page } = await fakePage(notReady);
  setTimeout(() => ws.close(), 100);
  await rejectsWithin(page.waitFor("ready()", { timeout: 10_000, what: "the close test" }), /the close test: the connection to Chrome closed/, 2000);
});

test("a check's own timeout replaces the 20-minute limit", () => {
  assert.equal(checkTimeout({ name: "a" }), 20 * 60_000);
  assert.equal(checkTimeout({ name: "b", timeout: 90_000 }), 90_000);
  assert.equal(checkTimeout({ name: "c", timeout: 0 }), 20 * 60_000);
  assert.equal(checkTimeout({ name: "d", timeout: "soon" }), 20 * 60_000);
});

test("withTimeout passes a settled promise on and rejects a slow one with its message", async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 1000, "slow"), 7);
  await rejectsWithin(withTimeout(new Promise(() => {}), 50, "too slow"), /^Error: too slow$/, 1000);
});

test("a call that times out is forgotten, and its late answer changes nothing", async () => {
  const ws = new FakeSocket(() => undefined);
  const conn = new Connection(ws);
  await rejectsWithin(conn.send("Runtime.evaluate", {}, SESSION, { timeout: 50, message: "no answer" }), /no answer/, 1000);
  assert.equal(conn.pending.size, 0);
  ws.emit({ id: 1, result: { result: { value: 1 } } });
  assert.equal(conn.pending.size, 0);
});

test("a wait that gives up on a hung page leaves no call behind", async () => {
  const { conn, page } = await fakePage(() => undefined);
  await assert.rejects(page.waitFor("ready()", { timeout: 200, what: "the hung page" }), /waited 0.2 s for the hung page/);
  assert.equal(conn.pending.size, 0);
});

test("a phone that cannot be reached takes back both adb port mappings", async () => {
  const calls = [];
  const adb = async (args) => {
    calls.push(args.join(" "));
    // Port 1: nothing answers there, so the connection fails at once.
    return { stdout: args[0] === "forward" && args[1] === "tcp:0" ? "1\n" : "" };
  };
  await assert.rejects(connectPhone({ sitePort: 4321, adb }));
  assert.deepEqual(calls, ["reverse tcp:4321 tcp:4321", "forward tcp:0 localabstract:chrome_devtools_remote",
    "forward --remove tcp:1", "reverse --remove tcp:4321"]);
});
