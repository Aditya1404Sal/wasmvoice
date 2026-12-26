# Stage 8: the hand test

This hand test covers only what plan 8 changed: the hardening of the Transcribe tab, helper-v2 and the `.pdf` button. It needs your eyes and your Mac. Each numbered step says what to do and what you should see.

The GitHub release `helper-v2` and the test deploy come first (you give the word for each).

Use the test site on your Mac, in Chrome. Use a phone too for the PDF in step 4.

## Before you start

You need:
- Chrome on the Mac, with the test site open in a private window.
- A YouTube link of a video that you may download, in a language that uses the Devanagari script (for example Hindi).
- A file that is not audio, for example a text file that you renamed to `.mp3`.

## Steps

1. Open the Transcribe tab, paste a link and press `Get`. What you should see: when no helper runs, the dialog opens. Copy its line (it names `helper-v2`), paste it in Terminal and press Return. It installs helper-v2 in `~/.wasmvoice-helper` (over helper-v1, if one is installed), with no password question, and says that the helper runs. The dialog says `The helper is ready.` Close the dialog: the Get went on, and the transcript of this step waits for `Start` behind it. Remove it, or use it in step 3.
2. Paste a YouTube link and press `Get`. What you should see: the line `Getting the video's details.` and the button `Cancel` show until the title comes. Press `Cancel` before the title comes: the form is back, with the link still in the field.
3. Press `Get` again, choose the language of the video, then press `Start`, and wait for the transcript. What you should see: the title, the progress, and then the lines of text with the buttons `Copy`, `Download .txt`, `.srt`, `.vtt` and `.pdf`.
4. Press `.pdf` and choose Save as PDF in the print window. Open the file on the Mac. Send it to a phone (for example by AirDrop or mail) and open it there too. What you should see: the page is narrow, the text reads on the phone without zooming, and `wasmvoice.com` is at the bottom of each page. There are no times. The length line reads like `Hindi (हिन्दी) · 12 min 40 s`. The Devanagari conjuncts and vowel signs look right. If the print window adds Chrome's own date and address lines, turn off "Headers and footers" once, and save again.
5. Drop a file that is not audio and press `Start`. What you should see: the item stops with an error. Reload the page: the error is still there. It goes only when you press `Try again`.

If a step does not give what it says, write down the step number and what you saw instead.
