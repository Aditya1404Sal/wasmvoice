# Stage 3: device test, recommendations, languages

Each numbered line is one step and its expected result. The runner covers the clicks; these steps need ears or eyes.

## Before you start

Start the page as in `docs/try/stage-1.md` ("Before you start"): the owner's own server on port 8590, with the local model copy. Use `http://127.0.0.1:8590/` on the Mac.

## Steps

1. Run `node tools/browser/run.mjs`. Expected: the last lines say `0 failed` (some checks are skipped on purpose: the ones that need `--real-download`, `--epub` or `--phone`). Screenshots of failures are in the `report:` folder.
2. In your own Chrome, open `http://127.0.0.1:8590/` in a new profile (or clear the site's data). Expected: the introduction, a test of about two seconds, then `This computer: fast` in the top bar. A reload does not test again.
3. Click `Change voice` in the Text tool. Expected: four models, Supertonic 3 recommended, OmniVoice with `Personal use only` and `Best quality, slow on this computer`; the page looks calm and readable.
4. Click `Listen` on three voices of different models. Expected: clear speech; each sample sounds like its voice.
5. Drop a French EPUB, choose Kokoro `ff_siwis`, then try PocketTTS French on a second copy. Expected: French speech from both.
6. Paste a Chinese paragraph in the Text tool. Expected: the language becomes Chinese; Kokoro `zf_xiaobei` reads it in Mandarin.
7. Paste a Japanese paragraph. Expected: the language becomes Japanese; Kokoro does not offer Japanese (the browser build has no MeCab/UniDic), while Supertonic 3 and OmniVoice still speak it.
8. After a narration with Kokoro, open `Change voice`. Expected: Kokoro's speed says `(measured)`, and the number is close to the estimate (11.2x measured on this Mac against the 11x estimate).
9. On the phone (when it is connected): the first visit. Expected: `This phone: …`, and no OmniVoice in `Change voice`.
