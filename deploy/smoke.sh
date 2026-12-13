#!/bin/bash
# Checks a deployed site from outside: the page and the engine files carry the isolation headers, the notices
# and the source files are served, and the stage 0 lab is not.
#   smoke.sh <base URL>
set -uo pipefail
B=${1:?base URL}; B=${B%/}; fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1 ($2)"; else echo "FAIL $1: got $2, want $3"; fail=1; fi; }
hdr() { echo "$1" | awk -F': ' -v n="$2" 'tolower($1)==n{print $2}'; }
code() { curl -sS -o /dev/null -w '%{http_code}' "$B$1"; }
h=$(curl -sS -o /dev/null -D - "$B/" | tr -d '\r')
check "page 200" "$(echo "$h" | awk 'NR==1{print $2}')" 200
check "page COOP" "$(hdr "$h" cross-origin-opener-policy)" same-origin
check "page COEP" "$(hdr "$h" cross-origin-embedder-policy)" require-corp
check "page CORP" "$(hdr "$h" cross-origin-resource-policy)" cross-origin
w=$(curl -sS -o /dev/null -D - "$B/engine/kokoro_tts/audiocpp_cli.wasm" | tr -d '\r')
check "engine wasm 200" "$(echo "$w" | awk 'NR==1{print $2}')" 200
check "engine wasm COEP" "$(hdr "$w" cross-origin-embedder-policy)" require-corp
size=$(curl -sS -o /dev/null -w '%{size_download}' "$B/engine/kokoro_tts/audiocpp_cli.wasm")
if [ "$size" -gt 0 ] && [ "$size" -lt 26214400 ]; then echo "ok   engine wasm below 25 MiB ($size)"; else echo "FAIL engine wasm size $size"; fail=1; fi
check "espeak data 200" "$(code /engine/kokoro_tts/espeak-ng-data.bin)" 200
check "catalogue 200" "$(code /catalogue.json)" 200
check "notices 200" "$(code /notices.html)" 200
check "privacy 200" "$(code /privacy.html)" 200
check "source/build.sh 200" "$(code /source/build.sh)" 200
l=$(code /lab/)
if [ "$l" != 200 ]; then echo "ok   /lab/ not served ($l)"; else echo "FAIL /lab/ is served"; fail=1; fi
exit $fail
