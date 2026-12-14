import { encodeWav } from "../../site/js/audio/wav.js";

/**
 * A stand-in for the Emscripten module of the engine. `crashWhileWriting`: line n's file stays open and half
 * written, then callMain throws (a trap). `readErrorAt`: reading line n's file fails with EIO. `throwValue`:
 * callMain throws it before any line.
 */
export function createFakeEngine({ failAtLine, stopAfter, skipTimingAt, crashWhileWriting, readErrorAt, throwValue } = {}) {
  const files = new Map();
  const logSource = { listener: null };
  const record = { args: null, linesFile: null };
  const FS = {
    streams: [],
    writeFile(path, data) { files.set(path, typeof data === "string" ? new TextEncoder().encode(data) : data); },
    readFile(path) {
      if (path.endsWith(`/line_${readErrorAt}.wav`)) throw new Error(`EIO: ${path}`);
      if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
      return files.get(path);
    },
    unlink(path) {
      if (!files.delete(path)) throw new Error(`ENOENT: ${path}`);
    },
    readdir(dir) {
      const names = [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1));
      return [".", "..", ...names];
    },
    mkdirTree() {},
  };
  const module = {
    FS,
    async callMain(args) {
      record.args = args;
      if (throwValue !== undefined) throw throwValue;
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
        const path = `${outDir}/line_${n}.wav`;
        if (n === crashWhileWriting) {
          FS.writeFile(path, Uint8Array.of(0x52, 0x49));
          FS.streams.push({ path });
          throw new Error("unreachable");
        }
        FS.writeFile(path, encodeWav({ sampleRate: 24000, channels: 1, pcm: Int16Array.of(n, 0, 0) }));
      }
      return 0;
    },
  };
  return { module, logSource, record, fsPaths: () => [...files.keys()] };
}
