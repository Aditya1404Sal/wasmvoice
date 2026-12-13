# wasmvoice Plan 4: Your own voice. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person records about 15 seconds of their voice, or drops a clip, ticks the consent box, and gets a saved voice that PocketTTS and OmniVoice speak with, for texts and for books. OmniVoice can also make a voice from a short description. The voice stays on the device; Manage can remove it.

**Architecture:** Same split as plans 1-3. New pure parts: the voice store (OPFS `voices/<id>/`) and the voice options of an entry (built-in voices plus the person's voices). New browser parts: the clip from a file or the microphone (decode, 24000 Hz mono, at most 15 s), the "Add your voice" form, the engine runs that prepare a PocketTTS voice file, and the Manage list of voices.

**Tech Stack:** JavaScript ES modules with JSDoc types, HTML, CSS. `getUserMedia` + `MediaRecorder` for the microphone; `OfflineAudioContext` to decode and resample. OPFS for the voices.

**Spec:** `docs/specs/2026-12-12-wasmvoice-v1-design.md`. Stage 4 is section 8 ("your own voice"). The binding sections are 6.8 (Manage: voices), 6.10 (all of it) and 6.12, and acceptance item 9 of section 7. Read the spec before you start a task.

**Engine facts** (audio.cpp 5c3becb, `app/cli/args.cpp`, `app/cli/main.cpp`, `src/models/omnivoice/loader.cpp`; the stage 0 lab at `site/lab/lab.js:198-248` already calls them):
- PocketTTS prepares a voice in its own run: `--task clon --family pocket_tts --model /model.gguf --backend webgpu --threads 1 --voice-ref /ref.wav --voice-state-out /voice.safetensors` (collect `/voice.safetensors`; not with batch input). The narration then mounts it and passes `--request-option voice_embedding_file=/voice.safetensors`.
- OmniVoice takes the clip on every run: `--voice-ref /ref.wav`, an optional transcript `--request-option reference_text=<text>`, and a voice from a description `--instruct <text>`.

**Scope and order:** Branch `build/plan-4`, made from the final head of `build/plan-3`. Stage 0 never ran the cloning checks (the owner skipped them on 2026-12-13), so Task 1 checks them first. If cloning does not work in the browser build, the build stops there and the choice goes to the owner (spec section 8, stage 0 rule). Otherwise there is no stop: after Task 7 the build goes on to stage 5. `docs/try/stage-4.md` joins the one hand test at the end of stage 5.

## Global Constraints

- Everything in plan 3's Global Constraints still holds.
- A voice is saved only with the consent tick: "This is my own voice, or I have the permission of the speaker." Without it, the save button stays off, and the voice store refuses to save (spec 6.10).
- Voice clips, transcripts, descriptions and PocketTTS voice files stay in OPFS under `voices/`; nothing about a voice is sent anywhere (spec 6.10, 6.12).
- A clip is mono 24000 Hz WAV, at most 15 seconds (the longer part is cut). OmniVoice uses at most 15 s anyway (spec 6.10).
- A PocketTTS voice file is made with the same entry's model file it is used with (one file for each PocketTTS entry, made on first use). The preparation is an engine run: it goes through the job queue like a short job (one engine at a time, the Web Lock).
- Supertonic 3 and Kokoro cannot use a person's voice; the page says so where the person would choose one (spec 6.10).
- The browser checks use Chrome's fake microphone (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`); no check uses a real microphone.

## Review Focus

1. A clip that is too short (under 3 s), silent, not audio, or longer than 15 s. Expected: a plain message for the first three; the longer clip is cut to 15 s. (Task 3: "a short clip", "a file that is not audio", "a long clip is cut")
2. The microphone is refused or missing. Expected: a plain message, and dropping a clip still works. (Task 3: "no microphone")
3. A voice removed while a book or a stored choice uses it. Expected: the book says the voice is no longer available (plan 3 Task 7 path); the Text tool falls back to the recommendation. (Task 6: "a removed voice")
4. A PocketTTS preparation run that fails or is stopped. Expected: no half voice file; the next use prepares again. (Task 4: "a failed preparation leaves no file")
5. Two tabs: one removes a voice that the other uses. Expected: the other tab's next job says the voice is no longer available; nothing crashes. (Task 5: "the voice is gone at run time")

## File Structure

```
tests/browser/stage-4.check.mjs  stage-4-*.mjs      Tasks 1, 3-7   one Chrome, check modules
site/js/voices/voice-store.js                        Task 2   OPFS voices/<id>/: meta.json, clip.wav, state-<entry>.safetensors
site/js/voices/clip.js                               Task 3   a clip from a file or the microphone (the lab imports it)
site/js/voices/voice-options.js                      Task 4   built-in + own voices of an entry; engine files and args for a voice
site/js/ui/own-voice-form.js                         Task 5   "Add your voice"
site/js/ui/manage-view.js                            Task 6   the Voices list
docs/try/stage-4.md                                  Task 7
```

---

### Task 1: Cloning works in the browser

**Files:**
- Create: `tests/browser/stage-4.check.mjs`, `tests/browser/stage-4-clone.mjs`
- Modify: `tools/browser/cdp.mjs` (the two fake-microphone flags for every Chrome the runner starts)

**Interfaces:** Consumes the engine client (`site/js/engine/engine-client.js`) and the lab's call shapes (`site/lab/lab.js:218-248`). Produces nothing for the site; it proves the engine options.

- [ ] **Step 1: Write the checks** (module `stage-4-clone.mjs`). A reference clip is made in the page with Supertonic 3 (voice F1, about 10 seconds of English), resampled to 24000 Hz mono WAV (the lab's `clipWav` way). Then, with the engine client in the page:
  - `PocketTTS prepares a voice`: a `clon` run with `pocket-tts-en-q8` gives `/voice.safetensors` of more than 1 MB.
  - `PocketTTS speaks with it`: a batch run of two English lines with `voice_embedding_file=/voice.safetensors` makes audio longer than 1 s and above silence.
  - `a French PocketTTS voice`: the same two steps with `pocket-tts-fr-q8` and a French line.
  - `OmniVoice speaks with a clip`: a batch run with `--voice-ref /ref.wav` and `--request-option reference_text=<the clip's text>` makes audio.
  - `OmniVoice speaks from a description`: a batch run with `--instruct "female, young adult, moderate pitch"` makes audio.
  Log each run's seconds.
- [ ] **Step 2: Run** `node tools/browser/run.mjs --only stage-4`. Expected: 5 passed.
- [ ] **Step 3: If a check fails because of the engine,** stop: report the failing option, the engine's log and what you tried. Do not work around it, and do not commit a skipped check.
- [ ] **Step 4: Commit** `test: voice cloning works in the browser build`.

---

### Task 2: The voice store

**Files:** Create `site/js/voices/voice-store.js`, `tests/voice-store.test.mjs`.

**Interfaces:**
- Produces `createVoiceStore({ storage })` (the Storage interface of `model-store.js`) with:
  - `add({ name, kind: "clip" | "description", clipWav?, transcript?, description?, consent }) -> Promise<Voice>`: refuses with `VoiceError("consent")` unless `consent === true`; a `"clip"` voice needs `clipWav`, a `"description"` voice needs a non-empty `description` (at most 300 characters). Writes `voices/<id>/clip.wav` (clip voices) and `voices/<id>/meta.json` last. `id` is a new random id.
  - `list() -> Promise<Voice[]>` (newest first; skips a folder whose `meta.json` is missing or damaged), `get(id)`, `clipOf(id) -> Promise<Blob>`, `remove(id)` (every file of the voice), `bytesOf(id)`.
  - `statePath(id, entryId) -> string` (`voices/<id>/state-<entryId>.safetensors`), `hasState(id, entryId)`, `saveState(id, entryId, bytes)` (writes to a temporary name, then the real name).
  - `Voice = { id, name, kind, transcript?, description?, clipSeconds?, createdAt }`.
- [ ] **Step 1: Write the failing tests:** `no consent, no voice`; `a clip voice is listed with its name`; `a description voice needs a description`; `remove takes every file`; `a damaged meta.json is skipped`; `a state file is per entry`; `a failed state write leaves no state` (a storage fake whose write throws).
- [ ] **Step 2: Run** them (FAIL), **implement**, run again (PASS).
- [ ] **Step 3: Commit** `feat: the voice store keeps a person's voices on the device`.

---

### Task 3: A clip from a file or the microphone

**Files:** Create `site/js/voices/clip.js`, `tests/browser/stage-4-clip.mjs`. Modify `site/lab/lab.js` (import `clipFromBytes` instead of its own `clipWav` code), `tests/browser/stage-4.check.mjs`.

**Interfaces:**
- `clipFromBytes(bytes) -> Promise<{ wav: Uint8Array, seconds: number }>`: decodes any audio the browser can decode, mixes to mono, resamples to 24000 Hz, cuts to 15 s. Throws `ClipError` with `code` `"audio"` (cannot decode), `"short"` (under 3 s) or `"silent"` (RMS below 0.005).
- `recordClip({ seconds = 15, signal, onTick }) -> Promise<{ wav, seconds }>`: `getUserMedia({ audio: true })`, `MediaRecorder` for `seconds` (or until `signal` aborts after at least 3 s), then `clipFromBytes`. Throws `ClipError("microphone")` when the permission is refused or there is no microphone. Every track is stopped at the end.
- [ ] **Step 1: Add the browser checks:** `a long clip is cut` (a 20 s WAV made in the page gives 15 s); `a short clip` (2 s: code `short`); `a file that is not audio` (code `audio`); `a silent clip` (code `silent`); `the microphone records` (fake microphone, 4 s: a clip of about 4 s); `no microphone` (deny the permission with CDP `Browser.setPermission` `audioCapture` `denied`: code `microphone`).
- [ ] **Step 2: Implement**, run `--only stage-4`, then the stage 0 lab still loads (`node tools/browser/run.mjs` all: 0 failed).
- [ ] **Step 3: Commit** `feat: a voice clip from a file or the microphone`.

---

### Task 4: An entry's voices, built in and the person's own

**Files:** Create `site/js/voices/voice-options.js`, `tests/voice-options.test.mjs`. Modify `site/js/text/narration.js`, `site/js/jobs/convert-book.js`, `site/js/catalogue/catalogue.js` (only if `engineArgs` needs a hook), the tests of both job modules.

**Interfaces:**
- Own voice ids are `own:<voice id>`.
- `voiceOptions(entry, language, ownVoices) -> { builtIn: Voice[], own: Voice[] }`: `builtIn` = `voicesFor(entry, language)`; `own` = clip voices when `entry.features.clone`, plus description voices when `entry.features.design`; empty for Supertonic 3 and Kokoro.
- `voiceRun({ entry, language, voiceId, voiceStore, prepare }) -> Promise<{ files, args }>`: for a built-in voice, `filesFor` + `engineArgs` as today. For `own:<id>`:
  - PocketTTS: the state file `statePath(id, entry.id)`; when it is missing, `prepare(entry, clipBlob)` runs the `clon` run (Task 1's shape) and `saveState` stores it. Files: the model + `{ mount: "/voice.safetensors" }`; args: `engineArgs(entry, …)` with the built-in voice part replaced by `voice_embedding_file=/voice.safetensors`.
  - OmniVoice clip voice: files + `{ mount: "/ref.wav" }`; args + `--voice-ref /ref.wav`, and `--request-option reference_text=<transcript>` when the voice has one.
  - OmniVoice description voice: args + `--instruct <description>`.
  - A voice id that the store does not have: `VoiceError("gone")`.
- `narrate` and `convertBook` take their files and args from `voiceRun`; the preparation run is inside the same job (so inside the lock).
- [ ] **Step 1: Write the failing tests:** `Supertonic has no own voices`; `PocketTTS lists clip voices, not description voices`; `OmniVoice lists both`; `a PocketTTS own voice is prepared once` (a fake `prepare` is called on the first run only); `a failed preparation leaves no file` (prepare throws: no state saved, the job fails with the error); `OmniVoice gets the clip and its transcript`; `a description voice gets --instruct`; `the voice is gone at run time` (`VoiceError("gone")`, the narration fails with the plain message, the book chapter fails).
- [ ] **Step 2: Run** (FAIL), **implement**, run (PASS); `node tools/browser/run.mjs`: 0 failed.
- [ ] **Step 3: Commit** `feat: PocketTTS and OmniVoice speak with a person's own voice`.

---

### Task 5: "Add your voice"

**Files:** Create `site/js/ui/own-voice-form.js`, `tests/browser/stage-4-form.mjs`. Modify `site/index.html`, `site/css/app.css`, `site/js/ui/voice-pane.js`, `site/js/ui/text-tool.js`, `site/js/ui/book-view.js`, `site/js/app.js`, `tests/browser/stage-4.check.mjs`.

**Interfaces:**
- The voice pane: each row whose model can use the person's voices shows them under `Your voices` in its voice select (after the built-in voices), and a button `.voice-add` (`Add your voice`). The OmniVoice row also has `.voice-describe` (`Describe a voice`). Rows of Supertonic 3 and Kokoro show `This model cannot use your own voice.`
- `#own-voice` (a pane like `#voice-pane`):
  - A text to read aloud, about 15 seconds in the language of the pane (`SAMPLES`-style text from `site/js/text/samples.js`, three sentences; English when there is none).
  - `#own-record` (`Record 15 seconds`, with a countdown; a second click stops after 3 s), or a drop zone / file input `#own-file` for a clip.
  - `#own-transcript` (optional, `What the clip says`, shown for a dropped clip).
  - `#own-name` (default `My voice`), `#own-consent` (checkbox, the exact sentence of the global constraints), `#own-save` (`Save the voice`), disabled until a clip exists AND the box is ticked. `#own-cancel` (`Cancel`).
  - For `Describe a voice`: `#own-description` (`For example: female, young adult, moderate pitch`), the same name, consent box and save button; no clip.
  - Clip errors and the microphone error show plain sentences (`The clip is too short. Record at least 3 seconds.`, `This file is not audio the browser can read.`, `The clip is silent.`, `The page cannot use the microphone. You can drop a clip instead.`).
  - Saving adds the voice, selects it in the row it came from, and goes back to the voice pane.
- [ ] **Step 1: Build** it.
- [ ] **Step 2: Add the browser checks** (acceptance 9):
  - `without the tick the save button stays off`: record 4 s with the fake microphone: `#own-save` is disabled; tick: enabled; untick: disabled.
  - `a recorded voice speaks with PocketTTS`: record, tick, save as `Test voice`; in the Text tool choose PocketTTS with `Test voice`, make a narration of two English sentences: it becomes ready, and its audio is above silence.
  - `a described voice speaks with OmniVoice`: describe `male, older, low pitch`, tick, save; choose it on the OmniVoice row; a one-sentence narration becomes ready.
  - `Supertonic cannot use your own voice`: the Supertonic 3 row shows the sentence and no `Add your voice`.
- [ ] **Step 3: Run** `node tools/browser/run.mjs`: 0 failed.
- [ ] **Step 4: Commit** `feat: add your own voice, with the consent tick`.

---

### Task 6: Voices in Manage, and voices that are gone

**Files:** Modify `site/js/ui/manage-view.js`, `site/js/ui/books-tool.js` (or book-view.js), `site/js/ui/text-tool.js`, `site/js/ui/choice.js`, `tests/browser/stage-4-manage.mjs`, `tests/choice.test.mjs`.

**Interfaces:**
- Manage gets a fourth list `Voices` (`#manage-voices`): name, kind (`your recording` or `from a description`), size in MB (clip and state files), `Remove` with the confirm `Remove the voice "<name>"? Books that use it can choose another voice.`
- `pickModel` treats a stored choice with an `own:` voice that the store no longer has like a voice that is gone (the model with its default voice).
- A book whose voice is gone shows the plan 3 Task 7 message (`This voice is no longer available. Choose another voice.`) with `Change voice`.
- [ ] **Step 1: Write the failing test** in `tests/choice.test.mjs`: `a removed own voice gives the default voice`. Implement; PASS.
- [ ] **Step 2: Add the browser checks:** `Manage lists and removes a voice` (the voice from Task 5's check is listed with its size; Remove; the list and `#storage` change); `a book whose voice was removed` (a short book converted with an own voice; remove the voice; the book view shows the message).
- [ ] **Step 3: Run** `node tools/browser/run.mjs`: 0 failed.
- [ ] **Step 4: Commit** `feat: Manage removes voices, and books know when their voice is gone`.

---

### Task 7: All checks and the stage 4 hand list

**Files:** Create `docs/try/stage-4.md`.

- [ ] **Step 1: Run every check** (`node --test "tests/**/*.test.mjs"`, `node --check` on every site module, `node tools/browser/run.mjs`). Expected: the last line says `0 failed`.
- [ ] **Step 2: Write `docs/try/stage-4.md`:** one step and its expected result on each line, for the owner's ears and eyes:
  1. `Add your voice` on the PocketTTS row, record yourself reading the text, tick, save. Expected: the voice is in the list; a narration with it sounds like you.
  2. The same voice with OmniVoice (`Add your voice` on its row, or drop the same clip). Expected: closer to your voice than PocketTTS, and slower to make.
  3. Drop a clip of another person whom you have permission for, without a transcript. Expected: it saves and speaks.
  4. `Describe a voice` with OmniVoice. Expected: a voice that matches the description.
  5. Remove a voice in Manage. Expected: it is gone, and the storage line changes.
  6. The page never asks for the microphone before you click `Record`.
- [ ] **Step 3: Commit** `docs: the stage 4 hand list`.

Stage 4 is complete. There is no stop: the build goes on to stage 5.
