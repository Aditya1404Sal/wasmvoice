// "Choose a voice" (spec 6.11, "Change voice"): a pane in the right column with the voice chooser (voice-chooser.js):
// a card for each model that speaks a language on this device and the voice chips of the chosen one. One bar at the
// bottom holds the chosen voice and the buttons of the use. "Describe a voice" (own-voice-form.js) opens in place of
// the pane, from the card of a model that takes a described voice (OmniVoice).
import { defaultVoice, filesFor, languagesFor, primary } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { sampleFor } from "../text/samples.js";
import { voiceOptions } from "../voices/voice-options.js";
import { languageName } from "./shelf-view.js";
import { BUSY, messageFor } from "./messages.js";
import { decimalSize } from "./bytes.js";
import { fillLanguages } from "./text-tool.js";
import { createOwnVoiceForm } from "./own-voice-form.js";
import { createVoiceChooser } from "./voice-chooser.js";

const $ = (id) => document.getElementById(id);
// Only Listen (the Text tool) reads a sample sentence; a book's Hear reads the book itself.
const NO_SAMPLE = "No sample sentence for this language.";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {import("../device/recommend.js").Row} Row
 * @typedef {import("./voice-chooser.js").ChoiceInfo} ChoiceInfo
 * @typedef {{ modelId: string, voice: string }} Choice
 */

const bytesOf = (files) => files.reduce((n, f) => n + f.bytes, 0);

/** The download line of the bar, in the decimal sizes of the cards. */
const downloadLine = ({ loadedBytes, totalBytes }) =>
  `Getting the voice model: ${decimalSize(loadedBytes)} of ${decimalSize(totalBytes)} (one time)`;

/**
 * @param {{
 *   catalogue: { models: ModelEntry[] },
 *   store: { isStored: (entry: ModelEntry, voice?: string) => Promise<boolean> },
 *   recommendFor: (input: { purpose: "book" | "text", language: string }) => { rows: Row[], recommendedId: string | null },
 *   listen: (input: { entry: ModelEntry, language: string, voice: string, signal: AbortSignal,
 *     onProgress: (progress: { phase: string, loadedBytes?: number, totalBytes?: number }) => void }) => Promise<{ wav: Uint8Array }>,
 *   clips?: { urlFor: (modelId: string, language: string, voiceId: string) => string | null },
 *   ownVoices?: () => import("../voices/choice.js").OwnVoice[],
 *   saveVoice: Parameters<typeof createOwnVoiceForm>[0]["save"],
 *   narrationRuns?: () => boolean,
 *   onSample?: () => void,
 *   onOpen: () => void,
 *   onClose: () => void,
 * }} options `listen` makes the sample of a voice; `clips` gives the URL of a ready clip; `ownVoices` gives the person's
 *   voices as they are now; `saveVoice` adds one; `narrationRuns` is true while a text narration works;
 *   `onSample` runs when a sample starts to play; `onOpen` hides the other panes; `onClose` shows the pane that was open before
 */
