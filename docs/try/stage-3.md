# Stage 3: device test, recommendations, languages

Each numbered line is one step and its expected result. The runner covers the clicks; these steps need ears or eyes.

## Before you start

Start the page as in `docs/try/stage-1.md` ("Before you start"): the owner's own server on port 8590, with the local model copy. Use `http://127.0.0.1:8590/` on the Mac.

## Steps

1. Run `node tools/browser/run.mjs`. Expected: the last lines say `0 failed` (some checks are skipped on purpose: the ones that need `--real-download` or `--epub`; each `SKIP` line names the flag). Screenshots of failures are in the `report:` folder.
2. In your own Chrome, open `http://127.0.0.1:8590/` in a new profile (or clear the site's data). Expected: the introduction, a test of about two seconds, then `This computer: fast` in the top bar. A reload does not test again.
3. Click `Change voice` in the Text tool. Expected: the pane `Choose a voice` with four models; Supertonic 3 is first and says `Recommended`; OmniVoice says `Personal use only` and `Best quality, slow on this computer`; the page looks calm and readable.
4. Click three voices of different models. A voice with ▶ plays its sample at once; for another voice, click `Listen` at the bottom of the pane. Expected: clear speech; each sample sounds like its voice.
5. Drop a French EPUB, choose Kokoro's `Siwis (female)`, then try PocketTTS French on a second copy. Expected: French speech from both.
6. Paste a Chinese paragraph in the Text tool. Expected: the language becomes Chinese; Kokoro's `Xiaobei (female)` reads it in Mandarin.
7. Paste a Japanese paragraph. Expected: the language becomes Japanese; Kokoro does not offer Japanese (the browser build has no MeCab/UniDic), while Supertonic 3 and OmniVoice still speak it.
8. Before a narration with Kokoro, open `Change voice` and note Kokoro's speed, `Nx real time (estimate)`. Make the narration, then open `Change voice` again. Expected: Kokoro's speed now says `Nx real time (measured)`, and the number is close to the estimate.
9. On the phone (when it is connected): the first visit. Expected: `This phone: …`, and no OmniVoice in `Change voice`.
