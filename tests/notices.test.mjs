import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SOURCE_FILES, SOURCE_INDEX } from "../deploy/source-files.mjs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const cat = JSON.parse(read("site/catalogue.json"));
const pages = { notices: read("site/notices.html"), privacy: read("site/privacy.html") };
// The files the deploy folder adds, and the AAC encoder that engine/aac/build.sh writes into site/.
const served = new Set([...SOURCE_FILES.map((f) => "/" + f.as), "/" + SOURCE_INDEX, "/codec/aac/aac.js", "/codec/aac/aac.wasm"]);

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
/** @returns {string} the notices section of a voice model, found by its heading */
const modelSection = (name) => pages.notices.split(`<h3>${name}</h3>`)[1]?.split("</section>")[0] ?? "";

test("each model's own section names its licence and its pinned Hugging Face folder", () => {
  for (const m of cat.models) {
    const section = modelSection(m.name);
    assert.ok(section, `no section for ${m.name}`);
    const licence = /<li>Licence: <a href="[^"]+">([^<]+)<\/a>/.exec(section)?.[1];
    assert.equal(licence, m.licence.name, m.id);
    for (const f of m.files.filter((x) => x.url.startsWith("https://"))) {
      const [repo, rest] = f.url.split("/resolve/");
      const [commit, folder] = rest.split("/");
      assert.ok(section.includes(`${repo}/tree/${commit}/${folder}"`), `${m.id}: ${f.url}`);
    }
  }
});

test("the Whisper and Mel-Band-RoFormer sections link their pinned Hugging Face folders and the licence files", () => {
  const { whisper, separate } = cat.transcribe;
  const folder = (file) => { const [repo, rest] = file.url.split("/resolve/"); const [commit, ...path] = rest.split("/"); return [`${repo}/tree/${commit}`, path.slice(0, -1).join("/")].filter(Boolean).join("/"); };
  const w = modelSection("Whisper large-v3");
  assert.ok(w.includes(`href="${folder(whisper.files[0])}"`), "Whisper repo at its commit");
  assert.ok(w.includes(`href="${whisper.licence.url}"`));
  const m = modelSection("Mel-Band-RoFormer");
  assert.ok(m.includes(`href="${folder(separate.files[0])}"`), "Mel-Band-RoFormer-GGUF folder");
  assert.ok(m.includes(`href="${separate.licence.url}"`));
  assert.ok(existsSync(new URL("site" + separate.licence.url, root)));
});

