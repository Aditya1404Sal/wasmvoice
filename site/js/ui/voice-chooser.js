// The voice chooser: a card for each model that speaks a language on this device, the recommended one first, and
// under them the voice chips of the chosen model. A chip with a ready clip plays it. The voice pane and the Text tab
// each draw one.
import { defaultVoice, filesFor } from "../catalogue/catalogue.js";
import { deviceClass } from "../features.js";
import { takesDescription, voiceOptions } from "../voices/voice-options.js";
import { decimalSize } from "./bytes.js";
import { languageName } from "./language-names.js";
import {
  MAX_CHIPS, QUALITY_DOTS, bookTimeFor, drawnChoice, filterVoices, languagesText, qualityLabel, shownVoices, speedText,
  speedTone, voiceFilters, voiceForModel, voicesText,
} from "./voice-cards.js";

const NO_DESCRIBED_VOICE = "This model cannot use a described voice.";

/**
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 * @typedef {import("../device/recommend.js").Row} Row
 * @typedef {import("../voices/choice.js").Choice} Choice
 * @typedef {import("../voices/choice.js").OwnVoice} OwnVoice
 * @typedef {{ entry: ModelEntry, label: string, how: "drawn" | "card" | "chip" }} ChoiceInfo
 */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, onclick) {
  const b = el("button", className, text);
  b.type = "button";
  b.onclick = onclick;
  return b;
}

/** Appends the parts to the node with " · " between them. */
function joined(node, parts) {
  parts.forEach((part, i) => (i > 0 ? node.append(" · ", part) : node.append(part)));
  return node;
}

const bytesOf = (files) => files.reduce((n, f) => n + f.bytes, 0);

function qualityDots(quality) {
  const dots = el("span", "quality-dots");
  dots.setAttribute("role", "img");
  dots.setAttribute("aria-label", qualityLabel(quality));
  for (let i = 0; i < QUALITY_DOTS; i++) dots.append(el("span", i < quality ? "quality-dot on" : "quality-dot"));
  return dots;
}

function setPlaying(chip, on) {
  chip.classList.toggle("playing", on);
  const mark = chip.querySelector(".voice-chip-play");
  if (mark) mark.textContent = on ? "■" : "▶";
}

/**
 * @param {{
 *   root: HTMLElement,
 *   audio: HTMLAudioElement,
 *   catalogue: { models: ModelEntry[] },
 *   store: { isStored: (entry: ModelEntry, voice?: string) => Promise<boolean> },
 *   recommendFor: (input: { purpose: "book" | "text", language: string }) => { rows: Row[], recommendedId: string | null },
 *   clips?: { urlFor: (modelId: string, language: string, voiceId: string) => string | null },
 *   ownVoices?: () => OwnVoice[],
 *   onSample?: () => void,
 * }} options `root` is the element it draws in (its id prefixes the ids it makes); `audio` plays the clips;
 *   `ownVoices` gives the person's voices as they are now; `onSample` runs when a clip is about to play
 */
