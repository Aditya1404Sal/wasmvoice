// A small Chrome DevTools Protocol client on Node built-ins: starts the installed Chrome with a
// throwaway profile (or connects to Chrome on an Android phone) and drives pages over one WebSocket.
import { spawn, execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ADB = join(homedir(), "Library/Android/sdk/platform-tools/adb");
const START_TIMEOUT_MS = 30_000;
const LOAD_TIMEOUT_MS = 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {string} text @returns {{ port: number, path: string }} */
export function parseDevToolsActivePort(text) {
  const [port, path] = text.split("\n").map((line) => line.trim());
  return { port: Number(port), path };
}

/** @param {{ headless: boolean, profileDir: string }} options @returns {string[]} */
export function chromeArgs({ headless, profileDir }) {
  return [
    ...(headless ? ["--headless=new"] : ["--window-position=-2400,0", "--window-size=1280,900"]),
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "about:blank",
  ];
}

/** Rejects with `message` when `promise` has not settled after `ms`. */
export function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * One WebSocket to the browser; page sessions share it, addressed by sessionId (flatten mode).
 * Exported for the unit tests, which drive it over a fake socket.
 */
export class Connection {
  /** @param {WebSocket} ws */
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    /** @type {Map<number, { resolve: Function, reject: Function, method: string, sessionId?: string }>} */
    this.pending = new Map();
    /** @type {Map<string, Set<Function>>} key: `${sessionId}|${method}`, "" for the browser */
    this.handlers = new Map();
    this.closed = false;
    /** @type {Error | null} */
    this.closeError = null;
    /** @type {Map<string, Error>} sessions whose page crashed or went away */
    this.endedSessions = new Map();
    /** @type {Map<string, Set<(error: Error) => void>>} */
    this.endWatchers = new Map();
    ws.addEventListener("message", (event) => this.receive(JSON.parse(String(event.data))));
    ws.addEventListener("close", () => this.fail(new Error("the connection to Chrome closed")));
    ws.addEventListener("error", () => this.fail(new Error("the connection to Chrome failed")));
  }

  /** @param {string} url @returns {Promise<Connection>} */
  static open(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolve(new Connection(ws)), { once: true });
      ws.addEventListener("error", () => reject(new Error(`could not connect to ${url}`)), { once: true });
    });
  }

  fail(error) {
    this.closed = true;
    this.closeError ??= error;
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
    for (const watchers of this.endWatchers.values()) for (const watch of watchers) watch(error);
    this.endWatchers.clear();
  }

  /** Rejects the pending and all later calls of `sessionId` with `error`, and tells its watchers. */
  endSession(sessionId, error) {
    if (this.endedSessions.has(sessionId)) return;
    this.endedSessions.set(sessionId, error);
    for (const [id, call] of this.pending) {
      if (call.sessionId === sessionId) {
        this.pending.delete(id);
        call.reject(error);
      }
    }
    for (const watch of this.endWatchers.get(sessionId) ?? []) watch(error);
    this.endWatchers.delete(sessionId);
  }

  /** @returns {Error | null} why calls on `sessionId` can no longer work */
  endError(sessionId) {
    if (this.closed) return this.closeError ?? new Error("the connection to Chrome is closed");
    return this.endedSessions.get(sessionId) ?? null;
  }

  /** Calls `watch(error)` once, when `sessionId` ends or the connection closes. */
  onEnd(sessionId, watch) {
    const error = this.endError(sessionId);
    if (error) return void queueMicrotask(() => watch(error));
    if (!this.endWatchers.has(sessionId)) this.endWatchers.set(sessionId, new Set());
    this.endWatchers.get(sessionId).add(watch);
  }

  receive(message) {
    if (message.method === "Inspector.targetCrashed" && message.sessionId) {
      this.endSession(message.sessionId, new Error("the page crashed"));
    } else if (message.method === "Target.detachedFromTarget" && message.params?.sessionId) {
      this.endSession(message.params.sessionId, new Error("the page went away (its tab closed or its process ended)"));
    }
    if (message.id !== undefined) {
      const call = this.pending.get(message.id);
      if (!call) return;
      this.pending.delete(message.id);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}${message.error.data ? ` (${message.error.data})` : ""}`));
      else call.resolve(message.result);
      return;
    }
    for (const handler of this.handlers.get(`${message.sessionId ?? ""}|${message.method}`) ?? []) {
      try { handler(message.params); } catch (e) { console.error(e); }
    }
  }

  /**
   * @param {string} method @param {object} [params] @param {string} [sessionId]
   * @param {{ timeout?: number, message?: string }} [options] past `timeout` ms the call rejects and its answer is ignored
   */
  send(method, params = {}, sessionId, { timeout, message = `${method} got no answer` } = {}) {
    const ended = this.endError(sessionId ?? "");
    if (ended) return Promise.reject(new Error(`${method}: ${ended.message}`));
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    const answer = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method, sessionId }));
    if (timeout === undefined) return answer;
    return withTimeout(answer, timeout, message).catch((e) => {
      this.pending.delete(id);
      throw e;
    });
  }

  /** @returns {() => void} removes the handler */
  on(method, handler, sessionId = "") {
    const key = `${sessionId}|${method}`;
    if (!this.handlers.has(key)) this.handlers.set(key, new Set());
    this.handlers.get(key).add(handler);
    return () => this.handlers.get(key)?.delete(handler);
  }

  /** Resolves with the params of the next `method` event that `filter` accepts. */
  once(method, sessionId = "", filter = () => true) {
    return new Promise((resolve) => {
      const off = this.on(method, (params) => {
        if (!filter(params)) return;
        off();
        resolve(params);
      }, sessionId);
    });
  }

  close() {
    this.closed = true;
    try { this.ws.close(); } catch { /* already closed */ }
  }
}

/** @param {any} details Runtime exceptionDetails @returns {string} */
function exceptionText(details) {
  return details.exception?.description ?? details.exception?.value ?? details.text ?? "an exception";
}

/** @param {any} arg a Runtime.RemoteObject */
const argText = (arg) => (arg.value !== undefined ? String(arg.value) : arg.description ?? arg.type);

/**
 * @typedef {{ send: (method: string, params?: object) => Promise<any>, on: (event: string, handler: Function) => () => void,
 *   goto: (url: string) => Promise<void>, reload: () => Promise<void>, eval: (expression: string) => Promise<any>,
 *   waitFor: (expression: string, options?: { timeout?: number, interval?: number, what?: string }) => Promise<any>,
 *   click: (selector: string) => Promise<void>, fill: (selector: string, value: string) => Promise<void>,
 *   choose: (selector: string, value: string) => Promise<void>, text: (selector: string) => Promise<string>,
 *   setFiles: (selector: string, paths: string[]) => Promise<void>,
 *   download: (action: () => Promise<any>, options?: { timeout?: number }) => Promise<{ path: string, name: string }>,
 *   screenshot: (path: string) => Promise<void>, visibleText: () => Promise<string>,
 *   console: string[], dialogs: string[] }} Page
 * @typedef {{ mode: "headless" | "headed-offscreen" | "phone", version: string, newPage: () => Promise<Page>,
 *   send: (method: string, params?: object) => Promise<any>, on: (event: string, handler: Function) => () => void,
 *   close: () => Promise<void> }} Browser
 */

/**
 * @param {Connection} conn
 * @param {string} sessionId
 * @param {{ downloadPath: () => string | null }} browserState
 * @returns {Promise<Page>}
 */
export async function attachPage(conn, sessionId, browserState) {
  const send = (method, params, options) => conn.send(method, params, sessionId, options);
  const on = (event, handler) => conn.on(event, handler, sessionId);
  /** @type {string[]} */
  const consoleLines = [];
  /** @type {string[]} */
  const dialogs = [];
  // Rejects when the page crashes or goes away, or the connection closes; waits on events race it.
  /** @type {Promise<never>} */
  const gone = new Promise((_, reject) => conn.onEnd(sessionId, reject));
  gone.catch(() => {});

  on("Runtime.consoleAPICalled", ({ type, args }) => {
    if (type === "error") consoleLines.push(args.map(argText).join(" "));
  });
  on("Runtime.exceptionThrown", ({ exceptionDetails }) => consoleLines.push(exceptionText(exceptionDetails)));
  on("Log.entryAdded", ({ entry }) => {
    if (entry.level === "error") consoleLines.push(entry.url ? `${entry.text} (${entry.url})` : entry.text);
  });
  on("Page.javascriptDialogOpening", ({ message }) => {
    dialogs.push(message);
    send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
  });
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Log.enable")]);

  /** @param {{ timeout?: number, message?: string }} [options] */
  async function evaluate(expression, options) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, options);
    if (exceptionDetails) throw new Error(`in the page: ${exceptionText(exceptionDetails)}`);
    return result.value;
  }

  async function load(start) {
    const loaded = conn.once("Page.loadEventFired", sessionId);
    const answer = await start();
    if (answer?.errorText) throw new Error(`the page did not load: ${answer.errorText}`);
    await withTimeout(Promise.race([loaded, gone]), LOAD_TIMEOUT_MS, "the page did not finish loading");
  }

  const q = (selector) => `document.querySelector(${JSON.stringify(selector)})`;

  /** @type {Page} */
  const page = {
    send,
    on,
    console: consoleLines,
    dialogs,

    goto: (url) => load(() => send("Page.navigate", { url })),
    reload: () => load(() => send("Page.reload", {})),
    eval: (expression) => evaluate(expression),

    async waitFor(expression, { timeout = 60_000, interval = 200, what = expression } = {}) {
      const deadline = Date.now() + timeout;
      let lastError = null;
      for (;;) {
        try {
          // A hung page may not answer at all: the deadline holds during the call too, but a call made just
          // before it still gets up to 2 s, so a slow answer is not reported as a hung page.
          const answerMs = Math.max(deadline - Date.now(), Math.min(timeout, 2_000));
          const value = await evaluate(expression, { timeout: answerMs, message: "the page did not answer" });
          if (value) return value;
          lastError = null;
        } catch (e) {
          const ended = conn.endError(sessionId);
          if (ended) throw new Error(`waiting for ${what}: ${ended.message}`);
          lastError = e; // the page may be between two documents
        }
        const left = deadline - Date.now();
        if (left <= 0) {
          throw new Error(`waited ${timeout / 1000} s for ${what}${lastError ? ` (last error: ${lastError.message})` : ""}`);
        }
        await sleep(Math.min(interval, left));
      }
    },

    async click(selector) {
      const target = await evaluate(`(() => {
        const el = ${q(selector)};
        if (!el) return { error: "no element matches" };
        if (el.disabled) return { error: "the element is disabled" };
        el.scrollIntoView({ block: "center", inline: "center" });
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) return { error: "the element has zero size" };
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        // An ancestor hit means the element itself takes no click there (pointer-events, clipping).
        if (hit && !el.contains(hit)) return { error: "another element covers it: " + hit.outerHTML.slice(0, 120) };
        return { x, y };
      })()`);
      if (target.error) throw new Error(`click ${selector}: ${target.error}`);
      const mouse = { x: target.x, y: target.y, button: "left", clickCount: 1 };
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse });
    },

    async fill(selector, value) {
      await evaluate(`(() => {
        const el = ${q(selector)};
        if (!el) throw new Error("fill: no element matches " + ${JSON.stringify(selector)});
        el.focus();
        el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    },

    async choose(selector, value) {
      await evaluate(`(() => {
        const el = ${q(selector)};
        if (!el) throw new Error("choose: no element matches " + ${JSON.stringify(selector)});
        const value = ${JSON.stringify(value)};
        if (el.options && ![...el.options].some((o) => o.value === value)) throw new Error("choose: no option " + value);
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    },

    text: (selector) => evaluate(`(${q(selector)}?.textContent ?? "").trim()`),

    async setFiles(selector, paths) {
      const { result } = await send("Runtime.evaluate", { expression: q(selector) });
      if (!result.objectId) throw new Error(`setFiles ${selector}: no element matches`);
      await send("DOM.setFileInputFiles", { files: paths, objectId: result.objectId });
    },

    async download(action, { timeout = 120_000 } = {}) {
      const dir = browserState.downloadPath();
      if (!dir) throw new Error("download: call Browser.setDownloadBehavior with a downloadPath first");
      /** @type {Map<string, { state: string }>} */
      const finished = new Map();
      let notify = () => {};
      const offProgress = conn.on("Browser.downloadProgress", ({ guid, state }) => {
        if (state !== "inProgress") { finished.set(guid, { state }); notify(); }
      });
      const begun = conn.once("Browser.downloadWillBegin");
      try {
        await action();
        const { guid, suggestedFilename } = await withTimeout(Promise.race([begun, gone]), timeout, "the download did not start");
        const done = new Promise((resolve) => {
          notify = () => { if (finished.has(guid)) resolve(finished.get(guid)); };
          notify();
        });
        const { state } = await withTimeout(Promise.race([done, gone]), timeout, `the download of ${suggestedFilename} did not finish`);
        if (state !== "completed") throw new Error(`the download of ${suggestedFilename} was ${state}`);
        // "allowAndName" saves the file under its guid; keep the name for tools that look at the extension.
        const path = join(dir, `${guid}-${suggestedFilename}`);
        await rename(join(dir, guid), path);
        return { path, name: suggestedFilename };
      } finally {
        offProgress();
      }
    },

    async screenshot(path) {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(path, Buffer.from(data, "base64"));
    },

    visibleText: () => evaluate(`document.body?.innerText ?? ""`),
  };
  return page;
}

/**
 * @param {Connection} conn
 * @param {"headless" | "headed-offscreen" | "phone"} mode
 * @param {(targetIds: string[]) => Promise<void>} shutdown ends the browser side; gets the tabs that newPage opened
 * @returns {Promise<Browser>}
 */
async function makeBrowser(conn, mode, shutdown) {
  const { product } = await conn.send("Browser.getVersion");
  let downloadPath = null;
  let closing = null;
  /** @type {string[]} */
  const targetIds = [];
  return {
    mode,
    version: product,
    async send(method, params) {
      const result = await conn.send(method, params);
      if (method === "Browser.setDownloadBehavior") downloadPath = params?.downloadPath ?? null;
      return result;
    },
    on: (event, handler) => conn.on(event, handler),
    async newPage() {
      const { targetId } = await conn.send("Target.createTarget", { url: "about:blank" });
      targetIds.push(targetId);
      const { sessionId } = await conn.send("Target.attachToTarget", { targetId, flatten: true });
      return attachPage(conn, sessionId, { downloadPath: () => downloadPath });
    },
    close() {
      closing ??= shutdown(targetIds).finally(() => conn.close());
      return closing;
    },
  };
}

/**
 * Starts the installed Chrome with a new profile in the temporary folder.
 * @param {{ headless: boolean }} options
 * @returns {Promise<Browser>}
 */
export async function launchChrome({ headless }) {
  const profileDir = await mkdtemp(join(tmpdir(), "wasmvoice-chrome-"));
  const profileLeft = (e) => `the Chrome profile ${profileDir} could not be removed: ${e.message}`;
  const child = spawn(CHROME, chromeArgs({ headless, profileDir }), { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", (e) => { stderr += String(e); resolve(); });
  });
  let running = true;
  exited.then(() => { running = false; });

  // The last resort when Node ends without close(): only synchronous work runs in an "exit" handler.
  const onExit = () => {
    if (running) child.kill("SIGKILL");
    for (let attempt = 1; ; attempt++) {
      try {
        rmSync(profileDir, { recursive: true, force: true });
        return;
      } catch (e) {
        if (attempt === 5) return void console.error(profileLeft(e));
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); // Chrome may still be writing
      }
    }
  };
  process.on("exit", onExit);

  async function shutdown(conn) {
    if (running && conn && !conn.closed) {
      await withTimeout(conn.send("Browser.close"), 5000, "").catch(() => {});
      await withTimeout(exited, 5000, "").catch(() => {});
    }
    if (running) {
      child.kill("SIGKILL");
      await withTimeout(exited, 5000, "").catch(() => {});
    }
    // Chrome may still write into the profile for a moment after it ends.
    for (let attempt = 1; ; attempt++) {
      try {
        await rm(profileDir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 5) { console.error(profileLeft(e)); break; }
        await sleep(300);
      }
    }
    process.off("exit", onExit);
  }

  let conn = null;
  try {
    const deadline = Date.now() + START_TIMEOUT_MS;
    let active = null;
    while (!active) {
      if (!running) throw new Error(`Chrome ended at start:\n${stderr}`);
      if (Date.now() > deadline) throw new Error(`Chrome did not open its DevTools port:\n${stderr}`);
      try {
        const text = await readFile(join(profileDir, "DevToolsActivePort"), "utf8");
        if (text.includes("\n")) active = parseDevToolsActivePort(text);
      } catch { /* not written yet */ }
      if (!active) await sleep(100);
    }
    conn = await Connection.open(`ws://127.0.0.1:${active.port}${active.path}`);
    return await makeBrowser(conn, headless ? "headless" : "headed-offscreen", () => shutdown(conn));
  } catch (e) {
    await shutdown(conn);
    conn?.close();
    throw e;
  }
}

const runAdb = (args) => promisify(execFile)(ADB, args);

/**
 * Connects to Chrome on an Android phone over adb. It neither starts nor ends Chrome on the phone;
 * `close` closes only the tabs that newPage opened, and takes back both port mappings.
 * @param {{ sitePort: number, adb?: (args: string[]) => Promise<{ stdout: string }> }} options
 * @returns {Promise<Browser>}
 */
export async function connectPhone({ sitePort, adb = runAdb }) {
  await adb(["reverse", `tcp:${sitePort}`, `tcp:${sitePort}`]);
  let port = null;
  const undo = async () => {
    if (port !== null) await adb(["forward", "--remove", `tcp:${port}`]).catch(() => {});
    await adb(["reverse", "--remove", `tcp:${sitePort}`]).catch(() => {});
  };
  try {
    port = Number((await adb(["forward", "tcp:0", "localabstract:chrome_devtools_remote"])).stdout.trim());
    const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const path = new URL(info.webSocketDebuggerUrl).pathname;
    const conn = await Connection.open(`ws://127.0.0.1:${port}${path}`);
    return await makeBrowser(conn, "phone", async (targetIds) => {
      for (const targetId of targetIds) await conn.send("Target.closeTarget", { targetId }).catch(() => {});
      await undo();
    });
  } catch (e) {
    await undo();
    throw e;
  }
}
