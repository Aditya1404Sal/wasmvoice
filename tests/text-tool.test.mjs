import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A minimal DOM: enough of the elements that createTextTool reads and writes.
class Opt {
  constructor(label, value) { this.textContent = label; this.value = value; }
}
class El {
  constructor() { this.children = []; this._value = ""; this.classList = { add() {}, remove() {}, toggle() {} }; this.textContent = ""; }
  replaceChildren(...c) {
    this.children = c;
    if (c.length && c[0] instanceof Opt) this._value = c[0].value;
    else if (!c.length) this._value = "";
    this.textContent = c.map((x) => (typeof x === "string" ? x : x.textContent ?? "")).join("");
  }
  append(...c) { this.children.push(...c); }
  get value() { return this._value; }
  set value(v) {
    // The options of a select, those in an optgroup ("Your voices") included; as in a browser, no such option empties it.
    const options = this.children.flatMap((c) => (c instanceof Opt ? [c] : c.children ?? []));
    if (!(this.children[0] instanceof Opt)) this._value = v;
    else this._value = options.some((o) => o.value === v) ? v : "";
  }
  addEventListener(type, handler) { (this.listeners ??= {})[type] = handler; }
  play() { return Promise.resolve(); }
  pause() {}
  removeAttribute() {}
}
const els = new Map();
globalThis.document = { getElementById: (id) => { if (!els.has(id)) els.set(id, new El()); return els.get(id); }, createElement: () => new El() };
globalThis.Option = Opt;

const { createTextTool, fillLanguages, modelLine } = await import("../site/js/ui/text-tool.js");
const { useCatalogueNames } = await import("../site/js/ui/language-names.js");
const { recommend } = await import("../site/js/device/recommend.js");
const { REFERENCE_SCORE } = await import("../site/js/device/reference.js");
const { findModel } = await import("../site/js/catalogue/catalogue.js");
const { pickModel } = await import("../site/js/voices/choice.js");
const { deviceClass } = await import("../site/js/features.js");
const { sampleFor } = await import("../site/js/text/samples.js");
const { typedSampleText } = await import("../site/js/text/book-sample.js");
const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const $ = (id) => document.getElementById(id);
const KOKORO = "kokoro-82m-q8";
const OMNI = "omnivoice-q8-16";
const DESCRIBED = { id: "v1", name: "Low voice", kind: "description" };

/**
 * @param {{ recommended?: Record<string, string>, described?: any, listen?: Function }} [options] `recommended`: the
 *   recommended model of each language, in place of recommend(); `described`: the voice that "Describe a voice" saves;
 *   `listen`: makes a sample
 * @returns {{ byHand: (code: string) => string, voiceByHand: (id: string) => string, card: (modelId: string, voice: string) => string,
 *   next: () => string, calls: any[], tool: any, storage: Storage, stored: () => any }} byHand picks a language and
 *   returns "model voice" of the next narration; voiceByHand clicks a chip of the shown model; card clicks a model's card;
 *   `calls` holds the options of each chooser.show
 */
function start(stored, ownVoices = [], { recommended, described = null, listen = async () => ({ wav: new Uint8Array(4) }) } = {}) {
  const store = new Map(stored ? [["wasmvoice.choice", JSON.stringify({ text: stored })]] : []);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const recommendFor = ({ purpose, language }) => (recommended
    ? { recommendedId: recommended[language] ?? null }
    : recommend(catalogue, { purpose, language, deviceClass: "computer", score: REFERENCE_SCORE, measured: {} }));
  const calls = [];
  // A chooser that draws nothing: it keeps the options of each show and resolves the current choice.
  const chooser = { show: (options) => { calls.push(options); return Promise.resolve(options.current); }, stopClip() {} };
  let made = null;
  const tool = createTextTool({
    catalogue, storage, recommendFor, ownVoices: () => ownVoices, chooser, openDescribe: (onDone) => onDone(described), listen,
    onSample() {}, onMake: (x) => { made = x; }, onCancel() {},
  });
  const next = () => {
    $("make").onclick();
    return `${made.entry.id} ${made.voice}`;
  };
  return {
    tool,
    storage,
    calls,
    next,
    stored: () => JSON.parse(store.get("wasmvoice.choice") ?? "{}").text ?? null,
    byHand(code) {
      $("language").value = code;
      $("language").onchange();
      return next();
    },
    voiceByHand(id) {
      calls.at(-1).onChoose({ modelId: calls.at(-1).current.modelId, voice: id }, { how: "chip" });
      return next();
    },
    card(modelId, voice) {
      calls.at(-1).onChoose({ modelId, voice }, { how: "card" });
      return next();
    },
  };
}

