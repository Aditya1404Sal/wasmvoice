// English names of languages: the browser's own (Intl.DisplayNames); the catalogue's `languageNames` (OmniVoice's
// own names) where the browser has none or gives two of a model's languages the same name; else the code.
const displayNames = new Intl.DisplayNames(["en"], { type: "language" });
let own = {};

/** @returns {string | null} the browser's name, or null when it has none (it answers with the code) */
function browserName(code) {
  try {
    const name = displayNames.of(code);
    return name && name !== code ? name : null;
  } catch {
    return null; // not a language tag
  }
}

/** @param {{ models: { languageNames?: Record<string, string> }[] }} catalogue */
export function useCatalogueNames(catalogue) {
  own = {};
  for (const { languageNames = {} } of catalogue.models) {
    const browser = Object.fromEntries(Object.keys(languageNames).map((code) => [code, browserName(code)]));
    const label = (code) => browser[code] ?? languageNames[code];
    const count = new Map();
    for (const code of Object.keys(languageNames)) count.set(label(code), (count.get(label(code)) ?? 0) + 1);
    for (const [code, name] of Object.entries(languageNames)) {
      if (!browser[code] || count.get(label(code)) > 1) own[code] = name;
    }
  }
}

/** @param {string} code @returns {string} for example "French" for "fr" */
export function languageName(code) {
  return own[code] ?? browserName(code) ?? code;
}
