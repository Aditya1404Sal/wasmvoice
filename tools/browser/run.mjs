// Runs the browser checks (tests/browser/*.check.mjs) in the installed Google Chrome over CDP.
// It serves site/ on a free port of its own, and every Chrome gets a throwaway profile.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "../serve.mjs";
import { launchChrome, connectPhone, withTimeout } from "./cdp.mjs";
import { audioFacts } from "./audio-check.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SITE_DIR = join(REPO, "site");
const CHECK_DIR = join(REPO, "tests", "browser");
const REPORT_DIR = join(REPO, ".browser-report");
export const MIRROR_DIR = join(homedir(), "Desktop", "audiobook-spike", "models");
const MIRROR_KEY = "wasmvoice.mirror";
// The owner's own site server; the runner never uses it.
const OWNER_PORT = 8590;
const CHECK_TIMEOUT_MS = 20 * 60_000;

export const USAGE = `Usage: node tools/browser/run.mjs [--only <name>] [--real-download] [--headed] [--phone] [--epub <path>]

  --only <name>    Run one file (its stem, for example stage-1), one part of a file (its module, for example
                   stage-7-decode) or the checks whose name contains <name>.
                   A check may rely on what earlier checks of its file left behind (a stored model,
                   an item on the shelf), so --only with a check name is meant for self-contained checks.
  --real-download  Download the models from Hugging Face instead of the local copy in
                   ~/Desktop/audiobook-spike/models.
  --headed         Use a Chrome window placed off-screen instead of headless Chrome.
  --phone          Run the checks marked phone: true in Chrome on the Android phone (USB debugging on).
  --epub <path>    A book file for the checks that need one.`;

/** check.needs -> the option that it needs */
const NEEDS = { "real-download": "realDownload", phone: "phone", epub: "epub" };

/**
 * @param {string[]} argv
 * @returns {{ only: string | null, realDownload: boolean, headed: boolean, phone: boolean, epub: string | null }}
 */