test("every build file that the deploy folder serves under /source/ exists in the tree", () => {
  for (const { from } of SOURCE_FILES) assert.ok(existsSync(new URL(from, root)), from);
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
// The private words come from the local words file when it exists (the same file the deploy scan reads).
const wordsFile = process.env.WASMVOICE_PRIVATE_WORDS || join(homedir(), ".config/wasmvoice/private-words");
const privateWords = existsSync(wordsFile)
  ? readFileSync(wordsFile, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  : [];
test("the pages hold no private path or name", () => {
  const re = new RegExp(["\\/Users\\/", "\\.superpowers", ...privateWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))].join("|"), "i");
  for (const html of Object.values(pages)) assert.ok(!re.test(html));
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
test("every page links the SVG favicon, so a visit asks for no favicon.ico", () => {
  for (const page of ["site/index.html", "site/notices.html", "site/privacy.html"]) {
    assert.ok(read(page).includes('<link rel="icon" type="image/svg+xml" href="/favicon.svg">'), page);
    assert.ok(!read(page).includes('href="data:,"'), page);
  }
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
  assert.match(pages.privacy, /Manage removes your books, narrations, voices, the text made in Transcribe and model files/);
});

/** @returns {string[]} the group that matched, for every match of `re` in `text` */
const allOf = (re, text) => [...text.matchAll(re)].map((m) => m.slice(1).find((g) => g !== undefined));

test("the notices and the AAC README name the pins of engine/families.json and engine/aac/ffmpeg.json, and no other", () => {
  const { audioCpp, emscripten } = JSON.parse(read("engine/families.json"));
  const ffmpeg = JSON.parse(read("engine/aac/ffmpeg.json"));
  const checks = [
    [/audio\.cpp(?:<\/b>)? at commit ([0-9a-f]+)/g, audioCpp.commit.slice(0, 7)],
    [/audio\.cpp\/tree\/([0-9a-f]+)/g, audioCpp.commit],
    [/Emscripten(?:<\/b>)? (\d+\.\d+\.\d+)/g, emscripten],
    [/FFmpeg(?:<\/b>)? (n\d+(?:\.\d+)*)/g, ffmpeg.tag],
    [/FFmpeg\/tree\/([^"]+)/g, ffmpeg.tag],
  ];
  for (const [re, pin] of checks) {
    const found = allOf(re, pages.notices);
    assert.ok(found.length > 0, `${re} is not on the notices page`);
    for (const value of found) assert.equal(value, pin, `${re}`);
  }
  assert.ok(read("site/codec/aac/README.txt").includes(`FFmpeg version: ${ffmpeg.tag} (commit ${ffmpeg.commit})`));
  // The eSpeak-ng version is audio.cpp's pin (its cmake/espeak_static.cmake); deploy.test.mjs compares it with that.
  assert.equal(new Set(allOf(/eSpeak-ng(?:<\/b>)? (\d+\.\d+\.\d+)|espeak-ng\/tree\/([^"]+)/g, pages.notices)).size, 1);
});

test("every FFmpeg file in aac.wasm with a licence other than the LGPL alone is a part of codec/aac/, with its licence text and copyright", () => {
  const linked = JSON.parse(read("engine/aac/linked.json"));
  assert.ok(linked.objects.includes("libavcodec/aacenc"), "the list of engine/aac/linked.json holds the AAC encoder");
  const aacParts = [...(pages.notices.split("<h3>codec/aac/")[1]?.split("</section>")[0] ?? "").matchAll(/<li class="part">([\s\S]*?)<\/li>/g)]
    .map((m) => m[1]);
  for (const [file, { licences, copyright, generated }] of Object.entries(linked.files)) {
    if (generated) continue; // written by FFmpeg's configure, part of the LGPL build
    assert.ok(licences.length > 0, `${file}: no licence found in its head comment`);
    const part = aacParts.find((p) => p.includes(file));
    assert.ok(part, `${file} (${licences.join(", ")}) is not a part of codec/aac/`);
    for (const line of copyright) assert.ok(part.includes(line), `${file}: ${line}`);
    assert.ok(localLinks(part).some((l) => l.startsWith("/licenses/")), `${file}: no licence text`);
  }
});

test("the privacy page says where a dropped file and a pasted link go", () => {
  assert.ok(pages.privacy.includes("<li>A file you drop in Transcribe, its audio and the text made from it stay on this device.</li>"));
  assert.ok(pages.privacy.includes("<li>A link you paste goes only to the helper on this computer, if you installed it. The helper downloads the audio from YouTube through your own internet connection, so YouTube sees your device's address, as when you watch the video.</li>"));
});

test("the notices name the Transcribe models with their licences", () => {
  const section = pages.notices.split("<h2>Speech to text models</h2>")[1]?.split("<h2")[0] ?? "";
  assert.ok(section.includes("<h3>Whisper large-v3</h3>"));
  assert.ok(section.includes('<li>Licence: <a href="/licenses/whisper-Apache-2.0.txt">Apache-2.0</a>'));
  const pin = JSON.parse(read("engine/whisper/whisper.json")).full;
  assert.equal(pin.repo, "openai/whisper-large-v3");
  assert.ok(section.includes(`${pin.repo}/tree/${pin.revision}"`));
  assert.ok(read("site/licenses/whisper-Apache-2.0.txt").includes(pin.revision));
  assert.ok(section.includes("<h3>Mel-Band-RoFormer</h3>") && section.includes('<li>Licence: <a href="/licenses/mel-band-roformer-MIT.txt">MIT</a>'));
  assert.ok(section.includes("<h3>Silero VAD</h3>") && section.includes('<a href="/models/silero_vad/LICENSE.txt">MIT</a>'));
  assert.ok(read("site/models/silero_vad/LICENSE.txt").includes("Copyright (c) 2020-present Silero Team"));
  assert.ok(!/demucs/i.test(pages.notices), "HTDemucs is not shipped");
});

test("the notices name FFmpeg n9.1, demuxers and decoders, under the LGPL", () => {
  const section = pages.notices.split("<h3>FFmpeg n9.1, demuxers and decoders</h3>")[1]?.split("</section>")[0] ?? "";
  assert.ok(section.includes('<li>Licence: <a href="/codec/decode/LICENSE.LGPL-2.1.txt">LGPL-2.1-or-later</a></li>'));
  assert.ok(read("site/codec/decode/README.txt").includes(`FFmpeg version: ${JSON.parse(read("engine/aac/ffmpeg.json")).tag}`));
});

test("every FFmpeg file in decode.wasm with a licence other than the LGPL alone is a part of codec/decode/, with its licence text and copyright", () => {
  const linked = JSON.parse(read("engine/decode/linked.json"));
  for (const o of ["libavformat/oggdec", "libavcodec/aacdec", "libswresample/swresample"]) assert.ok(linked.objects.includes(o), o);
  const decodeParts = [...(pages.notices.split("<h3>codec/decode/")[1]?.split("</section>")[0] ?? "").matchAll(/<li class="part">([\s\S]*?)<\/li>/g)]
    .map((m) => m[1]);
  assert.ok(decodeParts.length > 0);
  for (const [file, { licences, copyright, generated }] of Object.entries(linked.files)) {
    if (generated) continue;
    assert.ok(licences.length > 0, `${file}: no licence found in its head comment`);
    const part = decodeParts.find((p) => p.includes(file) || p.includes(file.split("/").pop()));
    assert.ok(part, `${file} (${licences.join(", ")}) is not a part of codec/decode/`);
    for (const line of copyright) assert.ok(part.includes(line), `${file}: ${line}`);
    assert.ok(localLinks(part).some((l) => l.startsWith("/licenses/")), `${file}: no licence text`);
  }
});

test("the intro and the privacy page name every download: the model files and the pasted link", () => {
  assert.ok(read("site/index.html").includes("Nothing leaves this device except the model files, which come from Hugging Face, and a link you paste in Transcribe, which the helper on this computer sends to YouTube."));
  assert.match(pages.privacy, /The site downloads model files from Hugging Face: the voices, and speech to text\./);
  assert.ok(!/voice model files/.test(pages.privacy));
});
