import test from "node:test";
import assert from "node:assert/strict";
import { importBook } from "../site/js/books/import.js";
import { makeEpub } from "./helpers/epub.mjs";

const fileOf = (name, data) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return { name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
};

test("the extension picks the reader", async () => {
  assert.equal((await importBook(fileOf("a.TXT", "Chapter 1\n\nA.\n\nChapter 2\n\nB."))).chapters.length, 2);
  const epub = makeEpub({ toc: "nav", chapters: [{ title: "One", paragraphs: ["Text."] }] });
  assert.equal((await importBook(fileOf("b.epub", epub))).chapters.length, 1);
});

test("PDF and other files are refused", async () => {
  await assert.rejects(importBook(fileOf("c.pdf", "%PDF")), { code: "pdf" });
  await assert.rejects(importBook(fileOf("d.docx", "x")), { code: "type" });
});

test("a TXT without text is refused", async () => {
  await assert.rejects(importBook(fileOf("e.txt", " \n\n ")), { name: "BookError", code: "empty" });
});
