/**
 * The shelf keeps narrations (and later books) in storage: one folder for each
 * item, `shelf/<id>/meta.json` plus its audio files.
 *
 * @typedef {{ id: string, kind: "narration" | "book", title: string, language: string,
 *   modelId: string, voice: string, state: "waiting" | "converting" | "ready" | "paused" | "failed",
 *   seconds: number | null, measuredSpeed?: number, createdAt: string, text?: string }} ShelfItem
 */

const TITLE_LENGTH = 40;

const titleOf = (text = "") => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > TITLE_LENGTH ? clean.slice(0, TITLE_LENGTH) + "…" : clean;
};

/** @param {any} storage the Storage interface (see model-store.js) */
export function createShelf(storage) {
  const metaPath = (id) => `shelf/${id}/meta.json`;

  const get = async (id) => storage.readJson(metaPath(id));

  return {
    get,

    /** @returns {Promise<ShelfItem>} */
    async add({ kind, title, language, modelId, voice, text }) {
      const item = {
        id: crypto.randomUUID(),
        kind,
        title: title ?? titleOf(text),
        language,
        modelId,
        voice,
        state: "waiting",
        seconds: null,
        createdAt: new Date().toISOString(),
        ...(text === undefined ? {} : { text }),
      };
      await storage.writeJson(metaPath(item.id), item);
      return item;
    },

    /** @returns {Promise<ShelfItem>} */
    async update(id, patch) {
      const item = await get(id);
      if (!item) throw new Error(`no such shelf item: ${id}`);
      const next = { ...item, ...patch, id: item.id, kind: item.kind, createdAt: item.createdAt };
      await storage.writeJson(metaPath(id), next);
      return next;
    },

    /** Newest first. */
    async list() {
      const ids = new Set();
      for (const { path } of await storage.list("shelf/")) ids.add(path.split("/")[1]);
      const items = (await Promise.all([...ids].map(get))).filter(Boolean);
      return items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    },

    async remove(id) {
      for (const { path } of await storage.list(`shelf/${id}/`)) await storage.remove(path);
    },

    async saveFile(id, name, bytes) {
      const path = `shelf/${id}/${name}`;
      await storage.remove(path);
      await storage.append(path, bytes);
      await storage.flush(path);
    },

    async readFile(id, name) {
      return storage.read(`shelf/${id}/${name}`);
    },
  };
}
