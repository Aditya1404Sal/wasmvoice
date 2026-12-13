import test from "node:test";
import assert from "node:assert/strict";
import { scriptLanguage, guessLanguage } from "../site/js/text/language-guess.js";

const SAMPLES = {
  ko: "안녕하세요. 오늘은 날씨가 아주 좋습니다. 우리는 공원에 갑니다.",
  ja: "今日はとても良い天気です。私たちは公園に行きます。ありがとうございます。",
  zh: "今天天气很好。我们去公园散步。谢谢你的帮助，再见。",
  el: "Καλημέρα σας. Ο καιρός είναι πολύ ωραίος σήμερα.",
  hi: "नमस्ते। आज मौसम बहुत अच्छा है। हम पार्क जा रहे हैं।",
  ar: "مرحبا بكم. الطقس جميل جدا اليوم. نحن ذاهبون إلى الحديقة.",
  uk: "Доброго ранку. Сьогодні дуже гарна погода, ми йдемо до парку їсти.",
  ru: "Доброе утро. Сегодня очень хорошая погода, мы идём в парк.",
};

for (const [code, text] of Object.entries(SAMPLES)) {
  test(`scriptLanguage: ${code}`, () => assert.equal(scriptLanguage(text), code));
}
test("scriptLanguage: English is null", () => assert.equal(scriptLanguage("The baker opened the shop early."), null));
test("scriptLanguage: empty and digits are null", () => {
  assert.equal(scriptLanguage(""), null);
  assert.equal(scriptLanguage("1234 5678"), null);
});
test("scriptLanguage: less than half in one script is null", () => {
  assert.equal(scriptLanguage("Hello there my friend, welcome to the town. Привет"), null);
  assert.equal(scriptLanguage("안녕 and a long English sentence follows right here"), null);
});
test("scriptLanguage: only the first 2000 characters count", () => {
  assert.equal(scriptLanguage("a".repeat(2000) + SAMPLES.ko.repeat(100)), null);
});

const fake = (availability, results) => {
  const calls = { create: 0, detect: 0 };
  return {
    calls,
    availability: async () => availability,
    create: async () => {
      calls.create++;
      return { detect: async () => (calls.detect++, results) };
    },
  };
};

test("guessLanguage: an available detector with confidence 0.9 wins", async () => {
  const d = fake("available", [{ detectedLanguage: "de-AT", confidence: 0.9 }]);
  assert.deepEqual(await guessLanguage("Guten Morgen, wie geht es dir heute?", { detector: d, navigatorLanguage: "en-US" }),
    { language: "de", source: "detector" });
});
test("guessLanguage: a downloadable detector is never created", async () => {
  const d = fake("downloadable", [{ detectedLanguage: "de", confidence: 0.9 }]);
  const r = await guessLanguage(SAMPLES.ko, { detector: d, navigatorLanguage: "en-US" });
  assert.deepEqual(r, { language: "ko", source: "script" });
  assert.equal(d.calls.create, 0);
});
test("guessLanguage: confidence 0.4 falls through to the script", async () => {
  const d = fake("available", [{ detectedLanguage: "fr", confidence: 0.4 }]);
  assert.deepEqual(await guessLanguage(SAMPLES.el, { detector: d, navigatorLanguage: "en" }), { language: "el", source: "script" });
});
test("guessLanguage: no detector and Latin text gives the browser's language", async () => {
  assert.deepEqual(await guessLanguage("Good morning to you all.", { navigatorLanguage: "fr-CA" }), { language: "fr", source: "browser" });
});
test("guessLanguage: a detector that throws falls through", async () => {
  const d = { availability: async () => "available", create: async () => { throw new Error("no"); } };
  assert.deepEqual(await guessLanguage(SAMPLES.ru, { detector: d }), { language: "ru", source: "script" });
});

test("guessLanguage: a detector without availability falls through", async () => {
  assert.deepEqual(await guessLanguage(SAMPLES.ko, { detector: {}, navigatorLanguage: "en" }), { language: "ko", source: "script" });
  assert.deepEqual(await guessLanguage("Good morning.", { detector: {}, navigatorLanguage: "fr" }), { language: "fr", source: "browser" });
});
test("guessLanguage: an availability that rejects falls through and never creates", async () => {
  let created = 0;
  const d = { availability: async () => { throw new Error("no"); }, create: async () => { created++; } };
  assert.deepEqual(await guessLanguage(SAMPLES.el, { detector: d, navigatorLanguage: "en" }), { language: "el", source: "script" });
  assert.equal(created, 0);
});
test("guessLanguage: a detect that throws falls through", async () => {
  const d = { availability: async () => "available", create: async () => ({ detect: async () => { throw new Error("no"); } }) };
  assert.deepEqual(await guessLanguage("Good morning.", { detector: d, navigatorLanguage: "de" }), { language: "de", source: "browser" });
});
