/**
 * The voice store keeps a person's own voices in storage: one folder for each voice, `voices/<id>/meta.json`.
 * A voice is a description in words. Voices of kind "clip" (made from a recording by an older version of the site,
 * with `clip.wav` and PocketTTS state files) are only listed and removed.
 *
 * @typedef {{ id: string, name: string, kind: "clip" | "description", transcript?: string,
 *   description?: string, clipSeconds?: number, createdAt: string }} Voice
 */

export const DESCRIPTION_MAX = 300;
const DEFAULT_NAME = "My voice";
const LOST_AFTER_MS = 10 * 60_000;

export class VoiceError extends Error {
  /** @param {"description" | "gone" | "model"} code */
  constructor(code, message = code) {
    super(message);
    this.name = "VoiceError";
    this.code = code;
  }
}

/** A voice id is one folder name part: not empty, no "/" and no "..". */
const isName = (id) => typeof id === "string" && id !== "" && id !== "." && !id.includes("/") && !id.includes("..");

/**
 * @param {{ storage: any, now?: () => number }} options `storage`: the Storage interface (see model-store.js);
 *   `now`: the clock of createdAt
 */
export function createVoiceStore({ storage, now = Date.now }) {
  const gone = (id) => new VoiceError("gone", `No such voice: ${JSON.stringify(id)}`);
  /** No path outside `voices/<id>/`: an id that is not one name part is no voice. */
  const checked = (id) => {
    if (!isName(id)) throw gone(id);
    return id;
  };
  const dir = (id) => `voices/${checked(id)}/`;
  const metaPath = (id) => `${dir(id)}meta.json`;

  /** The voice in the folder `id`, or null when meta.json is missing or not JSON; a read that fails throws. */
  const read = async (id) => {
    const meta = await storage.readJson(metaPath(id));
    // The folder's name is its id, whatever meta.json says.
    return meta && typeof meta === "object" ? { ...meta, id } : null;
  };
  const get = (id) => read(id).catch(() => null);

  /** meta.json first (from then on the voice is gone), then every other file, then the folder (OPFS has folders). */
  const removeAll = async (id) => {
    await storage.remove(metaPath(id));
    for (const { path } of await storage.list(dir(id))) await storage.remove(path);
    await storage.remove(`voices/${id}`);
  };

  return {
    get,

    /** A voice described in words; nothing else makes a voice. @returns {Promise<Voice>} */
    async add({ name, description }) {
      const text = (description ?? "").trim();
      if (!text || text.length > DESCRIPTION_MAX) {
        throw new VoiceError("description", `A description is 1 to ${DESCRIPTION_MAX} characters.`);
      }
      const voice = {
        id: crypto.randomUUID(),
        name: (name ?? "").trim() || DEFAULT_NAME,
        kind: "description",
        description: text,
        createdAt: new Date(now()).toISOString(),
      };
      try {
        await storage.writeJson(metaPath(voice.id), voice);
      } catch (error) {
        await removeAll(voice.id).catch(() => {});
        throw error;
      }
      return voice;
    },

    /**
     * Newest first; the same date sorts by id. A folder whose meta.json is missing or not JSON is skipped, and removed
     * once all its files are older than 10 minutes: a remove stopped there, or (when newer) a voice is being written.
     * A folder whose read fails is skipped this time and kept.
     */
    async list({ now = Date.now() } = {}) {
      const files = await storage.list("voices/");
      const ids = [...new Set(files.map((f) => f.path.split("/")[1]))].filter(isName);
      // A read that fails is no answer (undefined): the voice is left out, and its folder stays.
      const found = await Promise.all(ids.map((id) => read(id).catch((e) => {
        console.error(e);
        return undefined;
      })));
      for (const [i, id] of ids.entries()) {
        const old = files.filter((f) => f.path.startsWith(dir(id))).every((f) => now - f.modified > LOST_AFTER_MS);
        if (found[i] === null && old) await storage.remove(`voices/${id}`).catch((e) => console.error(e));
      }
      return found.filter(Boolean).sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    },

    remove: removeAll,

    /** The sum of the sizes of every file of the voice. */
    async bytesOf(id) {
      return (await storage.list(dir(id))).reduce((n, f) => n + f.bytes, 0);
    },
  };
}
