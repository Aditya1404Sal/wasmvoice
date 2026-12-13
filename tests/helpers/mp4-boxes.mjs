// Box walking for the MP4 tests: reads what the writers wrote, without the code under test.
import assert from "node:assert/strict";

export const u32 = (b, at) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);
export const u64 = (b, at) => Number(new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(at));
export const fourcc = (b, at) => String.fromCharCode(...b.subarray(at, at + 4));

/** Bytes between a box header and its first child box. */
const SKIP = { stsd: 8, meta: 4, mp4a: 28 };

/** @returns {{ type: string, start: number, end: number }[]} the boxes in [from, to) */
export function boxes(file, from = 0, to = file.length) {
  const out = [];
  for (let at = from; at < to; ) {
    const size = u32(file, at);
    out.push({ type: fourcc(file, at + 4), start: at, end: at + size });
    at += size;
  }
  return out;
}

/** @returns {{ type: string, start: number, end: number }[]} the child boxes of a box */
export const childrenOf = (file, parent) => boxes(file, parent.start + 8 + (SKIP[parent.type] ?? 0), parent.end);

/**
 * Finds a box by a path of types, for example ["moov", "trak", "mdia", "mdhd"], from the top level or inside `parent`.
 * @returns {{ type: string, start: number, end: number }}
 */
export function find(file, path, parent = null) {
  let found = parent;
  for (const type of path) {
    const list = found ? childrenOf(file, found) : boxes(file);
    found = list.find((b) => b.type === type);
    assert.ok(found, `box ${type} is missing`);
  }
  return found;
}
