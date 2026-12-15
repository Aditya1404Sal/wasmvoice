import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
/** @returns {string} the line of `doc` that starts with "<n>. ", in the part after `heading` */
const step = (doc, heading, n) => doc.split(heading)[1].split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";

test("the stage 3 hand list names what the runner and the page show", () => {
  const doc = read("docs/try/stage-3.md");
  // The runner skips a check only for the flag in its `needs` (tools/browser/run.mjs); --phone skips none.
  const needs = new Set(readdirSync(new URL("browser/", import.meta.url)).flatMap((f) =>
    [...read(`tests/browser/${f}`).matchAll(/needs: "([a-z-]+)"/g)].map((m) => m[1])));
  const flags = new Set([...step(doc, "## Steps", 1).matchAll(/`--([a-z-]+)`/g)].map((m) => m[1]));
  assert.deepEqual(flags, needs);
  // The pane's title, its badge and its speed lines, as voice-pane.js writes them.
  for (const s of ["`Choose a voice`", "`Recommended`", "x real time (estimate)`", "x real time (measured)`"]) assert.ok(doc.includes(s), s);
  // No number that one Mac measured.
  assert.ok(!/\d+\.\d+x/.test(doc), "a measured number");
  // A voice is named by the label on its chip, not by its id.
  const cat = JSON.parse(read("site/catalogue.json"));
  for (const v of cat.models.flatMap((m) => m.voices ?? [])) assert.ok(!doc.includes(`\`${v.id}\``), v.id);
  for (const label of ["Siwis (female)", "Xiaobei (female)"]) assert.ok(doc.includes(`\`${label}\``), label);
});

test("stage 0 Part B step 4 says what to see after the tick", () => {
  assert.match(step(read("docs/try/stage-0.md"), "## Part B", 4), /Expected: the box is ticked/);
});

test("the stage 6 hand test names what the page shows", () => {
  const doc = read("docs/try/stage-6.md");
  for (const s of ["`Recommended`", "`Personal use only`", "`Describe a voice`", "`All 28`", "`Make the audio`", "`Start the audiobook`",
    "`Hear it read from your book`", "`Hear it`", "files could not be read", "`Turn any book into an audiobook`", "`Keep this tab open`"]) assert.ok(doc.includes(s), s);
  assert.ok(!/\d+\.\d+x/.test(doc), "a measured number");
});
