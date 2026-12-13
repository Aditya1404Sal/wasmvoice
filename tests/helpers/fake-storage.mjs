/**
 * In-memory Storage for tests. Task 7 implements the same interface on OPFS.
 *
 * Storage interface:
 *   size(path) -> Promise<number | null>   null when the file does not exist
 *   append(path, bytes) -> Promise<void>   makes the file when it is missing
 *   flush(path) -> Promise<void>           commits all appended bytes of that file to storage
 *   read(path) -> Promise<Blob>
 *   remove(path) -> Promise<void>          no error when the file is missing
 *   readJson(path) -> Promise<object | null>
 *   writeJson(path, value) -> Promise<void>
 *   list(prefix) -> Promise<{ path: string, bytes: number }[]>
 *
 * @param {{ quotaBytes?: number }} [options] append stores bytes up to quotaBytes in total, then throws QuotaExceededError
 */
export function createFakeStorage({ quotaBytes = Infinity } = {}) {
  const files = new Map();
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
      appendCount++;
      this.lastAppendIndex.set(path, appendCount);
      if (take < bytes.length) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    },
    async flush(path) { flushLog.push({ path, size: fileSize(path), appends: appendCount }); },
    async read(path) {
      if (!files.has(path)) throw new Error(`no such file: ${path}`);
      return new Blob([files.get(path)]);
    },
    async remove(path) { files.delete(path); },
    async readJson(path) {
      const b = files.get(path);
      return b ? JSON.parse(new TextDecoder().decode(b)) : null;
    },
    async writeJson(path, value) { files.set(path, new TextEncoder().encode(JSON.stringify(value))); },
    async list(prefix) {
      return [...files].filter(([p]) => p.startsWith(prefix)).map(([path, b]) => ({ path, bytes: b.length }));
    },
  };
}
