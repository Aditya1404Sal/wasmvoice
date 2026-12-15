// The Storage interface of model-store.js on the browser's private file system (OPFS).
// Chrome's createWritable({ keepExistingData: true }) starts from a full copy of the file,
// so one writable stays open per path between appends, and flush(path) commits it.

/** @returns {Promise<import("./model-store.js").Storage>} */
export async function createOpfsStorage() {
  const root = await navigator.storage.getDirectory();
  /** @type {Map<string, FileSystemWritableFileStream>} */
  const open = new Map();

  const names = (path) => path.split("/").filter(Boolean);
  const isMissing = (e) => e?.name === "NotFoundError";

  async function folder(parts, create) {
    let dir = root;
    for (const name of parts) dir = await dir.getDirectoryHandle(name, { create });
    return dir;
  }

  async function fileHandle(path, create) {
    const parts = names(path);
    return (await folder(parts.slice(0, -1), create)).getFileHandle(parts.at(-1), { create });
  }

  async function flush(path) {
    const writable = open.get(path);
    if (!writable) return;
    open.delete(path);
    await writable.close();
  }

  async function size(path) {
    await flush(path);
    try {
      return (await (await fileHandle(path, false)).getFile()).size;
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  async function append(path, bytes) {
    let writable = open.get(path);
    try {
      if (!writable) {
        const handle = await fileHandle(path, true);
        const committed = (await handle.getFile()).size;
        writable = await handle.createWritable({ keepExistingData: true });
        open.set(path, writable);
        await writable.seek(committed);
      }
      await writable.write(bytes);
    } catch (e) {
      // The uncommitted bytes are lost; the caller re-reads the committed size.
      if (writable) {
        open.delete(path);
        await writable.abort().catch(() => {});
      }
      throw e;
    }
  }

  async function read(path) {
    await flush(path);
    return (await fileHandle(path, false)).getFile();
  }

  async function remove(path) {
    for (const [p, writable] of open) {
      if (p === path || p.startsWith(path + "/")) {
        open.delete(p);
        await writable.abort().catch(() => {});
      }
    }
    const parts = names(path);
    try {
      await (await folder(parts.slice(0, -1), false)).removeEntry(parts.at(-1), { recursive: true });
    } catch (e) {
      if (!isMissing(e)) throw e;
    }
  }

  // A crash during a first write leaves an empty file: it counts as missing. It is not removed,
  // because a first write that is still going on is empty too; the next write replaces it.
  async function readJson(path) {
    let text;
    for (let attempt = 1; ; attempt++) {
      try {
        text = await (await (await fileHandle(path, false)).getFile()).text();
        break;
      } catch (e) {
        if (isMissing(e)) return null;
        // A write that commits between getFile() and the read makes that File unreadable: read the new one.
        if (e?.name !== "NotReadableError" || attempt === 3) throw e;
      }
    }
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async function writeJson(path, value) {
    const writable = await (await fileHandle(path, true)).createWritable();
    try {
      await writable.write(JSON.stringify(value));
      await writable.close();
    } catch (e) {
      await writable.abort().catch(() => {});
      throw e;
    }
  }

  async function list(prefix) {
    const parts = names(prefix);
    let dir;
    try {
      dir = await folder(parts, false);
    } catch (e) {
      if (isMissing(e)) return [];
      throw e;
    }
    const out = [];
    // Writes go on during a walk: Chrome lists a writable's "<name>.crswap" until close() moves it over
    // the file, and a file or folder may be removed. Neither is listed.
    const walk = async (d, base) => {
      try {
        for await (const [name, handle] of d.entries()) {
          if (name.endsWith(".crswap")) continue;
          if (handle.kind === "file") {
            const file = await handle.getFile().catch((e) => { if (isMissing(e)) return null; throw e; });
            if (file) out.push({ path: base + name, bytes: file.size, modified: file.lastModified });
          } else await walk(handle, base + name + "/");
        }
      } catch (e) {
        if (!isMissing(e)) throw e;
      }
    };
    await walk(dir, parts.length ? parts.join("/") + "/" : "");
    return out;
  }

  async function folders(prefix) {
    const out = [];
    try {
      for await (const [name, handle] of (await folder(names(prefix), false)).entries()) {
        if (handle.kind === "directory") out.push(name);
      }
    } catch (e) {
      if (!isMissing(e)) throw e;
    }
    return out;
  }

  return { size, append, flush, read, remove, readJson, writeJson, list, folders };
}
