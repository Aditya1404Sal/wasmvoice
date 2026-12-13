// "Choose a voice" (spec 6.11, "Change voice"): a pane in the right column with the models that speak a language on
// this device, the recommended one first; each row has its speed, size, languages, licence, a voice list and a button.
// Models that can use the person's own voices list them and open "Add your voice" (own-voice-form.js) from the row.
import { defaultVoice, filesFor } from "../catalogue/catalogue.js";
import { conversionSeconds } from "../device/speeds.js";
import { deviceClass } from "../features.js";
import { voiceOptions, clipNeedsWords } from "../voices/voice-options.js";
import { languageName } from "./shelf-view.js";
import { messageFor } from "./messages.js";
import { fillVoices, modelLine, PREPARING } from "./text-tool.js";
import { createOwnVoiceForm } from "./own-voice-form.js";

const $ = (id) => document.getElementById(id);
const NO_OWN_VOICE = "This model cannot use your own voice.";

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

const megabytes = (files) => `${Math.round(files.reduce((n, f) => n + f.bytes, 0) / 1048576)} MB`;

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
 *   ownVoices?: () => import("./choice.js").OwnVoice[],
 *   saveVoice: Parameters<typeof createOwnVoiceForm>[0]["save"],
 *   onOpen: () => void,
 *   onClose: () => void,
 * }} options `listen` makes the sample of a voice; `ownVoices` gives the person's voices as they are now; `saveVoice`
 *   adds one; `onOpen` hides the other panes; `onClose` shows the pane that was open before
 */
