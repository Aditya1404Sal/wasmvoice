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

/** A file URL the site may fetch: https://, or a path on this site (no other scheme, no "//host" or "/\host"). */
const fileUrlOk = (url) => typeof url === "string" && (url.startsWith("https://") || !/^([a-z][a-z\d+.-]*:|[/\\]{2})/i.test(url));

/** @returns {string[]} the errors; empty means valid */
export function validateCatalogue(data) {
  const errors = [];
  if (!data || !Array.isArray(data.models)) return ["models must be an array"];
  const seen = new Set();
  for (const [index, m] of data.models.entries()) {
    const id = m?.id;
    // A model without an id is named by its place in the list.
    const name = typeof id === "string" && id ? id : `model ${index}`;
    if (name !== id) errors.push(`${name}: no id`);
    else if (seen.has(id)) errors.push(`${id}: duplicate id`);
    else seen.add(id);
    if (typeof m?.engine !== "string" || !m.engine.endsWith("/")) errors.push(`${name}: engine must end with "/"`);
    if (!Array.isArray(m?.files) || m.files.length === 0) { errors.push(`${name}: no files`); continue; }
    checkFiles(m.files, name, errors);
    validateVoices(m, name, errors);
  }
  errors.push(...validateTranscribe(data));
  return errors;
}

function checkFiles(files, name, errors) {
  for (const f of files) {
    if (!f || typeof f !== "object") { errors.push(`${name}: a file is not an object`); continue; }
    if (!fileUrlOk(f.url)) errors.push(`${name}: ${f.url} is not an https:// URL or a site path`);
    else if (f.url.startsWith("https://") && !f.sha256) errors.push(`${name}: ${f.url} needs a sha256`);
    if (!Number.isInteger(f.bytes) || f.bytes <= 0) errors.push(`${name}: ${f.url} needs a byte count above 0`);
  }
}

/** @returns {string[]} the errors of the "transcribe" section (Whisper, separation, voice detector); none when the catalogue has no such section */
function validateTranscribe(data) {
  const t = data.transcribe;
  if (t === undefined) return [];
  const errors = [];
  for (const key of ["whisper", "separate", "vad"]) {
    const entry = t?.[key];
    const name = `transcribe.${key}`;
    if (!entry || typeof entry !== "object") { errors.push(`${name}: missing`); continue; }
    if (key !== "vad" && (typeof entry.engine !== "string" || !entry.engine.endsWith("/"))) errors.push(`${name}: engine must end with "/"`);
    if (!Array.isArray(entry.files) || entry.files.length === 0) { errors.push(`${name}: no files`); continue; }
    checkFiles(entry.files, name, errors);
  }
  return errors;
}

function validateVoices(m, id, errors) {
  const languages = Object.keys(m.languages ?? {});
  for (const v of m.voices ?? []) {
    if (v.language !== undefined && !languages.includes(v.language)) errors.push(`${id}: voice ${v.id} speaks ${v.language}, which the entry does not`);
    const f = v.file;
    if (f && !fileUrlOk(f.url)) errors.push(`${id}: voice ${v.id} file ${f.url} is not an https:// URL or a site path`);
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

// Object.hasOwn: a key that every object inherits ("constructor") is no language.
export const supportsLanguage = (entry, language) => Object.hasOwn(entry.languages, primary(language));

const phoneFits = (m) => m.phones && totalBytes(m) <= PHONE_MAX_BYTES;

/** @returns {Voice[]} the voices that speak the language: the voices of that language and the voices with no language */
export const voicesFor = (entry, language) =>
  entry.voices.filter((v) => v.language === undefined || v.language === primary(language));

/** @returns {string} the id of the default voice of the language, else the first voice */
export function defaultVoice(entry, language) {
  const voices = voicesFor(entry, language);
  if (voices.length === 0) throw new RangeError(`${entry.id} has no voice for the language ${language}`);
  return (voices.find((v) => v.default) ?? voices[0]).id;
}

/** A person's own voice is "own:<id>" in a choice and a shelf item; the catalogue has no file for it. */
export const OWN_VOICE = "own:";
export const isOwnVoice = (voiceId) => typeof voiceId === "string" && voiceId.startsWith(OWN_VOICE);

/** @returns {ModelFile[]} the entry's files and the file of the voice, when it has one (no voice: the entry's files) */
export function filesFor(entry, voiceId) {
  if (voiceId == null || isOwnVoice(voiceId)) return entry.files;
  const voice = entry.voices.find((v) => v.id === voiceId);
  if (!voice) throw new RangeError(`${entry.id} has no voice ${voiceId}`);
  return voice.file ? [...entry.files, voice.file] : entry.files;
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
 * The engine arguments of a tts run. With `own`, the voice is a person's own (the caller adds its description):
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

export function chunkCharsFor(entry, language) {
  const byLanguage = entry.chunkCharsByLanguage ?? {};
  return Object.hasOwn(byLanguage, primary(language)) ? byLanguage[primary(language)] : entry.chunkChars;
}

/**
 * Characters of text for one second of speech, for time, space and run size. Japanese and Korean: the sample sentence
 * over the Supertonic 3 default voice's ready clip; Chinese: the same with Kokoro (rounded down to 0.1).
 */
export const CHARS_PER_SECOND = { default: 16, ja: 5.3, ko: 6.9, zh: 4.3 };

/** @param {string} language @returns {number} */
export function charsPerSecond(language) {
  const tag = primary(language);
  return Object.hasOwn(CHARS_PER_SECOND, tag) ? CHARS_PER_SECOND[tag] : CHARS_PER_SECOND.default;
}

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
