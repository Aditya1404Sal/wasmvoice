# wasmvoice stage 5: the Bookshelf look and "choose a voice, then start"

Date: 2026-12-14. Status: draft for the owner's approval.
This document adds to `docs/specs/2026-12-12-wasmvoice-v1-design.md` (the v1 spec). Where the two differ, this document wins, and the v1 spec gets a dated note (section 7).

## 1. Intent

Two owner requests for stage 5:

1. **"Can we make the site prettier?"** The owner saw three directions as mockups and chose **A · Bookshelf**: warm paper, serif titles, books as cloth covers, a "Contents" list, a round play button.
2. **"I'd appreciate if the user was able to preview all the voices first, before the conversion actually started."** Today a dropped book starts at once with the last or the recommended voice. The owner does not know which voice is best before he hears them, and a later change makes the book again from the start.

## 2. Goals, non-goals, anti-goals

**Goals**
- A new book waits until the person presses **Start**. Before that, the person can hear every built-in voice at once, with no model download.
- The person can hear the chosen voice read the first lines of **their own book** before the start.
- The whole site gets look A, in light and dark, on a computer and on a phone.
- The wake-lock switch from the owner's decision of 2026-12-14 ("A switch, off by default") has its place in the book view.

**Non-goals**
- One Start for several waiting books ("use this voice for all").
- Ready clips for described voices or for OmniVoice.
- New voices or models. A web font. A light/dark switch in the page (the page follows the system setting).

**Anti-goals** (failure, also if it works)
- A new book starts to convert before the person presses Start.
- The page loads anything from a host other than the site and the model host it uses today.
- Book text leaves the device. A ready clip of a cloned or recorded voice.

## 3. Constraints

All v1 constraints stay: no npm, no new tool or library without the owner's yes, Node built-ins and headless Chrome over CDP for automation, everything is static files. Also:
- Fonts are system fonts only. No font file is added.
- Every button, chip and select is at least 44 px high.
- Text contrast is at least 4.5:1 in both palettes (the values in 5.1 are checked).

## 4. Approaches

