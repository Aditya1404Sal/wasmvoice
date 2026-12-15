import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recommend, deviceLabel } from "../site/js/device/recommend.js";
import { REFERENCE_SCORE } from "../site/js/device/reference.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url)));
const base = { language: "en", deviceClass: "computer", score: REFERENCE_SCORE, measured: {} };
const row = (r, id) => r.rows.find((x) => x.entry.id === id);

test("the spec example for a book", () => {
  const r = recommend(catalogue, { ...base, purpose: "book" });
  assert.equal(r.recommendedId, "supertonic-3-f16");
  assert.equal(r.rows[0].entry.id, "supertonic-3-f16");
  assert.equal(row(r, "kokoro-82m-q8").fastEnough, true);
  const slow = r.rows.filter((x) => x.bestQualitySlow);
  assert.equal(slow.length, 1);
  assert.match(slow[0].entry.id, /omnivoice/);
});

test("the spec example for a text", () => {
  const r = recommend(catalogue, { ...base, purpose: "text" });
  assert.equal(r.recommendedId, "supertonic-3-f16");
  const omni = r.rows.find((x) => /omnivoice/.test(x.entry.id));
  assert.equal(omni.fastEnough, false);
  assert.equal(omni.bestQualitySlow, true);
});

test("a slow device gets the fastest", () => {
  const slow = { ...base, score: REFERENCE_SCORE / 10 };
  const book = recommend(catalogue, { ...slow, purpose: "book" });
  assert.equal(book.rows.some((x) => x.fastEnough), false);
  assert.equal(book.recommendedId, "supertonic-3-f16");
  const text = recommend(catalogue, { ...slow, purpose: "text" });
  assert.equal(text.recommendedId, "supertonic-3-f16");
  assert.equal(row(text, "supertonic-3-f16").fastEnough, true);
});

test("French books", () => {
  const r = recommend(catalogue, { ...base, language: "fr", purpose: "book" });
  const ids = r.rows.map((x) => x.entry.id);
  assert.equal(ids.filter((id) => id.startsWith("pocket-tts")).join(), "pocket-tts-fr-q8");
  assert.ok(ids.includes("supertonic-3-f16") && ids.includes("kokoro-82m-q8"));
  assert.ok(ids.some((id) => /omnivoice/.test(id)));
  assert.equal(ids.length, 4);
});

test("phones get no OmniVoice", () => {
  const r = recommend(catalogue, { ...base, deviceClass: "phone", purpose: "book" });
  assert.ok(r.rows.length > 0);
  assert.equal(r.rows.some((x) => /omnivoice/.test(x.entry.id)), false);
});

test("no model speaks it", () => {
  const small = { models: catalogue.models.filter((m) => !("ja" in m.languages)) };
  assert.deepEqual(recommend(small, { ...base, language: "ja", deviceClass: "phone", purpose: "book" }), { rows: [], recommendedId: null });
});

test("a measured speed wins", () => {
  const r = recommend(catalogue, { ...base, purpose: "book", measured: { "kokoro-82m-q8": 25 } });
  assert.equal(row(r, "kokoro-82m-q8").speed, 25);
  assert.equal(row(r, "kokoro-82m-q8").kind, "measured");
  assert.equal(row(r, "supertonic-3-f16").kind, "estimate");
});

test("deviceLabel", () => {
  const yes = { rows: [{ entry: { id: "a" }, fastEnough: true }], recommendedId: "a" };
  const no = { rows: [{ entry: { id: "a" }, fastEnough: false }], recommendedId: "a" };
  assert.equal(deviceLabel({ book: yes, text: yes }), "fast");
  assert.equal(deviceLabel({ book: no, text: yes }), "good for short texts");
  assert.equal(deviceLabel({ book: no, text: no }), "slow");
});

/** A made-up catalogue entry: English, with this quality and reference speed. */
const model = (id, quality, referenceSpeed) => ({ id, quality, referenceSpeed, languages: { en: "en" }, files: [{ bytes: 1 }], voices: [] });

test("among fast models of the same quality the faster one wins, and an equal speed keeps the catalogue order", () => {
  const cat = { models: [model("a", 3, 20), model("b", 3, 30), model("c", 3, 30), model("d", 2, 90)] };
  const r = recommend(cat, { ...base, purpose: "book" });
  assert.equal(r.recommendedId, "b");
  assert.deepEqual(r.rows.map((x) => x.entry.id), ["b", "c", "a", "d"]);
  assert.equal(r.rows.some((x) => x.bestQualitySlow), false);
});

test("when none is fast enough, the fastest is recommended and the best quality is marked slow", () => {
  const cat = { models: [model("good", 5, 2), model("quick", 1, 6), model("mid", 3, 6)] };
  const r = recommend(cat, { ...base, purpose: "book" });
  // Equal speeds: the first in the catalogue.
  assert.equal(r.recommendedId, "quick");
  assert.deepEqual(r.rows.map((x) => [x.entry.id, x.bestQualitySlow]), [["quick", false], ["good", true], ["mid", false]]);
});

test("without a device score or a measure the speeds are unknown: the reference speeds decide", () => {
  const r = recommend(catalogue, { ...base, score: null, purpose: "book" });
  assert.ok(r.rows.every((x) => x.kind === "unknown" && x.speed === x.entry.referenceSpeed), JSON.stringify(r.rows.map((x) => [x.entry.id, x.kind])));
  const bestFast = Math.max(...r.rows.filter((x) => x.fastEnough).map((x) => x.entry.quality));
  assert.equal(row(r, r.recommendedId).entry.quality, bestFast);
  assert.equal(row(r, r.recommendedId).fastEnough, true);
  const mixed = recommend(catalogue, { ...base, score: null, purpose: "book", measured: { "kokoro-82m-q8": 0.5 } });
  assert.deepEqual([row(mixed, "kokoro-82m-q8").kind, row(mixed, "kokoro-82m-q8").fastEnough], ["measured", false]);
});
