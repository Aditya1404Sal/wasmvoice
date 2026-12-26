import { speechText } from "../text/speech-text.js";
import { stripMarks, wholeMarks } from "../text/marks.js";

/**
 * The shelf keeps narrations (and later books) in storage: one folder for each
 * item, `shelf/<id>/meta.json` plus its audio files.
 *
 * @typedef {{ id: string, kind: "narration" | "book" | "transcript", title: string, language: string,
 *   modelId: string, voice: string, state: "choosing" | "waiting" | "converting" | "ready" | "paused" | "failed",
 *   seconds: number | null, measuredSpeed?: number, createdAt: string, text?: string,
 *   author?: string, cover?: string | null, textLength?: number, chapters?: ShelfChapter[],
 *   position?: { chapter: number, seconds: number }, source?: TranscriptSource, separate?: boolean,
 *   parts?: TranscriptPart[] | null, error?: string }} ShelfItem
 *   `error`: why a transcript failed before its audio was cut into parts
 * @typedef {{ title: string, chunks: number, done: number, segments: number,
 *   state: "waiting" | "converting" | "ready" | "failed", seconds: number | null, error?: string }} ShelfChapter
 *   `error`: a failed chapter's reason, the engine's message and its last log line
 * @typedef {{ type: "file" | "link", name: string, url?: string, seconds?: number | null, file?: string }} TranscriptSource
 *   A link's `seconds` is its length when the helper knew it; `file` names its stored audio once the download is whole.
 * @typedef {{ start: number, seconds: number, state: "waiting" | "converting" | "ready" | "failed", error?: string,
 *   voice?: boolean }} TranscriptPart
 *   A transcript's `parts` is null until the job has cut the audio; `start` counts seconds from the file's start;
 *   a part's states and `error` are a chapter's; `voice`: the part is separated, its 16 kHz voice is stored.
 */

const TITLE_LENGTH = 40;
const LOST_AFTER_MS = 10 * 60_000;

const titleOf = (text = "") => {
  const clean = Array.from(text.replace(/\s+/g, " ").trim());
  return clean.length > TITLE_LENGTH ? clean.slice(0, TITLE_LENGTH).join("") + "…" : clean.join("");
};

/** A file name inside an item folder: no empty name, no leading "/", no ".." part. */
const checkName = (name) => {
  if (typeof name !== "string" || !name || name.startsWith("/") || name.split("/").includes("..")) {
    throw new TypeError(`bad file name: ${name}`);
  }
};

/** The item's own files, which removeFiles never takes. */
const OWN_FILES = ["meta.json", "book.json", "cover.jpg", "cover.png"];

/** One chunk count, a whole number from 0, for each chapter. */
const checkCounts = (chapters, chunkCounts) => {
  if (chunkCounts?.length !== chapters.length || !chunkCounts.every((n) => Number.isInteger(n) && n >= 0)) {
    throw new RangeError(`${chapters.length} chapters need as many chunk counts: ${chunkCounts}`);
  }
};

/** A change of an item that is not on the shelf (any more): it was removed meanwhile, or never there. */
export class ItemGoneError extends Error {
  name = "ItemGoneError";
}

