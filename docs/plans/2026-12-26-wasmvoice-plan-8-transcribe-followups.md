# wasmvoice plan 8: Transcribe follow-ups (hardening and PDF) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the six points of the Transcribe tab that a person meets, and add a `.pdf` of a transcript that reads well on a phone.

**Architecture:** The hardening changes the transcribe job (`site/js/jobs/transcribe.js`), the tab (`site/js/ui/transcribe-tool.js`), the line formats (`site/js/transcribe/lines.js`) and the helper (`helper/helper.ts`, released as `helper-v2`). The PDF is the browser's own Save as PDF: `.pdf` fills a print-only element and calls `window.print()`, and `@media print` rules show only that element on a page of 100 × 178 mm.

**Tech Stack:** Plain ES modules with JSDoc (no build step), the Node test runner, Deno for the helper, the repo's CDP browser checks (`tools/browser/cdp.mjs`), pdf.js (already in `site/vendor/pdfjs/`) to read the PDF in a check.

**Spec:** `docs/specs/2026-12-26-wasmvoice-transcribe-followups-design.md` (approved by the owner on 2026-12-26).

## Global Constraints

- New page text, exactly: `.pdf` (button), `Getting the video's details.`, `Cancel`, `The helper did not accept this page. Install it again with the line in the dialog.`
- The `.vtt` writes `&`, `<`, `>` as `&amp;`, `&lt;`, `&gt;`; the `.srt` and `.txt` stay as they are.
- The PDF has no times. It has the title, the language label and the length, the text in paragraphs, and `wasmvoice.com` on each page.
- The helper's details step (`yt-dlp -J`) has a limit of 2 minutes. Past it the answer is the yt-dlp failure with the line `timed out after 2 minutes`.
- The release is `helper-v2`; an installed helper-v1 keeps working (the protocol does not change).
- No new library, no npm download, no Playwright or Puppeteer. Browser checks use `tools/browser/cdp.mjs`.
- Commands: `node --test tests/<file>.test.mjs`, `npm test`, `deno test --allow-net --allow-run --allow-read --allow-write --allow-env helper/`, `npm run check -- --only stage-7-tab`.
- `npm test` has one failure from before this plan: `tests/omnivoice-languages.test.mjs` ('tw' !== 'fat', from Node 26's ICU). Leave it.
- Work in `~/Desktop/wasmvoice` on branch `build/plan-8`.
- Never start, stop or use ports 8590 or 8581.
- Port 47821 is the owner's installed helper (LaunchAgent `com.wasmvoice.helper`, folder `~/.wasmvoice-helper`). Never stop, restart, unload, reinstall or reconfigure it, and never write in `~/.wasmvoice-helper`. A check reaches 127.0.0.1:47821 only through Chrome's request interception (`Fetch.enable`), which answers in place of the helper.
- No push, no GitHub release, no deploy: Task 8 asks the owner for each.
- Commits: `git commit -s`, subjects like the repo's (`fix: …`, `feat: …`, `docs: …`), a body that says why. No `Co-Authored-By` line. No `#` followed by a number.
- Test text is generic. No text, titles or links from the owner's clips or books.
- Code comments: one or two lines.
- Keep at least 100 GiB free on the disk (`df -g /`).

## Review Focus

1. **A transcript in a right-to-left script** (Arabic, Urdu, Persian, Hebrew are in the tab's list). The PDF's title and paragraphs must run right to left: each has `dir="auto"`. Test: Task 7's browser check.
2. **A computer in dark mode.** The print must be black text on white, not the site's dark colours. Test: Task 7's browser check emulates dark mode with print media.
3. **A very long title, or a long word with no spaces.** It must wrap inside the narrow page, and no text may be cut at the edge. Test: Task 7's check uses a long title with a 60-letter word and finds the word whole in the PDF text.
4. **A link transcript that fails while it is cut** (the audio cannot be read). Try again must get the audio again, and not say "Drop the file again". Test: Task 1 checks that the item names no source file after the failure (the tab's `withSource` then downloads again).
5. **A transcript of silence** (no lines). The PDF has the title and the meta line and no paragraphs, and `.pdf` still works. Test: Task 7's `toParagraphs([])` gives `[]`.

---

### Task 1: The job removes what a failure leaves

**Files:**
- Modify: `site/js/jobs/transcribe.js` (`transcribeItem`: the cut's failure paths at :113-118, the end step at :244-262)
- Test: `tests/transcribe-job.test.mjs`

**Interfaces:**
- Consumes: `shelf.removeFiles(id, prefix)`, `shelf.update(id, patch | (latest) => patch)`, `isAbort(e)` (already imported).
- Produces: nothing new. After a failure in the cut, the item has no `part-*` files and no `source.*` file, and `item.source.file` is not set.

- [ ] **Step 1: Write the failing tests** in `tests/transcribe-job.test.mjs`, with the file's `setup()` and its `files()`:
  - `test("a lost file leaves no part files")`: `setup({ lost: true })`; save `part-001.wav` and `part-002.wav` first (a cut that a reload stopped). Then `transcribeItem(job)` is `"failed"`, the item's `error` is `"The page was closed before the file was read. Drop the file again."`, and `files()` is `["meta.json"]`.
  - `test("a decode failure removes the parts cut so far and the link's audio")`: `setup({ link: true, … })` with the link's `source.file` set to `"source.webm"`. The decoder gives 1300 s of pieces (two whole parts of 600 s are written), then throws `new DecodeError("unreadable")`. Extend `fakeDecoder` with `errorAt` (seconds) for this. Then the result is `"failed"`, `error` is the DecodeError's message, `files()` is `["meta.json"]`, `item.source.file` is `undefined` and `item.parts` is not set.
  - `test("a source left by a stop between the parts save and its removal goes when the transcript is ready")`: `setup({ link: true })`; wrap `shelf.removeFiles` so that its first call with `"source."` throws, as a reload would stop it. The first `transcribeItem` throws. A second run is `"ready"`, and `files()` has no `source.webm`.
- [ ] **Step 2:** Run `node --test tests/transcribe-job.test.mjs`. Expected: the three new tests fail. The other tests pass.
- [ ] **Step 3: Implement** in `transcribeItem` a local `discardCut()`: it removes the `part-` files and the `source.` files, and drops `file` from `item.source`. Call it before `fail(LOST_FILE)`, before `fail(e.message)` for a DecodeError, and for any other error of the cut that is not an abort (then rethrow). An abort (pause, reload) keeps the files: the next run cuts again over them. In the end step, `removeFiles(id, "source.")` before the `state: "ready"` update.
- [ ] **Step 4:** Run `node --test tests/transcribe-job.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "fix: a transcript that fails in the cut keeps no parts or audio"` with a body that names the two cases (up to about 0.95 GB for 3 hours with Music behind the voice, and the source that a reload left).

### Task 2: Continue counts only what is still to come

**Files:**
- Modify: `site/js/ui/transcribe-tool.js` (`transcriptSpace` at :82, `enqueue` at :365)
- Test: `tests/transcribe-tool.test.mjs`

**Interfaces:**
- Produces: `transcriptSpace({ seconds, separate, missingBytes, partsStored = false })` returns `{ model, output }`; `output` is 0 when `partsStored`.
- Produces (for Tasks 3, 4, 6): `tab(options)` in the test file takes `{ helper, checkSpace, isStored, storage }`. Each one that is given replaces the default. `storage` lets a second `tab()` open the same shelf, as a reload does.

- [ ] **Step 1: Write the failing tests:**
  - Add to the space test: `transcriptSpace({ seconds: 10800, separate: true, missingBytes: 5, partsStored: true })` deep-equals `{ model: 10, output: 0 }`.
  - `test("Continue on a transcript with stored parts asks room only for the models it does not have")`: a paused file transcript (language `"en"`, no file in the page) with `parts` `[{ start: 0, seconds: 600, state: "ready" }, { start: 600, seconds: 600, state: "waiting" }]`; `tab({ checkSpace: async (need) => { needs.push(need); }, isStored: async () => true })`. Select it and press Continue. Then `needs` deep-equals `[{ model: 0, output: 0 }]`.
- [ ] **Step 2:** Run `node --test tests/transcribe-tool.test.mjs`. Expected: the new assertions fail.
- [ ] **Step 3: Implement.** `enqueue` passes `partsStored: !!item.parts`. When the parts are stored it does not read the media length.
- [ ] **Step 4:** Run `node --test tests/transcribe-tool.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "fix: Continue asks room only for what is still to come"`

### Task 3: A transcript's error stays until Try again or Continue

**Files:**
- Modify: `site/js/ui/transcribe-tool.js` (`showStatus` :221, `setError` :228, `showFormError` :239, `failFor`, `onQueueChange`)
- Test: `tests/transcribe-tool.test.mjs`

**Interfaces:**
- Consumes: `tab(options)` from Task 2.
- Produces: `setError(id, error)` also stores `textOf(error)` as the item's `error` when the item is not ready, and it logs the error. `showStatus` shows `errors.get(id)`, else the stored `error` of any item that is not ready. Every error of the tab (of a transcript or of the form) goes to the console once, as `console.error("wasmvoice transcribe:", { id, code, line, message }, error)`: `id` is null for a form error, `code` and `line` are the error's (undefined when it has none), and `message` is the text on the page. `failFor` and `onQueueChange` no longer log on their own.
- Kept: `goOn` and `backToStart` already clear the stored error. These are the only places that clear it.

- [ ] **Step 1: Write the failing tests:**
  - `test("a transcript's error stays after a reload until Continue")`: a paused transcript with stored parts. `tab({ checkSpace: async (need, short) => { throw short; } })`; press Continue. The status is `"There is not enough space on this device for this transcript."`. A second `tab({ storage })` (the reload) shows the same text when the item is selected. Then, with a `checkSpace` that passes, Continue empties the status, and the item has no `error`.
  - `test("the console gets a transcript's error with its code and helper line")`: replace `console.error` for the test. A Try again whose `fetchLinkAudio` rejects with `new HelperError("yt-dlp", "ERROR: x")`. The calls hold `["wasmvoice transcribe:", { id: <the item's id>, code: "yt-dlp", line: "ERROR: x", message: "yt-dlp could not get this video: ERROR: x" }, <the error>]`.
- [ ] **Step 2:** Run `node --test tests/transcribe-tool.test.mjs`. Expected: the two new tests fail.
- [ ] **Step 3: Implement** the Interfaces above. The store is `shelf.update(id, (latest) => (latest.state === "ready" ? {} : { error: text }))`, and a transcript that is gone changes nothing.
- [ ] **Step 4:** Run `node --test tests/transcribe-tool.test.mjs`. Then run `npm run check -- --only stage-7-tab`: the checks that need port 47821 skip while the owner's helper runs, and the others pass. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "fix: a transcript's error stays until Try again or Continue"` with a body that says the console line is there for the first-run error of the hand test, if it comes back.

### Task 4: Get says it gets the details, with a Cancel

**Files:**
- Modify: `site/index.html:180` (a button after Get), `site/js/ui/transcribe-tool.js` (`getLink` :389, `showStatus`, the button wiring near :557)
- Test: `tests/transcribe-tool.test.mjs`

**Interfaces:**
- Consumes: `tab(options)` from Task 2; `helper.helperStatus(signal)` (its first parameter is already a signal).
- Produces: `<button id="transcribe-cancel" type="button" hidden>Cancel</button>` right after `#transcribe-get`. While `getLink` waits for the helper's answer (from Get until the title), the status line says `Getting the video's details.` (when no error shows), and Cancel shows. Cancel aborts `getLink`'s controller, and the controller's signal also goes to `helperStatus`. After a Cancel the form is as before: the link stays in the box, Get is on, the status is empty, and no transcript is added.

- [ ] **Step 1: Write the failing test** `test("Get says it gets the video's details, and Cancel stops the request")`: `tab({ helper: { …, fetchLinkAudio: (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(abortError()))) } })`. Type a link and press Get (do not await it). Wait until the status is `"Getting the video's details."` and `#transcribe-cancel` is not hidden. Press Cancel and await Get. Then the status is `""`, Cancel is hidden, the link box still holds the link, Get is not disabled, the shelf has no transcript, and the signal was aborted.
- [ ] **Step 2:** Run `node --test tests/transcribe-tool.test.mjs`. Expected: the new test fails.
- [ ] **Step 3: Implement** the Interfaces above.
- [ ] **Step 4:** Run `node --test tests/transcribe-tool.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "feat: Get says it gets the video's details, with a Cancel"`

### Task 5: The `.vtt` escapes `&`, `<` and `>`

**Files:**
- Modify: `site/js/transcribe/lines.js:78-80` (`toVtt`)
- Test: `tests/transcribe-lines.test.mjs`

- [ ] **Step 1: Write the failing test** `test("the vtt escapes &, < and >; the srt and txt keep them")`: with `const lines = [{ start: 1, end: 2, text: "Tom & Jerry <live> 3 > 2" }]`, `toVtt(lines)` is `"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nTom &amp; Jerry &lt;live&gt; 3 &gt; 2\n\n"`. The `toSrt(lines)` and `toTxt(lines)` text still hold `Tom & Jerry <live> 3 > 2`.
- [ ] **Step 2:** Run `node --test tests/transcribe-lines.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `toVtt`, escape each line's text. `&` goes first.
- [ ] **Step 4:** Run `node --test tests/transcribe-lines.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "fix: the vtt escapes &, < and >"`

### Task 6: helper-v2: the details step stops with the page and after 2 minutes, and a refused page reads why

**Files:**
- Modify: `helper/helper.ts` (`checkRequest` :39, `run` :96, `audio`, `stream`, `/status`), `helper/test/fake-yt-dlp.sh`, `helper/helper.test.ts`
- Modify: `site/js/transcribe/helper-client.js` (messages, `HelperError`, `helperStatus`, `fetchLinkAudio`), `site/js/ui/helper-dialog.js`
- Modify: `helper/install.sh:6`, `helper/README.md:10`, `site/index.html:250`, `tests/browser/stage-7-tab.mjs:33`: `helper-v1` becomes `helper-v2`
- Test: `helper/helper.test.ts`, `tests/helper-client.test.mjs`, `tests/transcribe-tool.test.mjs`

**Interfaces:**
- Helper: `INFO_TIMEOUT_MS = 120_000`. `Config` gets an optional `infoTimeoutMs` (the tests set it). `run(program, args, signal?)` gives the signal to `Deno.Command`, which ends the program when the signal aborts. `audio()` runs `-J` with `AbortSignal.any([req.signal, limit])`. It makes `limit` after `await state.updating`, so a running update does not count. Past the limit the answer is `502 { error: "yt-dlp", line: "timed out after 2 minutes" }`. A page that went away gets `499` with no body. In `stream()`, a `req.signal` abort before the first bytes ends the child process. `GET /status` answers `version: 2`.
- Helper refusal: when the Host is right and the Origin is a local page (`DEV_ORIGIN`) but dev mode is off, the 403 carries `Access-Control-Allow-Origin: <origin>`, `Vary: Origin` and the JSON `{ "error": "refused" }`. Every other refusal stays a bare 403 with no body. A local page can then read why. Any other site cannot learn that the helper runs.
- Page: `export const REFUSED = "The helper did not accept this page. Install it again with the line in the dialog."` in `helper-client.js`. `HelperError` gets the code `"refused"` with that message. `helperStatus` gives `{ ok: false, refused: true }` for that 403, and `{ ok: false }` for any other 403. `fetchLinkAudio` turns any 403 into `HelperError("refused")`. While `helperStatus` says `refused`, the dialog's status line says `REFUSED` in place of `Waiting for the helper.`, and the dialog goes on asking.

- [ ] **Step 1: Write the failing tests.**
  - `fake-yt-dlp.sh`: the link `hang` sleeps 30 s in the `-J` step, with `exec`, so that a stop ends it.
  - `helper.test.ts`: `withHelper` takes `infoTimeoutMs`.
    - `Deno.test("a details step past its limit is a yt-dlp failure that names it, and frees the helper")`: with `infoTimeoutMs: 300`, POST `/audio` `…/hang` is 502 with `{ error: "yt-dlp", line: "timed out after 2 minutes" }`. The next POST of a normal link is 200.
    - `Deno.test("a page that goes away during the details step stops yt-dlp and frees the helper")`: POST `…/hang` with an AbortController that aborts after 200 ms. Within a 5 s deadline, a POST of a normal link is 200 (the hang lasts 30 s, so a 200 shows the stop).
    - `Deno.test("a local page that the helper refuses can read why; other sites cannot")`: Origin `http://127.0.0.1:8000` on GET `/status` gives 403, `access-control-allow-origin: http://127.0.0.1:8000` and `{ error: "refused" }`. The origins `https://example.com`, `null`, `https://wasmvoice.com.evil.test` and a bad Host still give a bare 403 with an empty body. Change the existing 403 test to match: the local origin leaves its loop.
  - `tests/helper-client.test.mjs`, `test("a helper that refuses the page: the status says so, and the audio is HelperError refused")`: a fake helper that answers 403 `{ error: "refused" }`. `helperStatus` deep-equals `{ ok: false, refused: true }`, and `fetchLinkAudio` rejects with `code: "refused"` and the `REFUSED` message. A bare 403 on `/status` gives `{ ok: false }`.
  - `tests/transcribe-tool.test.mjs`, `test("the dialog says when the helper refuses the page, and waits on")`: `createHelperDialog({ status, pollMs: 5 })` with a status that answers `{ ok: false, refused: true }` twice, then `{ ok: true, ytDlp: "x" }`. `#helper-status` says `REFUSED`, then `"The helper is ready."`, and the promise resolves. Add `removeEventListener() {}` to the fake `El`.
- [ ] **Step 2:** Run `deno test --allow-net --allow-run --allow-read --allow-write --allow-env helper/` and `node --test tests/helper-client.test.mjs tests/transcribe-tool.test.mjs`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the Interfaces above. Then change `helper-v1` to `helper-v2` in the four files listed.
- [ ] **Step 4:** Run both commands of Step 2. Expected: PASS. Then run `sh -n helper/install.sh`. Expected: no output.
- [ ] **Step 5: Commit.** `git commit -s -m "fix: the helper stops yt-dlp with the page and after 2 minutes, and a refused page reads why"` with a body that says this ships as release helper-v2 and that an installed helper-v1 keeps working.

### Task 7: The `.pdf` of a transcript

**Files:**
- Modify: `site/js/transcribe/lines.js` (a new `toParagraphs`)
- Modify: `site/index.html:216` (a button after `.vtt`) and `site/index.html` (a print element as a direct child of `<body>`)
- Modify: `site/css/app.css` (the print rules)
- Modify: `site/js/ui/transcribe-tool.js` (`save` :511, the download buttons, a new `printTranscript`)
- Test: `tests/transcribe-lines.test.mjs`, `tests/browser/stage-7-tab.mjs`

**Interfaces:**
- Produces: `toParagraphs(lines: { start: number, end: number, text: string }[]): string[][]`, the line texts of each paragraph. The rule was measured on the four stage-0 clips (the talk gives 20 paragraphs, the songs 6 and 10, the chant 8). Each gap is `next.start - previous.end`, and the median is the gap at `Math.floor(n / 2)` of the sorted gaps. A new paragraph starts at a gap of at least `max(1.5, 2 × median)`, or when the paragraph already holds 8 lines. Write the constants as `PARAGRAPH_FLOOR_SECONDS = 1.5`, `PARAGRAPH_MEDIAN_TIMES = 2` and `PARAGRAPH_MAX_LINES = 8`.
- Produces: `<button id="transcribe-download-pdf" type="button" hidden>.pdf</button>` after `#transcribe-download-vtt`. It shows only when the transcript is ready, like the other buttons. And `<article id="transcript-print" class="transcript-print"></article>`.
- Produces: `printTranscript(item)`. It reads the lines and fills `#transcript-print` with:
  - an `h1` with `dir="auto"`: the name that `save` gives the files (share one helper for that name);
  - a `p.print-meta`: `<language label> · <length>`. The label is `languageLabel` of the Whisper language with the item's code, or the code itself when the list has none. The length is `span(item.seconds)`, as the shelf row writes it, for example `Hindi (हिन्दी) · 12 min`;
  - a `p` with `dir="auto"` for each paragraph. Its lines are joined with `" "`, or with `"\n"` and the class `song` when `item.separate`.
  Then it sets `document.title` to the name, adds an `afterprint` listener (once) that puts the title back and empties the element, and calls `window.print()`.
- The print rules, in `site/css/app.css`:

```css
.transcript-print { display: none; }
@media print {
  @page { size: 100mm 178mm; margin: 10mm 9mm 14mm;
    @bottom-center { content: "wasmvoice.com"; font-size: 8pt; color: #666; } }
  html, body { background: #fff !important; color: #000 !important; }
  body > :not(.transcript-print) { display: none !important; }
  .transcript-print { display: block; font-size: 13pt; line-height: 1.5; overflow-wrap: anywhere; }
  .transcript-print h1 { font-size: 17pt; line-height: 1.25; margin: 0 0 2mm; }
  .transcript-print .print-meta { font-size: 10pt; color: #444; margin: 0 0 6mm; }
  .transcript-print p { margin: 0 0 4mm; color: #000; }
  .transcript-print p.song { white-space: pre-line; }
}
```

The font is the site's own font stack (inherited), and the browser embeds it in the PDF.

- [ ] **Step 1: Write the failing unit tests** in `tests/transcribe-lines.test.mjs`. `L(start, end, text)` makes a line.
  - `test("paragraphs start at long gaps")`: gaps `[0.5, 0.5, 2, 0.5]` give `[["a", "b", "c"], ["d", "e"]]`.
  - `test("a song's long median moves the cut")`: gaps `[3, 3, 3, 10, 3]` (median 3, so the cut is at 6) give `[["a", "b", "c", "d"], ["e", "f"]]`.
  - `test("a paragraph holds at most 8 lines")`: 20 lines with gaps of 0.1 give paragraphs of 8, 8 and 4 lines.
  - `test("no lines, no paragraphs")`: `toParagraphs([])` is `[]`.
- [ ] **Step 2:** Run `node --test tests/transcribe-lines.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement `toParagraphs`.** Then run `node --test tests/transcribe-lines.test.mjs`. Expected: PASS.
- [ ] **Step 4: Write the failing browser check** in `tests/browser/stage-7-tab.mjs`:
  - In "a transcript on the shelf opens in the tab with its lines", the button row becomes `["Copy", "Download .txt", ".srt", ".vtt", ".pdf"]`.
  - Add `{ name: "the .pdf button prints a phone-sized page of the transcript, with no times" }`. Seed a ready transcript as the seeded check does:
    - language `"hi"`, `separate: false`, `seconds: 760`;
    - the title `"A long title " + "x".repeat(60) + ".m4a"`, with source type file;
    - 60 lines of generic Hindi text: `"नमस्ते दुनिया, यह एक छोटी परीक्षा है।"` with the line's number. The gaps are 0.4 s, and every tenth gap is 3 s.

    Before the click, replace `window.print` in the page with a function that keeps `document.title` in `window.__printed`. Click `#transcribe-download-pdf`. Then:
    - `window.__printed` is the title without `.m4a`;
    - the `p` count in `#transcript-print`, less the meta line, is `toParagraphs(lines).length` (import `site/js/transcribe/lines.js` in the check);
    - `.print-meta` says `"Hindi (हिन्दी) · 12 min"`;
    - every `h1` and paragraph `p` has `dir="auto"`;
    - with `Emulation.setEmulatedMedia({ media: "print", features: [{ name: "prefers-color-scheme", value: "dark" }] })`, the computed colour of the first paragraph is `rgb(0, 0, 0)` and the body background is `rgb(255, 255, 255)`. Then reset the emulation.
  - Then `page.send("Page.printToPDF", { preferCSSPageSize: true })`. Read the PDF in the page with pdf.js, as `site/js/books/pdf.js` loads it. Then:
    - it has at least 2 pages;
    - every page's `view` is 283.5 × 504.6 pt (±1);
    - every page's text holds `wasmvoice.com`;
    - page 1, without white space, holds the title's 60-letter word and `Hindi`;
    - no text matches `/\[\d+:\d\d/` or `-->`;
    - every code point of the lines' text (white space removed) is in the PDF's text at least as many times (glyphs that are lost or broken drop out; the order of Devanagari vowel signs may change in a PDF's text).
  - Then dispatch `afterprint` in the page. `document.title` is the page's own title again, and `#transcript-print` has no children.
- [ ] **Step 5:** Run `npm run check -- --only stage-7-tab`. Expected: the new check and the changed one fail.
- [ ] **Step 6: Implement** the button, the print element, the CSS and `printTranscript`. Wire `#transcribe-download-pdf` like the other buttons, with `failFor`.
- [ ] **Step 7:** Run `npm run check -- --only stage-7-tab` and `node --test tests/transcribe-tool.test.mjs tests/transcribe-lines.test.mjs`. Expected: PASS (the checks that need port 47821 skip).
- [ ] **Step 8: Commit.** `git commit -s -m "feat: a transcript as a PDF for reading on a phone"` with a body that names the browser's Save as PDF (every script comes out right, and no new library) and the paragraph rule with its measured counts.

### Task 8: Full checks, the hand-test page, then the owner's word

**Files:**
- Create: `docs/try/stage-8.md`

- [ ] **Step 1: Write `docs/try/stage-8.md`**, the owner's hand test on test.wasmvoice.com, in the style of `docs/try/stage-7.md`, with these steps:
  1. Run the dialog's line (now `helper-v2`) in Terminal. It installs helper-v2 over helper-v1.
  2. Paste a link and press Get: `Getting the video's details.` and Cancel show until the title comes. Cancel puts the form back.
  3. Get again, then Start, and wait for the transcript.
  4. Press `.pdf` and choose Save as PDF. On a phone, the page is narrow, the text reads without zooming, the letters are right, `wasmvoice.com` is at the bottom of each page, and there are no times. If the print window shows Chrome's own date and address lines, turn off "Headers and footers" once.
  5. Drop a file that is not audio (for example a .txt renamed to .mp3). The error stays after a reload until Try again.
- [ ] **Step 2: Run every check.** `npm test`, `deno test --allow-net --allow-run --allow-read --allow-write --allow-env helper/`, then `npm run check`. Then `node deploy/stage-site.mjs test` (it makes `.deploy/site`), `node deploy/scan.mjs --require-env .deploy/site` and `node deploy/scan.mjs --require-env helper`. Expected: only the known `omnivoice-languages` failure. The checks that need port 47821 skip while the owner's helper runs, and the rest pass. The scan is clean. Write the counts in the ledger.
- [ ] **Step 3: Commit.** `git commit -s -m "docs: the stage 8 hand test"`
- [ ] **Step 4: Stop, and ask the owner** in the question dialog, my pick first. Each step runs only on his word:
  1. Publish the GitHub release `helper-v2`: `install.sh`, `uninstall.sh`, `helper.ts` and `SHA256SUMS`, as for helper-v1.
  2. Deploy to the test site: `deploy/stage-site.mjs test|live`, the scan, `deploy/wr.sh deploy test`, `deploy/smoke.sh` and `deploy/smoke-page.mjs`.
  3. After his hand test with `docs/try/stage-8.md`: push `main` and deploy live, the same way.
  4. Then the disk reclaim on this Mac (his request), with the disk-reclaim skill.
