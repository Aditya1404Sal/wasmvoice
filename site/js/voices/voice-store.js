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

/** @param {any} storage the Storage interface (see model-store.js) */
export function createVoiceStore({ storage }) {
  const gone = (id) => new VoiceError("gone", `No such voice: ${JSON.stringify(id)}`);
  /** No path outside `voices/<id>/`: an id that is not one name part is no voice. */
  const checked = (id) => {
    if (!isName(id)) throw gone(id);
    return id;
  };
  const dir = (id) => `voices/${checked(id)}/`;
  const metaPath = (id) => `${dir(id)}meta.json`;

  /** The voice in the folder `id`; the folder's name is its id, whatever meta.json says. */
  const get = async (id) => {
    try {
      const meta = await storage.readJson(metaPath(id));
      return meta && typeof meta === "object" ? { ...meta, id } : null;
    } catch {
      return null;
    }
  };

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
        createdAt: new Date().toISOString(),
      };
      try {
        await storage.writeJson(metaPath(voice.id), voice);
      } catch (error) {
        await removeAll(voice.id).catch(() => {});
        throw error;
      }
      return voice;
    },

    /** Newest first; the same date sorts by id. A folder without a readable meta.json is skipped. */
    async list() {
      const ids = new Set();
      for (const { path } of await storage.list("voices/")) ids.add(path.split("/")[1]);
      const voices = (await Promise.all([...ids].filter(isName).map(get))).filter(Boolean);
      return voices.sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    },

    remove: removeAll,

    /** The sum of the sizes of every file of the voice. */
    async bytesOf(id) {
      return (await storage.list(dir(id))).reduce((n, f) => n + f.bytes, 0);
    },
  };
}
