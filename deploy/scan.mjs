// Reads every file of the deploy folder as bytes and reports `<file>: <rule>` for each private string it finds.
// A .gz file (or the joined parts of a split one, `<name>.gz.part01` ...) is also gunzipped and its content scanned.
// The private words come from a local file, one per line (# starts a comment): ~/.config/wasmvoice/private-words,
// or WASMVOICE_PRIVATE_WORDS, or --words. The file is never in the repo.
//   node deploy/scan.mjs [--env <file>] [--words <file>] [--require-env] [dir]      exit 1 on any finding, 2 on a missing file
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, relative, resolve } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import { UPSTREAM_ARCHIVE } from "./source-archives.mjs";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Gunzipped content is scanned in windows; each window starts with the last OVERLAP bytes of the one before.
const OVERLAP = 4096;
const MAC_PATH = "a Mac path (/Users/)";
// The account names of the Mac paths that are inside the upstream sources themselves (other people's machines, in
// audio.cpp's tests and docs and in FFmpeg's test references). Only inside an upstream archive, a /Users/<account>
// path with one of these accounts is not a finding; any other account still is.
const UPSTREAM_MAC_ACCOUNTS = ["adityasharma", "david", "john", "mark"];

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

/** @param {string} dir @returns {{ files: string[], links: string[] }} the files below `dir`, and its symlinks (not followed) */
function filesBelow(dir) {
  const found = { files: [], links: [] };
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isSymbolicLink()) found.links.push(path);
    else if (e.isDirectory()) { const below = filesBelow(path); found.files.push(...below.files); found.links.push(...below.links); }
    else found.files.push(path);
  }
  return found;
}

/** @returns {string} the owner's email from git (asked in the repo), or "" */
function gitEmail() {
  try { return execFileSync("git", ["config", "user.email"], { cwd: REPO, encoding: "utf8" }).trim(); } catch { return ""; }
}

/** @typedef {{ name: string, private: boolean, test: (text: string) => boolean }} Rule */

const defaultWordsFile = () => process.env.WASMVOICE_PRIVATE_WORDS || join(homedir(), ".config/wasmvoice/private-words");

