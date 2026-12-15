import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findModel, voicesFor, defaultVoice } from "../site/js/catalogue/catalogue.js";
import {
  speedText, speedTone, languagesText, voicesText, qualityLabel, bookTime, bookTimeFor, voiceTraits,
  voiceFilters, filterVoices, shownVoices, drawnChoice, voiceForModel,
} from "../site/js/ui/voice-cards.js";

const cat = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const entry = (id) => findModel(cat, id);
const voices = (id, language) => voicesFor(entry(id), language);

test("speed text and tone", () => {
  const cases = [
    [{ speed: 32.04, kind: "estimate", fastEnough: true }, "32x real time (estimate)", "fast"],
    [{ speed: 2.46, kind: "measured", fastEnough: false }, "2.5x real time (measured)", "slow"],
    [{ kind: "unknown" }, "speed unknown", "unknown"],
  ];
  for (const [row, text, tone] of cases) {
    assert.equal(speedText(row), text);
    assert.equal(speedTone(row), tone);
  }
});

test("languages over the family, voices and quality", () => {
  assert.equal(languagesText(cat, entry("pocket-tts-en-q8")), "7 languages");
  assert.equal(languagesText(cat, entry("supertonic-3-f16")), "31 languages");
  assert.equal(voicesText(1), "1 voice");
  assert.equal(voicesText(28), "28 voices");
  assert.equal(qualityLabel(3), "Quality 3 of 4");
});

test("book time only on the recommended card when no model is fast enough", () => {
  assert.equal(bookTime(2400), "About 40 min for this book");
  assert.equal(bookTime(7500), "About 2 h 5 min for this book");
  const slow = { entry: { id: "a" }, speed: 2, kind: "estimate", fastEnough: false };
  const other = { entry: { id: "b" }, speed: 1, kind: "estimate", fastEnough: false };
  const fast = { ...slow, fastEnough: true };
  const input = { rows: [slow, other], row: slow, recommendedId: "a", textLength: 16 * 3600, language: "en" };
  assert.match(bookTimeFor(input), /^About .* for this book$/);
  assert.equal(bookTimeFor({ ...input, row: other }), null);
  assert.equal(bookTimeFor({ ...input, rows: [fast, other] }), null);
  assert.equal(bookTimeFor({ ...input, textLength: undefined }), null);
});

test("traits from the labels", () => {
  assert.deepEqual(voiceTraits("Heart (US, female)"), { gender: "female", accents: ["US"] });
  assert.deepEqual(voiceTraits("Dora (female)"), { gender: "female", accents: [] });
  assert.deepEqual(voiceTraits("M1"), { gender: null, accents: [] });
  assert.deepEqual(voiceTraits("Bill_boerst"), { gender: null, accents: [] });
});

test("filters only where the labels carry them", () => {
  const kokoro = voices("kokoro-82m-q8", "en");
  assert.deepEqual(voiceFilters(kokoro).map((f) => f.label), ["All 28", "Female", "Male", "US", "UK"]);
  assert.deepEqual(voiceFilters(voices("kokoro-82m-q8", "zh")), []);
  assert.deepEqual(voiceFilters(voices("pocket-tts-en-q8", "en")), []);
  assert.deepEqual(voiceFilters(voices("supertonic-3-f16", "en")), []);
  assert.equal(filterVoices(kokoro, "all").length, 28);
  assert.equal(filterVoices(kokoro, "female").length, 15);
  assert.equal(filterVoices(kokoro, "male").length, 13);
  assert.equal(filterVoices(kokoro, "accent:UK").length, 8);
  assert.equal(filterVoices(kokoro, "accent:US").length, 20);
});

test("at most 10 chips, then N more", () => {
  const pocket = voices("pocket-tts-en-q8", "en");
  const closed = shownVoices(pocket, { expanded: false, chosenId: pocket[0].id });
  assert.equal(closed.shown.length, 10);
  assert.equal(closed.more, 16);
  const open = shownVoices(pocket, { expanded: true, chosenId: pocket[0].id });
  assert.equal(open.shown.length, 26);
  assert.equal(open.more, 0);
});

test("the chosen voice is never behind N more", () => {
  const pocket = voices("pocket-tts-en-q8", "en");
  const behind = shownVoices(pocket, { expanded: false, chosenId: "giovanni" });
  assert.equal(behind.shown.length, 26);
  assert.equal(behind.more, 0);
  const twelve = Array.from({ length: 12 }, (_, i) => ({ id: i === 11 ? "own:x" : `v${i}`, label: `V${i}` }));
  assert.equal(shownVoices(twelve, { expanded: false, chosenId: "own:x" }).shown.length, 12);
});

test("drawnChoice", () => {
  const rows = ["kokoro-82m-q8", "pocket-tts-en-q8"].map((id) => ({ entry: entry(id), speed: 5, kind: "estimate", fastEnough: true }));
  const base = { rows, recommendedId: "pocket-tts-en-q8", language: "en", ownVoices: [] };
  const kokoroDefault = defaultVoice(entry("kokoro-82m-q8"), "en");
  assert.deepEqual(drawnChoice({ ...base, current: { modelId: "gone", voice: "x" } }),
    { modelId: "pocket-tts-en-q8", voice: defaultVoice(entry("pocket-tts-en-q8"), "en") });
  assert.deepEqual(drawnChoice({ ...base, current: { modelId: "kokoro-82m-q8", voice: "own:gone" } }),
    { modelId: "kokoro-82m-q8", voice: kokoroDefault });
  const kept = { modelId: "kokoro-82m-q8", voice: "am_adam" };
  assert.deepEqual(drawnChoice({ ...base, current: kept }), kept);
  assert.equal(drawnChoice({ ...base, rows: [], current: kept }), null);
});

test("voiceForModel", () => {
  const kokoro = entry("kokoro-82m-q8");
  assert.equal(voiceForModel({ entry: kokoro, language: "en", remembered: "am_adam", ownVoices: [] }), "am_adam");
  assert.equal(voiceForModel({ entry: kokoro, language: "en", remembered: "nope", ownVoices: [] }), defaultVoice(kokoro, "en"));
});
