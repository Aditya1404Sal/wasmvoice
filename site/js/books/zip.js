import { BookError } from "./book.js";

/** @typedef {{ name: string, method: number, compressedSize: number, size: number, offset: number, encrypted: boolean }} ZipEntry */

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_SEARCH = 65557;

/**
 * Read the central directory of a ZIP.
 * @param {Uint8Array} bytes
 * @returns {Map<string, ZipEntry>}
 */
export function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - EOCD_SEARCH); i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new BookError("zip", "no end of central directory");
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new BookError("zip", "ZIP64 is not supported");
  }
  const entries = new Map();
  const decoder = new TextDecoder("utf-8");
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CENTRAL_SIG) {
      throw new BookError("zip", "bad central directory");
    }
    const flags = view.getUint16(p + 8, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) {
      throw new BookError("zip", "ZIP64 is not supported");
    }
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, {
      name,
      method: view.getUint16(p + 10, true),
      compressedSize,
      size,
      offset,
      encrypted: (flags & 1) === 1,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** @param {Uint8Array} data @returns {Promise<Uint8Array>} */
export async function inflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Read one entry's bytes.
 * @param {Uint8Array} bytes
 * @param {ZipEntry} entry
 * @param {{ inflate?: (data: Uint8Array) => Promise<Uint8Array> }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function unzip(bytes, entry, { inflate = inflateRaw } = {}) {
  if (entry.encrypted) throw new BookError("drm", `${entry.name} is encrypted`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== LOCAL_SIG) {
    throw new BookError("zip", "bad local header");
  }
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw new BookError("zip", "truncated entry");
  let out;
  if (entry.method === 0) out = data.slice();
  else if (entry.method === 8) {
    try {
      out = await inflate(data);
    } catch {
      throw new BookError("zip", `cannot inflate ${entry.name}`);
    }
  } else throw new BookError("zip", `unsupported method ${entry.method}`);
  if (out.length !== entry.size) throw new BookError("zip", `wrong size for ${entry.name}`);
  return out;
}
