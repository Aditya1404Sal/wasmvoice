# Stage 8: the hand test

This hand test covers only what plan 8 changed: the hardening of the Transcribe tab, helper-v2 and the `.pdf` button. It needs your eyes and your Mac. Each numbered step says what to do and what you should see.

The GitHub release `helper-v2` and the test deploy come first (you give the word for each).

Use the test site on your Mac, in Chrome. Use a phone too for the PDF in step 4.

## Before you start

You need:
- Chrome on the Mac, with the test site open in a private window.
- A YouTube link of a video that you may download.
- A file that is not audio, for example a text file that you renamed to `.mp3`.

## Steps

1. Open the Transcribe tab, press `Get` with a link pasted, and open the dialog. Copy its line (it names `helper-v2`), paste it in Terminal and press Return. What you should see: it installs helper-v2 over helper-v1 in `~/.wasmvoice-helper`, with no password question, and says that the helper runs. The dialog says `The helper is ready.`
2. Paste a YouTube link and press `Get`. What you should see: the line `Getting the video's details.` and the button `Cancel` show until the title comes. Press `Cancel` before the title comes: the form is back, with the link still in the field.
3. Press `Get` again, then `Start`, and wait for the transcript. What you should see: the title, the progress, and then the lines of text with the buttons `Copy`, `Download .txt`, `.srt`, `.vtt` and `.pdf`.
4. Press `.pdf` and choose Save as PDF in the print window. Open the file on the Mac, and then on a phone. What you should see: the page is narrow, the text reads on the phone without zooming, and `wasmvoice.com` is at the bottom of each page. There are no times. The length line reads like `Hindi (हिन्दी) · 12 min 40 s`. The Devanagari conjuncts and vowel signs look right. If the print window adds Chrome's own date and address lines, turn off "Headers and footers" once, and save again.
5. Drop a file that is not audio and press `Start`. What you should see: the item stops with an error. Reload the page: the error is still there. It goes only when you press `Try again` (or `Continue`).

If a step does not give what it says, write down the step number and what you saw instead.
