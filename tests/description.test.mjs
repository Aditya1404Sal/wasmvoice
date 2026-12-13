import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DESCRIBE_CHOICES, ENGINE_WORDS, describeVoice } from "../site/js/voices/description.js";
import { DESCRIPTION_MAX } from "../site/js/voices/voice-store.js";

// The engine's source, when a build left it here (engine/.src is not in git).
const SOURCE = new URL("../engine/.src/audio.cpp/src/models/omnivoice/prompt_builder.cpp", import.meta.url);

test("every choice of Describe a voice is one of the engine's words, each select one category", () => {
  for (const choice of DESCRIBE_CHOICES) {
    const words = choice.options.map((o) => o.value).filter(Boolean);
    assert.ok(words.length > 0, choice.id);
    assert.ok(ENGINE_WORDS.some((category) => words.every((w) => category.includes(w))), `${choice.id}: ${words.join(", ")}`);
    assert.ok(choice.options.some((o) => o.value === choice.value), `${choice.id}: its first value is an option`);
  }
});

test("the chosen items make the description, the empty ones add nothing", () => {
  assert.equal(describeVoice({}), "female, young adult, moderate pitch");
  assert.equal(describeVoice({ gender: "male", age: "elderly", pitch: "low pitch" }), "male, elderly, low pitch");
  const longest = describeVoice({ gender: "female", age: "middle-aged", pitch: "very high pitch", style: "whisper", accent: "australian accent" });
  assert.equal(longest, "female, middle-aged, very high pitch, whisper, australian accent");
  assert.ok(longest.length <= DESCRIPTION_MAX);
});

test("the copied words are the engine's", { skip: !existsSync(SOURCE) && "the engine source is not here" }, () => {
  const source = readFileSync(SOURCE, "utf8");
  const start = source.indexOf("mutually_exclusive_categories() {");
  const block = source.slice(start, source.indexOf("return categories;", start));
  assert.deepEqual([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]), ENGINE_WORDS.flat());
});