test("a voice picked by hand on a model the person did not choose is not saved", () => {
  const tool = start({ modelId: "kokoro-82m-q8", voice: "af_heart" });
  // Kokoro cannot speak Korean: the recommendation stands in for it.
  assert.equal(tool.byHand("ko"), "supertonic-3-f16 M1");
  assert.equal(tool.voiceByHand("M2"), "supertonic-3-f16 M2");
  assert.deepEqual(tool.stored(), { modelId: "kokoro-82m-q8", voice: "af_heart" });
  assert.equal(tool.byHand("en"), "kokoro-82m-q8 af_heart");
  // On the chosen model a voice picked by hand is the new choice.
  assert.equal(tool.voiceByHand("af_bella"), "kokoro-82m-q8 af_bella");
  assert.deepEqual(tool.stored(), { modelId: "kokoro-82m-q8", voice: "af_bella" });
});

test("a voice picked by hand when no choice is stored is saved", () => {
  const tool = start(null, [], { recommended: { en: "supertonic-3-f16" } });
  assert.equal(tool.byHand("en"), "supertonic-3-f16 M1");
  assert.equal(tool.stored(), null);
  assert.equal(tool.voiceByHand("F2"), "supertonic-3-f16 F2");
  assert.deepEqual(tool.stored(), { modelId: "supertonic-3-f16", voice: "F2" });
});

test("the device score does not replace a voice picked by hand", () => {
  const recommended = { en: "supertonic-3-f16" };
  const tool = start(null, [], { recommended });
  assert.equal(tool.byHand("en"), "supertonic-3-f16 M1");
  assert.equal(tool.voiceByHand("F2"), "supertonic-3-f16 F2");
  recommended.en = "kokoro-82m-q8";
  tool.tool.deviceKnown();
  $("make").onclick();
  assert.equal(tool.voiceByHand("F2"), "supertonic-3-f16 F2");
});

test("a voice picked by hand stays on a new model that has it", () => {
  const tool = start(null, [], { recommended: { en: "pocket-tts-en-q8", fr: "pocket-tts-fr-q8" } });
  assert.equal(tool.byHand("en"), "pocket-tts-en-q8 alba");
  assert.equal(tool.voiceByHand("marius"), "pocket-tts-en-q8 marius");
  assert.equal(tool.byHand("fr"), "pocket-tts-fr-q8 marius");
});

test("no stored choice: English after Chinese is the recommendation again, not Kokoro", () => {
  const tool = start(null);
  assert.match(tool.byHand("zh"), /^kokoro-82m-q8 /);
  assert.equal(tool.byHand("en"), "supertonic-3-f16 M1");
});

test("no stored choice: English after Swahili (OmniVoice) is the recommendation again", () => {
  const tool = start(null);
  assert.match(tool.byHand("sw"), /^omnivoice-q8-16 /);
  assert.equal(tool.byHand("en"), "supertonic-3-f16 M1");
});

test("a stored Kokoro choice stays across Chinese and English", () => {
  const tool = start({ modelId: "kokoro-82m-q8", voice: "af_heart" });
  assert.match(tool.byHand("zh"), /^kokoro-82m-q8 /);
  assert.equal(tool.byHand("en"), "kokoro-82m-q8 af_heart");
});

test("a stored described voice stays, under Your voices", () => {
  const tool = start({ modelId: "omnivoice-q8-16", voice: "own:v1" }, [{ id: "v1", name: "Test voice", kind: "description" }]);
  assert.equal(tool.byHand("en"), "omnivoice-q8-16 own:v1");
  assert.deepEqual(tool.calls.at(-1).current, { modelId: "omnivoice-q8-16", voice: "own:v1" });
});

test("a stored own voice that is gone gives the model's default voice", () => {
  const tool = start({ modelId: "omnivoice-q8-16", voice: "own:v1" });
  assert.equal(tool.byHand("en"), "omnivoice-q8-16 auto");
});

test("a stored voice made from a recording is not offered: the model's default voice", () => {
  const tool = start({ modelId: "pocket-tts-en-q8", voice: "own:v1" }, [{ id: "v1", name: "Recorded", kind: "clip", transcript: "Hello." }]);
  assert.equal(tool.byHand("en"), "pocket-tts-en-q8 alba");
  assert.deepEqual(tool.calls.at(-1).current, { modelId: "pocket-tts-en-q8", voice: "alba" });
});

