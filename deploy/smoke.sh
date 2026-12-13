#!/bin/bash
# Checks a deployed site from outside. Each path is fetched once, redirects are followed (at most 2), and the final
# answer must have the wanted status and all three isolation headers (a 404 included).
#   smoke.sh <base URL>
set -uo pipefail
B=${1:?base URL}; B=${B%/}; fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
# probe <path> <want status>: sets SIZE, checks the status and the three headers of the final response.
probe() {
  local raw h
  raw=$(curl -sS -L --max-redirs 2 -o /dev/null -D - -w '\nSIZE %{size_download}\n' "$B$1" | tr -d '\r')
  SIZE=$(echo "$raw" | sed -n 's/^SIZE //p')
  h=$(echo "$raw" | awk '/^HTTP\//{buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}')
  local got; got=$(echo "$h" | awk 'NR==1{print $2}')
  [ "$got" = "$2" ] && ok "$1 status $got" || bad "$1 status: got $got, want $2"
  local pair name want val
  for pair in cross-origin-opener-policy=same-origin cross-origin-embedder-policy=require-corp cross-origin-resource-policy=cross-origin; do
    name=${pair%%=*}; want=${pair#*=}
    val=$(echo "$h" | awk -F': ' -v n="$name" 'tolower($1)==n{print $2}')
    [ "$val" = "$want" ] && ok "$1 $name" || bad "$1 $name: got '$val', want $want"
  done
}
probe / 200
probe /notices.html 200
probe /privacy.html 200
probe /engine/kokoro_tts/audiocpp_cli.wasm 200
if [ "${SIZE:-0}" -gt 0 ] && [ "${SIZE:-0}" -lt 26214400 ]; then ok "engine wasm below 25 MiB ($SIZE)"; else bad "engine wasm size ${SIZE:-0}"; fi
probe /engine/kokoro_tts/espeak-ng-data.bin 200
probe /catalogue.json 200
probe /source/build.sh 200
probe /no-such-file-wasmvoice-smoke 404
l=$(curl -sS -o /dev/null -w '%{http_code}' "$B/lab/")
[ "$l" != 200 ] && ok "/lab/ not served ($l)" || bad "/lab/ is served"
exit $fail
