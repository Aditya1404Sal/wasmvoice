import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const bytes = (p) => readFileSync(new URL(p, root));
const read = (p) => bytes(p).toString("utf8");

test("the favicon is the brand favicon", () => {
  assert.ok(bytes("site/favicon.svg").equals(bytes("docs/brand/favicon.svg")));
});

test("the header mark is the brand mark, hidden from screen readers", () => {
  const html = read("site/index.html");
  const m = html.match(/(<svg class="logo-mark"[^>]*>)([\s\S]*?)<\/svg>(\s*)(<span class="name-text">wasmvoice<\/span>)/);
  assert.ok(m, "the logo-mark svg followed by the name");
  assert.match(m[1], /aria-hidden="true"/);
  assert.match(m[1], /viewBox="0 0 64 64"/);
  const paths = (s) => s.match(/<path [^>]*\/>/g);
  assert.deepEqual(paths(m[2]), paths(read("docs/brand/wasmvoice-mark.svg")));
});