test("a card click saves the choice for texts", () => {
  const tool = start(null, [], { recommended: { en: "supertonic-3-f16" } });
  assert.equal(tool.byHand("en"), "supertonic-3-f16 M1");
  assert.equal(tool.card(KOKORO, "af_bella"), "kokoro-82m-q8 af_bella");
  assert.deepEqual(tool.stored(), { modelId: KOKORO, voice: "af_bella" });
  assert.equal(tool.next(), "kokoro-82m-q8 af_bella");
});

test("a drawn choice changes the next narration and saves nothing", () => {
  const tool = start(null, [], { recommended: { en: "supertonic-3-f16" } });
  assert.equal(tool.byHand("en"), "supertonic-3-f16 M1");
  tool.calls.at(-1).onChoose({ modelId: KOKORO, voice: "af_sky" }, { how: "drawn" });
  assert.equal(tool.next(), "kokoro-82m-q8 af_sky");
  assert.equal(tool.stored(), null);
});

test("the chooser gets the Text tool's purpose, language and choice", () => {
  const tool = start(null);
  const { purpose, language, current } = tool.calls[0];
  const recommendation = recommend(catalogue, { purpose: "text", language: "en", deviceClass: "computer", score: REFERENCE_SCORE, measured: {} });
  const picked = pickModel(catalogue, { language: "en", deviceClass: deviceClass(), choice: null, ownVoices: [], recommendation });
  assert.deepEqual({ purpose, language, current }, { purpose: "text", language: "en", current: picked });
});

test("a described voice made in the Text tab becomes the choice", () => {
  const tool = start(null, [DESCRIBED], { described: DESCRIBED });
  tool.byHand("en");
  tool.calls.at(-1).onDescribe(findModel(catalogue, OMNI));
  assert.deepEqual(tool.stored(), { modelId: OMNI, voice: "own:v1" });
  assert.equal(tool.next(), "omnivoice-q8-16 own:v1");
  assert.deepEqual(tool.calls.at(-1).current, { modelId: OMNI, voice: "own:v1" });
});

