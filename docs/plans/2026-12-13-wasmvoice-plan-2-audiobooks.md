# wasmvoice Plan 2: Audiobooks. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person drops an EPUB or TXT file on the shelf and gets an audiobook with chapters. Each chapter plays as soon as it is ready, a reload loses at most one engine run of work, and the whole book downloads as one M4B with chapter marks, title, author and cover. Automated Chrome checks prove each step.

**Architecture:** Same split as plan 1: all logic that can run without a browser is in pure modules with Node tests; the browser shells are thin. New pure parts: the book readers (TXT, ZIP, XML, EPUB), the book shelf, audio segments and the M4B writer, the book converter, and the job queue. Audio is encoded as it arrives, one AAC segment for each engine run, in the encoder worker; a ready chapter is one M4A, and the M4B is assembled from the chapter files without a second encoding. A runner drives the installed Google Chrome over the Chrome DevTools Protocol (CDP) to check the real page.

**Tech Stack:** JavaScript ES modules with JSDoc types, HTML, CSS. Node 26 built-ins (`node --test`, `node:zlib`, `node:child_process`, the global `WebSocket` and `fetch`). Browser: `DecompressionStream("deflate-raw")`, OPFS, Web Locks, Media Session, `<audio>`. Our FFmpeg AAC encoder in wasm (plan 1, Task 7b). macOS `afinfo`, `afconvert` and `swift` (AVFoundation) in tests.

**Spec:** `docs/specs/2026-12-12-wasmvoice-v1-design.md`. Stage 2 is section 8: "TXT, then EPUB, the shelf, jobs with checkpoints, the player, the M4B file." The binding sections are 6.1, 6.5 to 6.9 and 6.11, and acceptance items 3, 4, 5, 6 (TXT), 7 (the EPUB language) and 10 of section 7. Read the spec before you start a task.

**Scope and order:** This plan builds on branch `build/plan-2` (from `build/plan-1` head `998cb24`). There is no stop for the owner in this plan: after Task 13 the build goes on to stage 3. `docs/try/stage-2.md` (Task 13) joins the one combined hand test at the end of stage 5.

## Global Constraints

