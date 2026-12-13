import test from "node:test";
import assert from "node:assert/strict";
import { parseXml, textOf, first, attr, descendants, children, localName } from "../site/js/books/xml.js";

test("entities, numeric references and HTML names", () =>
  assert.equal(
    textOf(parseXml("<p>a &amp; b &#233; &#xE9; &nbsp;&mdash;&shy;&unknown;</p>")),
    "a & b é é  —&unknown;",
  ));

test("CDATA is text; comments, PIs and the DOCTYPE are skipped", () => {
  const el = parseXml('<?xml version="1.0"?><!DOCTYPE html [<!ENTITY x "y">]><r><!-- c --><![CDATA[<b>]]></r>');
  assert.equal(el.name, "r");
  assert.equal(textOf(el), "<b>");
});

test("prefixed names and attribute lookup by local name", () => {
  const el = parseXml('<package xmlns:dc="x"><dc:title id=\'t\'>T &amp; U</dc:title><nav epub:type="toc"/></package>');
  assert.equal(textOf(first(el, "title")), "T & U");
  assert.equal(first(el, "title").name, "dc:title");
  assert.equal(attr(first(el, "nav"), "type"), "toc");
  assert.equal(localName("dc:title"), "title");
  assert.equal(children(el, "nav").length, 1);
});

test("an unmatched close tag is ignored and open elements close at the end", () => {
  const el = parseXml("<body><p>a<br>b</p></div><p>c</body>");
  assert.deepEqual(descendants(el, "p").map(textOf), ["ab", "c"]);
});

test("descendants are in document order", () => {
  const el = parseXml('<ol><li><a href="1"/><ol><li><a href="2"/></li></ol></li><li><a href="3"/></li></ol>');
  assert.deepEqual(descendants(el, "a").map((a) => attr(a, "href")), ["1", "2", "3"]);
});

test("an attribute without a value gets an empty string", () =>
  assert.equal(attr(parseXml("<input disabled/>"), "disabled"), ""));

test("a text without an element throws", () => assert.throws(() => parseXml("just text"), SyntaxError));
