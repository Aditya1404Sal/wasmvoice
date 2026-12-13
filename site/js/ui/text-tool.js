// The Text tool: the text, the language and voice lists, the button, the progress and the messages.
import { NarrationError, TEXT_MAX_CHARS } from "../text/narration.js";
import { ModelStoreError } from "../store/model-store.js";
import { EngineRunError } from "../engine/run-controller.js";

const $ = (id) => document.getElementById(id);
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const mb = (bytes) => Math.round(bytes / 1048576);

const DAMAGED = "The voice model file was damaged. Try again; it downloads again.";
const MESSAGES = {
  empty: "Type or paste some text first.",
  "too-long": `This text is longer than ${TEXT_MAX_CHARS.toLocaleString("en-US")} characters. Longer texts come with the Audiobooks tool.`,
  language: "This voice cannot speak that language.",
  quota: "There is not enough space on this device for the voice model.",
  space: "There is not enough space on this device to save this narration.",
  http: "The download stopped. Try again; it continues where it stopped.",
  hash: DAMAGED,
  size: DAMAGED,
};

/** @param {any} error @returns {string} one plain message */
export function messageFor(error) {
  if ((error instanceof NarrationError || error instanceof ModelStoreError) && MESSAGES[error.code]) return MESSAGES[error.code];
  if (error instanceof EngineRunError) return "The voice engine stopped. Try again.";
  return `Something went wrong: ${error?.message ?? error}`;
}

/**
 * Connects the Text tool's elements in index.html.
 * @param {{ entry: import("../catalogue/catalogue.js").ModelEntry,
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

  const languages = Object.keys(entry.languages)
    .map((code) => ({ code, label: languageNames.of(code) ?? code }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  for (const { code, label } of languages) language.add(new Option(label, code));
  const own = navigator.language.toLowerCase().split(/[-_]/)[0];
  language.value = own in entry.languages ? own : "en";

  for (const v of entry.voices) voice.add(new Option(v.label, v.id));
  voice.value = (entry.voices.find((v) => v.default) ?? entry.voices[0]).id;

  const licence = document.createElement("a");
  licence.href = entry.licence.url;
  licence.target = "_blank";
  licence.rel = "noopener noreferrer";
  licence.textContent = entry.licence.name;
  $("licence").replaceChildren(`Voice model: ${entry.name} (`, licence, ")");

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
    showProgress({ phase, loadedBytes, totalBytes, doneChunks, totalChunks }) {
      if (phase === "model") showStatus(`Getting the voice model: ${mb(loadedBytes)} of ${mb(totalBytes)} MB (one time)`);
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
