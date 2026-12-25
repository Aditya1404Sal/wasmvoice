#!/usr/bin/env bash
# Usage: engine/whisper/convert.sh turbo|full
# Converts a Whisper checkpoint pinned in engine/whisper/whisper.json to GGUF with a native Metal audio.cpp.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

stop() { echo "engine/whisper/convert.sh: $1" >&2; exit 1; }
pin() { node -e 'console.log(process.argv[2].split(".").reduce((o, k) => o[k], JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))))' "$1" "$2"; }

name="${1:-}"
case "$name" in
  turbo|full) ;;
  *) echo "usage: engine/whisper/convert.sh turbo|full" >&2; exit 2 ;;
esac
repo="$(pin engine/whisper/whisper.json "$name.repo")"
revision="$(pin engine/whisper/whisper.json "$name.revision")"
type="$(pin engine/whisper/whisper.json type)"

SRC="$ROOT/engine/.src/audio.cpp"
[ -d "$SRC" ] || stop "engine/.src/audio.cpp is missing"
commit="$(git -C "$SRC" rev-parse HEAD 2>/dev/null || echo "no git commit")"
[ "$commit" = "$(pin engine/families.json audioCpp.commit)" ] || stop "engine/.src/audio.cpp is at $commit; engine/families.json pins $(pin engine/families.json audioCpp.commit)"

# silero_vad is always linked into the runtime, so it is not an AUDIOCPP_MODELS entry.
TOOLS=engine/.build/native-tools
cmake -S "$SRC" -B "$TOOLS" -DCMAKE_BUILD_TYPE=Release \
  -DAUDIOCPP_MODEL_SET=custom "-DAUDIOCPP_MODELS=crisperwhisper;roformer;demucs" \
  -DENGINE_ENABLE_METAL=ON -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF \
  -DAUDIOCPP_BUILD_SERVER_FRONTENDS=OFF -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF
cmake --build "$TOOLS" --target audiocpp_gguf audiocpp_cli -j 12

# The converter embeds every small file of the checkpoint folder, so downloads land beside it first.
CKPT="engine/.build/whisper-src/$name"
if [ "$(cat "$CKPT.revision" 2>/dev/null)" != "$revision" ]; then rm -rf "$CKPT"; fi
mkdir -p "$CKPT"
echo "$revision" > "$CKPT.revision"
for f in model.safetensors config.json generation_config.json tokenizer.json tokenizer_config.json vocab.json merges.txt preprocessor_config.json LICENSE; do
  [ -f "$CKPT/$f" ] && continue
  part="$CKPT.$f.part"
  code="$(curl -sSL --retry 3 -o "$part" -w '%{http_code}' "https://huggingface.co/$repo/resolve/$revision/$f")" || stop "downloading $f failed"
  if [ "$code" = 200 ]; then mv "$part" "$CKPT/$f"
  elif [ "$f" = LICENSE ] && [ "$code" = 404 ]; then rm -f "$part"
  else rm -f "$part"; stop "$repo $revision $f: HTTP $code"
  fi
done

mkdir -p engine/.build/whisper
input="$CKPT/model.safetensors"
# The header lists each tensor's dtype; F32 weights are cast to F16 first, as docs/models/crisperwhisper.md says.
dtypes="$(node -e '
  const fs = require("fs"); const fd = fs.openSync(process.argv[1], "r"); const len = Buffer.alloc(8);
  fs.readSync(fd, len, 0, 8, 0); const head = Buffer.alloc(Number(len.readBigUInt64LE()));
  fs.readSync(fd, head, 0, head.length, 8);
  const h = JSON.parse(head); delete h.__metadata__;
  console.log([...new Set(Object.values(h).map((t) => t.dtype))].sort().join(" "));
' "$input")"
echo "$name dtypes: $dtypes"
if [[ " $dtypes " == *" F32 "* ]]; then
  "$TOOLS/bin/audiocpp_gguf" --input "$input" --root "$CKPT" --family crisperwhisper \
    --model-spec "$SRC/model_specs/crisperwhisper.json" --type f16 --output "engine/.build/whisper/$name-f16.gguf" --overwrite
  input="engine/.build/whisper/$name-f16.gguf"
fi

out="engine/.build/whisper/$name-$type.gguf"
"$TOOLS/bin/audiocpp_gguf" --input "$input" --root "$CKPT" --family crisperwhisper \
  --model-spec "$SRC/model_specs/crisperwhisper.json" --type "$type" --output "$out" --overwrite

# The language codes in the order of lang_to_id, without the <| |> marks.
mkdir -p site/js/transcribe
node -e '
  const fs = require("fs");
  const codes = Object.keys(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).lang_to_id)
    .map((k) => /^<\|(.+)\|>$/.exec(k)[1]);
  fs.writeFileSync(process.argv[2], JSON.stringify(codes) + "\n");
' "$CKPT/generation_config.json" site/js/transcribe/whisper-languages.json

printf '%s  %s bytes\n' "$out" "$(wc -c < "$out" | tr -d ' ')"
shasum -a 256 "$out"
