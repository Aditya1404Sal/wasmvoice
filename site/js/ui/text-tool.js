// The Text tool: the text, the language list, the voice chooser (voice-chooser.js), Make the audio, Hear it, the
// progress and the messages. The lists, the licence line and the model line are shared with the book view.
import { NarrationError } from "../text/narration.js";
import { typedSampleText } from "../text/book-sample.js";
import { defaultLanguage, defaultVoice, findModel, languagesFor } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { voiceOptions } from "../voices/voice-options.js";
import { loadChoice, saveChoice, pickModel, hasVoice } from "../voices/choice.js";
import { SAMPLE_WAITING, messageFor } from "./messages.js";
import { languageName } from "./language-names.js";
import { decimalSize } from "./bytes.js";
import { guessLanguage } from "../text/language-guess.js";

const $ = (id) => document.getElementById(id);
const GUESS_DELAY_MS = 500;
// Hear it reads the language's sample sentence for an empty box; no other language stands in for it.
const NO_SAMPLE = "No sample sentence for this language.";
const HEAR = "Hear it";
const CANNOT_PLAY = "The sample could not play. Press Hear it again.";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {import("../voices/choice.js").Choice} Choice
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
 * @param {ModelEntry} entry @param {string} language @param {import("../voices/choice.js").OwnVoice[]} [ownVoices]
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

/** @param {{ loadedBytes: number, totalBytes: number }} progress @param {string} [what] the model's name in the line @returns {string} */
export const modelLine = ({ loadedBytes, totalBytes }, what = "voice model") =>
  `Getting the ${what}: ${decimalSize(loadedBytes)} of ${decimalSize(totalBytes)} (one time)`;

/**
 * Connects the Text tool's elements in index.html. The model and voice come from the person's choice for texts,
 * else from the recommendation; a language that the model cannot speak takes them again (pickModel). The chooser
 * shows them as cards and chips; a card click is a new choice for texts, as is a chip of the chosen model.
 * @param {{ catalogue: { models: ModelEntry[] }, storage: Storage, ownVoices?: () => import("../voices/choice.js").OwnVoice[],
 *   recommendFor: (input: { purpose: "text", language: string }) => { recommendedId: string | null },
 *   chooser: { show: (options: any) => Promise<Choice | null>, stopClip: () => void },
 *   openDescribe: (onDone: (voice: import("../voices/choice.js").OwnVoice | null) => void) => void,
 *   listen: (input: { entry: ModelEntry, language: string, voice: string, text: string, signal: AbortSignal,
 *     onProgress: (progress: { phase: string, loadedBytes?: number, totalBytes?: number }) => void }) => Promise<{ wav: Uint8Array }>,
 *   onSample?: () => void,
 *   onMake: (input: { text: string, entry: ModelEntry, language: string, voice: string }) => void, onCancel: () => void }} options
 *   `ownVoices` gives the person's voices as they are now; `chooser` draws in #text-voices; `openDescribe` shows
 *   "Describe a voice" and calls `onDone` with the saved voice or null; `listen` makes a sample; `onSample` runs
 *   before a sample plays
 */
