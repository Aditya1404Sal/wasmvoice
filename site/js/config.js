// Where the site finds the model files and the engine files.

const HF_PINNED = "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/d10b30545a7488e023baf7e34833c26a431734d7/";

/**
 * With `mirrorOn`, a pinned Hugging Face URL comes from the local server's `/hf-mirror/`.
 * A site file (no `https://`) always resolves from the site root.
 * @param {string} url
 * @param {boolean} mirrorOn
 * @returns {string}
 */
export function rewriteModelUrl(url, mirrorOn) {
  if (!url.startsWith("https://")) return "/" + url;
  return mirrorOn && url.startsWith(HF_PINNED) ? "/hf-mirror/" + url.slice(HF_PINNED.length) : url;
}

/** @param {{ engine: string }} entry @returns {string} the engine folder, from the site root */
export const engineUrlFor = (entry) => "/" + entry.engine;
