// Lists what aac.wasm holds from FFmpeg: the objects wasm-ld took from libavcodec.a and libavutil.a (the linker trace
// that engine/aac/build.sh writes), and every FFmpeg file in them whose licence is not the LGPL alone.
//   node tools/aac-linked.mjs [trace]      writes engine/aac/linked.json (default trace: engine/aac/.build/link-trace.txt)
//   node tools/aac-linked.mjs --decode [trace]   the same for decode.wasm: engine/decode/linked.json, from engine/decode/.build
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../", import.meta.url));
export const LINKED = join(REPO, "engine/aac/linked.json");
export const TRACE = join(REPO, "engine/aac/.build/link-trace.txt");
const LIBS = ["libavcodec", "libavutil"];
export const DECODE_LINKED = join(REPO, "engine/decode/linked.json");
export const DECODE_TRACE = join(REPO, "engine/decode/.build/link-trace.txt");
export const DECODE_LIBS = ["libavformat", "libavcodec", "libswresample", "libavutil"];

/** @param {string} text a source file @returns {{ licences: string[], copyright: string[] }} from its head comment */
export function licenceOf(text) {
  const head = text.split("\n").slice(0, 80).map((l) => l.replace(/^\s*(?:\/\*+|\*\/|\*|\/\/)\s?/, "").trim());
  const joined = head.join(" ");
  const rules = [
    ["LGPL", /GNU Lesser General Public/],
    ["GPL", /GNU General Public License/],
    ["MIT", /Permission is hereby granted/],
    ["ISC", /Permission to use, copy, modify/],
    ["BSD", /Redistribution and use in source and binary forms/],
    ["IJG", /Independent JPEG Group/],
    ["public domain", /(?:placed|released|dedicated) (?:in|into|to) the public domain|is in the public domain/i],
  ];
  return {
    licences: rules.filter(([, re]) => re.test(joined)).map(([name]) => name),
    copyright: head.filter((l) => /^Copyright\b/i.test(l)),
  };
}

/** @param {string} text a make dependency file @returns {string[]} the files it names after the target */
const depsOf = (text) => text.replace(/\\\n/g, " ").replace(/^[^:]*:/, "").trim().split(/\s+/).filter(Boolean);

/**
 * @param {{ trace: string, build: string, src: string, libs?: string[] }} paths the trace text, FFmpeg's build folder and its source
 * @returns {{ objects: string[], files: Record<string, { licences: string[], copyright: string[], generated?: true }> }}
 */
export function linkedParts({ trace, build, src, libs = LIBS }) {
  const objects = [];
  for (const line of trace.split("\n")) {
    const m = /^(lib\w+)\/lib\w+\.a\(([\w-]+\.o)\)$/.exec(line.trim());
    if (m && libs.includes(m[1])) objects.push(`${m[1]}/${m[2]}`);
  }
  if (objects.length === 0) throw new Error("the trace names no FFmpeg object");
  // An archive keeps only the object's own name; find it under its library folder.
  const where = new Map();
  for (const lib of libs) {
    for (const rel of readdirSync(join(build, lib), { recursive: true })) {
      if (!rel.endsWith(".o")) continue;
      const key = `${lib}/${basename(rel)}`;
      if (where.has(key)) throw new Error(`${key} is in two folders`);
      where.set(key, join(build, lib, rel));
    }
  }
  const files = {};
  const seen = new Set();
  for (const object of objects) {
    const path = where.get(object);
    if (!path) throw new Error(`${object} is not in ${build}`);
    for (const dep of depsOf(readFileSync(path.replace(/\.o$/, ".d"), "utf8"))) {
      // An absolute path is a header of the Emscripten system libraries, not FFmpeg's.
      if (dep.startsWith("/") || seen.has(dep)) continue;
      seen.add(dep);
      const generated = !dep.startsWith("src/");
      const name = generated ? dep : dep.slice("src/".length);
      const found = licenceOf(readFileSync(generated ? join(build, dep) : join(src, name), "utf8"));
      if (found.licences.length === 1 && found.licences[0] === "LGPL") continue;
      files[name] = generated ? { ...found, generated: true } : found;
    }
  }
  return { objects: objects.map((o) => o.replace(/\.o$/, "")), files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const decode = args[0] === "--decode";
  const [out, defaultTrace, libs, script, build] = decode
    ? [DECODE_LINKED, DECODE_TRACE, DECODE_LIBS, "node tools/aac-linked.mjs --decode, from the linker trace of engine/decode/build.sh", "engine/decode/build.sh"]
    : [LINKED, TRACE, LIBS, "node tools/aac-linked.mjs, from the linker trace of engine/aac/build.sh", "engine/aac/build.sh"];
  const trace = (decode ? args[1] : args[0]) ?? defaultTrace;
  const parts = linkedParts({ trace: readFileSync(trace, "utf8"), build: dirname(defaultTrace), src: join(REPO, "engine/aac/.src/ffmpeg"), libs });
  writeFileSync(out, JSON.stringify({ made: script, ...parts }, null, 2) + "\n");
  console.log(`${out.slice(REPO.length)}: ${parts.objects.length} objects, ${Object.keys(parts.files).length} files not under the LGPL alone`);
}
