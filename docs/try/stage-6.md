# Stage 6: the hand test

This hand test covers only what plan 6 changed. It needs your ears and your eyes. Each numbered step says what to do and what you should see.

Use the test site: https://test.wasmvoice.com. Use it on your Mac first, then on your phone (step 22 on).

A first note. The earlier guides talk about the Text tab's `Voice` list, `Change voice` and `Listen`. They are gone. The `Voice` list and `Change voice` are now the model cards and the voice chips. `Listen` is now `Hear it`.

## Before you start

You need:
- Chrome on the Mac, and your phone with its own browser.
- Three short files: two EPUB files and one TXT file. One more file that cannot be read, for example a text file that you renamed to `.epub`.
- A PDF whose outline has exactly one top-level item (with chapters below it).
- A book in a language that no model speaks, if you have one. If you have none, skip step 17.
- One book with a long word in its title (10 letters or more), for step 23.

## Steps

1. Open the test site in a private window. What you should see: in the Audiobooks view, a panel with the heading `Turn any book into an audiobook`, four points with check marks (the last one has the link `Open source`, which opens the GitHub page in a new tab), and under a thin line the drop line. Press the `×` at the top right of the panel. What you should see: only the drop line stays. Reload the page. What you should see: the panel stays closed.
2. Look at the header. What you should see: a mark with an orange block with a bite, black rings and a black line that draws `w v`. Look at the browser tab. What you should see: the same mark as the tab icon.
3. Change the Mac's setting in System Settings, Appearance, to light and then to dark. What you should see: the mark and the tab icon stay clear in both.
4. Open the Text tab. What you should see: there is no `Voice` list and no `Change voice`. Under the text box are cards, side by side (two in a row on a Mac), one for each model that speaks the language. Under the cards and their voice chips are `Make the audio` and `Hear it`.
5. Look at one card. What you should see, in this order: the name of the model, a `Recommended` badge on one card only, the speed on this computer (green when fast, red when slow), the size, the languages, the number of voices, the quality as dots, and a link to the licence. The OmniVoice card says `Personal use only` in red. A card that is slow here says `Best quality, slow on this computer`.
6. Click the Kokoro card, with English as the language. What you should see: under the cards are the voices of Kokoro as chips. A chip with a play mark plays a short ready clip when you click it, and the voice is chosen. Click another chip: the first clip stops. What you should see: the filters `All 28`, `Female`, `Male`, `US` and `UK` show above the chips. Click `Female`: only those chips stay. At most 10 chips show, then a button `N more`. Click it: all the chips show.
7. Click the PocketTTS card, with English as the language. What you should see: no filters, and the button `16 more`.
8. Click the OmniVoice card. What you should see: the chips are `Automatic`, the voices that you described (if any), and the button `Describe a voice`. The chips have no play mark and no clip. Click a card of another model, then look for `Describe a voice`: instead there is the line `This model cannot use a described voice.`
9. Use the Text tab with a chosen voice of a model that is on this computer or small (Kokoro or Supertonic 3, not OmniVoice). Leave the text box empty and click `Hear it`. What you should see: the chosen voice reads a short sample sentence of the language. Type a few sentences of your own, then click `Hear it`. What you should see: the voice reads the first lines of your text, not the sample sentence. Click `Make the audio`: the audio of all your text is made, as before.
10. Click `Hear it` with an OmniVoice voice, and again with a voice that you described. What you should see: it works for both. It may take a while on this computer. Choose a language that has no sample sentence, empty the box and click `Hear it`. What you should see: the line `No sample sentence for this language.`
11. Drop one EPUB on the page. What you should see: the book appears on the shelf with the status `Choose a voice`, and a pane opens with the title `Choose a voice for` and the name of the book. The pane has the same cards and chips as the Text tab.
12. In the pane, choose a voice of Kokoro or Supertonic 3, then click `Hear it read from your book`. What you should see: you hear the first lines of your own book in the chosen voice. Then click `Start the audiobook`. What you should see: the book converts with that voice. Now open the Text tab. What you should see: the Text tab kept its own choice. The pane's choice did not change it. Choose another voice on the Text tab, drop another EPUB, and look at its pane: the pane kept its own choice too, not the one of the Text tab.
13. While that book converts, look under the line with the progress. On a computer, what you should see: the line `Keep this tab open` and then `until the book is ready. It can be in the background; the computer must not sleep.` Switch to another tab for a moment and back: the book kept converting. On the phone (step 22 on), the line says `Keep this page in front with the screen on. In the background the work pauses.` Pause the book: the line goes. Pause or remove the books that convert before the next steps.
14. Drop three files together: two good files and the file that cannot be read. What you should see: the two good files appear on the shelf. A line says `1 of 3 files could not be read:` with the name of the bad file and the reason in brackets. Remove the books that wait.
15. Click the file button of the page (not a drop) and choose two files in the dialog. What you should see: the button takes several files, and both appear on the shelf. Remove them.
16. Drop a PDF with a few hundred pages, or a large one. What you should see: while the file is read, a line says `Reading <file name>.` with the real name. The line goes when the book is on the shelf. Then drop the PDF whose outline has one top-level item. Choose a voice and click `Start the audiobook`. What you should see: the chapters are the items one level down, not one chapter with the whole book.
17. Drop a book in a language that no model speaks. Change its language in the book view to one that a model speaks. What you should see: the book waits for a voice, and the pane opens so that you choose one. Skip this step if you have no such book.
18. On a computer, drop a book and keep its pane open. On the shelf, press `Remove` on that book and confirm. What you should see: the pane closes and the Audiobooks view comes back.
19. Open Manage (the `Manage` button in the storage line). What you should see: every size is in MB or GB, in one unit system (decimal): the same book is not 5 MB in one place and a different number in another. The storage line under the shelf uses the same units.
20. Choose a card of a model that is not on this Mac yet, and click `Hear it`. What you should see: a download line like `Getting the voice model: N MB of 313 MB (one time)`, with the real size of that model and MB or GB as the unit. When the download is over you hear the sample.
21. Start a book (the pane's `Start the audiobook`). While it converts, go to the Text tab, choose a voice and click `Hear it`. What you should see: the line `Waiting: a book is converting. The sample comes next.`, then the sample plays within about half a minute, and the book keeps converting.
22. Open https://test.wasmvoice.com on your phone. What you should see: the shelf is one row of covers that you slide sideways. Open the Text tab: the cards are one in a row, and every chip and button is easy to hit with a thumb. Drop or choose a short file and check that its pane has the same cards, one in a row.
23. On the phone, look at the shelf cover of the book with the long word in its title. What you should see: the word stays whole on the cover. It is not cut in two lines of letters.
24. Turn the phone to the side and back. What you should see: nothing is cut off, and no text runs outside the screen.

If a step does not give what it says, write down the step number and what you saw instead.
