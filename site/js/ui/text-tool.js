// The Text tool: the text, the language and voice lists, the button, the progress and the messages.
// The lists, the licence line and the model line are shared with the book view.
import { NarrationError } from "../text/narration.js";
import { defaultLanguageFor } from "../jobs/add-book.js";
import { messageFor } from "./messages.js";

const $ = (id) => document.getElementById(id);
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const mb = (bytes) => Math.round(bytes / 1048576);

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @param {HTMLSelectElement} select gets the entry's languages, sorted by their English names
 * @param {ModelEntry} entry
 */
export function fillLanguages(select, entry) {
  const languages = Object.keys(entry.languages)
    .map((code) => ({ code, label: languageNames.of(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  for (const { code, label } of languages) select.add(new Option(label, code));
}

/** @param {HTMLSelectElement} select gets the entry's voices, the default selected @param {ModelEntry} entry */
export function fillVoices(select, entry) {
  for (const v of entry.voices) select.add(new Option(v.label, v.id));
  select.value = (entry.voices.find((v) => v.default) ?? entry.voices[0]).id;
}

/** @param {HTMLElement} el shows "Voice model: <name> (<licence link>)" @param {ModelEntry} entry */
export function showLicence(el, entry) {
  const licence = document.createElement("a");
  licence.href = entry.licence.url;
  licence.target = "_blank";
  licence.rel = "noopener noreferrer";
  licence.textContent = entry.licence.name;
  el.replaceChildren(`Voice model: ${entry.name} (`, licence, ")");
}

/** @param {{ loadedBytes: number, totalBytes: number }} progress @returns {string} */
export const modelLine = ({ loadedBytes, totalBytes }) => `Getting the voice model: ${mb(loadedBytes)} of ${mb(totalBytes)} MB (one time)`;

/**
 * Connects the Text tool's elements in index.html.
 * @param {{ entry: ModelEntry,
 *   onMake: (choice: { text: string, language: string, voice: string }) => void, onCancel: () => void }} options
 */
export function createTextTool({ entry, onMake, onCancel }) {
  const text = $("text");
  const language = $("language");
  const voice = $("voice");
  const make = $("make");
  const cancel = $("cancel");
  const status = $("status");
  const details = $("details");

  fillLanguages(language, entry);
  language.value = defaultLanguageFor(entry, navigator.language);
  fillVoices(voice, entry);
  showLicence($("licence"), entry);

  make.onclick = () => onMake({ text: text.value, language: language.value, voice: voice.value });
  cancel.onclick = () => {
    cancel.disabled = true;
    onCancel();
  };

  function showStatus(message) {
    status.textContent = message;
    status.classList.remove("error");
    details.hidden = true;
  }

  return {
    showStatus,

    /** @param {boolean} busy */
    setBusy(busy) {
      make.disabled = busy;
      cancel.hidden = !busy;
      cancel.disabled = false;
    },

    /** @param {import("../text/narration.js").NarrationProgress} progress */
    showProgress(progress) {
      const { phase, doneChunks, totalChunks } = progress;
      if (phase === "model") showStatus(modelLine(progress));
      else if (phase === "speech") showStatus(`Making the audio: ${doneChunks} of ${totalChunks} parts`);
      else showStatus("Making the audio files.");
    },

    /** Shows the plain message; the technical text goes under "Details". */
    showError(error) {
      status.textContent = messageFor(error);
      status.classList.add("error");
      const technical = [`${error?.name ?? "Error"}: ${error?.message ?? error}`, ...(error?.logTail ?? [])];
      $("details-text").textContent = technical.join("\n");
      details.hidden = error instanceof NarrationError;
    },
  };
}
