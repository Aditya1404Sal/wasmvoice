# wasmvoice plan 5c: code and tables in programming books — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Programming books in PDF and EPUB read their code line by line with symbols as words, and their tables row by row with headers; other books sound as they do today.

**Architecture:** The importers (`pdf.js` with a new pure `pdf-layout.js`, `epub.js` with a new `epub-code.js`) put listings, inline code and tables into the chapter text with private-use markers (`marks.js`). One step, `speechText(text, language)`, turns marked text into what the voice reads, just before the chunker in `chunksOf()` and `bookSampleText()`. A book-level gate removes the code markers from books that are not programming books.

**Tech Stack:** Plain ES modules, no build step; pdf.js 6.5.438 (already vendored); Node's built-in test runner (`npm test`); the browser runner `npm run check` (headless Chrome over CDP).

**Spec:** `docs/specs/2026-12-14-wasmvoice-code-and-tables.md` (approved 2026-12-14). Section numbers below ("5.1 rule 6", "6.2") point into it.

**Where it runs:** the worktree `/Users/adityasalunkhe/Desktop/wasmvoice-code`, branch `build/code-tables`, in parallel with plan 5 in `/Users/adityasalunkhe/Desktop/wasmvoice` (branch `build/plan-5`). This branch merges into `build/plan-5` before plan 5's Task 18.

## Global Constraints

- No npm, no Playwright/Puppeteer, no new tool or library. pdf.js **v6.5.438** is the only outside library and is already in `site/vendor/pdfjs/`.
- Book text never leaves the device. Tests use generated files only: no text of a real book in the repo or in a test.
- Unit tests never load pdf.js in Node (it prints warnings there; test output stays pristine). `pdf-layout.js` takes text-content objects, so its tests build them by hand.
- Markers are private-use characters, never shown and never spoken; text without markers passes through `speechText` unchanged (books already on a shelf convert as before).
- Never start, stop or use ports 8581 or 8590. Browser checks: `npm run check -- --only <name>` (the runner picks a free port; plan 5 may run its own suite at the same time). Unit tests: `npm test`.
- Never run commands in `~/Desktop/wasmCloud`; never type `gl`. Work only in `/Users/adityasalunkhe/Desktop/wasmvoice-code`; never change `/Users/adityasalunkhe/Desktop/wasmvoice`.
- The deploy scan words (`/Users/`, the user name, an email, `.superpowers`, `Ruling: `, `P<n>-R<n>`, `subagent`, Betty, Golem, wasmCloud) never appear in `site/`.
- Commits: `git commit -s`, no Co-Authored-By trailer, no `#N` in messages. Never push, deploy or publish.
- Code comments are one or two short lines.

## Plan rulings on the spec

- **Drawings (6.2):** a run counts as a drawing at **4 or more** of the same character, not 3, because `===` and `...` are 3-character symbols the same section reads as words. A line is a **separator line** (skipped) when its non-space characters, 4 or more, are all drawing characters (`- = _ * ~ # + | . :` or box drawing U+2500–U+257F); a line such as `})});` is read.
- **Plain text from a listing (5.3, 6.4):** each line ends with `.` unless it already ends with `. ! ? : ; ,`.

## Review Focus

1. **A very long PDF (1000 pages)** — the import stays quick and keeps no raw text items after each page; Task 4 test `1000 pages in under 3 s`.
2. **A PDF font with no style entry, or rotated text** (`styles[fontName]` missing; a transform with rotation) — no error; the words count as non-mono and their text is kept; Task 3 tests `missing font style` and `rotated text is kept`.
3. **Odd CSS in an EPUB** (comments, `@media` blocks, selector lists `.a, .b`, `!important`, a missing `}`) — no error; classes in a selector list count; Task 5 test `odd css`.
4. **A listing with a 2000-character line** (minified code) — every chunk stays within the model's `maxChars`; Task 2 test `a very long code line is cut into chunks`.
5. **A table or listing marker cut by a chapter boundary or a missing end marker** — `speechText` reads an unclosed listing up to the text end as code and never shows a marker; Task 2 test `an unclosed listing`.

---

### Task 1: Code as words

**Files:**
- Create: `site/js/text/speak-code.js`, `tests/speak-code.test.mjs`

