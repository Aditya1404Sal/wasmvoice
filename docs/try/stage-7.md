# Stage 7: the hand test

This hand test covers only what plan 7 changed: the Transcribe tab and its helper. It needs your ears, your eyes and your Mac. Each numbered step says what to do and what you should see.

Use the test site on your Mac, in Chrome. The tab needs a computer: a phone only shows `Transcribe needs a computer for now.`

## Before you start

You need:
- Chrome on the Mac, with the test site open in a private window.
- This repo on the Mac, for the helper install (until the helper release exists).
- A YouTube link of a chant that you may download, and a second link that is a playlist or a live video.
- One MP4 video file with speech in it.
- One song with a voice and music (an audio file), and its language.
- A file that cannot be read, for example a text file that you renamed to `.mp3`.

The first use of the tab downloads the models: Whisper large-v3 (about 1.7 GB) and, for the song, Mel-Band-RoFormer. Use a good connection. This happens one time.

## Steps

1. Open the Transcribe tab. What you should see: the tab sits between Text and Subtitles. It has a link field with `Paste a YouTube link` and the button `Get`, the drop area `or drop an audio or video file here` with `or choose a file`, a `Choose the language` list, the box `Music behind the voice (a song)` and `Start`. `Start` is off.
2. Install the helper from the repo, with the local line (the release does not exist yet). In Terminal, in the repo folder, run `sh helper/install.sh --local helper/`. What you should see: it prints what it installs in `~/.wasmvoice-helper`, with no password question, and says that the helper runs.
3. Paste the link of the chant and press `Get`. If the helper is not found, a dialog `Get YouTube links on this computer` opens with the line to paste and `Waiting for the helper.` Close the helper first to see it: `sh ~/.wasmvoice-helper/uninstall.sh` and then install again. What you should see: after the install the dialog says `The helper is ready.` Chrome may ask if the site may connect to apps on this device. Choose Allow.
4. With the helper running, press `Get` again. What you should see: the title of the video above a progress that counts the bytes, and then the item on the shelf under `Transcripts`.
5. Choose the language of the chant and press `Start`. What you should see: a progress line like `1 h 12 min of 3 h 05 min · 25 min left` (with no `left` part before the first part is done), and the line `Keep this tab open`. Let the work finish. What you should see: the lines of text with their times, and the buttons `Copy`, `Download .txt`, `.srt` and `.vtt`.
6. Read the text while you listen to the chant. What you should see: the words are the words you hear, in the script of the language. Note how many lines are wrong or repeat the same word again and again.
7. Download the `.srt` file and open it in a player together with the audio, or read it. What you should see: each cue starts about when the words are said, and no cue is longer than a few seconds of text.
8. Drop the MP4 file on the tab. Choose its language and press `Start`. What you should see: a transcript of the speech in the video, on the shelf, with the downloads. Press `Copy` and paste into a text editor: the text is there.
9. Drop the song, choose its language, switch on `Music behind the voice (a song)` and press `Start`. What you should see: the work takes about as long as the song. When it is done, the lines are the sung words, with none in the music breaks.
10. Start a long transcript (the chant again), and while it works reload the page. What you should see: the item is paused on the shelf after the reload, and you can continue it. It continues from the last finished part, not from the start. Let it finish.
11. Drop the file that cannot be read, choose a language and press `Start`. What you should see: when the job starts reading the file, the item stops with `This file cannot be read. Use MP3, M4A, MP4, WEBM, OGG or WAV.` Paste the playlist link and press `Get`. What you should see: `Playlists cannot be downloaded. Paste the link of one video.`, and nothing is downloaded. Paste the live link and press `Get`. What you should see: `Live videos cannot be downloaded.`, and nothing is downloaded.
12. Open Manage. What you should see: the transcripts as rows with the kind `Transcript`, and the Transcribe models as rows with their sizes. Remove one transcript: the row and its shelf item go away.
13. Remove the helper with `sh ~/.wasmvoice-helper/uninstall.sh`. What you should see: it stops the helper and deletes `~/.wasmvoice-helper`. Paste a link and press `Get`: the dialog `Get YouTube links on this computer` opens again, and a dropped file still works.

If a step does not give what it says, write down the step number and what you saw instead.