/** @param {import("./model-store.js").Storage} storage */
export function createShelf(storage) {
  const metaPath = (id) => `shelf/${id}/meta.json`;

  const get = async (id) => storage.readJson(metaPath(id));

  // One operation at a time for each id, in call order.
  const tails = new Map();
  const inOrder = (id, job) => {
    const run = (tails.get(id) ?? Promise.resolve()).then(job);
    const tail = run.catch(() => {});
    tails.set(id, tail);
    tail.then(() => tails.get(id) === tail && tails.delete(id));
    return run;
  };

  const readItem = async (id) => {
    const item = await get(id);
    if (!item) throw new ItemGoneError(`no such shelf item: ${id}`);
    return item;
  };

  const writeNext = async (item, patch) => {
    const next = { ...item, ...patch, id: item.id, kind: item.kind, createdAt: item.createdAt };
    await storage.writeJson(metaPath(item.id), next);
    return next;
  };

  const removeWhere = async (id, keep) => {
    for (const { path } of await storage.list(`shelf/${id}/`)) {
      if (!keep(path.slice(`shelf/${id}/`.length))) await storage.remove(path);
    }
  };

  const chaptersOf = (item, chunkCounts) => {
    checkCounts(item.chapters, chunkCounts);
    return item.chapters.map((c, i) => ({ ...c, chunks: chunkCounts[i], done: 0, segments: 0, state: "waiting", seconds: null }));
  };

  const shelf = {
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

    /**
     * A transcript waits with no parts; its files (source.<ext> for a link, part-NNN.wav, part-NNN.json, lines.json)
     * come with the job. `state` "choosing": it waits for Start.
     * @returns {Promise<ShelfItem>}
     */
    async addTranscript({ title, language, modelId, source, separate, state = "waiting" }) {
      const item = {
        id: crypto.randomUUID(),
        kind: "transcript",
        title,
        language,
        modelId,
        source,
        separate,
        state,
        seconds: null,
        parts: null,
        createdAt: new Date().toISOString(),
      };
      await storage.writeJson(metaPath(item.id), item);
      return item;
    },

    /**
     * Writes book.json, the cover, then meta.json last: a book that stops half
     * way has no meta.json and is not listed.
     * @returns {Promise<ShelfItem>}
     */
    async addBook({ book, language, modelId, voice, chunkCounts }) {
      checkCounts(book.chapters, chunkCounts);
      const id = crypto.randomUUID();
      const cover = book.cover ? (book.cover.type === "image/png" ? "cover.png" : "cover.jpg") : null;
      const item = {
        id,
        kind: "book",
        title: book.title,
        author: book.author,
        cover,
        language,
        modelId,
        voice,
        state: "choosing",
        seconds: null,
        // What the voice reads: code and tables as words are longer than their marked text.
        textLength: book.chapters.reduce((n, c) => n + speechText(c.text, language).length, 0),
        chapters: book.chapters.map((c, i) => ({
          title: c.title, chunks: chunkCounts[i], done: 0, segments: 0, state: "waiting", seconds: null,
        })),
        createdAt: new Date().toISOString(),
      };
      try {
        await storage.writeJson(`shelf/${id}/book.json`, {
          marks: 1,
          chapters: book.chapters.map(({ title, text }) => ({ title, text })),
        });
        if (cover) await shelf.saveFile(id, cover, book.cover.bytes);
        await storage.writeJson(metaPath(id), item);
      } catch (error) {
        await shelf.remove(id).catch(() => {});
        throw error;
      }
      return item;
    },

    /** @returns {Promise<{ title: string, text: string }[]>} */
    async readBookText(id) {
      const file = await storage.readJson(`shelf/${id}/book.json`);
      if (!file) throw new Error(`no book text: ${id}`);
      // Text stored before the flag: markers in whole pairs are the importers'; any other is the book's own character.
      if (file.marks === 1) return file.chapters;
      return file.chapters.map((c) => (wholeMarks(c.text) ? c : { ...c, text: stripMarks(c.text) }));
    },

    /**
     * @param {string} id
     * @param {object | ((item: ShelfItem) => object)} patch
     * @returns {Promise<ShelfItem>}
     */
    update(id, patch) {
      return inOrder(id, async () => {
        const item = await readItem(id);
        return writeNext(item, typeof patch === "function" ? patch(item) : patch);
      });
    },

    updateChapter(id, index, patch) {
      return shelf.update(id, (item) => {
        if (!item.chapters?.[index]) throw new Error(`no such chapter: ${index}`);
        return { chapters: item.chapters.map((c, i) => (i === index ? { ...c, ...patch } : c)) };
      });
    },

    /**
     * Starts every chapter again and removes the audio; a missing modelId, voice or language stays as it is.
     * meta.json goes first: after a crash in between, the chapters are made again over the old files.
     */
    resetBook(id, { modelId, voice, language, chunkCounts }) {
      return inOrder(id, async () => {
        const item = await readItem(id);
        const { position, ...rest } = item;
        const next = {
          ...rest,
          modelId: modelId ?? item.modelId,
          voice: voice ?? item.voice,
          language: language ?? item.language,
          state: "waiting",
          seconds: null,
          chapters: chaptersOf(item, chunkCounts),
        };
        await storage.writeJson(metaPath(id), next);
        await removeWhere(id, (name) => !/^chapter-/.test(name) && !name.startsWith("parts/"));
        return next;
      });
    },

    /** Sets the voice choice of a book that is still choosing; no file is removed. */
    setChoice(id, { modelId, voice, language, chunkCounts }) {
      return inOrder(id, async () => {
        const item = await readItem(id);
        if (item.state !== "choosing") throw new Error(`not choosing: ${id}`);
        const next = { ...item, modelId, voice, language, chapters: chaptersOf(item, chunkCounts) };
        await storage.writeJson(metaPath(id), next);
        return next;
      });
    },

    /** A paused book without work goes back to "choosing" with a new choice; no file is removed. */
    backToChoosing(id, { modelId, voice, language, chunkCounts }) {
      return inOrder(id, async () => {
        const item = await readItem(id);
        if (item.state !== "paused" || !item.chapters.every((c) => c.done === 0 && c.state !== "ready")) {
          throw new Error(`not a paused book without work: ${id}`);
        }
        const next = { ...item, state: "choosing", modelId, voice, language, chapters: chaptersOf(item, chunkCounts) };
        await storage.writeJson(metaPath(id), next);
        return next;
      });
    },

    /** Newest first; the same date sorts by id. */
    async list() {
      const ids = await storage.folders("shelf/");
      const items = (await Promise.all(ids.map((id) => get(id).catch(() => null)))).filter(Boolean);
      return items.sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    },

    remove(id) {
      return inOrder(id, () => storage.remove(`shelf/${id}`));
    },

    /**
     * Removes the folders that a crash during Remove or Add left without a readable meta.json.
     * A folder with a file of the last ten minutes stays: another tab may be adding that book.
     */
    async removeLost({ now = Date.now() } = {}) {
      for (const id of await storage.folders("shelf/")) {
        await inOrder(id, async () => {
          if (await get(id)) return;
          const files = await storage.list(`shelf/${id}/`);
          if (!files.every((f) => now - f.modified > LOST_AFTER_MS)) return;
          // A meta.json that was being written may read now.
          if (await get(id)) return;
          await storage.remove(`shelf/${id}`);
        });
      }
    },

    async removeFiles(id, prefix) {
      checkName(prefix);
      if (OWN_FILES.some((name) => name.startsWith(prefix))) throw new TypeError(`removeFiles would take an item file: ${prefix}`);
      await inOrder(id, () => removeWhere(id, (name) => !name.startsWith(prefix)));
    },

    /** The sum of the sizes of the item's files. */
    async bytesOf(id) {
      return (await storage.list(`shelf/${id}/`)).reduce((n, f) => n + f.bytes, 0);
    },

    async saveFile(id, name, bytes) {
      checkName(name);
      const path = `shelf/${id}/${name}`;
      await storage.remove(path);
      await storage.append(path, bytes);
      await storage.flush(path);
    },

    /** Writes the stream's bytes as the file, then commits it; a stream that breaks leaves no file. */
    async saveStream(id, name, stream) {
      checkName(name);
      const path = `shelf/${id}/${name}`;
      await storage.remove(path);
      try {
        for await (const bytes of stream) await storage.append(path, bytes);
        await storage.flush(path);
      } catch (e) {
        await storage.remove(path).catch(() => {});
        throw e;
      }
    },

    async readFile(id, name) {
      checkName(name);
      return storage.read(`shelf/${id}/${name}`);
    },
  };
  return shelf;
}
