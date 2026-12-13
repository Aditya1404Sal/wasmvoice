// The Text tool: the text, the language and voice lists, the voice model and "Change voice", the button,
// the progress and the messages. The lists, the licence line and the model line are shared with the book view.
import { NarrationError } from "../text/narration.js";
import { defaultLanguage, defaultVoice, findModel, languagesFor } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { voiceOptions } from "../voices/voice-options.js";
import { loadChoice, saveChoice, pickModel, hasVoice } from "./choice.js";
import { messageFor } from "./messages.js";
import { languageName } from "./language-names.js";
import { guessLanguage } from "../text/language-guess.js";

const $ = (id) => document.getElementById(id);
const GUESS_DELAY_MS = 500;
const mb = (bytes) => Math.round(bytes / 1048576);
/** The status while a PocketTTS voice file is made from the person's clip (its first use with that model). */
export const PREPARING = "Preparing your voice.";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @param {HTMLSelectElement} select gets the languages, sorted by their English names
 * @param {string[]} codes primary language tags
 */
export function fillLanguages(select, codes) {
  const languages = codes
    .map((code) => ({ code, label: languageName(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  select.replaceChildren(...languages.map(({ code, label }) => new Option(label, code)));
}

/**
 * @param {HTMLSelectElement} select gets the voices of the language, the default selected, and after them the
 *   person's voices that the model can use, under "Your voices"; empty when the entry does not speak the language
 * @param {ModelEntry} entry @param {string} language @param {import("./choice.js").OwnVoice[]} [ownVoices]
 */
export function fillVoices(select, entry, language, ownVoices = []) {
  const { builtIn, own } = voiceOptions(entry, language, ownVoices);
  select.replaceChildren(...builtIn.map((v) => new Option(v.label, v.id)));
  if (own.length > 0) {
    const group = document.createElement("optgroup");
    group.label = "Your voices";
    group.append(...own.map((v) => new Option(v.label, v.id)));
    select.append(group);
  }
  if (builtIn.length > 0) select.value = defaultVoice(entry, language);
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
 * Connects the Text tool's elements in index.html. The model and voice come from the person's choice for texts,
 * else from the recommendation; a language that the model cannot speak takes them again (pickModel).
 * @param {{ catalogue: { models: ModelEntry[] }, storage: Storage, ownVoices?: () => import("./choice.js").OwnVoice[],
 *   recommendFor: (input: { purpose: "text", language: string }) => { recommendedId: string | null },
 *   openVoicePane: (options: { purpose: "text", language: string, current: { modelId: string, voice: string },
 *     onUse: (choice: { modelId: string, voice: string }) => void }) => void,
 *   onMake: (input: { text: string, entry: ModelEntry, language: string, voice: string }) => void, onCancel: () => void }} options
 *   `ownVoices` gives the person's voices as they are now
 */
export function createTextTool({ catalogue, storage, ownVoices = () => [], recommendFor, openVoicePane, onMake, onCancel }) {
  const text = $("text");
  const language = $("language");
  const voice = $("voice");
  const make = $("make");
  const cancel = $("cancel");
  const status = $("status");
  const details = $("details");
  const device = deviceClass();

  /** @type {ModelEntry} */
  let entry;
  // Kept here too: a storage that throws keeps the choice for this visit.
  let choice = loadChoice(storage, "text");

  const pick = (code) => pickModel(catalogue, {
    purpose: "text", language: code, deviceClass: device, choice, ownVoices: ownVoices(),
    recommendation: recommendFor({ purpose: "text", language: code }),
  });

  /** Shows the model and its voices for the language; `voiceId` is selected when the list has it. */
  function useModel({ modelId, voice: voiceId }) {
    entry = findModel(catalogue, modelId);
    const mine = ownVoices();
    fillVoices(voice, entry, language.value, mine);
    if (hasVoice(entry, language.value, voiceId, mine)) voice.value = voiceId;
    showLicence($("licence"), entry);
  }

  fillLanguages(language, languagesFor(catalogue, device));
  language.value = defaultLanguage(catalogue, device, navigator.language);
  // The list holds only languages that a model for this device class speaks, so the pick is never null here.
  useModel(pick(language.value));

  /** The model is picked again for the language (the stored choice, else the recommendation); the voice stays when the same model has it. */
  function languageChanged() {
    const picked = pick(language.value);
    if (!picked) return;
    const keep = picked.modelId === entry.id && hasVoice(entry, language.value, voice.value, ownVoices());
    useModel(keep ? { modelId: picked.modelId, voice: voice.value } : picked);
  }

  // The guess follows the text until the person chooses a language by hand; an empty text starts it again.
  let chosenByHand = false;
  let guessTimer = 0;
  language.onchange = () => {
    chosenByHand = true;
    languageChanged();
  };
  text.addEventListener("input", () => {
    clearTimeout(guessTimer);
    if (text.value.trim() === "") chosenByHand = false;
    if (chosenByHand || text.value.trim() === "") return;
    guessTimer = setTimeout(async () => {
      const sample = text.value;
      const { language: guess } = await guessLanguage(sample, { detector: globalThis.LanguageDetector, navigatorLanguage: navigator.language });
      if (chosenByHand || text.value !== sample || !guess || guess === language.value) return;
      if (!languagesFor(catalogue, device).includes(guess)) return;
      language.value = guess;
      languageChanged();
    }, GUESS_DELAY_MS);
  });
  voice.onchange = () => {
    choice = { modelId: entry.id, voice: voice.value };
    saveChoice(storage, "text", choice);
  };
  $("change-voice").onclick = () => openVoicePane({
    purpose: "text",
    language: language.value,
    current: { modelId: entry.id, voice: voice.value },
    onUse: (picked) => {
      choice = picked;
      saveChoice(storage, "text", picked);
      useModel(picked);
    },
  });

  make.onclick = () => onMake({ text: text.value, entry, language: language.value, voice: voice.value });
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

    /** The device score is known now (the intro): the model again, from the choice or the new recommendation. */
    deviceKnown() {
      const picked = pick(language.value);
      if (picked) useModel(picked);
    },

    /** The person's voices changed: the voice list again, with the selected voice when it is still there. */
    voicesChanged() {
      useModel({ modelId: entry.id, voice: voice.value });
    },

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
      else if (phase === "voice") showStatus(PREPARING);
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
