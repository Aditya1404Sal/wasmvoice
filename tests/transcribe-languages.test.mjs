import test from "node:test";
import assert from "node:assert/strict";
import { whisperLanguages, languageLabel } from "../site/js/transcribe/languages.js";

const label = (code) => languageLabel(whisperLanguages().find((l) => l.code === code));

test("100 languages, sorted by English name, Marathi with its own name", () => {
  const list = whisperLanguages();
  assert.equal(list.length, 100);
  const names = list.map((l) => l.english);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  assert.equal(label("mr"), "Marathi (मराठी)");
  assert.equal(label("en"), "English");
});

test("Javanese is found under jw", () => {
  const jw = whisperLanguages().find((l) => l.code === "jw");
  assert.equal(jw.english, "Javanese");
});
