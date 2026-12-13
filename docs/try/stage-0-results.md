# Stage 0 results

## Engine file sizes

audio.cpp 5c3becb, Emscripten 6.0.13, limit 25 MiB for each wasm file.

```
supertonic  6.2 MiB  ok
kokoro_tts  6.3 MiB  ok
pocket_tts  6.4 MiB  ok
omnivoice  6.6 MiB  ok
```

## Hand checks on the Mac (2026-12-13, Google Chrome 158, M5 Pro)

Part A steps 1 to 8 were run. All six features said yes, except `aac` (AAC at 44100 Hz: yes; at 24000 Hz: no).

| Model | Speed (audio s / work s) | Copy into browser storage (local mirror) |
|---|---|---|
| Supertonic 3 | 30.78 | 4.04 s |
| Kokoro | 11.26 | 2.54 s |
| PocketTTS | 8.39 | 1.67 s |
| OmniVoice (16 steps) | 1.60 | 24.56 s (1.35 GB) |

Engine start and copy into the engine: 0.07 to 0.5 s. Browser storage quota for the site: 10.74 GB.

The AAC result: Chrome accepts AAC only at 44100 and 48000 Hz (its source, `audio_encoder.cc`). The owner chose to ship our own AAC encoder in wasm (Task 7b).

## Not run

The owner decided on 2026-12-13 not to run the other checks now ("assume it all works"). These points are not tested:

- Part A steps 9 to 22: how each model reads numbers and dates; voice cloning in the browser (PocketTTS and OmniVoice); conversion in a background tab; the real download from Hugging Face.
- Part B: everything on the Android phone.