/** @param {string | null} wordsFile @returns {string[]} the words of the file, none if it is missing */
function readWords(wordsFile) {
  if (!wordsFile || !existsSync(wordsFile)) return [];
  return readFileSync(wordsFile, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

/** @param {string | null} envFile @param {string | null} wordsFile @returns {Rule[]} */
function rulesFor(envFile, wordsFile) {
  /** @type {Rule[]} */
  const rules = [];
  if (envFile && existsSync(envFile)) {
    // The env file and the scanned files are both read as latin1, so a value's bytes compare as they are.
    for (const [name, value] of parseEnv(readFileSync(envFile, "latin1")))
      rules.push({ name: `the value of ${name}`, private: true, test: (t) => t.includes(value) });
  }
  const re = (name, regex, isPrivate) => rules.push({ name, private: isPrivate, test: (t) => regex.test(t) });
  re(MAC_PATH, /\/Users\//, true);
  const user = userInfo().username;
  if (user) re("the macOS user name", new RegExp(`\\b${escape(user)}\\b`), true);
  const email = gitEmail();
  if (email) re("the owner's email", new RegExp(escape(email), "i"), true);
  re(".superpowers", /\.superpowers/, false);
  re("Ruling", /Ruling: /i, false);
  re("a ruling number", /\bP[0-9]+b?-R[0-9]+\b/, false);
  re("subagent", /subagent/i, false);
  for (const word of readWords(wordsFile)) re(`the name ${word}`, new RegExp(`\\b${escape(word)}\\b`, "i"), false);
  return rules;
}

/**
 * The rules for one file. The upstream source archives under /source/ hold other people's code, so the word rules
 * (ledger words, project names) skip them; the private rules still run on their bytes and their gunzipped content,
 * and a Mac path in their content is a finding unless its account is one of UPSTREAM_MAC_ACCOUNTS.
 * @param {Rule[]} rules @param {string} rel @param {boolean} content
 */
function rulesForFile(rules, rel, content) {
  if (!UPSTREAM_ARCHIVE.test(rel)) return rules;
  return rules.filter((r) => r.private).map((r) => !content || r.name !== MAC_PATH ? r : {
    ...r,
    // The account must end inside the window (a / or a space after it), so a path cut at the window's end waits for the next window.
    test: (t) => [...t.matchAll(/\/Users\/([^/\s"'<>\\]*)(?=[/\s"'<>\\])/g)].some((m) => !UPSTREAM_MAC_ACCOUNTS.includes(m[1])),
  });
}

/** Gunzips `stream` and returns the names of the rules that match its content. */
async function scanGunzipped(stream, rules) {
  const hits = new Set();
  let tail = "";
  const check = (text) => { for (const r of rules) if (!hits.has(r.name) && r.test(text)) hits.add(r.name); };
  for await (const chunk of stream.pipe(createGunzip({ chunkSize: 1 << 20 }))) {
    const text = tail + chunk.toString("latin1");
    check(text);
    tail = text.slice(-OVERLAP);
  }
  check(tail + "\n");
  return hits;
}

/**
 * @param {{ dir: string, envFile: string | null, wordsFile?: string | null, requireEnv?: boolean }} options
 * @returns {Promise<string[]>} lines `<file>: <rule>`
 */
export async function scan({ dir, envFile, wordsFile = defaultWordsFile(), requireEnv = false }) {
  if (requireEnv && !(envFile && existsSync(envFile) && parseEnv(readFileSync(envFile, "latin1")).size > 0))
    return ["env file missing or empty: the scan cannot check for its values"];
  if (requireEnv && !gitEmail()) return ["git user.email is missing or empty: the scan cannot check for the owner's email"];
  if (requireEnv && !(wordsFile && existsSync(wordsFile)))
    return ["words file missing: the scan cannot check for the private words"];
  const rules = rulesFor(envFile, wordsFile);
  const findings = [];
  const gunzipped = async (rel, stream, how) => {
    try {
      for (const name of await scanGunzipped(stream, rulesForFile(rules, rel, true))) findings.push(`${rel} (${how}): ${name}`);
    } catch (e) {
      findings.push(`${rel}: cannot gunzip (${e.code ?? e.message})`);
    }
  };

  /** @type {Map<string, { n: number, file: string }[]>} a split .gz (its name without .partNN) -> its parts */
  const split = new Map();
  const { files, links } = filesBelow(dir);
  // The deploy folder takes no symlink: its target is not what the scan or the size check reads.
  for (const link of links) findings.push(`${relative(dir, link)}: a symlink`);
  for (const file of files) {
    const rel = relative(dir, file);
    const bytes = readFileSync(file);
    const text = bytes.toString("latin1");
    for (const rule of rulesForFile(rules, rel, false)) if (rule.test(text)) findings.push(`${rel}: ${rule.name}`);
    const part = /^(.*\.gz)\.part(\d+)$/.exec(rel);
    if (part) split.set(part[1], [...(split.get(part[1]) ?? []), { n: Number(part[2]), file }]);
    else if (rel.endsWith(".gz")) await gunzipped(rel, Readable.from([bytes]), "gunzipped");
  }
  for (const [rel, parts] of split) {
    const files = parts.sort((a, b) => a.n - b.n).map((p) => p.file);
    await gunzipped(rel, Readable.from((function* () { for (const f of files) yield readFileSync(f); })()), "parts joined, gunzipped");
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let envFile = process.env.WASMVOICE_CF_ENV || join(homedir(), ".config/wasmvoice/cloudflare.env");
  let wordsFile = defaultWordsFile();
  let requireEnv = false;
  let dir = join(REPO, ".deploy/site");
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--env") envFile = resolve(args[++i] ?? "");
    else if (args[i] === "--words") wordsFile = resolve(args[++i] ?? "");
    else if (args[i] === "--require-env") requireEnv = true;
    else dir = resolve(args[i]);
  }
  if (!existsSync(dir)) { console.error(`${dir} does not exist; run node deploy/stage-site.mjs test|live first`); process.exit(2); }
  if (requireEnv && !existsSync(wordsFile)) { console.error("words file missing: the scan cannot check for the private words"); process.exit(2); }
  if (!existsSync(wordsFile)) console.error("no words file; the private words are not scanned for");
  if (!existsSync(envFile)) console.error("no env file; its values are not scanned for");
  if (!gitEmail()) console.error("git has no user.email; the email is not scanned for");
  const findings = await scan({ dir, envFile, wordsFile, requireEnv });
  for (const line of findings) console.log(line);
  console.log(findings.length ? `${findings.length} finding(s)` : "scan clean");
  process.exit(findings.length ? 1 : 0);
}
