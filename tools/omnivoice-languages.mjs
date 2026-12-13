// Prints OmniVoice's language table as JSON: primary language tag -> OmniVoice id.
// Usage: node tools/omnivoice-languages.mjs [language_map.inc]
// The 2-letter tags that no OmniVoice id covers are listed on stderr.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const DEFAULT = `${homedir()}/Desktop/audiobook-spike/src/audio.cpp/src/models/omnivoice/language_map.inc`;
// OmniVoice has no plain Arabic; Standard Arabic is the one that fits a book.
const ALIASES = { ar: "arb" };

const entries = [...readFileSync(process.argv[2] ?? DEFAULT, "utf8").matchAll(/\{"([^"]+)",\s*"([^"]+)"\}/g)]
  .map(([, id, name]) => ({ id, name }));

// The site looks a language up by its primary tag, which turns a 3-letter code that has a 2-letter tag into that
// tag ("kmr" becomes "ku"), so the key of an id is its primary tag; the first id of a tag wins.
const primary = (id) => { try { return new Intl.Locale(id).language; } catch { return id; } };
const map = {};
for (const { id } of entries) if (/^[a-z]{2,3}$/.test(id)) map[primary(id)] ??= id;

const names = new Intl.DisplayNames(["en"], { type: "language" });
const byName = new Map(entries.map(({ id, name }) => [name.toLowerCase(), id]));
const unmapped = [];
for (let i = 0; i < 26 * 26; i++) {
  const tag = String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
  if (tag in map) continue;
  if (ALIASES[tag]) { map[tag] = ALIASES[tag]; continue; }
  const name = names.of(tag);
  if (!name || name === tag) continue;
  const id = byName.get(name.toLowerCase());
  if (id) map[tag] = id; else unmapped.push(tag);
}

console.error(`unmapped 2-letter tags: ${unmapped.join(" ") || "none"}`);
console.log(JSON.stringify(Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)))));
