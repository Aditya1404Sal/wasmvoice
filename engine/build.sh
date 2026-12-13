#!/usr/bin/env bash
# Usage: engine/build.sh <family>|all
# Builds audio.cpp (pinned in engine/families.json) to wasm for one model family.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export EMSDK_PYTHON=/opt/homebrew/bin/python3.14
# shellcheck disable=SC1091
source .toolchain/emsdk/emsdk_env.sh >/dev/null 2>&1

SRC="$ROOT/engine/.src/audio.cpp"
FAMILIES="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync("engine/families.json","utf8")).families).join(" "))')"

build_family() {
  local family="$1"
  local models espeak
  models="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("engine/families.json","utf8")).families[process.argv[1]].models)' "$family")"
  espeak="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("engine/families.json","utf8")).families[process.argv[1]].espeak ? 1 : 0)' "$family")"

  local extra=()
  local data=""
  if [ "$espeak" = 1 ]; then
    cmake -S "$SRC" -B engine/.build/native-espeak -DCMAKE_BUILD_TYPE=Release \
      -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS=kokoro_tts -DAUDIOCPP_STATIC_ESPEAK=ON \
      -DAUDIOCPP_BUILD_SERVER_FRONTENDS=OFF -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF \
      -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF
    cmake --build engine/.build/native-espeak --target audiocpp_espeak_package -j 12
    data="$ROOT/engine/.build/native-espeak/_deps/espeak-static/espeak-ng-data.bin"
    [ -f "$data" ] || { echo "missing $data" >&2; exit 1; }
    extra=(-DAUDIOCPP_STATIC_ESPEAK=ON "-DAUDIOCPP_ESPEAK_DATA_PACKAGE=$data")
  fi

  emcmake cmake -S "$SRC" -B "engine/.build/$family" \
    -DCMAKE_BUILD_TYPE=Release \
    -DAUDIOCPP_MODEL_SET=custom "-DAUDIOCPP_MODELS=$models" \
    -DAUDIOCPP_DEPLOYMENT_BUILD=ON \
    -DENGINE_ENABLE_WEBGPU=ON -DGGML_WEBGPU_JSPI=ON \
    -DENGINE_ENABLE_CUDA=OFF -DENGINE_ENABLE_HIP=OFF \
    -DENGINE_ENABLE_VULKAN=OFF -DENGINE_ENABLE_METAL=OFF \
    -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF \
    -DENGINE_ENABLE_NATIVE_CPU=OFF -DENGINE_ENABLE_LLAMAFILE=OFF \
    -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF \
    -DAUDIOCPP_BUILD_SERVER_FRONTENDS=OFF -DAUDIOCPP_BUILD_C_API=OFF \
    -DENGINE_BUILD_TESTS=OFF \
    '-DCMAKE_EXE_LINKER_FLAGS=-pthread -sPTHREAD_POOL_SIZE=navigator.hardwareConcurrency' \
    '-DCMAKE_CXX_FLAGS=-fwasm-exceptions -msimd128 -pthread' \
    '-DCMAKE_C_FLAGS=-msimd128 -pthread' \
    ${extra[@]+"${extra[@]}"}
  cmake --build "engine/.build/$family" --target audiocpp_cli -j 12

  local out="site/engine/$family"
  mkdir -p "$out"
  cp "engine/.build/$family/bin/audiocpp_cli.js" "engine/.build/$family/bin/audiocpp_cli.wasm" "$out/"
  [ -n "$data" ] && cp "$data" "$out/"
  for f in "$out"/*; do
    printf '%s  %s bytes\n' "$f" "$(stat -f %z "$f")"
  done
}

target="${1:-}"
if [ "$target" = all ]; then
  for f in $FAMILIES; do build_family "$f"; done
elif [ -n "$target" ] && [[ " $FAMILIES " == *" $target "* ]]; then
  build_family "$target"
else
  echo "usage: engine/build.sh <$(echo "$FAMILIES" | tr ' ' '|')|all>" >&2
  exit 2
fi
