import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DECODE_LIBS, DECODE_LINKED, DECODE_TRACE, LINKED, TRACE, licenceOf, linkedParts } from "../tools/aac-linked.mjs";

const LGPL = "/*\n * This file is part of FFmpeg.\n *\n * FFmpeg is free software; you can redistribute it and/or\n * modify it under the terms of the GNU Lesser General Public\n * License as published by the Free Software Foundation.\n */\n";
const MIT = "/*\n * Copyright (c) 2005-2014 Rich Felker, et al.\n *\n * Permission is hereby granted, free of charge, to any person obtaining\n * a copy of this software.\n */\n";
const IJG = "/*\n * This file is part of the Independent JPEG Group's software.\n */\n";

test("licenceOf reads the licence and the copyright lines from a file's head comment", () => {
  assert.deepEqual(licenceOf(MIT), { licences: ["MIT"], copyright: ["Copyright (c) 2005-2014 Rich Felker, et al."] });
  assert.deepEqual(licenceOf(LGPL).licences, ["LGPL"]);
  assert.deepEqual(licenceOf(`/*\n * based on public domain SHA-1 code\n${LGPL.slice(2)}`).licences, ["LGPL"]);
  assert.deepEqual(licenceOf("#define X 1\n").licences, []);
});

test("linkedParts lists the FFmpeg objects of the trace and the files in them that are not under the LGPL alone", () => {
  const tmp = mkdtempSync(join(tmpdir(), "wasmvoice-aac-linked-"));
  try {
    const build = join(tmp, "build"), src = join(tmp, "src");
    const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
    const object = (rel, deps) => { put(join(build, `${rel}.o`), ""); put(join(build, `${rel}.d`), `${rel}.o: ${deps.join(" \\\n  ")}\n`); };
    object("libavcodec/aacenc", ["src/libavcodec/aacenc.c", "src/libavutil/avsscanf.c", "config.h", "/sysroot/include/stdio.h"]);
    object("libavcodec/bsf/sink", ["src/libavcodec/bsf/sink.c", "src/libavcodec/jrevdct.c", "config.h"]);
    object("libavutil/sha", ["src/libavutil/sha.c"]);
    object("libavutil/unused", ["src/libavutil/unused.c"]);
    for (const [rel, text] of [["libavcodec/aacenc.c", LGPL], ["libavutil/avsscanf.c", MIT], ["libavcodec/bsf/sink.c", LGPL],
      ["libavcodec/jrevdct.c", IJG], ["libavutil/sha.c", LGPL], ["libavutil/unused.c", MIT]]) put(join(src, rel), text);
    put(join(build, "config.h"), "#define CONFIG_AAC_ENCODER 1\n");
    const trace = ["/tmp/emscripten_temp_x/aac_shim.o", "libavcodec/libavcodec.a(aacenc.o)", "libavcodec/libavcodec.a(sink.o)",
      "libavutil/libavutil.a(sha.o)", "/sysroot/lib/libc.a(printf.o)", ""].join("\n");
    const parts = linkedParts({ trace, build, src });
    assert.deepEqual(parts.objects, ["libavcodec/aacenc", "libavcodec/sink", "libavutil/sha"]);
    assert.deepEqual(parts.files, {
      "libavutil/avsscanf.c": { licences: ["MIT"], copyright: ["Copyright (c) 2005-2014 Rich Felker, et al."] },
      "config.h": { licences: [], copyright: [], generated: true },
      "libavcodec/jrevdct.c": { licences: ["IJG"], copyright: [] },
    });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test("engine/aac/linked.json is what the last AAC build's linker trace says", { skip: !existsSync(TRACE) && "no AAC build here" }, () => {
  const { objects, files } = JSON.parse(readFileSync(LINKED, "utf8"));
  const now = linkedParts({ trace: readFileSync(TRACE, "utf8"), build: dirname(TRACE), src: join(dirname(TRACE), "../.src/ffmpeg") });
  assert.deepEqual({ objects, files }, now);
});

test("engine/decode/linked.json is what the last decoder build's linker trace says", { skip: !existsSync(DECODE_TRACE) && "no decoder build here" }, () => {
  const { objects, files } = JSON.parse(readFileSync(DECODE_LINKED, "utf8"));
  const now = linkedParts({ trace: readFileSync(DECODE_TRACE, "utf8"), build: dirname(DECODE_TRACE), src: join(dirname(DECODE_TRACE), "../../aac/.src/ffmpeg"), libs: DECODE_LIBS });
  assert.deepEqual({ objects, files }, now);
});
