# wasmvoice, first version: design

Status: approved by the owner on 2026-12-12. A reviewer read this document as a builder; its findings are included.

Two labels are used in this document:

- **Owner decision**: the owner said it or selected it.
- **Designer's call**: the designer filled it in. The owner can change it.

## 1. Intent

wasmvoice is a website that turns text into speech inside the person's browser. No server makes the speech, and the book, the text and the voice recordings do not leave the device.

The owner wants it for himself first, and then free for everyone, with open source code on GitHub. He started from the VoiceStudio desktop app and asked for the same kind of tool without an install.

The first version has two tools:

1. **Audiobooks.** A person drops an EPUB, PDF or TXT file and gets an audiobook with chapters.
2. **Text.** A person pastes text and gets one audio file. This also covers a narration script for a video.

A third tool, **timed narration from subtitles** (SRT or VTT in, one audio track out), is version 2. This design must leave room for it, but it does not build it.

## 2. Goals, non-goals, anti-goals

### Goals

1. A person converts a full book to an M4B file with chapter marks, in the browser.
2. Each completed chapter plays in the page while the other chapters convert.
3. Converted books and narrations stay on a shelf in the browser, and a conversion continues after a reload.
4. A person selects a voice model from a catalogue. Each entry shows its speed on this device, size, languages, features and licence.
5. A device test runs on the first visit. Its result is stored, and the site recommends a model for each purpose.
6. The site narrates text in the language of the text, and offers only models that support that language.
7. A person can use their own voice, with the models that support voice cloning.
   - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.
8. The site works in Chrome-type browsers that have the necessary features (section 3). It is tested on the owner's Mac and on his Android phone.

### Non-goals for the first version

- Timed narration from subtitles (version 2).
- Video files in or out, and dubbing.
- Safari, Firefox, iPhone and iPad. They get a clear message.
- Tests on Windows and Linux before the release (see section 3).
- Listening while the current chapter converts (true streaming).
- More than one voice in one book.
- Scanned PDF files (no text recognition).
- Translation of the text, and a translated interface. The interface is English.
- Accounts, sync between devices, and any server-side work.
- A faster GPU matrix program. This is a separate later item (see section 5.3).

### Anti-goals: these make the site a failure, also if it works

- A book, a text or a voice recording goes to a server.
- The site shows a speed that is not an estimate or a measurement for this device.
- A person can clone a voice without the consent step.
  - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.
- The first load becomes heavy because of models that the person does not use.
- The site makes income while it offers a non-commercial model, or hides a model's licence.

## 3. Constraints

### Licences

| Part | Licence | Effect |
|---|---|---|
| audio.cpp (the engine) | Apache-2.0 | We can build on it and ship it. |
| eSpeak-ng (Kokoro needs it for pronunciation) | GPL-3.0-or-later | It is linked into the engine file for Kokoro only. That one file is distributed under GPL-3.0 terms. Our own source code can stay Apache-2.0. |
| Supertonic 3 weights | BigScience OpenRAIL-M | Commercial use is permitted. Its use rules must be shown and passed on. |
| Kokoro 82M weights | Apache-2.0 | No limit of note. |
| PocketTTS weights | CC-BY-4.0 | Credit is required. |
| OmniVoice weights | CC-BY-NC | Non-commercial. The catalogue marks it "personal use only". The model card forbids voice cloning without permission. |
| FFmpeg, its native AAC encoder only (added 2026-12-13) | LGPL-2.1-or-later | It is built from unmodified source of a pinned release into its own wasm file. That one file is distributed under LGPL terms, with the licence text, the version and the build script. Our own source code can stay Apache-2.0. |

- **Owner decision:** the site is free and its code is open source. It has no ads and no paid tier while it offers a non-commercial model.
- **Designer's call:** our code is Apache-2.0, the same as the engine.
- The site does not host model weights. The browser gets them from Hugging Face (see 6.3). A notices page lists each model, its source and its licence.

### Browser and computers

