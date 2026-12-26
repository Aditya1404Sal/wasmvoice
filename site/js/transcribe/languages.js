import codes from "./whisper-languages.json" with { type: "json" };

// Intl names Javanese under "jv"; Whisper's code for it is "jw".
const intlCode = (code) => (code === "jw" ? "jv" : code);

/** @returns {{ code: string, english: string, own: string }[]} the Whisper languages, sorted by `english` */
export function whisperLanguages(locale = "en") {
  const inLocale = new Intl.DisplayNames([locale], { type: "language" });
  return codes
    .map((code) => {
      const tag = intlCode(code);
      const english = inLocale.of(tag) ?? code;
      const own = new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? english;
      return { code, english, own };
    })
    .sort((a, b) => a.english.localeCompare(b.english));
}

/** @returns {string} for example "Marathi (मराठी)"; one name when both are the same */
export function languageLabel({ english, own }) {
  return own === english ? english : `${english} (${own})`;
}
