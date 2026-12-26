#!/bin/sh
# A stand-in for yt-dlp in the helper tests: it logs each call (arguments split by \037) to $WASMVOICE_FAKE_LOG and
# acts by the link's last path part (live, playlist, fail, slow, hang, nobytes, half, endless; else a normal video).
{ for a in "$@"; do printf '%s\037' "$a"; done; printf '\n'; } >>"${WASMVOICE_FAKE_LOG:?}"

info=0 link= after=0
for a in "$@"; do
  if [ "$after" = 1 ]; then link=$a; continue; fi
  case $a in
    --) after=1 ;;
    --version) echo 2099.01.01; exit 0 ;;
    -U) echo "yt-dlp is up to date (2099.01.01)"; exit 0 ;;
    -J) info=1 ;;
  esac
done

case ${link##*/} in
  fail) echo "WARNING: a warning first" >&2; echo "ERROR: [fake] fail: This video is not available" >&2; exit 1 ;;
esac

if [ "$info" = 1 ]; then
  [ "${link##*/}" = slow ] && sleep 1
  [ "${link##*/}" = hang ] && exec sleep 30
  if [ "${link##*/}" = playlist ]; then
    echo '{"_type":"playlist","title":"A fake playlist","entries":[{"title":"one"},{"title":"two"}]}'
    exit 0
  fi
  live=false
  [ "${link##*/}" = live ] && live=true
  printf '{"title":"A fake title — ॐ, 50%% & more","duration":42.5,"is_live":%s,"formats":[' "$live"
  printf '{"format_id":"251","ext":"webm","vcodec":"none","acodec":"opus","filesize":1048576},'
  printf '{"format_id":"140","ext":"m4a","vcodec":"none","acodec":"mp4a.40.2","filesize":999},'
  printf '{"format_id":"18","ext":"mp4","vcodec":"avc1.42001E","acodec":"mp4a.40.2","filesize":5000000}]}\n'
  exit 0
fi

case ${link##*/} in
  nobytes) echo "ERROR: unable to download video data: HTTP Error 403: Forbidden" >&2; exit 1 ;;
  half) head -c 524288 /dev/zero; echo "ERROR: the connection was reset" >&2; exit 1 ;;
  endless) head -c 65536 /dev/zero; exec sleep 30 ;;
esac
head -c 1048576 /dev/zero
