import test from "node:test";
import assert from "node:assert/strict";
import { HTML_ENTITIES } from "../site/js/books/html-entities.js";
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

test("the HTML 4.01 named entities read as characters", () => {
  assert.equal(textOf(parseXml("<p>caf&eacute; &mdash; na&iuml;ve</p>")), "café — naïve");
  assert.equal(textOf(parseXml("<p>&Omega;&frac12;&hearts;&unknown;</p>")), "Ω½♥&unknown;");
  assert.equal(Object.keys(HTML_ENTITIES).filter((n) => n !== "apos").length, 252);
});

test("void elements never nest the siblings that follow", () => {
  const el = parseXml('<div><p>a<br>b<img src="x">c</p><p>d</p></div>');
  assert.deepEqual(children(el, "p").map(textOf), ["abc", "d"]);
});

test("a reference to NUL, a lone surrogate or no character at all reads as U+FFFD", () =>
  assert.equal(textOf(parseXml("<p>a&#0;b&#xD800;c&#56320;d&#x110000;e</p>")), "a\uFFFDb\uFFFDc\uFFFDd\uFFFDe"));

test("a reference to a private-use character the markers use reads as nothing", () =>
  assert.equal(textOf(parseXml("<p>a&#xE000;b&#57351;c&#xe003;d&#xE008;e</p>")), "abcd\uE008e"));

test("an attribute that is only \"=value\" skips no character after it", () => {
  const el = parseXml('<body><p ="x">Hello</p><p>World</p></body>');
  assert.deepEqual(descendants(el, "p").map(textOf), ["Hello", "World"]);
});

test("descendants of a very long or very deep document", () => {
  const many = parseXml(`<body>${"<p>a</p>".repeat(200_000)}</body>`);
  assert.equal(descendants(many, "p").length, 200_000);
  const deep = parseXml(`<body>${"<div>".repeat(20_000)}<p>end</p>${"</div>".repeat(20_000)}</body>`);
  assert.deepEqual(descendants(deep, "p").map(textOf), ["end"]);
  assert.equal(descendants(deep, "div").length, 20_000);
});

test("children gives only the direct children of that name, not deeper ones", () => {
  const el = parseXml("<ol><li>1<ol><li>1.1</li></ol></li>text<li>2</li></ol>");
  assert.deepEqual(children(el, "li").map((li) => li.children[0]), ["1", "2"]);
  assert.equal(descendants(el, "li").length, 3);
});

test("unquoted attribute values end at a space or the end of the tag", () => {
  const el = parseXml("<body><a href=ch1.xhtml#n2 class=note>x</a><p id=last>y</p></body>");
  assert.deepEqual([attr(first(el, "a"), "href"), attr(first(el, "a"), "class")], ["ch1.xhtml#n2", "note"]);
  assert.equal(attr(first(el, "p"), "id"), "last");
  assert.equal(textOf(first(el, "a")), "x");
  assert.equal(attr(parseXml("<a title=caf&eacute;>z</a>"), "title"), "café");
});
