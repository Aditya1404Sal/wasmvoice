// "Choose a voice" (spec 6.11, "Change voice"): a pane in the right column with the models that speak a language on
// this device, the recommended one first; each row has its speed, size, languages, licence, a voice list and a button.
import { defaultVoice, filesFor } from "../catalogue/catalogue.js";
import { conversionSeconds } from "../device/speeds.js";
import { deviceClass } from "../features.js";
import { languageName } from "./shelf-view.js";
import { messageFor } from "./messages.js";
import { fillVoices, modelLine } from "./text-tool.js";

const $ = (id) => document.getElementById(id);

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
 *   onOpen: () => void,
 *   onClose: () => void,
 * }} options `listen` makes the sample of a voice; `onOpen` hides the other panes; `onClose` shows the pane that was open before
 */
export function createVoicePane({ catalogue, store, recommendFor, listen, onOpen, onClose }) {
  const pane = $("voice-pane");
  const list = $("voice-rows");
  const word = deviceClass() === "phone" ? "phone" : "computer";
  // A newer opening (or a close) makes an older drawing that still reads come to nothing.
  let seq = 0;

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
    pane.hidden = true;
  }
  function close() {
    hide();
    onClose();
  }
  $("voice-close").onclick = close;

  /**
   * @param {Row} row
   * @param {{ language: string, recommended: boolean, stored: boolean, time: string | null, current: Choice | undefined,
   *   onUse: (choice: Choice) => void }} options
   */
  function rowFor(row, { language, recommended, stored, time, current, onUse }) {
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
    fillVoices(select, entry, language);
    if (entry.id === current?.modelId && [...select.options].some((o) => o.value === current.voice)) select.value = current.voice;
    const label = el("label", "", "Voice ");
    label.append(select);
    const use = el("button", "voice-use", "Use this voice");
    use.type = "button";
    use.onclick = () => {
      const choice = { modelId: entry.id, voice: select.value };
      close();
      onUse(choice);
    };
    const listenButton = el("button", "voice-listen", "Listen");
    listenButton.type = "button";
    const sampleLine = el("p", "voice-sample muted small");
    sampleLine.hidden = true;
    listenButton.onclick = () => listenTo({ li, button: listenButton, line: sampleLine, entry, language, voice: select.value });
    const pick = el("div", "voice-pick");
    pick.append(label, listenButton, use);
    li.append(pick, sampleLine);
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

  async function draw({ purpose, language, textLength, current, onUse }, mine) {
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
      return rowFor(row, { language, recommended, stored: stored[i], time, current, onUse });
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
      const mine = ++seq;
      $("voice-for").textContent = `For a ${options.purpose} in ${languageName(options.language)}`;
      list.replaceChildren();
      pane.hidden = false;
      draw(options, mine).catch((e) => console.error(e));
    },
    hide,
  };
}