- The engine needs WebGPU with the `shader-f16` feature, JavaScript Promise Integration (JSPI), threads (cross-origin isolation) and wasm SIMD. Only Chrome-type browsers have all of these today.
- The audio output does not use the browser's AAC encoder. Chrome's WebCodecs AAC encoder accepts only 44100 and 48000 Hz (measured on the owner's Mac on 2026-12-13, and confirmed in Chrome's source), and on Windows only 96 kbit/s or more. Three of the four voices speak at 24000 Hz. So the site ships its own AAC encoder (see 6.7).
- The site checks for these features. It does not check for a system name.
- **Owner decision:** the first version is tested on the owner's Mac and on his Android phone. A Windows or Linux computer that has the features can use the site, but it is not tested before the release. Fixes follow the first reports.
- The host must send the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
- Cloudflare Pages, the proposed host, limits one file to 25 MiB. (replaced 2026-12-13: see 6.13)

### Working rules of the owner

- No npm download, and no other new tool or library, before the owner says yes. Each one is named to him first.
- No Playwright, no Puppeteer, no npm test tools. **(2026-12-13, owner decision)** Browser checks are automated: the builder drives the installed Google Chrome over the DevTools Protocol with a script that uses Node built-ins only, always with a throwaway profile, and runs the checks himself. The owner gets only a short list of what needs ears or eyes. Other automatic tests use Node built-ins, the shell and curl.
- First make it work from end to end. Edge cases wait for a hardening pass after the owner accepts the working version.
- Nothing is pushed, published or deployed without his word.
- Heavy builds on his Mac take the shared build slot first (`~/Desktop/golem/tmp/team/locks`).

## 4. Approaches

### How the model runs in the browser

| | A. audio.cpp as wasm with WebGPU | B. Our own wasm engine | C. ONNX Runtime Web |
|---|---|---|---|
| What it is | An existing C++ engine with a browser build. It supports many voice models. | A small engine for one model, designed on the ideas of ModelOS. | Microsoft's runtime with an ONNX export of the model. |
| Good | Least work. The model math is already correct. One engine for many models. | Most control. | A mature runtime. |
| Bad | The browser GPU path is slower than native. Chrome-type browsers only. | Many weeks. Errors in the math are hard to find. | One model at a time. Least control of memory. |

- **Owner decision: A.** A throwaway test (the spike, section 5) confirmed it for four models.
- Dropped: unkernel for the model math (it emulates the CPU, and a voice model is almost all floating-point math); CPU-only wasm (too slow for a book); a port of ModelOS itself (it is bare-metal code for an NVIDIA GPU).
- Mixture-of-experts offloading does not apply: all four models are dense models.

### Which models

- OmniVoice alone is too slow in a browser: 1.6x real time at best on the owner's fast Mac.
- **Owner decision:** offer a catalogue of models with a suggestion for each purpose, not one model. The fast default is Supertonic 3 (the f16 file) with voice M1, which he found the nicest. OmniVoice stays as the best-quality option.

### Layout

Three layouts were shown as wireframes: one page, shelf and book, player first. **Owner decision: shelf and book.** The wireframes are in `~/Desktop/audiobook-spike/.superpowers/brainstorm/94590-1797093288/content/` (`layout.html`, `site-v1.html`).

## 5. Facts from the spike

The spike is throwaway work in `~/Desktop/audiobook-spike`. It has audio.cpp at commit `5c3becb`, Emscripten 6.0.13, the weights, the native and wasm builds, the test pages and the logs (`notes/`).

### 5.1 Speed, same paragraph, warm request, owner's Mac (M5 Pro, 18 cores, 64 GB)

| Model | File | Audio | Chrome 158 (wasm + WebGPU) | Native (Metal) |
|---|---|---|---|---|
| Supertonic 3 | f16, 298 MiB | 14.8 s | 0.46 s = 32x real time | 0.14 s = 104x |
| Kokoro 82M | q8, 181 MiB + 18 MiB eSpeak data | 14.6 s | 1.31 s = 11x | 0.60 s = 24x |
| PocketTTS (English) | q8, 122 MiB + 6 MiB voice | 12.6 s | 1.60 s = 7.8x | 0.32 s = 39x |
| OmniVoice, 16 steps | q8, 1288 MiB | 14.8 s | 9.35 s = 1.6x | 1.36 s = 11x |
| OmniVoice, 32 steps | q8, 1288 MiB | 14.8 s | 18.1 s = 0.8x | 2.57 s = 5.8x |

### 5.2 Other measured facts

