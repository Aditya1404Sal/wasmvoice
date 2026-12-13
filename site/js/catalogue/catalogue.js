// Model catalogue: the list of voice models and the pure functions that pick
// models and build the engine's command-line arguments.

export const PHONE_MAX_BYTES = 500 * 1024 * 1024;

/**
 * @typedef {{url: string, bytes: number, sha256: string|null, mount: string}} ModelFile
 * @typedef {Object} Voice
 * @property {string} id
 * @property {string} label
 * @property {true} [default] at most one for each language (for the entry when its voices have no language)
 * @property {string} [language] the primary tag this voice speaks; absent means every language of the entry
 * @property {string} [code] the engine's language code for this voice; replaces the entry's code in {language}
 * @property {ModelFile} [file] a file this voice needs, downloaded only when the voice is used
 *
 * @typedef {Object} ModelEntry
 * @property {string} id
 * @property {string} name
 * @property {string} family
 * @property {string} engine Site path that ends with "/".
 * @property {ModelFile[]} files
 * @property {Record<string, string>} languages Primary language tag to the engine's language code.
 * @property {Voice[]} voices
 * @property {{clone: boolean, design: boolean}} features
 * @property {{name: string, url: string, personalUseOnly: boolean}} licence
 * @property {number} sampleRate
 * @property {number} quality
 * @property {number} referenceSpeed
 * @property {boolean} phones
 * @property {number} chunkChars
 * @property {Record<string, number>} [chunkCharsByLanguage]
 * @property {string[]} args
 * @property {Record<string, string>} [env]
 */

/** The primary language subtag in lower case; a three-letter code that has a two-letter tag becomes that tag ("eng" gives "en"). */
export function primary(language) {
  const tag = String(language).toLowerCase().split(/[-_]/)[0];
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return tag;
  }
}

/** @returns {string[]} the errors; empty means valid */
export function validateCatalogue(data) {
  const errors = [];
  if (!data || !Array.isArray(data.models)) return ["models must be an array"];
  const seen = new Set();
  for (const m of data.models) {
    const id = m?.id;
    if (typeof id !== "string" || !id) errors.push("a model has no id");
    else if (seen.has(id)) errors.push(`${id}: duplicate id`);
    else seen.add(id);
    if (typeof m?.engine !== "string" || !m.engine.endsWith("/")) errors.push(`${id}: engine must end with "/"`);
    if (!Array.isArray(m?.files) || m.files.length === 0) { errors.push(`${id}: no files`); continue; }
    for (const f of m.files) {
      if (typeof f.url !== "string" || f.url.startsWith("http://")) errors.push(`${id}: ${f.url} is not an https:// URL or a site path`);
      else if (f.url.startsWith("https://") && !f.sha256) errors.push(`${id}: ${f.url} needs a sha256`);
      if (!Number.isInteger(f.bytes) || f.bytes <= 0) errors.push(`${id}: ${f.url} needs a byte count above 0`);
    }
    validateVoices(m, id, errors);
  }
  return errors;
}

function validateVoices(m, id, errors) {
  const languages = Object.keys(m.languages ?? {});
  for (const v of m.voices ?? []) {
    if (v.language !== undefined && !languages.includes(v.language)) errors.push(`${id}: voice ${v.id} speaks ${v.language}, which the entry does not`);
    const f = v.file;
    if (f && (typeof f.url !== "string" || f.url.startsWith("http://"))) errors.push(`${id}: voice ${v.id} file ${f.url} is not an https:// URL or a site path`);
    else if (f?.url.startsWith("https://") && !f.sha256) errors.push(`${id}: voice ${v.id} file ${f.url} needs a sha256`);
    if (f && (!Number.isInteger(f.bytes) || f.bytes <= 0)) errors.push(`${id}: voice ${v.id} file needs a byte count above 0`);
  }
  for (const language of languages) {
    const voices = voicesFor(m, language);
    if (voices.length === 0) errors.push(`${id}: ${language} has no voice`);
    else if (voices.filter((v) => v.default).length > 1) errors.push(`${id}: ${language} has two default voices`);
  }
}

export const findModel = (catalogue, id) => catalogue.models.find((m) => m.id === id);

export const totalBytes = (entry) => entry.files.reduce((sum, f) => sum + f.bytes, 0);

export const supportsLanguage = (entry, language) => primary(language) in entry.languages;

const phoneFits = (m) => m.phones && totalBytes(m) <= PHONE_MAX_BYTES;

/** @returns {Voice[]} the voices that speak the language: the voices of that language and the voices with no language */
export const voicesFor = (entry, language) =>
  entry.voices.filter((v) => v.language === undefined || v.language === primary(language));

/** @returns {string} the id of the default voice of the language, else the first voice */
export function defaultVoice(entry, language) {
  const voices = voicesFor(entry, language);
  return (voices.find((v) => v.default) ?? voices[0]).id;
}

/** @returns {ModelFile[]} the entry's files and the file of the voice, when it has one */
export function filesFor(entry, voiceId) {
  const file = entry.voices?.find((v) => v.id === voiceId)?.file;
  return file ? [...entry.files, file] : entry.files;
}

/** @returns {string[]} the primary tags that at least one model for this device class speaks */
export const languagesFor = (catalogue, deviceClass) => [...new Set(catalogue.models
  .filter((m) => deviceClass !== "phone" || phoneFits(m))
  .flatMap((m) => Object.keys(m.languages)))];

/** @returns {string} the primary tag of the browser's language when some model speaks it, else "en" */
export function defaultLanguage(catalogue, deviceClass, navigatorLanguage) {
  const own = primary(navigatorLanguage);
  return own && languagesFor(catalogue, deviceClass).includes(own) ? own : "en";
}

export function modelsFor(catalogue, { language, deviceClass }) {
  return catalogue.models.filter((m) =>
    supportsLanguage(m, language) &&
    (deviceClass !== "phone" || phoneFits(m)));
}

/**
 * The engine arguments of a tts run. With `own`, the voice is a person's own (its file is mounted by the caller):
 * the built-in voice list is not checked and `{voice}` gets the given name.
 */
export function engineArgs(entry, { language, voice, own = false }) {
  if (!supportsLanguage(entry, language)) throw new RangeError(`${entry.id} does not support the language ${language}`);
  let code = entry.languages[primary(language)];
  if (!own) {
    const spoken = voicesFor(entry, language).find((v) => v.id === voice);
    if (!spoken) throw new RangeError(`${entry.id} has no voice ${voice} for the language ${language}`);
    code = spoken.code ?? code;
  }
  const fill = (a) => a.replaceAll("{language}", code).replaceAll("{voice}", voice);
  return ["--task", "tts", "--family", entry.family, "--model", "/model.gguf", "--backend", "webgpu",
    "--threads", "1", "--request-option", "seed=1234", ...entry.args.map(fill)];
}

export const chunkCharsFor = (entry, language) =>
  entry.chunkCharsByLanguage?.[primary(language)] ?? entry.chunkChars;

/**
 * The name of an entry in a list: its own name, with its first language added when another entry has the same name
 * (PocketTTS has one entry for each language).
 * @param {{ models: ModelEntry[] }} catalogue
 * @param {ModelEntry} entry
 * @param {(code: string) => string} languageName
 */
export function listName(catalogue, entry, languageName) {
  const shared = catalogue.models.some((m) => m !== entry && m.name === entry.name);
  return shared ? `${entry.name} (${languageName(Object.keys(entry.languages)[0])})` : entry.name;
}
