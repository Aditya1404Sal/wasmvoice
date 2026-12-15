// "Choose a voice" (spec 6.11, "Change voice"): a pane in the right column with the models that speak a language on
// this device, the recommended one first; each row has its speed, size, languages, licence and one chip for each voice.
// A chip with a ready clip plays it. One bar at the bottom holds the chosen voice and the buttons of the use.
// A model that takes a described voice (OmniVoice) lists the person's voices and opens "Describe a voice"
// (own-voice-form.js) from its row.
import { defaultVoice, filesFor, languagesFor, primary } from "../catalogue/catalogue.js";
import { conversionSeconds } from "../device/speeds.js";
import { deviceClass } from "../features.js";
import { sampleFor } from "../text/samples.js";
import { takesDescription, voiceOptions } from "../voices/voice-options.js";
import { languageName } from "./shelf-view.js";
import { BUSY, messageFor } from "./messages.js";
import { decimalSize } from "./bytes.js";
import { fillLanguages } from "./text-tool.js";
import { createOwnVoiceForm } from "./own-voice-form.js";

const $ = (id) => document.getElementById(id);
const NO_DESCRIBED_VOICE = "This model cannot use a described voice.";
// Only Listen (the Text tool) reads a sample sentence; a book's Hear reads the book itself.
const NO_SAMPLE = "No sample sentence for this language.";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {import("../device/recommend.js").Row} Row
 * @typedef {{ modelId: string, voice: string }} Choice
 */

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const bytesOf = (files) => files.reduce((n, f) => n + f.bytes, 0);

/** The download line of the bar, in the decimal sizes of the rows. */
const downloadLine = ({ loadedBytes, totalBytes }) =>
  `Getting the voice model: ${decimalSize(loadedBytes)} of ${decimalSize(totalBytes)} (one time)`;

/** @param {Row} row */
const speedText = ({ speed, kind }) => (kind === "unknown" ? "speed unknown" : `${Number(speed.toFixed(1))}x real time (${kind})`);

/** The languages of the model over all its entries: PocketTTS has one entry for each language. */
function languagesText(catalogue, entry) {
  const n = new Set(catalogue.models.filter((m) => m.family === entry.family).flatMap((m) => Object.keys(m.languages))).size;
  return `${n} ${n === 1 ? "language" : "languages"}`;
}

