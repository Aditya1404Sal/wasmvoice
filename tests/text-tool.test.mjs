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
    // The options of a select, those in an optgroup ("Your voices") included.
    const options = this.children.flatMap((c) => (c instanceof Opt ? [c] : c.children ?? []));
    if (options.some((o) => o.value === v) || !(this.children[0] instanceof Opt)) this._value = v;
  }
  addEventListener() {}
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

/** @returns {{ byHand: (code: string) => string, storage: Storage }} byHand picks a language and returns "model voice" of the next narration */
function start(stored, ownVoices = []) {
  const store = new Map(stored ? [["wasmvoice.choice", JSON.stringify({ text: stored })]] : []);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const recommendFor = ({ purpose, language }) =>
    recommend(catalogue, { purpose, language, deviceClass: "computer", score: REFERENCE_SCORE, measured: {} });
  let made = null;
  createTextTool({ catalogue, storage, recommendFor, ownVoices: () => ownVoices, openVoicePane() {}, onMake: (x) => { made = x; }, onCancel() {} });
  return {
    storage,
    byHand(code) {
      $("language").value = code;
      $("language").onchange();
      $("make").onclick();
      return `${made.entry.id} ${made.voice}`;
    },
  };
}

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
