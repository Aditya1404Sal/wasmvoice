# wasmvoice: code and tables in programming books

Date: 2026-12-14. Status: draft for the owner's approval.
This document adds to `docs/specs/2026-12-12-wasmvoice-v1-design.md` (the v1 spec) and to the stage 5 design. Where they differ, this document wins for book text, and the v1 spec gets a dated note.

## 1. Intent

The owner, 2026-12-14: "some books people upload, will have code and tables especially in programming books, so it becomes paramount to see to it that those aspects are translated well into audio as well".

His decisions in the same conversation:
- **"Read all code"**: every listing is read line by line, with symbols as words. Tables are read row by row, with their headers.
- **"Before the test deploy"**: this work is built inside plan 5, before the deploy task.

Today the site reads code badly. Checked on two real programming books (local files only, never in the repo):
- **A PDF (304 pages, Manning).** Inline code moves to the end of its line ("In this code, , , , and(x: Int) => x + 1 …"). Section headings come after their text. The page number sticks to the last word ("is 824"). A watermark line and the page numbers repeat on every page. Footnote markers stay in the text.
- **An EPUB (Pragmatic Bookshelf, converted by Calibre).** Every code line becomes a paragraph of its own, and the symbols are not read. Listings are `<table class="processedcode">` with `td.codeline` cells; their CSS has `font-family: UbuntuMono` and `white-space: pre-wrap`. There is no `<pre>` and no `<code>`. A real table ("Route / Verb / Purpose") is read as "Route Verb Purpose /applications POST Create a new application", with no headers.

## 2. Goals, non-goals, anti-goals

**Goals**
- A PDF with a text layer reads in the right order: headings before their text, inline code in its sentence, listings as lines, footnotes as their own paragraph, no repeated headers, footers, page numbers or footnote markers.
- An EPUB's listings are found from tags, from class names and from the book's own CSS.
- Every listing is read line by line, with symbols as words (section 6). Inline code is read the same way, in its sentence.
- Tables are read row by row, each cell with its header (section 7), in EPUB and in PDF.

**Non-goals**
- Scanned PDFs (no text layer). They keep today's message "the PDF has no text". If the owner wants them later, OCRia-nano (section 3, approach B) is the candidate, and it needs his yes for a new library.
- PDFs in two columns (papers). They are read in top-to-bottom order, as today.
- Figures, diagrams and math formulas. Their captions are read as text.
- Showing code in the page. A setting to skip code.
- Symbol words in languages other than English (section 6.4).

**Anti-goals** (failure, also if it works)
- Prose is read as code: symbol words in a normal sentence. A missed listing is better than a false one.
- A word of the book is lost. Only these may go: repeated header and footer lines, page numbers, footnote markers, callout numbers in listings.
- Book text in the repo or in a test. Tests use generated files only.
- A new library, or anything loaded from another host.

## 3. Approaches

| | A. Layout rebuild on pdf.js (chosen) | B. OCRia-nano in the browser | C. Unlimited-OCR 2 |
|---|---|---|---|
| What | Rebuild lines and code from the positions and fonts that pdf.js already gives | Render pages to images, run the 8.1M ONNX model with onnxruntime-web | A 3.3B model |
| New library | None | onnxruntime-web + a 100 MB model package | Server GPU |
| Code on the test pages | Every character right, inline code in place, indentation kept | Prose right; listings damaged: `List[+A]` → `List[+A)`, `object List {` → `object List ( @`, lost `}` lines, merged lines, `x` → `X` | Not run: it cannot run in a browser |
| Speed (304 pages) | 0.44 s in Node on this Mac | About 1 s per page, native | — |
| Fits the v1 spec | Yes | Needs the owner's yes for the library | No: the site has no server |

A digital PDF already holds every character exactly. What it lacks is order and structure, and pdf.js gives the positions and fonts to rebuild them. OCR only helps a book with no text layer, and on code its errors would be read aloud. LiteParse in its text-layer mode was also tried: inline code still moved to the line end, a prose paragraph landed in a code block, indentation was lost.

## 4. Where the work happens

