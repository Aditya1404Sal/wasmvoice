// English names of languages: the catalogue's `languageNames` (OmniVoice's names, shipped for the languages the
// browser cannot name or names twice), else the browser's own (Intl.DisplayNames), else the code.
const displayNames = new Intl.DisplayNames(["en"], { type: "language" });
let own = {};

/** @param {{ models: { languageNames?: Record<string, string> }[] }} catalogue */
export function useCatalogueNames(catalogue) {
  own = Object.assign({}, ...catalogue.models.map((m) => m.languageNames ?? {}));
}

/** @param {string} code @returns {string} for example "French" for "fr" */
export function languageName(code) {
  if (own[code]) return own[code];
  let name;
  try { name = displayNames.of(code); } catch { /* not a language tag */ }
  return name ?? code;
}
