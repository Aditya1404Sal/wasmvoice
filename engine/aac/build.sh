#!/usr/bin/env bash
# Usage: engine/aac/build.sh
# Builds FFmpeg's native AAC encoder (pinned in engine/aac/ffmpeg.json) to site/codec/aac/aac.{js,wasm}.
# Unmodified LGPL source only: no patches, no --enable-gpl, no --enable-nonfree.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HERE="$ROOT/engine/aac"
SRC="$HERE/.src/ffmpeg"
BUILD="$HERE/.build"
OUT="$ROOT/site/codec/aac"

pin() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]])' "$HERE/ffmpeg.json" "$1"; }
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
  --disable-avdevice --disable-avformat --disable-swscale --disable-swresample --disable-avfilter \
  --disable-network --disable-pthreads \
  --disable-asm --disable-x86asm --disable-inline-asm \
  --disable-debug --disable-autodetect \
  --enable-encoder=aac \
  --extra-cflags=-O3
emmake make -j 8 libavcodec/libavcodec.a libavutil/libavutil.a

exports=_aac_open,_aac_extradata,_aac_extradata_size,_aac_encode,_aac_flush,_aac_receive
exports+=,_aac_packet_data,_aac_packet_size,_aac_packet_duration,_aac_close,_malloc,_free
# --trace names each object the linker takes; tools/aac-linked.mjs reads link-trace.txt for the notices.
emcc -O3 -I"$BUILD" -I"$SRC" "$HERE/aac_shim.c" libavcodec/libavcodec.a libavutil/libavutil.a \
  -o "$OUT/aac.js" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createAacModule \
  -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH=1 \
  "-sEXPORTED_FUNCTIONS=$exports" \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16 \
  -Wl,--trace > "$BUILD/link-trace.txt"

cp "$SRC/COPYING.LGPLv2.1" "$OUT/LICENSE.LGPL-2.1.txt"
printf '%s  %s bytes\n' "$OUT/aac.wasm" "$(stat -f %z "$OUT/aac.wasm")"
