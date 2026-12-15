import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contrastRatio } from "./helpers/contrast.mjs";

const css = readFileSync(new URL("../site/css/app.css", import.meta.url), "utf8");

/** @param {string} block the body of a rule @returns {Record<string, string>} its custom properties */
const tokens = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

/** The light values: the first top-level `:root` rule. */
const light = tokens(/^:root\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "");
/** The dark values: the `:root` rule inside the prefers-color-scheme: dark query. */
const dark = tokens(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "");

// Spec 5.1: [light, dark].
const PALETTE = {
  bg: ["#F5EFE4", "#1C1917"],
  panel: ["#FFFCF6", "#26211D"],
  text: ["#2A2420", "#EFE6D8"],
  muted: ["#6B6158", "#B0A495"],
  line: ["#E4D9C8", "#3E3630"],
  accent: ["#2F5D50", "#8CC4B2"],
  "accent-hover": ["#1E3F36", "#A6D3C4"],
  "on-accent": ["#FFFFFF", "#10241E"],
  ok: ["#2F6B45", "#8FCB9F"],
  error: ["#9A3B2E", "#E8917F"],
  "disabled-bg": ["#CFC4B2", "#4A423B"],
  "disabled-text": ["#4E463F", "#CFC4B2"],
  leader: ["#B9AC98", "#5A5047"],
};

const PAIRS = [
  ["text", "bg"], ["text", "panel"], ["muted", "bg"], ["muted", "panel"], ["accent", "panel"],
  ["on-accent", "accent"], ["ok", "panel"], ["error", "panel"], ["disabled-text", "disabled-bg"],
  ["error", "bg"],
];

test("the palette has the values of spec 5.1 in light and dark", () => {
  for (const [name, [l, d]] of Object.entries(PALETTE)) {
    assert.equal(light[name]?.toUpperCase(), l, `light --${name}`);
    assert.equal(dark[name]?.toUpperCase(), d, `dark --${name}`);
  }
  assert.match(light.serif ?? "", /^"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif$/);
});

test("the mini player's tokens have the values of spec 5.1, the same in dark, and its progress reads on it", () => {
  assert.equal(light["mini-bg"]?.toUpperCase(), "#2A2420");
  assert.equal(light["mini-progress"]?.toUpperCase(), "#9CC7B8");
  // The dark block sets neither, so dark keeps the light values.
  assert.deepEqual([dark["mini-bg"], dark["mini-progress"]], [undefined, undefined]);
  const ratio = contrastRatio(light["mini-progress"], light["mini-bg"]);
  assert.ok(ratio >= 4.5, `--mini-progress on --mini-bg: ${ratio.toFixed(2)}:1`);
});

for (const [name, palette] of [["light", light], ["dark", dark]]) {
  test(`every text pair of the ${name} palette has a contrast of 4.5:1 or more`, () => {
    for (const [fg, bg] of PAIRS) {
      assert.ok(palette[fg] && palette[bg], `--${fg} and --${bg} are set`);
      const ratio = contrastRatio(palette[fg], palette[bg]);
      assert.ok(ratio >= 4.5, `--${fg} on --${bg}: ${ratio.toFixed(2)}:1`);
    }
  });
}
