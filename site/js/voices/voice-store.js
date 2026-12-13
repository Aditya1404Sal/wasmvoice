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
  /** @param {"consent" | "clip" | "description" | "gone"} code */
  constructor(code, message = code) {
    super(message);
    this.name = "VoiceError";
    this.code = code;
  }
}

/** @param {any} storage the Storage interface (see model-store.js) */
export function createVoiceStore({ storage }) {
  const dir = (id) => `voices/${id}/`;
  const metaPath = (id) => `voices/${id}/meta.json`;
  const statePath = (id, entryId) => `voices/${id}/state-${entryId}.safetensors`;
  const markerPath = (id, entryId) => `voices/${id}/state-${entryId}.json`;

  const get = async (id) => {
    try {
      return (await storage.readJson(metaPath(id))) ?? null;
    } catch {
      return null;
    }
  };

  const removeAll = async (id) => {
    for (const { path } of await storage.list(dir(id))) await storage.remove(path);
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
      const voices = (await Promise.all([...ids].map(get))).filter(Boolean);
      return voices.sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    },

    /** @returns {Promise<Blob>} */
    async clipOf(id) {
      if ((await storage.size(`${dir(id)}clip.wav`)) === null) throw new VoiceError("gone", `No such voice: ${id}`);
      return storage.read(`${dir(id)}clip.wav`);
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
    readState: (id, entryId) => storage.read(statePath(id, entryId)),

    /** The state file first, the marker last; a failed write removes both. */
    async saveState(id, entryId, bytes) {
      const path = statePath(id, entryId);
      const marker = markerPath(id, entryId);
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
    },
  };
}