**Interfaces:**
- Produces: `speakCodeLine(line: string) -> string` — spec 6.2 for one line, no frame and no full stop; `""` for a skipped line (separator, empty). `speakInlineCode(code: string) -> string` — the same words for an inline piece (6.3). `SYMBOL_WORDS: [string, string][]` — the 6.2 table, longest symbols first.

- [ ] **Step 1: Write the failing tests** in `tests/speak-code.test.mjs`:
  - `every symbol has its words`: for each `[symbol, words]` of a literal copy of the spec 6.2 table, `speakCodeLine("a " + symbol + " b")` equals `"a " + words + " b"` (for `'` and `` ` `` use a case where they are not a string: `speakCodeLine("x'")` → `"x tick"`).
  - `the example line`: `speakCodeLine("case Node(l,r) => l + size(r)")` → `"case Node open paren l comma r close paren arrow l plus size open paren r close paren"`.
  - `names`: `parseHeader` → `parse Header`; `HTTPServer` → `HTTP Server`; `is_empty` → `is underscore empty`; `_` → `underscore`; `r1` → `r1`.
  - `numbers`: `-42` → `minus 42`; `x-1` → `x minus 1`; `f(-1)` → `f open paren minus 1 close paren`; `1.0` → `1.0`.
  - `strings`: `"Hello, World"` → `quote Hello, World, end quote`; `""` → `empty string`; `'ab'` → `quote ab, end quote`; `'a'` → `tick a tick`.
  - `comments`: `x = 1 // the start` → `x equals 1 comment, the start`; `# note` → `comment, note`; `  -- sql note` → `comment, sql note`; `a /* b */ c` → `a comment, b, c`.
  - `prompts`: `scala> val x = 1` → `scala prompt, val x equals 1`; `$ ls -la` → `shell prompt, ls minus la`; `>>> print(1)` → `prompt, print open paren 1 close paren`.
  - `drawings`: `+----+----+` → `""`; `├── src` → `src`; `=====` → `""`; `}` → `close brace`; `})});` → `close brace close paren close brace close paren semicolon`; `a ---- b` → `a b`; `a === b` → `a triple equals b`; `f(...)` → `f open paren dot dot dot close paren`.
  - `other characters`: `x § y` → `x § y`.
  - `inline`: `speakInlineCode("Int => Int")` → `"Int arrow Int"`.
- [ ] **Step 2: Run** `node --test tests/speak-code.test.mjs` → FAIL (module not found).
- [ ] **Step 3: Implement** `speak-code.js`. Order inside a line: a separator line → `""` (Plan rulings); box-drawing characters out; runs of 4+ of the same drawing character out; then the prompt at the line start; then a left-to-right scan: comment, string, number, name, symbol, other character.
- [ ] **Step 4: Run** `node --test tests/speak-code.test.mjs` → PASS; `npm test` → all pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: code as words for the voice"`

### Task 2: Markers and the speech text

**Files:**
- Create: `site/js/text/marks.js`, `site/js/text/speech-text.js`, `tests/marks.test.mjs`, `tests/speech-text.test.mjs`
- Modify: `site/js/jobs/convert-book.js` (`chunksOf`, l.45-46), `site/js/text/book-sample.js` (`bookSampleText`)
- Test: `tests/convert-book.test.mjs`, `tests/book-sample.test.mjs`

**Interfaces:**
- Consumes: Task 1 `speakCodeLine`, `speakInlineCode`; `primary(language)` from `site/js/catalogue/catalogue.js`.
- Produces (`marks.js`):
  - Markers: `LISTING_START "\uE000"`, `LISTING_END "\uE001"`, `INLINE_START "\uE002"`, `INLINE_END "\uE003"`, `TABLE_START "\uE004"`, `TABLE_END "\uE005"`, `CELL "\uE006"`, `HEADER "\uE007"`. A listing is its lines joined by `"\n"` between `LISTING_START` and `LISTING_END`. A table is its rows joined by `"\n"`, cells joined by `CELL`, the header row (if any) first and prefixed by `HEADER`, between `TABLE_START` and `TABLE_END`. Listings and tables are always their own paragraph (blank lines around them).
  - `markListing(lines: string[]) -> string`, `markInline(code: string) -> string`, `markTable({ header: string[] | null, rows: string[][] }) -> string`.
  - `looksLikeCode(lines: string[]) -> boolean` — spec 5.3: the characters `( ) { } [ ] < > = ; / \ | & * + _ $ # @ ^ ~ %` are at least `CODE_SYMBOL_SHARE = 0.03` of the non-space characters.
  - `codeOnlyInProgrammingBooks(chapters: { title: string, text: string }[]) -> { title: string, text: string }[]` — counts listings that look like code in all chapters; when fewer than `PROGRAMMING_BOOK_LISTINGS = 3`, each listing becomes plain text (its non-empty lines, trimmed, each ending with `.` unless it ends with `. ! ? : ; ,`, joined by `" "`) and inline markers go (their text stays). Tables stay.
- Produces (`speech-text.js`): `speechText(text: string, language: string) -> string` — spec 6.1, 6.3, 6.4 and 7. Paragraphs stay separated by `"\n\n"`.
- Produces (`convert-book.js`): `chunksOf` splits `speechText(text, language)`; `bookSampleText` chooses its chapter as today, then splits `speechText(text, language)`.

- [ ] **Step 1: Write the failing tests:**
  - `tests/marks.test.mjs`: `markListing(["a", "", "b"])` → `"\uE000a\n\nb\uE001"`; `markTable({ header: ["H1", "H2"], rows: [["a", "b"]] })` → `"\uE004\uE007H1\uE006H2\na\uE006b\uE005"`; `looksLikeCode(["val x = f(1)"])` true, `looksLikeCode(["Dear Sir, I write to you."])` false; `a book with 3 code listings keeps them`; `a book with 2 code listings loses the markers` (output text has no character in U+E000–U+E007, listing lines become `"line one. line two."`); `tables stay in every book`.
  - `tests/speech-text.test.mjs` (language `"en"` unless named):
    - `text without markers is unchanged` (`"One.\n\nTwo."`).
    - `a listing`: `markListing(["def f(x) = {", "", "  x + 1", "}"])` → `"Code. def f open paren x close paren equals open brace. x plus 1. close brace. End of code."`; a line whose words are `""` is skipped.
    - `inline code`: `"the type " + markInline("Int => Int") + "."` → `"the type Int arrow Int."`.
    - `a table with a header` → `"Table. Row 1. Path: /items. Method: GET. End of table."`; a cell that already ends with `.` gets no second one; an empty cell is skipped.
    - `a table without a header`: rows `[["a", "b"], ["c", "d"]]` → `"Table. Row 1. a. b. Row 2. c. d. End of table."`.
    - `inline code in a table cell` is read as words.
    - `another language` (`"de"`): the listing → `"def f(x) = {. x + 1. }."`, inline code as written, a table row → `"Path: /items. Method: GET."` with no `Table.`, `Row` or `End of table.`.
    - `an unclosed listing`: `"\uE000x = 1"` → `"Code. x equals 1. End of code."`; no output ever holds a character in U+E000–U+E007.
  - `tests/convert-book.test.mjs`: `chunk counts read code as words` — `chunkCounts` for one chapter `markListing(["a = 1", "b = 2"])` with an entry whose `maxChars` is 300 is `[1]`; `a very long code line is cut into chunks` — a listing with one 2000-character line of `a+` gives chunks that are each at most the entry's `maxChars` (use the same entry/`chunkCharsFor` the file's other tests use).
  - `tests/book-sample.test.mjs`: `the sample reads code as words` — a first chapter of 400+ characters that starts with a listing gives a sample that starts with `"Code. "`.
