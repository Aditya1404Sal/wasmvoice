// Reads every file of the deploy folder as bytes and reports `<file>: <rule>` for each private string it finds.
//   node deploy/scan.mjs [--env <file>] [dir]      exit 1 on any finding
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** @param {string} text @returns {Map<string, string>} name -> non-empty value */
export function parseEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const value = m[2].replace(/^(["'])(.*)\1$/, "$2");
    if (value) values.set(m[1], value);
  }
  return values;
}

/** @param {string} dir @returns {string[]} */
function filesBelow(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesBelow(join(dir, e.name)) : [join(dir, e.name)]);
}

/** @returns {string} the owner's email from git, or "" */
function gitEmail() {
  try { return execFileSync("git", ["config", "user.email"], { encoding: "utf8" }).trim(); } catch { return ""; }
}

/**
 * @param {{ dir: string, envFile: string | null, requireEnv?: boolean }} options
 * @returns {string[]} lines `<file>: <rule>`
 */
export function scan({ dir, envFile, requireEnv = false }) {
  /** @type {{ name: string, test: (text: string) => boolean }[]} */
  const rules = [];
  if (requireEnv && !(envFile && existsSync(envFile) && parseEnv(readFileSync(envFile, "latin1")).size > 0))
    return ["env file missing or empty: the scan cannot check for its values"];
  if (envFile && existsSync(envFile)) {
    for (const [name, value] of parseEnv(readFileSync(envFile, "latin1")))
      rules.push({ name: `the value of ${name}`, test: (t) => t.includes(Buffer.from(value, "utf8").toString("latin1")) });
  }
  const re = (name, regex) => rules.push({ name, test: (t) => regex.test(t) });
  re("a Mac path (/Users/)", /\/Users\//);
  const user = userInfo().username;
  if (user) re("the macOS user name", new RegExp(`\\b${escape(user)}\\b`));
  const email = gitEmail();
  if (email) re("the owner's email", new RegExp(escape(email), "i"));
  re(".superpowers", /\.superpowers/);
  re("Ruling", /Ruling: /i);
  re("a ruling number", /\bP[0-9]+b?-R[0-9]+\b/);
  re("subagent", /subagent/i);
  for (const word of ["Betty", "Golem", "wasmCloud"]) re(`the name ${word}`, new RegExp(`\\b${word}\\b`, "i"));

  const findings = [];
  for (const file of filesBelow(dir)) {
    const text = readFileSync(file).toString("latin1");
    for (const rule of rules) if (rule.test(text)) findings.push(`${relative(dir, file)}: ${rule.name}`);
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let envFile = process.env.WASMVOICE_CF_ENV || join(homedir(), ".config/wasmvoice/cloudflare.env");
  let requireEnv = false;
  let dir = join(REPO, ".deploy/site");
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--env") envFile = resolve(args[++i] ?? "");
    else if (args[i] === "--require-env") requireEnv = true;
    else dir = resolve(args[i]);
  }
  if (!existsSync(dir)) { console.error(`${dir} does not exist; run node deploy/stage-site.mjs first`); process.exit(2); }
  if (!existsSync(envFile)) console.error("no env file; its values are not scanned for");
  const findings = scan({ dir, envFile, requireEnv });
  for (const line of findings) console.log(line);
  console.log(findings.length ? `${findings.length} finding(s)` : "scan clean");
  process.exit(findings.length ? 1 : 0);
}