- A cold request and a warm request take almost the same time. The start of the engine takes 0.1 to 0.7 s, and the copy of the weights into the engine takes 0.02 to 0.3 s.
- OmniVoice options that gave no gain in the browser: flash attention (slower), f16 weights (10% faster), guidance scale 0, 4 threads.
- GPU memory for weights: Supertonic 3 f16 244 MB, Kokoro 262 MB, PocketTTS 146 MB, OmniVoice 1226 MB.
- All four models run in the 32-bit wasm build.
- A page can fetch the weights from Hugging Face: the response has `access-control-allow-origin: *` and supports byte ranges.
- The eSpeak data file (18.4 MB) is not on Hugging Face. A native build of the engine makes it, and the site must serve it.
- Voice cloning works natively: OmniVoice with `--voice-ref` (a transcript of the clip is optional); PocketTTS with `--voice-state-out` (a 9 MB voice file) and then `voice_embedding_file`. This is **not tested in the browser yet**.
- The batch mode of the CLI (`--batch-text-file`, one request for each line, one session) works in the browser. Three facts from the engine source:
  - It prints `request.line_N.wall_ms` **before** it writes `line_N.wav` (`app/workflow/file_sink.cpp`).
  - It keeps the audio of each line in memory until the run ends (`app/workflow/execution.cpp`).
  - It refuses `--voice-state-out` in batch mode (`app/cli/main.cpp`).

### 5.3 Where the GPU time goes

In Chrome, the GPU is busy for 98% of an OmniVoice request. One program, the matrix multiply with 8-bit weights (`mul_mat_reg_tile_full_range_q8_0_f32`), takes 69%. The same program family takes 64% for Supertonic 3. The fixed cost of one OmniVoice step is approximately 32 ms of 548 ms, so joining chunks in one pass gives no real gain.

The browser build cannot use the fastest matrix path of the native build, and browsers add safety checks to GPU programs. A faster matrix program in the engine is possible (estimate: 3 to 5 days, 1.5x to 2x for that program). It is not part of this version.

### 5.4 Not known yet

- Each number above is from one Mac. No phone test exists.
- If AAC encoding (WebCodecs) is available in Chrome on the owner's Android phone.
- If a conversion continues in a background tab.
- How each model reads numbers, dates and abbreviations.
- The size of the engine files without debug data.

## 6. The design

### 6.1 Structure

A static site with no backend. Four parts:

```
Page (main thread)            Workers                         Browser storage (OPFS)
------------------            -------                         ----------------------
Shelf, tools, player   <-->   Engine worker (wasm + WebGPU)   models/   weight files
Catalogue, profiler           Encoder worker (AAC, MP4)       shelf/    books, narrations
Importers (TXT/EPUB/PDF)                                      voices/   the person's voices
Job queue                                                     device result (small, localStorage)
```

- The page never does heavy work. The engine and the audio encoder run in workers.
- **Designer's call:** plain JavaScript modules, HTML and CSS. No framework, no bundler, no npm toolchain. Types are JSDoc comments. This follows the owner's rule on downloads, and the site is small enough for it.

### 6.2 The engine

- audio.cpp, pinned to one commit (start from `5c3becb`), built with Emscripten 6.0.13 as in its guide `docs/build/webgpu.md`: 32-bit wasm, SIMD, threads, JSPI, WebGPU on, all native GPU backends off.
- **Designer's call: one engine file for each model family** (`supertonic`, `kokoro_tts` with static eSpeak, `pocket_tts`, `omnivoice`), not one file with all families. A person downloads only the engine of the model in use. The GPL part stays in the Kokoro file. A new model family does not make the other files larger.
- Release builds without debug data. The spike builds have debug data and are 67 to 94 MB. **The builder measures each release file in stage 0.** Each file must be below 25 MiB, the limit of the proposed host. If a file is larger, the builder brings the options to the owner.
- A build script in the repo makes the builds repeatable. Changes to the engine, if any are necessary, are patch files in the repo.

