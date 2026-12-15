import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createSha256 } from "../site/js/store/sha256.js";

const ref = (b) => createHash("sha256").update(b).digest("hex");

test("empty input", () => assert.equal(createSha256().digestHex(), ref(Buffer.alloc(0))));
test("abc", () => {
  const h = createSha256();
  h.update(new TextEncoder().encode("abc"));
  assert.equal(h.digestHex(), ref("abc"));
});
test("1 MiB in one update", () => {
  const data = randomBytes(1024 * 1024);
  const h = createSha256();
  h.update(new Uint8Array(data));
  assert.equal(h.digestHex(), ref(data));
});
test("1 MiB in seven uneven updates gives the same hash", () => {
  const data = new Uint8Array(randomBytes(1024 * 1024));
  const cuts = [0, 1, 63, 64, 65, 1000, 70000, data.length];
  const h = createSha256();
  for (let i = 0; i < cuts.length - 1; i++) h.update(data.subarray(cuts[i], cuts[i + 1]));
  assert.equal(h.digestHex(), ref(data));
});

test("the lengths around the padding edge (55, 56 and 64 bytes) hash right", () => {
  const data = new Uint8Array(randomBytes(130));
  for (const n of [55, 56, 57, 63, 64, 65, 119, 120]) {
    const h = createSha256();
    h.update(data.subarray(0, n));
    assert.equal(h.digestHex(), ref(data.subarray(0, n)), `${n} bytes`);
  }
});

test("above 512 MiB the high word of the bit length counts", () => {
  // 2^32 bits = 512 MiB: past it the length needs both 32-bit words.
  const chunk = new Uint8Array(1 << 20).map((_, i) => (i * 31) & 255);
  const h = createSha256();
  const r = createHash("sha256");
  for (let i = 0; i < 513; i++) { h.update(chunk); r.update(chunk); }
  h.update(chunk.subarray(0, 3));
  r.update(chunk.subarray(0, 3));
  assert.equal(h.digestHex(), r.digest("hex"));
});
