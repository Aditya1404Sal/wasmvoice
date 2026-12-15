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
export const TARGETS = {
  test: { name: "wasmvoice-test", domain: "test.wasmvoice.com", config: join(DEPLOY_DIR, "wrangler.test.jsonc") },
  live: { name: "wasmvoice", domain: "wasmvoice.com", config: join(DEPLOY_DIR, "wrangler.live.jsonc") },
};
// The only keys a Worker config may have. Anything else (account_id, zone_id, env, main, vars, ...) changes where or
// what wrangler deploys, so the guard refuses it.
const CONFIG_KEYS = ["name", "compatibility_date", "assets", "workers_dev", "preview_urls", "routes"];
// Names of variables that point wrangler's requests at a proxy or change how it checks TLS certificates (any case).
const NETWORK_VARS = /^(https?_proxy|all_proxy|no_proxy|node_tls_reject_unauthorized|node_extra_ca_certs|node_use_system_ca|ssl_cert_file|ssl_cert_dir)$/i;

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

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hasOnlyKeys = (o, keys) => isObject(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));

/**
 * @param {string} text the config file
 * @param {{ name: string, domain: string }} target an entry of TARGETS
 * @returns {string[]} the reasons the config is not exactly the one for `target` (empty when fine)
 */
export function configProblems(text, target) {
  let c;
  try { c = parseJsonc(text); } catch (e) { return [e.message]; }
  if (!isObject(c)) return ["the config is not an object"];
  const problems = Object.keys(c).filter((k) => !CONFIG_KEYS.includes(k)).map((k) => `a key that is not allowed: ${k}`);
  if (c.name !== target.name) problems.push(`name is not ${target.name}`);
  if (typeof c.compatibility_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(c.compatibility_date)) problems.push("compatibility_date is not a date");
  if (!hasOnlyKeys(c.assets, ["directory"]) || c.assets.directory !== "../.deploy/site") problems.push('assets is not exactly { "directory": "../.deploy/site" }');
  if (c.workers_dev !== false) problems.push("workers_dev is not false");
  if (c.preview_urls !== false) problems.push("preview_urls is not false");
  const route = Array.isArray(c.routes) && c.routes.length === 1 ? c.routes[0] : null;
  if (!hasOnlyKeys(route, ["pattern", "custom_domain"]) || route.pattern !== target.domain || route.custom_domain !== true)
    problems.push(`routes is not exactly [{ "pattern": "${target.domain}", "custom_domain": true }]`);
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
  const { config } = TARGETS[target];
  const problems = configProblems(readFileSync(config, "utf8"), TARGETS[target]);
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
  const wrangler = process.env.WRANGLER_BIN || join(homedir(), "Desktop/android-unkernel/tools/wrangler/node_modules/.bin/wrangler");
  // A path must exist; a bare name is looked up on the PATH when wrangler starts.
  if (wrangler.includes("/") && !existsSync(wrangler)) { console.error(`wr.sh: no wrangler at ${wrangler}; set WRANGLER_BIN to the wrangler executable`); return 3; }

  if (verb === "deploy") {
    try { stageSite(target); } catch (e) { console.error(`wr.sh: staging failed: ${e.message}`); return 1; }
    const findings = await scan({ dir: join(DEPLOY_DIR, "../.deploy/site"), envFile, requireEnv: true });
    if (findings.length) {
      for (const f of findings) console.error(f);
      console.error("wr.sh: the scan found something; nothing was deployed");
      return 1;
    }
  }

  // A clean environment: nothing that changes wrangler's target or login, or where its requests (with the token) go
  // and which certificates it trusts, comes from the caller.
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLOUDFLARE_|CF_|WRANGLER_|NODE_OPTIONS$)/.test(k) || NETWORK_VARS.test(k)) continue;
    env[k] = v;
  }
  Object.assign(env, { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, WRANGLER_SEND_METRICS: "false" });
  const wranglerArgs = verb === "deploy" ? ["deploy", "--config", config] : ["versions", "list", "--config", config];

  // An empty working folder of its own: wrangler finds no .env or config there, and its debug log goes away with it.
  const work = mkdtempSync(join(tmpdir(), "wasmvoice-wrangler-"));
  env.WRANGLER_LOG_PATH = join(work, "logs");
  return new Promise((resolve) => {
    const done = (code) => { rmSync(work, { recursive: true, force: true }); resolve(code); };
    const child = spawn(wrangler, wranglerArgs, { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
    // Wrangler names its log file on a failure; that folder is removed below, so the line goes too.
    const dropLogLine = (s) => s.split(/(?<=\n)/).filter((l) => !/Logs were written to /.test(l)).join("");
    const out = redactor(secrets, (s) => process.stdout.write(dropLogLine(s)));
    const err = redactor(secrets, (s) => process.stderr.write(dropLogLine(s)));
    child.stdout.setEncoding("utf8").on("data", (d) => out.push(d));
    child.stderr.setEncoding("utf8").on("data", (d) => err.push(d));
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => child.kill(sig));
    child.on("error", (e) => { err.push(`wr.sh: could not start wrangler: ${e.code}\n`); err.end(); done(1); });
    child.on("close", (code, signal) => { out.end(); err.end(); done(code ?? (signal ? 128 + 9 : 1)); });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
