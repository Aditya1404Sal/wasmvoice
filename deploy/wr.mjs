// The closed wrapper around wrangler. Forms: `deploy test|live`, `versions test|live`; anything else exits 2.
// It builds wrangler's arguments itself, checks the Worker config, stages and scans before a deploy, runs wrangler
// with a clean environment, and replaces every Cloudflare env value in wrangler's output with its name.
//   WASMVOICE_CF_ENV: the env file (default ~/.config/wasmvoice/cloudflare.env). WRANGLER_BIN: the wrangler executable.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv, scan } from "./scan.mjs";
import { stageSite } from "./stage-site.mjs";

const DEPLOY_DIR = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(DEPLOY_DIR, "..");
const TARGETS = {
  test: { name: "wasmvoice-test", config: join(DEPLOY_DIR, "wrangler.test.jsonc") },
  live: { name: "wasmvoice", config: join(DEPLOY_DIR, "wrangler.live.jsonc") },
};

/** Parses JSONC (comments and trailing commas allowed) and throws on a duplicate key in any object. */
export function parseJsonc(text) {
  let i = 0;
  const fail = (m) => { throw new Error(`config: ${m} at ${i}`); };
  const skip = () => {
    for (;;) {
      while (/\s/.test(text[i] ?? "")) i++;
      if (text.startsWith("//", i)) { while (i < text.length && text[i] !== "\n") i++; }
      else if (text.startsWith("/*", i)) { const e = text.indexOf("*/", i + 2); if (e < 0) fail("unclosed comment"); i = e + 2; }
      else return;
    }
  };
  const string = () => {
    const start = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail("unclosed string");
    i++;
    return JSON.parse(text.slice(start, i));
  };
  const value = () => {
    skip();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = {};
      for (;;) {
        skip();
        if (text[i] === "}") { i++; return obj; }
        if (text[i] !== '"') fail("expected a key");
        const key = string();
        if (Object.hasOwn(obj, key)) fail(`duplicate key "${key}"`);
        skip();
        if (text[i++] !== ":") fail("expected :");
        obj[key] = value();
        skip();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") fail("expected , or }");
      }
    }
    if (c === "[") {
      i++;
      const arr = [];
      for (;;) {
        skip();
        if (text[i] === "]") { i++; return arr; }
        arr.push(value());
        skip();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") fail("expected , or ]");
      }
    }
    if (c === '"') return string();
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i));
    if (!m) fail("unexpected character");
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  const result = value();
  skip();
  if (i < text.length) fail("text after the value");
  return result;
}

/** @returns {string[]} the reasons the config is not the one for `workerName` (empty when fine) */
export function configProblems(text, workerName) {
  let c;
  try { c = parseJsonc(text); } catch (e) { return [e.message]; }
  const problems = [];
  if (c === null || typeof c !== "object" || Array.isArray(c)) return ["the config is not an object"];
  if (c.name !== workerName) problems.push(`name is not ${workerName}`);
  if ("env" in c) problems.push("an env block");
  if ("main" in c) problems.push("a main key");
  if (c.assets?.directory !== "../.deploy/site") problems.push('assets.directory is not "../.deploy/site"');
  return problems;
}

/** Replaces each secret by its label, line by line; the held-back part of a line waits for its end. */
export function redactor(secrets, write) {
  const ordered = [...secrets].sort((a, b) => b[1].length - a[1].length);
  const clean = (s) => ordered.reduce((out, [name, value]) => out.split(value).join(`<${name}>`), s);
  let held = "";
  return {
    push(chunk) {
      held += chunk;
      const cut = held.lastIndexOf("\n") + 1;
      if (cut) { write(clean(held.slice(0, cut))); held = held.slice(cut); }
    },
    end() { if (held) write(clean(held)); held = ""; },
  };
}

async function main(args) {
  const [verb, target, ...rest] = args;
  if (!["deploy", "versions"].includes(verb) || !Object.hasOwn(TARGETS, target) || rest.length) {
    console.error("usage: wr.sh deploy|versions test|live");
    return 2;
  }
  const { name, config } = TARGETS[target];
  const problems = configProblems(readFileSync(config, "utf8"), name);
  if (problems.length) { console.error(`wr.sh: refusing ${config.slice(DEPLOY_DIR.length)}: ${problems.join(", ")}`); return 2; }

  // Wrangler loads .env files from its working folder; none may exist where we or it could look.
  for (const dir of [DEPLOY_DIR, REPO]) {
    if (readdirSync(dir).some((f) => f.startsWith(".env"))) { console.error(`wr.sh: refusing: a .env file exists in ${dir}`); return 2; }
  }

  const envFile = process.env.WASMVOICE_CF_ENV || join(homedir(), ".config/wasmvoice/cloudflare.env");
  if (!existsSync(envFile)) { console.error("wr.sh: the Cloudflare env file is missing"); return 3; }
  const secrets = parseEnv(readFileSync(envFile, "utf8"));
  const token = secrets.get("CLOUDFLARE_API_TOKEN"), account = secrets.get("CLOUDFLARE_ACCOUNT_ID");
  if (!token || !account) { console.error("wr.sh: the env file has no CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID"); return 3; }

  if (verb === "deploy") {
    try { stageSite(); } catch (e) { console.error(`wr.sh: staging failed: ${e.message}`); return 1; }
    const findings = scan({ dir: join(DEPLOY_DIR, "../.deploy/site"), envFile, requireEnv: true });
    if (findings.length) {
      for (const f of findings) console.error(f);
      console.error("wr.sh: the scan found something; nothing was deployed");
      return 1;
    }
  }

  // A clean environment: nothing that changes wrangler's target or login comes from the caller.
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLOUDFLARE_|CF_|WRANGLER_|NODE_OPTIONS$)/.test(k)) continue;
    env[k] = v;
  }
  Object.assign(env, { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, WRANGLER_SEND_METRICS: "false" });
  const wrangler = process.env.WRANGLER_BIN || join(homedir(), "Desktop/android-unkernel/tools/wrangler/node_modules/.bin/wrangler");
  const wranglerArgs = verb === "deploy" ? ["deploy", "--config", config] : ["versions", "list", "--config", config];

  // An empty working folder of its own: wrangler finds no .env or config there, and its debug log goes away with it.
  const work = mkdtempSync(join(tmpdir(), "wasmvoice-wrangler-"));
  env.WRANGLER_LOG_PATH = join(work, "logs");
  return new Promise((resolve) => {
    const done = (code) => { rmSync(work, { recursive: true, force: true }); resolve(code); };
    const child = spawn(wrangler, wranglerArgs, { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
    const out = redactor(secrets, (s) => process.stdout.write(s));
    const err = redactor(secrets, (s) => process.stderr.write(s));
    child.stdout.setEncoding("utf8").on("data", (d) => out.push(d));
    child.stderr.setEncoding("utf8").on("data", (d) => err.push(d));
    for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
    child.on("error", (e) => { err.push(`wr.sh: could not start wrangler: ${e.code}\n`); err.end(); done(1); });
    child.on("close", (code, signal) => { out.end(); err.end(); done(code ?? (signal ? 128 + 9 : 1)); });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