export function createVoicePane({
  catalogue, store, recommendFor, listen, clips = { urlFor: () => null }, ownVoices = () => [], saveVoice, narrationRuns = () => false,
  onSample = () => {}, onOpen, onClose,
}) {
  const pane = $("voice-pane");
  const audio = $("voice-audio");
  const hear = $("voice-hear");
  const primaryButton = $("voice-primary");
  const note = $("voice-bar-note");
  const languageSelect = $("voice-language");
  const form = createOwnVoiceForm({ save: saveVoice });
  // A newer opening (or a close) makes an older drawing that still reads come to nothing.
  let seq = 0;
  /** @type {any} the options of the pane that is open, for the way back from "Describe a voice" */
  let shown = null;
  let language = "";
  /** @type {Choice | null} the voice in the bar */
  let chosen = null;
  /** @type {ChoiceInfo | null} the model and label of the chosen voice, as the chooser drew them */
  let chosenInfo = null;

  /** @type {{ controller: AbortController, url: string | null } | null} the sample that works (no url yet) or plays */
  let sample = null;
  /** A stopped sample whose job still runs: Listen waits for its end, so the next job finds the engine free. */
  let ending = null;
  function stopBookSample() {
    if (!sample) return;
    sample.controller.abort();
    if (sample.url) {
      audio.pause();
      audio.removeAttribute("src");
      URL.revokeObjectURL(sample.url);
    } else {
      ending = sample;
      hear.disabled = true;
    }
    sample = null;
    hear.textContent = hearLabel();
  }

  // A ready clip and the sample share the pane's audio: a clip that starts stops the sample.
  const chooser = createVoiceChooser({
    root: $("voice-rows"), audio, catalogue, store, recommendFor, clips, ownVoices,
    onSample: () => {
      stopBookSample();
      onSample();
    },
  });

  function hide() {
    seq++;
    stopBookSample();
    chooser.stopClip();
    form.hide();
    pane.hidden = true;
  }
  function close() {
    hide();
    onClose();
  }
  $("voice-close").onclick = close;

  const hearLabel = () => (shown?.mode === "text" ? "Listen" : "Hear it read from your book");
  const clipOf = (c) => (c ? clips.urlFor(c.modelId, language, c.voice) : null);

  /** "Describe a voice" in place of the pane; the pane comes back after Save or Cancel with the saved voice chosen. */
  function openDescribeForm(entry) {
    seq++;
    stopBookSample();
    pane.hidden = true;
    form.open({
      onDone: (voice) => {
        const added = voice && { modelId: entry.id, voice: voiceOptions(entry, language, [voice]).own[0]?.id };
        if (added?.voice) chosen = added;
        const mine = ++seq;
        pane.hidden = false;
        draw(mine).catch((e) => console.error(e));
      },
    });
  }

  /** The chooser's choice: a new voice stops the sample of the old one, and the bar follows. */
  function select(choice, info) {
    stopBookSample();
    chosen = choice;
    chosenInfo = info;
    renderBar();
  }

  let barSeq = 0;
  /** The bar's text and buttons for the chosen voice; the download size waits for the store. */
  async function renderBar() {
    const mine = ++barSeq;
    const mode = shown?.mode;
    const entry = chosenInfo?.entry;
    $("voice-chosen").textContent = entry ? `Chosen: ${entry.name} · ${chosenInfo.label}` : "";
    primaryButton.textContent = mode === "new-book" ? "Start the audiobook" : "Use this voice";
    primaryButton.disabled = !entry;
    const offered = mode === "text" ? !!entry && !clipOf(chosen) : !!entry && !!shown?.bookSample;
    hear.hidden = !offered;
    // A text narration holds the engine: the button is off and the bar says why.
    const working = !!sample && !sample.url;
    const blocked = offered && !working && narrationRuns();
    if (!working) hear.disabled = blocked || ending !== null;
    if (sample) return;
    hear.textContent = hearLabel();
    note.textContent = blocked ? BUSY : "";
    if (blocked || !entry || (mode === "text" && !offered)) return;
    const stored = await store.isStored(entry, entry.voices.some((v) => v.id === chosen.voice) ? chosen.voice : defaultVoice(entry, language)).catch(() => false);
    if (mine !== barSeq || sample) return;
    note.textContent = stored ? "" : `First use downloads ${decimalSize(bytesOf(filesFor(entry, chosen.voice)))}`;
  }

  /** Makes the sample of the chosen voice and plays it; a second click while it works or plays stops it. */
  async function hearChosen() {
    if (sample && !sample.url) {
      // A sample that still works: the button waits for the job to end, so the next job finds the engine free.
      sample.controller.abort();
      note.textContent = "Stopped.";
      hear.disabled = true;
      return;
    }
    if (sample) {
      stopBookSample();
      note.textContent = "Stopped.";
      return;
    }
    // A playing clip gives way to the sample.
    if (chooser.clipPlaying()) chooser.stopClip();
    if (!chosenInfo) return;
    // Listen reads the language's sample sentence; no other language stands in for it.
    if (shown.mode === "text" && sampleFor(language) === null) {
      note.textContent = NO_SAMPLE;
      return;
    }
    const { entry } = chosenInfo;
    const mine = { controller: new AbortController(), url: null };
    sample = mine;
    hear.textContent = "Stop";
    note.textContent = "Starting.";
    const run = shown.mode === "text" ? listen : shown.bookSample;
    try {
      const { wav } = await run({
        entry, language, voice: chosen.voice, signal: mine.controller.signal,
        onProgress: (progress) => {
          if (sample !== mine) return;
          if (progress.phase === "model") note.textContent = downloadLine(progress);
          else if (progress.phase === "speech") note.textContent = "Making the sample.";
        },
      });
      if (sample !== mine) return;
      if (mine.controller.signal.aborted) {
        // Stopped while it was made: the bar already said so, nothing plays.
        sample = null;
        hear.textContent = hearLabel();
        return;
      }
      mine.url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      note.textContent = "";
      audio.src = mine.url;
      audio.onended = () => { if (sample === mine) stopBookSample(); };
      onSample();
      audio.play().catch(() => {});
    } catch (e) {
      if (sample !== mine) return;
      if (e?.name === "AbortError") note.textContent = "Stopped.";
      else {
        console.error(e);
        note.textContent = messageFor(e);
      }
      sample = null;
      hear.textContent = hearLabel();
    } finally {
      if (ending === mine) ending = null;
      hear.disabled = false;
    }
  }
  hear.onclick = () => hearChosen();
  primaryButton.onclick = () => {
    if (!chosen || !shown) return;
    const picked = chosen;
    const { onUse } = shown;
    close();
    onUse(picked);
  };

  /** Shows the chooser; its drawn choice comes to `select`, or nothing when no model speaks the language. */
  async function draw(mine) {
    const { purpose, textLength } = shown;
    const drawn = await chooser.show({
      purpose, language, current: chosen, textLength, onDescribe: openDescribeForm,
      onChoose: (choice, info) => { if (mine === seq) select(choice, info); },
    });
    // A newer drawing also makes this one resolve null: only this pane's own count says "no voice".
    if (mine === seq && drawn === null) select(null, null);
  }

  languageSelect.onchange = async () => {
    const mine = ++seq;
    stopBookSample();
    chooser.stopClip();
    const next = languageSelect.value;
    try {
      const result = await shown.onLanguage(next);
      if (mine !== seq) return;
      language = result.language;
      chosen = result.current;
      chosenInfo = null;
      languageSelect.value = primary(language);
    } catch (e) {
      console.error(e);
      languageSelect.value = primary(language);
    }
    $("voice-for").textContent = `For a ${shown.purpose} in ${languageName(language)}`;
    const drawing = ++seq;
    draw(drawing).catch((e) => console.error(e));
  };

  return {
    /**
     * Shows the pane for a purpose and a language. The primary button closes it, then calls `onUse`.
     * `mode` is "text" (Listen, Use this voice), "book" (Hear it read from your book, Use this voice) or "new-book" (Hear
     * it read from your book, Start the audiobook, and a language list that `onLanguage` follows).
     * @param {{ purpose: "book" | "text", language: string, textLength?: number, current?: Choice, onUse: (choice: Choice) => void,
     *   mode?: "text" | "book" | "new-book", title?: string,
     *   onLanguage?: (language: string) => Promise<{ language: string, current: Choice }>,
     *   bookSample?: (input: { entry: ModelEntry, language: string, voice: string, signal: AbortSignal,
     *     onProgress: (progress: { phase: string, loadedBytes?: number, totalBytes?: number }) => void }) => Promise<{ wav: Uint8Array }> }} options
     */
    openVoicePane(options) {
      onOpen();
      stopBookSample();
      chooser.stopClip();
      form.hide();
      shown = { ...options, mode: options.mode ?? (options.purpose === "text" ? "text" : "book") };
      language = options.language;
      chosen = options.current ?? null;
      chosenInfo = null;
      const mine = ++seq;
      $("voice-title").textContent = options.title ?? "Choose a voice";
      $("voice-for").textContent = `For a ${options.purpose} in ${languageName(options.language)}`;
      const withLanguage = shown.mode === "new-book" && !!options.onLanguage;
      $("voice-language-field").hidden = !withLanguage;
      if (withLanguage) {
        fillLanguages(languageSelect, languagesFor(catalogue, deviceClass()));
        languageSelect.value = primary(language);
      }
      note.textContent = "";
      $("voice-rows").replaceChildren();
      pane.hidden = false;
      renderBar();
      draw(mine).catch((e) => console.error(e));
    },
    hide,
    /** A narration started or ended: the bar shows whether the sample can be made now. */
    jobsChanged() {
      if (!pane.hidden) renderBar();
    },
  };
}
