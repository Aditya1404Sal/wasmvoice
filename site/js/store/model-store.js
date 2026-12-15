import { createSha256 } from "./sha256.js";
import { filesFor } from "../catalogue/catalogue.js";

/**
 * The Storage interface: opfs.js implements it on the page, tests/helpers/fake-storage.mjs in the tests.
 * @typedef {object} Storage
 * @property {(path: string) => Promise<number | null>} size null when the file does not exist
 * @property {(path: string, bytes: Uint8Array) => Promise<void>} append makes the file when it is missing
 * @property {(path: string) => Promise<void>} flush commits all appended bytes of that file to storage
 * @property {(path: string) => Promise<Blob>} read
 * @property {(path: string) => Promise<void>} remove removes a file, or a folder and all it holds; no error when it is missing
 * @property {(path: string) => Promise<any>} readJson null when the file is missing, empty or not JSON
 * @property {(path: string, value: any) => Promise<void>} writeJson
 * @property {(prefix: string) => Promise<{ path: string, bytes: number, modified: number }[]>} list
 *   every file under the prefix; `modified`: the time of its last write, in ms since 1970
 * @property {(prefix: string) => Promise<string[]>} folders the names of the folders right under the prefix
 *
 * @typedef {import("../catalogue/catalogue.js").ModelEntry} ModelEntry
 */

/** Appended bytes after which the store asks the storage to commit them. */
const FLUSH_EVERY = 128 * 1024 * 1024;

export class ModelStoreError extends Error {
  /** @param {"http"|"hash"|"size"|"quota"|"storage"|"aborted"} code */
  constructor(code, message, options) {
    super(message, options);
    this.name = "ModelStoreError";
    this.code = code;
  }
}

const fileName = (url) => url.split("?")[0].split("/").pop();
const isQuota = (e) => e?.name === "QuotaExceededError";

/**
 * @param {{ storage: Storage, fetchFn?: typeof fetch, rewriteUrl?: (url: string) => string, flushEvery?: number }} options
 */
export function createModelStore({ storage, fetchFn = (...a) => fetch(...a), rewriteUrl = (url) => url, flushEvery = FLUSH_EVERY }) {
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
    // A storage error is "quota" or "storage"; any other error of the download is "http" or "aborted".
    const onDisk = (promise) => promise.catch((e) => {
      if (isQuota(e)) throw new ModelStoreError("quota", "Not enough space on this device for the voice model.", { cause: e });
      throw new ModelStoreError("storage", `storing ${name} failed: ${e?.message ?? e}`, { cause: e });
    });
    // The marker of another version (a catalogue update): that file is no part of this one.
    const old = await onDisk(storage.readJson(marker));
    if (old && (old.bytes !== file.bytes || old.sha256 !== file.sha256)) {
      await onDisk(storage.remove(path));
      await onDisk(storage.remove(marker));
    }
    let hasher = file.sha256 ? createSha256() : null;
    let have = (await onDisk(storage.size(path))) ?? 0;
    if (have > file.bytes) { await onDisk(storage.remove(path)); have = 0; }
    if (hasher && have > 0) await hashPart();

    let sinceFlush = 0;
    const flushQuietly = async () => { try { await storage.flush(path); } catch { /* the original error wins */ } };
    try {
      if (have < file.bytes) {
        const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
        const response = await fetchFn(rewriteUrl(file.url), { headers, signal });
        if (response.status === 200 && have > 0) {
          // The server ignored the range: its body is the whole file.
          await onDisk(storage.remove(path));
          have = 0;
          if (hasher) hasher = createSha256();
        } else if (!(response.status === 200 || response.status === 206)) {
          await response.body?.cancel().catch(() => {});
          throw new ModelStoreError("http", `${file.url} answered ${response.status}`);
        }
        await pump(response);
      }
      await onDisk(storage.flush(path));

      if ((await onDisk(storage.size(path))) !== file.bytes) {
        await onDisk(storage.remove(path));
        throw new ModelStoreError("size", `${name} has the wrong size`);
      }
      if (hasher && hasher.digestHex() !== file.sha256) {
        await onDisk(storage.remove(path));
        throw new ModelStoreError("hash", `${name} has the wrong SHA-256 hash`);
      }
      await onDisk(storage.writeJson(marker, { bytes: file.bytes, sha256: file.sha256 }));
    } catch (e) {
      await flushQuietly();
      throw classify(e);
    }

    async function pump(response) {
      const reader = response.body.getReader();
      try {
        for (;;) {
          if (signal?.aborted) throw new ModelStoreError("aborted", "download aborted");
          const { done, value } = await reader.read();
          if (done) break;
          if (have + value.length > file.bytes) {
            await onDisk(storage.remove(path));
            throw new ModelStoreError("size", `${name} has the wrong size`);
          }
          hasher?.update(value);
          await onDisk(storage.append(path, value));
          have += value.length;
          sinceFlush += value.length;
          onProgress?.({ file: name, loadedBytes: have, totalBytes: file.bytes });
          if (sinceFlush >= flushEvery) { await onDisk(storage.flush(path)); sinceFlush = 0; }
        }
      } finally {
        reader.cancel().catch(() => {});
      }
    }

    /** Hashes the stored part; a Cancel stops it between reads. */
    async function hashPart() {
      const reader = (await onDisk(storage.read(path))).stream().getReader();
      try {
        for (;;) {
          if (signal?.aborted) throw new ModelStoreError("aborted", "download aborted");
          const { done, value } = await onDisk(reader.read());
          if (done) return;
          hasher.update(value);
        }
      } finally {
        reader.cancel().catch(() => {});
      }
    }

    function classify(e) {
      if (e instanceof ModelStoreError) return e;
      if (signal?.aborted || e?.name === "AbortError") return new ModelStoreError("aborted", "download aborted", { cause: e });
      return new ModelStoreError("http", `download of ${name} failed: ${e?.message ?? e}`, { cause: e });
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
