import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const TOOL = fileURLToPath(new URL("../tools/omnivoice-languages.mjs", import.meta.url));

/** Runs the tool on a made-up language_map.inc; answers its JSON. */
function tables(entries) {
  const dir = mkdtempSync(join(tmpdir(), "omnivoice-languages-"));
  try {
    const inc = join(dir, "language_map.inc");
    writeFileSync(inc, entries.map(([id, name]) => `    {"${id}", "${name}"},`).join("\n"));
    return JSON.parse(execFileSync(process.execPath, [TOOL, inc], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("an exact id wins over an id that only maps to the same tag, also when it comes later", () => {
  const { languages } = tables([
    ["pbu", "Northern Pashto"], ["ps", "Pushto"], ["ydd", "Eastern Yiddish"], ["yi", "Yiddish"],
    ["fat", "Fanti"], ["tw", "Twi"], ["en", "English"],
  ]);
  assert.equal(languages.ps, "ps");
  assert.equal(languages.yi, "yi");
  // No exact "ak": the first id that maps to it.
  assert.equal(languages.ak, "fat");
  assert.equal(languages.en, "en");
});

test("every language key ships OmniVoice's own name, also where this machine's browser data names it", () => {
  const { languages, languageNames } = tables([["fr", "French"], ["arb", "Standard Arabic"], ["xx1", "Made-up Tongue"]]);
  assert.deepEqual(Object.keys(languageNames).sort(), Object.keys(languages).sort());
  assert.equal(languageNames.fr, "French");
  assert.equal(languageNames.ar, "Standard Arabic");
});
