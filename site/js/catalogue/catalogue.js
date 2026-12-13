// Model catalogue: the list of voice models and the pure functions that pick
// models and build the engine's command-line arguments.

export const PHONE_MAX_BYTES = 500 * 1024 * 1024;

/**
 * @typedef {Object} ModelEntry
 * @property {string} id
 * @property {string} name
 * @property {string} family
 * @property {string} engine Site path that ends with "/".
 * @property {{url: string, bytes: number, sha256: string|null, mount: string}[]} files
 * @property {"*"|Record<string, string>} languages Primary language tag to the engine's language code.
 * @property {{id: string, label: string, default?: true}[]} voices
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
  }
  return errors;
}

export const findModel = (catalogue, id) => catalogue.models.find((m) => m.id === id);

export const totalBytes = (entry) => entry.files.reduce((sum, f) => sum + f.bytes, 0);

export const supportsLanguage = (entry, language) =>
  entry.languages === "*" || primary(language) in entry.languages;

export function modelsFor(catalogue, { language, deviceClass }) {
  return catalogue.models.filter((m) =>
    supportsLanguage(m, language) &&
    (deviceClass !== "phone" || (m.phones && totalBytes(m) <= PHONE_MAX_BYTES)));
}

export function engineArgs(entry, { language, voice }) {
  if (!supportsLanguage(entry, language)) throw new RangeError(`${entry.id} does not support the language ${language}`);
  if (!entry.voices.some((v) => v.id === voice)) throw new RangeError(`${entry.id} has no voice ${voice}`);
  const tag = primary(language);
  const code = entry.languages === "*" ? tag : entry.languages[tag];
  const fill = (a) => a.replaceAll("{language}", code).replaceAll("{voice}", voice);
  return ["--task", "tts", "--family", entry.family, "--model", "/model.gguf", "--backend", "webgpu",
    "--threads", "1", "--request-option", "seed=1234", ...entry.args.map(fill)];
}

export const chunkCharsFor = (entry, language) =>
  entry.chunkCharsByLanguage?.[primary(language)] ?? entry.chunkChars;
