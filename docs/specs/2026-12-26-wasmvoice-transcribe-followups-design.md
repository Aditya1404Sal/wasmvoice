# wasmvoice: Transcribe follow-ups (hardening and PDF), design

Date: 2026-12-26. Status: draft, waits for the owner's approval. Builds on
the Transcribe design (`2026-12-25-wasmvoice-transcribe-design.md`), live on
wasmvoice.com since 2026-12-26.

## Why

The owner's hand test and the final review of the Transcribe tab left a few
points that a person using the site meets. And a transcript should be easy to
read and share on a phone, where the owner says it will be read and shared.

## Goals

1. **Hardening:** fix the six points below that a person meets.
2. **PDF:** a `.pdf` download of a transcript, made for reading on a phone.

## Non-goals

- The test-only and comment-only items of the review list.
- Times in the PDF (the owner's pick: "No times"; the `.srt` and `.vtt` files
  keep the times).
- Transcribe on a phone. The PDF is made on the computer and sent to the
  phone.

## Anti-goals

- A PDF with broken letters in any script that the tab offers (Devanagari
  and the other Indic scripts above all).
- A clean-up that removes a person's finished text, or files that a running
  job still needs.

## Approaches (PDF)

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | The browser's own Save as PDF: `.pdf` opens Chrome's print window on a phone-sized print layout of the transcript | Every script comes out right, because the browser lays out the text and embeds the fonts. Nothing new to download and no new library. One extra step: the person picks "Save as PDF" in the print window once (Chrome remembers it). |
| B | A PDF file written by the page | One click and no print window. But laying out Indic scripts needs a text-shaping engine (about 1-2 MB) and a font for each script, downloaded on first use: new libraries, much more work, and a risk of broken letters. |

The owner picked A.

## The PDF

- The download row gets a fourth button after `.vtt`: `.pdf`.
- `.pdf` sets the page title to the transcript's title (Chrome names the
  file after it), opens the print window, and sets the title back after.
- A print-only layout (`@media print`) shows only the transcript. The tabs,
  the shelf and every control are hidden.
  - On top: the title. Under it: the language and the length, for example
    `Hindi (हिन्दी) · 12 min 40 s`.
  - Then the text: the same lines as the `.txt`, joined into short
    paragraphs. A new paragraph starts where the gap between two lines is
    long, so a song's verses stay together.
  - On each page, a small `wasmvoice.com` at the bottom.
- *My calls:* a narrow page of about 100 × 178 mm (a phone's shape) with text
  of about 13 pt, so it reads on a phone without zooming; the paragraph gap
  measured on the stage-0 clips (a speech talk and the two songs); the
  system fonts, which the browser embeds in the PDF.

## The hardening

Each point: what happens today, and what a person should get.

1. **Files left after a failure.** A dropped file that fails ("Drop the file
   again", unreadable, no sound) keeps the part files written so far: up to
   about 0.95 GB for 3 hours with "Music behind the voice". And a reload at
   the moment the parts are saved keeps the link's audio for ever. *Fix:* the
   job removes the parts and the source when it fails before all parts are
   cut, and removes a leftover source when the transcript is ready. Remove
   on the shelf already removes everything.
2. **Nothing shows between Get and the title.** For 20-60 s after Get (or
   after the dialog says the helper is ready) the tab shows nothing, and Get
   and Start are off. *Fix:* a status line `Getting the video's details.` and
   a `Cancel` button until the title shows; Cancel stops the request and the
   form is as before.
3. **An error that is gone before it can be read.** *Fix:* a transcript's
   error stays visible, word for word, until Try again or Continue, and the
   page also writes it with its details (code, helper line) to the browser's
   console. The unexplained first-run error of the hand test can then be
   read if it comes back.
4. **Continue counts the space twice.** It asks for the whole length again,
   although the parts are already stored; after a reload a dropped file even
   counts as 3 hours. A 10-minute transcript can be refused on a nearly full
   disk. *Fix:* count only what is still to come: the models not stored, and
   no new parts once the parts exist.
5. **`&`, `<` and `>` in the `.vtt`.** They are written as they are, and some
   players then drop the cue. *Fix:* write them as `&amp;`, `&lt;` and
   `&gt;` (the `.srt` and `.txt` stay as they are).
6. **The helper's first yt-dlp step has no time limit, and keeps running
   when the page goes.** A page that gave up (or pressed the new Cancel) gets
   "busy" until yt-dlp ends. A helper that refuses the page (403) shows "the
   helper does not run". *Fix:* the helper stops yt-dlp when the page's
   request goes away, and gives the details step a limit of 2 minutes (then
   the yt-dlp message with "timed out"); the page says
   `The helper did not accept this page. Install it again with the line in
   the dialog.` for a refused page.

Point 6 changes `helper.ts`, so it ships as a new release `helper-v2`
(install.sh and the dialog's line then name helper-v2). A helper-v1 that is
already installed keeps working: the protocol does not change. The release
and the deploys wait for the owner's word, as before.

## New page text (for the owner to read)

- `.pdf` (the download button)
- `Getting the video's details.` and `Cancel`
- `The helper did not accept this page. Install it again with the line in the dialog.`

## Left to the builder

The exact paragraph gap, the page size within a phone's shape, the fonts, how
the clean-up finds the files of a failed transcript, and the tests. Every
point gets a test that fails before its fix.

## Order

The hardening first, then the PDF, then one review, then the owner's hand
test on the test site, then live, each on his word. After that: the disk
reclaim on this Mac (the owner's request).
