#!/usr/bin/env bash
# Usage: engine/decode/build.sh
# Builds FFmpeg's demuxers, audio decoders and swresample (pinned in engine/aac/ffmpeg.json) to site/codec/decode/.
# Unmodified LGPL source only: no patches, no --enable-gpl, no --enable-nonfree, no outside libraries.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="$ROOT/engine/decode"
PIN="$ROOT/engine/aac/ffmpeg.json"
# The same FFmpeg checkout as engine/aac/build.sh.
SRC="$ROOT/engine/aac/.src/ffmpeg"
BUILD="$HERE/.build"
OUT="$ROOT/site/codec/decode"

pin() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]])' "$PIN" "$1"; }
TAG="$(pin tag)"
COMMIT="$(pin commit)"

if [ "$(git -C "$SRC" rev-parse HEAD 2>/dev/null || true)" != "$COMMIT" ]; then
  mkdir -p "$SRC"
  git -C "$SRC" init -q
  git -C "$SRC" fetch --depth 1 https://github.com/FFmpeg/FFmpeg.git "refs/tags/$TAG"
  git -C "$SRC" checkout -q FETCH_HEAD
fi
head="$(git -C "$SRC" rev-parse HEAD)"
[ "$head" = "$COMMIT" ] || { echo "FFmpeg $TAG is $head, expected $COMMIT" >&2; exit 1; }
[ -z "$(git -C "$SRC" status --porcelain)" ] || { echo "the FFmpeg checkout in $SRC has changes" >&2; exit 1; }

# Emscripten writes first-run files into the working directory, so everything runs in .build.
mkdir -p "$BUILD" "$OUT"
cd "$BUILD"
export EMSDK_PYTHON=/opt/homebrew/bin/python3.14
export EMSDK_QUIET=1
# shellcheck disable=SC1091
source "$ROOT/.toolchain/emsdk/emsdk_env.sh" >/dev/null 2>&1

emconfigure "$SRC/configure" \
  --target-os=none --arch=x86_32 --enable-cross-compile \
  --cc=emcc --cxx=em++ --ar=emar --ranlib=emranlib --nm=emnm \
  --disable-everything --disable-programs --disable-doc \
  --disable-avdevice --disable-swscale --disable-avfilter \
  --disable-network --disable-pthreads \
  --disable-asm --disable-x86asm --disable-inline-asm \
  --disable-debug --disable-autodetect \
  --enable-demuxer=mov,matroska,ogg,mp3,wav \
  --enable-decoder=aac,opus,mp3float,vorbis,flac,pcm_s16le,pcm_s24le,pcm_s32le,pcm_u8,pcm_f32le \
  --enable-swresample \
  --extra-cflags=-O3
emmake make -j 8 libavformat/libavformat.a libavcodec/libavcodec.a libswresample/libswresample.a libavutil/libavutil.a

exports=_decode_open,_decode_pull,_decode_out,_decode_close
# --trace names each object the linker takes; tools/aac-linked.mjs --decode reads link-trace.txt for the notices.
# A classic worker loads decode.js with importScripts, so the module is not ES6.
emcc -O3 -I"$BUILD" -I"$SRC" "$HERE/decode_shim.c" \
  libavformat/libavformat.a libavcodec/libavcodec.a libswresample/libswresample.a libavutil/libavutil.a \
  -o "$OUT/decode.js" \
  -sMODULARIZE=1 -sEXPORT_NAME=createDecodeModule \
  -sENVIRONMENT=worker -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1MB \
  "-sEXPORTED_FUNCTIONS=$exports" \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16 \
  -Wl,--trace > "$BUILD/link-trace.txt"

cp "$HERE/README.txt" "$OUT/README.txt"
cp "$SRC/COPYING.LGPLv2.1" "$OUT/LICENSE.LGPL-2.1.txt"
printf '%s  %s bytes\n' "$OUT/decode.wasm" "$(stat -f %z "$OUT/decode.wasm")"
