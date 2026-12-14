# Stage 4: a voice described in words

Each numbered line is one step and its expected result. The runner covers the clicks; these steps need ears or eyes.

The site makes no voice from a recording or a file (owner decision, 2026-12-14). A voice you make is described in words, and it copies no real person.

## Before you start

Start the page as in `docs/try/stage-1.md` ("Before you start"): the owner's own server on port 8590, with the local model copy. Use `http://127.0.0.1:8590/` on the Mac. Have an audio file ready for step 3 (any WAV or MP3).

## Steps

1. Click `Change voice` in the Text tool. Expected: only the OmniVoice row has `Describe a voice`. The Supertonic 3, Kokoro and PocketTTS rows say `This model cannot use a described voice.` No row has `Add your voice`.
2. Click `Describe a voice` on the OmniVoice row. Choose Gender, Age, Pitch, Style and Accent from the lists, give the voice a name, and click `Save the voice`. Back in `Choose a voice`, the new voice is chosen on the OmniVoice row under `Your voices`: click `Use this voice`, type two or three sentences in the Text tool, and click `Make the audio`. Expected: the narration gives a voice that matches the description.
3. Click `Describe a voice` on the OmniVoice row again. Expected: the pane has the lists, `Name`, `Save the voice` and `Cancel`; it has no `Record` button, no drop area, no text to read aloud and no tick. Drop the audio file anywhere on the page. Expected: the page goes to Audiobooks and says `The site reads EPUB, PDF and TXT files.`, as for any other file that is not a book; no book is added and no voice is made.
4. Reload the page, use the Text tool and `Change voice`, and look at the browser's address bar and permission icon. Expected: the page never asks for the microphone.
5. Click `Manage`. Expected: the Voices list shows the voice from step 2 with `from a description` and `0.0 MB` (it is a few words).
6. Click `Change voice`, choose the voice from step 2 on the OmniVoice row, and click `Use this voice`. Paste a long text (a page or more), click `Make the audio`, and click `Manage` while the audio is made. Expected: that voice's `Remove` is off, and its row says `In use. You can remove it when the job is done.` Close Manage and click `Cancel`; in `Manage` again, its `Remove` works.
7. Drop a short TXT book, click `Change voice` in the book view, choose a described voice on the OmniVoice row, and click `Use this voice`. If the page asks `Change the voice? The audiobook is made again from the start.`, click OK. The book now converts with that voice, and while it converts, `Manage` shows `Remove` off for that voice with `In use. You can remove it when the job is done.` Click `Pause` in the book view and wait until the book says `Paused at N%.` (if it says `Ready.` first, that is fine too). Then, in `Manage`, click `Remove` next to that voice, and click OK. Expected: it is gone from the list, and the Text tool no longer offers it. A paused book says `This voice is no longer available. Choose another voice.` and offers `Change voice`. A ready book shows no message, and still plays and downloads.
8. Only in a browser that made a voice from a recording with an earlier version (for example the test site before this change): click `Manage`. Expected: that voice is listed with `Made from a recording. wasmvoice no longer speaks with voices made from recordings. Remove it to free the space.` and its `Remove` works. No voice list offers it, and a book that used it says `This voice is no longer available. Choose another voice.`
