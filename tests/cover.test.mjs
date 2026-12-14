import { test } from "node:test";
import assert from "node:assert/strict";
import { roman } from "../site/js/ui/roman.js";
import { CLOTHS, clothFor } from "../site/js/ui/cover.js";
import { contrastRatio } from "./helpers/contrast.mjs";

test("roman writes chapter numbers as Roman numerals", () => {
  assert.equal(roman(1), "I");
  assert.equal(roman(4), "IV");
  assert.equal(roman(9), "IX");
  assert.equal(roman(14), "XIV");
  assert.equal(roman(40), "XL");
  assert.equal(roman(1990), "MCMXC");
  assert.equal(roman(3999), "MMMCMXCIX");
});

test("roman keeps a number it cannot write as a numeral", () => {
  for (const n of [0, -3, 4000, 12345, 2.5, NaN]) assert.equal(roman(n), String(n));
});

test("the cloth list starts with oxblood and navy", () => {
  assert.equal(CLOTHS.length, 6);
  assert.deepEqual(CLOTHS[0], { cloth: "#6E2F2A", ink: "#EFDDB2", rule: "#C9B27E" });
  assert.deepEqual(CLOTHS[1], { cloth: "#2E4756", ink: "#E6E1D3", rule: "#9FB0BA" });
});

test("every cloth's title colour has a contrast of 4.5:1 or more", () => {
  for (const { cloth, ink } of CLOTHS) {
    const ratio = contrastRatio(ink, cloth);
    assert.ok(ratio >= 4.5, `${ink} on ${cloth}: ${ratio.toFixed(2)}:1`);
  }
});

test("clothFor picks by the FNV-1a hash of the title", () => {
  // FNV-1a 32-bit: "" is 0x811c9dc5 (% 6 = 1), "a" is 0xe40c292c (% 6 = 4).
  assert.equal(clothFor(""), CLOTHS[1]);
  assert.equal(clothFor("a"), CLOTHS[4]);
});

test("clothFor gives a title the same cloth every time, and titles different cloths", () => {
  const titles = ["The Time Machine", "Pride and Prejudice", "Moby-Dick", "Middlemarch", "Dracula",
    "Frankenstein", "Emma", "Ulysses", "Les Misérables", "Der Zauberberg"];
  for (const title of titles) {
    assert.equal(clothFor(title), clothFor(title));
    assert.ok(CLOTHS.includes(clothFor(title)), title);
  }
  const distinct = new Set(titles.map(clothFor)).size;
  assert.ok(distinct >= 4, `10 titles have ${distinct} different cloths`);
});
