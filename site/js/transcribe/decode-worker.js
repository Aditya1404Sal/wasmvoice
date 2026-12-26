// Decoder worker (classic worker, for importScripts and FileReaderSync). One worker decodes one Blob.
// Page to worker: { type: "open", blob, rate }, then { type: "next" } after each piece.
// Worker to page: { type: "piece", pcm: Int16Array, start } | { type: "end", samples } | { error, code? }.
importScripts("/codec/decode/decode.js");

const SLICE_BYTES = 1024 * 1024;
const CODES = { 1: "unreadable", 2: "no-audio" };

let decoder = null;
let blob = null;
let reader = null;
// The 1 MiB of the Blob read last.
let slice = { start: 0, bytes: new Uint8Array(0) };
let handed = 0;

/** The decoder's read callback: copies up to `size` bytes at `pos` into the wasm memory at `ptr`. */
function readInput(ptr, size, pos) {
  try {
    if (pos >= blob.size) return 0;
    if (pos < slice.start || pos >= slice.start + slice.bytes.length) {
      slice = { start: pos, bytes: new Uint8Array(reader.readAsArrayBuffer(blob.slice(pos, pos + SLICE_BYTES))) };
    }
    const from = pos - slice.start;
    const n = Math.min(size, slice.bytes.length - from);
    decoder.HEAPU8.set(slice.bytes.subarray(from, from + n), ptr);
    return n;
  } catch {
    return -1;
  }
}

const fail = (code) => self.postMessage({ error: code, code });

/** Posts the next piece, or the end. */
function pull() {
  const n = decoder._decode_pull();
  if (n < 0) return fail("unreadable");
  if (n === 0) {
    decoder._decode_close();
    // An audio track that gives no samples has no sound either.
    if (handed === 0) return fail("no-audio");
    self.postMessage({ type: "end", samples: handed });
    return;
  }
  const at = decoder._decode_out() / 2;
  const pcm = decoder.HEAP16.slice(at, at + n);
  self.postMessage({ type: "piece", pcm, start: handed }, [pcm.buffer]);
  handed += n;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "open") {
      decoder = await createDecodeModule({ locateFile: (path) => "/codec/decode/" + path, readInput });
      blob = data.blob;
      reader = new FileReaderSync();
      const code = decoder._decode_open(blob.size, data.rate);
      if (code !== 0) return fail(CODES[code]);
      pull();
    } else if (data.type === "next") {
      pull();
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
