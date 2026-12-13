import { wavSeconds } from "../audio/wav.js";

/**
 * The voice store keeps a person's own voices in storage: one folder for each
 * voice, `voices/<id>/meta.json` (written last) plus `clip.wav` and the
 * PocketTTS state files `state-<entryId>.safetensors` with a marker
 * `state-<entryId>.json`.
 *
 * @typedef {{ id: string, name: string, kind: "clip" | "description", transcript?: string,
 *   description?: string, clipSeconds?: number, createdAt: string }} Voice
 */

export const DESCRIPTION_MAX = 300;
const DEFAULT_NAME = "My voice";

export class VoiceError extends Error {
  /** @param {"consent" | "clip" | "description" | "gone" | "words" | "model"} code */
  constructor(code, message = code) {
    super(message);
    this.name = "VoiceError";
    this.code = code;
  }
}

/** A voice id or an entry id is one folder or file name part: not empty, no "/" and no "..". */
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
  const statePath = (id, entryId) => `${dir(id)}state-${checked(entryId)}.safetensors`;
  const markerPath = (id, entryId) => `${dir(id)}state-${checked(entryId)}.json`;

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

  /** A file of the voice; a file that is missing (the voice was removed) is VoiceError("gone"). */
  const readFile = async (id, path) => {
    try {
      return await storage.read(path);
    } catch (error) {
      if ((await storage.size(path).catch(() => null)) !== null) throw error;
      throw gone(id);
    }
  };

  return {
    statePath,
    get,

    /** @returns {Promise<Voice>} */
    async add({ name, kind, clipWav, transcript, description, consent }) {
      if (consent !== true) throw new VoiceError("consent", "A voice is saved only with the consent tick.");
      const text = (description ?? "").trim();
      if (kind === "clip") {
        if (!clipWav?.length) throw new VoiceError("clip", "A clip voice needs a clip.");
      } else if (kind === "description") {
        if (!text || text.length > DESCRIPTION_MAX) {
          throw new VoiceError("description", `A description is 1 to ${DESCRIPTION_MAX} characters.`);
        }
      } else {
        throw new VoiceError("clip", `Unknown voice kind: ${kind}`);
      }
      const spoken = (transcript ?? "").trim();
      const voice = {
        id: crypto.randomUUID(),
        name: (name ?? "").trim() || DEFAULT_NAME,
        kind,
        ...(kind === "clip" && spoken ? { transcript: spoken } : {}),
        ...(kind === "description" ? { description: text } : {}),
        ...(kind === "clip" ? { clipSeconds: wavSeconds(clipWav) } : {}),
        createdAt: new Date().toISOString(),
      };
      try {
        if (kind === "clip") {
          const path = `${dir(voice.id)}clip.wav`;
          await storage.append(path, clipWav);
          await storage.flush(path);
        }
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

    /** @returns {Promise<Blob>} */
    async clipOf(id) {
      return readFile(id, `${dir(id)}clip.wav`);
    },

    remove: removeAll,

    /** The sum of the sizes of every file of the voice. */
    async bytesOf(id) {
      return (await storage.list(dir(id))).reduce((n, f) => n + f.bytes, 0);
    },

    /** True only when the marker exists and the state file has the size the marker names. */
    async hasState(id, entryId) {
      const marker = await storage.readJson(markerPath(id, entryId)).catch(() => null);
      return !!marker && (await storage.size(statePath(id, entryId))) === marker.bytes;
    },

    /** @returns {Promise<Blob>} the PocketTTS state file; the caller checked `hasState` */
    async readState(id, entryId) {
      return readFile(id, statePath(id, entryId));
    },

    /**
     * The state file first, the marker last; a failed write removes both. A voice that is removed before or
     * during the write (in another tab) gets no files: VoiceError("gone").
     */
    async saveState(id, entryId, bytes) {
      const path = statePath(id, entryId);
      const marker = markerPath(id, entryId);
      if (!(await get(id))) throw gone(id);
      try {
        await storage.remove(marker);
        await storage.remove(path);
        await storage.append(path, bytes);
        await storage.flush(path);
        await storage.writeJson(marker, { bytes: bytes.length });
      } catch (error) {
        await storage.remove(marker).catch(() => {});
        await storage.remove(path).catch(() => {});
        throw error;
      }
      // remove() takes meta.json first: without it, a Remove ran during the write and may have missed these files.
      if (!(await get(id))) {
        await removeAll(id);
        throw gone(id);
      }
    },
  };
}