- [ ] **Step 2: Run** `node --test tests/marks.test.mjs tests/speech-text.test.mjs tests/convert-book.test.mjs tests/book-sample.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `marks.js` and `speech-text.js`, then the two one-line changes in `convert-book.js` and `book-sample.js`.
- [ ] **Step 4: Run** the same command → PASS; `npm test` → all pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: read marked code and tables as words"`

### Task 3: The PDF layout rebuild

**Files:**
- Create: `site/js/books/pdf-layout.js`, `tests/pdf-layout.test.mjs`
- Modify: `tests/helpers/pdf.mjs` (add `textContent`)

**Interfaces:**
- Consumes: Task 2 `markListing`, `markInline`.
- Produces: `pdfPageTexts(contents: { items: object[], styles: Record<string, { fontFamily?: string }> }[]) -> string[]` — one marked text per page, spec 5.1 rules 1-11 (rule 12, tables, comes in Task 4). Blocks are paragraphs separated by `"\n\n"`; a listing is `markListing(lines)` with indentation as leading spaces; inline mono words are wrapped with `markInline`. A paragraph joined across a page break (rule 10) belongs to the earlier page.
- Produces (test helper): `textContent(runs: { str: string, x: number, y: number, size?: number, mono?: boolean, width?: number, rotate?: boolean }[]) -> { items, styles }` — items shaped like pdf.js (`str`, `transform [size,0,0,size,x,y]` or a 90° rotation when `rotate`, `width` default `str.length * size * (mono ? 0.6 : 0.5)`, `height`, `fontName` `"f_mono"` or `"f_sans"`, `hasEOL: false`); `styles` `{ f_sans: { fontFamily: "sans-serif" }, f_mono: { fontFamily: "monospace" } }`. Default `size` 12.