- No npm download and no other new tool or library before the owner says yes; each one is named to him first. This plan needs none: EPUB is `DecompressionStream("deflate-raw")` plus our own ZIP and XML readers; the M4B is our own MP4 writer; the player is `<audio>` plus the Media Session API; the browser checks drive the installed Chrome with Node built-ins.
- Browser checks: the installed Google Chrome 158 (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`), driven over CDP by a script that uses Node 26 built-ins only (`child_process`, the global `WebSocket`, `fetch`, `fs`). Headless, or a headed window placed off-screen when headless has no WebGPU. Always a fresh temporary `--user-data-dir`, deleted afterwards; never the owner's Chrome profile. No Playwright, no Puppeteer, no npm.
- Port 8590 is the owner's running site server. Never start, stop or use a server on 8590. The browser runner serves the site on a free port of its own.
- Tests: Node 26 built-ins only. Fixtures (EPUB, ZIP, TXT, images) are built inside the tests; nothing is downloaded. macOS tools in tests: `afinfo`, `afconvert`, `swift`; a test that needs one skips when it is missing.
- Unit tests: `node --test "tests/**/*.test.mjs"` (ruling R16). Browser checks: `node tools/browser/run.mjs`, files `tests/browser/*.check.mjs`; the unit glob never runs them.
- Plain JavaScript modules, JSDoc types, no framework, no bundler. The interface is English. Page text is plain: short sentences, plain words, like the stage 1 messages in `site/js/ui/text-tool.js`.
- Nothing leaves the device: no request to any host other than the site itself and `huggingface.co`.
- The page never does heavy work (spec 6.1): the engine runs in the engine worker; AAC encoding, chapter joins and the M4B assembly run in the encoder worker.
- One engine at a time, also across tabs: every engine job runs inside the Web Lock `wasmvoice-convert`. Books convert one after the other in the order they were added; short jobs (text narrations) go first at the next run boundary (spec 6.6).
- A run is at most 20 chunks or approximately 30 seconds of work (`planRuns`). A checkpoint is saved after every run, so an interruption loses at most one run (spec: at most two minutes).
- AAC is mono, 64000 bit/s for 44100 Hz voices and 48000 bit/s for 24000 Hz voices, made by our FFmpeg encoder. Every M4A and the M4B carry the edit list and the `iTunSMPB` tag (plan 1, Task 8 ruling). Books store no WAV (spec 6.7); text narrations keep `audio.wav` (ruling R8).
- Storage: OPFS through the Storage interface of `site/js/store/model-store.js`, with `flush` (ruling R3). Space checks before a model download count twice the model size (rulings R19, R22).
- The one model of stage 2 is Supertonic 3 (`supertonic-3-f16`), the stage 1 default; the job code takes any catalogue entry (`entryFor(modelId)`), so stage 3 only changes the choice.
- Git: commit with `git commit -s`, no other trailer, no `#123` references in messages. Stage files by name; never `git add -A` or `git add .`. Never push, publish or deploy.
- Work only in `~/Desktop/wasmvoice`. Never run a command in `~/Desktop/wasmCloud`. Never type `gl` (on this Mac it is an alias for `git pull`).
- This plan rebuilds neither the engine nor the AAC encoder. If a task finds that it needs a rebuild, it stops and reports; a rebuild takes the shared build slot `~/Desktop/golem/tmp/team/locks/build-1` first.
- First make it work from end to end. Edge-case hardening goes to stage 5, unless it breaks a function this plan names.

## Review Focus

These five conditions are the most probable to hurt a person who makes an audiobook, and no spec line tests them directly. Each has a test in the task that owns the code.

1. A crash or reload between the save of a segment and its checkpoint, or during a chapter's join. Expected: Continue makes at most that run again; the chapter has no doubled and no missing part. (Task 8: "a segment saved without its checkpoint is made again", "a chapter whose runs are done but has no file is joined")
2. Two parts of the page change one book at the same time: the converter's checkpoint, the player's position, a Pause click. Expected: no change is lost. (Task 5: "two updates at the same time keep both changes")
3. EPUB files from shops and libraries: DRM, a table of contents that points inside a file, a nested table of contents, none at all, `../` and `%20` in paths, HTML entities, page-number and note markers. Expected: chapters match the table of contents, DRM gets a plain message, nothing crashes. (Task 4 tests; Task 11's `--epub` check runs the owner's own EPUB file)
4. A book in a language the voice cannot speak, or a book with no text the site can read. Expected: one plain message, and no conversion starts. (Tasks 4, 8 and 11)
5. A very long book: more than 255 chapters, or audio near the 4 GiB limit of 32-bit MP4 offsets. Expected: the chapter track holds every chapter (the Nero list keeps the first 255), and a book that is too large gets a message instead of a broken file. (Task 7)

**Deferred findings from plan 1, folded into this plan:**

- M4 (a failed download leaves a failed narration): Task 9. `narrate` gets the model before it makes the shelf item. Test "a failed model download leaves no item".
- M5 (the WAV is built on the page one sample at a time): Task 9. `encodeWav` copies the samples in one block; `narrate` frees its parts after the join. Test "encodeWav writes the same bytes as a per-sample writer".
- MP4 writer (Task 8 minors): Task 7. A file of 4 GiB or more and an empty frame list are refused; the `iTunSMPB` remainder is never below 0; the title test reads the `©nam` data box; stts and stsc get tests.
- Encoder worker (Task 9 minors): Task 6. A `postMessage` that throws ends the worker and rejects; a PCM view that does not own its whole buffer is copied before the transfer; `encodeM4a` takes a `signal`, so Cancel ends the worker.
- Shelf (Task 10 minors): Task 5. `list` skips an item whose `meta.json` cannot be read; same-millisecond items have a fixed order; names with `..` or a leading `/` are refused; the title cut keeps surrogate pairs; tests for a missing file, an unknown id, and that remove leaves the other items.
- Text tool (Task 11 minors): Task 8 gives the model store's progress for all files of a model; Task 9 adds the test that the signal reaches the model store and the engine, and frees the parts; Task 12 checks the text before the lock and the space check, and marks a narration that a closed tab left "converting" as failed.

**Deferred findings that stay deferred:**

- Test hygiene of plan 1 (console output in `mp4.test.mjs`, the duplicated real-file setup, `indexOf(0x05)` in the esds test, `splitAdts` tested only through other tests, the near-tautological encoder tests): stage 5. They change no behaviour.
- Cancel during the two `saveFile` writes of a narration is ignored: stage 5. The window is about 100 ms.
- Remove from a second tab of an item that the first tab converts, and shelves of two tabs that do not see each other's changes: stage 5. Two tabs on one site are outside the spec's acceptance; the Web Lock keeps one engine.
- `probeFeatures` that rejects shows "could not start": stage 5. Stage 2 does not change that code.
- Lab object URLs are never revoked: the lab is a stage 0 tool.
- M6 (no mono guard before `encodeM4a`) stays in stage 3 by ruling; the book path refuses non-mono audio in Task 6's segment encoder anyway. M7 (a zero-byte JSON file) stays in stage 5 by ruling; Task 5's `list` guard keeps the page starting when a `meta.json` is damaged.

## File Structure

```
tools/browser/cdp.mjs  run.mjs  audio-check.mjs      Task 1   CDP client, check runner, audio facts
tests/browser/stage-1.check.mjs                      Task 1   docs/try/stage-1.md Part A as checks
tests/browser/stage-2.check.mjs                      Tasks 6, 7, 10-13
tests/helpers/zip.mjs  epub.mjs  read-chapters.swift Tasks 3, 4, 7
site/js/books/book.js  txt.js                        Task 2   Book type, BookError, TXT reader
site/js/books/zip.js  xml.js                         Task 3
site/js/books/epub.js  import.js                     Task 4
site/js/store/shelf.js                               Task 5   books, chapters, job state
site/js/audio/segment.js  segment-encode.js          Task 6   one AAC segment for each run, chapter join
site/js/audio/encoder-worker.js  encoder-client.js   Tasks 6, 7  typed messages
site/js/audio/mp4.js  mp4-read.js  m4b.js            Task 7
site/js/jobs/convert-book.js                         Task 8
site/js/jobs/queue.js                                Task 9
site/js/player/playback.js  site/js/ui/player.js     Task 10
site/js/jobs/add-book.js  site/js/ui/book-view.js  site/js/ui/messages.js   Task 11
site/js/ui/manage-view.js                            Task 13
docs/try/stage-2.md                                  Task 13
```

A book on the shelf (OPFS):

```
shelf/<id>/meta.json                ShelfItem of kind "book"; its chapters hold the job state
shelf/<id>/book.json                { chapters: [{ title, text }] }
shelf/<id>/cover.jpg | cover.png
shelf/<id>/parts/<ccc>/<ssss>.bin   segments of a chapter in work (removed when the chapter is ready)
shelf/<id>/chapter-<ccc>.m4a        one file for each ready chapter; ccc = 001, 002, ...
```

---

### Task 1: Browser check runner

**Files:**
- Create: `tools/browser/cdp.mjs`, `tools/browser/run.mjs`, `tools/browser/audio-check.mjs`, `tests/browser/stage-1.check.mjs`, `tests/browser-runner.test.mjs`, `tests/audio-check.test.mjs`
- Modify: `.gitignore` (add `.browser-report/`), `package.json` (add the script `"check": "node tools/browser/run.mjs"`)

**Interfaces:**
- Consumes: `createServer({ root, mirrorDir })` from `tools/serve.mjs`; `parseWav` from `site/js/audio/wav.js`; `pcmToM4a` and `createAacEncoder` (test only).
- Produces, from `tools/browser/cdp.mjs`:
  - `CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`
  - `parseDevToolsActivePort(text: string) -> { port: number, path: string }` (line 1 is the port, line 2 the browser WebSocket path)
  - `chromeArgs({ headless: boolean, profileDir: string }) -> string[]`: `--headless=new` (headless) or `--window-position=-2400,0` and `--window-size=1280,900` (headed), and always `--user-data-dir=<profileDir>`, `--remote-debugging-port=0`, `--no-first-run`, `--no-default-browser-check`, `--mute-audio`, `--autoplay-policy=no-user-gesture-required`, `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`, then `about:blank`.
  - `launchChrome({ headless: boolean }) -> Promise<Browser>`: makes the profile with `mkdtemp(join(tmpdir(), "wasmvoice-chrome-"))`, starts Chrome, waits for `<profile>/DevToolsActivePort`, connects one `WebSocket` to the browser.
  - `connectPhone({ sitePort: number }) -> Promise<Browser>`: runs `~/Library/Android/sdk/platform-tools/adb reverse tcp:<sitePort> tcp:<sitePort>` and `adb forward tcp:0 localabstract:chrome_devtools_remote`, reads the browser endpoint from `http://127.0.0.1:<forwarded>/json/version`. It starts and closes nothing on the phone.
  - `Browser`: `{ mode: "headless" | "headed-offscreen" | "phone", version: string, newPage() -> Promise<Page>, send(method, params?), on(event, handler), close() -> Promise<void> }`. `close` ends Chrome and deletes the profile folder. Pages are attached with `Target.attachToTarget({ flatten: true })` and addressed by `sessionId` on the one WebSocket.
  - `Page`:
    ```
    send(method, params?) -> Promise<any>          on(event, handler)
    goto(url) / reload() -> Promise<void>          wait for Page.loadEventFired
    eval(expression) -> Promise<any>               Runtime.evaluate { awaitPromise: true, returnByValue: true }; throws with the exception text
    waitFor(expression, { timeout = 60000, interval = 200, what }) -> Promise<any>   until truthy; the timeout error names `what`
    click(selector)                                scrollIntoView, then a trusted mouse click (Input.dispatchMouseEvent) at its centre; throws when missing, disabled or of zero size
    fill(selector, value) / choose(selector, value)   sets the value, fires "input" and "change"
    text(selector) -> Promise<string>              trimmed textContent, "" when missing
    setFiles(selector, paths)                      DOM.setFileInputFiles (Chrome fires "change")
    download(action, { timeout = 120000 }) -> Promise<{ path: string, name: string }>   Browser.downloadWillBegin / downloadProgress
    screenshot(path)                               Page.captureScreenshot
    visibleText() -> Promise<string>               document.body.innerText
    console: string[]                              Runtime.consoleAPICalled (error), Runtime.exceptionThrown, Log.entryAdded (error)
    dialogs: string[]                              each JavaScript dialog is accepted and its message recorded
    ```
- Produces, from `tools/browser/audio-check.mjs`: `SILENCE_RMS = 100` and `audioFacts(path) -> Promise<{ format: string, sampleRate: number, channels: number, seconds: number, rms: number }>`: `format`, `sampleRate` and `channels` from the `Data format` line of `afinfo`; `seconds` and `rms` (16-bit scale, all samples) from `afconvert -f WAVE -d LEI16` into a temporary file, read with `parseWav`.
- Produces, from `tools/browser/run.mjs`: `parseRunArgs(argv: string[]) -> { only: string | null, realDownload: boolean, headed: boolean, phone: boolean, epub: string | null }` and `matchesOnly(file: string, checkName: string, only: string | null) -> boolean` (`only` matches the file stem, for example `stage-2`, or a part of a check name).
- **Check file format** (every later task uses it): a `tests/browser/<stem>.check.mjs` exports `checks: { name: string, needs?: "real-download" | "phone" | "epub", phone?: boolean, run: (ctx) => Promise<void> }[]`. `ctx = { page, browser, site, options, tmp, assert, audioFacts, log }`: `site` is the base URL ending in `/`, `options` is `parseRunArgs`'s result, `tmp` a temporary folder for this file, `assert` is `node:assert/strict`. A check finds its own items by title and compares counts before and after; it never assumes an empty shelf.

- [ ] **Step 1: Write the failing unit tests**

```js
// tests/browser-runner.test.mjs
test("the DevToolsActivePort file gives the port and the path", () =>
  assert.deepEqual(parseDevToolsActivePort("53211\n/devtools/browser/abc-123\n"), { port: 53211, path: "/devtools/browser/abc-123" }));
test("Chrome always gets a throwaway profile and no fixed port", () => {
  const args = chromeArgs({ headless: true, profileDir: "/tmp/wasmvoice-chrome-x" });
  assert.ok(args.includes("--user-data-dir=/tmp/wasmvoice-chrome-x"));
  assert.ok(args.includes("--remote-debugging-port=0"));
  assert.ok(args.includes("--headless=new"));
  assert.ok(!args.some((a) => a.includes("Library/Application Support/Google/Chrome")));
});
test("a headed window is placed off-screen", () =>
  assert.ok(chromeArgs({ headless: false, profileDir: "/p" }).includes("--window-position=-2400,0")));
test("the run options", () => {
  assert.deepEqual(parseRunArgs(["--only", "stage-2", "--real-download", "--epub", "/b.epub"]),
    { only: "stage-2", realDownload: true, headed: false, phone: false, epub: "/b.epub" });
  assert.deepEqual(parseRunArgs([]), { only: null, realDownload: false, headed: false, phone: false, epub: null });
});
test("--only matches a file stem or a part of a check name", () => {
  assert.equal(matchesOnly("stage-2.check.mjs", "Pause and Continue", "stage-2"), true);
  assert.equal(matchesOnly("stage-1.check.mjs", "make the audio", "stage-2"), false);
  assert.equal(matchesOnly("stage-1.check.mjs", "make the audio", "make the"), true);
  assert.equal(matchesOnly("stage-1.check.mjs", "x", null), true);
});

// tests/audio-check.test.mjs, each test { skip: !hasAfconvert }
test("audioFacts of an M4A tone", async () => {
  // 1 s of 440 Hz, amplitude 0.5, 24000 Hz, through pcmToM4a with the Node loadModule of plan 1 Task 7b
  const facts = await audioFacts(m4aPath);
  assert.match(facts.format, /aac/);
  assert.equal(facts.sampleRate, 24000);
  assert.equal(facts.channels, 1);
  assert.ok(Math.abs(facts.seconds - 1.0) < 0.01);
  assert.ok(facts.rms > SILENCE_RMS);
});
test("audioFacts of a silent WAV", async () => { /* 1 s of zeros at 44100: rms < SILENCE_RMS, seconds 1.0 */ });
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/browser-runner.test.mjs tests/audio-check.test.mjs`
Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement `cdp.mjs`, `audio-check.mjs` and `run.mjs`**

`run.mjs` (CLI `node tools/browser/run.mjs [--only <name>] [--real-download] [--headed] [--phone] [--epub <path>]`, main guarded like `tools/serve.mjs`) does this, in order:

1. Starts `createServer({ root: "site", mirrorDir })` in the same process on `127.0.0.1` port 0. `mirrorDir` is `~/Desktop/audiobook-spike/models`, or none with `--real-download`. It throws if the port is 8590.
2. **WebGPU first.** Launches headless (unless `--headed`), opens `<site>`, and evaluates `navigator.gpu.requestAdapter()`. When there is no adapter or no `shader-f16`, it closes that Chrome and tries headed off-screen. It prints `webgpu: adapter yes, shader-f16 yes (mode headless)` or the headed line. With neither, it prints `webgpu: no adapter in this Chrome` and exits with 1. Later files use the mode that worked.
3. For each `tests/browser/*.check.mjs` in name order, with checks that `matchesOnly` selects: a fresh Chrome (fresh profile) and one page. With the mirror it opens `<site>` and sets `localStorage["wasmvoice.mirror"] = "1"`; with `--real-download` it removes that key. It sets `Browser.setDownloadBehavior({ behavior: "allowAndName", downloadPath: <tmp>/downloads, eventsEnabled: true })`. Then it runs the checks in order.
   - A check with `needs` whose option is not given is `SKIP`, with the reason `needs --real-download`, `needs --phone` or `needs --epub`.
   - The first failure in a file stops that file; its later checks are `NOT RUN`. On a failure the runner saves `<report>/<stem>-<n>.png`, the visible text and `page.console` into the report.
4. With `--phone`, it uses `connectPhone` instead of `launchChrome`, the site URL `http://localhost:<port>/`, and only the checks with `phone: true`. This mode is not proven until the owner connects the phone. Without a phone, `adb` fails and the runner says `no phone: connect it with USB debugging on`.
5. It writes `.browser-report/<YYYYMMDD-HHMMSS>/report.json` (`{ chrome, mode, site, mirror, files: [{ file, checks: [{ name, status, ms, error?, screenshot?, text?, console? }] }] }`) and `summary.txt`. It prints the same summary lines: `PASS  stage-1 / make the audio  (14.2 s)`, `FAIL ...`, `SKIP ...  (needs --real-download)`, then `browser checks: N passed, M failed, K skipped`, then `report: .browser-report/<folder>/`. The exit code is 1 when a check failed.
6. It closes every Chrome (each profile is deleted) and the server, also after an error or Ctrl-C.

- [ ] **Step 4: Run the unit tests to see them pass**

Run: `node --test tests/browser-runner.test.mjs tests/audio-check.test.mjs`
Expected: PASS, 7 tests.

- [ ] **Step 5: Write `tests/browser/stage-1.check.mjs`**

These checks are `docs/try/stage-1.md` Part A, with the page's exact labels. `TEST_TEXT` is the guide's test text (the lab paragraph, three times, blank lines between). Selectors are from `site/index.html` and `site/lab/index.html`.

| # | name | what it does and asserts |
|---|---|---|
| 1 | `make the audio` (`phone: true`) | open `<site>`; `#language` is `en`, `#voice` is `M1`; fill `#text`, click `#make`; while waiting, record each `#status` text. Seen: `/^Getting the voice model: \d+ of 298 MB \(one time\)$/` and `/^Making the audio: \d+ of 3 parts$/`; final `The narration is ready.` (timeout 180 s). A new `#shelf-list .item` whose `.item-state` matches `/^ready · (\d+ s|\d+ min \d+ s) · English$/`; `#audio` plays (`paused === false`, `currentTime > 0` within 5 s). |
| 2 | `the M4A download` | `download(() => click("#download-m4a"))`: the name ends in `.m4a`; `audioFacts`: format `/aac/`, 44100 Hz, 1 channel, `|seconds - audio.duration| < 0.1`, `rms > SILENCE_RMS`. |
| 3 | `the WAV download` | `#download-wav`: name ends in `.wav`; `parseWav`: 44100 Hz, mono, `|seconds - audio.duration| < 0.05`; `audioFacts(...).rms > SILENCE_RMS`. |
| 4 | `the narration stays after a reload` (`phone: true`) | reload; the item is still there; click its `.item-title`; it plays; `#status` never shows `Getting the voice model`. |
| 5 | `French with voice F1` | choose `#language` `fr`; fill the guide's French sentence; choose `#voice` `F1`; click `#make`; `The narration is ready.`; the newest item's state ends with `· French`. |
| 6 | `an empty text` | fill `""`, click `#make`; `#status` is `Type or paste some text first.` and has the class `error`. |
| 7 | `Cancel stops the work` | fill `TEST_TEXT` repeated 25 times; click `#make`; wait for `/^Making the audio: \d+ of \d+ parts$/`; click `#cancel`; `#status` is `Stopped.`; `#make` is enabled; the item count is the same as before. |
| 8 | `Remove frees space` | read the MB number of `#storage`; click `.remove` in the row of the English narration; the row goes away and the MB number becomes smaller. |
| 9 | `the lab makes an M4A` | open `<site>lab/`; `#mirror` is checked; click the `#speak` button `Speak with Supertonic 3`; wait for `#status` `Speak with Supertonic 3 (Paragraph): done.`; click `#make-m4a`; wait for `Make an M4A: done.`; download the link `Download lab-test.m4a`; `audioFacts`: `/aac/`, 44100 Hz, `seconds > 1`, `rms > SILENCE_RMS`. |
| 10 | `resume a stopped download` (`needs: "real-download"`) | on the lab page untick `#mirror` and click `#remove` (wait for `Remove the stored models: done.`); on `<site>` fill `TEST_TEXT`, click `#make`; when the model line passes 150 MB, click `#cancel` (`Stopped.`); click `#make`; the first model line after it shows at least the MB number at the cancel minus 20; then `The narration is ready.` |

- [ ] **Step 6: Run the stage 1 checks**

Run: `node tools/browser/run.mjs --only stage-1`
Expected: the `webgpu:` line with `adapter yes, shader-f16 yes`, nine `PASS` lines, `SKIP  stage-1 / resume a stopped download  (needs --real-download)`, and `browser checks: 9 passed, 0 failed, 1 skipped`. Record the mode (headless or headed-offscreen) in the report to the controller.

If WebGPU is missing in both modes: stop and report. The rest of this plan assumes the checks run.

Then, if the network is up, run once: `node tools/browser/run.mjs --only "resume a stopped download" --real-download`. Expected: `browser checks: 1 passed`. It downloads 298 MB from Hugging Face. If it fails, report it; do not change the model store in this task.

- [ ] **Step 7: Commit**

```bash
git add tools/browser/cdp.mjs tools/browser/run.mjs tools/browser/audio-check.mjs tests/browser/stage-1.check.mjs tests/browser-runner.test.mjs tests/audio-check.test.mjs .gitignore package.json
git commit -s -m "feat: browser check runner"
```

---

### Task 2: TXT reader

**Files:**
- Create: `site/js/books/book.js`, `site/js/books/txt.js`
- Test: `tests/txt.test.mjs`

**Interfaces:**
- Produces, from `book.js`:
  - JSDoc `Book = { title: string, author: string, language: string | null, chapters: { title: string, text: string }[], cover: { type: "image/jpeg" | "image/png", bytes: Uint8Array } | null }`. `language` is a primary language subtag in lower case (`"fr"`), or null.
  - `class BookError extends Error`, `code`: `"type" | "pdf" | "zip" | "epub" | "drm" | "empty" | "language" | "space"`, `name` `"BookError"`.
  - `PART_CHARS = 20000`
  - `cleanChapters(chapters: { title, text }[]) -> { title, text }[]`: line ends become `\n`; text trimmed; chapters with empty text dropped; title whitespace collapsed; an empty title becomes `Chapter <n>` (n counted after the drop).
  - `splitIntoParts(text: string, maxChars = PART_CHARS) -> string[]`: each part at most `maxChars`, cut at the last blank line before the limit, else the last sentence end (`. `, `! `, `? `), else the last space, else at the limit.
- Produces, from `txt.js`: `parseTxt(bytes: Uint8Array, { fileName: string }) -> Book`.

Rules of `parseTxt` (the designer's calls for spec 6.5's "lines that look like chapter titles"):

1. Decode as UTF-8 (`TextDecoder` drops a byte order mark).
2. Project Gutenberg: when a line matches `/^\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK/i`, only the text after that line is used, up to a line that matches `/^\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/i`. The header lines `Title: ...` and `Author: ...` before START give the title and the author.
3. A **heading** is a paragraph (blank lines around it) of one line of at most 80 characters that matches `/^(chapter|part|book)\s+([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i` or `/^[IVXLC]+\.?(\s+\S.*)?$/`.
4. With at least two headings: each heading starts a chapter titled by the heading line; the heading stays the first paragraph of the chapter's text. Text before the first heading becomes a first chapter titled with the book title.
5. With fewer than two headings: the whole text is split with `splitIntoParts`; the chapters are `Part 1`, `Part 2`, ...; one part alone is titled with the book title.
6. Title: the Gutenberg `Title:`, else the file name without its extension. Author: the Gutenberg `Author:`, else `""`. `language: null` (the person selects it; stage 3 adds the browser's detector). `cover: null`. The result goes through `cleanChapters`.

- [ ] **Step 1: Write the failing tests**

```js
const txt = (s) => new TextEncoder().encode(s);
test("chapter lines make chapters", () => {
  const book = parseTxt(txt("Some words first.\n\nCHAPTER I\n\nIt was dark.\n\nChapter 2. The Sea\n\nWaves came."), { fileName: "sea.txt" });
  assert.deepEqual(book.chapters.map((c) => c.title), ["sea", "CHAPTER I", "Chapter 2. The Sea"]);
  assert.equal(book.chapters[1].text, "CHAPTER I\n\nIt was dark.");
});
test("roman numeral headings", () =>
  assert.deepEqual(parseTxt(txt("I.\n\nOne.\n\nII. The Machine\n\nTwo."), { fileName: "a.txt" }).chapters.map((c) => c.title), ["I.", "II. The Machine"]));
test("one heading alone does not split the book", () =>
  assert.equal(parseTxt(txt("Chapter 1\n\nText here."), { fileName: "a.txt" }).chapters.length, 1));
test("a line inside a paragraph is not a heading", () => { /* "Chapter 1 was long\nand slow.\n\nChapter 2\n\nB." gives 1 heading, 1 chapter */ });
test("without headings the book is cut into parts of at most 20000 characters at paragraph ends", () => {
  const paragraph = ("word ".repeat(199) + "end.");                 // 1000 characters
  const book = parseTxt(txt(Array(50).fill(paragraph).join("\n\n")), { fileName: "long.txt" });
  assert.deepEqual(book.chapters.map((c) => c.title), ["Part 1", "Part 2", "Part 3"]);
  for (const c of book.chapters) { assert.ok(c.text.length <= 20000); assert.ok(c.text.endsWith("end.")); }
  /* the words of all parts, joined, equal the words of the input */
});
test("the Project Gutenberg header and footer are left out", () => {
  // "Title: The Time Machine\nAuthor: H. G. Wells\n\n*** START OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***\n\nI.\n\nA.\n\nII.\n\nB.\n\n*** END OF THE PROJECT GUTENBERG EBOOK THE TIME MACHINE ***\n\nLicence text."
  assert.equal(book.title, "The Time Machine");
  assert.equal(book.author, "H. G. Wells");
  assert.ok(!book.chapters.some((c) => c.text.includes("Licence") || c.text.includes("***")));
});
test("a byte order mark and Windows line ends", () => { /* "\uFEFFChapter 1\r\n\r\nA.\r\n\r\nChapter 2\r\n\r\nB.": 2 chapters, no "\r", no "\uFEFF" */ });
test("an empty file gives no chapters", () => assert.deepEqual(parseTxt(txt(" \n\n "), { fileName: "e.txt" }).chapters, []));
test("cleanChapters drops chapters without text and numbers empty titles", () =>
  assert.deepEqual(cleanChapters([{ title: " ", text: "a" }, { title: "B", text: " \n" }, { title: "C\n x", text: "c" }]),
    [{ title: "Chapter 1", text: "a" }, { title: "C x", text: "c" }]));
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/txt.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement `book.js` and `txt.js`**

