# wasmvoice Plan 3: Device test, recommendation and languages. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the first visit the site tests the device in about two seconds and says how fast it is. For each purpose (a book, a text) and each language it recommends the best voice model that is fast enough, and the person can choose any model that speaks the language. Kokoro speaks 7 languages, PocketTTS 7 (one model file for each), OmniVoice about 600, Supertonic 3 31. A text or a TXT book gets its language without a detector library.

**Architecture:** Same split as plans 1 and 2: pure modules with Node tests, thin browser shells, browser checks over CDP. New pure parts: catalogue functions for voices with their own language and their own file, the device result and its key, speeds (estimate and measured), the recommendation rule, the person's choice, and the language guess. New browser parts: a WebGPU matrix test, the first-visit introduction, the device line, and the "Choose a voice" pane that the Text tool and the book view share.

**Tech Stack:** JavaScript ES modules with JSDoc types, HTML, CSS. WebGPU compute (WGSL) for the device test. `localStorage` for the small results. Node 26 built-ins for tests and tools.

**Spec:** `docs/specs/2026-12-12-wasmvoice-v1-design.md`. Stage 3 is section 8: "device test, recommendation and languages". The binding sections are 6.3, 6.4, 6.10 (built-in voices and "Listen"), 6.11 (the device result in the top bar, "Change voice", the first visit) and 6.12, and acceptance items 1, 7 and 8 of section 7. Read the spec before you start a task.

**Facts:** `.superpowers/sdd/plan-3-recon.md` (2026-12-13) holds the Hugging Face file list at the fixed commit (paths, bytes, SHA-256), the Kokoro voice list by language, the PocketTTS and OmniVoice language options, and the headless Chrome results for `LanguageDetector` and the WebGPU adapter. Tasks take exact values from it.

**Scope and order:** This plan builds on branch `build/plan-3`, made from the final head of `build/plan-2`. There is no stop for the owner: after Task 11 the build goes on to stage 4. `docs/try/stage-3.md` (Task 11) joins the one combined hand test at the end of stage 5. The OmniVoice "voice from a description" field (spec 6.10) goes to stage 4 with the other OmniVoice and PocketTTS voice work.

## Global Constraints

