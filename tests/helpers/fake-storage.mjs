/**
 * In-memory Storage for tests; site/js/store/opfs.js implements the same interface on OPFS.
 * @param {{ quotaBytes?: number }} [options] append stores bytes up to quotaBytes in total, then throws QuotaExceededError
 * @returns {import("../../site/js/store/model-store.js").Storage
 *   & { flushLog: { path: string, size: number, appends: number }[], lastAppendIndex: Map<string, number> }}
 */
export function createFakeStorage({ quotaBytes = Infinity } = {}) {
  const files = new Map();
  /** @type {Map<string, number>} the time of each file's last write */
  const times = new Map();
  /** @type {{ path: string, size: number, appends: number }[]} */
  const flushLog = [];
  let appendCount = 0;
  const fileSize = (path) => files.get(path)?.length ?? 0;
  const total = () => [...files.values()].reduce((n, b) => n + b.length, 0);
  return {
    flushLog,
    lastAppendIndex: new Map(),
    async size(path) { return files.has(path) ? files.get(path).length : null; },
    async append(path, bytes) {
      const room = Math.max(0, quotaBytes - total());
      const take = Math.min(room, bytes.length);
      const old = files.get(path) ?? new Uint8Array(0);
      const next = new Uint8Array(old.length + take);
      next.set(old);
      next.set(bytes.subarray(0, take), old.length);
      files.set(path, next);
      times.set(path, Date.now());
      appendCount++;
      this.lastAppendIndex.set(path, appendCount);
      if (take < bytes.length) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    },
    async flush(path) { flushLog.push({ path, size: fileSize(path), appends: appendCount }); },
    async read(path) {
      if (!files.has(path)) throw new Error(`no such file: ${path}`);
      return new Blob([files.get(path)]);
    },
    // A file, or a folder: every file under it.
    async remove(path) {
      for (const p of [...files.keys()]) {
        if (p === path || p.startsWith(path + "/")) { files.delete(p); times.delete(p); }
      }
    },
    async readJson(path) {
      const b = files.get(path);
      if (!b) return null;
      try {
        return JSON.parse(new TextDecoder().decode(b));
      } catch {
        return null;
      }
    },
    async writeJson(path, value) {
      files.set(path, new TextEncoder().encode(JSON.stringify(value)));
      times.set(path, Date.now());
    },
    async list(prefix) {
      return [...files].filter(([p]) => p.startsWith(prefix)).map(([path, b]) => ({ path, bytes: b.length, modified: times.get(path) }));
    },
    // A folder exists here while it holds a file.
    async folders(prefix) {
      const under = [...files.keys()].filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length).split("/"));
      return [...new Set(under.filter((parts) => parts.length > 1).map((parts) => parts[0]))];
    },
  };
}