**How the page talks to the engine (designer's call):** the engine worker runs the engine's CLI in batch mode, as the spike does.

1. A **run** is a small group of chunks: at most 20 chunks, or approximately 30 seconds of work on this device, whichever is less. The engine keeps the audio of a run in memory until the run ends, so runs must be short.
2. The worker starts the wasm module, mounts the weight files and a text file with one chunk on each line, and calls the CLI with `--batch-text-file` and `--out-dir`.
3. The audio of line N is read when the log of line N+1 appears, or when the run ends. Then the worker sends the audio to the page and removes the file.
4. A chapter is one or more runs. Pause and cancel take effect between two runs. A crash loses only the run in work.

This needs no change to the engine. A later version can use the engine's C API for a session that stays loaded. That is not necessary now, because a cold start costs less than one second.

### 6.3 The model catalogue

The catalogue is a JSON file in the repo. One entry describes one model variant:

```json
{
  "id": "supertonic-3-f16",
  "name": "Supertonic 3",
  "family": "supertonic",
  "engine": "engine/supertonic/",
  "files": [{ "url": "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/<commit>/Supertonic-3-GGUF/supertonic-3-f16.gguf",
              "bytes": 312785732, "sha256": "<hash>", "mount": "/model.gguf" }],
  "languages": ["en", "ko", "ja", "ar", "..."],
  "voices": [{ "id": "M1", "label": "M1", "default": true }, { "id": "F1", "label": "F1" }],
  "features": { "clone": false, "design": false },
  "licence": { "name": "OpenRAIL-M", "url": "...", "personalUseOnly": false },
  "sampleRate": 44100,
  "quality": 3,
  "referenceSpeed": 32,
  "phones": true,
  "args": ["--language", "{language}", "--voice-id", "{voice}"]
}
```

- **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice. The site no longer reads `features.clone`.

First entries:

| Model | Languages | Voices | Own voice | Quality rank | Phones |
|---|---|---|---|---|---|
| Supertonic 3 (f16) | 31 | 10 built in | no | 3 | yes |
| Kokoro 82M | 9 | 54 built in | no | 2 | yes |
| PocketTTS | 7, one weight file for each language | 26 for English | yes | 1 | yes |
| OmniVoice, 16 steps | 646 | by description, or automatic | yes | 4 (best) | no |

- **Owner decision:** show all models that work, with a suggestion, and include OmniVoice and other open models of higher quality.
- **Designer's call:** "works" means that the model passed a test in the browser build. The first version has these four. A new model is one new entry, its engine file, and one test.
- **Designer's call:** the quality rank is a number that we set by ear. The owner said that Supertonic 3 M1 sounded the nicest of the small voices. He did not compare OmniVoice with them. He can change the ranks.
- **Designer's call:** each weight URL names a fixed commit on Hugging Face and has a size and a SHA-256 hash. The site checks the hash after a download.
- Weight files download only when a person selects the model. They are stored in OPFS and reused. A download continues after an interruption (byte ranges).
- The eSpeak data file is served by the site, and it downloads only for Kokoro.
- **Designer's call:** phones do not offer a model whose files are larger than 500 MB.

### 6.4 The device test and the recommendation

**Owner decision:** run a test on the first visit, store the result, and use it to show the best model for a purpose.

**Designer's call, how:**

- The test downloads no model. It checks the features (WebGPU, `shader-f16`, JSPI, isolation, storage quota) and runs a matrix multiply program on the GPU for approximately two seconds. The result is one number, the device score.
- Estimated speed of a model = its `referenceSpeed` x (device score / score of the reference Mac). The reference numbers are in section 5.1.
- The stored result has a key: browser version and GPU description. A change of the key runs the test again. A button runs it again by hand.
- After the first real conversion with a model, the site stores the measured speed for that model and shows it in place of the estimate. The interface marks each number as "estimate" or "measured".
- The estimate assumes that each model becomes slower or faster by the same ratio as the test program. This is **not verified** on other devices. The measured number corrects it.

**The rule for "recommended":**

1. Take the models that support the language and that this device class can use.
2. Keep those that are fast enough for the purpose: at least 10x real time for a book, at least 3x for a text.
3. Recommend the one with the highest quality rank.
4. If none is fast enough, recommend the fastest, and show the estimated time.

On the owner's Mac this gives Supertonic 3 for both purposes, and marks OmniVoice "best quality, slow on this computer".

### 6.5 From a file to text chunks

- **TXT:** read as UTF-8. Chapters come from lines that look like chapter titles; if there are none, the book is one chapter split into parts of a fixed length.
- **EPUB:** unzip with the browser's own `DecompressionStream`. Chapters come from the EPUB 3 table of contents, then the NCX file, then headings. This is the same order as VoiceStudio. The cover image is used on the shelf.
- **PDF:** text PDFs only. This needs **pdf.js** (Mozilla, Apache-2.0), one vendored file with a fixed version and hash. **The owner must approve this download** when the build reaches it. Chapters come from the PDF outline if it has one, or else from a fixed number of pages. A PDF without text gets the message "This PDF has no text that the site can read."
  - **(2026-12-14, stage 5 design)** pdf.js 6.5.438 is vendored in the repository (Mozilla's release, with its version and SHA-256). A PDF without an outline gets one chapter for every 10 pages.
- **Designer's call:** the XML and XHTML inside an EPUB are read with a small reader of our own, not with the browser's `DOMParser`, so the same code runs in Node for automatic tests.
- **Language (designer's call):**
  - An EPUB gives its language in its metadata.
  - For pasted text, TXT and PDF, the site uses the browser's built-in language detector where the browser has one. This needs no library.
  - Where the browser has no detector, for example on a phone, the person selects the language. The list starts with the browser's language.
  - The person can always correct the language.
- **Chunks:** the text is split at sentence ends with the browser's `Intl.Segmenter`, then joined into chunks below the model's limit (for example 300 characters for Supertonic 3). One chunk is one line for the engine.
- **Not known:** how well each model reads numbers, dates and abbreviations. The builder tests one paragraph for each model and reports the result. A small normaliser for English is added only if the test shows a need.

**(2026-12-14, code and tables design)** Programming books read code and tables as words: see docs/specs/2026-12-14-wasmvoice-code-and-tables.md.

### 6.6 Conversion jobs

- Only one engine works at a time.
- Books convert one after the other, in the order in which they were added.
- **Short jobs go first (designer's call).** A text narration, a "Listen" sample and the preparation of a voice start at the next run boundary of the book in work. The book continues after them. So a short job waits approximately 30 seconds at most.
- A job goes chapter by chapter. A chapter has the states: waiting, converting (with percent), ready, failed.
- **Checkpoint:** an interruption (reload, crash, closed tab) loses at most two minutes of conversion work. When the site opens again, the job is on the shelf as "paused", and one click continues it.
- A failed chapter can be tried again alone. Other chapters continue.
- **One voice for each book (designer's call).** If a person changes the voice of a book that has converted chapters, the site asks for confirmation and then converts the book again from the start.
- **Background:** on a computer, the conversion must continue while the tab is in the background. The builder tests this and uses the browser's means to prevent a freeze (for example a Web Lock). On a phone, the system can stop a background tab. Then the job pauses and continues when the person comes back, and the page says this.
- **(2026-12-14, stage 5 design)** A new book waits in "choosing" until the person presses Start. Only Start does the space check and puts the book in the queue. See docs/specs/2026-12-14-wasmvoice-stage-5-look-and-voice-choice.md, 5.2.

### 6.7 Audio output

- Audio from the engine is encoded to AAC as it arrives, in the encoder worker, with our own AAC encoder: FFmpeg's native AAC encoder compiled to wasm (**owner decision 2026-12-13**, "Bundle an AAC encoder (wasm)", after Chrome refused AAC at 24000 Hz). The browser's own AAC encoder is not used. WAV is not stored: one hour of 44.1 kHz WAV is more than 300 MB.
- **Designer's call:** mono, 64 kbit/s for 44.1 kHz voices and 48 kbit/s for 24 kHz voices.
- Each ready chapter is one playable M4A file on the shelf.
- **Download of a book:** one M4B file (an MP4 file with AAC audio) with chapter marks, title, author and cover. It is made from the chapter audio without a second encoding. Apple Books and Audiobookshelf must show the chapters.
- **Download of a text narration:** M4A, or WAV for people who edit video.
- **Designer's call:** the MP4 writer is our own small module, with no library. If the builder prefers a library, he names it to the owner first.
- Because the site has its own AAC encoder, a device without a browser AAC encoder can still make M4A and M4B files.

### 6.8 The shelf and the storage

- All data is in the browser's private file system (OPFS): `models/`, `shelf/<id>/` with the metadata, the chapters and the job state, and `voices/`.
- The shelf has two groups, Books and Narrations. Each item shows its state: converting with percent, ready with length and language, waiting, or paused.
- The shelf shows the space in use and has a "Manage" view: remove a book, remove a model's files, remove a voice.
- **(2026-12-14, stage 5 design)** A book has one more state, "choosing": it shows "Choose a voice", it is not in the queue, it has no work, and it stays "choosing" after a reload. A "choosing" book follows the newest voice choice for books.
- The site asks the browser to keep the storage (`navigator.storage.persist()`). Before a large download or a conversion, it checks the free quota and warns if the space is not sufficient.

### 6.9 The player

- A player bar stays at the bottom. It plays ready chapters in sequence, and has play, pause, back and forward 15 seconds, a speed control and a seek bar.
- The position is stored for each book.
- On a phone, the lock screen shows the controls (Media Session).

### 6.10 Voices

- **Built-in voices:** each catalogue entry lists them. A "Listen" button plays a short sample that is made on the device.
  - **(2026-12-14, stage 5 design)** A built-in voice of Supertonic 3, Kokoro or PocketTTS has a ready clip, made once with the site's own engine and encoder (`tools/make-clips.mjs`) and shipped as `site/clips/<modelId>/<language>/<voiceId>.m4a`; it plays at once, with no model download. OmniVoice and described voices have no ready clip: their sample is made on the device, by "Listen" in the Text tool or by "Hear it read from your book" for a book (the first chunk of the first chapter with at least 400 characters). A click on such a voice only selects it.
- **Voice from a description:** OmniVoice only (for example "female, young adult, moderate pitch"). **Designer's call:** in the first version this is a plain text field in the voice view of OmniVoice. (replaced 2026-12-14: see the next point)
- **(2026-12-14, ruling P4-R15)** "Describe a voice" is a set of lists built from OmniVoice's own words: gender, age, pitch, style (normal or whisper) and an optional accent. The page joins the choices into the description, for example "female, young adult, moderate pitch". OmniVoice refuses any other word (for example "older"), so a plain text field would save voices that cannot speak.
- **Your own voice (owner decision: in the first version):**
  - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice. The points below describe the removed version.
  - A person records approximately 15 seconds, or drops an audio clip. The page shows a text to read aloud.
  - The person must tick: "This is my own voice, or I have the permission of the speaker." Without the tick, the voice cannot be saved.
  - The clip is converted to the model's sample rate in the page. The voice is stored in `voices/` on the device and is never sent anywhere.
  - **PocketTTS:** the voice is prepared one time in a separate engine run (`--voice-state-out`), and stored as a voice file of approximately 9 MB.
  - **OmniVoice:** the clip is stored and given to each run (`--voice-ref`). A transcript of the clip is optional, so a dropped clip needs no text. (replaced 2026-12-14: see the next point) The engine uses at most 15 seconds of a long clip.
  - **(2026-12-14, ruling P4-R16)** OmniVoice needs the words of the clip: the engine refuses a clip without them (`--request-option reference_text=<words>`). A recording keeps the text read aloud as its words when the clip is long enough to hold it; for a dropped clip, the person types what it says. A clip without words is used by PocketTTS only: PocketTTS takes any clip, and OmniVoice does not offer a clip without words.
  - Supertonic 3 and Kokoro cannot do this. The interface says so where the person selects "Use your own voice".

### 6.11 Screens

The wireframes that the owner confirmed are the reference (`site-v1.html`).

- **Top bar:** the name, the tools (Audiobooks, Text; Subtitles is shown as "version 2"), and the device result ("This computer: fast").
- **Left:** the shelf, a drop zone and the storage line.
- **Right:** the selected book with its voice, progress, buttons and chapter list; or the Text tool.
- **Bottom:** the player.
- **Change voice:** the catalogue for this purpose and this language, sorted with the recommendation first.
- **Phone:** the shelf is the first screen, and a tap on a book opens its chapters. The tools are tabs. The player stays at the bottom.
- **A browser or device that cannot run the engine** gets one clear page: what is missing, and which browser works.
- **First visit:** a short introduction, then the device test with its result.

The colours and the style are not decided. The builder proposes a simple, calm look, and the owner reviews it on the working site.

**(2026-12-14, stage 5 design)** The look is A, "Bookshelf" (warm paper, serif titles, cloth covers, a Contents list), in light and dark by the system setting. On a phone (up to 640 px) the shelf is one row of covers, and the player is a mini player fixed at the bottom. The voice pane has a bar at the bottom: "Chosen: <model> · <voice>", "Hear it read from your book" and "Start the audiobook" (or "Use this voice"). The book view has a switch, off by default, "Keep the screen on while this book converts", which holds a screen wake lock only while a book converts and the tab is visible; a browser without `navigator.wakeLock` does not show it. Details: docs/specs/2026-12-14-wasmvoice-stage-5-look-and-voice-choice.md, 5.1 to 5.4.

### 6.12 Privacy and notices

- No analytics, no tracking, no error reports to a server.
- **(2026-12-14, owner decision)** Cloudflare's Network Error Logging stays on; the privacy text says that the host can receive network error reports from the browser.
- The privacy text says plainly: the site downloads model files from Hugging Face, so Hugging Face sees the device's address. Nothing else leaves the device.
- The notices page lists the engine, eSpeak-ng, the FFmpeg AAC encoder and each model with its licence, source and credit.

### 6.13 Hosting

- A static host that can set the two isolation headers. **Designer's call:** Cloudflare Pages, because the owner already uses Cloudflare. It limits one file to 25 MiB, which is the reason for the size rule in 6.2. The decision is made at release, on his word. (replaced 2026-12-13: see 6.13)
- **(2026-12-13, owner decision)** The domain is wasmvoice.com, bought on Cloudflare. The host is Cloudflare Workers static assets: an assets-only Worker with no Worker code, so file requests do not count against the Workers request limit. The Worker `wasmvoice` serves wasmvoice.com and `wasmvoice-test` serves test.wasmvoice.com. The 25 MiB file limit is the same. The deploy token can change only these two Workers. Deploys happen only on his word.
- For local work, the site runs from a small local server that sets the same headers. For a phone test, `adb reverse` maps the phone's `localhost` to the Mac.

## 7. Acceptance of the first version

The owner checks these by hand, in Chrome on his Mac. The items with (phone) are also checked on his Android phone.

1. First visit: the device test runs and shows a result. On the second visit it does not run again. (phone)
2. Text tool: a pasted English paragraph becomes audio with the recommended voice. It plays, and it downloads as M4A and WAV. (phone)
3. A public-domain EPUB (for example "The Time Machine") converts with Supertonic 3. The chapters match the book's table of contents. Chapter 1 plays while later chapters convert.
4. A reload in the middle of a conversion: the book is on the shelf as paused, and it continues with one click. At most two minutes of work are lost.
5. The M4B download opens in Apple Books with the title, the cover and the chapter marks.
6. A TXT file and a text PDF convert. A scanned PDF gets the clear message.
7. A French EPUB: the catalogue offers only models that speak French, and the audio is French.
8. The catalogue shows the four models with speed (estimate, then measured), size, languages and licence. OmniVoice shows "personal use only".
9. Your own voice: a recording with the consent tick becomes a saved voice, and a text narration uses it with PocketTTS. Without the tick, the save button stays off.
   - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.
10. Two books in the queue convert one after the other. A text narration that is started during a book conversion is ready in less than one minute. A book and its files can be removed, and the storage line changes.
11. Safari or Firefox shows the "cannot run here" page.
12. (phone) A short EPUB converts with a small model, plays, and downloads. Or, if the phone does not have the necessary features, it shows the clear message.

## 8. Build order (a proposal for the plan)

- **Stage 0: checks before interface work.** The release engine files and their sizes (each below 25 MiB). A phone test page: features, one small model from end to end, AAC encoding. Voice cloning in the browser for both models. The conversion in a background tab. If a check fails, the builder stops and brings the choice to the owner.
  - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.
- **Stage 1: the smallest full path.** Engine worker, catalogue, model download and storage, Text tool with one voice.
- **Stage 2: audiobooks.** TXT, then EPUB, the shelf, jobs with checkpoints, the player, the M4B file.
- **Stage 3: device test,** recommendation and languages.
- **Stage 4: your own voice.**
  - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.
- **Stage 5: PDF,** the phone layout, the notices and privacy pages, then one hardening pass.

Each stage ends with automatic tests (Node built-ins, curl and the browser checks) and a short list of hand checks for the owner. **(2026-12-13, owner decision)** Stages 2 to 5 are built one after another without a stop; all hand checks come once, at the end of stage 5.

## 9. Risks

| Risk | What we do |
|---|---|
| Phones cannot run the engine, or are too slow | Stage 0 tests it first. If no model passes, the owner decides: no phones in this version, or more work. |
| AAC encoding is missing on the phone | Closed 2026-12-13: Chrome refused AAC at 24000 Hz on the Mac too, and the owner chose a bundled wasm AAC encoder (FFmpeg). |
| The speed estimate is wrong on other GPUs | The estimate is marked as such, and the first real use replaces it with a measurement. |
| The site fails on Windows or Linux | These are not tested before the release. The feature check gives a clear message where a feature is missing. Fixes follow reports. |
| The engine changes upstream | The build pins one commit. An update is a deliberate step with a new test. |
| A model's files move or disappear on Hugging Face | URLs name a fixed commit, and files have hashes. A mirror is possible later. |
| An engine file is above the host's 25 MiB limit | Measured in stage 0. The options (a smaller build, a different host for that file) go to the owner. |
| Misuse of voice cloning | The consent step, local-only storage, and the licence text. This decreases the risk but does not remove it. |

- **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.

## 10. Left to the builder

- The file and module layout of the repo.
- The exact message format between the page and the workers.
- How the checkpoint is stored, within the "at most two minutes" rule.
- The exact size of a run, within "at most 20 chunks or approximately 30 seconds of work".
- The MP4 writer details, within the "Apple Books and Audiobookshelf show the chapters" rule.
- The test program of the device test, within "approximately two seconds, no model download".
- The look of the site (colours, type, spacing), reviewed by the owner on the working site.
- Chunk sizes for each model, and the pause between chunks and chapters.

## 11. Decisions

### Owner decisions (2026-12-12)

- The site is for him first, then free for everyone, with open source code.
- Convert a full book to a file, and play completed chapters in the page.
- Build on audio.cpp as wasm with WebGPU (approach A).
- A catalogue of models with a suggestion; Supertonic 3 (f16) with voice M1 is the fast default; OmniVoice is the best-quality option.
- Layout: shelf and book.
- Use cases: audiobooks, narration for text, narration for videos. Video narration means a script or a subtitle file in, and one audio file out.
- The first version has audiobooks and text. Subtitles are version 2.
- A device test on the first visit, stored, with a recommendation for each purpose.
- More than one language.
- "Clone your own voice" is in the first version, with a consent step.
  - **(2026-12-14, owner decision)** The site offers only voices described in words. Cloning from a recording or a file is removed: a free site with no accounts cannot check consent, and the clones were very close to the real voice.
- Desktop Chrome and Edge, and also Android phones.
- Tested before the release: his Mac and his Android phone. Windows and Linux are not tested before the release.
- The working name is wasmvoice.
- (2026-12-13) The site ships its own AAC encoder in wasm ("Bundle an AAC encoder (wasm)"), because Chrome's AAC encoder refuses 24000 Hz.
- (2026-12-13) Stages 2 to 5 are built without a stop, with one hand test at the end.
- (2026-12-13) Browser checks are automated over the DevTools Protocol (section 3).
- (2026-12-13) pdf.js: yes, at stage 5. One pinned release from Mozilla's GitHub releases (not npm), stored in the repository with its version and SHA-256.
- (2026-12-13) The domain is wasmvoice.com on Cloudflare, served by Workers static assets (6.13).

### Designer's calls, for the owner to check

1. Our code is Apache-2.0.
2. Plain JavaScript modules with no framework, no bundler and no npm toolchain.
3. The engine runs through its CLI in batch mode, in short runs of at most 20 chunks.
4. One engine file for each model family, each below 25 MiB.
5. Weights come from Hugging Face directly, with fixed commits and hashes. The site hosts no weights. The site serves the eSpeak data file.
6. The device test is a two-second matrix test with no model download.
7. "Recommended" means: the highest quality rank that is fast enough (10x for a book, 3x for a text).
8. Quality ranks: OmniVoice 4, Supertonic 3 at 3, Kokoro 2, PocketTTS 1.
9. Phones do not offer models above 500 MB.
10. AAC mono at 64 or 48 kbit/s, chapter files as M4A, the book as M4B, our own MP4 writer.
11. An interruption loses at most two minutes of work.
12. One engine at a time. Books wait in a queue, and short jobs go first at the next run boundary.
13. One voice for each book. A change of voice converts the book again.
14. The language comes from the EPUB, or from the browser's built-in detector, or from the person. No detector library.
15. pdf.js is the one outside library, and it needs the owner's yes.
16. Cloudflare Pages as the host, decided at release. (replaced 2026-12-13: see 6.13)
17. The repo is `~/Desktop/wasmvoice`. It becomes a git repo when the build starts.