export function parseRunArgs(argv) {
  const options = { only: null, realDownload: false, headed: false, phone: false, epub: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value\n\n${USAGE}`);
      return next;
    };
    if (arg === "--only") options.only = value();
    else if (arg === "--epub") options.epub = value();
    else if (arg === "--real-download") options.realDownload = true;
    else if (arg === "--headed") options.headed = true;
    else if (arg === "--phone") options.phone = true;
    else throw new Error(`unknown option ${arg}\n\n${USAGE}`);
  }
  return options;
}

/**
 * @param {string} file for example "stage-1.check.mjs"
 * @param {string} checkName
 * @param {string | null} only the file stem, a check's part, or a part of a check name
 * @param {string} [part] the module of the file that the check comes from, for example "stage-7-decode"
 */
export function matchesOnly(file, checkName, only, part) {
  if (only === null) return true;
  return basename(file, ".check.mjs") === only || part === only || checkName.toLowerCase().includes(only.toLowerCase());
}

const WEBGPU_PROBE = `(async () => {
  const adapter = navigator.gpu ? await navigator.gpu.requestAdapter() : null;
  return { adapter: !!adapter, f16: !!adapter?.features.has("shader-f16") };
})()`;

const yesNo = (value) => (value ? "yes" : "no");
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** @returns {string} YYYYMMDD-HHMMSS in local time */
function stamp(date = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-` +
    `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/**
 * The time a check may take: its own `timeout` (milliseconds) when it sets one, else the runner's safety limit.
 * @param {{ timeout?: number }} check
 * @returns {number}
 */
export function checkTimeout(check) {
  return Number.isFinite(check.timeout) && check.timeout > 0 ? check.timeout : CHECK_TIMEOUT_MS;
}

/**
 * Why a check does not run: its own `skip` reason (for example an env variable that it needs), or the option that its
 * `needs` names. Null when it runs.
 * @param {{ skip?: string | null, needs?: string }} check
 * @returns {string | null}
 */
export function skipReason(check, options) {
  if (check.skip) return check.skip;
  if (check.needs && !options[NEEDS[check.needs]]) return `needs --${check.needs}`;
  return null;
}

/** @returns {Promise<{ file: string, stem: string, all: any[], checks: any[] }[]>} the selected checks of each file */
async function loadChecks(options) {
  const files = (await readdir(CHECK_DIR)).filter((f) => f.endsWith(".check.mjs")).sort();
  const plan = [];
  for (const file of files) {
    const { checks: all } = await import(pathToFileURL(join(CHECK_DIR, file)).href);
    const checks = all.filter((c) => matchesOnly(file, c.name, options.only, c.part) && (!options.phone || c.phone));
    if (checks.length) plan.push({ file, stem: basename(file, ".check.mjs"), all, checks });
  }
  return plan;
}

async function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseRunArgs(argv);
  if (!options.realDownload && !existsSync(MIRROR_DIR)) {
    console.log(`the local model copy is missing at ${MIRROR_DIR} (or use --real-download)`);
    return 1;
  }
  if (options.epub && !existsSync(options.epub)) {
    console.log(`no file at ${options.epub}`);
    return 1;
  }
  const plan = await loadChecks(options);
  if (plan.length === 0) {
    console.log(`no check matches${options.only ? ` --only ${JSON.stringify(options.only)}` : ""}${options.phone ? " with phone: true" : ""}`);
    return 1;
  }

  /** @type {Set<() => Promise<void>>} what must be closed, also after an error or Ctrl-C */
  const open = new Set();
  // The newest first: a Chrome before its temporary folder, the server last.
  const closeAll = async () => {
    for (const close of [...open].reverse()) {
      await close().catch((e) => console.error(e));
      open.delete(close);
    }
  };
  // Ctrl-C, or an error that no check awaited (for example a missing `await`), still closes everything.
  let ending = false;
  const endNow = (code, message) => {
    ending = true;
    console.log(message);
    closeAll().finally(() => process.exit(code));
  };
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
    // A second signal while closing exits at once; launchChrome's exit hook still ends Chrome.
    process.on(signal, () => (ending ? process.exit(code) : endNow(code, `\n${signal}: closing Chrome and the server`)));
  }
  for (const event of ["unhandledRejection", "uncaughtException"]) {
    // Later errors while closing (calls on a closed Chrome) change nothing.
    process.on(event, (error) => ending || endNow(1, `\nan error that no check awaited (${event}):\n${error?.stack ?? error}\nclosing Chrome and the server`));
  }

  const server = createServer({ root: SITE_DIR, mirrorDir: options.realDownload ? undefined : MIRROR_DIR });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  open.add(() => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  try {
    const port = server.address().port;
    if (port === OWNER_PORT) throw new Error(`the system gave port ${OWNER_PORT}, the owner's site server port`);
    const site = options.phone ? `http://localhost:${port}/` : `http://127.0.0.1:${port}/`;
    // Made at the first file written into it, so a run that ends early leaves no empty folder.
    const reportDir = join(REPORT_DIR, stamp());
    const makeReportDir = () => mkdir(reportDir, { recursive: true });

    /** @type {string[]} the lines of summary.txt */
    const summary = [];
    const say = (line) => { console.log(line); summary.push(line); };

    /** @param {"headless" | "headed-offscreen" | "phone"} mode */
    async function openBrowser(mode) {
      const browser = mode === "phone" ? await connectPhone({ sitePort: port }) : await launchChrome({ headless: mode === "headless" });
      const close = () => browser.close();
      open.add(close);
      return { browser, close: async () => { await close(); open.delete(close); } };
    }

    // WebGPU first: the checks need an adapter with shader-f16.
    const modes = options.phone ? ["phone"] : options.headed ? ["headed-offscreen"] : ["headless", "headed-offscreen"];
    let gpu = null;
    for (const mode of modes) {
      let opened;
      try {
        opened = await openBrowser(mode);
      } catch (e) {
        if (mode !== "phone") throw e;
        say("no phone: connect it with USB debugging on");
        console.log(`  (${String(e?.message ?? e).split("\n")[0]})`);
        return 1;
      }
      try {
        const page = await opened.browser.newPage();
        await page.goto(site);
        gpu = { mode, chrome: opened.browser.version, ...(await page.eval(WEBGPU_PROBE)) };
      } finally {
        await opened.close();
      }
      if (gpu.adapter && gpu.f16) break;
    }
    const report = { chrome: gpu.chrome, mode: gpu.mode, site, mirror: options.realDownload ? null : MIRROR_DIR, files: [] };
    const writeReport = async () => {
      await makeReportDir();
      await writeFile(join(reportDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
      await writeFile(join(reportDir, "summary.txt"), summary.join("\n") + "\n");
    };
    if (!(gpu.adapter && gpu.f16)) {
      say(gpu.adapter ? `webgpu: adapter yes, shader-f16 no (mode ${gpu.mode})` : "webgpu: no adapter in this Chrome");
      await writeReport();
      return 1;
    }
    say(`webgpu: adapter ${yesNo(gpu.adapter)}, shader-f16 ${yesNo(gpu.f16)} (mode ${gpu.mode})`);

    const counts = { PASS: 0, FAIL: 0, SKIP: 0, "NOT RUN": 0 };
    for (const { file, stem, all, checks } of plan) {
      const fileReport = { file, checks: [] };
      report.files.push(fileReport);
      const tmp = await mkdtemp(join(tmpdir(), `wasmvoice-check-${stem}-`));
      const removeTmp = () => rm(tmp, { recursive: true, force: true });
      open.add(removeTmp);
      /** @type {{ browser: any, close: () => Promise<void> } | null} */
      let opened = null;
      let page = null;
      let stopped = false;
      // The report is written after every check, so a run that stops early still leaves one.
      const result = async (entry, line, extra = []) => {
        counts[entry.status]++;
        fileReport.checks.push(entry);
        say(line);
        for (const l of extra) say(l);
        await writeReport();
      };
      try {
        for (const check of checks) {
          const label = `${stem} / ${check.name}`;
          if (stopped) {
            await result({ name: check.name, status: "NOT RUN", ms: 0, reason: "an earlier check of this file failed" }, `NOT RUN  ${label}`);
            continue;
          }
          const reason = skipReason(check, options);
          if (reason) {
            await result({ name: check.name, status: "SKIP", ms: 0, reason }, `SKIP  ${label}  (${reason})`);
            continue;
          }
          const started = performance.now();
          /** @type {string[]} */
          const log = [];
          try {
            if (!opened) {
              // A fresh Chrome and one page for each file, at its first check that runs.
              opened = await openBrowser(gpu.mode);
              page = await opened.browser.newPage();
              await page.goto(site);
              await page.eval(options.realDownload ? `localStorage.removeItem("${MIRROR_KEY}")` : `localStorage.setItem("${MIRROR_KEY}", "1")`);
              if (gpu.mode !== "phone") {
                const downloadPath = join(tmp, "downloads");
                await mkdir(downloadPath, { recursive: true });
                await opened.browser.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath, eventsEnabled: true });
              }
            }
            const ctx = {
              page, browser: opened.browser, site, options, tmp, assert, audioFacts, reportDir,
              log: (message) => { log.push(String(message)); console.log(`      · ${message}`); },
            };
            const limit = checkTimeout(check);
            await withTimeout(check.run(ctx), limit, `the check "${check.name}" did not end within ${limit / 60_000} min`);
            const ms = Math.round(performance.now() - started);
            await result({ name: check.name, status: "PASS", ms, ...(log.length ? { log } : {}) }, `PASS  ${label}  (${seconds(ms)})`);
          } catch (e) {
            const ms = Math.round(performance.now() - started);
            stopped = true;
            const entry = { name: check.name, status: "FAIL", ms, error: String(e?.stack ?? e), ...(log.length ? { log } : {}) };
            const extra = String(e?.message ?? e).split("\n").slice(0, 12).map((l) => `      ${l}`);
            if (page) {
              const shot = join(reportDir, `${stem}-${all.indexOf(check) + 1}.png`);
              try {
                await makeReportDir();
                await page.screenshot(shot);
                entry.screenshot = relative(REPO, shot);
                extra.push(`      screenshot: ${entry.screenshot}`);
              } catch { /* the page may be gone */ }
              entry.text = await page.visibleText().catch((err) => `(no text: ${err.message})`);
              entry.console = [...page.console];
            }
            await result(entry, `FAIL  ${label}  (${seconds(ms)})`, extra);
          }
        }
      } finally {
        await opened?.close();
        await removeTmp();
        open.delete(removeTmp);
      }
    }

    say("");
    say(`browser checks: ${counts.PASS} passed, ${counts.FAIL} failed, ${counts.SKIP} skipped` +
      (counts["NOT RUN"] ? `, ${counts["NOT RUN"]} not run` : ""));
    say(`report: ${relative(REPO, reportDir)}/`);
    await writeReport();
    return counts.FAIL || counts["NOT RUN"] ? 1 : 0;
  } finally {
    await closeAll();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e?.stack ?? e);
      process.exit(1);
    },
  );
}