- [ ] **Step 4: Run to see them pass, then commit**

Run: `node --test tests/txt.test.mjs`. Expected: PASS, 9 tests.

```bash
git add site/js/books/book.js site/js/books/txt.js tests/txt.test.mjs
git commit -s -m "feat: TXT books with chapters"
```

---

### Task 3: ZIP and XML readers

**Files:**
- Create: `site/js/books/zip.js`, `site/js/books/xml.js`, `tests/helpers/zip.mjs`
- Test: `tests/zip.test.mjs`, `tests/xml.test.mjs`

**Interfaces:**
- Consumes: `BookError` (Task 2).
- Produces, from `zip.js`:
  - `readZip(bytes: Uint8Array) -> Map<string, ZipEntry>`, with `ZipEntry = { name: string, method: number, compressedSize: number, size: number, offset: number, encrypted: boolean }`. It reads the central directory: it finds the End of Central Directory record (`0x06054b50`) in the last 65557 bytes. Names are UTF-8. Sizes come from the central directory, so entries with a data descriptor work. No EOCD, or ZIP64 values (`0xFFFF` / `0xFFFFFFFF`): `BookError("zip")`.
  - `unzip(bytes: Uint8Array, entry: ZipEntry, { inflate = inflateRaw } = {}) -> Promise<Uint8Array>`: the data starts after the **local** header (`30 + local name length + local extra length`). Method 0 is a copy, method 8 is `inflate`, any other method is `BookError("zip")`; a result whose length is not `entry.size` is `BookError("zip")`.
  - `inflateRaw(data: Uint8Array) -> Promise<Uint8Array>`: `new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()`.
