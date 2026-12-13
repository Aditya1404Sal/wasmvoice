import { encodeWav } from "../../site/js/audio/wav.js";

/** A stand-in for the Emscripten module of the engine. */
export function createFakeEngine({ failAtLine, stopAfter, skipTimingAt } = {}) {
  const files = new Map();
  const logSource = { listener: null };
  const record = { args: null, linesFile: null };
  const FS = {
    writeFile(path, data) { files.set(path, typeof data === "string" ? new TextEncoder().encode(data) : data); },
    readFile(path) {
      if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
      return files.get(path);
    },
    unlink(path) {
      if (!files.delete(path)) throw new Error(`ENOENT: ${path}`);
    },
    mkdirTree() {},
  };
  const module = {
    FS,
    async callMain(args) {
      record.args = args;
      const linesPath = args[args.indexOf("--batch-text-file") + 1];
      const outDir = args[args.indexOf("--out-dir") + 1];
      record.linesFile = new TextDecoder().decode(files.get(linesPath));
      const count = record.linesFile.split("\n").length - 1;
      for (let n = 1; n <= count; n++) {
        if (n === failAtLine) {
          logSource.listener?.("error: device lost");
          return 1;
        }
        if (n === stopAfter + 1) return 0;
        if (n !== skipTimingAt) logSource.listener?.(`[TIMING] request.line_${n}.wall_ms ${100 + n}.5`);
        await Promise.resolve();
        FS.writeFile(`${outDir}/line_${n}.wav`, encodeWav({ sampleRate: 24000, channels: 1, pcm: Int16Array.of(n, 0, 0) }));
      }
      return 0;
    },
  };
  return { module, logSource, record, fsPaths: () => [...files.keys()] };
}