- [ ] **Step 1: Write the failing tests** in `tests/pdf-layout.test.mjs` (page height 792, body lines at size 12, 14 units apart):
  - `inline code in its sentence`: runs `"Call"` (x 50), `"foo(x),"` mono at x 80, `"bar"` mono at x 140, `"now."` at x 170, listed in the order foo, now, Call, bar, all on y 700 → `"Call \uE002foo(x),\uE003 \uE002bar\uE003 now."`; a run `"1 (x)"` mono from x 100 with width 30 and a sans `","` at x 106 with width 3 → `"1, (x)"` with marks around `1` and `(x)`.
  - `headings come first`: a size-16 line at y 760 listed last → the page text starts with it; a size-12 line `"4.2.1 Folding small lists"` in one font → its own paragraph.
  - `repeated lines and page numbers go`: 10 pages, each with `"www.example.info"` as the last line and its page number as the line above → neither in any page text.
  - `running titles go`: 40 pages; pages 10-13 have `"Chapter 2 Lists"` at y 770 as the first line → gone from those pages; the same words as a body line at y 400 of page 20 → kept.
  - `a code line at a page edge stays`: 10 pages whose last line is the mono line `"}"` → every page keeps it in its listing.
  - `footnote markers go`: a size-8 `"5"` raised 4 units after `"lambdas."` → `"lambdas."`; a size-8 `"5"` on the baseline → kept.
  - `a listing keeps indentation and empty lines`: mono size-10 lines at x 60, 72, 60 (character width 6) with a 30-unit gap before the third → `markListing(["def foo(x: Int) = {", "  x + 1", "", "}"])`.
  - `short lines end sentences`: body width set by 20 full lines; then lines `"Tree data type"`, `"leaf constructor"` → `"Tree data type. leaf constructor"` (the rule acts where two lines join).
  - `a paragraph across a page break` joins onto the earlier page when the next page starts with a lower-case word; not when the first page's paragraph ends with `.` and the next starts with a capital.
  - `footnote prefix`: a size-9 block `"Footnote 5mThe name"` → `"Footnote 5: The name"`.
  - `missing font style`: an item whose `fontName` has no `styles` entry → its text is in the page text as prose.
  - `rotated text is kept`: a `rotate` run → its text is in the page text; no error.
- [ ] **Step 2: Run** `node --test tests/pdf-layout.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `pdf-layout.js` with the spec 5.1 numbers (rules 1-11). Body width for rule 9: the most common width of body-size prose lines, rounded to whole units. Keep only lines (not raw items) between pages.
- [ ] **Step 4: Run** → PASS; `npm test` → all pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: rebuild PDF text from positions and fonts"`

### Task 4: PDF import uses the layout, and PDF tables

