import { createSha256 } from "./sha256.js";
import { filesFor } from "../catalogue/catalogue.js";

/**
 * Storage interface (the OPFS adapter and the test fake implement it):
 *   size(path) -> Promise<number | null>   null when the file does not exist
 *   append(path, bytes) -> Promise<void>   makes the file when it is missing
 *   flush(path) -> Promise<void>           commits all appended bytes of that file to storage
 *   read(path) -> Promise<Blob>
 *   remove(path) -> Promise<void>          no error when the file is missing
 *   readJson(path) -> Promise<object | null>
 *   writeJson(path, value) -> Promise<void>
 *   list(prefix) -> Promise<{ path: string, bytes: number }[]>
 *
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 */

/** Appended bytes after which the store asks the storage to commit them. */
const FLUSH_EVERY = 128 * 1024 * 1024;

export class ModelStoreError extends Error {
  /** @param {"http"|"hash"|"size"|"quota"|"aborted"} code */
  constructor(code, message, options) {
    super(message, options);
    this.name = "ModelStoreError";
    this.code = code;
  }
}

const fileName = (url) => url.split("?")[0].split("/").pop();
const isQuota = (e) => e?.name === "QuotaExceededError";

/**
 * @param {{ storage: any, fetchFn?: typeof fetch, rewriteUrl?: (url: string) => string }} options
 */
export function createModelStore({ storage, fetchFn = (...a) => fetch(...a), rewriteUrl = (url) => url }) {
  const pathsOf = (entry, file) => {
    const path = `models/${entry.id}/${fileName(file.url)}`;
    return { path, marker: `${path}.ok.json` };
  };

  async function fileStored(entry, file) {
    const { path, marker } = pathsOf(entry, file);
    const ok = await storage.readJson(marker);
    return !!ok && ok.bytes === file.bytes && ok.sha256 === file.sha256 && (await storage.size(path)) === file.bytes;
  }

  async function downloadFile(entry, file, { onProgress, signal }) {
    const { path, marker } = pathsOf(entry, file);
    const name = fileName(file.url);
    let hasher = file.sha256 ? createSha256() : null;
    let have = (await storage.size(path)) ?? 0;
    if (have > file.bytes) { await storage.remove(path); have = 0; }
    if (hasher && have > 0) await hashStored(path, hasher);

    let sinceFlush = 0;
    const flushQuietly = async () => { try { await storage.flush(path); } catch { /* the original error wins */ } };
    try {
      if (have < file.bytes) {
        const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
        const response = await fetchFn(rewriteUrl(file.url), { headers, signal });
        if (response.status === 200 && have > 0) {
          // The server ignored the range: its body is the whole file.
          await storage.remove(path);
          have = 0;
          if (hasher) hasher = createSha256();
        } else if (!(response.status === 200 || response.status === 206)) {
          throw new ModelStoreError("http", `${file.url} answered ${response.status}`);
        }
        await pump(response);
      }
      await storage.flush(path);
    } catch (e) {
      await flushQuietly();
      throw classify(e);
    }

    if ((await storage.size(path)) !== file.bytes) {
      await storage.remove(path);
      throw new ModelStoreError("size", `${name} has the wrong size`);
    }
    if (hasher && hasher.digestHex() !== file.sha256) {
      await storage.remove(path);
      throw new ModelStoreError("hash", `${name} has the wrong SHA-256 hash`);
    }
    await storage.writeJson(marker, { bytes: file.bytes, sha256: file.sha256 });

    async function pump(response) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          if (signal?.aborted) throw new ModelStoreError("aborted", "download aborted");
          const { done, value } = await reader.read();
          if (done) break;
          hasher?.update(value);
          await storage.append(path, value);
          have += value.length;
          sinceFlush += value.length;
          onProgress?.({ file: name, loadedBytes: have, totalBytes: file.bytes });
          if (sinceFlush >= FLUSH_EVERY) { await storage.flush(path); sinceFlush = 0; }
        }
      } finally {
        reader.cancel().catch(() => {});
      }
    }

    function classify(e) {
      if (e instanceof ModelStoreError) return e;
      if (signal?.aborted || e?.name === "AbortError") return new ModelStoreError("aborted", "download aborted", { cause: e });
      if (isQuota(e)) return new ModelStoreError("quota", "Not enough space on this device for the voice model.", { cause: e });
      return new ModelStoreError("http", `download of ${name} failed: ${e?.message ?? e}`, { cause: e });
    }
  }

  async function hashStored(path, hasher) {
    const reader = (await storage.read(path)).stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      hasher.update(value);
    }
  }

  return {
    /**
     * Progress events are per file, plus `entryLoadedBytes` and `entryTotalBytes` for all files of the entry
     * and the voice's file (files already stored count as loaded).
     * @param {ModelEntry} entry
     * @param {{ voice?: string, onProgress?: Function, signal?: AbortSignal }} [options]
     */
    async ensure(entry, { voice, onProgress, signal } = {}) {
      const out = [];
      const all = filesFor(entry, voice);
      const entryTotalBytes = all.reduce((sum, f) => sum + f.bytes, 0);
      let before = 0;
      for (const file of all) {
        if (!(await fileStored(entry, file))) {
          const progress = (p) => onProgress?.({ ...p, entryLoadedBytes: before + p.loadedBytes, entryTotalBytes });
          await downloadFile(entry, file, { onProgress: progress, signal });
        }
        before += file.bytes;
        out.push({ mount: file.mount, blob: await storage.read(pathsOf(entry, file).path) });
      }
      return out;
    },
    /** @param {ModelEntry} entry @param {string} [voice] */
    async isStored(entry, voice) {
      for (const file of filesFor(entry, voice)) if (!(await fileStored(entry, file))) return false;
      return true;
    },
    /** Removes every file under `models/<id>/`, the files of the voices included. @param {ModelEntry} entry */
    async remove(entry) {
      for (const { path } of await storage.list(`models/${entry.id}/`)) await storage.remove(path);
    },
  };
}