export function createVoicePane({ catalogue, store, recommendFor, listen, ownVoices = () => [], saveVoice, onOpen, onClose }) {
  const pane = $("voice-pane");
  const list = $("voice-rows");
  const word = deviceClass() === "phone" ? "phone" : "computer";
  const form = createOwnVoiceForm({ save: saveVoice });
  // A newer opening (or a close) makes an older drawing that still reads come to nothing.
  let seq = 0;
  /** @type {any} the options of the pane that is open, for the way back from "Add your voice" */
  let shown = null;

  /** @type {{ controller: AbortController, url: string | null } | null} the sample that works or plays */
  let sample = null;
  function stopSample() {
    sample?.controller.abort();
    for (const audio of list.querySelectorAll("audio")) {
      audio.pause();
      audio.remove();
    }
    if (sample?.url) URL.revokeObjectURL(sample.url);
    sample = null;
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

  /**
   * "Add your voice" or "Describe a voice" in place of the pane; the pane comes back after Save or Cancel, and a
   * saved voice is selected in the row it came from.
   */
  function addVoice(entry, language, kind) {
    seq++;
    stopSample();
    pane.hidden = true;
    form.open({
      language, kind, needsWords: kind === "clip" && clipNeedsWords(entry),
      onDone: (voice) => {
        const added = voice && { modelId: entry.id, voice: voiceOptions(entry, language, [voice]).own[0]?.id };
        const mine = ++seq;
        pane.hidden = false;
        draw({ ...shown, added }, mine).catch((e) => console.error(e));
      },
    });
  }

  function button(className, text, onclick) {
    const b = el("button", className, text);
    b.type = "button";
    b.onclick = onclick;
    return b;
  }

  /** The row's way to the person's own voices, or the sentence that the model cannot use them. */
  function ownLine(entry, language) {
    const { clone, design } = entry.features ?? {};
    if (!clone && !design) return el("p", "voice-no-own muted small", NO_OWN_VOICE);
    const p = el("p", "voice-own");
    if (clone) p.append(button("voice-add", "Add your voice", () => addVoice(entry, language, "clip")));
    if (design) p.append(button("voice-describe", "Describe a voice", () => addVoice(entry, language, "description")));
    return p;
  }

  /**
   * @param {Row} row
   * @param {{ language: string, recommended: boolean, stored: boolean, time: string | null, current: Choice | undefined,
   *   added: Choice | null | undefined, onUse: (choice: Choice) => void }} options `added` is a voice just saved
   */
  function rowFor(row, { language, recommended, stored, time, current, added, onUse }) {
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
    const size = megabytes(filesFor(entry, defaultVoice(entry, language))) + (stored ? " · on this device" : "");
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
      notes.forEach((note, i) => (i > 0 ? p.append(" · ", note) : p.append(note)));
      li.append(p);
    }

    const select = el("select", "voice-voice");
    fillVoices(select, entry, language, ownVoices());
    const selected = [added, current].find((c) => c?.modelId === entry.id && [...select.options].some((o) => o.value === c.voice));
    if (selected) select.value = selected.voice;
    const label = el("label", "", "Voice ");
    label.append(select);
    const use = button("voice-use", "Use this voice", () => {
      const choice = { modelId: entry.id, voice: select.value };
      close();
      onUse(choice);
    });
    const sampleLine = el("p", "voice-sample muted small");
    sampleLine.hidden = true;
    const listenButton = button("voice-listen", "Listen", () =>
      listenTo({ li, button: listenButton, line: sampleLine, entry, language, voice: select.value }));
    const pick = el("div", "voice-pick");
    pick.append(label, listenButton, use);
    li.append(pick, sampleLine, ownLine(entry, language));
    return li;
  }

  /** Makes the sample of the row's voice and plays it in the row; a second click while it works stops it. */
  async function listenTo({ li, button, line, entry, language, voice }) {
    if (sample && !sample.url && button.textContent === "Stop") {
      stopSample();
      line.textContent = "Stopped.";
      return;
    }
    stopSample();
    for (const other of list.querySelectorAll(".voice-listen")) {
      other.disabled = other !== button;
      if (other !== button) other.textContent = "Listen";
    }
    list.querySelectorAll(".voice-sample").forEach((p) => { p.hidden = true; p.replaceChildren(); });
    const mine = { controller: new AbortController(), url: null };
    sample = mine;
    button.textContent = "Stop";
    line.hidden = false;
    line.textContent = "Starting.";
    try {
      const { wav } = await listen({
        entry, language, voice, signal: mine.controller.signal,
        onProgress: (progress) => {
          if (sample !== mine) return;
          if (progress.phase === "model") line.textContent = modelLine(progress);
          else if (progress.phase === "voice") line.textContent = PREPARING;
          else if (progress.phase === "speech") line.textContent = "Making the sample.";
        },
      });
      if (sample !== mine) return;
      mine.url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
      const audio = document.createElement("audio");
      audio.className = "voice-audio";
      audio.controls = true;
      audio.src = mine.url;
      line.replaceChildren(audio);
      audio.play().catch(() => {});
    } catch (e) {
      if (sample !== mine) return;
      line.textContent = e?.name === "AbortError" ? "Stopped." : (console.error(e), messageFor(e));
      if (e?.name === "AbortError") sample = null;
    } finally {
      if ((sample === mine || sample === null) && list.contains(li)) {
        button.textContent = "Listen";
        for (const other of list.querySelectorAll(".voice-listen")) other.disabled = false;
      }
    }
  }

  async function draw({ purpose, language, textLength, current, added, onUse }, mine) {
    const { rows, recommendedId } = recommendFor({ purpose, language });
    const stored = await Promise.all(rows.map(({ entry }) => store.isStored(entry, defaultVoice(entry, language)).catch(() => false)));
    if (mine !== seq) return;
    if (rows.length === 0) {
      list.replaceChildren(el("li", "voice-none", `No voice on this ${word} speaks ${languageName(language)}.`));
      return;
    }
    // No model is fast enough: the recommended one (the fastest) says how long the book takes.
    const slow = Number.isFinite(textLength) && !rows.some((r) => r.fastEnough);
    list.replaceChildren(...rows.map((row, i) => {
      const recommended = row.entry.id === recommendedId;
      const time = recommended && slow ? bookTime(conversionSeconds({ textLength, speed: row.speed })) : null;
      return rowFor(row, { language, recommended, stored: stored[i], time, current, added, onUse });
    }));
  }

  return {
    /**
     * Shows the pane for a purpose and a language. `Use this voice` closes it, then calls `onUse`.
     * @param {{ purpose: "book" | "text", language: string, textLength?: number, current?: Choice, onUse: (choice: Choice) => void }} options
     */
    openVoicePane(options) {
      onOpen();
      stopSample();
      form.hide();
      shown = options;
      const mine = ++seq;
      $("voice-for").textContent = `For a ${options.purpose} in ${languageName(options.language)}`;
      list.replaceChildren();
      pane.hidden = false;
      draw(options, mine).catch((e) => console.error(e));
    },
    hide,
  };
}
