---
license: apache-2.0
base_model: openai/whisper-large-v3
pipeline_tag: automatic-speech-recognition
tags:
  - gguf
  - whisper
  - audio.cpp
---

# Whisper large-v3, Q8_0 GGUF for audio.cpp

`whisper-large-v3-q8_0.gguf` is OpenAI's Whisper large-v3, converted to GGUF with 8-bit (Q8_0) weights for the
[audio.cpp](https://github.com/0xShug0/audio.cpp) engine (family `crisperwhisper`). The weights are not trained or
changed in any other way.

The Transcribe tab of [wasmvoice](https://github.com/Aditya1404Sal/wasmvoice) downloads this file and runs it in the
browser on WebGPU.

| | |
|---|---|
| Source | [openai/whisper-large-v3](https://huggingface.co/openai/whisper-large-v3), revision `06f233fe06e710322aca913c1bc4249a0d71fce1` (F16 safetensors) |
| audio.cpp | commit `5c3becb5bbab461a4e5bc7ec9eb4d67fa81a3222` |
| File | `whisper-large-v3-q8_0.gguf`, 1,715,217,344 bytes |
| sha256 | `82e11f1dc12381310e5db2f1420ccf34b28536aa388505d23a23f0708e056772` |
| Licence | Apache-2.0, as the source model |

## How it was made

`engine/whisper/convert.sh full` in the wasmvoice repo builds audio.cpp's `audiocpp_gguf` at the commit above and
downloads the source files at the pinned revision. Then it runs:

```
audiocpp_gguf --input model.safetensors --root <source folder> --family crisperwhisper \
  --model-spec model_specs/crisperwhisper.json --type q8_0 --output whisper-large-v3-q8_0.gguf
```

The source folder holds `model.safetensors` and the small files of the revision (config, generation config,
tokenizer, vocabulary, merges, preprocessor config); the converter embeds those small files in the GGUF.

## Licence

Whisper large-v3 is released under the Apache License 2.0 (see the source model card). This conversion is under the
same licence; `LICENSE` holds its text.
