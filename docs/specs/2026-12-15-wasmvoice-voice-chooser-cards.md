# wasmvoice: the voice chooser as model cards (short design)

Status: approved by the owner, 2026-12-15. Mockup: board "B · Models side by side" on the canvas "wasmvoice Text tab: voice chooser mockups".

## Intent

In the Text tab, the model is the big choice (speed on this device, download size, quality, licence), but it hides in a small grey line ("Voice model: OmniVoice (CC-BY-NC)"), and the voice is a separate select that lists only that model's voices. "Change voice" opens a second chooser. The owner chose layout B: the models side by side as cards, and under them the voices of the chosen model as chips. The same chooser goes into the book voice pane, so a person learns one chooser.

## Goals

1. The Text tab shows the chooser inline: the Language select (as today), the model cards, the voice chips of the chosen model, then `Make the audio`.
2. The book voice pane shows the same cards and chips in place of its rows. Its title, its language select and its bar (`Chosen:`, `Hear it read from your book`, `Start the audiobook`) stay as they are.
3. Each card shows what the pane rows show today, in this order: the name and the `Recommended` badge; the speed on this device (green when fast, the error colour when slow) and the download size or `on this device`; the number of languages and of voices for the language; quality as 4 dots (catalogue `quality` 1 to 4); the licence. `Personal use only` shows in the error colour for a model whose licence says so (OmniVoice). The estimate for the book (`About 40 min for this book`) stays on the book pane's cards.
4. A click on a card chooses the model and shows its voices, with the saved voice for that model chosen, else its default voice. A click on a chip chooses the voice and plays its ready clip, as chips do today (and pauses the player, as the fix wave made them do). OmniVoice's chips: `Automatic`, the person's described voices, and `Describe a voice`, as today.
5. Filter chips over the voice chips (`All N`, `Female`, `Male`, and the accents) only for a model whose voice labels carry them (Kokoro: "Heart (US, female)"). A model with ten voices or fewer shows no filters. At most 10 voice chips show; a `N more` button shows the rest.
6. Layout: 2 cards a row on a computer, 1 a row on a phone (640 px and under). Every control 44 px or more; text pairs 4.5:1 or more, light and dark.

## Non-goals

- No search box (layout C), no recent voices (layout A).
- No change to how a choice is saved (the choice for books and the choice for texts stay apart), to the recommendation, or to the models in the catalogue.
- No new samples: chips play the ready clips that exist.

## Approach

One sensible way: move the row drawing of `site/js/ui/voice-pane.js` into one chooser module that draws cards and chips into a given element, with the purpose (`book` or `text`), the language and the current choice as input, and an `onChoose` callback. The pane uses it inside the pane; the Text tool uses it inline in place of its Voice select, model line and `Change voice`. Two separate implementations would drift (the pane and the tab would show different facts); a pane-only change would leave the Text tab as it is, which is what the owner wants changed.

## Left to the builder

The module's name and file; the exact CSS of the cards (from the mockup and the site's tokens); how the filter chips read the accent and gender from the labels; tests: unit tests for the card facts and the filters, browser checks for both places (choose a card, choose a chip, the clip plays and the player pauses, the phone layout, 44 px, contrast).

## When

After the hand test (the owner's word, 2026-12-15), in the same round as the hardening pass, then one test deploy.