- **Import** (`site/js/books/pdf.js`, `site/js/books/epub.js`) finds listings, inline code and tables. It writes them into the chapter text with **markers**: private-use characters (U+E000 to U+F8FF) that never appear in real book text, are never shown and are never spoken. The marker encoding is the builder's call. A chapter is still `{ title, text }`.
- **Speech text**: one new function `speechText(text, language)` turns marked text into what the voice reads (sections 6 and 7). Text without markers passes through unchanged.
- `speechText` runs inside `chunksOf()` in `site/js/jobs/convert-book.js` (before `splitIntoChunks`) and in `bookSampleText()` in `site/js/text/book-sample.js`. The chunk counts at import and the chunks at conversion both come from `chunksOf()`, so they stay equal. Books already on a shelf have no markers and convert as before.

## 5. Finding structure

### 5.1 PDF (`site/js/books/pdf-layout.js`, new)

Input: each page's `getTextContent()` (items and `styles`). Output: the page as blocks: heading, paragraph, small text, listing, table. The numbers below come from the spike on the real PDF; the builder may tune one with a test that shows why.

1. **Words.** Split each text run into words. A word's x is the run's x plus its share of the run's width (`width / length` per character). One run can hold two code pieces with a comma drawn into the gap between them, so ordering by run would be wrong.
2. **Mono.** A word is code-font when `styles[fontName].fontFamily === "monospace"` (pdf.js sets this for fixed-pitch fonts, also for the standard Courier).
3. **Lines.** Words whose baselines differ by at most 0.45 × the larger font size are one line. Lines go top to bottom; words in a line go left to right. A space goes between two words when the gap is more than 0.12 × the font size.
4. **Markers dropped.** A word smaller than 0.9 × its line's size, raised more than 0.2 × that size above the baseline, and made only of digits or `* † ‡ ,` is a footnote marker: it goes.
5. **Body size**: the most common size (by characters) of non-mono words in the whole book.
6. **Repeated lines.** Take the first two and the last two lines of each page, with every digit run replaced by `#`. A text that is in that place on at least max(3, 20 % of the pages) is a header or footer: it goes. A line of only 1 to 4 digits, or a roman numeral, in those places also goes. **Running titles** (a chapter or section title on each page of that chapter) are on fewer than 20 % of the pages, so a second test also applies: a line in those places goes when the same text is at the same height (±2 units) in those places on at least 2 other pages within 5 pages before or after it. A code line never goes by these tests.
7. **Kinds.** A line whose words are all mono is **code**. Else: size ≥ 1.15 × body, or a numbered heading (`/^\d+(\.\d+)+\s/`, one font, size ≥ body − 0.5) is a **heading**. Size ≤ 0.8 × body is **small** (footnotes, notes). Else **paragraph**. Inline mono words in a non-code line are **inline code**.
8. **Listings.** Code lines one after the other, with no other line between them, are one listing (also when the gap is large). Indentation: (line x − the listing's smallest x) / character width, as spaces. A gap of more than 2.5 × the size gives an empty line.
9. **Paragraphs.** A new paragraph starts at a gap of more than 1.9 × the size, or when a line starts more than 0.8 × the size right of the line before. A hyphen between lower-case letters at a line end goes. **Short lines**: when a line is shorter than 60 % of the body width (the most common line width of body lines in the book) and does not end with `. ! ? : ; ,`, it ends a sentence (the voice pauses). This reads the numbered notes under a listing as separate notes.
10. **Pages.** A paragraph at the end of a page joins the first paragraph of the next page when it does not end with `. ! ? : " ” )` or the next one starts with a lower-case letter.
11. **Footnote prefix.** A small block that starts with `Footnote <n>m` followed by a capital (a Manning style) becomes `Footnote <n>: `.
12. **Tables** (best effort; no real test PDF has one). Split a non-code line into cells at gaps of more than 1.5 × its size. At least 3 lines one after the other, each with at least 2 cells, where at least 2 cell starts of each line are within 0.6 × the size of a cell start of the first line, are a table. The first line is the header.

`pdfChapters` keeps its chapter rules (outline, else 10 pages); it now gets the page texts from the layout rebuild.

### 5.2 EPUB (`site/js/books/epub.js` and a new `site/js/books/epub-code.js`)

1. **Code classes.** Read every CSS file in the manifest (`media-type` `text/css`) and every `<style>` in the chapter. A class is a code class when one of its rules has a `font-family` whose list holds the generic `monospace` or a family name with `mono`, `courier`, `consol`, `menlo`, `monaco` or `code` in it (case ignored). `white-space: pre` alone does not make a code class (verse and letters use it). Only the class of the last simple selector counts (`.codeline`, `td.codeline`, `div.listing .line` → `line`). Also a code class: a class token that contains `code` or `listing`.
2. **Listings.** A `pre`, or a block element with a code class, or a block whose only content is one `code` element, is a listing. Line breaks inside it (`\n` in a `pre`, `br`) split its lines. Code blocks one after the other (siblings, such as one `div` per line) are one listing. Listing text is not collapsed.
3. **Code tables.** A `table` whose non-empty cells are all code cells (rule 1) is a listing: one line per row, from its code cells. Cells with only digits, white space or callout symbols are dropped (they hold line numbers or callout numbers).
4. **Inline code.** `code`, `kbd`, `samp`, `tt`, or an inline element with a code class, inside prose.
5. **Tables.** Any other `table` with at least 2 rows that each have at least 2 non-empty cells. The header is the `thead` row, else the first row when all its cells are `th`. A `caption` becomes a paragraph before the table. A table inside a table cell is read as text of that cell. A smaller table (layout tables: a sidebar, an epigraph) is read as text, as today.

### 5.3 Only programming books are read as code

Novels are most of what people upload, and a false listing is worse than a missed one. So the code rules switch on per book:

- A listing **looks like code** when the characters `( ) { } [ ] < > = ; / \ | & * + _ $ # @ ^ ~ %` are at least 3 % of its non-space characters.
- A book is **a programming book** when at least 3 of its listings look like code.
- In a programming book, every listing and every inline code piece is read as code (section 6), also a listing that does not look like code (such as program output).
- In any other book, the code markers go: listings are read as plain text, one sentence per line, and inline code as plain text. Tables are read as tables in every book.

The importer decides this after it has read the whole book, and removes the code markers when the book is not a programming book. The 3 % and the 3 listings are the builder's to tune, with a test that shows why.

## 6. Code as words (`site/js/text/speech-text.js`, new)

### 6.1 A listing

`Code.` then each non-empty line as one sentence (ends with `.`), then `End of code.` Empty lines are skipped. Indentation is not read.

### 6.2 A line of code, left to right

- **Drawings first**: box-drawing characters (U+2500 to U+257F) go, and so does a run of 3 or more of the same symbol (`----`, `====`, `****`). A line with no letter and no digit left after that, which had 4 or more characters, is skipped (separator lines, `+----+----+`). Short lines such as `}` and `});` are read.
- **Prompts**: a line that starts with `name> ` reads `name prompt,`; `$ ` reads `shell prompt,`; `>>> ` reads `prompt,`.
- **Comments**: from `//` to the line end, from `#` or `--` at the line start (after indentation), and `/* … */` inside the line read `comment, <the text as it is>`.
- **Strings**: text in `"…"`, and in `'…'` when it is longer than one character, reads `quote <the text as it is>, end quote`. An empty string reads `empty string`.
- **Numbers**: as written; a minus sign right before a number, when no name, number, `)` or `]` comes before it, reads `minus`.
- **Names**: camelCase splits at each capital (`formatResult` → `format Result`, `HTTPServer` → `HTTP Server`); `_` inside a name reads `underscore`; a name that is only `_` reads `underscore`.
- **Symbols**, longest first:

| Symbol | Words | Symbol | Words | Symbol | Words |
|---|---|---|---|---|---|
| `===` | triple equals | `!==` | not double equals | `...` | dot dot dot |
| `=>` | arrow | `->` | arrow | `<-` | left arrow |
| `::` | colon colon | `:=` | colon equals | `==` | equals equals |
| `!=` | not equals | `<=` | less or equal | `>=` | greater or equal |
| `&&` | and | `\|\|` | or | `++` | plus plus |
| `--` | minus minus | `+=` | plus equals | `-=` | minus equals |
| `*=` | times equals | `/=` | slash equals | `<<` | shift left |
| `>>` | shift right | `(` | open paren | `)` | close paren |
| `[` | open bracket | `]` | close bracket | `{` | open brace |
| `}` | close brace | `=` | equals | `+` | plus |
| `-` | minus | `*` | star | `/` | slash |
| `%` | percent | `<` | less than | `>` | greater than |
| `!` | not | `&` | ampersand | `\|` | pipe |
| `^` | caret | `~` | tilde | `?` | question mark |
| `@` | at | `#` | hash | `$` | dollar |
| `\` | backslash | `:` | colon | `;` | semicolon |
| `,` | comma | `.` | dot | `'` | tick |
| `` ` `` | backtick | | | | |

- Any other character is read as it is.

Example: `case Cons(x,xs) => x + sum(xs)` reads `case Cons open paren x comma xs close paren arrow x plus sum open paren xs close paren.`

### 6.3 Inline code

The same words as 6.2, in place in the sentence, with no `Code.` and no full stop. Example: "which has the type `Int => Int`." reads "which has the type Int arrow Int."

### 6.4 Other languages

Symbol words and the words `Code.`, `End of code.`, `Table.`, `Row`, `End of table.` are English. For a book whose language is not English, a listing is read as its lines, as they are written, one sentence each, with no other words; inline code is read as it is written; a table row reads `<header>: <cell>.` for each cell.

## 7. Tables as words

`Table.` Then for each row after the header: `Row <n>.` and for each non-empty cell `<header>: <cell>.` (or `<cell>.` when the table has no header). Then `End of table.` Inline code in a cell is read as in 6.3. Example: `Table. Row 1. Route: /applications. Verb: POST. Purpose: Create a new application. … End of table.`

## 8. Tests

- Unit tests with generated books only:
  - `tests/helpers/pdf.mjs` `makePdf` grows runs with a font (Helvetica or Courier), a size and a position; the spike checked that pdf.js marks Courier as `monospace` and that a generated listing keeps its indentation.
  - `tests/helpers/epub.mjs` `makeEpub` grows CSS files and class attributes.
- Exact-text tests for `speechText`: each row of the symbol table, drawings and separator lines, prompts, comments, strings, names, the listing frame, inline code, tables with and without header, a non-English book, and text with no markers (unchanged).
- PDF tests: inline code order with a comma inside a run's gap, headings before text, repeated lines and page numbers dropped, running titles dropped (a title on 4 pages of a 40-page book), a code line at a page edge kept, footnote markers dropped, a listing with indentation and an empty line, short-line notes, a paragraph across a page break, a table.
- EPUB tests: `pre`; a Calibre-style code table with a line-number column; one `div` per code line with a CSS mono class; inline `code`; a `white-space: pre-wrap` poem with no mono font (plain text); a data table with `thead`, with `th`, with no header; a one-column layout table (plain text).
- Programming-book tests (5.3): a book with 3 code-like listings reads them as code; a novel with one Courier letter or one `<pre>` poem reads them as plain text.
- A browser check: a generated PDF with a listing converts with the test engine, and the engine gets `open paren` in its lines.

## 9. The check before the deploy

Before the deploy task, the controller runs the import on the owner's two local books (the Manning PDF and the Pragmatic EPUB) and reads the speech text. Nothing of them is committed. A problem found there goes through the normal fix loop. A rule that cannot be fixed in that loop is switched off (the PDF table rule is the most likely one), and the owner hears about it at the deploy stop.

## 10. Left to the builder

The marker encoding; module names other than the ones named here; the CSS reading details within 5.2 rule 1; small tuning of the numbers in 5.1 and 5.3 with a test that shows why.

## 11. Calls made by the designer (for the owner to check)

- Approach A (layout rebuild on pdf.js), not OCR (section 3).
- The exact words for symbols (6.2) and the frame `Code.` … `End of code.` (6.1).
- Code rules switch on only for programming books (5.3), so novels sound as they do today.
- Drawings and separator lines in code are skipped (6.2).
- Symbol words in English only (6.4).
- Running titles in PDF page headers are dropped (5.1 rule 6). The PDF table rule and the running-title rule are tested with generated PDFs only: no local real book has them.
- The data model does not change: markers in the chapter text, one `speechText` step before the chunker (section 4).
