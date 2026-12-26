// Engine worker (classic worker). One worker does one run; the page ends it after "done" or "error".
// Page to worker: { type: "run", files: { mount, blob }[], env, args, lines?, collect? }.
// With `lines` it is a batch run; without, callMain(args) runs once and the files in `collect` come back.

// The engine runs with --threads 1 and a pool of one thread: it must also see one core, or a part of it
// starts a thread for each core and the run never ends.
Object.defineProperty(WorkerNavigator.prototype, "hardwareConcurrency", { get: () => 1, configurable: true });

const engineUrl = new URL(self.location.href).searchParams.get("engine");
importScripts(engineUrl + "audiocpp_cli.js");

const PIECE_BYTES = 64 * 1024 * 1024;
const LOG_TAIL = 40;

/** A Uint8Array that owns its whole (non-shared) buffer, so a transfer moves only these bytes. */
const own = (bytes) =>
  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
    ? bytes : bytes.slice();

const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));

/** Copies a blob into the engine's file system in pieces of 64 MiB. */
async function mount(FS, path, blob) {
  if (parentOf(path)) FS.mkdirTree(parentOf(path));
  const stream = FS.open(path, "w");
  try {
    FS.truncate(path, blob.size);
    for (let offset = 0; offset < blob.size; offset += PIECE_BYTES) {
      const bytes = new Uint8Array(await blob.slice(offset, offset + PIECE_BYTES).arrayBuffer());
      FS.write(stream, bytes, 0, bytes.length, offset);
    }
  } finally {
    FS.close(stream);
  }
}

self.onmessage = async ({ data }) => {
  if (data?.type !== "run") return;
  const logSource = { listener: null };
  /** @type {string[]} */
  const tail = [];
  const log = (line) => {
    tail.push(line);
    if (tail.length > LOG_TAIL) tail.shift();
    logSource.listener?.(line);
  };
  let controller = null;
  try {
    controller = await import("./run-controller.js");
    const { runBatch, EngineRunError, messageOf, thrownStatus, missingFileMessage } = controller;

    // No message before the engine exists: the page reads an error without one as an engine that could not start.
    const t0 = performance.now();
    const module = await createAudioCpp({
      mainScriptUrlOrBlob: new URL(engineUrl + "audiocpp_cli.js", self.location.href).href,
      locateFile: (path) => new URL(engineUrl + path, self.location.href).href,
      preRun: [(m) => Object.assign(m.ENV, data.env ?? {})],
      print: log,
      printErr: log,
    });
    const initMs = performance.now() - t0;

    self.postMessage({ type: "status", phase: "mounting" });
    const t1 = performance.now();
    for (const file of data.files) await mount(module.FS, file.mount, file.blob);
    const mountMs = performance.now() - t1;

    self.postMessage({ type: "status", phase: "working" });
    if (data.lines) {
      const { wallMs } = await runBatch(module, logSource, { args: data.args, lines: data.lines }, ({ index, wav, wallMs }) => {
        const bytes = own(wav);
        self.postMessage({ type: "line", index, wav: bytes, wallMs }, [bytes.buffer]);
      });
      self.postMessage({ type: "done", wallMs, initMs, mountMs });
      return;
    }

    const collect = data.collect ?? [];
    for (const path of collect) if (parentOf(path)) module.FS.mkdirTree(parentOf(path));
    let status;
    try {
      status = await module.callMain([...data.args]);
    } catch (e) {
      throw new EngineRunError(messageOf(e), thrownStatus(e), tail);
    }
    if (status !== 0) throw new EngineRunError(`engine exited with status ${status}`, status, tail);
    const files = collect.map((path) => {
      try {
        return { path, bytes: own(module.FS.readFile(path)) };
      } catch {
        throw new EngineRunError(missingFileMessage(path), status, tail);
      }
    });
    self.postMessage({ type: "done", wallMs: [], initMs, mountMs, files }, files.map((f) => f.bytes.buffer));
  } catch (e) {
    // When run-controller.js did not load, String gives the message.
    self.postMessage({
      type: "error",
      message: controller ? controller.messageOf(e) : String(e),
      status: controller ? controller.thrownStatus(e) : null,
      logTail: e?.logTail ?? tail,
    });
  }
};
