#!/bin/bash
# Checks a deployed site from outside. Each path is fetched once, redirects are followed (at most 2), and the final
# answer must have the wanted status and all three isolation headers (a 404 included). The page must answer
# Permissions-Policy: microphone=(), and the test site X-Robots-Tag: noindex. A note says whether Cloudflare's Network
# Error Logging headers are on the page (they stay on).
#   smoke.sh <base URL> [test|live]      (default: test when the host starts with "test.")
set -uo pipefail
B=${1:?base URL}; B=${B%/}; fail=0
T=${2:-}; [ -n "$T" ] || case "$B" in *://test.*) T=test ;; *) T=live ;; esac
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
note() { echo "note $1"; }
header() { echo "$H" | awk -F': ' -v n="$1" 'tolower($1)==n{print $2}'; }
# limit <path>: the seconds one fetch may take; a stalled host then fails the check instead of hanging it.
limit() { case "$1" in /engine/*) echo 300 ;; *) echo 60 ;; esac; }
# probe <path> <want status>: sets SIZE and H (the headers of the final response) and checks them.
probe() {
  local raw got pair name want val
  raw=$(curl -sS -L --max-redirs 2 --connect-timeout 10 --max-time "$(limit "$1")" -o /dev/null -D - -w '\nSIZE %{size_download}\n' "$B$1" | tr -d '\r')
  SIZE=$(echo "$raw" | sed -n 's/^SIZE //p')
  H=$(echo "$raw" | awk '/^HTTP\//{buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}')
  got=$(echo "$H" | awk 'NR==1{print $2}')
  [ "$got" = "$2" ] && ok "$1 status $got" || bad "$1 status: got $got, want $2"
  for pair in cross-origin-opener-policy=same-origin cross-origin-embedder-policy=require-corp cross-origin-resource-policy=cross-origin; do
    name=${pair%%=*}; want=${pair#*=}
    val=$(header "$name")
    [ "$val" = "$want" ] && ok "$1 $name" || bad "$1 $name: got '$val', want $want"
  done
}
# links <path> <prefix>: the local links (href="<prefix>...") of a page, once each.
links() { curl -sS -L --max-redirs 2 --connect-timeout 10 --max-time 60 "$B$1" | grep -o "href=\"$2[^\"#]*\"" | sed 's/^href="//; s/"$//' | sort -u; }

probe / 200
for name in nel report-to; do
  [ -n "$(header "$name")" ] && note "/ $name header present (Cloudflare's Network Error Logging)" || note "/ no $name header"
done
[ "$(header permissions-policy)" = "microphone=()" ] && ok "/ permissions-policy microphone=()" \
  || bad "/ permissions-policy: got '$(header permissions-policy)', want microphone=()"
if [ "$T" = test ]; then
  [ "$(header x-robots-tag)" = noindex ] && ok "/ x-robots-tag noindex" || bad "/ x-robots-tag: got '$(header x-robots-tag)', want noindex"
fi
probe /notices.html 200
probe /privacy.html 200
probe /engine/kokoro_tts/audiocpp_cli.wasm 200
if [ "${SIZE:-0}" -gt 0 ] && [ "${SIZE:-0}" -lt 26214400 ]; then ok "engine wasm below 25 MiB ($SIZE)"; else bad "engine wasm size ${SIZE:-0}"; fi
probe /engine/kokoro_tts/espeak-ng-data.bin 200
probe /engine/kokoro_tts/README.txt 200
probe /catalogue.json 200
probe /clips/clips.json 200
clip=$(curl -sS --connect-timeout 10 --max-time 60 "$B/clips/clips.json" | node -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8")).clips;const m=Object.keys(c)[0],l=Object.keys(c[m])[0],v=Object.keys(c[m][l])[0];console.log(`/clips/${m}/${l}/${v}.m4a`)')
probe "$clip" 200
[ "$(header content-type)" = audio/mp4 ] && ok "$clip content-type audio/mp4" || bad "$clip content-type: got '$(header content-type)', want audio/mp4"
# pdf.js, the site's PDF reader: a module and its worker need a JavaScript content type; one of its cmaps.
for f in /vendor/pdfjs/pdf.mjs /vendor/pdfjs/pdf.worker.mjs; do
  probe "$f" 200
  ct=$(header content-type)
  case "$ct" in
    text/javascript|"text/javascript;"*|application/javascript|"application/javascript;"*) ok "$f content-type $ct" ;;
    *) bad "$f content-type: got '$ct', want text/javascript or application/javascript" ;;
  esac
done
probe /vendor/pdfjs/cmaps/UniJIS-UTF16-H.bcmap 200
probe /source/index.html 200
probe /no-such-file-wasmvoice-smoke 404
# Every local file the notices link (the licence texts, the build files, the source index).
n=0
for l in $(links /notices.html /); do
  [ "$l" = / ] && continue
  probe "$l" 200; n=$((n + 1))
done
[ "$n" -gt 0 ] && ok "notices links checked ($n)" || bad "the notices page has no local links"
# Every file the source index lists answers (HEAD, so the archives are not downloaded).
n=0
for s in $(links /source/index.html /source/); do
  c=$(curl -sS -I -L --max-redirs 2 --connect-timeout 10 --max-time 60 -o /dev/null -w '%{http_code}' "$B$s")
  [ "$c" = 200 ] && ok "$s status 200 (HEAD)" || bad "$s status (HEAD): got $c, want 200"
  n=$((n + 1))
done
[ "$n" -gt 0 ] && ok "source files checked ($n)" || bad "the source index lists no file"
l=$(curl -sS --connect-timeout 10 --max-time 60 -o /dev/null -w '%{http_code}' "$B/lab/")
[ "$l" != 200 ] && ok "/lab/ not served ($l)" || bad "/lab/ is served"
exit $fail