export function createTextTool({
  catalogue, storage, ownVoices = () => [], recommendFor, chooser, openDescribe, listen, onSample = () => {}, onMake, onCancel,
}) {
  const text = $("text");
  const language = $("language");
  const make = $("make");
  const hear = $("text-hear");
  const cancel = $("cancel");
  const status = $("status");
  const details = $("details");
  const sampleAudio = $("text-sample-audio");
  const device = deviceClass();

  /** @type {ModelEntry} */
  let entry;
  /** @type {string} the voice of the next narration */
  let voiceId;
  // Kept here too: a storage that throws keeps the choice for this visit.
  let choice = loadChoice(storage, "text");
  /** The voice picked in the chips in this visit, with its model; it is the choice only on the chosen model. @type {Choice | null} */
  let byHand = null;
  /** True while a text narration works. */
  let narrating = false;
  /** @type {{ controller: AbortController, url: string | null } | null} the sample that works (no url yet) or plays */
  let sample = null;
  /** A stopped sample whose job still runs: Hear it and Make wait for its end, so the next job finds the engine free. */
  let ending = null;

  const pick = (code) => pickModel(catalogue, {
    language: code, deviceClass: device, choice, ownVoices: ownVoices(),
    recommendation: recommendFor({ purpose: "text", language: code }),
  });

  /** The chooser's report: the voice of the next narration. A card click saves it, a chip on the chosen model too. */
  function chosen(picked, { how }) {
    entry = findModel(catalogue, picked.modelId);
    voiceId = picked.voice;
    if (how === "drawn") return;
    // A new voice: the sample of the old one stops.
    stopSample();
    if (how === "card") {
      choice = picked;
      byHand = null;
      saveChoice(storage, "text", picked);
      return;
    }
    byHand = picked;
    // A model that only stands in for the chosen one (another language, the recommendation) does not replace it.
    if (choice && choice.modelId !== entry.id) return;
    choice = byHand;
    saveChoice(storage, "text", choice);
  }

  /** A described voice saved from the OmniVoice card becomes the choice, like a card click. */
  function describe(model) {
    openDescribe((voice) => {
      const id = voice && voiceOptions(model, language.value, [voice]).own[0]?.id;
      if (!id) return;
      const picked = { modelId: model.id, voice: id };
      choice = picked;
      byHand = null;
      saveChoice(storage, "text", picked);
      useModel(picked);
    });
  }

  /** Uses the model and voice for the language (its default voice when it lacks this one) and shows them in the chooser. */
  function useModel({ modelId, voice }) {
    entry = findModel(catalogue, modelId);
    voiceId = hasVoice(entry, language.value, voice, ownVoices()) ? voice : defaultVoice(entry, language.value);
    chooser.show({
      purpose: "text", language: language.value, current: { modelId: entry.id, voice: voiceId }, onChoose: chosen, onDescribe: describe,
    }).catch((e) => console.error(e));
  }
  const refresh = () => useModel({ modelId: entry.id, voice: voiceId });

  fillLanguages(language, languagesFor(catalogue, device));
  language.value = defaultLanguage(catalogue, device, navigator.language);
  // The list holds only languages that a model for this device class speaks, so the pick is never null here.
  useModel(pick(language.value));

  /** The model is picked again for the language (the stored choice, else the recommendation); a voice picked by hand stays when that model has it. */
  function languageChanged() {
    const picked = pick(language.value);
    if (!picked) return;
    const keep = byHand && hasVoice(findModel(catalogue, picked.modelId), language.value, byHand.voice, ownVoices());
    useModel(keep ? { modelId: picked.modelId, voice: byHand.voice } : picked);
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

  function renderButtons() {
    make.disabled = narrating || (sample !== null && sample.url === null) || ending !== null;
    hear.disabled = narrating || ending !== null;
  }

  /** Stops a playing sample and aborts a working one; the line of a working one goes with it. */
  function stopSample() {
    if (!sample) return;
    sample.controller.abort();
    if (sample.url) {
      sampleAudio.pause();
      sampleAudio.removeAttribute("src");
      URL.revokeObjectURL(sample.url);
    } else {
      ending = sample;
      showStatus("");
    }
    sample = null;
    hear.textContent = HEAR;
    renderButtons();
  }

  /** Makes a sample of the chosen voice from the typed text (or the sample sentence) and plays it; a click on Stop stops it. */
  async function hearIt() {
    if (sample) {
      stopSample();
      showStatus("Stopped.");
      return;
    }
    const code = language.value;
    const line = typedSampleText(text.value, entry, code);
    if (line === null) {
      showStatus(NO_SAMPLE);
      return;
    }
    chooser.stopClip();
    const mine = { controller: new AbortController(), url: null };
    sample = mine;
    hear.textContent = "Stop";
    showStatus("Starting.");
    renderButtons();
    try {
      const { wav } = await listen({
        entry, language: code, voice: voiceId, text: line, signal: mine.controller.signal,
        onProgress: (progress) => {
          if (sample !== mine) return;
          if (progress.phase === "waiting") showStatus(SAMPLE_WAITING);
          else if (progress.phase === "model") showStatus(modelLine(progress));
          else if (progress.phase === "speech") showStatus("Making the sample.");
        },
      });
      if (sample !== mine) return;
      mine.url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      showStatus("");
      onSample();
      sampleAudio.src = mine.url;
      sampleAudio.onended = () => { if (sample === mine) stopSample(); };
      sampleAudio.play().catch(() => {
        if (sample !== mine) return;
        stopSample();
        showStatus(CANNOT_PLAY);
      });
    } catch (e) {
      if (sample !== mine) return;
      sample = null;
      hear.textContent = HEAR;
      if (e?.name === "AbortError") showStatus("Stopped.");
      else {
        console.error(e);
        showError(e);
      }
    } finally {
      if (ending === mine) ending = null;
      renderButtons();
    }
  }
  hear.onclick = () => hearIt();

  make.onclick = () => onMake({ text: text.value, entry, language: language.value, voice: voiceId });
  cancel.onclick = () => {
    cancel.disabled = true;
    onCancel();
  };

  function showStatus(message) {
    status.textContent = message;
    status.classList.remove("error");
    details.hidden = true;
  }

  /** Shows the plain message; the technical text goes under "Details". */
  function showError(error) {
    status.textContent = messageFor(error);
    status.classList.add("error");
    const technical = [`${error?.name ?? "Error"}: ${error?.message ?? error}`, ...(error?.logTail ?? [])];
    $("details-text").textContent = technical.join("\n");
    details.hidden = error instanceof NarrationError;
  }

  return {
    showStatus,
    showError,

    /** The device score is known now (the intro): the model again, from the choice or the new recommendation. */
    deviceKnown() {
      // A voice picked by hand stays; a new recommendation does not swap it. The cards show the new speeds.
      if (byHand?.modelId === entry.id) return refresh();
      useModel(pick(language.value) ?? { modelId: entry.id, voice: voiceId });
    },

    /** The person's voices changed: the chooser again, with the chosen voice when it is still there. */
    voicesChanged: refresh,

    /** Shows the chooser again with the voice on view (a measured speed, a stored model). */
    refresh,

    /** Stops a playing sample and aborts a working one, with no status line. */
    stopSample,

    /** @param {boolean} busy a narration that starts stops the sample, so no Stop stays on a disabled button */
    setBusy(busy) {
      if (busy) stopSample();
      narrating = busy;
      cancel.hidden = !busy;
      cancel.disabled = false;
      renderButtons();
    },

    /** @param {import("../text/narration.js").NarrationProgress} progress */
    showProgress(progress) {
      const { phase, doneChunks, totalChunks } = progress;
      if (phase === "model") showStatus(modelLine(progress));
      else if (phase === "speech") showStatus(`Making the audio: ${doneChunks} of ${totalChunks} parts`);
      else showStatus("Making the audio files.");
    },
  };
}
