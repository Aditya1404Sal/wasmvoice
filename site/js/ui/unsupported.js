// The page for a browser that cannot run the engine: what is missing, and which browsers work.

/** Plain words for the names in FEATURES (features.js). */
const PLAIN = {
  webgpu: "WebGPU",
  "shader-f16": "16-bit numbers on the GPU",
  jspi: "JavaScript Promise Integration",
  isolation: "cross-origin isolation",
  opfs: "private file storage",
};

/**
 * Replaces the content of `root` with the "cannot run" page.
 * @param {HTMLElement} root
 * @param {string[]} missing the missing feature names from checkFeatures
 */
export function renderUnsupported(root, missing) {
  const page = document.createElement("main");
  page.className = "unsupported";
  const title = document.createElement("h1");
  title.textContent = "wasmvoice cannot run in this browser";
  const lead = document.createElement("p");
  lead.textContent = "This browser does not have:";
  const list = document.createElement("ul");
  for (const name of missing) {
    const li = document.createElement("li");
    li.textContent = PLAIN[name] ?? name;
    list.append(li);
  }
  const works = document.createElement("p");
  works.textContent = "It works in Google Chrome and Microsoft Edge on a computer, and in Chrome on many Android phones.";
  page.append(title, lead, list, works);
  root.replaceChildren(page);
}
