// Where the site finds the model files and the engine files.

// The pinned Hugging Face prefixes the local mirror holds, each with its folder under /hf-mirror/ (the two repos get
// their own folders so that their file paths cannot collide).
const MIRRORED = [
  { prefix: "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/", folder: "" },
  { prefix: "https://huggingface.co/Aditya1404Sal/wasmvoice-whisper-gguf/resolve/7086800e478b06c09bf3c43fc947734da40319fc/", folder: "whisper/" },
];

/** @param {string} url @returns {string | null} the path of a pinned Hugging Face file under the mirror folder, or null when the mirror does not hold it */
export function mirrorPath(url) {
  const hit = MIRRORED.find((m) => url.startsWith(m.prefix));
  return hit ? hit.folder + url.slice(hit.prefix.length) : null;
}

/**
 * With `mirrorOn`, a pinned Hugging Face URL (see MIRRORED) comes from the local server's `/hf-mirror/`.
 * A site file (no `https://`) always resolves from the site root.
 * @param {string} url
 * @param {boolean} mirrorOn
 * @returns {string}
 */
export function rewriteModelUrl(url, mirrorOn) {
  if (!url.startsWith("https://")) return "/" + url;
  const path = mirrorOn ? mirrorPath(url) : null;
  return path === null ? url : "/hf-mirror/" + path;
}

/** @param {{ engine: string }} entry @returns {string} the engine folder, from the site root */
export const engineUrlFor = (entry) => "/" + entry.engine;
