#!/usr/bin/env bash
# Usage: engine/build.sh <family>|all
# Builds audio.cpp (pinned in engine/families.json) to wasm for one model family.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export EMSDK_PYTHON=/opt/homebrew/bin/python3.14
stop() { echo "engine/build.sh: $1 (see \"Build the engine\" in README.md)" >&2; exit 1; }
pin() { node -e 'console.log(process.argv[1].split(".").reduce((o, k) => o[k], JSON.parse(require("fs").readFileSync("engine/families.json","utf8"))))' "$1"; }

[ -f .toolchain/emsdk/emsdk_env.sh ] || stop "the toolchain is missing: .toolchain/emsdk/emsdk_env.sh"
# shellcheck disable=SC1091
source .toolchain/emsdk/emsdk_env.sh >/dev/null 2>&1 || stop "sourcing .toolchain/emsdk/emsdk_env.sh failed"
command -v emcc >/dev/null || stop "emcc is not on the PATH after .toolchain/emsdk/emsdk_env.sh"
# The first x.y.z of the first line: "emcc (Emscripten ...) 6.0.13 (<commit>)".
emcc_version="$({ emcc --version 2>/dev/null || true; } | node -e 'console.log(/\d+\.\d+\.\d+/.exec(require("fs").readFileSync(0, "utf8").split("\n")[0])?.[0] ?? "unknown")')"
[ "$emcc_version" = "$(pin emscripten)" ] || stop "emcc is $emcc_version; engine/families.json pins $(pin emscripten)"

SRC="$ROOT/engine/.src/audio.cpp"
[ -d "$SRC" ] || stop "engine/.src/audio.cpp is missing"
commit="$(git -C "$SRC" rev-parse HEAD 2>/dev/null || echo "no git commit")"
[ "$commit" = "$(pin audioCpp.commit)" ] || stop "engine/.src/audio.cpp is at $commit; engine/families.json pins $(pin audioCpp.commit)"
# Source paths (__FILE__) in the engine files start with /wasmvoice, not with this machine's path.
# The C flags also reach the eSpeak-ng build: audio.cpp's espeak_static.cmake forwards them.
MAP="-ffile-prefix-map=$ROOT=/wasmvoice"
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

  # One pool thread: the site runs with --threads 1, and Chrome keeps the shared memory of an
  # ended engine worker whose pool has many threads, so a long book ran out of memory.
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
    '-DCMAKE_EXE_LINKER_FLAGS=-pthread -sPTHREAD_POOL_SIZE=1' \
    "-DCMAKE_CXX_FLAGS=-fwasm-exceptions -msimd128 -pthread $MAP" \
    "-DCMAKE_C_FLAGS=-msimd128 -pthread $MAP" \
    ${extra[@]+"${extra[@]}"}
  cmake --build "engine/.build/$family" --target audiocpp_cli -j 12

  local out="site/engine/$family"
  mkdir -p "$out"
  cp "engine/.build/$family/bin/audiocpp_cli.js" "engine/.build/$family/bin/audiocpp_cli.wasm" "$out/"
  [ -n "$data" ] && cp "$data" "$out/"
  # eSpeak-ng compiles its install directory in as a string, which the prefix map does not
  # reach. Swap "$ROOT/" for "/wasmvoice" padded with slashes: same length, same path.
  node -e '
    const fs = require("fs");
    const [file, root] = process.argv.slice(1);
    const from = Buffer.from(root + "/");
    const to = Buffer.from("/wasmvoice".padEnd(from.length, "/"));
    if (to.length !== from.length) throw new Error("root path shorter than /wasmvoice/");
    const buf = fs.readFileSync(file);
    for (let i = buf.indexOf(from); i !== -1; i = buf.indexOf(from, i + to.length)) to.copy(buf, i);
    fs.writeFileSync(file, buf);
  ' "$out/audiocpp_cli.wasm" "$ROOT"
  # Any Mac home path, not only this one. The script is served at /source/, so the text is built here.
  local home="/Users"
  if LC_ALL=C grep -l -a -F -e "$ROOT" -e "$home/" "$out"/*; then echo "the files above hold $ROOT or a path under $home" >&2; exit 1; fi
  for f in "$out"/*; do
    printf '%s  %s bytes\n' "$f" "$(wc -c < "$f" | tr -d ' ')"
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
