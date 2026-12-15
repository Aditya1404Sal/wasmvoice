import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { languageName, useCatalogueNames } from "../site/js/ui/language-names.js";

const catalogue = JSON.parse(readFileSync(new URL("../site/catalogue.json", import.meta.url), "utf8"));
const omni = catalogue.models.find((m) => m.family === "omnivoice");

test("a browser that cannot name a language shows OmniVoice's own name for it, not the code", (t) => {
  // An older browser whose language data names none of them: Intl.DisplayNames answers with the code.
  t.mock.method(Intl.DisplayNames.prototype, "of", (code) => code);
  useCatalogueNames(catalogue);
  const bare = Object.keys(omni.languages).filter((code) => languageName(code) === code);
  assert.deepEqual(bare, []);
});

test("the browser's own name wins where it names a language once; a name it gives two languages does not", () => {
  useCatalogueNames(catalogue);
  assert.equal(languageName("fr"), "French");
  assert.equal(languageName("ar"), "Arabic");
  // The browser calls "kok" Konkani, and OmniVoice has another Konkani.
  assert.equal(languageName("kok"), "Goan Konkani");
});
