# Stage 0: the four checks

Each line is one step and its expected result. If a step does not give the expected result, do not try a work-around: click `Copy results` and paste the results into the chat. After an error the page shows the engine's last log lines below the table.

**(2026-12-14)** The lab no longer has `Voice clip`, `Own voice with PocketTTS` and `Own voice with OmniVoice`: the site makes no voice from a recording or a file. Skip Part A steps 14 to 16 and Part B step 9.

## Part A: the Mac, in Google Chrome

1. In Terminal, run `cd ~/Desktop/wasmvoice && node tools/serve.mjs --mirror ~/Desktop/audiobook-spike/models`. Expected: it prints `wasmvoice: http://127.0.0.1:8590/` and keeps running.
2. Open `http://127.0.0.1:8590/lab/` in Google Chrome. Expected: the line `Ready.` and four buttons `Speak with Supertonic 3`, `Speak with Kokoro`, `Speak with PocketTTS` and `Speak with OmniVoice`.
3. Tick `Use the local copy of the models`, then reload the page. Expected: the box is still ticked.
4. Click `Check this device`. Expected: the six rows `webgpu`, `shader-f16`, `jspi`, `isolation`, `aac` and `opfs` all say `yes`, and `device class` says `computer`.
5. Keep `Test text` on `Paragraph` and click `Speak with Supertonic 3`. Expected: clear speech plays, and the row `speed (audio seconds / work seconds)` is near 32.
6. Click `Speak with Kokoro`. Expected: clear speech plays, and the speed is near 11.
7. Click `Speak with PocketTTS`. Expected: clear speech plays, and the speed is near 7.8.
8. Click `Speak with OmniVoice` (the first time copies 1.3 GB and the speech takes about half a minute). Expected: clear speech plays, and the speed is near 1.6.
9. Set `Test text` to `Numbers and dates` and click `Speak with Supertonic 3`. Expected: speech plays; write down each number, date or abbreviation that it reads wrongly.
10. Click `Speak with Kokoro`. Expected: speech plays; write down what it reads wrongly.
11. Click `Speak with PocketTTS`. Expected: speech plays; write down what it reads wrongly.
12. Click `Speak with OmniVoice`. Expected: speech plays; write down what it reads wrongly.
13. Set `Test text` back to `Paragraph`. Expected: nothing plays; the next steps use the paragraph.
14. Optional: in `Voice clip`, choose a recording of your own voice of about 15 seconds. Expected: the file name shows; without a file, the page uses the audio of the last `Speak` run as the clip (only its first 15 seconds).
15. Click `Own voice with PocketTTS`. Expected: speech plays in a voice that resembles the clip, and the row `voice file bytes` is near 9 MB.
16. Click `Own voice with OmniVoice`. Expected: speech plays in a voice that resembles the clip.
17. Set `Model for the background test` to `Supertonic 3`, click `Background test`, and at once switch to another tab; come back after two minutes. Expected: the rows `runs`, `usual seconds of one run (median)` and `longest seconds between the ends of two runs` appear; the longest time is not more than twice the usual time, and `seconds the tab was in the background` is near 120.
18. Set `Model for the background test` to `OmniVoice`, click `Background test`, and at once switch to another tab; come back after two minutes. Expected: the same rows; the longest time is not more than twice the usual time.
19. Untick `Use the local copy of the models`. Expected: the box is empty.
20. Click `Remove the stored models`. Expected: the row `models removed` says 4.
21. Click `Speak with PocketTTS`. Expected: the progress line counts up to 122 MiB (then 6 MiB for the voice file), the row `model source` says `Hugging Face`, and clear speech plays.
22. Click `Copy results` and paste the results into the chat. Expected: the line `Results copied.` and a JSON text with all rows.

## Part B: the Android phone, in Chrome

1. About adb: on this Mac `command -v adb` finds nothing (adb is not on the PATH), but the Android platform tools are installed at `~/Library/Android/sdk/platform-tools/adb` (version 37.0.3); `adb reverse` needs it, so use that full path, or put that folder on the PATH yourself. Expected: `~/Library/Android/sdk/platform-tools/adb version` prints `Android Debug Bridge version 1.0.41`.
2. Keep the server of part A running. Connect the phone with USB (USB debugging on) and run `~/Library/Android/sdk/platform-tools/adb reverse tcp:8590 tcp:8590`. Expected: no error message.
3. On the phone, open `http://localhost:8590/lab/` in Chrome. Expected: the line `Ready.` and three buttons `Speak with Supertonic 3`, `Speak with Kokoro` and `Speak with PocketTTS` (no OmniVoice).
4. Tick `Use the local copy of the models`. Expected: the box is ticked. From now on the models come from the Mac over the USB cable: in the next steps, the row `model source` says `local copy` (or `already stored`), not `Hugging Face`.
5. Tap `Check this device`. Expected: all six features say `yes` and `device class` says `phone`; if `aac` says `no`, write it down (the rows `AAC at 44100 Hz` and `AAC at 24000 Hz` show which rate failed).
6. Keep `Test text` on `Paragraph` and tap `Speak with Supertonic 3`. Expected: clear speech plays; write down the speed.
7. Tap `Speak with Kokoro`. Expected: clear speech plays; write down the speed.
8. Tap `Speak with PocketTTS`. Expected: clear speech plays; write down the speed.
9. Tap `Own voice with PocketTTS` (without a file, the clip is the last `Speak` run). Expected: speech plays in a voice that resembles the clip.
10. Tap `Copy results` and send the results to the chat. Expected: the line `Results copied.` and a JSON text with all rows.
