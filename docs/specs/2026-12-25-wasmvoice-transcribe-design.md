# wasmvoice: Transcribe (speech to text), design

Date: 2026-12-25. Status: draft, waits for the owner's approval.

## Why

People ask for the lyrics of a YouTube video ("can I get the lyrics of
this?"), or for the transcript of a 3-hour video in which a guru chants Indic
mantras. So the speech to text must handle many languages. The owner asked to
add it to the site as "Speech to text / Transcribe".

## What it is

A new **Transcribe** tab on wasmvoice.com. You paste a YouTube link, or you
drop an audio or video file. A speech-to-text model runs on your device and
writes out the words, with a time for each line. You copy the text or download
it as text or subtitles.

For a link, a small helper program on your computer downloads the audio with
yt-dlp, through your own internet connection. You install the helper once, with
one line in Terminal. No wasmvoice server touches the link, the video or the
text. Only the model files come from Hugging Face.

## Owner decisions (2026-12-25, question-dialog picks)

| Topic | His pick | What it means |
|---|---|---|
| How the audio gets in (12-25) | "File first, then test the link" | Replaced on 12-26, see the next two rows. |
| Links (12-26, his words) | "I don't think anybody is gonna actually download an actual MP3 [...] it makes sense for us to have the direct link processing unit" | The link box is the main way in. The download goes "through the local computer", and one extra setup step is fine: "a dialog box appearing with the setup like a curl link with the shell script, and the script is [...] embedded in wasm voice repository, [...] like a release. So when people install it, it starts the script and does the [...] server relay." |
| Where yt-dlp runs (12-26) | "A: on the computer" | The helper runs yt-dlp itself and sends only the audio to the page. Not in the browser Linux (B, more than 100 MB and slow). |
| What comes back | "Times" | The text, always. Also a time for each line, and SRT and VTT downloads. No translation, no Latin letters. |
| Listening to a browser tab | "No" | Not in this version, and not planned. |
| How to build it | Approach A (my pick, told to him; he did not object) | audio.cpp, which the site already uses, runs Whisper. |
| Repeated mantras | "Each mantra once" | The engine's own loop repair stays as it is: one copy per run of repeats. No engine patch. |
| Hosting the model | "Yes, after stage 0" | The converted Whisper model goes on his Hugging Face account, with its MIT license and its source, only after stage 0 picks the model. |
| Relay Worker for the link test (12-25) | "Yes, deploy and delete" | Not needed any more: on 12-26 the downloads moved to the user's own connection. No Worker is deployed. |

## Goals

1. **Paste a link** (YouTube first; any site yt-dlp supports may work). If the
   helper is not installed, a dialog shows the one setup line. With the helper,
   the audio downloads and the work starts.
2. **Or drop a file** of any length; the target case is 3 hours. Formats: MP3,
   M4A and MP4 (AAC), WEBM and OGG (Opus), WAV. yt-dlp gives WEBM/Opus or
   M4A, so both must work.
3. Every language Whisper large-v3 knows (100), Indian languages included: Hindi,
   Marathi, Sanskrit, Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam,
   Punjabi, Urdu and others.
4. A time for each line, shown as `[h:mm:ss]`. Downloads: `.txt` (lines with
   times), `.srt` and `.vtt`.
5. Songs: a "Music behind the voice" box. When it is on, a model takes the
   voice out of the music before speech to text.
6. Progress and a time-left estimate. The keep-open line, as for books. After
   a reload, the work continues from the last finished part.
7. A finished transcript is kept in the shelf (a "Transcripts" list). Manage
   lists and deletes them, as for narrations.

## Non-goals (this version)

- A helper for Windows. Mac and Linux first (*my call*: one shell script
  covers both); Windows gets a PowerShell line later.
- Listening to a tab or a microphone, and live captions.
- Translation and transliteration.
- Speaker names (who said what).
- Phones. On a phone the tab says that Transcribe needs a computer for now.
- Editing the transcript in the page.

## Anti-goals (a failure even if it works)

- Any upload of the user's file, audio or text to any server.
- Any wasmvoice server in the path of a link or a video. The download goes
  from YouTube to the user's own computer only.
- A helper that other websites or other computers can use. It listens only on
  `127.0.0.1` and answers only pages from wasmvoice.com and test.wasmvoice.com.
- A model whose license forbids commercial use or limits the output. The
  CrisperWhisper 2.0 package in audio.cpp has such a license (nyra health
  Non-Commercial Research License), so it is out. Only plain OpenAI Whisper
  (MIT) or a model with an equally open license.
- Holding the whole decoded audio of a long file in memory. 3 hours at 48 kHz
  stereo in 32-bit floats is about 4 GB.

## Constraints (from the project)

- The same browser rules as today: WebGPU with shader-f16, JSPI, and cross-origin
  isolation. Chrome or Edge on a computer.
- One engine wasm per model family, at most 25 MiB (`engine/families.json`,
  `maxWasmBytes`).
- audio.cpp stays pinned at `5c3becb`; Emscripten 6.0.13.
- No new library without the owner's yes. Ask before any npm download. No
  Playwright or Puppeteer.
- Model files come from Hugging Face with a sha256 and byte ranges, listed in
  `site/catalogue.json`, as the voice models are.
- Test audio stays local. No test clip, lyric or transcript text in the repo
  or in tests (the same rule as for his books).
- Commits: `git commit -s`, no co-author trailer, no `#N`. Push, publish and
  deploy only on the owner's word. The deploy scan runs before each deploy.
- The intro, the privacy page and the notices must stay true. Today they say
  that the site "turns text and books into speech". They change to name speech
  to text as well, and the notices list each new model and its license.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | audio.cpp, the site's engine, with plain Whisper | The same GPU path, storage, progress and build as the four voice families. One engine to keep up to date. The speed in the browser is not measured yet (stage 0). |
| B | whisper.cpp's own web build | Known to work in browsers, but it uses only the CPU. On 3 hours of audio it is many times slower. A second engine. |
| C | transformers.js (Whisper on WebGPU through ONNX Runtime) | Known to work on WebGPU. A new, large library (owner's yes and an npm download), and a second engine with its own model files. The fallback if A is too slow. |

## Facts found (2026-12-25, in the pinned audio.cpp and on Hugging Face)

- The `crisperwhisper` family also runs plain Whisper checkpoints, such as
  `openai/whisper-large-v3-turbo` (MIT). audio.cpp names the package
  `whisper_large_v3_turbo_q8_0`: a Q8_0 GGUF of about 934 MB, made with
  audio.cpp's converter (`docs/models/crisperwhisper.md`).
- Long audio: the engine cuts it into Whisper windows itself
  (`audio_chunk_mode=auto`). `--words-out` writes word times as JSON.
- **The language is not detected.** It is given with
  `--request-option language=<code>`, and English is the default. So the user
  must choose the language.
- The audio.cpp GGUF repo on Hugging Face (`audio-cpp/audio.cpp-gguf`) has no
  plain Whisper turbo GGUF, only CrisperWhisper 2.0, which is out (see
  anti-goals). So we convert `openai/whisper-large-v3-turbo` ourselves and host
  the GGUF on Hugging Face. Hosting is a publish, so it needs the owner's word.
- Voice separation models in the same repo, both MIT: Mel-Band-RoFormer
  (`mel-band-roformer-q8_0.gguf`, 251,748,928 bytes) and HTDemucs
  (`htdemucs-q8_0.gguf`, 61,940,768 bytes). Each one is a new family build.
- The engine worker (`site/js/engine/engine-worker.js`) does one run per
  worker. It copies the mounted files (model and audio) into the engine's
  in-memory file system, calls `callMain(args)` once, and returns the files
  listed in `collect`. A speech-to-text run fits this shape: mount the model
  and one audio part, then collect the text and the word times.

## Design

### The page

The tab order is Audiobooks | Text | Transcribe | Subtitles (version 2).

```
┌ Transcribe ─────────────────────────────────────┐
│  Paste a link: [ https://youtu.be/...  ] [ Get ]│
│  or drop an audio or video file here            │
│  or [ choose a file ]                           │
│  Language: [ Choose the language ▾ ]            │
│  [ ] Music behind the voice (a song)            │
│  [ Start ]                                      │
│  ▓▓▓▓▓▓░░░░  1 h 12 min of 3 h 05 min · 25 min left │
│  Keep this tab open until the text is ready.    │
│  ─────────────────────────────────────────────  │
│  [0:00:04] ॐ नमः शिवाय ...                       │
│  [0:00:19] ...                                  │
│  [ Copy ]  [ Download .txt ] [ .srt ] [ .vtt ]  │
└─────────────────────────────────────────────────┘
```

- **Language:** a list of every Whisper language, with the language's own name
  next to the English name. Start stays off until a language is chosen. The
  last choice is remembered. (Builder's call: the order of the list.)
- **Music behind the voice:** off by default. When it is on, the model file of
  the voice separation model also downloads (the first time only).
- **Model download:** the first Start downloads the Whisper model (about 1 GB)
  with the same progress and storage as the voice models.

### The link helper

- **Setup:** when the helper is not found, a dialog shows one line to copy:
  `curl -fsSL <release URL>/install.sh | sh`. The script comes from a release of
  the wasmvoice GitHub repo, and the release lists its sha256. The dialog also
  says, in plain words, what the script installs and where, and shows the
  line that removes it all.
- **What the script installs**, in the user's own folders, with no admin
  password: the official yt-dlp program, Deno (yt-dlp needs a JavaScript
  runtime for YouTube) and the helper itself. Each download is checked against
  its published sha256.
- **The helper** (*my call*): one TypeScript file that Deno runs. Deno's own
  HTTP server is enough, so it needs no library and no npm. No binaries to
  build for each system.
- **Start:** the script starts the helper at once. *My call:* it also starts
  at login (launchd on a Mac, a systemd user service on Linux), so the setup
  happens only once. The remove line stops it and deletes everything.
- **Safety:** it listens only on `127.0.0.1`, on a fixed port. It answers a
  request only if the `Origin` is `https://wasmvoice.com` or
  `https://test.wasmvoice.com`, and only if the `Host` is `127.0.0.1:<port>`
  or `localhost:<port>` (this stops DNS rebinding). It accepts only a link
  (`http` or `https`) and passes it to yt-dlp as one argument, never through
  a shell.
- **The flow:** the page asks the helper for its status. Then it sends the
  link. The helper runs yt-dlp for the best audio only and streams the bytes
  back. The page saves them in the browser's storage, and from there it works
  as for a dropped file. The page shows the download progress and the video's
  title.
- **Updates:** yt-dlp often has to change when YouTube changes. *My call:* the
  helper runs yt-dlp's own update at most once a day, and the page shows
  "Update" when a download fails.
- **Chrome:** a public site that talks to `127.0.0.1` needs CORS answers from
  the helper (the page is cross-origin isolated). Newer Chrome also asks the
  user once if the site may talk to apps on this device. Stage 0 checks both.
- **The setup dialog says** (*my call*): "Download only what you may download."

### The work, step by step

1. **Read the file in pieces.** Decode it to 16 kHz mono, one piece at a time,
   with the browser's own decoders (WebCodecs `AudioDecoder`). Never decode the
   whole file at once. The site already reads MP4 (`site/js/audio/mp4-read.js`).
   WEBM/Matroska, OGG, MP3 and WAV also need reading. If the browser cannot read
   a file, a clear message names the formats that work.
2. **Cut it into parts** of about 10 minutes. Each cut falls in a quiet place
   near the 10-minute mark. Each part keeps its start time. The parts are saved
   in the browser's storage as 16 kHz 16-bit WAV (3 hours is about 345 MB),
   so a reload does not have to decode again.
3. **Separate the voice** (only with "Music behind the voice"). Both separation
   models accept only 44.1 kHz audio, and the engine does not resample
   (`src/models/demucs/session.cpp:154`, `src/models/roformer/session.cpp:186`).
   So with the box on, each part is decoded at 44.1 kHz mono, separated first,
   and only the voice is saved as the 16 kHz part. *My call:* this keeps the
   stored size at about 345 MB. The model is chosen in stage 0.
4. **Speech to text:** one engine run per part, or a few parts per run within
   a work budget, as `planRuns` does for speech. The run's arguments are
   `--task asr --family crisperwhisper`, the model, the part's audio,
   `--request-option language=<code>`, `--text-out` and `--words-out`. Each word
   time gets the part's start time added. Several parts can go in one run with
   `--batch-audio-dir` (`app/cli/main.cpp:98`). The word times come out in
   samples (`app/workflow/file_sink.cpp:300`), so the builder checks which rate
   they count in.
5. **Make the lines** from the word times. A line ends at the end of a
   sentence or at a pause, and is at most 2 × 42 characters and 7 seconds long,
   so the same lines work as subtitles. (Builder's call: the exact pause
   length.)
6. **Save each finished part** in the browser's storage. After a reload, the
   work goes on from the first part that is not finished.

### The shelf and Manage

A third list in the shelf, "Transcripts": the file name, the length and the
language. Click to open it in the Transcribe tab. Manage lists them and
deletes them. Shelf items get a new kind, `"transcript"`.

### The queue

*My call:* a transcript joins the one engine queue (`site/js/jobs/queue.js`)
in the order it was added, as a book does. It does not jump ahead, because a
3-hour transcript in front would stop a book for an hour or more.

### Devices

Computers only (`deviceClass()` in `site/js/features.js`). On a phone, the tab
shows "Transcribe needs a computer for now." and nothing more.

### Text on the site

- The intro: "wasmvoice turns text and books into speech, and speech into text,
  and it does the work inside this browser."
- The privacy page: the dropped file, its audio parts and the text stay on the
  device. The model files come from Hugging Face. For a link, the page sends
  the link only to the helper on the same computer. The helper downloads from
  YouTube through the user's own connection, so YouTube sees the user's address,
  as when they watch the video.
- The notices: Whisper large-v3-turbo (MIT) and the separation model (MIT).

## Stage 0: measure first (before the build)

Each step reports a number or a yes/no. If a step fails, the owner hears it
before the build starts.

- **M1 Engine:** build the `crisperwhisper` family to wasm. The file must be at
  most 25 MiB, and one run in Chrome on WebGPU must give text.
- **M2 Model:** convert `openai/whisper-large-v3-turbo` to Q8_0 GGUF on this
  Mac (not published). Check that its size is near 934 MB.
- **M3 Speed:** the real-time factor on this Mac for 10 minutes each of
  English, Hindi and a chant, with and without voice separation, and from that,
  the time for 3 hours. *My call:* pass = at least real time without
  separation (3 hours of audio in 3 hours or less, as long as a long book).
  Below real time, stop and bring approach C to the owner. The bar is for this
  Mac, the computer the site is tested on.
- **M4 Quality:** four clips: a Sanskrit chant, a Hindi bhajan, a Marathi song
  and an English talk. The owner gives the clips, or public-domain recordings
  are used. They stay local. Each clip is run with and without voice
  separation, and with both separation models. Each clip is also run with full
  `openai/whisper-large-v3` (MIT, the same family, about 1.6 GB as Q8_0),
  because turbo has fewer decoder layers and is known to lose more on languages
  with little training data. The owner judges the Indic text, and the better
  model of the two goes in the site (*my call*: one model, not both).
  Watch for Whisper repeating a line again and again. Mantras repeat by nature,
  so the check must tell a real repeat from a loop.
- **M5 Helper:** on this Mac, install the helper from a local copy of the
  script (no release is published in stage 0). Then, from the test site's
  origin in Chrome: does the page reach the helper (CORS, cross-origin
  isolation, Chrome's local-access prompt)? Does a 3-hour YouTube link give
  its audio? How long does it take? Publishing the release later is a push to
  GitHub, so it needs the owner's word.

## Risks for the builder

- **Whisper on silence and music:** it can write text that nobody said. Parts
  with no speech must give no lines. The engine has no no-speech check of its
  own, so the site needs a voice detector. (Builder's call: Silero VAD in
  audio.cpp, or an energy check.)
- **Repeated text:** the engine repairs loops by itself. In one 30-second
  window it keeps one copy when 1-2 tokens repeat 8 times, 3 tokens 4 times, or
  4-24 tokens 3 times (`src/models/crisperwhisper/whisper_runtime.cpp:384`).
  No option turns this off. A mantra sung three times in a window matches this
  rule, because Devanagari uses many tokens per word. The owner chose "Each
  mantra once", so this stays. The line's time shows where the run of repeats
  starts.
- **Memory:** each run copies the 1 GB model into the engine's memory. With
  one run at a time, as today, this fits. Two runs at once must not happen.
- **Time:** 3 hours of audio is a long job. The keep-open line, the wake lock
  and the resume after a reload matter more here than for books.

## Left to the builder

The way each container is read, the part length within 8 to 12 minutes, the
resampler, the exact line rules within the limits above, the time-left formula,
the order of the language list, the helper's port and its status and
download messages, and the page details within the sketch. Stage
0 decides the separation model, and whether Q8_0 or a smaller type gives
enough quality for its size.

## Questions for the owner

None left. The three questions of 2026-12-25 are answered in the decisions
table.
