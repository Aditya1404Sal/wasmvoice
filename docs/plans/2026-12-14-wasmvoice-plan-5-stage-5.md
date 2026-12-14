# wasmvoice plan 5 (stage 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new book waits for a voice choice with instant voice samples and a sample from the book itself; PDF books; the Bookshelf look on computer and phone; the wake-lock switch; one hardening pass; then the test-site deploy and the owner's one hand test.

**Architecture:** A new book state `"choosing"` that the queue never takes; the voice pane becomes chips + one bar and plays ready clips from `site/clips/` (made once with the site's own engine by `tools/make-clips.mjs`); PDF text comes from a vendored pdf.js v6.5.438; look A is a CSS rewrite on custom properties plus a few DOM additions (generated covers, logo, mini player).

**Tech Stack:** Plain ES modules in the browser, Node built-ins for tests and tools (`node --test`), headless Chrome over CDP (`tools/browser/run.mjs`), pdf.js v6.5.438 (vendored, owner-approved).

**Spec:** `docs/specs/2026-12-14-wasmvoice-stage-5-look-and-voice-choice.md` (stage 5 design, wins where it differs) and `docs/specs/2026-12-12-wasmvoice-v1-design.md` (v1 spec, binding). Code facts: `.superpowers/sdd/plan-5-recon.md`. Hardening list: `.superpowers/sdd/plan-5-hardening-backlog.md`.

Branch: `build/plan-5` (from `build/describe-only` 017f4c2; the design is 9e84a3e).

## Global Constraints

- No npm, no Playwright/Puppeteer, no new tool or library. The one outside library is pdf.js **v6.5.438** from `https://github.com/mozilla/pdf.js/releases/download/v6.5.438/pdfjs-6.5.438-dist.zip` (SHA-256 `fcbe9ba21d9911843e3502adc178a7f549a524a4055f887bedc942e5490c6ba1`), owner-approved 2026-12-13.
- Everything is static files. The page loads nothing from a host other than the site and the pinned Hugging Face model URLs. Fonts are system fonts only; no font file is added.
- Every button, chip, select and switch is at least 44 px high. Text contrast is at least 4.5:1 in light and dark (the token values in Task 8 are measured).
- Book text never leaves the device. No ready clip exists for OmniVoice or for a described voice.
- `tests/no-cloning.test.mjs` words stay out of `site/` text files: `getUserMedia`, `MediaRecorder`, `--voice-ref`, `reference_text`, a quoted `"clon"`, `READ_ALOUD`. `site/privacy.html` must not contain `recording|clip|transcript|Record` (case-sensitive): say "voice samples".
- Every served file is at most 25 MiB. The deploy scan words (`/Users/`, the user name, the private email, `.superpowers`, `Ruling: `, `P<n>-R<n>`, `subagent`, Betty, Golem, wasmCloud) never appear in `site/`.
- Never start, stop or use ports 8581 or 8590. Browser checks run with `npm run check -- --only <name>` (the runner picks a free port). Unit tests: `npm test`.
- Never run commands in `~/Desktop/wasmCloud`; never type `gl`.
- Commits: `git commit -s`, no Co-Authored-By trailer, no `#N` in messages. Never push, deploy or publish without the owner's word.
- Code comments are one or two short lines. UI text: short plain sentences, like the existing messages.

## Review Focus

1. **A book in "choosing" after a reload, in a second tab, or with a full disk** — it never starts by itself; Start with short space keeps it "choosing" with the space message (Task 2 checks the reload and the space path).
2. **`/clips/clips.json` fails to load or a clip file is missing** — every chip then selects only and the bar offers the device sample; no error stops the pane (Task 3 test `missing manifest`).
3. **A PDF that is encrypted, damaged, scanned, or has an outline with out-of-order or repeated pages** — a clear message, or chapters in page order with no empty chapter (Task 7 tests).
4. **"Hear it read from your book" while a book converts or a narration works** — it waits as a short job, or says that a narration works; it never runs two engines at once (Task 5 check).
5. **The wake lock when the tab goes to the background and comes back** — the browser drops the lock; the page asks again when visible and still converting (Task 6 unit test).

---

### Task 1: The book state "choosing" in the data layer

**Files:**
- Modify: `site/js/store/shelf.js` (typedef l.5-11, `addBook` l.91-103, new method `setChoice`)
- Modify: `site/js/ui/book-view.js` (`progressText` l.58-72), `site/js/ui/shelf-view.js` (`stateText` l.23)
- Test: `tests/shelf.test.mjs`, `tests/add-book.test.mjs`, `tests/queue.test.mjs`, `tests/book-view.test.mjs`, new `tests/shelf-view.test.mjs`

**Interfaces:**
- Produces: `ShelfItem.state` gains `"choosing"`. `shelf.addBook(...)` now writes `state: "choosing"` (narrations from `shelf.add` stay `"waiting"`). New `shelf.setChoice(id, { modelId, voice, language, chunkCounts }) -> Promise<ShelfItem>`: inside `inOrder`, only for an item in `"choosing"` (else throws `Error("not choosing: <id>")`), sets the three fields and every chapter to `{ chunks: chunkCounts[i], done: 0, segments: 0, state: "waiting", seconds: null }`, keeps `state: "choosing"`. `progressText(item)` returns `"This book waits for a voice."` and the shelf row `stateText` returns `"Choose a voice"` for `"choosing"`.

- [ ] **Step 1: Write the failing tests**
  - shelf.test.mjs: change the `addBook` expectation at :85 to `"choosing"`; add `setChoice keeps "choosing"` (addBook, then `setChoice(id, {modelId: "kokoro-82m-q8", voice: "af_heart", language: "en", chunkCounts: [4, 2]})` → `state === "choosing"`, `modelId`, `voice`, `language` set, `chapters.map(c => c.chunks)` deep-equals `[4, 2]`) and `setChoice refuses a started book` (`update(id, {state: "waiting"})`, then `setChoice` rejects with `/not choosing/`).
  - add-book.test.mjs :55 and :86: expect `"choosing"`; the no-model case still returns `state === "paused"` and `error.code === "language"`.
  - queue.test.mjs: `recover leaves a choosing book` — a shelf item in `"choosing"` keeps its state after `queue.recover()`, and no change event names it.
  - book-view.test.mjs: `progressText({state: "choosing", chapters: [...]}, null) === "This book waits for a voice."`. shelf-view.test.mjs: export `stateText` from shelf-view.js and assert `stateText({kind: "book", state: "choosing"}) === "Choose a voice"`.
- [ ] **Step 2: Run them and see them fail:** `node --test tests/shelf.test.mjs tests/add-book.test.mjs tests/queue.test.mjs tests/book-view.test.mjs tests/shelf-view.test.mjs` → FAIL on the new expectations.
- [ ] **Step 3: Implement** the typedef, `addBook`, `setChoice`, `progressText` and `stateText` (export it). `hasWork` stays as it is (false for a book with no work).
- [ ] **Step 4: Run them and see them pass**, then `npm test` → all pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: a new book waits in the state choosing"`

### Task 2: Choose, then Start — the books flow

**Files:**
- Modify: `site/js/ui/books-tool.js` (`addFile` l.158, `addFiles` l.177, `startBook` l.109, `change` l.186, `changeLanguage` l.211, `chooseVoice` l.223), `site/js/ui/book-view.js` (`show` l.191-238 and the wiring l.123-145), `site/index.html` (book actions)
- Modify: `tests/browser/book-helpers.mjs` and the 5 browser files that call `setFiles("#book-file"` (stage-2-jobs, stage-2-books, stage-3-books, stage-3-language, stage-4-manage)
- Create: `tests/browser/stage-5-choose.mjs`, `tests/browser/stage-5.check.mjs`

**Interfaces:**
- Consumes: Task 1 `shelf.setChoice`, state `"choosing"`.
- Produces: new elements `button#book-choose` ("Choose a voice") and `button#book-start.primary` (text `Start with <model name> · <voice label>`), shown only for `"choosing"`; `#book-pause`, `#book-continue`, `#book-change-voice` hidden for `"choosing"`. books-tool exports nothing new. For a `"choosing"` book it opens the pane with `onUse: (picked) => start(item, picked)` (Task 3 adds `mode: "new-book"`, `title`, `onLanguage` and `bookSample`; the old pane ignores unknown options). Browser helper `startNewBook(page, title)` in book-helpers.mjs: waits for the book view of `title` in "choosing", clicks `#book-start`, waits for state `waiting` or `converting`.
- Rules (spec 5.2): `addFile` does not call `startBook`; `addFiles` collects the ids of the new `"choosing"` books of one drop and opens the pane for the first; `start(item, choice)` = `saveChoice(storage, "book", choice)`, `choice = picked`, `shelf.setChoice` when the choice differs, `startBook`, then `followChoice(item.id)` and open the pane for the next `"choosing"` book of the same drop. `startBook` keeps a `"choosing"` book in `"choosing"` when the space is short (it shows the message; it does not set "paused"). `followChoice(exceptId)`: every other shelf book in `"choosing"` gets `pickModel(catalogue, {purpose: "book", language: item.language, deviceClass, choice, ownVoices, recommendation: recommendFor(...)})` and `setChoice` when it differs. `change()` for a `"choosing"` book: no `confirm`, no space check, no `queue.restart`; `shelf.setChoice` with the new chunk counts; the voice list and the language list of the book view keep it "choosing".

- [ ] **Step 1: Update the helpers and the 5 browser files** so every book they add is started with `startNewBook(page, title)` right after `waitForBookView`. Run `npm run check -- --only stage-2` → FAIL (no `#book-start` yet).
- [ ] **Step 2: Write `tests/browser/stage-5-choose.mjs`** (exported array `chooseChecks`; `stage-5.check.mjs` = `export const checks = [...chooseChecks];`, later tasks append their arrays):
  - `a dropped book waits for a voice`: `setFiles` a `shortBook("Choosing One")`; `bookState` is `choosing`; `#voice-pane` visible; no engine worker started (`performance.getEntriesByType("resource")` has no `/engine/` entry after 3 s) and the shelf row text contains `Choose a voice`.
  - `closing the pane keeps the book waiting`: click `#voice-close`; `#book-start` text starts with `Start with `; reload; state still `choosing`; `#book-pause` hidden.
  - `start converts with the chosen voice`: click `#book-start`; state becomes `waiting` or `converting`; `storedChoice(page).book` equals the book's `{modelId, voice}`.
  - `two books in one drop`: `setFiles` two short books; pane opens for the first; click its row's `.voice-use` (Task 3 renames the flow to `#voice-primary`) → the first book starts and the pane opens for the second, whose voice equals the first one's choice.
  - `a language change while choosing asks nothing`: `choose("#book-language", "fr")` on a choosing book; `page.dialogs` stays empty; state stays `choosing`; `#book-model` changes to a model that speaks French.
  - `start with short space keeps choosing`: override `navigator.storage.estimate` on the page to return `{quota: 1e6, usage: 9e5}`, click `#book-start`; `#book-status` has class `error`; state stays `choosing`.
- [ ] **Step 3: Run `npm run check -- --only stage-5`** → FAIL.
- [ ] **Step 4: Implement** the rules above in books-tool.js and book-view.js; add the two buttons to `div.actions` in index.html.
- [ ] **Step 5: Run `npm run check -- --only stage-5`, then `--only stage-2`, `--only stage-3`, `--only stage-4`** → all pass. `npm test` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "feat: choose a voice, then start the audiobook"`

### Task 3: The voice pane — chips and one bar

**Files:**
- Modify: `site/js/ui/voice-pane.js` (whole `rowFor`, `listenTo`, `openVoicePane`), `site/index.html` (`#voice-pane`), `site/css/app.css` (base styles for the new classes; Task 8 restyles), `site/js/app.js` (createVoicePane options), `site/js/ui/text-tool.js` (`openVoicePane` call), `site/js/ui/books-tool.js` (`chooseVoice`)
- Create: `site/js/voices/clips.js`, `tests/clips-load.test.mjs`, `tests/browser/stage-5-pane.mjs`
- Modify: the browser files that use `.voice-listen|.voice-voice|.voice-use` (22 uses; stage-3-voices.mjs `row(model)` and stage-4-form.mjs `openPane` first)

**Interfaces:**
- Produces in `site/js/voices/clips.js`:
  - `CLIPS_URL = "/clips/clips.json"`; `clipPath(modelId, language, voiceId) -> "/clips/<modelId>/<primary(language)>/<voiceId>.m4a"`
  - `CLIP_SKIP_FAMILIES = new Set(["omnivoice"])`
  - `clipList(catalogue) -> { modelId, language, voiceId }[]`: for each model whose `family` is not skipped, for each key of `entry.languages`, for each voice of `voicesFor(entry, language)`; sorted by modelId, language, voiceId.
  - `parseClips(json) -> { urlFor(modelId, language, voiceId): string | null }` (refuses `version !== 1` by returning the empty form)
  - `loadClips(fetchFn = fetch) -> Promise<{ urlFor }>` (a failed fetch or bad JSON → the empty form, one `console.warn`)
- Produces in the pane: `createVoicePane({ ..., clips })` (`clips` = the `loadClips()` result; app.js loads it once at start). `openVoicePane({ purpose, language, textLength?, current?, onUse, mode = purpose === "text" ? "text" : "book", title?, onLanguage?, bookSample? })`:
  - `mode`: `"text"` (bar: Listen when the chosen voice has no clip, then `Use this voice`), `"book"` (a started book: `Hear it read from your book` + `Use this voice`), `"new-book"` (`Hear it read from your book` + `Start the audiobook`). In every mode `#voice-primary` calls `close()` then `onUse(choice)`; only its label differs.
  - `title` replaces the static heading (`h2.pane-title` gets `id="voice-title"`); books-tool passes `Choose a voice for "<book title>"`.
  - `onLanguage(language) -> Promise<{ language, current }>` given only for `"new-book"`: the pane shows `select#voice-language` (filled with `fillLanguages(select, codes)` for the languages a model speaks on this device) and redraws its rows with the returned language and choice.
  - `bookSample({ entry, voice, signal, onProgress }) -> Promise<{ wav: Uint8Array }>` (Task 5 supplies it).
- DOM: per row `div.voice-chips[role=radiogroup][aria-label="Voices of <model>"]` > `button.voice-chip[role=radio][data-voice=<id>][aria-checked]` (class `has-clip` with a `span.voice-chip-play` mark when `clips.urlFor` gives a URL; class `playing` while its clip plays). Own (described) voices are chips too. The bar `div#voice-bar.voice-bar` (sticky at the bottom of the pane): `p#voice-chosen` (`Chosen: <model name> · <voice label>`), `span#voice-bar-note.muted.small` (download note or progress), `button#voice-hear` (hidden when not offered), `button#voice-primary.primary`, `audio#voice-audio[hidden]`. Remove `select.voice-voice`, `button.voice-listen`, `button.voice-use`, `p.voice-sample`.
- Behaviour (spec 5.2): one sample plays at a time; a chip with a clip plays it and selects; a click on the playing chip stops it; a chip without a clip only selects. `#voice-hear` when the chosen model is not stored shows `First use downloads <size>` in `#voice-bar-note` (size: `MB` under 1000 MB, else `x.xx GB`, decimal units like `filesFor` bytes / 1e6); progress texts as today (`modelLine(progress)`, `Making the sample.`).

- [ ] **Step 1: Write `tests/clips-load.test.mjs`**: `clipPath("kokoro-82m-q8", "en-GB", "af_heart") === "/clips/kokoro-82m-q8/en/af_heart.m4a"`; `clipList(catalogue)` has no `omnivoice-q8-16` entry, has 524 entries for the current `site/catalogue.json`, and every Kokoro entry's language equals that voice's `language`; `parseClips({version: 1, clips: {m: {en: {v: {bytes: 1, sha256: "x"}}}}}).urlFor("m", "en", "v") === "/clips/m/en/v.m4a"` and `.urlFor("m", "en", "w") === null`; `missing manifest`: `loadClips(() => Promise.reject(new Error("offline")))` resolves to an object whose `urlFor` returns `null`.
- [ ] **Step 2: Run `node --test tests/clips-load.test.mjs`** → FAIL; implement `clips.js`; → PASS.
- [ ] **Step 3: Write `tests/browser/stage-5-pane.mjs`** (array `paneChecks`, appended in stage-5.check.mjs). The check that a clip plays comes in Task 4, after the clips exist. Checks here:
  - `chips replace the voice list`: open the pane for a choosing book; every row has `.voice-chip` buttons, no `select.voice-voice`; each chip's height ≥ 44 px.
  - `a chip without a clip only selects`: click the OmniVoice `Automatic` chip; `aria-checked="true"`; `#voice-chosen` names it; no `/hf-mirror/` request for an OmniVoice file within 3 s; `#voice-bar-note` text starts `First use downloads` (when not stored).
  - `the text tool keeps Use this voice`: open the pane from `#change-voice`; `#voice-primary` text `Use this voice`; `#voice-hear` text `Listen` when the chosen voice has no clip.
  - `language list for a new book`: `#voice-language` exists in "new-book" mode, changing it redraws rows (`#voice-rows .voice-row` set changes) and the book's language in the shelf follows.
- [ ] **Step 4: Update the 22 old selector uses** in tests/browser to chips (`row(model) + " .voice-chip[data-voice=…]"`, `#voice-primary`, `#voice-hear`).
- [ ] **Step 5: Implement** the pane, the HTML and the base CSS. Run `npm run check -- --only stage-5`, `--only stage-3`, `--only stage-4` → pass; `npm test` → pass.
- [ ] **Step 6: Commit:** `git commit -s -m "feat: voice chips and one bar in the voice pane"`

### Task 4: Ready clips — the tool, the files, the test

**Files:**
- Modify: `site/js/audio/encoder-client.js` (`encodeM4a` gets optional `bitrate`), `site/js/audio/m4a-encode.js` (l.11 uses it when given), `tools/serve.mjs` (TYPES: `.m4a: "audio/mp4"`), `site/_headers` (cache rule for `/clips/*`), `deploy/smoke.sh` (probe `/clips/clips.json` 200 and one clip 200 `audio/mp4`)
- Create: `tools/make-clips.mjs`, `site/clips/**` (524 `.m4a` + `clips.json`), `tests/clips.test.mjs`
- Modify: `site/notices.html` (a "Voice samples" paragraph in h2 "Voices"), `site/privacy.html` (one `<li>` in "What stays on your device")

**Interfaces:**
- Consumes: Task 3 `clipList`, `clipPath`, `CLIPS_URL`.
- Produces: `encodeM4a({ sampleRate, pcm, title, signal, bitrate? })` (default stays `aacBitrate(sampleRate)`). `node tools/make-clips.mjs [--only <modelId>] [--force] [--headed]`: starts `createServer({root: "site", mirrorDir: ~/Desktop/audiobook-spike/models})` on port 0 (refuses 8590 like run.mjs), launches Chrome with `tools/browser/cdp.mjs`, sets `localStorage["wasmvoice.mirror"]="1"`, and in the page for each `clipList` entry runs `makeSample({ text: sampleFor(language), entry, language, voice, speed: entry.referenceSpeed, deps, signal })` (the page imports the site modules with `import()` and builds `deps` the way `installRunner` in `tests/browser/engine.check.mjs` does) then `encodeM4a({ sampleRate, pcm, title: "<model name> · <voice label>", bitrate: 48000 })`, returns the bytes base64 to Node, which writes `site/clips/<path>` and finally `site/clips/clips.json` = `{ "version": 1, "clips": { modelId: { language: { voiceId: { "bytes": n, "sha256": hex } } } } }` with sorted keys and a trailing newline. Without `--force` an entry whose file exists with the manifest's size and hash is skipped. One engine run per clip (the pool leak fix makes that safe).
- Budget: each clip ≤ 80 KB, all clips ≤ 25 MB.

- [ ] **Step 1: Write `tests/clips.test.mjs`**: for every `clipList(catalogue)` entry the manifest has an entry and the file exists with the same byte count and SHA-256; the manifest has no entry outside `clipList`; each file ≤ 81920 bytes; the sum ≤ 26214400 bytes; each file starts with an MP4 `ftyp` box (bytes 4-7 = `ftyp`).
- [ ] **Step 2: Run it** → FAIL (no manifest).
- [ ] **Step 3: Add `bitrate`** to `encodeM4a` with a unit test in `tests/m4a-encode.test.mjs` or `tests/encoder-client.test.mjs` (the given bitrate reaches `createEncoder`).
- [ ] **Step 4: Write `tools/make-clips.mjs`**; run `node tools/make-clips.mjs --only kokoro-82m-q8` first and listen to 2 files with `afplay` (or check `audioFacts` RMS > `SILENCE_RMS`); then run it for all models (expect 30-60 minutes; run it in the background and wait for its end).
- [ ] **Step 5: Run `node --test tests/clips.test.mjs`** → PASS.
- [ ] **Step 6: Add the browser check** `a clip chip plays at once` to `stage-5-pane.mjs`: click a Kokoro `.voice-chip.has-clip`; within 2 s `#voice-audio` has `currentTime > 0` and its `src` ends with `/clips/kokoro-82m-q8/en/<voice>.m4a`; no `/hf-mirror/` request was made. Run `npm run check -- --only stage-5` → pass.
- [ ] **Step 7: Notices, privacy, headers, serve, smoke.** notices.html, in h2 "Voices": `<p>The voice samples on this site were made with Supertonic 3 (OpenRAIL-M), Kokoro (Apache-2.0) and PocketTTS (CC-BY-4.0) from the site's own sentences.</p>`. privacy.html: `<li>Voice samples come from this site. A sample from your book is made on your device.</li>`. `_headers`: a `/clips/*` block with `Cache-Control: public, max-age=86400`. Run `npm test` (notices, deploy, serve tests) → pass.
- [ ] **Step 8: Commit** in two commits: `git commit -s -m "feat: a tool that makes the voice samples"` (code, tests, docs) then `git commit -s -m "feat: ready voice samples for every built-in voice"` (site/clips only).

### Task 5: Hear it read from your book

**Files:**
- Create: `site/js/text/book-sample.js`, `tests/book-sample.test.mjs`
- Modify: `site/js/app.js` (`listen` l.233 gets `text?`), `site/js/ui/books-tool.js` (`bookSample` for the pane), `tests/browser/stage-5-pane.mjs`

**Interfaces:**
- Produces: `BOOK_SAMPLE_MIN_CHARS = 400`; `bookSampleText(chapters: {title, text}[], entry, language) -> string | null`: the first chapter whose trimmed text has ≥ 400 characters, else the first chapter with any text; its first chunk from `splitIntoChunks(text, { maxChars: chunkCharsFor(entry, language), locale: language })`; `null` when no chapter has text. `listen({ entry, language, voice, text = sampleFor(language), signal, onProgress })`.
- Consumes: Task 3 `bookSample` option.

- [ ] **Step 1: Write the failing tests:** `skips short front pages` (chapters `["Title page", 120 chars, 900 chars]` → the first chunk of the third), `falls back to the first text` (all < 400 → first chunk of the first non-empty), `null for no text`, `uses the model's chunk size` (Kokoro entry with `chunkChars` 300 → result length ≤ 300).
- [ ] **Step 2: Run** `node --test tests/book-sample.test.mjs` → FAIL; implement → PASS.
- [ ] **Step 3: Wire it:** books-tool's `bookSample` reads `shelf.readBookText(item.id)` and calls `listen({ entry, language: item.language, voice, text, signal, onProgress })`.
- [ ] **Step 4: Browser check** `hear it read from your book` (stage-5-pane.mjs, real engine with the mirror, Kokoro `af_heart`): the pane of a choosing `shortBook`; click `#voice-hear`; within 120 s `#voice-audio` plays a `blob:` URL whose duration > 0.5 s; while a narration works, `#voice-hear` gives the message `A narration is working. Try again when it is done.` in `#voice-bar-note`; `while a book converts` — a second `shortBook` is converting, `#voice-hear` on a choosing book plays within 180 s and the converting book is still `converting` or `ready` after it. Run `npm run check -- --only stage-5` → pass.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: hear a voice read the first lines of your book"`

### Task 6: The wake-lock switch

**Files:**
- Create: `site/js/device/wake-lock.js`, `tests/wake-lock.test.mjs`
- Modify: `site/index.html` (after `#book-progress`), `site/js/ui/book-view.js`, `site/js/app.js` (queue `onChange`)

**Interfaces:**
- Produces: `WAKE_KEY = "wasmvoice.keepScreenOn"`; `createWakeLock({ nav = navigator, doc = document, storage = localStorage }) -> { supported: boolean, enabled(): boolean, setEnabled(on: boolean): Promise<void>, setConverting(on: boolean): Promise<void> }`. It holds `nav.wakeLock.request("screen")` exactly when enabled && converting && `doc.visibilityState === "visible"`; it releases otherwise; on `visibilitychange` to visible it asks again; a sentinel `release` event clears it; a rejected request is swallowed with one `console.warn`. `supported` is `!!nav.wakeLock`. Storage holds `"1"` when on; a storage error keeps the setting for this visit.
- DOM: `label#keep-screen` > `input#keep-screen-on[type=checkbox][role=switch]` + text `Keep the screen on while this book converts`, and `p#keep-screen-note.muted.small` `Works while this tab is in front.` (shown when on). Shown only when `supported` and the shown book is `waiting` or `converting`.
- app.js: after each queue change, `wakeLock.setConverting(queue.converting() !== null)`.

- [ ] **Step 1: Write the failing tests** with a fake `nav.wakeLock` (counts requests, returns sentinels with `release()` and an event target), a fake `doc` (`visibilityState`, `addEventListener`) and a fake storage: `off by default` (no request when converting), `holds while converting and visible`, `releases when converting ends`, `asks again when the tab is visible again` (sentinel fires `release`, doc goes hidden then visible → second request), `no request while hidden`, `setting survives` (`setEnabled(true)` writes `"1"`), `unsupported` (`nav` without `wakeLock` → `supported === false`, calls do nothing).
- [ ] **Step 2: Run** `node --test tests/wake-lock.test.mjs` → FAIL; implement → PASS.
- [ ] **Step 3: Wire the switch** in book-view.js and app.js. Browser check `the wake-lock switch` in a new array `wakeChecks` (stage-5-wake.mjs, appended): the switch is off by default on a converting book; clicking it shows the note and `localStorage["wasmvoice.keepScreenOn"] === "1"`; the switch is hidden on a choosing book. Run `npm run check -- --only stage-5` → pass.
- [ ] **Step 4: Commit:** `git commit -s -m "feat: a switch to keep the screen on while a book converts"`

### Task 7: PDF books

**Files:**
- Create: `site/vendor/pdfjs/pdf.mjs`, `site/vendor/pdfjs/pdf.worker.mjs`, `site/vendor/pdfjs/cmaps/*` (all 170 files of `web/cmaps/`), `site/vendor/pdfjs/VERSION.txt`, `site/licenses/pdfjs-Apache-2.0.txt` (the zip's `LICENSE`)
- Create: `site/js/books/pdf-chapters.js`, `site/js/books/pdf.js`, `tests/pdf-chapters.test.mjs`, `tests/vendor.test.mjs`, `tests/helpers/pdf.mjs`, `tests/browser/stage-5-pdf.mjs`
- Modify: `site/js/books/import.js` (l.12), `site/js/books/book.js` (code `"pdf-damaged"`), `site/js/ui/messages.js` (BOOK_MESSAGES), `site/index.html` (l.48 `accept`, l.56 text, the drop text), `site/notices.html` (a pdf.js section), `site/js/ui/books-tool.js` drop text if any

**Interfaces:**
- Vendored files are the zip's bytes unchanged: `build/pdf.mjs` SHA-256 `f1ee2b86d34109a9d3475b23f26882e1c8df38e051a74e4f1e8fd72c9a51885a`, `build/pdf.worker.mjs` `43710009ea26bfbcb615524946e46e3aaf8ad927514f5e465e8ff6d18044ffe9`, `LICENSE` `0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594`. Download the zip with `curl -L --max-time 300` into a new empty scratch folder, check the zip hash first, then copy. `VERSION.txt`: the version, the zip URL, the zip SHA-256 and the three file hashes.
- `site/js/books/pdf-chapters.js` (pure, Node-testable):
  - `PAGES_PER_CHAPTER = 10`
  - `joinPageText(items: { str: string, hasEOL?: boolean }[]) -> string`: `str` joined, a line end after `hasEOL`; a line-end hyphen between two lower-case letters is removed and the lines joined; runs of spaces become one.
  - `pdfChapters({ pageTexts: string[], outline: { title: string, pageIndex: number }[] | null }) -> { title: string, text: string }[]`: with an outline, its top-level items sorted by `pageIndex`, repeated pages keep the first title, each chapter runs from its page to the page before the next item, pages before the first item join the first chapter; without an outline, chapters of 10 pages titled `Pages <a>–<b>`; chapters with empty text are dropped.
- `site/js/books/pdf.js`: `mapPdfError(error) -> BookError | null` (`name === "PasswordException"` → `BookError("drm")`, `"InvalidPDFException"` → `BookError("pdf-damaged")`, else `null`; the module imports pdf.js only inside `parsePdf`, so Node tests can import it); `parsePdf(bytes: Uint8Array, { fileName }) -> Promise<Book>`; imports `/vendor/pdfjs/pdf.mjs` with a dynamic `import()`, sets `GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.mjs"`, `getDocument({ data: bytes, cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, isEvalSupported: false, disableFontFace: true })`; `title` = info `Title` or the file name without extension; `author` = info `Author` or `""`; `language` = the catalog's `Lang` primary tag or `null`; `cover` = `null`. Total text with fewer than 20 non-space characters → `BookError("pdf", "the PDF has no text")`; `PasswordException` → `BookError("drm")`; `InvalidPDFException` → `BookError("pdf-damaged")`. Destroys the document at the end.
- Messages: `pdf: "This PDF has no text that the site can read."`, `"pdf-damaged": "This PDF file is damaged. The site cannot read it."`, `type: "The site reads EPUB, PDF and TXT files."`. `accept=".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain"`; `#book-empty`: `Drop an EPUB, PDF or TXT file on the shelf to make an audiobook.`
- `tests/helpers/pdf.mjs`: `makePdf({ title?, pages: string[][], outline?: { title, page }[], noText? }) -> Uint8Array` — a minimal PDF 1.4 with Helvetica text lines (`BT /F1 12 Tf … Tj ET`), an `/Outlines` tree when given, an `/Info` title, a correct xref; `noText` makes pages with only a drawn rectangle.

- [ ] **Step 1: Write `tests/pdf-chapters.test.mjs`**: `joins lines and hyphens` (`[{str: "exam-", hasEOL: true}, {str: "ple text"}]` → `"example text"`); `outline chapters` (8 pages, outline `[{title: "One", pageIndex: 0}, {title: "Two", pageIndex: 3}]` → 2 chapters, texts of pages 0-2 and 3-7); `out-of-order outline` (sorted); `repeated page keeps the first title`; `front pages join the first chapter`; `no outline → 10-page chapters` (25 pages → titles `Pages 1–10`, `Pages 11–20`, `Pages 21–25`); `empty chapters dropped`; and in `tests/pdf-error.test.mjs`: `mapPdfError({name: "PasswordException"}).code === "drm"`, `mapPdfError({name: "InvalidPDFException"}).code === "pdf-damaged"`, `mapPdfError(new Error("x")) === null`.
- [ ] **Step 2: Run** → FAIL; implement `pdf-chapters.js` → PASS.
- [ ] **Step 3: Vendor pdf.js** and write `tests/vendor.test.mjs`: the hashes in `VERSION.txt` match the files; `site/licenses/pdfjs-Apache-2.0.txt` exists and notices.html links it (the notices test already requires every licence file to be linked).
- [ ] **Step 4: Write `tests/browser/stage-5-pdf.mjs`** (array `pdfChecks`): `a text PDF becomes a book` (a `makePdf` of 12 pages with a 2-item outline → book view with 2 chapters, state `choosing`, title from `/Info`); `a PDF without text gets the message` (`noText` → `#book-status` text `This PDF has no text that the site can read.`); `a damaged PDF gets the message` (the first 200 bytes of a valid PDF). Run `npm run check -- --only stage-5` → FAIL.
- [ ] **Step 5: Implement** `pdf.js`, the importer branch, the messages and the HTML text; notices.html gets an h2 `pdf.js (PDF books)` with `h3 "pdf.js 6.5.438"`, the licence link, the copyright line from the zip's LICENSE header and the release URL. Update `tests/import.test.mjs` and `tests/messages.test.mjs` where they assert the old PDF message.
- [ ] **Step 6: Run** `npm test` and `npm run check -- --only stage-5` → pass.
- [ ] **Step 7: Commit:** `git commit -s -m "feat: PDF books with pdf.js 6.5.438"`

### Task 8: Look A on a computer, light and dark

**Files:**
- Modify: `site/css/app.css` (rewrite on custom properties), `site/index.html` (logo mark in `header.top`; shelf markup for covers), `site/js/ui/shelf-view.js` (`row()` uses covers), `site/js/ui/book-view.js` (head cover, Contents rows), `site/js/ui/player.js` (l.54 chapter title), `site/notices.html` and `site/privacy.html` (only if their markup needs a class for the new look)
- Create: `site/js/ui/cover.js`, `site/js/ui/roman.js`, `tests/cover.test.mjs`, `tests/contrast.test.mjs`, `tests/browser/stage-5-look.mjs`
- Reference: `docs/specs/2026-12-14-stage-5-mockup/look-a-computer.html` (read as text; arrangement and values, not pixels)

**Interfaces:**
- Produces: `roman(n: number) -> string` (`roman(1) === "I"`, `roman(4) === "IV"`, `roman(14) === "XIV"`, `roman(1990) === "MCMXC"`, `n < 1 || n >= 4000 || !Number.isInteger(n)` → `String(n)`). `CLOTHS: { cloth, ink, rule }[]` (6 entries; first `{cloth: "#6E2F2A", ink: "#EFDDB2", rule: "#C9B27E"}`, second `{cloth: "#2E4756", ink: "#E6E1D3", rule: "#9FB0BA"}`; the other four are the builder's, each with ink/cloth contrast ≥ 4.5:1); `clothFor(title: string) -> { cloth, ink, rule }` (FNV-1a 32-bit of the title, modulo `CLOTHS.length`); `coverElement({ title, author, imageUrl, size: "shelf" | "book" }) -> HTMLElement` (`img` when `imageUrl`, else `div.cloth-cover` with the title in spaced capitals, a rule, the author; inline custom properties `--cloth`, `--cloth-ink`, `--cloth-rule`).
- Chapter rows: `span.chapter-title` text `<roman(n)> · <title>`, then `span.leader` (dotted), then the length or state, then `button.chapter-play` (round, `aria-label="Play chapter <n>"`). The player title becomes `<roman(n)> · <chapter title>`. Update `PLAYER_TITLE` and chapter-title asserts in tests/browser.
- Tokens on `:root` (light) and `@media (prefers-color-scheme: dark)`, values from spec 5.1: `--bg #F5EFE4/#1C1917`, `--panel #FFFCF6/#26211D`, `--text #2A2420/#EFE6D8`, `--muted #6B6158/#B0A495`, `--line #E4D9C8/#3E3630`, `--accent #2F5D50/#8CC4B2`, `--accent-hover #1E3F36/#A6D3C4`, `--on-accent #FFFFFF/#10241E`, `--ok #2F6B45/#8FCB9F`, `--error #9A3B2E/#E8917F`, `--disabled-bg #CFC4B2/#4A423B`, `--disabled-text #4E463F/#CFC4B2`, `--leader #B9AC98/#5A5047`, `--serif "Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif`. Pills: radius 20-22 px; every control ≥ 44 px high; the player play button a 52 px circle; `:focus-visible` 2 px accent outline, 2 px offset; `@media (prefers-reduced-motion: reduce)` turns off any transition.

- [ ] **Step 1: Write the failing unit tests:** cover.test.mjs (`roman` cases above; `clothFor` is the same for the same title and differs for at least 4 of 10 sample titles; every `CLOTHS` ink/cloth pair ≥ 4.5:1); contrast.test.mjs (reads app.css, takes the light `:root` values and the dark block values, asserts ≥ 4.5:1 for text/bg, text/panel, muted/bg, muted/panel, accent/panel, on-accent/accent, ok/panel, error/panel, disabled-text/disabled-bg in both).
- [ ] **Step 2: Run** `node --test tests/cover.test.mjs tests/contrast.test.mjs` → FAIL.
- [ ] **Step 3: Write `tests/browser/stage-5-look.mjs`** (array `lookChecks`): `light tokens` (computed `body` background `rgb(245, 239, 228)`); `dark tokens` (`page.send("Emulation.setEmulatedMedia", {features: [{name: "prefers-color-scheme", value: "dark"}]})` → `rgb(28, 25, 23)`); `serif titles` (`#book-title` font-family contains `Iowan Old Style`); `44 px controls` (every visible `button, select, .voice-chip, #keep-screen` on the books pane, the voice pane and the player has height ≥ 44); `contents rows` (a ready chapter row has `.leader` and its title matches `/^[IVXLCDM]+ · /`); `generated cover` (a book without a cover image shows `.cloth-cover` on the shelf and in the book view); `no other host` (all `performance` resource entries are on the site's host); screenshots `look-light-1280.png` and `look-dark-1280.png` at 1280×900 via `Emulation.setDeviceMetricsOverride`.
- [ ] **Step 4: Implement** the CSS, the logo mark (inline SVG wave bars beside an italic serif `wasmvoice`), covers, Contents and player changes. Run the unit tests and `npm run check -- --only stage-5` → pass; then `npm run check` (all files) → pass after the selector and title updates.
- [ ] **Step 5: Look at the two screenshots** next to the mockup file and fix what differs in arrangement.
- [ ] **Step 6: Commit:** `git commit -s -m "feat: the Bookshelf look on a computer, light and dark"`

### Task 9: Look A on a phone

**Files:**
- Modify: `site/css/app.css` (the `max-width: 720px` query becomes `max-width: 640px`), `site/index.html` (`button#add-book`, `button#player-open`, `div.player-mini-progress`, `footer#page-foot`), `site/js/ui/player.js` (progress custom property, sheet toggle), `site/js/app.js` (`showTool` sets `body.tool-books|tool-text`; the voice pane sets `body.pane-open`), `site/js/ui/books-tool.js` (`#add-book` clicks `#book-file`)
- Create: `tests/browser/stage-5-phone.mjs`
- Reference: `docs/specs/2026-12-14-stage-5-mockup/look-a-phone.html`

**Interfaces:**
- Layout is chosen by width (CSS), not by `deviceClass()`; the background pause stays on `deviceClass()`.
- At ≤ 640 px: `#books-list` is one row of covers that scrolls sideways, ending with `button#add-book` (`+ Add a book`); the drop zone hides. `#player` is a dark mini player fixed at the bottom (`--mini-bg #2A2420`, progress `--mini-progress #9CC7B8`): play/pause, title, chapter, a thin progress line (`style.setProperty("--progress", fraction)` from `timeupdate`); `button#player-open` toggles `#player.open`, which shows the full controls as a sheet. `body.pane-open` hides the player. `footer#page-foot` shows Manage (`button#manage-phone`, same handler as `#manage`), Notices and Privacy; the shelf's own storage line and links hide. With `body.tool-text`, the narrations list (`#shelf-heading`, `#shelf-list`) shows below the text tool (grid area order), and the books row hides.

- [ ] **Step 1: Write `tests/browser/stage-5-phone.mjs`** (array `phoneChecks`), each under `Emulation.setDeviceMetricsOverride({width: 390, height: 844, deviceScaleFactor: 3, mobile: true})`: `cover row` (`#books-list` computed `flex-direction` `row`, `overflow-x` `auto`, `#add-book` visible and clicking it opens the file input — check via a `click` listener flag on `#book-file`); `mini player` (`#player` computed `position` `fixed`, height ≤ 72 px; click `#player-open` → `#speed` visible; again → hidden); `pane hides the player` (open the voice pane → `#player` not visible); `footer` (`#page-foot` visible with `#manage-phone`, links to `/notices.html` and `/privacy.html`); `narrations under the text box` (Text tab → `#shelf-list` top > `#text` bottom; `#books-list` hidden); `44 px controls` at 390 px; screenshots `look-light-390.png`, `look-dark-390.png`. At 1280 px the phone-only elements are hidden.
- [ ] **Step 2: Run** `npm run check -- --only stage-5` → FAIL.
- [ ] **Step 3: Implement**; run → pass; `npm run check` → pass.
- [ ] **Step 4: Look at the screenshots** next to the phone mockup; fix what differs in arrangement.
- [ ] **Step 5: Commit:** `git commit -s -m "feat: the Bookshelf look on a phone"`

### Task 10: Engine failures and the background check (hardening, engine area)

**Files:** from `.superpowers/sdd/plan-5-hardening-backlog.md`, area `engine` and items S1, S2, S3, S4; plus `site/audio/encoder-worker.js:60` (same pattern as S2); create `tests/browser/background.check.mjs`.

**Interfaces:**
- `messageOf(error: unknown) -> string` in `site/js/engine/run-controller.js` (Error → `message`; an object with a string `message` → it; an `Event` → its `type` and `message` if any; another object → `JSON.stringify` cut to 200 characters; else `String`), used by engine-worker.js and encoder-worker.js (if the classic worker cannot import it, copy the function with a one-line comment that names the original).
- `new EngineRunError(message, status, logTail, started = true)`; engine-client.js passes `started = false` when the worker sent no message of any kind before it failed. A run that fails with `started === false` is an environment failure: `convertBook` does not mark the chapter failed; it throws `EngineStartError extends Error` (new class in run-controller.js, `name = "EngineStartError"`, message `the voice engine could not start`), so the queue pauses the book once and messages.js shows `The voice engine could not start. Reload the page, then press Continue.`
- `ShelfChapter.error?: string` — the engine message and the last log line, saved with `state: "failed"`; `console.error` prints the message and the log tail. The failed chapter's `button.chapter-retry` gets `title` = that text.

- [ ] **Step 1: Failing unit tests:** `messageOf` cases; convert-book.test.mjs `an engine that never starts pauses the book once` (fakeRunEngine rejects with `EngineRunError(…, started: false)` → `convertBook` rejects with `EngineStartError`; no chapter is `failed`); `a failed chapter keeps the reason` (started: true → chapter `failed` with `error` containing the message).
- [ ] **Step 2: Run** → FAIL; implement → PASS; `npm test` → pass.
- [ ] **Step 3: `tests/browser/background.check.mjs`** (from the scratch script `background2.mjs` of the session: minimize the window with `Browser.getWindowForTarget` + `Browser.setWindowBounds {windowState: "minimized"}`): a converting `shortBook` keeps converting while `document.visibilityState === "hidden"` and reaches `ready`. Run `npm run check -- --only background` → pass.
- [ ] **Step 4: The rest of the engine area** of the backlog: for each line, a failing test where it can be tested, then the fix. A line that needs more than an M-size change or a design choice goes to the report as `not fixed: <id> — <why>`.
- [ ] **Step 5: Measure, no change unless it pays:** run the 60-run engine check with `PTHREAD_POOL_SIZE` and `--threads` at 2 and at 4 in a scratch build (take build slot `build-1` in `~/Desktop/golem/tmp/team/locks` first); record speed and whether run 60 still passes. Change the build only when it is ≥ 1.5x faster and the 60-run check passes; else record the numbers in the report.
- [ ] **Step 6: Commit:** `git commit -s -m "fix: keep the engine's reason for a failed chapter, and stop once when it cannot start"`

### Task 11: Hardening — jobs and audio

**Files:** the lines of areas `jobs` and `audio` in the backlog (S1 and S3 are done in Task 10).

- [ ] **Step 1:** Work the lines in order, [USER] lines first: for each, write the failing test (unit test with the existing helpers in `tests/helpers/`, or a browser check in `tests/browser/stage-5-harden.mjs`, array `hardenChecks`), run it RED, fix, run it GREEN. P2-F8 (one-click retry for a failed book): add `button#book-retry-all` `Try again on all failed chapters` shown when the book is `failed`; it sets every failed chapter to `waiting` and calls `enqueueBook` once.
- [ ] **Step 2:** A line that needs more than an M-size change or a design choice goes to the report as `not fixed: <id> — <why>`.
- [ ] **Step 3:** `npm test` and `npm run check -- --only stage-2` → pass.
- [ ] **Step 4: Commit:** one commit per area: `git commit -s -m "fix: <area> hardening"`

### Task 12: Hardening — model store

Same steps as Task 11 for area `model-store`. P1-M7 (zero-byte JSON after a crash): `readJson` treats a zero-byte or unparsable marker as absent and the caller starts the file again. P1-T7-R3 (2x quota and copying for big models) and P2-F6 (every drawing reads every file): fix only when the change stays M-size; else `not fixed` with the measured numbers. Commit `git commit -s -m "fix: model store hardening"`.

### Task 13: Hardening — voices, catalogue, book import

Same steps as Task 11 for areas `voices`, `catalogue`, `books-import`. P3-F5 (CJK speed): one per-language characters-a-second rate in one module, used by every place that has `16` today (time, space, run size; the backlog line names them): `default: 16`, and for `ja`, `zh`, `ko` the rate measured from the Supertonic ready clips of Task 4 (characters of `SAMPLES[lang]` divided by the clip's seconds, rounded down to one decimal), with a unit test that pins the three numbers. P3-F8: Listen in an OmniVoice-only language uses `sampleFor(language)` and, when no sentence exists for it, the pane says `No sample sentence for this language. Hear it read from your book instead.` Commit per area.

### Task 14: Hardening — interface and player

Same steps as Task 11 for areas `ui` and `player`, on top of the look A markup. P2-D11: list redraws keep the focused element (by `data-id`), Manage lists get `aria-label`s. P3-T5-M5: the intro is a modal `<dialog>` (`showModal()`). P2-T10-M2: an `error` listener on `#audio` shows `The chapter could not be read. Try again.` in the player title line. Commit per area.

### Task 15: Hardening — tools, build, deploy, docs

**Files:** areas `tools-serve`, `build`, `deploy`, `docs` of the backlog, plus S5 and S6.

- [ ] **Step 1:** S5: every `curl` in `deploy/smoke.sh` and in `docs/try/*.md` gets `--max-time 60` (engine files `--max-time 300`); a test in `tests/deploy.test.mjs` asserts each `curl` line in smoke.sh has `--max-time`.
- [ ] **Step 2:** S6: F7 (version pins typed twice): one source for each pin and a test that `notices.html` and `stage-site.mjs` agree with it; F8 and P4b-R14 as their backlog lines say.
- [ ] **Step 3:** The other lines as in Task 11. The Paris edge: measure from this Mac `curl -s -o /dev/null --max-time 60 -w "%{speed_download} %{time_total}\n"` for `/catalogue.json` and one engine file of the test site, three times, with the `cf-ray` colo; record the numbers in the report; no code change.
- [ ] **Step 4:** `npm test` → pass. Commit per area.

### Task 16: Hardening — test gaps

Area `tests` of the backlog (29 lines): add each missing test; a test that finds a real defect gets the fix in the same commit. Lines marked "(not re-read)" are checked first and dropped with a one-line reason when the code already covers them. `npm test` and `npm run check` → pass. Commit `git commit -s -m "test: close the test gaps of plans 1 to 4b"`.

### Task 17: The spec notes, the try guide, the README

**Files:** `docs/specs/2026-12-12-wasmvoice-v1-design.md`, `docs/try/stage-5.md` (new), `README.md`

- [ ] **Step 1:** Dated notes `**(2026-12-14, stage 5 design)**` in the v1 spec at 6.6 (a new book waits in "choosing" until Start), 6.8 (the state), 6.10 (ready samples, OmniVoice and described voices on the device, "Hear it read from your book"), 6.11 (look A, phone layout, the bar, the wake-lock switch), and at the PDF line of 6.5 (pdf.js 6.5.438 vendored, 10 pages a chapter without an outline).
- [ ] **Step 2:** `docs/try/stage-5.md`: the owner's ONE hand test, in numbered steps with what to see: the stage 1-4 guides (link them), then choose-before-start with samples, Hear it read from your book, Start, two books in one drop, a PDF, light and dark, the phone (his phone, the test site), the wake-lock switch, the M4B in Apple Books, his own EPUB. No book text in the file.
- [ ] **Step 3:** README: `node tools/make-clips.mjs` (when and how), and the PDF line.
- [ ] **Step 4:** `npm test` → pass. Commit `git commit -s -m "docs: stage 5 notes and the hand test guide"`.

### Task 18: Full checks, the test deploy, the hand test

- [ ] **Step 1:** `npm test` → all pass. `npm run check` → all pass (record the counts). `npm run check -- --epub "<the owner's EPUB path>"` → pass (local only; no book text goes anywhere). `node deploy/stage-site.mjs test && node deploy/scan.mjs --require-env` → no finding; the staged size is printed.
- [ ] **Step 2: STOP and ask the owner** for the test deploy (the auto-mode rule needs his yes for each deploy). With his yes: `deploy/wr.sh deploy test`, then `perl -e 'alarm shift; exec @ARGV' 900 deploy/smoke.sh https://test.wasmvoice.com` and `perl -e 'alarm shift; exec @ARGV' 600 node deploy/smoke-page.mjs https://test.wasmvoice.com` → pass.
- [ ] **Step 3:** Tell the owner the test site is ready and point him to `docs/try/stage-5.md`. The live wasmvoice.com waits for his word.