export function createVoiceChooser({
  root, audio, catalogue, store, recommendFor, clips = { urlFor: () => null }, ownVoices = () => [], onSample = () => {},
}) {
  const word = deviceClass() === "phone" ? "phone" : "computer";
  // A newer show makes an older one that still reads come to nothing.
  let seq = 0;
  /**
   * @type {{ language: string, rows: Row[], recommendedId: string | null, stored: boolean[], textLength?: number,
   *   onChoose: (choice: Choice, info: ChoiceInfo) => void, onDescribe?: (entry: ModelEntry) => void,
   *   chosen: Choice, remembered: Map<string, string>, filter: string, expanded: boolean } | null} the drawing on view
   */
  let view = null;
  /** @type {{ voice: string } | null} the chip of the chosen model whose clip plays */
  let clip = null;

  function stopClip() {
    if (!clip) return;
    clip = null;
    audio.pause();
    audio.removeAttribute("src");
    root.querySelectorAll(".voice-chip.playing").forEach((c) => setPlaying(c, false));
  }
  audio.addEventListener("ended", stopClip);

  const voicesOf = (entry) => {
    const { builtIn, own } = voiceOptions(entry, view.language, ownVoices());
    return [...builtIn, ...own];
  };
  const rowOf = (modelId) => view.rows.find((r) => r.entry.id === modelId);

  /** Tells the host the chosen voice, with its model and label. */
  function report(how) {
    const { entry } = rowOf(view.chosen.modelId);
    const label = voicesOf(entry).find((v) => v.id === view.chosen.voice)?.label ?? view.chosen.voice;
    view.onChoose(view.chosen, { entry, label, how });
  }

  function markChosen() {
    for (const card of root.querySelectorAll(".model-card")) {
      const on = card.dataset.model === view.chosen.modelId;
      card.classList.toggle("chosen", on);
      card.querySelector(".model-pick").setAttribute("aria-checked", String(on));
    }
    for (const chip of root.querySelectorAll(".voice-chip")) {
      chip.setAttribute("aria-checked", String(chip.dataset.voice === view.chosen.voice));
    }
  }

  /** A click on a card: its model with the voice it remembers, else its default voice. */
  function pickCard(entry) {
    stopClip();
    const voice = voiceForModel({ entry, language: view.language, remembered: view.remembered.get(entry.id), ownVoices: ownVoices() });
    view.chosen = { modelId: entry.id, voice };
    view.filter = "all";
    view.expanded = false;
    root.querySelector(".voice-voices").replaceWith(voicesBox());
    markChosen();
    report("card");
  }

  /** A click on a chip: a playing one stops; any other selects its voice and plays its clip when it has one. */
  function pickChip(chip, entry, voice) {
    if (clip?.voice === voice.id) return stopClip();
    stopClip();
    view.remembered.set(entry.id, voice.id);
    view.chosen = { modelId: entry.id, voice: voice.id };
    markChosen();
    report("chip");
    const url = clips.urlFor(entry.id, view.language, voice.id);
    if (!url) return;
    const mine = { voice: voice.id };
    clip = mine;
    setPlaying(chip, true);
    onSample();
    audio.src = url;
    audio.play().catch(() => { if (clip === mine) stopClip(); });
  }

  function cardFor(row, i) {
    const { entry } = row;
    const { language, recommendedId } = view;
    const card = el("div", "model-card");
    card.dataset.model = entry.id;
    const factsId = `${root.id}-facts-${i}`;

    const pick = el("button", "model-pick");
    pick.type = "button";
    pick.setAttribute("role", "radio");
    pick.setAttribute("aria-describedby", factsId);
    pick.append(el("span", "voice-name", entry.name));
    if (entry.id === recommendedId) pick.append(" ", el("span", "voice-badge", "Recommended"));

    const facts = el("div", "model-facts");
    facts.id = factsId;
    const size = decimalSize(bytesOf(filesFor(entry, defaultVoice(entry, language)))) + (view.stored[i] ? " · on this device" : "");
    const licence = el("a", "voice-licence", entry.licence.name);
    licence.href = entry.licence.url;
    licence.target = "_blank";
    licence.rel = "noopener noreferrer";
    const quality = el("p");
    quality.append(qualityDots(entry.quality));
    facts.append(
      joined(el("p"), [el("span", `voice-speed ${speedTone(row)}`, speedText(row)), el("span", "voice-size", size)]),
      joined(el("p"), [el("span", "voice-languages", languagesText(catalogue, entry)), el("span", "voice-count", voicesText(voicesOf(entry).length))]),
      quality,
      joined(el("p"), [licence, entry.licence.personalUseOnly && el("span", "voice-personal", "Personal use only")].filter(Boolean)),
    );
    const time = bookTimeFor({ rows: view.rows, row, recommendedId, textLength: view.textLength, language });
    const notes = [
      row.bestQualitySlow && el("span", "voice-slow", `Best quality, slow on this ${word}`),
      time && el("span", "voice-time", time),
    ].filter(Boolean);
    if (notes.length > 0) facts.append(joined(el("p", "voice-notes"), notes));

    card.append(pick, facts);
    // The whole card picks its model; its licence link only opens the licence.
    card.addEventListener("click", (event) => {
      if (!event.target.closest(".voice-licence")) pickCard(entry);
    });
    return card;
  }

  function chipFor(entry, voice) {
    const chip = el("button", "voice-chip");
    chip.type = "button";
    chip.setAttribute("role", "radio");
    chip.dataset.voice = voice.id;
    chip.setAttribute("aria-checked", String(voice.id === view.chosen.voice));
    if (clips.urlFor(entry.id, view.language, voice.id)) {
      chip.classList.add("has-clip");
      chip.append(el("span", "voice-chip-play", "▶"), " ");
    }
    chip.append(voice.label);
    if (clip?.voice === voice.id) setPlaying(chip, true);
    chip.onclick = () => pickChip(chip, entry, voice);
    return chip;
  }

  /** The chips of the filter, ten and "N more" unless expanded; the chosen voice may be filtered out. */
  function drawChips(box, entry, voices) {
    const group = box.querySelector(".voice-chips");
    const { shown, more } = shownVoices(filterVoices(voices, view.filter), { expanded: view.expanded, chosenId: view.chosen.voice });
    group.replaceChildren(...shown.map((voice) => chipFor(entry, voice)));
    box.querySelector(".voice-more")?.remove();
    if (more === 0) return;
    group.after(button("voice-more", `${more} more`, () => {
      view.expanded = true;
      drawChips(box, entry, voices);
      group.children[MAX_CHIPS]?.focus();
    }));
  }

  /** The way to a described voice, or the sentence that the model cannot use one. */
  function ownLine(entry) {
    if (!takesDescription(entry)) return el("p", "voice-no-own muted small", NO_DESCRIBED_VOICE);
    const p = el("p", "voice-own");
    const { onDescribe } = view;
    if (onDescribe) {
      p.append(button("voice-describe", "Describe a voice", () => {
        stopClip();
        onDescribe(entry);
      }));
    }
    return p;
  }

  /** The filters, the chips and the described-voice line of the chosen model. */
  function voicesBox() {
    const { entry } = rowOf(view.chosen.modelId);
    const voices = voicesOf(entry);
    const box = el("div", "voice-voices");
    box.dataset.model = entry.id;
    const filters = voiceFilters(voices);
    if (filters.length > 0) {
      const group = el("div", "voice-filters");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "Filter the voices");
      const press = () => buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(filters[i].id === view.filter)));
      const buttons = filters.map((filter) => button("voice-filter", filter.label, () => {
        view.filter = filter.id;
        view.expanded = false;
        press();
        drawChips(box, entry, voices);
      }));
      press();
      group.append(...buttons);
      box.append(group);
    }
    const chips = el("div", "voice-chips");
    chips.setAttribute("role", "radiogroup");
    chips.setAttribute("aria-label", `Voices of ${entry.name}`);
    chips.dataset.model = entry.id;
    box.append(chips, ownLine(entry));
    drawChips(box, entry, voices);
    return box;
  }

  return {
    /**
     * Draws the models for a purpose and a language with the choice that `current` gives (drawnChoice), and tells
     * `onChoose` once with `how: "drawn"`; each click on a card or a chip tells it again.
     * @param {{ purpose: "book" | "text", language: string, current: Choice | null, textLength?: number,
     *   onChoose: (choice: Choice, info: ChoiceInfo) => void, onDescribe?: (entry: ModelEntry) => void }} options
     *   `textLength`: the book's characters, for the time it takes when no model is fast enough
     * @returns {Promise<Choice | null>} the drawn choice; null when no model speaks the language or a newer show came
     */
    async show({ purpose, language, current, textLength, onChoose, onDescribe }) {
      const mine = ++seq;
      // Busy until the newest show has drawn: what is on view may still be an older drawing.
      root.setAttribute("aria-busy", "true");
      try {
        const { rows, recommendedId } = recommendFor({ purpose, language });
        const stored = await Promise.all(rows.map(({ entry }) => store.isStored(entry, defaultVoice(entry, language)).catch(() => false)));
        if (mine !== seq) return null;
        // A clip never outlives the drawing of its chip.
        stopClip();
        if (rows.length === 0) {
          view = null;
          root.replaceChildren(el("p", "voice-none", `No voice on this ${word} speaks ${languageName(language)}.`));
          return null;
        }
        const chosen = drawnChoice({ rows, recommendedId, current, language, ownVoices: ownVoices() });
        view = {
          language, rows, recommendedId, stored, textLength, onChoose, onDescribe, chosen,
          remembered: new Map(current ? [[current.modelId, current.voice]] : []), filter: "all", expanded: false,
        };
        const cards = el("div", "model-cards");
        cards.setAttribute("role", "radiogroup");
        cards.setAttribute("aria-label", "Voice models");
        cards.append(...rows.map((row, i) => cardFor(row, i)));
        root.replaceChildren(cards, voicesBox());
        markChosen();
        report("drawn");
        return chosen;
      } finally {
        if (mine === seq) root.removeAttribute("aria-busy");
      }
    },
    stopClip,
    clipPlaying: () => clip !== null,
  };
}
