# Stage 2: audiobooks

Each numbered line is one step and its expected result. The runner covers the clicks; these steps need ears or eyes.

## Before you start

Start the page as in `docs/try/stage-1.md` ("Before you start"): the owner's own server on port 8590, with the local model copy. Use `http://127.0.0.1:8590/` on the Mac.

## Steps

1. Run `node tools/browser/run.mjs`. Expected: the last lines say `browser checks: 32 passed, 0 failed, 2 skipped` (stage 1: 9 passed, `resume a stopped download` skipped; stage 2: 23 passed, `a real EPUB keeps its table of contents` skipped). Screenshots of failures are in the `report:` folder.
2. Get a public-domain EPUB yourself (for example "The Time Machine" from Project Gutenberg), then run `node tools/browser/run.mjs --only stage-2 --epub <file>`. Expected: `PASS  stage-2 / a real EPUB keeps its table of contents`.
3. Drop that EPUB on the shelf at `http://127.0.0.1:8590/` and play chapter 1 while later chapters convert. Expected: clear speech in the voice M1. The pauses between sentences sound natural, and there is no click where two parts meet (about every 20 sentences).
4. Drop a French EPUB. Expected: the speech is French.
5. When the book is ready, download the M4B and open it in Apple Books on the Mac. Expected: the title, the cover and the chapter list of the book; a tap on a chapter goes there.
6. Open the same M4B in QuickTime Player. Expected: its chapters are in the chapter menu.
7. If you use Audiobookshelf, add the M4B. Expected: it shows the chapters.
8. Look at the Audiobooks page, the book view, the player bar and the Manage view (the `Manage` button after the storage line). Expected: a calm, readable page (the style is yours to change).
9. On the phone (when it is connected): play a ready chapter and lock the screen. Expected: the lock screen shows the chapter and the play, pause and 15-second controls. Then run `node tools/browser/run.mjs --phone`.
10. From `docs/try/stage-1.md`, only step 9 (Safari), Part B and Part C are still by hand; the runner covers Part A's other steps.