/** A `listen` that records its input and makes a tiny WAV. */
function fakeListen() {
  const heard = [];
  return { heard, listen: async (input) => { heard.push(input); return { wav: new Uint8Array(4) }; } };
}
/** Clicks Hear it and lets the sample's promises settle. */
async function hearIt() {
  $("text-hear").onclick();
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
const paragraph = (n) => Array.from({ length: 6 }, (_, i) => `Paragraph ${n} has sentence ${i}, and it goes on for a little while longer.`).join(" ");

test("Hear it reads the first lines of the typed text in the chosen voice", async () => {
  const { heard, listen } = fakeListen();
  const tool = start(null, [], { recommended: { en: "supertonic-3-f16" }, listen });
  tool.byHand("en");
  tool.card(KOKORO, "af_bella");
  const box = [1, 2, 3].map(paragraph).join("\n\n");
  $("text").value = box;
  await hearIt();
  assert.equal(heard.length, 1);
  const [{ entry, voice, language, text }] = heard;
  assert.deepEqual({ entry: entry.id, voice, language }, { entry: KOKORO, voice: "af_bella", language: "en" });
  assert.equal(text, typedSampleText(box, findModel(catalogue, KOKORO), "en"));
  assert.ok(text.length > 0 && text.length < box.length, `the sample has ${text.length} of ${box.length} characters`);
});

test("Hear it with an empty box reads the sample sentence", async () => {
  const { heard, listen } = fakeListen();
  const tool = start(null, [], { listen });
  tool.byHand("en");
  $("text").value = "";
  await hearIt();
  assert.deepEqual(heard.map((h) => h.text), [sampleFor("en")]);
});

test("Hear it in a language with no sample sentence and an empty box says so", async () => {
  const { heard, listen } = fakeListen();
  const tool = start(null, [], { listen });
  tool.byHand("sw");
  $("text").value = "";
  await hearIt();
  assert.deepEqual(heard, []);
  assert.equal($("status").textContent, "No sample sentence for this language.");
});

test("Hear it works for a described voice", async () => {
  const { heard, listen } = fakeListen();
  const tool = start({ modelId: OMNI, voice: "own:v1" }, [DESCRIBED], { listen });
  assert.equal(tool.byHand("en"), "omnivoice-q8-16 own:v1");
  $("text").value = "";
  await hearIt();
  assert.deepEqual(heard.map((h) => [h.entry.id, h.voice]), [[OMNI, "own:v1"]]);
});

test("a narration that starts while a sample plays stops the sample", async () => {
  const { listen } = fakeListen();
  const tool = start(null, [], { listen });
  tool.byHand("en");
  $("text").value = "";
  await hearIt();
  assert.equal($("text-hear").textContent, "Stop", "the sample does not play");
  tool.tool.setBusy(true);
  assert.deepEqual({ label: $("text-hear").textContent, disabled: $("text-hear").disabled }, { label: "Hear it", disabled: true });
  tool.tool.setBusy(false);
  assert.equal($("text-hear").disabled, false);
});

test("a sample that cannot play says so", async () => {
  const { listen } = fakeListen();
  const audio = $("text-sample-audio");
  audio.play = () => Promise.reject(new DOMException("The play() request was not allowed.", "NotAllowedError"));
  try {
    const tool = start(null, [], { listen });
    tool.byHand("en");
    $("text").value = "";
    await hearIt();
    assert.deepEqual({ label: $("text-hear").textContent, status: $("status").textContent },
      { label: "Hear it", status: "The sample could not play. Press Hear it again." });
  } finally {
    delete audio.play;
  }
});

test("Hear it says when its sample waits for a converting book", async () => {
  let finish = () => {};
  const listen = async ({ onProgress }) => {
    onProgress({ phase: "waiting" });
    await new Promise((resolve) => { finish = resolve; });
    return { wav: new Uint8Array(4) };
  };
  const tool = start(null, [], { listen });
  tool.byHand("en");
  $("text").value = "";
  await hearIt();
  assert.equal($("status").textContent, "Waiting: a book is converting. The sample comes next.");
  finish();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal($("status").textContent, "");
  // Stop: the sample ends.
  $("text-hear").onclick();
});

test("the language lists have no bare code and no name twice", () => {
  useCatalogueNames(catalogue);
  const select = new El();
  const codes = [...new Set(catalogue.models.flatMap((m) => Object.keys(m.languages ?? {})))];
  fillLanguages(select, codes);
  const labels = select.children.map((o) => o.textContent);
  assert.equal(labels.length, 641);
  assert.deepEqual(labels.filter((label, i) => labels.indexOf(label) !== i), []);
  assert.deepEqual(select.children.filter((o) => o.textContent === o.value), []);
});

/** A language detector whose answers the test gives: `answer(language)` settles the oldest open detect. */
function fakeDetector() {
  const open = [];
  globalThis.LanguageDetector = {
    availability: async () => "available",
    create: async () => ({ detect: (text) => new Promise((resolve) => open.push({ text, resolve })) }),
  };
  return { open, answer: (language) => open.shift().resolve([{ detectedLanguage: language, confidence: 0.95 }]) };
}
const typeText = (value) => {
  $("text").value = value;
  $("text").listeners.input();
};
/** Runs the timers that are due, then lets the guess's promises settle. */
const after = async (t, ms) => {
  t.mock.timers.tick(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test("the Text tool guesses once the typing stops, from the last text", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const detector = fakeDetector();
  try {
    start(null);
    $("language").value = "en";
    typeText("Bonjour");
    await after(t, 300);
    typeText("Bonjour à tous");
    await after(t, 499);
    assert.equal(detector.open.length, 0, "no guess while the typing goes on");
    await after(t, 1);
    assert.deepEqual(detector.open.map((d) => d.text), ["Bonjour à tous"]);
    detector.answer("fr");
    await after(t, 0);
    assert.equal($("language").value, "fr");
  } finally {
    delete globalThis.LanguageDetector;
  }
});

test("a guess for a text that changed meanwhile, or after a language chosen by hand, changes nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const detector = fakeDetector();
  try {
    const tool = start(null);
    $("language").value = "en";
    typeText("Hola a todos");
    await after(t, 500);
    typeText("Hola a todos, amigos");
    detector.answer("es");
    await after(t, 0);
    assert.equal($("language").value, "en", "a stale guess");

    // The newer text's guess, answered after a choice by hand.
    await after(t, 500);
    tool.byHand("de");
    detector.answer("es");
    await after(t, 0);
    assert.equal($("language").value, "de");
    typeText("Hola otra vez");
    await after(t, 500);
    assert.equal(detector.open.length, 0, "no guess after a choice by hand");

    // An empty text starts the guessing again; a language no model speaks is not taken.
    typeText("");
    typeText("Halló öll");
    await after(t, 500);
    detector.answer("fo");
    await after(t, 0);
    assert.equal($("language").value, "de");
    typeText("Halló öll saman");
    await after(t, 500);
    detector.answer("it");
    await after(t, 0);
    assert.equal($("language").value, "it");
  } finally {
    delete globalThis.LanguageDetector;
  }
});

test("the model line is in decimal MB", () => {
  assert.equal(modelLine({ loadedBytes: 150_000_000, totalBytes: 312_785_732 }), "Getting the voice model: 150 MB of 313 MB (one time)");
});