**Look.** Three directions were drawn (mockup canvas, private: https://claude.ai/artifact/NedFeQShLGBEhrrLcdbRYk): A · Bookshelf, B, C. The owner chose **A**.

**Voice samples before the start.** An English book has 65 built-in voices (Supertonic 3: 10, Kokoro: 28, PocketTTS: 26, OmniVoice: 1). To make all their samples on the device, the page must download about 2.2 GB of models first.
- *Made on the device* (today's Listen): no change to the site size, but minutes of downloads and work before the first comparison.
- *Ready clips only:* one short clip per built-in voice, made once and shipped with the site. Instant, about +15 to 25 MB for the site. No sample from the person's own book.
- *Ready clips + "Hear it read from your book":* the ready clips, and for the chosen voice a sample from the first lines of the book, made on the device. The owner chose **this one**. The model must download for the conversion anyway, so this costs no extra download.

**When the book waits.** Every new book waits for Start; the last choice is already selected, so one click is enough. (Designer's call: a "wait only for the first book" rule would surprise a person who wants to change the voice for the second book.)

## 5. The design

### 5.1 Look A

**Reference.** The two mockups of look A are in `docs/specs/2026-12-14-stage-5-mockup/` (`look-a-computer.html`, `look-a-phone.html`). Read them as text: they need the mockup tool's runtime to draw. They are a guide to the arrangement and the values, not a pixel reference. They do not show the voice pane; 5.2 describes it, in the same tokens.

**Colours.** Light is the default; dark follows `prefers-color-scheme: dark`.

| Token | Light | Dark |
|---|---|---|
| page background | #F5EFE4 | #1C1917 |
| panel | #FFFCF6 | #26211D |
| ink | #2A2420 | #EFE6D8 |
| muted text | #6B6158 | #B0A495 |
| line | #E4D9C8 | #3E3630 |
| accent (primary button, links, focus) | #2F5D50, hover #1E3F36 | #8CC4B2, text on it #10241E |
| ready | #2F6B45 | #8FCB9F |
| remove | #9A3B2E | #E8917F |
| disabled button / its text | #CFC4B2 / #4E463F | #4A423B / #CFC4B2 |
| mini player (phone) / its progress | #2A2420 / #9CC7B8 | same |

Text on the accent in light is #FFFFFF. Measured contrast: every text pair is 5.3:1 or more.

**Type.** Titles, book titles, "Contents" and chapter names: `"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif`. Everything else: `system-ui`. The logo is a small mark of wave bars beside an italic serif "wasmvoice".

**Covers.** A book with a cover image in its EPUB shows that image. A book without one gets a generated cloth cover: a cloth colour chosen from a fixed list by a hash of the title (the list starts with oxblood #6E2F2A with gold #EFDDB2 and rule #C9B27E, and navy #2E4756 with #E6E1D3), the title in spaced capitals, a thin rule, the author, and an inset shadow at the spine. The selected book has a 3 px accent ring.

**Computer layout** (as in the mockup): a header with the logo, the Audiobooks / Text tools and the device line; the shelf on the left with the covers, "Narrations" and Manage; the book view on the right; the player at the bottom.
- The book view: the cover, the serif title and the author, the voice and language line with "Change voice", the progress line, the buttons, then **Contents**: one line per chapter with a Roman numeral, the chapter name, a dotted leader (`border-bottom: 1px dotted #B9AC98`; dark #5A5047), the length or the state, and a round play button for a ready chapter.
- Buttons and selects are pills (radius 20 to 22 px). The player has a round 52 px accent play button.

**Phone layout** (width up to 640 px): the shelf becomes one row of covers that scrolls sideways, with "+ Add a book" at its end. The book view follows below. The player becomes a dark rounded mini player fixed at the bottom (play/pause, title, chapter, a thin progress line). A tap on it opens the full player controls as a sheet. The mini player hides while the voice pane is open. (Designer's calls, not in the mockup:) The header holds the logo, the device line ("This phone: fast") and the Audiobooks / Text tabs. On a phone, Narrations go under the text box of the Text tool. Manage and the Notices and Privacy links go in a footer line at the end of the page, above the space of the mini player.

**Focus and motion.** A 2 px accent outline with a 2 px offset on every focused control. No animation that `prefers-reduced-motion` does not allow.

### 5.2 Choose a voice, then Start

**A new book.**
1. A dropped or chosen file becomes a book with the new state **"choosing"**. It gets the model and voice as today (the last choice for books, else the recommendation). There is no space check and no queue work yet.
2. The voice pane opens at once for this book, with the title **Choose a voice for "<book title>"**. The selected voice is marked.
3. On the shelf, a book in "choosing" shows the status **Choose a voice**. When several files are dropped, the pane opens for the first one; the others wait on the shelf. After Start, the pane opens by itself for the next "choosing" book of the same drop.
4. **Start the audiobook** saves the choice for books (as "Use this voice" does today), does the space check and puts the book in the queue. When the space is short, the book stays in "choosing" and shows the message.
5. When the person closes the pane without Start, the book view shows: "This book waits for a voice." with **Choose a voice** and **Start with <model> · <voice>**. After a reload it is the same.
6. For a book in "choosing", the pane header has the book's **Language** list too (a TXT book often gets the wrong language guess). A language change asks nothing (no work exists), sets the new model, voice and chunk counts with the same rule as today's language change, keeps "choosing" and draws the pane rows again. A voice change from the book view's voice list also keeps "choosing".
7. **A "choosing" book follows the newest choice.** When a Start or a "Use this voice" saves a new choice for books, every other book in "choosing" gets that choice again by the add rule (the saved choice when a model of it speaks the book's language, else the recommendation). So its "Start with …" button and its pane show the newest voice.
8. A book that no model speaks, or a file with an error, stays "paused" with its message as today. It does not get the pane.

The queue never takes a book in "choosing": only Start puts it in the queue, and the page start only changes "waiting" and "converting" books. `hasWork` is false for it. Books from before this change keep their states.

**The voice pane.** The same pane serves three uses: a new book, "Change voice" of a started book, and the Text tool. The rows stay one per model, sorted and described as today (recommended badge, speed, size, languages, licence, notes).
- Each voice of a row is a **chip**: a pill with the voice name. Only one sample plays at a time.
- **A chip with a ready clip** has a small play mark. A click on it plays its clip at once and selects that voice. A click on the playing chip stops it.
- **A chip without a ready clip** (OmniVoice, described voices) has no play mark. A click only selects it, so a choice never starts a download by itself. Its sample comes from the bar: "Hear it read from your book" for a book, **Listen** in the Text tool. When the model is not on the device, the bar shows the download size beside that button ("First use downloads 1.35 GB"). The progress shows in the bar ("Downloading the model · 34%", then "Making the sample").
- "Describe a voice" stays in the rows of models that can use one.
- One bar at the bottom of the pane stays in view: **Chosen: <model> · <voice>**, then the buttons of the use:
  - a new book: **Hear it read from your book** and **Start the audiobook** (primary);
  - a started book: **Hear it read from your book** and **Use this voice** (primary; the restart question as today when the book has work);
  - the Text tool: **Listen** when the chosen voice has no ready clip, and **Use this voice** (primary).

**Hear it read from your book.** The chosen voice reads the first chunk of the first chapter that has at least 400 characters of text (this skips title and copyright pages). The chunk is cut by the chunker for the chosen model and the book's language. It runs on the device as a short job, with the same progress and space check as Listen. The downloaded model stays on the device, so the conversion does not download it again. The bar shows the progress and plays the sample when it is ready.

### 5.3 Ready clips

- **Which.** One clip for each (model, language, voice) that the catalogue offers, except OmniVoice: Supertonic 3 in its 31 languages × 10 voices, Kokoro's 49 voices each in its own language, PocketTTS's 7 models with their voices. That is 524 clips today.
- **Text.** The sentence of the language from `site/js/text/samples.js`, the same sentence Listen uses today, with the same engine arguments as Listen.
- **Files.** `site/clips/<modelId>/<language>/<voiceId>.m4a`, AAC, mono, made with the site's own encoder. The budget: at most 80 KB a clip and 25 MB together.
- **Manifest.** `site/clips/clips.json`: `{ "version": 1, "clips": { "<modelId>": { "<language>": { "<voiceId>": { "bytes": n, "sha256": "…" } } } } }`. The page reads it once from the site; a voice with an entry plays its clip with an `<audio>` element.
- **How they are made.** A tool `tools/make-clips.mjs` (Node built-ins only) drives headless Chrome over CDP against the local site server with the local model copy, so the clips come from the same wasm engine and encoder as the site. It writes the files and the manifest. It runs on the owner's Mac when the catalogue or the sentences change. The clips are committed to the repository.
- **Test.** `tests/clips.test.mjs`: every (model, language, voice) the catalogue offers, except OmniVoice, has a manifest entry and a file with the same size and SHA-256; no entry exists without a catalogue voice; the sizes stay in the budget. A catalogue change without new clips fails this test.
- **Notices and privacy.** notices.html gets a line: the voice clips were made with Supertonic 3 (OpenRAIL-M), Kokoro (Apache-2.0) and PocketTTS (CC-BY-4.0) from the site's own sentences. privacy.html: voice samples come from this site; a sample from your book is made on your device.

### 5.4 The wake-lock switch

In the book view, under the progress line, while the book is waiting or converting: a switch **Keep the screen on while this book converts**, off by default. One setting for the device (local storage). When it is on, a small muted line says "Works while this tab is in front."
- On, the tab visible, and a book converts: the page holds a screen wake lock.
- The page lets the lock go when no book converts (ready, paused, failed, choosing) or the switch goes off. When the tab is visible again, the page asks for the lock again.
- A browser without `navigator.wakeLock` does not show the switch.

## 6. Left to the builder

The CSS structure and exact spacing; the rest of the cloth colour list; the chip layout; how the bar stays in view; the clip bitrate inside the budget; the internals of `make-clips.mjs`; the name of the shelf call that changes a "choosing" book; the cache rule for `/clips/` in `_headers` (the same kind as the other static files).

## 7. Spec changes (dated notes in the v1 spec)

- 6.6 Conversion jobs: a new book waits in "choosing" until Start.
- 6.8 The shelf: the book state "choosing".
- 6.10 Voices: Listen plays a ready clip made once with the site; OmniVoice and described voices make their sample on the device; "Hear it read from your book".
- 6.11 Screens: look A, the phone layout, the voice pane bar, the wake-lock switch.

## 8. Acceptance (automated browser checks, then the owner's hand test)

- A dropped EPUB becomes a book in "choosing", the pane opens, and no engine run and no model download start.
- A click on the OmniVoice chip selects it and starts no download.
- Two books dropped together: Start on the first with a new voice opens the pane for the second, with the new voice selected.
- A click on a Kokoro chip plays `/clips/kokoro-82m-q8/en/<voice>.m4a` with no request to the model host.
- "Hear it read from your book" makes a sample from the first chapter with at least 400 characters.
- Start converts the book with the chosen voice, and the next book gets that voice selected.
- Pane closed, then a reload: the book is still "choosing" and nothing converts.
- A language change in "choosing" asks nothing and the book stays in "choosing".
- The clips test passes; screenshots at 1280 and 390 px in light and dark; every control is at least 44 px high.
- The wake-lock switch: off by default; on, it holds a lock only while a book converts and the tab is visible.