**Files:**
- Modify: `site/js/books/pdf-layout.js` (rule 12), `site/js/books/pdf.js` (`parsePdf` l.48-62), `site/js/books/pdf-chapters.js` (remove `joinPageText`), `tests/pdf-chapters.test.mjs` (remove the `joinPageText` tests), `tests/helpers/pdf.mjs` (`makePdf` page runs), `tests/pdf-layout.test.mjs`, `tests/browser/stage-5-pdf.mjs`

**Interfaces:**
- Consumes: Task 3 `pageLines(content) -> Line[]` and `pdfPageTexts(pages: Line[][]) -> string[]` (API split by ruling T3-C3), `textContent`; Task 2 `markTable`, `codeOnlyInProgrammingBooks`, `speechText`.
- Produces: `parsePdf` turns each page's `getTextContent()` into `pageLines` at once and keeps only the lines, calls `pdfPageTexts` once at the end, then `pdfChapters({ pageTexts, outline })`, then `codeOnlyInProgrammingBooks`. `makePdf({ pages })` also takes a page as an array of runs `{ text, x, y, size?, mono? }` (Helvetica, or Courier when `mono`); a page as an array of strings works as today.

- [ ] **Step 1: Write the failing tests:**
  - `tests/pdf-layout.test.mjs`: `a table`: 4 lines with cells at x 50, 200, 350 (gaps over 1.5 × size) → `markTable({ header: ["Path", "Method", "Use"], rows: [...3 rows] })`; `a list of words is not a table`: 4 lines with 2 cells whose starts do not line up → paragraphs; `1000 pages in under 3 s`: 1000 synthetic pages of 40 lines → `pdfPageTexts(contents.map(pageLines))` returns 1000 texts within 3000 ms; `a code-heavy book keeps its code` (ruling T3-I2b): 10 pages where mono lines such as `val sample = Seq(4,5,6)` are more than half of the characters → listings stay listings; the all-Courier prose book of Task 3 still reads as prose.
  - `tests/browser/stage-5-pdf.mjs` `a PDF listing is read as code`: a generated PDF (3 pages, each with a Helvetica sentence and a 3-line Courier listing such as `val sample = Seq(4,5,6)`) imports; the stored chapter text, read in the page with `createShelf(...).readBookText(id)` as `storedBook` reads the shelf, gives a `speechText(text, "en")` (imported in the page from `/js/text/speech-text.js`) that contains `"Code. val sample equals Seq open paren 4 comma 5 comma 6 close paren."`.
  - Same file, `a PDF novel keeps its letter as text`: one Courier letter block (`Dear Sir,` / `I write to you about the house.`) among Helvetica pages → its speech text contains `"Dear Sir, I write to you about the house."` and no `"Code."`.
- [ ] **Step 2: Run** `node --test tests/pdf-layout.test.mjs` and `npm run check -- --only stage-5` → the new tests FAIL.
- [ ] **Step 3: Implement** rule 12 in `pdf-layout.js`; ruling T3-I2b (mono is the body font only when mono characters are more than half of the book AND all mono text together does not look like code, `looksLikeCode` from `marks.js`); the `parsePdf` change, `makePdf` runs (a second font object `/F2` Courier), and remove `joinPageText`.
- [ ] **Step 4: Run** `npm test` → all pass; `npm run check -- --only stage-5` → pass; `npm run check` → pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: PDF books read code and tables"`

### Task 5: EPUB code and tables

**Files:**
- Create: `site/js/books/epub-code.js`, `tests/epub-code.test.mjs`
- Modify: `site/js/books/epub.js` (`parseEpub` reads CSS; `extractBlocks(root, codeClassSet)` l.170-199; the gate after `cleanChapters`), `tests/helpers/epub.mjs` (`css` option; chapter `html` option), `tests/epub.test.mjs`, `docs/specs/2026-12-12-wasmvoice-v1-design.md` (a dated note in 6.5)