/** @param {number} seconds @returns {string} "About 2 h 5 min for this book"; under an hour "About 40 min for this book" */
function bookTime(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return `About ${hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`} for this book`;
}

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
  const list = $("voice-rows");
  const audio = $("voice-audio");
  const hear = $("voice-hear");
  const primaryButton = $("voice-primary");
  const note = $("voice-bar-note");
  const languageSelect = $("voice-language");
  const word = deviceClass() === "phone" ? "phone" : "computer";
  const form = createOwnVoiceForm({ save: saveVoice });
  // A newer opening (or a close) makes an older drawing that still reads come to nothing.
  let seq = 0;
  /** @type {any} the options of the pane that is open, for the way back from "Describe a voice" */
  let shown = null;
  let language = "";
  /** @type {Choice | null} the voice in the bar */
  let chosen = null;
  /** @type {Map<string, { row: Row, stored: boolean }>} the rows that are drawn */
  let rowsById = new Map();

  /** @type {{ controller: AbortController, url: string | null, chip: HTMLElement | null } | null} the sample that works or plays */
  let sample = null;
  /** A stopped sample whose job still runs: Listen waits for its end, so the next job finds the engine free. */
  let ending = null;
  function stopSample() {
    sample?.controller.abort();
    if (sample && !sample.url && !sample.chip) {
      ending = sample;
      hear.disabled = true;
    }
    audio.pause();
    audio.removeAttribute("src");
    if (sample?.url?.startsWith("blob:")) URL.revokeObjectURL(sample.url);
    list.querySelectorAll(".voice-chip.playing").forEach((c) => setPlaying(c, false));
    sample = null;
    hear.textContent = hearLabel();
  }
  function setPlaying(chip, on) {
    chip.classList.toggle("playing", on);
    const mark = chip.querySelector(".voice-chip-play");
    if (mark) mark.textContent = on ? "■" : "▶";
  }

  function hide() {
    seq++;
    stopSample();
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
    stopSample();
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

  function button(className, text, onclick) {
    const b = el("button", className, text);
    b.type = "button";
    b.onclick = onclick;
    return b;
  }

  /** The row's way to a described voice, or the sentence that the model cannot use one. */
  function ownLine(entry) {
    if (!takesDescription(entry)) return el("p", "voice-no-own muted small", NO_DESCRIBED_VOICE);
    const p = el("p", "voice-own");
    p.append(button("voice-describe", "Describe a voice", () => openDescribeForm(entry)));
    return p;
  }

  /** A click on a chip: a playing one stops, one with a clip plays it, and any chip selects its voice. */
  function pickChip(chip, entry, voice) {
    const url = clips.urlFor(entry.id, language, voice.id);
    if (chip.classList.contains("playing")) return stopSample();
    stopSample();
    select({ modelId: entry.id, voice: voice.id });
    if (!url) return;
    sample = { controller: new AbortController(), url, chip };
    setPlaying(chip, true);
    audio.src = url;
    audio.onended = () => { if (sample?.chip === chip) stopSample(); };
    onSample();
    audio.play().catch(() => { if (sample?.chip === chip) stopSample(); });
  }

  function chipsFor(entry) {
    const group = el("div", "voice-chips");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", `Voices of ${entry.name}`);
    for (const voice of voicesOf(entry)) {
      const chip = el("button", "voice-chip");
      chip.type = "button";
      chip.setAttribute("role", "radio");
      chip.dataset.voice = voice.id;
      chip.setAttribute("aria-checked", "false");
      if (clips.urlFor(entry.id, language, voice.id)) {
        chip.classList.add("has-clip");
        chip.append(el("span", "voice-chip-play", "▶"), " ");
      }
      chip.append(voice.label);
      chip.onclick = () => pickChip(chip, entry, voice);
      group.append(chip);
    }
    return group;
  }

  /**
   * @param {Row} row
   * @param {{ recommended: boolean, stored: boolean, time: string | null }} options
   */
  function rowFor(row, { recommended, stored, time }) {
    const { entry } = row;
    const li = el("li", "voice-row");
    li.dataset.model = entry.id;

    const head = el("p", "voice-head");
    head.append(el("span", "voice-name", entry.name));
    if (recommended) head.append(" ", el("span", "voice-badge", "Recommended"));

    const licence = el("a", "voice-licence", entry.licence.name);
    licence.href = entry.licence.url;
    licence.target = "_blank";
    licence.rel = "noopener noreferrer";
    const size = decimalSize(bytesOf(filesFor(entry, defaultVoice(entry, language)))) + (stored ? " · on this device" : "");
    const facts = el("p", "voice-facts muted small");
    facts.append(el("span", "voice-speed", speedText(row)), " · ", el("span", "voice-size", size), " · ",
      el("span", "voice-languages", languagesText(catalogue, entry)), " · ", licence);
    li.append(head, facts);

    const notes = [
      entry.licence.personalUseOnly && el("span", "voice-personal", "Personal use only"),
      row.bestQualitySlow && el("span", "voice-slow", `Best quality, slow on this ${word}`),
      time && el("span", "voice-time", time),
    ].filter(Boolean);
    if (notes.length > 0) {
      const p = el("p", "voice-notes small");
      notes.forEach((n, i) => (i > 0 ? p.append(" · ", n) : p.append(n)));
      li.append(p);
    }
    li.append(chipsFor(entry), ownLine(entry));
    return li;
  }

  const voicesOf = (entry) => {
    const { builtIn, own } = voiceOptions(entry, language, ownVoices());
    return [...builtIn, ...own];
  };
  const voiceLabel = (entry, voiceId) => voicesOf(entry).find((v) => v.id === voiceId)?.label ?? voiceId;

  /** Marks the chip, then fills the bar for the chosen voice. */
  function select(next) {
    chosen = next;
    for (const chip of list.querySelectorAll(".voice-chip")) {
      const on = chip.closest(".voice-row").dataset.model === next?.modelId && chip.dataset.voice === next?.voice;
      chip.setAttribute("aria-checked", String(on));
    }
    renderBar();
  }

  let barSeq = 0;
  /** The bar's text and buttons for the chosen voice; the download size waits for the store. */
  async function renderBar() {
    const mine = ++barSeq;
    const mode = shown?.mode;
    const found = chosen && rowsById.get(chosen.modelId);
    $("voice-chosen").textContent = found ? `Chosen: ${found.row.entry.name} · ${voiceLabel(found.row.entry, chosen.voice)}` : "";
    primaryButton.textContent = mode === "new-book" ? "Start the audiobook" : "Use this voice";
    primaryButton.disabled = !found;
    const offered = mode === "text" ? !!found && !clipOf(chosen) : !!found && !!shown?.bookSample;
    hear.hidden = !offered;
    // A text narration holds the engine: the button is off and the bar says why.
    const working = !!sample && !sample.url && !sample.chip;
    const blocked = offered && !working && narrationRuns();
    if (!working) hear.disabled = blocked || ending !== null;
    if (!sample) hear.textContent = hearLabel();
    if (sample && !sample.chip) return;
    note.textContent = blocked ? BUSY : "";
    if (blocked || !found || (mode === "text" && !offered)) return;
    const stored = await store.isStored(found.row.entry, found.row.entry.voices.some((v) => v.id === chosen.voice) ? chosen.voice : defaultVoice(found.row.entry, language)).catch(() => false);
    if (mine !== barSeq || (sample && !sample.chip)) return;
    note.textContent = stored ? "" : `First use downloads ${decimalSize(bytesOf(filesFor(found.row.entry, chosen.voice)))}`;
  }

  /** Makes the sample of the chosen voice and plays it; a second click while it works or plays stops it. */
  async function hearChosen() {
    if (sample && !sample.url && !sample.chip) {
      // A sample that still works: the button waits for the job to end, so the next job finds the engine free.
      sample.controller.abort();
      note.textContent = "Stopped.";
      hear.disabled = true;
      return;
    }
    if (sample) {
      const clip = !!sample.chip;
      stopSample();
      // A playing chip clip gives way to the book sample; any other sample just stops.
      if (!clip || shown.mode === "text") {
        note.textContent = "Stopped.";
        return;
      }
    }
    const found = rowsById.get(chosen?.modelId);
    if (!found) return;
    // Listen reads the language's sample sentence; no other language stands in for it.
    if (shown.mode === "text" && sampleFor(language) === null) {
      note.textContent = NO_SAMPLE;
      return;
    }
    const { entry } = found.row;
    const mine = { controller: new AbortController(), url: null, chip: null };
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
      audio.onended = () => { if (sample === mine) stopSample(); };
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

  async function draw(mine) {
    const { purpose, textLength } = shown;
    const { rows, recommendedId } = recommendFor({ purpose, language });
    const stored = await Promise.all(rows.map(({ entry }) => store.isStored(entry, defaultVoice(entry, language)).catch(() => false)));
    if (mine !== seq) return;
    rowsById = new Map(rows.map((row, i) => [row.entry.id, { row, stored: stored[i] }]));
    if (rows.length === 0) {
      list.replaceChildren(el("li", "voice-none", `No voice on this ${word} speaks ${languageName(language)}.`));
      select(null);
      return;
    }
    // No model is fast enough: the recommended one (the fastest) says how long the book takes.
    const slow = Number.isFinite(textLength) && !rows.some((r) => r.fastEnough);
    list.replaceChildren(...rows.map((row, i) => {
      const recommended = row.entry.id === recommendedId;
      const time = recommended && slow ? bookTime(conversionSeconds({ textLength, speed: row.speed, language })) : null;
      return rowFor(row, { recommended, stored: stored[i], time });
    }));
    // The voice stays when its model is drawn and has it; else the recommended row's default voice.
    const has = (c) => c && rowsById.has(c.modelId) && voicesOf(rowsById.get(c.modelId).row.entry).some((v) => v.id === c.voice);
    const first = rowsById.get(recommendedId) ?? rowsById.values().next().value;
    select(has(chosen) ? chosen : { modelId: first.row.entry.id, voice: defaultVoice(first.row.entry, language) });
  }

  languageSelect.onchange = async () => {
    const mine = ++seq;
    stopSample();
    const next = languageSelect.value;
    try {
      const result = await shown.onLanguage(next);
      if (mine !== seq) return;
      language = result.language;
      chosen = result.current;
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
      stopSample();
      form.hide();
      shown = { ...options, mode: options.mode ?? (options.purpose === "text" ? "text" : "book") };
      language = options.language;
      chosen = options.current ?? null;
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
      list.replaceChildren();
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
