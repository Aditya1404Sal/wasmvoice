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
}
const els = new Map();
globalThis.document = { getElementById: (id) => { if (!els.has(id)) els.set(id, new El()); return els.get(id); }, createElement: () => new El() };
globalThis.Option = Opt;

const { createTextTool, fillLanguages } = await import("../site/js/ui/text-tool.js");
const { useCatalogueNames } = await import("../site/js/ui/language-names.js");
const { recommend } = await import("../site/js/device/recommend.js");
const { REFERENCE_SCORE } = await import("../site/js/device/reference.js");
const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const $ = (id) => document.getElementById(id);

/**
 * @param {{ recommended?: Record<string, string> }} [options] the recommended model of each language, in place of recommend()
 * @returns {{ byHand: (code: string) => string, voiceByHand: (id: string) => string, tool: any, storage: Storage,
 *   stored: () => any }} byHand picks a language and returns "model voice" of the next narration; voiceByHand picks a voice
 */
function start(stored, ownVoices = [], { recommended } = {}) {
  const store = new Map(stored ? [["wasmvoice.choice", JSON.stringify({ text: stored })]] : []);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const recommendFor = ({ purpose, language }) => (recommended
    ? { recommendedId: recommended[language] ?? null }
    : recommend(catalogue, { purpose, language, deviceClass: "computer", score: REFERENCE_SCORE, measured: {} }));
  let made = null;
  const tool = createTextTool({ catalogue, storage, recommendFor, ownVoices: () => ownVoices, openVoicePane() {}, onMake: (x) => { made = x; }, onCancel() {} });
  const next = () => {
    $("make").onclick();
    return `${made.entry.id} ${made.voice}`;
  };
  return {
    tool,
    storage,
    stored: () => JSON.parse(store.get("wasmvoice.choice") ?? "{}").text ?? null,
    byHand(code) {
      $("language").value = code;
      $("language").onchange();
      return next();
    },
    voiceByHand(id) {
      $("voice").value = id;
      $("voice").onchange();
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
  const group = $("voice").children.at(-1);
  assert.equal(group.label, "Your voices");
  assert.deepEqual(group.children.map((o) => [o.value, o.textContent]), [["own:v1", "Test voice"]]);
});

test("a stored own voice that is gone gives the model's default voice", () => {
  const tool = start({ modelId: "omnivoice-q8-16", voice: "own:v1" });
  assert.equal(tool.byHand("en"), "omnivoice-q8-16 auto");
});

test("a stored voice made from a recording is not offered: the model's default voice", () => {
  const tool = start({ modelId: "pocket-tts-en-q8", voice: "own:v1" }, [{ id: "v1", name: "Recorded", kind: "clip", transcript: "Hello." }]);
  assert.equal(tool.byHand("en"), "pocket-tts-en-q8 alba");
  assert.ok(!$("voice").children.some((c) => c.label === "Your voices"), "the list has Your voices");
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
