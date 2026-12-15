# Stage 5: the hand test

This is the one hand test for the whole site. It needs your ears and your eyes. Each numbered step says what to do and what you should see.

Use the test site: https://test.wasmvoice.com. Use it on your Mac first, then on your phone (step 12 on).

## Before you start

You need:
- Chrome on the Mac, and your phone with its own browser.
- Two or three book files: an EPUB, a PDF with text, and a short TXT file. Have one programming book (a PDF or an EPUB with code) too.
- Apple Books on the Mac, for step 15.

## Steps

1. Do the checks of the earlier stages first. They are in these guides: [stage 0](stage-0.md), [stage 1](stage-1.md), [stage 2](stage-2.md), [stage 3](stage-3.md) and [stage 4](stage-4.md). The test site works the same way. Where a guide says `http://127.0.0.1:8590/`, open https://test.wasmvoice.com instead. Skip the lines that start your own server, use the local model copy (`--mirror`, `Use the local copy of the models`) or use `adb reverse` for the phone. The test site has no `/lab/` page, so skip the steps that use it, and the models come from Hugging Face. What you should see: every other step of those guides gives the result it says.
2. Open the test site. Drop one EPUB on the page. What you should see: the book appears on the shelf with the status `Choose a voice`. A pane opens with the title `Choose a voice for` and the name of the book. The book does not start to convert, and nothing downloads. Close the pane: the book view then says `This book waits for a voice.`
3. In the pane, click a voice of Kokoro or Supertonic 3 (the small play mark on the chip). What you should see: you hear a short sample at once, and the voice is chosen. Click a second voice: the first one stops. What you should see after that: the bar at the bottom of the pane says `Chosen:` with the name of the model and the voice.
4. Click a voice of OmniVoice. What you should see: the voice is chosen, but no sound plays and no download starts. A click on a voice of this kind only chooses it.
5. Click `Hear it read from your book`. What you should see: the bar shows the progress. If the model is not on your Mac yet, it shows the size to download first. Then you hear the first lines of your own book in the chosen voice. The lines are not the title page or the copyright page.
6. Click `Start the audiobook`. What you should see: the book starts to convert, with the voice you chose. Next, drop a second copy of a book, close its pane without Start: the book view says `This book waits for a voice.` and gives `Choose a voice` and a `Start with` button. Reload the page. What you should see: the book is still waiting, and nothing converts until you click Start.
7. Drop two books together (the PDF and the TXT file, for example). What you should see: both appear on the shelf. The pane opens for the first one. Choose a new voice for it and click `Start the audiobook`. What you should see: the pane opens for the second book, and the new voice is already chosen there.
8. Drop a PDF with text. Choose a voice and click `Start the audiobook`. What you should see: the PDF becomes a book with chapters (a PDF without an outline gets one chapter for every 10 pages). Play a ready chapter. What you should hear: the text of the pages, not page numbers or running heads, in sentences that sound natural. Then drop a PDF that is only scanned pictures, if you have one. What you should see: the message `This PDF has no text that the site can read.`
9. Import a programming book (a PDF or an EPUB with code). Open a chapter with a code listing and click `Hear it read from your book`, or convert that chapter and play it. What you should hear: `Code.` before a listing, symbols read as words (for example `open paren`, `equals`), and `End of code.` after it. If the book has a table, you hear it row by row with its headers. A novel sounds as it did before.
10. Look at the page in light and in dark. Change the Mac's setting in System Settings, Appearance. What you should see: a warm paper look in light and a dark brown look in dark. Titles are in a serif font. The text is easy to read in both. A book without a cover image gets a cover of coloured cloth with its title.
11. While a book is converting, in its book view, find the switch `Keep the screen on while this book converts`. The switch is hidden when no book converts, and in a browser without screen wake lock. What you should see: it is off. Turn it on: a small line says `Works while this tab is in front.` Leave a book converting with the tab in front. What you should see: the Mac screen does not go dark while the book converts. After the book is ready, the screen can go dark again as usual.
12. Open https://test.wasmvoice.com on your phone. What you should see: the shelf is one row of covers that you can slide sideways, with `+ Add a book` at the end. The book view is below it. Every button is easy to hit with a thumb.
13. On the phone, drop or choose a short TXT or EPUB file, choose a voice, and click `Start the audiobook`. What you should see: the book converts. When a chapter is ready and you play it, a dark mini player sits at the bottom with play and pause, the title and a thin progress line. Tap it. What you should see: the full controls open. The mini player hides while the voice pane is open. While the book converts, the switch from step 11 is in its book view, if your browser has screen wake lock. It is hidden when no book converts.
14. Turn the phone to the side and back. What you should see: nothing is cut off, and no text runs outside the screen.
15. On the Mac, when a book is ready, click `Download the audiobook (M4B)`. Open the file in Apple Books. What you should see: the book opens with its chapters listed, its title, its author and its cover. Play it: it sounds like the site's player.
16. Last, use your own EPUB, one you know well. Choose a voice, listen to the sample from your book, click Start, and play a chapter or two. What you should see and hear: the chapters have the names from the book, the voice is clear, and the pauses between sentences sound natural. Write down anything that sounds wrong, with the chapter name.

If a step does not give what it says, write down the step number and what you saw instead.