- Everything in plan 2's Global Constraints still holds (no npm and no new library without the owner's yes; CDP browser checks with Node built-ins and a throwaway profile; port 8590 is the owner's; Node built-in tests; plain JavaScript; plain English page text; one engine at a time in the Web Lock `wasmvoice-convert`; runs of at most 20 chunks or about 30 seconds; AAC rules; OPFS through the Storage interface; `git commit -s` with no other trailer and no `#N`; stage files by name; never push, publish or deploy; work only in `~/Desktop/wasmvoice`, never in `~/Desktop/wasmCloud`, never type `gl`; no engine or encoder rebuild; working first, hardening in stage 5).
- Nothing leaves the device except model files from `huggingface.co` (spec 6.12). The page never calls `LanguageDetector.create()` unless `LanguageDetector.availability()` says `"available"`: on `"downloadable"` Chrome would download a model from Google.
- The device test downloads no model and runs no engine. It runs for about two seconds, never more than 10 seconds.
- `localStorage` keys: `wasmvoice.device` (the device result), `wasmvoice.speeds` (measured speeds), `wasmvoice.choice` (the person's model and voice for each purpose). A `localStorage` that throws (private windows, a full quota) never stops the page: the value stays in memory for this visit.
- Model files for the browser checks come from the local mirror (`tools/browser/run.mjs` serves `~/Desktop/audiobook-spike/models` at `/hf-mirror/`). New files go into the mirror only through `tools/fill-mirror.mjs` (Task 9), from `huggingface.co` at the catalogue's fixed commit, with the SHA-256 checked.
- A model "works" only when a browser check made audio with it (spec 6.3). A language that fails its check leaves the catalogue, with a ledger note; nothing is rebuilt.
- Phones get no model above 500 MB (`PHONE_MAX_BYTES`, spec 6.3).
- Speeds: "fast enough" is at least 10x real time for a book and at least 3x for a text (spec 6.4).

## Review Focus

These five conditions are the most probable to hurt a person in this stage, and no spec line tests them directly. Each has a test in the task that owns the code.

1. A text or book in a language that no model on this device speaks (Japanese with Kokoro, a rare language on a phone). Expected: the pane says so in one sentence, no conversion starts, and the page offers the languages that work. (Tasks 1, 6, 7: "no model speaks it")
2. A `localStorage` that throws, or a stored device result, speed or choice that is damaged or from another browser version or GPU. Expected: the test runs again, and the page works for this visit. (Tasks 3, 4, 6: "storage that throws", "a damaged value")
3. A stored choice or a book whose model or voice is no longer in the catalogue. Expected: the recommendation replaces the choice; the book view says the voice is gone and offers "Change voice". (Tasks 6, 7: "a choice for a model that is gone")
4. A PocketTTS voice file that is missing or half downloaded while the model file is complete. Expected: only the voice file downloads; Manage counts it; "Remove the files" removes it. (Task 2: "only the missing voice file downloads")
5. A GPU that is slow, that loses its device, or a test that would run past 10 seconds. Expected: the test ends at its time cap or with a clear message, and the page still works with the estimate "unknown". (Task 3: "a lost device", "the time cap")

**Deferred findings folded into this plan:** plan 1 M6 (no mono guard before `encodeM4a` on the narration path): Task 2. Plan 1's `fillLanguages` failure on a `"*"` entry: Task 1 (the catalogue has no `"*"` entry after this plan, and `fillLanguages` takes a list).

**Deferred findings that stay deferred:** every plan 1 and plan 2 item in the ledgers marked for stage 5.

## File Structure

```
site/catalogue.json                              Tasks 1, 9   voices with language, code, file; 7 PocketTTS entries; OmniVoice language map
site/js/catalogue/catalogue.js                   Task 1       voicesFor, defaultVoice, filesFor, languagesFor, defaultLanguage, engineArgs
tools/omnivoice-languages.mjs                    Task 1       makes the OmniVoice language map from the engine source
site/js/store/model-store.js                     Task 2       files of (entry, voice)
site/js/device/gpu-score.js                      Task 3       WebGPU matrix test (browser)
site/js/device/device-result.js  reference.js    Task 3       key, browser version, stored result
site/js/device/speeds.js  recommend.js           Task 4       estimate and measured speed, the rule, the device label
site/js/ui/intro.js                              Task 5       first visit and the device line
site/js/ui/choice.js  voice-pane.js              Task 6       the person's choice; "Choose a voice"
site/js/text/language-guess.js                   Task 8       script guess and the built-in detector
tools/fill-mirror.mjs                            Task 9       model files into the local mirror, SHA-256 checked
site/js/text/samples.js                          Task 9       one sentence for each language
tests/browser/stage-3.check.mjs  stage-3-*.mjs   Tasks 3, 5-8, 10   one Chrome, check modules as in stage 2
tests/browser/stage-3-speak.check.mjs            Task 9       every model and language makes audio (its own Chrome)
docs/try/stage-3.md                              Task 11
```

---

### Task 1: The catalogue speaks many languages

**Files:**
- Modify: `site/catalogue.json`, `site/js/catalogue/catalogue.js`, `site/js/ui/text-tool.js` (`fillLanguages`, `fillVoices`), `site/js/ui/book-view.js`, `site/js/jobs/add-book.js`, `tests/catalogue.test.mjs`
- Create: `tools/omnivoice-languages.mjs`

**Interfaces:**
- Consumes: the recon file (Kokoro voices by letter; PocketTTS folders, files, bytes, SHA-256; OmniVoice `language_map.inc` at `/Users/adityasalunkhe/Desktop/audiobook-spike/src/audio.cpp/src/models/omnivoice/language_map.inc`).
- Produces (catalogue.js):
  - A voice is `{ id, label, default?, language?, code?, file? }`. `language`: the primary tag the voice speaks; absent means every language of the entry. `default`: at most one for each language (or one for the entry when its voices have no language). `code`: the engine language code for this voice; it replaces `entry.languages[tag]` in `{language}`. `file`: `{ url, bytes, sha256, mount }`, a file this voice needs, downloaded only when the voice is used.
  - `voicesFor(entry, language) -> Voice[]`; `defaultVoice(entry, language) -> string` (the default of `voicesFor`, else its first).
  - `filesFor(entry, voiceId) -> File[]`: `entry.files`, plus the voice's `file` when it has one.
  - `languagesFor(catalogue, deviceClass) -> string[]`: the primary tags that at least one model for this device class speaks, no duplicates.
  - `defaultLanguage(catalogue, deviceClass, navigatorLanguage) -> string`: the primary tag of `navigatorLanguage` when `languagesFor` has it, else `"en"`. It replaces `defaultLanguageFor(entry, …)` in add-book.js.
  - `engineArgs(entry, { language, voice })`: throws `RangeError` when `voice` is not in `voicesFor(entry, language)`; `{language}` is `voice.code ?? entry.languages[tag]`.
  - `fillLanguages(select, codes)` takes a list of primary tags (sorted by English name in the function); `fillVoices(select, entry, language)` lists `voicesFor(entry, language)` and selects `defaultVoice`.

- [ ] **Step 1: Write the failing tests** in `tests/catalogue.test.mjs`, on the real `site/catalogue.json`:
  - `the real catalogue is valid` (`validateCatalogue` returns `[]`), and it has no entry with `languages: "*"`.
  - `Kokoro speaks 7 languages, not Japanese`: `Object.keys(kokoro.languages).sort()` is `["en","es","fr","hi","it","pt","zh"]`; `supportsLanguage(kokoro, "ja")` is false.
  - `Kokoro voices follow their language`: `voicesFor(kokoro, "fr").map(v => v.id)` is `["ff_siwis"]`; `defaultVoice(kokoro, "en")` is `"af_heart"`; `voicesFor(kokoro, "en").length` is 28 (20 American + 8 British).
  - `the voice gives the Kokoro language code`: `engineArgs(kokoro, { language: "fr", voice: "ff_siwis" })` contains `"--language", "f"`; `engineArgs(kokoro, { language: "en-GB", voice: "bf_emma" })` contains `"--language", "b"`; `engineArgs(kokoro, { language: "fr", voice: "af_heart" })` throws `RangeError`.
  - `one PocketTTS entry for each language`: the entries with family `pocket_tts` have the ids `pocket-tts-en-q8`, `pocket-tts-fr-q8`, `pocket-tts-de-q8`, `pocket-tts-el-q8`, `pocket-tts-it-q8`, `pocket-tts-pt-q8`, `pocket-tts-es-q8`, each one language; `engineArgs(pocketFr, { language: "fr", voice: "alba" })` contains `"--load-option", "pocket_tts.language=french"` and `"--request-option", "voice_embedding_file=/alba.safetensors"`.
  - `a PocketTTS voice brings its file`: `filesFor(pocketFr, "alba")` has 2 files, the second with mount `/alba.safetensors` and the recon's bytes and SHA-256 for `PocketTTS-GGUF/french/embeddings/alba.safetensors`; `filesFor(supertonic, "M1")` equals `supertonic.files`.
  - `OmniVoice names its language`: `engineArgs(omni, { language: "fr", voice })` contains `"--language", "fr"`; `engineArgs(omni, { language: "ar", voice })` contains `"--language", "arb"`; `supportsLanguage(omni, "sw")` is true.
  - `phones get fewer languages`: `languagesFor(catalogue, "phone")` has `"fr"` and `"zh"` but not a tag that only OmniVoice speaks (for example `"sw"`); `languagesFor(catalogue, "computer")` has `"sw"`.
  - `the default language`: `defaultLanguage(catalogue, "computer", "fr-CA")` is `"fr"`; `defaultLanguage(catalogue, "phone", "sw")` is `"en"`.
  - `validateCatalogue` refuses: a voice `language` that the entry does not speak; a voice `file` with an `https://` URL and no `sha256`; two defaults for one language; a language of the entry with no voice.

- [ ] **Step 2: Run** `node --test tests/catalogue.test.mjs`. Expected: the new tests FAIL.

- [ ] **Step 3: Write `tools/omnivoice-languages.mjs`**: reads `language_map.inc` (lines `{"<id>", "<English name>"},`) and prints a JSON object primary tag -> OmniVoice id. Keys: every id that is 2 or 3 lowercase letters; then, for each 2-letter tag that `new Intl.DisplayNames(["en"], { type: "language" })` names and that is not yet a key, the id whose English name equals that name (case-insensitive). `ar` maps to `arb` (Standard Arabic). The tool prints, on stderr, the 2-letter tags it could not map. Its output becomes the OmniVoice `languages` value.

- [ ] **Step 4: Change `site/catalogue.json`**:
  - **Kokoro** (`kokoro-82m-q8`): `languages` `{"en":"en-us","es":"es","fr":"fr-fr","hi":"hi","it":"it","pt":"pt-br","zh":"zh"}`. Japanese stays out: the browser build has no MeCab library and no UniDic dictionary (recon section 3). Voices: the 49 voices of the letters a, b, e, f, h, i, p, z from the recon, each with `language` (a and b: `en`; e: `es`; f: `fr`; h: `hi`; i: `it`; p: `pt`; z: `zh`) and `code` (its letter). Label: `<Name> (US, female)` / `(UK, male)` for a and b, `<Name> (female)` / `(male)` for the others; the name is the part after `_`, with a capital first letter. Defaults: `af_heart`, `ef_dora`, `ff_siwis`, `hf_alpha`, `if_sara`, `pf_dora`, `zf_xiaobei`. `chunkCharsByLanguage` `{"zh": 100}` (the engine's own Mandarin chunk, session.cpp:40).
  - **PocketTTS:** 7 entries, ids as in the test, name `PocketTTS`, family `pocket_tts`, engine `engine/pocket_tts/`. Each: `files` = its `pocket-tts-<language>-q8_0.gguf` (mount `/model.gguf`, bytes and SHA-256 from the recon); `languages` `{ "<tag>": "<english|french|german|greek|italian|portuguese|spanish>" }`; `voices` = every voice file in its `embeddings/` folder, `label` the name with a capital first letter, `file` with mount `/<id>.safetensors`; default `alba`, or the first voice when the folder has no `alba`; `args` `["--load-option","pocket_tts.language={language}","--request-option","voice_embedding_file=/{voice}.safetensors"]`; `features`, `licence`, `sampleRate`, `quality`, `referenceSpeed`, `phones`, `chunkChars` as the English entry has them now. The English entry keeps its id, so a stored English model stays stored.
  - **OmniVoice:** `languages` = the tool's output; `args` `["--num-inference-steps","16","--language","{language}"]`.
  - **Supertonic 3:** unchanged.

- [ ] **Step 5: Implement** the catalogue.js functions above, extend `validateCatalogue`, and move every caller to them: the Text tool and the book view fill their language list from `languagesFor(catalogue, deviceClass())` and their voice list from `fillVoices(select, entry, language)`; add-book.js uses `defaultLanguage`. Until Task 6 the Text tool and new books still use Supertonic 3.

- [ ] **Step 6: Run** `node --test "tests/**/*.test.mjs"` and `node tools/browser/run.mjs`. Expected: all unit tests pass; the browser checks have 0 failed.

- [ ] **Step 7: Commit**

```bash
git add site/catalogue.json site/js/catalogue/catalogue.js tools/omnivoice-languages.mjs site/js/ui/text-tool.js site/js/ui/book-view.js site/js/jobs/add-book.js tests/catalogue.test.mjs
git commit -s -m "feat: Kokoro, PocketTTS and OmniVoice speak their languages"
```

---

### Task 2: A voice can bring its own file

**Files:**
- Modify: `site/js/store/model-store.js`, `site/js/text/narration.js`, `site/js/jobs/convert-book.js`, the engine client or worker code that mounts `entry.files`, `site/js/ui/manage-view.js`, `tests/model-store.test.mjs`, `tests/narration.test.mjs`, `tests/convert-book.test.mjs`
- Every other place that reads `entry.files` (find them with `grep -rn "\.files" site/js`).

**Interfaces:**
- Consumes: `filesFor(entry, voiceId)` (Task 1).
- Produces: `store.ensure(entry, { voice, onProgress, signal })`, `store.isStored(entry, voice)`, `store.remove(entry)` (removes every file under `models/<id>/`, voice files included). `spaceNeeded({ textLength, entry, voice, modelStored })` and `bookSpaceNeeded` count `filesFor(entry, voice)`. The engine mounts `filesFor(entry, voice)`. `voice` is optional where an entry's voices have no file.

- [ ] **Step 1: Write the failing tests:**
  - `only the missing voice file downloads` (model-store): with the model file of `pocket-tts-fr-q8` stored and `alba` not, `ensure(entry, { voice: "alba" })` fetches one URL, the alba file, and `isStored(entry, "alba")` is then true while `isStored(entry, "anna")` is false.
  - `remove takes the voice files too`: after `ensure` with two voices, `remove(entry)` leaves nothing under `models/pocket-tts-fr-q8/`.
  - `the progress counts the voice file`: `onProgress` reports `totalBytes` = model file + voice file.
  - narration: `the engine gets the voice file` (the fake engine's mount list has `/alba.safetensors`); `spaceNeeded` with an unstored voice counts its bytes twice, like the model.
  - narration: `a stereo result is refused before encodeM4a` (plan 1 M6): a fake engine that returns 2 channels gives a NarrationError, and `encodeM4a` is not called.
  - convert-book: a book with voice `alba` mounts the voice file in every run.

- [ ] **Step 2: Run** the three test files. Expected: FAIL.

- [ ] **Step 3: Implement.** The OPFS path of a voice file is `models/<entry id>/<file name>`, like the model files, so the English `alba.safetensors` that plan 2 stored stays stored. Manage shows one row for each model with the bytes of every file under `models/<id>/`.

- [ ] **Step 4: Run** `node --test "tests/**/*.test.mjs"` and `node tools/browser/run.mjs`. Expected: all pass, 0 failed.

- [ ] **Step 5: Commit**

```bash
git add <the files you changed, by name>
git commit -s -m "feat: voices that bring their own file download it when they are used"
```

---

### Task 3: The device test

**Files:**
- Create: `site/js/device/gpu-score.js`, `site/js/device/device-result.js`, `site/js/device/reference.js`, `tests/device-result.test.mjs`, `tests/browser/stage-3.check.mjs`, `tests/browser/stage-3-device.mjs`

**Interfaces:**
- Produces:
  - `measureGpuScore({ seconds = 2, capSeconds = 10, signal }) -> Promise<number>` (browser only): a WGSL compute shader multiplies two 512 x 512 `f32` matrices (16 x 16 workgroups); it submits batches and waits for `queue.onSubmittedWorkDone()` until `seconds` have passed (never past `capSeconds`). Score = GFLOP/s = `2 * 512^3 * multiplies / elapsedSeconds / 1e9`, rounded to 0.1. A lost device or a pipeline error rejects with `DeviceTestError` (`code` `"lost"` or `"gpu"`).
  - `browserVersion(nav) -> Promise<string>`: the version of the first brand in `userAgentData.getHighEntropyValues(["fullVersionList"])` that is `Google Chrome`, `Microsoft Edge` or `Chromium`; else `Chrome/<x>` from `userAgent`; else `"unknown"`.
  - `deviceKey({ adapterInfo, browserVersion }) -> string`: `vendor|architecture|device|description|browserVersion`.
  - `loadDeviceResult(storage, key) -> { score, at } | null` (null when nothing is stored, the key differs, or the JSON is damaged); `saveDeviceResult(storage, { key, score, at })`. `storage` has `getItem` and `setItem` (localStorage); both functions catch its errors. The stored item is `wasmvoice.device`.
  - `REFERENCE_SCORE` (reference.js): the score of the owner's Mac (M5 Pro, Chrome 158), the median of 3 runs of `measureGpuScore` in the runner's headless Chrome. The catalogue's `referenceSpeed` values were measured on the same Mac.

- [ ] **Step 1: Write the failing tests** (`tests/device-result.test.mjs`):
  - `the key changes with the browser and the GPU`: two adapter infos that differ only in `architecture` give two keys; two browser versions give two keys.
  - `a stored result comes back for the same key`; `a result for another key is null`; `a damaged value is null` (`"{"`); `storage that throws` (a `getItem` and a `setItem` that throw): load gives null and save does not throw.
  - `browserVersion` reads `fullVersionList` (`158.0.8127.109`), falls back to `Chrome/158.0.0.0` in `userAgent`, then to `"unknown"`.

- [ ] **Step 2: Run** `node --test tests/device-result.test.mjs`. Expected: FAIL.

- [ ] **Step 3: Implement** `device-result.js` and `gpu-score.js`.

- [ ] **Step 4: Measure the reference.** Run `measureGpuScore()` 3 times in the runner's headless Chrome on this Mac (a scratch check, not committed), write the median into `reference.js` with a one-line comment (date, machine, Chrome version, headless), and put the 3 numbers in the report.

- [ ] **Step 5: Add the browser checks** (module `stage-3-device.mjs`, run by `stage-3.check.mjs`, like the stage 2 modules):
  - `the device test gives a score`: `measureGpuScore()` in the page returns a number above 0 in 1.5 to 4 seconds; a second run is within 30 % of the first.
  - `the time cap holds`: `measureGpuScore({ seconds: 30, capSeconds: 3 })` returns in less than 5 seconds.

- [ ] **Step 6: Run** the unit tests and `node tools/browser/run.mjs --only stage-3`. Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add site/js/device/gpu-score.js site/js/device/device-result.js site/js/device/reference.js tests/device-result.test.mjs tests/browser/stage-3.check.mjs tests/browser/stage-3-device.mjs
git commit -s -m "feat: a two-second GPU test gives the device score"
```

---

### Task 4: Speeds and the recommendation

**Files:**
- Create: `site/js/device/speeds.js`, `site/js/device/recommend.js`, `tests/speeds.test.mjs`, `tests/recommend.test.mjs`
- Modify: `site/js/text/narration.js`, `site/js/jobs/convert-book.js`, `site/js/app.js` (or `site/js/ui/books-tool.js`) to give each job the speed and to record the measured speed

**Interfaces:**
- Consumes: `modelsFor`, `REFERENCE_SCORE`, the device key (Task 3).
- Produces:
  - `estimateSpeed(entry, score) -> number`: `entry.referenceSpeed * score / REFERENCE_SCORE`, rounded to 0.1.
  - `speedOf(entry, { score, measured }) -> { speed, kind: "estimate" | "measured" | "unknown" }`: `measured[entry.id]` first; then the estimate; `"unknown"` (speed = `entry.referenceSpeed`) when there is no score.
  - `createSpeedStore(storage, key)`: `get() -> Record<modelId, number>`; `record(modelId, { audioSeconds, workSeconds })` stores `audioSeconds / workSeconds` when `audioSeconds >= 10`, else nothing. Stored item `wasmvoice.speeds` = `{ key, models: { <id>: { speed, at } } }`; another key reads as empty.
  - `recommend(catalogue, { purpose: "book" | "text", language, deviceClass, score, measured }) -> { rows: Row[], recommendedId: string | null }`, Row = `{ entry, speed, kind, fastEnough, bestQualitySlow }`. Spec 6.4: the candidates are `modelsFor`; `fastEnough` is speed >= 10 (book) or >= 3 (text); recommended = the highest `quality` that is fast enough, else the fastest. Order: the recommended first, then by quality (high first), then by speed. `bestQualitySlow` is true for one row only: the highest quality, when it is not fast enough. No candidate: `{ rows: [], recommendedId: null }`.
  - `deviceLabel({ book, text }) -> "fast" | "good for short texts" | "slow"`, from the two recommendations for the page's language: `fast` when the book's recommended row is fast enough, else `good for short texts` when the text's is, else `slow`.
  - `conversionSeconds({ textLength, speed }) -> number`: `textLength / 16 / speed` (16 characters for each second of audio, as in `planRuns`).
  - Jobs: `narrate` and `convertBook` get `speed` from `speedOf(...).speed` (not `entry.referenceSpeed`). Each job adds the page-side time of each engine run (from the run request to its last line; model downloads not included) and the audio seconds it made. A narration records at its end; a book records at the end of each chapter.

- [ ] **Step 1: Write the failing tests:**
  - recommend, the spec's own example (`score = REFERENCE_SCORE`, computer, English): for a book, `recommendedId` is `supertonic-3-f16`, Kokoro (11x) is fast enough, and OmniVoice is the one `bestQualitySlow`; for a text, `supertonic-3-f16` again, OmniVoice (1.6x) is not fast enough.
  - `a slow device gets the fastest`: `score = REFERENCE_SCORE / 10`, book: nothing is fast enough, `recommendedId` is `supertonic-3-f16` (3.2x, the fastest); text: `supertonic-3-f16` is fast enough (3.2 >= 3).
  - `French books`: the rows are Supertonic 3, Kokoro, `pocket-tts-fr-q8` and OmniVoice; no other PocketTTS entry.
  - `phones get no OmniVoice`: deviceClass `"phone"` has no OmniVoice row.
  - `no model speaks it`: language `"ja"` on a phone with a catalogue that has no Japanese model for phones gives `{ rows: [], recommendedId: null }`.
  - `a measured speed wins`: `measured = { "kokoro-82m-q8": 25 }` gives Kokoro speed 25, kind `"measured"`.
  - speeds: `record` ignores 9 seconds of audio; it stores 30 / 1.5 = 20; another key reads empty; a damaged value reads empty; storage that throws never throws to the caller.
  - `deviceLabel`: the three outcomes.

- [ ] **Step 2: Run** the two test files. Expected: FAIL.

- [ ] **Step 3: Implement**, then wire the jobs (the speed in, the measurement out). The narration and convert-book tests that pass a speed keep passing.

- [ ] **Step 4: Run** `node --test "tests/**/*.test.mjs"`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add site/js/device/speeds.js site/js/device/recommend.js tests/speeds.test.mjs tests/recommend.test.mjs <the job files you changed, by name>
git commit -s -m "feat: estimated and measured speeds, and the recommended model"
```

---

### Task 5: The first visit and the device line

**Files:**
- Create: `site/js/ui/intro.js`, `tests/browser/stage-3-intro.mjs`
- Modify: `site/index.html`, `site/css/app.css`, `site/js/app.js`, `tests/browser/stage-3.check.mjs`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces:
  - The top bar has `#device` (`This computer: fast`, `This phone: good for short texts`, …, from `deviceLabel` and `deviceClass()`) and a button `#device-again` (`Test again`).
  - `#intro` (shown only when there is no stored result for the current key): three short sentences: what the site does; that nothing leaves the device except the voice model files from Hugging Face; that a test of about two seconds comes now. Then `Testing this computer…` (or `this phone`), then the result line, and a button `#intro-start` (`Start`) that closes it.
  - `Test again` is off while a job runs (`queue.converting()` or the short-job flag, ruling P2-F3), because the engine shares the GPU.
  - The device score, the key and the speed store are given to the rest of the page (the Text tool and the books get the score and the measured speeds for `recommend`).
  - A test that fails (`DeviceTestError`) shows `The speed test did not work on this computer. Speeds are estimates.`; the page goes on with kind `"unknown"`.

- [ ] **Step 1: Build** the intro, the line and the button.

- [ ] **Step 2: Add the browser checks** (module `stage-3-intro.mjs`):
  - `the first visit tests the device`: on a fresh profile `#intro` shows, then `#device` says `This computer: fast` (on this Mac); `wasmvoice.device` is stored.
  - `the second visit does not test again`: a reload shows no `#intro`, and `#device` has its text less than 1 second after the page starts.
  - `a new browser version tests again`: change the stored key's version part (`localStorage`), reload: `#intro` shows again.
  - `Test again`: a click runs the test (the line shows `Testing this computer…`, then the result).

- [ ] **Step 3: Run** `node tools/browser/run.mjs`. Expected: 0 failed. The stage 1 and stage 2 checks must not wait for `#intro`: they close it, or set a stored result first (one helper in `tests/browser/helpers.mjs`).

- [ ] **Step 4: Commit**

```bash
git add site/js/ui/intro.js site/index.html site/css/app.css site/js/app.js tests/browser/stage-3.check.mjs tests/browser/stage-3-intro.mjs <helpers or checks you changed, by name>
git commit -s -m "feat: the first visit tests the device, and the top bar shows the result"
```

---

### Task 6: "Choose a voice" in the Text tool

**Files:**
- Create: `site/js/ui/choice.js`, `site/js/ui/voice-pane.js`, `tests/choice.test.mjs`, `tests/browser/stage-3-voices.mjs`
- Modify: `site/index.html`, `site/css/app.css`, `site/js/app.js`, `site/js/ui/text-tool.js`, `tests/browser/stage-3.check.mjs`

**Interfaces:**
- Consumes: `recommend`, `speedOf`, `voicesFor`, `defaultVoice`, `languagesFor`, `defaultLanguage`, `store.isStored`.
- Produces:
  - `choice.js`: `loadChoice(storage, purpose) -> { modelId, voice } | null`, `saveChoice(storage, purpose, { modelId, voice })` (item `wasmvoice.choice`, errors caught); `pickModel(catalogue, { purpose, language, deviceClass, choice, recommendation }) -> { modelId, voice } | null`: the stored choice when its model speaks the language, is allowed on this device class and still has the voice (else the model's `defaultVoice`); otherwise the recommended model with its `defaultVoice`; `null` when no model speaks the language.
  - `voice-pane.js`: `openVoicePane({ purpose, language, textLength?, current, onUse })` shows `#voice-pane` in the right column (like `#manage-pane`), titled `Choose a voice`, with the line `For a book in French` or `For a text in English`. One `.voice-row` for each row of `recommend`, in its order:
    - the model name; `.voice-badge` `Recommended` on the recommended row;
    - the speed: `<n>x real time (estimate)`, `(measured)`, or `speed unknown`;
    - the size in MB (`filesFor` with the row's default voice), and ` · on this device` when it is stored;
    - `<n> languages`; the licence link; `Personal use only` when `licence.personalUseOnly`;
    - `Best quality, slow on this computer` (or `phone`) when `bestQualitySlow`;
    - when no row is fast enough and `textLength` is given: `About <h> h <m> min for this book` (`conversionSeconds`) on the recommended row;
    - a voice select (`voicesFor`, the default selected; the current voice on the current model's row) and a button `.voice-use` `Use this voice`.
    - `#voice-close` (`Close`) goes back to the pane that was open before. With no rows: `No voice on this computer speaks <Language>.` (or `phone`).
  - Text tool: the model line (`Voice model: <name> (<licence>)`) gets a button `#change-voice` (`Change voice`). The language list is `languagesFor`; on a language change, when the current model does not speak it, the tool takes `pickModel` for text. `Use this voice` sets the Text tool's model and voice, saves the choice for `text`, and closes the pane. The tool's start values: `defaultLanguage`, then `pickModel`.
  - `make` in app.js uses the Text tool's current entry and voice (no fixed `MODEL_ID` for texts).

- [ ] **Step 1: Write the failing tests** (`tests/choice.test.mjs`): `a stored choice is used when it speaks the language`; `a choice for a model that is gone gives the recommendation`; `a choice whose voice is gone keeps the model with its default voice`; `a choice the phone cannot use gives the recommendation`; `no model speaks it gives null`; `storage that throws` and `a damaged value` give null and never throw.

- [ ] **Step 2: Run** `node --test tests/choice.test.mjs`. Expected: FAIL. Then implement and run it again: PASS.

- [ ] **Step 3: Build** the pane and the Text tool changes.

- [ ] **Step 4: Add the browser checks** (module `stage-3-voices.mjs`):
  - `the catalogue shows the four models` (acceptance 8): Text tool, English, `Change voice`: 4 rows, the first is Supertonic 3 with `Recommended`; every row has a speed with `(estimate)`, a size in MB, a number of languages and a licence link; the OmniVoice row has `Personal use only` and `Best quality, slow on this computer`.
  - `a chosen voice makes the narration`: choose Kokoro, voice `af_bella`, `Use this voice`; the model line says Kokoro; a narration of about 250 characters is ready; open the pane again: the Kokoro row's speed says `(measured)`.
  - `the choice stays`: reload; the Text tool still has Kokoro and `af_bella`.
  - `a language the model does not speak`: with Kokoro chosen, choose Korean: the model line changes to Supertonic 3 (Kokoro has no Korean).

- [ ] **Step 5: Run** `node tools/browser/run.mjs`. Expected: 0 failed.

- [ ] **Step 6: Commit**

```bash
git add site/js/ui/choice.js site/js/ui/voice-pane.js tests/choice.test.mjs tests/browser/stage-3-voices.mjs site/index.html site/css/app.css site/js/app.js site/js/ui/text-tool.js tests/browser/stage-3.check.mjs
git commit -s -m "feat: choose a voice from the models that speak the language"
```

---

### Task 7: A book gets its own model

**Files:**
- Modify: `site/js/jobs/add-book.js`, `site/js/ui/books-tool.js`, `site/js/ui/book-view.js`, `site/js/store/shelf.js` (`resetBook` takes `modelId`), `site/js/app.js`, `tests/add-book.test.mjs`, `tests/shelf.test.mjs`, `tests/browser/stage-3.check.mjs`
- Create: `tests/browser/stage-3-books.mjs`

**Interfaces:**
- Consumes: `pickModel` (purpose `book`), `openVoicePane`, Task 12's voice-change question in the book view (plan 2).
- Produces:
  - A new book takes `pickModel(catalogue, { purpose: "book", language: <book language>, … })`. When it is `null`, the book is added as plan 2 adds a book in a language the voice cannot speak ("paused" with the language message).
  - The book view's model line gets a button `#book-change-voice` (`Change voice`). It opens the pane for `book`, the book's language and its text length. `Use this voice` goes through the same path as a voice change in the book view (the same question when parts are done; `shelf.resetBook(id, { modelId, voice, language, chunkCounts })`), and saves the choice for `book`.
  - A book whose model or voice is no longer in the catalogue shows `This voice is no longer available. Choose another voice.` with `Change voice`; Continue is hidden.
  - The book view's voice list is `voicesFor(<book model>, <book language>)`.

- [ ] **Step 1: Write the failing tests:** add-book `a French book gets the recommended French model` (with a fake recommendation), `a stored book choice is used`, `no model speaks it: the book is paused with the language message`; shelf `resetBook changes the model`.

- [ ] **Step 2: Run** them. Expected: FAIL. Implement; run: PASS.

- [ ] **Step 3: Add the browser checks** (module `stage-3-books.mjs`):
  - `a French book offers only French voices` (acceptance 7): drop a French EPUB (`tests/helpers/epub.mjs`, `dc:language` `fr`); `Change voice` in its view: the rows are Supertonic 3, Kokoro, PocketTTS (the French one, from its voice list) and OmniVoice; no row speaks only English.
  - `a book converts with the chosen model`: choose Kokoro `ff_siwis`; chapter 1 becomes ready; the stored item has `modelId` `kokoro-82m-q8` and `voice` `ff_siwis`.
  - `a book whose model is gone`: change a stored book's `modelId` to `gone-model` in its `meta.json`, reload: the book view says `This voice is no longer available. Choose another voice.`

- [ ] **Step 4: Run** `node --test "tests/**/*.test.mjs"` and `node tools/browser/run.mjs`. Expected: all pass, 0 failed.

- [ ] **Step 5: Commit**

```bash
git add <the files above, by name>
git commit -s -m "feat: each book gets the best model for its language, and can change it"
```

---

### Task 8: The language of a text or a TXT book

**Files:**
- Create: `site/js/text/language-guess.js`, `tests/language-guess.test.mjs`, `tests/browser/stage-3-language.mjs`
- Modify: `site/js/jobs/add-book.js`, `site/js/ui/text-tool.js`, `tests/browser/stage-3.check.mjs`

**Interfaces:**
- Produces:
  - `scriptLanguage(text) -> string | null` (pure): over the letters of the first 2000 characters, the script that has more than half of them gives: Hangul `ko`; Hiragana or Katakana (at least 10 % of the letters) `ja`; Han without kana `zh`; Greek `el`; Devanagari `hi`; Arabic `ar`; Cyrillic `uk` when it has one of `і ї є ґ`, else `ru`. Latin and other scripts: `null`.
  - `guessLanguage(text, { detector, navigatorLanguage }) -> Promise<{ language, source: "detector" | "script" | "browser" }>`: `detector` is the global `LanguageDetector` or undefined. It is used only when `await detector.availability()` is `"available"`; then the top result of `detect` with confidence at least 0.6 gives its primary tag. Else `scriptLanguage`; else the primary tag of `navigatorLanguage`.
  - A TXT book (no language in the file) takes `guessLanguage` of its first 2000 characters. The Text tool guesses the language 500 ms after the text changes, while the person has not chosen a language by hand since the text was last empty, and only when `languagesFor` has the guess.

- [ ] **Step 1: Write the failing tests:** `scriptLanguage` for Korean, Japanese (with kana), Chinese, Greek, Hindi, Arabic, Ukrainian, Russian, English (`null`), and text with less than half in one script (`null`); `guessLanguage` with a fake detector: `"available"` and confidence 0.9 gives source `detector`; `"downloadable"` never calls `create`; confidence 0.4 falls through to the script; no detector and Latin text gives the browser's language.

- [ ] **Step 2: Run** `node --test tests/language-guess.test.mjs`. Expected: FAIL. Implement; run: PASS.

- [ ] **Step 3: Add the browser checks** (module `stage-3-language.mjs`):
  - `a Greek TXT book is Greek`: a TXT file of Greek text; the stored book has `language` `el`.
  - `the Text tool follows the text`: paste Korean text; after one second the language select says Korean; the person then chooses English; new text does not change it.

- [ ] **Step 4: Run** all tests and `node tools/browser/run.mjs`. Expected: 0 failed.

- [ ] **Step 5: Commit**

```bash
git add site/js/text/language-guess.js tests/language-guess.test.mjs tests/browser/stage-3-language.mjs site/js/jobs/add-book.js site/js/ui/text-tool.js tests/browser/stage-3.check.mjs
git commit -s -m "feat: a text or a TXT book gets its language from its letters"
```

---

### Task 9: Every model and language makes audio

**Files:**
- Create: `tools/fill-mirror.mjs`, `site/js/text/samples.js`, `tests/fill-mirror.test.mjs`, `tests/browser/stage-3-speak.check.mjs`
- Modify: `site/catalogue.json` only if a language fails (see Step 5)

**Interfaces:**
- Produces:
  - `node tools/fill-mirror.mjs [--mirror <dir>] [--all-voices] <model id>...`: for each entry, downloads `entry.files` and the default voice's file of each language (every voice file with `--all-voices`) from its `https://huggingface.co/...` URL into `<dir>/<path after /resolve/<commit>/>` (default dir: the runner's `MIRROR_DIR`). It refuses any other host, checks the SHA-256, skips a file with the right size and hash, and prints each file's MB. `fileTarget(url, dir) -> string` is exported and tested.
  - `samples.js`: `SAMPLES: Record<string, string>`, one plain sentence of 60 to 120 characters for each language that Supertonic 3, Kokoro and PocketTTS speak (the union), and `sampleFor(language) -> string` (the English sentence when there is none).

- [ ] **Step 1: Write the failing test** `tests/fill-mirror.test.mjs`: `fileTarget` of the French PocketTTS URL is `<dir>/PocketTTS-GGUF/french/pocket-tts-french-q8_0.gguf`; a URL on another host throws. Run: FAIL. Implement; run: PASS.

- [ ] **Step 2: Fill the mirror:** `node tools/fill-mirror.mjs pocket-tts-fr-q8 pocket-tts-de-q8 pocket-tts-el-q8 pocket-tts-it-q8 pocket-tts-pt-q8 pocket-tts-es-q8 pocket-tts-en-q8`. Put its output in the report.

- [ ] **Step 3: Add `stage-3-speak.check.mjs`** (its own Chrome; timeout for the whole file at least 20 minutes): for each entry of the catalogue and each language it speaks (OmniVoice: only `en`, `fr` and `zh`), with that language's default voice: in the Text tool choose the language, choose the model in the voice pane, paste `sampleFor(language)`, Make, wait for `The narration is ready.`; the stored WAV is at least 0.5 seconds long and its RMS is above silence (`tools/browser/audio-check.mjs`). One PASS line for each pair (`Kokoro fr ff_siwis: 3.4 s`).

- [ ] **Step 4: Run** `node tools/browser/run.mjs --only stage-3-speak`.

- [ ] **Step 5: A pair that fails** because of the engine (for example a PocketTTS language that has no text-cleanup table): remove that language (or that entry) from the catalogue, run again, and report it with the engine's error. Do not change the engine.

- [ ] **Step 6: Commit**

```bash
git add tools/fill-mirror.mjs site/js/text/samples.js tests/fill-mirror.test.mjs tests/browser/stage-3-speak.check.mjs <site/catalogue.json if changed>
git commit -s -m "test: every model and language makes audio in the browser"
```

---

### Task 10: Listen to a voice

**Files:**
- Modify: `site/js/ui/voice-pane.js`, `site/js/app.js` (or the module that owns the short jobs), `site/css/app.css`, `tests/browser/stage-3-voices.mjs`

**Interfaces:**
- Consumes: `sampleFor`, `queue.runShort`, `narrate` (or the engine path it uses), the model store.
- Produces (spec 6.10): each `.voice-row` has a button `.voice-listen` (`Listen`). It makes `sampleFor(language)` with the row's model and selected voice as a short job (one engine at a time, first at the next run boundary), and plays it in the pane. While it works the button says `Stop` and stops the job when clicked; the row shows `Getting the voice model: …` when the files download. The sample is not saved on the shelf and leaves no file in OPFS.

- [ ] **Step 1: Build** it.

- [ ] **Step 2: Add the browser check** `Listen plays a sample` in `stage-3-voices.mjs`: open the pane, choose Supertonic 3 voice `M2`, `Listen`: an audio element in the pane plays (its `currentTime` grows); the shelf list has the same items as before; OPFS has no new file under `shelf/`.

- [ ] **Step 3: Run** `node tools/browser/run.mjs`. Expected: 0 failed.

- [ ] **Step 4: Commit**

```bash
git add site/js/ui/voice-pane.js site/js/app.js site/css/app.css tests/browser/stage-3-voices.mjs
git commit -s -m "feat: listen to a voice before you choose it"
```

---

### Task 11: All checks and the stage 3 hand list

**Files:**
- Create: `docs/try/stage-3.md`

- [ ] **Step 1: Run every check**

```bash
node --test "tests/**/*.test.mjs"
for f in site/js/*.js site/js/*/*.js; do node --check "$f"; done
node tools/browser/run.mjs
```

Expected: all unit tests pass; no syntax error; the last line of the browser run says `0 failed`. Put the totals in the report.

- [ ] **Step 2: Write `docs/try/stage-3.md`**: a short list of what needs eyes or ears; the runner covers the clicks. Start the page as in `docs/try/stage-1.md` ("Before you start", port 8590). One step and its expected result on each line:
  1. In your own Chrome, open `http://127.0.0.1:8590/` in a new profile (or clear the site's data). Expected: the introduction, a test of about two seconds, then `This computer: fast` in the top bar. A reload does not test again.
  2. `Change voice` in the Text tool. Expected: four models, Supertonic 3 recommended, OmniVoice with `Personal use only` and `Best quality, slow on this computer`; the page looks calm and readable.
  3. `Listen` to three voices of different models. Expected: clear speech; each sample sounds like its voice.
  4. Drop a French EPUB, choose Kokoro `ff_siwis`, then try PocketTTS French on a second copy. Expected: French speech from both.
  5. Paste a Chinese paragraph in the Text tool. Expected: the language becomes Chinese; Kokoro `zf_xiaobei` reads it in Mandarin.
  6. After a narration with a model, open `Change voice`. Expected: that model's speed says `(measured)`, and the number is close to the estimate.
  7. On the phone (when it is connected): the first visit. Expected: `This phone: …`, and no OmniVoice in `Change voice`.

- [ ] **Step 3: Commit**

```bash
git add docs/try/stage-3.md
git commit -s -m "docs: the stage 3 hand list"
```

Stage 3 is complete. There is no stop: the build goes on to stage 4.
