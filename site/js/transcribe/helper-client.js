// The page side of the local helper (helper/helper.ts): its status, a link's audio, the yt-dlp update, and the
// link's audio saved on the shelf. Only the link goes to the helper; it runs on this computer.
import { abortError } from "../abort.js";

export const HELPER = "http://127.0.0.1:47821";
const NAME = "wasmvoice-helper";
/** One status request may hang (a helper that starts, Chrome's question); the next poll asks again. */
const STATUS_TIMEOUT_MS = 5000;
const STOPPED = "The download stopped. Check that the helper runs, then try again.";
export const REFUSED = "The helper did not accept this page. Install it again with the line in the dialog.";
const MESSAGES = {
  refused: REFUSED,
  missing: STOPPED,
  stopped: STOPPED,
  live: "Live videos cannot be downloaded.",
  playlist: "Playlists cannot be downloaded. Paste the link of one video.",
  link: "This is not a link to a video.",
  busy: "The helper is getting another video. Try again when it is done.",
};
const ANSWERS = new Set(["live", "playlist", "link", "busy", "yt-dlp"]);

export class HelperError extends Error {
  /**
   * @param {"missing" | "refused" | "live" | "playlist" | "link" | "busy" | "yt-dlp" | "stopped"} code
   * @param {string} [line] yt-dlp's last line, for "yt-dlp"
   */
  constructor(code, line) {
    super(code === "yt-dlp" ? `yt-dlp could not get this video: ${line ?? ""}` : MESSAGES[code]);
    this.name = "HelperError";
    this.code = code;
    if (line !== undefined) this.line = line;
  }
}

/**
 * @param {AbortSignal} [signal]
 * @param {{ base?: string, timeoutMs?: number }} [options] `base`: the helper's address (tests)
 * @returns {Promise<{ ok: true, ytDlp: string } | { ok: false, refused?: true }>} no helper, or none that answers in time, is
 *   `{ ok: false }`; a helper that refuses this page says `refused`
 */
export async function helperStatus(signal, { base = HELPER, timeoutMs = STATUS_TIMEOUT_MS } = {}) {
  if (signal?.aborted) throw abortError();
  const stop = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  try {
    const response = await fetch(`${base}/status`, { signal: stop });
    if (response.status === 403) {
      const refusal = await response.json().catch(() => null);
      return refusal?.error === "refused" ? { ok: false, refused: true } : { ok: false };
    }
    const body = response.ok ? await response.json() : null;
    return body?.name === NAME ? { ok: true, ytDlp: String(body.ytDlp ?? "") } : { ok: false };
  } catch {
    if (signal?.aborted) throw abortError();
    return { ok: false };
  }
}

/** A number from a header, or null when it is missing or not a number. */
const numberOf = (text) => (text !== null && text !== "" && Number.isFinite(Number(text)) ? Number(text) : null);

/**
 * Asks the helper for the link's best audio. It resolves once the helper has answered with the first bytes; the
 * stream then gives the rest and breaks with HelperError "stopped" when the download stops.
 * @param {string} url
 * @param {{ signal?: AbortSignal, onBytes?: (progress: { loadedBytes: number, totalBytes: number | null }) => void,
 *   base?: string }} [options]
 * @returns {Promise<{ title: string, seconds: number | null, type: string, bytes: number | null, stream: ReadableStream<Uint8Array> }>}
 *   `bytes` is the size the helper expects, when it knows it
 */
export async function fetchLinkAudio(url, { signal, onBytes, base = HELPER } = {}) {
  let response;
  try {
    response = await fetch(`${base}/audio`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }), signal,
    });
  } catch (e) {
    if (signal?.aborted) throw abortError();
    throw new HelperError("missing");
  }
  if (response.status === 403) throw new HelperError("refused");
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const code = ANSWERS.has(body?.error) ? body.error : "missing";
    throw new HelperError(code, code === "yt-dlp" ? String(body.line ?? "") : undefined);
  }
  const bytes = numberOf(response.headers.get("X-Bytes"));
  const reader = response.body.getReader();
  let loaded = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch {
        controller.error(signal?.aborted ? abortError() : new HelperError("stopped"));
        return;
      }
      if (chunk.done) return controller.close();
      loaded += chunk.value.length;
      onBytes?.({ loadedBytes: loaded, totalBytes: bytes });
      controller.enqueue(chunk.value);
    },
    cancel: (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 });
  return {
    title: decodeURIComponent(response.headers.get("X-Title") ?? ""),
    seconds: numberOf(response.headers.get("X-Duration")),
    type: (response.headers.get("Content-Type") ?? "").split(";")[0].trim(),
    bytes,
    stream,
  };
}

/** Asks the helper to update yt-dlp (it does at most once a day). @returns {Promise<{ ytDlp: string }>} */
export async function updateYtDlp({ signal, base = HELPER } = {}) {
  let response;
  try {
    response = await fetch(`${base}/update`, { method: "POST", signal });
  } catch {
    if (signal?.aborted) throw abortError();
    throw new HelperError("missing");
  }
  if (!response.ok) throw new HelperError("missing");
  const body = await response.json();
  return { ytDlp: String(body?.ytDlp ?? "") };
}

/**
 * Saves the link's audio as the transcript's source.webm or source.m4a; the item then names the file. A download
 * that stops leaves no file, and the item fails with the reason (`messageOf`); a stop by `signal` changes nothing.
 * @param {{ shelf: ReturnType<typeof import("../store/shelf.js").createShelf>, id: string,
 *   audio: { type: string, stream: ReadableStream<Uint8Array> }, messageOf?: (error: unknown) => string }} input
 * @returns {Promise<import("../store/shelf.js").ShelfItem>}
 */
export async function storeLinkAudio({ shelf, id, audio, messageOf = (e) => e?.message ?? String(e) }) {
  const file = audio.type === "audio/mp4" ? "source.m4a" : "source.webm";
  try {
    await shelf.removeFiles(id, "source.");
    await shelf.saveStream(id, file, audio.stream);
  } catch (e) {
    if (e?.name !== "AbortError") await shelf.update(id, { state: "failed", error: messageOf(e) }).catch(() => {});
    throw e;
  }
  return shelf.update(id, (latest) => ({ source: { ...latest.source, file } }));
}
