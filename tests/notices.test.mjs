import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { SOURCE_FILES } from "../deploy/source-files.mjs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const cat = JSON.parse(read("site/catalogue.json"));
const pages = { notices: read("site/notices.html"), privacy: read("site/privacy.html") };
const served = new Set(SOURCE_FILES.map((f) => "/" + f.as));

/** @param {string} html @returns {string[]} the local (same-site) link targets without a fragment */
function localLinks(html) {
  return [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1])
    .filter((u) => !/^[a-z]+:/i.test(u) && !u.startsWith("#")).map((u) => u.split("#")[0]);
}

test("every model of the catalogue is named on the notices page", () => {
  for (const m of cat.models) assert.ok(pages.notices.includes(m.name), m.name);
});
test("each model's licence name and its pinned Hugging Face file appear on the notices page", () => {
  for (const m of cat.models) {
    assert.ok(pages.notices.includes(m.licence.name), m.id);
    for (const f of m.files.filter((x) => x.url.startsWith("https://")))
      assert.ok(pages.notices.includes(f.url.split("/resolve/")[0] + "/tree/" + f.url.split("/resolve/")[1].split("/")[0]), f.url);
  }
});
test("every local link of both pages points to a file in site/ or to a /source/ file", () => {
  for (const [name, html] of Object.entries(pages)) for (const link of localLinks(html)) {
    const path = link === "/" ? "/index.html" : link;
    assert.ok(path.startsWith("/"), `${name}: ${link} is not absolute`);
    assert.ok(existsSync(new URL("site" + path, root)) || served.has(path), `${name}: ${link}`);
  }
});
test("both pages use app.css, link to the start page and need no script", () => {
  for (const html of Object.values(pages)) {
    assert.ok(html.includes('href="/css/app.css"'));
    assert.ok(html.includes('href="/"'));
    assert.ok(!/<script/i.test(html));
  }
});
test("the pages hold no private path or name", () => {
  for (const html of Object.values(pages)) assert.ok(!/\/Users\/|\.superpowers|wasmCloud|Betty|Golem/i.test(html));
});
test("the start page links to both pages", () => {
  const index = read("site/index.html");
  assert.ok(index.includes('href="/notices.html"') && index.includes('href="/privacy.html"'));
});
test("the notices name the permission rule for cloning a voice", () =>
  assert.ok(pages.notices.includes("This is my own voice, or I have the permission of the speaker.")));
test("Supertonic's licence text is in site/licenses and linked from the notices", () => {
  assert.ok(existsSync(new URL("site/licenses/supertonic-3-OpenRAIL-M.txt", root)));
  assert.ok(pages.notices.includes('href="/licenses/supertonic-3-OpenRAIL-M.txt"'));
});
test("the notices claim no open source repository", () => assert.ok(!/open source/i.test(pages.notices)));