**Interfaces:**
- Consumes: Task 2 `markListing`, `markInline`, `markTable`, `codeOnlyInProgrammingBooks`.
- Produces (`epub-code.js`): `codeClasses(cssTexts: string[]) -> Set<string>` (spec 5.2 rule 1, font-family only); `isCodeElement(el, classes: Set<string>) -> boolean` (a class in `classes`, or a class token containing `code` or `listing`, case ignored); `listingLines(el) -> string[]` (5.2 rules 2-3); `tableOf(el, classes) -> { header: string[] | null, rows: string[][] } | null` (5.2 rule 5; `null` for a table with fewer than 2 rows of 2 non-empty cells).
- Produces (test helper): `makeEpub({ css?: string, chapters: [{ html?: string, ... }] })` — `css` adds `style.css` (`media-type="text/css"`) to the manifest and `<link rel="stylesheet" type="text/css" href="style.css"/>` in each chapter head (the head template at `tests/helpers/epub.mjs:93`); a chapter's `html` is raw XHTML used after its heading instead of `paragraphs`.

- [ ] **Step 1: Write the failing tests:**
  - `tests/epub-code.test.mjs`: `codeClasses` finds `codeline` in `.codeline { font-family: UbuntuMono; white-space: pre-wrap }` and `src` in `p.src{font-family:"Courier New",monospace}`, and not `verse` in `.verse { white-space: pre-wrap; font-family: Georgia }`; `odd css`: `/* c */ @media screen { .a, .b { font-family: monospace !important } } .c { font-family: mono` (no `}`) → `a` and `b`, no error (a rule with no closing `}` is ignored).
  - `tests/epub.test.mjs`:
    - `pre is a listing`: `<pre>def f(x) = {\n  x + 1\n}</pre>` (in a book with 3 such listings) → the chapter text holds `markListing(["def f(x) = {", "  x + 1", "}"])`.
    - `a Calibre code table`: `<table class="processedcode"><tr><td class="codeinfo"><span> </span></td><td class="codeline">val a = f(1)</td></tr>…</table>` with CSS `.codeline, .codeinfo { font-family: UbuntuMono }` → a listing of the code cells only.
    - `one div per code line`: three sibling `<div class="cl">` with CSS `.cl{font-family:monospace}` → one listing of three lines.
    - `inline code`: `<p>Call <code>f(x)</code> now.</p>` → `"Call " + markInline("f(x)") + " now."` in a programming book.
    - `a poem stays text`: `<p class="verse">Roses</p>` with `.verse{white-space:pre-wrap}` → no marker.
    - `tables`: with `<thead>` → header from it; first row all `<th>` → header; no header → `null` header; a one-column table → plain text as today; a `<caption>` → a paragraph before the table.
    - `a novel keeps its pre as text`: one `<pre>Dear Sir,\nI write.</pre>` in a book with no other listing → `"Dear Sir, I write."`, no marker.
    - `one code element is a listing`: `<p><code>x = f(1)</code></p>` → a listing; `br` inside a code-class `div` (`a = 1<br/>b = 2`) → two lines.
- [ ] **Step 2: Run** `node --test tests/epub-code.test.mjs tests/epub.test.mjs` → FAIL.
- [ ] **Step 3: Implement** `epub-code.js`; in `parseEpub`, read the text of every manifest item with `media-type` `text/css` and every `<style>` of the chapter, and pass the classes to `extractBlocks`. In the walk: a listing or a code table → flush, push its `markListing` block, do not descend; consecutive sibling code blocks join one listing; inline code → `markInline` into the buffer; a table from `tableOf` → its `markTable` block (its `caption` first); any other table → as today. After `cleanChapters`: `codeOnlyInProgrammingBooks`.
- [ ] **Step 4:** Add to the v1 spec, at the end of 6.5: `**(2026-12-14, code and tables design)** Programming books read code and tables as words: see docs/specs/2026-12-14-wasmvoice-code-and-tables.md.`
- [ ] **Step 5: Run** `npm test` → all pass; `npm run check` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "feat: EPUB books read code and tables"`

### After Task 5 (controller, not a task)

- Final whole-branch review of `build/code-tables` (per the SDD final-review reference).
- Spec section 9: run the import on the owner's two local books (the Manning PDF in `~/Downloads`, the Pragmatic EPUB in `~/Desktop/Linux-Downloads`) with a scratchpad script and read the speech text; nothing of them is committed. A problem goes through a fix round; a rule that cannot be fixed there is switched off and the owner hears about it at the deploy stop.
- Merge `build/code-tables` into `build/plan-5` (`git merge --no-ff`, signed off) before plan 5's Task 18; run `npm test` and `npm run check` on the merge.
