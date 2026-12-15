# Stage 1: the Text tool, and the checks left from stage 0

Each numbered line is one step and its expected result. Part A tests the new page. Part B points to the stage 0 checks that were skipped. Part C repeats three steps on the Android phone.

## Before you start

- In Terminal, run `cd ~/Desktop/wasmvoice && node tools/serve.mjs --mirror ~/Desktop/audiobook-spike/models`. Expected: it prints `wasmvoice: http://127.0.0.1:8590/` and keeps running. If it says the address is already in use, an old server runs (it may have been started without `--mirror`): stop it with `lsof -ti tcp:8590 | xargs kill`, then run the start command again.
- Check for the local model copy: in a second Terminal window, run `curl -sI --max-time 60 http://127.0.0.1:8590/hf-mirror/Supertonic-3-GGUF/supertonic-3-f16.gguf | head -1`. Expected: `HTTP/1.1 200 OK`. If it prints `404`, the server runs without `--mirror`: stop it and start it again as above.
- The local model copy: open `http://127.0.0.1:8590/lab/` and tick `Use the local copy of the models`. Then the Text tool copies the voice model from the Mac in a few seconds. For the real download from Hugging Face, untick it.
- The lab and the Text tool share the stored models. If the lab already stored Supertonic 3, step 1 shows no download; to see the download, click `Remove the stored models` on the lab page first.
- Use `http://127.0.0.1:8590/` for every step on the Mac, not `localhost`: the browser keeps the storage and the tick for each address apart.

The test text (the lab's paragraph, three times):

```text
The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. At the top he lit the great lamp, and its slow beam swept across the dark water, guiding the fishing boats safely home through the cold autumn fog.

The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. At the top he lit the great lamp, and its slow beam swept across the dark water, guiding the fishing boats safely home through the cold autumn fog.

The lighthouse keeper climbed the narrow stairs each evening, counting every step out of habit. At the top he lit the great lamp, and its slow beam swept across the dark water, guiding the fishing boats safely home through the cold autumn fog.
```

## Part A: the Mac, in Google Chrome, at `http://127.0.0.1:8590/`

1. Open `http://127.0.0.1:8590/`, paste the test text into the box `Paste or type the text for the narration here.`, check that `Language` says `English` and `Voice` says `M1`, and click `Make the audio`. Expected: `Getting the voice model: N MB of 313 MB (one time)` counts up (first time only), then `Making the audio: N of 3 parts` counts up, then `The narration is ready.`; the narration is under `Narrations` as `ready · … · English`, and the player bar at the bottom plays it.
2. Click `Download M4A` in the player bar and open the file in QuickTime Player. Expected: it plays, and its length matches the length on the shelf.
3. Click `Download WAV` and open the file. Expected: the file plays.
4. Reload the page, then click the narration's title on the shelf. Expected: the narration is still on the shelf and plays; no `Getting the voice model` line appears.
5. Set `Language` to `French`, replace the text with `Le gardien du phare montait chaque soir l’escalier étroit, en comptant chaque marche par habitude.`, set `Voice` to `F1`, and click `Make the audio`. Expected: French speech plays, and the shelf item says `French`.
6. Empty the text box and click `Make the audio`. Expected: `Type or paste some text first.`
7. Paste a long text (for example an article from a web page, several screens long, but less than 20,000 characters), click `Make the audio`, and click `Cancel` while `Making the audio: N of M parts` counts. Expected: the line `Stopped.`, `Make the audio` works again, and no new item is on the shelf.
8. Click `Remove` on an item. Expected: it goes away, and the storage line (`… used in this browser`) becomes smaller.
9. Open `http://127.0.0.1:8590/` in Safari. Expected: the page `wasmvoice cannot run in this browser`, a list of what is missing (at least `JavaScript Promise Integration`), and the line `It works in Google Chrome and Microsoft Edge on a computer, and in Chrome on many Android phones.`
10. Back in Chrome, open `http://127.0.0.1:8590/lab/`, click `Speak with Supertonic 3`, then `Make an M4A`, then the link `Download lab-test.m4a`. Expected: the downloaded file plays.
11. Resume a stopped download (the real download, so untick `Use the local copy of the models` on `http://127.0.0.1:8590/lab/` first, then click `Remove the stored models` there). Go back to `http://127.0.0.1:8590/`, click `Make the audio`, and click `Cancel` once `Getting the voice model: N MB of 313 MB (one time)` passes about 150 MB. Expected: `Stopped.` Click `Make the audio` again. Expected: the counter goes on from about the number where you cancelled, not from 0 (it may pause a second or two first while the stored part is checked), then `Making the audio: N of 3 parts` counts up and the narration plays. Use `Cancel`, not a page reload.

## Part B: checks skipped in stage 0

Run these steps of `docs/try/stage-0.md` (same server, same lab page). Its steps use the lab only; this list says what each group checks:

- Part A steps 9 to 13: how each of the four models reads numbers, dates and abbreviations.
- Part A steps 14 to 16: your own voice in the browser, with PocketTTS and with OmniVoice.
- Part A steps 17 and 18: speech work while the tab is in the background, with Supertonic 3 and with OmniVoice.
- Part A steps 19 to 22: the real download from Hugging Face (local copy off), then `Copy results`.
- Part B steps 1 to 10: the device check, the three small models and your own voice on the Android phone.

**(2026-12-14)** The lab no longer has `Voice clip`, `Own voice with PocketTTS` and `Own voice with OmniVoice`: the site makes no voice from a recording or a file. Skip Part A steps 14 to 16 and Part B step 9.

One change since stage 0: the lab shows five feature rows, without `aac`. The site brings its own AAC encoder, so `AAC at 24000 Hz` may say `no` without a problem.

## Part C: the Android phone, in Chrome

1. Keep the server running, connect the phone with USB (USB debugging on), and run `~/Library/Android/sdk/platform-tools/adb reverse tcp:8590 tcp:8590`. Expected: no error message.
2. For the local model copy, open `http://localhost:8590/lab/` on the phone and tick `Use the local copy of the models` (the phone keeps its own tick). Expected: the box is ticked.
3. Repeat Part A step 1 at `http://localhost:8590/` on the phone. Expected: as in Part A step 1, on one column (shelf, then the Text tool, then the player). If the phone shows `wasmvoice cannot run in this browser`, copy its list instead.
4. Repeat Part A step 2: tap `Download M4A` and open the file from the phone's downloads. Expected: it plays, and its length matches the length on the shelf.
5. Repeat Part A step 4: reload the page and tap the narration's title. Expected: it plays; no `Getting the voice model` line appears.

When the page shows an error message with `Details` under it, open `Details` and copy that too.

If a step fails, copy what the page shows (and the lab's Copy results if you used it) into the chat.
