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
const NUMBER = /^\d[\w]*(?:\.\d[\w]*)*/;

function splitName(name) {
  if (name === "_") return "underscore";
  return name
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/_/g, " underscore ")
    .trim();
}

// Index of the closing quote, skipping backslash escapes; -1 when there is none.
function closingQuote(s, from, q) {
  for (let i = from; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === q) return i;
  }
  return -1;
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
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (s.startsWith("//", i) || (atLineStart && i === 0 && (ch === "#" || s.startsWith("--")))) {
      const text = s.slice(i).replace(/^(\/\/|#|--)\s*/, "").trim();
      out.push(text ? "comment," : "comment");
      if (text) out.push(text);
      break;
    }
    if (s.startsWith("/*", i)) {
      const end = s.indexOf("*/", i + 2);
      const text = s.slice(i + 2, end < 0 ? s.length : end).trim();
      out.push("comment,");
      if (text) out.push(text + ",");
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = closingQuote(s, i + 1, ch);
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
    const name = NAME.exec(s.slice(i));
    if (name) { out.push(splitName(name[0])); i += name[0].length; continue; }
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
