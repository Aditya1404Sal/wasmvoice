// Prints OmniVoice's language table as JSON: { languages: primary language tag -> OmniVoice id,
// languageNames: primary language tag -> OmniVoice's own English name }.
// Usage: node tools/omnivoice-languages.mjs [language_map.inc] [--write site/catalogue.json]
// With --write the two tables replace `languages` and `languageNames` of the OmniVoice entry of that catalogue.
// The 2-letter tags that no OmniVoice id covers are listed on stderr.
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { primary } from "../site/js/catalogue/catalogue.js";

const DEFAULT = `${homedir()}/Desktop/audiobook-spike/src/audio.cpp/src/models/omnivoice/language_map.inc`;
// OmniVoice has no plain Arabic; Standard Arabic is the one that fits a book.
const ALIASES = { ar: "arb" };

const args = process.argv.slice(2);
const writeAt = args.includes("--write") ? args[args.indexOf("--write") + 1] : null;
const inc = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--write");
const entries = [...readFileSync(inc ?? DEFAULT, "utf8").matchAll(/\{"([^"]+)",\s*"([^"]+)"\}/g)]
  .map(([, id, name]) => ({ id, name }));

// The site looks a language up by its primary tag, which turns a 3-letter code that has a 2-letter tag into that
// tag ("kmr" becomes "ku"), so the key of an id is its primary tag. An id that is the tag itself wins ("ps" over
// "pbu"); else the first id of the tag.
const map = {};
const ownNames = {};
const codes = entries.filter(({ id }) => /^[a-z]{2,3}$/.test(id));
for (const { id, name } of [...codes.filter(({ id }) => primary(id) === id), ...codes.filter(({ id }) => primary(id) !== id)]) {
  if (!Object.hasOwn(map, primary(id))) { map[primary(id)] = id; ownNames[primary(id)] = name; }
}
// Only canonical tags are keys: a deprecated tag (in, iw, ji, mo, jw, bh) would list its language twice.
const canonical = (tag) => Intl.getCanonicalLocales(tag)[0] === tag;

const names = new Intl.DisplayNames(["en"], { type: "language" });
const byName = new Map(entries.map(({ id, name }) => [name.toLowerCase(), id]));
const byId = new Map(entries.map(({ id, name }) => [id, name]));
const unmapped = [];
for (let i = 0; i < 26 * 26; i++) {
  const tag = String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
  if (tag in map) continue;
  if (!canonical(tag)) continue;
  if (ALIASES[tag]) { map[tag] = ALIASES[tag]; ownNames[tag] = byId.get(ALIASES[tag]); continue; }
  const name = names.of(tag);
  if (!name || name === tag) continue;
  const id = byName.get(name.toLowerCase());
  // A language that already has a key (Filipino is "fil") is not listed again under another tag.
  if (id && Object.values(map).includes(id)) continue;
  if (id) { map[tag] = id; ownNames[tag] = byId.get(id); } else unmapped.push(tag);
}

console.error(`unmapped 2-letter tags: ${unmapped.join(" ") || "none"}`);
// The page names a language with OmniVoice's own name when `languageNames` has it, else with Intl.DisplayNames. Ship
// the own name only where the browser has none (it returns the code) or two keys would get the same name.
const browserName = (tag) => { const n = names.of(tag); return n && n !== tag ? n : null; };
const label = (tag) => browserName(tag) ?? ownNames[tag];
const seen = new Map();
for (const tag of Object.keys(map)) seen.set(label(tag), (seen.get(label(tag)) ?? 0) + 1);
for (const tag of Object.keys(ownNames)) if (browserName(tag) && seen.get(label(tag)) === 1) delete ownNames[tag];

const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const tables = { languages: sorted(map), languageNames: sorted(ownNames) };
if (writeAt) {
  const catalogue = JSON.parse(readFileSync(writeAt, "utf8"));
  const omni = catalogue.models.find((m) => m.family === "omnivoice");
  Object.assign(omni, tables);
  writeFileSync(writeAt, `${JSON.stringify(catalogue, null, 2)}\n`);
} else console.log(JSON.stringify(tables));
