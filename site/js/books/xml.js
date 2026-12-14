import { HTML_ENTITIES } from "./html-entities.js";
import { stripMarks } from "../text/marks.js";

/** @typedef {{ name: string, attrs: Record<string, string>, children: (XmlElement | string)[] }} XmlElement */

/** @param {string} s */
function decode(s) {
  if (!s.includes("&")) return s;
  return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      // NUL, a lone surrogate or a number past U+10FFFF is no character.
      const bad = !(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff);
      // A character the markers use is no text, as when the book writes it raw.
      return bad ? "\uFFFD" : stripMarks(String.fromCodePoint(code));
    }
    return Object.hasOwn(HTML_ENTITIES, body) ? HTML_ENTITIES[body] : whole;
  });
}

/**
 * Lenient XML/XHTML reader.
 * @param {string} text
 * @returns {XmlElement}
 */
export function parseXml(text) {
  const root = { name: "", attrs: {}, children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const addText = (t) => {
    if (t) top().children.push(t);
  };
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      addText(decode(text.slice(i)));
      break;
    }
    addText(decode(text.slice(i, lt)));
    i = lt;
    if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      i = end < 0 ? text.length : end + 3;
    } else if (text.startsWith("<![CDATA[", i)) {
      const end = text.indexOf("]]>", i + 9);
      addText(text.slice(i + 9, end < 0 ? text.length : end));
      i = end < 0 ? text.length : end + 3;
    } else if (text.startsWith("<?", i)) {
      const end = text.indexOf("?>", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (text.startsWith("<!", i)) {
      // DOCTYPE and other declarations; an internal subset [...] may contain ">".
      let depth = 0;
      let j = i + 2;
      for (; j < text.length; j++) {
        const c = text[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      i = j + 1;
    } else if (text[i + 1] === "/") {
      const end = text.indexOf(">", i + 2);
      const name = text.slice(i + 2, end < 0 ? text.length : end).trim();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      i = end < 0 ? text.length : end + 1;
    } else if (/[^\s<>\/=]/.test(text[i + 1] ?? "")) {
      i = readTag(text, i, stack);
    } else {
      addText("<");
      i++;
    }
  }
  const el = root.children.find((c) => typeof c !== "string");
  if (!el) throw new SyntaxError("no element in XML text");
  return el;
}

/** HTML elements that never have content, even when written without "/>". */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** Read a start tag at `i`; returns the index after it. */
function readTag(text, i, stack) {
  let j = i + 1;
  const nameStart = j;
  while (j < text.length && !/[\s>\/]/.test(text[j])) j++;
  const el = { name: text.slice(nameStart, j), attrs: {}, children: [] };
  let selfClose = false;
  while (j < text.length) {
    while (j < text.length && /\s/.test(text[j])) j++;
    if (text[j] === ">") {
      j++;
      break;
    }
    if (text[j] === "/") {
      selfClose = true;
      j++;
      continue;
    }
    const aStart = j;
    while (j < text.length && !/[\s=>\/]/.test(text[j])) j++;
    const aName = text.slice(aStart, j);
    while (j < text.length && /\s/.test(text[j])) j++;
    let value = "";
    if (text[j] === "=") {
      j++;
      while (j < text.length && /\s/.test(text[j])) j++;
      const q = text[j];
      if (q === '"' || q === "'") {
        const end = text.indexOf(q, j + 1);
        value = text.slice(j + 1, end < 0 ? text.length : end);
        j = end < 0 ? text.length : end + 1;
      } else {
        const vStart = j;
        while (j < text.length && !/[\s>]/.test(text[j])) j++;
        value = text.slice(vStart, j);
      }
    }
    if (aName) el.attrs[aName] = decode(value);
    // A nameless `="x"` has moved on already; only a stuck reader steps over a character.
    else if (j === aStart) j++;
  }
  stack[stack.length - 1].children.push(el);
  if (!selfClose && !VOID.has(el.name.toLowerCase())) stack.push(el);
  return j;
}

/** @param {string} name */
export const localName = (name) => name.slice(name.indexOf(":") + 1);

/** @param {XmlElement} el @param {string} local */
export const children = (el, local) =>
  el.children.filter((c) => typeof c !== "string" && localName(c.name) === local);

/**
 * In document order. A loop, not recursion, so a very deep or very long document fits.
 * @param {XmlElement} el @param {string} local @returns {XmlElement[]}
 */
export function descendants(el, local) {
  const out = [];
  const todo = [el];
  while (todo.length) {
    const node = todo.pop();
    if (node !== el && localName(node.name) === local) out.push(node);
    // The last child goes onto the stack first, so the first child comes out first.
    for (let k = node.children.length - 1; k >= 0; k--) {
      const c = node.children[k];
      if (typeof c !== "string") todo.push(c);
    }
  }
  return out;
}

/** @param {XmlElement} el @param {string} local */
export const first = (el, local) => descendants(el, local)[0];

/** @param {XmlElement} el @param {string} local */
export function attr(el, local) {
  for (const k of Object.keys(el.attrs)) if (localName(k) === local) return el.attrs[k];
  return undefined;
}

/** @param {XmlElement} el @returns {string} */
export const textOf = (el) => el.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("");
