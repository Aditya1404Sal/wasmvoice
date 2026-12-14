// One line of code as words (spec 6.2), for the voice.

export const SYMBOL_WORDS = [
  ["===", "triple equals"], ["!==", "not double equals"], ["...", "dot dot dot"],
  ["=>", "arrow"], ["->", "arrow"], ["<-", "left arrow"],
  ["::", "colon colon"], [":=", "colon equals"], ["==", "equals equals"],
  ["!=", "not equals"], ["<=", "less or equal"], [">=", "greater or equal"],
  ["&&", "and"], ["||", "or"], ["++", "plus plus"],
  ["--", "minus minus"], ["+=", "plus equals"], ["-=", "minus equals"],
  ["*=", "times equals"], ["/=", "slash equals"], ["<<", "shift left"],
  [">>", "shift right"], ["(", "open paren"], [")", "close paren"],
  ["[", "open bracket"], ["]", "close bracket"], ["{", "open brace"],
  ["}", "close brace"], ["=", "equals"], ["+", "plus"],
  ["-", "minus"], ["*", "star"], ["/", "slash"],
  ["%", "percent"], ["<", "less than"], [">", "greater than"],
  ["!", "not"], ["&", "ampersand"], ["|", "pipe"],
  ["^", "caret"], ["~", "tilde"], ["?", "question mark"],
  ["@", "at"], ["#", "hash"], ["$", "dollar"],
  ["\\", "backslash"], [":", "colon"], [";", "semicolon"],
  [",", "comma"], [".", "dot"], ["'", "tick"],
  ["`", "backtick"],
];

const BOX = "\\u2500-\\u257F";
const DRAWING_CHARS = "-=_*~#+|.:";
const SEPARATOR = new RegExp(`^[${BOX}${DRAWING_CHARS.replace(/[-\]\\^]/g, "\\$&")}\\s]*$`);
const BOX_RUN = new RegExp(`[${BOX}]`, "g");
const SAME_RUN = new RegExp(`([${DRAWING_CHARS.replace(/[-\]\\^]/g, "\\$&")}])\\1{3,}`, "g");
const NAME = /^[\p{L}_][\p{L}\p{N}_]*/u;
// The rest of a word after an apostrophe between two letters: can't, user's.
const NAME_TAIL = /^'\p{L}[\p{L}\p{N}_]*/u;
// Letters that open a prefixed string such as f'...' or r'...'.
const STRING_PREFIX = /^(?:[rbuf]|rb|br|fr|rf)$/i;
const NUMBER = /^\d[\w]*(?:\.\d[\w]*)*/;
// `//` and `/*` open a comment only after one of these, or at the start.
const BEFORE_COMMENT = /[\s;{}),]/;
const LETTER = /\p{L}/u;

function splitName(name) {
  if (name === "_") return "underscore";
  return name
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/_/g, " underscore ")
    .trim();
}

// Index of the closing quote, skipping backslash escapes; -1 when there is none. A ' before a letter does not close.
function closingQuote(s, from, q) {
  for (let i = from; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === q && !(q === "'" && LETTER.test(s[i + 1] ?? ""))) return i;
  }
  return -1;
}

// A name, with the parts after an apostrophe between two letters, unless that apostrophe opens a prefixed string.
function nameAt(s, i, tickEnd) {
  const name = NAME.exec(s.slice(i));
  if (!name) return null;
  let word = name[0];
  const quoteNext = s[i + word.length] === "'";
  if (quoteNext && STRING_PREFIX.test(word) && tickEnd(i + word.length + 1) > 0) return word;
  for (let tail; LETTER.test(word.at(-1)) && (tail = NAME_TAIL.exec(s.slice(i + word.length)));) word += tail[0];
  return word;
}

function speak(line, atLineStart) {
  const compact = line.replace(/\s/g, "");
  if (compact.length >= 4 && SEPARATOR.test(compact)) return "";
  let s = line.replace(BOX_RUN, " ").replace(SAME_RUN, " ").trim();
  const out = [];
  if (atLineStart) {
    const prompt = /^(?:(\w+)>|(\$)|>>>)\s/.exec(s);
    if (prompt) {
      out.push(prompt[1] ? `${prompt[1]} prompt,` : prompt[2] ? "shell prompt," : "prompt,");
      s = s.slice(prompt[0].length).trim();
    }
  }
  // A ' with no closing quote after some point has none after any later point, so the line is scanned once.
  let noTickEnd = Infinity;
  const tickEnd = (from) => {
    const end = from < noTickEnd ? closingQuote(s, from, "'") : -1;
    if (end < 0) noTickEnd = Math.min(noTickEnd, from);
    return end;
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    const commentMayStart = i === 0 || BEFORE_COMMENT.test(s[i - 1]);
    if ((commentMayStart && s.startsWith("//", i)) || (atLineStart && i === 0 && /^(?:#|--)(?:\s|$)/.test(s))) {
      const text = s.slice(i).replace(/^(\/\/|#|--)\s*/, "").trim();
      out.push(text ? "comment," : "comment");
      if (text) out.push(text);
      break;
    }
    if (commentMayStart && s.startsWith("/*", i)) {
      const end = s.indexOf("*/", i + 2);
      const text = s.slice(i + 2, end < 0 ? s.length : end).trim();
      out.push("comment,");
      if (text) out.push(text + ",");
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = ch === "'" ? tickEnd(i + 1) : closingQuote(s, i + 1, ch);
      // A single character in single quotes (a char literal) is not a string.
      if (end > i && !(ch === "'" && end - i === 2)) {
        const text = s.slice(i + 1, end).trim();
        out.push(text ? `quote ${text}, end quote` : "empty string");
        i = end + 1;
        continue;
      }
    }
    const num = NUMBER.exec(s.slice(i));
    if (num) { out.push(num[0]); i += num[0].length; continue; }
    const name = nameAt(s, i, tickEnd);
    if (name) { out.push(splitName(name)); i += name.length; continue; }
    // A hyphen inside a word (Set-Cookie, map-indexed) is a dash, not a minus.
    if (ch === "-" && LETTER.test(s[i - 1] ?? "") && LETTER.test(s[i + 1] ?? "")) { out.push("dash"); i++; continue; }
    const sym = SYMBOL_WORDS.find(([k]) => s.startsWith(k, i));
    if (sym) { out.push(sym[1]); i += sym[0].length; continue; }
    out.push(ch);
    i++;
  }
  return out.join(" ").replace(/,$/, "");
}

export function speakCodeLine(line) {
  return speak(line, true);
}

// Inline code has no line start, so `--flag` and `#x` are not comments.
export function speakInlineCode(code) {
  return speak(code, false);
}