- Produces, from `xml.js` (our own reader, spec 11 designer's call; the same code runs in Node):
  - `parseXml(text: string) -> XmlElement`, `XmlElement = { name: string, attrs: Record<string, string>, children: (XmlElement | string)[] }`. Names keep their prefix (`dc:title`). It skips `<?...?>`, comments and `<!DOCTYPE ...>` (with an internal subset); CDATA becomes text. It decodes entities in text and attribute values: the five XML entities, `&#N;`, `&#xH;`, and `nbsp ensp emsp thinsp shy(→"") ndash mdash lsquo rsquo sbquo ldquo rdquo bdquo laquo raquo hellip middot bull copy reg trade deg times`. An unknown entity stays as written. It is lenient: a close tag closes up to the nearest open element of that name and is ignored when there is none; elements still open at the end are closed; an attribute without a value gets `""`. Only a text with no element at all throws `SyntaxError`.
  - `localName(name: string) -> string` (the part after `:`), `children(el, local) -> XmlElement[]` (direct children), `descendants(el, local) -> XmlElement[]` (document order), `first(el, local) -> XmlElement | undefined`, `attr(el, local) -> string | undefined` (the first attribute with that local name), `textOf(el) -> string` (all text, in order, unchanged).
- Produces, test helper `tests/helpers/zip.mjs`: `makeZip(files: { name: string, data: string | Uint8Array, store?: boolean, dataDescriptor?: boolean, encrypted?: boolean }[]) -> Uint8Array`, with `zlib.deflateRawSync` and `zlib.crc32`.

- [ ] **Step 1: Write the failing tests**

```js
// zip
test("stored and deflated files read back", async () => {
  const zip = makeZip([{ name: "mimetype", data: "application/epub+zip", store: true }, { name: "a/b.txt", data: "hello ".repeat(1000) }]);
  const entries = readZip(zip);
  assert.equal(new TextDecoder().decode(await unzip(zip, entries.get("mimetype"))), "application/epub+zip");
  assert.equal(new TextDecoder().decode(await unzip(zip, entries.get("a/b.txt"))), "hello ".repeat(1000));
  assert.equal(entries.get("a/b.txt").method, 8);
});
test("sizes come from the central directory when a data descriptor is used", async () => { /* dataDescriptor: true reads back */ });
test("UTF-8 names", () => { /* "Kapitel ü.xhtml" is a key of readZip */ });
test("a file that is not a ZIP is refused", () => assert.throws(() => readZip(new Uint8Array(100)), { name: "BookError", code: "zip" }));
test("a wrong size is refused", async () => { /* entry with size + 1: rejects { code: "zip" } */ });
test("the encrypted flag is reported", () => { /* encrypted: true sets bit 0: entry.encrypted === true */ });

// xml
test("entities, numeric references and HTML names", () =>
  assert.equal(textOf(parseXml("<p>a &amp; b &#233; &#xE9; &nbsp;&mdash;&shy;&unknown;</p>")), "a & b é é \u00a0—&unknown;"));
test("CDATA is text; comments, PIs and the DOCTYPE are skipped", () => {
  const el = parseXml('<?xml version="1.0"?><!DOCTYPE html [<!ENTITY x "y">]><r><!-- c --><![CDATA[<b>]]></r>');
  assert.equal(el.name, "r"); assert.equal(textOf(el), "<b>");
});
test("prefixed names and attribute lookup by local name", () => {
  const el = parseXml('<package xmlns:dc="x"><dc:title id=\'t\'>T &amp; U</dc:title><nav epub:type="toc"/></package>');
  assert.equal(textOf(first(el, "title")), "T & U");
  assert.equal(first(el, "title").name, "dc:title");
  assert.equal(attr(first(el, "nav"), "type"), "toc");
});
test("an unmatched close tag is ignored and open elements close at the end", () => {
  const el = parseXml("<body><p>a<br>b</p></div><p>c</body>");
  assert.deepEqual(descendants(el, "p").map(textOf), ["ab", "c"]);
});
test("descendants are in document order", () => { /* nested li/a: the hrefs in order */ });
test("a text without an element throws", () => assert.throws(() => parseXml("just text"), SyntaxError));
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/zip.test.mjs tests/xml.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement `zip.js`, `xml.js` and `tests/helpers/zip.mjs`**

- [ ] **Step 4: Run to see them pass, then commit**

Run: `node --test tests/zip.test.mjs tests/xml.test.mjs`. Expected: PASS, 12 tests. Node 26 has `DecompressionStream` with `"deflate-raw"`, so `unzip` uses the same code as the browser.

```bash
git add site/js/books/zip.js site/js/books/xml.js tests/helpers/zip.mjs tests/zip.test.mjs tests/xml.test.mjs
git commit -s -m "feat: ZIP and XML readers for EPUB"
```

---

### Task 4: EPUB reader and the import

**Files:**
- Create: `site/js/books/epub.js`, `site/js/books/import.js`, `tests/helpers/epub.mjs`
- Test: `tests/epub.test.mjs`, `tests/import.test.mjs`

**Interfaces:**
- Consumes: `readZip`, `unzip`, `parseXml` and its helpers (Task 3); `Book`, `BookError`, `cleanChapters`, `parseTxt` (Task 2).
- Produces:
  - `parseEpub(bytes: Uint8Array, { fileName: string, inflate? }) -> Promise<Book>`
  - `importBook(file: { name: string, arrayBuffer(): Promise<ArrayBuffer> }) -> Promise<Book>`. By extension, case ignored: `.epub` goes to `parseEpub`, `.txt` to `parseTxt`, `.pdf` is `BookError("pdf")` (PDF is stage 5), any other is `BookError("type")`. A book with no chapters is `BookError("empty")`.
  - Test helper `makeEpub({ title?, author?: string | string[], language?, toc: "nav" | "ncx" | "none", opfDir = "OEBPS", chapters: { title: string, paragraphs: string[], file?: string, anchor?: string, inToc?: boolean }[], cover?: { type, bytes }, encryption?: string, linearNo?: string[] }) -> Uint8Array`. It writes `mimetype` (stored, first), `META-INF/container.xml`, `<opfDir>/content.opf`, `nav.xhtml` or `toc.ncx`, and one XHTML file for each chapter (or a shared file when two chapters name the same `file`). Each chapter has an `<h2 id="<anchor>">` with its title. It uses `makeZip`.

Rules of `parseEpub` (spec 6.5: the EPUB 3 table of contents, then the NCX, then headings):

1. `META-INF/container.xml`: the first `rootfile`'s `full-path` is the OPF. Missing: `BookError("epub")`.
2. DRM: `META-INF/rights.xml`, or an `EncryptedData` in `META-INF/encryption.xml` whose `EncryptionMethod@Algorithm` is not `http://www.idpf.org/2008/embedding` or `http://ns.adobe.com/pdf/enc#RC` (font obfuscation), gives `BookError("drm")`.
3. OPF metadata: the first `title`; all `creator` texts joined with `", "`; the first `language`, reduced to its primary subtag in lower case (or null). Manifest: id to `{ path, mediaType, properties }`; `path` is the href resolved against the OPF's folder (`../` resolved, percent-decoded). Spine: the `itemref` idrefs, without `linear="no"`.
4. Each spine document (`application/xhtml+xml` or `text/html`) becomes blocks of text:
   - `p div h1-h6 li blockquote section article dd dt figcaption pre tr br` each end a block.
   - Whitespace in a block collapses to single spaces; empty blocks are dropped.
   - The text of `head script style rt rp` is skipped, and the text of any element whose `epub:type` contains `pagebreak`, `noteref`, `footnote`, `endnote` or `rearnote`.
   - An element with an `id` records `id -> index of the block it starts in`.
5. Table of contents: the manifest item with the property `nav`, and in it the `nav` whose `epub:type` contains `toc` (else the first `nav`): every `a[href]` inside an `li`, in document order. Else the NCX (the spine's `toc` id, or the first item of type `application/x-dtbncx+xml`): every `navPoint` in document order, with its `navLabel` text and `content@src`. Hrefs resolve against their own file's folder. Entries whose file is not in the spine are skipped.
6. Each entry is a mark `(spine index, block index)`. The block index comes from the `#fragment` id, or is 0. Marks are sorted by position; a mark at the same position as the one before is dropped. Chapter *i* is the text from mark *i* to mark *i+1*, with blocks joined by `"\n\n"`, titled with the entry's text. Text before the first mark (cover, title page) is not read.
7. Without a usable table of contents, each spine document is one chapter, titled with its first `h1`, `h2` or `h3`.
8. Cover: the item with the property `cover-image`, else the item named by `<meta name="cover" content="<id>">`. Only `image/jpeg` and `image/png` are kept; else `null`.
9. The title falls back to the file name without its extension. The chapters go through `cleanChapters`. When no chapter is left: `BookError("empty")`.

- [ ] **Step 1: Write the failing tests**

```js
const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
const ch = (title, n = 2) => ({ title, paragraphs: Array.from({ length: n }, (_, i) => `${title}, sentence ${i + 1}.`) });
test("metadata: title, authors, language and cover", async () => {
  const book = await parseEpub(makeEpub({ title: "T", author: ["A", "B"], language: "fr-FR", toc: "nav", chapters: [ch("One")],
    cover: { type: "image/png", bytes: png } }), { fileName: "x.epub" });
  assert.deepEqual([book.title, book.author, book.language], ["T", "A, B", "fr"]);
  assert.deepEqual([...book.cover.bytes], [...png]); assert.equal(book.cover.type, "image/png");
});
test("chapters follow the EPUB 3 table of contents", async () => {
  // toc "nav", chapters One, Two, Three
  assert.deepEqual(book.chapters.map((c) => c.title), ["One", "Two", "Three"]);
  assert.ok(book.chapters[1].text.startsWith("Two\n\nTwo, sentence 1."));
});
test("the NCX is used when there is no nav document, nested points in order", async () => { /* Part 1 > Chapter 1, Chapter 2: three titles in that order */ });
test("two chapters in one file are cut at their anchors", async () => {
  // both chapters in "both.xhtml", anchors c1 and c2: chapter 1 has no "Second" text, chapter 2 starts with its heading
});
test("text before the first entry is not read", async () => { /* a title page with inToc false comes first: no chapter has its text */ });
test("without a table of contents each file is a chapter named by its first heading", async () => { /* toc "none" */ });
test("paths with ../ and %20 resolve", async () => {
  // opfDir "OEBPS"; chapter file "Text/chapter one.xhtml" (manifest href "Text/chapter%20one.xhtml"); nav in "nav/nav.xhtml" links "../Text/chapter%20one.xhtml"
});
test("page numbers and note markers are not read", async () => {
  // a paragraph with <span epub:type="pagebreak" title="12">12</span> and <a epub:type="noteref">1</a>, plus <aside epub:type="footnote">Note.</aside>
  assert.ok(!/12|Note\./.test(book.chapters[0].text));
});
test("entities become characters", async () => { /* "a&nbsp;b &mdash; c" reads as "a\u00a0b — c" */ });
test("linear=no items are left out", async () => { /* linearNo: ["notes"] */ });
test("a book locked with DRM is refused", async () => {
  // encryption.xml: EncryptedData with Algorithm "http://www.w3.org/2001/04/xmlenc#aes128-cbc" on a chapter
  await assert.rejects(parseEpub(epub, { fileName: "x.epub" }), { name: "BookError", code: "drm" });
});
test("font obfuscation is not DRM", async () => { /* Algorithm "http://www.idpf.org/2008/embedding": parses */ });
test("an EPUB without text is refused", async () => { /* chapters with empty paragraphs and empty titles: code "empty" */ });
test("an EPUB without container.xml is refused", async () => { /* code "epub" */ });

// import
test("the extension picks the reader", async () => {
  assert.equal((await importBook(fileOf("a.TXT", "Chapter 1\n\nA.\n\nChapter 2\n\nB."))).chapters.length, 2);
  assert.equal((await importBook(fileOf("b.epub", makeEpub({ toc: "nav", chapters: [ch("One")] })))).chapters.length, 1);
});
test("PDF and other files are refused", async () => {
  await assert.rejects(importBook(fileOf("c.pdf", "%PDF")), { code: "pdf" });
  await assert.rejects(importBook(fileOf("d.docx", "x")), { code: "type" });
});
test("a TXT without text is refused", async () => { /* code "empty" */ });
```

`fileOf(name, data)` returns `{ name, arrayBuffer: async () => bytes.buffer }`.

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/epub.test.mjs tests/import.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement `epub.js`, `import.js` and `tests/helpers/epub.mjs`**

- [ ] **Step 4: Run to see them pass, then commit**

Run: `node --test tests/epub.test.mjs tests/import.test.mjs`. Expected: PASS, 17 tests.

```bash
git add site/js/books/epub.js site/js/books/import.js tests/helpers/epub.mjs tests/epub.test.mjs tests/import.test.mjs
git commit -s -m "feat: EPUB books with the chapters of their table of contents"
```

---

### Task 5: Shelf for books

**Files:**
- Modify: `site/js/store/shelf.js`
- Test: `tests/shelf.test.mjs` (add tests; the seven existing tests stay)

**Interfaces:**
- Consumes: `Book` (Task 2); the Storage interface and `createFakeStorage`.
- Produces (additions to `createShelf(storage)`):
  - `ShelfItem` gains: `author?: string`, `cover?: string | null` (a file name in the item's folder), `textLength?: number`, `chapters?: Chapter[]`, `position?: { chapter: number, seconds: number }`.
  - `Chapter = { title: string, chunks: number, done: number, segments: number, state: "waiting" | "converting" | "ready" | "failed", seconds: number | null }`. `done` is the number of chunks with saved audio; `segments` is the number of saved segment files. Together they are the checkpoint.
  - `addBook({ book: Book, language: string, modelId: string, voice: string, chunkCounts: number[] }) -> Promise<ShelfItem>`. It writes `book.json` (`{ chapters: [{ title, text }] }`), then the cover as `cover.jpg` or `cover.png`, then `meta.json` **last**. The item has kind `"book"`, state `"waiting"`, `seconds: null`, `textLength` = the sum of the chapter text lengths, and chapters with `chunks` from `chunkCounts`, `done: 0`, `segments: 0`, state `"waiting"`, `seconds: null`.
  - `readBookText(id) -> Promise<{ title: string, text: string }[]>`
  - `update(id, patch: object | ((item: ShelfItem) => object)) -> Promise<ShelfItem>`: the function form reads the item and returns the patch. Updates of one id run one after the other (a promise chain for each id), so two updates at the same time keep both changes.
  - `updateChapter(id, index, patch) -> Promise<ShelfItem>` (through `update`)
  - `resetBook(id, { voice?, language?, chunkCounts: number[] }) -> Promise<ShelfItem>`: removes the `chapter-*` files and `parts/`. Chapters go back to `done: 0`, `segments: 0`, `"waiting"`, `seconds: null`, with the new `chunks`. The book gets state `"waiting"`, `seconds: null`, no `position`, and the new voice and language.
  - `removeFiles(id, prefix: string) -> Promise<void>`: removes each file of the item whose name starts with `prefix`.
  - `bytesOf(id) -> Promise<number>`: the sum of the sizes of the item's files.
  - `list()` skips an item whose `meta.json` cannot be read; same `createdAt` sorts by `id`.
  - `saveFile`, `readFile` and `removeFiles` refuse an empty name, a name that starts with `/`, or a name with a `..` part (`TypeError`). Names may have `/` inside (`parts/001/0001.bin`).
  - The narration title cut counts code points, so it never splits a surrogate pair.

- [ ] **Step 1: Write the failing tests**

```js
const book = { title: "B", author: "A", language: "en", cover: { type: "image/jpeg", bytes: Uint8Array.of(1, 2) },
  chapters: [{ title: "One", text: "a." }, { title: "Two", text: "bb." }] };
const addBase = { book, language: "en", modelId: "m", voice: "M1", chunkCounts: [1, 3] };
test("addBook stores the text, the cover and the chapters", async () => {
  const item = await shelf.addBook(addBase);
  assert.equal(item.kind, "book"); assert.equal(item.state, "waiting"); assert.equal(item.cover, "cover.jpg"); assert.equal(item.textLength, 5);
  assert.deepEqual(item.chapters[1], { title: "Two", chunks: 3, done: 0, segments: 0, state: "waiting", seconds: null });
  assert.deepEqual(await shelf.readBookText(item.id), book.chapters);
  assert.deepEqual([...new Uint8Array(await (await shelf.readFile(item.id, "cover.jpg")).arrayBuffer())], [1, 2]);
});
test("a book that could not be saved is not listed", async () => { /* storage whose append throws for cover.jpg: addBook rejects, list() is [] */ });
test("two updates at the same time keep both changes", async () => {
  await Promise.all([shelf.update(id, () => ({ position: { chapter: 1, seconds: 5 } })), shelf.updateChapter(id, 0, { done: 1 })]);
  const got = await shelf.get(id);
  assert.deepEqual(got.position, { chapter: 1, seconds: 5 }); assert.equal(got.chapters[0].done, 1);
});
test("updateChapter changes one chapter", async () => { /* chapter 1 state "ready", chapter 0 unchanged */ });
test("resetBook removes the audio and starts the chapters again", async () => {
  // saveFile chapter-001.m4a and parts/002/0001.bin, chapter 0 ready; resetBook(id, { voice: "F1", chunkCounts: [2, 2] })
  // no chapter-*.m4a or parts/ file left; cover.jpg and book.json stay; voice "F1"; chapters done 0, chunks [2, 2]; state "waiting"
});
test("removeFiles removes only the files with that prefix", async () => { /* parts/001/ goes, parts/002/ stays */ });
test("bytesOf adds the sizes of the item's files", async () => { /* equals the sum from storage.list */ });
test("list skips an item whose meta cannot be read", async () => {
  await storage.append("shelf/broken/meta.json", new TextEncoder().encode("{")); // readJson throws
  assert.deepEqual((await shelf.list()).map((i) => i.id), [good.id]);
});
test("items with the same date have a fixed order", async () => { /* same createdAt: sorted by id */ });
test("names with .. or a leading / are refused", async () => {
  await assert.rejects(shelf.saveFile(id, "../x", new Uint8Array(1)), TypeError);
  await assert.rejects(shelf.readFile(id, "/x"), TypeError);
});
test("a title cut keeps characters of two code units whole", async () =>
  assert.equal((await shelf.add({ ...base, text: "😀".repeat(50) })).title, "😀".repeat(40) + "…"));
test("readFile of a missing file and update of an unknown id reject", async () => { /* both reject */ });
test("remove leaves the other items", async () => { /* two items, remove one, the other is listed with its files */ });
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/shelf.test.mjs`. Expected: FAIL on the new tests; the seven old tests pass.

- [ ] **Step 3: Implement the additions in `shelf.js`**

- [ ] **Step 4: Run to see them pass, then commit**

Run: `node --test "tests/**/*.test.mjs"`. Expected: PASS; `tests/shelf.test.mjs` has 20 tests.

```bash
git add site/js/store/shelf.js tests/shelf.test.mjs
git commit -s -m "feat: books on the shelf with chapter job state"
```

---

### Task 6: Chapter audio as it arrives

**Files:**
- Create: `site/js/audio/segment.js`, `site/js/audio/segment-encode.js`, `tests/browser/stage-2.check.mjs`
- Modify: `site/js/audio/encoder-worker.js`, `site/js/audio/encoder-client.js`
- Test: `tests/segment.test.mjs`

**Interfaces:**
- Consumes: `createAacEncoder` (with `priming`), `buildM4a`, `aacBitrate`, `parseWav`, `pcmToM4a`.
- Produces, from `segment.js` (pure):
  - `packSegment({ audioSpecificConfig: Uint8Array, frames: AacFrame[], samples: number, priming: number }) -> Uint8Array`. Our own format, little-endian: `"WVS1"`, u32 frame count, u32 `samples` (the PCM samples pushed, silence included), u32 `priming`, u8 config length, the config, u16 size of each frame, then the frame bytes. A frame whose `duration` is not 1024 is a `RangeError`.
  - `unpackSegment(bytes) -> { audioSpecificConfig, frames: AacFrame[], samples, priming }` (frames are views; `duration` 1024). A wrong magic is a `TypeError`.
  - `joinSegmentBytes(segments: Uint8Array[], { sampleRate: number, title?: string }) -> { m4a: Uint8Array, seconds: number }`.
    - The frames of all segments, in order, go into one `buildM4a` call, with the first segment's config.
    - `priming` is the first segment's priming. `tail = last.frames × 1024 − last.priming − last.samples`. `sampleCount = all frames × 1024 − priming − tail`. `seconds = sampleCount / sampleRate`.
    - The primings and paddings of the inner segments stay in the audio as silence, inside the pause between two chunks.
    - No segments, or two different configs: `RangeError`.
- Produces, from `segment-encode.js` (worker side, pure): `createSegmentEncoder({ sampleRate: number, createEncoder = createAacEncoder }) -> Promise<{ pushWav(wav: Uint8Array): void, pushSilence(samples: number): void, finish(): Uint8Array, close(): void }>`.
  - `pushWav` parses the WAV. Another sample rate, or more than one channel, is a `RangeError` (the M6 guard on the book path).
  - The encoder runs at `aacBitrate(sampleRate)`. `finish` flushes, packs and closes.
- Produces, worker protocol (`encoder-worker.js`, a module worker, one task for each worker; every message has a `type`, and any error is answered with `{ error: message }`):
  - `{ type: "m4a", sampleRate, pcm, title }` → `{ m4a, seconds }` (the narration path)
  - `{ type: "segment", sampleRate }`, then any number of `{ type: "wav", wav }` and `{ type: "silence", samples }`, then `{ type: "finish" }` → `{ segment: Uint8Array }`. Messages are handled in order.
  - `{ type: "join", segments: Blob[], sampleRate, title }` → `{ m4a, seconds }`
- Produces, from `encoder-client.js`:
  - `encodeM4a({ sampleRate, pcm, title, signal? })`, as before, plus:
    - a `pcm` that does not own its whole buffer is copied before the transfer;
    - a `postMessage` that throws ends the worker and rejects;
    - an abort ends the worker and rejects with an `AbortError`.
  - `openSegmentEncoder({ sampleRate, signal? }) -> { pushWav(wav: Uint8Array): void, pushSilence(samples: number): void, finish(): Promise<Uint8Array>, close(): void }`. `pushWav` transfers the bytes, after a copy when they do not own their buffer. A worker error rejects `finish`. `close` ends the worker.
  - `joinSegments({ segments: Blob[], sampleRate, title, signal? }) -> Promise<{ m4a: Uint8Array, seconds: number }>`

Why one segment for each run (designer's call): a segment is a complete AAC stream, so a checkpoint never depends on encoder state. A resumed chapter joins old and new segments in the same way as an uninterrupted one. The cost is about 45 to 85 ms of extra silence where two runs meet, inside the pause between two chunks.

- [ ] **Step 1: Write the failing tests**

```js
const fake = (n, fill) => Array.from({ length: n }, (_, i) => ({ data: Uint8Array.of(fill, i), duration: 1024 }));
const asc = Uint8Array.of(0x13, 0x08, 0x56, 0xe5, 0x00);
test("pack then unpack gives the same frames and numbers", () => { /* 3 frames, samples 2000, priming 1024 */ });
test("a frame that is not 1024 samples is refused", () => assert.throws(() => packSegment({ audioSpecificConfig: asc, frames: [{ data: Uint8Array.of(1), duration: 960 }], samples: 1, priming: 1024 }), RangeError));
test("a join skips the first priming and the last padding", () => {
  const a = packSegment({ audioSpecificConfig: asc, frames: fake(3, 1), samples: 2000, priming: 1024 });
  const b = packSegment({ audioSpecificConfig: asc, frames: fake(2, 2), samples: 1000, priming: 1024 });
  const { m4a, seconds } = joinSegmentBytes([a, b], { sampleRate: 24000, title: "One" });
  // elst: segment duration 4072 = 5 x 1024 - 1024 - (2048 - 1024 - 1000), media time 1024; mdat holds the 5 frames in order
  assert.ok(Math.abs(seconds - 4072 / 24000) < 1e-9);
});
test("segments with different configs are refused", () => { /* RangeError */ });
test("the segment encoder refuses another sample rate and stereo", async () => { /* real encoder at 24000: a 44100 WAV and a 2-channel WAV throw RangeError */ });
test("samples count the speech and the silence", async () => {
  // pushWav(1 s at 24000), pushSilence(3600), pushWav(0.5 s): unpackSegment(finish()).samples === 24000 + 3600 + 12000
});
test("macOS decodes a chapter joined from two segments to its length", { skip: !hasAfconvert }, async () => {
  // two real segments of 0.5 s 440 Hz + 3600 samples of silence each; join; afconvert to WAV:
  // |decoded samples - sampleCount| <= 2 and RMS of the decoded audio > 100
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/segment.test.mjs`. Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement `segment.js` and `segment-encode.js`; run the tests to see them pass**

Run: `node --test tests/segment.test.mjs`. Expected: PASS, 7 tests.

- [ ] **Step 4: Change the worker and the client**

`encodeM4a` posts `{ type: "m4a", ... }`. The lab keeps working: it calls `encodeM4a` only.

- [ ] **Step 5: Start `tests/browser/stage-2.check.mjs` with its first check**

`the audio worker makes a chapter file`: on `<site>`, `page.eval` imports `/js/audio/encoder-client.js` and `/js/audio/wav.js` and runs these steps:
1. Make two segments with `openSegmentEncoder({ sampleRate: 24000 })`. Each segment gets a 1 s 440 Hz WAV from `encodeWav`; the second segment starts with `pushSilence(3600)`.
2. Join them with `joinSegments` (the segments wrapped in `Blob`s).
3. Return the M4A as base64.

The check writes the file into `ctx.tmp`. `audioFacts` must give: `/aac/`, 24000 Hz, 1 channel, `seconds` within 0.15 of the returned `seconds`, `rms > SILENCE_RMS`.

- [ ] **Step 6: Check what a machine can check**

```bash
node --test "tests/**/*.test.mjs"
node --check site/js/audio/encoder-worker.js && node --check site/js/audio/encoder-client.js
node tools/browser/run.mjs --only stage-2
node tools/browser/run.mjs --only stage-1
```

Expected: all unit tests pass; no syntax error; `PASS  stage-2 / the audio worker makes a chapter file` and `browser checks: 1 passed, 0 failed, 0 skipped`; the stage 1 checks still give `9 passed, 0 failed, 1 skipped` (they cover the changed `encodeM4a`).

- [ ] **Step 7: Commit**

```bash
git add site/js/audio/segment.js site/js/audio/segment-encode.js site/js/audio/encoder-worker.js site/js/audio/encoder-client.js tests/segment.test.mjs tests/browser/stage-2.check.mjs
git commit -s -m "feat: chapter audio encoded as it arrives, one segment for each run"
```

---

### Task 7: The M4B file

**Files:**
- Create: `site/js/audio/mp4-read.js`, `site/js/audio/m4b.js`, `tests/helpers/read-chapters.swift`
- Modify: `site/js/audio/mp4.js`, `site/js/audio/encoder-worker.js`, `site/js/audio/encoder-client.js`, `tests/mp4.test.mjs`, `tests/browser/stage-2.check.mjs`
- Test: `tests/m4b.test.mjs`

**Interfaces:**
- Consumes: `buildM4a` and its box writers; `joinSegmentBytes`, `createSegmentEncoder` (tests).
- Produces:
  - `mp4.js` exports its box writers (`box`, `fullBox`, `u32s`, the item writers and the audio `trak` writer), so `m4b.js` reuses them. `buildM4a` throws a `RangeError` for an empty frame list and for a file of 4 GiB (2^32 bytes) or more. The `iTunSMPB` remainder is `Math.max(0, ...)`.
  - `moovEnd(prefix: Uint8Array) -> number`: from the first 8-byte box headers (`ftyp`, then `moov`), the offset where `moov` ends.
  - `readM4aHead(bytes: Uint8Array) -> { sampleRate, audioSpecificConfig, sizes: number[], mediaDuration, priming, sampleCount, dataStart, dataEnd }`, for files that `buildM4a` wrote (one chunk). `bytes` reaches at least to `moovEnd`. `priming` and `sampleCount` come from the `elst` (media time, segment duration). `[dataStart, dataEnd)` is the frames' byte range in the file.
  - `buildM4b({ sampleRate, audioSpecificConfig, chapters: { title: string, sizes: number[], mediaDuration: number }[], priming, tailPadding, title, author, cover: { type: "image/jpeg" | "image/png", bytes } | null }) -> { head: Uint8Array, tail: Uint8Array, totalBytes: number }`. The file is `head`, then each chapter's frame bytes in order, then `tail`.
  - Worker message `{ type: "m4b", chapters: { title, file: Blob }[], title, author, cover: { type, blob } | null }` → `{ head, tail, ranges: { start, end }[] }`. The worker reads each chapter file up to `moovEnd` (from its first 64 KiB) with `readM4aHead`. It refuses chapters whose sample rate or config differ from chapter 1. `tailPadding = last.mediaDuration − last.priming − last.sampleCount`.
  - Client `makeM4b({ chapters: { title, file: Blob }[], title, author, cover, signal? }) -> Promise<Blob>`: `new Blob([head, ...chapters.map((c, i) => c.file.slice(ranges[i].start, ranges[i].end)), tail], { type: "audio/mp4" })`. No chapter audio passes through the page's memory.

The M4B layout (spec 6.7: the chapter marks must show in Apple Books and Audiobookshelf; both chapter forms are written):

- `ftyp`: major brand `M4B `, minor 0, compatible `M4B mp42isom`.
- Times. The movie timescale is `sampleRate`. `D = Σ mediaDuration − priming − tailPadding`. Chapter *k* starts at `s0 = 0` and `sk = Σ(j<k) mediaDurationj − priming`; it lasts `dk = s(k+1) − sk`, and the last one lasts `D − s(n−1)`.
- `mvhd`: duration `D`, next track id 3.
- Track 1, audio: as in `buildM4a`, plus `tref` with `chap` = track 2. It has one chunk for each chapter (`stco` holds n offsets; `stsc` has one entry for each chapter), `elst` (`D`, `priming`), and `mdhd` duration `Σ mediaDuration`.
- Track 2, the QuickTime chapter track (the form Apple reads; the layout follows FFmpeg's `movenc`):
  - `tkhd` id 2 with flags 2 (in movie, not enabled), volume 0, duration `D`;
  - `mdhd` with timescale `sampleRate`, language `und`; `hdlr` with type `text`;
  - `minf` with `gmhd`: `gmin` (graphics mode 0x40, opcolor 0x8000 three times) and the 44-byte `text` atom of FFmpeg's `mov_write_gmhd_tag`; then `dinf`;
  - `stsd` with one `text` entry: 6 reserved bytes, data reference index 1, and the 43-byte QuickTime text description (display flags 0, justification 1, the rest 0);
  - `stts` with one sample of `dk` for each chapter; `stsc` `(1, n, 1)`; `stsz` the text sample sizes; `stco` one offset (the start of `tail`).
  - Text sample *k*: u16 byte length, the UTF-8 title, and the `encd` atom `00 00 00 0C 65 6E 63 64 00 00 01 00`.
- `udta` holds:
  - `chpl`, the Nero chapter list that FFmpeg (and so Audiobookshelf) reads: bytes `01 00 00 00`, u32 0, u8 count (at most 255, the first 255 chapters), then for each chapter a u64 start in units of 100 ns (`round(sk × 10^7 / sampleRate)`), a u8 byte length and the title cut to 255 bytes at a UTF-8 character boundary;
  - `meta`/`ilst`: `©nam` and `©alb` (the title), `©ART` (the author, when not empty), `covr` (data type 13 for JPEG, 14 for PNG), and `iTunSMPB` (`priming`, `tailPadding`, `D`).
- `mdat`: header (size = 8 + audio bytes + tail bytes) at the end of `head`.
- No chapters is a `RangeError`. `totalBytes` of 2^32 or more is `RangeError("the audiobook is too large for one M4B file")`.

`tests/helpers/read-chapters.swift <file>` (AVFoundation, the framework Apple's players use): it loads `availableChapterLocales`, then the chapter groups of the first locale (`Locale.current` when the list is empty) with `loadChapterMetadataGroups(withTitleLocale:containingItemsWithCommonKeys: [.commonKeyTitle])`. It prints one JSON line `{"title": ..., "start": seconds, "duration": seconds}` for each chapter. If AVFoundation lists no chapters, try the chapter track's `tkhd` flags 0, then the `mdhd` language `eng`; report which variant works. Do not stop on it.

- [ ] **Step 1: Write the failing tests**

```js
// mp4.test.mjs, added
test("the title item holds UTF-8 text", () => { /* parse moov/udta/meta/ilst/©nam/data: type 1, the bytes of "Chapter one" */ });
test("stts and stsc describe the frames", () => { /* stts: 1 entry (3, 1024); stsc: (1, 3, 1) */ });
test("an empty frame list is refused", () => assert.throws(() => build({ frames: [] }), RangeError));
test("the gapless remainder is never below 0", () => { /* frames 1, priming 1024, sampleCount 100: remainder field "00000000" */ });

// m4b.test.mjs
test("readM4aHead reads back what buildM4a wrote", () => { /* sizes, mediaDuration 3072, priming 1024, sampleCount 3000; file.subarray(dataStart, dataEnd) equals the frames */ });
test("moovEnd finds the end of moov from the first bytes", () => { /* equals ftyp size + moov size */ });
const chapters = [{ title: "One", sizes: Array(10).fill(5), mediaDuration: 10240 }, { title: "Two", sizes: Array(8).fill(6), mediaDuration: 8192 },
  { title: "Three", sizes: Array(4).fill(7), mediaDuration: 4096 }];
const m4b = (extra = {}) => buildM4b({ sampleRate: 24000, audioSpecificConfig: asc, chapters, priming: 1024, tailPadding: 100, title: "Book", author: "Writer", cover: null, ...extra });
test("an audio track, a chapter track and the boxes in order", () => {
  // assemble head + frames + tail; major brand "M4B "; moov has two trak; trak 1 tref/chap = 2; mvhd duration 21404 = 22528 - 1024 - 100
});
test("chapter starts skip the priming once", () => {
  // chapter track stts durations [9216, 8192, 3996]; chpl starts [0, 3840000, 7253333]
});
test("the audio chunk offsets point at each chapter's frames", () => { /* stco[k] in the assembled file starts chapter k's bytes */ });
test("the chapter text samples hold the titles", () => { /* tail = for each: u16 length, UTF-8 title, encd atom; stco of track 2 = head.length + audio bytes */ });
test("title, author and cover are in the metadata", () => { /* ©nam and ©alb "Book", ©ART "Writer"; covr type 14 with the PNG bytes */ });
test("more than 255 chapters: the Nero list keeps 255, the chapter track keeps all", () => { /* 300 chapters */ });
test("a long title is cut at 255 bytes on a character boundary in chpl", () => { /* 200 x "é": 127 characters, 254 bytes */ });
test("no chapters, and 4 GiB or more, are refused", () => {
  assert.throws(() => m4b({ chapters: [] }), RangeError);
  assert.throws(() => m4b({ chapters: [{ title: "x", sizes: [0xffffffff, 1], mediaDuration: 2048 }] }), RangeError);
});
test("macOS reads the M4B with its length", { skip: !hasAfconvert }, async () => {
  // two chapters from real segments (Task 6), joined, read with readM4aHead, assembled with buildM4b, written to a file:
  // afinfo duration within 0.01 s of D / 24000; afconvert decodes it, RMS > 100
});
test("AVFoundation shows the chapter titles and times", { skip: !hasSwift }, async () => {
  // swift tests/helpers/read-chapters.swift <file> (timeout 120 s): titles ["One", "Two"]; start 0 and start of "Two" within 0.01 s of s1
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/mp4.test.mjs tests/m4b.test.mjs`. Expected: FAIL (the new `mp4.js` tests and the missing modules).

- [ ] **Step 3: Implement the `mp4.js` changes, `mp4-read.js`, `m4b.js` and `read-chapters.swift`**

- [ ] **Step 4: Run to see them pass**

Run: `node --test tests/mp4.test.mjs tests/m4b.test.mjs`. Expected: PASS, 15 tests in `mp4.test.mjs` (11 old, 4 new) and 12 in `m4b.test.mjs`.

- [ ] **Step 5: Add the worker message, the client and the browser check**

Check `the audio worker makes an M4B with chapter marks`:
1. In the page, make two chapter files with `openSegmentEncoder` and `joinSegments`: one segment each, of 1 s and of 2 s of 440 Hz at 24000 Hz, with no silence pushed.
2. Call `makeM4b({ chapters: [{ title: "One", file }, { title: "Two", file }], title: "Check Book", author: "Check Writer", cover: { type: "image/png", blob } })`. The cover is a valid 1x1 PNG kept as a base64 constant in the check.
3. Download it through an `<a download="Check Book.m4b">` that the page clicks.

The download name must be `Check Book.m4b`. `audioFacts`: `/aac/`, 24000 Hz, seconds between 3.0 and 3.1 (the two tones, plus chapter 1's end padding and chapter 2's priming). When `swift` exists, `read-chapters.swift` gives the titles `["One", "Two"]`.

- [ ] **Step 6: Check what a machine can check, then commit**

```bash
node --test "tests/**/*.test.mjs"
node --check site/js/audio/encoder-worker.js && node --check site/js/audio/encoder-client.js
node tools/browser/run.mjs --only stage-2
```

Expected: all pass; `browser checks: 2 passed, 0 failed, 0 skipped`.

```bash
git add site/js/audio/mp4.js site/js/audio/mp4-read.js site/js/audio/m4b.js site/js/audio/encoder-worker.js site/js/audio/encoder-client.js tests/mp4.test.mjs tests/m4b.test.mjs tests/helpers/read-chapters.swift tests/browser/stage-2.check.mjs
git commit -s -m "feat: M4B audiobook file with chapter marks"
```

---

### Task 8: Book conversion with checkpoints

**Files:**
- Create: `site/js/jobs/convert-book.js`, `tests/helpers/fake-jobs.mjs`
- Modify: `site/js/store/model-store.js`
- Test: `tests/convert-book.test.mjs`; add to `tests/model-store.test.mjs`

**Interfaces:**
- Consumes: `splitIntoChunks`, `planRuns`, `engineArgs`, `chunkCharsFor`, `supportsLanguage`, `engineUrlFor`, `GAP_SECONDS` (from `narration.js`), `BookError`, the Task 5 shelf, `EngineRunError`.
- Produces, `model-store.js`: progress events gain `entryLoadedBytes` and `entryTotalBytes`, the bytes of all files of the entry (files already stored count as loaded). This fixes plan 1's "model progress is per file" for models with several files.
- Produces:
  - `CHAPTER_END_SECONDS = 1` (silence at the end of each chapter, so the M4B pauses between chapters)
  - `chapterFile(index) -> string`: `chapter-001.m4a` for index 0
  - `segmentFile(chapter, segment) -> string`: `parts/001/0001.bin` for (0, 0)
  - `chunkCounts({ chapters: { text }[], entry, language }) -> number[]`: the number of `splitIntoChunks(text, { maxChars: chunkCharsFor(entry, language), locale: language })` for each chapter
  - `bookPercent(item: ShelfItem) -> number`: `floor(100 × Σ done / Σ chunks)`, where a ready chapter counts all its chunks; 0 when there are no chunks
  - `convertBook({ id, deps, signal, betweenRuns, onProgress }) -> Promise<"ready" | "failed" | "paused">`
    - `deps`: `{ shelf, entryFor(modelId) -> ModelEntry, ensureModel(entry, { onProgress, signal }), runEngine(options), openSegmentEncoder({ sampleRate, signal }), joinSegments({ segments: Blob[], sampleRate, title, signal }) }`, with the signatures of Tasks 6 and 9 and plan 1
    - `betweenRuns() -> Promise<"go" | "pause">`, called before every run
    - `onProgress` events: `{ phase: "model", loadedBytes, totalBytes }`, `{ phase: "speech", chapter, doneChunks, totalChunks, percent }` (`doneChunks` and `totalChunks` of that chapter; `percent` of the book), `{ phase: "chapter", chapter }` (a chapter became ready)
  - `tests/helpers/fake-jobs.mjs`:
    - `fakeRunEngine({ failAtCall?, onCall? })`: each line gives a WAV of 1 second at the entry's sample rate, whose samples hold the line's length.
    - `fakeAudio()`: `{ openSegmentEncoder, joinSegments, log }`. A fake segment's bytes are the JSON of its pushes (`["wav:<first sample>", "silence:<n>", ...]`). `joinSegments` returns `{ m4a: <JSON of the decoded segments>, seconds: <number of wav pushes> }`. `log` records `open`, `close` and `finish` calls.

Rules of `convertBook`, in order:

1. Read the item; `entry = deps.entryFor(item.modelId)`. A language the entry cannot speak is `BookError("language")`, before any other step.
2. `ensureModel`. Its progress is reported as `phase: "model"`, with `loadedBytes = entryLoadedBytes` and `totalBytes = entryTotalBytes`. Then read the book's text; `args = engineArgs(entry, { language, voice })`; `speed = entry.referenceSpeed`.
3. For each chapter in order whose state is not `"ready"` and not `"failed"`:
   1. Chunk its text. When the count differs from `chunks`, store the new count.
   2. Set the chapter to `"converting"`. Plan the runs of `chunks.slice(done)`.
   3. Before each run: `await betweenRuns()`. On `"pause"`, set the chapter to `"waiting"` and the book to `"paused"`, and return `"paused"`.
   4. Open a segment encoder at `entry.sampleRate`. In `onLine`, push `round(GAP_SECONDS × sampleRate)` samples of silence before every chunk except the chapter's first, then push the WAV. After the chapter's last line, push `CHAPTER_END_SECONDS × sampleRate` samples of silence.
   5. `finish()`, then `saveFile(segmentFile(c, segments), bytes)`, then the checkpoint: `updateChapter(c, { done: done + lines, segments: segments + 1 })`.
   6. An `EngineRunError` closes the encoder and sets the chapter to `"failed"`; the next chapter goes on. An abort closes the encoder and rethrows the `AbortError`.
   7. When all runs are done: read segments 0 to `segments − 1`, `joinSegments`, save `chapterFile(c)`, set the chapter to `"ready"` with its `seconds`, then `removeFiles(id, "parts/<ccc>/")`, then report `phase: "chapter"`.
4. At the end: when every chapter is ready, the book becomes `"ready"` with `seconds` = the sum, `removeFiles(id, "parts/")` runs, and the result is `"ready"`; else the book becomes `"failed"` and the result is `"failed"`.

A segment file beyond the checkpoint (a crash after its save, before its checkpoint) is overwritten when that run is made again, because `saveFile` replaces the file. The join reads only the segments the checkpoint counts.

- [ ] **Step 1: Write the failing tests**

Each test adds a book with `shelf.addBook` (fake storage). `entryFor` returns Supertonic 3 with `referenceSpeed: 0.001`, so each chunk is a run of its own. Chapter texts like `"A.\n\nBb.\n\nCcc."` give one chunk for each paragraph.

```js
test("a book becomes ready with one M4A for each chapter", async () => {
  assert.equal(await convertBook(job), "ready");
  // files chapter-001.m4a and chapter-002.m4a exist; no file under parts/; item state "ready"; seconds = sum of chapter seconds
});
test("the engine gets the catalogue arguments and each chapter's chunks", async () => { /* engine calls' lines, flattened per chapter, equal splitIntoChunks; args equal engineArgs */ });
test("silence goes between chunks and at the end of each chapter", async () => {
  // chapter "A.\n\nBb." at 44100 Hz: segment 1 pushes ["wav:2"], segment 2 ["silence:6615", "wav:3", "silence:44100"]
});
test("each run saves a segment and its checkpoint", async () => {
  // betweenRuns inspects the shelf before run 2: chapter 0 done 1, segments 1, file parts/001/0001.bin exists
});
test("a resumed book goes on from its checkpoint", async () => {
  // chapter 0: chunks 3, done 2, segments 2, segment files 1 and 2 saved: the engine gets only chunk 3; the join gets 3 segments, old ones first
});
test("a segment saved without its checkpoint is made again", async () => {
  // done 1, segments 1, but files 0001 and a stale 0002 exist: run 2 makes 0002 again; the join gets [0001, new 0002, 0003]
});
test("a chapter whose runs are done but has no file is joined", async () => { /* done = chunks: no engine call, one join, chapter ready */ });
test("a pause at a run boundary keeps the work", async () => {
  // betweenRuns returns "pause" before run 2: result "paused"; book "paused"; chapter "waiting" with done 1, segments 1
});
test("an engine failure fails that chapter and the next chapter goes on", async () => {
  // failAtCall 1 (chapter 1's first run): chapter 0 "failed", chapter 1 "ready", book "failed", result "failed"; the encoder was closed
});
test("ready and failed chapters are skipped", async () => { /* only the waiting chapter reaches the engine */ });
test("a language the voice cannot speak is refused before any work", async () => {
  // item language "mr": rejects { name: "BookError", code: "language" }; no ensureModel, no engine call
});
test("an abort stops at once and closes the segment encoder", async () => { /* AbortError; log has close */ });
test("progress: the model, the chunks and the percent", async () => { /* model event first; last speech event percent 100; one "chapter" event for each chapter */ });
test("bookPercent counts done chunks and ready chapters", () =>
  assert.equal(bookPercent({ chapters: [{ chunks: 4, done: 0, state: "ready" }, { chunks: 6, done: 3, state: "converting" }, { chunks: 10, done: 0, state: "waiting" }] }), 35));
test("chunkCounts uses the model's chunk size and the language", () => { /* Japanese text gets more chunks than at 300 characters */ });

// model-store.test.mjs, added
test("progress counts the bytes of the whole entry", async () => {
  // entry with two files, the first already stored: the first event of the second file has
  // entryLoadedBytes = first.bytes + loaded and entryTotalBytes = both files
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/convert-book.test.mjs tests/model-store.test.mjs`. Expected: FAIL, the module does not exist, and the new store test fails.

- [ ] **Step 3: Implement `convert-book.js`, `tests/helpers/fake-jobs.mjs` and the store change**

- [ ] **Step 4: Run to see them pass, then commit**

Run: `node --test "tests/**/*.test.mjs"`. Expected: PASS; `convert-book.test.mjs` has 15 tests, `model-store.test.mjs` one more than before.

```bash
git add site/js/jobs/convert-book.js site/js/store/model-store.js tests/helpers/fake-jobs.mjs tests/convert-book.test.mjs tests/model-store.test.mjs
git commit -s -m "feat: book conversion with a checkpoint after every run"
```

---

### Task 9: Job queue, and narrations as short jobs

**Files:**
- Create: `site/js/jobs/queue.js`
- Modify: `site/js/text/narration.js`, `site/js/audio/wav.js`
- Test: `tests/queue.test.mjs`; add to `tests/narration.test.mjs`, `tests/wav.test.mjs`

**Interfaces:**
- Consumes: the Task 5 shelf; `convertBook` (Task 8); the store's `entryLoadedBytes` and `entryTotalBytes` (Task 8). The queue takes `convertBook` in the form `(id, options)`; the page passes `(id, options) => convertBook({ id, deps, ...options })`.
- Produces, from `queue.js`:
  ```
  createJobQueue({ shelf, convertBook: (id, { signal, betweenRuns, onProgress }) => Promise<"ready" | "failed" | "paused">,
                   runExclusive = (fn) => fn(), onChange = (change) => {} }) -> {
    enqueueBook(id): Promise<void>     state "waiting"; joins the waiting books in createdAt order; starts the loop
    pause(id): Promise<void>           waiting: out of the queue, "paused" at once; converting: at the next run boundary
    remove(id): Promise<void>          converting: abort, wait for its end; out of the queue; shelf.remove(id)
    restart(id, reset: () => Promise<void>): Promise<void>   stop it if it converts (abort), out of the queue, await reset(), enqueueBook(id)
    runShort(job: (signal) => Promise<T>, { signal }): Promise<T>   runs before any book, at the next run boundary; an abort before its start takes it out (AbortError)
    converting(): string | null        the id of the book in work
    recover(): Promise<void>           books "converting" or "waiting" -> "paused" (their converting chapters -> "waiting"); narrations "converting" or "waiting" -> "failed"
  }
  ```
  - `change` is `{ id, progress? , error? }`. It comes with every state change, every progress event of the book in work, and every book error.
  - The loop runs inside `runExclusive`; the page passes `(fn) => navigator.locks.request("wasmvoice-convert", fn)`. Each turn of the loop runs all waiting short jobs first, then one book.
  - The queue sets a book to `"converting"` when its job starts. `betweenRuns` runs the waiting short jobs, then answers `"pause"` when a pause of that book was asked for.
  - A book job that throws (not an abort) sets the book to `"paused"` and sends `{ id, error }`; the next book goes on.
  - The loop's last empty check and its end happen in one synchronous step, so a job added at that moment is not lost.
- Produces, `narration.js` changes:
  - `checkText({ text, entry, language }) -> void`: throws the existing `NarrationError` codes `empty`, `too-long` and `language`. `narrate` calls it first.
  - Order: `checkText`, `ensureModel`, then `shelf.add` and `"converting"`, then speech as before. A failed or stopped model download leaves no shelf item (M4).
  - The model progress events carry the whole model: `loadedBytes = entryLoadedBytes`, `totalBytes = entryTotalBytes`.
  - After `concatPcm`, the parts are released (`parts.length = 0`).
  - `encodeM4a` gets the `signal`.
- Produces, `wav.js`: `encodeWav` copies the samples in one block (a `Uint8Array` view of the `Int16Array`) on little-endian machines, and keeps the per-sample loop on big-endian ones. The bytes are the same.

- [ ] **Step 1: Write the failing tests**

The queue tests use a fake `convertBook`. It makes the number of runs set for each book; before each run it awaits `betweenRuns` (and returns `"paused"` on a pause); each run logs `"<id>:<run>"` and waits one macrotask; it honours `signal`; at the end it sets the book to `"ready"`.

```js
test("books convert one after the other in the order they were added", async () => {
  // A (created first) and B, enqueued B then A: log ["A:0", "A:1", "B:0", "B:1"]; both "ready"
});
test("a short job runs at the next run boundary of a book", async () => {
  // A has 3 runs; runShort is called during A:0: log ["A:0", "short", "A:1", "A:2"]
});
test("a short job with no book runs at once", async () => { /* resolves with its value */ });
test("only one job runs at a time", async () => { /* a counter of running jobs never passes 1, with 2 books and 2 short jobs */ });
test("a pause of a converting book takes effect at the next boundary", async () => { /* A "paused" after A:0; B goes on */ });
test("a pause of a waiting book takes it out at once", async () => { /* B "paused", never runs */ });
test("a continued book takes its old place among the waiting books", async () => { /* A paused, C waiting; enqueueBook(A): A runs before C */ });
test("remove of a converting book aborts it and removes its files", async () => { /* shelf.get(A) is null; the job saw the abort */ });
test("an aborted short job that has not started is taken out", async () => { /* rejects AbortError; the job never ran */ });
test("a book error pauses that book and the next book goes on", async () => {
  // convertBook throws ModelStoreError("http") for A: A "paused"; onChange got { id: "A", error }; B "ready"
});
test("restart stops a converting book, resets it and queues it again", async () => { /* reset ran after the abort; the book runs again from run 0 */ });
test("recover pauses unfinished books and fails unfinished narrations", async () => { /* ready items unchanged */ });
test("a job added while the loop ends still runs", async () => { /* enqueueBook inside onChange of the last "ready": that book runs */ });

// narration.test.mjs, added
test("a failed model download leaves no item", async () => {
  await assert.rejects(narrate({ ...base, deps: { ...deps, ensureModel: async () => { throw new ModelStoreError("http", "x"); } } }), { code: "http" });
  assert.equal((await deps.shelf.list()).length, 0);
});
test("the signal reaches the model store, the engine and the encoder", async () => { /* each fake records options.signal === the signal */ });
test("the model progress counts all files of the model", async () => {
  // fake ensureModel emits { loadedBytes: 5, totalBytes: 10, entryLoadedBytes: 105, entryTotalBytes: 110 }: the model event is { phase: "model", loadedBytes: 105, totalBytes: 110 }
});

// wav.test.mjs, added
test("encodeWav writes the same bytes as a per-sample writer", () => {
  // 10001 random samples, also as a subarray with a byteOffset: bytes equal a reference DataView.setInt16 writer
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/queue.test.mjs tests/narration.test.mjs tests/wav.test.mjs`. Expected: FAIL on the new tests.

- [ ] **Step 3: Implement `queue.js` and the changes in `narration.js` and `wav.js`**

The existing narration test "an abort removes the item" must still pass. Its second half (a stopped model download) now ends with no item because none was made.

- [ ] **Step 4: Run to see them pass**

Run: `node --test "tests/**/*.test.mjs"`. Expected: PASS; `queue.test.mjs` has 13 tests, `narration.test.mjs` 3 more and `wav.test.mjs` 1 more than before.

- [ ] **Step 5: Run the stage 1 browser checks, then commit**

Run: `node tools/browser/run.mjs --only stage-1`. Expected: `browser checks: 9 passed, 0 failed, 1 skipped` (the narration path changed).

```bash
git add site/js/jobs/queue.js site/js/text/narration.js site/js/audio/wav.js tests/queue.test.mjs tests/narration.test.mjs tests/wav.test.mjs
git commit -s -m "feat: job queue with short jobs first, and narrations that leave no failed item"
```

---

### Task 10: The player

**Files:**
- Create: `site/js/player/playback.js`
- Modify: `site/js/ui/player.js` (rewrite), `site/index.html` (the player bar), `site/css/app.css`, `site/js/app.js` (the narration calls), `tests/browser/stage-2.check.mjs`
- Test: `tests/playback.test.mjs`

**Interfaces:**
- Produces, from `playback.js` (pure):
  - `SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2]`, `SKIP_SECONDS = 15`, `SAVE_EVERY_SECONDS = 10`
  - `nextChapter(chapters: { state }[], index) -> number | null`: `index + 1` when that chapter is ready, else null
  - `previousChapter(chapters, index) -> number | null`: `index - 1` when that chapter is ready, else null
  - `resumePoint(item) -> { chapter: number, seconds: number } | null`. The stored `position` when its chapter is ready, with `seconds` clamped to `[0, max(0, chapter.seconds − 1)]`; else the first ready chapter at 0; null when no chapter is ready.
  - `skipTo(current, delta, duration) -> number` (clamped to `[0, duration]`)
  - `formatClock(seconds) -> string`: `"03:12"`, `"11:40"`, `"1:02:03"`
- Produces, from `player.js`:
  ```
  createPlayer({ onPosition: (bookId, { chapter, seconds }) => void }) -> {
    playNarration({ title, m4a: Blob, wav: Blob, play?: boolean }): void
    playBook({ item: ShelfItem, chapter: number, seconds?: number, readChapter: (index) => Promise<Blob>, cover: Blob | null, play?: boolean }): Promise<void>
    update(item: ShelfItem): void      new chapter states of the book in play
    clear(): void
    current(): { kind: "narration" } | { kind: "book", id: string, chapter: number } | null
  }
  ```
- Page elements (the bar in `#player`, spec 6.9):
  - `#player-title`: the narration title, or `<n> · <chapter title>`;
  - buttons `#play` (text `Play` or `Pause`), `#back15` (`Back 15 s`), `#forward15` (`Forward 15 s`);
  - `#seek`, an `<input type="range">`; `#clock`, for example `03:12 / 11:40`;
  - `#speed`, a `<select>` with `0.75x 1x 1.25x 1.5x 1.75x 2x` (values from `SPEEDS`, default `1x`, kept in `localStorage["wasmvoice.speed"]`);
  - the links `#download-m4a` and `#download-wav` (narrations only);
  - `<audio id="audio">`, hidden and without native controls.

Rules:
- At the end of a chapter the player loads `nextChapter` and plays on. When there is no next ready chapter it stops, and `#player-title` says `Chapter <n> is not ready yet.`, or `The end of the book.` after the last chapter.
- `onPosition` is called every `SAVE_EVERY_SECONDS` of playback, on pause, and at a chapter change.
- Media Session: the metadata is the chapter title (or the narration title), the author as `artist`, the book title as `album`, and the cover as `artwork`. The handlers are `play`, `pause`, `seekbackward` and `seekforward` (15 s), `previoustrack`, `nexttrack` and `seekto`. `setPositionState` runs on `loadedmetadata`, `ratechange` and seeks; a throw is ignored.
- Object URLs are revoked when they are replaced.

- [ ] **Step 1: Write the failing tests**

```js
const ch = (state, seconds = 100) => ({ state, seconds });
test("the next chapter only when it is ready", () => {
  assert.equal(nextChapter([ch("ready"), ch("ready"), ch("converting")], 0), 1);
  assert.equal(nextChapter([ch("ready"), ch("ready"), ch("converting")], 1), null);
  assert.equal(nextChapter([ch("ready")], 0), null);
});
test("the previous chapter", () => { /* index 1 -> 0 when ready; 0 -> null */ });
test("the stored position is used when its chapter is ready", () =>
  assert.deepEqual(resumePoint({ chapters: [ch("ready"), ch("ready", 50)], position: { chapter: 1, seconds: 20 } }), { chapter: 1, seconds: 20 }));
test("a position in a chapter that is not ready falls back to the first ready chapter", () => { /* { chapter: 0, seconds: 0 } */ });
test("a position past the end is clamped; no ready chapter gives null", () => {
  assert.deepEqual(resumePoint({ chapters: [ch("ready", 50)], position: { chapter: 0, seconds: 70 } }), { chapter: 0, seconds: 49 });
  assert.equal(resumePoint({ chapters: [ch("waiting")] }), null);
});
test("skipTo stays inside the file", () => { assert.equal(skipTo(10, -15, 100), 0); assert.equal(skipTo(95, 15, 100), 100); });
test("formatClock", () => { assert.equal(formatClock(192), "03:12"); assert.equal(formatClock(700), "11:40"); assert.equal(formatClock(3723), "1:02:03"); });
```

- [ ] **Step 2: Run to see them fail, implement `playback.js`, run to see them pass**

Run: `node --test tests/playback.test.mjs`. Expected: FAIL first (no module), then PASS, 7 tests.

- [ ] **Step 3: Rewrite `player.js` and the bar; `app.js` calls `playNarration` where it called `show`**

- [ ] **Step 4: Add the browser check**

Check `the player: play, pause, 15 seconds, speed and seek`:
1. Open `<site>`, make a narration of `TEST_TEXT` (the constant of `stage-1.check.mjs`, moved to `tests/browser/texts.mjs` and imported by both files), and wait for `The narration is ready.`
2. `#play` says `Pause` and the audio plays. Click `#play`: `audio.paused` is true and the text is `Play`.
3. `#forward15`: `currentTime` grows by 15 (±0.5). `#back15`: it goes back by 15.
4. `#speed` `1.5`: `audio.playbackRate` is 1.5. After a reload, `#speed` still shows `1.5x`; then set it back to `1`.
5. Set `#seek` to the middle (fire `input`): `currentTime` is within 1 s of half the duration.
6. `navigator.mediaSession.metadata.title` is the narration title. `#clock` matches `/^\d\d:\d\d \/ \d\d:\d\d$/`.

- [ ] **Step 5: Check what a machine can check, then commit**

```bash
node --test "tests/**/*.test.mjs"
for f in site/js/app.js site/js/ui/player.js; do node --check "$f"; done
node tools/browser/run.mjs --only stage-2
node tools/browser/run.mjs --only stage-1
```

Expected: all unit tests pass; no syntax error; stage 2 `3 passed, 0 failed, 0 skipped`; stage 1 `9 passed, 0 failed, 1 skipped`. If a stage 1 check reads an element that the new bar changed (the `#audio` controls), change the check, not the bar.

```bash
git add site/js/player/playback.js site/js/ui/player.js site/index.html site/css/app.css site/js/app.js tests/playback.test.mjs tests/browser/texts.mjs tests/browser/stage-1.check.mjs tests/browser/stage-2.check.mjs
git commit -s -m "feat: player with chapters in sequence, 15 second jumps, speed and Media Session"
```

---

### Task 11: Books on the page

**Files:**
- Create: `site/js/jobs/add-book.js`, `site/js/ui/book-view.js`, `site/js/ui/messages.js`
- Modify: `site/index.html`, `site/css/app.css`, `site/js/app.js`, `site/js/ui/shelf-view.js`, `site/js/ui/text-tool.js` (imports `messageFor` from `messages.js`), `tests/browser/stage-2.check.mjs`
- Test: `tests/add-book.test.mjs`

**Interfaces:**
- Consumes: `importBook` (Task 4); the Task 5 shelf; `convertBook`, `chunkCounts`, `bookPercent`, `chapterFile` (Task 8); `createJobQueue` (Task 9); `createPlayer`, `resumePoint`, `formatClock` (Task 10); `makeM4b`, `openSegmentEncoder`, `joinSegments` (Tasks 6, 7).
- Produces, from `add-book.js` (pure):
  - `defaultLanguageFor(entry, navigatorLanguage: string) -> string`: the primary tag of `navigatorLanguage` when the entry speaks it, else `"en"`
  - `addBookFromFile({ file, entry, voice, defaultLanguage, deps: { shelf, importBook } }) -> Promise<{ item: ShelfItem, supported: boolean }>`. `language = book.language ?? defaultLanguage`. It calls `shelf.addBook` with `chunkCounts`. When the entry cannot speak the language, the book is set to `"paused"` and `supported` is false.
  - `bookSpaceNeeded({ textLength, entry, modelStored }) -> { model: number, output: number }`: `model = modelStored ? 0 : 2 × totalBytes(entry)`, `output = ceil(1.25 × (textLength / 16) × aacBitrate(entry.sampleRate) / 8)`
- Produces, from `messages.js`: `messageFor(error) -> string`. It holds the stage 1 messages, moved unchanged, and adds:
  - `BookError`: `type` `The site reads EPUB and TXT files.`; `pdf` `PDF books come later. For now, use an EPUB or a TXT file.`; `zip` and `epub` `This EPUB file is damaged. The site cannot read it.`; `drm` `This book is locked (DRM). The site can only read books without DRM.`; `empty` `This book has no text that the site can read.`; `language` `This voice cannot speak the language of this book. Choose another language.`; `space` `There is not enough space on this device for this audiobook.`
  - an `EngineRunError` in a book: `A chapter could not be made. Use Try again on it.`
- Page elements (designer's calls, after the confirmed wireframe `site-v1.html`, part 1):
  - **Top bar:** `#tab-books` (`Audiobooks`) and `#tab-text` (`Text`) are buttons; `Subtitles` stays off with `version 2`. The page opens on Audiobooks. Selecting a book shows Audiobooks; selecting a narration shows Text and plays the narration.
  - **Shelf:**
    - the heading `Books` with `#books-list`, then the heading `Narrations` with `#shelf-list`;
    - book rows use the existing `.item`, `.item-title`, `.item-state` and `.remove`, plus `.item-cover`, a 40x56 px image when the book has a cover (spec 6.5: the cover is used on the shelf);
    - state texts: `converting · 21%`, `waiting`, `paused · 21%`, `ready · 1 h 52 min · French`, `failed`; an empty group says `No books yet.`;
    - the drop zone `#drop` says `+ Drop a book here`, with a button `or choose a file` that opens `<input type="file" id="book-file" accept=".epub,.txt,application/epub+zip,text/plain" hidden>`;
    - the storage line `#storage` as before.
  - **Book pane `#books-pane`:**
    - `#book-status` (role status, for messages) and `#book-empty` (`Drop an EPUB or TXT file on the shelf to make an audiobook.`);
    - the book view `#book`: `#book-cover`, `#book-title`, and `#book-facts`, for example `H. G. Wells · 17 chapters · English · approximately 3 h 20 min of audio` (the author part is left out when empty; the length is `textLength / 16` seconds until the book is ready, then its real `seconds`);
    - `Voice: Supertonic 3 ·` with `#book-voice` (the entry's voices); `#book-language` (the entry's languages, labels from `Intl.DisplayNames`); `#book-licence` (as in the Text tool);
    - `#book-progress`: `Chapter 4 of 17 · 21%` while converting, `Waiting. Another book converts first.`, `Paused at 21%.`, `Ready.`, `Some chapters failed. Use Try again on them.`, and the model line `Getting the voice model: N of 298 MB (one time)`;
    - the buttons `#book-pause` (`Pause`), `#book-continue` (`Continue`), `#book-download` (`Download the audiobook (M4B)`, on only when the book is ready) and `#book-remove` (`Remove`);
    - `#chapters`, an `<ol>` of `li.chapter`: `.chapter-mark` (`✓`, `◐ 62%`, `○`, `✕`), `.chapter-title` (`1 · Introduction`), `.chapter-length` (`formatClock`, ready chapters only), a `.chapter-play` button (`Play`) on ready chapters, and a `.chapter-retry` button (`Try again`) on failed ones.

`app.js` rules for books:
- `entryFor = (id) => findModel(catalogue, id)`. The queue is made with the real `convertBook` deps (`ensureModel` from the model store, `runEngine`, `openSegmentEncoder`, `joinSegments`) and `runExclusive = (fn) => navigator.locks.request("wasmvoice-convert", fn)`.
- **A file** (drop on `#drop`, or `#book-file`): `addBookFromFile` with voice `M1` and `defaultLanguageFor(entry, navigator.language)`. Then the book is selected. When it is supported and the space check passes, it goes to `queue.enqueueBook`.
- **The space check** before `enqueueBook`, on add and on Continue: `bookSpaceNeeded` against `navigator.storage.estimate()`. When the space is short, the book stays `"paused"` and `#book-status` shows the `space` message.
- **Pause** is `queue.pause`; **Continue** is the space check and `enqueueBook`; **Remove** is `confirm("Remove this book and its audio?")`, then `queue.remove`.
- **Try again** sets that chapter to `"waiting"` and calls `enqueueBook` (the book state goes from `failed` to `waiting`).
- **Play** on a chapter: `player.playBook({ item, chapter, readChapter: (i) => shelf.readFile(id, chapterFile(i)), cover })`. A book title on the shelf selects the book. The player's `onPosition` saves `position` with `shelf.update(id, () => ({ position }))`.
- **Download the audiobook (M4B):** `makeM4b` with the ready chapter files, the title, the author and the cover, then an object URL in an `<a download="<title>.m4b">`. The URL is revoked after 60 s.
- **Voice and language selects:** changing one on a book whose chapters all have `done: 0` resets it without a question; any other book asks first (Task 12). In this task, the selects are off while a book has work done.
- Each `onChange` of the queue re-renders the shelf and the selected book, and gives `player.update(item)` the new chapter states. Progress events update `#book-progress` and the chapter row without a storage read.
- The Text tool keeps its stage 1 path in this task (Task 12 moves it into the queue).

- [ ] **Step 1: Write the failing tests**

```js
test("an EPUB's language is kept", async () => { /* book.language "fr": item.language "fr", supported true */ });
test("a TXT gets the default language", async () => { /* language null, defaultLanguage "de": item.language "de" */ });
test("the chunk counts come from the model and the language", async () => { /* equal chunkCounts(...) */ });
test("a book in a language the voice cannot speak is added paused", async () => { /* "mr": state "paused", supported false */ });
test("the default language is the browser's when the model speaks it", () => {
  assert.equal(defaultLanguageFor(entry, "fr-CA"), "fr"); assert.equal(defaultLanguageFor(entry, "mr-IN"), "en");
});
test("the space for a book", () => {
  // Supertonic 3, 16000 characters: model 2 x totalBytes when not stored, 0 when stored; output 10000000 (1000 s x 64000 / 8 x 1.25)
});
```

- [ ] **Step 2: Run to see them fail, implement `add-book.js`, run to see them pass**

Run: `node --test tests/add-book.test.mjs`. Expected: FAIL first, then PASS, 6 tests.

- [ ] **Step 3: Build the page parts and the wiring**

`messages.js` takes over `messageFor`; `text-tool.js` imports it from there. The book view and the shelf write all text with `textContent`.

- [ ] **Step 4: Add the browser checks**

The checks build their files in `ctx.tmp` with `makeEpub` (Task 4):
- **The check book:** title `The Test Machine`, author `A. Writer`, language `en`, a nav table of contents, and a 1x1 PNG cover. Chapter `The Beginning` has 2 paragraphs; chapter `The Long Middle` has 45 paragraphs of about 250 characters (45 chunks, 3 runs); chapter `The End` has 2 paragraphs.
- **The French book:** `Le Livre`, language `fr-FR`, 2 short chapters of French sentences.
- **The TXT file:** `two-chapters.txt` with `CHAPTER I` and `CHAPTER II`.

| name | asserts |
|---|---|
| `an EPUB becomes a book with the chapters of its table of contents` | `setFiles("#book-file", [check book])`; `#book-title` is `The Test Machine`; `#book-facts` starts with `A. Writer · 3 chapters · English · approximately`; the `.chapter-title` texts are `1 · The Beginning`, `2 · The Long Middle`, `3 · The End`; the shelf row has an `.item-cover`. |
| `chapter 1 plays while later chapters convert` | wait for the row of chapter 1 to show `✓` while the shelf state matches `/^converting · \d+%$/`; click its `Play`; the audio plays (`currentTime > 0`) and the state still matches. |
| `Pause and Continue` | while chapter 2 converts, click `Pause`; within 60 s the state is `paused · P%`; click `Continue`; the state is `converting · Q%` with `Q >= P`. |
| `the M4B download has the title and the chapter marks` | wait for `Ready.` (timeout 300 s); download with `#book-download`: name `The Test Machine.m4b`; `audioFacts`: `/aac/`, 44100 Hz, seconds within 3 s of the sum of the chapter lengths shown; with `swift`, `read-chapters.swift` titles `["The Beginning", "The Long Middle", "The End"]`. |
| `the player goes on to the next chapter and keeps the position` | play chapter 1, seek to 2 s before its end; within 10 s `#player-title` is `2 · The Long Middle`; seek to 30 s, pause, reload, select the book, click `#play`: chapter 2 plays from within 2 s of 30 s. |
| `a TXT file becomes a book` | `two-chapters.txt`: chapters `1 · CHAPTER I`, `2 · CHAPTER II`; it becomes `Ready.` |
| `a French EPUB` | `#book-language` shows `French`; when ready, the shelf state ends with `· French`. |
| `a file that is not a book` | a `notes.docx` file: `#book-status` is `The site reads EPUB and TXT files.`; a `scan.pdf`: the `pdf` message; the book count does not change. |
| `Remove a book frees space` | remove `two-chapters` (`page.dialogs` gets `Remove this book and its audio?`); its row goes away; the MB number of `#storage` becomes smaller. |
| `a real EPUB keeps its table of contents` (`needs: "epub"`) | `setFiles` with `--epub <path>`; the `.chapter-title` texts equal the titles of `parseEpub` of the same file in Node. The check does not wait for the conversion; it removes the book at the end. |

- [ ] **Step 5: Check what a machine can check, then commit**

```bash
node --test "tests/**/*.test.mjs"
for f in site/js/app.js site/js/ui/*.js site/js/jobs/*.js; do node --check "$f"; done
node tools/browser/run.mjs --only stage-2
node tools/browser/run.mjs --only stage-1
```

Expected: all unit tests pass; no syntax error; stage 2 `12 passed, 0 failed, 1 skipped`; stage 1 `9 passed, 0 failed, 1 skipped`.

```bash
git add site/js/jobs/add-book.js site/js/ui/book-view.js site/js/ui/messages.js site/js/ui/shelf-view.js site/js/ui/text-tool.js site/js/app.js site/index.html site/css/app.css tests/add-book.test.mjs tests/browser/stage-2.check.mjs
git commit -s -m "feat: the Audiobooks tool: books on the shelf, the book view and the M4B download"
```

---

### Task 12: Many jobs and interruptions

**Files:**
- Modify: `site/js/app.js`, `site/js/ui/book-view.js`, `site/js/ui/text-tool.js`, `tests/browser/stage-2.check.mjs`

**Interfaces:**
- Consumes: `queue.runShort`, `queue.recover`, `queue.restart`, `queue.converting` (Task 9); `checkText`, `narrate` (Task 9); `deviceClass` (`features.js`); `shelf.resetBook` (Task 5); `chunkCounts` (Task 8).

Rules, in `app.js` (browser only, after spec 6.6):
- **At start:** `navigator.locks.request("wasmvoice-convert", { ifAvailable: true }, (lock) => lock && queue.recover())`. When another tab holds the lock, that tab converts, and the states stay.
- **A narration:**
  1. `checkText` runs first, so a text error shows at once, before the lock or the space check.
  2. Then the existing space check.
  3. Then `queue.runShort((signal) => narrate({ ..., signal }), { signal: work.signal })`. When `queue.converting()` is not null at that moment, `#status` shows `Waiting: a book is converting. Your text goes next.`
  4. `Cancel` aborts it, also while it waits.
- **A new voice or language** for a book with work done: `confirm("Change the voice? The audiobook is made again from the start.")`, or `confirm("Change the language? The audiobook is made again from the start.")`. On yes: `queue.restart(id, () => shelf.resetBook(id, { voice, language, chunkCounts }))`, after the space check. On no: the select goes back. Without work done, the same restart runs without a question. The selects are on again.
- **A phone in the background** (spec 6.6):
  1. When `deviceClass() === "phone"` and the page becomes hidden, the book in work is paused (`queue.pause`) and its id is kept.
  2. When the page is visible again, it is enqueued again, and `#book-status` says `On a phone, the work pauses while the page is in the background. It goes on now.`
  3. On a computer nothing pauses: the lock keeps the tab working.

- [ ] **Step 1: Make the changes**

- [ ] **Step 2: Add the browser checks**

| name | asserts |
|---|---|
| `a reload pauses the book and Continue goes on from its checkpoint` | add a copy of the check book (title `Reload Book`); wait until the row of chapter 2 shows `◐ N%` with N > 0; read the shelf percent P; `page.reload()`; the state is `paused · R%` with `R >= P − 5`; select the book; click `Continue`; the first `converting · Q%` has `Q >= R`; wait for `Ready.` (timeout 300 s). |
| `a narration made during a book conversion is ready in less than one minute` | add `Busy Book` (a copy of the check book); once it converts, click `#tab-text`, fill a 2-sentence text, click `#make`; `#status` shows `Waiting: a book is converting. Your text goes next.` or the speech progress; `The narration is ready.` comes less than 60 s after the click; afterwards `Busy Book` is `converting` again. |
| `two books convert one after the other` | add `First Book` and `Second Book` (2 short chapters each); while `First Book` converts, `Second Book` is `waiting`; the two are never `converting` at the same time (poll every 500 ms); both end `Ready.`, the first one first. |
| `a new voice makes the book again` | on `The Test Machine` (ready since Task 11's checks) choose `#book-voice` `F1`; `page.dialogs` gets `Change the voice? The audiobook is made again from the start.`; the chapters show `○` or `◐`, the shelf percent starts again below 50; `#book-voice` stays `F1`; it ends `Ready.` |
| `on a phone the work pauses in the background` | `Emulation.setUserAgentOverride` with an Android Chrome user agent and `userAgentMetadata.mobile: true`, then reload; start a book; in the page, set `document.visibilityState` to `hidden` (`Object.defineProperty`) and fire `visibilitychange`; within 60 s the state is `paused · P%`; set it back to `visible` and fire the event; `#book-status` shows the phone message and the state is `converting` again. Remove the override at the end. |

- [ ] **Step 3: Check what a machine can check, then commit**

```bash
node --test "tests/**/*.test.mjs"
for f in site/js/app.js site/js/ui/*.js; do node --check "$f"; done
node tools/browser/run.mjs --only stage-2
node tools/browser/run.mjs --only stage-1
```

Expected: all unit tests pass; no syntax error; stage 2 `17 passed, 0 failed, 1 skipped`; stage 1 `9 passed, 0 failed, 1 skipped`.

```bash
git add site/js/app.js site/js/ui/book-view.js site/js/ui/text-tool.js tests/browser/stage-2.check.mjs
git commit -s -m "feat: one engine for books and narrations, recovery after a reload, voice changes"
```

---

### Task 13: Manage view, all checks, and the stage 2 hand list

**Files:**
- Create: `site/js/ui/manage-view.js`, `docs/try/stage-2.md`
- Modify: `site/index.html`, `site/css/app.css`, `site/js/app.js`, `tests/browser/stage-2.check.mjs`

**Interfaces:**
- Consumes: `shelf.list`, `shelf.bytesOf`, `queue.remove`, `store.remove` (model store), `storage.list("models/<id>/")`, the catalogue.
- Produces (spec 6.8, "Manage": remove a book, remove a model's files; voices come in stage 4):
  - The storage line ends with a button `#manage` (`Manage`). It opens `#manage-pane` in the right column.
  - The pane has three lists, each row a name, a size in MB and a `.manage-remove` button: `Books` (`#manage-books`), `Narrations` (`#manage-narrations`) and `Voice models` (`#manage-models`, catalogue entries with any file under `models/<id>/`, partial downloads included). The book and narration buttons say `Remove`; the model buttons say `Remove the files`.
  - A model's `Remove the files` is off while a job runs (`queue.converting()` is set or a short job runs), because the engine reads those files.
  - `#manage-close` (`Close`) goes back to the pane that was open before.
  - Removing a book goes through `queue.remove` (with the same confirm as in the book view); removing a model goes through `store.remove(entry)`. The lists and `#storage` refresh after each removal.

- [ ] **Step 1: Build the Manage view**

- [ ] **Step 2: Add the browser check**

`Manage removes a model's files`:
1. Click `#manage`. The `Voice models` list has `Supertonic 3` with about 298 MB. Read the MB number of `#storage`.
2. Click its `Remove the files`. The row goes away, and the number of `#storage` is at least 290 MB smaller.
3. Click `#manage-close`, then make a narration of two sentences in the Text tool. `#status` shows `Getting the voice model: ...` again, then `The narration is ready.`

- [ ] **Step 3: Run every check**

```bash
node --test "tests/**/*.test.mjs"
for f in site/js/app.js site/js/ui/*.js site/js/jobs/*.js site/js/audio/*.js; do node --check "$f"; done
node tools/browser/run.mjs
```

Expected: all unit tests pass; no syntax error; `browser checks: 27 passed, 0 failed, 2 skipped` (stage 1: 9 passed and `resume a stopped download` skipped; stage 2: 18 passed and `a real EPUB keeps its table of contents` skipped).

- [ ] **Step 4: Write `docs/try/stage-2.md`**

A short list of what needs ears or eyes; the runner covers the clicks. Start the page as in `docs/try/stage-1.md` ("Before you start", port 8590, the owner's own server). One step and its expected result on each line:

1. Run `node tools/browser/run.mjs`. Expected: the last lines say `0 failed`. Screenshots of failures are in the `report:` folder.
2. Get a public-domain EPUB yourself (for example "The Time Machine" from Project Gutenberg), then run `node tools/browser/run.mjs --only stage-2 --epub <file>`. Expected: `PASS  stage-2 / a real EPUB keeps its table of contents`.
3. Drop that EPUB on the shelf at `http://127.0.0.1:8590/` and play chapter 1 while later chapters convert. Expected: clear speech in the voice M1. The pauses between sentences sound natural, and there is no click where two parts meet (about every 20 sentences).
4. Drop a French EPUB. Expected: the speech is French.
5. When the book is ready, download the M4B and open it in Apple Books on the Mac. Expected: the title, the cover and the chapter list of the book; a tap on a chapter goes there.
6. Open the same M4B in QuickTime Player. Expected: its chapters are in the chapter menu.
7. If you use Audiobookshelf, add the M4B. Expected: it shows the chapters.
8. Look at the Audiobooks page, the book view and the player bar. Expected: a calm, readable page (the style is yours to change).
9. On the phone (when it is connected): play a ready chapter and lock the screen. Expected: the lock screen shows the chapter and the play, pause and 15-second controls. Then run `node tools/browser/run.mjs --phone`.
10. From `docs/try/stage-1.md`, only step 9 (Safari), Part B and Part C are still by hand; the runner covers Part A's other steps.

- [ ] **Step 5: Commit**

```bash
git add site/js/ui/manage-view.js site/index.html site/css/app.css site/js/app.js tests/browser/stage-2.check.mjs docs/try/stage-2.md
git commit -s -m "feat: Manage view, and the stage 2 hand list"
```

Stage 2 is complete. There is no stop: the build goes on to stage 3. The owner's one hand test at the end of stage 5 includes `docs/try/stage-2.md`.
