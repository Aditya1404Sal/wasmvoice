import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { SOURCE_FILES, SOURCE_INDEX } from "../deploy/source-files.mjs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const cat = JSON.parse(read("site/catalogue.json"));
const pages = { notices: read("site/notices.html"), privacy: read("site/privacy.html") };
const served = new Set([...SOURCE_FILES.map((f) => "/" + f.as), "/" + SOURCE_INDEX]);

/** @returns {string} the notices section that lists the parts inside the engine files */
const partsSection = () => pages.notices.split('<h2 id="parts">')[1]?.split("<h2")[0] ?? "";
/** @returns {string[]} the `<li class="part">` items of that section */
const parts = () => [...partsSection().matchAll(/<li class="part">([\s\S]*?)<\/li>/g)].map((m) => m[1]);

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
test("the notices say that wasmvoice does not clone voices, and ask for no tick", () => {
  assert.ok(pages.notices.includes("wasmvoice does not clone voices."));
  assert.ok(pages.notices.includes("A voice you make is described in words. It copies no real person."));
  assert.ok(pages.notices.includes("Personal use only, not for commercial use."));
  for (const html of Object.values(pages)) assert.ok(!/\btick\b|permission of the speaker/i.test(html));
});
test("the privacy page says that the site does not use the microphone", () => {
  assert.ok(pages.privacy.includes("<li>The site does not use the microphone.</li>"));
  assert.ok(pages.privacy.includes("<li>Your voices stay on this device. A voice is a description in words.</li>"));
  assert.ok(!/recording|clip|transcript|Record/.test(pages.privacy));
});
test("Supertonic's licence text is in site/licenses and linked from the notices", () => {
  assert.ok(existsSync(new URL("site/licenses/supertonic-3-OpenRAIL-M.txt", root)));
  assert.ok(pages.notices.includes('href="/licenses/supertonic-3-OpenRAIL-M.txt"'));
});
test("the notices claim no open source repository", () => assert.ok(!/open source/i.test(pages.notices)));

test("every part inside the engine files names its licence file, which is in the site, and a copyright line", () => {
  assert.ok(parts().length >= 20, `only ${parts().length} parts`);
  for (const part of parts()) {
    const name = /<b>([^<]+)<\/b>/.exec(part)?.[1];
    assert.ok(name, part);
    const licences = localLinks(part).filter((l) => l.startsWith("/licenses/") || l.startsWith("/codec/aac/LICENSE"));
    assert.ok(licences.length > 0, `${name} links no licence text`);
    for (const l of licences) assert.ok(existsSync(new URL("site" + l, root)), `${name}: ${l} is missing`);
    assert.match(part, /Copyright|public domain/, `${name} has no copyright line`);
  }
});
test("every licence file in site/licenses is linked from the notices", () => {
  for (const f of readdirSync(new URL("site/licenses/", root)))
    assert.ok(pages.notices.includes(`href="/licenses/${f}"`), f);
});
test("the parts list covers every engine folder and the AAC encoder", () => {
  const section = partsSection();
  for (const family of Object.keys(JSON.parse(read("engine/families.json")).families))
    assert.ok(section.includes(`engine/${family}/`), family);
  assert.ok(section.includes("codec/aac/"));
  assert.ok(section.includes('href="/licenses/pocketfft-BSD-3-Clause.txt"'));
  // /source/ hosts only audio.cpp, eSpeak-ng, FFmpeg and our build files; the other parts' sources are upstream.
  assert.ok(!/sources of all of them are on this site/.test(pages.notices));
  for (const name of ["ggml", "pocketfft", "libyaml", "cJSON", "utf8proc", "SentencePiece", "protobuf-lite", "darts-clone", "Abseil",
    "Dawn", "Emscripten", "musl", "libc++", "compiler-rt", "eSpeak-ng", "FFmpeg"]) assert.ok(section.includes(name), name);
});
test("the notices and the AAC README point to the source on this site", () => {
  assert.ok(pages.notices.includes(`href="/${SOURCE_INDEX}"`));
  assert.ok(read("site/codec/aac/README.txt").includes(`/${SOURCE_INDEX}`));
});
test("llama_tokenizer carries llama.cpp's MIT notice, with its commit and SHA-256", () => {
  assert.ok(existsSync(new URL("site/licenses/llama.cpp-MIT.txt", root)));
  const part = parts().find((p) => p.includes("<b>llama_tokenizer</b>"));
  assert.ok(part, "no llama_tokenizer part");
  assert.ok(part.includes('href="/licenses/llama.cpp-MIT.txt"'));
  assert.match(part, /parts appear to come from llama\.cpp/);
  assert.match(part, /[0-9a-f]{40}/, "the llama.cpp commit");
  const sha = createHash("sha256").update(readFileSync(new URL("site/licenses/llama.cpp-MIT.txt", root))).digest("hex");
  assert.ok(part.includes(sha), "the SHA-256 of the licence file");
});
test("every page has an icon link, so a visit asks for no favicon.ico", () => {
  for (const page of ["site/index.html", "site/notices.html", "site/privacy.html"])
    assert.ok(read(page).includes('<link rel="icon" href="data:,">'), page);
});
test("the privacy page names the host and says what Manage removes", () => {
  assert.match(pages.privacy, /Cloudflare/);
  assert.match(pages.privacy, /address/);
  // The owner keeps Cloudflare's Network Error Logging on: the page says the host can get network error reports,
  // and promises no error reports only for the site itself.
  assert.match(pages.privacy, /network error/i);
  assert.match(pages.privacy, /the site itself sends none/);
  assert.ok(!/No error reports sent to a server/.test(pages.privacy));
  assert.ok(!/remove everything the site saved with the Manage button/.test(pages.privacy));
  assert.match(pages.privacy, /Manage removes your books, narrations, voices and model files/);
});
